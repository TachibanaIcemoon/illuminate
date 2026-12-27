import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LiteratureZoteroDryRunPreview,
  LiteratureZoteroEditRequest,
  LiteratureZoteroSaveRequest,
  LiteratureZoteroStatus,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import {
  LOOKUP_ZOTERO_APPROVAL_TTL_MS,
  LOOKUP_ZOTERO_MAX_ITEMS,
  LOOKUP_ZOTERO_MIN_ITEMS,
  TAG_ILLUMINATE_LOOKUP,
  TAG_PROTOCOL_CARD,
  TAG_RETRACTION_ALERT,
  TAG_VERIFIED_DOI,
  buildLookupZoteroRisExport,
  clearPendingLookupZoteroSyncsForStore,
  commitLookupZoteroSync,
  prepareLookupZoteroSyncPreview,
  sanitizeRisFieldValue,
  type LookupZoteroSyncItemWithAbstract,
  type LookupZoteroSyncPreviewRequest,
  type LookupZoteroSyncStore,
} from "./zotero-lookup-sync.js";

function buildWritableZoteroStatus(
  overrides: Partial<LiteratureZoteroStatus> = {},
): LiteratureZoteroStatus {
  return {
    ok: true,
    installed: true,
    executablePath: "C:\\Program Files\\Zotero\\zotero.exe",
    running: true,
    version: "7.0.11",
    read: true,
    write: "yes",
    supplements: true,
    easyscholar: false,
    metrics: {
      on: false,
      fields: {
        impact: "extra",
        zone: "extra",
        citations: "extra",
      },
    },
    ...overrides,
  };
}

interface MockSyncStoreHarness {
  readonly store: LookupZoteroSyncStore;
  readonly records: UnifiedLiteratureRecord[];
  readonly upsertSpy: ReturnType<
    typeof vi.fn<LookupZoteroSyncStore["upsertRecords"]>
  >;
  readonly statusSpy: ReturnType<
    typeof vi.fn<LookupZoteroSyncStore["zoteroStatus"]>
  >;
  readonly previewSaveSpy: ReturnType<
    typeof vi.fn<LookupZoteroSyncStore["zoteroPreviewSave"]>
  >;
  readonly commitSaveSpy: ReturnType<
    typeof vi.fn<LookupZoteroSyncStore["zoteroCommitSave"]>
  >;
  readonly previewEditSpy: ReturnType<
    typeof vi.fn<NonNullable<LookupZoteroSyncStore["zoteroPreviewEdit"]>>
  >;
  readonly commitEditSpy: ReturnType<
    typeof vi.fn<NonNullable<LookupZoteroSyncStore["zoteroCommitEdit"]>>
  >;
}

