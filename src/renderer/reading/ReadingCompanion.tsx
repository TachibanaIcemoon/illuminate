import { dispatchSkillRouteNavigate } from "../../core/navigation";
import { anonymizeText as mask } from "../../shared/anonymize";
import type { AnchoredScientificTerm, PdfPositionedTextAtom, RecognizedChemicalEntity, ReconstructedPdfTable } from "../../shared/literature/advancedLookupContracts";
import { foldChemicalSubSupToAscii, tokenizeScientificRichText } from "../../shared/literature/chemicalFormulaTypography";
import { buildDesignHandoffFromConditions, extractReactionConditionsFromSources, requestLiteratureDesignHandoff, type ConditionExtractionSourceInput } from "../../shared/literature/designHandoff";
import { validateCasNumber } from "../../shared/literature/intel/casRegistryValidator";
import { recognizeChemicalEntitiesInText, reconstructTablesFromPlainText, reconstructTablesFromPositionedItems, requestLiteratureDrawHandoff } from "../../shared/literature/pdfTableOcsr";
import type { ExtractedReactionConditionRow } from "../../shared/literature/publicLookupTypes";
import { extractSpectralFingerprintsFromTexts, requestLiteratureSpectrumHandoff, type CompoundSpectralFingerprint } from "../../shared/literature/siSpectrumFingerprints";
import type { Paper } from "../../shared/models";
import { forwardRef, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Icon } from "../components/Icon";
import { passageCard } from "../pdf/pdfLayout";
import type { PendingHighlightSelection } from "../pdf/PdfPage";
import { shareText } from "../research/shareText";
import { downloadText } from "../utils/download";
import { ReadingContext } from "./ReadingContext";
import { readError, useReadingTask } from "./readingModel";
import { askSelection, langName, rangeOfPages, readParagraphs, targetLanguage, translatePage, translationBatches, type Language, type SelectionAction, type TranslationPair } from "./translation";
import "./companion.css";

interface Fragment { region: PendingHighlightSelection["region"]; page: number; text: string; }
interface Response extends Fragment { action: SelectionAction; question: string; answer: string; mismatch: boolean; }
interface Translated { page: number; language: Language; pairs: TranslationPair[]; total: number; }
export type Mode = "bilingual" | "fragment" | "structures";
export interface ActivePdfSelection { readonly page: number; readonly text: string; readonly topRatio?: number; }
type Props = {
  pdf: PDFDocumentProxy; paper: Paper; current: number; visible: boolean; attachment?: boolean;
  activeSelection?: ActivePdfSelection; changeVisible: (open: boolean) => void; locate: (page: number, quote?: string) => void;
};
export interface CompanionHandle {
  show: (mode: Mode, target?: Language) => void;
  fromSelection: (action: SelectionAction, selected: Fragment) => void;
}

const actionNames = { translate: "翻译", explain: "解释", question: "提问" };
const keyFor = (page: number, lang: Language) => `${lang}:${page}`;
const numericHint = "译文与原文的数字、符号或单位有差异，请核对。";
const CHEMICAL_ROLE_LABELS: Readonly<Record<RecognizedChemicalEntity["role"], string>> = {
  substrate: "底物", product: "产物", catalyst: "催化剂", ligand: "配体", solvent: "溶剂", reagent: "试剂",
};

function renderScientificText(text: string): ReactNode {
  if (!text) return text;
  const tokens = tokenizeScientificRichText(text);
  if (tokens.length === 1 && tokens[0]?.kind === "text") return tokens[0].value;
  return tokens.map((tok, i) =>
    tok.kind === "sub" ? <sub key={`sub-${i}`}>{tok.value}</sub> : tok.kind === "sup" ? <sup key={`sup-${i}`}>{tok.value}</sup> : tok.value,
  );
}

function pageMarkdown(row: Translated) {
  return (
    "## 第 " + row.page + " 页 · " + langName(row.language) + (row.pairs.length < row.total ? "（部分）" : "") +
    "\n\n" + row.pairs.map((pair) => "> " + pair.original + "\n\n" + pair.translation + (pair.numericMismatch ? "\n\n" + numericHint : "")).join("\n\n")
  );
}

