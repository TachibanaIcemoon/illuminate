import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
} from "react";

import type { Paper, PaperFolder } from "../../shared/models";
import { KnowledgeGraph } from "../graph/KnowledgeGraph";
import {
  calculateDegrees,
  generateGraphEdges,
  normalizeConcepts,
} from "../graph/graphData";
import {
  generationAttemptSignature,
  groupKnowledgePapers,
  missingConceptPaperIDs,
  reconcileScopeSelection,
  shouldAutomaticallyGenerate,
  scopeSelectionState,
  selectedKnowledgePapers,
  updateScopeSelection,
  type ScopeSelectionState,
} from "../graph/knowledgeScope";
import {
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  consumeKnowledgeNetworkSelection,
  type KnowledgeNetworkSelectionRequest,
} from "../projects/types";
import { readBrandedStorage } from "../workbench/brandStorage";
import "./KnowledgeWorkspace.css";

const AUTO_GENERATE_STORAGE_KEY = "illuminate.knowledge.auto-generate";
const STYLE_ELEMENT_ID = "illuminate-knowledge-analysis-styles";

const KNOWLEDGE_ANALYSIS_STYLES = `
.knowledge-scope__summary-card {
  display: grid;
  gap: 7px;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--paper);
  border: 1px solid var(--line);
}
.knowledge-scope__summary-text {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink);
  line-height: 1.4;
}
.knowledge-scope__quick-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.knowledge-scope__quick-btns button,
.knowledge-scope__group-action {
  padding: 2px 7px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--graphite);
  font: inherit;
  font-size: 10.5px;
  font-weight: 580;
  cursor: pointer;
}
.knowledge-scope__quick-btns button:hover:not(:disabled),
.knowledge-scope__group-action:hover:not(:disabled) {
  border-color: var(--system-blue);
  color: var(--system-blue-strong);
  background: var(--system-blue-soft);
}
.knowledge-scope__quick-btns button:disabled,
.knowledge-scope__group-action:disabled {
  opacity: 0.5;
  cursor: default;
}
.knowledge-scope__filter {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 9px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--paper);
  color: var(--ink);
  font: inherit;
  font-size: 11.5px;
}
.knowledge-scope__group-head {
  display: flex;
  align-items: center;
  gap: 4px;
}
.knowledge-scope__group-head .knowledge-scope__row--group {
  flex: 1 1 auto;
}
.knowledge-workspace--sidebar-hidden {
  grid-template-columns: minmax(0, 1fr) !important;
}
.knowledge-workspace__main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow: hidden;
}
.knowledge-analysis-panel {
  flex: 0 0 auto;
  border-bottom: 1px solid var(--line);
  background: var(--surface);
  padding: 9px 14px;
  display: grid;
  gap: 8px;
}
.knowledge-analysis-panel__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.knowledge-analysis-panel__kpis {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  font-size: 12px;
}
.knowledge-analysis-panel__kpis strong {
  font-weight: 660;
  color: var(--ink);
}
.knowledge-analysis-kpi {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--paper);
  border: 1px solid var(--line);
  color: var(--graphite);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.knowledge-analysis-kpi b {
  color: var(--ink);
}
.knowledge-analysis-panel__toggle {
  padding: 3px 9px;
  border: 1px solid var(--line-strong);
  border-radius: 6px;
  background: var(--paper);
  color: var(--graphite);
  font: inherit;
  font-size: 11px;
  font-weight: 580;
  cursor: pointer;
}
.knowledge-analysis-panel__toggle:hover {
  border-color: var(--system-blue);
  color: var(--system-blue-strong);
}
.knowledge-analysis-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 8px;
}
.knowledge-analysis-card {
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--paper);
  display: grid;
  gap: 5px;
  align-content: start;
}
.knowledge-analysis-card h4 {
  margin: 0;
  font-size: 11.5px;
  font-weight: 650;
  color: var(--graphite);
}
.knowledge-analysis-card p {
  margin: 0;
  font-size: 11px;
  color: var(--muted);
  line-height: 1.45;
}
.knowledge-analysis-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.knowledge-analysis-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 8px;
  border: 1px solid var(--line-strong);
  border-radius: 999px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.knowledge-analysis-chip:hover,
.knowledge-analysis-chip[aria-pressed="true"] {
  border-color: var(--system-blue);
  background: var(--system-blue-soft);
  color: var(--system-blue-strong);
}
.knowledge-analysis-chip span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.knowledge-analysis-chip small {
  color: var(--muted);
  font-size: 10px;
  flex-shrink: 0;
}
.knowledge-analysis-groups {
  display: grid;
  gap: 4px;
  max-height: 86px;
  overflow: auto;
}
.knowledge-analysis-group-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 5px;
  font-size: 11px;
  line-height: 1.4;
}
.knowledge-analysis-group-row strong {
  color: var(--ink);
}
.knowledge-analysis-group-row span {
  color: var(--graphite);
}
`;

