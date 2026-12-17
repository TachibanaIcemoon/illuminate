import type {
  LiteratureWatchDigest,
  LiteratureWatchKind,
  LiteratureWatchSubscription,
} from "../../shared/literature/advancedLookupContracts";
import { cleanDisplayDoi, normalizeDoi } from "../../shared/literature/dedup";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import { DEFAULT_PROJECT_ID, projectStorageKey } from "../projects/types";
import {
  clearBrandedStorage,
  readBrandedStorage,
} from "../workbench/brandStorage";

export const DEFAULT_WATCH_INTERVAL_HOURS = 168;
const INITIAL_DIGEST_HIGHLIGHT_LIMIT = 3;
const DEFAULT_WATCH_LOOKUP_LIMIT = 15;

const fallbackWatchMemoryStore = new Map<string, string>();

const WATCH_KIND_LABELS: Readonly<Record<LiteratureWatchKind, string>> = {
  topic: "课题关键词",
  author: "学者 / ORCID",
  journal: "期刊 / ISSN",
};

const DASHED_ORCID_PATTERN = /\b(\d{4}-\d{4}-\d{4}-\d{3}[\dXx])\b/;
const COMPACT_ORCID_PATTERN =
  /(?:orcid\.org\/|orcid\s*[:：]\s*|^)(000\d)(\d{4})(\d{4})(\d{3}[\dXx])(?:\b|$)/i;

const DASHED_ISSN_PATTERN = /\b(\d{4}-\d{3}[\dXx])\b/;
const COMPACT_ISSN_PATTERN =
  /(?:^|\b)(?:e?-?issn\s*[:：]?\s*)(\d{4})(\d{3}[\dXx])\b|^(\d{4})(\d{3}[\dXx])$/i;

function normalizeProjectId(projectId: string): string {
  const trimmed = (projectId ?? "").trim();
  return trimmed || DEFAULT_PROJECT_ID;
}

function subscriptionsStorageKey(projectId: string): string {
  return projectStorageKey(
    `literature-watch-subscriptions.${normalizeProjectId(projectId)}`,
  );
}

function digestStorageKey(projectId: string): string {
  return projectStorageKey(
    `literature-watch-digest.${normalizeProjectId(projectId)}`,
  );
}

function getUsableLocalStorage(): Storage | undefined {
  try {
    const storage = globalThis.localStorage;
    if (
      storage &&
      typeof storage.getItem === "function" &&
      typeof storage.setItem === "function" &&
      typeof storage.removeItem === "function"
    ) {
      storage.getItem("__illuminate_watch_probe__");
      return storage;
    }
  } catch {
    /* Pure Node environment or restricted storage -> fall back to in-memory map. */
  }
  return undefined;
}

function readPersistedJson(key: string): string | null {
  const storage = getUsableLocalStorage();
  if (storage) {
    try {
      return readBrandedStorage(storage, key);
    } catch {
      /* Fall back to in-memory store if storage read throws. */
    }
  }
  return fallbackWatchMemoryStore.get(key) ?? null;
}

function writePersistedJson(key: string, value: string | null): void {
  const storage = getUsableLocalStorage();
  if (storage) {
    try {
      if (value === null) {
        clearBrandedStorage(storage, key);
        fallbackWatchMemoryStore.delete(key);
      } else {
        storage.setItem(key, value);
      }
      return;
    } catch {
      /* Fall back to in-memory copy when storage quota is exceeded. */
    }
  }

  if (value === null) {
    fallbackWatchMemoryStore.delete(key);
  } else {
    fallbackWatchMemoryStore.set(key, value);
  }
}

export function clearProjectWatchStore(projectId?: string): void {
  if (projectId === undefined) {
    const keys = [...fallbackWatchMemoryStore.keys()];
    fallbackWatchMemoryStore.clear();
    const storage = getUsableLocalStorage();
    if (storage) {
      for (const k of keys) {
        try {
          clearBrandedStorage(storage, k);
        } catch {
          /* ignore */
        }
      }
    }
    return;
  }
  writePersistedJson(subscriptionsStorageKey(projectId), null);
  writePersistedJson(digestStorageKey(projectId), null);
}

