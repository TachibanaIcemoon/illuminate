import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type {
  AlignedPdfParagraphBlock, AnchoredScientificTerm, PdfParagraphRole,
  PdfPositionedTextAtom, RecognizedChemicalEntity, ReconstructedPdfTable,
} from "../../shared/literature/advancedLookupContracts";
import { foldChemicalSubSupToAscii } from "../../shared/literature/chemicalFormulaTypography";
import {
  buildDesignHandoffFromConditions, extractReactionConditionsFromSources,
  requestLiteratureDesignHandoff, type ConditionExtractionSourceInput,
} from "../../shared/literature/designHandoff";
import { validateCasNumber } from "../../shared/literature/intel/casRegistryValidator";
import {
  recognizeChemicalEntitiesInText, reconstructTablesFromPlainText,
  reconstructTablesFromPositionedItems, requestLiteratureDrawHandoff,
} from "../../shared/literature/pdfTableOcsr";
import type { ExtractedReactionConditionRow } from "../../shared/literature/publicLookupTypes";
import {
  extractSpectralFingerprintsFromTexts, requestLiteratureSpectrumHandoff,
  type CompoundSpectralFingerprint,
} from "../../shared/literature/siSpectrumFingerprints";
import type { Paper } from "../../shared/models";
import { renderScientificText } from "../lookup/lookupViewTypes";
import {
  segmentPdfPageIntoParagraphBlocks, segmentPlainPageTextIntoParagraphBlocks,
  translateAlignedBlocksWithAIOrFallback,
} from "./pdfBilingualAlign";

export const BILINGUAL_ALIGN_SPLIT_ID = "__bilingual_align__" as const;
export const TABLE_OCSR_SPLIT_ID = "__table_ocsr__" as const;
export const BILINGUAL_ALIGN_SPLIT_LABEL = "双语精读对照：本页段落中译与术语锚定" as const;
export const TABLE_OCSR_SPLIT_LABEL = "表格与结构解析：本页 Table CSV 与化学 SMILES" as const;
export type PdfSmartSplitMode = "bilingual" | "table-ocsr";

export interface PdfSyncedSelectionPayload {
  readonly text: string;
  readonly yRatio?: number;
  readonly revision: number;
}

export interface PdfBilingualAndTablePaneProps {
  readonly mode: PdfSmartSplitMode;
  readonly pageNumber: number;
  readonly paper: Paper;
  readonly positionedAtoms: readonly PdfPositionedTextAtom[];
  readonly plainPageText: string;
  readonly onHighlightAnchor: (snippet: string, options?: { readonly pdfYTopRatio?: number }) => void;
  readonly syncedPdfSelection?: PdfSyncedSelectionPayload | null;
  readonly pageHeightPt?: number;
  readonly isExtractingAtoms?: boolean;
  readonly projectId?: string;
  readonly initialActiveBlockId?: string | null;
  readonly initialCopiedBlockId?: string | null;
  readonly initialShowSourceInline?: boolean;
}

const ROLE_LABELS: Readonly<Record<PdfParagraphRole, string>> = {
  title: "论文标题", abstract: "摘要", heading: "章节标题",
  experimental: "实验方法", results: "结果讨论", caption: "图表题注", body: "正文段落",
};
const TERM_CATEGORY_LABELS: Readonly<Record<AnchoredScientificTerm["category"], string>> = {
  catalyst: "催化剂", chemical: "化学物", metric: "指标", method: "方法",
};
const CHEMICAL_ROLE_LABELS: Readonly<Record<RecognizedChemicalEntity["role"], string>> = {
  substrate: "底物", product: "产物", catalyst: "催化剂",
  ligand: "配体", solvent: "溶剂", reagent: "试剂",
};

function dispatchSkillRoute(detail: { readonly skillId: string; readonly subpageId?: string }): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" && typeof CustomEvent === "function") {
    window.dispatchEvent(new CustomEvent("illuminate:skill-route-navigate", { detail }));
  }
}