function ensureKnowledgeAnalysisStyles(): void {
  if (typeof document === "undefined" || !document.head) return;
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ELEMENT_ID;
  style.textContent = KNOWLEDGE_ANALYSIS_STYLES;
  document.head.appendChild(style);
}

export interface KnowledgeWorkspaceProps {
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  onOpenPaper: (id: string) => void;
  onGenerateConcepts?: (ids: string[]) => Promise<void>;
  generating?: boolean;
  generationProgress?: string;
  onCancelGeneration?: () => void;
  /** Controlled multi-paper selection when embedded inside unified Knowledge Network studio. */
  selectedPaperIDs?: ReadonlySet<string>;
  onSelectedPaperIDsChange?: (next: Set<string>) => void;
  initialSelectedPaperIDs?: readonly string[];
  initialFolderID?: string;
  hideScopeSidebar?: boolean;
}

interface ScopeCheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked"> {
  state: ScopeSelectionState;
}

function ScopeCheckbox({
  state,
  ...props
}: ScopeCheckboxProps): React.JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = state === "mixed";
  }, [state]);

  return (
    <input
      {...props}
      ref={inputRef}
      type="checkbox"
      checked={state === "checked"}
      aria-checked={state === "mixed" ? "mixed" : state === "checked"}
    />
  );
}

function readAutoGeneratePreference(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const stored = readBrandedStorage(
      window.localStorage,
      AUTO_GENERATE_STORAGE_KEY,
    );
    return stored === null ? true : stored === "true";
  } catch {
    return true;
  }
}

function writeAutoGeneratePreference(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTO_GENERATE_STORAGE_KEY, String(enabled));
  } catch {
    // A blocked localStorage must not prevent this session's setting from working.
  }
}

export interface MultiPaperConceptAnalysis {
  selectedPaperCount: number;
  selectedFolderCount: number;
  analyzedPaperCount: number;
  uniqueConceptCount: number;
  edgeCount: number;
  sharedConcepts: Array<{
    name: string;
    paperCount: number;
    folderCount: number;
    degree: number;
  }>;
  crossFolderBridges: Array<{
    name: string;
    folderNames: string[];
    paperCount: number;
  }>;
  folderSummaries: Array<{
    folderID: string;
    folderName: string;
    paperCount: number;
    totalConcepts: number;
    exclusiveConcepts: string[];
  }>;
  keyConnections: Array<{
    source: string;
    target: string;
    crossPaper: boolean;
  }>;
}