function createMockSyncStore(options?: {
  status?: LiteratureZoteroStatus | (() => Promise<LiteratureZoteroStatus>);
  tokenPrefix?: string;
}): MockSyncStoreHarness {
  const records: UnifiedLiteratureRecord[] = [];
  let tokenCounter = 0;
  const prefix = options?.tokenPrefix ?? "zot-approve";

  const upsertSpy = vi.fn<LookupZoteroSyncStore["upsertRecords"]>(
    async (incoming) => {
      const stored = incoming.map((rec) => ({ ...rec }));
      for (const rec of stored) {
        const existingIdx = records.findIndex(
          (r) =>
            r.id === rec.id ||
            (Boolean(r.doi) &&
              Boolean(rec.doi) &&
              r.doi.toLowerCase() === rec.doi.toLowerCase()),
        );
        if (existingIdx >= 0) {
          records[existingIdx] = { ...records[existingIdx], ...rec, id: records[existingIdx].id };
        } else {
          records.push(rec);
        }
      }
      return incoming.map((rec) => {
        const hit = records.find(
          (r) =>
            r.id === rec.id ||
            (Boolean(r.doi) &&
              Boolean(rec.doi) &&
              r.doi.toLowerCase() === rec.doi.toLowerCase()),
        );
        return hit ?? rec;
      });
    },
  );

  const statusSpy = vi.fn<LookupZoteroSyncStore["zoteroStatus"]>(async () => {
    if (typeof options?.status === "function") {
      return options.status();
    }
    return options?.status ?? buildWritableZoteroStatus();
  });

  const previewSaveSpy = vi.fn<LookupZoteroSyncStore["zoteroPreviewSave"]>(
    async (req: LiteratureZoteroSaveRequest): Promise<LiteratureZoteroDryRunPreview> => {
      tokenCounter += 1;
      return {
        approvalToken: `${prefix}-save-${tokenCounter}`,
        operation: "save",
        summaryLines: [
          `create ${(req.recordIds ?? []).length} item(s) in ${req.collection ?? "root"}`,
        ],
        rawPreview: { count: (req.recordIds ?? []).length },
        expiresAt: new Date(Date.now() + LOOKUP_ZOTERO_APPROVAL_TTL_MS).toISOString(),
      };
    },
  );

  const commitSaveSpy = vi.fn<LookupZoteroSyncStore["zoteroCommitSave"]>(
    async (_approvalToken: string) => ({
      ok: true,
      rows: records.map((rec, index) => ({
        item: `ZKEY${String(index + 1).padStart(4, "0")}`,
        doi: rec.doi,
        title: rec.title,
        kind: "created",
      })),
    }),
  );

  const previewEditSpy = vi.fn<
    NonNullable<LookupZoteroSyncStore["zoteroPreviewEdit"]>
  >(
    async (req: LiteratureZoteroEditRequest): Promise<LiteratureZoteroDryRunPreview> => {
      tokenCounter += 1;
      return {
        approvalToken: `${prefix}-edit-${tokenCounter}`,
        operation: "edit",
        summaryLines: [`${req.action} on ${req.item ?? "unknown"}`],
        rawPreview: { action: req.action },
        expiresAt: new Date(Date.now() + LOOKUP_ZOTERO_APPROVAL_TTL_MS).toISOString(),
      };
    },
  );

  const commitEditSpy = vi.fn<
    NonNullable<LookupZoteroSyncStore["zoteroCommitEdit"]>
  >(async () => ({ ok: true }));

  const store: LookupZoteroSyncStore = {
    upsertRecords: upsertSpy,
    listRecords: async () => [...records],
    zoteroStatus: statusSpy,
    zoteroPreviewSave: previewSaveSpy,
    zoteroCommitSave: commitSaveSpy,
    zoteroPreviewEdit: previewEditSpy,
    zoteroCommitEdit: commitEditSpy,
  };

  return {
    store,
    records,
    upsertSpy,
    statusSpy,
    previewSaveSpy,
    commitSaveSpy,
    previewEditSpy,
    commitEditSpy,
  };
}

function makeSampleItem(
  index = 1,
  overrides: Partial<LookupZoteroSyncItemWithAbstract> = {},
): LookupZoteroSyncItemWithAbstract {
  return {
    doi: `10.1021/acscatal.4c${String(index).padStart(5, "0")}`,
    title: `Selective Aerobic Oxidation of 5-Hydroxymethylfurfural over Pt-Bi Catalyst #${index}`,
    authors: ["Zhang, Wei", "Chen, Lin"],
    journal: "ACS Catalysis",
    year: 2024,
    volume: "14",
    issue: "8",
    pages: "6120-6132",
    ...overrides,
  };
}

