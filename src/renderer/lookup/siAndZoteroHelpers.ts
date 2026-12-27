import type {
  CompoundSpectralFingerprint,
  LiteratureDrawHandoffPayload,
  LookupZoteroSyncCommitResult,
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncRequest,
  RecognizedChemicalEntity,
  ReconstructedPdfTable,
} from "../../shared/literature/advancedLookupContracts";
import { formatAcademicCitationBatch } from "../../shared/literature/citationFormatter";
import {
  recognizeChemicalEntitiesInText,
  reconstructTablesFromPlainText,
  requestLiteratureDrawHandoff,
} from "../../shared/literature/pdfTableOcsr";
import {
  extractSpectralFingerprintsFromTexts,
  requestLiteratureSpectrumHandoff,
} from "../../shared/literature/siSpectrumFingerprints";
import type { LiteratureAPI } from "../../shared/literature/types";

export const CHEMICAL_ROLE_LABELS: Readonly<
  Record<RecognizedChemicalEntity["role"] | "reaction", string>
> = {
  substrate: "底物",
  product: "产物",
  catalyst: "催化剂",
  ligand: "配体",
  solvent: "溶剂",
  reagent: "试剂",
  reaction: "反应转化",
};

export interface LookupSiSourceInput {
  readonly sourceRef: string;
  readonly paperId?: string;
  readonly paperTitle: string;
  readonly pageNumber?: number;
  readonly text: string;
}

export interface DrawCandidateTarget {
  readonly key: string;
  readonly label: string;
  readonly roleLabel: string;
  readonly smiles: string;
  readonly reactionSmiles?: string;
  readonly molecularFormula?: string;
  readonly sourceRef: string;
  readonly paperTitle: string;
}

export interface ExtractedSiAndTableArtifacts {
  readonly fingerprints: CompoundSpectralFingerprint[];
  readonly reconstructedTables: ReconstructedPdfTable[];
  readonly drawCandidates: DrawCandidateTarget[];
}

export function buildEffectiveSiSources(
  customSiText: string,
  sources: ReadonlyArray<LookupSiSourceInput>,
): LookupSiSourceInput[] {
  const trimmedCustom = customSiText.trim();
  if (!trimmedCustom) return [...sources];
  return [
    {
      sourceRef: "[手动粘贴 SI]",
      paperTitle: "补充材料 SI / 筛选表片段",
      text: trimmedCustom,
    },
    ...sources,
  ];
}

