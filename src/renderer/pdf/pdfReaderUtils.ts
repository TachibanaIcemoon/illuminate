import type { PdfSelectionLookupAction } from "../../shared/literature/pdfEvents";
import type { Paper } from "../../shared/models";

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

const canonicalizeHealedDash = (value: string): string =>
  value.replace(/[\u2212\u2010\u2011\u2012\u2013]/gu, "-");

interface TextLocation {
  itemIndex: number;
  startOffset: number;
  endOffset: number;
}

interface NormalizedTextMap {
  text: string;
  locations: Array<TextLocation | null>;
}

export interface CompactHealedTextMap extends NormalizedTextMap {
  tightText: string;
  tightOrigChars: string[];
  tightLocations: TextLocation[];
  tightBoundaryBefore: boolean[];
  tightBoundaryAfter: boolean[];
  collapsedHyphenBefore: Set<number>;
  tightCollapsedHyphenBefore: Set<number>;
}

interface GraphemeSlice {
  segment: string;
  startOffset: number;
  endOffset: number;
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

const isInterItemSoftHyphenWrap = (leftText: string, rightText: string): boolean =>
  /\p{L}[-\u00ad\u2010]\s*$/u.test(leftText) && /^\s*[a-z]/u.test(rightText);

const shouldJoinFormulaOrCompoundItems = (
  leftText: string,
  rightText: string,
): boolean => {
  if (!leftText || !rightText || /\s$/u.test(leftText) || /^\s/u.test(rightText)) {
    return false;
  }
  // Compound hyphen followed by uppercase or digit (e.g. ["Au-", "Pd"], ["5-", "HMF"])
  if (/[-\u2010\u2013]$/u.test(leftText)) {
    return true;
  }
  // Chemical element/bracket/deuterated-d + subscript/superscript digits or ionic charge
  if (
    /(?:[A-Z][a-z]?|[)\]}]|-d)$/u.test(leftText) &&
    /^(?:\d+(?:\.\d+)?[+-−\u207a\u207b]?|[+-−\u207a\u207b]\d*|[₀-₉⁰-⁹⁺⁻₊₋]+)(?=$|[\s,.;:)!?\]\}\/]|[A-Z(-])/u.test(
      rightText,
    )
  ) {
    return true;
  }
  // Unit + negative exponent (e.g. ["cm", "-1"], ["mol", "−1"])
  if (
    /[A-Za-z]$/u.test(leftText) &&
    /^[-−\u207b]\d+(?=$|[\s,.;:)!?\]\}\/])/u.test(rightText)
  ) {
    return true;
  }
  // Subscript or isotope digits + next chemical element/group/charge/slash (e.g. ["H", "2", "O", "2"], ["13", "C NMR"], ["g-C", "3", "N", "4", "/ZnIn", "2", "S", "4"])
  if (
    /(?:^|[\s\/(\[{+-]|[A-Z][a-z]?)\d+(?:\.\d+)?$/u.test(leftText) &&
    /^(?:[A-Z][a-z]?|\/[A-Z][a-z]?|\(|\[|\{|[+-−\u207a\u207b])(?=$|[\s,.;:)!?\]\}\/\dA-Z+-−])/u.test(
      rightText,
    )
  ) {
    return true;
  }
  return false;
};

export const createCompactHealedTextMap = (
  textItems: readonly string[],
): CompactHealedTextMap => {
  const characters: string[] = [];
  const locations: Array<TextLocation | null> = [];
  const tightChars: string[] = [];
  const tightOrigChars: string[] = [];
  const tightLocations: TextLocation[] = [];
  const tightBoundaryBefore: boolean[] = [];
  const tightBoundaryAfter: boolean[] = [];
  const collapsedHyphenBefore = new Set<number>();
  const tightCollapsedHyphenBefore = new Set<number>();
  let pendingWhitespaceBoundary = true;

  const nonEmptyItems: Array<{ itemIndex: number; text: string; parts: GraphemeSlice[] }> =
    [];
  textItems.forEach((text, itemIndex) => {
    if (text.length === 0) {
      return;
    }
    const parts: GraphemeSlice[] = [];
    for (const part of graphemeSegmenter.segment(text)) {
      parts.push({
        segment: part.segment,
        startOffset: part.index,
        endOffset: part.index + part.segment.length,
      });
    }
    nonEmptyItems.push({ itemIndex, text, parts });
  });

  let lastEmittedLocation = null as TextLocation | null;

  const appendCharacter = (character: string, location: TextLocation | null) => {
    const normalizedNfkc = canonicalizeHealedDash(character.normalize("NFKC"));
    for (let index = 0; index < normalizedNfkc.length; index += 1) {
      const origChar = normalizedNfkc[index];
      const lowerChar = origChar.toLowerCase();
      if (/\s/u.test(lowerChar)) {
        pendingWhitespaceBoundary = true;
        if (characters.length === 0 || characters.at(-1) === " ") {
          continue;
        }
        characters.push(" ");
        locations.push(location);
      } else {
        characters.push(lowerChar);
        locations.push(location);
        if (location) {
          lastEmittedLocation = location;
          const tightIdx = tightChars.length;
          const prevLower = tightIdx > 0 ? tightChars[tightIdx - 1] : "";
          const prevOrig = tightIdx > 0 ? tightOrigChars[tightIdx - 1] : "";
          const isCaseTransition =
            /[a-z]/u.test(prevOrig) && /[A-Z]/u.test(origChar);
          const isNonAlphaNumBoundary =
            tightIdx > 0 &&
            (!/[a-z0-9]/u.test(prevLower) || !/[a-z0-9]/u.test(lowerChar));
          const hasBoundary =
            tightIdx === 0 ||
            pendingWhitespaceBoundary ||
            isNonAlphaNumBoundary ||
            isCaseTransition;

          if (tightIdx > 0 && hasBoundary) {
            tightBoundaryAfter[tightIdx - 1] = true;
          }
          tightChars.push(lowerChar);
          tightOrigChars.push(origChar);
          tightLocations.push(location);
          tightBoundaryBefore.push(hasBoundary);
          tightBoundaryAfter.push(false);
          pendingWhitespaceBoundary = false;
        }
      }
    }
  };

  let skipLeadingWhitespaceOnNext = false;

  for (let entryIdx = 0; entryIdx < nonEmptyItems.length; entryIdx += 1) {
    const current = nonEmptyItems[entryIdx];
    const next =
      entryIdx + 1 < nonEmptyItems.length ? nonEmptyItems[entryIdx + 1] : undefined;
    const collapseTrailingHyphen =
      next !== undefined && isInterItemSoftHyphenWrap(current.text, next.text);

    let trailingHyphenPartIdx = -1;
    if (collapseTrailingHyphen) {
      for (let p = current.parts.length - 1; p >= 0; p -= 1) {
        if (!/\s/u.test(current.parts[p].segment)) {
          trailingHyphenPartIdx = p;
          break;
        }
      }
    }

    const limit =
      trailingHyphenPartIdx >= 0 ? trailingHyphenPartIdx : current.parts.length;
    let skippingLeadingWs = skipLeadingWhitespaceOnNext;
    skipLeadingWhitespaceOnNext = false;

    for (let p = 0; p < limit; p += 1) {
      const part = current.parts[p];
      if (skippingLeadingWs) {
        if (/\s/u.test(part.segment)) {
          continue;
        }
        skippingLeadingWs = false;
      }

      // Collapse in-item soft hyphen (\u00ad)
      if (part.segment === "\u00ad") {
        if (lastEmittedLocation && lastEmittedLocation.itemIndex === current.itemIndex) {
          lastEmittedLocation.endOffset = Math.max(
            lastEmittedLocation.endOffset,
            part.endOffset,
          );
        }
        collapsedHyphenBefore.add(characters.length);
        tightCollapsedHyphenBefore.add(tightChars.length);
        let lookahead = p + 1;
        while (lookahead < limit && /\s/u.test(current.parts[lookahead].segment)) {
          lookahead += 1;
        }
        if (lookahead < limit && /^[a-z]/u.test(current.parts[lookahead].segment)) {
          p = lookahead - 1;
        }
        continue;
      }

      // Collapse in-item line-wrap hyphen (e.g. "photocata-\nlytic" or "photocata- lytic")
      if (
        (part.segment === "-" || part.segment === "\u2010") &&
        p > 0 &&
        /\p{L}/u.test(current.parts[p - 1].segment) &&
        p + 1 < limit &&
        /\s/u.test(current.parts[p + 1].segment)
      ) {
        let lookahead = p + 1;
        while (lookahead < limit && /\s/u.test(current.parts[lookahead].segment)) {
          lookahead += 1;
        }
        if (lookahead < limit && /^[a-z]/u.test(current.parts[lookahead].segment)) {
          if (
            lastEmittedLocation &&
            lastEmittedLocation.itemIndex === current.itemIndex
          ) {
            lastEmittedLocation.endOffset = Math.max(
              lastEmittedLocation.endOffset,
              part.endOffset,
            );
          }
          collapsedHyphenBefore.add(characters.length);
          tightCollapsedHyphenBefore.add(tightChars.length);
          p = lookahead - 1;
          continue;
        }
      }

      appendCharacter(part.segment, {
        itemIndex: current.itemIndex,
        startOffset: part.startOffset,
        endOffset: part.endOffset,
      });
    }

    if (collapseTrailingHyphen && trailingHyphenPartIdx >= 0) {
      if (lastEmittedLocation && lastEmittedLocation.itemIndex === current.itemIndex) {
        lastEmittedLocation.endOffset = Math.max(
          lastEmittedLocation.endOffset,
          current.parts[trailingHyphenPartIdx].endOffset,
        );
      }
      collapsedHyphenBefore.add(characters.length);
      tightCollapsedHyphenBefore.add(tightChars.length);
      skipLeadingWhitespaceOnNext = true;
    } else if (next !== undefined) {
      if (!shouldJoinFormulaOrCompoundItems(current.text, next.text)) {
        appendCharacter(" ", null);
      }
    }
  }

  while (characters.at(-1) === " ") {
    characters.pop();
    locations.pop();
  }
  if (tightBoundaryAfter.length > 0) {
    tightBoundaryAfter[tightBoundaryAfter.length - 1] = true;
  }

  return {
    text: characters.join(""),
    locations,
    tightText: tightChars.join(""),
    tightOrigChars,
    tightLocations,
    tightBoundaryBefore,
    tightBoundaryAfter,
    collapsedHyphenBefore,
    tightCollapsedHyphenBefore,
  };
};

interface HealedSubstringMatch {
  start: number;
  end: number;
}

const findInHealedText = (
  surface: string,
  collapsedHyphenBefore: ReadonlySet<number>,
  query: string,
  fromIndex: number,
): HealedSubstringMatch | null => {
  if (!query) {
    return null;
  }
  if (!query.includes("-") || collapsedHyphenBefore.size === 0) {
    const start = surface.indexOf(query, fromIndex);
    return start === -1 ? null : { start, end: start + query.length };
  }

  for (let start = Math.max(0, fromIndex); start < surface.length; start += 1) {
    let tIdx = start;
    let qIdx = 0;
    while (qIdx < query.length) {
      const qChar = query[qIdx];
      if (tIdx < surface.length && surface[tIdx] === qChar) {
        tIdx += 1;
        qIdx += 1;
      } else if (qChar === "-" && collapsedHyphenBefore.has(tIdx)) {
        qIdx += 1;
      } else {
        break;
      }
    }
    if (qIdx === query.length && tIdx > start) {
      return { start, end: tIdx };
    }
  }

  return null;
};

const mergeLocationsToSegments = (
  matchLocations: ReadonlyArray<TextLocation | null>,
  textItems: readonly string[],
  bridgeIntraItemWhitespace: boolean,
): PdfTextItemMatchSegment[] => {
  const segments: PdfTextItemMatchSegment[] = [];
  for (const location of matchLocations) {
    if (!location) {
      continue;
    }
    const previous = segments.at(-1);
    const canBridgeSameItem =
      previous !== undefined &&
      previous.itemIndex === location.itemIndex &&
      (location.startOffset <= previous.endOffset ||
        (bridgeIntraItemWhitespace &&
          /^[\s\u00ad]*$/u.test(
            textItems[location.itemIndex]?.slice(
              previous.endOffset,
              location.startOffset,
            ) ?? "",
          )));
    if (previous && canBridgeSameItem) {
      previous.endOffset = Math.max(previous.endOffset, location.endOffset);
    } else {
      segments.push({ ...location });
    }
  }
  return segments;
};

const doMatchSegmentsOverlap = (
  left: readonly PdfTextItemMatchSegment[],
  right: readonly PdfTextItemMatchSegment[],
): boolean => {
  for (const segA of left) {
    for (const segB of right) {
      if (
        segA.itemIndex === segB.itemIndex &&
        Math.max(segA.startOffset, segB.startOffset) <
          Math.min(segA.endOffset, segB.endOffset)
      ) {
        return true;
      }
    }
  }
  return false;
};

const isEligibleForTightTokenSearch = (
  rawQuery: string,
  tightQuery: string,
): boolean => {
  if (tightQuery.length >= 3) {
    return true;
  }
  if (tightQuery.length === 2) {
    return (
      /[₀-₉⁰-⁹⁺⁻₊₋]/u.test(rawQuery) ||
      /^[A-Za-z][\d+-]$/u.test(rawQuery.trim())
    );
  }
  return false;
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

    const segments = mergeLocationsToSegments(
      normalized.locations.slice(start, start + normalizedQuery.length),
      textItems,
      false,
    );
    if (segments.length > 0) {
      matches.push({ start, length: normalizedQuery.length, segments });
    }
    searchFrom = start + Math.max(1, normalizedQuery.length);
  }

  const healedQuery = canonicalizeHealedDash(normalizedQuery);
  const healed = createCompactHealedTextMap(textItems);
  let addedFallbackMatch = false;

  // Pass 2: Compact hyphen-healed & split-formula-healed text map
  let healedFrom = 0;
  while (healedFrom < healed.text.length) {
    const found = findInHealedText(
      healed.text,
      healed.collapsedHyphenBefore,
      healedQuery,
      healedFrom,
    );
    if (!found) {
      break;
    }

    const matchLen = found.end - found.start;
    const segments = mergeLocationsToSegments(
      healed.locations.slice(found.start, found.end),
      textItems,
      true,
    );
    if (
      segments.length > 0 &&
      !matches.some((existing) => doMatchSegmentsOverlap(existing.segments, segments))
    ) {
      matches.push({ start: found.start, length: matchLen, segments });
      addedFallbackMatch = true;
    }
    healedFrom = found.start + Math.max(1, matchLen);
  }

  // Pass 3: Space-insensitive tight-token index with token/formula boundary safety
  const tightQuery = healedQuery.replace(/\s+/gu, "");
  if (isEligibleForTightTokenSearch(query, tightQuery)) {
    const relaxWordBoundaries = tightQuery.length >= 12 && healedQuery.includes(" ");
    const requiresUppercaseTwoCharOrigin =
      tightQuery.length === 2 &&
      !/[₀-₉⁰-⁹⁺⁻₊₋]/u.test(query) &&
      !/^[A-Z]/u.test(query.trim());
    let tightFrom = 0;
    while (tightFrom < healed.tightText.length) {
      const found = findInHealedText(
        healed.tightText,
        healed.tightCollapsedHyphenBefore,
        tightQuery,
        tightFrom,
      );
      if (!found) {
        break;
      }
      const start = found.start;
      const matchLen = found.end - found.start;
      const endIdx = found.end - 1;
      const validOriginCase =
        !requiresUppercaseTwoCharOrigin ||
        /^[A-Z]$/u.test(healed.tightOrigChars[start] ?? "");
      const validStart =
        relaxWordBoundaries ||
        !/[a-z0-9]/u.test(tightQuery[0]) ||
        healed.tightBoundaryBefore[start];
      const validEnd =
        relaxWordBoundaries ||
        !/[a-z0-9]/u.test(tightQuery[tightQuery.length - 1]) ||
        healed.tightBoundaryAfter[endIdx];

      if (validOriginCase && validStart && validEnd) {
        const segments = mergeLocationsToSegments(
          healed.tightLocations.slice(start, found.end),
          textItems,
          true,
        );
        if (
          segments.length > 0 &&
          !matches.some((existing) => doMatchSegmentsOverlap(existing.segments, segments))
        ) {
          matches.push({ start, length: matchLen, segments });
          addedFallbackMatch = true;
        }
        tightFrom = start + Math.max(1, matchLen);
      } else {
        tightFrom = start + 1;
      }
    }
  }

  if (addedFallbackMatch && matches.length > 1) {
    matches.sort(
      (left, right) =>
        left.segments[0].itemIndex - right.segments[0].itemIndex ||
        left.segments[0].startOffset - right.segments[0].startOffset,
    );
  }

  return matches;
};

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
    const pageMatches: PdfSearchMatch[] = [];
    let searchFrom = 0;

    while (searchFrom <= normalizedPage.length - normalizedQuery.length) {
      const start = normalizedPage.indexOf(normalizedQuery, searchFrom);
      if (start === -1) {
        break;
      }

      pageMatches.push({
        pageNumber: pageIndex + 1,
        start,
        length: normalizedQuery.length,
      });
      searchFrom = start + Math.max(1, normalizedQuery.length);
    }

    const compactOriginal = pageText.normalize("NFKC").replace(/\s+/gu, " ").trim();
    const probeSurface =
      compactOriginal.length === normalizedPage.length
        ? compactOriginal
        : normalizedPage;
    if (probeSurface) {
      let addedHealedOnPage = false;
      for (const itemMatch of findPdfTextItemMatches([probeSurface], query)) {
        const seg = itemMatch.segments[0];
        if (!seg) {
          continue;
        }
        const start = seg.startOffset;
        const end = itemMatch.segments.at(-1)!.endOffset;
        const length = Math.max(1, end - start);
        const overlapsExisting = pageMatches.some(
          (existing) =>
            Math.max(existing.start, start) <
            Math.min(existing.start + existing.length, start + length),
        );
        if (!overlapsExisting) {
          pageMatches.push({
            pageNumber: pageIndex + 1,
            start,
            length,
          });
          addedHealedOnPage = true;
        }
      }
      if (addedHealedOnPage && pageMatches.length > 1) {
        pageMatches.sort((left, right) => left.start - right.start);
      }
    }

    matches.push(...pageMatches);
  });

  return matches;
};

