import { shortcutMatches } from "../app/shortcuts";
import {
  AnnotationType,
  GlobalWorkerOptions,
  RenderingCancelledException,
  TextLayer,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import type { PDFHighlight } from "../../shared/ipc";
import { isApplicationBrand } from "../../shared/legacy-format";
import type { PdfPositionedTextAtom } from "../../shared/literature/advancedLookupContracts";
import {
  ILLUMINATE_PDF_JUMP_EVENT,
  dispatchPaperLookupNavigate,
  dispatchPdfJumpToPage,
  dispatchPdfSelectionAction,
  type PdfJumpToPageDetail,
  type PdfSelectionLookupAction,
} from "../../shared/literature/pdfEvents";
import type { Paper } from "../../shared/models";
import {
  BILINGUAL_ALIGN_SPLIT_ID,
  BILINGUAL_ALIGN_SPLIT_LABEL,
  PdfBilingualAndTablePane,
  TABLE_OCSR_SPLIT_ID,
  TABLE_OCSR_SPLIT_LABEL,
  type PdfSmartSplitMode,
} from "./PdfBilingualAndTablePane";
import {
  ILLUMINATE_PDF_TOGGLE_SPLIT_EVENT,
  SAME_PAPER_SPLIT_ID,
  buildSearchMatchSnippets,
  calculateFitWidthScale,
  clampPageNumber,
  convertClientRectsToPdfRects,
  convertPdfQuadPointsToViewportRects,
  detectAcademicSectionsFromPages,
  enqueuePendingPdfSelectionAction,
  findBestAnchorTextItemMatch,
  findPdfTextItemMatches,
  findPdfTextMatches,
  normalizeBookmarkPageIndexes,
  normalizeRotation,
  resolveInitialSplitTargetId,
  resolveSplitCompanionChoices,
  stepPdfZoom,
  stepSearchMatchIndex,
  type PdfToggleSplitDetail,
} from "./pdfReaderUtils";
import "./PdfReader.css";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type LoadStatus = "loading" | "ready" | "error";
type IndexStatus = "idle" | "indexing" | "ready" | "error";
type PageRenderStatus = "idle" | "rendering" | "ready" | "error";
type OutlineStatus = "idle" | "loading" | "ready" | "error";

type RawOutlineItem = Awaited<ReturnType<PDFDocumentProxy["getOutline"]>>[number];

interface PdfOutlineEntry {
  id: string;
  title: string;
  pageNumber: number | null;
  depth: number;
}

interface TextLayerSnapshot {
  pageNumber: number;
  textDivs: readonly HTMLElement[];
  textItems: readonly string[];
}

type PdfPageViewport = ReturnType<PDFPageProxy["getViewport"]>;
type HighlightColor = NonNullable<PDFHighlight["color"]>;
type AnnotationAction = "add" | "remove" | "export" | "open";

interface PageViewportSnapshot {
  pageNumber: number;
  viewport: PdfPageViewport;
}

interface PendingHighlightSelection {
  pageIndex: number;
  rects: PDFHighlight["rects"];
  text: string;
  left: number;
  top: number;
}

interface PdfJsHighlightAnnotation {
  annotationType?: number;
  color?: ArrayLike<number>;
  contentsObj?: { str?: string };
  hasAppearance?: boolean;
  opacity?: number;
  quadPoints?: ArrayLike<number>;
  rect?: ArrayLike<number>;
  titleObj?: { str?: string };
}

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
  companionPapers?: readonly Paper[];
  defaultSplitPaperId?: string;
  initialSplitOpen?: boolean;
  isSecondarySplitPane?: boolean;
  /**
   * Optional 1-based starting page used when secondary split pane opens
   * "__same_paper__" so it starts on Math.min(pageCount, currentPage + 1)
   * without overwriting paper.lastPage.
   */
  initialPageOverride?: number;
  /** Primary pane paper ID when rendered inside the secondary split pane. */
  primarySplitPaperId?: string;
  /**
   * Optional 1-based controlled page number synced from the primary pane when
   * `isSecondarySplitPane` is true and synchronized split paging is active.
   */
  controlledPageNumber?: number;
  /** Optional monotonic revision paired with `controlledPageNumber`. */
  controlledPageRevision?: number;
  /** Reports secondary split pane page state back to the primary split host. */
  onSecondaryPageStateChange?: (pageNumber: number, pageCount: number) => void;
}

const SI_REFERENCE_PATTERN =
  /\b(?:Fig(?:ure)?\.?|Table|Scheme|Text|Section)\s*S[-–]?\d+[a-z]?\b/i;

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

const isArrayLikeNumberCollection = (value: unknown): value is ArrayLike<number> =>
  typeof value === "object" &&
  value !== null &&
  "length" in value &&
  typeof (value as { length?: unknown }).length === "number";

const isSmartSplitTargetId = (
  targetId: string | undefined,
): targetId is typeof BILINGUAL_ALIGN_SPLIT_ID | typeof TABLE_OCSR_SPLIT_ID =>
  targetId === BILINGUAL_ALIGN_SPLIT_ID || targetId === TABLE_OCSR_SPLIT_ID;

const extractPositionedAtomsFromTextContent = (
  items: readonly unknown[],
): PdfPositionedTextAtom[] => {
  const atoms: PdfPositionedTextAtom[] = [];
  for (const rawItem of items) {
    if (!isTextItem(rawItem)) {
      continue;
    }
    const item = rawItem as {
      str: string;
      hasEOL?: boolean;
      width?: unknown;
      height?: unknown;
      transform?: unknown;
    };
    const transform = isArrayLikeNumberCollection(item.transform)
      ? Array.from(item.transform, Number)
      : [];
    const x = Number.isFinite(transform[4]) ? transform[4] : 0;
    const y = Number.isFinite(transform[5]) ? transform[5] : 0;
    const width =
      typeof item.width === "number" && Number.isFinite(item.width)
        ? item.width
        : undefined;
    const height =
      typeof item.height === "number" &&
      Number.isFinite(item.height) &&
      item.height > 0
        ? item.height
        : Number.isFinite(transform[3]) && Math.abs(transform[3]) > 0
          ? Math.abs(transform[3])
          : undefined;

    atoms.push({
      str: item.str,
      x,
      y,
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(typeof item.hasEOL === "boolean" ? { hasEOL: item.hasEOL } : {}),
    });
  }
  return atoms;
};

const appendPersistedHighlights = (
  annotations: readonly unknown[],
  viewport: PdfPageViewport,
  container: HTMLElement,
) => {
  for (const rawAnnotation of annotations) {
    const annotation = rawAnnotation as PdfJsHighlightAnnotation;
    if (
      annotation.annotationType !== AnnotationType.HIGHLIGHT ||
      // PDF.js already paints annotations that provide their own appearance.
      annotation.hasAppearance
    ) {
      continue;
    }

    let quadPoints = annotation.quadPoints;
    if (
      (!quadPoints || quadPoints.length < 8) &&
      isArrayLikeNumberCollection(annotation.rect) &&
      annotation.rect.length >= 4
    ) {
      const [left, bottom, right, top] = Array.from(annotation.rect, Number);
      quadPoints = [left, top, right, top, left, bottom, right, bottom];
    }
    if (!quadPoints || quadPoints.length < 8) {
      continue;
    }

    const color = isArrayLikeNumberCollection(annotation.color)
      ? Array.from(annotation.color, Number).slice(0, 3)
      : [255, 212, 51];
    const [red = 255, green = 212, blue = 51] = color.map((channel) =>
      Math.min(255, Math.max(0, Math.round(channel))),
    );
    const opacity = Math.min(0.65, Math.max(0.12, annotation.opacity ?? 0.35));
    const isIlluminateHighlight = isApplicationBrand(annotation.titleObj?.str);

    for (const rectangle of convertPdfQuadPointsToViewportRects(quadPoints, viewport)) {
      const highlight = document.createElement("span");
      highlight.className = `pdf-reader__annotation-highlight${
        isIlluminateHighlight ? " is-illuminate" : ""
      }`;
      highlight.style.left = `${rectangle.left}px`;
      highlight.style.top = `${rectangle.top}px`;
      highlight.style.width = `${rectangle.width}px`;
      highlight.style.height = `${rectangle.height}px`;
      highlight.style.backgroundColor = `rgb(${red} ${green} ${blue} / ${opacity})`;
      const description = annotation.contentsObj?.str?.trim();
      if (description) {
        highlight.title = description;
      }
      container.append(highlight);
    }
  }
};

const annotationErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message.trim() ? error.message : fallback;