export function analyzeSelectedPaperConcepts(
  selectedPapers: readonly Paper[],
  folders: readonly PaperFolder[],
): MultiPaperConceptAnalysis {
  const folderNameByID = new Map(folders.map((f) => [f.id, f.name]));
  const paperFolderKey = (paper: Paper): string =>
    paper.folderID && folderNameByID.has(paper.folderID)
      ? paper.folderID
      : "__unfiled__";
  const paperFolderLabel = (paper: Paper): string =>
    paper.folderID && folderNameByID.has(paper.folderID)
      ? folderNameByID.get(paper.folderID)!
      : "未归类文献";

  const involvedFolders = new Set(selectedPapers.map(paperFolderKey));
  const rawConcepts = selectedPapers.flatMap(
    (paper) => paper.analysis?.concepts ?? [],
  );
  const normalized = normalizeConcepts(rawConcepts);
  const edges = generateGraphEdges(normalized);
  const degrees = calculateDegrees(normalized, edges);

  const conceptPapers = new Map<string, Set<string>>();
  const conceptFolders = new Map<string, Set<string>>();

  for (const paper of selectedPapers) {
    const fLabel = paperFolderLabel(paper);
    const seenInPaper = new Set<string>();
    for (const concept of paper.analysis?.concepts ?? []) {
      const clean = concept.name.trim();
      if (!clean || seenInPaper.has(clean)) continue;
      seenInPaper.add(clean);
      if (!conceptPapers.has(clean)) conceptPapers.set(clean, new Set());
      conceptPapers.get(clean)!.add(paper.id);
      if (!conceptFolders.has(clean)) conceptFolders.set(clean, new Set());
      conceptFolders.get(clean)!.add(fLabel);
    }
  }

  const sharedConcepts = normalized
    .map((concept) => ({
      name: concept.name,
      paperCount: conceptPapers.get(concept.name)?.size ?? 0,
      folderCount: conceptFolders.get(concept.name)?.size ?? 0,
      degree: degrees.get(concept.name) ?? 0,
    }))
    .filter((item) =>
      selectedPapers.length >= 2 ? item.paperCount >= 2 : item.paperCount >= 1,
    )
    .sort(
      (a, b) =>
        b.paperCount - a.paperCount ||
        b.folderCount - a.folderCount ||
        b.degree - a.degree ||
        a.name.localeCompare(b.name),
    )
    .slice(0, 10);

  const crossFolderBridges =
    involvedFolders.size >= 2
      ? normalized
          .map((concept) => ({
            name: concept.name,
            folderNames: [...(conceptFolders.get(concept.name) ?? [])],
            paperCount: conceptPapers.get(concept.name)?.size ?? 0,
            degree: degrees.get(concept.name) ?? 0,
          }))
          .filter((item) => item.folderNames.length >= 2)
          .sort(
            (a, b) =>
              b.folderNames.length - a.folderNames.length ||
              b.paperCount - a.paperCount ||
              b.degree - a.degree ||
              a.name.localeCompare(b.name),
          )
          .slice(0, 8)
      : [];

  const papersByFolder = new Map<
    string,
    { folderID: string; folderName: string; papers: Paper[] }
  >();
  for (const paper of selectedPapers) {
    const fID = paperFolderKey(paper);
    const fName = paperFolderLabel(paper);
    const bucket = papersByFolder.get(fID);
    if (bucket) bucket.papers.push(paper);
    else
      papersByFolder.set(fID, {
        folderID: fID,
        folderName: fName,
        papers: [paper],
      });
  }

  const folderSummaries = [...papersByFolder.values()].map((bucket) => {
    const groupConcepts = normalizeConcepts(
      bucket.papers.flatMap((p) => p.analysis?.concepts ?? []),
    );
    const exclusive = groupConcepts
      .filter((concept) => {
        if (involvedFolders.size >= 2) {
          return (conceptFolders.get(concept.name)?.size ?? 0) === 1;
        }
        return (conceptPapers.get(concept.name)?.size ?? 0) === 1;
      })
      .sort(
        (a, b) =>
          (degrees.get(b.name) ?? 0) - (degrees.get(a.name) ?? 0) ||
          a.name.localeCompare(b.name),
      )
      .slice(0, 4)
      .map((c) => c.name);
    return {
      folderID: bucket.folderID,
      folderName: bucket.folderName,
      paperCount: bucket.papers.length,
      totalConcepts: groupConcepts.length,
      exclusiveConcepts: exclusive,
    };
  });

  const keyConnections = edges
    .map((edge) => {
      const leftPapers = conceptPapers.get(edge.source) ?? new Set<string>();
      const rightPapers = conceptPapers.get(edge.target) ?? new Set<string>();
      const unionSize = new Set([...leftPapers, ...rightPapers]).size;
      const crossPaper = unionSize >= 2;
      const score =
        (crossPaper ? 100 : 0) +
        (degrees.get(edge.source) ?? 0) +
        (degrees.get(edge.target) ?? 0);
      return { source: edge.source, target: edge.target, crossPaper, score };
    })
    .sort((a, b) => b.score - a.score || a.source.localeCompare(b.source))
    .slice(0, 6)
    .map(({ source, target, crossPaper }) => ({ source, target, crossPaper }));

  return {
    selectedPaperCount: selectedPapers.length,
    selectedFolderCount: involvedFolders.size,
    analyzedPaperCount: selectedPapers.filter(
      (p) => (p.analysis?.concepts.length ?? 0) > 0,
    ).length,
    uniqueConceptCount: normalized.length,
    edgeCount: edges.length,
    sharedConcepts,
    crossFolderBridges,
    folderSummaries,
    keyConnections,
  };
}

