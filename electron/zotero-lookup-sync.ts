import { createHash, randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  buildCslJsonObject,
  formatAcademicCitation,
  type CitationSourceInput,
} from "../src/shared/literature/citationFormatter.js";
import {
  cleanDisplayDoi,
  normalizeDoi,
} from "../src/shared/literature/dedup.js";
import type {
  LiteratureVerificationInfo,
  LiteratureZoteroDryRunPreview,
  LiteratureZoteroEditRequest,
  LiteratureZoteroItem,
  LiteratureZoteroSaveRequest,
  LiteratureZoteroStatus,
  LookupZoteroSyncCommitResult,
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncItemInput,
  LookupZoteroSyncRequest,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import { detectZoteroExecutable } from "./paper-search-adapter.js";
import { stripJatsAndHtmlMarkup } from "./public-paper-lookup.js";

export const LOOKUP_ZOTERO_MIN_ITEMS = 1;
export const LOOKUP_ZOTERO_MAX_ITEMS = 50;
export const LOOKUP_ZOTERO_APPROVAL_TTL_MS = 10 * 60 * 1_000;

export const TAG_ILLUMINATE_LOOKUP = "Illuminate-Lookup";
export const TAG_VERIFIED_DOI = "#已核验DOI";
export const TAG_RETRACTION_ALERT = "#⚠️撤稿预警";
export const TAG_PROTOCOL_CARD = "#含实验步骤卡";

export type LookupZoteroSyncItemWithAbstract = LookupZoteroSyncItemInput & {
  readonly abstract?: string;
};

export interface LookupZoteroSyncPreviewRequest
  extends Omit<LookupZoteroSyncRequest, "items"> {
  readonly items: readonly LookupZoteroSyncItemWithAbstract[];
}

export interface LookupZoteroSyncStore {
  upsertRecords(
    records: readonly UnifiedLiteratureRecord[],
  ): Promise<UnifiedLiteratureRecord[]>;
  listRecords(): Promise<UnifiedLiteratureRecord[]>;
  zoteroStatus(): Promise<LiteratureZoteroStatus>;
  zoteroPreviewSave(
    request: LiteratureZoteroSaveRequest,
  ): Promise<LiteratureZoteroDryRunPreview>;
  zoteroCommitSave(approvalToken: string): Promise<Record<string, unknown>>;
  zoteroPreviewEdit?(
    request: LiteratureZoteroEditRequest,
  ): Promise<LiteratureZoteroDryRunPreview>;
  zoteroCommitEdit?(approvalToken: string): Promise<Record<string, unknown>>;
  zoteroItems?(options?: {
    collection?: string;
    query?: string;
    fulltext?: boolean;
    tag?: string;
    dois?: string[];
    missingPdf?: boolean;
    limit?: number;
  }): Promise<{ count: number; items: LiteratureZoteroItem[]; withoutDoi?: number }>;
}

interface PendingZoteroProtocolNote {
  readonly recordId: string;
  readonly doi?: string;
  readonly title: string;
  readonly noteText: string;
}

interface PendingLookupZoteroSyncEntry {
  readonly approvalToken: string;
  readonly store: LookupZoteroSyncStore;
  readonly plannedRecordIds: readonly string[];
  readonly plannedTags: readonly string[];
  readonly collection?: string;
  readonly notes: readonly PendingZoteroProtocolNote[];
  readonly expiresAtMs: number;
}

const pendingLookupSyncByToken = new Map<string, PendingLookupZoteroSyncEntry>();

function pruneExpiredLookupZoteroSyncs(nowMs = Date.now()): void {
  for (const [token, entry] of pendingLookupSyncByToken) {
    if (entry.expiresAtMs <= nowMs) {
      pendingLookupSyncByToken.delete(token);
    }
  }
}

export function clearPendingLookupZoteroSyncsForStore(
  store: LookupZoteroSyncStore,
): void {
  for (const [token, entry] of pendingLookupSyncByToken) {
    if (entry.store === store) {
      pendingLookupSyncByToken.delete(token);
    }
  }
}

export function sanitizeRisFieldValue(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\r\n\u000b\u000c\u0085\u2028\u2029\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeLookupAcademicText(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  return sanitizeRisFieldValue(stripJatsAndHtmlMarkup(raw));
}

function cleanSingleLine(value: string | undefined): string {
  return sanitizeRisFieldValue(value);
}

function uniquePreservingOrder(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

async function inspectExistingLocalPdf(
  rawPath: string | undefined,
): Promise<{ path: string; sha256?: string } | undefined> {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return undefined;
  }
  const resolvedPath = resolve(rawPath.trim());
  try {
    if (!existsSync(resolvedPath) || !statSync(resolvedPath).isFile()) {
      return undefined;
    }
    try {
      const bytes = await readFile(resolvedPath);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      return { path: resolvedPath, sha256 };
    } catch {
      return { path: resolvedPath };
    }
  } catch {
    return undefined;
  }
}

function buildItemNoteMarkdown(params: {
  title: string;
  doi?: string;
  isRetracted?: boolean;
  editorialAlertLabels?: readonly string[];
  protocolNotesMarkdown?: string;
  venueMetricNote?: string;
}): string | undefined {
  const protocol =
    typeof params.protocolNotesMarkdown === "string"
      ? params.protocolNotesMarkdown.trim()
      : "";
  const venueNote =
    typeof params.venueMetricNote === "string"
      ? params.venueMetricNote.trim()
      : "";

  if (!protocol && !venueNote) {
    return undefined;
  }

  const cleanNoteTitle =
    sanitizeLookupAcademicText(params.title) || cleanSingleLine(params.title);
  const lines: string[] = [
    `# Illuminate 文献精读与实验步骤同步笔记`,
    "",
    `- **标题**：${cleanNoteTitle}`,
  ];
  if (params.doi) {
    lines.push(`- **DOI**：${params.doi}`);
  }

  const alerts = (params.editorialAlertLabels ?? [])
    .map((label) => cleanSingleLine(label))
    .filter(Boolean);
  if (params.isRetracted || alerts.length > 0) {
    const alertSummary =
      alerts.length > 0
        ? alerts.join("；")
        : "该文献存在撤稿预警（Retracted），引用或复现实验前请务必核查原始撤稿声明。";
    lines.push("", `> ⚠️ **学术风险预警**：${alertSummary}`);
  }

  if (protocol) {
    lines.push("");
    if (/^#{1,4}\s+/m.test(protocol)) {
      lines.push(protocol);
    } else {
      lines.push("## 实验步骤卡（Protocol Card）", "", protocol);
    }
  }

  if (venueNote) {
    lines.push("");
    if (/^#{1,4}\s+/m.test(venueNote)) {
      lines.push(venueNote);
    } else {
      lines.push("## 期刊与公开指标备注", "", venueNote);
    }
  }

  return `${lines.join("\n").trim()}\n`;
}

export function assembleLookupZoteroTags(
  items: readonly LookupZoteroSyncItemInput[],
  extraTags?: readonly string[],
  writeProtocolNotes = true,
): string[] {
  const userTags = Array.isArray(extraTags)
    ? (extraTags as readonly unknown[])
        .map((tag) => (typeof tag === "string" ? sanitizeRisFieldValue(tag) : ""))
        .filter(Boolean)
    : [];

  const hasVerifiedDoi = items.some((item) => Boolean(cleanDisplayDoi(item.doi)));
  const hasRetracted = items.some((item) => item.isRetracted === true);
  const hasProtocolNotes =
    writeProtocolNotes &&
    items.some(
      (item) =>
        typeof item.protocolNotesMarkdown === "string" &&
        item.protocolNotesMarkdown.trim().length > 0,
    );

  return uniquePreservingOrder([
    ...userTags,
    TAG_ILLUMINATE_LOOKUP,
    ...(hasVerifiedDoi ? [TAG_VERIFIED_DOI] : []),
    ...(hasRetracted ? [TAG_RETRACTION_ALERT] : []),
    ...(hasProtocolNotes ? [TAG_PROTOCOL_CARD] : []),
  ]);
}

function buildPreviewSummaryMarkdown(params: {
  zoteroInstalled: boolean;
  zoteroRunning: boolean;
  zoteroWritable: boolean;
  collection?: string;
  records: readonly UnifiedLiteratureRecord[];
  retractedTitles: readonly string[];
  plannedTags: readonly string[];
  plannedPdfAttachments: number;
  plannedNotesCount: number;
  dryRunLines?: readonly string[];
  fallbackReason?: string;
}): string {
  const lines: string[] = [];

  if (params.zoteroWritable) {
    lines.push(
      "### Zotero 本地双向增量同步预检（Dry-Run · 待确认授权）",
      "",
      "- **连接状态**：本地 Zotero 已运行且写入权限已就绪（当前仅生成预览，**尚未实际改写本地 Zotero 库**）",
    );
  } else {
    const statusDesc = !params.zoteroInstalled
      ? "未检测到本地 Zotero 桌面端"
      : !params.zoteroRunning
        ? "本地 Zotero 桌面端当前未启动"
        : "本地 Zotero 连接器尚未开启写入授权（只读或未授权）";
    lines.push(
      "### Zotero 同步暂存与免客户端兼容导出就绪",
      "",
      `- **连接状态**：${statusDesc}${params.fallbackReason ? `（${params.fallbackReason}）` : ""}`,
      `- **Illuminate 统一文献库暂存**：已将 **${params.records.length} 篇**已核验题录（含完整卷期页码与本地 PDF 关联）无损写入 Illuminate 统一文献库`,
      "- **立即可用方案**：可直接一键导出下方 **`.ris` / `CSL-JSON` Zotero 兼容包**导入任意文献软件，或在启动 Zotero 并允许本地写入后重新预检直写。",
    );
  }

  lines.push(
    `- **目标分类**：${params.collection ? `\`${params.collection}\`` : "Zotero 默认文献库根目录"}`,
    `- **同步规模**：共 **${params.records.length} 篇**文献 · 拟挂载本地全文 PDF **${params.plannedPdfAttachments} 份** · 拟写入实验步骤/指标笔记 **${params.plannedNotesCount} 条**`,
    `- **计划标签（${params.plannedTags.length} 个）**：${params.plannedTags.map((t) => `\`${t}\``).join(" · ")}`,
  );

  if (params.retractedTitles.length > 0) {
    lines.push(
      "",
      `> ⚠️ **撤稿风险拦截提示**：检测到 ${params.retractedTitles.length} 篇撤稿预警文献（${params.retractedTitles.map((t) => `《${t}》`).join("、")}），已自动附加 \`${TAG_RETRACTION_ALERT}\` 醒目标签！`,
    );
  }

  if (params.dryRunLines && params.dryRunLines.length > 0) {
    lines.push("", "#### Zotero 变更预检明细", "");
    for (const line of params.dryRunLines) {
      lines.push(`- ${line}`);
    }
  } else {
    lines.push("", "#### 已暂存题录清单（Illuminate Unified Literature Library）", "");
    for (const rec of params.records) {
      const pdfBadge =
        rec.pdfPath && existsSync(rec.pdfPath) ? " · 已关联本地 PDF" : "";
      const doiBadge = rec.doi ? ` · DOI: \`${rec.doi}\`` : "";
      const cleanJournal = sanitizeLookupAcademicText(rec.journal);
      const cleanRecTitle = sanitizeLookupAcademicText(rec.title) || rec.title;
      const venueBadge = [cleanJournal, rec.year].filter(Boolean).join(", ");
      lines.push(
        `- **${cleanRecTitle}**${venueBadge ? `（${venueBadge}）` : ""}${doiBadge}${pdfBadge}`,
      );
    }
  }

  return `${lines.join("\n").trim()}\n`;
}

