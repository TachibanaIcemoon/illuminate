import { fitExternalCalibration, RETENTION_WINDOW_FRACTION, retentionWindow } from "./analysis.js";
import {
  compoundKey, type CalibrationPoint, type HplcAnalyte, type HplcAudit, type HplcBatch, type HplcCurve, type HplcReaction,
  type HplcReport,
} from "./types.js";

/**
 * Built-in, source-verified presets for the benzophenone photoreduction teaching system.
 *
 * 2024 profile: `外标法标准曲线.pdf` (ChemStation calibration table + curve windows, method photochem-1.M,
 * sequence 2024-12-12, five levels 0.01–0.25 mg/mL, VWD1 A 210 nm).
 * 2025 profile: `含量-面积表.PNG`, `二苯甲醇.PNG`, `二苯甲酮.PNG`, `苯频哪醇.PNG` and the curves embedded on
 * page 2 of every 2025 External Standard Report (method photochem-S.M, six levels 0.01–0.50 mg/mL).
 */

export type PhotoreactionAnalyteKey = "benzhydrol" | "benzophenone" | "benzopinacole";

export interface PhotoreactionAnalyteDefinition {
  key: PhotoreactionAnalyteKey;
  /** Name used by ChemStation reports and calibration tables. */
  reportName: string;
  /** Name used by the statistics worksheet. */
  label: string;
  aliases: readonly string[];
  role: HplcAnalyte["role"];
  molecularWeight: number;
  productPerSubstrate?: number;
}

export interface PhotoreactionCalibrationEntry {
  analyte: PhotoreactionAnalyteKey;
  retentionMin: number;
  slope: number;
  intercept: number;
  correlation: number;
  residualSD?: number;
  points: readonly CalibrationPoint[];
}

export interface PhotoreactionCalibrationProfile {
  id: "photoreaction-2024" | "photoreaction-2025";
  label: string;
  source: string;
  method: string;
  rangeMgMl: [number, number];
  curves: readonly PhotoreactionCalibrationEntry[];
}

export interface PhotoreactionPreset {
  id: string;
  name: string;
  analytes: readonly PhotoreactionAnalyteDefinition[];
  reaction: Required<Pick<HplcReaction, "initialMassMg" | "initialMmol" | "volumeMl" | "sampleVolumeUl" | "solventVolumeUl" | "conditionNotes">>;
  profiles: readonly PhotoreactionCalibrationProfile[];
}

const levels = (concentrations: readonly number[], areas: readonly number[]): CalibrationPoint[] =>
  concentrations.map((concentrationMgMl, index) => ({ concentrationMgMl, area: areas[index] }));

const five = [0.01, 0.05, 0.1, 0.15, 0.25] as const;
const six = [0.01, 0.05, 0.1, 0.15, 0.25, 0.5] as const;
// Calibration Table areas (identical for the shared first five levels in 2024 and 2025).
const benzhydrolAreas = [106.18, 544.13, 1063, 1583.4, 2623.8, 5407.3];
const benzophenoneAreas = [101.11, 514.82, 1014.7, 1511.3, 2492.7, 5127.1];
const benzopinacoleAreas = [150.61, 716.69, 1399.7, 2086, 3460.8, 7274.7];

export const PHOTOREACTION_CONDITION_NOTE = "二苯甲酮光反应的结果统计（二苯甲酮（36.4 mg, 0.2 mmol），光敏剂2 mg，" +
  "i-Pr2NEt（70 uL, 0.4 mmol）, HOAc (92 uL , 1.6 mmol), 超干乙腈 2 mL，光强30%照射反应2 h，" +
  "反应结束是直接取反应液10 uL，加入液相乙腈990 uL，进行HPLC测试分析）";