function normalizeForBlockMatch(raw: string): string {
  return foldChemicalSubSupToAscii(raw)
    .replace(/\ufb01/g, "fi").replace(/\ufb02/g, "fl").replace(/\ufb00/g, "ff")
    .replace(/-\s*\r?\n\s*/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function extractMatchTokens(normalized: string): string[] {
  return normalized ? normalized.split(/\s+/).filter((t) => t.length >= 2 || /[\d\u4e00-\u9fff]/.test(t)) : [];
}

export function matchSyncedSelectionToParagraphBlock(
  blocks: readonly AlignedPdfParagraphBlock[],
  selection: PdfSyncedSelectionPayload | null | undefined,
): AlignedPdfParagraphBlock | null {
  if (!selection || typeof selection.text !== "string" || blocks.length === 0) return null;
  const rawQuery = selection.text.trim();
  if (!rawQuery) return null;
  const normQuery = normalizeForBlockMatch(rawQuery);
  const compactQuery = normQuery.replace(/\s+/g, "");
  if (!compactQuery) return null;
  const queryTokens = extractMatchTokens(normQuery);
  const hasValidY = typeof selection.yRatio === "number" && Number.isFinite(selection.yRatio);

  let bestBlock: AlignedPdfParagraphBlock | null = null;
  let bestScore = -Infinity;

  for (const block of blocks) {
    const normSource = normalizeForBlockMatch(block.sourceText);
    const compactSource = normSource.replace(/\s+/g, "");
    if (!compactSource) continue;

    let inclusionScore = 0;
    if (compactQuery.length >= 3 && (normSource.includes(normQuery) || compactSource.includes(compactQuery))) {
      inclusionScore = 0.65 + 0.15 * Math.min(1, compactQuery.length / Math.max(12, compactSource.length));
    }
    if (compactSource.length >= 4 && (normQuery.includes(normSource) || compactQuery.includes(compactSource))) {
      inclusionScore = Math.max(
        inclusionScore,
        0.55 + 0.15 * Math.min(1, compactSource.length / Math.max(12, compactQuery.length)),
      );
    }

    let tokenOverlapRatio = 0;
    if (queryTokens.length > 0) {
      const sourceTokenSet = new Set(extractMatchTokens(normSource));
      let matchedCount = 0;
      for (const qt of queryTokens) {
        if (sourceTokenSet.has(qt) || (qt.length >= 4 && normSource.includes(qt))) matchedCount += 1;
      }
      tokenOverlapRatio = matchedCount / queryTokens.length;
    }
    if (inclusionScore === 0 && tokenOverlapRatio < 0.2) continue;

    let yScore = 0;
    if (hasValidY) {
      const y = selection.yRatio!;
      const bottomEdge = Math.max(block.pdfYTopRatio, block.pdfYBottomRatio);
      const top = block.pdfYTopRatio - 0.04;
      const bottom = bottomEdge + 0.04;
      if (y >= top && y <= bottom) {
        const center = (block.pdfYTopRatio + bottomEdge) / 2;
        yScore = 0.35 - Math.min(0.1, Math.abs(y - center) * 0.25);
      } else {
        const distOutside = y < top ? top - y : y - bottom;
        yScore = Math.max(-0.2, 0.12 - distOutside * 0.8);
      }
    }

    const totalScore = inclusionScore + tokenOverlapRatio * 0.45 + yScore;
    if (totalScore >= 0.25 && totalScore > bestScore) {
      bestScore = totalScore;
      bestBlock = block;
    }
  }
  return bestBlock;
}

interface FingerprintSummaryPill {
  readonly key: string;
  readonly category: AnchoredScientificTerm["category"];
  readonly catLabel: string;
  readonly valueLabel: string;
}

function summarizeFingerprintPills(fp: CompoundSpectralFingerprint): FingerprintSummaryPill[] {
  const pills: FingerprintSummaryPill[] = [];
  if (fp.h1Nmr) {
    const preview = fp.h1Nmr.shifts.slice(0, 3).map((s) => s.deltaPpm).join(", ");
    const meta = [`${fp.h1Nmr.shifts.length} 峰`, fp.h1Nmr.solvent, preview ? `δ ${preview}` : ""].filter(Boolean).join(" · ");
    pills.push({ key: "h1", category: "method", catLabel: "1H NMR", valueLabel: meta });
  }
  if (fp.c13Nmr) {
    const preview = fp.c13Nmr.shiftsPpm.slice(0, 3).join(", ");
    const meta = [`${fp.c13Nmr.shiftsPpm.length} 峰`, fp.c13Nmr.solvent, preview ? `δ ${preview}` : ""].filter(Boolean).join(" · ");
    pills.push({ key: "c13", category: "method", catLabel: "13C NMR", valueLabel: meta });
  }
  if (fp.hrms) {
    const mzLabel =
      fp.hrms.foundMz !== undefined ? `found ${fp.hrms.foundMz}` : fp.hrms.calcMz !== undefined ? `calcd ${fp.hrms.calcMz}` : "m/z 已提取";
    const meta = [fp.hrms.ionMode, fp.hrms.formula, mzLabel].filter(Boolean).join(" · ");
    pills.push({ key: "hrms", category: "metric", catLabel: "HRMS", valueLabel: meta });
  }
  if (fp.irCm1 && fp.irCm1.length > 0) {
    pills.push({ key: "ir", category: "chemical", catLabel: "IR", valueLabel: `${fp.irCm1.slice(0, 4).join(", ")} cm⁻¹` });
  }
  if (fp.hplcRetention) {
    const ee = fp.hplcRetention.eePercent !== undefined ? ` · ${fp.hplcRetention.eePercent}% ee` : "";
    pills.push({ key: "hplc", category: "catalyst", catLabel: "HPLC tR", valueLabel: `${fp.hplcRetention.retentionTimeMin} min${ee}` });
  }
  return pills;
}

function sanitizeCsvFilename(raw: string): string {
  return (
    raw.trim().replace(/[\\/:*?"<>|\r\n]+/g, "-").replace(/\s+/g, "_").replace(/-+/g, "-").slice(0, 56) || "pdf-table"
  );
}

function triggerCsvDownload(csvText: string, filename: string): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    const blob = new Blob([`\uFEFF${csvText}`], { type: "text/csv;charset=utf-8;" });
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return false;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

function buildConditionSourcesForTable(
  table: ReconstructedPdfTable, paper: Paper, paperTitle: string, pageNumber: number, plainPageText: string,
): ConditionExtractionSourceInput[] {
  const sources: ConditionExtractionSourceInput[] = [];
  const baseMeta = { paperTitle, doi: paper.doi, paperId: paper.id, pageNumber };

  table.reactionEntries.forEach((entry, idx) => {
    const parts: string[] = [];
    if (table.caption) parts.push(table.caption);
    if (entry.substrateName && entry.productName) parts.push(`conversion of ${entry.substrateName} to ${entry.productName}`);
    if (entry.catalyst) parts.push(`catalyst ${entry.catalyst}`);
    if (entry.solvent) parts.push(`in ${entry.solvent}`);
    if (entry.temperatureRaw) {
      parts.push(/(?:°\s*C|℃|\bK\b|r\.t\.|reflux)/i.test(entry.temperatureRaw) ? entry.temperatureRaw : `${entry.temperatureRaw} °C`);
    } else if (typeof entry.temperatureC === "number") {
      parts.push(`${entry.temperatureC} °C`);
    }
    if (entry.timeRaw) {
      parts.push(/(?:h|hr|min|小时|分钟)/i.test(entry.timeRaw) ? entry.timeRaw : `${entry.timeRaw} h`);
    } else if (typeof entry.timeHours === "number") {
      parts.push(`${entry.timeHours} h`);
    }
    if (typeof entry.yieldPercent === "number") parts.push(`${entry.yieldPercent}% yield`);
    if (typeof entry.selectivityPercent === "number") parts.push(`${entry.selectivityPercent}% selectivity`);
    const rowText = table.rows[idx]?.join(" ") ?? "";
    if (rowText) parts.push(rowText);
    sources.push({ ...baseMeta, sourceRef: `[p.${pageNumber} Entry ${entry.entryLabel || idx + 1}]`, texts: [parts.join(", ")] });
  });

  table.rows.forEach((row, rowIdx) => {
    const paired = row
      .map((cell, colIdx) => {
        const header = table.headers[colIdx]?.trim() ?? "";
        const trimmedCell = cell.trim();
        if (!trimmedCell) return "";
        if (!header) return trimmedCell;
        if (/(?:temp|温度)/i.test(header) && /^-?\d+(?:\.\d+)?$/.test(trimmedCell)) return `${header}: ${trimmedCell} °C`;
        if (/(?:time|时间)/i.test(header) && /^\d+(?:\.\d+)?$/.test(trimmedCell)) {
          return `${header}: ${trimmedCell} ${/min|分/i.test(header) ? "min" : "h"}`;
        }
        if (/(?:yield|conv|selectivity|收率|产率|转化率|选择性)/i.test(header)) {
          const pctLead = /^[>≥]?\s*(\d{1,3}(?:\.\d+)?)\s*%?/.exec(trimmedCell);
          if (pctLead && !/^[<≤]/.test(trimmedCell)) {
            const metricWord = /sel|选择性/i.test(header) ? "selectivity" : /conv|转化率/i.test(header) ? "conversion" : "yield";
            return `${pctLead[1]}% ${metricWord}`;
          }
        }
        return `${header}: ${trimmedCell}`;
      })
      .filter(Boolean)
      .join("; ");
    if (paired) {
      sources.push({ ...baseMeta, sourceRef: `[p.${pageNumber} Row ${rowIdx + 1}]`, texts: [table.caption ? `${table.caption}. ${paired}` : paired] });
    }
  });

  sources.push({ ...baseMeta, sourceRef: `[p.${pageNumber}]`, texts: [table.caption, table.markdownTable, plainPageText].filter(Boolean) });
  return sources;
}

function deduplicateConditionRows(rows: readonly ExtractedReactionConditionRow[]): ExtractedReactionConditionRow[] {
  const seen = new Set<string>();
  const unique: ExtractedReactionConditionRow[] = [];
  for (const row of rows) {
    const sig = [
      row.catalyst ?? "", row.solvent ?? "",
      row.temperatureC ?? row.temperatureRaw ?? "",
      row.timeHours ?? row.timeRaw ?? "",
      row.catalystLoadingMolPercent ?? row.catalystLoading ?? "",
      row.yieldOrSelectivity ?? "",
    ].join("|");
    if (!seen.has(sig)) {
      seen.add(sig);
      unique.push(row);
    }
  }
  return unique;
}

export function PdfBilingualAndTablePane({
  mode, pageNumber, paper, positionedAtoms, plainPageText, onHighlightAnchor,
  syncedPdfSelection = null, pageHeightPt, isExtractingAtoms = false,
  projectId = "default", initialActiveBlockId = null, initialCopiedBlockId = null,
  initialShowSourceInline = false,
}: PdfBilingualAndTablePaneProps) {
  const paperTitle = useMemo(
    () => (paper.title || paper.filename || paper.id).trim(),
    [paper.filename, paper.id, paper.title],
  );

  // Mode 1: Paragraph-Aligned Bilingual Reading & Terminology Anchoring
  const baseBlocks = useMemo<AlignedPdfParagraphBlock[]>(() => {
    if (mode !== "bilingual") return [];
    if (positionedAtoms.length > 0) {
      const fromAtoms = segmentPdfPageIntoParagraphBlocks({ pageNumber, pageHeightPt, items: positionedAtoms });
      if (fromAtoms.length > 0) return fromAtoms;
    }
    return plainPageText.trim().length > 0
      ? segmentPlainPageTextIntoParagraphBlocks({ pageNumber, pageText: plainPageText })
      : [];
  }, [mode, pageHeightPt, pageNumber, plainPageText, positionedAtoms]);

  const pageBlocksKey = useMemo(
    () => `${paper.id}::p${pageNumber}::${baseBlocks.length}::${baseBlocks[0]?.sourceText.slice(0, 36) ?? ""}`,
    [baseBlocks, pageNumber, paper.id],
  );

  const [aiBlocksByPageKey, setAiBlocksByPageKey] = useState<Record<string, readonly AlignedPdfParagraphBlock[]>>({});
  const displayedBlocks = aiBlocksByPageKey[pageBlocksKey] ?? baseBlocks;

  const currentSyncKey =
    mode === "bilingual" && syncedPdfSelection && syncedPdfSelection.text.trim()
      ? `${pageBlocksKey}::${syncedPdfSelection.revision}::${syncedPdfSelection.text}::${syncedPdfSelection.yRatio ?? ""}`
      : "";

  const matchedSyncedBlock = useMemo(
    () => (currentSyncKey ? matchSyncedSelectionToParagraphBlock(displayedBlocks, syncedPdfSelection) : null),
    [currentSyncKey, displayedBlocks, syncedPdfSelection],
  );

  const [appliedSyncKey, setAppliedSyncKey] = useState<string>(currentSyncKey);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(
    () => initialActiveBlockId ?? matchedSyncedBlock?.id ?? null,
  );
  const [syncedFromPdfBlockId, setSyncedFromPdfBlockId] = useState<string | null>(
    () => matchedSyncedBlock?.id ?? null,
  );
  const [copiedBlockId, setCopiedBlockId] = useState<string | null>(initialCopiedBlockId);
  const [showSourceInline, setShowSourceInline] = useState(initialShowSourceInline);
  const [isAiTranslating, setIsAiTranslating] = useState(false);
  const [bilingualNotice, setBilingualNotice] = useState("");
  const aiAbortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blockRefsMap = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastScrolledSyncKeyRef = useRef<string>("");
  const resetScopeKey = `${paper.id}::${pageNumber}::${mode}`;
  const prevResetScopeRef = useRef(resetScopeKey);

  if (currentSyncKey !== appliedSyncKey) {
    setAppliedSyncKey(currentSyncKey);
    if (matchedSyncedBlock) {
      setActiveBlockId(matchedSyncedBlock.id);
      setSyncedFromPdfBlockId(matchedSyncedBlock.id);
    }
  }

  useEffect(() => {
    if (!currentSyncKey || !matchedSyncedBlock || lastScrolledSyncKeyRef.current === currentSyncKey) return;
    lastScrolledSyncKeyRef.current = currentSyncKey;
    setActiveBlockId(matchedSyncedBlock.id);
    setSyncedFromPdfBlockId(matchedSyncedBlock.id);
    blockRefsMap.current.get(matchedSyncedBlock.id)?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [currentSyncKey, matchedSyncedBlock]);

  useEffect(() => {
    if (prevResetScopeRef.current === resetScopeKey) return;
    prevResetScopeRef.current = resetScopeKey;
    setActiveBlockId(null);
    setSyncedFromPdfBlockId(null);
    setCopiedBlockId(null);
    setBilingualNotice("");
    lastScrolledSyncKeyRef.current = "";
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setIsAiTranslating(false);
  }, [resetScopeKey]);

  useEffect(() => () => {
    aiAbortRef.current?.abort();
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
  }, []);

  const isCurrentPageAiTranslated = useMemo(
    () => displayedBlocks.some((block) => block.translationOrigin === "ai-aligned"),
    [displayedBlocks],
  );
  const totalAnchoredTerms = useMemo(
    () => displayedBlocks.reduce((sum, block) => sum + block.anchoredTerms.length, 0),
    [displayedBlocks],
  );

  const handleSelectParagraphBlock = useCallback(
    (block: AlignedPdfParagraphBlock) => {
      setActiveBlockId(block.id);
      setSyncedFromPdfBlockId(null);
      const anchor = (block.searchAnchorSnippet || block.sourceText.slice(0, 64)).trim();
      if (anchor) onHighlightAnchor(anchor, { pdfYTopRatio: block.pdfYTopRatio });
    },
    [onHighlightAnchor],
  );

  const handleBlockKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, block: AlignedPdfParagraphBlock) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handleSelectParagraphBlock(block);
      }
    },
    [handleSelectParagraphBlock],
  );

  const handleCopyBlockTranslation = useCallback((block: AlignedPdfParagraphBlock) => {
    const payload = `${block.translatedZhText}\n(${block.sourceText})`;
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(payload).catch(() => {});
    }
    setCopiedBlockId(block.id);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopiedBlockId((cur) => (cur === block.id ? null : cur)), 1800);
  }, []);

  const handleRunAiTranslation = useCallback(async () => {
    if (baseBlocks.length === 0 || isAiTranslating) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setIsAiTranslating(true);
    setBilingualNotice("");

    const aiApi = typeof window !== "undefined" ? window.illuminate?.ai : undefined;
    const hasAiGenerate = Boolean(aiApi && typeof aiApi.generate === "function");
    try {
      const translated = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle,
        signal: controller.signal,
        aiGenerate: hasAiGenerate
          ? (prompt: string) =>
              aiApi!.generate(
                "你是资深化学、催化与材料科学学术文献双语精译专家。请严格按用户要求的 JSON 格式逐段输出准确流畅的中文学术译文，完整保留全部数值、单位、化学式、分子式、DOI 与文献编号。",
                [{ role: "user", content: prompt }],
                2600,
                undefined,
                "json",
              )
          : undefined,
      });
      if (controller.signal.aborted) return;
      setAiBlocksByPageKey((prev) => ({ ...prev, [pageBlocksKey]: translated }));
      const upgradedToAi = translated.some((b) => b.translationOrigin === "ai-aligned");
      setBilingualNotice(
        upgradedToAi
          ? `已完成第 ${pageNumber} 页 AI 深度学术精译（共 ${translated.length} 段）。`
          : "当前未配置在线 AI 模型或处于离线模式，已使用本地专业术语词典完成结构化对译。",
      );
    } catch {
      if (!controller.signal.aborted) {
        setBilingualNotice("AI 精译连接不可用，已自动回退至离线专业术语锚定译文。");
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
        setIsAiTranslating(false);
      }
    }
  }, [baseBlocks, isAiTranslating, pageBlocksKey, pageNumber, paperTitle]);

  // Mode 2: In-Reader PDF Table Grid Reconstruction, SI Fingerprints & Chemical OCSR
  const reconstructedTables = useMemo<ReconstructedPdfTable[]>(() => {
    if (mode !== "table-ocsr") return [];
    if (positionedAtoms.length > 0) {
      const fromPositioned = reconstructTablesFromPositionedItems({
        paperId: paper.id, paperTitle, pageNumber, items: positionedAtoms,
      });
      if (fromPositioned.length > 0) return fromPositioned;
    }
    return plainPageText.trim().length > 0
      ? reconstructTablesFromPlainText({ paperId: paper.id, paperTitle, pageNumber, text: plainPageText })
      : [];
  }, [mode, pageNumber, paper.id, paperTitle, plainPageText, positionedAtoms]);

  const atomsLinesText = useMemo(() => {
    if (mode !== "table-ocsr" || positionedAtoms.length === 0) return "";
    const sorted = [...positionedAtoms].sort((a, b) => (Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x));
    const lines: string[] = [];
    let curLine: string[] = [];
    let curY = sorted[0]!.y;
    for (const atom of sorted) {
      const token = atom.str.trim();
      if (!token) continue;
      if (Math.abs(atom.y - curY) > 3.5 && curLine.length > 0) {
        lines.push(curLine.join(" "));
        curLine = [token];
        curY = atom.y;
      } else {
        curLine.push(token);
      }
    }
    if (curLine.length > 0) lines.push(curLine.join(" "));
    return lines.join("\n");
  }, [mode, positionedAtoms]);

  const pageFingerprints = useMemo<CompoundSpectralFingerprint[]>(() => {
    if (mode !== "table-ocsr") return [];
    const trimmedPlain = plainPageText.trim();
    const combinedPageText = trimmedPlain || atomsLinesText;
    if (!combinedPageText) return [];
    const baseSrc = { sourceRef: `[p.${pageNumber}]`, paperId: paper.id, paperTitle, pageNumber };
    const extracted = extractSpectralFingerprintsFromTexts([{ ...baseSrc, text: combinedPageText }]);
    if (extracted.length > 0 || !trimmedPlain || !atomsLinesText) return extracted;
    return extractSpectralFingerprintsFromTexts([{ ...baseSrc, text: `${trimmedPlain}\n${atomsLinesText}` }]);
  }, [atomsLinesText, mode, pageNumber, paper.id, paperTitle, plainPageText]);

  const recognizedChemicals = useMemo<RecognizedChemicalEntity[]>(() => {
    if (mode !== "table-ocsr") return [];
    const atomsText = positionedAtoms.length > 0 ? positionedAtoms.map((a) => a.str).join(" ") : "";
    const combinedText = [plainPageText.trim(), atomsText.trim()].filter(Boolean).join("\n");
    const directEntities = combinedText ? recognizeChemicalEntitiesInText(combinedText, pageNumber) : [];
    const merged: RecognizedChemicalEntity[] = [];
    const indexByKey = new Map<string, number>();
    const pushUnique = (entity: RecognizedChemicalEntity) => {
      const key = `${entity.smiles}::${entity.canonicalName.toLowerCase()}`;
      const existingIdx = indexByKey.get(key);
      if (existingIdx === undefined) {
        indexByKey.set(key, merged.length);
        merged.push(entity);
      } else if (!merged[existingIdx].casNumber && entity.casNumber) {
        merged[existingIdx] = { ...merged[existingIdx], casNumber: entity.casNumber };
      }
    };
    for (const entity of directEntities) pushUnique(entity);
    for (const table of reconstructedTables) {
      for (const entity of table.recognizedChemicals) pushUnique(entity);
    }
    return merged;
  }, [mode, pageNumber, plainPageText, positionedAtoms, reconstructedTables]);

  const [ocsrNotice, setOcsrNotice] = useState("");
  useEffect(() => setOcsrNotice(""), [pageNumber, paper.id, mode]);

  const handleDownloadTableCsv = useCallback(
    (table: ReconstructedPdfTable, tableIndex: number) => {
      const filename = `${sanitizeCsvFilename(paperTitle)}-p${pageNumber}-table-${tableIndex + 1}.csv`;
      const downloaded = triggerCsvDownload(table.csvText, filename);
      if (!downloaded && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(table.csvText).catch(() => {});
      }
      setOcsrNotice(`已导出表格 CSV：${filename}（${table.rows.length} 行数据）。`);
    },
    [pageNumber, paperTitle],
  );

  const handleHandoffTableToDesign = useCallback(
    (table: ReconstructedPdfTable) => {
      const sources = buildConditionSourcesForTable(table, paper, paperTitle, pageNumber, plainPageText);
      const conditions = deduplicateConditionRows(extractReactionConditionsFromSources(sources));
      const topicQuery = table.caption?.trim() || `${paperTitle} [p.${pageNumber}] 筛选表`;
      requestLiteratureDesignHandoff(
        buildDesignHandoffFromConditions({ projectId: projectId || "default", topicQuery, conditions }),
      );
      setOcsrNotice(`已将表格反应条件（${conditions.length || 1} 组证据）送入 /design 实验设计。`);
      dispatchSkillRoute({ skillId: "experiment", subpageId: "design" });
    },
    [pageNumber, paper, paperTitle, plainPageText, projectId],
  );

  const handleHandoffChemicalToDraw = useCallback(
    (options: { readonly label: string; readonly smiles: string; readonly reactionSmiles?: string; readonly molecularFormula?: string }) => {
      requestLiteratureDrawHandoff({
        label: options.label, smiles: options.smiles,
        reactionSmiles: options.reactionSmiles, molecularFormula: options.molecularFormula,
        sourceRef: `${paperTitle} [p.${pageNumber}]`, paperTitle, createdAt: Date.now(),
      });
      setOcsrNotice(`已将 ${options.label} (SMILES) 送入 /draw 二维绘图工作台。`);
      dispatchSkillRoute({ skillId: "draw" });
    },
    [pageNumber, paperTitle],
  );

  const handleHandoffFingerprintsToSpectrum = useCallback(
    (targetFingerprints: readonly CompoundSpectralFingerprint[]) => {
      if (targetFingerprints.length === 0) return;
      requestLiteratureSpectrumHandoff({
        projectId: projectId || "default",
        fingerprints: targetFingerprints,
        sourceSummary: `${paperTitle} [p.${pageNumber}] (${targetFingerprints.length} 组 SI 表征指纹)`,
        createdAt: Date.now(),
      });
      setOcsrNotice(`已将 ${targetFingerprints.length} 组 SI 谱图指纹送入 /spectrum 逐峰核验。`);
      dispatchSkillRoute({ skillId: "spectrum", subpageId: "peak-integration" });
    },
    [pageNumber, paperTitle, projectId],
  );

  if (mode === "bilingual") {
    return (
      <div className="pdf-smart-pane pdf-smart-pane--bilingual" data-testid="pdf-bilingual-pane">
        <div className="pdf-smart-pane__toolbar">
          <div className="pdf-smart-pane__meta">
            <span className="pdf-smart-pane__page-pill">第 {pageNumber} 页 · {displayedBlocks.length} 段对译</span>
            <span className={`pdf-smart-pane__origin-pill${isCurrentPageAiTranslated ? " is-ai" : ""}`}>
              {isCurrentPageAiTranslated ? "AI 深度学术精译" : "离线术语锚定精读"}
            </span>
            {totalAnchoredTerms > 0 && <span className="pdf-smart-pane__stat-pill">专业术语 {totalAnchoredTerms}</span>}
          </div>
          <div className="pdf-smart-pane__actions">
            <button
              type="button"
              className={`pdf-smart-pane__ghost-btn${showSourceInline ? " is-active" : ""}`}
              data-testid="pdf-bilingual-toggle-source-btn"
              onClick={() => setShowSourceInline((prev) => !prev)}
            >
              {showSourceInline ? "收起英文原文" : "展开英文原文"}
            </button>
            <button
              type="button"
              className="pdf-smart-pane__primary-btn"
              data-testid="pdf-bilingual-ai-translate-btn"
              onClick={() => void handleRunAiTranslation()}
              disabled={baseBlocks.length === 0 || isAiTranslating}
            >
              {isAiTranslating ? "AI 正在精译本页…" : "AI 深度学术精译本页"}
            </button>
          </div>
        </div>

        {bilingualNotice && (
          <div className="pdf-smart-pane__notice" role="status" aria-live="polite"><span>{bilingualNotice}</span></div>
        )}

        <div className="pdf-smart-pane__scroll">
          {displayedBlocks.length === 0 ? (
            <div className="pdf-smart-pane__empty">
              <strong>
                {isExtractingAtoms ? `正在提取第 ${pageNumber} 页双栏版式与术语…` : `第 ${pageNumber} 页暂无可分段的英文文本`}
              </strong>
              <span>左侧翻页时本栏会自动同步更新段落中译；点击任意译文段落即可在左侧 PDF 原文画布精准定位高亮对应英文句段。</span>
            </div>
          ) : (
            <div className="pdf-smart-pane__block-list">
              {displayedBlocks.map((block, idx) => {
                const isActive = activeBlockId === block.id;
                const isSyncedFromPdf = syncedFromPdfBlockId === block.id;
                const isCopied = copiedBlockId === block.id;
                const syncHint = isSyncedFromPdf ? "已同步定位左栏选区" : isActive ? "已同步高亮左栏原文" : "点击高亮左栏原文";
                return (
                  <div
                    key={block.id}
                    ref={(el) => {
                      if (el) blockRefsMap.current.set(block.id, el);
                      else blockRefsMap.current.delete(block.id);
                    }}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isActive}
                    data-active={isActive ? "true" : undefined}
                    data-synced-from-pdf={isSyncedFromPdf ? "true" : undefined}
                    data-testid={`pdf-bilingual-block-${idx}`}
                    className={`pdf-smart-pane__block pdf-smart-pane__block--${block.role}${isActive ? " is-active" : ""}`}
                    onClick={() => handleSelectParagraphBlock(block)}
                    onKeyDown={(event) => handleBlockKeyDown(event, block)}
                  >
                    <div className="pdf-smart-pane__block-head">
                      <div className="pdf-smart-pane__block-badges">
                        <span className="pdf-smart-pane__block-index">§{block.blockIndex + 1}</span>
                        <span className={`pdf-smart-pane__role-badge pdf-smart-pane__role-badge--${block.role}`}>
                          {ROLE_LABELS[block.role] ?? "正文段落"}
                        </span>
                        <span className="pdf-smart-pane__y-pos">页位 {Math.round(block.pdfYTopRatio * 100)}%</span>
                      </div>
                      <div className="pdf-smart-pane__block-badges">
                        <span className="pdf-smart-pane__sync-hint">{syncHint}</span>
                        <button
                          type="button"
                          className="pdf-smart-pane__ghost-btn pdf-smart-pane__ghost-btn--xs"
                          data-testid={`pdf-bilingual-copy-${idx}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            handleCopyBlockTranslation(block);
                          }}
                          onKeyDown={(event) => event.stopPropagation()}
                        >
                          {isCopied ? "已复制 ✓" : "复制译文"}
                        </button>
                      </div>
                    </div>

                    <p className="pdf-smart-pane__zh-text">{renderScientificText(block.translatedZhText)}</p>
                    {showSourceInline && <p className="pdf-smart-pane__en-text">{renderScientificText(block.sourceText)}</p>}

                    {block.anchoredTerms.length > 0 && (
                      <div className="pdf-smart-pane__terms" aria-label="本段锚定专业术语">
                        {block.anchoredTerms.map((term, termIdx) => (
                          <span key={`${term.category}-${term.termEn}-${termIdx}`} className={`pdf-term-pill pdf-term-pill--${term.category}`}>
                            <span className="pdf-term-pill__cat">{TERM_CATEGORY_LABELS[term.category]}</span>
                            <span className="pdf-term-pill__label">{term.termEn} · {term.termZh}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  const hasFingerprints = pageFingerprints.length > 0;

  return (
    <div className="pdf-smart-pane pdf-smart-pane--table-ocsr" data-testid="pdf-table-ocsr-pane">
      <div className="pdf-smart-pane__toolbar">
        <div className="pdf-smart-pane__meta">
          <span className="pdf-smart-pane__page-pill">第 {pageNumber} 页</span>
          <span className="pdf-smart-pane__stat-pill">重构表格 {reconstructedTables.length}</span>
          <span className="pdf-smart-pane__stat-pill">化学结构 {recognizedChemicals.length}</span>
          {hasFingerprints && <span className="pdf-smart-pane__stat-pill">SI 谱图指纹 {pageFingerprints.length}</span>}
        </div>
      </div>

      {ocsrNotice && (
        <div className="pdf-smart-pane__notice" role="status" aria-live="polite"><span>{ocsrNotice}</span></div>
      )}

      <div className="pdf-smart-pane__scroll">
        {hasFingerprints && (
          <section className="pdf-smart-pane__section" data-testid="pdf-ocsr-si-fingerprints" aria-label="本页 SI 谱图表征指纹">
            <div className="pdf-smart-pane__section-head">
              <h3>SI 谱图表征指纹 ({pageFingerprints.length})</h3>
              <button
                type="button"
                className="pdf-smart-pane__primary-btn"
                data-testid="pdf-ocsr-handoff-spectrum"
                onClick={() => handleHandoffFingerprintsToSpectrum(pageFingerprints)}
              >
                送入 /spectrum 逐峰核验
              </button>
            </div>
            <div className="pdf-smart-pane__table-list">
              {pageFingerprints.map((fp, fpIdx) => {
                const summaryPills = summarizeFingerprintPills(fp);
                return (
                  <article key={fp.id || `fp-${fpIdx}`} className="pdf-ocsr-table-card" data-testid={`pdf-ocsr-fingerprint-card-${fpIdx}`}>
                    <div className="pdf-ocsr-table-card__header">
                      <div className="pdf-ocsr-table-card__title-group">
                        <strong>{renderScientificText(fp.compoundName)}</strong>
                        <span className="pdf-smart-pane__stat-pill">{fp.sourceRef}</span>
                        {fp.smiles && <code className="pdf-chem-card__smiles">{fp.smiles}</code>}
                      </div>
                      {pageFingerprints.length > 1 && (
                        <button
                          type="button"
                          className="pdf-smart-pane__ghost-btn pdf-smart-pane__ghost-btn--xs"
                          data-testid={`pdf-ocsr-handoff-spectrum-${fpIdx}`}
                          onClick={() => handleHandoffFingerprintsToSpectrum([fp])}
                        >
                          单化合物核验
                        </button>
                      )}
                    </div>
                    <div className="pdf-smart-pane__terms">
                      {summaryPills.map((pill) => (
                        <span key={`${fp.id}-${pill.key}`} className={`pdf-term-pill pdf-term-pill--${pill.category}`}>
                          <span className="pdf-term-pill__cat">{pill.catLabel}</span>
                          <span className="pdf-term-pill__label">{pill.valueLabel}</span>
                        </span>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {(reconstructedTables.length > 0 || !hasFingerprints) && (
          <section className="pdf-smart-pane__section" aria-label="本页重构实验数据表格">
            <div className="pdf-smart-pane__section-head">
              <h3>重构多列实验筛选表</h3>
              <span>保留空单元格列对齐 · 支持 RFC 4180 CSV 与 DoE 流转</span>
            </div>

            {reconstructedTables.length === 0 ? (
              <div className="pdf-smart-pane__empty pdf-smart-pane__empty--compact">
                <strong>{isExtractingAtoms ? `正在扫描第 ${pageNumber} 页坐标网格…` : `第 ${pageNumber} 页未检出多列对齐表格`}</strong>
                <span>翻至含反应条件筛选表（Table 1 / Table S1 等）的页面即可自动重构行列并一键导出 CSV 或送入 /design。</span>
              </div>
            ) : (
              <div className="pdf-smart-pane__table-list">
                {reconstructedTables.map((table, tableIdx) => {
                  const colCount = Math.max(table.headers.length, ...table.rows.map((r) => r.length), 0);
                  const entriesWithReactionSmiles = table.reactionEntries.filter((entry) => Boolean(entry.reactionSmiles));
                  return (
                    <article key={table.id || `table-${tableIdx}`} className="pdf-ocsr-table-card" data-testid={`pdf-ocsr-table-card-${tableIdx}`}>
                      <div className="pdf-ocsr-table-card__header">
                        <div className="pdf-ocsr-table-card__title-group">
                          <strong>{table.caption || `第 ${pageNumber} 页重构数据表 #${tableIdx + 1}`}</strong>
                          <span className="pdf-smart-pane__stat-pill">{table.rows.length} 行 × {colCount} 列</span>
                        </div>
                        <div className="pdf-ocsr-table-card__actions">
                          <button
                            type="button"
                            className="pdf-smart-pane__ghost-btn"
                            data-testid={`pdf-table-download-csv-${tableIdx}`}
                            onClick={() => handleDownloadTableCsv(table, tableIdx)}
                          >
                            下载表格 CSV
                          </button>
                          <button
                            type="button"
                            className="pdf-smart-pane__primary-btn"
                            data-testid={`pdf-table-handoff-design-${tableIdx}`}
                            onClick={() => handleHandoffTableToDesign(table)}
                          >
                            将表格条件送入 /design 实验设计
                          </button>
                        </div>
                      </div>

                      <div className="pdf-ocsr-table-wrap">
                        <table className="pdf-ocsr-grid-table">
                          {table.headers.length > 0 && (
                            <thead>
                              <tr>{table.headers.map((header, hIdx) => <th key={`h-${hIdx}`}>{header || `列 ${hIdx + 1}`}</th>)}</tr>
                            </thead>
                          )}
                          <tbody>
                            {table.rows.map((row, rIdx) => (
                              <tr key={`r-${rIdx}`}>
                                {Array.from({ length: Math.max(table.headers.length, row.length) }).map((_, cIdx) => (
                                  <td key={`c-${rIdx}-${cIdx}`}>{renderScientificText(row[cIdx] ?? "")}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {entriesWithReactionSmiles.length > 0 && (
                        <div className="pdf-ocsr-reactions">
                          {entriesWithReactionSmiles.slice(0, 4).map((entry, eIdx) => (
                            <div key={`${entry.entryLabel}-${eIdx}`} className="pdf-ocsr-reaction-row">
                              <span className="pdf-ocsr-reaction-row__label">
                                Entry {entry.entryLabel}: {entry.substrateName ?? "底物"} → {entry.productName ?? "产物"}
                              </span>
                              <code className="pdf-ocsr-reaction-row__smiles">{entry.reactionSmiles}</code>
                              <button
                                type="button"
                                className="pdf-smart-pane__ghost-btn pdf-smart-pane__ghost-btn--xs"
                                onClick={() =>
                                  handleHandoffChemicalToDraw({
                                    label: `${entry.substrateName ?? "Substrate"} → ${entry.productName ?? "Product"} (Entry ${entry.entryLabel})`,
                                    smiles: entry.productSmiles || entry.substrateSmiles || entry.reactionSmiles!,
                                    reactionSmiles: entry.reactionSmiles,
                                  })
                                }
                              >
                                送入 /draw 绘图
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {(recognizedChemicals.length > 0 || !hasFingerprints) && (
          <section className="pdf-smart-pane__section" aria-label="本页识别化学实体与 SMILES">
            <div className="pdf-smart-pane__section-head">
              <h3>识别化学结构式与 SMILES ({recognizedChemicals.length})</h3>
              <span>词典精确匹配与 IUPAC 取代基推导 · 一键送入 /draw</span>
            </div>

            {recognizedChemicals.length === 0 ? (
              <div className="pdf-smart-pane__empty pdf-smart-pane__empty--compact">
                <strong>第 {pageNumber} 页暂未识别到已知化学物名称或缩写</strong>
                <span>支持催化底物、呋喃衍生物（HMF / DFF / FDCA）、芳基偶联底物、常见溶剂与催化剂配体的 SMILES 自动解析。</span>
              </div>
            ) : (
              <div className="pdf-chem-grid">
                {recognizedChemicals.map((chem, chemIdx) => {
                  const verifiedCas =
                    chem.casNumber && validateCasNumber(chem.casNumber).valid ? validateCasNumber(chem.casNumber).normalized : undefined;
                  return (
                    <article key={`${chem.smiles}-${chem.canonicalName}-${chemIdx}`} className="pdf-chem-card" data-testid={`pdf-ocsr-chemical-card-${chemIdx}`}>
                      <div className="pdf-chem-card__top">
                        <div className="pdf-chem-card__titles">
                          <strong className="pdf-chem-card__name">{chem.canonicalName}</strong>
                          {chem.rawToken.trim().toLowerCase() !== chem.canonicalName.trim().toLowerCase() && (
                            <span className="pdf-chem-card__token">原文: {chem.rawToken}</span>
                          )}
                        </div>
                        <span className={`pdf-chem-card__role pdf-chem-card__role--${chem.role}`}>
                          {CHEMICAL_ROLE_LABELS[chem.role] ?? chem.role}
                        </span>
                      </div>

                      <div className="pdf-chem-card__meta">
                        {chem.molecularFormula && <span className="pdf-chem-card__formula">分子式: <strong>{renderScientificText(chem.molecularFormula)}</strong></span>}
                        {verifiedCas && (
                          <span className="pdf-chem-card__role pdf-chem-card__role--substrate" data-testid="pdf-ocsr-verified-cas" title="CAS Registry Mod-10 校验通过">
                            CAS {verifiedCas} ✓
                          </span>
                        )}
                        <span className="pdf-chem-card__confidence">{chem.confidence === "exact-dictionary" ? "标准化学词典" : "IUPAC 规则解析"}</span>
                      </div>

                      <div className="pdf-chem-card__smiles-box">
                        <span className="pdf-chem-card__smiles-label">SMILES</span>
                        <code className="pdf-chem-card__smiles">{chem.smiles}</code>
                      </div>

                      <div className="pdf-chem-card__actions">
                        <button
                          type="button"
                          className="pdf-smart-pane__primary-btn pdf-smart-pane__primary-btn--full"
                          data-testid={`pdf-chem-handoff-draw-${chemIdx}`}
                          onClick={() =>
                            handleHandoffChemicalToDraw({
                              label: chem.canonicalName,
                              smiles: chem.smiles,
                              molecularFormula: chem.molecularFormula,
                            })
                          }
                        >
                          送入 /draw 绘图
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