export interface LookupZoteroExportBundleEntry {
  readonly citation: CitationSourceInput;
  readonly abstract?: string;
  readonly tags?: readonly string[];
}

export function buildLookupZoteroRisExport(
  entries: readonly LookupZoteroExportBundleEntry[],
): string {
  return entries
    .map((entry, idx) => {
      const sanitizedCitation: CitationSourceInput = {
        ...entry.citation,
        title:
          sanitizeLookupAcademicText(entry.citation.title) ||
          cleanDisplayDoi(entry.citation.doi) ||
          "Untitled",
        ...(entry.citation.authors
          ? {
              authors: entry.citation.authors
                .map((author) => sanitizeLookupAcademicText(author))
                .filter(Boolean),
            }
          : {}),
        ...(entry.citation.journal
          ? { journal: sanitizeLookupAcademicText(entry.citation.journal) }
          : {}),
        ...(entry.citation.volume
          ? { volume: sanitizeRisFieldValue(entry.citation.volume) }
          : {}),
        ...(entry.citation.issue
          ? { issue: sanitizeRisFieldValue(entry.citation.issue) }
          : {}),
        ...(entry.citation.pages
          ? { pages: sanitizeRisFieldValue(entry.citation.pages) }
          : {}),
        ...(entry.citation.url
          ? { url: sanitizeRisFieldValue(entry.citation.url) }
          : {}),
      };

      const baseRis = formatAcademicCitation(sanitizedCitation, "ris", idx + 1);
      const lines: string[] = [];
      for (const rawLine of baseRis.split(/\r?\n/)) {
        if (/^ER\s+-\s*$/.test(rawLine)) continue;
        const tagMatch = /^([A-Z0-9]{2})\s{2}-\s?(.*)$/.exec(rawLine);
        if (tagMatch) {
          const [, tag, rawVal] = tagMatch;
          const cleanVal = sanitizeRisFieldValue(rawVal);
          if (cleanVal) {
            lines.push(`${tag}  - ${cleanVal}`);
          }
        } else if (rawLine.trim() && lines.length > 0) {
          const cleanCont = sanitizeRisFieldValue(rawLine);
          if (cleanCont) {
            lines[lines.length - 1] = `${lines[lines.length - 1]} ${cleanCont}`;
          }
        }
      }

      const cleanAbstract = sanitizeLookupAcademicText(entry.abstract);
      if (cleanAbstract) {
        lines.push(`AB  - ${cleanAbstract}`);
      }

      const cleanTags = uniquePreservingOrder(
        (entry.tags ?? []).map((tag) => sanitizeRisFieldValue(tag)),
      );
      for (const kw of cleanTags) {
        lines.push(`KW  - ${kw}`);
      }

      lines.push("ER  - ");
      return lines.join("\n");
    })
    .join("\n\n");
}

