export const MIN_PDF_ZOOM = 0.4;
export const MAX_PDF_ZOOM = 3;
export const PDF_ZOOM_STEP = 0.15;

export interface PdfSearchMatch {
  pageNumber: number;
  start: number;
  length: number;
}

export interface PdfTextItemMatchSegment {
  itemIndex: number;
  startOffset: number;
  endOffset: number;
}

export interface PdfTextItemMatch {
  start: number;
  length: number;
  segments: PdfTextItemMatchSegment[];
}

export interface PdfRectangle {
  left: number;
  bottom: number;
  right: number;
  top: number;
}

export interface PdfClientRectangle {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PdfViewportPointConverter {
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): number[];
}

export interface PdfViewportDisplayConverter {
  convertToViewportPoint(x: number, y: number): number[];
}

const asFiniteNumber = (value: number, fallback: number): number =>
  Number.isFinite(value) ? value : fallback;

export const clampPageNumber = (pageNumber: number, pageCount: number): number => {
  const safeCount = Math.max(1, Math.trunc(asFiniteNumber(pageCount, 1)));
  const safePage = Math.trunc(asFiniteNumber(pageNumber, 1));
  return Math.min(safeCount, Math.max(1, safePage));
};

const limitPdfZoom = (zoom: number): number =>
  Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, asFiniteNumber(zoom, 1)));

export const clampPdfZoom = (zoom: number): number =>
  Math.round(limitPdfZoom(zoom) * 100) / 100;

export const stepPdfZoom = (zoom: number, direction: -1 | 1): number =>
  clampPdfZoom(zoom + direction * PDF_ZOOM_STEP);

export const normalizeRotation = (degrees: number): number => {
  const safeDegrees = Math.trunc(asFiniteNumber(degrees, 0));
  return ((safeDegrees % 360) + 360) % 360;
};

export const calculateFitWidthScale = (
  containerWidth: number,
  pageWidth: number,
  horizontalPadding = 40,
): number => {
  if (containerWidth <= 0 || pageWidth <= 0) {
    return 1;
  }

  const availableWidth = Math.max(1, containerWidth - Math.max(0, horizontalPadding));
  // Only round the displayed percentage. A rounded-up scale can add a horizontal scrollbar.
  return limitPdfZoom(availableWidth / pageWidth);
};

const roundPdfCoordinate = (coordinate: number): number =>
  Math.round(coordinate * 1_000) / 1_000;

/**
 * Converts browser selection rectangles to PDF user-space rectangles. Client
 * coordinates are CSS pixels; canvas backing-store pixels must not be used.
 */
export const convertClientRectsToPdfRects = (
  clientRects: readonly PdfClientRectangle[],
  pageSurface: PdfClientRectangle,
  viewport: PdfViewportPointConverter,
): PdfRectangle[] => {
  const surfaceWidth = pageSurface.right - pageSurface.left;
  const surfaceHeight = pageSurface.bottom - pageSurface.top;
  if (
    surfaceWidth <= 0 ||
    surfaceHeight <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return [];
  }

  // The rendered surface is rounded to CSS pixels. Correct the sub-pixel
  // difference before asking PDF.js to undo zoom and page rotation.
  const scaleX = viewport.width / surfaceWidth;
  const scaleY = viewport.height / surfaceHeight;
  const results: PdfRectangle[] = [];
  const seen = new Set<string>();

  for (const rectangle of clientRects) {
    const clippedLeft = Math.max(pageSurface.left, rectangle.left);
    const clippedTop = Math.max(pageSurface.top, rectangle.top);
    const clippedRight = Math.min(pageSurface.right, rectangle.right);
    const clippedBottom = Math.min(pageSurface.bottom, rectangle.bottom);
    if (clippedRight - clippedLeft <= 0.25 || clippedBottom - clippedTop <= 0.25) {
      continue;
    }

    const left = (clippedLeft - pageSurface.left) * scaleX;
    const top = (clippedTop - pageSurface.top) * scaleY;
    const right = (clippedRight - pageSurface.left) * scaleX;
    const bottom = (clippedBottom - pageSurface.top) * scaleY;
    const points = [
      viewport.convertToPdfPoint(left, top),
      viewport.convertToPdfPoint(right, top),
      viewport.convertToPdfPoint(left, bottom),
      viewport.convertToPdfPoint(right, bottom),
    ];
    const xCoordinates = points.map(([x]) => x);
    const yCoordinates = points.map(([, y]) => y);
    const pdfRectangle = {
      left: roundPdfCoordinate(Math.min(...xCoordinates)),
      bottom: roundPdfCoordinate(Math.min(...yCoordinates)),
      right: roundPdfCoordinate(Math.max(...xCoordinates)),
      top: roundPdfCoordinate(Math.max(...yCoordinates)),
    };
    if (
      pdfRectangle.right - pdfRectangle.left <= 0.01 ||
      pdfRectangle.top - pdfRectangle.bottom <= 0.01
    ) {
      continue;
    }

    const key = `${pdfRectangle.left}:${pdfRectangle.bottom}:${pdfRectangle.right}:${pdfRectangle.top}`;
    if (!seen.has(key)) {
      seen.add(key);
      results.push(pdfRectangle);
    }
  }

  return results;
};

