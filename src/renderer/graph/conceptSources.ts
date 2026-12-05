export interface ConceptSource {
  conceptName: string;
  paperID: string;
  paperTitle: string;
}

/** Returns a stable, duplicate-free source list for a concept card. */
export function sourcesForConcept(
  sources: readonly ConceptSource[] | undefined,
  conceptName: string,
  limit = Number.POSITIVE_INFINITY,
): ConceptSource[] {
  const maximum = Number.isFinite(limit)
    ? Math.max(0, Math.floor(limit))
    : Number.POSITIVE_INFINITY;
  if (!sources || maximum === 0) return [];
  const result: ConceptSource[] = [];
  const paperIDs = new Set<string>();

  for (const source of sources) {
    const paperID = source.paperID.trim();
    if (source.conceptName.trim() !== conceptName || !paperID || paperIDs.has(paperID)) continue;
    paperIDs.add(paperID);
    result.push({
      conceptName,
      paperID,
      paperTitle: source.paperTitle.trim() || "未命名论文",
    });
    if (result.length >= maximum) break;
  }

  return result;
}
