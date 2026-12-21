import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { z } from "zod";
import { atomicWriteFile, atomicWriteJson } from "./atomic-file.js";
import { HplcStatisticsStore } from "./hplc-statistics-settings.js";
import { expandHplcArchive, hplcRelativePath, type HplcInput } from "./hplc-archive.js";
import { readHplcFile } from "./hplc-reader.js";
import type { DocumentOcrService } from "./document-ocr.js";
import { analyzeHplc, dedupeHplcCurves, fitExternalCalibration, inferHplcGroupRules } from "../src/shared/hplc/analysis.js";
import { applyPhotoreactionPreset } from "../src/shared/hplc/photoreaction-presets.js";
import { findHplcStatisticsTemplate, suggestedHplcTemplateConfig } from "../src/shared/hplc/statistics-template.js";
import { HPLC_BYTES_LIMIT, HPLC_FILE_LIMIT, HPLC_FILES, HPLC_SINGLE_LIMIT, type HplcProgress } from "../src/shared/hplc/ipc.js";
import { compoundKey, defaultHplcConfig, type HplcAnalyte, type HplcAudit, type HplcBatch, type HplcBatchSummary,
  type HplcConfig, type HplcCurve, type HplcFile, type HplcWarning } from "../src/shared/hplc/types.js";

const idSchema = z.string().regex(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/);
const short = z.string().trim().min(1).max(240);
const key = z.string().min(1).max(300);
const positive = z.number().positive().max(1e18).optional();
const nonnegative = z.number().nonnegative().max(1e18).optional();
const configSchema = z.strictObject({
  analytes: z.array(z.strictObject({
    id: key, name: short, role: z.enum(["substrate", "product", "reference"]),
    retentionMin: nonnegative, toleranceMin: z.number().gt(0).max(10).optional(), molecularWeight: positive,
    productPerSubstrate: positive, curveID: key.optional(),
  })).max(100),
  toleranceMin: z.number().gt(0).max(10),
  minCorrelation: z.number().min(0).max(1),
  reaction: z.strictObject({
    initialMassMg: positive, initialMmol: positive, volumeMl: positive, dilutionFactor: z.number().min(1).max(1e18).optional(),
    sampleVolumeUl: positive, solventVolumeUl: nonnegative,
    conditionNotes: z.string().trim().min(1).max(4_000).optional(),
  }),
  groupRules: z.array(z.strictObject({ prefix: short, group: short })).max(200),
  reviews: z.record(key, z.strictObject({
    correctedName: short.optional(), identityConfirmed: z.boolean().optional(), group: short.optional(),
    excluded: z.boolean().optional(), peakIDs: z.record(key, key).optional(),
  })),
});
const calibrationSchema = z.strictObject({
  baseID: key.optional(), compound: short, source: z.string().trim().min(1).max(1_000),
  fileID: idSchema.optional(), retentionMin: nonnegative, slope: positive,
  intercept: z.number().min(-1e18).max(1e18).optional(),
  correlation: z.number().min(-1).max(1).optional(), residualSD: nonnegative,
  rangeMgMl: z.tuple([z.number().nonnegative(), z.number().positive()]).optional(),
  points: z.array(z.strictObject({ concentrationMgMl: z.number().min(0).max(1e18), area: z.number().min(0).max(1e18),
    residual: z.number().optional() })).max(1_000),
});

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const summary = (batch: HplcBatch): HplcBatchSummary => ({ id: batch.id, name: batch.name, createdAt: batch.createdAt,
  samples: batch.reports.length, files: batch.files.length, revision: batch.revision, projectID: batch.projectID });

function automaticAnalytes(batch: HplcBatch): HplcAnalyte[] {
  const compounds = new Map<string, HplcAnalyte>();
  const add = (name: string, retentionMin?: number) => {
    const normalized = compoundKey(name);
    if (!normalized) return;
    const existing = compounds.get(normalized);
    if (existing) {
      existing.retentionMin ??= retentionMin;
    } else if (compounds.size < 100) {
      compounds.set(normalized, { id: randomUUID(), name: name.trim().slice(0, 240), role: "reference",
        ...(retentionMin !== undefined && Number.isFinite(retentionMin) && retentionMin >= 0 ? { retentionMin } : {}) });
    }
  };
  // Shared (deduplicated) curves first: their RT represents the most reports.
  const curves = [...batch.curves].filter((curve) => curve.review !== "pending")
    .sort((a, b) => (b.reportIDs?.length ?? (b.reportID ? 1 : 0)) - (a.reportIDs?.length ?? (a.reportID ? 1 : 0)));
  for (const curve of curves) add(curve.compound, curve.retentionMin);
  for (const report of batch.reports) {
    for (const peak of report.peaks) if (peak.compound) add(peak.compound);
    for (const entry of report.notDetected ?? []) add(entry.compound);
  }
  return [...compounds.values()];
}

