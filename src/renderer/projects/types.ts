import { clearBrandedStorage, readBrandedStorage } from "../workbench/brandStorage";

export const DEFAULT_PROJECT_ID = "default-workspace";
export const PROJECT_LOCAL_FOLDER_CHANGED_EVENT =
  "illuminate:project-local-folder-changed";
export const KNOWLEDGE_NETWORK_SELECT_EVENT =
  "illuminate:knowledge-network-select";
export const TERMINAL_OPEN_FOLDER_EVENT = "illuminate:terminal-open-folder";

export interface WorkspaceProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  paperFolderIDs: string[];
  /** Direct references are independent of a paper's folder. Older projects have none. */
  linkedPaperIDs?:string[];
  localFolderPath?: string;
  archivedAt?: number;
}

export interface ProjectFile {
  id: string;
  title: string;
  filename: string;
  relativePath?: string;
  updatedAt: number;
  blob: Blob;
}

export interface ProjectAssetSummary {
  id: string;
  namespace: string;
  title: string;
  updatedAt: number | string;
}

export interface KnowledgeNetworkSelectionRequest {
  paperIDs?: string[];
  folderIDs?: string[];
  mode?: "concepts" | "citations";
  autoAnalyze?: boolean;
  requestedAt: number;
}

let pendingKnowledgeSelection: KnowledgeNetworkSelectionRequest | undefined;

export function requestKnowledgeNetworkSelection(
  input: Omit<KnowledgeNetworkSelectionRequest, "requestedAt">,
): KnowledgeNetworkSelectionRequest {
  const detail: KnowledgeNetworkSelectionRequest = {
    ...input,
    paperIDs: input.paperIDs ? [...new Set(input.paperIDs)] : undefined,
    folderIDs: input.folderIDs ? [...new Set(input.folderIDs)] : undefined,
    requestedAt: Date.now(),
  };
  pendingKnowledgeSelection = detail;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(
        projectStorageKey("pending-knowledge-selection"),
        JSON.stringify(detail),
      );
    } catch {
      /* Session storage is optional; in-memory handoff still works. */
    }
    window.dispatchEvent(
      new CustomEvent(KNOWLEDGE_NETWORK_SELECT_EVENT, { detail }),
    );
  }
  return detail;
}

/** Rendering a lazy graph can be retried before commit. Do not consume its selection in render. */
export function peekKnowledgeNetworkSelection():KnowledgeNetworkSelectionRequest|undefined{
  if(pendingKnowledgeSelection&&Date.now()-pendingKnowledgeSelection.requestedAt<60_000)return pendingKnowledgeSelection;
  if(typeof window==="undefined")return;
  try{
    const raw=window.sessionStorage.getItem(projectStorageKey("pending-knowledge-selection"));
    if(!raw)return;
    const value=JSON.parse(raw) as KnowledgeNetworkSelectionRequest;
    const age=Date.now()-value.requestedAt;
    if(!Number.isFinite(age)||age<0||age>=60_000)return;
    for(const ids of [value.paperIDs,value.folderIDs]){
      if(ids!==undefined&&(!Array.isArray(ids)||!ids.every(id=>typeof id==="string")))return;
    }
    return value;
  }catch{return;}
}

export function consumeKnowledgeNetworkSelection(expected?:KnowledgeNetworkSelectionRequest):
  | KnowledgeNetworkSelectionRequest
  | undefined {
  const result=peekKnowledgeNetworkSelection();
  if(expected&&JSON.stringify(result)!==JSON.stringify(expected))return;
  pendingKnowledgeSelection = undefined;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(projectStorageKey("pending-knowledge-selection"));
    } catch {
      /* Ignore blocked sessionStorage. */
    }
  }
  return result;
}

export function requestTerminalOpenFolder(
  projectID: string,
  cwd?: string,
): void {
  if (typeof window === "undefined") return;
  const cleanCwd = cwd?.trim() || undefined;
  try {
    if (cleanCwd) {
      window.sessionStorage.setItem(
        projectStorageKey("pending-terminal-cwd"),
        JSON.stringify({ projectID, cwd: cleanCwd, requestedAt: Date.now() }),
      );
    }
  } catch {
    /* Optional sessionStorage handoff. */
  }
  window.dispatchEvent(
    new CustomEvent(TERMINAL_OPEN_FOLDER_EVENT, {
      detail: { projectID, cwd: cleanCwd },
    }),
  );
}

export function localFolderBasename(folderPath?: string): string {
  const trimmed = folderPath?.trim().replace(/[\\/]+$/, "") ?? "";
  if (!trimmed) return "";
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

export const workspaceForNamespace = (namespace: string): string | undefined =>
  ({
    molecules: "molecules",
    molecule: "molecules",
    drawing: "drawing",
    "reactio-draw": "drawing",
    "citation-network": "concepts",
    modeling: "modeling",
    analysis: "analysis",
    calculator: "calculator",
    "calculator-templates":"calculator",
    scientific: "analysis",
    datasets: "analysis",
    spectroscopy: "spectroscopy",
    spectra: "spectroscopy",
    wavefunction: "wavefunction",
    wavefunctions: "wavefunction",
    hplc: "hplc",
    conversations: "research",
    "deep-research":"deepresearch",
    files: "projects",
    notes: "projects",
  })[namespace];

export const namespaceTitle = (namespace: string): string =>
  ({
    molecules: "结构分析",
    molecule: "结构分析",
    drawing: "结构绘制",
    "reactio-draw": "Reactio Draw",
    "citation-network": "引用网络",
    modeling: "三维建模",
    analysis: "数据分析",
    calculator: "数学计算",
    "calculator-templates":"数学模板",
    scientific: "数据分析",
    datasets: "数据分析",
    spectroscopy: "谱图分析",
    spectra: "谱图分析",
    wavefunction: "波函数分析",
    wavefunctions: "波函数分析",
    hplc: "HPLC 批次",
    conversations: "研究对话",
    "deep-research":"深度调研",
    files: "导入文件",
    notes: "研究笔记",
  })[namespace] ?? namespace;

export function projectStorageKey(name: string): string {
  const preview =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("dataPreview") === "1";
  return `illuminate.${preview ? "data-preview." : ""}${name}`;
}

export function readSelection(
  name: string,
  fallback?: string,
): string | undefined {
  try {
    return readBrandedStorage(localStorage, projectStorageKey(name)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeSelection(name: string, value?: string): void {
  try {
    if (value) localStorage.setItem(projectStorageKey(name), value);
    else clearBrandedStorage(localStorage, projectStorageKey(name));
  } catch {
    /* View selection is optional; document persistence reports its own errors. */
  }
}