export const BENZOPHENONE_PHOTOREACTION_PRESET: PhotoreactionPreset = {
  id: "benzophenone-photoreaction",
  name: "二苯甲酮光还原体系",
  analytes: [
    { key: "benzhydrol", reportName: "benzhydrol", label: "二苯甲醇", role: "product", molecularWeight: 184.23, productPerSubstrate: 1,
      aliases: ["benzhydrol", "diphenylmethanol", "二苯甲醇"] },
    { key: "benzophenone", reportName: "benzophenone", label: "二苯甲酮", role: "substrate", molecularWeight: 182.22,
      aliases: ["benzophenone", "二苯甲酮"] },
    { key: "benzopinacole", reportName: "benzopinacole", label: "四苯基乙二醇（即:苯频哪醇）", role: "product", molecularWeight: 366.46,
      productPerSubstrate: 0.5, aliases: ["benzopinacole", "benzopinacol", "苯频哪醇", "苯嚬哪醇", "四苯基乙二醇"] },
  ],
  reaction: {
    initialMassMg: 36.4, initialMmol: 0.2, volumeMl: 2, sampleVolumeUl: 10, solventVolumeUl: 990,
    conditionNotes: PHOTOREACTION_CONDITION_NOTE,
  },
  profiles: [
    {
      id: "photoreaction-2024", label: "2024 秋季 5 点外标曲线", source: "外标法标准曲线.pdf（photochem-1.M，2024-12-12 标准序列）",
      method: "photochem-1.M", rangeMgMl: [0.01, 0.25],
      curves: [
        { analyte: "benzhydrol", retentionMin: 1.978, slope: 10462.5835, intercept: 12.303291, correlation: 0.99997,
          points: levels(five, benzhydrolAreas) },
        { analyte: "benzophenone", retentionMin: 2.942, slope: 9948.77144, intercept: 12.651786, correlation: 0.99996,
          points: levels(five, benzophenoneAreas) },
        { analyte: "benzopinacole", retentionMin: 5.776, slope: 13769.044, intercept: 20.632358, correlation: 0.99999,
          points: levels(five, benzopinacoleAreas) },
      ],
    },
    {
      id: "photoreaction-2025", label: "2025 秋季 6 点外标曲线", source: "含量-面积表.PNG 与报告内嵌曲线（photochem-S.M，2026-07-27 校准）",
      method: "photochem-S.M", rangeMgMl: [0.01, 0.5],
      curves: [
        { analyte: "benzhydrol", retentionMin: 2.001, slope: 10792.75122, intercept: -18.73928, correlation: 0.99986, residualSD: 35.67306,
          points: levels(six, benzhydrolAreas) },
        { analyte: "benzophenone", retentionMin: 2.982, slope: 10231.14245, intercept: -13.89691, correlation: 0.99989, residualSD: 30.98499,
          points: levels(six, benzophenoneAreas) },
        { analyte: "benzopinacole", retentionMin: 5.834, slope: 14514.23175, intercept: -49.43065, correlation: 0.99963, residualSD: 78.86825,
          points: levels(six, benzopinacoleAreas) },
      ],
    },
  ],
};

const aliasKey = (name: string) => compoundKey(name).replace(/\s*[(（]\s*即[:：]?[^)）]*[)）]\s*$/u, "").trim();

/** Tesseract misreadings observed on the ChemStation calibration screenshots (2024 PDF and 2025 PNGs). */
const OCR_TYPOS: Record<string, PhotoreactionAnalyteKey> = {
  benzophanons: "benzophenone", benzophanone: "benzophenone", benzophenons: "benzophenone", perzphenoe: "benzophenone",
  jperzphenoe: "benzophenone", berzophenone: "benzophenone", benzaphenone: "benzophenone", benzophenane: "benzophenone",
  banzopinacale: "benzopinacole", penzpnaoe: "benzopinacole", jpenzpnaoe: "benzopinacole", benzopnacle: "benzopinacole",
  benzopnace: "benzopinacole", benzopinacale: "benzopinacole", benzopinacoie: "benzopinacole", benzapinacole: "benzopinacole",
  penayao: "benzhydrol", tennyarl: "benzhydrol", benzhydro: "benzhydrol", benshydo: "benzhydrol", bendydol: "benzhydrol",
  benzhyarol: "benzhydrol", benzhydral: "benzhydrol", banzhydrol: "benzhydrol", benzhydrel: "benzhydrol",
};

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

