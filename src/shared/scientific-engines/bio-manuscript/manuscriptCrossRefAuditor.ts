/**
 * Manuscript Sequential Numbering & Cross-Reference Integrity Auditor
 *
 * Deterministically scans Markdown, LaTeX, and plain-text scientific manuscripts for:
 * - Main-text floats: Figure 1..N, Table 1..N, Scheme 1..N
 * - Supporting Information floats: Figure S1..SN, Table S1..SN, Scheme S1..SN
 * - Numbered equations: Equation (1..N) & Equation (S1..SN) (display math, \tag, \begin{equation}, \eqref)
 * - Bold chemical compound labels: 1, 1a, 1b, 2a.. (**1a**, \textbf{1a}, <b>1a</b>, ranges **1a–c**)
 *
 * Audits and reports:
 * - skipped_number: gaps in 1..N, S1..SN, compound base numbers 1..M, or compound sublabels a..z
 * - out_of_order_mention: premature first mentions before lower-numbered items
 * - uncited_caption: float captions or numbered display equations never cited in prose
 * - missing_caption: cited floats/equations lacking a corresponding caption or definition
 * - duplicate_caption: multiple captions claiming the same category & number
 * - out_of_order_caption: captions appearing out of numeric sequence
 * - unresolved_latex_ref: LaTeX \ref / \eqref / \cref keys without a matching \label
 */

export type CrossRefCategory =
  | 'figure'
  | 'table'
  | 'scheme'
  | 'figure_si'
  | 'table_si'
  | 'scheme_si'
  | 'equation'
  | 'equation_si'
  | 'compound';

export type CaptionBearingCategory = Exclude<CrossRefCategory, 'compound'>;

export type CrossRefIssueType =
  | 'skipped_number'
  | 'out_of_order_mention'
  | 'uncited_caption'
  | 'missing_caption'
  | 'duplicate_caption'
  | 'out_of_order_caption'
  | 'unresolved_latex_ref';

export type IssueSeverity = 'error' | 'warning';

export type CaptionRequirementMode = 'always' | 'when_present' | 'never';

export interface CrossRefMention {
  category: CrossRefCategory;
  /** Canonical normalized label, e.g. "1", "S1", "1a", "2b" */
  label: string;
  /** Primary positive 1-based integer index */
  number: number;
  /** Optional lowercase sub-label (panel letter or compound derivative letter, e.g. "a") */
  sublabel: string | null;
  /** Raw matched source snippet */
  rawText: string;
  /** 1-based line number in manuscript */
  line: number;
  /** 1-based column number in manuscript */
  column: number;
  /** 0-based character offset in manuscript */
  offset: number;
  /** True when the mention occurs inside another float's caption body */
  inCaption: boolean;
}

export interface CrossRefCaption {
  category: CaptionBearingCategory;
  /** Canonical normalized label, e.g. "1", "S1" */
  label: string;
  /** Primary positive 1-based integer index */
  number: number;
  /** Extracted caption prose or mathematical expression */
  captionText: string;
  /** Raw matched header or environment snippet */
  rawHeader: string;
  /** Optional LaTeX \label{...} key bound to this float or equation */
  latexLabel: string | null;
  /** 1-based line number in manuscript */
  line: number;
  /** 1-based column number in manuscript */
  column: number;
  /** 0-based character offset in manuscript */
  offset: number;
}

export interface CrossRefIssue {
  type: CrossRefIssueType;
  severity: IssueSeverity;
  category: CrossRefCategory;
  /** Affected canonical label (e.g. "2", "S2", "1b", or unresolved LaTeX key) */
  label: string;
  /** Primary numeric index when applicable */
  number: number | null;
  /** Sublabel when applicable (e.g. "b" for compound 1b) */
  sublabel: string | null;
  /** 1-based line number most closely associated with the issue */
  line: number | null;
  /** Human-readable editorial diagnostic */
  message: string;
  /** Actionable remediation guidance */
  suggestion: string;
}

export interface CategoryAuditSummary {
  category: CrossRefCategory;
  displayName: string;
  mentionCount: number;
  captionCount: number;
  distinctMentionedLabels: string[];
  distinctCaptionLabels: string[];
  firstMentionOrder: string[];
  skippedLabels: string[];
  outOfOrderLabels: string[];
  uncitedCaptionLabels: string[];
  missingCaptionLabels: string[];
}

export interface ManuscriptCrossRefAuditOptions {
  /** Caption requirement for main-text Figure, Table, Scheme. Default: 'always' */
  mainCaptionMode?: CaptionRequirementMode;
  /** Caption requirement for SI Figure S*, Table S*, Scheme S*. Default: 'when_present' */
  siCaptionMode?: CaptionRequirementMode;
  /** Definition requirement for Equation (1..N) & Equation (S1..SN). Default: 'when_present' */
  equationCaptionMode?: CaptionRequirementMode;
  /** Flag numbered display equations that are never cited in text. Default: true */
  checkUncitedEquations?: boolean;
  /** Maximum integer recognized as a bold compound base number (excludes 4-digit years). Default: 500 */
  maxCompoundNumber?: number;
}

export interface ManuscriptCrossRefAuditReport {
  /** True iff zero cross-reference / sequential numbering issues were detected */
  isValid: boolean;
  detectedFormat: 'latex' | 'markdown' | 'plain';
  totalMentions: number;
  totalCaptions: number;
  mentions: CrossRefMention[];
  captions: CrossRefCaption[];
  issues: CrossRefIssue[];
  categories: Record<CrossRefCategory, CategoryAuditSummary>;
  markdownSummary: string;
}

const ALL_CATEGORIES: readonly CrossRefCategory[] = [
  'figure',
  'table',
  'scheme',
  'figure_si',
  'table_si',
  'scheme_si',
  'equation',
  'equation_si',
  'compound',
] as const;

const CATEGORY_DISPLAY_NAMES: Record<CrossRefCategory, string> = {
  figure: 'Figure',
  table: 'Table',
  scheme: 'Scheme',
  figure_si: 'Supporting Figure (S)',
  table_si: 'Supporting Table (S)',
  scheme_si: 'Supporting Scheme (S)',
  equation: 'Equation',
  equation_si: 'Supporting Equation (S)',
  compound: 'Compound',
};

const PROSE_CONTINUATION_WORDS = new Set([
  'shows',
  'show',
  'illustrates',
  'illustrate',
  'depicts',
  'depict',
  'summarizes',
  'summarize',
  'presents',
  'present',
  'demonstrates',
  'demonstrate',
  'displays',
  'display',
  'compares',
  'compare',
  'plots',
  'plot',
  'reveals',
  'reveal',
  'gives',
  'give',
  'lists',
  'list',
  'provides',
  'provide',
  'outlines',
  'outline',
  'highlights',
  'highlight',
  'confirms',
  'confirm',
  'indicates',
  'indicate',
  'is',
  'was',
  'are',
  'were',
  'has',
  'have',
  'had',
  'can',
  'could',
  'will',
  'would',
  'should',
  'may',
  'might',
  'and',
  'or',
  'in',
  'for',
  'with',
  'from',
  'to',
  'of',
]);

const MATH_ALLOWED_WORDS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'sinh',
  'cosh',
  'tanh',
  'exp',
  'log',
  'ln',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'obs',
  'calc',
  'theo',
  'eff',
  'app',
  'init',
  'tot',
  'total',
  'eq',
  'rate',
  'const',
  'sqrt',
  'frac',
  'dfrac',
  'tfrac',
  'left',
  'right',
  'quad',
  'qquad',
  'text',
  'mathrm',
  'mathbf',
  'mathit',
  'cdot',
  'times',
  'sum',
  'prod',
  'int',
  'alpha',
  'beta',
  'gamma',
  'delta',
  'epsilon',
  'varepsilon',
  'zeta',
  'eta',
  'theta',
  'kappa',
  'lambda',
  'mu',
  'nu',
  'xi',
  'pi',
  'rho',
  'sigma',
  'tau',
  'phi',
  'chi',
  'psi',
  'omega',
  'Delta',
  'Gamma',
  'Lambda',
  'Omega',
  'Sigma',
  'Theta',
  'approx',
  'equiv',
  'rightarrow',
  'rightleftharpoons',
  'yield',
  'conc',
  'slope',
  'intercept',
]);

interface OffsetRange {
  start: number;
  end: number;
}

interface CaptionBodyRange extends OffsetRange {
  category: CaptionBearingCategory;
  number: number;
}

interface InternalMention extends CrossRefMention {
  subOrder: number;
}

interface LatexResolvedTarget {
  category: CaptionBearingCategory;
  number: number;
  label: string;
}

class LineIndex {
  private readonly lineStarts: number[];

  constructor(text: string) {
    this.lineStarts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10) {
        this.lineStarts.push(i + 1);
      }
    }
  }

  locate(offset: number): { line: number; column: number } {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (this.lineStarts[mid] <= offset) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const lineIdx = Math.max(0, hi);
    return {
      line: lineIdx + 1,
      column: offset - this.lineStarts[lineIdx] + 1,
    };
  }
}

function formatEntityRef(category: CrossRefCategory, label: string): string {
  switch (category) {
    case 'figure':
      return `Figure ${label}`;
    case 'table':
      return `Table ${label}`;
    case 'scheme':
      return `Scheme ${label}`;
    case 'figure_si':
      return `Figure ${label.startsWith('S') ? label : `S${label}`}`;
    case 'table_si':
      return `Table ${label.startsWith('S') ? label : `S${label}`}`;
    case 'scheme_si':
      return `Scheme ${label.startsWith('S') ? label : `S${label}`}`;
    case 'equation':
      return `Equation (${label})`;
    case 'equation_si':
      return `Equation (${label.startsWith('S') ? label : `S${label}`})`;
    case 'compound':
      return `Compound ${label}`;
  }
}

