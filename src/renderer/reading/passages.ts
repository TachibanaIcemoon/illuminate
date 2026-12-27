import {
  findPdfTextItemMatches,
  type PdfSearchMatch,
  type PdfTextItemMatch,
  type PdfTextItemMatchSegment,
} from "../pdf/pdfReaderUtils";

export interface Passage extends PdfSearchMatch {
  quote: string;
}

export interface LocatedPassage extends Passage {
  matches: PdfTextItemMatch[];
}

interface PositionedItemEntry {
  readonly itemIndex: number;
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly hasPosition: boolean;
}

interface StreamLocation {
  readonly itemIndex: number;
  readonly startOffset: number;
  readonly endOffset: number;
}

interface HealedSearchStream {
  readonly chars: readonly string[];
  readonly locations: ReadonlyArray<StreamLocation | null>;
  readonly isWrapHyphen: readonly boolean[];
  readonly isSkippableSpace: readonly boolean[];
}

const MAX_REGISTERED_QUOTES = 512;
const healedPassageQuotes = new Map<string, string>();

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

export const quotedText = (text: string): string =>
  text
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();

export function registerHealedPassageQuote(
  healedQuote: string,
  rawLayerQuote: string,
): void {
  const cleanHealed = quotedText(healedQuote);
  const cleanRaw = quotedText(rawLayerQuote);
  if (!cleanHealed || !cleanRaw || cleanHealed === cleanRaw) {
    return;
  }
  if (healedPassageQuotes.has(cleanHealed)) {
    healedPassageQuotes.delete(cleanHealed);
  } else if (healedPassageQuotes.size >= MAX_REGISTERED_QUOTES) {
    const oldestKey = healedPassageQuotes.keys().next().value;
    if (typeof oldestKey === "string") {
      healedPassageQuotes.delete(oldestKey);
    }
  }
  healedPassageQuotes.set(cleanHealed, cleanRaw);
}

function canonicalizeHyphenChar(ch: string): string {
  return ch === "\u2010" || ch === "\u2011" || ch === "\u2212" ? "-" : ch;
}

function normalizeQueryForHealedStream(value: string): string {
  const nfkc = value
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/gu, "")
    .normalize("NFKC")
    .toLowerCase();
  let out = "";
  for (let i = 0; i < nfkc.length; i += 1) {
    const ch = canonicalizeHyphenChar(nfkc[i]);
    if (/\s/u.test(ch)) {
      if (out.length > 0 && !out.endsWith(" ")) {
        out += " ";
      }
    } else {
      out += ch;
    }
  }
  return out.trim();
}

function extractRawStrings(items: readonly unknown[]): string[] {
  return items.map((item) => {
    if (typeof item === "string") {
      return item;
    }
    if (
      item &&
      typeof item === "object" &&
      "str" in item &&
      typeof (item as { str?: unknown }).str === "string"
    ) {
      return (item as { str: string }).str;
    }
    return "";
  });
}

function extractPositionedEntries(items: readonly unknown[]): PositionedItemEntry[] {
  const entries: PositionedItemEntry[] = [];
  items.forEach((item, itemIndex) => {
    if (typeof item === "string") {
      entries.push({
        itemIndex,
        str: item,
        x: 0,
        y: 0,
        width: item.length * 6,
        height: 12,
        hasPosition: false,
      });
      return;
    }
    if (
      !item ||
      typeof item !== "object" ||
      !("str" in item) ||
      typeof (item as { str?: unknown }).str !== "string"
    ) {
      return;
    }
    const obj = item as {
      str: string;
      width?: number;
      height?: number;
      transform?: number[];
      x?: number;
      y?: number;
    };
    const tx = obj.transform?.[4];
    const ty = obj.transform?.[5];
    const hasTransformPos =
      typeof tx === "number" &&
      Number.isFinite(tx) &&
      typeof ty === "number" &&
      Number.isFinite(ty);
    const hasDirectPos =
      typeof obj.x === "number" &&
      Number.isFinite(obj.x) &&
      typeof obj.y === "number" &&
      Number.isFinite(obj.y);
    const x = hasTransformPos ? (tx as number) : hasDirectPos ? (obj.x as number) : 0;
    const y = hasTransformPos ? (ty as number) : hasDirectPos ? (obj.y as number) : 0;
    const height =
      typeof obj.height === "number" && Number.isFinite(obj.height) && obj.height > 0
        ? obj.height
        : 12;
    const width =
      typeof obj.width === "number" && Number.isFinite(obj.width) && obj.width > 0
        ? obj.width
        : Math.max(height * 0.5, obj.str.length * height * 0.5);
    entries.push({
      itemIndex,
      str: obj.str,
      x,
      y,
      width,
      height,
      hasPosition: hasTransformPos || hasDirectPos,
    });
  });
  return entries;
}