function resolveInitialPaperIDs(
  papers: readonly Paper[],
  initialSelectedPaperIDs?: readonly string[],
  initialFolderID?: string,
  handoff?: KnowledgeNetworkSelectionRequest,
): { ids: Set<string>; customized: boolean } {
  const validIDs = new Set(papers.map((paper) => paper.id));
  if (handoff) {
    if (handoff.paperIDs && handoff.paperIDs.length > 0) {
      const matched = handoff.paperIDs.filter((id) => validIDs.has(id));
      if (matched.length > 0) return { ids: new Set(matched), customized: true };
    }
    if (handoff.folderIDs && handoff.folderIDs.length > 0) {
      const folderSet = new Set(handoff.folderIDs);
      const matched = papers
        .filter((paper) => paper.folderID && folderSet.has(paper.folderID))
        .map((paper) => paper.id);
      return { ids: new Set(matched), customized: true };
    }
  }
  if (initialSelectedPaperIDs && initialSelectedPaperIDs.length > 0) {
    return {
      ids: new Set(initialSelectedPaperIDs.filter((id) => validIDs.has(id))),
      customized: true,
    };
  }
  if (initialFolderID) {
    return {
      ids: new Set(
        papers
          .filter((paper) => paper.folderID === initialFolderID)
          .map((paper) => paper.id),
      ),
      customized: true,
    };
  }
  return { ids: validIDs, customized: false };
}

