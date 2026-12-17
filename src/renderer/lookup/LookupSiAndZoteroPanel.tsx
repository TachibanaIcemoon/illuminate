import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  CompoundSpectralFingerprint,
  LiteratureDrawHandoffPayload,
  LookupZoteroSyncCommitResult,
  LookupZoteroSyncDryRunResult,
  LookupZoteroSyncItemInput,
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
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { downloadText } from "../utils/download";

const CHEMICAL_ROLE_LABELS: Readonly<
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

export interface LookupSiAndTableCardProps {
  readonly projectId: string;
  readonly sources: ReadonlyArray<LookupSiSourceInput>;
  readonly onNavigateWorkspace?: (ws: string, sub?: string) => void;
  readonly onFeedback?: (message: string) => void;
}

export function LookupSiAndTableCard({
  projectId,
  sources,
  onNavigateWorkspace,
  onFeedback,
}: LookupSiAndTableCardProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  const [pasteDrawerOpen, setPasteDrawerOpen] = useState<boolean>(false);
  const [customSiText, setCustomSiText] = useState<string>("");
  const [selectedDrawKey, setSelectedDrawKey] = useState<string>("");
  const [selectedTableIdx, setSelectedTableIdx] = useState<number>(0);
  const [localNotice, setLocalNotice] = useState<string>("");

  const notify = useCallback(
    (msg: string) => {
      setLocalNotice(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  const effectiveSources = useMemo<LookupSiSourceInput[]>(() => {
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
  }, [customSiText, sources]);

  const { fingerprints, reconstructedTables, drawCandidates } = useMemo(
    () => extractSiAndTableArtifacts(effectiveSources),
    [effectiveSources],
  );

  const activeDrawTarget = useMemo<DrawCandidateTarget | undefined>(
    () =>
      drawCandidates.find((c) => c.key === selectedDrawKey) ??
      drawCandidates[0],
    [drawCandidates, selectedDrawKey],
  );

  const activeTable = useMemo<ReconstructedPdfTable | undefined>(
    () =>
      reconstructedTables[
        Math.min(
          Math.max(0, selectedTableIdx),
          Math.max(0, reconstructedTables.length - 1),
        )
      ],
    [reconstructedTables, selectedTableIdx],
  );

  const handleHandoffSpectrum = useCallback(
    (subset?: readonly CompoundSpectralFingerprint[]) => {
      const targetList = subset && subset.length > 0 ? subset : fingerprints;
      if (targetList.length === 0) {
        notify("当前尚未提取到 SI 谱学表征指纹（1H/13C NMR、HRMS 或 HPLC tR）。");
        return;
      }
      triggerSpectrumFingerprintHandoff({
        projectId,
        fingerprints: targetList,
        onNavigateWorkspace,
      });
      notify(
        `已将 ${targetList.length} 组 SI 谱学表征指纹送入 /spectrum 谱图比对工作台。`,
      );
    },
    [fingerprints, notify, onNavigateWorkspace, projectId],
  );

  const handleHandoffDraw = useCallback(
    (overrideTarget?: DrawCandidateTarget) => {
      const target = overrideTarget ?? activeDrawTarget;
      if (!target) {
        notify("当前尚未识别到可送入二维绘图的化学结构式 SMILES。");
        return;
      }
      triggerDrawSmilesHandoff({
        target,
        onNavigateWorkspace,
      });
      notify(`已将「${scrub(target.label)}」SMILES 送入 /draw 二维化学绘图台。`);
    },
    [activeDrawTarget, notify, onNavigateWorkspace, scrub],
  );

  const handleDownloadReconstructedCsv = useCallback(() => {
    if (!activeTable) return;
    const safeName =
      (activeTable.caption || activeTable.paperTitle || "文献重构筛选表")
        .replace(/[^\w\u4e00-\u9fff-]+/g, "-")
        .slice(0, 48) || "reconstructed-table";
    const csvWithBom = activeTable.csvText.startsWith("\uFEFF")
      ? activeTable.csvText
      : `\uFEFF${activeTable.csvText}`;
    downloadText(`${safeName}.csv`, csvWithBom, "text/csv;charset=utf-8");
    notify(`已下载重构筛选表《${scrub(activeTable.caption || safeName)}.csv》。`);
  }, [activeTable, notify, scrub]);

  return (
    <section
      className="paper-lookup-glass-panel"
      data-testid="paper-lookup-si-table-card"
      aria-label="SI 谱学表征指纹与化学结构式重构筛选表面板"
    >
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="spectrum" size={16} />
          <strong>
            SI 谱学表征指纹（NMR / HRMS / HPLC）与化学结构式重构筛选表
          </strong>
          <span className="paper-lookup-badge paper-lookup-badge--source">
            谱学指纹 {fingerprints.length} 组
          </span>
          <span className="paper-lookup-badge paper-lookup-badge--page">
            化学结构 {drawCandidates.length} 项 · 重构表{" "}
            {reconstructedTables.length} 张
          </span>
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            className="paper-lookup-action-btn"
            onClick={() => setPasteDrawerOpen((prev) => !prev)}
          >
            <Icon name="compose" size={12} />
            <span>
              {pasteDrawerOpen
                ? "收起手动粘贴框"
                : "粘贴 SI 表征 / 筛选表片段解析"}
            </span>
          </button>
        </div>
      </div>

      {pasteDrawerOpen && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <textarea
            className="paper-lookup-verifier-textarea"
            style={{ minHeight: 78 }}
            aria-label="补充材料 SI 或筛选表原文输入框"
            placeholder="粘贴论文 Experimental / Supporting Information 段落（如 1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H)... HRMS... HPLC tR = 8.42 min 或 Entry | Substrate | Catalyst | Yield % 表格）即时结构化提取…"
            value={customSiText}
            onChange={(e) => setCustomSiText(e.target.value)}
          />
        </div>
      )}

      {localNotice && (
        <div
          style={{
            fontSize: 12,
            color: "var(--system-blue-strong)",
            fontWeight: 560,
          }}
          role="status"
        >
          {localNotice}
        </div>
      )}

      {/* Sub-section 1: SI Spectral Fingerprints -> /spectrum */}
      <div
        className="paper-lookup-trace-step"
        aria-label="SI 谱学表征指纹提取区"
      >
        <div className="paper-lookup-matrix-toolbar">
          <div className="paper-lookup-hit-title-group">
            <span className="paper-lookup-trace-step-num">
              1 · SI 谱学表征指纹（1H NMR / 13C NMR / HRMS / HPLC tR）
            </span>
          </div>
          <button
            type="button"
            data-testid="paper-lookup-handoff-spectrum"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            disabled={fingerprints.length === 0}
            onClick={() => handleHandoffSpectrum()}
          >
            <Icon name="spectrum" size={13} />
            <span>送入 /spectrum 谱图比对 ({fingerprints.length})</span>
          </button>
        </div>

        {fingerprints.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--graphite)" }}>
            当前所选论文正文中暂未检出 `1H NMR` / `13C NMR` / `HRMS` / `HPLC tR`
            表征数据；可导入关联 SI PDF 或点击右上角粘贴 SI 表征段落即时提取。
          </div>
        ) : (
          <div className="paper-lookup-hit-list">
            {fingerprints.map((fp) => (
              <div
                key={fp.id}
                className="paper-lookup-snowball-item"
                data-testid="paper-lookup-si-fingerprint-item"
              >
                <div className="paper-lookup-hit-top">
                  <div className="paper-lookup-hit-title-group">
                    <strong>{scrub(fp.compoundName)}</strong>
                    <span className="paper-lookup-badge paper-lookup-badge--page">
                      {fp.sourceRef}
                    </span>
                    {fp.smiles && (
                      <code className="paper-lookup-executed-pill">
                        {fp.smiles}
                      </code>
                    )}
                    <small style={{ color: "var(--graphite)" }}>
                      {scrub(fp.paperTitle)}
                    </small>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    fontSize: 12,
                    lineHeight: 1.5,
                  }}
                >
                  {fp.h1Nmr && (
                    <div>
                      <span className="paper-lookup-badge paper-lookup-badge--source">
                        1H NMR
                        {fp.h1Nmr.frequencyMhz
                          ? ` · ${fp.h1Nmr.frequencyMhz} MHz`
                          : ""}
                        {fp.h1Nmr.solvent ? ` · ${fp.h1Nmr.solvent}` : ""}
                      </span>{" "}
                      <span>
                        δ{" "}
                        {fp.h1Nmr.shifts
                          .map((s) => {
                            const detail = [
                              s.multiplicity ?? "",
                              s.couplingHz && s.couplingHz.length > 0
                                ? `J = ${s.couplingHz.join(", ")} Hz`
                                : "",
                              typeof s.integrationH === "number"
                                ? `${s.integrationH}H`
                                : "",
                            ]
                              .filter(Boolean)
                              .join(", ");
                            return `${s.deltaPpm.toFixed(2)}${detail ? ` (${detail})` : ""}`;
                          })
                          .join(", ")}
                      </span>
                    </div>
                  )}

                  {fp.c13Nmr && (
                    <div>
                      <span className="paper-lookup-badge paper-lookup-badge--source">
                        13C NMR
                        {fp.c13Nmr.frequencyMhz
                          ? ` · ${fp.c13Nmr.frequencyMhz} MHz`
                          : ""}
                        {fp.c13Nmr.solvent ? ` · ${fp.c13Nmr.solvent}` : ""}
                      </span>{" "}
                      <span>
                        δ {fp.c13Nmr.shiftsPpm.join(", ")} ppm
                      </span>
                    </div>
                  )}

                  {fp.hrms && (
                    <div>
                      <span className="paper-lookup-badge paper-lookup-badge--doi">
                        HRMS
                        {fp.hrms.ionMode ? ` (${fp.hrms.ionMode})` : ""}
                      </span>{" "}
                      <span>
                        {fp.hrms.formula ? `${fp.hrms.formula} · ` : ""}
                        calcd {fp.hrms.calcMz ?? "—"}, found{" "}
                        {fp.hrms.foundMz ?? "—"}
                        {typeof fp.hrms.ppmError === "number"
                          ? ` (误差 ${fp.hrms.ppmError.toFixed(2)} ppm)`
                          : ""}
                      </span>
                    </div>
                  )}

                  {fp.hplcRetention && (
                    <div>
                      <span className="paper-lookup-badge paper-lookup-badge--oa">
                        HPLC tR
                      </span>{" "}
                      <span>
                        tR = {fp.hplcRetention.retentionTimeMin} min
                        {fp.hplcRetention.column
                          ? ` · ${fp.hplcRetention.column}`
                          : ""}
                        {fp.hplcRetention.mobilePhase
                          ? ` · ${fp.hplcRetention.mobilePhase}`
                          : ""}
                        {typeof fp.hplcRetention.wavelengthNm === "number"
                          ? ` · UV ${fp.hplcRetention.wavelengthNm} nm`
                          : ""}
                        {typeof fp.hplcRetention.eePercent === "number"
                          ? ` · ${fp.hplcRetention.eePercent}% ee`
                          : ""}
                      </span>
                    </div>
                  )}

                  {fp.irCm1 && fp.irCm1.length > 0 && (
                    <div>
                      <span className="paper-lookup-badge">IR</span>{" "}
                      <span>νmax = {fp.irCm1.join(", ")} cm⁻¹</span>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Sub-section 2: Recognized Chemical Entities (SMILES) & Reconstructed Tables -> /draw */}
      <div
        className="paper-lookup-trace-step"
        aria-label="化学结构式 SMILES 与重构筛选表区"
      >
        <div className="paper-lookup-matrix-toolbar">
          <div className="paper-lookup-hit-title-group">
            <span className="paper-lookup-trace-step-num">
              2 · 化学结构式 SMILES 识别与重构条件筛选表
            </span>
          </div>

          <div className="paper-lookup-matrix-actions">
            <button
              type="button"
              data-testid="paper-lookup-download-table-csv"
              className="paper-lookup-action-btn"
              disabled={!activeTable}
              onClick={handleDownloadReconstructedCsv}
            >
              <Icon name="document" size={12} />
              <span>下载重构表 CSV</span>
            </button>

            <button
              type="button"
              data-testid="paper-lookup-handoff-draw"
              className="paper-lookup-action-btn paper-lookup-action-btn--primary"
              disabled={!activeDrawTarget}
              onClick={() => handleHandoffDraw()}
            >
              <Icon name="drawing" size={13} />
              <span>
                送入 /draw 二维绘图
                {activeDrawTarget ? `（${scrub(activeDrawTarget.label)}）` : ""}
              </span>
            </button>
          </div>
        </div>

        {drawCandidates.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--graphite)" }}>
            暂未在当前原文片段检出标准化学名称或反应物结构词条。
          </div>
        ) : (
          <div
            className="paper-lookup-chips-row"
            role="listbox"
            aria-label="已识别化学结构式 SMILES 候选列表"
          >
            {drawCandidates.slice(0, 14).map((cand) => {
              const isSelected = activeDrawTarget?.key === cand.key;
              return (
                <button
                  key={cand.key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className="paper-lookup-query-chip"
                  data-active={isSelected ? "true" : undefined}
                  title={`${cand.roleLabel} · ${cand.reactionSmiles || cand.smiles} · ${cand.sourceRef}`}
                  onClick={() => setSelectedDrawKey(cand.key)}
                >
                  <strong>{scrub(cand.label)}</strong>
                  <span style={{ opacity: 0.75 }}>({cand.roleLabel})</span>
                  <code style={{ fontSize: 10.5 }}>
                    {cand.reactionSmiles || cand.smiles}
                  </code>
                </button>
              );
            })}
          </div>
        )}

        {reconstructedTables.length > 0 && activeTable && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {reconstructedTables.length > 1 && (
              <div className="paper-lookup-chips-row">
                {reconstructedTables.map((tbl, idx) => (
                  <button
                    key={tbl.id}
                    type="button"
                    className="paper-lookup-query-chip"
                    data-active={idx === selectedTableIdx ? "true" : undefined}
                    onClick={() => setSelectedTableIdx(idx)}
                  >
                    <span>
                      {scrub(tbl.caption || `重构表 #${idx + 1}`)} (p.
                      {tbl.pageNumber})
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="paper-lookup-web-meta-line">
              <strong>{scrub(activeTable.caption)}</strong>
              <span>· {scrub(activeTable.paperTitle)}</span>
              <span>· 第 {activeTable.pageNumber} 页</span>
              {activeTable.reactionEntries.length > 0 && (
                <span className="paper-lookup-badge paper-lookup-badge--oa">
                  结构化反应条目 {activeTable.reactionEntries.length} 行
                </span>
              )}
            </div>

            <div className="paper-lookup-table-wrap">
              <table
                className="paper-lookup-table"
                style={{ minWidth: 520 }}
              >
                <thead>
                  <tr>
                    {activeTable.headers.map((header, hIdx) => (
                      <th key={hIdx}>{scrub(header)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {activeTable.rows.slice(0, 12).map((row, rIdx) => (
                    <tr key={rIdx}>
                      {activeTable.headers.map((_, cIdx) => (
                        <td key={cIdx}>{scrub(row[cIdx] ?? "")}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

// ============================================================================
// Direction 6: Local Zotero Bidirectional Incremental Writeback & Dry-Run Sync
// ============================================================================

function parseExtraTagsInput(raw: string): string[] {
  return raw
    .split(/[,，;；\n]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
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

export interface LookupZoteroSyncCardProps {
  readonly items: readonly LookupZoteroSyncItemInput[];
  readonly literature?: Partial<LiteratureAPI>;
  readonly initialCollection?: string;
  readonly initialExtraTagsInput?: string;
  readonly initialDryRunResult?: LookupZoteroSyncDryRunResult;
  readonly initialCommitResult?: LookupZoteroSyncCommitResult;
  readonly onFeedback?: (message: string) => void;
}

export function LookupZoteroSyncCard({
  items,
  literature,
  initialCollection = "",
  initialExtraTagsInput = "",
  initialDryRunResult,
  initialCommitResult,
  onFeedback,
}: LookupZoteroSyncCardProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  const [collection, setCollection] = useState<string>(initialCollection);
  const [extraTagsInput, setExtraTagsInput] = useState<string>(
    initialExtraTagsInput,
  );
  const [attachLocalPdfs, setAttachLocalPdfs] = useState<boolean>(true);
  const [writeProtocolNotes, setWriteProtocolNotes] = useState<boolean>(true);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [committing, setCommitting] = useState<boolean>(false);
  const [dryRunResult, setDryRunResult] = useState<
    LookupZoteroSyncDryRunResult | undefined
  >(initialDryRunResult);
  const [commitResult, setCommitResult] = useState<
    LookupZoteroSyncCommitResult | undefined
  >(initialCommitResult);
  const [statusNotice, setStatusNotice] = useState<string>("");

  const notify = useCallback(
    (msg: string) => {
      setStatusNotice(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  const resolvedLiterature = useMemo<Partial<LiteratureAPI> | undefined>(
    () =>
      literature ??
      (typeof window !== "undefined"
        ? window.illuminate?.literature
        : undefined),
    [literature],
  );

  const buildRequest = useCallback(
    (): LookupZoteroSyncRequest => ({
      items,
      collection: collection.trim() || undefined,
      extraTags: parseExtraTagsInput(extraTagsInput),
      attachLocalPdfs,
      writeProtocolNotes,
    }),
    [attachLocalPdfs, collection, extraTagsInput, items, writeProtocolNotes],
  );

  const handleRunDryRunPreview = useCallback(async () => {
    if (items.length === 0) {
      notify("当前没有可同步至 Zotero 的文献条目。");
      return;
    }
    setPreviewLoading(true);
    setCommitResult(undefined);
    try {
      const request = buildRequest();
      const res = await executeZoteroDryRunPreview({
        request,
        literature: resolvedLiterature,
      });
      setDryRunResult(res);
      notify(res.message);
    } catch (cause) {
      notify(
        cause instanceof Error
          ? `生成 Zotero 变更预览失败：${cause.message}`
          : "生成 Zotero 变更预览失败。",
      );
    } finally {
      setPreviewLoading(false);
    }
  }, [buildRequest, items.length, notify, resolvedLiterature]);

  const handleCommitToZotero = useCallback(async () => {
    if (!dryRunResult?.zoteroWritable || !dryRunResult.approvalToken) {
      notify("请先生成可写 Zotero 变更预览并获取授权令牌。");
      return;
    }
    setCommitting(true);
    try {
      const committed = await executeZoteroAuthorizedCommit({
        approvalToken: dryRunResult.approvalToken,
        literature: resolvedLiterature,
      });
      setCommitResult(committed);
      notify(committed.message);
    } catch (cause) {
      notify(
        cause instanceof Error
          ? `写入本地 Zotero 失败：${cause.message}`
          : "写入本地 Zotero 未完成。",
      );
    } finally {
      setCommitting(false);
    }
  }, [dryRunResult, notify, resolvedLiterature]);

  const handleExportCompatibleBundle = useCallback(
    (format: "ris" | "csljson") => {
      const activeDryRun =
        dryRunResult ?? buildClientFallbackZoteroDryRun(buildRequest());
      if (format === "ris") {
        downloadText(
          "Illuminate-Zotero-Sync.ris",
          activeDryRun.fallbackRisExport,
          "application/x-research-info-systems;charset=utf-8",
        );
        notify("已导出 Zotero 兼容包 (.ris)。");
      } else {
        downloadText(
          "Illuminate-Zotero-Sync.csl.json",
          activeDryRun.fallbackCslJsonExport,
          "application/json;charset=utf-8",
        );
        notify("已导出 Zotero 兼容包 (CSL-JSON)。");
      }
    },
    [buildRequest, dryRunResult, notify],
  );

  const retractedCount = useMemo(
    () => items.filter((it) => Boolean(it.isRetracted)).length,
    [items],
  );

  return (
    <section
      className="paper-lookup-verifier-panel"
      data-testid="paper-lookup-zotero-sync-card"
      aria-label="本地 Zotero 双向增量同步与授权预览卡片"
    >
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="library" size={16} />
          <strong>本地 Zotero 双向增量回写与变更预览 (Dry-Run 授权保护)</strong>
          <span className="paper-lookup-badge paper-lookup-badge--source">
            待同步 {items.length} 篇
          </span>
          {retractedCount > 0 && (
            <span className="paper-lookup-badge paper-lookup-badge--retracted">
              ⚠️ 含撤稿预警 {retractedCount} 篇
            </span>
          )}
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            data-testid="paper-lookup-zotero-export-ris"
            className="paper-lookup-action-btn"
            disabled={items.length === 0}
            onClick={() => handleExportCompatibleBundle("ris")}
          >
            <Icon name="import" size={12} />
            <span>一键导出 Zotero 兼容包 (.ris / CSL-JSON)</span>
          </button>

          <button
            type="button"
            data-testid="paper-lookup-zotero-export-csljson"
            className="paper-lookup-action-btn"
            disabled={items.length === 0}
            onClick={() => handleExportCompatibleBundle("csljson")}
          >
            <Icon name="document" size={12} />
            <span>导出 CSL-JSON</span>
          </button>

          <button
            type="button"
            data-testid="paper-lookup-zotero-preview-btn"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            disabled={previewLoading || items.length === 0}
            onClick={() => void handleRunDryRunPreview()}
          >
            <Icon name="check" size={13} />
            <span>
              {previewLoading
                ? "正在生成 Zotero 变更预览…"
                : "生成 Zotero 双向同步变更预览 (Dry-Run)"}
            </span>
          </button>
        </div>
      </div>

      <div className="paper-lookup-scope-row">
        <label className="paper-lookup-field">
          <span>Zotero 分类夹</span>
          <input
            type="text"
            className="paper-lookup-inline-filter"
            style={{ minWidth: 180, height: 31 }}
            aria-label="Zotero 目标分类夹"
            data-testid="paper-lookup-zotero-collection-input"
            placeholder="例如：HMF-选择性氧化课题"
            value={collection}
            onChange={(e) => setCollection(e.target.value)}
          />
        </label>

        <label className="paper-lookup-field" style={{ flex: "1 1 220px" }}>
          <span>附加标签</span>
          <input
            type="text"
            className="paper-lookup-inline-filter"
            style={{ width: "100%", height: 31 }}
            aria-label="Zotero 附加标签"
            data-testid="paper-lookup-zotero-tags-input"
            placeholder="逗号分隔，如：SOTA基准, 精读文献"
            value={extraTagsInput}
            onChange={(e) => setExtraTagsInput(e.target.value)}
          />
        </label>

        <label className="paper-lookup-checkbox">
          <input
            type="checkbox"
            checked={attachLocalPdfs}
            onChange={(e) => setAttachLocalPdfs(e.target.checked)}
          />
          <span>关联本地 PDF 附件</span>
        </label>

        <label className="paper-lookup-checkbox">
          <input
            type="checkbox"
            checked={writeProtocolNotes}
            onChange={(e) => setWriteProtocolNotes(e.target.checked)}
          />
          <span>写入实验步骤卡与指标笔记</span>
        </label>
      </div>

      {statusNotice && (
        <div
          style={{
            fontSize: 12,
            color: "var(--system-blue-strong)",
            fontWeight: 560,
          }}
          role="status"
        >
          {statusNotice}
        </div>
      )}

      {dryRunResult && (
        <div
          className="paper-lookup-ai-card"
          data-testid="paper-lookup-zotero-dryrun-preview"
          aria-label="Zotero 双向同步用户授权预览详情"
        >
          <div className="paper-lookup-ai-card-header">
            <div className="paper-lookup-hit-title-group">
              <strong>Zotero 同步变更预览（需用户确认授权后方可执行写入）</strong>
              {dryRunResult.zoteroWritable ? (
                <span className="paper-lookup-badge paper-lookup-badge--oa">
                  本地 Zotero 已连接且可写
                </span>
              ) : dryRunResult.zoteroInstalled ? (
                <span className="paper-lookup-badge paper-lookup-badge--erratum">
                  {dryRunResult.zoteroRunning
                    ? "Zotero 运行中（只读模式）"
                    : "Zotero 已安装（未启动）"}
                </span>
              ) : (
                <span className="paper-lookup-badge">
                  未连接本地 Zotero（已备妥 .ris / CSL-JSON 兼容包）
                </span>
              )}
              <span className="paper-lookup-badge paper-lookup-badge--page">
                PDF 附件 {dryRunResult.plannedPdfAttachments} 个
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--source">
                步骤/指标笔记 {dryRunResult.plannedNotesCount} 条
              </span>
            </div>

            <div className="paper-lookup-matrix-actions">
              {dryRunResult.zoteroWritable && (
                <button
                  type="button"
                  data-testid="paper-lookup-zotero-commit-btn"
                  className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                  disabled={committing || !dryRunResult.approvalToken}
                  onClick={() => void handleCommitToZotero()}
                >
                  <Icon name="check" size={13} />
                  <span>
                    {committing
                      ? "正在写入本地 Zotero…"
                      : "确认授权写入本地 Zotero"}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div
            className="paper-lookup-chips-row"
            style={{ marginBottom: 8 }}
            aria-label="拟写入 Zotero 标签清单"
          >
            <span className="paper-lookup-chip-label">拟同步标签：</span>
            {dryRunResult.plannedTags.map((tag) => {
              const isRetractTag = tag.includes("撤稿");
              const isDoiTag = tag.includes("DOI");
              const cls = isRetractTag
                ? "paper-lookup-badge paper-lookup-badge--retracted"
                : isDoiTag
                  ? "paper-lookup-badge paper-lookup-badge--doi"
                  : "paper-lookup-badge paper-lookup-badge--source";
              return (
                <span key={tag} className={cls}>
                  {scrub(tag)}
                </span>
              );
            })}
          </div>

          <MarkdownText text={scrub(dryRunResult.previewSummaryMarkdown)} />

          <div
            style={{
              marginTop: 8,
              fontSize: 12,
              color: "var(--graphite)",
            }}
          >
            {scrub(dryRunResult.message)}
          </div>
        </div>
      )}

      {commitResult && (
        <div
          className="paper-lookup-banner"
          style={{ margin: 0 }}
          data-testid="paper-lookup-zotero-commit-result"
          role="status"
        >
          <span>
            ✅ 已完成授权写入：成功同步{" "}
            <strong>{commitResult.committedCount}</strong> 篇题录，附加{" "}
            <strong>{commitResult.attachedNotesCount}</strong> 条实验步骤/指标笔记（
            {scrub(commitResult.message)}）
          </span>
        </div>
      )}
    </section>
  );
}