export function PdfReader({
  paper,
  attachment,
  className,
  bookmarks,
  onToggleBookmark,
  onPageChange,
  companionPapers,
  defaultSplitPaperId,
  initialSplitOpen = false,
  isSecondarySplitPane = false,
  initialPageOverride,
  primarySplitPaperId,
  controlledPageNumber,
  controlledPageRevision,
  onSecondaryPageStateChange,
}: PdfReaderProps) {
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("loading");
  const [loadError, setLoadError] = useState("");
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [rotation, setRotation] = useState(0);
  const [manualZoom, setManualZoom] = useState(1);
  const [renderedScale, setRenderedScale] = useState(1);
  const [fitWidth, setFitWidth] = useState(true);
  const [containerWidth, setContainerWidth] = useState(0);
  const fitContainerWidth = fitWidth ? containerWidth : null;
  const [pageRenderStatus, setPageRenderStatus] =
    useState<PageRenderStatus>("idle");
  const [pageRenderError, setPageRenderError] = useState("");
  const [pageTexts, setPageTexts] = useState<string[]>([]);
  const [indexStatus, setIndexStatus] = useState<IndexStatus>("idle");
  const [indexedPages, setIndexedPages] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentMatchIndex, setCurrentMatchIndex] = useState(-1);
  const [textLayerRevision, setTextLayerRevision] = useState(0);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [outlineEntries, setOutlineEntries] = useState<PdfOutlineEntry[]>([]);
  const [outlineStatus, setOutlineStatus] = useState<OutlineStatus>("idle");
  const [documentRevision, setDocumentRevision] = useState(0);
  const [pendingHighlight, setPendingHighlight] =
    useState<PendingHighlightSelection | null>(null);
  const [annotationAction, setAnnotationAction] =
    useState<AnnotationAction | null>(null);
  const [annotationNotice, setAnnotationNotice] = useState("");
  const [splitOpen, setSplitOpen] = useState<boolean>(() =>
    Boolean(!isSecondarySplitPane && initialSplitOpen),
  );

  const companionChoices = useMemo(
    () =>
      isSecondarySplitPane
        ? []
        : resolveSplitCompanionChoices(
            paper,
            companionPapers ?? [],
            defaultSplitPaperId,
          ),
    [companionPapers, defaultSplitPaperId, isSecondarySplitPane, paper],
  );
  const defaultSplitTarget = useMemo(
    () =>
      isSmartSplitTargetId(defaultSplitPaperId)
        ? defaultSplitPaperId
        : resolveInitialSplitTargetId(companionChoices, defaultSplitPaperId),
    [companionChoices, defaultSplitPaperId],
  );
  const [splitTargetId, setSplitTargetId] = useState<string>(
    () => defaultSplitTarget,
  );
  const splitTargetIdRef = useRef(splitTargetId);
  splitTargetIdRef.current = splitTargetId;
  const prevPrimarySplitSeedRef = useRef(
    `${paper.id}::${defaultSplitPaperId ?? ""}`,
  );
  useEffect(() => {
    if (isSecondarySplitPane) {
      return;
    }
    const nextSeed = `${paper.id}::${defaultSplitPaperId ?? ""}`;
    if (prevPrimarySplitSeedRef.current !== nextSeed) {
      prevPrimarySplitSeedRef.current = nextSeed;
      setSplitTargetId(defaultSplitTarget);
    }
  }, [defaultSplitPaperId, defaultSplitTarget, isSecondarySplitPane, paper.id]);

  useEffect(() => {
    if (isSecondarySplitPane) {
      return;
    }
    const handleToggleSplit = (event: Event) => {
      const detail = (
        event as CustomEvent<PdfToggleSplitDetail | undefined>
      ).detail;
      const requestedTarget = detail?.targetPaperId;
      if (requestedTarget) {
        setSplitTargetId(requestedTarget);
      } else {
        setSplitTargetId((current) =>
          isSmartSplitTargetId(current) ||
          companionChoices.some((choice) => choice.id === current)
            ? current
            : defaultSplitTarget,
        );
      }
      setSplitOpen((prev) => {
        if (typeof detail?.open === "boolean") {
          return detail.open;
        }
        if (
          requestedTarget &&
          prev &&
          splitTargetIdRef.current !== requestedTarget
        ) {
          return true;
        }
        return !prev;
      });
    };
    window.addEventListener(ILLUMINATE_PDF_TOGGLE_SPLIT_EVENT, handleToggleSplit);
    return () => {
      window.removeEventListener(
        ILLUMINATE_PDF_TOGGLE_SPLIT_EVENT,
        handleToggleSplit,
      );
    };
  }, [companionChoices, defaultSplitTarget, isSecondarySplitPane]);

  const activeSmartSplitMode: PdfSmartSplitMode | null = isSecondarySplitPane
    ? null
    : splitTargetId === BILINGUAL_ALIGN_SPLIT_ID
      ? "bilingual"
      : splitTargetId === TABLE_OCSR_SPLIT_ID
        ? "table-ocsr"
        : null;

  const toggleSmartSplitMode = useCallback(
    (targetId: typeof BILINGUAL_ALIGN_SPLIT_ID | typeof TABLE_OCSR_SPLIT_ID) => {
      if (splitOpen && splitTargetIdRef.current === targetId) {
        setSplitOpen(false);
      } else {
        setSplitTargetId(targetId);
        setSplitOpen(true);
      }
    },
    [splitOpen],
  );

  const activeSplitChoice = useMemo(() => {
    if (isSecondarySplitPane || companionChoices.length === 0) {
      return null;
    }
    return (
      companionChoices.find((choice) => choice.id === splitTargetId) ??
      companionChoices.find((choice) => choice.id === defaultSplitTarget) ??
      companionChoices[0] ??
      null
    );
  }, [companionChoices, defaultSplitTarget, isSecondarySplitPane, splitTargetId]);

  const isSamePaperSplit = activeSplitChoice?.id === SAME_PAPER_SPLIT_ID;
  const resolvedTargetPaper = activeSplitChoice?.paper ?? paper;
  const splitTargetKey = activeSplitChoice
    ? `split-${paper.id}-${activeSplitChoice.id}`
    : `split-${paper.id}-same`;

  const [syncedPdfSelection, setSyncedPdfSelection] = useState<{
    readonly text: string;
    readonly yRatio?: number;
    readonly revision: number;
  } | null>(null);
  const [syncSplitPaging, setSyncSplitPaging] = useState<boolean>(false);
  const [controlledSecondaryState, setControlledSecondaryState] = useState<{
    readonly pageNumber: number;
    readonly revision: number;
  } | null>(null);

  const sectionRef = useRef<HTMLElement | null>(null);
  const initialPageOverrideRef = useRef(initialPageOverride);
  initialPageOverrideRef.current = initialPageOverride;
  const controlledPageNumberRef = useRef(controlledPageNumber);
  controlledPageNumberRef.current = controlledPageNumber;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
  const annotationHighlightsRef = useRef<HTMLDivElement | null>(null);
  const textLayerContainerRef = useRef<HTMLDivElement | null>(null);
  const searchHighlightsRef = useRef<HTMLDivElement | null>(null);
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const textLayerRef = useRef<TextLayer | null>(null);
  const textLayerSnapshotRef = useRef<TextLayerSnapshot | null>(null);
  const pageViewportSnapshotRef = useRef<PageViewportSnapshot | null>(null);
  const pendingReloadRef = useRef<{ paperID: string; pageNumber: number } | null>(null);
  const pendingExternalJumpRef = useRef<{
    paperId: string;
    pageNumber: number;
    searchQuery?: string;
  } | null>(null);
  const activeAnchorRequestRef = useRef<{
    readonly paperId: string;
    readonly pageNumber: number;
    readonly query: string;
    readonly pdfYTopRatio?: number;
  } | null>(null);
  const [anchorTriggerRevision, setAnchorTriggerRevision] = useState(0);
  const siJumpTimerRef = useRef<number | undefined>(undefined);
  const selectionFrameRef = useRef(0);
  const lastReportedPageRef = useRef<string | null>(null);

  const pageCount = pdfDocument?.numPages ?? Math.max(0, paper.pageCount);
  const searchMatches = useMemo(
    () => findPdfTextMatches(pageTexts, searchQuery),
    [pageTexts, searchQuery],
  );
  const [activePageAtoms, setActivePageAtoms] = useState<PdfPositionedTextAtom[]>(
    [],
  );
  const [activePageHeightPt, setActivePageHeightPt] = useState<
    number | undefined
  >(undefined);
  const [activePageExtractedText, setActivePageExtractedText] = useState("");
  const [isExtractingAtoms, setIsExtractingAtoms] = useState(false);

  useEffect(() => {
    if (
      isSecondarySplitPane ||
      !splitOpen ||
      activeSmartSplitMode === null ||
      !pdfDocument
    ) {
      setActivePageAtoms([]);
      setActivePageHeightPt(undefined);
      setActivePageExtractedText("");
      setIsExtractingAtoms(false);
      return;
    }

    let cancelled = false;
    setActivePageAtoms([]);
    setActivePageExtractedText("");
    setIsExtractingAtoms(true);

    const loadPositionedPageAtoms = async () => {
      try {
        const clamped = clampPageNumber(pageNumber, pdfDocument.numPages);
        const page = await pdfDocument.getPage(clamped);
        if (cancelled) {
          return;
        }
        let heightPt: number | undefined;
        try {
          const vp = page.getViewport({ scale: 1, rotation: 0 });
          if (vp && Number.isFinite(vp.height) && vp.height > 0) {
            heightPt = vp.height;
          }
        } catch {
          heightPt = undefined;
        }
        const textContent = await page.getTextContent();
        if (cancelled) {
          return;
        }
        setActivePageAtoms(
          extractPositionedAtomsFromTextContent(textContent.items),
        );
        setActivePageHeightPt(heightPt);
        setActivePageExtractedText(pageTextFromItems(textContent.items));
      } catch {
        if (!cancelled) {
          setActivePageAtoms([]);
          setActivePageHeightPt(undefined);
          setActivePageExtractedText("");
        }
      } finally {
        if (!cancelled) {
          setIsExtractingAtoms(false);
        }
      }
    };

    void loadPositionedPageAtoms();

    return () => {
      cancelled = true;
    };
  }, [
    activeSmartSplitMode,
    isSecondarySplitPane,
    pageNumber,
    pdfDocument,
    splitOpen,
  ]);

  useEffect(() => {
    setSyncedPdfSelection(null);
  }, [pageNumber, paper.id]);

  useEffect(() => {
    return () => {
      if (siJumpTimerRef.current !== undefined) {
        window.clearTimeout(siJumpTimerRef.current);
      }
    };
  }, []);

  const handleHighlightAnchor = useCallback(
    (snippet: string, options?: { readonly pdfYTopRatio?: number }) => {
      const trimmed = snippet.trim();
      if (!trimmed) {
        return;
      }
      activeAnchorRequestRef.current = {
        paperId: paper.id,
        pageNumber,
        query: trimmed,
        pdfYTopRatio: options?.pdfYTopRatio,
      };
      setAnchorTriggerRevision((value) => value + 1);
      if (searchQuery.trim() === trimmed) {
        const matchOnCurrentPage = searchMatches.findIndex(
          (match) => match.pageNumber === pageNumber,
        );
        setCurrentMatchIndex(matchOnCurrentPage >= 0 ? matchOnCurrentPage : -1);
        return;
      }
      setSearchQuery(trimmed);
    },
    [pageNumber, paper.id, searchMatches, searchQuery],
  );
  const indexedPagesWithNumbers = useMemo(
    () =>
      pageTexts.map((text, index) => ({
        pageNumber: index + 1,
        text,
      })),
    [pageTexts],
  );
  const detectedSections = useMemo(
    () =>
      indexStatus === "ready"
        ? detectAcademicSectionsFromPages(indexedPagesWithNumbers)
        : [],
    [indexStatus, indexedPagesWithNumbers],
  );
  const searchSnippets = useMemo(
    () =>
      indexStatus === "ready" && searchQuery.trim()
        ? buildSearchMatchSnippets(indexedPagesWithNumbers, searchQuery, 40)
        : [],
    [indexStatus, indexedPagesWithNumbers, searchQuery],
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

  const changePage = useCallback(
    (requestedPage: number) => {
      if (!pdfDocument) {
        return;
      }
      setPageNumber(clampPageNumber(requestedPage, pdfDocument.numPages));
    },
    [pdfDocument],
  );

  const jumpFromNavigation = useCallback(
    (targetPage: number) => {
      changePage(targetPage);
      setNavigationOpen(false);
    },
    [changePage],
  );

  useEffect(() => {
    const handleExternalJump = (event: Event) => {
      const detail = (event as CustomEvent<PdfJumpToPageDetail>).detail;
      if (!detail) {
        return;
      }
      if (isSecondarySplitPane) {
        if (
          !detail.paperId ||
          detail.paperId !== paper.id ||
          (primarySplitPaperId && detail.paperId === primarySplitPaperId)
        ) {
          return;
        }
      } else if (detail.paperId && detail.paperId !== paper.id) {
        return;
      }
      if (!Number.isFinite(detail.pageNumber)) {
        return;
      }

      const incomingQuery = detail.searchQuery?.trim() ?? "";
      if (incomingQuery) {
        activeAnchorRequestRef.current = null;
      }
      if (!pdfDocument) {
        pendingExternalJumpRef.current = {
          paperId: paper.id,
          pageNumber: detail.pageNumber,
          searchQuery: incomingQuery || undefined,
        };
        if (incomingQuery) {
          setSearchQuery(incomingQuery);
        }
        setNavigationOpen(false);
        return;
      }

      const clampedPage = clampPageNumber(detail.pageNumber, pageCount);
      if (incomingQuery) {
        pendingExternalJumpRef.current = {
          paperId: paper.id,
          pageNumber: clampedPage,
          searchQuery: incomingQuery,
        };
        setSearchQuery(incomingQuery);
      }
      jumpFromNavigation(clampedPage);
    };

    window.addEventListener(ILLUMINATE_PDF_JUMP_EVENT, handleExternalJump);
    return () => {
      window.removeEventListener(ILLUMINATE_PDF_JUMP_EVENT, handleExternalJump);
    };
  }, [
    isSecondarySplitPane,
    jumpFromNavigation,
    pageCount,
    paper.id,
    pdfDocument,
    primarySplitPaperId,
  ]);

  useEffect(() => {
    let disposed = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    let activeDocument: PDFDocumentProxy | null = null;
    const reloadRequest =
      pendingReloadRef.current?.paperID === paper.id
        ? pendingReloadRef.current
        : null;
    pendingReloadRef.current = null;

    renderTaskRef.current?.cancel();
    textLayerRef.current?.cancel();
    textLayerRef.current = null;
    textLayerSnapshotRef.current = null;
    pageViewportSnapshotRef.current = null;
    setPendingHighlight(null);
    setPdfDocument(null);
    setLoadStatus("loading");
    setLoadError("");
    setPageRenderStatus("idle");
    setPageRenderError("");
    const preservedExternalJump =
      pendingExternalJumpRef.current?.paperId === paper.id
        ? pendingExternalJumpRef.current
        : null;
    if (!preservedExternalJump) {
      pendingExternalJumpRef.current = null;
    }

    if (activeAnchorRequestRef.current?.paperId !== paper.id) {
      activeAnchorRequestRef.current = null;
    }

    setPageTexts([]);
    setIndexStatus("idle");
    setIndexedPages(0);
    setSearchQuery(preservedExternalJump?.searchQuery ?? "");
    setCurrentMatchIndex(-1);
    setTextLayerRevision((value) => value + 1);
    setOutlineEntries([]);
    setOutlineStatus("idle");
    if (!reloadRequest) {
      setNavigationOpen(false);
      setRotation(0);
      setFitWidth(true);
      setManualZoom(1);
      setRenderedScale(1);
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
        const activeExternalJump =
          pendingExternalJumpRef.current?.paperId === paper.id
            ? pendingExternalJumpRef.current
            : null;
        const controlledStart =
          isSecondarySplitPane &&
          typeof controlledPageNumberRef.current === "number" &&
          Number.isFinite(controlledPageNumberRef.current)
            ? controlledPageNumberRef.current
            : undefined;
        const overrideStart = controlledStart ?? initialPageOverrideRef.current;
        const restoredPage = clampPageNumber(
          activeExternalJump?.pageNumber ??
            reloadRequest?.pageNumber ??
            (typeof overrideStart === "number" && Number.isFinite(overrideStart)
              ? overrideStart
              : paper.lastPage + 1),
          loadedDocument.numPages,
        );
        if (activeExternalJump && !activeExternalJump.searchQuery) {
          pendingExternalJumpRef.current = null;
        }
        lastReportedPageRef.current = `${paper.id}:${restoredPage}`;
        setPageNumber(restoredPage);
        setPageInput(String(restoredPage));
        setPdfDocument(loadedDocument);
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
          page.cleanup();
          if (index % 10 === 0 || index === loadedDocument.numPages) {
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
      renderTaskRef.current?.cancel();
      renderTaskRef.current = null;
      textLayerRef.current?.cancel();
      textLayerRef.current = null;
      textLayerSnapshotRef.current = null;
      pageViewportSnapshotRef.current = null;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [documentRevision, paper.id, attachment]);

  useEffect(() => {
    setPageInput(String(pageNumber));
  }, [pageNumber]);

  useEffect(() => {
    if (!pdfDocument) {
      return;
    }
    if (isSecondarySplitPane) {
      onSecondaryPageStateChange?.(pageNumber, pdfDocument.numPages);
      return;
    }

    const reportKey = `${paper.id}:${pageNumber}`;
    if (lastReportedPageRef.current === reportKey) {
      return;
    }

    lastReportedPageRef.current = reportKey;
    onPageChange?.(pageNumber - 1, pdfDocument.numPages);
  }, [
    isSecondarySplitPane,
    onPageChange,
    onSecondaryPageStateChange,
    pageNumber,
    paper.id,
    pdfDocument,
  ]);

  useEffect(() => {
    if (
      !isSecondarySplitPane ||
      typeof controlledPageNumber !== "number" ||
      !Number.isFinite(controlledPageNumber)
    ) {
      return;
    }
    changePage(controlledPageNumber);
  }, [
    changePage,
    controlledPageNumber,
    controlledPageRevision,
    isSecondarySplitPane,
  ]);

  const secondaryPageTrackerRef = useRef<{
    pageNumber: number;
    pageCount: number;
  }>({
    pageNumber: 1,
    pageCount: 1,
  });

  const handleSecondaryPageStateChange = useCallback(
    (secPageNumber: number, secPageCount: number) => {
      secondaryPageTrackerRef.current = {
        pageNumber: secPageNumber,
        pageCount: Math.max(1, secPageCount),
      };
    },
    [],
  );

  const prevPrimaryPagingRef = useRef<{
    paperId: string;
    pageNumber: number;
    splitTargetKey: string;
    splitOpen: boolean;
    isPdfSplitMode: boolean;
  }>({
    paperId: paper.id,
    pageNumber,
    splitTargetKey,
    splitOpen,
    isPdfSplitMode: activeSmartSplitMode === null,
  });

  useEffect(() => {
    if (isSecondarySplitPane) {
      return;
    }
    const isPdfSplitMode = activeSmartSplitMode === null;
    const prev = prevPrimaryPagingRef.current;
    const targetChanged =
      prev.paperId !== paper.id ||
      prev.splitTargetKey !== splitTargetKey ||
      (!prev.splitOpen && splitOpen) ||
      (!prev.isPdfSplitMode && isPdfSplitMode);

    prevPrimaryPagingRef.current = {
      paperId: paper.id,
      pageNumber,
      splitTargetKey,
      splitOpen,
      isPdfSplitMode,
    };

    if (targetChanged) {
      const seededCount = Math.max(
        1,
        isSamePaperSplit ? pageCount || 1 : resolvedTargetPaper.pageCount || 1,
      );
      const seededPage = isSamePaperSplit
        ? Math.min(seededCount, pageNumber + 1)
        : clampPageNumber(
            (resolvedTargetPaper.lastPage ?? 0) + 1,
            seededCount,
          );
      secondaryPageTrackerRef.current = {
        pageNumber: seededPage,
        pageCount: seededCount,
      };
      setControlledSecondaryState(null);
      return;
    }

    const delta = pageNumber - prev.pageNumber;
    if (!splitOpen || !isPdfSplitMode || !syncSplitPaging || delta === 0) {
      return;
    }

    const currentSecondary = secondaryPageTrackerRef.current;
    const effectiveSecCount = Math.max(
      1,
      isSamePaperSplit
        ? pageCount || currentSecondary.pageCount
        : currentSecondary.pageCount || resolvedTargetPaper.pageCount || 1,
    );
    const targetSecondaryPage = clampPageNumber(
      currentSecondary.pageNumber + delta,
      effectiveSecCount,
    );
    secondaryPageTrackerRef.current = {
      pageNumber: targetSecondaryPage,
      pageCount: effectiveSecCount,
    };
    setControlledSecondaryState((prevCtrl) => ({
      pageNumber: targetSecondaryPage,
      revision: (prevCtrl?.revision ?? 0) + 1,
    }));
  }, [
    activeSmartSplitMode,
    isSamePaperSplit,
    isSecondarySplitPane,
    pageCount,
    pageNumber,
    paper.id,
    resolvedTargetPaper.lastPage,
    resolvedTargetPaper.pageCount,
    splitOpen,
    splitTargetKey,
    syncSplitPaging,
  ]);

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) {
      return;
    }

    let lastWidth = 0;
    let resizeFrame = 0;
    let resizeTimer: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (width <= 0 || width === lastWidth) return;

      cancelAnimationFrame(resizeFrame);
      window.clearTimeout(resizeTimer);
      if (lastWidth === 0) {
        setContainerWidth(width);
      } else {
        // Start the quiet period on the next frame. A busy renderer can drop
        // frames during a panel transition without the panel actually stopping.
        resizeFrame = requestAnimationFrame(() => {
          resizeTimer = window.setTimeout(() => setContainerWidth(width), 90);
        });
      }
      lastWidth = width;
    });
    observer.observe(workspace);

    return () => {
      cancelAnimationFrame(resizeFrame);
      window.clearTimeout(resizeTimer);
      observer.disconnect();
    };
  }, []);

  useEffect(() => {
    if (
      !pdfDocument ||
      !canvasRef.current ||
      !pageSurfaceRef.current ||
      !annotationHighlightsRef.current ||
      !textLayerContainerRef.current ||
      !searchHighlightsRef.current ||
      fitContainerWidth === 0
    ) {
      return;
    }

    let disposed = false;
    let localRenderTask: RenderTask | null = null;
    let localTextLayer: TextLayer | null = null;
    renderTaskRef.current?.cancel();
    renderTaskRef.current = null;
    textLayerRef.current?.cancel();
    textLayerRef.current = null;
    textLayerSnapshotRef.current = null;
    pageViewportSnapshotRef.current = null;
    setPendingHighlight(null);
    annotationHighlightsRef.current.replaceChildren();
    textLayerContainerRef.current.replaceChildren();
    searchHighlightsRef.current.replaceChildren();
    setPageRenderStatus("rendering");
    setPageRenderError("");

    const renderPage = async () => {
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (disposed) {
          return;
        }

        const normalizedRotation = normalizeRotation(rotation);
        const baseViewport = page.getViewport({
          scale: 1,
          rotation: normalizedRotation,
        });
        const scale = fitContainerWidth === null
          ? manualZoom
          : calculateFitWidthScale(fitContainerWidth, baseViewport.width);
        const viewport = page.getViewport({
          scale,
          rotation: normalizedRotation,
        });
        const canvas = canvasRef.current;
        const pageSurface = pageSurfaceRef.current;
        const annotationHighlights = annotationHighlightsRef.current;
        const textLayerContainer = textLayerContainerRef.current;
        if (!canvas || !pageSurface || !annotationHighlights || !textLayerContainer) {
          return;
        }

        pageSurface.style.width = `${Math.floor(viewport.width)}px`;
        pageSurface.style.height = `${Math.floor(viewport.height)}px`;
        pageSurface.style.setProperty("--total-scale-factor", String(scale));
        pageSurface.style.setProperty("--scale-round-x", "1px");
        pageSurface.style.setProperty("--scale-round-y", "1px");

        const context = canvas.getContext("2d", { alpha: false });
        if (!context) {
          throw new Error("Canvas 2D context is unavailable");
        }

        // Retain crisp text on high-DPI displays without allowing an extreme
        // OS scale factor to allocate an unbounded canvas for a large page.
        const outputScale = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        localRenderTask = page.render({
          canvas: null,
          canvasContext: context,
          viewport,
          transform:
            outputScale === 1
              ? undefined
              : [outputScale, 0, 0, outputScale, 0, 0],
          background: "rgb(255, 255, 255)",
        });
        renderTaskRef.current = localRenderTask;
        localTextLayer = new TextLayer({
          textContentSource: page.streamTextContent({
            includeMarkedContent: true,
          }),
          container: textLayerContainer,
          viewport,
        });
        textLayerRef.current = localTextLayer;
        setRenderedScale(scale);
        const [canvasResult, textResult, annotationsResult] = await Promise.allSettled([
          localRenderTask.promise,
          localTextLayer.render(),
          page.getAnnotations({ intent: "display" }),
        ]);

        if (disposed) {
          return;
        }
        if (canvasResult.status === "rejected") {
          throw canvasResult.reason;
        }
        if (annotationsResult.status === "fulfilled") {
          appendPersistedHighlights(
            annotationsResult.value,
            viewport,
            annotationHighlights,
          );
        }
        if (textResult.status === "fulfilled") {
          textLayerSnapshotRef.current = {
            pageNumber,
            textDivs: [...localTextLayer.textDivs],
            textItems: [...localTextLayer.textContentItemsStr],
          };
          pageViewportSnapshotRef.current = { pageNumber, viewport };
          setTextLayerRevision((value) => value + 1);
        } else {
          textLayerContainer.replaceChildren();
          textLayerSnapshotRef.current = null;
          pageViewportSnapshotRef.current = null;
        }

        setPageRenderStatus("ready");
      } catch (error) {
        if (
          disposed ||
          error instanceof RenderingCancelledException ||
          (error instanceof Error &&
            (error.name === "RenderingCancelledException" || error.name === "AbortException"))
        ) {
          return;
        }
        setPageRenderError("这一页无法显示。请切换页面后重试。");
        setPageRenderStatus("error");
      } finally {
        if (renderTaskRef.current === localRenderTask) {
          renderTaskRef.current = null;
        }
        if (textLayerRef.current === localTextLayer) {
          textLayerRef.current = null;
        }
      }
    };

    void renderPage();

    return () => {
      disposed = true;
      localRenderTask?.cancel();
      localTextLayer?.cancel();
      pageViewportSnapshotRef.current = null;
      if (renderTaskRef.current === localRenderTask) {
        renderTaskRef.current = null;
      }
      if (textLayerRef.current === localTextLayer) {
        textLayerRef.current = null;
      }
    };
  }, [fitContainerWidth, manualZoom, pageNumber, pdfDocument, rotation]);

  const captureTextSelection = useCallback(() => {
    const selection = window.getSelection();
    const textLayer = textLayerContainerRef.current;
    const pageSurface = pageSurfaceRef.current;
    const viewportSnapshot = pageViewportSnapshotRef.current;
    if (
      !selection ||
      selection.isCollapsed ||
      selection.rangeCount === 0 ||
      !selection.anchorNode ||
      !selection.focusNode ||
      !textLayer ||
      !pageSurface ||
      !viewportSnapshot ||
      viewportSnapshot.pageNumber !== pageNumber ||
      !textLayer.contains(selection.anchorNode) ||
      !textLayer.contains(selection.focusNode)
    ) {
      return;
    }

    const range = selection.getRangeAt(0);
    const clientRects = Array.from(range.getClientRects()).map((rectangle) => ({
      left: rectangle.left,
      top: rectangle.top,
      right: rectangle.right,
      bottom: rectangle.bottom,
    }));
    const surfaceRect = pageSurface.getBoundingClientRect();
    const pdfRects = convertClientRectsToPdfRects(
      clientRects,
      {
        left: surfaceRect.left,
        top: surfaceRect.top,
        right: surfaceRect.right,
        bottom: surfaceRect.bottom,
      },
      viewportSnapshot.viewport,
    );
    const selectedText = selection.toString().trim().slice(0, 20_000);
    if (pdfRects.length === 0 || !selectedText) {
      return;
    }

    const visibleRects = clientRects.filter(
      (rectangle) =>
        rectangle.right > surfaceRect.left &&
        rectangle.left < surfaceRect.right &&
        rectangle.bottom > surfaceRect.top &&
        rectangle.top < surfaceRect.bottom,
    );
    if (visibleRects.length === 0) {
      return;
    }
    const selectionLeft = Math.min(...visibleRects.map((rectangle) => rectangle.left));
    const selectionRight = Math.max(...visibleRects.map((rectangle) => rectangle.right));
    const selectionTop = Math.min(...visibleRects.map((rectangle) => rectangle.top));
    const selectionBottom = Math.max(...visibleRects.map((rectangle) => rectangle.bottom));
    const surfaceWidth = surfaceRect.right - surfaceRect.left;
    const surfaceHeight = surfaceRect.bottom - surfaceRect.top;
    const preferredLeft = (selectionLeft + selectionRight) / 2 - surfaceRect.left;
    const halfToolbar = Math.min(264, Math.max(74, Math.floor(surfaceWidth / 2) - 8));
    const left = Math.min(
      Math.max(halfToolbar, preferredLeft),
      Math.max(halfToolbar, surfaceWidth - halfToolbar),
    );
    const relativeTop = selectionTop - surfaceRect.top;
    const relativeBottom = selectionBottom - surfaceRect.top;
    const top =
      relativeTop >= 44
        ? relativeTop - 40
        : Math.min(Math.max(4, surfaceHeight - 36), relativeBottom + 7);
    const yRatio =
      surfaceHeight > 0
        ? Math.min(
            1,
            Math.max(
              0,
              ((selectionTop + selectionBottom) / 2 - surfaceRect.top) /
                surfaceHeight,
            ),
          )
        : undefined;

    setSyncedPdfSelection((prev) => ({
      text: selectedText.slice(0, 600),
      yRatio,
      revision: (prev?.revision ?? 0) + 1,
    }));

    setPendingHighlight({
      pageIndex: pageNumber - 1,
      rects: pdfRects,
      text: selectedText,
      left,
      top,
    });
  }, [pageNumber]);

  useEffect(() => {
    const textLayer = textLayerContainerRef.current;
    if (!textLayer) {
      return;
    }

    const scheduleCapture = () => {
      cancelAnimationFrame(selectionFrameRef.current);
      selectionFrameRef.current = requestAnimationFrame(captureTextSelection);
    };
    const captureChangedSelection = () => {
      const selection = window.getSelection();
      if (
        selection &&
        !selection.isCollapsed &&
        selection.anchorNode &&
        selection.focusNode
      ) {
        if (
          textLayer.contains(selection.anchorNode) &&
          textLayer.contains(selection.focusNode)
        ) {
          scheduleCapture();
        } else {
          setPendingHighlight(null);
        }
      }
    };

    textLayer.addEventListener("pointerup", scheduleCapture);
    textLayer.addEventListener("keyup", scheduleCapture);
    document.addEventListener("selectionchange", captureChangedSelection);
    return () => {
      cancelAnimationFrame(selectionFrameRef.current);
      textLayer.removeEventListener("pointerup", scheduleCapture);
      textLayer.removeEventListener("keyup", scheduleCapture);
      document.removeEventListener("selectionchange", captureChangedSelection);
    };
  }, [captureTextSelection, textLayerRevision]);

  useEffect(() => {
    const dismissSelectionTools = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (
        !(target instanceof Node) ||
        selectionToolbarRef.current?.contains(target) ||
        textLayerContainerRef.current?.contains(target)
      ) {
        return;
      }
      setPendingHighlight(null);
    };

    document.addEventListener("pointerdown", dismissSelectionTools);
    return () => document.removeEventListener("pointerdown", dismissSelectionTools);
  }, []);

  useEffect(() => {
    const highlightLayer = searchHighlightsRef.current;
    const pageSurface = pageSurfaceRef.current;
    const snapshot = textLayerSnapshotRef.current;
    if (!highlightLayer) {
      return;
    }

    highlightLayer.replaceChildren();
    const trimmedQuery = searchQuery.trim();
    if (!pageSurface || !trimmedQuery) {
      return;
    }

    const activeAnchor = activeAnchorRequestRef.current;
    const isAnchorOnCurrentPage =
      activeAnchor?.paperId === paper.id &&
      activeAnchor?.pageNumber === pageNumber &&
      activeAnchor?.query === trimmedQuery;

    const scrollByAnchorYRatio = (): (() => void) | undefined => {
      if (
        !isAnchorOnCurrentPage ||
        typeof activeAnchor?.pdfYTopRatio !== "number" ||
        !Number.isFinite(activeAnchor.pdfYTopRatio) ||
        !workspaceRef.current
      ) {
        return undefined;
      }
      const ratio = Math.min(1, Math.max(0, activeAnchor.pdfYTopRatio));
      const workspace = workspaceRef.current;
      const animationFrame = requestAnimationFrame(() => {
        const targetTop = Math.max(
          0,
          pageSurface.offsetTop +
            pageSurface.offsetHeight * ratio -
            workspace.clientHeight * 0.35,
        );
        if (typeof workspace.scrollTo === "function") {
          workspace.scrollTo({ top: targetTop, behavior: "smooth" });
        } else {
          workspace.scrollTop = targetTop;
        }
      });
      return () => cancelAnimationFrame(animationFrame);
    };

    if (!snapshot || snapshot.pageNumber !== pageNumber) {
      if (pageRenderStatus === "ready") {
        return scrollByAnchorYRatio();
      }
      return;
    }

    const pageMatches = isAnchorOnCurrentPage
      ? findBestAnchorTextItemMatch(snapshot.textItems, searchQuery)
      : findPdfTextItemMatches(snapshot.textItems, searchQuery);
    const selectedMatch = searchMatches[currentMatchIndex];
    const selectedLocalIndex =
      selectedMatch?.pageNumber === pageNumber
        ? searchMatches
            .slice(0, currentMatchIndex)
            .filter((match) => match.pageNumber === pageNumber).length
        : -1;
    const targetLocalMatchIndex =
      isAnchorOnCurrentPage && pageMatches.length > 0
        ? selectedLocalIndex >= 0
          ? selectedLocalIndex
          : 0
        : selectedLocalIndex;
    const surfaceRect = pageSurface.getBoundingClientRect();
    let selectedHighlight: HTMLElement | null = null;

    pageMatches.forEach((match, matchIndex) => {
      match.segments.forEach((segment) => {
        const textDiv = snapshot.textDivs[segment.itemIndex];
        const textNode = textDiv?.firstChild;
        const textLength = textNode?.textContent?.length ?? 0;
        if (!textNode || textNode.nodeType !== Node.TEXT_NODE || textLength === 0) {
          return;
        }

        const range = document.createRange();
        range.setStart(textNode, Math.min(segment.startOffset, textLength));
        range.setEnd(textNode, Math.min(segment.endOffset, textLength));
        for (const rectangle of range.getClientRects()) {
          if (rectangle.width <= 0 || rectangle.height <= 0) {
            continue;
          }
          const highlight = document.createElement("span");
          highlight.className = "pdf-reader__search-highlight";
          if (matchIndex === targetLocalMatchIndex) {
            highlight.classList.add("is-current");
            selectedHighlight ??= highlight;
          }
          highlight.style.left = `${rectangle.left - surfaceRect.left}px`;
          highlight.style.top = `${rectangle.top - surfaceRect.top}px`;
          highlight.style.width = `${rectangle.width}px`;
          highlight.style.height = `${rectangle.height}px`;
          highlightLayer.append(highlight);
        }
        range.detach();
      });
    });

    if (selectedHighlight) {
      const scrollBehavior: ScrollBehavior = isAnchorOnCurrentPage
        ? "smooth"
        : "auto";
      const animationFrame = requestAnimationFrame(() => {
        selectedHighlight?.scrollIntoView?.({
          block: "center",
          inline: "center",
          behavior: scrollBehavior,
        });
      });
      return () => cancelAnimationFrame(animationFrame);
    }

    if (pageMatches.length === 0) {
      return scrollByAnchorYRatio();
    }
  }, [
    anchorTriggerRevision,
    currentMatchIndex,
    pageNumber,
    pageRenderStatus,
    paper.id,
    searchMatches,
    searchQuery,
    textLayerRevision,
  ]);

  useEffect(() => {
    const trimmedQuery = searchQuery.trim();
    const activeAnchor = activeAnchorRequestRef.current;
    const isMatchingActiveAnchor =
      Boolean(trimmedQuery) &&
      activeAnchor !== null &&
      activeAnchor.paperId === paper.id &&
      activeAnchor.query === trimmedQuery;

    if (!trimmedQuery || indexStatus !== "ready" || searchMatches.length === 0) {
      setCurrentMatchIndex(-1);
      return;
    }

    if (isMatchingActiveAnchor && activeAnchor) {
      const lockedPage = clampPageNumber(activeAnchor.pageNumber, pageCount);
      const matchOnLockedPage = searchMatches.findIndex(
        (match) => match.pageNumber === lockedPage,
      );
      setCurrentMatchIndex(matchOnLockedPage >= 0 ? matchOnLockedPage : -1);
      return;
    }

    const externalJump = pendingExternalJumpRef.current;
    if (
      externalJump &&
      externalJump.paperId === paper.id &&
      externalJump.searchQuery &&
      externalJump.searchQuery === trimmedQuery
    ) {
      pendingExternalJumpRef.current = null;
      const targetPage = clampPageNumber(externalJump.pageNumber, pageCount);
      const matchOnTargetPage = searchMatches.findIndex(
        (match) => match.pageNumber === targetPage,
      );
      setCurrentMatchIndex(matchOnTargetPage >= 0 ? matchOnTargetPage : 0);
      changePage(
        matchOnTargetPage >= 0 || targetPage > 1
          ? targetPage
          : searchMatches[0].pageNumber,
      );
      return;
    }

    setCurrentMatchIndex(0);
    changePage(searchMatches[0].pageNumber);
  }, [changePage, indexStatus, pageCount, paper.id, searchMatches, searchQuery]);

  const moveSearchMatch = useCallback(
    (direction: -1 | 1) => {
      const nextIndex = stepSearchMatchIndex(
        currentMatchIndex,
        direction,
        searchMatches.length,
      );
      setCurrentMatchIndex(nextIndex);
      if (nextIndex >= 0) {
        changePage(searchMatches[nextIndex].pageNumber);
      }
    },
    [changePage, currentMatchIndex, searchMatches],
  );

  const commitPageInput = () => {
    const parsedPage = Number.parseInt(pageInput, 10);
    if (!Number.isFinite(parsedPage)) {
      setPageInput(String(pageNumber));
      return;
    }
    changePage(parsedPage);
  };

  const handlePageInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    setPageInput(event.target.value);
  };

  const handlePageInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitPageInput();
      event.currentTarget.blur();
    }
    if (event.key === "Escape") {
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
    setManualZoom(stepPdfZoom(fitWidth ? renderedScale : manualZoom, direction));
    setFitWidth(false);
  };

  const jumpToSearchSnippet = (targetPage: number, matchIndexOnPage: number) => {
    let seenOnPage = 0;
    let globalIndex = -1;
    for (let index = 0; index < searchMatches.length; index += 1) {
      if (searchMatches[index].pageNumber === targetPage) {
        if (seenOnPage === matchIndexOnPage) {
          globalIndex = index;
          break;
        }
        seenOnPage += 1;
      }
    }
    if (globalIndex >= 0) {
      setCurrentMatchIndex(globalIndex);
    }
    jumpFromNavigation(targetPage);
  };

  const triggerSelectionLookupAction = useCallback(
    (action: PdfSelectionLookupAction): boolean => {
      if (attachment || annotationAction !== null) {
        return false;
      }
      let targetPage = pageNumber;
      let selectedText = "";
      if (pendingHighlight) {
        targetPage = pendingHighlight.pageIndex + 1;
        selectedText = pendingHighlight.text.trim();
      } else {
        const selection = window.getSelection();
        const textLayer = textLayerContainerRef.current;
        if (
          selection &&
          !selection.isCollapsed &&
          selection.anchorNode &&
          selection.focusNode &&
          textLayer &&
          textLayer.contains(selection.anchorNode) &&
          textLayer.contains(selection.focusNode)
        ) {
          selectedText = selection.toString().trim().slice(0, 20_000);
          targetPage = pageNumber;
        }
      }
      if (!selectedText) {
        return false;
      }

      const detail = {
        paperId: paper.id,
        pageNumber: targetPage,
        text: selectedText,
        action,
      };
      enqueuePendingPdfSelectionAction(detail);
      dispatchPdfSelectionAction(detail);
      if (action === "quote-to-note") {
        setAnnotationNotice(`已将第 ${targetPage} 页摘录追加入研究笔记。`);
      } else if (action === "extract-protocol") {
        setAnnotationNotice(`已提取第 ${targetPage} 页实验步骤卡至研究笔记。`);
      } else if (action === "ask-translate") {
        setAnnotationNotice("已发送选中段落至研究助手进行中译。");
      } else {
        setAnnotationNotice("已发送选中段落至研究助手进行解读。");
      }
      setPendingHighlight(null);
      window.getSelection()?.removeAllRanges();
      return true;
    },
    [annotationAction, attachment, pageNumber, paper.id, pendingHighlight],
  );

  useEffect(() => {
    const handleKeyShortcuts = (event: globalThis.KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || event.defaultPrevented) {
        return;
      }
      if (
        !attachment &&
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        !event.altKey
      ) {
        const key = event.key.toLowerCase();
        if (key === "q" && triggerSelectionLookupAction("quote-to-note")) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (key === "p" && triggerSelectionLookupAction("extract-protocol")) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (key === "e" && triggerSelectionLookupAction("ask-explain")) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      if (shortcutMatches("find", event, true)) {
        if (sectionRef.current?.contains(document.activeElement)) {
          event.preventDefault();
          searchInputRef.current?.focus();
          return;
        }
        const activeInsideAnyReader =
          document.activeElement instanceof Element &&
          Boolean(document.activeElement.closest(".pdf-reader"));
        if (!isSecondarySplitPane && !activeInsideAnyReader) {
          event.preventDefault();
          searchInputRef.current?.focus();
          return;
        }
      } else if (event.key === "Escape") {
        setNavigationOpen(false);
        setPendingHighlight(null);
      }
    };

    window.addEventListener("keydown", handleKeyShortcuts);
    return () => window.removeEventListener("keydown", handleKeyShortcuts);
  }, [attachment, isSecondarySplitPane, triggerSelectionLookupAction]);

  const matchedSiReference = useMemo(() => {
    if (!pendingHighlight?.text) {
      return null;
    }
    const match = SI_REFERENCE_PATTERN.exec(pendingHighlight.text);
    return match ? match[0].replace(/\s+/gu, " ").trim() : null;
  }, [pendingHighlight?.text]);

  const linkedSupplementChoice = useMemo(() => {
    if (isSecondarySplitPane || companionChoices.length === 0) {
      return null;
    }
    return (
      companionChoices.find(
        (choice) =>
          choice.id !== SAME_PAPER_SPLIT_ID &&
          choice.paper.id !== paper.id &&
          choice.category === "associated-si",
      ) ??
      companionChoices.find(
        (choice) =>
          choice.id !== SAME_PAPER_SPLIT_ID &&
          choice.paper.id !== paper.id &&
          (choice.paper.attachmentRole === "supplement" ||
            /\b(?:supporting\s+information|supplementary|supplement|si)\b/i.test(
              `${choice.paper.title} ${choice.paper.filename}`,
            )),
      ) ??
      null
    );
  }, [companionChoices, isSecondarySplitPane, paper.id]);

  const lookupSelectedReference = () => {
    if (!pendingHighlight || annotationAction !== null) {
      return;
    }
    const query = pendingHighlight.text
      .replace(/\s+/gu, " ")
      .trim()
      .slice(0, 240);
    if (!query) {
      return;
    }
    dispatchPaperLookupNavigate({
      tab: "web-lookup",
      query,
      autoRun: true,
    });
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: { skillId: "lookup" },
      }),
    );
    setPendingHighlight(null);
    window.getSelection()?.removeAllRanges();
    setAnnotationNotice("已将选中内容送入论文查阅台检索。");
  };

  const openSelectedReferenceInSi = () => {
    if (
      !pendingHighlight ||
      !matchedSiReference ||
      !linkedSupplementChoice ||
      annotationAction !== null
    ) {
      return;
    }
    const targetSiPaperId = linkedSupplementChoice.paper.id;
    const targetSiRef = matchedSiReference;
    setSplitTargetId(linkedSupplementChoice.id);
    setSplitOpen(true);
    setPendingHighlight(null);
    window.getSelection()?.removeAllRanges();
    setAnnotationNotice(`已在右侧对照视图打开补充材料并定位 ${targetSiRef}。`);
    if (siJumpTimerRef.current !== undefined) {
      window.clearTimeout(siJumpTimerRef.current);
    }
    siJumpTimerRef.current = window.setTimeout(() => {
      siJumpTimerRef.current = undefined;
      dispatchPdfJumpToPage({
        paperId: targetSiPaperId,
        pageNumber: 1,
        searchQuery: targetSiRef,
      });
    }, 36);
  };

  const copySelectionCitation = async () => {
    if (!pendingHighlight) {
      return;
    }
    const targetPage = pendingHighlight.pageIndex + 1;
    const citationText = `“${pendingHighlight.text.trim()}” (${paper.title || paper.filename}, [p.${targetPage}])`;
    setPendingHighlight(null);
    window.getSelection()?.removeAllRanges();
    try {
      await navigator.clipboard.writeText(citationText);
      setAnnotationNotice("已复制带页码原文引用。");
    } catch {
      setAnnotationNotice("无法访问剪贴板，请重试。");
    }
  };

  const reloadPdfAtPage = (targetPage: number) => {
    pendingReloadRef.current = { paperID: paper.id, pageNumber: targetPage };
    setDocumentRevision((value) => value + 1);
  };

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

  const paneDomId = isSecondarySplitPane ? `${paper.id}-split` : paper.id;
  const rootClassName = [
    "pdf-reader",
    isSecondarySplitPane ? "pdf-reader--secondary-pane" : "",
    isSecondarySplitPane ? className : "",
  ]
    .filter(Boolean)
    .join(" ");
  const hostClassName = [
    splitOpen ? "pdf-split-container" : "pdf-split-host",
    className,
  ]
    .filter(Boolean)
    .join(" ");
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

  const readerSection = (
    <section
      ref={sectionRef}
      className={rootClassName}
      aria-label={`${paper.title || paper.filename} PDF 阅读器${isSecondarySplitPane ? "（对照视图）" : ""}`}
    >
      <div className="pdf-reader__toolbar" aria-label="PDF 工具栏">
        <div className="pdf-reader__tool-group" aria-label="翻页">
          <button
            className="pdf-reader__button"
            type="button"
            onClick={() => changePage(pageNumber - 1)}
            disabled={!pdfDocument || pageNumber <= 1}
          >
            上一页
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
              onBlur={commitPageInput}
              onKeyDown={handlePageInputKeyDown}
              disabled={!pdfDocument}
            />
            <span aria-label={`共 ${pageCount || 0} 页`}>/ {pageCount || "—"}</span>
          </label>
          <button
            className="pdf-reader__button"
            type="button"
            onClick={() => changePage(pageNumber + 1)}
            disabled={!pdfDocument || pageNumber >= pageCount}
          >
            下一页
          </button>
          <button
            className={`pdf-reader__button${currentPageBookmarked ? " is-active" : ""}`}
            type="button"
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
            <span aria-hidden="true">{currentPageBookmarked ? "★" : "☆"}</span>{" "}
            书签
          </button>
          <button
            className={`pdf-reader__button${navigationOpen ? " is-active" : ""}`}
            type="button"
            aria-expanded={navigationOpen}
            aria-controls={`pdf-navigation-${paneDomId}`}
            onClick={() => setNavigationOpen((value) => !value)}
            disabled={!pdfDocument}
          >
            导航{normalizedBookmarks.length > 0 ? ` ${normalizedBookmarks.length}` : ""}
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
            aria-pressed={fitWidth}
            onClick={() => setFitWidth(true)}
            disabled={!pdfDocument}
          >
            适合宽度
          </button>
          <button
            className="pdf-reader__button"
            type="button"
            onClick={() => setRotation((value) => normalizeRotation(value + 90))}
            disabled={!pdfDocument}
          >
            旋转
          </button>
        </div>

        <div className="pdf-reader__separator" aria-hidden="true" />

        {!attachment && (
          <div className="pdf-reader__tool-group" aria-label="PDF 批注与文件">
            <button
              className="pdf-reader__button"
              type="button"
              title="仅清除由 illuminate 添加的高亮"
              onClick={() => void removeApplicationHighlights()}
              disabled={!pdfDocument || annotationAction !== null}
            >
              清除高亮
            </button>
            <button
              className="pdf-reader__button"
              type="button"
              onClick={() => void exportAnnotatedPdf()}
              disabled={!pdfDocument || annotationAction !== null}
            >
              导出 PDF
            </button>
            <button
              className="pdf-reader__button"
              type="button"
              title="在系统默认 PDF 阅读器中打开，可继续打印"
              onClick={() => void openInSystemReader()}
              disabled={!pdfDocument || annotationAction !== null}
            >
              外部打开
            </button>
          </div>
        )}

        {!isSecondarySplitPane && !attachment && (
          <>
            <div className="pdf-reader__separator" aria-hidden="true" />
            <div className="pdf-reader__tool-group" aria-label="双栏同屏对照">
              <button
                className={`pdf-reader__button pdf-reader__split-toggle${splitOpen ? " is-active" : ""}`}
                type="button"
                data-testid="pdf-split-toggle"
                aria-pressed={splitOpen}
                title="正文与补充材料 (SI) 或同篇跨页双栏同屏对照"
                onClick={() => setSplitOpen((prev) => !prev)}
              >
                双栏对照
              </button>
              <button
                className={`pdf-reader__button pdf-reader__smart-pill${
                  splitOpen && activeSmartSplitMode === "bilingual"
                    ? " is-active"
                    : ""
                }`}
                type="button"
                data-testid="pdf-bilingual-split-pill"
                aria-pressed={splitOpen && activeSmartSplitMode === "bilingual"}
                title={BILINGUAL_ALIGN_SPLIT_LABEL}
                onClick={() => toggleSmartSplitMode(BILINGUAL_ALIGN_SPLIT_ID)}
              >
                双语精读
              </button>
              <button
                className={`pdf-reader__button pdf-reader__smart-pill${
                  splitOpen && activeSmartSplitMode === "table-ocsr"
                    ? " is-active"
                    : ""
                }`}
                type="button"
                data-testid="pdf-table-ocsr-split-pill"
                aria-pressed={splitOpen && activeSmartSplitMode === "table-ocsr"}
                title={TABLE_OCSR_SPLIT_LABEL}
                onClick={() => toggleSmartSplitMode(TABLE_OCSR_SPLIT_ID)}
              >
                表格/SMILES
              </button>
            </div>
          </>
        )}

        <div className="pdf-reader__separator pdf-reader__separator--search" aria-hidden="true" />

        <div className="pdf-reader__search" role="search">
          <label className="pdf-reader__visually-hidden" htmlFor={`pdf-search-${paneDomId}`}>
            在论文中搜索
          </label>
          <input
            ref={searchInputRef}
            id={`pdf-search-${paneDomId}`}
            type="search"
            value={searchQuery}
            placeholder="搜索论文"
            onChange={(event) => {
              activeAnchorRequestRef.current = null;
              setSearchQuery(event.target.value);
            }}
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
        </div>
      </div>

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
          id={`pdf-navigation-${paneDomId}`}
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
            aria-labelledby={`pdf-bookmarks-title-${paneDomId}`}
          >
            <h2 id={`pdf-bookmarks-title-${paneDomId}`}>书签</h2>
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

          {searchQuery.trim() && searchMatches.length > 0 && searchSnippets.length > 0 && (
            <section
              className="pdf-reader__navigation-section"
              aria-labelledby={`pdf-search-preview-title-${paneDomId}`}
            >
              <div className="pdf-reader__navigation-section-head">
                <h2 id={`pdf-search-preview-title-${paneDomId}`}>搜索命中预览</h2>
                <span className="pdf-reader__nav-pill">{searchMatches.length} 处</span>
              </div>
              <ul className="pdf-reader__navigation-list pdf-reader__snippet-list">
                {searchSnippets.map((item) => (
                  <li key={`${item.pageNumber}-${item.matchIndexOnPage}`}>
                    <button
                      className="pdf-reader__snippet-button"
                      type="button"
                      aria-current={item.pageNumber === pageNumber ? "location" : undefined}
                      onClick={() =>
                        jumpToSearchSnippet(item.pageNumber, item.matchIndexOnPage)
                      }
                    >
                      <span className="pdf-reader__snippet-meta">
                        <span className="pdf-reader__section-page-badge">
                          第 {item.pageNumber} 页
                        </span>
                        <span className="pdf-reader__snippet-order">
                          #{item.matchIndexOnPage + 1}
                        </span>
                      </span>
                      <span className="pdf-reader__snippet-text">{item.snippet}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {indexStatus === "ready" && detectedSections.length > 0 && (
            <section
              className="pdf-reader__navigation-section"
              aria-labelledby={`pdf-smart-sections-title-${paneDomId}`}
            >
              <div className="pdf-reader__navigation-section-head">
                <h2 id={`pdf-smart-sections-title-${paneDomId}`}>智能章节速览</h2>
                {outlineEntries.length === 0 && (
                  <span className="pdf-reader__nav-pill">自动识别</span>
                )}
              </div>
              <ul className="pdf-reader__navigation-list pdf-reader__smart-sections-list">
                {detectedSections.map((section) => (
                  <li key={section.id}>
                    <button
                      className="pdf-reader__navigation-link"
                      type="button"
                      title={`${section.title}（第 ${section.pageNumber} 页）`}
                      aria-current={
                        section.pageNumber === pageNumber ? "location" : undefined
                      }
                      onClick={() => jumpFromNavigation(section.pageNumber)}
                    >
                      <span className="pdf-reader__outline-title">{section.title}</span>
                      <span className="pdf-reader__section-page-badge">
                        第 {section.pageNumber} 页
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section
            className="pdf-reader__navigation-section"
            aria-labelledby={`pdf-outline-title-${paneDomId}`}
          >
            <h2 id={`pdf-outline-title-${paneDomId}`}>文档目录</h2>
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

      <div ref={workspaceRef} className="pdf-reader__workspace">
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

        {loadStatus === "ready" && (
          <div className="pdf-reader__page-stage">
            <div ref={pageSurfaceRef} className="pdf-reader__page-surface">
              <canvas
                ref={canvasRef}
                className="pdf-reader__canvas"
                role="img"
                aria-label={`第 ${pageNumber} 页，共 ${pageCount} 页`}
              />
              <div
                ref={annotationHighlightsRef}
                className="pdf-reader__annotation-highlights"
                aria-hidden="true"
              />
              <div
                ref={searchHighlightsRef}
                className="pdf-reader__search-highlights"
                aria-hidden="true"
              />
              <div
                ref={textLayerContainerRef}
                className="pdf-reader__text-layer"
                aria-label={`第 ${pageNumber} 页可选择文本`}
              />
              {!attachment && pendingHighlight?.pageIndex === pageNumber - 1 && (
                <div
                  ref={selectionToolbarRef}
                  className="pdf-reader__selection-toolbar"
                  role="toolbar"
                  aria-label="为选中文字添加高亮"
                  style={{ left: `${pendingHighlight.left}px`, top: `${pendingHighlight.top}px` }}
                  onPointerDown={(event) => event.preventDefault()}
                >
                  <span>高亮</span>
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
                  ))}
                  <span className="pdf-reader__selection-divider" aria-hidden="true" />
                  <button
                    className="pdf-reader__selection-action"
                    type="button"
                    data-testid="pdf-selection-quote-to-note"
                    title="将选中段落带页码追加到研究笔记 (Ctrl+Shift+Q)"
                    onClick={() => triggerSelectionLookupAction("quote-to-note")}
                    disabled={annotationAction !== null}
                  >
                    摘录笔记
                  </button>
                  <button
                    className="pdf-reader__selection-action pdf-reader__selection-action--protocol"
                    type="button"
                    data-testid="pdf-selection-extract-protocol"
                    title="提取实验条件与投料步骤卡至研究笔记 (Ctrl+Shift+P)"
                    onClick={() => triggerSelectionLookupAction("extract-protocol")}
                    disabled={annotationAction !== null}
                  >
                    实验卡片
                  </button>
                  <button
                    className="pdf-reader__selection-action"
                    type="button"
                    data-testid="pdf-selection-ask-explain"
                    title="发送选中段落到研究助手进行解读 (Ctrl+Shift+E)"
                    onClick={() => triggerSelectionLookupAction("ask-explain")}
                    disabled={annotationAction !== null}
                  >
                    解读
                  </button>
                  <button
                    className="pdf-reader__selection-action"
                    type="button"
                    data-testid="pdf-selection-ask-translate"
                    title="发送选中段落到研究助手进行中译"
                    onClick={() => triggerSelectionLookupAction("ask-translate")}
                    disabled={annotationAction !== null}
                  >
                    中译
                  </button>
                  <button
                    className="pdf-reader__selection-action"
                    type="button"
                    data-testid="pdf-selection-copy-citation"
                    title="复制带论文标题与页码的原文引用"
                    onClick={() => void copySelectionCitation()}
                    disabled={annotationAction !== null}
                  >
                    复制引用
                  </button>
                  <button
                    className="pdf-reader__selection-action pdf-reader__selection-action--lookup"
                    type="button"
                    data-testid="pdf-selection-lookup-ref"
                    title="在论文查阅台检索选中标题、DOI 或科学问题"
                    onClick={lookupSelectedReference}
                    disabled={annotationAction !== null}
                  >
                    查阅引文
                  </button>
                  {matchedSiReference && linkedSupplementChoice && (
                    <button
                      className="pdf-reader__selection-action pdf-reader__selection-action--si"
                      type="button"
                      data-testid="pdf-selection-open-si"
                      title={`在右侧补充材料 (SI) 对照栏打开并定位 ${matchedSiReference}`}
                      onClick={openSelectedReferenceInSi}
                      disabled={annotationAction !== null}
                    >
                      对照 SI
                    </button>
                  )}
                  <button
                    className="pdf-reader__selection-close"
                    type="button"
                    aria-label="关闭高亮工具"
                    onClick={() => setPendingHighlight(null)}
                    disabled={annotationAction !== null}
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
            {pageRenderStatus === "rendering" && (
              <div className="pdf-reader__page-loading" role="status">
                正在绘制第 {pageNumber} 页
              </div>
            )}
            {pageRenderStatus === "error" && (
              <div className="pdf-reader__page-error" role="alert">
                {pageRenderError}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );

  if (isSecondarySplitPane) {
    return readerSection;
  }

  const selectedSplitTargetValue =
    activeSmartSplitMode === "bilingual"
      ? BILINGUAL_ALIGN_SPLIT_ID
      : activeSmartSplitMode === "table-ocsr"
        ? TABLE_OCSR_SPLIT_ID
        : activeSplitChoice?.id ?? SAME_PAPER_SPLIT_ID;

  return (
    <div className={hostClassName}>
      {readerSection}
      {splitOpen && (activeSmartSplitMode !== null || activeSplitChoice !== null) && (
        <div
          className="pdf-split-secondary-pane"
          data-testid="pdf-split-secondary-pane"
        >
          <header className="pdf-split-secondary-header">
            <span className="pdf-split-secondary-badge">对照视图</span>
            <select
              className="pdf-split-target-select"
              aria-label="选择对照文档"
              data-testid="pdf-split-target-select"
              value={selectedSplitTargetValue}
              onChange={(event) => setSplitTargetId(event.target.value)}
            >
              <option value={BILINGUAL_ALIGN_SPLIT_ID}>
                {BILINGUAL_ALIGN_SPLIT_LABEL}
              </option>
              <option value={TABLE_OCSR_SPLIT_ID}>
                {TABLE_OCSR_SPLIT_LABEL}
              </option>
              {companionChoices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
            <div className="pdf-split-header-pills" role="group" aria-label="快速切换智能对照模式">
              {activeSmartSplitMode === null && (
                <button
                  type="button"
                  className={`pdf-split-header-pill pdf-split-sync-pill${
                    syncSplitPaging ? " is-active" : ""
                  }`}
                  data-testid="pdf-split-sync-page"
                  aria-pressed={syncSplitPaging}
                  title={
                    syncSplitPaging
                      ? "已开启同步翻页：主视图翻页时右侧对照文档按相同页差同步步进"
                      : "开启同步翻页：锁定左右两栏页码差同步翻页"
                  }
                  onClick={() => setSyncSplitPaging((prev) => !prev)}
                >
                  同步翻页
                </button>
              )}
              <button
                type="button"
                className={`pdf-split-header-pill${
                  activeSmartSplitMode === "bilingual" ? " is-active" : ""
                }`}
                data-testid="pdf-split-header-bilingual-pill"
                onClick={() => setSplitTargetId(BILINGUAL_ALIGN_SPLIT_ID)}
              >
                双语
              </button>
              <button
                type="button"
                className={`pdf-split-header-pill${
                  activeSmartSplitMode === "table-ocsr" ? " is-active" : ""
                }`}
                data-testid="pdf-split-header-table-pill"
                onClick={() => setSplitTargetId(TABLE_OCSR_SPLIT_ID)}
              >
                表格/结构
              </button>
            </div>
            <button
              className="pdf-reader__button pdf-split-close-btn"
              type="button"
              data-testid="pdf-split-close"
              onClick={() => setSplitOpen(false)}
            >
              关闭双栏
            </button>
          </header>
          <div className="pdf-split-secondary-body">
            {activeSmartSplitMode !== null ? (
              <PdfBilingualAndTablePane
                mode={activeSmartSplitMode}
                pageNumber={pageNumber}
                paper={paper}
                positionedAtoms={activePageAtoms}
                plainPageText={
                  pageTexts[pageNumber - 1] ?? activePageExtractedText
                }
                pageHeightPt={activePageHeightPt}
                isExtractingAtoms={isExtractingAtoms}
                onHighlightAnchor={handleHighlightAnchor}
                syncedPdfSelection={syncedPdfSelection}
              />
            ) : (
              <PdfReader
                key={splitTargetKey}
                paper={resolvedTargetPaper}
                isSecondarySplitPane={true}
                primarySplitPaperId={paper.id}
                initialPageOverride={
                  isSamePaperSplit
                    ? Math.min(Math.max(1, pageCount), pageNumber + 1)
                    : undefined
                }
                controlledPageNumber={controlledSecondaryState?.pageNumber}
                controlledPageRevision={controlledSecondaryState?.revision}
                onSecondaryPageStateChange={handleSecondaryPageStateChange}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

