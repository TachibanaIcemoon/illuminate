import type { Analysis, Paper } from "../../shared/models";

export interface ConceptBatchProgress {
  completed: number;
  total: number;
  generated: number;
  currentPaperID?: string;
  currentTitle?: string;
}

export interface ConceptBatchResult {
  completed: number;
  total: number;
  generated: number;
}

interface GenerateConceptBatchOptions {
  paperIDs: readonly string[];
  getPaper: (paperID: string) => Paper | undefined;
  generate: (paper: Paper, signal: AbortSignal) => Promise<Analysis>;
  save: (paperID: string, analysis: Analysis) => void | Promise<void>;
  onProgress?: (progress: ConceptBatchProgress) => void;
}

export function paperHasConcepts(paper: Paper | undefined): boolean {
  return (paper?.analysis?.concepts.length ?? 0) > 0;
}

/**
 * Keeps prior analysis output when a concepts-only refresh had to use the full
 * paper analyzer. A concurrent edit that already supplied concepts wins.
 */
export function mergeGeneratedConcepts(paper: Paper, generated: Analysis): Paper {
  if (paperHasConcepts(paper)) return paper;
  if (!paper.analysis) return { ...paper, analysis: generated };
  return {
    ...paper,
    analysis: {
      ...paper.analysis,
      concepts: generated.concepts,
    },
  };
}

/**
 * Generates concepts one paper at a time. Every completed paper is saved
 * before the next one begins, so cancellation never rolls prior work back.
 */
export async function generateMissingConceptsSequentially(
  options: GenerateConceptBatchOptions,
  signal: AbortSignal,
): Promise<ConceptBatchResult> {
  const scheduledIDs = [...new Set(options.paperIDs)].filter((paperID) => {
    const paper = options.getPaper(paperID);
    return paper !== undefined && !paperHasConcepts(paper);
  });
  const progress: ConceptBatchResult = {
    completed: 0,
    total: scheduledIDs.length,
    generated: 0,
  };

  options.onProgress?.({ ...progress });

  for (const paperID of scheduledIDs) {
    signal.throwIfAborted();
    const paper = options.getPaper(paperID);

    // The paper may have been removed or completed while an earlier item ran.
    if (!paper || paperHasConcepts(paper)) {
      progress.completed += 1;
      options.onProgress?.({ ...progress });
      continue;
    }

    options.onProgress?.({
      ...progress,
      currentPaperID: paper.id,
      currentTitle: paper.title,
    });
    const generated = await options.generate(paper, signal);
    signal.throwIfAborted();

    const latest = options.getPaper(paperID);
    if (latest && !paperHasConcepts(latest)) {
      await options.save(paperID, generated);
      progress.generated += 1;
    }
    progress.completed += 1;
    options.onProgress?.({ ...progress });
  }

  return progress;
}
