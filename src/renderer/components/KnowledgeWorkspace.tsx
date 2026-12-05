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
import "./KnowledgeWorkspace.css";
import { readBrandedStorage } from "../workbench/brandStorage";

const AUTO_GENERATE_STORAGE_KEY = "illuminate.knowledge.auto-generate";

export interface KnowledgeWorkspaceProps {
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  onOpenPaper: (id: string) => void;
  onGenerateConcepts?: (ids: string[]) => Promise<void>;
  generating?: boolean;
  generationProgress?: string;
  onCancelGeneration?: () => void;
}

interface ScopeCheckboxProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked"> {
  state: ScopeSelectionState;
}

function ScopeCheckbox({ state, ...props }: ScopeCheckboxProps): React.JSX.Element {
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
    const stored = readBrandedStorage(window.localStorage, AUTO_GENERATE_STORAGE_KEY);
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

export function KnowledgeWorkspace({
  papers,
  folders,
  onOpenPaper,
  onGenerateConcepts,
  generating = false,
  generationProgress,
  onCancelGeneration,
}: KnowledgeWorkspaceProps): React.JSX.Element {
  const paperIDSignature = useMemo(
    () => papers.map((paper) => paper.id).sort().join("\u0000"),
    [papers],
  );
  const [selectedPaperIDs, setSelectedPaperIDs] = useState<Set<string>>(
    () => new Set(papers.map((paper) => paper.id)),
  );
  const selectionCustomizedRef = useRef(false);
  const [autoGenerate, setAutoGenerate] = useState(readAutoGeneratePreference);
  const [localGenerating, setLocalGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const attemptedAutoSignatureRef = useRef<string | null>(null);

  useEffect(() => {
    setSelectedPaperIDs((current) =>
      reconcileScopeSelection(papers, current, !selectionCustomizedRef.current),
    );
  }, [paperIDSignature, papers]);

  const groups = useMemo(() => groupKnowledgePapers(papers, folders), [folders, papers]);
  const selectedPapers = useMemo(
    () => selectedKnowledgePapers(papers, selectedPaperIDs),
    [papers, selectedPaperIDs],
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
      selectionCustomizedRef.current = true;
      setGenerationError(null);
      setSelectedPaperIDs((current) => updateScopeSelection(current, paperIDs, checked));
    },
    [],
  );

  const runGeneration = useCallback(
    async (origin: "auto" | "manual"): Promise<void> => {
      if (!onGenerateConcepts || missingPaperIDs.length === 0 || isGenerating) return;
      attemptedAutoSignatureRef.current = generationSignature;
      setGenerationError(null);
      setLocalGenerating(true);
      try {
        await onGenerateConcepts([...missingPaperIDs]);
      } catch (error) {
        const fallback = origin === "auto" ? "自动生成失败，可点击按钮重试。" : "生成失败，请重试。";
        setGenerationError(error instanceof Error && error.message.trim() ? error.message : fallback);
      } finally {
        setLocalGenerating(false);
      }
    }, [generationSignature, isGenerating, missingIDSignature, missingPaperIDs, onGenerateConcepts]);

  useEffect(() => {
    if (!shouldAutomaticallyGenerate({
      enabled: autoGenerate,
      callbackAvailable: Boolean(onGenerateConcepts),
      missingCount: missingPaperIDs.length,
      generating: isGenerating,
      attemptedSignature: attemptedAutoSignatureRef.current,
      currentSignature: generationSignature,
    })) return;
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

  const handleAutoGenerateChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const enabled = event.currentTarget.checked;
    attemptedAutoSignatureRef.current = null;
    setAutoGenerate(enabled);
    writeAutoGeneratePreference(enabled);
  };

  const pendingCount = missingPaperIDs.length;

  return (
    <section className="knowledge-workspace" aria-label="知识网络范围">
      <aside className="knowledge-scope" aria-label="论文范围">
        <header className="knowledge-scope__header">
          <div>
            <strong>论文范围</strong>
            <span>{selectedPapers.length} / {papers.length} 篇</span>
          </div>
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
              onChange={(event) => setScope(allPaperIDs, event.currentTarget.checked)}
            />
            <span>全部论文</span>
            <small>{papers.length}</small>
          </label>

          {groups.map((group) => {
            const groupPaperIDs = group.papers.map((paper) => paper.id);
            const groupState = scopeSelectionState(groupPaperIDs, selectedPaperIDs);
            return (
              <section className="knowledge-scope__group" key={group.id}>
                <label className="knowledge-scope__row knowledge-scope__row--group">
                  <ScopeCheckbox
                    state={groupState}
                    disabled={group.papers.length === 0}
                    onChange={(event) => setScope(groupPaperIDs, event.currentTarget.checked)}
                  />
                  <span>{group.name}</span>
                  <small>{group.papers.length}</small>
                </label>
                {group.papers.map((paper) => {
                  const hasConcepts = (paper.analysis?.concepts.length ?? 0) > 0;
                  return (
                    <label className="knowledge-scope__row knowledge-scope__row--paper" key={paper.id}>
                      <input
                        type="checkbox"
                        checked={selectedPaperIDs.has(paper.id)}
                        onChange={(event) => setScope([paper.id], event.currentTarget.checked)}
                      />
                      <span title={paper.title}>{paper.title}</span>
                      <small className={hasConcepts ? "is-ready" : "is-pending"}>
                        {hasConcepts ? `${paper.analysis?.concepts.length ?? 0} 个` : "待生成"}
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
              {isGenerating ? "正在生成…" : pendingCount > 0 ? `补全 ${pendingCount} 篇` : "概念已齐全"}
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

      <div className="knowledge-workspace__graph">
        {selectedPapers.length === 0 ? (
          <div className="knowledge-workspace__empty">
            <strong>请选择论文</strong>
            <span>勾选一篇或多篇论文以生成合并知识网络。</span>
          </div>
        ) : (
          <KnowledgeGraph
            concepts={concepts}
            sources={sources}
            onOpenPaper={onOpenPaper}
            scopeKey={selectionSignature}
            className="knowledge-workspace__canvas"
          />
        )}
      </div>
    </section>
  );
}