function findWrapHyphenOffsets(raw: string): Set<number> {
  const offsets = new Set<number>();
  const trailing = /[-‐\u2010\u00AD](?=\s*$)/u.exec(raw);
  if (trailing) {
    offsets.add(trailing.index);
  }
  for (const match of raw.matchAll(/[-‐\u2010\u00AD](?=[ \t]*\r?\n)/gu)) {
    if (typeof match.index === "number") {
      offsets.add(match.index);
    }
  }
  return offsets;
}

function buildHealedSearchStream(
  entries: ReadonlyArray<{ readonly itemIndex: number; readonly str: string }>,
): HealedSearchStream {
  const chars: string[] = [];
  const locations: Array<StreamLocation | null> = [];
  const isWrapHyphen: boolean[] = [];
  const isSkippableSpace: boolean[] = [];

  const appendChar = (
    rawChar: string,
    location: StreamLocation | null,
    wrapHyphen: boolean,
    skippableSpace: boolean,
  ) => {
    if (/[\u200B-\u200D\uFEFF]/u.test(rawChar)) {
      return;
    }
    if (rawChar === "\u00AD") {
      chars.push("-");
      locations.push(location);
      isWrapHyphen.push(true);
      isSkippableSpace.push(false);
      return;
    }
    const normalized = rawChar.normalize("NFKC").toLowerCase();
    for (let idx = 0; idx < normalized.length; idx += 1) {
      const ch = canonicalizeHyphenChar(normalized[idx]);
      if (/\s/u.test(ch)) {
        if (chars.length === 0) {
          continue;
        }
        if (chars[chars.length - 1] === " ") {
          if (skippableSpace) {
            isSkippableSpace[isSkippableSpace.length - 1] = true;
          }
          continue;
        }
        chars.push(" ");
        locations.push(location);
        isWrapHyphen.push(false);
        isSkippableSpace.push(skippableSpace);
      } else {
        chars.push(ch);
        locations.push(location);
        isWrapHyphen.push(wrapHyphen && ch === "-");
        isSkippableSpace.push(false);
      }
    }
  };

  entries.forEach(({ itemIndex, str }, entryIdx) => {
    const wrapOffsets = findWrapHyphenOffsets(str);
    for (const part of graphemeSegmenter.segment(str)) {
      const isLineBreakWs = /[\r\n]/u.test(part.segment);
      appendChar(
        part.segment,
        {
          itemIndex,
          startOffset: part.index,
          endOffset: part.index + part.segment.length,
        },
        wrapOffsets.has(part.index),
        isLineBreakWs,
      );
    }
    if (entryIdx < entries.length - 1) {
      appendChar(" ", null, false, true);
    }
  });

  while (chars.at(-1) === " ") {
    chars.pop();
    locations.pop();
    isWrapHyphen.pop();
    isSkippableSpace.pop();
  }

  return { chars, locations, isWrapHyphen, isSkippableSpace };
}

function matchQueryAtStreamStart(
  stream: HealedSearchStream,
  query: string,
  startIdx: number,
): number {
  const n = stream.chars.length;
  const m = query.length;
  const failed = new Set<number>();

  const dfs = (i: number, j: number): number => {
    if (j === m) {
      return i;
    }
    if (i >= n) {
      return -1;
    }
    const state = i * (m + 1) + j;
    if (failed.has(state)) {
      return -1;
    }

    // 1. Direct character match (including preserved IUPAC hyphens & normal spaces)
    if (stream.chars[i] === query[j]) {
      const hit = dfs(i + 1, j + 1);
      if (hit >= 0) {
        return hit;
      }
    }

    // 2. Healed soft/line-wrap hyphen in PDF stream (e.g. "photocata-" + "lytic" -> "photocatalytic")
    if (stream.isWrapHyphen[i]) {
      const afterHyphen =
        i + 1 < n && stream.chars[i + 1] === " " ? i + 2 : i + 1;
      const hit = dfs(afterHyphen, j);
      if (hit >= 0) {
        return hit;
      }
    }

    // 3. Inter-item or line-wrap space glued away in healed text (e.g. "TiO" + "2" -> "TiO2", "Au-" + "Pd" -> "Au-Pd")
    if (
      j > 0 &&
      stream.chars[i] === " " &&
      stream.isSkippableSpace[i] &&
      query[j] !== " "
    ) {
      const hit = dfs(i + 1, j);
      if (hit >= 0) {
        return hit;
      }
    }

    failed.add(state);
    return -1;
  };

  return dfs(startIdx, 0);
}

