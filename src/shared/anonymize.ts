/**
 * Competition Blind-Review Anonymization Engine (竞赛盲审脱敏模式)
 *
 * Zero-dependency, isomorphic scrubbing utilities and reactive state store
 * for hiding university/department names, advisor/student custom terms,
 * device tags, and local OS username/machine paths during screen recordings,
 * screenshots, and competition material exports.
 */

export interface BlindReviewState {
  readonly enabled: boolean;
  readonly customTerms: readonly string[];
}

export interface AnonymizeOptions {
  readonly enabled?: boolean;
  readonly customTerms?: readonly string[];
}

export const ANONYMIZED_INSTITUTION_ZH = "[匿名高校]";
export const ANONYMIZED_INSTITUTION_EN = "[Anonymous University]";
export const ANONYMIZED_CUSTOM_TERM = "[已脱敏]";
export const ANONYMIZED_FOLDER_FALLBACK = "项目本地目录";

const MAX_BLIND_REVIEW_TERMS = 200;
const MAX_BLIND_REVIEW_TERM_LENGTH = 120;

/**
 * Matches Chinese university and department/lab names (e.g. "某某大学",
 * "某某大学化学系", "某某大学智慧教学实验室") while explicitly excluding
 * generic non-institution terms such as "大学生" via `(?!生)` and avoiding
 * greedy capture across common Chinese prepositions/particles.
 */
const CN_INSTITUTION_PATTERN =
  /(?:(?![的了着过在于由与及为从是])[\u4e00-\u9fff]){2,10}大学(?!生)(?:化学与分子工程学院|化学化工学院|化学科学学院|化学学院|化学系|材料科学与工程学院|材料学院|药学院|理学院|国家级实验教学示范中心|化学实验教学中心|实验教学示范中心|实验教学中心|智慧教学实验室|重点实验室|实验室|课题组)*/g;

/**
 * Matches capitalized English university names (e.g. "Sample University",
 * "East China Normal University", "University of Science") without eating
 * leading capitalized prepositions/articles ("At", "In", "The", etc.).
 */
const EN_INSTITUTION_PATTERN =
  /\b(?:(?:(?!In\b|At\b|On\b|Of\b|To\b|By\b|For\b|From\b|With\b|The\b)[A-Z][a-z]+\s+){1,4}University|University\s+of\s+[A-Z][a-z]+(?:\s+(?:and\s+)?[A-Z][a-z]+){0,3})\b/g;

const WINDOWS_USER_HOME_PATTERN = /^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i;
const POSIX_USER_HOME_PATTERN = /^\/(?:Users|home)\/[^/]+/;
const WINDOWS_DRIVE_ROOT_PATTERN = /^[A-Za-z]:[\\/]/;
const UNC_SHARE_ROOT_PATTERN = /^\\\\[^\\/]+[\\/][^\\/]+/;

let currentState: BlindReviewState = Object.freeze({
  enabled: false,
  customTerms: Object.freeze([]),
});

const listeners = new Set<() => void>();

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeTermsList(terms?: readonly string[]): string[] {
  if (!terms || terms.length === 0) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of terms) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.replace(/\0/g, "").trim().slice(0, MAX_BLIND_REVIEW_TERM_LENGTH);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    normalized.push(cleaned);
    if (normalized.length >= MAX_BLIND_REVIEW_TERMS) break;
  }
  return normalized;
}

/**
 * Parses comma / Chinese pause-comma / semicolon / newline delimited custom
 * blind-review terms into a deduplicated, schema-safe string array.
 */
export function parseBlindReviewTerms(rawInput: string): string[] {
  if (!rawInput) return [];
  return normalizeTermsList(rawInput.split(/[,，、;；\r\n]+/));
}

/**
 * Formats stored custom blind-review terms for display in settings inputs.
 */