function detectManuscriptFormat(text: string): 'latex' | 'markdown' | 'plain' {
  const hasLatexCommands =
    /\\(?:documentclass|begin\{(?:document|figure|table|scheme|equation|align|eqnarray)\}|section\*?\{|caption\*?\{|textbf\{|eqref\{|ref\{|cite\{)/.test(
      text,
    );
  const hasMarkdownFeatures =
    /(?:^|\n)\s*#{1,6}\s+\S|(?<!\*)\*\*[^*\n]+\*\*(?!\*)|!\[[^\]]*\]\([^)\n]+\)|(?:^|\n)\s*\|.+\|\s*(?:\n|$)/.test(
      text,
    );

  if (hasLatexCommands && !hasMarkdownFeatures) {
    return 'latex';
  }
  if (hasMarkdownFeatures) {
    return 'markdown';
  }
  if (hasLatexCommands) {
    return 'latex';
  }
  return 'plain';
}

function maskSpanWithSpaces(chars: string[], start: number, end: number): void {
  const limit = Math.min(chars.length, end);
  for (let i = Math.max(0, start); i < limit; i++) {
    const c = chars[i];
    if (c !== '\n' && c !== '\r') {
      chars[i] = ' ';
    }
  }
}

function buildMaskedText(text: string, format: 'latex' | 'markdown' | 'plain'): string {
  const chars = Array.from(text);

  // 1. Fenced code blocks (```...``` or ~~~...~~~)
  const fencedRe = /(?:^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[ \t]*(?=\n|$)|$)/g;
  for (const m of text.matchAll(fencedRe)) {
    if (m.index !== undefined) {
      maskSpanWithSpaces(chars, m.index, m.index + m[0].length);
    }
  }

  // 2. HTML comments <!-- ... -->
  const htmlCommentRe = /<!--[\s\S]*?-->/g;
  for (const m of text.matchAll(htmlCommentRe)) {
    if (m.index !== undefined) {
      maskSpanWithSpaces(chars, m.index, m.index + m[0].length);
    }
  }

  // 3. Inline code spans `...`
  const current = chars.join('');
  const inlineCodeRe = /`[^`\r\n]+`/g;
  for (const m of current.matchAll(inlineCodeRe)) {
    if (m.index !== undefined) {
      maskSpanWithSpaces(chars, m.index, m.index + m[0].length);
    }
  }

  // 4. LaTeX comments (% at line start in LaTeX, or whitespace + unescaped % in pure LaTeX)
  const hasLatexSyntax =
    format === 'latex' || /\\(?:begin|end|caption|textbf|ref|eqref|label)\b/.test(text);
  if (hasLatexSyntax) {
    const afterInline = chars.join('');
    const lineCommentRe = /(?:^|\n)[ \t]*%[^\r\n]*/g;
    for (const m of afterInline.matchAll(lineCommentRe)) {
      if (m.index !== undefined) {
        maskSpanWithSpaces(chars, m.index, m.index + m[0].length);
      }
    }
    if (format === 'latex') {
      const pureLatexInlineCommentRe = /(?<!\\)[ \t]+%[^\r\n]*/g;
      for (const m of afterInline.matchAll(pureLatexInlineCommentRe)) {
        if (m.index !== undefined) {
          maskSpanWithSpaces(chars, m.index, m.index + m[0].length);
        }
      }
    }
  }

  return chars.join('');
}

function overlapsAny(ranges: readonly OffsetRange[], start: number, end: number): boolean {
  for (const r of ranges) {
    if (start < r.end && end > r.start) {
      return true;
    }
  }
  return false;
}

function findEnclosingCaption(
  ranges: readonly CaptionBodyRange[],
  offset: number,
): CaptionBodyRange | null {
  for (const r of ranges) {
    if (offset >= r.start && offset < r.end) {
      return r;
    }
  }
  return null;
}

function readBalancedBraces(
  text: string,
  openBraceIdx: number,
): { content: string; endIdx: number } | null {
  if (openBraceIdx < 0 || openBraceIdx >= text.length || text[openBraceIdx] !== '{') {
    return null;
  }
  let depth = 0;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return {
          content: text.slice(openBraceIdx + 1, i),
          endIdx: i + 1,
        };
      }
    }
  }
  return null;
}

function classifyFloatCategory(
  baseKind: 'figure' | 'table' | 'scheme',
  isSi: boolean,
): CaptionBearingCategory {
  if (baseKind === 'figure') return isSi ? 'figure_si' : 'figure';
  if (baseKind === 'table') return isSi ? 'table_si' : 'table';
  return isSi ? 'scheme_si' : 'scheme';
}

function normalizeFloatBaseKind(word: string): 'figure' | 'table' | 'scheme' {
  const lower = word.toLowerCase();
  if (lower.startsWith('fig')) return 'figure';
  if (lower.startsWith('tab')) return 'table';
  return 'scheme';
}

function findSiSwitchOffsets(text: string): Record<'figure' | 'table' | 'scheme' | 'equation', number> {
  const offsets: Record<'figure' | 'table' | 'scheme' | 'equation', number> = {
    figure: Number.POSITIVE_INFINITY,
    table: Number.POSITIVE_INFINITY,
    scheme: Number.POSITIVE_INFINITY,
    equation: Number.POSITIVE_INFINITY,
  };
  const re =
    /\\renewcommand\*?\{\\the(figure|table|scheme|equation)\}\{S\\arabic\{\1\}\}/g;
  for (const m of text.matchAll(re)) {
    const kind = m[1] as 'figure' | 'table' | 'scheme' | 'equation';
    if (m.index !== undefined && m.index < offsets[kind]) {
      offsets[kind] = m.index;
    }
  }
  return offsets;
}

interface ParsedTargetToken {
  isSi: boolean;
  number: number;
  sublabel: string | null;
  rawText: string;
  offset: number;
  subOrder: number;
}

const POST_NUMBER_UNIT_RE =
  /^[ \t]*(?:equiv(?:alents?)?|eq\b|mg|kg|g|µg|ug|ng|mL|uL|µL|L|mol|mmol|µmol|umol|nmol|M|mM|µM|uM|nM|wt\s*%|mol\s*%|%|ppm|ppb|Hz|kHz|MHz|GHz|nm|µm|um|mm|cm|m|Å|eV|meV|kJ|kcal|J|W|mW|V|mV|A|mA|h|hr|hrs|hours?|min|mins|minutes?|s|sec|secs|seconds?|d|days?|weeks?|months?|years?|K|°C|degC|bar|atm|psi|Pa|kPa|MPa|rpm|times|fold|steps?|entries|runs?|batches|cycles?|trials?|replicates?|samples?|compounds?|substrates?|reagents?|ligands?|solvents?|catalysts?)\b/i;

function scanNumberedTargetList(
  text: string,
  startPos: number,
  baseKind: 'figure' | 'table' | 'scheme' | 'equation',
  isPluralHead: boolean,
): { items: ParsedTargetToken[]; endPos: number } | null {
  const items: ParsedTargetToken[] = [];
  let cursor = startPos;
  let globalSubOrder = 0;

  while (cursor < text.length) {
    const slice = text.slice(cursor);
    const itemMatch =
      baseKind === 'equation'
        ? /^(\()?(S)?([1-9]\d{0,3})([a-zA-Z])?(\))?(?![0-9a-zA-Z])/i.exec(slice)
        : /^()(S)?([1-9]\d{0,3})([a-zA-Z])?()(?![0-9a-zA-Z])/i.exec(slice);

    if (!itemMatch) {
      break;
    }

    const hadOpenParen = Boolean(itemMatch[1]);
    const hadCloseParenOnFirst = Boolean(itemMatch[5]);
    const leftSi = Boolean(itemMatch[2]);
    const leftNum = Number.parseInt(itemMatch[3], 10);
    const leftSub = itemMatch[4] ? itemMatch[4].toLowerCase() : null;
    const itemStartOffset = cursor;
    let itemEndOffset = cursor + itemMatch[0].length;

    // If equation opened '(' without closing ')' yet, it must close after single token or range
    let resolvedRange = false;
    const afterFirst = text.slice(itemEndOffset);
    const rangeOpMatch = /^[ \t]*(?:--|–|—|-|\bto\b)[ \t]*/i.exec(afterFirst);

    if (rangeOpMatch) {
      const rhsStart = itemEndOffset + rangeOpMatch[0].length;
      const rhsSlice = text.slice(rhsStart);

      // Case A: sub-panel range on same number (e.g. Figure 1a–c)
      const subPanelRangeMatch =
        leftSub !== null
          ? /^([a-zA-Z])(\))?(?![0-9a-zA-Z])/.exec(rhsSlice)
          : null;

      if (subPanelRangeMatch) {
        const closedProperly = !hadOpenParen || hadCloseParenOnFirst || Boolean(subPanelRangeMatch[2]);
        if (closedProperly) {
          itemEndOffset = rhsStart + subPanelRangeMatch[0].length;
          items.push({
            isSi: leftSi,
            number: leftNum,
            sublabel: leftSub,
            rawText: text.slice(itemStartOffset, itemEndOffset),
            offset: itemStartOffset,
            subOrder: globalSubOrder++,
          });
          resolvedRange = true;
        }
      } else {
        // Case B: numeric range (e.g. Figures 1–3, Figures S1–S4, Figures S1–3, Eqs. (1)–(3))
        const numRangeMatch =
          baseKind === 'equation'
            ? /^(\()?(S)?([1-9]\d{0,3})([a-zA-Z])?(\))?(?![0-9a-zA-Z])/i.exec(rhsSlice)
            : /^()(S)?([1-9]\d{0,3})([a-zA-Z])?()(?![0-9a-zA-Z])/i.exec(rhsSlice);

        if (numRangeMatch) {
          const rhsOpenParen = Boolean(numRangeMatch[1]);
          const rhsCloseParen = Boolean(numRangeMatch[5]);
          const parensBalanced =
            (!hadOpenParen || hadCloseParenOnFirst || rhsCloseParen) &&
            (!rhsOpenParen || rhsCloseParen);

          if (parensBalanced) {
            const rightSi = Boolean(numRangeMatch[2]) || leftSi;
            const rightNum = Number.parseInt(numRangeMatch[3], 10);
            itemEndOffset = rhsStart + numRangeMatch[0].length;
            const fullRaw = text.slice(itemStartOffset, itemEndOffset);

            if (rightSi === leftSi && rightNum >= leftNum && rightNum - leftNum <= 100) {
              if (rightNum === leftNum) {
                items.push({
                  isSi: leftSi,
                  number: leftNum,
                  sublabel: leftSub,
                  rawText: fullRaw,
                  offset: itemStartOffset,
                  subOrder: globalSubOrder++,
                });
              } else {
                for (let n = leftNum; n <= rightNum; n++) {
                  items.push({
                    isSi: leftSi,
                    number: n,
                    sublabel: n === leftNum ? leftSub : null,
                    rawText: fullRaw,
                    offset: itemStartOffset,
                    subOrder: globalSubOrder++,
                  });
                }
              }
              resolvedRange = true;
            }
          }
        }
      }
    }

    if (!resolvedRange) {
      if (hadOpenParen && !hadCloseParenOnFirst) {
        break;
      }
      // Consume trailing panel letters on the same figure/scheme number, e.g. "Figure 1a,b" or "Figure 1a, b"
      if (baseKind !== 'equation' && leftSub !== null) {
        while (true) {
          const panelTail = /^,[ \t]*([a-zA-Z])(?:[ \t]*(?:--|–|—|-)[ \t]*([a-zA-Z]))?(?![0-9a-zA-Z])/.exec(
            text.slice(itemEndOffset),
          );
          if (!panelTail) break;
          itemEndOffset += panelTail[0].length;
        }
      }
      items.push({
        isSi: leftSi,
        number: leftNum,
        sublabel: leftSub,
        rawText: text.slice(itemStartOffset, itemEndOffset),
        offset: itemStartOffset,
        subOrder: globalSubOrder++,
      });
    }

    cursor = itemEndOffset;

    // Check for conjunction / list continuation (" and 2", ", and 3", " & 2")
    const tail = text.slice(cursor);
    const conjMatch =
      /^(?:(?:,[ \t]*|[~ \t]+|\r?\n[ \t]*)(?:and|or)(?:[~ \t]+|\r?\n[ \t]*)|(?:,[ \t]*|[~ \t]*|\r?\n[ \t]*)&(?:[~ \t]*|\r?\n[ \t]*))/i.exec(
        tail,
      );
    if (conjMatch) {
      const nextPos = cursor + conjMatch[0].length;
      const nextCheck =
        baseKind === 'equation'
          ? /^\(?(S)?([1-9]\d{0,3})([a-zA-Z])?\)?(?![0-9a-zA-Z])/i.exec(text.slice(nextPos))
          : /^(S)?([1-9]\d{0,3})([a-zA-Z])?(?![0-9a-zA-Z])/i.exec(text.slice(nextPos));
      if (nextCheck) {
        const afterNextNum = text.slice(nextPos + nextCheck[0].length);
        // Guard against "Figure 1 and 2 equivalents of NaH" when head is singular
        if (!isPluralHead && POST_NUMBER_UNIT_RE.test(afterNextNum)) {
          break;
        }
        cursor = nextPos;
        continue;
      }
      break;
    }

    if (isPluralHead) {
      const commaMatch = /^,[ \t]*/.exec(tail);
      if (commaMatch) {
        const nextPos = cursor + commaMatch[0].length;
        const nextSlice = text.slice(nextPos);
        const nextCheck =
          baseKind === 'equation'
            ? /^(\()?(S)?([1-9]\d{0,3})([a-zA-Z])?(\))?(?![0-9a-zA-Z])/i.exec(nextSlice)
            : /^()(S)?([1-9]\d{0,3})([a-zA-Z])?()(?![0-9a-zA-Z])/i.exec(nextSlice);
        if (nextCheck) {
          const isParenthesizedEq = Boolean(nextCheck[1] && nextCheck[5]);
          const afterNext = nextSlice.slice(nextCheck[0].length);
          if (POST_NUMBER_UNIT_RE.test(afterNext)) {
            break;
          }
          const continuesAsListOrCloses =
            isParenthesizedEq ||
            /^(?:[ \t]*(?:--|–|—|-|\bto\b)|,[ \t]*(?:and|or|&|\(?S?[1-9])|[ \t]+(?:and|or|&)\b|[).;:!?\]]|$)/i.test(
              afterNext,
            );
          if (continuesAsListOrCloses) {
            cursor = nextPos;
            continue;
          }
        }
      }
    }

    break;
  }

  if (items.length === 0) {
    return null;
  }
  return { items, endPos: cursor };
}

interface ParsedCompoundItem {
  baseNumber: number;
  sublabel: string | null;
  label: string;
}

function expandCompoundPair(
  num1: number,
  sub1: string | null,
  num2: number,
  sub2: string | null,
  maxCompoundNumber: number,
): ParsedCompoundItem[] | null {
  if (num1 < 1 || num2 < 1 || num1 > maxCompoundNumber || num2 > maxCompoundNumber) {
    return null;
  }
  if (num1 === num2 && sub1 !== null && sub2 !== null) {
    const c1 = sub1.charCodeAt(0);
    const c2 = sub2.charCodeAt(0);
    if (c2 < c1 || c2 - c1 > 25) return null;
    const out: ParsedCompoundItem[] = [];
    for (let c = c1; c <= c2; c++) {
      const ch = String.fromCharCode(c);
      out.push({ baseNumber: num1, sublabel: ch, label: `${num1}${ch}` });
    }
    return out;
  }
  if (sub1 === null && sub2 === null && num2 >= num1 && num2 - num1 <= 50) {
    const out: ParsedCompoundItem[] = [];
    for (let n = num1; n <= num2; n++) {
      out.push({ baseNumber: n, sublabel: null, label: String(n) });
    }
    return out;
  }
  return [
    { baseNumber: num1, sublabel: sub1, label: `${num1}${sub1 ?? ''}` },
    { baseNumber: num2, sublabel: sub2, label: `${num2}${sub2 ?? ''}` },
  ];
}

function parseBoldCompoundSpanContent(
  rawInner: string,
  maxCompoundNumber: number,
): ParsedCompoundItem[] | null {
  const inner = rawInner.trim();
  if (!inner || inner.length > 40) return null;

  const segments = inner.split(',').map((s) => s.trim());
  if (segments.some((s) => s.length === 0)) return null;

  const results: ParsedCompoundItem[] = [];
  let lastBase: number | null = null;

  for (let idx = 0; idx < segments.length; idx++) {
    const seg = segments[idx];

    // 1. Single full compound token: 1, 1a, 12b (strictly lowercase suffix!)
    const singleMatch = /^([1-9]\d{0,2})([a-z])?$/.exec(seg);
    if (singleMatch) {
      const base = Number.parseInt(singleMatch[1], 10);
      if (base > maxCompoundNumber) return null;
      const sub = singleMatch[2] ?? null;
      results.push({ baseNumber: base, sublabel: sub, label: `${base}${sub ?? ''}` });
      lastBase = base;
      continue;
    }

    // 2. Same-base shorthand letter range: 1a–c, 2a-d
    const sameBaseRange = /^([1-9]\d{0,2})([a-z])[ \t]*(?:--|–|—|-)[ \t]*([a-z])$/.exec(seg);
    if (sameBaseRange) {
      const base = Number.parseInt(sameBaseRange[1], 10);
      if (base > maxCompoundNumber) return null;
      const expanded = expandCompoundPair(
        base,
        sameBaseRange[2],
        base,
        sameBaseRange[3],
        maxCompoundNumber,
      );
      if (!expanded) return null;
      results.push(...expanded);
      lastBase = base;
      continue;
    }

    // 3. Full compound-to-compound range: 1a–1c, 1–3
    const fullRange =
      /^([1-9]\d{0,2})([a-z])?[ \t]*(?:--|–|—|-)[ \t]*([1-9]\d{0,2})([a-z])?$/.exec(seg);
    if (fullRange) {
      const n1 = Number.parseInt(fullRange[1], 10);
      const s1 = fullRange[2] ?? null;
      const n2 = Number.parseInt(fullRange[3], 10);
      const s2 = fullRange[4] ?? null;
      const expanded = expandCompoundPair(n1, s1, n2, s2, maxCompoundNumber);
      if (!expanded) return null;
      results.push(...expanded);
      lastBase = n2;
      continue;
    }

    // 4. Subsequent comma item inheriting base number: "b" or "c–e" in "**1a,b**" or "**1a,c–e**"
    if (idx > 0 && lastBase !== null) {
      const bareLetter = /^([a-z])$/.exec(seg);
      if (bareLetter) {
        const sub = bareLetter[1];
        results.push({ baseNumber: lastBase, sublabel: sub, label: `${lastBase}${sub}` });
        continue;
      }
      const bareLetterRange = /^([a-z])[ \t]*(?:--|–|—|-)[ \t]*([a-z])$/.exec(seg);
      if (bareLetterRange) {
        const expanded = expandCompoundPair(
          lastBase,
          bareLetterRange[1],
          lastBase,
          bareLetterRange[2],
          maxCompoundNumber,
        );
        if (!expanded) return null;
        results.push(...expanded);
        continue;
      }
    }

    return null;
  }

  return results.length > 0 ? results : null;
}

function isStandaloneBoldNumericTableCell(
  fullText: string,
  matchStart: number,
  matchEnd: number,
): boolean {
  let lineStart = matchStart;
  while (lineStart > 0 && fullText[lineStart - 1] !== '\n') {
    lineStart--;
  }
  let lineEnd = matchEnd;
  while (lineEnd < fullText.length && fullText[lineEnd] !== '\n' && fullText[lineEnd] !== '\r') {
    lineEnd++;
  }
  const line = fullText.slice(lineStart, lineEnd);
  const relStart = matchStart - lineStart;
  const relEnd = matchEnd - lineStart;

  // Markdown pipe-table row: | 1 | **96** |
  if (/^\s*\|.*\|\s*$/.test(line)) {
    const prevPipe = line.lastIndexOf('|', relStart);
    const nextPipe = line.indexOf('|', relEnd);
    if (prevPipe !== -1 && nextPipe !== -1) {
      const beforeInCell = line.slice(prevPipe + 1, relStart).trim();
      const afterInCell = line.slice(relEnd, nextPipe).trim();
      return beforeInCell === '' && (afterInCell === '' || /^[%±0-9.\s()a-c*-]*$/.test(afterInCell));
    }
  }

  // LaTeX tabular row: 1 & Pd(OAc)_2 & \textbf{96} \\
  if (line.includes('&')) {
    const prevAmp = line.lastIndexOf('&', relStart);
    const nextAmpIdx = line.indexOf('&', relEnd);
    const nextSlashIdx = line.indexOf('\\\\', relEnd);
    const cellStart = prevAmp === -1 ? 0 : prevAmp + 1;
    let cellEnd = line.length;
    if (nextAmpIdx !== -1) cellEnd = Math.min(cellEnd, nextAmpIdx);
    if (nextSlashIdx !== -1) cellEnd = Math.min(cellEnd, nextSlashIdx);
    const beforeInCell = line.slice(cellStart, relStart).trim();
    const afterInCell = line.slice(relEnd, cellEnd).trim();
    return (
      beforeInCell === '' &&
      (afterInCell === '' || /^(?:\\%|%|\\pm|±|[0-9.\s()$*-])*$/.test(afterInCell))
    );
  }

  return false;
}

function isMathEquationPrefix(prefix: string): boolean {
  const trimmed = prefix.trim();
  if (!trimmed) return false;
  if (/(?:Equations?|Eqs?\.?|and|or|,)\s*$/i.test(trimmed)) {
    return false;
  }
  const hasMathRelation =
    /(?:=|≈|≡|≤|≥|->|→|⇌|\\approx\b|\\equiv\b|\\le\b|\\ge\b|\\rightarrow\b|\\rightleftharpoons\b)/.test(
      trimmed,
    );
  if (!hasMathRelation) {
    return false;
  }
  const cleanedLatex = trimmed.replace(/\\[a-zA-Z]+/g, ' ');
  const alphaWords = cleanedLatex.match(/[A-Za-z]{4,}/g) ?? [];
  let proseWordCount = 0;
  for (const w of alphaWords) {
    if (!MATH_ALLOWED_WORDS.has(w) && !MATH_ALLOWED_WORDS.has(w.toLowerCase())) {
      proseWordCount++;
    }
  }
  return proseWordCount <= 5;
}

/**
 * Extracts all bold chemical compound mentions (`**1a**`, `\textbf{1a}`, `<b>1a</b>`, `**1a–c**`, etc.)
 * from a Markdown, LaTeX, or HTML/plain manuscript.
 */
export function extractCompoundMentions(
  manuscript: string,
  options?: { maxCompoundNumber?: number },
): CrossRefMention[] {
  const report = auditManuscriptCrossRefs(manuscript, {
    mainCaptionMode: 'never',
    siCaptionMode: 'never',
    equationCaptionMode: 'never',
    maxCompoundNumber: options?.maxCompoundNumber,
  });
  return report.mentions.filter((m) => m.category === 'compound');
}

/**
 * Formats an audit report into a concise, publication-ready Markdown summary.
 */
export function formatCrossRefAuditMarkdown(
  report: Omit<ManuscriptCrossRefAuditReport, 'markdownSummary'>,
): string {
  const lines: string[] = [];
  const statusBadge = report.isValid ? 'PASS (0 issues)' : `FAIL (${report.issues.length} issue${report.issues.length === 1 ? '' : 's'})`;
  lines.push(`### Manuscript Cross-Reference & Numbering Audit — ${statusBadge}`);
  lines.push(
    `- **Format**: \`${report.detectedFormat}\` | **Mentions**: ${report.totalMentions} | **Captions/Definitions**: ${report.totalCaptions}`,
  );

  const activeCategories = ALL_CATEGORIES.map((c) => report.categories[c]).filter(
    (s) => s.mentionCount > 0 || s.captionCount > 0,
  );

  if (activeCategories.length > 0) {
    lines.push('');
    lines.push('| Series | Mentions | Captions | First-Mention Sequence | Issues |');
    lines.push('| --- | ---: | ---: | --- | --- |');
    for (const cat of activeCategories) {
      const seqPreview =
        cat.firstMentionOrder.length > 0 ? cat.firstMentionOrder.join(', ') : '—';
      const flags: string[] = [];
      if (cat.skippedLabels.length > 0) flags.push(`skipped: ${cat.skippedLabels.join(', ')}`);
      if (cat.outOfOrderLabels.length > 0)
        flags.push(`out-of-order: ${cat.outOfOrderLabels.join(', ')}`);
      if (cat.uncitedCaptionLabels.length > 0)
        flags.push(`uncited: ${cat.uncitedCaptionLabels.join(', ')}`);
      if (cat.missingCaptionLabels.length > 0)
        flags.push(`missing caption: ${cat.missingCaptionLabels.join(', ')}`);
      lines.push(
        `| ${cat.displayName} | ${cat.mentionCount} | ${cat.captionCount} | ${seqPreview} | ${flags.length > 0 ? flags.join('; ') : 'OK'} |`,
      );
    }
  }

  if (report.issues.length > 0) {
    lines.push('');
    lines.push('#### Detected Issues');
    for (const issue of report.issues) {
      const loc = issue.line !== null ? ` (line ${issue.line})` : '';
      lines.push(`- **[${issue.type}]**${loc}: ${issue.message} — *${issue.suggestion}*`);
    }
  }

  return lines.join('\n');
}

/**
 * Performs a comprehensive sequential numbering and cross-reference integrity audit
 * on a Markdown, LaTeX, or plain-text scientific manuscript.
 */
export function auditManuscriptCrossRefs(
  manuscript: string,
  options: ManuscriptCrossRefAuditOptions = {},
): ManuscriptCrossRefAuditReport {
  const mainCaptionMode = options.mainCaptionMode ?? 'always';
  const siCaptionMode = options.siCaptionMode ?? 'when_present';
  const equationCaptionMode = options.equationCaptionMode ?? 'when_present';
  const checkUncitedEquations = options.checkUncitedEquations ?? true;
  const maxCompoundNumber = options.maxCompoundNumber ?? 500;

  const detectedFormat = detectManuscriptFormat(manuscript);
  const lineIndex = new LineIndex(manuscript);
  const maskedBase = buildMaskedText(manuscript, detectedFormat);
  const workingChars = Array.from(maskedBase);

  const captions: CrossRefCaption[] = [];
  const internalMentions: InternalMention[] = [];
  const issues: CrossRefIssue[] = [];

  const claimedBlockRanges: OffsetRange[] = [];
  const captionHeaderRanges: OffsetRange[] = [];
  const captionBodyRanges: CaptionBodyRange[] = [];
  const equationDefRanges: OffsetRange[] = [];
  const mentionRanges: OffsetRange[] = [];

  const latexLabels = new Map<string, LatexResolvedTarget>();
  const siSwitchOffsets = findSiSwitchOffsets(maskedBase);

  const latexCounters: Record<CaptionBearingCategory, number> = {
    figure: 0,
    table: 0,
    scheme: 0,
    figure_si: 0,
    table_si: 0,
    scheme_si: 0,
    equation: 0,
    equation_si: 0,
  };

  // ---------------------------------------------------------------------------
  // Pass 1A: LaTeX Float Environments (\begin{figure|table|scheme} ... \end{...})
  // ---------------------------------------------------------------------------
  const latexFloatEnvRe = /\\begin\{(figure|table|scheme)(\*?)\}([\s\S]*?)\\end\{\1\2\}/g;
  for (const envMatch of maskedBase.matchAll(latexFloatEnvRe)) {
    if (envMatch.index === undefined) continue;
    const envStart = envMatch.index;
    const envEnd = envStart + envMatch[0].length;
    const baseKind = envMatch[1] as 'figure' | 'table' | 'scheme';
    const envInnerStart = envStart + `\\begin{${envMatch[1]}${envMatch[2]}}`.length;
    const envInner = envMatch[3];

    claimedBlockRanges.push({ start: envStart, end: envEnd });

    // Mask \begin{...} and \end{...} wrappers
    maskSpanWithSpaces(workingChars, envStart, envInnerStart);
    maskSpanWithSpaces(workingChars, envInnerStart + envInner.length, envEnd);

    // Find \caption or \caption* inside float
    const capCmdRe = /\\caption(\*?)\s*\{/g;
    let foundCaptionInEnv = false;
    for (const capCmd of envInner.matchAll(capCmdRe)) {
      if (capCmd.index === undefined) continue;
      const braceOpenInEnv = capCmd.index + capCmd[0].length - 1;
      const balanced = readBalancedBraces(envInner, braceOpenInEnv);
      if (!balanced) continue;

      foundCaptionInEnv = true;
      const absCapStart = envInnerStart + capCmd.index;
      const absBodyStart = envInnerStart + braceOpenInEnv + 1;
      const absBodyEnd = envInnerStart + balanced.endIdx - 1;
      const absCapEnd = envInnerStart + balanced.endIdx;

      const explicitPrefix =
        /^\s*(?:\*\*|\\textbf\{)?(Figure|Fig\.?|Table|Tab\.?|Scheme)[~\s]+(S)?([1-9]\d*)(?:\}|\*\*)?\s*[.:|—–-]?\s*/i.exec(
          balanced.content,
        );

      let category: CaptionBearingCategory;
      let num: number;
      let headerEndOffset = absBodyStart;

      if (explicitPrefix) {
        const expKind = normalizeFloatBaseKind(explicitPrefix[1]);
        const expSi = Boolean(explicitPrefix[2]) || envStart >= siSwitchOffsets[expKind];
        category = classifyFloatCategory(expKind, expSi);
        num = Number.parseInt(explicitPrefix[3], 10);
        if (num > latexCounters[category]) {
          latexCounters[category] = num;
        }
        headerEndOffset = absBodyStart + explicitPrefix[0].length;
      } else {
        const isSi = envStart >= siSwitchOffsets[baseKind];
        category = classifyFloatCategory(baseKind, isSi);
        latexCounters[category] += 1;
        num = latexCounters[category];
      }

      const labelStr = category.endsWith('_si') ? `S${num}` : String(num);

      // Extract \label{...} anywhere in this float environment
      let boundLatexLabel: string | null = null;
      const labelRe = /\\label\{([^}\r\n]+)\}/g;
      for (const lm of envInner.matchAll(labelRe)) {
        if (lm.index !== undefined) {
          const key = lm[1].trim();
          boundLatexLabel = boundLatexLabel ?? key;
          latexLabels.set(key, { category, number: num, label: labelStr });
          maskSpanWithSpaces(
            workingChars,
            envInnerStart + lm.index,
            envInnerStart + lm.index + lm[0].length,
          );
        }
      }

      // Mask '\caption{' (+ explicit header prefix if any) and closing '}'
      captionHeaderRanges.push({ start: absCapStart, end: headerEndOffset });
      maskSpanWithSpaces(workingChars, absCapStart, headerEndOffset);
      maskSpanWithSpaces(workingChars, absBodyEnd, absCapEnd);
      captionBodyRanges.push({
        start: headerEndOffset,
        end: absBodyEnd,
        category,
        number: num,
      });

      // Mask non-caption lines inside the float (\includegraphics, \centering, etc.) except tabular content
      if (baseKind === 'figure' || baseKind === 'scheme') {
        maskSpanWithSpaces(workingChars, envInnerStart, absCapStart);
        maskSpanWithSpaces(workingChars, absCapEnd, envInnerStart + envInner.length);
      }

      const loc = lineIndex.locate(absCapStart);
      const cleanedCaptionText = balanced.content
        .slice(explicitPrefix ? explicitPrefix[0].length : 0)
        .replace(/\\label\{[^}\r\n]+\}/g, '')
        .trim();

      captions.push({
        category,
        label: labelStr,
        number: num,
        captionText: cleanedCaptionText,
        rawHeader: manuscript.slice(absCapStart, Math.min(absCapEnd, headerEndOffset + 24)).trim(),
        latexLabel: boundLatexLabel,
        line: loc.line,
        column: loc.column,
        offset: absCapStart,
      });
    }

    if (!foundCaptionInEnv) {
      // Mask \label if present in uncaptioned float
      const labelRe = /\\label\{([^}\r\n]+)\}/g;
      for (const lm of envInner.matchAll(labelRe)) {
        if (lm.index !== undefined) {
          maskSpanWithSpaces(
            workingChars,
            envInnerStart + lm.index,
            envInnerStart + lm.index + lm[0].length,
          );
        }
      }
    }
  }

  // Standalone \captionof{figure|table|scheme}{...}
  const captionOfRe = /\\captionof\*?\{(figure|table|scheme)\}\s*\{/g;
  for (const coMatch of maskedBase.matchAll(captionOfRe)) {
    if (coMatch.index === undefined) continue;
    const cmdStart = coMatch.index;
    if (overlapsAny(claimedBlockRanges, cmdStart, cmdStart + coMatch[0].length)) continue;
    const baseKind = coMatch[1] as 'figure' | 'table' | 'scheme';
    const braceIdx = cmdStart + coMatch[0].length - 1;
    const balanced = readBalancedBraces(maskedBase, braceIdx);
    if (!balanced) continue;

    const absBodyStart = braceIdx + 1;
    const absBodyEnd = balanced.endIdx - 1;
    const isSi = cmdStart >= siSwitchOffsets[baseKind];
    const category = classifyFloatCategory(baseKind, isSi);
    latexCounters[category] += 1;
    const num = latexCounters[category];
    const labelStr = category.endsWith('_si') ? `S${num}` : String(num);

    claimedBlockRanges.push({ start: cmdStart, end: balanced.endIdx });
    captionHeaderRanges.push({ start: cmdStart, end: absBodyStart });
    maskSpanWithSpaces(workingChars, cmdStart, absBodyStart);
    maskSpanWithSpaces(workingChars, absBodyEnd, balanced.endIdx);
    captionBodyRanges.push({ start: absBodyStart, end: absBodyEnd, category, number: num });

    const loc = lineIndex.locate(cmdStart);
    captions.push({
      category,
      label: labelStr,
      number: num,
      captionText: balanced.content.trim(),
      rawHeader: manuscript.slice(cmdStart, absBodyStart),
      latexLabel: null,
      line: loc.line,
      column: loc.column,
      offset: cmdStart,
    });
  }

  // ---------------------------------------------------------------------------
  // Pass 1B: LaTeX & Display-Math Equation Environments
  // ---------------------------------------------------------------------------
  const latexEqEnvRe = /\\begin\{(equation|align|eqnarray)(\*?)\}([\s\S]*?)\\end\{\1\2\}/g;
  for (const eqEnv of maskedBase.matchAll(latexEqEnvRe)) {
    if (eqEnv.index === undefined) continue;
    const envStart = eqEnv.index;
    const envEnd = envStart + eqEnv[0].length;
    const envName = eqEnv[1];
    const isStarred = eqEnv[2] === '*';
    const innerStart = envStart + `\\begin{${envName}${eqEnv[2]}}`.length;
    const inner = eqEnv[3];

    claimedBlockRanges.push({ start: envStart, end: envEnd });
    equationDefRanges.push({ start: envStart, end: envEnd });
    maskSpanWithSpaces(workingChars, envStart, envEnd);

    const rows: { text: string; offset: number }[] = [];
    if (envName === 'equation') {
      rows.push({ text: inner, offset: innerStart });
    } else {
      let rowStart = 0;
      const splitRe = /\\\\/g;
      for (const sp of inner.matchAll(splitRe)) {
        if (sp.index !== undefined) {
          rows.push({ text: inner.slice(rowStart, sp.index), offset: innerStart + rowStart });
          rowStart = sp.index + 2;
        }
      }
      rows.push({ text: inner.slice(rowStart), offset: innerStart + rowStart });
    }

    for (const row of rows) {
      if (!row.text.trim()) continue;
      const tagMatch = /\\tag\*?\{\(?(S)?([1-9]\d*)\)?\}/i.exec(row.text);
      const hasNoNumber = /\\(?:nonumber|notag)\b/.test(row.text);
      if ((isStarred || hasNoNumber) && !tagMatch) {
        continue;
      }

      let category: CaptionBearingCategory;
      let num: number;
      if (tagMatch) {
        const isSi = Boolean(tagMatch[1]);
        category = isSi ? 'equation_si' : 'equation';
        num = Number.parseInt(tagMatch[2], 10);
        if (num > latexCounters[category]) {
          latexCounters[category] = num;
        }
      } else {
        const isSi = row.offset >= siSwitchOffsets.equation;
        category = isSi ? 'equation_si' : 'equation';
        latexCounters[category] += 1;
        num = latexCounters[category];
      }

      const labelStr = category === 'equation_si' ? `S${num}` : String(num);
      let boundLabel: string | null = null;
      for (const lm of row.text.matchAll(/\\label\{([^}\r\n]+)\}/g)) {
        const key = lm[1].trim();
        boundLabel = boundLabel ?? key;
        latexLabels.set(key, { category, number: num, label: labelStr });
      }

      const cleanedMath = row.text
        .replace(/\\label\{[^}\r\n]+\}/g, '')
        .replace(/\\tag\*?\{[^}\r\n]+\}/g, '')
        .trim();
      const loc = lineIndex.locate(row.offset);
      captions.push({
        category,
        label: labelStr,
        number: num,
        captionText: cleanedMath,
        rawHeader: tagMatch ? tagMatch[0] : `\\begin{${envName}}`,
        latexLabel: boundLabel,
        line: loc.line,
        column: loc.column,
        offset: row.offset,
      });
    }
  }

  // Display math $$ ... $$ or \[ ... \] with \tag{N} or trailing (N)
  const displayMathRe = /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/g;
  for (const dm of maskedBase.matchAll(displayMathRe)) {
    if (dm.index === undefined) continue;
    const dmStart = dm.index;
    const dmEnd = dmStart + dm[0].length;
    if (overlapsAny(claimedBlockRanges, dmStart, dmEnd)) continue;

    const delimLen = 2;
    const body = dm[0].slice(delimLen, dm[0].length - delimLen);
    const tagMatch = /\\tag\*?\{\(?(S)?([1-9]\d*)\)?\}/i.exec(body);
    const trailingParenMatch = !tagMatch
      ? /(?:\\quad|\\qquad|[ \t]{2,})\((S)?([1-9]\d*)\)[ \t]*$/i.exec(body.trimEnd())
      : null;

    const chosen = tagMatch ?? trailingParenMatch;
    if (!chosen) continue;

    const isSi = Boolean(chosen[1]);
    const num = Number.parseInt(chosen[2], 10);
    const category: CaptionBearingCategory = isSi ? 'equation_si' : 'equation';
    const labelStr = isSi ? `S${num}` : String(num);

    let boundLabel: string | null = null;
    for (const lm of body.matchAll(/\\label\{([^}\r\n]+)\}/g)) {
      const key = lm[1].trim();
      boundLabel = boundLabel ?? key;
      latexLabels.set(key, { category, number: num, label: labelStr });
    }

    claimedBlockRanges.push({ start: dmStart, end: dmEnd });
    equationDefRanges.push({ start: dmStart, end: dmEnd });
    maskSpanWithSpaces(workingChars, dmStart, dmEnd);

    const loc = lineIndex.locate(dmStart);
    captions.push({
      category,
      label: labelStr,
      number: num,
      captionText: body
        .replace(/\\tag\*?\{[^}\r\n]+\}/g, '')
        .replace(/\\label\{[^}\r\n]+\}/g, '')
        .trim(),
      rawHeader: chosen[0].trim(),
      latexLabel: boundLabel,
      line: loc.line,
      column: loc.column,
      offset: dmStart,
    });
  }

  // ---------------------------------------------------------------------------
  // Pass 1C: Markdown Images, HTML <figcaption>, Line Captions & Plain Equations
  // ---------------------------------------------------------------------------
  // Markdown images: ![Figure 1. Caption text](fig1.png)
  const mdImageRe = /!\[([^\]]+)\]\(([^)\r\n]+)\)/g;
  for (const img of maskedBase.matchAll(mdImageRe)) {
    if (img.index === undefined) continue;
    const imgStart = img.index;
    const imgEnd = imgStart + img[0].length;
    if (overlapsAny(claimedBlockRanges, imgStart, imgEnd)) continue;

    const altText = img[1];
    const altStart = imgStart + 2;
    const altEnd = altStart + altText.length;

    // Always mask the (url) part so filenames like (fig2.png) are never scanned as mentions
    maskSpanWithSpaces(workingChars, altEnd, imgEnd);

    const altHeader =
      /^\s*(?:\*\*|__)?(Figure|Fig\.?|Table|Tab\.?|Scheme)\s+(S)?([1-9]\d*)(?:\*\*|__)?\s*(?:([.:|—–-])\s*(.*)|$)/i.exec(
        altText,
      );
    if (altHeader) {
      const baseKind = normalizeFloatBaseKind(altHeader[1]);
      const isSi = Boolean(altHeader[2]);
      const num = Number.parseInt(altHeader[3], 10);
      const category = classifyFloatCategory(baseKind, isSi);
      const labelStr = isSi ? `S${num}` : String(num);
      const bodyText = (altHeader[5] ?? '').trim();
      const headerLen = altText.length - (altHeader[5] ?? '').length;

      claimedBlockRanges.push({ start: imgStart, end: imgEnd });
      captionHeaderRanges.push({ start: imgStart, end: altStart + headerLen });
      maskSpanWithSpaces(workingChars, imgStart, altStart + headerLen);
      if (bodyText.length > 0) {
        captionBodyRanges.push({
          start: altStart + headerLen,
          end: altEnd,
          category,
          number: num,
        });
      }

      const loc = lineIndex.locate(imgStart);
      captions.push({
        category,
        label: labelStr,
        number: num,
        captionText: bodyText,
        rawHeader: altText.slice(0, headerLen).trim(),
        latexLabel: null,
        line: loc.line,
        column: loc.column,
        offset: imgStart,
      });
    }
  }

  // Mask URL targets of regular Markdown links [text](url)
  const mdLinkRe = /\]\(([^)\r\n]+)\)/g;
  for (const lk of maskedBase.matchAll(mdLinkRe)) {
    if (lk.index !== undefined) {
      maskSpanWithSpaces(workingChars, lk.index + 1, lk.index + lk[0].length);
    }
  }

  // HTML <figcaption>...</figcaption> and <caption>...</caption>
  const htmlCapRe = /<(figcaption|caption)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const hc of maskedBase.matchAll(htmlCapRe)) {
    if (hc.index === undefined) continue;
    const hcStart = hc.index;
    const hcEnd = hcStart + hc[0].length;
    if (overlapsAny(claimedBlockRanges, hcStart, hcEnd)) continue;

    const openTagEnd = maskedBase.indexOf('>', hcStart) + 1;
    const inner = hc[2];
    const innerEnd = openTagEnd + inner.length;

    const hdr =
      /^\s*(?:<(?:b|strong)>|\*\*|__)?(Figure|Fig\.?|Table|Tab\.?|Scheme)\s+(S)?([1-9]\d*)\s*[.:|—–-]?(?:<\/(?:b|strong)>|\*\*|__)?\s*[.:|—–-]?\s*/i.exec(
        inner,
      );
    if (!hdr) continue;

    const baseKind = normalizeFloatBaseKind(hdr[1]);
    const isSi = Boolean(hdr[2]);
    const num = Number.parseInt(hdr[3], 10);
    const category = classifyFloatCategory(baseKind, isSi);
    const labelStr = isSi ? `S${num}` : String(num);

    const headerEnd = openTagEnd + hdr[0].length;
    claimedBlockRanges.push({ start: hcStart, end: hcEnd });
    captionHeaderRanges.push({ start: hcStart, end: headerEnd });
    maskSpanWithSpaces(workingChars, hcStart, headerEnd);
    maskSpanWithSpaces(workingChars, innerEnd, hcEnd);
    captionBodyRanges.push({ start: headerEnd, end: innerEnd, category, number: num });

    const loc = lineIndex.locate(hcStart);
    captions.push({
      category,
      label: labelStr,
      number: num,
      captionText: inner.slice(hdr[0].length).trim(),
      rawHeader: hdr[0].trim(),
      latexLabel: null,
      line: loc.line,
      column: loc.column,
      offset: hcStart,
    });
  }

  // Line-by-line scan for Markdown / plain-text captions and display equations
  const rawLines = maskedBase.split('\n');
  let lineCursor = 0;
  const captionLineIndices = new Set<number>();

  for (let idx = 0; idx < rawLines.length; idx++) {
    const lineWithCr = rawLines[idx];
    const line = lineWithCr.endsWith('\r') ? lineWithCr.slice(0, -1) : lineWithCr;
    const lineStart = lineCursor;
    const lineEnd = lineCursor + line.length;
    lineCursor += lineWithCr.length + 1;

    if (!line.trim()) continue;
    if (overlapsAny(claimedBlockRanges, lineStart, lineEnd)) continue;

    // 1. Bold Markdown caption line: **Figure 1.** Caption... or **Table S1**: Caption...
    const boldCapMatch =
      /^([ \t]*(?:>[ \t]*)?(?:#{1,6}[ \t]+)?(?:\*\*|__)(Figure|Fig\.?|Table|Tab\.?|Scheme)[ \t]+(S)?([1-9]\d*)[ \t]*([.:|—–-]?)(?:\*\*|__)[ \t]*([.:|—–-]?)[ \t]*)(.*)$/i.exec(
        line,
      );
    if (boldCapMatch) {
      const hasSep = Boolean(boldCapMatch[5] || boldCapMatch[6]);
      const restText = boldCapMatch[7].trim();
      const firstWord = (restText.match(/^[A-Za-z]+/) ?? [''])[0].toLowerCase();
      const looksLikeProseVerb =
        !hasSep &&
        (restText === '' ||
          PROSE_CONTINUATION_WORDS.has(firstWord) ||
          /^[,;(]/.test(restText));

      if (hasSep || !looksLikeProseVerb) {
        const baseKind = normalizeFloatBaseKind(boldCapMatch[2]);
        const isSi = Boolean(boldCapMatch[3]);
        const num = Number.parseInt(boldCapMatch[4], 10);
        const category = classifyFloatCategory(baseKind, isSi);
        const labelStr = isSi ? `S${num}` : String(num);
        const headerEnd = lineStart + boldCapMatch[1].length;

        captionLineIndices.add(idx);
        claimedBlockRanges.push({ start: lineStart, end: lineEnd });
        captionHeaderRanges.push({ start: lineStart, end: headerEnd });
        maskSpanWithSpaces(workingChars, lineStart, headerEnd);
        if (headerEnd < lineEnd) {
          captionBodyRanges.push({ start: headerEnd, end: lineEnd, category, number: num });
        }

        const loc = lineIndex.locate(lineStart);
        captions.push({
          category,
          label: labelStr,
          number: num,
          captionText: manuscript.slice(headerEnd, lineEnd).trim(),
          rawHeader: manuscript.slice(lineStart, headerEnd).trim(),
          latexLabel: null,
          line: loc.line,
          column: loc.column,
          offset: lineStart,
        });
        continue;
      }
    }

    // 2. Plain-text / italic caption line: Figure 1. Caption... / Table 1: Caption... / Scheme 1 | Caption...
    const plainCapMatch =
      /^([ \t]*(?:>[ \t]*)?(?:#{1,6}[ \t]+)?\*?(Figure|Fig\.?|Table|Tab\.?|Scheme)[ \t]+(S)?([1-9]\d*)\*?[ \t]*(?:([.:|—–])|[ \t]+(-)[ \t]+)[ \t]*)(.+)$/i.exec(
        line,
      );
    if (plainCapMatch) {
      // Check previous line to avoid misclassifying hard-wrapped prose ("...shown in\nFigure 1. Next...")
      let isWrappedProse = false;
      if (idx > 0 && !captionLineIndices.has(idx - 1)) {
        const prevRaw = rawLines[idx - 1];
        const prevTrim = prevRaw.trim();
        if (
          prevTrim.length > 0 &&
          !/^(?:!\[|\||#{1,6}\s|---|===|\*\*\*|>)/.test(prevTrim) &&
          !/[.!?:;\]}>]$/.test(prevTrim)
        ) {
          isWrappedProse = true;
        }
      }

      if (!isWrappedProse) {
        const baseKind = normalizeFloatBaseKind(plainCapMatch[2]);
        const isSi = Boolean(plainCapMatch[3]);
        const num = Number.parseInt(plainCapMatch[4], 10);
        const category = classifyFloatCategory(baseKind, isSi);
        const labelStr = isSi ? `S${num}` : String(num);
        const headerEnd = lineStart + plainCapMatch[1].length;

        captionLineIndices.add(idx);
        claimedBlockRanges.push({ start: lineStart, end: lineEnd });
        captionHeaderRanges.push({ start: lineStart, end: headerEnd });
        maskSpanWithSpaces(workingChars, lineStart, headerEnd);
        captionBodyRanges.push({ start: headerEnd, end: lineEnd, category, number: num });

        const loc = lineIndex.locate(lineStart);
        captions.push({
          category,
          label: labelStr,
          number: num,
          captionText: manuscript.slice(headerEnd, lineEnd).trim(),
          rawHeader: manuscript.slice(lineStart, headerEnd).trim(),
          latexLabel: null,
          line: loc.line,
          column: loc.column,
          offset: lineStart,
        });
        continue;
      }
    }

    // 3. Explicit Equation caption prefix: "Equation (1): rate = k[A]" or "**Equation 1.** y = mx + b"
    const eqPrefixDef =
      /^([ \t]*(?:\*\*|__)?(?:Equation|Eq\.?)[ \t]*\(?(S)?([1-9]\d*)\)?(?:\*\*|__)?[ \t]*[.:][ \t]*)(.+)$/i.exec(
        line,
      );
    if (eqPrefixDef && isMathEquationPrefix(eqPrefixDef[4])) {
      const isSi = Boolean(eqPrefixDef[2]);
      const num = Number.parseInt(eqPrefixDef[3], 10);
      const category: CaptionBearingCategory = isSi ? 'equation_si' : 'equation';
      const labelStr = isSi ? `S${num}` : String(num);

      captionLineIndices.add(idx);
      claimedBlockRanges.push({ start: lineStart, end: lineEnd });
      equationDefRanges.push({ start: lineStart, end: lineEnd });
      maskSpanWithSpaces(workingChars, lineStart, lineEnd);

      const loc = lineIndex.locate(lineStart);
      captions.push({
        category,
        label: labelStr,
        number: num,
        captionText: eqPrefixDef[4].trim(),
        rawHeader: manuscript.slice(lineStart, lineStart + eqPrefixDef[1].length).trim(),
        latexLabel: null,
        line: loc.line,
        column: loc.column,
        offset: lineStart,
      });
      continue;
    }

    // 4. Plain/Markdown display equation line ending with whitespace + (1) or (S1)
    const trailingEqMatch = /^(.+?)[ \t]+\((S)?([1-9]\d*)\)[ \t]*$/i.exec(line);
    if (trailingEqMatch && isMathEquationPrefix(trailingEqMatch[1])) {
      const isSi = Boolean(trailingEqMatch[2]);
      const num = Number.parseInt(trailingEqMatch[3], 10);
      const category: CaptionBearingCategory = isSi ? 'equation_si' : 'equation';
      const labelStr = isSi ? `S${num}` : String(num);

      captionLineIndices.add(idx);
      claimedBlockRanges.push({ start: lineStart, end: lineEnd });
      equationDefRanges.push({ start: lineStart, end: lineEnd });
      maskSpanWithSpaces(workingChars, lineStart, lineEnd);

      const loc = lineIndex.locate(lineStart);
      captions.push({
        category,
        label: labelStr,
        number: num,
        captionText: trailingEqMatch[1].trim(),
        rawHeader: `(${labelStr})`,
        latexLabel: null,
        line: loc.line,
        column: loc.column,
        offset: lineStart,
      });
    }
  }

  const scanText = workingChars.join('');

  // Helper to push a non-self mention
  const recordMention = (
    category: CrossRefCategory,
    label: string,
    number: number,
    sublabel: string | null,
    rawText: string,
    offset: number,
    subOrder: number,
  ): void => {
    const enclosingCap = findEnclosingCaption(captionBodyRanges, offset);
    if (
      enclosingCap &&
      enclosingCap.category === category &&
      enclosingCap.number === number
    ) {
      // Ignore self-reference inside its own caption body
      return;
    }
    const loc = lineIndex.locate(offset);
    internalMentions.push({
      category,
      label,
      number,
      sublabel,
      rawText,
      line: loc.line,
      column: loc.column,
      offset,
      inCaption: enclosingCap !== null,
      subOrder,
    });
  };

  // ---------------------------------------------------------------------------
  // Pass 2A: LaTeX Symbolic Cross-References (\eqref, \ref, \autoref, \cref, \Cref)
  // ---------------------------------------------------------------------------
  const latexRefRe =
    /(?:(Figures?|Figs?\.?|Tables?|Tabs?\.?|Schemes?|Equations?|Eqs?\.?)[~\s]+)?\\(eqref|ref|autoref|cref|Cref)\{([^}\r\n]+)\}/gi;
  for (const rm of scanText.matchAll(latexRefRe)) {
    if (rm.index === undefined) continue;
    const matchStart = rm.index;
    const matchEnd = matchStart + rm[0].length;
    if (overlapsAny(mentionRanges, matchStart, matchEnd)) continue;

    mentionRanges.push({ start: matchStart, end: matchEnd });
    maskSpanWithSpaces(workingChars, matchStart, matchEnd);

    const prefixWord = rm[1] ?? '';
    const cmd = rm[2].toLowerCase();
    const keys = rm[3]
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k.length > 0);

    let subIdx = 0;
    for (const key of keys) {
      const target = latexLabels.get(key);
      if (target) {
        recordMention(
          target.category,
          target.label,
          target.number,
          null,
          manuscript.slice(matchStart, matchEnd),
          matchStart,
          subIdx++,
        );
      } else {
        const loc = lineIndex.locate(matchStart);
        let inferredCategory: CrossRefCategory = 'figure';
        const lowerKey = key.toLowerCase();
        const lowerPrefix = prefixWord.toLowerCase();
        if (cmd === 'eqref' || lowerKey.startsWith('eq') || lowerPrefix.startsWith('eq')) {
          inferredCategory = lowerKey.includes('s') && /eq[:_-]?s\d/i.test(key) ? 'equation_si' : 'equation';
        } else if (lowerKey.startsWith('tab') || lowerPrefix.startsWith('tab')) {
          inferredCategory = 'table';
        } else if (lowerKey.startsWith('sch') || lowerPrefix.startsWith('sch')) {
          inferredCategory = 'scheme';
        }
        issues.push({
          type: 'unresolved_latex_ref',
          severity: 'error',
          category: inferredCategory,
          label: key,
          number: null,
          sublabel: null,
          line: loc.line,
          message: `Unresolved LaTeX reference "\\${rm[2]}{${key}}" at line ${loc.line} has no matching \\label{${key}}.`,
          suggestion: `Define \\label{${key}} inside the target float/equation environment or fix the reference key.`,
        });
      }
    }
  }

  const textAfterLatexRefs = workingChars.join('');

  // ---------------------------------------------------------------------------
  // Pass 2B: Textual Mentions of Figures, Tables, Schemes & Equations
  // ---------------------------------------------------------------------------
  const headKeywordRe =
    /\b(Figures|Figure|Figs\.?|Fig\.?|Tables|Table|Tabs\.|Tab\.|Schemes|Scheme|Equations|Equation|Eqs\.?|Eq\.?)(?=[~ \t]|\r?\n[ \t]*|\()/gi;

  for (const hm of textAfterLatexRefs.matchAll(headKeywordRe)) {
    if (hm.index === undefined) continue;
    const headStart = hm.index;
    const headWord = hm[1];

    // Guard: bare "Fig" or "Eq" without period must be followed by whitespace/tilde/paren, already checked by lookahead
    if (overlapsAny(mentionRanges, headStart, headStart + headWord.length)) {
      continue;
    }

    const sepMatch = /^[~ \t]*(?:\r?\n[ \t]*)?/.exec(
      textAfterLatexRefs.slice(headStart + headWord.length),
    );
    const argStart = headStart + headWord.length + (sepMatch ? sepMatch[0].length : 0);

    const lowerHead = headWord.toLowerCase();
    const baseKind: 'figure' | 'table' | 'scheme' | 'equation' = lowerHead.startsWith('eq')
      ? 'equation'
      : normalizeFloatBaseKind(headWord);
    const isPluralHead = /^(?:figures|figs\.?|tables|tabs\.|schemes|equations|eqs\.?)$/i.test(
      headWord,
    );

    const scanned = scanNumberedTargetList(
      textAfterLatexRefs,
      argStart,
      baseKind,
      isPluralHead,
    );
    if (!scanned) continue;

    if (overlapsAny(mentionRanges, headStart, scanned.endPos)) {
      continue;
    }
    mentionRanges.push({ start: headStart, end: scanned.endPos });

    for (const tok of scanned.items) {
      const category: CrossRefCategory =
        baseKind === 'equation'
          ? tok.isSi
            ? 'equation_si'
            : 'equation'
          : classifyFloatCategory(baseKind, tok.isSi);
      const label = tok.isSi ? `S${tok.number}` : String(tok.number);
      const rawSnippet =
        scanned.items.length === 1
          ? manuscript.slice(headStart, scanned.endPos)
          : manuscript.slice(tok.offset, tok.offset + tok.rawText.length);

      recordMention(
        category,
        label,
        tok.number,
        tok.sublabel,
        rawSnippet,
        tok.offset,
        tok.subOrder,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Pass 2C: Bold Chemical Compound Labels (**1a**, \textbf{1a}, <b>1a</b>, **1a–c**)
  // ---------------------------------------------------------------------------
  // First: paired bold ranges (**1a**–**1c**, \textbf{1a}--\textbf{1c}, <b>1a</b>-<b>1c</b>)
  const pairedBoldPatterns: RegExp[] = [
    /(?<!\*)\*\*([1-9]\d{0,2}[a-z]?)\*\*(?!\*)[ \t]*(?:--|–|—|-)[ \t]*(?<!\*)\*\*([1-9]\d{0,2}[a-z]?)\*\*(?!\*)/g,
    /(?<!_)__([1-9]\d{0,2}[a-z]?)__(?!_)[ \t]*(?:--|–|—|-)[ \t]*(?<!_)__([1-9]\d{0,2}[a-z]?)__(?!_)/g,
    /\\textbf\{([1-9]\d{0,2}[a-z]?)\}[ \t]*(?:--|–|—|-)[ \t]*\\textbf\{([1-9]\d{0,2}[a-z]?)\}/g,
    /<(b|strong)>([1-9]\d{0,2}[a-z]?)<\/\1>[ \t]*(?:--|–|—|-)[ \t]*<\1>([1-9]\d{0,2}[a-z]?)<\/\1>/g,
  ];

  for (let pIdx = 0; pIdx < pairedBoldPatterns.length; pIdx++) {
    const re = pairedBoldPatterns[pIdx];
    for (const pm of textAfterLatexRefs.matchAll(re)) {
      if (pm.index === undefined) continue;
      const mStart = pm.index;
      const mEnd = mStart + pm[0].length;
      if (overlapsAny(mentionRanges, mStart, mEnd)) continue;

      const leftTok = pIdx === 3 ? pm[2] : pm[1];
      const rightTok = pIdx === 3 ? pm[3] : pm[2];
      const lParsed = /^([1-9]\d{0,2})([a-z])?$/.exec(leftTok);
      const rParsed = /^([1-9]\d{0,2})([a-z])?$/.exec(rightTok);
      if (!lParsed || !rParsed) continue;

      const expanded = expandCompoundPair(
        Number.parseInt(lParsed[1], 10),
        lParsed[2] ?? null,
        Number.parseInt(rParsed[1], 10),
        rParsed[2] ?? null,
        maxCompoundNumber,
      );
      if (!expanded) continue;

      mentionRanges.push({ start: mStart, end: mEnd });
      let subIdx = 0;
      for (const comp of expanded) {
        recordMention(
          'compound',
          comp.label,
          comp.baseNumber,
          comp.sublabel,
          manuscript.slice(mStart, mEnd),
          mStart,
          subIdx++,
        );
      }
    }
  }

  // Second: single bold spans (**1a**, **1a–c**, **1a,b**, \textbf{1a}, {\bf 1a}, <b>1a</b>)
  const singleBoldPatterns: RegExp[] = [
    /(?<!\*)\*\*([^*\r\n]+?)\*\*(?!\*)/g,
    /(?<!_)__([^_\r\n]+?)__(?!_)/g,
    /\\textbf\{([^{}\r\n]+?)\}/g,
    /\{\\bf[ \t]+([^{}\r\n]+?)\}/g,
    /<(?:b|strong)>([^<>\r\n]+?)<\/(?:b|strong)>/g,
  ];

  for (const re of singleBoldPatterns) {
    for (const bm of textAfterLatexRefs.matchAll(re)) {
      if (bm.index === undefined) continue;
      const mStart = bm.index;
      const mEnd = mStart + bm[0].length;
      if (overlapsAny(mentionRanges, mStart, mEnd)) continue;

      const inner = bm[1];
      const parsedCompounds = parseBoldCompoundSpanContent(inner, maxCompoundNumber);
      if (!parsedCompounds) continue;

      // Skip standalone bold numeric metric cells in Markdown pipe tables (e.g. "| **96** |")
      if (
        parsedCompounds.length === 1 &&
        parsedCompounds[0].sublabel === null &&
        isStandaloneBoldNumericTableCell(manuscript, mStart, mEnd)
      ) {
        continue;
      }

      mentionRanges.push({ start: mStart, end: mEnd });
      let subIdx = 0;
      for (const comp of parsedCompounds) {
        recordMention(
          'compound',
          comp.label,
          comp.baseNumber,
          comp.sublabel,
          manuscript.slice(mStart, mEnd),
          mStart,
          subIdx++,
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Sort Mentions & Captions Deterministically in Exact Document Order
  // ---------------------------------------------------------------------------
  internalMentions.sort((a, b) => a.offset - b.offset || a.subOrder - b.subOrder);
  captions.sort((a, b) => a.offset - b.offset);

  const mentions: CrossRefMention[] = internalMentions.map(({ subOrder: _subOrder, ...rest }) => rest);

  // ---------------------------------------------------------------------------
  // Pass 3: Integrity Audit Rules Across All Categories
  // ---------------------------------------------------------------------------
  const anySiFloatCaptionsPresent = captions.some(
    (c) => c.category === 'figure_si' || c.category === 'table_si' || c.category === 'scheme_si',
  );
  const anyEquationCaptionsPresent = captions.some(
    (c) => c.category === 'equation' || c.category === 'equation_si',
  );

  const categorySummaries = {} as Record<CrossRefCategory, CategoryAuditSummary>;

  for (const category of ALL_CATEGORIES) {
    const catMentions = mentions.filter((m) => m.category === category);
    const catCaptions =
      category === 'compound' ? [] : captions.filter((c) => c.category === category);

    const skippedLabels: string[] = [];
    const outOfOrderLabels: string[] = [];
    const uncitedCaptionLabels: string[] = [];
    const missingCaptionLabels: string[] = [];

    if (category !== 'compound') {
      const prefix = category.endsWith('_si') ? 'S' : '';

      // First mention per integer number in document order
      const firstMentionByNum = new Map<number, CrossRefMention>();
      const firstMentionSequenceNums: number[] = [];
      for (const m of catMentions) {
        if (!firstMentionByNum.has(m.number)) {
          firstMentionByNum.set(m.number, m);
          firstMentionSequenceNums.push(m.number);
        }
      }

      // Captions grouped by integer number in document order
      const captionsByNum = new Map<number, CrossRefCaption[]>();
      const firstCaptionSequence: CrossRefCaption[] = [];
      for (const cap of catCaptions) {
        const bucket = captionsByNum.get(cap.number);
        if (!bucket) {
          captionsByNum.set(cap.number, [cap]);
          firstCaptionSequence.push(cap);
        } else {
          bucket.push(cap);
          // Duplicate caption!
          issues.push({
            type: 'duplicate_caption',
            severity: 'error',
            category,
            label: cap.label,
            number: cap.number,
            sublabel: null,
            line: cap.line,
            message: `Duplicate caption/definition for ${formatEntityRef(category, cap.label)} at line ${cap.line} (already defined at line ${bucket[0].line}).`,
            suggestion: `Renumber or remove the duplicate ${formatEntityRef(category, cap.label)} caption.`,
          });
        }
      }

      // Check out-of-order captions
      for (let i = 0; i < firstCaptionSequence.length; i++) {
        const curCap = firstCaptionSequence[i];
        let earliestSmallerAfter: CrossRefCaption | null = null;
        for (let j = i + 1; j < firstCaptionSequence.length; j++) {
          if (firstCaptionSequence[j].number < curCap.number) {
            if (
              !earliestSmallerAfter ||
              firstCaptionSequence[j].number < earliestSmallerAfter.number
            ) {
              earliestSmallerAfter = firstCaptionSequence[j];
            }
          }
        }
        if (earliestSmallerAfter) {
          issues.push({
            type: 'out_of_order_caption',
            severity: 'error',
            category,
            label: curCap.label,
            number: curCap.number,
            sublabel: null,
            line: curCap.line,
            message: `Caption for ${formatEntityRef(category, curCap.label)} (line ${curCap.line}) appears before ${formatEntityRef(category, earliestSmallerAfter.label)} (line ${earliestSmallerAfter.line}).`,
            suggestion: `Reorder or renumber captions so ${CATEGORY_DISPLAY_NAMES[category]} captions appear in ascending sequence.`,
          });
        }
      }

      // 1. Skipped numbers across all observed (mentioned union captioned) numbers
      const allObservedNums = new Set<number>([
        ...firstMentionByNum.keys(),
        ...captionsByNum.keys(),
      ]);
      if (allObservedNums.size > 0) {
        const maxNum = Math.max(...allObservedNums);
        const sortedObserved = [...allObservedNums].sort((a, b) => a - b);

        for (let expected = 1; expected <= maxNum; expected++) {
          if (!allObservedNums.has(expected)) {
            const missingLabel = `${prefix}${expected}`;
            skippedLabels.push(missingLabel);

            const nextHigher = sortedObserved.find((n) => n > expected);
            const anchorLine =
              nextHigher !== undefined
                ? (firstMentionByNum.get(nextHigher)?.line ??
                  captionsByNum.get(nextHigher)?.[0]?.line ??
                  null)
                : null;

            issues.push({
              type: 'skipped_number',
              severity: 'error',
              category,
              label: missingLabel,
              number: expected,
              sublabel: null,
              line: anchorLine,
              message: `${formatEntityRef(category, missingLabel)} is skipped in sequence ${prefix}1..${prefix}${maxNum}.`,
              suggestion: `Insert ${formatEntityRef(category, missingLabel)} or renumber subsequent ${CATEGORY_DISPLAY_NAMES[category]} items sequentially.`,
            });
          }
        }
      }

      // 2. Out-of-order first mentions: item X appears before a smaller existing item Y < X
      for (let i = 0; i < firstMentionSequenceNums.length; i++) {
        const curNum = firstMentionSequenceNums[i];
        let smallestLaterNum: number | null = null;
        for (let j = i + 1; j < firstMentionSequenceNums.length; j++) {
          const laterNum = firstMentionSequenceNums[j];
          if (laterNum < curNum) {
            if (smallestLaterNum === null || laterNum < smallestLaterNum) {
              smallestLaterNum = laterNum;
            }
          }
        }
        if (smallestLaterNum !== null) {
          const curMention = firstMentionByNum.get(curNum)!;
          const laterMention = firstMentionByNum.get(smallestLaterNum)!;
          outOfOrderLabels.push(curMention.label);

          issues.push({
            type: 'out_of_order_mention',
            severity: 'error',
            category,
            label: curMention.label,
            number: curNum,
            sublabel: null,
            line: curMention.line,
            message: `${formatEntityRef(category, curMention.label)} is first mentioned at line ${curMention.line} before ${formatEntityRef(category, laterMention.label)} (first mentioned at line ${laterMention.line}).`,
            suggestion: `Renumber ${CATEGORY_DISPLAY_NAMES[category]} items in order of first appearance in the manuscript text.`,
          });
        }
      }

      // 3. Uncited captions / equation definitions
      const isEquationCat = category === 'equation' || category === 'equation_si';
      const shouldCheckUncited = !isEquationCat || checkUncitedEquations;
      if (shouldCheckUncited) {
        for (const cap of firstCaptionSequence) {
          if (!firstMentionByNum.has(cap.number)) {
            uncitedCaptionLabels.push(cap.label);
            issues.push({
              type: 'uncited_caption',
              severity: 'error',
              category,
              label: cap.label,
              number: cap.number,
              sublabel: null,
              line: cap.line,
              message: `${formatEntityRef(category, cap.label)} is defined at line ${cap.line} but never cited in the manuscript text.`,
              suggestion: `Add an in-text citation to ${formatEntityRef(category, cap.label)} or remove the unused ${isEquationCat ? 'equation number' : 'float'}.`,
            });
          }
        }
      }

      // 4. Missing captions / equation definitions
      let requireCaptionsForCat = false;
      if (category === 'figure' || category === 'table' || category === 'scheme') {
        requireCaptionsForCat =
          mainCaptionMode === 'always' ||
          (mainCaptionMode === 'when_present' && catCaptions.length > 0);
      } else if (
        category === 'figure_si' ||
        category === 'table_si' ||
        category === 'scheme_si'
      ) {
        requireCaptionsForCat =
          siCaptionMode === 'always' ||
          (siCaptionMode === 'when_present' && anySiFloatCaptionsPresent);
      } else if (isEquationCat) {
        requireCaptionsForCat =
          equationCaptionMode === 'always' ||
          (equationCaptionMode === 'when_present' && anyEquationCaptionsPresent);
      }

      if (requireCaptionsForCat) {
        const sortedMentionedNums = [...firstMentionByNum.keys()].sort((a, b) => a - b);
        for (const num of sortedMentionedNums) {
          if (!captionsByNum.has(num)) {
            const mention = firstMentionByNum.get(num)!;
            missingCaptionLabels.push(mention.label);
            issues.push({
              type: 'missing_caption',
              severity: 'error',
              category,
              label: mention.label,
              number: num,
              sublabel: null,
              line: mention.line,
              message: `${formatEntityRef(category, mention.label)} is cited at line ${mention.line} but has no corresponding ${isEquationCat ? 'numbered equation definition' : 'caption'} in the manuscript.`,
              suggestion: `Add a ${isEquationCat ? `numbered display equation (${mention.label})` : `caption for ${formatEntityRef(category, mention.label)}`} or fix the cross-reference typo.`,
            });
          }
        }
      }

      const sortedMentionLabels = [...firstMentionByNum.keys()]
        .sort((a, b) => a - b)
        .map((n) => `${prefix}${n}`);
      const sortedCaptionLabels = [...captionsByNum.keys()]
        .sort((a, b) => a - b)
        .map((n) => `${prefix}${n}`);

      categorySummaries[category] = {
        category,
        displayName: CATEGORY_DISPLAY_NAMES[category],
        mentionCount: catMentions.length,
        captionCount: catCaptions.length,
        distinctMentionedLabels: sortedMentionLabels,
        distinctCaptionLabels: sortedCaptionLabels,
        firstMentionOrder: firstMentionSequenceNums.map((n) => `${prefix}${n}`),
        skippedLabels,
        outOfOrderLabels,
        uncitedCaptionLabels,
        missingCaptionLabels,
      };
    } else {
      // -----------------------------------------------------------------------
      // Compound Label Integrity Audit (1, 1a, 1b, 2a..)
      // -----------------------------------------------------------------------
      const firstMentionByLabel = new Map<string, CrossRefMention>();
      const firstMentionOrderLabels: string[] = [];
      const firstMentionByBase = new Map<number, CrossRefMention>();
      const baseFirstSequence: number[] = [];
      const subsByBase = new Map<number, Map<string, CrossRefMention>>();
      const subOrderByBase = new Map<number, string[]>();

      for (const m of catMentions) {
        if (!firstMentionByLabel.has(m.label)) {
          firstMentionByLabel.set(m.label, m);
          firstMentionOrderLabels.push(m.label);
        }
        if (!firstMentionByBase.has(m.number)) {
          firstMentionByBase.set(m.number, m);
          baseFirstSequence.push(m.number);
        }
        if (m.sublabel !== null) {
          let subMap = subsByBase.get(m.number);
          let subSeq = subOrderByBase.get(m.number);
          if (!subMap || !subSeq) {
            subMap = new Map<string, CrossRefMention>();
            subSeq = [];
            subsByBase.set(m.number, subMap);
            subOrderByBase.set(m.number, subSeq);
          }
          if (!subMap.has(m.sublabel)) {
            subMap.set(m.sublabel, m);
            subSeq.push(m.sublabel);
          }
        }
      }

      // 1A. Skipped compound base numbers (1..maxBase)
      if (firstMentionByBase.size > 0) {
        const sortedBases = [...firstMentionByBase.keys()].sort((a, b) => a - b);
        const maxBase = sortedBases[sortedBases.length - 1];
        for (let b = 1; b <= maxBase; b++) {
          if (!firstMentionByBase.has(b)) {
            const missingBaseLabel = String(b);
            skippedLabels.push(missingBaseLabel);
            const nextBase = sortedBases.find((n) => n > b);
            const anchorLine =
              nextBase !== undefined ? (firstMentionByBase.get(nextBase)?.line ?? null) : null;

            issues.push({
              type: 'skipped_number',
              severity: 'error',
              category: 'compound',
              label: missingBaseLabel,
              number: b,
              sublabel: null,
              line: anchorLine,
              message: `Compound series ${b} is skipped between 1 and ${maxBase}.`,
              suggestion: `Assign compound number ${b} (or ${b}a..) sequentially without gaps in bold compound labels.`,
            });
          }
        }

        // 1B. Skipped compound sub-labels (a..maxSub) within each base number
        for (const base of sortedBases) {
          const subMap = subsByBase.get(base);
          if (!subMap || subMap.size === 0) continue;
          const codes = [...subMap.keys()]
            .map((ch) => ch.charCodeAt(0))
            .sort((a, b) => a - b);
          const maxCode = codes[codes.length - 1];
          const aCode = 'a'.charCodeAt(0);

          for (let code = aCode; code <= maxCode; code++) {
            const expectedSub = String.fromCharCode(code);
            if (!subMap.has(expectedSub)) {
              const missingSubLabel = `${base}${expectedSub}`;
              skippedLabels.push(missingSubLabel);
              const nextCode = codes.find((c) => c > code);
              const anchorLine =
                nextCode !== undefined
                  ? (subMap.get(String.fromCharCode(nextCode))?.line ?? null)
                  : null;

              issues.push({
                type: 'skipped_number',
                severity: 'error',
                category: 'compound',
                label: missingSubLabel,
                number: base,
                sublabel: expectedSub,
                line: anchorLine,
                message: `Compound ${missingSubLabel} is skipped in derivative series ${base}a..${base}${String.fromCharCode(maxCode)}.`,
                suggestion: `Renumber derivative sub-labels for compound ${base} contiguously starting from ${base}a.`,
              });
            }
          }
        }
      }

      // 2A. Out-of-order compound base series first mentions
      for (let i = 0; i < baseFirstSequence.length; i++) {
        const curBase = baseFirstSequence[i];
        let smallestLaterBase: number | null = null;
        for (let j = i + 1; j < baseFirstSequence.length; j++) {
          const laterBase = baseFirstSequence[j];
          if (laterBase < curBase) {
            if (smallestLaterBase === null || laterBase < smallestLaterBase) {
              smallestLaterBase = laterBase;
            }
          }
        }
        if (smallestLaterBase !== null) {
          const curMention = firstMentionByBase.get(curBase)!;
          const laterMention = firstMentionByBase.get(smallestLaterBase)!;
          outOfOrderLabels.push(curMention.label);

          issues.push({
            type: 'out_of_order_mention',
            severity: 'error',
            category: 'compound',
            label: curMention.label,
            number: curBase,
            sublabel: curMention.sublabel,
            line: curMention.line,
            message: `Compound ${curMention.label} (series ${curBase}) is first mentioned at line ${curMention.line} before compound ${laterMention.label} (series ${smallestLaterBase}, line ${laterMention.line}).`,
            suggestion: `Number chemical compounds in the order they are first introduced in the manuscript.`,
          });
        }
      }

      // 2B. Out-of-order compound sub-labels within the same base series (e.g. 1b before 1a)
      for (const [base, subSeq] of subOrderByBase.entries()) {
        const subMap = subsByBase.get(base)!;
        for (let i = 0; i < subSeq.length; i++) {
          const curSub = subSeq[i];
          let smallestLaterSub: string | null = null;
          for (let j = i + 1; j < subSeq.length; j++) {
            const laterSub = subSeq[j];
            if (laterSub < curSub) {
              if (smallestLaterSub === null || laterSub < smallestLaterSub) {
                smallestLaterSub = laterSub;
              }
            }
          }
          if (smallestLaterSub !== null) {
            const curMention = subMap.get(curSub)!;
            const laterMention = subMap.get(smallestLaterSub)!;
            if (!outOfOrderLabels.includes(curMention.label)) {
              outOfOrderLabels.push(curMention.label);
            }
            issues.push({
              type: 'out_of_order_mention',
              severity: 'error',
              category: 'compound',
              label: curMention.label,
              number: base,
              sublabel: curSub,
              line: curMention.line,
              message: `Compound ${curMention.label} is first mentioned at line ${curMention.line} before ${laterMention.label} (first mentioned at line ${laterMention.line}).`,
              suggestion: `Assign alphabetical derivative suffixes (${base}a, ${base}b, ...) in order of first mention.`,
            });
          }
        }
      }

      const distinctCompoundLabels = [...firstMentionByLabel.keys()].sort((a, b) => {
        const ma = firstMentionByLabel.get(a)!;
        const mb = firstMentionByLabel.get(b)!;
        if (ma.number !== mb.number) return ma.number - mb.number;
        return (ma.sublabel ?? '').localeCompare(mb.sublabel ?? '');
      });

      categorySummaries.compound = {
        category: 'compound',
        displayName: CATEGORY_DISPLAY_NAMES.compound,
        mentionCount: catMentions.length,
        captionCount: 0,
        distinctMentionedLabels: distinctCompoundLabels,
        distinctCaptionLabels: [],
        firstMentionOrder: firstMentionOrderLabels,
        skippedLabels,
        outOfOrderLabels,
        uncitedCaptionLabels: [],
        missingCaptionLabels: [],
      };
    }
  }

  const baseReport: Omit<ManuscriptCrossRefAuditReport, 'markdownSummary'> = {
    isValid: issues.length === 0,
    detectedFormat,
    totalMentions: mentions.length,
    totalCaptions: captions.length,
    mentions,
    captions,
    issues,
    categories: categorySummaries,
  };

  return {
    ...baseReport,
    markdownSummary: formatCrossRefAuditMarkdown(baseReport),
  };
}