function collectSegmentsFromLocations(
  locations: ReadonlyArray<StreamLocation | null>,
): PdfTextItemMatchSegment[] {
  const segments: PdfTextItemMatchSegment[] = [];
  for (const location of locations) {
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
  return segments;
}

function findHealedMatchesInStream(
  entries: ReadonlyArray<{ readonly itemIndex: number; readonly str: string }>,
  queryNorm: string,
): PdfTextItemMatch[] {
  if (!queryNorm || entries.length === 0) {
    return [];
  }
  const stream = buildHealedSearchStream(entries);
  const matches: PdfTextItemMatch[] = [];
  let cursor = 0;

  while (cursor < stream.chars.length) {
    const ch = stream.chars[cursor];
    const startsMatch =
      ch !== " " &&
      stream.locations[cursor] !== null &&
      (ch === queryNorm[0] || stream.isWrapHyphen[cursor]);

    if (!startsMatch) {
      cursor += 1;
      continue;
    }

    const endIdx = matchQueryAtStreamStart(stream, queryNorm, cursor);
    if (endIdx > cursor) {
      const segments = collectSegmentsFromLocations(
        stream.locations.slice(cursor, endIdx),
      );
      if (segments.length > 0) {
        matches.push({
          start: cursor,
          length: endIdx - cursor,
          segments,
        });
        cursor = endIdx;
        continue;
      }
    }
    cursor += 1;
  }

  return matches;
}

function areItemsContiguousInRawLayer(
  rawStrings: readonly string[],
  firstIndex: number,
  lastIndex: number,
): boolean {
  if (lastIndex < firstIndex) {
    return false;
  }
  for (let idx = firstIndex + 1; idx < lastIndex; idx += 1) {
    if (rawStrings[idx]?.trim()) {
      return false;
    }
  }
  return true;
}

function buildVerbatimQuoteFromSegments(
  rawStrings: readonly string[],
  segments: readonly PdfTextItemMatchSegment[],
): string {
  if (segments.length === 0) {
    return "";
  }

  // Group segments into runs that are contiguous in rawStrings so findPdfTextItemMatches
  // can match the returned verbatim quote directly against snapshot.textItems.
  const runs: PdfTextItemMatchSegment[][] = [[segments[0]]];
  for (let i = 1; i < segments.length; i += 1) {
    const prev = segments[i - 1];
    const curr = segments[i];
    const sameOrAdjacent =
      curr.itemIndex === prev.itemIndex ||
      (curr.itemIndex > prev.itemIndex &&
        areItemsContiguousInRawLayer(rawStrings, prev.itemIndex, curr.itemIndex));
    if (sameOrAdjacent) {
      runs[runs.length - 1].push(curr);
    } else {
      runs.push([curr]);
    }
  }

  const renderRun = (run: readonly PdfTextItemMatchSegment[]): string => {
    const first = run[0];
    const last = run[run.length - 1];
    if (first.itemIndex === last.itemIndex) {
      return quotedText(
        rawStrings[first.itemIndex].slice(first.startOffset, last.endOffset),
      );
    }
    const pieces: string[] = [
      rawStrings[first.itemIndex].slice(first.startOffset),
    ];
    for (let idx = first.itemIndex + 1; idx < last.itemIndex; idx += 1) {
      if (rawStrings[idx]) {
        pieces.push(rawStrings[idx]);
      }
    }
    pieces.push(rawStrings[last.itemIndex].slice(0, last.endOffset));
    return quotedText(pieces.join(" "));
  };

  const renderedRuns = runs.map(renderRun).filter(Boolean);
  if (renderedRuns.length === 0) {
    return "";
  }
  if (renderedRuns.length === 1) {
    return renderedRuns[0];
  }

  // For interleaved 2-column raw streams, prefer the longest contiguous run that matches rawStrings.
  const sortedByLength = [...renderedRuns].sort((a, b) => b.length - a.length);
  for (const candidate of sortedByLength) {
    if (findPdfTextItemMatches(rawStrings, candidate).length > 0) {
      return candidate;
    }
  }
  return sortedByLength[0];
}

function orderPositionedEntriesTwoColumn(
  entries: readonly PositionedItemEntry[],
): PositionedItemEntry[] | null {
  const positioned = entries.filter((e) => e.hasPosition && e.str.trim());
  if (positioned.length < 4) {
    return null;
  }

  // Group into approximate baseline rows first (absorbing small sub/sup y-shifts)
  const byY = [...positioned].sort((a, b) =>
    Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x,
  );
  const rows: PositionedItemEntry[][] = [];
  for (const entry of byY) {
    const prevRow = rows.at(-1);
    if (prevRow) {
      const refY = prevRow.reduce((s, e) => s + e.y, 0) / prevRow.length;
      const refH = Math.max(...prevRow.map((e) => e.height));
      if (Math.abs(entry.y - refY) <= refH * 0.62) {
        prevRow.push(entry);
        continue;
      }
    }
    rows.push([entry]);
  }
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
  }

  const minX = Math.min(...positioned.map((e) => e.x));
  const maxX = Math.max(...positioned.map((e) => e.x + e.width));
  const span = maxX - minX;
  if (span < 180) {
    return null;
  }

  // Split each row at large horizontal column gaps into visual line segments
  interface RowSegment {
    readonly items: PositionedItemEntry[];
    readonly left: number;
    readonly right: number;
    readonly y: number;
  }
  const segments: RowSegment[] = [];
  for (const row of rows) {
    let current: PositionedItemEntry[] = [row[0]];
    for (let i = 1; i < row.length; i += 1) {
      const prev = row[i - 1];
      const curr = row[i];
      const gap = curr.x - (prev.x + prev.width);
      if (gap >= Math.max(18, Math.max(prev.height, curr.height) * 1.8) || curr.x - current[0].x >= 180 && curr.x - prev.x >= 48) {
        segments.push({
          items: current,
          left: current[0].x,
          right: Math.max(...current.map((e) => e.x + e.width)),
          y: current.reduce((s, e) => s + e.y, 0) / current.length,
        });
        current = [curr];
      } else {
        current.push(curr);
      }
    }
    segments.push({
      items: current,
      left: current[0].x,
      right: Math.max(...current.map((e) => e.x + e.width)),
      y: current.reduce((s, e) => s + e.y, 0) / current.length,
    });
  }

  const midLow = minX + span * 0.3;
  const midHigh = minX + span * 0.7;
  let bestSplit: number | null = null;
  let bestCount = 0;
  for (let step = 0; step <= 16; step += 1) {
    const cand = midLow + ((midHigh - midLow) * step) / 16;
    const left = segments.filter((s) => s.right <= cand + 8);
    const right = segments.filter((s) => s.left >= cand - 8);
    if (left.length >= 2 && right.length >= 1 && left.length + right.length > bestCount) {
      bestCount = left.length + right.length;
      bestSplit = cand;
    }
  }

  if (bestSplit === null) {
    return byY;
  }

  const splitX = bestSplit;
  const isSpan = (s: RowSegment) => s.left < splitX - 16 && s.right > splitX + 16;
  const sortedSegs = [...segments].sort((a, b) =>
    Math.abs(b.y - a.y) > 2 ? b.y - a.y : a.left - b.left,
  );

  const ordered: PositionedItemEntry[] = [];
  let bandBuffer: RowSegment[] = [];
  const flushBand = () => {
    if (bandBuffer.length === 0) return;
    const leftBand = bandBuffer.filter((s) => (s.left + s.right) / 2 <= splitX);
    const rightBand = bandBuffer.filter((s) => (s.left + s.right) / 2 > splitX);
    for (const seg of leftBand) ordered.push(...seg.items);
    for (const seg of rightBand) ordered.push(...seg.items);
    bandBuffer = [];
  };

  for (const seg of sortedSegs) {
    if (isSpan(seg)) {
      flushBand();
      ordered.push(...seg.items);
    } else {
      bandBuffer.push(seg);
    }
  }
  flushBand();
  return ordered;
}

