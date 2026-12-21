import type { Paper } from "../../shared/models";

export type WorkspaceID =
  | "experiment"
  | "skills"
  | "reaction"
  | "hplc"
  | "terminal"
  | "research-runs"
  | "deepresearch"
  | "literature"
  | "library"
  | "favorites"
  | "concepts"
  | "research"
  | "molecules"
  | "analysis"
  | "calculator"
  | "spectroscopy"
  | "drawing"
  | "modeling"
  | "wavefunction"
  | "projects";

export const WORKSPACE_TITLES: Record<WorkspaceID, string> = {
  experiment: "Experiment",
  skills: "研究技能",
  reaction: "反应项目",
  hplc: "HPLC",
  terminal: "终端",
  "research-runs": "Research",
  deepresearch: "Deep Research",
  literature: "Literature",
  library: "Preview",
  favorites: "收藏",
  concepts: "知识网络",
  research: "对话",
  molecules: "Structure",
  analysis: "Data",
  calculator: "图形计算器",
  spectroscopy: "Spectrum",
  drawing: "Draw",
  modeling: "Model",
  wavefunction: "Wavefunction",
  projects: "项目",
};

export const WORKSPACE_IDS: readonly WorkspaceID[] = [
  "experiment",
  "skills",
  "reaction",
  "hplc",
  "terminal",
  "research-runs",
  "deepresearch",
  "literature",
  "library",
  "favorites",
  "concepts",
  "research",
  "molecules",
  "analysis",
  "calculator",
  "spectroscopy",
  "drawing",
  "modeling",
  "wavefunction",
  "projects",
];

export function normalizeWorkspaceID(
  value: string | null | undefined,
  fallback: WorkspaceID = "research",
): WorkspaceID {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (trimmed === "preview") return "library";
  // Hidden redirect of legacy `/hplc` workspace to unified Spectrum (`spectroscopy`).
  if (trimmed === "hplc") return "spectroscopy";
  return (WORKSPACE_IDS as readonly string[]).includes(trimmed)
    ? (trimmed as WorkspaceID)
    : fallback;
}

export interface PaperFilter {
  workspace: WorkspaceID;
  folderID?: string;
  query: string;
}

const normalize = (value: string): string =>
  value.trim().toLocaleLowerCase("zh-CN");

export function filterPapers(
  papers: readonly Paper[],
  filter: PaperFilter,
): Paper[] {
  if (!["library", "favorites", "concepts"].includes(filter.workspace)) {
    return [];
  }

  const query = normalize(filter.query);

  return papers.filter((paper) => {
    if (filter.workspace === "favorites" && !paper.isFavorite) return false;
    if (filter.folderID && paper.folderID !== filter.folderID) return false;
    if (!query) return true;

    const conceptText = paper.analysis?.concepts
      .map((concept) => `${concept.name} ${concept.definition}`)
      .join(" ");
    const extended = paper as Paper & {
      doi?: string;
      journal?: string;
      authors?: readonly string[];
    };
    const searchable = normalize(
      [
        paper.title,
        paper.filename,
        paper.notes,
        paper.analysis?.summary ?? "",
        conceptText ?? "",
        extended.doi ?? "",
        extended.journal ?? "",
        extended.authors?.join(" ") ?? "",
        paper.tags?.join(" ") ?? "",
        paper.year ? String(paper.year) : "",
      ].join(" "),
    );

    return searchable.includes(query);
  });
}

export function reconcilePaperSelection(
  papers: readonly Paper[],
  selectedPaperID: string | undefined,
): string | undefined {
  if (selectedPaperID && papers.some((paper) => paper.id === selectedPaperID)) {
    return selectedPaperID;
  }

  return papers[0]?.id;
}

export function mergeImportedPapers(
  papers: readonly Paper[],
  imported: readonly Paper[],
): Paper[] {
  const importedIDs = new Set(imported.map((paper) => paper.id));
  return [...imported, ...papers.filter((paper) => !importedIDs.has(paper.id))];
}

export function updatePaper(
  papers: readonly Paper[],
  paperID: string,
  updater: (paper: Paper) => Paper,
): Paper[] {
  return papers.map((paper) => (paper.id === paperID ? updater(paper) : paper));
}

const SWIFT_REFERENCE_DATE_MS = 978_307_200_000;

export function swiftTimestampToDate(timestamp: number): Date {
  return new Date(SWIFT_REFERENCE_DATE_MS + timestamp * 1_000);
}

export function formatPaperDate(timestamp: number, locale = "zh-CN"): string {
  if (!Number.isFinite(timestamp)) return "日期未知";
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(swiftTimestampToDate(timestamp));
}

/** Keep edits made while literature downloads were in flight. The importer may have
 * attached a DOI, companion files or a project folder to an already open paper. */
export function reconcileDownload(current:Paper|undefined,incoming:Paper) {
  if(!current||current.id!==incoming.id)return incoming;
  if(!incoming.literatureRecordId&&!incoming.parentPaperId&&!incoming.supplementPaths?.length)return current;
  const merged={...current};
  if(!current.doi&&incoming.doi)merged.doi=incoming.doi;
  if(!current.year&&incoming.year)merged.year=incoming.year;
  if(!current.journal&&incoming.journal)merged.journal=incoming.journal;
  if(!current.authors?.length&&incoming.authors?.length)merged.authors=incoming.authors;
  if(!current.literatureRecordId&&incoming.literatureRecordId)merged.literatureRecordId=incoming.literatureRecordId;
  if(!current.folderID&&incoming.folderID)merged.folderID=incoming.folderID;
  if(incoming.attachmentRole)merged.attachmentRole=incoming.attachmentRole;
  if(incoming.parentPaperId)merged.parentPaperId=incoming.parentPaperId;
  if(incoming.supplementPaths?.length)merged.supplementPaths=incoming.supplementPaths;
  return merged;
}
