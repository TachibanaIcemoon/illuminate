import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  AnnotationType, RenderingCancelledException, TextLayer,
  type PDFDocumentProxy, type PDFPageProxy, type RenderTask,
} from "pdfjs-dist";
import type { PDFHighlight } from "../../shared/ipc";
import { isApplicationBrand } from "../../shared/legacy-format";
import {
  convertClientRectsToPdfRects, convertPdfQuadPointsToViewportRects,
  findPdfTextItemMatches, normalizeRotation, type PdfSearchMatch,
} from "./pdfReaderUtils";
import type { Passage } from "../reading/passages";
import { canvasScale, type Sheet } from "./pdfLayout";

interface TextLayerSnapshot {
  pageNumber: number;
  textDivs: readonly HTMLElement[];
  textItems: readonly string[];
}

type PdfPageViewport = ReturnType<PDFPageProxy["getViewport"]>;
interface PageViewportSnapshot {
  pageNumber: number;
  viewport: PdfPageViewport;
}

export interface PendingHighlightSelection {
  pageIndex: number;
  rects: PDFHighlight["rects"];
  text: string;
  left: number;
  top: number;
  region: {left:number;right:number;top:number;bottom:number};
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

const isArrayLikeNumberCollection = (value: unknown): value is ArrayLike<number> =>
  typeof value === "object" &&
  value !== null &&
  "length" in value &&
  typeof (value as { length?: unknown }).length === "number";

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

interface PageProps {
  pdfDocument: PDFDocumentProxy;
  sheet: Sheet;
  rotation: number;
  measure: (pdf: PDFDocumentProxy, pages: PDFPageProxy[]) => void;
  searchQuery: string;
  passage?:Passage;
  onLocated:(match:Passage,count:number)=>void;
  currentMatchIndex: number;
  searchMatches: PdfSearchMatch[];
  revealMatch: (match: PdfSearchMatch, node: HTMLElement) => void;
  onSelect?: (selection: PendingHighlightSelection) => void;
  children?: ReactNode;
}

export function PdfPage({
  pdfDocument, sheet, rotation, measure, searchQuery, passage, onLocated, currentMatchIndex, searchMatches,
  revealMatch, onSelect, children,
}: PageProps) {
  const { pageNumber, scale, top, left, width, height } = sheet;
  const target = passage?.pageNumber === pageNumber ? passage : undefined;
  const bitmapRef = useRef<HTMLDivElement>(null);
  const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
  const annotationHighlightsRef = useRef<HTMLDivElement | null>(null);
  const textLayerContainerRef = useRef<HTMLDivElement | null>(null);
  const searchHighlightsRef = useRef<HTMLDivElement | null>(null);
  const textLayerSnapshotRef = useRef<TextLayerSnapshot | null>(null);
  const pageViewportSnapshotRef = useRef<PageViewportSnapshot | null>(null);
  const selectionFrameRef = useRef(0);
  const [textLayerRevision, setTextLayerRevision] = useState(0);
  const [status, setStatus] = useState<"rendering" | "ready" | "error">("rendering");

  useEffect(() => {
    const bitmap = bitmapRef.current!;
    const pageSurface = pageSurfaceRef.current!;
    const annotationHighlights = annotationHighlightsRef.current!;
    const textLayerContainer = textLayerContainerRef.current!;
    let disposed = false;
    let localRenderTask: RenderTask | null = null;
    let localTextLayer: TextLayer | null = null;
    let activePage: PDFPageProxy | undefined;
    textLayerSnapshotRef.current = null;
    pageViewportSnapshotRef.current = null;
    annotationHighlights.replaceChildren();
    textLayerContainer.replaceChildren();
    searchHighlightsRef.current?.replaceChildren();
    setStatus("rendering");

    const renderPage = async () => {
      try {
        const page = await pdfDocument.getPage(pageNumber);
        if (disposed) return;
        activePage = page;
        measure(pdfDocument, [page]);
        const viewport = page.getViewport({ scale, rotation: normalizeRotation(page.rotate + rotation) });
        pageSurface.style.setProperty("--total-scale-factor", String(scale * page.userUnit));
        // Keep the last bitmap visible during zoom. Each render owns its canvas.
        const canvas = document.createElement("canvas");
        canvas.className = "pdf-reader__canvas";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `第 ${pageNumber} 页，共 ${pdfDocument.numPages} 页`);
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("Canvas 2D context is unavailable");
        const outputScale = canvasScale(viewport.width, viewport.height, window.devicePixelRatio || 1);
        canvas.width = Math.max(1, Math.floor(viewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(viewport.height * outputScale));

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
        localTextLayer = new TextLayer({
          textContentSource: page.streamTextContent({
            includeMarkedContent: true,
          }),
          container: textLayerContainer,
          viewport,
        });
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
        bitmap.replaceChildren(canvas);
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
        setStatus("ready");
      } catch (error) {
        if (disposed || error instanceof RenderingCancelledException) return;
        bitmap.replaceChildren();
        setStatus("error");
      }
    };

    // Coalesce a burst of zoom events. Newly visible pages render immediately.
    const timer = bitmap.childElementCount ? window.setTimeout(renderPage, 65) : undefined;
    if (timer === undefined) void renderPage();

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      localRenderTask?.cancel();
      localTextLayer?.cancel();
      activePage?.cleanup();
    };
  }, [measure, pageNumber, pdfDocument, rotation, scale]);