export function locatePassage(
  items: readonly unknown[],
  quote: string,
  pageNumber?: number,
): LocatedPassage | undefined;
export function locatePassage(
  pageNumber: number,
  quote: string,
  items: readonly unknown[],
): LocatedPassage | undefined;
export function locatePassage(
  first: readonly unknown[] | number,
  quote: string,
  third?: number | readonly unknown[],
): LocatedPassage | undefined {
  const items = Array.isArray(first)
    ? first
    : Array.isArray(third)
      ? third
      : [];
  const pageNumber =
    typeof first === "number"
      ? first
      : typeof third === "number"
        ? third
        : 1;

  if (typeof quote !== "string" || items.length === 0) {
    return undefined;
  }
  const cleanedQuote = quotedText(quote);
  if (!cleanedQuote) {
    return undefined;
  }

  const rawStrings = extractRawStrings(items);

  // 1. Exact PDF text-layer match
  const exactMatches = findPdfTextItemMatches(rawStrings, cleanedQuote);
  if (exactMatches.length > 0) {
    return {
      pageNumber,
      quote: cleanedQuote,
      start: exactMatches[0].start,
      length: exactMatches[0].length,
      matches: exactMatches,
    };
  }

  // 2. Healed hyphen & glued sub/superscript stream alignment in raw item order
  const queryNorm = normalizeQueryForHealedStream(cleanedQuote);
  const streamEntries = rawStrings.map((str, itemIndex) => ({ itemIndex, str }));
  const streamMatches = findHealedMatchesInStream(streamEntries, queryNorm);
  if (streamMatches.length > 0) {
    const verbatimQuote =
      buildVerbatimQuoteFromSegments(rawStrings, streamMatches[0].segments) ||
      cleanedQuote;
    return {
      pageNumber,
      quote: verbatimQuote,
      start: streamMatches[0].start,
      length: streamMatches[0].length,
      matches: streamMatches,
    };
  }

  // 3. Coordinate-aware 2-column reading-order alignment (for interleaved 2-column PDF streams)
  const positionedEntries = extractPositionedEntries(items);
  const reorderedEntries = orderPositionedEntriesTwoColumn(positionedEntries);
  if (reorderedEntries) {
    const twoColMatches = findHealedMatchesInStream(reorderedEntries, queryNorm);
    if (twoColMatches.length > 0) {
      const verbatimQuote =
        buildVerbatimQuoteFromSegments(rawStrings, twoColMatches[0].segments) ||
        cleanedQuote;
      return {
        pageNumber,
        quote: verbatimQuote,
        start: twoColMatches[0].start,
        length: twoColMatches[0].length,
        matches: twoColMatches,
      };
    }
  }

  // 4. Registered raw-layer anchor fallback (when locating on plain string[] from an interleaved 2-column stream)
  const registeredRaw = healedPassageQuotes.get(cleanedQuote);
  if (registeredRaw) {
    const regMatches = findPdfTextItemMatches(rawStrings, registeredRaw);
    if (regMatches.length > 0) {
      return {
        pageNumber,
        quote: registeredRaw,
        start: regMatches[0].start,
        length: regMatches[0].length,
        matches: regMatches,
      };
    }
  }

  return undefined;
}