export function formatBlindReviewTerms(terms?: readonly string[]): string {
  return normalizeTermsList(terms).join("、");
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function resolveOptions(options?: AnonymizeOptions): {
  enabled: boolean;
  customTerms: readonly string[];
} {
  return {
    enabled: options?.enabled ?? currentState.enabled,
    customTerms:
      options?.customTerms !== undefined
        ? normalizeTermsList(options.customTerms)
        : currentState.customTerms,
  };
}

/**
 * Scrubs custom terms (sorted longest-first) and built-in Chinese/English
 * university/institution names when blind-review mode is active.
 */
export function anonymizeText(
  rawText: string,
  options?: AnonymizeOptions,
): string {
  if (!rawText) return rawText;
  const { enabled, customTerms } = resolveOptions(options);
  if (!enabled) return rawText;

  let result = rawText;

  if (customTerms.length > 0) {
    const sortedTerms = [...customTerms].sort((a, b) => b.length - a.length);
    for (const term of sortedTerms) {
      if (!term) continue;
      const escaped = escapeRegExp(term);
      if (/^[A-Za-z0-9_-]+$/.test(term)) {
        const flags = /^[A-Za-z]{1,2}$/.test(term) ? "g" : "gi";
        const pattern = new RegExp(`(?<![A-Za-z])${escaped}(?![A-Za-z])`, flags);
        result = result.replace(pattern, ANONYMIZED_CUSTOM_TERM);
      } else {
        const pattern = new RegExp(escaped, "gi");
        result = result.replace(pattern, ANONYMIZED_CUSTOM_TERM);
      }
    }
  }

  result = result.replace(CN_INSTITUTION_PATTERN, ANONYMIZED_INSTITUTION_ZH);
  result = result.replace(EN_INSTITUTION_PATTERN, ANONYMIZED_INSTITUTION_EN);
  return result;
}

/**
 * Scrubs local OS username profile roots (`C:\Users\<user>`, `/Users/<user>`,
 * `/home/<user>`), non-user machine drive paths (`D:\dir1\dir2\leaf`), and
 * any sensitive institution/custom terms inside folder or file names.
 */
export function anonymizePath(
  rawPath: string,
  options?: AnonymizeOptions,
): string {
  if (!rawPath) return rawPath;
  const { enabled, customTerms } = resolveOptions(options);
  if (!enabled) return rawPath;

  const trimmed = rawPath.trim();
  if (!trimmed) return rawPath;

  if (WINDOWS_USER_HOME_PATTERN.test(trimmed)) {
    const remainder = trimmed.replace(WINDOWS_USER_HOME_PATTERN, "");
    return `<USER_HOME>${anonymizeText(remainder, { enabled: true, customTerms })}`;
  }

  if (POSIX_USER_HOME_PATTERN.test(trimmed)) {
    const remainder = trimmed.replace(POSIX_USER_HOME_PATTERN, "");
    return `<USER_HOME>${anonymizeText(remainder, { enabled: true, customTerms })}`;
  }

  if (WINDOWS_DRIVE_ROOT_PATTERN.test(trimmed)) {
    const sep = trimmed.includes("\\") ? "\\" : "/";
    const withoutTrailing = trimmed.replace(/[\\/]+$/, "");
    const afterDrive = withoutTrailing.replace(/^[A-Za-z]:[\\/]+/, "");
    if (!afterDrive) {
      return `<WORKSPACE>${sep}`;
    }
    const parts = afterDrive.split(/[\\/]/).filter(Boolean);
    const leaf = parts.at(-1) ?? afterDrive;
    return `<WORKSPACE>${sep}${anonymizeText(leaf, { enabled: true, customTerms })}`;
  }

  if (UNC_SHARE_ROOT_PATTERN.test(trimmed)) {
    const sep = trimmed.includes("\\") ? "\\" : "/";
    const withoutTrailing = trimmed.replace(/[\\/]+$/, "");
    const parts = withoutTrailing.split(/[\\/]/).filter(Boolean);
    const leaf = parts.length > 2 ? parts.at(-1)! : "";
    return leaf
      ? `<WORKSPACE>${sep}${anonymizeText(leaf, { enabled: true, customTerms })}`
      : `<WORKSPACE>${sep}`;
  }

  return anonymizeText(rawPath, { enabled: true, customTerms });
}

function extractBasename(folderPath: string): string {
  const trimmed = folderPath.trim().replace(/[\\/]+$/, "");
  if (!trimmed) return "";
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? trimmed;
}

/**
 * Extracts a display-safe folder basename and scrubs any sensitive terms.
 * Falls back to `"项目本地目录"` if the basename itself is empty or fully redacted.
 */
export function anonymizeFolderLabel(
  folderPath: string,
  options?: AnonymizeOptions,
): string {
  const { enabled, customTerms } = resolveOptions(options);
  const basename = extractBasename(folderPath);
  if (!enabled) return basename || folderPath.trim();
  if (!basename) return ANONYMIZED_FOLDER_FALLBACK;
  const scrubbed = anonymizeText(basename, {
    enabled: true,
    customTerms,
  }).trim();
  if (!scrubbed || scrubbed === ANONYMIZED_CUSTOM_TERM) {
    return ANONYMIZED_FOLDER_FALLBACK;
  }
  return scrubbed;
}

export function getBlindReviewState(): BlindReviewState {
  return currentState;
}

export function setBlindReviewState(next: {
  enabled: boolean;
  customTerms?: readonly string[];
}): void {
  const nextEnabled = Boolean(next.enabled);
  const nextTerms = normalizeTermsList(next.customTerms);
  if (
    currentState.enabled === nextEnabled &&
    arraysEqual(currentState.customTerms, nextTerms)
  ) {
    return;
  }
  currentState = Object.freeze({
    enabled: nextEnabled,
    customTerms: Object.freeze(nextTerms),
  });
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeBlindReviewState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