export function extractSiAndTableArtifacts(
  effectiveSources: ReadonlyArray<LookupSiSourceInput>,
): ExtractedSiAndTableArtifacts {
  const fingerprints = extractSpectralFingerprintsFromTexts(effectiveSources);

  const reconstructedTables: ReconstructedPdfTable[] = [];
  for (const src of effectiveSources) {
    if (!src.text?.trim()) continue;
    const extracted = reconstructTablesFromPlainText({
      paperId: src.paperId,
      paperTitle: src.paperTitle,
      pageNumber: src.pageNumber,
      text: src.text,
    });
    for (const tbl of extracted) {
      reconstructedTables.push(tbl);
    }
  }

  const drawCandidates: DrawCandidateTarget[] = [];
  const seen = new Set<string>();

  for (const tbl of reconstructedTables) {
    const refTag = `[${tbl.paperTitle.slice(0, 24)}${tbl.pageNumber ? ` p.${tbl.pageNumber}` : ""}]`;
    for (const entry of tbl.reactionEntries) {
      const primarySmiles =
        entry.productSmiles || entry.substrateSmiles || entry.reactionSmiles;
      if (!primarySmiles) continue;
      const dedupKey = `${primarySmiles}::${entry.reactionSmiles ?? ""}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const labelParts = [
        entry.substrateName && entry.productName
          ? `${entry.substrateName} → ${entry.productName}`
          : entry.productName ||
            entry.substrateName ||
            `Entry ${entry.entryLabel}`,
        typeof entry.yieldPercent === "number"
          ? `(${entry.yieldPercent}% yield)`
          : "",
      ].filter(Boolean);
      drawCandidates.push({
        key: dedupKey,
        label: labelParts.join(" "),
        roleLabel: entry.reactionSmiles
          ? CHEMICAL_ROLE_LABELS.reaction
          : CHEMICAL_ROLE_LABELS.product,
        smiles: primarySmiles,
        reactionSmiles: entry.reactionSmiles,
        sourceRef: refTag,
        paperTitle: tbl.paperTitle,
      });
    }
  }

  for (const src of effectiveSources) {
    if (!src.text?.trim()) continue;
    const entities = recognizeChemicalEntitiesInText(src.text, src.pageNumber);
    for (const ent of entities) {
      if (!ent.smiles) continue;
      const dedupKey = `${ent.smiles}::`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      drawCandidates.push({
        key: dedupKey,
        label: ent.canonicalName,
        roleLabel: CHEMICAL_ROLE_LABELS[ent.role],
        smiles: ent.smiles,
        molecularFormula: ent.molecularFormula,
        sourceRef: src.sourceRef,
        paperTitle: src.paperTitle,
      });
    }
  }

  return { fingerprints, reconstructedTables, drawCandidates };
}

export function triggerSpectrumFingerprintHandoff(options: {
  readonly projectId: string;
  readonly fingerprints: readonly CompoundSpectralFingerprint[];
  readonly onNavigateWorkspace?: (ws: string, sub?: string) => void;
}): void {
  const payload = {
    projectId: options.projectId,
    fingerprints: options.fingerprints,
    sourceSummary: `${options.fingerprints.length} 组文献 SI 谱学指纹（${options.fingerprints
      .slice(0, 3)
      .map((fp) => `${fp.compoundName} ${fp.sourceRef}`)
      .join("；")}）`,
    createdAt: Date.now(),
  };
  requestLiteratureSpectrumHandoff(payload);
  if (options.onNavigateWorkspace) {
    options.onNavigateWorkspace("spectroscopy", "peak-integration");
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: { skillId: "spectrum", subpageId: "peak-integration" },
      }),
    );
  }
}

export function triggerDrawSmilesHandoff(options: {
  readonly target: DrawCandidateTarget;
  readonly onNavigateWorkspace?: (ws: string, sub?: string) => void;
}): void {
  const payload: LiteratureDrawHandoffPayload = {
    label: options.target.label,
    smiles: options.target.smiles,
    reactionSmiles: options.target.reactionSmiles,
    molecularFormula: options.target.molecularFormula,
    sourceRef: options.target.sourceRef,
    paperTitle: options.target.paperTitle,
    createdAt: Date.now(),
  };
  requestLiteratureDrawHandoff(payload);
  if (options.onNavigateWorkspace) {
    options.onNavigateWorkspace("drawing");
  } else if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: { skillId: "draw" },
      }),
    );
  }
}

export function buildReconstructedTableCsvPayload(
  activeTable: ReconstructedPdfTable,
): {
  readonly safeName: string;
  readonly csvWithBom: string;
} {
  const safeName =
    (activeTable.caption || activeTable.paperTitle || "文献重构筛选表")
      .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
      .slice(0, 48) || "reconstructed-table";
  const csvWithBom = activeTable.csvText.startsWith("\uFEFF")
    ? activeTable.csvText
    : `\uFEFF${activeTable.csvText}`;
  return { safeName, csvWithBom };
}

export function formatH1NmrBadgeLabel(
  h1Nmr: NonNullable<CompoundSpectralFingerprint["h1Nmr"]>,
): string {
  const freq = h1Nmr.frequencyMhz ? ` · ${h1Nmr.frequencyMhz} MHz` : "";
  const solvent = h1Nmr.solvent ? ` · ${h1Nmr.solvent}` : "";
  return `1H NMR${freq}${solvent}`;
}

export function formatH1NmrShiftsText(
  h1Nmr: NonNullable<CompoundSpectralFingerprint["h1Nmr"]>,
): string {
  const shiftsStr = h1Nmr.shifts
    .map((s) => {
      const detail = [
        s.multiplicity ?? "",
        s.couplingHz && s.couplingHz.length > 0
          ? `J = ${s.couplingHz.join(", ")} Hz`
          : "",
        typeof s.integrationH === "number" ? `${s.integrationH}H` : "",
      ]
        .filter(Boolean)
        .join(", ");
      return `${s.deltaPpm.toFixed(2)}${detail ? ` (${detail})` : ""}`;
    })
    .join(", ");
  return `δ ${shiftsStr}`;
}

export function formatC13NmrBadgeLabel(
  c13Nmr: NonNullable<CompoundSpectralFingerprint["c13Nmr"]>,
): string {
  const freq = c13Nmr.frequencyMhz ? ` · ${c13Nmr.frequencyMhz} MHz` : "";
  const solvent = c13Nmr.solvent ? ` · ${c13Nmr.solvent}` : "";
  return `13C NMR${freq}${solvent}`;
}

export function formatC13NmrShiftsText(
  c13Nmr: NonNullable<CompoundSpectralFingerprint["c13Nmr"]>,
): string {
  return `δ ${c13Nmr.shiftsPpm.join(", ")} ppm`;
}

export function formatHrmsBadgeLabel(
  hrms: NonNullable<CompoundSpectralFingerprint["hrms"]>,
): string {
  return `HRMS${hrms.ionMode ? ` (${hrms.ionMode})` : ""}`;
}

export function formatHrmsSummaryText(
  hrms: NonNullable<CompoundSpectralFingerprint["hrms"]>,
): string {
  const formula = hrms.formula ? `${hrms.formula} · ` : "";
  const err =
    typeof hrms.ppmError === "number"
      ? ` (误差 ${hrms.ppmError.toFixed(2)} ppm)`
      : "";
  return `${formula}calcd ${hrms.calcMz ?? "—"}, found ${hrms.foundMz ?? "—"}${err}`;
}

export function formatHplcSummaryText(
  hplc: NonNullable<CompoundSpectralFingerprint["hplcRetention"]>,
): string {
  const col = hplc.column ? ` · ${hplc.column}` : "";
  const mobile = hplc.mobilePhase ? ` · ${hplc.mobilePhase}` : "";
  const uv =
    typeof hplc.wavelengthNm === "number"
      ? ` · UV ${hplc.wavelengthNm} nm`
      : "";
  const ee =
    typeof hplc.eePercent === "number" ? ` · ${hplc.eePercent}% ee` : "";
  return `tR = ${hplc.retentionTimeMin} min${col}${mobile}${uv}${ee}`;
}

// ============================================================================
// Direction 6: Local Zotero Bidirectional Incremental Writeback & Dry-Run Sync
// ============================================================================

export function parseExtraTagsInput(raw: string): string[] {
  return raw
    .split(/[,，;；\n]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function resolveZoteroTagBadgeClass(tag: string): string {
  if (tag.includes("撤稿")) {
    return "paper-lookup-badge paper-lookup-badge--retracted";
  }
  if (tag.includes("DOI")) {
    return "paper-lookup-badge paper-lookup-badge--doi";
  }
  return "paper-lookup-badge paper-lookup-badge--source";
}

export function buildClientFallbackZoteroDryRun(
  request: LookupZoteroSyncRequest,
): LookupZoteroSyncDryRunResult {
  const tagSet = new Set<string>(["Illuminate-Lookup"]);
  for (const tag of request.extraTags ?? []) {
    if (tag.trim()) tagSet.add(tag.trim());
  }
  const hasDoi = request.items.some((it) => Boolean(it.doi?.trim()));
  const hasRetracted = request.items.some((it) => Boolean(it.isRetracted));
  const hasProtocol = request.items.some((it) =>
    Boolean(it.protocolNotesMarkdown?.trim()),
  );
  if (hasDoi) tagSet.add("#已核验DOI");
  if (hasRetracted) tagSet.add("#⚠️撤稿预警");
  if (hasProtocol) tagSet.add("#含实验步骤卡");

  const plannedTags = [...tagSet];
  const plannedPdfAttachments =
    request.attachLocalPdfs !== false
      ? request.items.filter((it) => Boolean(it.localPdfPath?.trim())).length
      : 0;
  const plannedNotesCount =
    request.writeProtocolNotes !== false
      ? request.items.filter(
          (it) =>
            Boolean(it.protocolNotesMarkdown?.trim()) ||
            Boolean(it.venueMetricNote?.trim()),
        ).length
      : 0;

  const citationInputs = request.items.map((it, idx) => ({
    id: it.doi || `zotero-sync-${idx + 1}`,
    title: it.title,
    authors: it.authors,
    journal: it.journal,
    year: it.year,
    volume: it.volume,
    issue: it.issue,
    pages: it.pages,
    doi: it.doi,
    url: it.url,
  }));

  const fallbackRisExport = formatAcademicCitationBatch(citationInputs, "ris");
  const fallbackCslJsonExport = formatAcademicCitationBatch(
    citationInputs,
    "csljson",
  );

  const collectionNote = request.collection?.trim()
    ? `目标分类夹 **\`${request.collection.trim()}\`**`
    : "默认文献库分类";

  return {
    ok: true,
    zoteroInstalled: false,
    zoteroRunning: false,
    zoteroWritable: false,
    plannedRecordIds: request.items.map(
      (it, idx) => it.doi || `staged-record-${idx + 1}`,
    ),
    plannedTags,
    plannedNotesCount,
    plannedPdfAttachments,
    previewSummaryMarkdown: [
      `### Zotero 同步变更预览（离线兼容包就绪）`,
      `- 拟同步题录：**${request.items.length}** 篇（${collectionNote}）`,
      `- 自动标签：${plannedTags.map((t) => `\`${t}\``).join(" · ")}`,
      `- 关联本地 PDF 附件：**${plannedPdfAttachments}** 个 · 附带实验步骤/指标笔记：**${plannedNotesCount}** 条`,
    ].join("\n"),
    fallbackRisExport,
    fallbackCslJsonExport,
    message:
      "当前环境未连接可写本地 Zotero 客户端，已生成无损 .ris 与 CSL-JSON 兼容导入包。",
  };
}

export async function executeZoteroDryRunPreview(options: {
  readonly request: LookupZoteroSyncRequest;
  readonly literature?: Partial<LiteratureAPI>;
}): Promise<LookupZoteroSyncDryRunResult> {
  const resolved =
    options.literature ??
    (typeof window !== "undefined" ? window.illuminate?.literature : undefined);
  if (resolved?.lookupZoteroPreviewSync) {
    return resolved.lookupZoteroPreviewSync(options.request);
  }
  return buildClientFallbackZoteroDryRun(options.request);
}

export async function executeZoteroAuthorizedCommit(options: {
  readonly approvalToken: string;
  readonly literature?: Partial<LiteratureAPI>;
}): Promise<LookupZoteroSyncCommitResult> {
  const resolved =
    options.literature ??
    (typeof window !== "undefined" ? window.illuminate?.literature : undefined);
  if (!resolved?.lookupZoteroCommitSync) {
    throw new Error("当前环境不支持直接写入本地 Zotero，请使用兼容包导出。");
  }
  return resolved.lookupZoteroCommitSync(options.approvalToken);
}