export function buildLookupZoteroCslJsonExport(
  entries: readonly LookupZoteroExportBundleEntry[],
): string {
  const cslItems = entries.map((entry, idx) => {
    const sanitizedCitation: CitationSourceInput = {
      ...entry.citation,
      title:
        sanitizeLookupAcademicText(entry.citation.title) ||
        cleanDisplayDoi(entry.citation.doi) ||
        "Untitled",
      ...(entry.citation.authors
        ? {
            authors: entry.citation.authors
              .map((author) => sanitizeLookupAcademicText(author))
              .filter(Boolean),
          }
        : {}),
      ...(entry.citation.journal
        ? { journal: sanitizeLookupAcademicText(entry.citation.journal) }
        : {}),
      ...(entry.citation.volume
        ? { volume: sanitizeRisFieldValue(entry.citation.volume) }
        : {}),
      ...(entry.citation.issue
        ? { issue: sanitizeRisFieldValue(entry.citation.issue) }
        : {}),
      ...(entry.citation.pages
        ? { pages: sanitizeRisFieldValue(entry.citation.pages) }
        : {}),
      ...(entry.citation.url
        ? { url: sanitizeRisFieldValue(entry.citation.url) }
        : {}),
    };
    const baseObj = buildCslJsonObject(sanitizedCitation, idx + 1);
    const cleanAbstract = sanitizeLookupAcademicText(entry.abstract);
    return cleanAbstract ? { ...baseObj, abstract: cleanAbstract } : baseObj;
  });

  return JSON.stringify(cslItems, null, 2);
}

