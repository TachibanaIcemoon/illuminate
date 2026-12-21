import type { Paper } from "../../shared/models";
import { doiKey, normalizeTerm } from "./catalog";
export function editionHint(p: Paper) {
  const key = doiKey(p).replace(/(?:\.v|\/v)\d+$/i, "");
  const title = normalizeTerm(p.title)
    .replace(/\b(?:preprint|accepted manuscript|version \d+|v\d+)\b/gi, "")
    .replace(/[\p{P}\p{Z}]/gu, "");
  return [key && "doi/" + key, title.length > 9 ? "title/" + title : ""].filter(Boolean);
}
export function similarEditions(anchor: Paper, all: readonly Paper[]) {
  const keys = new Set(editionHint(anchor));
  return all.filter(
    (p) =>
      p.id !== anchor.id &&
      !p.parentPaperId &&
      p.attachmentRole !== "supplement" &&
      ((!!anchor.versionGroup && p.versionGroup === anchor.versionGroup) ||
        editionHint(p).some((k) => keys.has(k))),
  );
}
export function collapseEditions(papers: readonly Paper[]) {
  const keep = new Map<string, Paper>();
  const rank = (p: Paper) =>
    (p.journal && !/preprint|arxiv|biorxiv|medrxiv/i.test(p.journal) ? 10000 : 0) + (p.year ?? 0);
  for (const p of papers)
    if (p.versionGroup) {
      const old = keep.get(p.versionGroup);
      if (!old || rank(p) > rank(old)) keep.set(p.versionGroup, p);
    }
  return papers.filter((p) => !p.versionGroup || p === keep.get(p.versionGroup));
}