function generateWatchSubscriptionId(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === "function") {
    return `watch-${randomUUID.call(globalThis.crypto)}`;
  }
  return `watch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeTitleForWatchKey(rawTitle: string): string {
  return (rawTitle ?? "")
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^>]*)?>/g, " ")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Computes the canonical paper identity key (`doi:<normDoi>` or `title:<normTitle>`)
 * used for incremental watch diffing across public lookup runs.
 */
export function getCanonicalWatchPaperKey(
  item: Pick<PublicLookupPaperItem, "doi" | "title"> & { readonly id?: string },
): string {
  const normDoi = normalizeDoi(item.doi);
  if (normDoi) {
    return `doi:${normDoi}`;
  }
  const normTitle = normalizeTitleForWatchKey(item.title);
  if (normTitle) {
    return `title:${normTitle}`;
  }
  const fallback = normalizeTitleForWatchKey(item.id ?? "") || "untitled";
  return `title:${fallback}`;
}

function normalizeStoredPaperKey(rawKey: string): string {
  const trimmed = (rawKey ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("doi:")) {
    const normDoi = normalizeDoi(trimmed.slice(4));
    return normDoi ? `doi:${normDoi}` : "";
  }
  if (trimmed.toLowerCase().startsWith("title:")) {
    const normTitle = normalizeTitleForWatchKey(trimmed.slice(6));
    return normTitle ? `title:${normTitle}` : "";
  }
  const asDoi = normalizeDoi(trimmed);
  if (/^10\.\d{4,9}\//.test(asDoi)) {
    return `doi:${asDoi}`;
  }
  const asTitle = normalizeTitleForWatchKey(trimmed);
  return asTitle ? `title:${asTitle}` : "";
}

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const clean = val.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function isValidWatchKind(value: unknown): value is LiteratureWatchKind {
  return value === "topic" || value === "author" || value === "journal";
}

function sanitizeSubscription(
  raw: unknown,
  expectedProjectId: string,
): LiteratureWatchSubscription | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Partial<LiteratureWatchSubscription>;
  if (typeof rec.id !== "string" || !rec.id.trim()) return undefined;
  if (!isValidWatchKind(rec.kind)) return undefined;
  if (typeof rec.queryOrIdentifier !== "string") return undefined;

  const queryOrIdentifier = rec.queryOrIdentifier.trim();
  if (!queryOrIdentifier) return undefined;

  const label =
    typeof rec.label === "string" && rec.label.trim()
      ? rec.label.trim()
      : queryOrIdentifier;
  const intervalHours =
    typeof rec.intervalHours === "number" &&
    Number.isFinite(rec.intervalHours) &&
    rec.intervalHours > 0
      ? rec.intervalHours
      : DEFAULT_WATCH_INTERVAL_HOURS;
  const createdAt =
    typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt)
      ? rec.createdAt
      : 0;
  const lastCheckedAt =
    typeof rec.lastCheckedAt === "number" && Number.isFinite(rec.lastCheckedAt)
      ? rec.lastCheckedAt
      : undefined;
  const knownPaperKeys = Array.isArray(rec.knownPaperKeys)
    ? dedupeStrings(
        rec.knownPaperKeys
          .filter((k): k is string => typeof k === "string")
          .map(normalizeStoredPaperKey),
      )
    : [];
  const unreadNewCount =
    typeof rec.unreadNewCount === "number" &&
    Number.isFinite(rec.unreadNewCount) &&
    rec.unreadNewCount >= 0
      ? Math.floor(rec.unreadNewCount)
      : 0;
  const latestNewItems = Array.isArray(rec.latestNewItems)
    ? (rec.latestNewItems.filter(
        (it) =>
          Boolean(
            it &&
              typeof it === "object" &&
              typeof (it as PublicLookupPaperItem).title === "string",
          ),
      ) as PublicLookupPaperItem[])
    : [];

  return {
    id: rec.id.trim(),
    projectId:
      typeof rec.projectId === "string" && rec.projectId.trim()
        ? rec.projectId.trim()
        : expectedProjectId,
    kind: rec.kind,
    label,
    queryOrIdentifier,
    enabled: typeof rec.enabled === "boolean" ? rec.enabled : true,
    intervalHours,
    createdAt,
    ...(lastCheckedAt !== undefined ? { lastCheckedAt } : {}),
    knownPaperKeys,
    unreadNewCount,
    latestNewItems,
  };
}

function saveWatchSubscriptions(
  projectId: string,
  subscriptions: readonly LiteratureWatchSubscription[],
): void {
  const key = subscriptionsStorageKey(projectId);
  if (subscriptions.length === 0) {
    writePersistedJson(key, null);
    return;
  }
  writePersistedJson(key, JSON.stringify(subscriptions));
}

export function listWatchSubscriptions(
  projectId: string,
): LiteratureWatchSubscription[] {
  const normProjectId = normalizeProjectId(projectId);
  const raw = readPersistedJson(subscriptionsStorageKey(normProjectId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: LiteratureWatchSubscription[] = [];
    for (const entry of parsed) {
      const sanitized = sanitizeSubscription(entry, normProjectId);
      if (sanitized) result.push(sanitized);
    }
    return result;
  } catch {
    return [];
  }
}

export function upsertWatchSubscription(input: {
  id?: string;
  projectId: string;
  kind: LiteratureWatchKind;
  label: string;
  queryOrIdentifier: string;
  enabled?: boolean;
  intervalHours?: number;
  seedKnownItems?: readonly PublicLookupPaperItem[];
}): LiteratureWatchSubscription {
  const normProjectId = normalizeProjectId(input.projectId);
  const kind: LiteratureWatchKind = isValidWatchKind(input.kind)
    ? input.kind
    : "topic";
  const queryOrIdentifier = input.queryOrIdentifier
    .trim()
    .replace(/\s+/g, " ");
  const label = input.label.trim() || queryOrIdentifier;
  const validInterval =
    typeof input.intervalHours === "number" &&
    Number.isFinite(input.intervalHours) &&
    input.intervalHours > 0
      ? input.intervalHours
      : undefined;

  const seededKeys = dedupeStrings(
    (input.seedKnownItems ?? []).map((item) => getCanonicalWatchPaperKey(item)),
  );

  const existingList = listWatchSubscriptions(normProjectId);
  const requestedId = input.id?.trim();

  const matchIndex = requestedId
    ? existingList.findIndex((sub) => sub.id === requestedId)
    : existingList.findIndex(
        (sub) =>
          sub.kind === kind &&
          sub.queryOrIdentifier.toLowerCase() ===
            queryOrIdentifier.toLowerCase(),
      );

  if (matchIndex !== -1) {
    const prev = existingList[matchIndex]!;
    const updated: LiteratureWatchSubscription = {
      ...prev,
      projectId: normProjectId,
      kind,
      label,
      queryOrIdentifier,
      enabled: input.enabled ?? prev.enabled,
      intervalHours: validInterval ?? prev.intervalHours,
      knownPaperKeys: dedupeStrings([...prev.knownPaperKeys, ...seededKeys]),
    };
    const nextList = [...existingList];
    nextList[matchIndex] = updated;
    saveWatchSubscriptions(normProjectId, nextList);
    return updated;
  }

  const created: LiteratureWatchSubscription = {
    id: requestedId || generateWatchSubscriptionId(),
    projectId: normProjectId,
    kind,
    label,
    queryOrIdentifier,
    enabled: input.enabled ?? true,
    intervalHours: validInterval ?? DEFAULT_WATCH_INTERVAL_HOURS,
    createdAt: Date.now(),
    knownPaperKeys: seededKeys,
    unreadNewCount: 0,
    latestNewItems: [],
  };

  saveWatchSubscriptions(normProjectId, [...existingList, created]);
  return created;
}

export function deleteWatchSubscription(
  projectId: string,
  subscriptionId: string,
): void {
  const normProjectId = normalizeProjectId(projectId);
  const targetId = (subscriptionId ?? "").trim();
  if (!targetId) return;
  const existing = listWatchSubscriptions(normProjectId);
  const filtered = existing.filter((sub) => sub.id !== targetId);
  if (filtered.length !== existing.length) {
    saveWatchSubscriptions(normProjectId, filtered);
  }
}

export function markWatchSubscriptionRead(
  projectId: string,
  subscriptionId: string,
): void {
  const normProjectId = normalizeProjectId(projectId);
  const targetId = (subscriptionId ?? "").trim();
  if (!targetId) return;
  const existing = listWatchSubscriptions(normProjectId);
  let changed = false;
  const nextList = existing.map((sub) => {
    if (sub.id !== targetId) return sub;
    if (sub.unreadNewCount === 0) return sub;
    changed = true;
    return {
      ...sub,
      unreadNewCount: 0,
    };
  });
  if (changed) {
    saveWatchSubscriptions(normProjectId, nextList);
  }
}

function extractOrcidAndNameHint(raw: string): {
  readonly orcid?: string;
  readonly nameHint: string;
} {
  let orcid: string | undefined;
  const dashedMatch = DASHED_ORCID_PATTERN.exec(raw);
  if (dashedMatch?.[1]) {
    orcid = dashedMatch[1].toUpperCase();
  } else {
    const compactMatch = COMPACT_ORCID_PATTERN.exec(raw);
    if (compactMatch?.[1] && compactMatch[2] && compactMatch[3] && compactMatch[4]) {
      orcid = `${compactMatch[1]}-${compactMatch[2]}-${compactMatch[3]}-${compactMatch[4].toUpperCase()}`;
    }
  }

  let remainder = raw
    .replace(/https?:\/\/(?:www\.)?orcid\.org\/[^\s)]+/gi, " ")
    .replace(DASHED_ORCID_PATTERN, " ")
    .replace(/\b000\d{12}[\dXx]\b/g, " ")
    .replace(/\borcid\s*[:：]?\s*/gi, " ")
    .replace(/^(?:author|researcher|作者|学者)\s*[:：]\s*/i, " ")
    .replace(/[()[\]{}<>|,;，；]+/g, " ")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (remainder.length < 2) {
    remainder = "";
  }
  return { orcid, nameHint: remainder };
}

function extractIssnAndJournalHint(raw: string): {
  readonly issn?: string;
  readonly journalHint: string;
} {
  let issn: string | undefined;
  const dashedMatch = DASHED_ISSN_PATTERN.exec(raw);
  if (dashedMatch?.[1]) {
    issn = dashedMatch[1].toUpperCase();
  } else {
    const compactMatch = COMPACT_ISSN_PATTERN.exec(raw.trim());
    const p1 = compactMatch?.[1] ?? compactMatch?.[3];
    const p2 = compactMatch?.[2] ?? compactMatch?.[4];
    if (p1 && p2) {
      issn = `${p1}-${p2.toUpperCase()}`;
    }
  }

  let remainder = raw
    .replace(DASHED_ISSN_PATTERN, " ")
    .replace(/\be?-?issn\s*[:：]?\s*\d{4}\d{3}[\dXx]\b/gi, " ")
    .replace(/\be?-?issn\s*[:：]?\s*/gi, " ")
    .replace(/^(?:journal|venue|期刊)\s*[:：]\s*/i, " ")
    .replace(/[()[\]{}<>|,;，；]+/g, " ")
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (issn && /^\d{4}\d{3}[\dXx]$/i.test(remainder)) {
    remainder = "";
  }
  if (remainder.length < 2) {
    remainder = "";
  }
  return { issn, journalHint: remainder };
}

export function buildWatchLookupQuery(
  sub: Pick<LiteratureWatchSubscription, "kind" | "queryOrIdentifier">,
): { query: string; expandedQueries: string[] } {
  const q = (sub.queryOrIdentifier ?? "").trim().replace(/\s+/g, " ");
  if (!q) {
    return { query: "", expandedQueries: [] };
  }

  if (sub.kind === "topic") {
    return {
      query: q,
      expandedQueries: [q],
    };
  }

  if (sub.kind === "author") {
    const { orcid, nameHint } = extractOrcidAndNameHint(q);
    if (orcid) {
      const expanded = dedupeStrings([
        orcid,
        `${orcid}[auid]`,
        `AUTHORID:"${orcid}"`,
        ...(nameHint ? [nameHint] : []),
      ]);
      return {
        query: orcid,
        expandedQueries: expanded,
      };
    }

    const cleanName = nameHint || q.replace(/^["']+|[/"']+$/g, "").trim();
    const quotedFree = cleanName.replace(/"/g, "");
    return {
      query: cleanName,
      expandedQueries: dedupeStrings([
        cleanName,
        `"${quotedFree}"[Author]`,
        `AUTH:"${quotedFree}"`,
      ]),
    };
  }

  // sub.kind === "journal"
  const { issn, journalHint } = extractIssnAndJournalHint(q);
  if (issn) {
    const expanded = dedupeStrings([
      issn,
      `${issn}[jour]`,
      `ISSN:"${issn}"`,
      ...(journalHint ? [journalHint] : []),
    ]);
    return {
      query: issn,
      expandedQueries: expanded,
    };
  }

  const cleanJournal = journalHint || q.replace(/^["']+|["']+$/g, "").trim();
  const quotedFree = cleanJournal.replace(/"/g, "");
  return {
    query: cleanJournal,
    expandedQueries: dedupeStrings([
      cleanJournal,
      `"${quotedFree}"[jour]`,
      `JOURNAL:"${quotedFree}"`,
    ]),
  };
}

function isSubscriptionDue(
  sub: LiteratureWatchSubscription,
  now: number,
  forceAll: boolean,
): boolean {
  if (!sub.enabled) return false;
  if (forceAll) return true;
  if (sub.lastCheckedAt === undefined) return true;
  const intervalMs = sub.intervalHours * 3_600_000;
  return now - sub.lastCheckedAt >= intervalMs;
}

function selectInitialHighlightItems(
  items: readonly PublicLookupPaperItem[],
  limit: number,
): PublicLookupPaperItem[] {
  if (items.length <= limit) return [...items];
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const yearA = a.item.year ?? -1;
      const yearB = b.item.year ?? -1;
      if (yearB !== yearA) return yearB - yearA;
      return a.index - b.index;
    })
    .slice(0, limit)
    .map((entry) => entry.item);
}

function formatPaperDigestBullet(
  item: PublicLookupPaperItem,
  index: number,
): string {
  const hasRetraction =
    Boolean(item.isRetracted) ||
    Boolean(
      item.editorialAlerts?.some(
        (a) => a.kind === "retracted" || a.kind === "withdrawn",
      ),
    );
  const editorialLabels = dedupeStrings(
    (item.editorialAlerts ?? []).map((a) => a.label),
  );

  const badges: string[] = [];
  if (hasRetraction) {
    const detail =
      editorialLabels.length > 0 ? `（${editorialLabels.join("；")}）` : "";
    badges.push(`⚠️ **【撤稿预警 / RETRACTED${detail}】**`);
  } else if (editorialLabels.length > 0) {
    badges.push(`⚠️ **【编辑部声明：${editorialLabels.join("；")}】**`);
  }

  if (item.isOpenAccess) {
    badges.push("`[OA 开放获取]`");
  } else {
    badges.push("`[非OA]`");
  }

  if (item.isPreprint) {
    badges.push("`[预印本]`");
  }

  const displayDoi = cleanDisplayDoi(item.doi);
  const journalLabel = item.journal?.trim() || "未知期刊/来源";
  const yearLabel = item.year !== undefined ? `${item.year}` : "年份未详";
  const authorsLabel =
    item.authors.length === 0
      ? "作者未详"
      : item.authors.length <= 4
        ? item.authors.join(", ")
        : `${item.authors.slice(0, 4).join(", ")} 等`;

  const doiSegment = displayDoi
    ? `DOI: \`${displayDoi}\` (https://doi.org/${displayDoi})`
    : item.url
      ? `链接: ${item.url}`
      : "DOI: 暂无";

  const lines: string[] = [
    `${index + 1}. ${badges.join(" ")} **${item.title.trim()}**`,
    `   - 期刊/年份：*${journalLabel}* (${yearLabel}) | 作者：${authorsLabel}`,
    `   - ${doiSegment}`,
  ];

  return lines.join("\n");
}

