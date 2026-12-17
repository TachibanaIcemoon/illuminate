import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGACY_DOCUMENT_BRAND } from "../../shared/legacy-format";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  DEFAULT_WATCH_INTERVAL_HOURS,
  buildWatchLookupQuery,
  clearProjectWatchStore,
  deleteWatchSubscription,
  getCanonicalWatchPaperKey,
  getLatestProjectWatchDigest,
  listWatchSubscriptions,
  markWatchSubscriptionRead,
  runProjectWatchDigestCheck,
  upsertWatchSubscription,
} from "./topicWatchStore";

function makeLookupPaper(
  overrides: Partial<PublicLookupPaperItem> & { id: string; title: string },
): PublicLookupPaperItem {
  return {
    authors: ["David W. C. MacMillan", "Alice Chen"],
    year: 2026,
    journal: "Journal of the American Chemical Society",
    isOpenAccess: true,
    fullTextSnippets: [],
    matchedSources: ["openalex", "crossref"],
    matchedQueries: ["photoredox catalysis"],
    relevanceScore: 88,
    ...overrides,
  };
}

describe("topicWatchStore (Direction 4 Core Engine)", () => {
  beforeEach(() => {
    clearProjectWatchStore();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    clearProjectWatchStore();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("Subscription CRUD & Storage Fallback (Node in-memory + localStorage + brandStorage)", () => {
    it("persists, updates, marks read, and deletes subscriptions in pure Node with zero DOM localStorage", () => {
      // Simulate pure Node environment without usable localStorage
      vi.stubGlobal("localStorage", undefined);

      expect(listWatchSubscriptions("proj-node")).toEqual([]);
      expect(getLatestProjectWatchDigest("proj-node")).toBeUndefined();

      const seededItem = makeLookupPaper({
        id: "seed-1",
        title: "Metallaphotoredox C(sp3)-C(sp2) Cross-Coupling",
        doi: "https://doi.org/10.1021/jacs.5c00101",
      });

      const created = upsertWatchSubscription({
        projectId: "proj-node",
        kind: "topic",
        label: "光氧化还原交叉偶联",
        queryOrIdentifier: "  metallaphotoredox   cross-coupling ",
        seedKnownItems: [seededItem],
      });

      expect(created.id).toMatch(/^watch-/);
      expect(created.projectId).toBe("proj-node");
      expect(created.kind).toBe("topic");
      expect(created.label).toBe("光氧化还原交叉偶联");
      expect(created.queryOrIdentifier).toBe("metallaphotoredox cross-coupling");
      expect(created.enabled).toBe(true);
      expect(created.intervalHours).toBe(DEFAULT_WATCH_INTERVAL_HOURS);
      expect(created.knownPaperKeys).toEqual(["doi:10.1021/jacs.5c00101"]);
      expect(created.unreadNewCount).toBe(0);
      expect(created.latestNewItems).toEqual([]);

      // Upserting same kind + query without id deduplicates and merges knownPaperKeys
      const secondSeed = makeLookupPaper({
        id: "seed-2",
        title: "Enantioselective Nickel Photoredox Catalysis!",
      });
      const deduplicated = upsertWatchSubscription({
        projectId: "proj-node",
        kind: "topic",
        label: "光催化镍偶联（更新标签）",
        queryOrIdentifier: "METALLAPHOTOREDOX CROSS-COUPLING",
        intervalHours: 24,
        seedKnownItems: [secondSeed],
      });

      expect(deduplicated.id).toBe(created.id);
      expect(deduplicated.label).toBe("光催化镍偶联（更新标签）");
      expect(deduplicated.intervalHours).toBe(24);
      expect(deduplicated.knownPaperKeys).toEqual([
        "doi:10.1021/jacs.5c00101",
        "title:enantioselective nickel photoredox catalysis",
      ]);

      // Isolation across projects
      upsertWatchSubscription({
        projectId: "proj-other",
        kind: "journal",
        label: "JACS",
        queryOrIdentifier: "0002-7863",
      });
      expect(listWatchSubscriptions("proj-node")).toHaveLength(1);
      expect(listWatchSubscriptions("proj-other")).toHaveLength(1);

      // Delete subscription
      deleteWatchSubscription("proj-node", created.id);
      expect(listWatchSubscriptions("proj-node")).toEqual([]);
      expect(listWatchSubscriptions("proj-other")).toHaveLength(1);
    });

    it("supports localStorage persistence and legacy brandStorage key migration", () => {
      const backing = new Map<string, string>();
      const mockStorage: Storage = {
        get length() {
          return backing.size;
        },
        clear: () => backing.clear(),
        getItem: (key: string) => backing.get(key) ?? null,
        key: (index: number) => [...backing.keys()][index] ?? null,
        removeItem: (key: string) => {
          backing.delete(key);
        },
        setItem: (key: string, val: string) => {
          backing.set(key, val);
        },
      };
      vi.stubGlobal("localStorage", mockStorage);

      const legacyPrefix = LEGACY_DOCUMENT_BRAND.toLowerCase();
      const legacyKey = `${legacyPrefix}.literature-watch-subscriptions.proj-legacy`;
      backing.set(
        legacyKey,
        JSON.stringify([
          {
            id: "watch-legacy-1",
            projectId: "proj-legacy",
            kind: "author",
            label: "MacMillan Group",
            queryOrIdentifier: "0000-0001-6447-0587",
            enabled: true,
            intervalHours: 72,
            createdAt: 1_700_000_000_000,
            knownPaperKeys: ["DOI:https://doi.org/10.1126/SCIENCE.1234567"],
            unreadNewCount: 2,
            latestNewItems: [],
          },
        ]),
      );

      const migrated = listWatchSubscriptions("proj-legacy");
      expect(migrated).toHaveLength(1);
      expect(migrated[0]?.id).toBe("watch-legacy-1");
      expect(migrated[0]?.knownPaperKeys).toEqual([
        "doi:10.1126/science.1234567",
      ]);
      expect(migrated[0]?.unreadNewCount).toBe(2);

      // Should have migrated into branded illuminate.* key via readBrandedStorage
      expect(
        backing.has("illuminate.literature-watch-subscriptions.proj-legacy"),
      ).toBe(true);

      markWatchSubscriptionRead("proj-legacy", "watch-legacy-1");
      expect(listWatchSubscriptions("proj-legacy")[0]?.unreadNewCount).toBe(0);

      deleteWatchSubscription("proj-legacy", "watch-legacy-1");
      expect(listWatchSubscriptions("proj-legacy")).toEqual([]);
      expect(backing.has(legacyKey)).toBe(false);
      expect(
        backing.has("illuminate.literature-watch-subscriptions.proj-legacy"),
      ).toBe(false);
    });
  });

  describe("buildWatchLookupQuery (Topic / ORCID & Author / ISSN & Journal)", () => {
    it("formats topic watch queries as { query: q, expandedQueries: [q] }", () => {
      expect(
        buildWatchLookupQuery({
          kind: "topic",
          queryOrIdentifier: "  electrochemical CO2 reduction Cu catalyst  ",
        }),
      ).toEqual({
        query: "electrochemical CO2 reduction Cu catalyst",
        expandedQueries: ["electrochemical CO2 reduction Cu catalyst"],
      });
    });

    it("normalizes ORCID URLs, compact ORCIDs, and X-checksum ORCIDs for OpenAlex/Crossref/PubMed/EuropePMC", () => {
      const fromUrl = buildWatchLookupQuery({
        kind: "author",
        queryOrIdentifier: "https://orcid.org/0000-0002-1825-009x",
      });
      expect(fromUrl.query).toBe("0000-0002-1825-009X");
      expect(fromUrl.expandedQueries).toEqual([
        "0000-0002-1825-009X",
        "0000-0002-1825-009X[auid]",
        'AUTHORID:"0000-0002-1825-009X"',
      ]);

      const withResearcherName = buildWatchLookupQuery({
        kind: "author",
        queryOrIdentifier: "David W. C. MacMillan (ORCID: 0000-0001-6447-0587)",
      });
      expect(withResearcherName.query).toBe("0000-0001-6447-0587");
      expect(withResearcherName.expandedQueries).toContain("0000-0001-6447-0587");
      expect(withResearcherName.expandedQueries).toContain(
        "0000-0001-6447-0587[auid]",
      );
      expect(withResearcherName.expandedQueries).toContain(
        'AUTHORID:"0000-0001-6447-0587"',
      );
      expect(withResearcherName.expandedQueries).toContain(
        "David W. C. MacMillan",
      );
    });

    it("expands plain researcher names cleanly for OpenAlex/Crossref/PubMed/EuropePMC", () => {
      const byName = buildWatchLookupQuery({
        kind: "author",
        queryOrIdentifier: "Jin-Quan Yu",
      });
      expect(byName.query).toBe("Jin-Quan Yu");
      expect(byName.expandedQueries).toEqual([
        "Jin-Quan Yu",
        '"Jin-Quan Yu"[Author]',
        'AUTH:"Jin-Quan Yu"',
      ]);
    });

    it("normalizes ISSN (including X check digit and Journal+ISSN) and journal titles cleanly", () => {
      const byIssn = buildWatchLookupQuery({
        kind: "journal",
        queryOrIdentifier: "ISSN: 2522-574x",
      });
      expect(byIssn.query).toBe("2522-574X");
      expect(byIssn.expandedQueries).toEqual([
        "2522-574X",
        "2522-574X[jour]",
        'ISSN:"2522-574X"',
      ]);

      const combinedJournalIssn = buildWatchLookupQuery({
        kind: "journal",
        queryOrIdentifier: "Journal of the American Chemical Society (0002-7863)",
      });
      expect(combinedJournalIssn.query).toBe("0002-7863");
      expect(combinedJournalIssn.expandedQueries).toContain("0002-7863");
      expect(combinedJournalIssn.expandedQueries).toContain("0002-7863[jour]");
      expect(combinedJournalIssn.expandedQueries).toContain(
        "Journal of the American Chemical Society",
      );

      const byTitle = buildWatchLookupQuery({
        kind: "journal",
        queryOrIdentifier: "Nature Catalysis",
      });
      expect(byTitle.query).toBe("Nature Catalysis");
      expect(byTitle.expandedQueries).toEqual([
        "Nature Catalysis",
        '"Nature Catalysis"[jour]',
        'JOURNAL:"Nature Catalysis"',
      ]);
    });
  });

  describe("runProjectWatchDigestCheck & Weekly Digest Generation", () => {
    it("highlights top 3 recent items on brand-new subscription, records all returned keys, and only reports genuinely new deltas on subsequent runs", async () => {
      vi.stubGlobal("localStorage", undefined);
      const projectId = "proj-watch-delta";

      const sub = upsertWatchSubscription({
        projectId,
        kind: "topic",
        label: "不对称镍催化偶联",
        queryOrIdentifier: "asymmetric nickel cross-coupling",
        intervalHours: 24,
      });

      const initialBatch: PublicLookupPaperItem[] = [
        makeLookupPaper({
          id: "p1",
          title: "Classic Nickel Coupling 2022",
          doi: "10.1021/jacs.2c00001",
          year: 2022,
          isOpenAccess: false,
        }),
        makeLookupPaper({
          id: "p2",
          title: "Frontier Asymmetric Ni Catalysis 2026",
          doi: "https://doi.org/10.1021/JACS.6c00002",
          year: 2026,
          journal: "J. Am. Chem. Soc.",
          isOpenAccess: true,
        }),
        makeLookupPaper({
          id: "p3",
          title: "Retracted Ligand Study 2025",
          doi: "10.1002/anie.202500003",
          year: 2025,
          journal: "Angew. Chem. Int. Ed.",
          isOpenAccess: true,
          isRetracted: true,
          editorialAlerts: [
            {
              kind: "retracted",
              label: "Crossref 撤稿声明",
              source: "crossref",
            },
          ],
        }),
        makeLookupPaper({
          id: "p4",
          title: "Electro-Nickel Dual Catalysis 2025",
          year: 2025, // No DOI -> title:<normTitle> canonical key!
          journal: "Nature Catalysis",
          isOpenAccess: false,
        }),
        makeLookupPaper({
          id: "p5",
          title: "Early Mechanistic Study 2021",
          doi: "10.1039/d1sc00005a",
          year: 2021,
          isOpenAccess: true,
        }),
      ];

      const lookupFn = vi.fn().mockResolvedValue({ items: initialBatch });

      // 1st run on brand-new subscription (`knownPaperKeys.length === 0`):
      // - Top 3 recent items (2026, 2025, 2025) selected as initial digest highlights
      // - ALL 5 returned canonical keys recorded into `knownPaperKeys`
      const firstDigest = await runProjectWatchDigestCheck({
        projectId,
        lookupFn,
      });

      expect(lookupFn).toHaveBeenCalledTimes(1);
      expect(firstDigest.projectId).toBe(projectId);
      expect(firstDigest.totalSubscriptionsChecked).toBe(1);
      expect(firstDigest.totalNewCount).toBe(3);
      expect(firstDigest.entries).toHaveLength(1);
      expect(firstDigest.entries[0]?.newItems.map((it) => it.id)).toEqual([
        "p2",
        "p3",
        "p4",
      ]);

      // Verify Markdown report `《项目课题追踪新文献简报》` includes DOIs, journals, OA tags, and retraction warnings
      expect(firstDigest.digestMarkdown).toContain(
        "《项目课题追踪新文献简报》",
      );
      expect(firstDigest.digestMarkdown).toContain("10.1021/JACS.6c00002");
      expect(firstDigest.digestMarkdown).toContain("J. Am. Chem. Soc.");
      expect(firstDigest.digestMarkdown).toContain("Angew. Chem. Int. Ed.");
      expect(firstDigest.digestMarkdown).toContain("[OA 开放获取]");
      expect(firstDigest.digestMarkdown).toContain("[非OA]");
      expect(firstDigest.digestMarkdown).toContain("撤稿预警");
      expect(firstDigest.digestMarkdown).toContain("RETRACTED");

      // Verify persisted subscription state after 1st run
      const subsAfterRun1 = listWatchSubscriptions(projectId);
      expect(subsAfterRun1).toHaveLength(1);
      const subAfterRun1 = subsAfterRun1[0]!;
      expect(subAfterRun1.id).toBe(sub.id);
      expect(subAfterRun1.lastCheckedAt).toBeTypeOf("number");
      expect(subAfterRun1.unreadNewCount).toBe(3);
      expect(subAfterRun1.latestNewItems).toHaveLength(3);
      expect(subAfterRun1.knownPaperKeys).toHaveLength(5);
      expect(subAfterRun1.knownPaperKeys).toEqual([
        "doi:10.1021/jacs.2c00001",
        "doi:10.1021/jacs.6c00002",
        "doi:10.1002/anie.202500003",
        "title:electro nickel dual catalysis 2025",
        "doi:10.1039/d1sc00005a",
      ]);

      // Verify persisted latest digest retrieval
      const persistedDigest1 = getLatestProjectWatchDigest(projectId);
      expect(persistedDigest1).toBeDefined();
      expect(persistedDigest1?.totalNewCount).toBe(3);
      expect(persistedDigest1?.digestMarkdown).toBe(firstDigest.digestMarkdown);

      // 2nd run immediately WITHOUT forceAll: intervalHours (24h) has NOT elapsed -> 0 checked!
      const notDueDigest = await runProjectWatchDigestCheck({
        projectId,
        forceAll: false,
        lookupFn,
      });
      expect(notDueDigest.totalSubscriptionsChecked).toBe(0);
      expect(notDueDigest.totalNewCount).toBe(0);
      expect(lookupFn).toHaveBeenCalledTimes(1); // Not invoked again!

      // Mark read resets unreadNewCount to 0 while preserving knownPaperKeys
      markWatchSubscriptionRead(projectId, sub.id);
      expect(listWatchSubscriptions(projectId)[0]?.unreadNewCount).toBe(0);

      // 3rd run WITH forceAll: true, returning same 5 items (with variant DOI casing & punctuation on title-only item) + 1 genuinely new paper!
      const deltaPaper = makeLookupPaper({
        id: "p6-new",
        title: "Newly Published Photoredox Radical Relay 2026",
        doi: "10.1038/s41929-026-09999-1",
        journal: "Nature Catalysis",
        year: 2026,
        isOpenAccess: true,
      });
      lookupFn.mockResolvedValueOnce({
        items: [
          ...initialBatch.map((it) =>
            it.id === "p4"
              ? { ...it, title: "Electro—Nickel Dual Catalysis (2025)!" }
              : it.id === "p1"
                ? { ...it, doi: "DOI: 10.1021/JACS.2C00001" }
                : it,
          ),
          deltaPaper,
        ],
      });

      const deltaDigest = await runProjectWatchDigestCheck({
        projectId,
        forceAll: true,
        lookupFn,
      });

      expect(lookupFn).toHaveBeenCalledTimes(2);
      expect(deltaDigest.totalSubscriptionsChecked).toBe(1);
      // Neither p1..p5 (even p1/p5 that weren't in top-3 initial highlights!) are re-reported; ONLY p6-new is reported!
      expect(deltaDigest.totalNewCount).toBe(1);
      expect(deltaDigest.entries[0]?.newItems.map((it) => it.id)).toEqual([
        "p6-new",
      ]);
      expect(deltaDigest.digestMarkdown).toContain(
        "Newly Published Photoredox Radical Relay 2026",
      );
      expect(deltaDigest.digestMarkdown).toContain(
        "10.1038/s41929-026-09999-1",
      );

      const subAfterDelta = listWatchSubscriptions(projectId)[0]!;
      expect(subAfterDelta.unreadNewCount).toBe(1);
      expect(subAfterDelta.latestNewItems.map((it) => it.id)).toEqual([
        "p6-new",
      ]);
      expect(subAfterDelta.knownPaperKeys).toHaveLength(6);
      expect(subAfterDelta.knownPaperKeys).toContain(
        "doi:10.1038/s41929-026-09999-1",
      );
    });

    it("skips disabled subscriptions even when forceAll is true and runs due subscriptions once intervalHours elapses", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-01T08:00:00Z"));
      vi.stubGlobal("localStorage", undefined);

      const projectId = "proj-schedule";
      const enabledSub = upsertWatchSubscription({
        projectId,
        kind: "author",
        label: "List Group",
        queryOrIdentifier: "0000-0002-9804-599X",
        enabled: true,
        intervalHours: 12,
        seedKnownItems: [
          makeLookupPaper({
            id: "known-1",
            title: "Existing Asymmetric Organocatalysis",
            doi: "10.1126/science.aaa0001",
          }),
        ],
      });
      upsertWatchSubscription({
        projectId,
        kind: "journal",
        label: "Disabled Journal Watch",
        queryOrIdentifier: "0002-7863",
        enabled: false,
        intervalHours: 1,
      });

      const lookupFn = vi.fn().mockResolvedValue({
        items: [
          makeLookupPaper({
            id: "known-1",
            title: "Existing Asymmetric Organocatalysis",
            doi: "10.1126/science.aaa0001",
          }),
        ],
      });

      // First run checks enabledSub (never checked before), skips disabled sub
      const digest1 = await runProjectWatchDigestCheck({
        projectId,
        forceAll: true,
        lookupFn,
      });
      expect(digest1.totalSubscriptionsChecked).toBe(1);
      expect(digest1.totalNewCount).toBe(0);
      expect(digest1.digestMarkdown).toContain("未发现新增发表文献");
      expect(lookupFn).toHaveBeenCalledTimes(1);

      // Advance 6 hours (< 12h interval) -> not due
      vi.setSystemTime(new Date("2026-12-01T14:00:00Z"));
      const digestNotDue = await runProjectWatchDigestCheck({
        projectId,
        lookupFn,
      });
      expect(digestNotDue.totalSubscriptionsChecked).toBe(0);
      expect(lookupFn).toHaveBeenCalledTimes(1);

      // Advance past 12 hours -> now due!
      vi.setSystemTime(new Date("2026-12-01T20:05:00Z"));
      lookupFn.mockResolvedValueOnce({
        items: [
          makeLookupPaper({
            id: "new-list-2026",
            title: "Confined Acids in Asymmetric Catalysis",
            doi: "10.1126/science.zzz2026",
            journal: "Science",
          }),
        ],
      });
      const digestDue = await runProjectWatchDigestCheck({
        projectId,
        lookupFn,
      });
      expect(digestDue.totalSubscriptionsChecked).toBe(1);
      expect(digestDue.totalNewCount).toBe(1);
      expect(digestDue.entries[0]?.subscriptionId).toBe(enabledSub.id);
    });

    it("computes canonical paper keys strictly as doi:<normDoi> or title:<normTitle>", () => {
      expect(
        getCanonicalWatchPaperKey({
          doi: "https://dx.doi.org/10.1021/JACS.4C01234.",
          title: "Ignored When DOI Exists",
        }),
      ).toBe("doi:10.1021/jacs.4c01234");

      expect(
        getCanonicalWatchPaperKey({
          doi: "   ",
          title: "  <i>C–H</i> Functionalization: A Review! ",
        }),
      ).toBe("title:c h functionalization a review");
    });
  });
});