/** Converts PDF highlight QuadPoints into rectangles in the rendered viewport. */
export const convertPdfQuadPointsToViewportRects = (
  quadPoints: ArrayLike<number>,
  viewport: PdfViewportDisplayConverter,
): Array<{ left: number; top: number; width: number; height: number }> => {
  const rectangles: Array<{ left: number; top: number; width: number; height: number }> = [];
  for (let offset = 0; offset + 7 < quadPoints.length; offset += 8) {
    const points: number[][] = [];
    for (let pointOffset = 0; pointOffset < 8; pointOffset += 2) {
      const x = Number(quadPoints[offset + pointOffset]);
      const y = Number(quadPoints[offset + pointOffset + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        points.length = 0;
        break;
      }
      points.push(viewport.convertToViewportPoint(x, y));
    }
    if (points.length !== 4) {
      continue;
    }

    const xCoordinates = points.map(([x]) => x);
    const yCoordinates = points.map(([, y]) => y);
    const left = Math.min(...xCoordinates);
    const top = Math.min(...yCoordinates);
    const right = Math.max(...xCoordinates);
    const bottom = Math.max(...yCoordinates);
    if (right - left > 0.01 && bottom - top > 0.01) {
      rectangles.push({ left, top, width: right - left, height: bottom - top });
    }
  }
  return rectangles;
};

export const normalizePdfSearchText = (value: string): string =>
  value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

export const findPdfTextMatches = (
  pageTexts: readonly string[],
  query: string,
): PdfSearchMatch[] => {
  const normalizedQuery = normalizePdfSearchText(query);
  if (!normalizedQuery) {
    return [];
  }

  const matches: PdfSearchMatch[] = [];

  pageTexts.forEach((pageText, pageIndex) => {
    const normalizedPage = normalizePdfSearchText(pageText);
    let searchFrom = 0;

    while (searchFrom <= normalizedPage.length - normalizedQuery.length) {
      const start = normalizedPage.indexOf(normalizedQuery, searchFrom);
      if (start === -1) {
        break;
      }

      matches.push({
        pageNumber: pageIndex + 1,
        start,
        length: normalizedQuery.length,
      });
      searchFrom = start + Math.max(1, normalizedQuery.length);
    }
  });

  return matches;
};

interface TextLocation {
  itemIndex: number;
  startOffset: number;
  endOffset: number;
}

interface NormalizedTextMap {
  text: string;
  locations: Array<TextLocation | null>;
}

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

const createNormalizedTextMap = (textItems: readonly string[]): NormalizedTextMap => {
  const characters: string[] = [];
  const locations: Array<TextLocation | null> = [];

  const appendCharacter = (character: string, location: TextLocation | null) => {
    const normalized = character.normalize("NFKC").toLowerCase();
    for (let index = 0; index < normalized.length; index += 1) {
      const normalizedCharacter = normalized[index];
      if (/\s/u.test(normalizedCharacter)) {
        if (characters.length === 0 || characters.at(-1) === " ") {
          continue;
        }
        characters.push(" ");
        locations.push(location);
      } else {
        characters.push(normalizedCharacter);
        locations.push(location);
      }
    }
  };

  textItems.forEach((text, itemIndex) => {
    for (const part of graphemeSegmenter.segment(text)) {
      appendCharacter(part.segment, {
        itemIndex,
        startOffset: part.index,
        endOffset: part.index + part.segment.length,
      });
    }

    if (itemIndex < textItems.length - 1) {
      appendCharacter(" ", null);
    }
  });

  while (characters.at(-1) === " ") {
    characters.pop();
    locations.pop();
  }

  return { text: characters.join(""), locations };
};

export const findPdfTextItemMatches = (
  textItems: readonly string[],
  query: string,
): PdfTextItemMatch[] => {
  const normalizedQuery = normalizePdfSearchText(query);
  if (!normalizedQuery) {
    return [];
  }

  const normalized = createNormalizedTextMap(textItems);
  const matches: PdfTextItemMatch[] = [];
  let searchFrom = 0;

  while (searchFrom <= normalized.text.length - normalizedQuery.length) {
    const start = normalized.text.indexOf(normalizedQuery, searchFrom);
    if (start === -1) {
      break;
    }

    const segments: PdfTextItemMatchSegment[] = [];
    const matchLocations = normalized.locations.slice(start, start + normalizedQuery.length);
    for (const location of matchLocations) {
      if (!location) {
        continue;
      }
      const previous = segments.at(-1);
      if (
        previous &&
        previous.itemIndex === location.itemIndex &&
        location.startOffset <= previous.endOffset
      ) {
        previous.endOffset = Math.max(previous.endOffset, location.endOffset);
      } else {
        segments.push({ ...location });
      }
    }

    if (segments.length > 0) {
      matches.push({ start, length: normalizedQuery.length, segments });
    }
    searchFrom = start + Math.max(1, normalizedQuery.length);
  }

  return matches;
};

export const normalizeBookmarkPageIndexes = (
  bookmarks: readonly number[],
  pageCount: number,
): number[] => {
  const safePageCount = Math.max(0, Math.trunc(asFiniteNumber(pageCount, 0)));
  return [
    ...new Set(
      bookmarks
        .filter(Number.isFinite)
        .map((pageIndex) => Math.trunc(pageIndex))
        .filter((pageIndex) => pageIndex >= 0 && pageIndex < safePageCount),
    ),
  ].sort((left, right) => left - right);
};

export const toggleBookmarkPageIndex = (
  bookmarks: readonly number[],
  pageIndex: number,
  pageCount: number,
): number[] => {
  const safePageCount = Math.max(0, Math.trunc(asFiniteNumber(pageCount, 0)));
  const normalized = normalizeBookmarkPageIndexes(bookmarks, safePageCount);
  const safePageIndex = Math.trunc(asFiniteNumber(pageIndex, -1));
  if (safePageIndex < 0 || safePageIndex >= safePageCount) {
    return normalized;
  }
  return normalized.includes(safePageIndex)
    ? normalized.filter((bookmark) => bookmark !== safePageIndex)
    : [...normalized, safePageIndex].sort((left, right) => left - right);
};

export const stepSearchMatchIndex = (
  currentIndex: number,
  direction: -1 | 1,
  matchCount: number,
): number => {
  const safeCount = Math.max(0, Math.trunc(asFiniteNumber(matchCount, 0)));
  if (safeCount === 0) {
    return -1;
  }

  if (currentIndex < 0 || currentIndex >= safeCount) {
    return direction === 1 ? 0 : safeCount - 1;
  }

  return (currentIndex + direction + safeCount) % safeCount;
};