function normalizeForParagraphSync(raw: string): string {
  return foldChemicalSubSupToAscii(raw)
    .replace(/\ufb01/g, "fi").replace(/\ufb02/g, "fl").replace(/\ufb00/g, "ff")
    .replace(/-\s*\r?\n\s*/g, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function extractSyncTokens(normalized: string): string[] {
  return normalized ? normalized.split(/\s+/).filter((t) => t.length >= 2 || /[\d\u4e00-\u9fff]/.test(t)) : [];
}

export function matchSelectionToParagraphId(
  candidates: ReadonlyArray<{ readonly id: number; readonly text: string; readonly approxTopRatio: number }>,
  selection: ActivePdfSelection | undefined,
  currentPage: number,
): number | null {
  if (!selection || selection.page !== currentPage || candidates.length === 0) return null;
  const normQuery = normalizeForParagraphSync(selection.text);
  const compactQuery = normQuery.replace(/\s+/g, "");
  if (!compactQuery) return null;
  const queryTokens = extractSyncTokens(normQuery);
  const hasTopRatio = typeof selection.topRatio === "number" && Number.isFinite(selection.topRatio);

  let bestId: number | null = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    const normSource = normalizeForParagraphSync(candidate.text);
    const compactSource = normSource.replace(/\s+/g, "");
    if (!compactSource) continue;

    let inclusionScore = 0;
    if (compactQuery.length >= 2 && (normSource.includes(normQuery) || compactSource.includes(compactQuery))) {
      inclusionScore = 0.65 + 0.15 * Math.min(1, compactQuery.length / Math.max(12, compactSource.length));
    }
    if (compactSource.length >= 4 && (normQuery.includes(normSource) || compactQuery.includes(compactSource))) {
      inclusionScore = Math.max(inclusionScore, 0.55 + 0.15 * Math.min(1, compactSource.length / Math.max(12, compactQuery.length)));
    }

    let tokenOverlap = 0;
    if (queryTokens.length > 0) {
      const sourceSet = new Set(extractSyncTokens(normSource));
      let hits = 0;
      for (const qt of queryTokens) {
        if (sourceSet.has(qt) || (qt.length >= 4 && normSource.includes(qt))) hits += 1;
      }
      tokenOverlap = hits / queryTokens.length;
    }
    if (inclusionScore === 0 && tokenOverlap < 0.2) continue;

    const yScore = hasTopRatio ? Math.max(0, 0.22 - Math.abs(selection.topRatio! - candidate.approxTopRatio) * 0.35) : 0;
    const totalScore = inclusionScore + tokenOverlap * 0.45 + yScore;
    if (totalScore >= 0.25 && totalScore > bestScore) {
      bestScore = totalScore;
      bestId = candidate.id;
    }
  }
  return bestId;
}

function extractPositionedAtomsFromItems(items: readonly unknown[]): { atoms: PdfPositionedTextAtom[]; plain: string } {
  const atoms: PdfPositionedTextAtom[] = [];
  const parts: string[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object" || !("str" in raw)) continue;
    const item = raw as { str?: unknown; hasEOL?: boolean; width?: unknown; height?: unknown; transform?: ArrayLike<number> };
    if (typeof item.str !== "string") continue;
    parts.push(`${item.str}${item.hasEOL ? "\n" : " "}`);
    const tr = item.transform && typeof item.transform.length === "number" ? Array.from(item.transform, Number) : [];
    const x = Number.isFinite(tr[4]) ? tr[4] : 0;
    const y = Number.isFinite(tr[5]) ? tr[5] : 0;
    const width = typeof item.width === "number" && Number.isFinite(item.width) ? item.width : undefined;
    const height =
      typeof item.height === "number" && Number.isFinite(item.height) && item.height > 0
        ? item.height
        : Number.isFinite(tr[3]) && Math.abs(tr[3]) > 0
          ? Math.abs(tr[3])
          : undefined;
    atoms.push({ str: item.str, x, y, width, height, hasEOL: Boolean(item.hasEOL) });
  }
  return { atoms, plain: parts.join("").trim() };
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
    const mzLabel = fp.hrms.foundMz !== undefined ? `found ${fp.hrms.foundMz}` : fp.hrms.calcMz !== undefined ? `calcd ${fp.hrms.calcMz}` : "m/z 已提取";
    pills.push({ key: "hrms", category: "metric", catLabel: "HRMS", valueLabel: [fp.hrms.ionMode, fp.hrms.formula, mzLabel].filter(Boolean).join(" · ") });
  }
  if (fp.irCm1 && fp.irCm1.length > 0) {
    pills.push({ key: "ir", category: "chemical", catLabel: "IR", valueLabel: `${fp.irCm1.slice(0, 4).join(", ")} cm-1` });
  }
  if (fp.hplcRetention) {
    const ee = fp.hplcRetention.eePercent !== undefined ? ` · ${fp.hplcRetention.eePercent}% ee` : "";
    pills.push({ key: "hplc", category: "catalyst", catLabel: "HPLC tR", valueLabel: `${fp.hplcRetention.retentionTimeMin} min${ee}` });
  }
  return pills;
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
    } else if (typeof entry.temperatureC === "number") parts.push(`${entry.temperatureC} °C`);
    if (entry.timeRaw) {
      parts.push(/(?:h|hr|min|小时|分钟)/i.test(entry.timeRaw) ? entry.timeRaw : `${entry.timeRaw} h`);
    } else if (typeof entry.timeHours === "number") parts.push(`${entry.timeHours} h`);
    if (typeof entry.yieldPercent === "number") parts.push(`${entry.yieldPercent}% yield`);
    if (typeof entry.selectivityPercent === "number") parts.push(`${entry.selectivityPercent}% selectivity`);
    const rowText = table.rows[idx]?.join(" ") ?? "";
    if (rowText) parts.push(rowText);
    sources.push({ ...baseMeta, sourceRef: `[p.${pageNumber} Entry ${entry.entryLabel || idx + 1}]`, texts: [parts.join(", ")] });
  });

  table.rows.forEach((tableRow, rowIdx) => {
    const paired = tableRow
      .map((cell, colIdx) => {
        const header = table.headers[colIdx]?.trim() ?? "";
        const trimmed = cell.trim();
        if (!trimmed) return "";
        if (!header) return trimmed;
        if (/(?:temp|温度)/i.test(header) && /^-?\d+(?:\.\d+)?$/.test(trimmed)) return `${header}: ${trimmed} °C`;
        if (/(?:time|时间)/i.test(header) && /^\d+(?:\.\d+)?$/.test(trimmed)) return `${header}: ${trimmed} ${/min|分/i.test(header) ? "min" : "h"}`;
        if (/(?:yield|conv|selectivity|收率|产率|转化率|选择性)/i.test(header)) {
          const pctLead = /^[>≥]?\s*(\d{1,3}(?:\.\d+)?)\s*%?/.exec(trimmed);
          if (pctLead && !/^[<≤]/.test(trimmed)) {
            const word = /sel|选择性/i.test(header) ? "selectivity" : /conv|转化率/i.test(header) ? "conversion" : "yield";
            return `${pctLead[1]}% ${word}`;
          }
        }
        return `${header}: ${trimmed}`;
      })
      .filter(Boolean)
      .join("; ");
    if (paired) sources.push({ ...baseMeta, sourceRef: `[p.${pageNumber} Row ${rowIdx + 1}]`, texts: [table.caption ? `${table.caption}. ${paired}` : paired] });
  });

  sources.push({ ...baseMeta, sourceRef: `[p.${pageNumber}]`, texts: [table.caption, table.markdownTable, plainPageText].filter(Boolean) });
  return sources;
}