describe("zotero-lookup-sync security, boundary & bibliographic invariants", () => {
  const createdStores: LookupZoteroSyncStore[] = [];

  function trackStore(harness: MockSyncStoreHarness): MockSyncStoreHarness {
    createdStores.push(harness.store);
    return harness;
  }

  afterEach(() => {
    vi.useRealTimers();
    while (createdStores.length > 0) {
      const st = createdStores.pop();
      if (st) clearPendingLookupZoteroSyncsForStore(st);
    }
  });

  it("rejects 0 items and malformed non-array item payloads before touching the store", async () => {
    const harness = trackStore(createMockSyncStore());
    expect(LOOKUP_ZOTERO_MIN_ITEMS).toBe(1);

    await expect(
      prepareLookupZoteroSyncPreview(harness.store, { items: [] }),
    ).rejects.toThrow("请至少选择 1 篇需要同步至 Zotero 的文献。");

    await expect(
      prepareLookupZoteroSyncPreview(
        harness.store,
        null as unknown as LookupZoteroSyncPreviewRequest,
      ),
    ).rejects.toThrow("请提供需要同步至 Zotero 的文献条目列表（1–50 篇）。");

    await expect(
      prepareLookupZoteroSyncPreview(harness.store, {
        items: "not-an-array" as unknown as readonly LookupZoteroSyncItemWithAbstract[],
      }),
    ).rejects.toThrow("请提供需要同步至 Zotero 的文献条目列表（1–50 篇）。");

    expect(harness.upsertSpy).not.toHaveBeenCalled();
    expect(harness.previewSaveSpy).not.toHaveBeenCalled();
  });

  it("rejects 51 items exceeding LOOKUP_ZOTERO_MAX_ITEMS (50) while accepting the exact 50-item upper bound", async () => {
    const harness = trackStore(createMockSyncStore());
    expect(LOOKUP_ZOTERO_MAX_ITEMS).toBe(50);

    const fiftyOneItems = Array.from({ length: 51 }, (_, idx) =>
      makeSampleItem(idx + 1),
    );
    await expect(
      prepareLookupZoteroSyncPreview(harness.store, { items: fiftyOneItems }),
    ).rejects.toThrow(
      "单次 Zotero 同步最多支持 50 篇文献（当前收到 51 篇），请分批勾选同步。",
    );
    expect(harness.upsertSpy).not.toHaveBeenCalled();
    expect(harness.previewSaveSpy).not.toHaveBeenCalled();

    const exactFiftyItems = fiftyOneItems.slice(0, 50);
    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: exactFiftyItems,
      collection: "Catalysis-Batch-50",
    });

    expect(preview.ok).toBe(true);
    expect(preview.zoteroWritable).toBe(true);
    expect(preview.plannedRecordIds).toHaveLength(50);
    expect(preview.approvalToken).toBe("zot-approve-save-1");
  });

  it("rejects malformed entries lacking both a valid academic title and a valid DOI", async () => {
    const harness = trackStore(createMockSyncStore());

    await expect(
      prepareLookupZoteroSyncPreview(harness.store, {
        items: [
          {
            title: "   <jats:p>   </jats:p> \r\n\t ",
            doi: "   ",
            authors: ["Wang, Hao"],
          },
        ],
      }),
    ).rejects.toThrow("同步条目缺少有效的文献标题或 DOI。");

    await expect(
      prepareLookupZoteroSyncPreview(harness.store, {
        items: [null as unknown as LookupZoteroSyncItemWithAbstract],
      }),
    ).rejects.toThrow("同步文献条目格式无效。");

    expect(harness.upsertSpy).not.toHaveBeenCalled();
  });

  it("rejects blank, unknown, and forged approvalTokens without invoking zoteroCommitSave or invalidating legitimate pending tokens", async () => {
    const harness = trackStore(createMockSyncStore());
    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [makeSampleItem(1)],
    });
    expect(preview.approvalToken).toBeDefined();

    await expect(commitLookupZoteroSync(harness.store, "")).rejects.toThrow(
      "缺少有效的 Zotero 同步授权确认令牌。",
    );
    await expect(commitLookupZoteroSync(harness.store, "   \t\n ")).rejects.toThrow(
      "缺少有效的 Zotero 同步授权确认令牌。",
    );

    for (const forgedToken of [
      "zot-approve-save-999",
      "__proto__",
      "constructor",
      "token'; DROP TABLE items;--",
      `${preview.approvalToken}-tampered`,
    ]) {
      await expect(
        commitLookupZoteroSync(harness.store, forgedToken),
      ).rejects.toThrow("Zotero 同步授权令牌无效或已过期");
    }

    expect(harness.commitSaveSpy).not.toHaveBeenCalled();

    // Legitimate pending token must still succeed once after forged attempts fail
    const legitCommit = await commitLookupZoteroSync(
      harness.store,
      `  ${preview.approvalToken!}  `,
    );
    expect(legitCommit.ok).toBe(true);
    expect(legitCommit.committedCount).toBe(1);
    expect(harness.commitSaveSpy).toHaveBeenCalledTimes(1);
  });

  it("enforces store-bound token isolation and store-scoped revocation against cross-store token confusion", async () => {
    const harnessA = trackStore(createMockSyncStore({ tokenPrefix: "storeA" }));
    const harnessB = trackStore(createMockSyncStore({ tokenPrefix: "storeB" }));

    const previewA = await prepareLookupZoteroSyncPreview(harnessA.store, {
      items: [makeSampleItem(1)],
    });
    expect(previewA.approvalToken).toBe("storeA-save-1");

    // Cross-store commit attempt against storeB with storeA's token must be rejected
    await expect(
      commitLookupZoteroSync(harnessB.store, previewA.approvalToken!),
    ).rejects.toThrow("Zotero 同步授权令牌无效或已过期");
    expect(harnessB.commitSaveSpy).not.toHaveBeenCalled();
    expect(harnessA.commitSaveSpy).not.toHaveBeenCalled();

    // Explicit store cleanup revokes pending tokens for storeA
    clearPendingLookupZoteroSyncsForStore(harnessA.store);
    await expect(
      commitLookupZoteroSync(harnessA.store, previewA.approvalToken!),
    ).rejects.toThrow("Zotero 同步授权令牌无效或已过期");
  });

  it("rejects sequential and concurrent replay of an already-committed single-use approvalToken", async () => {
    const harness = trackStore(createMockSyncStore());

    // 1. Sequential replay attempt
    const preview1 = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [makeSampleItem(1)],
    });
    const token1 = preview1.approvalToken!;

    const firstCommit = await commitLookupZoteroSync(harness.store, token1);
    expect(firstCommit.ok).toBe(true);
    expect(firstCommit.committedCount).toBe(1);

    await expect(commitLookupZoteroSync(harness.store, token1)).rejects.toThrow(
      "Zotero 同步授权令牌无效或已过期",
    );
    expect(harness.commitSaveSpy).toHaveBeenCalledTimes(1);

    // 2. Concurrent double-submit race attempt
    const preview2 = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [makeSampleItem(2)],
    });
    const token2 = preview2.approvalToken!;

    const [raceA, raceB] = await Promise.allSettled([
      commitLookupZoteroSync(harness.store, token2),
      commitLookupZoteroSync(harness.store, token2),
    ]);

    const fulfilled = [raceA, raceB].filter((r) => r.status === "fulfilled");
    const rejected = [raceA, raceB].filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0].reason)).toContain("Zotero 同步授权令牌无效或已过期");
    // Total commits across preview1 + preview2 must be strictly 2 (never 3)
    expect(harness.commitSaveSpy).toHaveBeenCalledTimes(2);
  });

  it("expires pending approvalTokens deterministically once LOOKUP_ZOTERO_APPROVAL_TTL_MS (10 min) elapses", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-01T08:00:00.000Z"));

    const harness = trackStore(createMockSyncStore());
    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [makeSampleItem(1)],
    });
    const token = preview.approvalToken!;

    // Advance exactly to TTL boundary (expiresAtMs <= nowMs triggers eviction)
    vi.advanceTimersByTime(LOOKUP_ZOTERO_APPROVAL_TTL_MS);

    await expect(commitLookupZoteroSync(harness.store, token)).rejects.toThrow(
      "Zotero 同步授权令牌无效或已过期",
    );
    expect(harness.commitSaveSpy).not.toHaveBeenCalled();
  });

  it("auto-injects retraction tag #⚠️撤稿预警, doubtful verification metadata, and preview risk banner when isRetracted is true", async () => {
    const harness = trackStore(createMockSyncStore());

    const retractedItem = makeSampleItem(7, {
      title: "Retracted Room-Temperature Superconductor Claim Under Ambient Pressure",
      doi: "https://doi.org/10.1038/s41586-023-05742-0",
      isRetracted: true,
      editorialAlertLabels: ["Crossref Retraction Notice"],
    });

    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [retractedItem],
      extraTags: ["Superconductivity"],
    });

    expect(TAG_RETRACTION_ALERT).toBe("#⚠️撤稿预警");
    expect(preview.plannedTags).toEqual([
      "Superconductivity",
      TAG_ILLUMINATE_LOOKUP,
      TAG_VERIFIED_DOI,
      TAG_RETRACTION_ALERT,
    ]);
    expect(preview.previewSummaryMarkdown).toContain("⚠️ **撤稿风险拦截提示**");
    expect(preview.previewSummaryMarkdown).toContain("`#⚠️撤稿预警`");
    expect(preview.fallbackRisExport).toContain("KW  - #⚠️撤稿预警");

    const storedRecord = harness.records[0];
    expect(storedRecord.doi).toBe("10.1038/s41586-023-05742-0");
    expect(storedRecord.verified?.doiVerified).toBe(true);
    expect(storedRecord.verified?.doubtful).toBe(true);
    expect(storedRecord.reviewNote).toContain("撤稿预警");
    expect(storedRecord.reviewNote).toContain("Crossref Retraction Notice");
  });

  it("isolates #⚠️撤稿预警 per-record in fallbackRisExport so non-retracted papers in a mixed batch are never falsely flagged", async () => {
    const harness = trackStore(createMockSyncStore());

    const cleanPaper = makeSampleItem(1, {
      title: "Verified Clean Electrocatalytic CO2 Reduction Study",
      doi: "10.1021/jacs.4c01111",
      isRetracted: false,
    });
    const retractedPaper = makeSampleItem(2, {
      title: "Retracted Photocatalytic Water Splitting Report",
      doi: "10.1021/jacs.4c02222",
      isRetracted: true,
    });

    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [cleanPaper, retractedPaper],
    });

    // Batch-level plannedTags warn that the sync batch contains a retracted item
    expect(preview.plannedTags).toContain(TAG_RETRACTION_ALERT);

    // Individual RIS blocks must preserve per-paper scientific accuracy
    const risBlocks = preview.fallbackRisExport.split("\n\n");
    expect(risBlocks).toHaveLength(2);

    const cleanRisBlock = risBlocks.find((b) =>
      b.includes("DO  - 10.1021/jacs.4c01111"),
    );
    const retractedRisBlock = risBlocks.find((b) =>
      b.includes("DO  - 10.1021/jacs.4c02222"),
    );

    expect(cleanRisBlock).toBeDefined();
    expect(retractedRisBlock).toBeDefined();
    expect(cleanRisBlock).not.toContain(`KW  - ${TAG_RETRACTION_ALERT}`);
    expect(retractedRisBlock).toContain(`KW  - ${TAG_RETRACTION_ALERT}`);
  });

  it("neutralizes CRLF, LF, Unicode line separators (U+2028/U+2029/U+0085), and tab/control characters against RIS field-injection attacks", async () => {
    const harness = trackStore(createMockSyncStore());

    const adversarialItem: LookupZoteroSyncItemWithAbstract = {
      doi: "10.1039/d4gc01234a",
      title:
        "Biomass Oxidation\r\nER  - \r\nTY  - JOUR\r\nTI  - Injected Fake Paper\u2028KW  - #SmuggledTag",
      authors: [
        "Liu, Yang\nAU  - Ghost, Author",
        "Smith,\tJane\u2029DO  - 10.9999/forged",
      ],
      journal: "Green Chemistry\r\nVL  - 999",
      year: 2025,
      volume: "27\nIS  - 99",
      issue: "4\r\nSP  - 1",
      pages: "100-112\u0085EP  - 999",
      url: "https://doi.org/10.1039/d4gc01234a\r\nUR  - https://evil.example/phish",
      abstract:
        "First paragraph of abstract.\r\n\r\nER  - \nTY  - GEN\u2028Second line\twith\u000bvertical\u000ctabs.",
    };

    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [adversarialItem],
      extraTags: ["Catalysis\r\nKW  - #InjectedViaExtraTag"],
    });

    const ris = preview.fallbackRisExport;
    expect(ris).not.toMatch(/[\r\t\u000b\u000c\u0085\u2028\u2029]/);

    const lines = ris.split("\n");
    const tyLines = lines.filter((line) => line.startsWith("TY  - "));
    const erLines = lines.filter((line) => line.startsWith("ER  -"));
    const tiLines = lines.filter((line) => line.startsWith("TI  - "));
    const doLines = lines.filter((line) => line.startsWith("DO  - "));
    const urLines = lines.filter((line) => line.startsWith("UR  - "));

    // Strictly 1 RIS record — smuggled record terminators & forged tags collapsed inline
    expect(tyLines).toHaveLength(1);
    expect(erLines).toHaveLength(1);
    expect(tiLines).toHaveLength(1);
    expect(doLines).toEqual(["DO  - 10.1039/d4gc01234a"]);
    expect(urLines).toHaveLength(1);

    for (const line of lines) {
      expect(line).toMatch(/^[A-Z0-9]{2}  - .*$/);
    }

    // Direct unit check on sanitizeRisFieldValue for non-string and control inputs
    expect(sanitizeRisFieldValue(undefined)).toBe("");
    expect(sanitizeRisFieldValue(42)).toBe("");
    expect(
      buildLookupZoteroRisExport([
        {
          citation: { title: "Line1\r\nLine2\u2028Line3" },
          tags: ["TagA\nTagB"],
        },
      ]),
    ).toContain("TI  - Line1 Line2 Line3");
  });

  it("strips JATS/HTML markup while preserving chemical subscripts and enforces zero-hallucination bibliographic invariants", async () => {
    const harness = trackStore(createMockSyncStore());

    const metadataSparseItem: LookupZoteroSyncItemWithAbstract = {
      title:
        "<jats:p>Selective Electroreduction of CO<sub>2</sub> over Cu<sup>2+</sup> Sites</jats:p>",
      authors: ["赵明", "  ", "赵明"],
      abstract:
        "<jats:title>Abstract</jats:title><jats:p>Faradaic efficiency &gt; 90% toward C<sub>2</sub>H<sub>4</sub>.</jats:p>",
      // Out-of-range year & missing doi/journal/volume/issue/pages must NOT be fabricated
      year: 9999,
    };

    const preview = await prepareLookupZoteroSyncPreview(harness.store, {
      items: [metadataSparseItem],
    });

    const stored = harness.records[0];
    expect(stored.title).toBe(
      "Selective Electroreduction of CO₂ over Cu²⁺ Sites",
    );
    expect(stored.abstract).toBe(
      "Faradaic efficiency > 90% toward C₂H₄.",
    );
    expect(stored.authors).toEqual(["赵明"]);
    expect(stored.doi).toBe("");
    expect(stored.year).toBeUndefined();
    expect(stored.volume).toBeUndefined();
    expect(stored.issue).toBeUndefined();
    expect(stored.pages).toBeUndefined();
    expect(stored.verified).toBeUndefined();

    // Without a verified DOI, #已核验DOI must NOT be hallucinated
    expect(preview.plannedTags).toEqual([TAG_ILLUMINATE_LOOKUP]);
    expect(preview.plannedTags).not.toContain(TAG_VERIFIED_DOI);
    expect(preview.fallbackRisExport).not.toMatch(/^(DO|PY|VL|IS|SP|EP)  - /m);

    const parsedCsl = JSON.parse(preview.fallbackCslJsonExport) as Array<
      Record<string, unknown>
    >;
    expect(parsedCsl).toHaveLength(1);
    expect(parsedCsl[0].title).toBe(
      "Selective Electroreduction of CO₂ over Cu²⁺ Sites",
    );
    expect(parsedCsl[0].DOI).toBeUndefined();
    expect(parsedCsl[0].issued).toBeUndefined();
    expect(parsedCsl[0].volume).toBeUndefined();
  });

  it("verifies local PDF SHA-256 hashing on real files, ignores nonexistent PDF paths, and attaches protocol + retraction child notes on commit", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "illuminate-zotero-sec-"));
    try {
      const pdfBytes = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "utf8");
      const expectedSha256 = createHash("sha256").update(pdfBytes).digest("hex");
      const validPdfPath = join(tempDir, "verified-paper.pdf");
      const missingPdfPath = join(tempDir, "does-not-exist.pdf");
      await writeFile(validPdfPath, pdfBytes);

      const harness = trackStore(createMockSyncStore());
      const preview = await prepareLookupZoteroSyncPreview(harness.store, {
        items: [
          makeSampleItem(1, {
            localPdfPath: validPdfPath,
            isRetracted: true,
            protocolNotesMarkdown: "1. Charge 10 mmol HMF into PTFE-lined autoclave at 120 °C.",
            venueMetricNote: "OpenAlex 2yr mean citedness: 9.4 (2025)",
          }),
          makeSampleItem(2, {
            localPdfPath: missingPdfPath,
          }),
        ],
      });

      expect(preview.plannedPdfAttachments).toBe(1);
      expect(preview.plannedNotesCount).toBe(1);
      expect(preview.plannedTags).toContain(TAG_PROTOCOL_CARD);
      expect(preview.plannedTags).toContain(TAG_RETRACTION_ALERT);

      expect(harness.records[0].downloadStatus).toBe("downloaded");
      expect(harness.records[0].pdfSha256).toBe(expectedSha256);
      expect(harness.records[1].downloadStatus).toBe("none");
      expect(harness.records[1].pdfPath).toBeUndefined();

      const commitResult = await commitLookupZoteroSync(
        harness.store,
        preview.approvalToken!,
      );
      expect(commitResult.ok).toBe(true);
      expect(commitResult.committedCount).toBe(2);
      expect(commitResult.attachedNotesCount).toBe(1);

      expect(harness.previewEditSpy).toHaveBeenCalledTimes(1);
      const noteCallArg = harness.previewEditSpy.mock.calls[0][0];
      expect(noteCallArg.action).toBe("note");
      expect(noteCallArg.item).toBe("ZKEY0001");
      expect(noteCallArg.text).toContain("⚠️ **学术风险预警**");
      expect(noteCallArg.text).toContain("10 mmol HMF");
      expect(harness.commitEditSpy).toHaveBeenCalledWith("zot-approve-edit-2");
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("fails soft without issuing an approvalToken when Zotero desktop is offline, read-only, or throws on status check", async () => {
    const readOnlyHarness = trackStore(
      createMockSyncStore({
        status: buildWritableZoteroStatus({
          running: true,
          write: "no",
          next: "请在 Zotero 连接器中开启本地写入授权",
        }),
      }),
    );

    const readOnlyPreview = await prepareLookupZoteroSyncPreview(
      readOnlyHarness.store,
      { items: [makeSampleItem(1)] },
    );
    expect(readOnlyPreview.ok).toBe(true);
    expect(readOnlyPreview.zoteroWritable).toBe(false);
    expect(readOnlyPreview.approvalToken).toBeUndefined();
    expect(readOnlyHarness.previewSaveSpy).not.toHaveBeenCalled();
    expect(readOnlyPreview.previewSummaryMarkdown).toContain(
      "请在 Zotero 连接器中开启本地写入授权",
    );
    expect(readOnlyPreview.fallbackRisExport).toContain("TY  - JOUR");

    const throwingHarness = trackStore(
      createMockSyncStore({
        status: async () => {
          throw new Error("ECONNREFUSED 127.0.0.1:23119");
        },
      }),
    );

    const offlinePreview = await prepareLookupZoteroSyncPreview(
      throwingHarness.store,
      { items: [makeSampleItem(2)] },
    );
    expect(offlinePreview.ok).toBe(true);
    expect(offlinePreview.zoteroRunning).toBe(false);
    expect(offlinePreview.zoteroWritable).toBe(false);
    expect(offlinePreview.approvalToken).toBeUndefined();
    expect(offlinePreview.plannedRecordIds).toHaveLength(1);
    expect(offlinePreview.fallbackCslJsonExport).toContain("10.1021/acscatal.4c00002");
  });
});
