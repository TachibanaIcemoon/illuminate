import { useCallback, useRef, useState } from "react";
import { nowAsSwiftReferenceDate, type LibraryData, type Paper } from "../../shared/models";
import { type LibraryDialogRequest } from "../components/LibraryDialog";
import { mergeImportedPapers, type WorkspaceID } from "../components/libraryState";
import type { AppNotice } from "../components/StatusRegion";
import { createID, toErrorMessage } from "./appUtils";
import type { LibraryState } from "./useLibrary";

interface LibraryCommandOptions {
  libraryState: LibraryState;
  activeFolderID?: string;
  taskPaperID?: string;
  setNotice: (notice: AppNotice | undefined) => void;
  navigate: (workspace: WorkspaceID, folderID?: string) => void;
  onImportedPaper: (paperID: string | undefined, folderID?: string) => void;
}

/** User-requested imports and library dialogs; App owns the resulting navigation. */
export function useLibraryCommands({
  libraryState: { desktopAPI, libraryRef, saveQueueRef, commitLibrary, replaceLibrary, editPaper },
  activeFolderID,
  taskPaperID,
  setNotice,
  navigate,
  onImportedPaper,
}: LibraryCommandOptions) {
  const previewInputRef = useRef<HTMLInputElement>(null);
  const [libraryDialog, setLibraryDialog] = useState<LibraryDialogRequest>();

  const importPDFs = useCallback(async () => {
    if (!desktopAPI) {
      previewInputRef.current?.click();
      return;
    }

    setNotice({ kind: "progress", message: "正在导入 PDF…" });
    try {
      await saveQueueRef.current;
      const destinationFolderID = activeFolderID;
      const result = await desktopAPI.library.importPDFs();
      if (result.imported.length === 0 && result.rejected.length === 0) {
        setNotice(undefined);
        return;
      }

      const next: LibraryData = {
        ...libraryRef.current,
        papers: mergeImportedPapers(
          libraryRef.current.papers,
          result.imported.map((paper) => ({ ...paper, ...(destinationFolderID ? { folderID: destinationFolderID } : {}) })),
        ),
      };
      commitLibrary(next);
      onImportedPaper(result.imported[0]?.id, destinationFolderID);
      if (result.rejected.length > 0) {
        setNotice({
          kind: "error",
          message: `已导入 ${result.imported.length} 篇，${result.rejected.length} 个文件未能导入。`,
        });
      } else {
        setNotice({
          kind: "success",
          message: `已导入 ${result.imported.length} 篇论文。`,
        });
      }
    } catch (error) {
      setNotice({
        kind: "error",
        message: toErrorMessage(error, "PDF 导入失败，请重试。"),
      });
    }
  }, [activeFolderID, commitLibrary, desktopAPI, libraryRef, onImportedPaper, saveQueueRef, setNotice]);

  const handlePreviewFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const addedAt = nowAsSwiftReferenceDate();
    const imported = Array.from(files).map<Paper>((file, index) => ({
      id: createID(),
      filename: file.name,
      title: file.name.replace(/\.pdf$/i, ""),
      pageCount: 1,
      addedAt: addedAt + index / 1_000,
      lastPage: 0,
      isFavorite: false,
      bookmarks: [],
      messages: [],
      notes: "",
      reports: {},
    }));
    const next: LibraryData = {
      ...libraryRef.current,
      papers: mergeImportedPapers(libraryRef.current.papers, imported),
    };
    commitLibrary(next, {
      kind: "success",
      message: `预览中已加入 ${imported.length} 个文件名；PDF 内容仅在桌面版读取。`,
    });
    onImportedPaper(imported[0]?.id);
  };

  const editFolder = (folderID?: string) => {
    const folder = libraryRef.current.folders.find((item) => item.id === folderID);
    setLibraryDialog({
      title: folder ? "编辑文件夹" : "新建文件夹",
      label: "文件夹名称",
      initialValue: folder?.name ?? "",
      description: folder ? "删除文件夹会将其中的论文移回未分类。" : undefined,
      onConfirm: (name) => {
        if (!name || name.length > 80) throw new Error("文件夹名称须为 1–80 个字符。");
        if (libraryRef.current.folders.some((item) => item.id !== folderID && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
          throw new Error("已存在同名文件夹，请换一个名称。");
        }
        const id = folderID ?? createID();
        commitLibrary({ ...libraryRef.current, folders: folder
          ? libraryRef.current.folders.map((item) => item.id === id ? { ...item, name } : item)
          : [...libraryRef.current.folders, { id, name }],
        });
        navigate("library", id);
      },
      ...(folder ? { onDelete: () => {
        commitLibrary({ ...libraryRef.current,
          folders: libraryRef.current.folders.filter((item) => item.id !== folder.id),
          papers: libraryRef.current.papers.map((paper) => paper.folderID === folder.id ? { ...paper, folderID: undefined } : paper),
        });
        if (activeFolderID === folder.id) navigate("library");
      } } : {}),
    });
  };

  const renamePaper = (paperID: string) => {
    const paper = libraryRef.current.papers.find((item) => item.id === paperID);
    if (!paper) return;
    setLibraryDialog({ title: "重命名论文", label: "论文标题", initialValue: paper.title,
      onConfirm: (title) => {
        if (!title || title.length > 240) throw new Error("标题须为 1–240 个字符。");
        editPaper(paperID, (current) => ({ ...current, title }));
      },
    });
  };

  const removePaper = (paperID: string) => {
    const paper = libraryRef.current.papers.find((item) => item.id === paperID);
    if (!paper) return;
    if (taskPaperID === paperID) { setNotice({ kind: "error", message: "请先停止当前论文任务。" }); return; }
    setLibraryDialog({ title: "移除论文", description: `将「${paper.title}」及其笔记和分析从资料库移除。原始导入文件保留。`,
      destructive: true, confirmLabel: "移除",
      onConfirm: async () => {
        await saveQueueRef.current;
        if (desktopAPI) {
          const next = await desktopAPI.library.removePaper(paperID);
          replaceLibrary(next);
        } else {
          commitLibrary({ ...libraryRef.current, papers: libraryRef.current.papers.filter((item) => item.id !== paperID) });
        }
      },
    });
  };

  const removeResearch = (reportID: string) => {
    setLibraryDialog({ title: "删除调研记录", description: "这份报告将从本地资料库移除。", destructive: true, confirmLabel: "删除",
      onConfirm: () => commitLibrary({ ...libraryRef.current, research: libraryRef.current.research.filter((report) => report.id !== reportID) }),
    });
  };

  return {
    previewInputRef,
    libraryDialog,
    closeLibraryDialog: () => setLibraryDialog(undefined),
    importPDFs,
    handlePreviewFiles,
    editFolder,
    renamePaper,
    removePaper,
    removeResearch,
  };
}