export async function prepareLookupZoteroSyncPreview(
  store: LookupZoteroSyncStore,
  request: LookupZoteroSyncPreviewRequest,
): Promise<LookupZoteroSyncDryRunResult> {
  if (!request || typeof request !== "object" || !Array.isArray(request.items)) {
    throw new Error("请提供需要同步至 Zotero 的文献条目列表（1–50 篇）。");
  }
  if (request.items.length < LOOKUP_ZOTERO_MIN_ITEMS) {
    throw new Error("请至少选择 1 篇需要同步至 Zotero 的文献。");
  }
  if (request.items.length > LOOKUP_ZOTERO_MAX_ITEMS) {
    throw new Error(
      `单次 Zotero 同步最多支持 ${LOOKUP_ZOTERO_MAX_ITEMS} 篇文献（当前收到 ${request.items.length} 篇），请分批勾选同步。`,
    );
  }

  const nowIso = new Date().toISOString();
  const attachLocalPdfs = request.attachLocalPdfs !== false;
  const writeProtocolNotes = request.writeProtocolNotes !== false;
  const collection =
    typeof request.collection === "string" && request.collection.trim()
      ? request.collection.trim()
      : undefined;

  const items: readonly LookupZoteroSyncItemWithAbstract[] = request.items;
  const incomingRecords: UnifiedLiteratureRecord[] = [];
  const retractedTitles: string[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object") {
      throw new Error("同步文献条目格式无效。");
    }
    const cleanDoi = cleanDisplayDoi(item.doi);
    const cleanTitle = sanitizeLookupAcademicText(item.title) || cleanDoi;
    if (!cleanTitle) {
      throw new Error("同步条目缺少有效的文献标题或 DOI。");
    }

    const authors = Array.isArray(item.authors)
      ? uniquePreservingOrder(
          (item.authors as readonly unknown[]).map((a) =>
            sanitizeLookupAcademicText(typeof a === "string" ? a : ""),
          ),
        )
      : [];
    const journal = sanitizeLookupAcademicText(item.journal);
    const cleanAbstract = sanitizeLookupAcademicText(item.abstract);
    const year =
      typeof item.year === "number" &&
      Number.isInteger(item.year) &&
      item.year >= 1000 &&
      item.year <= 2100
        ? item.year
        : undefined;
    const volume = cleanSingleLine(item.volume) || undefined;
    const issue = cleanSingleLine(item.issue) || undefined;
    const pages = cleanSingleLine(item.pages) || undefined;
    const url =
      cleanSingleLine(item.url) ||
      (cleanDoi ? `https://doi.org/${cleanDoi}` : undefined);

    const localPdf = await inspectExistingLocalPdf(item.localPdfPath);

    const alertLabels = Array.isArray(item.editorialAlertLabels)
      ? (item.editorialAlertLabels as readonly unknown[])
          .map((label) =>
            sanitizeLookupAcademicText(typeof label === "string" ? label : ""),
          )
          .filter(Boolean)
      : [];

    if (item.isRetracted) {
      retractedTitles.push(cleanTitle);
    }

    const reviewNotes: string[] = [];
    if (item.isRetracted) {
      reviewNotes.push("⚠️ 撤稿预警（Retracted）");
    }
    if (alertLabels.length > 0) {
      reviewNotes.push(alertLabels.join("；"));
    }
    const reviewNote =
      reviewNotes.length > 0
        ? uniquePreservingOrder(reviewNotes).join(" · ")
        : undefined;

    const verified: LiteratureVerificationInfo | undefined = cleanDoi
      ? {
          doiVerified: true,
          verifiedAt: nowIso,
          verifiedSources: ["lookup"],
          ...(item.isRetracted ? { doubtful: true } : {}),
          ...(reviewNote ? { note: reviewNote } : {}),
        }
      : undefined;

    incomingRecords.push({
      id: randomUUID(),
      doi: cleanDoi,
      ...(cleanDoi ? { paperId: cleanDoi } : {}),
      title: cleanTitle,
      authors,
      journal,
      ...(year !== undefined ? { year } : {}),
      ...(volume ? { volume } : {}),
      ...(issue ? { issue } : {}),
      ...(pages ? { pages } : {}),
      abstract: cleanAbstract,
      sources: ["lookup"],
      ...(url ? { url } : {}),
      ...(localPdf ? { pdfPath: localPdf.path } : {}),
      ...(localPdf?.sha256 ? { pdfSha256: localPdf.sha256 } : {}),
      supplements: [],
      downloadStatus: localPdf ? "downloaded" : "none",
      ...(localPdf ? { downloadSource: "lookup-local-pdf" } : {}),
      ...(reviewNote ? { reviewNote } : {}),
      ...(verified ? { verified } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // 1. Upsert/enrich records in Illuminate's Unified Literature Library
  const upsertedPerItem = await store.upsertRecords(incomingRecords);
  const uniqueRecordsById = new Map<string, UnifiedLiteratureRecord>();
  const itemsByRecordId = new Map<string, LookupZoteroSyncItemWithAbstract[]>();
  for (let idx = 0; idx < upsertedPerItem.length; idx += 1) {
    const rec = upsertedPerItem[idx];
    if (!rec) continue;
    uniqueRecordsById.set(rec.id, rec);
    const sourceItem = items[idx];
    if (sourceItem) {
      const bucket = itemsByRecordId.get(rec.id);
      if (bucket) {
        bucket.push(sourceItem);
      } else {
        itemsByRecordId.set(rec.id, [sourceItem]);
      }
    }
  }
  const uniqueRecords = Array.from(uniqueRecordsById.values());
  const plannedRecordIds = uniqueRecords.map((rec) => rec.id);

  // 2. Assemble planned Zotero tags
  const plannedTags = assembleLookupZoteroTags(
    request.items,
    request.extraTags,
    writeProtocolNotes,
  );

  // 3. Build pending protocol / venue notes per unique record
  const pendingNotesByRecordId = new Map<string, PendingZoteroProtocolNote>();
  if (writeProtocolNotes) {
    for (let idx = 0; idx < request.items.length; idx += 1) {
      const item = request.items[idx];
      const record = upsertedPerItem[idx];
      if (!record) continue;
      const sanitizedRecordTitle =
        sanitizeLookupAcademicText(record.title) ||
        sanitizeLookupAcademicText(item.title) ||
        cleanDisplayDoi(record.doi) ||
        record.title;
      const noteText = buildItemNoteMarkdown({
        title: sanitizedRecordTitle,
        doi: record.doi || undefined,
        isRetracted: item.isRetracted,
        editorialAlertLabels: item.editorialAlertLabels,
        protocolNotesMarkdown: item.protocolNotesMarkdown,
        venueMetricNote: item.venueMetricNote,
      });
      if (!noteText) continue;

      const existingNote = pendingNotesByRecordId.get(record.id);
      if (!existingNote || noteText.length > existingNote.noteText.length) {
        pendingNotesByRecordId.set(record.id, {
          recordId: record.id,
          ...(record.doi ? { doi: record.doi } : {}),
          title: sanitizedRecordTitle,
          noteText,
        });
      }
    }
  }
  const pendingNotes = Array.from(pendingNotesByRecordId.values());
  const plannedNotesCount = pendingNotes.length;

  const plannedPdfAttachments = attachLocalPdfs
    ? uniqueRecords.filter((rec) => Boolean(rec.pdfPath && existsSync(rec.pdfPath)))
        .length
    : 0;

  // 4. Always generate lossless .ris and CSL-JSON Zotero-compatible bundles
  const exportEntries: LookupZoteroExportBundleEntry[] = uniqueRecords.map(
    (rec) => {
      const cleanRecTitle =
        sanitizeLookupAcademicText(rec.title) ||
        cleanDisplayDoi(rec.doi) ||
        "Untitled";
      const cleanRecJournal = sanitizeLookupAcademicText(rec.journal);
      const cleanRecAbstract = sanitizeLookupAcademicText(rec.abstract);
      const cleanRecAuthors = rec.authors
        .map((author) => sanitizeLookupAcademicText(author))
        .filter(Boolean);
      const matchedItems = itemsByRecordId.get(rec.id);
      const recordTags =
        matchedItems && matchedItems.length > 0
          ? assembleLookupZoteroTags(
              matchedItems.map((it) => ({
                ...it,
                doi: it.doi || rec.doi,
              })),
              request.extraTags,
              writeProtocolNotes,
            )
          : plannedTags;

      return {
        citation: {
          id: rec.id,
          title: cleanRecTitle,
          authors: cleanRecAuthors,
          ...(cleanRecJournal ? { journal: cleanRecJournal } : {}),
          ...(rec.year !== undefined ? { year: rec.year } : {}),
          ...(rec.doi ? { doi: rec.doi } : {}),
          ...(rec.url ? { url: sanitizeRisFieldValue(rec.url) } : {}),
          ...(rec.volume ? { volume: sanitizeRisFieldValue(rec.volume) } : {}),
          ...(rec.issue ? { issue: sanitizeRisFieldValue(rec.issue) } : {}),
          ...(rec.pages ? { pages: sanitizeRisFieldValue(rec.pages) } : {}),
        },
        ...(cleanRecAbstract ? { abstract: cleanRecAbstract } : {}),
        tags: recordTags,
      };
    },
  );
  const fallbackRisExport = buildLookupZoteroRisExport(exportEntries);
  const fallbackCslJsonExport = buildLookupZoteroCslJsonExport(exportEntries);

  // 5. Fail-soft probe of local Zotero status
  let zoteroInstalled = false;
  let zoteroRunning = false;
  let zoteroWritable = false;
  let fallbackReason: string | undefined;

  try {
    const status = await store.zoteroStatus();
    zoteroInstalled = Boolean(status.installed);
    zoteroRunning = Boolean(status.running);
    zoteroWritable =
      zoteroInstalled &&
      zoteroRunning &&
      (status.write === true || status.write === "yes");
    if (!zoteroWritable && typeof status.next === "string" && status.next.trim()) {
      fallbackReason = status.next.trim();
    }
  } catch (err) {
    zoteroInstalled = Boolean(detectZoteroExecutable());
    zoteroRunning = false;
    zoteroWritable = false;
    fallbackReason = err instanceof Error ? err.message : undefined;
  }

  // 6a. Writable Zotero -> generate mandatory dry-run approvalToken
  if (zoteroWritable) {
    try {
      const dryRunPreview = await store.zoteroPreviewSave({
        recordIds: plannedRecordIds,
        ...(collection ? { collection } : {}),
        tags: plannedTags,
        existingPdf: attachLocalPdfs ? "add" : "skip",
      });

      pruneExpiredLookupZoteroSyncs();
      pendingLookupSyncByToken.set(dryRunPreview.approvalToken, {
        approvalToken: dryRunPreview.approvalToken,
        store,
        plannedRecordIds,
        plannedTags,
        ...(collection ? { collection } : {}),
        notes: pendingNotes,
        expiresAtMs: Date.now() + LOOKUP_ZOTERO_APPROVAL_TTL_MS,
      });

      const previewSummaryMarkdown = buildPreviewSummaryMarkdown({
        zoteroInstalled,
        zoteroRunning,
        zoteroWritable: true,
        collection,
        records: uniqueRecords,
        retractedTitles: uniquePreservingOrder(retractedTitles),
        plannedTags,
        plannedPdfAttachments,
        plannedNotesCount,
        dryRunLines: dryRunPreview.summaryLines,
      });

      return {
        ok: true,
        zoteroInstalled,
        zoteroRunning,
        zoteroWritable: true,
        approvalToken: dryRunPreview.approvalToken,
        plannedRecordIds,
        plannedTags,
        plannedNotesCount,
        plannedPdfAttachments,
        previewSummaryMarkdown,
        fallbackRisExport,
        fallbackCslJsonExport,
        message: `已生成 ${plannedRecordIds.length} 篇文献的 Zotero 双向增量同步 Dry-Run 预览（含 ${plannedPdfAttachments} 份本地 PDF 与 ${plannedNotesCount} 条步骤/指标笔记），请确认授权后写入。`,
      };
    } catch (err) {
      zoteroWritable = false;
      fallbackReason =
        err instanceof Error ? err.message : "生成 Zotero 写入预检失败";
    }
  }

  // 6b. Zotero closed / not installed / read-only -> graceful staged + RIS/CSL-JSON fallback
  const previewSummaryMarkdown = buildPreviewSummaryMarkdown({
    zoteroInstalled,
    zoteroRunning,
    zoteroWritable: false,
    collection,
    records: uniqueRecords,
    retractedTitles: uniquePreservingOrder(retractedTitles),
    plannedTags,
    plannedPdfAttachments,
    plannedNotesCount,
    fallbackReason,
  });

  const stateHint = !zoteroInstalled
    ? "当前未安装 Zotero 桌面端"
    : !zoteroRunning
      ? "本地 Zotero 桌面端尚未启动"
      : "本地 Zotero 尚未开启写入授权";

  return {
    ok: true,
    zoteroInstalled,
    zoteroRunning,
    zoteroWritable: false,
    plannedRecordIds,
    plannedTags,
    plannedNotesCount,
    plannedPdfAttachments,
    previewSummaryMarkdown,
    fallbackRisExport,
    fallbackCslJsonExport,
    message: `${stateHint}：已将 ${plannedRecordIds.length} 篇已核验文献无损暂存至 Illuminate 统一文献库，并生成一键可导入 Zotero 的 .ris / CSL-JSON 兼容包。`,
  };
}

function resolveZoteroTargetForNote(params: {
  note: PendingZoteroProtocolNote;
  plannedRecordIds: readonly string[];
  saveData: Record<string, unknown>;
  latestRecords: readonly UnifiedLiteratureRecord[];
}): string | undefined {
  const { note, plannedRecordIds, saveData, latestRecords } = params;
  const targetNormDoi = normalizeDoi(note.doi);
  const targetNormTitle = sanitizeLookupAcademicText(note.title)
    .normalize("NFKC")
    .toLowerCase();

  if (Array.isArray(saveData.rows)) {
    for (const rawRow of saveData.rows) {
      if (!rawRow || typeof rawRow !== "object") continue;
      const row = rawRow as Record<string, unknown>;
      const rowKey =
        (typeof row.item === "string" && row.item.trim()) ||
        (typeof row.key === "string" && row.key.trim()) ||
        "";
      if (!rowKey) continue;

      const rowDoi = normalizeDoi(
        typeof row.doi === "string" ? row.doi : undefined,
      );
      if (targetNormDoi && rowDoi && rowDoi === targetNormDoi) {
        return rowKey;
      }
      const rowTitle =
        typeof row.title === "string"
          ? sanitizeLookupAcademicText(row.title).normalize("NFKC").toLowerCase()
          : "";
      if (targetNormTitle && rowTitle && rowTitle === targetNormTitle) {
        return rowKey;
      }
    }

    // Positional fallback when rows align 1:1 with plannedRecordIds
    const recordIndex = plannedRecordIds.indexOf(note.recordId);
    if (recordIndex >= 0 && saveData.rows.length === plannedRecordIds.length) {
      const positional = saveData.rows[recordIndex];
      if (positional && typeof positional === "object") {
        const row = positional as Record<string, unknown>;
        const rowKey =
          (typeof row.item === "string" && row.item.trim()) ||
          (typeof row.key === "string" && row.key.trim()) ||
          "";
        if (rowKey) return rowKey;
      }
    }
  }

  const matchedRecord = latestRecords.find(
    (rec) =>
      rec.id === note.recordId ||
      (targetNormDoi && normalizeDoi(rec.doi) === targetNormDoi),
  );
  if (matchedRecord?.zoteroKey?.trim()) {
    return matchedRecord.zoteroKey.trim();
  }

  if (note.doi?.trim()) {
    return cleanDisplayDoi(note.doi);
  }

  return undefined;
}

export async function commitLookupZoteroSync(
  store: LookupZoteroSyncStore,
  approvalToken: string,
): Promise<LookupZoteroSyncCommitResult> {
  if (typeof approvalToken !== "string" || !approvalToken.trim()) {
    throw new Error("缺少有效的 Zotero 同步授权确认令牌。");
  }
  const cleanToken = approvalToken.trim();

  pruneExpiredLookupZoteroSyncs();
  const pending = pendingLookupSyncByToken.get(cleanToken);
  if (!pending || pending.store !== store) {
    throw new Error(
      "Zotero 同步授权令牌无效或已过期，请先生成同步变更预览（Dry-Run）并确认授权后再提交。",
    );
  }
  // Enforce single-use authorization token before executing side effects
  pendingLookupSyncByToken.delete(cleanToken);

  const saveData = await store.zoteroCommitSave(cleanToken);

  let committedCount = pending.plannedRecordIds.length;
  if (Array.isArray(saveData?.rows) && saveData.rows.length > 0) {
    const validRows = saveData.rows.filter((rawRow) => {
      if (!rawRow || typeof rawRow !== "object") return false;
      const row = rawRow as Record<string, unknown>;
      return row.kind !== "error" && !row.error;
    });
    if (validRows.length > 0) {
      committedCount = validRows.length;
    }
  }

  let attachedNotesCount = 0;
  const noteWarnings: string[] = [];

  if (
    pending.notes.length > 0 &&
    typeof store.zoteroPreviewEdit === "function" &&
    typeof store.zoteroCommitEdit === "function"
  ) {
    const latestRecords = await store.listRecords().catch(() => []);

    for (const note of pending.notes) {
      let targetIdentifier = resolveZoteroTargetForNote({
        note,
        plannedRecordIds: pending.plannedRecordIds,
        saveData: saveData ?? {},
        latestRecords,
      });

      if (!targetIdentifier && typeof store.zoteroItems === "function") {
        try {
          const queried = await store.zoteroItems({
            query: note.title,
            limit: 5,
          });
          const hit = queried.items.find(
            (it) =>
              it.key.trim() &&
              sanitizeLookupAcademicText(it.title)
                .normalize("NFKC")
                .toLowerCase() ===
                sanitizeLookupAcademicText(note.title)
                  .normalize("NFKC")
                  .toLowerCase(),
          );
          if (hit) {
            targetIdentifier = hit.key.trim();
          }
        } catch {
          // Best-effort title lookup fallback when paper has no DOI.
        }
      }

      if (!targetIdentifier) {
        noteWarnings.push(`《${note.title}》缺少可定位的 Zotero 条目键值`);
        continue;
      }

      try {
        const notePreview = await store.zoteroPreviewEdit({
          action: "note",
          item: targetIdentifier,
          items: [targetIdentifier],
          text: note.noteText,
        });
        await store.zoteroCommitEdit(notePreview.approvalToken);
        attachedNotesCount += 1;
      } catch (err) {
        noteWarnings.push(
          `《${note.title}》实验步骤笔记挂载未成功（${err instanceof Error ? err.message : String(err)}）`,
        );
      }
    }
  }

  const noteSuffix =
    attachedNotesCount > 0
      ? `，并成功附加 ${attachedNotesCount} 条实验步骤/期刊指标子笔记`
      : "";
  const warningSuffix =
    noteWarnings.length > 0 ? `（提示：${noteWarnings.join("；")}）` : "";

  return {
    ok: true,
    committedCount,
    attachedNotesCount,
    message: `已按您的授权将 ${committedCount} 篇文献增量写入本地 Zotero${noteSuffix}。${warningSuffix}`.trim(),
  };
}
