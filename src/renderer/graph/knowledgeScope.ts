import type { Paper, PaperFolder } from "../../shared/models";

export type ScopeSelectionState = "checked" | "mixed" | "unchecked";

export interface KnowledgePaperGroup {
  id: string;
  name: string;
  papers: readonly Paper[];
  kind: "folder" | "unfiled";
}

export function groupKnowledgePapers(
  papers: readonly Paper[],
  folders: readonly PaperFolder[],
): KnowledgePaperGroup[] {
  const knownFolderIDs = new Set(folders.map((folder) => folder.id));
  const groups: KnowledgePaperGroup[] = folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    papers: papers.filter((paper) => paper.folderID === folder.id),
    kind: "folder" as const,
  }));
  const unfiled = papers.filter(
    (paper) => !paper.folderID || !knownFolderIDs.has(paper.folderID),
  );
  if (unfiled.length > 0) {
    groups.push({ id: "__unfiled__", name: "未归档", papers: unfiled, kind: "unfiled" });
  }
  return groups;
}

export function scopeSelectionState(
  paperIDs: readonly string[],
  selectedPaperIDs: ReadonlySet<string>,
): ScopeSelectionState {
  if (paperIDs.length === 0) return "unchecked";
  const selectedCount = paperIDs.reduce(
    (count, paperID) => count + (selectedPaperIDs.has(paperID) ? 1 : 0),
    0,
  );
  if (selectedCount === 0) return "unchecked";
  if (selectedCount === paperIDs.length) return "checked";
  return "mixed";
}

export function updateScopeSelection(
  selectedPaperIDs: ReadonlySet<string>,
  paperIDs: readonly string[],
  checked: boolean,
): Set<string> {
  const next = new Set(selectedPaperIDs);
  for (const paperID of paperIDs) {
    if (checked) next.add(paperID);
    else next.delete(paperID);
  }
  return next;
}

export function reconcileScopeSelection(
  papers: readonly Paper[],
  selectedPaperIDs: ReadonlySet<string>,
  includeNewPapers: boolean,
): Set<string> {
  const currentIDs = new Set(papers.map((paper) => paper.id));
  if (includeNewPapers) return currentIDs;
  return new Set([...selectedPaperIDs].filter((paperID) => currentIDs.has(paperID)));
}

export function selectedKnowledgePapers(
  papers: readonly Paper[],
  selectedPaperIDs: ReadonlySet<string>,
): Paper[] {
  return papers.filter((paper) => selectedPaperIDs.has(paper.id));
}

export function missingConceptPaperIDs(papers: readonly Paper[]): string[] {
  return papers
    .filter((paper) => !paper.analysis || paper.analysis.concepts.length === 0)
    .map((paper) => paper.id);
}

export function generationAttemptSignature(
  selectedPaperIDs: ReadonlySet<string>,
  missingPaperIDs: readonly string[],
): string {
  const selected = [...selectedPaperIDs].sort().join("\u0000");
  const missing = [...new Set(missingPaperIDs)].sort().join("\u0000");
  return `${selected}\u0001${missing}`;
}

export interface AutomaticGenerationState {
  enabled: boolean;
  callbackAvailable: boolean;
  missingCount: number;
  generating: boolean;
  attemptedSignature: string | null;
  currentSignature: string;
}

/** A failed scope is attempted once until its selection or missing set changes. */
export function shouldAutomaticallyGenerate(state: AutomaticGenerationState): boolean {
  return (
    state.enabled &&
    state.callbackAvailable &&
    state.missingCount > 0 &&
    !state.generating &&
    state.attemptedSignature !== state.currentSignature
  );
}
