import { useCallback, useEffect, useRef, useState } from "react";
import type { IlluminateAPI } from "../../shared/ipc";
import {
  defaultPreferences,
  type LibraryData,
  type Paper,
  type Preferences,
  type Provider,
} from "../../shared/models";
import { reconcileDownload, updatePaper } from "../components/libraryState";
import type { AppNotice } from "../components/StatusRegion";
import { toErrorMessage } from "./appUtils";
import { scopedAIClient } from "../ai/scopedClient";
import { readBrandedStorage } from "../workbench/brandStorage";

const PREVIEW_STORAGE_KEY = "illuminate.windows.preview-library.v2";
type LoadState = "loading" | "ready" | "error";

interface LibraryOptions {
  setNotice: (notice: AppNotice | undefined) => void;
  onImportedPaper: (paperID: string) => void;
}

/** Owns the current library and the ordered desktop/browser persistence boundary. */
export function useLibrary({ setNotice, onImportedPaper }: LibraryOptions) {
  const desktopAPI = useRef(resolveDesktopAPI()).current;
  const isPreview = !desktopAPI;
  const [library, setLibrary] = useState<LibraryData>(() =>
    isPreview ? loadPreviewLibrary() : createEmptyLibrary(),
  );
  // Mutations and queued saves read this immediately, without waiting for a render.
  const libraryRef = useRef(library);
  const saveQueueRef = useRef(Promise.resolve());
  const [loadState, setLoadState] = useState<LoadState>(
    isPreview ? "ready" : "loading",
  );
  const loadStateRef = useRef(loadState);
  const loadRevisionRef = useRef(0);
  const recoveryActionRef = useRef<"recover" | "reveal" | undefined>(undefined);
  const [recoveryAction, setRecoveryAction] = useState<"recover" | "reveal">();
  const [recoveryError, setRecoveryError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [appVersion, setAppVersion] = useState("1.0.0");

  const changeLoadState = useCallback((next: LoadState) => {
    loadStateRef.current = next;
    setLoadState(next);
  }, []);

  const replaceLibrary = useCallback((next: LibraryData) => {
    libraryRef.current = next;
    setLibrary(next);
  }, []);

  const loadDesktopLibrary = useCallback(async () => {
    if (!desktopAPI || recoveryActionRef.current) return;
    const revision = ++loadRevisionRef.current;
    changeLoadState("loading");
    setLoadError("");
    setRecoveryError("");
    try {
      await saveQueueRef.current.catch(() => undefined);
      if (revision !== loadRevisionRef.current) return;
      const loaded = await desktopAPI.library.load();
      if (revision !== loadRevisionRef.current) return;
      replaceLibrary(loaded);
      changeLoadState("ready");
    } catch (error) {
      if (revision !== loadRevisionRef.current) return;
      setLoadError(toErrorMessage(error, "无法打开本地资料库。"));
      changeLoadState("error");
    }
  }, [changeLoadState, desktopAPI, replaceLibrary]);

  const recoverLibraryIndex = useCallback(async () => {
    if (!desktopAPI || recoveryActionRef.current || loadStateRef.current !== "error") return;
    const revision = ++loadRevisionRef.current;
    recoveryActionRef.current = "recover";
    setRecoveryAction("recover");
    setRecoveryError("");
    try {
      await saveQueueRef.current.catch(() => undefined);
      if (revision !== loadRevisionRef.current) return;
      const result = await desktopAPI.library.recoverIndex();
      if (revision !== loadRevisionRef.current || !result) return;
      replaceLibrary(result.library);
      setLoadError("");
      changeLoadState("ready");
      setNotice({
        kind: "success",
        message: result.backupFilename
          ? `资料库已打开，旧索引已备份为 ${result.backupFilename}。原件和项目已保留。`
          : "资料库已重新打开。",
      });
    } catch (error) {
      if (revision !== loadRevisionRef.current) return;
      setRecoveryError(toErrorMessage(error, "无法恢复资料库，原索引已保留。"));
    } finally {
      if (revision === loadRevisionRef.current) {
        recoveryActionRef.current = undefined;
        setRecoveryAction(undefined);
      }
    }
  }, [changeLoadState, desktopAPI, replaceLibrary, setNotice]);

  const revealRecoveryDataFolder = useCallback(async () => {
    if (!desktopAPI || recoveryActionRef.current) return;
    recoveryActionRef.current = "reveal";
    setRecoveryAction("reveal");
    setRecoveryError("");
    const revision = loadRevisionRef.current;
    try {
      await desktopAPI.library.revealDataFolder();
    } catch (error) {
      if (revision === loadRevisionRef.current)
        setRecoveryError(toErrorMessage(error, "无法打开资料目录。"));
    } finally {
      if (revision === loadRevisionRef.current) {
        recoveryActionRef.current = undefined;
        setRecoveryAction(undefined);
      }
    }
  }, [desktopAPI]);

  useEffect(() => {
    void loadDesktopLibrary();
    return () => { loadRevisionRef.current += 1; };
  }, [loadDesktopLibrary]);

  useEffect(() => {
    if (!desktopAPI) return undefined;
    return desktopAPI.library.onChanged((changed) => {
      if (loadStateRef.current !== "ready") return;
      const currentPapers = new Map(libraryRef.current.papers.map((paper) => [paper.id, paper]));
      const next = { ...changed, papers: changed.papers.map((paper) => reconcileDownload(currentPapers.get(paper.id),paper)) };
      replaceLibrary(next);
      // Enrich a background download in place. An explicit “阅读 PDF” already navigates when requested.
      const imported = changed.papers.find(p=>!currentPapers.has(p.id)&&!p.literatureRecordId&&!p.parentPaperId);
      if (imported) onImportedPaper(imported.id);
    });
  }, [desktopAPI, onImportedPaper, replaceLibrary]);

  useEffect(() => {
    if (!desktopAPI) return;
    desktopAPI.app.version().then(setAppVersion).catch(() => undefined);
  }, [desktopAPI]);

  const persistLibrary = useCallback(
    (snapshot: LibraryData) => {
      if (loadStateRef.current !== "ready") return;
      if (!desktopAPI) {
        try {
          window.localStorage.setItem(PREVIEW_STORAGE_KEY, JSON.stringify(snapshot));
        } catch {
          setNotice({
            kind: "error",
            message: "浏览器无法保存预览数据，请检查站点存储权限。",
          });
        }
        return;
      }

      // Read when the queued write starts; an older queued snapshot must not win.
      // Save responses do not replace renderer state, which may contain newer notes.
      const revision = loadRevisionRef.current;
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          if (loadStateRef.current !== "ready" || revision !== loadRevisionRef.current) return;
          await desktopAPI.library.save(libraryRef.current);
        });
      void saveQueueRef.current.catch((error) => {
        setNotice({
          kind: "error",
          message: toErrorMessage(error, "改动未能保存，请重试。"),
        });
      });
    },
    [desktopAPI, setNotice],
  );

  const commitLibrary = useCallback(
    (next: LibraryData, nextNotice?: AppNotice) => {
      if (loadStateRef.current !== "ready") return;
      replaceLibrary(next);
      persistLibrary(next);
      if (nextNotice) setNotice(nextNotice);
    },
    [persistLibrary, replaceLibrary, setNotice],
  );

  const editPaper = useCallback((paperID: string, change: (paper: Paper) => Paper) => {
    commitLibrary({ ...libraryRef.current, papers: updatePaper(libraryRef.current.papers, paperID, change) });
  }, [commitLibrary]);

  const toggleFavorite = useCallback((paperID: string) => {
    editPaper(paperID, (paper) => ({ ...paper, isFavorite: !paper.isFavorite }));
  }, [editPaper]);

  const saveNotes = useCallback((paperID: string, notes: string) => {
    editPaper(paperID, (paper) => ({ ...paper, notes }));
  }, [editPaper]);

  const savePage = useCallback((paperID: string, pageIndex: number, pageCount: number) => {
    const current = libraryRef.current.papers.find((paper) => paper.id === paperID);
    if (!current || (current.lastPage === pageIndex && current.pageCount === pageCount)) return;
    editPaper(paperID, (paper) => ({ ...paper, lastPage: pageIndex, pageCount }));
  }, [editPaper]);

  const toggleBookmark = useCallback((paperID: string, pageIndex: number) => {
    editPaper(paperID, (paper) => ({ ...paper,
      bookmarks: paper.bookmarks.includes(pageIndex)
        ? paper.bookmarks.filter((page) => page !== pageIndex)
        : [...paper.bookmarks, pageIndex].sort((a, b) => a - b),
    }));
  }, [editPaper]);

  const readCredential = useCallback(async (provider: Provider) => {
    if (!desktopAPI) return "";
    return desktopAPI.credentials.read(provider);
  }, [desktopAPI]);

  const revealDataFolder = useCallback(async () => {
    if (!desktopAPI) return;
    await desktopAPI.library.revealDataFolder();
  }, [desktopAPI]);

  const saveSettings = useCallback(async (preferences: Preferences, apiKey: string) => {
    if (loadStateRef.current !== "ready") throw new Error("资料库尚未打开，无法保存设置。");
    const revision = loadRevisionRef.current;
    if (desktopAPI) {
      await saveQueueRef.current;
      if (loadStateRef.current !== "ready" || revision !== loadRevisionRef.current)
        throw new Error("资料库状态已变化，请重新打开设置。");
      await desktopAPI.credentials.write(preferences.provider, apiKey);
      const saved = await desktopAPI.settings.save(preferences);
      if (loadStateRef.current !== "ready" || revision !== loadRevisionRef.current) return;
      replaceLibrary(saved);
    } else {
      commitLibrary({ ...libraryRef.current, preferences });
    }
    setNotice({ kind: "success", message: "设置已保存。" });
  }, [commitLibrary, desktopAPI, replaceLibrary, setNotice]);

  return {
    desktopAPI,
    isPreview,
    library,
    libraryRef,
    saveQueueRef,
    loadState,
    loadError,
    recoveryAction,
    recoveryError,
    appVersion,
    loadDesktopLibrary,
    recoverLibraryIndex,
    revealRecoveryDataFolder,
    replaceLibrary,
    commitLibrary,
    editPaper,
    toggleFavorite,
    saveNotes,
    savePage,
    toggleBookmark,
    readCredential,
    revealDataFolder,
    saveSettings,
  };
}

export type LibraryState = ReturnType<typeof useLibrary>;

function resolveDesktopAPI(): IlluminateAPI | undefined {
  if (typeof window === "undefined") return undefined;
  const api = window.illuminate;
  return api ? { ...api, ai: scopedAIClient(api.ai, "papers")! } : undefined;
}

function createEmptyLibrary(): LibraryData {
  return {
    version: 2,
    papers: [],
    preferences: { ...defaultPreferences, configurations: {} },
    research: [],
    folders: [],
  };
}

function loadPreviewLibrary(): LibraryData {
  try {
    const saved = readBrandedStorage(window.localStorage, PREVIEW_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as LibraryData;
      if (parsed.version === 2 && Array.isArray(parsed.papers)) return parsed;
    }
  } catch {
    // Keep an empty library when storage is unavailable.
  }
  return createEmptyLibrary();
}