  const captureTextSelection = useCallback(() => {
    if (!onSelect) return;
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
    const frame=pageSurface.closest(".pdf-reader__workspace")?.getBoundingClientRect()??surfaceRect;
    const edgeLeft=Math.max(frame.left-surfaceRect.left,0);
    const edgeRight=Math.min(frame.right-surfaceRect.left,surfaceWidth);
    const half=Math.min(182,(edgeRight-edgeLeft)/2);
    const left = Math.min(Math.max(edgeLeft+half,preferredLeft),edgeRight-half);
    const relativeTop = selectionTop - surfaceRect.top;
    const relativeBottom = selectionBottom - surfaceRect.top;
    const minTop=Math.max(4,frame.top-surfaceRect.top+4);
    const maxTop=Math.min(surfaceHeight,frame.bottom-surfaceRect.top)-46;
    const wanted=relativeTop-minTop>=49?relativeTop-49:relativeBottom+6;
    const top=Math.max(minTop,Math.min(wanted,maxTop));

    onSelect({
      pageIndex: pageNumber - 1,
      rects: pdfRects,
      text: selectedText,
      region:{left:(selectionLeft-surfaceRect.left)/surfaceWidth,right:(selectionRight-surfaceRect.left)/surfaceWidth,
        top:relativeTop/surfaceHeight,bottom:relativeBottom/surfaceHeight},
      left,
      top,
    });
  }, [pageNumber, onSelect]);

  useEffect(() => {
    const textLayer = textLayerContainerRef.current;
    if (!textLayer || !onSelect) {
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
        selection.focusNode &&
        textLayer.contains(selection.anchorNode) &&
        textLayer.contains(selection.focusNode)
      ) {
        scheduleCapture();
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
  }, [captureTextSelection, textLayerRevision, onSelect]);

  useEffect(() => {
    const highlightLayer = searchHighlightsRef.current;
    const pageSurface = pageSurfaceRef.current;
    const snapshot = textLayerSnapshotRef.current;
    if (!highlightLayer) {
      return;
    }

    highlightLayer.replaceChildren();
    if (
      !pageSurface ||
      !snapshot ||
      snapshot.pageNumber !== pageNumber ||
      !(target?.quote ?? searchQuery.trim())
    ) {
      return;
    }

    const pageMatches = findPdfTextItemMatches(snapshot.textItems, target?.quote ?? searchQuery);
    const selectedMatch = target ?? searchMatches[currentMatchIndex];
    const selectedLocalIndex = target ? 0 :
      selectedMatch?.pageNumber === pageNumber
        ? searchMatches
            .slice(0, currentMatchIndex)
            .filter((match) => match.pageNumber === pageNumber).length
        : -1;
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
          highlight.className = target ? "pdf-reader__search-highlight pdf-reader__passage" : "pdf-reader__search-highlight";
          if (matchIndex === selectedLocalIndex) {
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

    if (target) onLocated(target, selectedHighlight ? pageMatches.length : 0);
    if (selectedHighlight && selectedMatch) {
      const node = selectedHighlight;
      const animationFrame = requestAnimationFrame(() => revealMatch(selectedMatch, node));
      return () => cancelAnimationFrame(animationFrame);
    }
  }, [currentMatchIndex, pageNumber, searchMatches, searchQuery, textLayerRevision, revealMatch, target, onLocated]);

  return (
    <div ref={pageSurfaceRef} className="pdf-reader__page-surface"
      data-page-number={pageNumber} data-render-state={status} style={{ top, left, width, height }}>
      <div ref={bitmapRef} />
      <div ref={annotationHighlightsRef} className="pdf-reader__annotation-highlights" aria-hidden="true" />
      <div ref={searchHighlightsRef} className="pdf-reader__search-highlights" aria-hidden="true" />
      <div ref={textLayerContainerRef} className="pdf-reader__text-layer" aria-label={`第 ${pageNumber} 页可选择文本`} />
      {children}
      {status === "error" && (
        <div className="pdf-reader__page-error" role="alert">第 {pageNumber} 页无法显示。请重新打开文档后重试。</div>
      )}
    </div>
  );
}