function deduplicateConditionRows(rows: readonly ExtractedReactionConditionRow[]): ExtractedReactionConditionRow[] {
  const seen = new Set<string>();
  const unique: ExtractedReactionConditionRow[] = [];
  for (const r of rows) {
    const sig = [r.catalyst ?? "", r.solvent ?? "", r.temperatureC ?? r.temperatureRaw ?? "", r.timeHours ?? r.timeRaw ?? "", r.catalystLoadingMolPercent ?? r.catalystLoading ?? "", r.yieldOrSelectivity ?? ""].join("|");
    if (!seen.has(sig)) {
      seen.add(sig);
      unique.push(r);
    }
  }
  return unique;
}

export const ReadingCompanion = forwardRef<CompanionHandle, Props>(function ReadingCompanion(
  { pdf, paper, current, visible, changeVisible, locate, attachment, activeSelection },
  ref,
) {
  const actions = useContext(ReadingContext);
  const { busy, progress, issue, setIssue, run, stop } = useReadingTask();
  const [mode, setMode] = useState<Mode>("bilingual");
  const [fragment, setFragment] = useState<Fragment>();
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<Response>();
  const [language, changeLanguage] = useState<Language>("zh");
  const [translations, setTranslations] = useState<Map<string, Translated>>(new Map());
  const [pageSource, setPageSource] = useState<{ page: number; text: string[] }>();
  const [pageIssue, setPageIssue] = useState("");
  const [selectedPart, setSelectedPart] = useState(0);
  const [dismissedSyncKey, setDismissedSyncKey] = useState("");
  const [showOriginal, setShowOriginal] = useState(false);
  const [range, setRange] = useState(false);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(1);
  const [info, setInfo] = useState("");
  const [saving, setSaving] = useState(false);
  const [structuresSource, setStructuresSource] = useState<{ page: number; atoms: PdfPositionedTextAtom[]; plain: string }>();
  const [structuresLoading, setStructuresLoading] = useState(false);
  const [structuresIssue, setStructuresIssue] = useState("");
  const card = useRef<HTMLElement>(null);
  const [placement, setPlacement] = useState<CSSProperties>();
  const content = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const pairRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const lastScrolledSyncKeyRef = useRef("");

  const row = translations.get(keyFor(current, language));
  const available = useMemo(() => [...translations.values()].filter((t) => t.language === language).sort((a, b) => a.page - b.page), [translations, language]);
  const source = pageSource?.page === current ? pageSource.text : undefined;
  const paperTitle = useMemo(() => (paper.title || paper.filename || paper.id).trim(), [paper.filename, paper.id, paper.title]);

  useEffect(() => {
    if (!visible) { stop(); return; }
    if (mode !== "bilingual") return;
    const c = new AbortController();
    setSelectedPart(0);
    setPageIssue("");
    content.current?.scrollTo({ top: 0 });
    void readParagraphs(pdf, current, c.signal)
      .then((text) => { if (!c.signal.aborted) setPageSource({ page: current, text }); })
      .catch((e) => { if (!c.signal.aborted) setPageIssue(readError(e, "页面文字读取失败。")); });
    return () => c.abort();
  }, [visible, mode, current, pdf, stop]);

  useEffect(() => {
    if (!visible || mode !== "structures") return;
    let cancelled = false;
    setStructuresLoading(true);
    setStructuresIssue("");
    content.current?.scrollTo({ top: 0 });
    void (async () => {
      try {
        if (!Number.isInteger(current) || current < 1 || current > pdf.numPages) throw new Error("PDF 页码已失效，请核对原文。");
        const page = await pdf.getPage(current);
        const textContent = await page.getTextContent();
        if (cancelled) return;
        setStructuresSource({ page: current, ...extractPositionedAtomsFromItems(textContent.items) });
      } catch (e) {
        if (!cancelled) {
          setStructuresSource({ page: current, atoms: [], plain: "" });
          setStructuresIssue(readError(e, "页面表格与结构解析失败。"));
        }
      } finally {
        if (!cancelled) setStructuresLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [visible, mode, current, pdf]);

  const syncCandidates = useMemo(() => {
    if (mode !== "bilingual") return [];
    if (row && row.pairs.length > 0) {
      const denom = Math.max(1, row.total);
      return row.pairs.map((pair) => ({ id: pair.id, text: pair.original, approxTopRatio: (pair.id - 0.5) / denom }));
    }
    if (source && source.length > 0) {
      return source.map((text, idx) => ({ id: idx + 1, text, approxTopRatio: (idx + 0.5) / source.length }));
    }
    return [];
  }, [mode, row, source]);

  const syncKey =
    visible && mode === "bilingual" && activeSelection?.page === current && activeSelection.text.trim()
      ? `${paper.id}:${current}:${row ? `r${row.pairs.length}` : `s${source?.length ?? 0}`}:${activeSelection.text}:${activeSelection.topRatio ?? ""}`
      : "";

  const syncedPartId = useMemo(() => {
    if (!syncKey || syncKey === dismissedSyncKey) return null;
    return matchSelectionToParagraphId(syncCandidates, activeSelection, current);
  }, [syncKey, dismissedSyncKey, syncCandidates, activeSelection, current]);

  useEffect(() => {
    if (!syncKey || syncedPartId === null || lastScrolledSyncKeyRef.current === syncKey) return;
    lastScrolledSyncKeyRef.current = syncKey;
    setSelectedPart(syncedPartId);
    pairRefs.current.get(syncedPartId)?.scrollIntoView?.({ behavior: "smooth", block: "center" });
  }, [syncKey, syncedPartId]);

  const structPage = structuresSource?.page === current ? structuresSource : undefined;
  const positionedAtoms = structPage?.atoms ?? [];
  const plainPageText = structPage?.plain ?? "";

  const atomsLinesText = useMemo(() => {
    if (mode !== "structures" || positionedAtoms.length === 0) return "";
    const sorted = [...positionedAtoms].sort((a, b) => (Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x));
    const lines: string[] = [];
    let curLine: string[] = [];
    let curY = sorted[0]!.y;
    for (const atom of sorted) {
      const tok = atom.str.trim();
      if (!tok) continue;
      if (Math.abs(atom.y - curY) > 3.5 && curLine.length > 0) {
        lines.push(curLine.join(" "));
        curLine = [tok];
        curY = atom.y;
      } else curLine.push(tok);
    }
    if (curLine.length > 0) lines.push(curLine.join(" "));
    return lines.join("\n");
  }, [mode, positionedAtoms]);

  const reconstructedTables = useMemo<ReconstructedPdfTable[]>(() => {
    if (mode !== "structures") return [];
    if (positionedAtoms.length > 0) {
      const fromAtoms = reconstructTablesFromPositionedItems({ paperId: paper.id, paperTitle, pageNumber: current, items: positionedAtoms });
      if (fromAtoms.length > 0) return fromAtoms;
    }
    return plainPageText.trim().length > 0
      ? reconstructTablesFromPlainText({ paperId: paper.id, paperTitle, pageNumber: current, text: plainPageText })
      : [];
  }, [mode, positionedAtoms, plainPageText, paper.id, paperTitle, current]);

  const pageFingerprints = useMemo<CompoundSpectralFingerprint[]>(() => {
    if (mode !== "structures") return [];
    const trimmedPlain = plainPageText.trim();
    const primaryPageText = atomsLinesText || trimmedPlain;
    const out: CompoundSpectralFingerprint[] = [];
    const seen = new Set<string>();
    const appendUnique = (items: readonly CompoundSpectralFingerprint[]) => {
      for (const fp of items) {
        const sig = [fp.compoundName.toLowerCase(), fp.sourceRef, fp.h1Nmr?.shifts.length ?? 0, fp.c13Nmr?.shiftsPpm.length ?? 0, fp.hrms?.foundMz ?? fp.hrms?.calcMz ?? "", fp.irCm1?.join(",") ?? "", fp.hplcRetention?.retentionTimeMin ?? ""].join("::");
        if (!seen.has(sig)) { seen.add(sig); out.push(fp); }
      }
    };
    if (primaryPageText) {
      let fromPage = extractSpectralFingerprintsFromTexts([{ sourceRef: `[p.${current}]`, paperId: paper.id, paperTitle, pageNumber: current, text: primaryPageText }]);
      if (fromPage.length === 0 && trimmedPlain && atomsLinesText && trimmedPlain !== atomsLinesText) {
        fromPage = extractSpectralFingerprintsFromTexts([{ sourceRef: `[p.${current}]`, paperId: paper.id, paperTitle, pageNumber: current, text: `${trimmedPlain}\n${atomsLinesText}` }]);
      }
      appendUnique(fromPage);
    }
    if (paper.notes?.trim()) {
      appendUnique(extractSpectralFingerprintsFromTexts([{ sourceRef: "[论文笔记]", paperId: paper.id, paperTitle, pageNumber: current, text: paper.notes.trim() }]));
    }
    return out;
  }, [mode, plainPageText, atomsLinesText, current, paper.id, paper.notes, paperTitle]);

  const recognizedChemicals = useMemo<RecognizedChemicalEntity[]>(() => {
    if (mode !== "structures") return [];
    const combinedText = [plainPageText.trim(), atomsLinesText.trim()].filter(Boolean).join("\n");
    const direct = combinedText ? recognizeChemicalEntitiesInText(combinedText, current) : [];
    const merged: RecognizedChemicalEntity[] = [];
    const indexByKey = new Map<string, number>();
    const pushUnique = (entity: RecognizedChemicalEntity) => {
      const key = `${entity.smiles}::${entity.canonicalName.toLowerCase()}`;
      const idx = indexByKey.get(key);
      if (idx === undefined) {
        indexByKey.set(key, merged.length);
        merged.push(entity);
      } else if (!merged[idx].casNumber && entity.casNumber) {
        merged[idx] = { ...merged[idx], casNumber: entity.casNumber };
      }
    };
    for (const entity of direct) pushUnique(entity);
    for (const table of reconstructedTables) {
      for (const entity of table.recognizedChemicals) pushUnique(entity);
    }
    return merged;
  }, [mode, plainPageText, atomsLinesText, current, reconstructedTables]);

  useLayoutEffect(() => {
    if (!visible || mode !== "fragment" || !fragment) return;
    const frame = card.current?.parentElement;
    const sheet = frame?.querySelector<HTMLElement>('.pdf-reader__page-surface[data-page-number="' + fragment.page + '"]');
    if (!frame || !sheet) return;
    const place = () => {
      const r = sheet.getBoundingClientRect(), pos = fragment.region;
      if (!r.width || !r.height) return;
      setPlacement(passageCard(frame.getBoundingClientRect(), {
        left: r.left + pos.left * r.width, right: r.left + pos.right * r.width,
        top: r.top + pos.top * r.height, bottom: r.top + pos.bottom * r.height,
      }));
    };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(frame); resize.observe(sheet);
    return () => resize.disconnect();
  }, [fragment, mode, visible]);

  const ask = (action: SelectionAction, selected: Fragment, custom = "") => {
    if (busy) return;
    setInfo(""); setResult(undefined);
    void run(action === "translate" ? "正在翻译选段…" : "正在阅读选段…", async (job) => {
      const answer = await askSelection(action, selected.text, custom, job);
      job.signal.throwIfAborted();
      setResult({ ...selected, action, question: custom, answer: answer.text, mismatch: answer.numericMismatch });
    });
  };
  const show = (next: Mode, target?: Language) => {
    if (target && !busy) changeLanguage(target);
    setMode(next); changeVisible(true); setIssue(""); setInfo("");
  };
  useImperativeHandle(ref, () => ({
    show,
    fromSelection: (action, selected) => {
      if (busy) {
        changeVisible(true);
        setInfo("请先停止或完成当前任务，再处理新的选段。");
        return;
      }
      content.current?.scrollTo({ top: 0 });
      show("fragment"); setQuestion(""); setFragment(selected); setResult(undefined);
      if (action === "question") requestAnimationFrame(() => input.current?.focus());
      else ask(action, selected);
    },
  }));
  const close = () => { stop(); setInfo(""); changeVisible(false); };
  const addNote = useCallback(async (text: string) => {
    if (attachment || !actions.append || saving) return;
    setSaving(true);
    try {
      await actions.append(paper.id, text);
      setInfo("已追加到论文笔记。");
    } catch (e) { setIssue(readError(e, "保存笔记失败。")); }
    finally { setSaving(false); }
  }, [attachment, actions, paper.id, saving, setIssue]);

  const handleDownloadTableCsv = useCallback((table: ReconstructedPdfTable, tableIdx: number) => {
    const safeBase = paperTitle.replace(/[\\/:*?"<>|\r\n]+/g, "-").replace(/\s+/g, "_").slice(0, 48) || "pdf-table";
    const filename = `${safeBase}-p${current}-table-${tableIdx + 1}.csv`;
    try { downloadText(filename, `\uFEFF${table.csvText}`, "text/csv;charset=utf-8"); }
    catch { void navigator.clipboard?.writeText?.(table.csvText).catch(() => {}); }
    setInfo(`已导出表格 CSV：${filename}（${table.rows.length} 行）。`);
  }, [current, paperTitle]);

  const handleHandoffDesign = useCallback((table: ReconstructedPdfTable) => {
    const sources = buildConditionSourcesForTable(table, paper, paperTitle, current, plainPageText);
    const conditions = deduplicateConditionRows(extractReactionConditionsFromSources(sources));
    const topicQuery = table.caption?.trim() || `${paperTitle} [p.${current}] 筛选表`;
    requestLiteratureDesignHandoff(buildDesignHandoffFromConditions({ projectId: actions.clipProject || "default", topicQuery, conditions }));
    setInfo(`已将表格反应条件（${conditions.length || 1} 组证据）送入 /design 实验设计。`);
    dispatchSkillRouteNavigate({ skillId: "design", subpageId: "design" });
  }, [actions.clipProject, current, paper, paperTitle, plainPageText]);

  const handleHandoffDraw = useCallback((options: { readonly label: string; readonly smiles: string; readonly reactionSmiles?: string; readonly molecularFormula?: string }) => {
    requestLiteratureDrawHandoff({
      label: options.label, smiles: options.smiles, reactionSmiles: options.reactionSmiles,
      molecularFormula: options.molecularFormula, sourceRef: `${paperTitle} [p.${current}]`, paperTitle, createdAt: Date.now(),
    });
    setInfo(`已将 ${options.label} (SMILES) 送入 /draw 绘图。`);
    dispatchSkillRouteNavigate({ skillId: "draw" });
  }, [current, paperTitle]);

  const handleHandoffSpectrum = useCallback((targetFingerprints: readonly CompoundSpectralFingerprint[]) => {
    if (targetFingerprints.length === 0) return;
    requestLiteratureSpectrumHandoff({
      projectId: actions.clipProject || "default",
      fingerprints: targetFingerprints,
      sourceSummary: `${paperTitle} [p.${current}] (${targetFingerprints.length} 组 SI 表征指纹)`,
      createdAt: Date.now(),
    });
    setInfo(`已将 ${targetFingerprints.length} 组 SI 谱图指纹送入 /spectrum 逐峰核验。`);
    dispatchSkillRouteNavigate({ skillId: "spectrum", subpageId: "overview" });
  }, [actions.clipProject, current, paperTitle]);

  const translate = (first: number, last: number) => {
    if (busy) return;
    const lang = language;
    setInfo("");
    void run("正在读取 PDF…", async (job) => {
      const pages = rangeOfPages(first, last, pdf.numPages);
      let added = 0, reused = 0;
      const skipped: number[] = [];
      for (const page of pages) {
        job.signal.throwIfAborted();
        const key = keyFor(page, lang), saved = translations.get(key);
        if (saved && saved.pairs.length === saved.total) { reused++; continue; }
        const original = await readParagraphs(pdf, page, job.signal);
        if (!original.length) { skipped.push(page); continue; }
        await translatePage(original, lang, job, (part, total) => {
          job.progress("正在翻译第 " + page + " 页" + (total > 1 ? " · " + part + " / " + total : "") + (pages.length > 1 ? " · 共 " + pages.length + " 页" : ""));
        }, saved?.pairs, (pairs) => {
          if (job.signal.aborted) return;
          setTranslations((cache) => new Map(cache).set(key, { page, language: lang, pairs, total: original.length }));
        });
        added++;
      }
      job.signal.throwIfAborted();
      setRange(false);
      const parts = [
        added ? "完成 " + added + " 页" : "",
        reused ? "复用 " + reused + " 页" : "",
        skipped.length ? "第 " + skipped.slice(0, 10).join("、") + (skipped.length > 10 ? " 等" : "") + " 页没有文字层，需先 OCR。" : "",
      ].filter(Boolean);
      if (pages.length > 1 || skipped.length || reused) setInfo(parts.join(" · "));
    });
  };

  if (!visible) return null;
  const canTranslate = !!source?.length && !busy;
  const runCount = source ? translationBatches(source).length : 0;
  const complete = !!row && row.total === row.pairs.length;
  const effectiveCurrentPart = syncedPartId ?? selectedPart;
  const note = result && ["### 第 " + result.page + " 页 · AI " + actionNames[result.action], "> " + result.text, result.question, result.answer, result.mismatch ? numericHint : ""].filter(Boolean).join("\n\n");
  const askQuestion = () => { if (fragment && question.trim() && !busy) ask("question", fragment, question.trim()); };
  const hasFingerprints = pageFingerprints.length > 0;

  return (
    <aside ref={card} className="reading-companion" aria-label="双语与选段阅读" data-mode={mode} style={mode === "fragment" ? placement : undefined}>
      <header className="rc-head">
        <div className="rc-tabs">
          <button type="button" aria-pressed={mode === "bilingual"} onClick={() => show("bilingual")}>双语阅读</button>
          <button type="button" disabled={!fragment} aria-pressed={mode === "fragment"} onClick={() => show("fragment")}>选段</button>
          <button type="button" data-testid="rc-tab-structures" aria-pressed={mode === "structures"} onClick={() => show("structures")}>表格/结构</button>
        </div>
        <button type="button" title="关闭阅读助手" aria-label="关闭阅读助手" onClick={close}><Icon name="close" size={15} /></button>
      </header>
      {mode === "bilingual" && (
        <>
          <div className="rc-bar">
            <span className="rc-page">第 {current} 页</span>
            <select aria-label="译文语言" disabled={busy} value={language}
              onChange={(e) => { changeLanguage(e.target.value as Language); setIssue(""); setInfo(""); setSelectedPart(0); }}>
              <option value="zh">中文</option><option value="en">English</option>
            </select>
            <div className="rc-gap" />
            {row && <button type="button" aria-label="逐段对照" aria-pressed={showOriginal} onClick={() => setShowOriginal((v) => !v)}>逐段对照</button>}
            <button type="button" title="选择翻译页码" aria-expanded={range} disabled={busy}
              onClick={() => { setFrom(current); setTo(current); setRange((v) => !v); setIssue(""); }}>选页</button>
          </div>
          {range && (
            <div className="rc-range">
              <span>第</span>
              <input type="number" min={1} max={pdf.numPages} aria-label="翻译起始页" value={from || ""} disabled={busy} onChange={(e) => setFrom(Number(e.target.value))} />
              <span>至</span>
              <input type="number" min={1} max={pdf.numPages} aria-label="翻译结束页" value={to || ""} disabled={busy} onChange={(e) => setTo(Number(e.target.value))} />
              <span>页</span>
              <button type="button" className="rc-primary" disabled={busy || from < 1 || to < from || to > pdf.numPages} onClick={() => translate(from, to)}>
                翻译 {Math.max(0, to - from + 1)} 页
              </button>
              <small>逐页发送所选文字，长页可能分多次调用。已译内容在本次阅读中复用。</small>
            </div>
          )}
        </>
      )}
      {mode === "structures" && (
        <div className="rc-bar">
          <span className="rc-page">第 {current} 页</span>
          <span className="rc-ocsr-stat">表格 {reconstructedTables.length}</span>
          <span className="rc-ocsr-stat">结构 {recognizedChemicals.length}</span>
          {hasFingerprints && <span className="rc-ocsr-stat">SI 指纹 {pageFingerprints.length}</span>}
        </div>
      )}
      <div className="rc-scroll" ref={content}>
        {mode === "fragment" && fragment ? (
          <>
            <button type="button" className="rc-location" onClick={() => locate(fragment.page, fragment.text)}>
              <Icon name="book" size={14} />第 {fragment.page} 页 · 回到原句<Icon name="arrow-right" size={14} />
            </button>
            <details key={fragment.page + fragment.text.slice(0, 64)} className="rc-quote">
              <summary>查看选段</summary>
              <blockquote>{renderScientificText(mask(fragment.text))}</blockquote>
            </details>
            <div className="rc-quick">
              <button type="button" aria-label="重新翻译选段" disabled={busy} onClick={() => ask("translate", fragment)}>
                译为{targetLanguage(fragment.text) === "zh" ? "中文" : "英文"}
              </button>
              <button type="button" disabled={busy} onClick={() => ask("explain", fragment)}>解释这一段</button>
            </div>
            {result && (
              <article className="rc-answer">
                <h4><Icon name="spark" size={15} />{renderScientificText(mask(result.question || actionNames[result.action]))}</h4>
                <p>{renderScientificText(mask(result.answer))}</p>
                {result.mismatch && <small className="rc-alert">{numericHint}</small>}
                <div className="rc-quick">
                  {!attachment && actions.append && note && (
                    <button type="button" disabled={saving} onClick={() => void addNote(note)}><Icon name="note" size={14} />追加到笔记</button>
                  )}
                  <button type="button" onClick={() => {
                    void navigator.clipboard.writeText(shareText(result.answer)).then(() => setInfo("已复制。"), () => setInfo("请手动复制文本。"));
                  }}>复制</button>
                </div>
              </article>
            )}
          </>
        ) : mode === "bilingual" ? (
          <>
            {pageIssue && <p className="rc-alert">{pageIssue}</p>}
            {!row && !pageIssue && source && !source.length && (
              <div className="rc-intro">
                <Icon name="document" size={23} /><strong>这一页没有文字层</strong>
                <p>可用「扫描件识别」处理图像页，或滚动到其他页面。</p>
              </div>
            )}
            {!row && !pageIssue && (!source || !!source.length) && (
              <div className={syncedPartId !== null && source?.length ? "rc-intro rc-intro--compact" : "rc-intro"}>
                <div className="rc-badge">文<span>A</span></div>
                <strong>{!source ? "正在读取页面…" : "对照阅读第 " + current + " 页"}</strong>
                <p>译文跟随当前 PDF 页码。点击译文段落可核对原句。</p>
                <button type="button" className="rc-primary" onClick={() => translate(current, current)} disabled={!canTranslate}>
                  <Icon name="spark" size={15} />翻译本页
                </button>
                <small>{runCount > 1 ? "本页将分 " + runCount + " 次调用。" : ""}只发送本页文字，不含图片。</small>
              </div>
            )}
            {!row && syncedPartId !== null && source && source.length > 0 && (
              <div className="rc-paragraphs">
                {source.map((para, idx) => {
                  const id = idx + 1;
                  return (
                    <button type="button" className="rc-pair" key={id}
                      ref={(el) => { if (el) pairRefs.current.set(id, el); else pairRefs.current.delete(id); }}
                      data-current={id === effectiveCurrentPart}
                      data-synced-from-pdf={id === syncedPartId ? "true" : undefined}
                      title="定位原句"
                      onClick={() => { if (syncKey) setDismissedSyncKey(syncKey); setSelectedPart(id); locate(current, para); }}>
                      <small>{String(id).padStart(2, "0")}</small>
                      <span><em>{renderScientificText(mask(para))}</em></span>
                    </button>
                  );
                })}
              </div>
            )}
            {row && (
              <div className="rc-paragraphs">
                {row.pairs.map((pair) => (
                  <button type="button" className="rc-pair" key={pair.id}
                    ref={(el) => { if (el) pairRefs.current.set(pair.id, el); else pairRefs.current.delete(pair.id); }}
                    data-current={pair.id === effectiveCurrentPart}
                    data-synced-from-pdf={pair.id === syncedPartId ? "true" : undefined}
                    title="定位原句"
                    onClick={() => { if (syncKey) setDismissedSyncKey(syncKey); setSelectedPart(pair.id); locate(current, pair.original); }}>
                    <small>{String(pair.id).padStart(2, "0")}</small>
                    <span>
                      {showOriginal && <em>{renderScientificText(mask(pair.original))}</em>}
                      {renderScientificText(mask(pair.translation))}
                      {pair.numericMismatch && <b>{numericHint}</b>}
                    </span>
                  </button>
                ))}
                {!complete && !busy && <button type="button" className="rc-primary" onClick={() => translate(current, current)}>继续翻译本页</button>}
              </div>
            )}
          </>
        ) : (
          <div className="rc-ocsr-pane" data-testid="pdf-table-ocsr-pane">
            {structuresIssue && <p className="rc-alert">{structuresIssue}</p>}
            {hasFingerprints && (
              <section className="rc-ocsr-section" data-testid="pdf-ocsr-si-fingerprints" aria-label="SI 谱图表征指纹">
                <div className="rc-ocsr-section-head">
                  <strong>SI 谱图表征指纹 ({pageFingerprints.length})</strong>
                  <button type="button" className="rc-primary rc-ocsr-btn" data-testid="pdf-ocsr-handoff-spectrum"
                    onClick={() => handleHandoffSpectrum(pageFingerprints)}>送入 /spectrum 逐峰核验</button>
                </div>
                <div className="rc-ocsr-list">
                  {pageFingerprints.map((fp, fpIdx) => (
                    <article key={fp.id || `fp-${fpIdx}`} className="rc-ocsr-card" data-testid={`pdf-ocsr-fingerprint-card-${fpIdx}`}>
                      <div className="rc-ocsr-card-head">
                        <div className="rc-ocsr-title-row">
                          <strong>{renderScientificText(mask(fp.compoundName))}</strong>
                          <span className="rc-ocsr-badge">{fp.sourceRef}</span>
                        </div>
                        {pageFingerprints.length > 1 && (
                          <button type="button" className="rc-ocsr-ghost-btn" data-testid={`pdf-ocsr-handoff-spectrum-${fpIdx}`}
                            onClick={() => handleHandoffSpectrum([fp])}>单化合物核验</button>
                        )}
                      </div>
                      {fp.smiles && <code className="rc-ocsr-smiles">{fp.smiles}</code>}
                      <div className="rc-ocsr-pills">
                        {summarizeFingerprintPills(fp).map((pill) => (
                          <span key={`${fp.id}-${pill.key}`} className={`rc-ocsr-pill rc-ocsr-pill--${pill.category}`}>
                            <span className="rc-ocsr-pill-cat">{renderScientificText(pill.catLabel)}</span>
                            <span>{renderScientificText(mask(pill.valueLabel))}</span>
                          </span>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {(reconstructedTables.length > 0 || !hasFingerprints) && (
              <section className="rc-ocsr-section" aria-label="重构多列实验筛选表">
                <div className="rc-ocsr-section-head">
                  <strong>重构多列实验筛选表 ({reconstructedTables.length})</strong>
                </div>
                {reconstructedTables.length === 0 ? (
                  <div className="rc-ocsr-empty">
                    <strong>{structuresLoading && !structPage ? `正在扫描第 ${current} 页坐标网格…` : `第 ${current} 页未检出多列对齐表格`}</strong>
                    <span>翻至含反应条件筛选表（Table 1 / Table S1 等）的页面可自动重构行列并导出 CSV 或送入 /design。</span>
                  </div>
                ) : (
                  <div className="rc-ocsr-list">
                    {reconstructedTables.map((table, tableIdx) => {
                      const colCount = Math.max(table.headers.length, ...table.rows.map((r) => r.length), 0);
                      const reactionRows = table.reactionEntries.filter((e) => Boolean(e.reactionSmiles));
                      return (
                        <article key={table.id || `table-${tableIdx}`} className="rc-ocsr-card" data-testid={`pdf-ocsr-table-card-${tableIdx}`}>
                          <div className="rc-ocsr-card-head">
                            <div className="rc-ocsr-title-row">
                              <strong>{renderScientificText(mask(table.caption || `第 ${current} 页重构数据表 #${tableIdx + 1}`))}</strong>
                              <span className="rc-ocsr-badge">{table.rows.length} 行 × {colCount} 列</span>
                            </div>
                            <div className="rc-ocsr-actions">
                              <button type="button" className="rc-ocsr-ghost-btn" data-testid={`pdf-table-download-csv-${tableIdx}`}
                                onClick={() => handleDownloadTableCsv(table, tableIdx)}>下载表格 CSV</button>
                              <button type="button" className="rc-primary rc-ocsr-btn" data-testid={`pdf-table-handoff-design-${tableIdx}`}
                                onClick={() => handleHandoffDesign(table)}>送入 /design 实验设计</button>
                            </div>
                          </div>
                          <div className="rc-ocsr-table-wrap">
                            <table className="rc-ocsr-table">
                              {table.headers.length > 0 && (
                                <thead>
                                  <tr>{table.headers.map((header, hIdx) => <th key={`h-${hIdx}`}>{renderScientificText(mask(header || `列 ${hIdx + 1}`))}</th>)}</tr>
                                </thead>
                              )}
                              <tbody>
                                {table.rows.map((r, rIdx) => (
                                  <tr key={`r-${rIdx}`}>
                                    {Array.from({ length: Math.max(table.headers.length, r.length) }).map((_, cIdx) => (
                                      <td key={`c-${rIdx}-${cIdx}`}>{renderScientificText(mask(r[cIdx] ?? ""))}</td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          {reactionRows.length > 0 && (
                            <div className="rc-ocsr-reactions">
                              {reactionRows.slice(0, 3).map((entry, eIdx) => (
                                <div key={`${entry.entryLabel}-${eIdx}`} className="rc-ocsr-reaction-row">
                                  <span>
                                    Entry {entry.entryLabel}: {renderScientificText(mask(entry.substrateName ?? "底物"))} → {renderScientificText(mask(entry.productName ?? "产物"))}
                                  </span>
                                  <button type="button" className="rc-ocsr-ghost-btn" onClick={() => handleHandoffDraw({
                                    label: `${entry.substrateName ?? "Substrate"} → ${entry.productName ?? "Product"} (Entry ${entry.entryLabel})`,
                                    smiles: entry.productSmiles || entry.substrateSmiles || entry.reactionSmiles!,
                                    reactionSmiles: entry.reactionSmiles,
                                  })}>送入 /draw 绘图</button>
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
              <section className="rc-ocsr-section" aria-label="识别化学结构式与 SMILES">
                <div className="rc-ocsr-section-head">
                  <strong>识别化学结构式与 SMILES ({recognizedChemicals.length})</strong>
                </div>
                {recognizedChemicals.length === 0 ? (
                  <div className="rc-ocsr-empty">
                    <strong>{structuresLoading && !structPage ? `正在识别第 ${current} 页化学实体…` : `第 ${current} 页暂未识别到已知化学物名称或缩写`}</strong>
                    <span>支持催化底物、呋喃衍生物（HMF / DFF / FDCA）、偶联底物、溶剂与配体的 SMILES 及 CAS 校验解析。</span>
                  </div>
                ) : (
                  <div className="rc-ocsr-list">
                    {recognizedChemicals.map((chem, chemIdx) => {
                      const casCheck = chem.casNumber ? validateCasNumber(chem.casNumber) : null;
                      const verifiedCas = casCheck?.valid ? casCheck.normalized : undefined;
                      return (
                        <article key={`${chem.smiles}-${chem.canonicalName}-${chemIdx}`} className="rc-ocsr-card" data-testid={`pdf-ocsr-chemical-card-${chemIdx}`}>
                          <div className="rc-ocsr-card-head">
                            <div className="rc-ocsr-title-row">
                              <strong>{renderScientificText(mask(chem.canonicalName))}</strong>
                              <span className={`rc-ocsr-role rc-ocsr-role--${chem.role}`}>{CHEMICAL_ROLE_LABELS[chem.role] ?? chem.role}</span>
                            </div>
                            <button type="button" className="rc-primary rc-ocsr-btn" data-testid={`pdf-chem-handoff-draw-${chemIdx}`}
                              onClick={() => handleHandoffDraw({ label: chem.canonicalName, smiles: chem.smiles, molecularFormula: chem.molecularFormula })}>
                              送入 /draw 绘图
                            </button>
                          </div>
                          <div className="rc-ocsr-meta">
                            {chem.molecularFormula && (
                              <span className="rc-ocsr-formula">分子式: <strong>{renderScientificText(chem.molecularFormula)}</strong></span>
                            )}
                            {verifiedCas && (
                              <span className="rc-ocsr-cas" data-testid="pdf-ocsr-verified-cas" title="CAS Registry Mod-10 校验通过">
                                CAS {verifiedCas} ✓
                              </span>
                            )}
                          </div>
                          <div className="rc-ocsr-smiles-box">
                            <span>SMILES</span>
                            <code className="rc-ocsr-smiles">{chem.smiles}</code>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
      <footer>
        {busy && (
          <div className="rc-status" role="status">
            <span>{progress}</span>
            <button type="button" onClick={() => { stop(); setInfo("已停止。已完成的段落可以继续查看。"); }}>停止</button>
          </div>
        )}
        {issue && <p className="rc-alert" role="alert">{issue}</p>}
        {info && <p className="rc-info" role="status">{info}</p>}
        {mode === "fragment" && (
          <form className="rc-compose" onSubmit={(e) => { e.preventDefault(); askQuestion(); }}>
            <textarea ref={input} rows={1} value={question} maxLength={2400} placeholder="针对选段提问…" aria-label="选段问题"
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); askQuestion(); } }} />
            <button type="submit" className="rc-primary" aria-label="发送选段问题" disabled={busy || !question.trim()}>
              <Icon name="send" size={15} />
            </button>
          </form>
        )}
        {mode === "bilingual" && available.length > 0 && (
          <div className="rc-translated">
            <select aria-label="跳到已译页" value={row ? row.page : ""} onChange={(e) => { if (e.target.value) locate(Number(e.target.value)); }}>
              {!row && <option value="">已译 {available.length} 页</option>}
              {available.map((r) => <option key={r.page} value={r.page}>译文 · 第 {r.page} 页{r.pairs.length === r.total ? "" : "（部分）"}</option>)}
            </select>
            <button type="button" onClick={() => downloadText("双语摘录.md", shareText("# " + paper.title + "\n\nAI 对照译文 · 请对照原文核验数字与术语\n\n" + available.map(pageMarkdown).join("\n\n")))}>
              <Icon name="download" size={14} />导出译文
            </button>
          </div>
        )}
        <p className="rc-disclosure" title={actions.model}>
          {mode === "structures"
            ? "本地确定性解析 · 不调用在线模型，不计费"
            : actions.model + " · " + (mode === "fragment" ? "仅发送选段和问题" : "按所选页发送文字") + "，可能计费"}
        </p>
      </footer>
    </aside>
  );
});