function updates(before: Record<string, unknown>, after: Record<string, unknown>) {
  const result: NonNullable<HplcAudit["changes"]> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) result[key] = { before: before[key], after: after[key] };
  }
  return result;
}

export class HplcStore {
  readonly root: string;
  private readonly batchRoot: string;
  private readonly originals: string;
  private readonly stageRoot: string;
  private readonly statistics: HplcStatisticsStore;
  private queue: Promise<unknown> = Promise.resolve();
  private ocr?: Promise<DocumentOcrService>;

  constructor(dataRoot: string, private readonly archiveTool: string) {
    this.root = resolve(dataRoot, "HPLC");
    this.batchRoot = join(this.root, "batches");
    this.originals = join(this.root, "originals");
    this.stageRoot = join(this.root, "staging");
    this.statistics = new HplcStatisticsStore(this.root);
  }

  async list(): Promise<HplcBatchSummary[]> {
    let names: string[];
    try { names = await readdir(this.batchRoot); }
    catch (error) { if (missing(error)) return []; throw error; }
    const result = await Promise.all(names.filter((name) => name.endsWith(".json") &&
      idSchema.safeParse(name.slice(0, -5)).success).map(async (name) => summary(await this.get(name.slice(0, -5)))));
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async get(id: string): Promise<HplcBatch> {
    const value = JSON.parse(await readFile(join(this.batchRoot, idSchema.parse(id) + ".json"), "utf8")) as HplcBatch;
    if (value.schema !== 1 || value.id !== id || !Array.isArray(value.reports) || !value.analysis) {
      throw new Error("HPLC 批次文件版本或结构无效。");
    }
    return value;
  }

  async statisticsSettings(id: string) {
    await this.get(id);
    return this.statistics.settings(id);
  }

  saveStatisticsPreset(input: unknown) {
    return this.statistics.save(input);
  }

  async selectStatisticsPreset(id: string, preset: unknown) {
    await this.get(id);
    await this.statistics.select(id, preset);
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const promise = this.queue.then(task, task);
    this.queue = promise.catch(() => undefined);
    return promise;
  }

  private async write(batch: HplcBatch) {
    batch.analysis = analyzeHplc(batch.reports, batch.curves, batch.config, batch.importWarnings);
    await atomicWriteJson(join(this.batchRoot, batch.id + ".json"), batch);
    return batch;
  }

  async original(id: string, fileID: string) {
    const file = (await this.get(id)).files.find((item) => item.id === fileID);
    if (!file?.sha256 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("原始文件未归档。");
    const bytes = await readFile(join(this.originals, file.sha256));
    if (sha256(bytes) !== file.sha256) throw new Error("原始文件校验失败。");
    return { name: basename(file.path), bytes };
  }

  import(inputs: HplcInput[], title: string, onProgress?: (progress: HplcProgress) => void, projectID?: string): Promise<HplcBatch> {
    return this.serialize(async () => {
      if (!inputs.length || inputs.length > HPLC_FILE_LIMIT) throw new Error("每批支持导入 1–1,000 个文件。");
      const createdAt = new Date().toISOString();
      const batch: HplcBatch = {
        schema: 1, ...(projectID ? {projectID} : {}), id: randomUUID(), name: title.trim().slice(0, 240) || "HPLC 批次", createdAt, revision: 0, files: [],
        reports: [], curves: [], references: [], config: defaultHplcConfig(), importWarnings: [],
        analysis: { results: [], warnings: [] }, audit: [],
      };
      await mkdir(this.stageRoot, { recursive: true });
      const temp = await mkdtemp(join(this.stageRoot, "batch-"));
      const seen = new Map<string, HplcFile>();
      const work = inputs.map((input) => ({ ...input, depth: 0 }));
      let totalBytes = 0;
      const warn = (file: HplcFile, code: string, reason: string, action: string, severity: HplcWarning["severity"] = "warning") => {
        batch.importWarnings.push({ code, file: file.path, reason, action, severity });
      };
      try {
        for (let index = 0; index < work.length; index++) {
          const input = work[index];
          const file: HplcFile = { id: randomUUID(), path: input.path.slice(0, 600), format: "unidentified", state: "failed" };
          batch.files.push(file);
          onProgress?.({ done: index, discovered: work.length, file: file.path });
          try {
            file.path = hplcRelativePath(input.path);
            const extension = extname(file.path).toLowerCase();
            if (input.size !== undefined && (input.size > HPLC_SINGLE_LIMIT || input.size + totalBytes > HPLC_BYTES_LIMIT)) {
              throw new Error("文件超过单件 64 MiB 或单批 256 MiB 上限。");
            }
            const bytes = await input.load();
            if (bytes.byteLength > HPLC_SINGLE_LIMIT || bytes.byteLength + totalBytes > HPLC_BYTES_LIMIT) {
              throw new Error("文件超过单件 64 MiB 或单批 256 MiB 上限。");
            }
            const hash = sha256(bytes);
            file.sha256 = hash;
            file.bytes = bytes.byteLength;
            totalBytes += bytes.byteLength;
            const original = join(this.originals, hash);
            try {
              const info = await lstat(original);
              if (!info.isFile() || info.isSymbolicLink() || info.size !== bytes.byteLength) throw new Error("原始文件库校验失败。");
            } catch (error) {
              if (!missing(error)) throw error;
              try { await atomicWriteFile(original, bytes); }
              catch (publishError) {
                // Another local importer can publish the same content-addressed original first.
                const published = await lstat(original).catch(() => undefined);
                if (!published?.isFile() || published.isSymbolicLink() || published.size !== bytes.byteLength ||
                  sha256(await readFile(original)) !== hash) throw publishError;
              }
            }
            const duplicateKey = hash + (extension === ".jpeg" ? ".jpg" : extension);
            const duplicate = seen.get(duplicateKey);
            if (duplicate) {
              file.format = duplicate.format;
              file.state = "duplicate";
              file.detail = "内容与 " + duplicate.path + " 相同。";
              warn(file, "duplicate-file", file.detail, "保留来源记录，仅解析首份内容。");
              continue;
            }
            seen.set(duplicateKey, file);
            if (!HPLC_FILES.includes(extension.slice(1))) {
              file.state = "skipped";
              file.detail = "没有此扩展名的 HPLC 解析器。";
              warn(file, "unsupported-file", file.detail, "如需分析，另存为受支持的数据格式。");
            } else if (extension === ".rar" || extension === ".zip") {
              file.format = "archive";
              const signature = Buffer.from(bytes.subarray(0, 8)).toString("hex");
              if (extension === ".rar" ? !signature.startsWith("526172211a07") :
                  !signature.startsWith("504b0304") && !signature.startsWith("504b0506")) {
                throw new Error("压缩包的实际格式与扩展名不符。");
              }
              if (input.depth >= 2) throw new Error("压缩文件超过两层。");
              const children = await expandHplcArchive(this.archiveTool, original, join(temp, file.id));
              if (work.length + children.length > HPLC_FILE_LIMIT) throw new Error("归档展开后整批超过 1,000 个条目。");
              work.push(...children.map((child) => ({ ...child, path: file.path + "/" + child.path, depth: input.depth + 1 })));
              file.state = "parsed";
              file.detail = "已展开 " + children.length + " 个文件。";
            } else {
              this.ocr ??= import("./document-ocr.js").then(({ DocumentOcrService }) => new DocumentOcrService());
              const data = await readHplcFile(bytes, { fileID: file.id, path: file.path }, await this.ocr);
              file.format = data.format;
              file.ocr = data.ocr;
              file.state = data.reports.some((report) => (report.peaks.length || report.noPeaks || report.notDetected?.length) && report.sampleName) ||
                data.curves.some((curve) => curve.review !== "pending") || data.format === "spreadsheet" ? "parsed"
                : data.reports.some((report) => report.peaks.length) ||
                data.references.some((reference) => reference.preview) || data.curves.length ? "review" : "failed";
              file.detail = data.issues.join(" ") || (data.reports.some((report) => report.noPeaks) ? "报告标记 No peaks found。" :
                file.state === "review" && data.reports.some((report) => !report.sampleName) ? "已读取峰数据，缺少样品编号。请在报告解析中核对。" : undefined);
              for (const issue of data.issues) warn(file, file.state === "failed" ? "parse-failed" : "parse-review",
                issue, "打开原始文件并按页复核。", file.state === "failed" ? "error" : "warning");
              if (data.format === "spreadsheet") {
                const template = findHplcStatisticsTemplate(data.references);
                file.detail ||= template ? "已识别样品统计表模板。" : "已读取工作表，未发现可识别的峰表或校准点。";
                if (!template) warn(file, "sheet-reference", file.detail, "在解析区查看工作表预览，另行导入实验结果。");
              }
              batch.reports.push(...data.reports);
              batch.curves.push(...data.curves);
              batch.references.push(...data.references);
            }
          } catch (error) {
            file.detail = errorMessage(error);
            warn(file, "import-failed", file.detail, "检查格式、文件完整性和大小后，重新导入。", "error");
          }
        }
      } finally {
        if (dirname(resolve(temp)) === this.stageRoot && basename(temp).startsWith("batch-")) {
          await rm(temp, { recursive: true, force: true }).catch(() => undefined);
        }
      }
      const deduplicated = dedupeHplcCurves(batch.curves);
      batch.curves = deduplicated.curves;
      batch.config = defaultHplcConfig(automaticAnalytes(batch));
      batch.audit.push({ at: createdAt, operation: "import", detail: "记录 " + batch.files.length + " 个条目和 " + batch.reports.length + " 份报告。" });
      if (deduplicated.merged) batch.audit.push({ at: createdAt, operation: "calibration",
        detail: "合并 " + deduplicated.merged + " 条与其他报告完全一致的内嵌校准曲线（化合物、斜率、截距与 RT 均相同），保留 " +
          batch.curves.filter((curve) => curve.review === "embedded").length + " 条共享曲线。" });
      const template = findHplcStatisticsTemplate(batch.references);
      const defaults = suggestedHplcTemplateConfig(batch, template);
      if (template && defaults) {
        const before = batch.config;
        batch.config = defaults;
        batch.audit.push({ at: createdAt, operation: "settings", detail: "采用本批统计模板中的参数 · " + template.source.source,
          changes: { reaction: { before: before.reaction, after: defaults.reaction }, analytes: { before: before.analytes, after: defaults.analytes } } });
      }
      batch.audit.push(...applyPhotoreactionPreset(batch, createdAt));
      if (!batch.config.groupRules.length) {
        const groupRules = inferHplcGroupRules(batch.reports.map((report) => report.sampleName ?? ""));
        if (groupRules.length) {
          batch.config = { ...batch.config, groupRules };
          batch.audit.push({ at: createdAt, operation: "settings", detail: "按共享样品编号前缀自动分组：" +
            groupRules.map((rule) => rule.group).join("、") + "（可在批量分组规则中修改）。", changes: { groupRules: { before: [], after: groupRules } } });
        }
      }
      onProgress?.({ done: work.length, discovered: work.length, file: "" });
      return this.write(batch);
    });
  }

  private revise(id: string, revision: number, change: (batch: HplcBatch) => HplcAudit | undefined): Promise<HplcBatch> {
    return this.serialize(async () => {
      const batch = await this.get(id);
      if (batch.revision !== revision) throw new Error("该批次已有更新。请重新选择批次后再提交。");
      const audit = change(batch);
      if (!audit) return batch;
      batch.revision++;
      batch.audit.push(audit);
      return this.write(batch);
    });
  }

  save(id: string, revision: number, input: unknown): Promise<HplcBatch> {
    const config: HplcConfig = configSchema.parse(input);
    if (new Set(config.analytes.map((item) => compoundKey(item.name))).size !== config.analytes.length ||
        new Set(config.analytes.map((item) => item.id)).size !== config.analytes.length ||
        config.analytes.filter((item) => item.role === "substrate").length > 1) throw new Error("化合物名称须唯一，且最多指定一种底物。");
    return this.revise(id, revision, (batch) => {
      const reports = new Map(batch.reports.map((report) => [report.id, report]));
      const analytes = new Set(config.analytes.map((item) => item.id));
      for (const analyte of config.analytes) {
        if (analyte.curveID && !batch.curves.some((curve) => curve.id === analyte.curveID && curve.review !== "pending" &&
          compoundKey(curve.compound) === compoundKey(analyte.name))) throw new Error("所指定的标准曲线与化合物不匹配或尚待复核。");
      }
      for (const [reportID, review] of Object.entries(config.reviews)) {
        const report = reports.get(reportID);
        if (!report) throw new Error("人工复核引用了未知样品。");
        for (const [analyte, peak] of Object.entries(review.peakIDs ?? {})) {
          if (!analytes.has(analyte) || !report.peaks.some((item) => item.id === peak)) throw new Error("人工复核引用了未知化合物或峰。");
        }
      }
      const { reviews: previousReviews, ...previousSettings } = batch.config;
      const { reviews, ...settings } = config;
      const parameters = updates(previousSettings, settings);
      const samples = updates(previousReviews, reviews);
      if (!Object.keys(parameters).length && !Object.keys(samples).length) return;
      batch.config = config;
      return { at: new Date().toISOString(), operation: Object.keys(parameters).length ? "settings" : "review",
        detail: "更新批次参数及样品复核记录。", changes: { ...parameters, ...samples } };
    });
  }

  calibration(id: string, revision: number, input: unknown): Promise<HplcBatch> {
    const values = calibrationSchema.parse(input);
    return this.revise(id, revision, (batch) => {
      const base = values.baseID && batch.curves.find((curve) => curve.id === values.baseID);
      if (values.baseID && !base) throw new Error("待复核曲线不存在。");
      const fileID = values.fileID ?? (base ? base.fileID : undefined);
      if (fileID && !batch.files.some((file) => file.id === fileID)) throw new Error("校准曲线来源不在本批文件索引中。");
      if (values.rangeMgMl && values.rangeMgMl[0] >= values.rangeMgMl[1]) throw new Error("适用范围下限必须小于上限。");
      const { compound, source, retentionMin, slope, intercept, correlation, residualSD, rangeMgMl, points } = values;
      if (!points.length && (slope === undefined || intercept === undefined)) throw new Error("填写至少三个标准点，或提供核对过的斜率和截距。");
      const curve: HplcCurve = { id: randomUUID(), compound, source, fileID, retentionMin, slope, intercept, correlation, residualSD,
        rangeMgMl, points, method: points.length ? "fitted" : "reported", review: "reviewed",
        ...(points.length ? fitExternalCalibration(points) : {}) };
      batch.curves.push(curve);
      if (!batch.config.analytes.some((item) => compoundKey(item.name) === compoundKey(compound))) {
        batch.config.analytes.push({ id: randomUUID(), name: compound, role: "reference", curveID: curve.id });
      }
      return { at: new Date().toISOString(), operation: "calibration", detail: "保存 " + compound + " 曲线新版本。",
        changes: { [curve.id]: { before: base || undefined, after: curve } } };
    });
  }

  async useCurve(id: string, revision: number, sourceBatchID: string, curveID: string): Promise<HplcBatch> {
    if (sourceBatchID === id) throw new Error("曲线已经属于本批。");
    const sourceBatch = await this.get(sourceBatchID);
    const selected = sourceBatch.curves.find((curve) => curve.id === curveID && curve.review !== "pending");
    if (!selected || selected.slope === undefined || selected.intercept === undefined) throw new Error("历史曲线不可用或尚待确认。");
    return this.revise(id, revision, (batch) => {
      const curve: HplcCurve = { ...selected, id: randomUUID(), reportID: undefined, reportIDs: undefined, fileID: undefined,
        source: sourceBatch.name + " [" + sourceBatchID + "/" + selected.id + "] · " + selected.source, review: "reviewed" };
      batch.curves.push(curve);
      if (!batch.config.analytes.some((item) => compoundKey(item.name) === compoundKey(curve.compound))) {
        batch.config.analytes.push({ id: randomUUID(), name: curve.compound, role: "reference", curveID: curve.id });
      }
      return { at: new Date().toISOString(), operation: "calibration", detail: "复制历史曲线 " + selected.compound + "。",
        changes: { [curve.id]: { before: selected, after: curve } } };
    });
  }
}