export function KnowledgeWorkspace({
  papers,
  folders,
  onOpenPaper,
  onGenerateConcepts,
  generating = false,
  generationProgress,
  onCancelGeneration,
  selectedPaperIDs: controlledSelectedPaperIDs,
  onSelectedPaperIDsChange,
  initialSelectedPaperIDs,
  initialFolderID,
  hideScopeSidebar = false,
}: KnowledgeWorkspaceProps): React.JSX.Element {
  ensureKnowledgeAnalysisStyles();

  const paperIDSignature = useMemo(
    () => papers.map((paper) => paper.id).sort().join("\u0000"),
    [papers],
  );
  const initialStateRef = useRef<{ ids: Set<string>; customized: boolean } | null>(
    null,
  );
  if (!initialStateRef.current) {
    initialStateRef.current = resolveInitialPaperIDs(
      papers,
      initialSelectedPaperIDs,
      initialFolderID,
      controlledSelectedPaperIDs ? undefined : consumeKnowledgeNetworkSelection(),
    );
  }

  const [internalSelectedPaperIDs, setInternalSelectedPaperIDs] = useState<
    Set<string>
  >(() => initialStateRef.current!.ids);
  const selectionCustomizedRef = useRef(initialStateRef.current.customized);

  const selectedPaperIDs =
    controlledSelectedPaperIDs ?? internalSelectedPaperIDs;

  const applySelection = useCallback(
    (updater: (current: ReadonlySet<string>) => Set<string>) => {
      selectionCustomizedRef.current = true;
      setGenerationError(null);
      if (controlledSelectedPaperIDs && onSelectedPaperIDsChange) {
        onSelectedPaperIDsChange(updater(controlledSelectedPaperIDs));
      } else {
        setInternalSelectedPaperIDs((current) => {
          const next = updater(current);
          onSelectedPaperIDsChange?.(next);
          return next;
        });
      }
    },
    [controlledSelectedPaperIDs, onSelectedPaperIDsChange],
  );

  const [scopeQuery, setScopeQuery] = useState("");
  const [summaryExpanded, setSummaryExpanded] = useState(true);
  const [selectedConceptName, setSelectedConceptName] = useState<string | null>(
    null,
  );
  const [autoGenerate, setAutoGenerate] = useState(readAutoGeneratePreference);
  const [localGenerating, setLocalGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const attemptedAutoSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    if (controlledSelectedPaperIDs) return;
    setInternalSelectedPaperIDs((current) =>
      reconcileScopeSelection(papers, current, !selectionCustomizedRef.current),
    );
  }, [controlledSelectedPaperIDs, paperIDSignature, papers]);

  useEffect(() => {
    if (controlledSelectedPaperIDs || typeof window === "undefined") return;
    const onSelectEvent = (event: Event) => {
      const detail = (event as CustomEvent<KnowledgeNetworkSelectionRequest>)
        .detail;
      if (!detail) return;
      const resolved = resolveInitialPaperIDs(papers, undefined, undefined, detail);
      selectionCustomizedRef.current = true;
      setInternalSelectedPaperIDs(resolved.ids);
    };
    window.addEventListener(KNOWLEDGE_NETWORK_SELECT_EVENT, onSelectEvent);
    return () =>
      window.removeEventListener(KNOWLEDGE_NETWORK_SELECT_EVENT, onSelectEvent);
  }, [controlledSelectedPaperIDs, papers]);

  const groups = useMemo(
    () => groupKnowledgePapers(papers, folders),
    [folders, papers],
  );
  const filteredGroups = useMemo(() => {
    const clean = scopeQuery.trim().toLocaleLowerCase();
    if (!clean) return groups;
    return groups
      .map((group) => {
        if (group.name.toLocaleLowerCase().includes(clean)) return group;
        const matchedPapers = group.papers.filter((paper) => {
          const conceptText =
            paper.analysis?.concepts.map((item) => item.name).join(" ") ?? "";
          return `${paper.title} ${paper.filename} ${conceptText}`
            .toLocaleLowerCase()
            .includes(clean);
        });
        return { ...group, papers: matchedPapers };
      })
      .filter((group) => group.papers.length > 0);
  }, [groups, scopeQuery]);

  const selectedPapers = useMemo(
    () => selectedKnowledgePapers(papers, selectedPaperIDs),
    [papers, selectedPaperIDs],
  );
  const analysisSummary = useMemo(
    () => analyzeSelectedPaperConcepts(selectedPapers, folders),
    [selectedPapers, folders],
  );

  const missingPaperIDs = useMemo(
    () => missingConceptPaperIDs(selectedPapers),
    [selectedPapers],
  );
  const missingIDSignature = useMemo(
    () => [...missingPaperIDs].sort().join("\u0000"),
    [missingPaperIDs],
  );
  const selectionSignature = useMemo(
    () => [...selectedPaperIDs].sort().join("\u0000"),
    [selectedPaperIDs],
  );
  const generationSignature = useMemo(
    () => generationAttemptSignature(selectedPaperIDs, missingPaperIDs),
    [missingIDSignature, selectedPaperIDs],
  );
  const concepts = useMemo(
    () => selectedPapers.flatMap((paper) => paper.analysis?.concepts ?? []),
    [selectedPapers],
  );
  const sources = useMemo(
    () =>
      selectedPapers.flatMap(
        (paper) =>
          paper.analysis?.concepts.map((concept) => ({
            conceptName: concept.name,
            paperID: paper.id,
            paperTitle: paper.title,
          })) ?? [],
      ),
    [selectedPapers],
  );
  const allPaperIDs = useMemo(() => papers.map((paper) => paper.id), [papers]);
  const allSelectionState = scopeSelectionState(allPaperIDs, selectedPaperIDs);
  const isGenerating = generating || localGenerating;

  const setScope = useCallback(
    (paperIDs: readonly string[], checked: boolean): void => {
      applySelection((current) =>
        updateScopeSelection(current, paperIDs, checked),
      );
    },
    [applySelection],
  );

  const runGeneration = useCallback(
    async (origin: "auto" | "manual"): Promise<void> => {
      if (!onGenerateConcepts || isGenerating) return;
      const targetIDs =
        origin === "auto"
          ? [...missingPaperIDs]
          : missingPaperIDs.length > 0
            ? [...selectedPaperIDs]
            : [];
      if (targetIDs.length === 0) return;
      attemptedAutoSignatureRef.current = generationSignature;
      setGenerationError(null);
      setLocalGenerating(true);
      try {
        await onGenerateConcepts(targetIDs);
      } catch (error) {
        const fallback =
          origin === "auto"
            ? "自动生成失败，可点击按钮重试。"
            : "生成失败，请重试。";
        setGenerationError(
          error instanceof Error && error.message.trim()
            ? error.message
            : fallback,
        );
      } finally {
        setLocalGenerating(false);
      }
    },
    [
      generationSignature,
      isGenerating,
      missingPaperIDs,
      onGenerateConcepts,
      selectedPaperIDs,
    ],
  );

  useEffect(() => {
    if (
      !shouldAutomaticallyGenerate({
        enabled: autoGenerate,
        callbackAvailable: Boolean(onGenerateConcepts),
        missingCount: missingPaperIDs.length,
        generating: isGenerating,
        attemptedSignature: attemptedAutoSignatureRef.current,
        currentSignature: generationSignature,
      })
    )
      return;
    void runGeneration("auto");
  }, [
    autoGenerate,
    generationSignature,
    isGenerating,
    missingIDSignature,
    missingPaperIDs.length,
    onGenerateConcepts,
    runGeneration,
  ]);

  const handleAutoGenerateChange = (
    event: ChangeEvent<HTMLInputElement>,
  ): void => {
    const enabled = event.currentTarget.checked;
    attemptedAutoSignatureRef.current = null;
    setAutoGenerate(enabled);
    writeAutoGeneratePreference(enabled);
  };

  const pendingCount = missingPaperIDs.length;

  return (
    <section
      className={`knowledge-workspace${hideScopeSidebar ? " knowledge-workspace--sidebar-hidden" : ""}`}
      aria-label="知识网络范围"
    >
      {!hideScopeSidebar && (
        <aside className="knowledge-scope" aria-label="论文范围">
          <header className="knowledge-scope__header">
            <div>
              <strong>文件夹与多文献选择</strong>
              <span>
                {selectedPapers.length} / {papers.length} 篇
              </span>
            </div>

            <div className="knowledge-scope__summary-card">
              <span className="knowledge-scope__summary-text">
                已选 {selectedPapers.length} 篇文献（来自{" "}
                {analysisSummary.selectedFolderCount} 个文件夹）
              </span>
              <div className="knowledge-scope__quick-btns">
                <button
                  type="button"
                  disabled={
                    papers.length === 0 || allSelectionState === "checked"
                  }
                  onClick={() => setScope(allPaperIDs, true)}
                >
                  全选全部
                </button>
                <button
                  type="button"
                  disabled={selectedPapers.length === 0}
                  onClick={() => setScope(allPaperIDs, false)}
                >
                  清空选择
                </button>
              </div>
            </div>

            <input
              type="search"
              className="knowledge-scope__filter"
              placeholder="筛选文件夹、文献标题或概念…"
              aria-label="筛选知识网络文献"
              value={scopeQuery}
              onChange={(event) => setScopeQuery(event.currentTarget.value)}
            />

            <label className="knowledge-scope__auto">
              <input
                type="checkbox"
                checked={autoGenerate}
                disabled={!onGenerateConcepts}
                onChange={handleAutoGenerateChange}
              />
              <span>自动补全概念</span>
            </label>
          </header>

          <div className="knowledge-scope__list">
            <label className="knowledge-scope__row knowledge-scope__row--all">
              <ScopeCheckbox
                state={allSelectionState}
                disabled={papers.length === 0}
                onChange={(event) =>
                  setScope(allPaperIDs, event.currentTarget.checked)
                }
              />
              <span>全部论文</span>
              <small>{papers.length}</small>
            </label>

            {filteredGroups.map((group) => {
              const groupPaperIDs = group.papers.map((paper) => paper.id);
              const groupState = scopeSelectionState(
                groupPaperIDs,
                selectedPaperIDs,
              );
              const allInGroupSelected = groupState === "checked";
              const displayLabel =
                group.kind === "unfiled"
                  ? "未归档 · 未归类文献"
                  : group.name;
              return (
                <section className="knowledge-scope__group" key={group.id}>
                  <div className="knowledge-scope__group-head">
                    <label className="knowledge-scope__row knowledge-scope__row--group">
                      <ScopeCheckbox
                        state={groupState}
                        disabled={group.papers.length === 0}
                        onChange={(event) =>
                          setScope(groupPaperIDs, event.currentTarget.checked)
                        }
                      />
                      <span title={displayLabel}>{displayLabel}</span>
                      <small>{group.papers.length}</small>
                    </label>
                    {group.papers.length > 0 && (
                      <button
                        type="button"
                        className="knowledge-scope__group-action"
                        onClick={() =>
                          setScope(groupPaperIDs, !allInGroupSelected)
                        }
                      >
                        {allInGroupSelected ? "取消本文件夹" : "全选本文件夹"}
                      </button>
                    )}
                  </div>
                  {group.papers.map((paper) => {
                    const hasConcepts =
                      (paper.analysis?.concepts.length ?? 0) > 0;
                    return (
                      <label
                        className="knowledge-scope__row knowledge-scope__row--paper"
                        key={paper.id}
                      >
                        <input
                          type="checkbox"
                          checked={selectedPaperIDs.has(paper.id)}
                          onChange={(event) =>
                            setScope([paper.id], event.currentTarget.checked)
                          }
                        />
                        <span title={paper.title}>{paper.title}</span>
                        <small className={hasConcepts ? "is-ready" : "is-pending"}>
                          {hasConcepts
                            ? `${paper.analysis?.concepts.length ?? 0} 个`
                            : "待生成"}
                        </small>
                      </label>
                    );
                  })}
                </section>
              );
            })}

            {papers.length === 0 && (
              <p className="knowledge-scope__empty">资料库中还没有论文。</p>
            )}
          </div>

          <footer className="knowledge-scope__generation" aria-live="polite">
            {generationProgress && <p>{generationProgress}</p>}
            {generationError && <p className="is-error">{generationError}</p>}
            <div>
              <button
                type="button"
                className="knowledge-scope__generate"
                disabled={!onGenerateConcepts || pendingCount === 0 || isGenerating}
                onClick={() => void runGeneration("manual")}
              >
                {isGenerating
                  ? "正在生成…"
                  : pendingCount > 0
                    ? `为所选文献提取/构建知识网络（补全 ${pendingCount} 篇）`
                    : "概念已齐全"}
              </button>
              {isGenerating && onCancelGeneration && (
                <button
                  type="button"
                  className="knowledge-scope__cancel"
                  onClick={onCancelGeneration}
                >
                  取消
                </button>
              )}
            </div>
            <small>只处理当前勾选范围内缺少概念的论文</small>
          </footer>
        </aside>
      )}

      <div className="knowledge-workspace__main">
        {selectedPapers.length > 0 && (
          <section
            className="knowledge-analysis-panel"
            aria-label="所选文献概念知识网络分析摘要"
          >
            <div className="knowledge-analysis-panel__bar">
              <div className="knowledge-analysis-panel__kpis">
                <strong>知识网络分析摘要</strong>
                <span className="knowledge-analysis-kpi">
                  已选文献 <b>{analysisSummary.selectedPaperCount}</b> 篇（
                  <b>{analysisSummary.selectedFolderCount}</b> 个文件夹）
                </span>
                <span className="knowledge-analysis-kpi">
                  核心概念 <b>{analysisSummary.uniqueConceptCount}</b> 个
                </span>
                <span className="knowledge-analysis-kpi">
                  共现关联 <b>{analysisSummary.edgeCount}</b> 条
                </span>
                {analysisSummary.crossFolderBridges.length > 0 && (
                  <span className="knowledge-analysis-kpi">
                    跨文件夹桥梁{" "}
                    <b>{analysisSummary.crossFolderBridges.length}</b> 个
                  </span>
                )}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {hideScopeSidebar && onGenerateConcepts && pendingCount > 0 && (
                  <button
                    type="button"
                    className="knowledge-analysis-panel__toggle"
                    disabled={isGenerating}
                    onClick={() => void runGeneration("manual")}
                  >
                    {isGenerating
                      ? "正在提取概念…"
                      : `为所选文献提取/构建知识网络（待补全 ${pendingCount} 篇）`}
                  </button>
                )}
                <button
                  type="button"
                  className="knowledge-analysis-panel__toggle"
                  aria-expanded={summaryExpanded}
                  onClick={() => setSummaryExpanded((value) => !value)}
                >
                  {summaryExpanded ? "收起分析摘要" : "展开分析摘要"}
                </button>
              </div>
            </div>

            {summaryExpanded && analysisSummary.uniqueConceptCount > 0 && (
              <div className="knowledge-analysis-grid">
                <div className="knowledge-analysis-card">
                  <h4>
                    {selectedPapers.length >= 2
                      ? "跨文献核心共享主题"
                      : "单篇核心枢纽概念"}
                  </h4>
                  {analysisSummary.sharedConcepts.length > 0 ? (
                    <div className="knowledge-analysis-chips">
                      {analysisSummary.sharedConcepts.map((item) => (
                        <button
                          key={item.name}
                          type="button"
                          className="knowledge-analysis-chip"
                          aria-pressed={selectedConceptName === item.name}
                          onClick={() =>
                            setSelectedConceptName((curr) =>
                              curr === item.name ? null : item.name,
                            )
                          }
                        >
                          <span>{item.name}</span>
                          <small>
                            {selectedPapers.length >= 2
                              ? `${item.paperCount}篇`
                              : `度${item.degree}`}
                          </small>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p>所选文献之间暂无完全同名的共享概念，可观察共现关联边。</p>
                  )}
                </div>

                {analysisSummary.selectedFolderCount >= 2 && (
                  <div className="knowledge-analysis-card">
                    <h4>跨文件夹连接桥梁</h4>
                    {analysisSummary.crossFolderBridges.length > 0 ? (
                      <div className="knowledge-analysis-chips">
                        {analysisSummary.crossFolderBridges.map((bridge) => (
                          <button
                            key={bridge.name}
                            type="button"
                            className="knowledge-analysis-chip"
                            aria-pressed={selectedConceptName === bridge.name}
                            title={`连接文件夹：${bridge.folderNames.join(" ↔ ")}`}
                            onClick={() =>
                              setSelectedConceptName((curr) =>
                                curr === bridge.name ? null : bridge.name,
                              )
                            }
                          >
                            <span>{bridge.name}</span>
                            <small>{bridge.folderNames.length}文件夹</small>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p>当前勾选的不同文件夹文献各有独立概念簇。</p>
                    )}
                  </div>
                )}

                <div className="knowledge-analysis-card">
                  <h4>各文件夹概念与特色分布</h4>
                  <div className="knowledge-analysis-groups">
                    {analysisSummary.folderSummaries.map((group) => (
                      <div
                        className="knowledge-analysis-group-row"
                        key={group.folderID}
                      >
                        <strong>{group.folderName}</strong>
                        <span>
                          ({group.paperCount}篇 · {group.totalConcepts}概念)
                          {group.exclusiveConcepts.length > 0
                            ? ` 特色：${group.exclusiveConcepts.join("、")}`
                            : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {analysisSummary.keyConnections.length > 0 && (
                  <div className="knowledge-analysis-card">
                    <h4>关键概念关联路径</h4>
                    <div className="knowledge-analysis-chips">
                      {analysisSummary.keyConnections.map((conn) => (
                        <button
                          key={`${conn.source}--${conn.target}`}
                          type="button"
                          className="knowledge-analysis-chip"
                          aria-pressed={selectedConceptName === conn.source}
                          onClick={() => setSelectedConceptName(conn.source)}
                        >
                          <span>
                            {conn.source} ↔ {conn.target}
                          </span>
                          {conn.crossPaper && <small>跨篇</small>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        <div className="knowledge-workspace__graph" style={{ flex: "1 1 0" }}>
          {selectedPapers.length === 0 ? (
            <div className="knowledge-workspace__empty">
              <strong>请选择一篇或多篇文献</strong>
              <span>
                在左侧勾选单个文件夹或跨多个文件夹的一篇或多篇文献，即可构建合并知识网络并生成分析摘要。
              </span>
            </div>
          ) : (
            <KnowledgeGraph
              concepts={concepts}
              sources={sources}
              selectedName={selectedConceptName}
              onSelect={setSelectedConceptName}
              onOpenPaper={onOpenPaper}
              scopeKey={selectionSignature}
              className="knowledge-workspace__canvas"
            />
          )}
        </div>
      </div>
    </section>
  );
}
