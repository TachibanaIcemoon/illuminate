import { observeSize } from "../app/observeSize";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { PAGE_MARGIN, layoutPages, remapPosition, visiblePages, type PdfLayout, type ScrollPoint, type SheetSize } from "./pdfLayout";
import { clampPageNumber, clampPdfZoom, type PdfSearchMatch } from "./pdfReaderUtils";

interface DocumentView {
  pdf: PDFDocumentProxy;
  initial: number;
  fallback: SheetSize;
  sizes: ReadonlyMap<number, SheetSize>;
}

function dimensions(page: PDFPageProxy): SheetSize {
  const { width, height } = page.getViewport({ scale: 1 });
  return { width, height };
}

export function startView(pdf: PDFDocumentProxy, initial: number, page: PDFPageProxy | null): DocumentView {
  return { pdf, initial, fallback: page ? dimensions(page) : { width: 595, height: 842 }, sizes: new Map() };
}

type Viewport = { layout: PdfLayout; pdf: PDFDocumentProxy; rotation: number; width: number; height: number };
const emptyWindow = { first: 1, last: 0, current: 1, pdf: null as PDFDocumentProxy | null };

export function usePdfScroll(rotation: number, readingWidth=false) {
  const [book, setBook] = useState<DocumentView | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const [range, setRange] = useState(emptyWindow);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const viewport = useRef<Viewport | null>(null);
  const lastScroll = useRef({ x: 0, y: 0 });
  const zoomPoint = useRef<ScrollPoint | null>(null);
  const resizeOrigin=useRef<{view:Viewport;position:ScrollPoint} | null>(null);
  const searchTarget = useRef<PdfSearchMatch | null>(null);
  const pdfDocument = book?.pdf ?? null;
  const layout = useMemo(() => book && width
    ? layoutPages(book.pdf.numPages, book.fallback, book.sizes, width, zoom, rotation, readingWidth)
    : null, [book, width, zoom, rotation, readingWidth]);

  // Learn non-standard sizes both from the background text index and from a direct page jump.
  // Ordinary same-size pages never trigger a new layout.
  const measure = useCallback((pdf: PDFDocumentProxy, pages: PDFPageProxy[]) => {
    const samples = pages.map(page => ({ number: page.pageNumber, size: dimensions(page) }));
    setBook(current => {
      if (!current || current.pdf !== pdf) return current;
      const changes = samples.filter(({ number, size }) => {
        const known = current.sizes.get(number) ?? current.fallback;
        return known.width !== size.width || known.height !== size.height;
      });
      if (!changes.length) return current;
      const sizes = new Map(current.sizes);
      for (const { number, size } of changes) sizes.set(number, size);
      return { ...current, sizes };
    });
  }, []);

  const sync = useCallback((target?: number) => {
    const el = workspaceRef.current;
    const view = viewport.current;
    if (!el || !view || !el.clientHeight) return;
    lastScroll.current = { x: el.scrollLeft, y: el.scrollTop };
    view.height = el.clientHeight;
    const next = { ...visiblePages(view.layout, el.scrollTop, el.clientHeight), pdf: view.pdf };
    if (target) next.current = target;
    setRange(prev => prev.pdf === next.pdf && prev.current === next.current &&
      prev.first === next.first && prev.last === next.last ? prev : next);
  }, []);

  const changePage = useCallback((page: number, match?: PdfSearchMatch) => {
    const el = workspaceRef.current;
    const view = viewport.current;
    if (!view || !el) return;
    const target = clampPageNumber(page, view.pdf.numPages);
    searchTarget.current = match ?? null;
    resizeOrigin.current = null;
    el.scrollTop = view.layout.sheets[target - 1].top - PAGE_MARGIN;
    sync(target);
  }, [sync]);

  const revealMatch = useCallback((match: PdfSearchMatch, node: HTMLElement) => {
    const el = workspaceRef.current;
    if (!el || !el.contains(node) || match !== searchTarget.current) return;
    searchTarget.current = null;
    const rect = node.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const top = rect.top - box.top;
    const left = rect.left - box.left;
    if (top < 0 || top + rect.height > el.clientHeight) el.scrollTop += top - el.clientHeight / 2;
    if (left < 0 || left + rect.width > el.clientWidth) el.scrollLeft += left - el.clientWidth / 2;
    sync(match.pageNumber);
  }, [sync]);

  useLayoutEffect(() => {
    const el = workspaceRef.current;
    if (!el || !book || !layout) {
      viewport.current = null;
      resizeOrigin.current = null;
      setRange(emptyWindow);
      searchTarget.current = null;
      return;
    }
    const before = viewport.current;
    viewport.current = { pdf: book.pdf, rotation, width: el.clientWidth, height: el.clientHeight, layout };
    if (!before || before.pdf !== book.pdf) {
      el.scrollLeft = 0;
      changePage(book.initial);
    } else if (before.rotation !== rotation) {
      changePage(range.current);
    } else {
      const cursor = zoomPoint.current;
      // Reuse one exact PDF point throughout a slide. Chaining rounded
      // scrollTop values frame by frame would gradually move the reading line.
      if (cursor || before.width===el.clientWidth) resizeOrigin.current=null;
      else resizeOrigin.current ??= {view:before,position:lastScroll.current};
      const origin = resizeOrigin.current?.view ?? before;
      const old = resizeOrigin.current?.position ?? lastScroll.current;
      const point = remapPosition(origin.layout, layout, {
        x: old.x + (cursor?.x ?? origin.width / 2),
        y: old.y + (cursor?.y ?? origin.height / 2),
      });
      el.scrollLeft = point.x - (cursor?.x ?? el.clientWidth / 2);
      el.scrollTop = !old.y && !cursor ? 0 : point.y - (cursor?.y ?? el.clientHeight / 2);
      sync();
    }
    zoomPoint.current = null;
  }, [layout, book, rotation, sync, changePage]);

  useLayoutEffect(() => {
    const el = workspaceRef.current;
    if (!el) return;
    let frame = 0;
    let timer = 0;
    let lastWidth = el.clientWidth;
    setWidth(lastWidth);
    const disconnect = observeSize(el, () => {
      if (!el.clientWidth || !el.clientHeight) return;
      if (el.clientWidth !== lastWidth) {
        // Match the new grid width before paint. PdfPage stretches its existing
        // bitmap and coalesces raster work until the resize has settled.
        lastWidth = el.clientWidth;
        flushSync(()=>setWidth(lastWidth));
        window.clearTimeout(timer);
        timer=window.setTimeout(()=>{resizeOrigin.current=null;},100);
      }
      if (viewport.current?.height !== el.clientHeight) sync();
    });
    const scroll = () => {
      if (lastScroll.current.y === el.scrollTop && lastScroll.current.x === el.scrollLeft) return;
      resizeOrigin.current = null;
      searchTarget.current = null;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (lastScroll.current.y !== el.scrollTop) sync();
        else lastScroll.current.x = el.scrollLeft;
      });
    };
    const wheel = (event: WheelEvent) => {
      // Plain wheel and trackpad movement use Chromium's native scrolling and inertia.
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY || !viewport.current) return;
      event.preventDefault();
      const box = el.getBoundingClientRect();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1);
      const sheets = viewport.current.layout.sheets;
      const active = visiblePages(viewport.current.layout, el.scrollTop, el.clientHeight).current;
      const scale = sheets[active - 1].scale;
      const factor = Math.exp(Math.max(-.3, Math.min(.3, -pixels * .0016)));
      if (clampPdfZoom(scale * factor) === scale) return;
      zoomPoint.current = { x: event.clientX - box.left, y: event.clientY - box.top };
      setZoom(previous => clampPdfZoom((previous ?? scale) * factor));
    };
    el.addEventListener("scroll", scroll, { passive: true });
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      disconnect();
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", scroll);
      el.removeEventListener("wheel", wheel);
    };
  }, [sync]);

  const pageNumber = book && range.pdf === book.pdf ? range.current : book?.initial ?? 1;
  const sheets = layout?.sheets.slice(range.first - 1, range.last) ?? [];
  const renderedScale = layout?.sheets[pageNumber - 1]?.scale ?? zoom ?? 1;
  return { workspaceRef, pdfDocument, pageNumber, setBook, measure, layout, sheets,
    zoom, setZoom, renderedScale, changePage, revealMatch };
}