function formatProjectWatchDigestMarkdown(params: {
  readonly projectId: string;
  readonly generatedAt: number;
  readonly totalSubscriptionsChecked: number;
  readonly totalNewCount: number;
  readonly entries: LiteratureWatchDigest["entries"];
}): string {
  const isoTimestamp = new Date(params.generatedAt).toISOString();
  const lines: string[] = [
    "# 《项目课题追踪新文献简报》",
    "",
    `- **项目标识**：\`${params.projectId}\``,
    `- **生成时间**：${isoTimestamp}`,
    `- **巡检统计**：共巡检 **${params.totalSubscriptionsChecked}** 项订阅，发现新增文献 **${params.totalNewCount}** 篇`,
    "",
  ];

  if (params.totalSubscriptionsChecked === 0) {
    lines.push("> 当前暂无到期或已启用的追踪订阅。");
    return lines.join("\n");
  }

  if (params.totalNewCount === 0) {
    lines.push(
      "> 本次巡检未发现新增发表文献（所有检索结果均已记录在已知文献指纹库中）。",
    );
    lines.push("");
    for (const entry of params.entries) {
      lines.push(
        `- [${WATCH_KIND_LABELS[entry.kind]}] **${entry.label}**：无新增`,
      );
    }
    return lines.join("\n");
  }

  for (const entry of params.entries) {
    const kindLabel = WATCH_KIND_LABELS[entry.kind];
    lines.push(
      `## [${kindLabel}] ${entry.label}（新增 ${entry.newItems.length} 篇）`,
    );
    lines.push("");
    if (entry.newItems.length === 0) {
      lines.push("- 本周期无新增文献。");
      lines.push("");
      continue;
    }
    for (let i = 0; i < entry.newItems.length; i += 1) {
      lines.push(formatPaperDigestBullet(entry.newItems[i]!, i));
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd();
}

export async function runProjectWatchDigestCheck(options: {
  projectId: string;
  forceAll?: boolean;
  lookupFn: (req: {
    query: string;
    expandedQueries?: string[];
    limit?: number;
  }) => Promise<{ items: PublicLookupPaperItem[] }>;
}): Promise<LiteratureWatchDigest> {
  const normProjectId = normalizeProjectId(options.projectId);
  const forceAll = Boolean(options.forceAll);
  const checkStartedAt = Date.now();

  const currentSubs = listWatchSubscriptions(normProjectId);
  const updatedSubs: LiteratureWatchSubscription[] = [];
  const digestEntries: Array<{
    readonly subscriptionId: string;
    readonly label: string;
    readonly kind: LiteratureWatchKind;
    readonly newItems: readonly PublicLookupPaperItem[];
  }> = [];

  let totalSubscriptionsChecked = 0;
  let totalNewCount = 0;

  for (const sub of currentSubs) {
    if (!isSubscriptionDue(sub, checkStartedAt, forceAll)) {
      updatedSubs.push(sub);
      continue;
    }

    totalSubscriptionsChecked += 1;
    const { query, expandedQueries } = buildWatchLookupQuery(sub);
    const response = query
      ? await options.lookupFn({
          query,
          expandedQueries,
          limit: DEFAULT_WATCH_LOOKUP_LIMIT,
        })
      : { items: [] };

    const uniqueReturned: Array<{
      readonly key: string;
      readonly item: PublicLookupPaperItem;
    }> = [];
    const seenBatchKeys = new Set<string>();
    for (const rawItem of response?.items ?? []) {
      if (!rawItem || typeof rawItem.title !== "string") continue;
      const key = getCanonicalWatchPaperKey(rawItem);
      if (seenBatchKeys.has(key)) continue;
      seenBatchKeys.add(key);
      uniqueReturned.push({ key, item: rawItem });
    }

    const isBrandNewSubscription = sub.knownPaperKeys.length === 0;
    let newItems: PublicLookupPaperItem[];
    let nextKnownKeys: string[];

    if (isBrandNewSubscription) {
      newItems = selectInitialHighlightItems(
        uniqueReturned.map((entry) => entry.item),
        INITIAL_DIGEST_HIGHLIGHT_LIMIT,
      );
      nextKnownKeys = uniqueReturned.map((entry) => entry.key);
    } else {
      const knownSet = new Set(
        sub.knownPaperKeys.map(normalizeStoredPaperKey).filter(Boolean),
      );
      newItems = [];
      nextKnownKeys = [...knownSet];
      for (const entry of uniqueReturned) {
        if (!knownSet.has(entry.key)) {
          knownSet.add(entry.key);
          nextKnownKeys.push(entry.key);
          newItems.push(entry.item);
        }
      }
    }

    const checkedNow = Date.now();
    const updatedSub: LiteratureWatchSubscription = {
      ...sub,
      lastCheckedAt: checkedNow,
      knownPaperKeys: nextKnownKeys,
      unreadNewCount: sub.unreadNewCount + newItems.length,
      latestNewItems: newItems,
    };

    updatedSubs.push(updatedSub);
    totalNewCount += newItems.length;
    digestEntries.push({
      subscriptionId: sub.id,
      label: sub.label,
      kind: sub.kind,
      newItems,
    });
  }

  if (totalSubscriptionsChecked > 0) {
    saveWatchSubscriptions(normProjectId, updatedSubs);
  }

  const generatedAt = Date.now();
  const digest: LiteratureWatchDigest = {
    projectId: normProjectId,
    generatedAt,
    totalSubscriptionsChecked,
    totalNewCount,
    entries: digestEntries,
    digestMarkdown: formatProjectWatchDigestMarkdown({
      projectId: normProjectId,
      generatedAt,
      totalSubscriptionsChecked,
      totalNewCount,
      entries: digestEntries,
    }),
  };

  writePersistedJson(digestStorageKey(normProjectId), JSON.stringify(digest));
  return digest;
}

export function getLatestProjectWatchDigest(
  projectId: string,
): LiteratureWatchDigest | undefined {
  const normProjectId = normalizeProjectId(projectId);
  const raw = readPersistedJson(digestStorageKey(normProjectId));
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<LiteratureWatchDigest> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.projectId !== "string" ||
      typeof parsed.generatedAt !== "number" ||
      typeof parsed.totalSubscriptionsChecked !== "number" ||
      typeof parsed.totalNewCount !== "number" ||
      !Array.isArray(parsed.entries) ||
      typeof parsed.digestMarkdown !== "string"
    ) {
      return undefined;
    }
    return parsed as LiteratureWatchDigest;
  } catch {
    return undefined;
  }
}
