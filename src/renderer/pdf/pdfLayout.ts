import { calculateFitWidthScale } from "./pdfReaderUtils";

export const PAGE_MARGIN = 16;

type Bounds = Pick<DOMRect,"left"|"right"|"top"|"bottom">;

/** Reserve space for the actual passage, not the button that triggered translation. */
export function passageCard(view:Bounds, selected:Bounds) {
  const height=view.bottom-view.top;
  const roomAbove=selected.top-view.top;
  const roomBelow=view.bottom-selected.bottom;
  const above=roomAbove>roomBelow;
  const gap=above?roomAbove:roomBelow;
  const side=selected.left-view.left>view.right-selected.right?"left":"right";
  const across=side==="left"?selected.left-view.left:view.right-selected.right;
  // For a tall selection use the opposite column. Keep the question field
  // reachable if a very long passage covers almost the entire viewport.
  const beside=across>=426;
  const space=beside?height:Math.min(height,Math.max(258,gap));
  const anchor=beside?12:height-space+12;
  return {
    [side]:side==="left"?14:22,
    [above?"bottom":"top"]:"min("+anchor+"px, max(8px, 100% - 246px))",
    maxHeight:"min("+Math.min(541,space-25)+"px, 100% - 22px)",
    width:"min(388px, 100% - 36px)",
  };
}

export const PAGE_GAP = 14;
export interface SheetSize { width: number; height: number }
export interface Sheet extends SheetSize {
  pageNumber: number;
  top: number;
  left: number;
  scale: number;
}
export interface PdfLayout extends SheetSize {
  sheets: Sheet[];
}

export function layoutPages(
  count: number,
  fallback: SheetSize,
  sizes: ReadonlyMap<number, SheetSize>,
  availableWidth: number,
  zoom: number | null,
  rotation: number,
  readingWidth = false,
): PdfLayout {
  let width = availableWidth;
  let top = PAGE_MARGIN;
  const sheets: Sheet[] = [];
  for (let pageNumber = 1; pageNumber <= count; pageNumber++) {
    const size = sizes.get(pageNumber) ?? fallback;
    const sideways = rotation % 180 !== 0;
    const w = sideways ? size.height : size.width;
    const h = sideways ? size.width : size.height;
    // A full desktop width can make a single portrait page uncomfortably large.
    // Explicit fit-to-width and manual zoom still use the whole viewport.
    const fit = calculateFitWidthScale(availableWidth, w, 2 * PAGE_MARGIN);
    const scale = zoom ?? (readingWidth && h > w ? Math.min(fit, 1.6) : fit);
    const sheet = {
      pageNumber, top, left: 0, scale,
      width: Math.max(1, Math.floor(w * scale)),
      height: Math.max(1, Math.floor(h * scale)),
    };
    sheets.push(sheet);
    width = Math.max(width, sheet.width + 2 * PAGE_MARGIN);
    top += sheet.height + PAGE_GAP;
  }
  for (const sheet of sheets) sheet.left = Math.floor((width - sheet.width) / 2);
  return { sheets, width, height: top + PAGE_MARGIN - PAGE_GAP };
}

/** Gaps belong to their nearest page. Page numbers in the reader start at 1. */
export function pageAt(sheets: Sheet[], y: number) {
  let low = 0;
  let high = sheets.length - 1;
  while (low < high) {
    const index = (low + high) >>> 1;
    const sheet = sheets[index];
    if (y < sheet.top + sheet.height + PAGE_GAP / 2) high = index;
    else low = index + 1;
  }
  return low + 1;
}

/** Keep the canvas working set proportional to the viewport, including one neighbouring page. */
export function visiblePages(layout: PdfLayout, top: number, height: number) {
  const { sheets } = layout;
  const first = pageAt(sheets, top);
  const last = pageAt(sheets, top + height);
  const current = top <= 0 ? 1 : top + height >= layout.height - 1
    ? sheets.length : pageAt(sheets, top + height / 2);
  return { first: Math.max(1, first - 1), last: Math.min(sheets.length, last + 1), current };
}

export interface ScrollPoint { x: number; y: number }

/** Hold the same point in a page when the scale or earlier estimated sizes change. */
export function remapPosition(before: PdfLayout, after: PdfLayout, anchor: ScrollPoint): ScrollPoint {
  const index = pageAt(before.sheets, anchor.y) - 1;
  const from = before.sheets[index];
  const to = after.sheets[index];
  const offset = anchor.y - from.top;
  const y = offset < 0 ? offset : offset > from.height
    ? to.height + offset - from.height : offset * to.height / from.height;
  return { x: to.left + (anchor.x - from.left) * to.width / from.width, y: to.top + y };
}

export function canvasScale(width: number, height: number, pixelRatio: number) {
  // One high-resolution sheet uses at most ~32 MiB of RGBA backing store.
  return Math.min(Math.max(1, pixelRatio), 3, Math.sqrt(8_388_608 / (width * height)),
    8192 / Math.max(width, height));
}