function ocrAnalyteKey(name: string): PhotoreactionAnalyteKey | undefined {
  const letters = name.normalize("NFKC").toLowerCase().replace(/[^a-z]/g, "");
  if (letters.length < 5) return;
  if (OCR_TYPOS[letters]) return OCR_TYPOS[letters];
  let best: { key: PhotoreactionAnalyteKey; ratio: number } | undefined;
  for (const analyte of BENZOPHENONE_PHOTOREACTION_PRESET.analytes) {
    for (const alias of analyte.aliases) {
      if (!/^[a-z]+$/.test(alias)) continue;
      const ratio = editDistance(letters, alias) / alias.length;
      if (!best || ratio < best.ratio) best = { key: analyte.key, ratio };
    }
  }
  return best && best.ratio <= 0.3 ? best.key : undefined;
}

/** Maps report names, Chinese worksheet labels and common OCR spellings to a preset analyte. */
export function photoreactionAnalyteKey(name: string | undefined): PhotoreactionAnalyteKey | undefined {
  if (!name) return;
  const key = aliasKey(name);
  return BENZOPHENONE_PHOTOREACTION_PRESET.analytes.find((item) => item.aliases.some((alias) => alias === key))?.key
    ?? ocrAnalyteKey(key);
}

/** Canonical report name for a (possibly OCR-garbled) compound name; unknown names are returned trimmed. */
export function normalizeOcrCompound(name: string): string {
  const key = photoreactionAnalyteKey(name);
  return key ? BENZOPHENONE_PHOTOREACTION_PRESET.analytes.find((item) => item.key === key)!.reportName : name.trim();
}

export function photoreactionProfile(id: PhotoreactionCalibrationProfile["id"]): PhotoreactionCalibrationProfile {
  return BENZOPHENONE_PHOTOREACTION_PRESET.profiles.find((profile) => profile.id === id)!;
}

/** Calibration points with residuals against the reported (ChemStation) equation. */
export function presetPoints(entry: PhotoreactionCalibrationEntry): CalibrationPoint[] {
  return entry.points.map((point) => ({ ...point, residual: point.area - entry.slope * point.concentrationMgMl - entry.intercept }));
}

function residualSD(entry: PhotoreactionCalibrationEntry): number {
  if (entry.residualSD !== undefined) return entry.residualSD;
  const points = presetPoints(entry);
  return Math.sqrt(points.reduce((sum, point) => sum + point.residual! ** 2, 0) / (points.length - 2));
}

/** Builds reviewed, shared (batch-wide) curves for a calibration profile. */
export function photoreactionCurves(profileID: PhotoreactionCalibrationProfile["id"], idPrefix = "preset"): HplcCurve[] {
  const profile = photoreactionProfile(profileID);
  return profile.curves.map((entry) => {
    const fitted = fitExternalCalibration([...entry.points]);
    return {
      id: idPrefix + "-" + profile.id + "-" + entry.analyte, compound: entry.analyte,
      source: "内置预设 · " + BENZOPHENONE_PHOTOREACTION_PRESET.name + " · " + profile.label + " · " + profile.source,
      slope: entry.slope, intercept: entry.intercept, correlation: entry.correlation, r2: fitted.r2,
      residualSD: residualSD(entry), retentionMin: entry.retentionMin, rangeMgMl: [...profile.rangeMgMl] as [number, number],
      points: presetPoints(entry), method: "reported", review: "reviewed",
    };
  });
}

const near = (a: number | undefined, b: number, relative = 1e-6, absolute = 1e-3) =>
  a !== undefined && Number.isFinite(a) && Math.abs(a - b) <= Math.max(absolute, Math.abs(b) * relative);

/** Finds the preset calibration entry whose reported slope and intercept equal this curve (within 1e-3). */
export function matchPhotoreactionCurve(curve: Pick<HplcCurve, "compound" | "slope" | "intercept">):
  { profile: PhotoreactionCalibrationProfile; entry: PhotoreactionCalibrationEntry } | undefined {
  const key = photoreactionAnalyteKey(curve.compound);
  for (const profile of BENZOPHENONE_PHOTOREACTION_PRESET.profiles) {
    for (const entry of profile.curves) {
      if ((key === undefined || key === entry.analyte) && near(curve.slope, entry.slope) && near(curve.intercept, entry.intercept)) {
        return { profile, entry };
      }
    }
  }
}