export function passage(
  pageNumber: number,
  original: string,
  items?: readonly unknown[],
): Passage {
  const normalized = quotedText(original);
  if (items && items.length > 0) {
    const located = locatePassage(items, normalized, pageNumber);
    if (located) {
      return {
        pageNumber,
        quote: located.quote,
        start: located.start,
        length: located.length,
      };
    }
  }
  const resolvedQuote = healedPassageQuotes.get(normalized) ?? normalized;
  return {
    pageNumber,
    quote: resolvedQuote,
    start: 0,
    length: resolvedQuote.length,
  };
}

/** Page-only citations can be navigated, but cannot attest a quote. */
export function paperPageHints(value: string, pageCount: number) {
  const pages = new Set<number>();
  for (const match of value.matchAll(
    /\[(?:p(?:age)?\.?\s*|第\s*)(\d{1,6})(?:\s*页)?\]/gi,
  )) {
    const n = Number(match[1]);
    if (n >= 1 && n <= pageCount) pages.add(n);
  }
  return [...pages];
}

export function visibleSource(text: string, quote: unknown) {
  if (typeof quote !== "string") return;
  const value = quotedText(quote);
  if (!value || value.length > 1600) return;
  const flatSource = quotedText(text);
  if (flatSource.includes(value)) {
    return value;
  }

  // Allow healed quotes (e.g. "photocatalytic" from "photocata-\nlytic") to resolve
  // back to the exact verbatim span in `quotedText(text)` without inventing text.
  const located = locatePassage([text], value, 1);
  if (!located || located.matches.length === 0) {
    return;
  }
  const seg = located.matches[0].segments[0];
  if (!seg) {
    return;
  }
  const rawSpan = quotedText(text.slice(seg.startOffset, seg.endOffset));
  return rawSpan && flatSource.includes(rawSpan) ? rawSpan : undefined;
}
