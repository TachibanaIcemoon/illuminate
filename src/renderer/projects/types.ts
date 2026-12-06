export const DEFAULT_PROJECT_ID = "default-workspace";

export interface WorkspaceProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  paperFolderIDs: string[];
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

export const workspaceForNamespace = (namespace: string): string | undefined =>
  ({
    molecules: "molecules",
    molecule: "molecules",
    drawing: "drawing",
    "reactio-draw": "drawing",
    "citation-network": "concepts",
    modeling: "modeling",
    analysis: "analysis",
    scientific: "analysis",
    datasets: "analysis",
    spectroscopy: "spectroscopy",
    spectra: "spectroscopy",
    wavefunction: "wavefunction",
    wavefunctions: "wavefunction",
    hplc: "hplc",
    conversations: "research",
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
    scientific: "数据分析",
    datasets: "数据分析",
    spectroscopy: "谱图分析",
    spectra: "谱图分析",
    wavefunction: "波函数分析",
    wavefunctions: "波函数分析",
    hplc: "HPLC 批次",
    conversations: "研究对话",
    files: "导入文件",
    notes: "研究笔记",
  })[namespace] ?? namespace;

export function projectStorageKey(name: string): string {
  const preview =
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
import { clearBrandedStorage, readBrandedStorage } from "../workbench/brandStorage";