/** Adds the verified range, levels and residual SD to an embedded curve that only printed m, b and r. */
export function enrichPhotoreactionCurve(curve: HplcCurve): HplcCurve | undefined {
  if (curve.rangeMgMl && curve.points.length) return;
  const match = matchPhotoreactionCurve(curve);
  if (!match) return;
  const { profile, entry } = match;
  return {
    ...curve, rangeMgMl: curve.rangeMgMl ?? [...profile.rangeMgMl] as [number, number],
    points: curve.points.length ? curve.points : presetPoints(entry),
    correlation: curve.correlation ?? entry.correlation, residualSD: curve.residualSD ?? residualSD(entry),
    retentionMin: curve.retentionMin ?? entry.retentionMin,
  };
}

/** Effective retention window used for automatic peak matching (re-exported from the analysis engine). */
export { RETENTION_WINDOW_FRACTION, retentionWindow };

export interface PhotoreactionSignature {
  profileID: PhotoreactionCalibrationProfile["id"];
  /** Reports whose peaks hit at least two of the three preset retention windows. */
  matchedReports: number;
  /** Area-percent reports considered (those with peaks). */
  consideredReports: number;
}

/**
 * Detects the photoreaction RT signature (~1.98 / ~2.94 / ~5.78 or ~2.00 / ~2.98 / ~5.83 min) among report peaks.
 * A report counts when its peaks fall into at least two of the three windows; the dominant late peak must hit
 * a window in at least half of the considered reports for the batch to qualify.
 */
export function detectPhotoreactionSignature(reports: readonly HplcReport[], toleranceMin = 0.1): PhotoreactionSignature | undefined {
  const considered = reports.filter((report) => report.peaks.length);
  if (!considered.length) return;
  let best: PhotoreactionSignature | undefined;
  let bestScore = -Infinity;
  for (const profile of BENZOPHENONE_PHOTOREACTION_PRESET.profiles) {
    let matched = 0, distance = 0, hits = 0;
    for (const report of considered) {
      let windows = 0;
      for (const entry of profile.curves) {
        const window = retentionWindow(entry.retentionMin, toleranceMin);
        const nearest = report.peaks.reduce((min, peak) => Math.min(min, Math.abs(peak.retentionMin - entry.retentionMin)), Infinity);
        if (nearest <= window + 1e-10) { windows++; distance += nearest; hits++; }
      }
      if (windows >= 2) matched++;
    }
    const score = matched - distance / Math.max(1, hits);
    if (matched > 0 && score > bestScore) {
      bestScore = score;
      best = { profileID: profile.id, matchedReports: matched, consideredReports: considered.length };
    }
  }
  return best && best.matchedReports * 2 >= best.consideredReports ? best : undefined;
}

type PresetBatch = Pick<HplcBatch, "reports" | "curves" | "config" | "files" | "importWarnings">;

const newID = () => globalThis.crypto.randomUUID();
const definition = (key: PhotoreactionAnalyteKey) => BENZOPHENONE_PHOTOREACTION_PRESET.analytes.find((item) => item.key === key)!;
const boundTo = (curve: HplcCurve, report: HplcReport) => curve.reportID === report.id || !!curve.reportIDs?.includes(report.id);
const shared = (curve: HplcCurve) => !curve.reportID && !curve.reportIDs?.length;

/**
 * Applies the verified benzophenone photoreaction preset to a freshly imported batch (mutates `batch`):
 * 1. enriches report-embedded curves that only printed m/b/r with the verified range and calibration levels;
 * 2. adds the verified 2024/2025 curves for Area Percent reports carrying the photoreaction RT signature;
 * 3. completes analyte roles, molecular weights, stoichiometry and RTs, and empty reaction parameters;
 * 4. retires pending OCR curves of the same compounds that the verified curves supersede.
 * Values the batch already holds (template parameters, user settings) are never overwritten.
 * Returns one audit entry per change group (empty when the batch is not this reaction system).
 */
