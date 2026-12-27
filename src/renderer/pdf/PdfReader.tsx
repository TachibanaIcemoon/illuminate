import { ReadingCompanion,type CompanionHandle } from "../reading/ReadingCompanion";
import { dispatchSkillRouteNavigate } from "../../core/navigation";
import {showReadingRoom} from "../reading/roomRoute";
import {readError} from "../reading/readingModel";
import { ReadingContext } from "../reading/ReadingContext";
import type { SelectionAction } from "../reading/translation";
import {consumePage,pageEvent,requestedPage} from "../desk/evidence";
import {passage, type Passage} from "../reading/passages";
import { shortcutMatches } from "../app/shortcuts";
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import type { PDFHighlight } from "../../shared/ipc";
import type { Paper } from "../../shared/models";
import {
  clampPageNumber,
  findPdfTextMatches,
  normalizeBookmarkPageIndexes,
  normalizeRotation,
  stepPdfZoom,
  stepSearchMatchIndex,
} from "./pdfReaderUtils";
import { Icon } from "../components/Icon";
import { PdfPage, type PendingHighlightSelection } from "./PdfPage";
import { startView, usePdfScroll } from "./usePdfScroll";
import "./PdfReader.css";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type LoadStatus = "loading" | "ready" | "error";
type IndexStatus = "idle" | "indexing" | "ready" | "error";
type OutlineStatus = "idle" | "loading" | "ready" | "error";

type RawOutlineItem = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];

interface PdfOutlineEntry {
  id: string;
  title: string;
  pageNumber: number | null;
  depth: number;
}

type HighlightColor = NonNullable<PDFHighlight["color"]>;
type AnnotationAction = "add" | "remove" | "export" | "open";

export interface PdfReaderProps {
  paper: Paper;
  /** Project attachments use their original Blob, with library-only write actions hidden. */
  attachment?: Blob;
  className?: string;
  /** Zero-based page indexes. Defaults to paper.bookmarks when omitted. */
  bookmarks?: readonly number[];
  /** Requests that the parent add or remove a zero-based page index. */
  onToggleBookmark?: (pageIndex: number) => void;
  /**
   * Reports the zero-based page index used by Paper.lastPage, plus the total
   * page count. The initial restored page is not reported as a new change.
   */
  onPageChange?: (pageIndex: number, pageCount: number) => void;
}

const isTextItem = (item: unknown): item is { str: string; hasEOL?: boolean } =>
  typeof item === "object" &&
  item !== null &&
  "str" in item &&
  typeof (item as { str?: unknown }).str === "string";

const describePdfError = (error: unknown): string => {
  if (error instanceof Error) {
    if (error.name === "PasswordException") {
      return "此 PDF 受密码保护，当前版本还不能打开。";
    }
    if (error.name === "InvalidPDFException") {
      return "PDF 文件无效或已损坏，无法显示。";
    }
    if (error.name === "MissingPDFException") {
      return "找不到 PDF 文件，请重新导入这篇论文。";
    }
  }

  return "无法读取 PDF。请确认文件仍在 illuminate 数据目录中且可以正常打开。";
};

const pageTextFromItems = (items: readonly unknown[]): string =>
  items
    .filter(isTextItem)
    .map((item) => `${item.str}${item.hasEOL ? "\n" : " "}`)
    .join("")
    .trim();

const isPageReference = (value: unknown): value is { num: number; gen: number } =>
  typeof value === "object" &&
  value !== null &&
  "num" in value &&
  "gen" in value &&
  typeof (value as { num?: unknown }).num === "number" &&
  typeof (value as { gen?: unknown }).gen === "number";

const resolveOutlinePageNumber = async (
  document: PDFDocumentProxy,
  destination: RawOutlineItem["dest"],
): Promise<number | null> => {
  const explicitDestination =
    typeof destination === "string"
      ? await document.getDestination(destination)
      : destination;
  if (!Array.isArray(explicitDestination) || explicitDestination.length === 0) {
    return null;
  }

  const target = explicitDestination[0];
  let pageIndex: number;
  if (Number.isInteger(target)) {
    pageIndex = target as number;
  } else if (isPageReference(target)) {
    pageIndex = await document.getPageIndex(target);
  } else {
    return null;
  }

  return pageIndex >= 0 && pageIndex < document.numPages ? pageIndex + 1 : null;
};

const loadOutlineEntries = async (
  document: PDFDocumentProxy,
): Promise<PdfOutlineEntry[]> => {
  const outline = (await document.getOutline()) ?? [];
  const entries: PdfOutlineEntry[] = [];

  const visit = async (
    items: readonly RawOutlineItem[],
    depth: number,
    parentPath: string,
  ) => {
    for (let index = 0; index < items.length && entries.length < 200; index += 1) {
      const item = items[index];
      const path = `${parentPath}.${index}`;
      let pageNumber: number | null = null;
      try {
        pageNumber = await resolveOutlinePageNumber(document, item.dest);
      } catch {
        pageNumber = null;
      }
      entries.push({
        id: path,
        title: item.title.trim() || "未命名章节",
        pageNumber,
        depth,
      });
      if (item.items?.length > 0) {
        await visit(item.items, depth + 1, path);
      }
    }
  };

  await visit(outline, 0, "outline");
  return entries;
};

const annotationErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message.trim() ? error.message : fallback;

export function PdfReader(props: PdfReaderProps) {
  // Switching between the article and SI must not report the old page for the new document.
  return <DocumentReader key={props.paper.id} {...props} />;
}

function DocumentReader({
  paper,
  attachment,
  className,
  bookmarks,
  onToggleBookmark,
  onPageChange,
}: PdfReaderProps) {
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("loading");
  const [loadError, setLoadError] = useState("");
  const companionRef=useRef<CompanionHandle>(null);
  const {identity,navigation,clipProject}=useContext(ReadingContext);
  const [clipping,setClipping]=useState(false);
  const [clipped,setClipped]=useState<{projectID:string;id:string;added:boolean}>();
  const [companionVisible,setCompanionVisible]=useState(false);
  const [readingWidth,setReadingWidth]=useState(true);
  const [pageInput, setPageInput] = useState("1");
  const [rotation, setRotation] = useState(0);
  const { workspaceRef, pdfDocument, pageNumber, setBook, measure, layout, sheets,
    zoom, setZoom, renderedScale, changePage, revealMatch } = usePdfScroll(rotation,readingWidth);
  const fitWidth = zoom === null && !readingWidth;
  const [pageTexts, setPageTexts] = useState<string[]>([]);
  const [indexStatus, setIndexStatus] = useState<IndexStatus>("idle");
  const [indexedPages, setIndexedPages] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentMatchIndex, setCurrentMatchIndex] = useState(-1);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [outlineEntries, setOutlineEntries] = useState<PdfOutlineEntry[]>([]);
  const [outlineStatus, setOutlineStatus] = useState<OutlineStatus>("idle");
  const [documentRevision, setDocumentRevision] = useState(0);
  const [pendingHighlight, setPendingHighlight] =
    useState<PendingHighlightSelection | null>(null);
  const [annotationAction, setAnnotationAction] =
    useState<AnnotationAction | null>(null);
  const [annotationNotice, setAnnotationNotice] = useState("");
  const [source,setSource]=useState<Passage>();
  const trail=!attachment&&navigation&&navigation.current.ref.id===paper.id&&
    (!source||source.pageNumber===navigation.current.page&&source.quote===navigation.current.quote)?navigation:undefined;
  const [located,setLocated]=useState<{target:Passage;count:number}>();
  const onLocated=useCallback((target:Passage,count:number)=>setLocated({target,count}),[]);

  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pendingReloadRef = useRef<{ paperID: string; pageNumber: number } | null>(null);
  const lastReportedPageRef = useRef<string | null>(null);

  const pageCount = pdfDocument?.numPages ?? Math.max(0, paper.pageCount);
  const searchMatches = useMemo(
    () => findPdfTextMatches(pageTexts, searchQuery),
    [pageTexts, searchQuery],
  );
  const normalizedBookmarks = useMemo(
    () =>
      normalizeBookmarkPageIndexes(
        bookmarks ?? paper.bookmarks ?? [],
        pageCount,
      ),
    [bookmarks, pageCount, paper.bookmarks],
  );
  const currentPageBookmarked = normalizedBookmarks.includes(pageNumber - 1);
  const locate=useCallback((page:number,quote?:string)=>{
    if (!pdfDocument || page<1 || page>pdfDocument.numPages) {
      setSource(undefined);
      setAnnotationNotice("这条引用的页码已失效，请核对原 PDF。");
      return;
    }
    const target=quote?.trim() ? passage(page,quote) : undefined;
    setSource(target);
    setSearchQuery("");
    setSearchOpen(false);
    setNavigationOpen(false);
    setPendingHighlight(null);
    setAnnotationNotice("");
    changePage(page,target);
  },[pdfDocument,changePage]);

  useEffect(() => {
    if (!pdfDocument) return;
    const navigate=()=>{
      const target=consumePage(paper.id);
      if(target){
        locate(target.page,target.quote);
        if(target.bilingual)companionRef.current?.show("bilingual",target.bilingual);
      }
    };
    navigate();
    window.addEventListener(pageEvent,navigate);
    return ()=>window.removeEventListener(pageEvent,navigate);
  },[locate,pdfDocument,paper.id]);

  useEffect(() => {
    let disposed = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let activeDocument: PDFDocumentProxy | null = null;
    const reloadRequest =
      pendingReloadRef.current?.paperID === paper.id
        ? pendingReloadRef.current
        : null;
    pendingReloadRef.current = null;

    setPendingHighlight(null);
    setBook(null);
    setSource(undefined);
    setLocated(undefined);
    setLoadStatus("loading");
    setLoadError("");
    setPageTexts([]);
    setIndexStatus("idle");
    setIndexedPages(0);
    setSearchQuery("");
    setCurrentMatchIndex(-1);
    setOutlineEntries([]);
    setOutlineStatus("idle");
    if (!reloadRequest) {
      setNavigationOpen(false);
      setRotation(0);
      setReadingWidth(true);
      setZoom(null);
      setAnnotationNotice("");
    }

    const loadPdf = async () => {
      try {
        const sourceBytes = attachment ? new Uint8Array(await attachment.arrayBuffer()) : await window.illuminate.pdf.read(paper.id);
        if (disposed) {
          return;
        }

        const data =
          sourceBytes instanceof Uint8Array
            ? sourceBytes.slice()
            : new Uint8Array(sourceBytes);
        loadingTask = getDocument({ data });
        const loadedDocument = await loadingTask.promise;

        if (disposed) {
          return;
        }

        activeDocument = loadedDocument;
        const restoredPage = clampPageNumber(
          requestedPage(paper.id) ?? reloadRequest?.pageNumber ?? paper.lastPage + 1,
          loadedDocument.numPages,
        );
        lastReportedPageRef.current = `${paper.id}:${restoredPage}`;
        setPageInput(String(restoredPage));
        const page = await loadedDocument.getPage(restoredPage).catch(() => null);
        if (disposed) return;
        setBook(startView(loadedDocument, restoredPage, page));
        setLoadStatus("ready");

        setOutlineStatus("loading");
        void loadOutlineEntries(loadedDocument)
          .then((entries) => {
            if (!disposed) {
              setOutlineEntries(entries);
              setOutlineStatus("ready");
            }
          })
          .catch(() => {
            if (!disposed) {
              setOutlineStatus("error");
            }
          });

        setIndexStatus("indexing");
        const extractedText: string[] = [];
        const measured: PDFPageProxy[] = [];
        for (let index = 1; index <= loadedDocument.numPages; index += 1) {
          if (disposed) {
            return;
          }
          const page = await loadedDocument.getPage(index);
          const textContent = await page.getTextContent();
          if (disposed) {
            return;
          }
          extractedText.push(pageTextFromItems(textContent.items));
          measured.push(page);
          page.cleanup();
          if (index % 10 === 0 || index === loadedDocument.numPages) {
            measure(loadedDocument, measured.splice(0));
            setIndexedPages(index);
          }
        }

        if (!disposed) {
          setPageTexts(extractedText);
          setIndexStatus("ready");
        }
      } catch (error) {
        if (disposed) {
          return;
        }

        if (activeDocument) {
          setIndexStatus("error");
          return;
        }

        setLoadError(describePdfError(error));
        setLoadStatus("error");
      }
    };

    void loadPdf();

    return () => {
      disposed = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [documentRevision, paper.id, attachment, setBook, measure, setZoom]);

  useEffect(() => {
    setPageInput(String(pageNumber));
  }, [pageNumber]);

  useEffect(() => {
    const focusSearch = (event: globalThis.KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || event.defaultPrevented) return;
      if (shortcutMatches("find",event,true)) {
        event.preventDefault();
        setFileMenuOpen(false);
        setNavigationOpen(false);
        setSearchOpen(true);
        searchInputRef.current?.select();
      } else if (event.key === "Escape") {
        if (pendingHighlight) { setPendingHighlight(null); return; }
        if (companionVisible && !navigationOpen && !fileMenuOpen && !searchOpen) {
          setCompanionVisible(false);
          return;
        }
        setNavigationOpen(false);
        setFileMenuOpen(false);
        setSearchOpen(false);
        setSearchQuery("");
        setSource(undefined);
        navigation?.close();
        setPendingHighlight(null);
      }
    };

    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [navigation,companionVisible,navigationOpen,fileMenuOpen,searchOpen,pendingHighlight]);

  useEffect(() => {
    if (!pdfDocument) {
      return;
    }

    const reportKey = `${paper.id}:${pageNumber}`;
    if (lastReportedPageRef.current === reportKey) {
      return;
    }

    lastReportedPageRef.current = reportKey;
    onPageChange?.(pageNumber - 1, pdfDocument.numPages);
  }, [onPageChange, pageNumber, paper.id, pdfDocument]);

  useEffect(() => {
    const dismissSelectionTools = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !fileMenuRef.current?.contains(target)) setFileMenuOpen(false);
      if (
        !(target instanceof Node) ||
        selectionToolbarRef.current?.contains(target)
      ) {
        return;
      }
      setPendingHighlight(null);
    };

    document.addEventListener("pointerdown", dismissSelectionTools);
    return () => document.removeEventListener("pointerdown", dismissSelectionTools);
  }, []);

  useEffect(() => {
    if (!searchQuery.trim() || indexStatus !== "ready" || searchMatches.length === 0) {
      setCurrentMatchIndex(-1);
      return;
    }

    setCurrentMatchIndex(0);
    changePage(searchMatches[0].pageNumber, searchMatches[0]);
  }, [changePage, indexStatus, searchMatches, searchQuery]);

  const moveSearchMatch = useCallback(
    (direction: -1 | 1) => {
      const nextIndex = stepSearchMatchIndex(
        currentMatchIndex,
        direction,
        searchMatches.length,
      );
      setCurrentMatchIndex(nextIndex);
      if (nextIndex >= 0) {
        changePage(searchMatches[nextIndex].pageNumber, searchMatches[nextIndex]);
      }
    },
    [changePage, currentMatchIndex, searchMatches],
  );

  const commitPageInput = (value: string) => {
    const parsedPage = Number.parseInt(value, 10);
    if (!Number.isFinite(parsedPage)) {
      setPageInput(String(pageNumber));
      return;
    }
    const target = clampPageNumber(parsedPage, pageCount);
    setPageInput(String(target));
    if (target !== pageNumber) {
      setSource(undefined);
      changePage(target);
    }
  };

  useEffect(() => {
    setPendingHighlight(null);
  }, [rotation, zoom, layout?.width]);

  useEffect(() => {
    if (pendingHighlight && !sheets.some(s => s.pageNumber === pendingHighlight.pageIndex + 1)) {
      setPendingHighlight(null);
    }
  }, [pendingHighlight, sheets]);

  const handlePageInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    setPageInput(event.target.value);
  };

  const handlePageInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      // An unfocused Electron window may not emit blur after a programmatic focus.
      commitPageInput(event.currentTarget.value);
      event.currentTarget.blur();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      // Reset the field before blur, which otherwise commits the stale draft.
      event.currentTarget.value = String(pageNumber);
      setPageInput(String(pageNumber));
      event.currentTarget.blur();
    }
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      moveSearchMatch(event.shiftKey ? -1 : 1);
    }
  };

  const applyZoomStep = (direction: -1 | 1) => {
    setZoom(stepPdfZoom(renderedScale, direction));
  };

  const jumpFromNavigation = (targetPage: number) => {
    changePage(targetPage);
    setNavigationOpen(false);
  };

  const reloadPdfAtPage = (targetPage: number) => {
    pendingReloadRef.current = { paperID: paper.id, pageNumber: targetPage };
    setDocumentRevision((value) => value + 1);
  };

  const readSelected=(action:SelectionAction)=>{
    if(!pendingHighlight||!companionRef.current)return;
    const {pageIndex,text,region}=pendingHighlight;
    setPendingHighlight(null);
    window.getSelection()?.removeAllRanges();
    companionRef.current.fromSelection(action,{page:pageIndex+1,text,region});
  };

  const lookupSelectedReference=()=>{
    if(!pendingHighlight)return;
    const query=pendingHighlight.text.slice(0,240);
    if(!query.trim())return;
    setPendingHighlight(null);
    window.getSelection()?.removeAllRanges();
    window.dispatchEvent(new CustomEvent("illuminate:literature-navigate",{
      detail:{tab:"lookup",query},
    }));
    dispatchSkillRouteNavigate({skillId:"literature",subpageId:"lookup"});
  };

  const saveClip=async()=>{
    if(!clipProject||!pendingHighlight||clipping)return;
    const {text,pageIndex}=pendingHighlight;
    setClipping(true);
    setClipped(undefined);
    try{
      const {clipPassage}=await import("../reading/clippings");
      const {clip,added}=await clipPassage(clipProject,paper,pageIndex+1,text);
      setClipped({projectID:clipProject,id:clip.id,added});
      setPendingHighlight(null);window.getSelection()?.removeAllRanges();
    }catch(error){
      setAnnotationNotice(readError(error,"此摘录暂时无法保存到本地项目。"));
    }finally{setClipping(false);}
  };
  useEffect(()=>{
    if(!clipped)return;
    const hide=window.setTimeout(()=>setClipped(undefined),7500);
    return ()=>window.clearTimeout(hide);
  },[clipped]);

  const addSelectedHighlight = async (color: HighlightColor) => {
    if (!pendingHighlight || annotationAction) {
      return;
    }

    const selection = pendingHighlight;
    setAnnotationAction("add");
    setAnnotationNotice("正在把高亮写入 PDF…");
    try {
      const count = await window.illuminate.pdf.addHighlights(paper.id, [
        {
          pageIndex: selection.pageIndex,
          rects: selection.rects,
          color,
          text: selection.text,
        },
      ]);
      setPendingHighlight(null);
      window.getSelection()?.removeAllRanges();
      setAnnotationNotice(count > 0 ? "高亮已写入 PDF。" : "没有写入高亮。");
      if (count > 0) {
        reloadPdfAtPage(selection.pageIndex + 1);
      }
    } catch (error) {
      setAnnotationNotice(annotationErrorMessage(error, "无法写入高亮。"));
    } finally {
      setAnnotationAction(null);
    }
  };

  const removeApplicationHighlights = async () => {
    if (
      annotationAction ||
      !window.confirm("确定清除这篇 PDF 中由 illuminate 添加的全部高亮吗？")
    ) {
      return;
    }

    const reloadPage = pageNumber;
    setAnnotationAction("remove");
    setAnnotationNotice("正在清除高亮…");
    try {
      const count = await window.illuminate.pdf.removeHighlights(paper.id);
      setAnnotationNotice(
        count > 0 ? `已清除 ${count} 处 illuminate 高亮。` : "没有找到 illuminate 高亮。",
      );
      if (count > 0) {
        reloadPdfAtPage(reloadPage);
      }
    } catch (error) {
      setAnnotationNotice(annotationErrorMessage(error, "无法清除高亮。"));
    } finally {
      setAnnotationAction(null);
    }
  };

  const exportAnnotatedPdf = async () => {
    if (annotationAction) {
      return;
    }
    setAnnotationAction("export");
    setAnnotationNotice("正在准备导出 PDF…");
    try {
      const exported = await window.illuminate.pdf.export(paper.id);
      setAnnotationNotice(exported ? "已导出带批注的 PDF。" : "已取消导出。");
    } catch (error) {
      setAnnotationNotice(annotationErrorMessage(error, "无法导出 PDF。"));
    } finally {
      setAnnotationAction(null);
    }
  };

  const openInSystemReader = async () => {
    if (annotationAction) {
      return;
    }
    setAnnotationAction("open");
    setAnnotationNotice("正在打开系统 PDF 阅读器…");
    try {
      await window.illuminate.pdf.open(paper.id);
      setAnnotationNotice("已在系统 PDF 阅读器中打开，可继续打印。");
    } catch (error) {
      setAnnotationNotice(annotationErrorMessage(error, "无法使用系统阅读器打开 PDF。"));
    } finally {
      setAnnotationAction(null);
    }
  };

  const rootClassName = ["pdf-reader", className].filter(Boolean).join(" ");
  const isIndexing = indexStatus === "indexing";
  const searchReady = indexStatus === "ready";
  const searchStatus = isIndexing
    ? `正在索引 ${indexedPages}/${pageCount}`
    : searchQuery.trim() && searchReady
      ? searchMatches.length > 0
        ? `${currentMatchIndex + 1}/${searchMatches.length}`
        : "0 项"
      : indexStatus === "error"
        ? "搜索不可用"
        : "";

  return (
    <section
      className={rootClassName}
      aria-label={`${paper.title || paper.filename} PDF 阅读器`}
    >
      <div className="pdf-reader__toolbar" aria-label="PDF 工具栏">
        <div className="pdf-reader__tool-group" aria-label="翻页">
          <button
            className="pdf-reader__icon-button page-turn page-turn--up"
            title="上一页"
            type="button"
            onClick={() => changePage(pageNumber - 1)}
            disabled={!pdfDocument || pageNumber <= 1}
          >
            <Icon name="chevron" size={16} /><span className="pdf-reader__visually-hidden">上一页</span>
          </button>
          <label className="pdf-reader__page-field">
            <span className="pdf-reader__visually-hidden">当前页码</span>
            <input
              aria-label="当前页码"
              inputMode="numeric"
              min={1}
              max={Math.max(1, pageCount)}
              type="number"
              value={pageInput}
              onChange={handlePageInputChange}
              onBlur={event => commitPageInput(event.currentTarget.value)}
              onKeyDown={handlePageInputKeyDown}
              disabled={!pdfDocument}
            />
            <span aria-label={`共 ${pageCount || 0} 页`}>/ {pageCount || "—"}</span>
          </label>
          <button
            className="pdf-reader__icon-button page-turn"
            title="下一页"
            type="button"
            onClick={() => changePage(pageNumber + 1)}
            disabled={!pdfDocument || pageNumber >= pageCount}
          >
            <Icon name="chevron" size={16} /><span className="pdf-reader__visually-hidden">下一页</span>
          </button>
          <button
            className={`pdf-reader__button${currentPageBookmarked ? " is-active" : ""}`}
            type="button"
            aria-label={currentPageBookmarked ? "移除当前页书签" : "为当前页添加书签"}
            aria-pressed={currentPageBookmarked}
            title={
              onToggleBookmark
                ? currentPageBookmarked
                  ? "移除当前页书签"
                  : "为当前页添加书签"
                : "书签保存尚未接入"
            }
            onClick={() => onToggleBookmark?.(pageNumber - 1)}
            disabled={!pdfDocument || !onToggleBookmark}
          >
            <Icon name="star" size={16} filled={currentPageBookmarked} /><span className="pdf-label">书签</span>
          </button>
          <button
            className={`pdf-reader__button${navigationOpen ? " is-active" : ""}`}
            type="button"
            title="书签和文档目录"
            aria-label="导航"
            aria-expanded={navigationOpen}
            aria-controls={`pdf-navigation-${paper.id}`}
            onClick={() => { setFileMenuOpen(false); setNavigationOpen(value => !value); }}
            disabled={!pdfDocument}
          >
            <Icon name="menu" size={16} /><span className="pdf-label">导航</span>
          </button>
        </div>

        <div className="pdf-reader__separator" aria-hidden="true" />

        <div className="pdf-reader__tool-group" aria-label="显示比例">
          <button
            className="pdf-reader__icon-button"
            type="button"
            aria-label="缩小"
            title="缩小"
            onClick={() => applyZoomStep(-1)}
            disabled={!pdfDocument}
          >
            −
          </button>
          <output className="pdf-reader__zoom" aria-label="当前缩放比例">
            {Math.round(renderedScale * 100)}%
          </output>
          <button
            className="pdf-reader__icon-button"
            type="button"
            aria-label="放大"
            title="放大"
            onClick={() => applyZoomStep(1)}
            disabled={!pdfDocument}
          >
            +
          </button>
          <button
            className={`pdf-reader__button${fitWidth ? " is-active" : ""}`}
            type="button"
            title={fitWidth?"恢复阅读宽度":"适合宽度"} aria-label="适合宽度"
            aria-pressed={fitWidth}
            onClick={() => {setReadingWidth(fitWidth);setZoom(null);}}
            disabled={!pdfDocument}
          >
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor"
              fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2 5v14M22 5v14M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3" />
            </svg>
            <span className="pdf-label">适合宽度</span>
          </button>
          <button
            className="pdf-reader__button"
            type="button"
            title="顺时针旋转 90°" aria-label="旋转"
            onClick={() => setRotation((value) => normalizeRotation(value + 90))}
            disabled={!pdfDocument}
          >
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor"
              fill="none" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 10a8 8 0 1 0-.4 5M20 5v5h-5" />
            </svg>
          </button>
        </div>

        <div className="pdf-reader__separator" aria-hidden="true" />

        <div className="pdf-reader__tool-group pdf-reader__actions">
          <button type="button" aria-label="双语阅读" title="双语阅读"
            className={`pdf-reader__button pdf-bilingual-toggle${companionVisible?" is-active":""}`}
            aria-pressed={companionVisible}
            onClick={()=>{
              setNavigationOpen(false);setFileMenuOpen(false);
              if(companionVisible)setCompanionVisible(false);
              else companionRef.current?.show("bilingual");
            }} disabled={!pdfDocument}>
            <span aria-hidden="true">文<sup>A</sup></span><span className="pdf-label">双语</span>
          </button>
          <button type="button" title="搜索论文" aria-label="搜索论文" aria-expanded={searchOpen}
            className={`pdf-reader__button${searchOpen ? " is-active" : ""}`}
            onClick={() => {
              setNavigationOpen(false);
              setFileMenuOpen(false);
              setSearchOpen(!searchOpen);
              if (searchOpen) setSearchQuery("");
            }} disabled={!pdfDocument}>
            <Icon name="search" size={17} />
          </button>
          {!attachment && <div className="pdf-reader__files" ref={fileMenuRef}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) setFileMenuOpen(false);
            }}>
            <button type="button" className="pdf-reader__button" aria-expanded={fileMenuOpen}
              aria-label="更多 PDF 操作" title="更多 PDF 操作" disabled={!pdfDocument || !!annotationAction}
              onClick={() => { setNavigationOpen(false); setFileMenuOpen(!fileMenuOpen); }}>
              <Icon name="more" size={18} />
            </button>
            {fileMenuOpen && <div className="pdf-reader__file-menu" role="group" aria-label="PDF 批注与文件">
              <button type="button" onClick={() => { setFileMenuOpen(false); void exportAnnotatedPdf(); }}>
                导出 PDF
              </button>
              <button type="button" title="在系统默认 PDF 阅读器中打开，可继续打印"
                onClick={() => { setFileMenuOpen(false); void openInSystemReader(); }}>外部打开</button>
              <button type="button" title="仅清除由 illuminate 添加的高亮"
                onClick={() => { setFileMenuOpen(false); void removeApplicationHighlights(); }}>清除高亮</button>
            </div>}
          </div>}
        </div>
      </div>
      {searchOpen && <div className="pdf-reader__search" role="search">
          <label className="pdf-reader__visually-hidden" htmlFor={`pdf-search-${paper.id}`}>
            在论文中搜索
          </label>
          <input
            autoFocus
            ref={searchInputRef}
            id={`pdf-search-${paper.id}`}
            type="search"
            value={searchQuery}
            placeholder="搜索论文"
            onChange={(event) => { setSource(undefined);setSearchQuery(event.target.value); }}
            onKeyDown={handleSearchKeyDown}
            disabled={!pdfDocument}
          />
          <span className="pdf-reader__search-status" aria-live="polite">
            {searchStatus}
          </span>
          <button
            className="pdf-reader__button"
            type="button"
            onClick={() => moveSearchMatch(-1)}
            disabled={!searchReady || searchMatches.length === 0}
          >
            上一处
          </button>
          <button
            className="pdf-reader__button"
            type="button"
            onClick={() => moveSearchMatch(1)}
            disabled={!searchReady || searchMatches.length === 0}
          >
            下一处
          </button>
          <button type="button" className="pdf-reader__icon-button" aria-label="关闭搜索"
            onClick={() => { setSearchOpen(false); setSearchQuery(""); }}>
            <Icon name="close" size={16} />
          </button>
      </div>}

      {(source||trail) && (
        <div role="status" className="pdf-source-status" data-trail={!!trail}
          data-status={source&&located?.target===source&&!located.count?"miss":"found"}>
          {trail&&<>
            <button type="button" className="pdf-trail-back" onClick={trail.resume}>
              <Icon name="arrow-right" size={14} style={{transform:"rotate(180deg)"}}/>{trail.label}
            </button>
            {trail.count>1&&<div className="pdf-trail-controls">
              <button type="button" disabled={!trail.cursor} aria-label="上一条原文" title="上一条原文"
                onClick={()=>trail.jump(-1)}><Icon name="chevron" size={14} style={{transform:"rotate(180deg)"}}/></button>
              <span>{trail.cursor+1} / {trail.count}</span>
              <button type="button" disabled={trail.cursor+1>=trail.count} aria-label="下一条原文" title="下一条原文"
                onClick={()=>trail.jump(1)}><Icon name="chevron" size={14}/></button>
            </div>}
          </>}
          {source?<button type="button" className="pdf-trail-locate" onClick={()=>locate(source.pageNumber,source.quote)} title={source.quote}>
            <Icon name="book" size={14}/>第 {source.pageNumber} 页
            {located?.target!==source ? " · 正在定位" : !located.count ? " · 原句未匹配，请核对" :
              located.count>1 ? " · 匹配 "+located.count+" 处" : " · 已定位原句"}
          </button>:trail&&<button type="button" disabled={!pdfDocument} className="pdf-trail-locate"
            onClick={()=>locate(trail.current.page,trail.current.quote)}>定位第 {trail.current.page} 页</button>}
          <button type="button" aria-label="关闭原句定位" onClick={()=>{setSource(undefined);trail?.close();}}><Icon name="close" size={13}/></button>
        </div>
      )}

      {clipped&&clipped.projectID===clipProject&&!annotationNotice&&<div className="pdf-reader__annotation-notice pdf-clip-saved" role="status">
        <Icon name="bookmark" size={13}/><span>{clipped.added?"已保存到项目摘录":"此原句已摘录"}</span>
        <button type="button" className="pdf-open-clip" onClick={()=>{
          showReadingRoom({projectID:clipped.projectID,clips:{id:clipped.id}});setClipped(undefined);
        }}>查看摘录</button>
        <button type="button" aria-label="关闭摘录状态" onClick={()=>setClipped(undefined)}><Icon name="close" size={13}/></button>
      </div>}
      {annotationNotice && (
        <div className="pdf-reader__annotation-notice" role="status" aria-live="polite">
          <span>{annotationNotice}</span>
          {annotationAction === null && (
            <button
              type="button"
              aria-label="关闭批注状态消息"
              onClick={() => setAnnotationNotice("")}
            >
              ×
            </button>
          )}
        </div>
      )}

      {navigationOpen && pdfDocument && (
        <aside
          id={`pdf-navigation-${paper.id}`}
          className="pdf-reader__navigation"
          aria-label="论文导航"
        >
          <header className="pdf-reader__navigation-header">
            <strong>论文导航</strong>
            <button
              className="pdf-reader__icon-button"
              type="button"
              aria-label="关闭论文导航"
              onClick={() => setNavigationOpen(false)}
            >
              ×
            </button>
          </header>

          <section
            className="pdf-reader__navigation-section"
            aria-labelledby={`pdf-bookmarks-title-${paper.id}`}
          >
            <h2 id={`pdf-bookmarks-title-${paper.id}`}>书签</h2>
            {normalizedBookmarks.length === 0 ? (
              <p>当前论文还没有书签。</p>
            ) : (
              <ul className="pdf-reader__navigation-list">
                {normalizedBookmarks.map((pageIndex) => (
                  <li key={pageIndex}>
                    <button
                      className="pdf-reader__navigation-link"
                      type="button"
                      aria-current={pageIndex === pageNumber - 1 ? "page" : undefined}
                      onClick={() => jumpFromNavigation(pageIndex + 1)}
                    >
                      <span aria-hidden="true">★</span>
                      第 {pageIndex + 1} 页
                    </button>
                    {onToggleBookmark && (
                      <button
                        className="pdf-reader__navigation-remove"
                        type="button"
                        aria-label={`移除第 ${pageIndex + 1} 页书签`}
                        title="移除书签"
                        onClick={() => onToggleBookmark(pageIndex)}
                      >
                        ×
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            className="pdf-reader__navigation-section"
            aria-labelledby={`pdf-outline-title-${paper.id}`}
          >
            <h2 id={`pdf-outline-title-${paper.id}`}>文档目录</h2>
            {outlineStatus === "loading" && <p role="status">正在读取目录…</p>}
            {outlineStatus === "error" && <p>无法读取此 PDF 的目录。</p>}
            {outlineStatus === "ready" && outlineEntries.length === 0 && (
              <p>此 PDF 没有内置目录。</p>
            )}
            {outlineEntries.length > 0 && (
              <ul className="pdf-reader__navigation-list pdf-reader__outline-list">
                {outlineEntries.map((entry) => (
                  <li key={entry.id}>
                    <button
                      className="pdf-reader__navigation-link"
                      style={{ paddingInlineStart: `${10 + Math.min(entry.depth, 6) * 14}px` }}
                      type="button"
                      title={entry.title}
                      disabled={entry.pageNumber === null}
                      aria-current={entry.pageNumber === pageNumber ? "location" : undefined}
                      onClick={() => {
                        if (entry.pageNumber !== null) {
                          jumpFromNavigation(entry.pageNumber);
                        }
                      }}
                    >
                      <span className="pdf-reader__outline-title">{entry.title}</span>
                      {entry.pageNumber !== null && (
                        <span className="pdf-reader__outline-page">{entry.pageNumber}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      )}

      <div className="pdf-reading-deck" data-companion={companionVisible && !!pdfDocument}>
      <div ref={workspaceRef} className="pdf-reader__workspace" tabIndex={0}
        role="region" aria-label="PDF 连续阅读">
        {loadStatus === "loading" && (
          <div className="pdf-reader__state" role="status" aria-live="polite">
            <span className="pdf-reader__spinner" aria-hidden="true" />
            <strong>正在打开论文</strong>
            <span>大型 PDF 可能需要几秒钟。</span>
          </div>
        )}

        {loadStatus === "error" && (
          <div className="pdf-reader__state pdf-reader__state--error" role="alert">
            <strong>无法打开论文</strong>
            <span>{loadError}</span>
          </div>
        )}

        {loadStatus === "ready" && pdfDocument && layout && (
          <div className="pdf-reader__page-stage" style={{ width: layout.width, height: layout.height }}>
            {sheets.map(sheet => (
              <PdfPage key={sheet.pageNumber} pdfDocument={pdfDocument} sheet={sheet}
                measure={measure} rotation={rotation} revealMatch={revealMatch} passage={source} onLocated={onLocated}
                currentMatchIndex={currentMatchIndex} searchMatches={searchMatches} searchQuery={searchQuery}
                onSelect={setPendingHighlight}>
                {pendingHighlight?.pageIndex === sheet.pageNumber - 1 && (
                  <div
                    ref={selectionToolbarRef}
                    className="pdf-reader__selection-toolbar"
                    role="toolbar"
                    aria-label="选段操作"
                    style={{ left: `${pendingHighlight.left}px`, top: `${pendingHighlight.top}px` }}
                    onPointerDown={(event) => event.preventDefault()}
                  >
                    <button type="button" className="pdf-selection-action" aria-label="翻译选段"
                      title="发送选段给当前模型进行翻译，可能计费" onClick={()=>readSelected("translate")}>
                      <span aria-hidden="true">文<sup>A</sup></span>翻译</button>
                    <button type="button" className="pdf-selection-action" aria-label="解释选段"
                      title="发送选段给当前模型进行解释，可能计费" onClick={()=>readSelected("explain")}>解释</button>
                    <button type="button" className="pdf-selection-action" aria-label="针对选段提问"
                      onClick={()=>readSelected("question")}><Icon name="spark" size={12}/>提问</button>
                    <button type="button" className="pdf-selection-action" data-testid="pdf-selection-lookup-ref"
                      aria-label="在查阅台检索所选引文" title="在论文查阅台检索所选引文 (/lookup)"
                      onClick={lookupSelectedReference}><Icon name="search" size={12}/>查引文</button>
                    {!attachment&&clipProject&&<button type="button" className="pdf-selection-action" disabled={clipping} aria-label="保存到项目摘录"
                      title="把所选原句和页码保存到当前项目" onClick={()=>void saveClip()}><Icon name="bookmark" size={12}/>摘录</button>}
                    {!attachment&&<><span className="pdf-selection-divider" aria-hidden="true"></span>
                    {(["yellow", "green", "pink"] as const).map((color) => (
                      <button
                        key={color}
                        className={`pdf-reader__highlight-color pdf-reader__highlight-color--${color}`}
                        type="button"
                        aria-label={
                          color === "yellow"
                            ? "添加黄色高亮"
                            : color === "green"
                              ? "添加绿色高亮"
                              : "添加粉色高亮"
                        }
                        title={
                          color === "yellow" ? "黄色" : color === "green" ? "绿色" : "粉色"
                        }
                        onClick={() => void addSelectedHighlight(color)}
                        disabled={annotationAction !== null}
                      />
                    ))}</>}
                    <button
                      className="pdf-reader__selection-close"
                      type="button"
                      aria-label="关闭选段操作"
                      onClick={() => setPendingHighlight(null)}
                      disabled={annotationAction !== null}
                    >
                      ×
                    </button>
                  </div>
                )}
              </PdfPage>
            ))}
          </div>
        )}
      </div>
      {pdfDocument && <ReadingCompanion key={identity} ref={companionRef} attachment={!!attachment}
        visible={companionVisible} changeVisible={setCompanionVisible} locate={locate}
        activeSelection={pendingHighlight ? { page: pendingHighlight.pageIndex + 1, text: pendingHighlight.text, topRatio: pendingHighlight.region.top } : undefined}
        pdf={pdfDocument} current={pageNumber} paper={paper}/>}
      </div>
    </section>
  );
}