const snapSliceStartToWord = (text: string, rawStart: number): string => {
  if (rawStart <= 0) {
    return text.trim();
  }
  const sliced = text.slice(rawStart);
  if (/\s/u.test(text[rawStart - 1]) || /\s/u.test(text[rawStart] ?? "")) {
    return sliced.trim();
  }
  const nextSpace = sliced.search(/\s/u);
  return nextSpace > 0 ? sliced.slice(nextSpace + 1).trim() : sliced.trim();
};

const snapSliceEndToWord = (text: string, maxLen: number): string => {
  if (text.length <= maxLen) {
    return text.trim();
  }
  const sliced = text.slice(0, maxLen);
  if (/\s/u.test(text[maxLen] ?? "") || /\s/u.test(text[maxLen - 1] ?? "")) {
    return sliced.trim();
  }
  const lastSpace = sliced.lastIndexOf(" ");
  return lastSpace >= 12 ? sliced.slice(0, lastSpace).trim() : sliced.trim();
};

export const findBestAnchorTextItemMatch = (
  textItems: readonly string[],
  anchorQuery: string,
): PdfTextItemMatch[] => {
  const cleaned = anchorQuery.replace(/\s+/gu, " ").trim();
  if (!cleaned) {
    return [];
  }

  const directMatches = findPdfTextItemMatches(textItems, cleaned);
  if (directMatches.length > 0) {
    return directMatches;
  }

  const candidates: string[] = [];
  const seen = new Set<string>([normalizePdfSearchText(cleaned)]);
  const pushCandidate = (rawCandidate: string) => {
    const trimmed = rawCandidate.replace(/\s+/gu, " ").trim();
    const norm = normalizePdfSearchText(trimmed);
    if (norm.length < 10 || seen.has(norm)) {
      return;
    }
    seen.add(norm);
    candidates.push(trimmed);
  };

  // 1) First 44 chars (whole-word-snapped preferred, then exact slice)
  if (cleaned.length > 20) {
    pushCandidate(snapSliceEndToWord(cleaned, 44));
    pushCandidate(cleaned.slice(0, 44));
  }

  // 2) Middle 40 chars (whole-word-snapped preferred, then exact slice)
  if (cleaned.length > 24) {
    const midStart = Math.max(0, Math.floor((cleaned.length - 40) / 2));
    const rawMid = cleaned.slice(midStart, midStart + 40);
    const snappedMidStart = snapSliceStartToWord(
      rawMid,
      rawMid.startsWith(" ") || (midStart > 0 && !/\s/u.test(cleaned[midStart - 1]))
        ? 1
        : 0,
    );
    pushCandidate(
      snapSliceEndToWord(
        snappedMidStart,
        snappedMidStart.length -
          (midStart + 40 < cleaned.length &&
          !/\s/u.test(cleaned[midStart + 40] ?? "") &&
          !/\s/u.test(rawMid.at(-1) ?? "")
            ? 1
            : 0),
      ),
    );
    pushCandidate(rawMid);
  }

  // 3) Last 44 chars (whole-word-snapped preferred, then exact slice)
  if (cleaned.length > 20) {
    const tailStart = Math.max(0, cleaned.length - 44);
    pushCandidate(snapSliceStartToWord(cleaned, tailStart));
    pushCandidate(cleaned.slice(tailStart));
  }

  // 4) 26-char sliding word clauses
  const words = cleaned.split(" ").filter(Boolean);
  for (let startWord = 0; startWord < words.length; startWord += 1) {
    let clause = "";
    let wordCount = 0;
    for (let endWord = startWord; endWord < words.length; endWord += 1) {
      clause = clause ? `${clause} ${words[endWord]}` : words[endWord];
      wordCount += 1;
      if (clause.length >= 26 && wordCount >= 2) {
        pushCandidate(clause);
        break;
      }
    }
  }
  if (words.length < 3 && cleaned.length > 26) {
    for (let offset = 0; offset + 20 <= cleaned.length; offset += 10) {
      pushCandidate(cleaned.slice(offset, offset + 26));
    }
  }

  // 5) Longest 4+ word contiguous clause without chemical/math symbols
  const plainClauses: string[] = [];
  let currentRun: string[] = [];
  for (const word of words) {
    const strippedPunct = word.replace(/^[,.;:()"']+|[,.!?;:()"']+$/gu, "");
    if (strippedPunct && /^[A-Za-z]+(?:-[A-Za-z]+)*$/u.test(strippedPunct)) {
      currentRun.push(strippedPunct);
    } else {
      if (currentRun.length >= 4) {
        plainClauses.push(currentRun.join(" "));
      }
      currentRun = [];
    }
  }
  if (currentRun.length >= 4) {
    plainClauses.push(currentRun.join(" "));
  }
  plainClauses.sort((left, right) => right.length - left.length);
  for (const plainClause of plainClauses) {
    pushCandidate(plainClause);
  }

  for (const candidate of candidates) {
    const matched = findPdfTextItemMatches(textItems, candidate);
    if (matched.length > 0) {
      return matched;
    }
  }

  return [];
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

export interface PdfIndexedPageText {
  readonly pageNumber: number;
  readonly text: string;
}

export interface PdfDetectedAcademicSection {
  id: string;
  title: string;
  pageNumber: number;
}

export interface PdfSearchMatchSnippet {
  pageNumber: number;
  matchIndexOnPage: number;
  snippet: string;
}

export interface PdfPageCitationMatch {
  start: number;
  end: number;
  raw: string;
  pageNumber: number;
}

interface CanonicalSectionRule {
  readonly id: string;
  readonly title: string;
  readonly pattern: RegExp;
}

const CANONICAL_SECTION_RULES: readonly CanonicalSectionRule[] = [
  { id: "abstract", title: "Abstract", pattern: /^abstract$/i },
  { id: "abstract", title: "摘要", pattern: /^(?:摘要|内容提要)$/u },
  { id: "introduction", title: "Introduction", pattern: /^introduction$/i },
  { id: "introduction", title: "引言", pattern: /^(?:引言|前言|绪论)$/u },
  {
    id: "background",
    title: "Background",
    pattern: /^(?:background|theoretical\s+background|literature\s+review)$/i,
  },
  { id: "background", title: "背景", pattern: /^(?:背景|研究背景)$/u },
  {
    id: "materials-and-methods",
    title: "Materials and Methods",
    pattern: /^materials?\s+(?:and|&)\s+methods?$/i,
  },
  {
    id: "materials-and-methods",
    title: "材料与方法",
    pattern: /^材料[与和]方法$/u,
  },
  {
    id: "experimental",
    title: "Experimental",
    pattern: /^experimental(?:\s+(?:section|procedures?|details|methods?))?$/i,
  },
  {
    id: "experimental",
    title: "实验部分",
    pattern: /^(?:实验部分|实验|实验方法)$/u,
  },
  {
    id: "methods",
    title: "Methods",
    pattern: /^(?:methods?|methodology|computational\s+methods?)$/i,
  },
  {
    id: "methods",
    title: "方法",
    pattern: /^(?:方法|研究方法|计算方法)$/u,
  },
  {
    id: "results-and-discussion",
    title: "Results and Discussion",
    pattern: /^results?\s+(?:and|&)\s+discussions?$/i,
  },
  {
    id: "results-and-discussion",
    title: "结果与讨论",
    pattern: /^结果[与和]讨论$/u,
  },
  { id: "results", title: "Results", pattern: /^results?$/i },
  { id: "results", title: "结果", pattern: /^(?:结果|实验结果)$/u },
  { id: "discussion", title: "Discussion", pattern: /^discussions?$/i },
  { id: "discussion", title: "讨论", pattern: /^讨论$/u },
  {
    id: "conclusion",
    title: "Conclusions",
    pattern: /^conclusions(?:\s+(?:and|&)\s+(?:outlook|perspectives?))?$/i,
  },
  {
    id: "conclusion",
    title: "Conclusion",
    pattern: /^conclusion(?:\s+(?:and|&)\s+(?:outlook|perspectives?))?$/i,
  },
  {
    id: "conclusion",
    title: "结论",
    pattern: /^(?:结论|结论与展望|小结)$/u,
  },
  {
    id: "supporting-information",
    title: "Supporting Information",
    pattern:
      /^(?:supporting\s+information|supplementary\s+(?:information|materials?|data)|associated\s+content)$/i,
  },
  {
    id: "supporting-information",
    title: "支持信息",
    pattern: /^(?:支持信息|补充材料|支撑信息)$/u,
  },
  {
    id: "acknowledgments",
    title: "Acknowledgments",
    pattern: /^acknowledg(?:e)?ments?$/i,
  },
  { id: "acknowledgments", title: "致谢", pattern: /^致谢$/u },
  {
    id: "references",
    title: "References",
    pattern: /^(?:references?(?:\s+and\s+notes)?|bibliography|literature\s+cited)$/i,
  },
  { id: "references", title: "参考文献", pattern: /^参考文献$/u },
];

const INLINE_ZH_ABSTRACT_PREFIX = /^(?:【\s*摘\s*要\s*】|摘\s*要\s*[：:—\-])\s*\S/u;
const INLINE_EN_ABSTRACT_PREFIX = /^abstract\s*[:.—\-–]\s*\S/i;

const LEADING_SECTION_NUMBER_PATTERN =
  /^(?:[Ss][Ee][Cc][Tt][Ii][Oo][Nn]\s+\d+(?:\.\d+)?[:.\s]+|(?:[IVXivx]{1,5}\.|[IVX]{1,5})\s+|\d+(?:\.\d+)*\.?\s+|[一二三四五六七八九十]+[、.．\s]\s*|[（(][一二三四五六七八九十\d]+[)）]\s*|第[一二三四五六七八九十\d]+[章节部分]\s*)/u;

const collapseHanSpacing = (value: string): string =>
  value.replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, "$1");

const matchCanonicalSectionLine = (
  rawLine: string,
): { id: string; title: string } | null => {
  const trimmed = rawLine.normalize("NFKC").trim();
  if (!trimmed) {
    return null;
  }

  if (INLINE_ZH_ABSTRACT_PREFIX.test(trimmed)) {
    return { id: "abstract", title: "摘要" };
  }
  if (INLINE_EN_ABSTRACT_PREFIX.test(trimmed)) {
    return { id: "abstract", title: "Abstract" };
  }

  if (trimmed.length > 84 || /[.?!;,。？！；，]$/u.test(trimmed)) {
    return null;
  }

  const withoutPrefix = trimmed
    .replace(LEADING_SECTION_NUMBER_PATTERN, "")
    .replace(/\s*[:：]\s*$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!withoutPrefix) {
    return null;
  }

  const candidate = collapseHanSpacing(withoutPrefix);
  for (const rule of CANONICAL_SECTION_RULES) {
    if (rule.pattern.test(candidate)) {
      return { id: rule.id, title: rule.title };
    }
  }

  return null;
};

export const detectAcademicSectionsFromPages = (
  pagesText: ReadonlyArray<{ pageNumber: number; text: string }>,
): Array<{ id: string; title: string; pageNumber: number }> => {
  const detected: PdfDetectedAcademicSection[] = [];
  const seenIds = new Set<string>();

  for (const page of pagesText) {
    if (!Number.isFinite(page.pageNumber) || page.pageNumber < 1 || !page.text) {
      continue;
    }
    const safePageNumber = Math.trunc(page.pageNumber);
    const lines = page.text.split(/\r?\n+/u);
    for (const line of lines) {
      const matched = matchCanonicalSectionLine(line);
      if (matched && !seenIds.has(matched.id)) {
        seenIds.add(matched.id);
        detected.push({
          id: matched.id,
          title: matched.title,
          pageNumber: safePageNumber,
        });
      }
    }
  }

  return detected;
};

const SNIPPET_CONTEXT_RADIUS = 42;

export const buildSearchMatchSnippets = (
  pagesText: ReadonlyArray<{ pageNumber: number; text: string }>,
  query: string,
  maxSnippets = 50,
): Array<{ pageNumber: number; matchIndexOnPage: number; snippet: string }> => {
  const normalizedQuery = normalizePdfSearchText(query);
  const safeMax = Math.trunc(asFiniteNumber(maxSnippets, 50));
  if (!normalizedQuery || safeMax <= 0) {
    return [];
  }

  const snippets: PdfSearchMatchSnippet[] = [];

  for (const page of pagesText) {
    if (snippets.length >= safeMax) {
      break;
    }
    if (!Number.isFinite(page.pageNumber) || page.pageNumber < 1 || !page.text) {
      continue;
    }

    const safePageNumber = Math.trunc(page.pageNumber);
    const compactDisplay = page.text.normalize("NFKC").replace(/\s+/gu, " ").trim();
    if (!compactDisplay) {
      continue;
    }

    const displayMatches = findPdfTextItemMatches([compactDisplay], query);
    let matchIndexOnPage = 0;
    for (const itemMatch of displayMatches) {
      if (snippets.length >= safeMax) {
        break;
      }
      const firstSeg = itemMatch.segments[0];
      const lastSeg = itemMatch.segments.at(-1);
      if (!firstSeg || !lastSeg) {
        continue;
      }
      const displayStart = firstSeg.startOffset;
      const displayEnd = lastSeg.endOffset;
      const sliceStart = Math.max(0, displayStart - SNIPPET_CONTEXT_RADIUS);
      const sliceEnd = Math.min(
        compactDisplay.length,
        displayEnd + SNIPPET_CONTEXT_RADIUS,
      );
      const prefix = sliceStart > 0 ? "…" : "";
      const suffix = sliceEnd < compactDisplay.length ? "…" : "";

      snippets.push({
        pageNumber: safePageNumber,
        matchIndexOnPage,
        snippet: `${prefix}${compactDisplay.slice(sliceStart, sliceEnd).trim()}${suffix}`,
      });

      matchIndexOnPage += 1;
    }
  }

  return snippets;
};

const BRACKETED_PAGE_CITATION_GROUP =
  /(\[\s*(?:pp?\.\s*\d+(?:\s*[-–—~～]\s*\d+)?(?:\s*[,;，；]\s*(?:pp?\.\s*)?\d+(?:\s*[-–—~～]\s*\d+)?)*)\s*\]|\(\s*(?:pp?\.\s*\d+(?:\s*[-–—~～]\s*\d+)?(?:\s*[,;，；]\s*(?:pp?\.\s*)?\d+(?:\s*[-–—~～]\s*\d+)?)*)\s*\)|（\s*(?:pp?\.\s*\d+(?:\s*[-–—~～]\s*\d+)?(?:\s*[,;，；]\s*(?:pp?\.\s*)?\d+(?:\s*[-–—~～]\s*\d+)?)*)\s*）)/giu;

const INDIVIDUAL_PAGE_SPEC = /(?:pp?\.\s*)?(\d+)(?:\s*[-–—~～]\s*(\d+))?/giu;

export const parsePageCitationsInText = (
  text: string,
): Array<{ start: number; end: number; raw: string; pageNumber: number }> => {
  if (!text) {
    return [];
  }

  const results: PdfPageCitationMatch[] = [];
  BRACKETED_PAGE_CITATION_GROUP.lastIndex = 0;
  let groupMatch: RegExpExecArray | null;

  while ((groupMatch = BRACKETED_PAGE_CITATION_GROUP.exec(text)) !== null) {
    const groupRaw = groupMatch[0];
    const groupStart = groupMatch.index;
    const groupEnd = groupStart + groupRaw.length;

    // Skip Markdown links such as `[p.2](https://example.com)`.
    if (groupRaw.startsWith("[") && /^\(https?:\/\//i.test(text.slice(groupEnd))) {
      continue;
    }

    const innerText = groupRaw.slice(1, -1);
    const innerOffset = groupStart + 1;
    const specs: Array<{ start: number; end: number; pageNumber: number }> = [];

    INDIVIDUAL_PAGE_SPEC.lastIndex = 0;
    let specMatch: RegExpExecArray | null;
    while ((specMatch = INDIVIDUAL_PAGE_SPEC.exec(innerText)) !== null) {
      const parsedPage = Number.parseInt(specMatch[1], 10);
      if (!Number.isSafeInteger(parsedPage) || parsedPage < 1) {
        specs.length = 0;
        break;
      }
      specs.push({
        start: innerOffset + specMatch.index,
        end: innerOffset + specMatch.index + specMatch[0].length,
        pageNumber: parsedPage,
      });
    }

    if (specs.length === 0) {
      continue;
    }

    if (specs.length === 1) {
      results.push({
        start: groupStart,
        end: groupEnd,
        raw: groupRaw,
        pageNumber: specs[0].pageNumber,
      });
    } else {
      specs.forEach((spec, index) => {
        const start = index === 0 ? groupStart : spec.start;
        const end = index === specs.length - 1 ? groupEnd : spec.end;
        results.push({
          start,
          end,
          raw: text.slice(start, end),
          pageNumber: spec.pageNumber,
        });
      });
    }
  }

  return results;
};

export interface QueuedPdfSelectionAction {
  readonly id: number;
  readonly createdAt: number;
  readonly paperId: string;
  readonly pageNumber: number;
  readonly text: string;
  readonly action: PdfSelectionLookupAction;
}

let nextQueuedActionId = 1;
let pendingSelectionAction: QueuedPdfSelectionAction | null = null;
const PENDING_ACTION_TTL_MS = 4_000;

export const enqueuePendingPdfSelectionAction = (
  detail: Omit<QueuedPdfSelectionAction, "id" | "createdAt">,
): number => {
  const id = nextQueuedActionId;
  nextQueuedActionId += 1;
  pendingSelectionAction = {
    ...detail,
    id,
    createdAt: Date.now(),
  };
  return id;
};

export const consumePendingPdfSelectionAction = (
  paperId: string | undefined,
): QueuedPdfSelectionAction | null => {
  if (!paperId || !pendingSelectionAction) {
    return null;
  }
  if (Date.now() - pendingSelectionAction.createdAt > PENDING_ACTION_TTL_MS) {
    pendingSelectionAction = null;
    return null;
  }
  if (pendingSelectionAction.paperId !== paperId) {
    return null;
  }
  const consumed = pendingSelectionAction;
  pendingSelectionAction = null;
  return consumed;
};

export const SAME_PAPER_SPLIT_ID = "__same_paper__" as const;
export const ILLUMINATE_PDF_TOGGLE_SPLIT_EVENT =
  "illuminate:pdf-toggle-split" as const;

export interface PdfToggleSplitDetail {
  readonly open?: boolean;
  readonly targetPaperId?: string;
}

export type SplitCompanionCategory =
  | "associated-si"
  | "associated-main"
  | "same-paper"
  | "library";

export interface SplitCompanionChoice {
  readonly id: string;
  readonly label: string;
  readonly category: SplitCompanionCategory;
  readonly paper: Paper;
  readonly isPreferred: boolean;
}

const normalizeComparableDoi = (doi: string | undefined): string =>
  (doi ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .trim();

const normalizeOptionalId = (value: string | undefined): string =>
  (value ?? "").trim();

const formatPaperDisplayTitle = (paper: Paper): string =>
  (paper.title || paper.filename || paper.id).trim();

const prioritizePreferredInTier = (
  items: readonly SplitCompanionChoice[],
  preferredId: string | undefined,
): SplitCompanionChoice[] => {
  if (!preferredId) {
    return [...items];
  }
  const preferred: SplitCompanionChoice[] = [];
  const rest: SplitCompanionChoice[] = [];
  for (const item of items) {
    if (item.id === preferredId) {
      preferred.push(item);
    } else {
      rest.push(item);
    }
  }
  return [...preferred, ...rest];
};

/**
 * Resolves ordered companion choices for the right-hand pane of `PdfReader` split view:
 * 1. Associated SI PDFs (`supplement` role or linked by `parentPaperId` / `literatureRecordId` / shared `doi`)
 * 2. Associated Main PDF (when `currentPaper.attachmentRole === "supplement"`)
 * 3. `"__same_paper__"` (`同篇对照：当前论文独立翻页视图`)
 * 4. Remaining local library PDFs in `companionPapers`.
 */
export const resolveSplitCompanionChoices = (
  currentPaper: Paper,
  companionPapers: readonly Paper[],
  preferredId?: string,
): SplitCompanionChoice[] => {
  const currentId = currentPaper.id;
  const currentParentId = normalizeOptionalId(currentPaper.parentPaperId);
  const currentFamilyRootId = currentParentId || currentId;
  const currentLitRecordId = normalizeOptionalId(currentPaper.literatureRecordId);
  const currentDoi = normalizeComparableDoi(currentPaper.doi);
  const isCurrentSupplement = currentPaper.attachmentRole === "supplement";

  const linkedSiChoices: SplitCompanionChoice[] = [];
  const unlinkedSiChoices: SplitCompanionChoice[] = [];
  const associatedMainChoices: SplitCompanionChoice[] = [];
  const libraryChoices: SplitCompanionChoice[] = [];
  const seenIds = new Set<string>([currentId]);

  for (const candidate of companionPapers) {
    if (!candidate?.id || seenIds.has(candidate.id)) {
      continue;
    }
    seenIds.add(candidate.id);

    const candParentId = normalizeOptionalId(candidate.parentPaperId);
    const candLitRecordId = normalizeOptionalId(candidate.literatureRecordId);
    const candDoi = normalizeComparableDoi(candidate.doi);

    const sameParentFamily =
      (Boolean(candParentId) && candParentId === currentFamilyRootId) ||
      (Boolean(currentParentId) && candidate.id === currentParentId);
    const sameLitRecord =
      Boolean(currentLitRecordId) &&
      Boolean(candLitRecordId) &&
      currentLitRecordId === candLitRecordId;
    const sameDoi =
      Boolean(currentDoi) && Boolean(candDoi) && currentDoi === candDoi;
    const isExplicitlyLinked = sameParentFamily || sameLitRecord || sameDoi;

    const hasConflictingParent =
      Boolean(candParentId) && candParentId !== currentFamilyRootId;
    const hasConflictingLitRecord =
      Boolean(currentLitRecordId) &&
      Boolean(candLitRecordId) &&
      currentLitRecordId !== candLitRecordId;
    const hasConflictingDoi =
      Boolean(currentDoi) && Boolean(candDoi) && currentDoi !== candDoi;
    const hasConflict =
      hasConflictingParent || hasConflictingLitRecord || hasConflictingDoi;

    const title = formatPaperDisplayTitle(candidate);
    const isPreferred = Boolean(preferredId && candidate.id === preferredId);

    if (
      isCurrentSupplement &&
      isExplicitlyLinked &&
      candidate.attachmentRole !== "supplement" &&
      (candidate.id === currentParentId || !candParentId)
    ) {
      associatedMainChoices.push({
        id: candidate.id,
        label: `关联正文：${title}`,
        category: "associated-main",
        paper: candidate,
        isPreferred,
      });
    } else if (isExplicitlyLinked) {
      linkedSiChoices.push({
        id: candidate.id,
        label: `补充材料 (SI)：${title}`,
        category: "associated-si",
        paper: candidate,
        isPreferred,
      });
    } else if (candidate.attachmentRole === "supplement" && !hasConflict) {
      unlinkedSiChoices.push({
        id: candidate.id,
        label: `补充材料 (SI)：${title}`,
        category: "associated-si",
        paper: candidate,
        isPreferred,
      });
    } else {
      libraryChoices.push({
        id: candidate.id,
        label: `资料库：${title}`,
        category: "library",
        paper: candidate,
        isPreferred,
      });
    }
  }

  const samePaperChoice: SplitCompanionChoice = {
    id: SAME_PAPER_SPLIT_ID,
    label: "同篇对照：当前论文独立翻页视图",
    category: "same-paper",
    paper: currentPaper,
    isPreferred: preferredId === SAME_PAPER_SPLIT_ID,
  };

  return [
    ...prioritizePreferredInTier(
      [...linkedSiChoices, ...unlinkedSiChoices],
      preferredId,
    ),
    ...prioritizePreferredInTier(associatedMainChoices, preferredId),
    samePaperChoice,
    ...prioritizePreferredInTier(libraryChoices, preferredId),
  ];
};

export const resolveInitialSplitTargetId = (
  choices: readonly SplitCompanionChoice[],
  preferredId?: string,
): string => {
  if (preferredId && choices.some((choice) => choice.id === preferredId)) {
    return preferredId;
  }
  const associated = choices.find(
    (choice) =>
      choice.category === "associated-si" ||
      choice.category === "associated-main",
  );
  if (associated) {
    return associated.id;
  }
  return SAME_PAPER_SPLIT_ID;
};