export function applyPhotoreactionPreset(batch: PresetBatch, at = new Date().toISOString()): HplcAudit[] {
  const audits: HplcAudit[] = [];
  const preset = BENZOPHENONE_PHOTOREACTION_PRESET;
  const keyOf = (name: string | undefined) => photoreactionAnalyteKey(name);
  const areaReports = batch.reports.filter((report) => report.format === "area-percent" &&
    !report.peaks.some((peak) => keyOf(peak.compound)));
  const signature = detectPhotoreactionSignature(areaReports, batch.config.toleranceMin);
  const named = new Set([
    ...batch.config.analytes.map((item) => keyOf(item.name)),
    ...batch.curves.filter((curve) => curve.review !== "pending").map((curve) => keyOf(curve.compound)),
    ...batch.reports.flatMap((report) => [...report.peaks.map((peak) => keyOf(peak.compound)),
      ...(report.notDetected ?? []).map((entry) => keyOf(entry.compound))]),
  ].filter((key): key is PhotoreactionAnalyteKey => key !== undefined));
  if (!signature && named.size < 2) return audits;

  // 1. Embedded curves (2025 reports print m, b, r and residual SD, but no range or levels).
  const enriched: string[] = [];
  let enrichedProfile: PhotoreactionCalibrationProfile["id"] | undefined;
  batch.curves = batch.curves.map((curve) => {
    if (curve.review === "pending") return curve;
    const next = enrichPhotoreactionCurve(curve);
    if (!next) return curve;
    enrichedProfile ??= matchPhotoreactionCurve(curve)?.profile.id;
    enriched.push(curve.id);
    return next;
  });
  if (enriched.length) {
    const profile = photoreactionProfile(enrichedProfile!);
    audits.push({ at, operation: "calibration",
      detail: "内嵌曲线的 m、b 与" + preset.name + "「" + profile.label + "」逐位一致（容差 1e-3），补登适用范围 " +
        profile.rangeMgMl.join("–") + " mg/mL 与 " + profile.curves[0].points.length + " 个校准点 · " + profile.source,
      changes: Object.fromEntries(enriched.map((id) => [id, { before: "rangeMgMl/points 缺失", after: profile.id }])) });
  }

  // 2. Area Percent reports (2024) carry no compound names or curves: use the verified profile curves.
  let curveProfile: PhotoreactionCalibrationProfile["id"] | undefined;
  if (signature) {
    const covered = (key: PhotoreactionAnalyteKey) => areaReports.every((report) => batch.curves.some((curve) =>
      curve.review !== "pending" && keyOf(curve.compound) === key && (boundTo(curve, report) || shared(curve))));
    if (!preset.analytes.every(({ key }) => covered(key))) {
      curveProfile = signature.profileID;
      const others = batch.curves.some((curve) => curve.review !== "pending" && keyOf(curve.compound));
      const curves = photoreactionCurves(signature.profileID).map((curve) =>
        others ? { ...curve, reportIDs: areaReports.map((report) => report.id) } : curve);
      batch.curves.push(...curves);
      const profile = photoreactionProfile(signature.profileID);
      audits.push({ at, operation: "calibration",
        detail: signature.matchedReports + "/" + signature.consideredReports + " 份 Area Percent 报告的主峰落在" +
          profile.curves.map((entry) => entry.retentionMin.toFixed(3)).join(" / ") + " min 光反应特征窗口内，采用内置核验曲线「" +
          profile.label + "」· " + profile.source + (others ? "（仅用于这些 Area Percent 报告）" : ""),
        changes: Object.fromEntries(curves.map((curve) => [curve.id, { after: { compound: curve.compound, slope: curve.slope,
          intercept: curve.intercept, retentionMin: curve.retentionMin, rangeMgMl: curve.rangeMgMl } }])) });
    }
  }

  // 3. Analytes: complete roles, MW, stoichiometry and RTs without overwriting anything already set.
  const rtProfile = photoreactionProfile(curveProfile ?? enrichedProfile ?? signature?.profileID ?? "photoreaction-2025");
  const before = batch.config.analytes;
  const used = new Set<string>();
  const ordered: HplcAnalyte[] = preset.analytes.map((item) => {
    const existing = before.find((analyte) => !used.has(analyte.id) && keyOf(analyte.name) === item.key);
    const curveRT = batch.curves.find((curve) => curve.review !== "pending" && shared(curve) && keyOf(curve.compound) === item.key &&
      curve.retentionMin !== undefined)?.retentionMin;
    const retentionMin = curveRT ?? rtProfile.curves.find((entry) => entry.analyte === item.key)?.retentionMin;
    if (existing) used.add(existing.id);
    const base: HplcAnalyte = existing ?? { id: newID(), name: item.reportName, role: "reference" };
    return {
      ...base,
      role: base.role === "reference" ? item.role : base.role,
      molecularWeight: base.molecularWeight ?? item.molecularWeight,
      productPerSubstrate: base.productPerSubstrate ?? (item.role === "product" ? item.productPerSubstrate : undefined),
      retentionMin: base.retentionMin ?? retentionMin,
    };
  });
  // Only one substrate is allowed; keep an existing user-chosen substrate.
  const substrates = ordered.filter((item) => item.role === "substrate");
  if (substrates.length > 1) for (const item of substrates) if (keyOf(item.name) !== "benzophenone") item.role = "reference";
  const analytes = [...ordered, ...before.filter((item) => !used.has(item.id)).map((item) =>
    item.role === "substrate" && ordered.some((entry) => entry.role === "substrate") ? { ...item, role: "reference" as const } : item)];
  if (JSON.stringify(analytes) !== JSON.stringify(before)) {
    batch.config = { ...batch.config, analytes };
    audits.push({ at, operation: "settings", detail: "按" + preset.name + "补全待测物角色、分子量、化学计量与保留时间（" +
      ordered.map((item) => item.name + " " + (item.retentionMin?.toFixed(3) ?? "—") + " min").join("，") + "）",
      changes: { analytes: { before, after: analytes } } });
  }
  if (!Object.values(batch.config.reaction).some((value) => value !== undefined)) {
    const reaction = { ...preset.reaction };
    audits.push({ at, operation: "settings", detail: "批次未提供反应参数，采用" + preset.name + "标准条件（36.4 mg / 0.2 mmol 二苯甲酮，2 mL，取样 10 µL + 990 µL，稀释 100 倍）",
      changes: { reaction: { before: batch.config.reaction, after: reaction } } });
    batch.config = { ...batch.config, reaction };
  }

  // 4. Pending OCR curves for the same compounds are superseded by the verified curves.
  const verified = new Set(batch.curves.filter((curve) => curve.review !== "pending").map((curve) => keyOf(curve.compound))
    .filter((key): key is PhotoreactionAnalyteKey => key !== undefined));
  const retired = batch.curves.filter((curve) => {
    const key = curve.review === "pending" ? keyOf(curve.compound) : undefined;
    return key !== undefined && verified.has(key);
  });
  if (retired.length) {
    const ids = new Set(retired.map((curve) => curve.id));
    batch.curves = batch.curves.filter((curve) => !ids.has(curve.id));
    const files = new Set(retired.map((curve) => curve.fileID).filter(Boolean));
    for (const file of batch.files) {
      if (!files.has(file.id) || batch.curves.some((curve) => curve.fileID === file.id) ||
        batch.reports.some((report) => report.fileID === file.id)) continue;
      file.state = "parsed";
      file.detail = "OCR 校准页已识别为" + preset.name + "，采用内置核验曲线（OCR 文本保留在参考预览中）。";
      batch.importWarnings = batch.importWarnings.filter((warning) => warning.file !== file.path || warning.code !== "parse-review");
    }
    audits.push({ at, operation: "calibration", detail: retired.length + " 条待复核 OCR 曲线由内置核验曲线替代：" +
      [...new Set(retired.map((curve) => curve.source))].join("；"),
      changes: Object.fromEntries(retired.map((curve) => [curve.id, { before: { compound: curve.compound, slope: curve.slope,
        intercept: curve.intercept, points: curve.points.length }, after: undefined }])) });
  }
  return audits;
}
