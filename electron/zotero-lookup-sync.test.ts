import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  literatureChannels,
  type LiteratureZoteroStatus,
  type LookupZoteroSyncRequest,
} from "../src/shared/literature/types.js";
import type { ApplicationServices } from "./application-startup.js";
import { LibraryStore } from "./library-store.js";
import { LiteratureStore } from "./literature-store.js";
import type { PaperSearchAdapter } from "./paper-search-adapter.js";
import {
  LOOKUP_ZOTERO_APPROVAL_TTL_MS,
  TAG_ILLUMINATE_LOOKUP,
  TAG_PROTOCOL_CARD,
  TAG_RETRACTION_ALERT,
  TAG_VERIFIED_DOI,
  buildLookupZoteroRisExport,
  commitLookupZoteroSync,
  prepareLookupZoteroSyncPreview,
} from "./zotero-lookup-sync.js";

const mockedElectron = vi.hoisted(() => ({
  handlers: new Map<
    string,
    (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  >(),
  removeHandler: vi.fn((channel: string) => {
    mockedElectron.handlers.delete(channel);
  }),
}));

vi.mock("electron", () => ({
  dialog: {
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn(),
  },
  ipcMain: {
    handle: (
      channel: string,
      handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
    ) => {
      mockedElectron.handlers.set(channel, handler);
    },
    removeHandler: mockedElectron.removeHandler,
  },
  shell: {
    showItemInFolder: vi.fn(),
  },
}));

import { registerLiteratureHandlers } from "./literature-ipc.js";

const temporaryDirectories: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(process.cwd(), ".illuminate-zotero-sync-"));
  temporaryDirectories.push(dir);
  return dir;
}

async function createValidPdfBytes(
  title: string,
  bodyLine: string,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText(title, { x: 48, y: 720, size: 15, font });
  page.drawText(bodyLine, { x: 48, y: 690, size: 11, font });
  return doc.save();
}

function makeZoteroStatus(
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

afterEach(async () => {
  vi.useRealTimers();
  mockedElectron.handlers.clear();
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("Direction 6: Local Zotero Bidirectional Incremental Writeback & Dry-Run Sync", () => {
  it("validates item count bounds (1..50) and required title/DOI metadata", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();
    const store = new LiteratureStore(root, libraryStore);

    await expect(
      prepareLookupZoteroSyncPreview(store, { items: [] }),
    ).rejects.toThrow(/至少选择 1 篇/);

    const fiftyOneItems = Array.from({ length: 51 }, (_, i) => ({
      title: `Paper ${i + 1}`,
      authors: ["A. Chemist"],
    }));
    await expect(
      prepareLookupZoteroSyncPreview(store, { items: fiftyOneItems }),
    ).rejects.toThrow(/50 篇/);

    await expect(
      prepareLookupZoteroSyncPreview(store, {
        items: [{ title: "   ", authors: ["A. Chemist"] }],
      }),
    ).rejects.toThrow(/缺少有效的文献标题或 DOI/);
  });

  it("runs writable Zotero dry-run preview -> single-use user authorization commit, linking PDFs, tags, and protocol/venue notes", async () => {
    const root = await createTempDir();
    const pdfPath = join(root, "jacs-2025-photoredox.pdf");
    await writeFile(
      pdfPath,
      await createValidPdfBytes(
        "Metallaphotoredox Cross-Coupling",
        "Experimental section and reaction optimization details.",
      ),
    );

    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 3 }));
    await libraryStore.initialize();

    const zoteroRunSave = vi.fn(
      async (_settings: unknown, payload: Record<string, unknown>) => ({
        message: payload.dryRun
          ? "Dry-run preview ready (2 items)"
          : "Committed 2 items to Zotero",
        data: {
          collection: { path: "Photoredox Catalysis 2025", created: true },
          rows: [
            {
              kind: "new",
              doi: "10.1021/jacs.5c00111",
              title: "Dual Nickel/Photoredox C(sp2)-C(sp3) Cross-Coupling",
              item: payload.dryRun ? undefined : "ZOT_ITEM_01",
              pdf: true,
            },
            {
              kind: "new",
              doi: "10.1002/anie.202309999",
              title: "Claimed Room-Temperature Dinitrogen Activation",
              item: payload.dryRun ? undefined : "ZOT_ITEM_02",
              pdf: false,
            },
          ],
        },
      }),
    );

    const zoteroRunEdit = vi.fn(
      async (_settings: unknown, payload: Record<string, unknown>) => ({
        message: payload.dryRun ? "Note dry-run ok" : "Note attached",
        data: {
          changes: [{ key: payload.item, change: "note" }],
        },
      }),
    );

    const fakeAdapter = {
      zoteroStatus: vi.fn(async () => makeZoteroStatus({ write: "yes" })),
      zoteroRunSave,
      zoteroRunEdit,
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const store = new LiteratureStore(root, libraryStore, fakeAdapter);

    const request: LookupZoteroSyncRequest = {
      collection: "Photoredox Catalysis 2025",
      extraTags: ["Ni-Photoredox", "C-C偶联", "Ni-Photoredox"],
      attachLocalPdfs: true,
      writeProtocolNotes: true,
      items: [
        {
          doi: "https://doi.org/10.1021/jacs.5c00111",
          title: "Dual Nickel/Photoredox C(sp2)-C(sp3) Cross-Coupling",
          authors: ["Alice Zhang", "David MacMillan"],
          journal: "Journal of the American Chemical Society",
          year: 2025,
          volume: "147",
          issue: "4",
          pages: "3120-3129",
          localPdfPath: pdfPath,
          protocolNotesMarkdown:
            "- 催化剂: NiBr2·dtbbpy (5 mol%) + Ir[dF(CF3)ppy]2(dtbbpy)PF6 (1 mol%)\n- 溶剂/光照: DMA (0.1 M), 450 nm Blue LED, rt, 12 h, 94% yield",
          venueMetricNote:
            "OpenAlex 2-year mean citedness: 15.4（公开统计指标，非科睿唯安 JIF）",
        },
        {
          doi: "10.1002/anie.202309999",
          title: "Claimed Room-Temperature Dinitrogen Activation",
          authors: ["B. Retracted"],
          journal: "Angewandte Chemie International Edition",
          year: 2023,
          volume: "62",
          issue: "18",
          pages: "e202309999",
          isRetracted: true,
          editorialAlertLabels: ["Crossref Retraction Notice"],
          venueMetricNote: "OpenAlex 2-year mean citedness: 14.1",
        },
      ],
    };

    const preview = await store.lookupZoteroPreviewSync(request);

    expect(preview.ok).toBe(true);
    expect(preview.zoteroInstalled).toBe(true);
    expect(preview.zoteroRunning).toBe(true);
    expect(preview.zoteroWritable).toBe(true);
    expect(preview.approvalToken).toBeTruthy();
    expect(preview.plannedRecordIds).toHaveLength(2);
    expect(preview.plannedPdfAttachments).toBe(1);
    expect(preview.plannedNotesCount).toBe(2);
    expect(preview.plannedTags).toEqual([
      "Ni-Photoredox",
      "C-C偶联",
      TAG_ILLUMINATE_LOOKUP,
      TAG_VERIFIED_DOI,
      TAG_RETRACTION_ALERT,
      TAG_PROTOCOL_CARD,
    ]);
    expect(preview.previewSummaryMarkdown).toContain(TAG_RETRACTION_ALERT);
    expect(preview.previewSummaryMarkdown).toContain("Photoredox Catalysis 2025");

    // Verify lossless RIS & CSL-JSON fallback bundles are always populated even when writable
    expect(preview.fallbackRisExport).toContain("TY  - JOUR");
    expect(preview.fallbackRisExport).toContain("DO  - 10.1021/jacs.5c00111");
    expect(preview.fallbackRisExport).toContain("VL  - 147");
    expect(preview.fallbackRisExport).toContain("IS  - 4");
    expect(preview.fallbackRisExport).toContain("SP  - 3120");
    expect(preview.fallbackRisExport).toContain("EP  - 3129");
    const parsedCsl = JSON.parse(preview.fallbackCslJsonExport) as Array<
      Record<string, unknown>
    >;
    expect(parsedCsl).toHaveLength(2);
    expect(parsedCsl[0].DOI).toBe("10.1021/jacs.5c00111");
    expect(parsedCsl[0].volume).toBe("147");
    expect(parsedCsl[0].issue).toBe("4");
    expect(parsedCsl[0].page).toBe("3120-3129");

    // Verify records were enriched and persisted in LiteratureStore
    const stagedRecords = await store.listRecords();
    expect(stagedRecords).toHaveLength(2);
    const jacsRec = stagedRecords.find(
      (r) => r.doi === "10.1021/jacs.5c00111",
    );
    expect(jacsRec?.pdfPath).toBe(pdfPath);
    expect(jacsRec?.pdfSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(jacsRec?.downloadStatus).toBe("downloaded");
    expect(jacsRec?.verified?.doiVerified).toBe(true);
    expect(jacsRec?.volume).toBe("147");
    expect(jacsRec?.issue).toBe("4");
    expect(jacsRec?.pages).toBe("3120-3129");

    // Preview step ONLY invoked dryRun: true, zero actual writes yet
    expect(zoteroRunSave).toHaveBeenCalledTimes(1);
    expect(zoteroRunSave.mock.calls[0][1]).toMatchObject({
      dryRun: true,
      collection: "Photoredox Catalysis 2025",
      tags: preview.plannedTags,
      existingPdf: "add",
    });
    expect(zoteroRunEdit).not.toHaveBeenCalled();

    // Unapproved token must be rejected without touching Zotero
    await expect(
      store.lookupZoteroCommitSync("forged-approval-token"),
    ).rejects.toThrow(/授权令牌无效/);
    expect(zoteroRunSave).toHaveBeenCalledTimes(1);

    // Explicit user commit executes save (dryRun: false) AND attaches 2 child notes
    const commitRes = await store.lookupZoteroCommitSync(preview.approvalToken!);
    expect(commitRes.ok).toBe(true);
    expect(commitRes.committedCount).toBe(2);
    expect(commitRes.attachedNotesCount).toBe(2);

    expect(zoteroRunSave).toHaveBeenCalledTimes(2);
    expect(zoteroRunSave.mock.calls[1][1].dryRun).toBe(false);

    // Each note went through 2-step preview (dryRun: true) + commit (dryRun: false)
    const committedNoteCalls = zoteroRunEdit.mock.calls
      .map((call) => call[1])
      .filter((payload) => payload.dryRun === false);
    expect(committedNoteCalls).toHaveLength(2);
    expect(committedNoteCalls[0]).toMatchObject({
      action: "note",
      item: "ZOT_ITEM_01",
      items: ["ZOT_ITEM_01"],
    });
    expect(String(committedNoteCalls[0].text)).toContain(
      "NiBr2·dtbbpy (5 mol%)",
    );
    expect(String(committedNoteCalls[0].text)).toContain(
      "OpenAlex 2-year mean citedness: 15.4",
    );
    expect(committedNoteCalls[1]).toMatchObject({
      action: "note",
      item: "ZOT_ITEM_02",
      items: ["ZOT_ITEM_02"],
    });
    expect(String(committedNoteCalls[1].text)).toContain(
      "Crossref Retraction Notice",
    );

    // Zotero keys linked back onto UnifiedLiteratureRecords
    const postCommitRecords = await store.listRecords();
    expect(
      postCommitRecords.find((r) => r.doi === "10.1021/jacs.5c00111")
        ?.zoteroKey,
    ).toBe("ZOT_ITEM_01");

    // Token is strictly single-use
    await expect(
      store.lookupZoteroCommitSync(preview.approvalToken!),
    ).rejects.toThrow(/授权令牌无效/);
  });

  it("degrades fail-soft when Zotero is closed, uninstalled, or CLI fails, staging records and returning lossless .ris / CSL-JSON bundles", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();

    const zoteroRunSave = vi.fn();
    const closedAdapter = {
      zoteroStatus: vi.fn(async () =>
        makeZoteroStatus({
          ok: false,
          installed: true,
          running: false,
          read: false,
          write: "no",
          next: "请先启动 Zotero 7 客户端并开启允许其他程序通信。",
        }),
      ),
      zoteroRunSave,
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const store = new LiteratureStore(root, libraryStore, closedAdapter);

    const preview = await store.lookupZoteroPreviewSync({
      collection: "Electrochemistry",
      extraTags: ["eChem"],
      items: [
        {
          doi: "10.1038/s41586-024-07123-4",
          title: "Alternating Current Electrolysis for Selective Arene C-H Amination",
          authors: ["Phil S. Baran", "Yu Kawamata"],
          journal: "Nature",
          year: 2024,
          volume: "628",
          issue: "8007",
          pages: "320-326",
          isRetracted: true,
        },
      ],
    });

    expect(preview.ok).toBe(true);
    expect(preview.zoteroInstalled).toBe(true);
    expect(preview.zoteroRunning).toBe(false);
    expect(preview.zoteroWritable).toBe(false);
    expect(preview.approvalToken).toBeUndefined();
    expect(zoteroRunSave).not.toHaveBeenCalled();

    expect(preview.plannedTags).toEqual([
      "eChem",
      TAG_ILLUMINATE_LOOKUP,
      TAG_VERIFIED_DOI,
      TAG_RETRACTION_ALERT,
    ]);
    expect(preview.previewSummaryMarkdown).toContain("统一文献库");
    expect(preview.previewSummaryMarkdown).toContain(".ris");
    expect(preview.previewSummaryMarkdown).toContain("CSL-JSON");
    expect(preview.previewSummaryMarkdown).toContain(TAG_RETRACTION_ALERT);

    expect(preview.fallbackRisExport).toContain("DO  - 10.1038/s41586-024-07123-4");
    expect(preview.fallbackRisExport).toContain("AU  - Baran, Phil S.");
    const csl = JSON.parse(preview.fallbackCslJsonExport) as Array<
      Record<string, unknown>
    >;
    expect(csl[0]?.title).toBe(
      "Alternating Current Electrolysis for Selective Arene C-H Amination",
    );
    expect(csl[0]?.["container-title"]).toBe("Nature");

    // Also verify fail-soft behavior when zoteroStatus() throws (e.g. PaperSearch CLI absent)
    const throwingAdapter = {
      zoteroStatus: vi.fn(async () => {
        throw new Error("未检测到 PaperSearch CLI");
      }),
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;
    const reloadedStore = new LiteratureStore(
      root,
      libraryStore,
      throwingAdapter,
    );
    const secondPreview = await reloadedStore.lookupZoteroPreviewSync({
      items: [
        {
          doi: "10.1038/s41586-024-07123-4",
          title: "Alternating Current Electrolysis for Selective Arene C-H Amination",
          authors: ["Phil S. Baran", "Yu Kawamata"],
          journal: "Nature",
          year: 2024,
        },
      ],
    });
    expect(secondPreview.ok).toBe(true);
    expect(secondPreview.zoteroWritable).toBe(false);
    // Deduplicates cleanly against the persisted record from first preview
    const persisted = await reloadedStore.listRecords();
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.volume).toBe("628");
  });

  it("expires pending lookup sync tokens after the 10-minute TTL window", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T08:00:00.000Z"));

    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();

    const zoteroRunSave = vi.fn(async () => ({
      message: "Dry-run ok",
      data: { rows: [{ kind: "new", doi: "10.1021/acs.orglett.4c00001" }] },
    }));

    const fakeAdapter = {
      zoteroStatus: vi.fn(async () => makeZoteroStatus({ write: true })),
      zoteroRunSave,
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const store = new LiteratureStore(root, libraryStore, fakeAdapter);
    const preview = await prepareLookupZoteroSyncPreview(store, {
      items: [
        {
          doi: "10.1021/acs.orglett.4c00001",
          title: "Visible-Light-Driven Radical Borylation",
          authors: ["V. Aggarwal"],
        },
      ],
    });
    expect(preview.approvalToken).toBeTruthy();

    vi.advanceTimersByTime(LOOKUP_ZOTERO_APPROVAL_TTL_MS + 1_000);

    await expect(
      commitLookupZoteroSync(store, preview.approvalToken!),
    ).rejects.toThrow(/已过期/);
    // Only the initial dry-run save was ever called
    expect(zoteroRunSave).toHaveBeenCalledTimes(1);
  });

  it("enforces assertTrustedWindow sender validation on lookupZoteroPreviewSync and lookupZoteroCommitSync IPC channels", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();

    const fakeAdapter = {
      zoteroStatus: vi.fn(async () =>
        makeZoteroStatus({ ok: false, running: false, write: false }),
      ),
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const litStore = new LiteratureStore(root, libraryStore, fakeAdapter);
    const previewSpy = vi.spyOn(litStore, "lookupZoteroPreviewSync");
    const commitSpy = vi.spyOn(litStore, "lookupZoteroCommitSync");

    const mainFrame = {};
    const webContents = { mainFrame, send: vi.fn() };
    const mainWindow = {
      webContents,
      isDestroyed: () => false,
    } as unknown as BrowserWindow;

    const ipc = registerLiteratureHandlers({
      getMainWindow: () => mainWindow,
      services: () =>
        ({
          store: libraryStore,
          literature: litStore,
        }) as unknown as ApplicationServices,
    });

    try {
      const previewHandler = mockedElectron.handlers.get(
        literatureChannels.lookupZoteroPreviewSync,
      )!;
      const commitHandler = mockedElectron.handlers.get(
        literatureChannels.lookupZoteroCommitSync,
      )!;
      expect(previewHandler).toBeTypeOf("function");
      expect(commitHandler).toBeTypeOf("function");

      const untrustedSenderEvent = {
        sender: {},
        senderFrame: mainFrame,
      } as unknown as IpcMainInvokeEvent;
      const untrustedFrameEvent = {
        sender: webContents,
        senderFrame: {},
      } as unknown as IpcMainInvokeEvent;

      expect(() =>
        previewHandler(untrustedSenderEvent, {
          items: [{ title: "Test", authors: [] }],
        }),
      ).toThrow(/未知页面/);
      expect(() =>
        commitHandler(untrustedFrameEvent, "some-token"),
      ).toThrow(/未知页面/);
      expect(previewSpy).not.toHaveBeenCalled();
      expect(commitSpy).not.toHaveBeenCalled();

      const trustedEvent = {
        sender: webContents,
        senderFrame: mainFrame,
      } as unknown as IpcMainInvokeEvent;
      const res = (await previewHandler(trustedEvent, {
        items: [
          {
            doi: "10.1039/d4sc00123a",
            title: "Trusted IPC Zotero Lookup Sync Test",
            authors: ["L. Cronin"],
          },
        ],
      })) as Awaited<ReturnType<typeof litStore.lookupZoteroPreviewSync>>;

      expect(res.ok).toBe(true);
      expect(previewSpy).toHaveBeenCalledTimes(1);
    } finally {
      ipc.dispose();
      litStore.dispose();
    }
  });

  it("sanitizes Crossref/Europe PMC JATS markup (<sub>4</sub>, <jats:p>, &alpha;) across UnifiedLiteratureRecord, .ris, CSL-JSON, and Zotero notes", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();

    const zoteroRunSave = vi.fn(
      async (_settings: unknown, payload: Record<string, unknown>) => ({
        message: payload.dryRun ? "Dry-run ok" : "Saved 1 item",
        data: {
          rows: [
            {
              kind: "new",
              doi: "10.1021/acscatal.5c01234",
              title:
                "Cascade Electric Field in ZnIn2S4/CuCo2O4 & α-MnO2 Photocatalysts",
              item: payload.dryRun ? undefined : "ZOT_JATS_01",
            },
          ],
        },
      }),
    );

    const zoteroRunEdit = vi.fn(
      async (_settings: unknown, payload: Record<string, unknown>) => ({
        message: payload.dryRun ? "Note dry-run ok" : "Note attached",
        data: { changes: [{ key: payload.item ?? "ZOT_JATS_01", change: "note" }] },
      }),
    );

    const fakeAdapter = {
      zoteroStatus: vi.fn(async () => makeZoteroStatus({ write: "yes" })),
      zoteroRunSave,
      zoteroRunEdit,
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const store = new LiteratureStore(root, libraryStore, fakeAdapter);

    const preview = await prepareLookupZoteroSyncPreview(store, {
      collection: "Photocatalysis JATS Clean",
      writeProtocolNotes: true,
      items: [
        {
          doi: "10.1021/acscatal.5c01234",
          title:
            "Cascade Electric Field in ZnIn<sub>2</sub>S<sub>4</sub>/CuCo<sub>2</sub>O<sub>4</sub> &amp; &alpha;-MnO<sub>2</sub>\nPhotocatalysts",
          authors: ["Ming Zhang", "Elena Rossi"],
          journal: "<i>ACS\r\nCatalysis</i>",
          year: 2025,
          volume: "15",
          issue: "3",
          pages: "2100-2112",
          abstract:
            "<jats:title>Abstract</jats:title><jats:p>Selective CH<sub>4</sub> oxidation\nover &alpha;-MnO<sub>2</sub> &amp; Fe<sup>3+</sup> single-atom sites.</jats:p>\r\n<jats:p>Achieves 96% selectivity at 120 &deg;C.</jats:p>",
          protocolNotesMarkdown:
            "- 催化剂: ZnIn₂S₄/CuCo₂O₄ (20 mg)\n- 光照条件: 420 nm LED, 4 h, CH₄ 转化",
        },
      ],
    });

    const expectedTitle =
      "Cascade Electric Field in ZnIn₂S₄/CuCo₂O₄ & α-MnO₂ Photocatalysts";
    const expectedJournal = "ACS Catalysis";
    const expectedAbstract =
      "Selective CH₄ oxidation over α-MnO₂ & Fe³⁺ single-atom sites. Achieves 96% selectivity at 120 °C.";

    // 1. UnifiedLiteratureRecord persisted with clean Unicode text and zero raw JATS tags
    const records = await store.listRecords();
    expect(records).toHaveLength(1);
    expect(records[0]?.title).toBe(expectedTitle);
    expect(records[0]?.journal).toBe(expectedJournal);
    expect(records[0]?.abstract).toBe(expectedAbstract);
    expect(records[0]?.title).not.toMatch(/<|>|&alpha;|&amp;/i);
    expect(records[0]?.abstract).not.toMatch(/<jats:|<sub|<sup|&alpha;|&deg;/i);

    // 2. .ris fallback bundle contains sanitized single-line TI, JO, and AB
    expect(preview.fallbackRisExport).toContain(`TI  - ${expectedTitle}`);
    expect(preview.fallbackRisExport).toContain(`JO  - ${expectedJournal}`);
    expect(preview.fallbackRisExport).toContain(`AB  - ${expectedAbstract}`);

    // 3. CSL-JSON fallback bundle contains sanitized Unicode title, container-title, and abstract
    const csl = JSON.parse(preview.fallbackCslJsonExport) as Array<
      Record<string, unknown>
    >;
    expect(csl).toHaveLength(1);
    expect(csl[0]?.title).toBe(expectedTitle);
    expect(csl[0]?.["container-title"]).toBe(expectedJournal);
    expect(csl[0]?.abstract).toBe(expectedAbstract);

    // 4. Committed Zotero child note uses sanitized Unicode title without JATS tags
    const commitRes = await commitLookupZoteroSync(
      store,
      preview.approvalToken!,
    );
    expect(commitRes.ok).toBe(true);
    expect(commitRes.attachedNotesCount).toBe(1);

    const committedNoteCalls = zoteroRunEdit.mock.calls
      .map((call) => call[1])
      .filter((payload) => payload.dryRun === false);
    expect(committedNoteCalls).toHaveLength(1);
    const noteMarkdown = String(committedNoteCalls[0]?.text ?? "");
    expect(noteMarkdown).toContain(`- **标题**：${expectedTitle}`);
    expect(noteMarkdown).not.toMatch(/<sub|<jats:|&alpha;/i);
  });

  it("preserves KW  - #已核验DOI / KW  - #⚠️撤稿预警 / planned tags and strips embedded newlines in fallbackRisExport", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();

    const closedAdapter = {
      zoteroStatus: vi.fn(async () =>
        makeZoteroStatus({
          ok: false,
          installed: true,
          running: false,
          read: false,
          write: "no",
        }),
      ),
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const store = new LiteratureStore(root, libraryStore, closedAdapter);

    const preview = await prepareLookupZoteroSyncPreview(store, {
      extraTags: ["Photo\nCatalysis", "Z-Scheme\r\nHeterojunction"],
      writeProtocolNotes: true,
      items: [
        {
          doi: "10.1002/anie.202401111",
          title: "Retracted: CH<sub>4</sub> Activation\nUnder Ambient Light",
          authors: ["C. Test"],
          journal: "Angewandte Chemie\nInternational Edition",
          year: 2024,
          abstract: "<jats:p>Line one of abstract.\nLine two with &alpha;-site.</jats:p>",
          isRetracted: true,
          protocolNotesMarkdown: "- 复现核查: 需关注撤稿声明中的空白对照实验",
        },
      ],
    });

    expect(preview.zoteroWritable).toBe(false);
    expect(preview.plannedTags).toEqual([
      "Photo Catalysis",
      "Z-Scheme Heterojunction",
      TAG_ILLUMINATE_LOOKUP,
      TAG_VERIFIED_DOI,
      TAG_RETRACTION_ALERT,
      TAG_PROTOCOL_CARD,
    ]);

    expect(preview.fallbackRisExport).toContain("KW  - Photo Catalysis");
    expect(preview.fallbackRisExport).toContain("KW  - Z-Scheme Heterojunction");
    expect(preview.fallbackRisExport).toContain(`KW  - ${TAG_ILLUMINATE_LOOKUP}`);
    expect(preview.fallbackRisExport).toContain("KW  - #已核验DOI");
    expect(preview.fallbackRisExport).toContain("KW  - #⚠️撤稿预警");
    expect(preview.fallbackRisExport).toContain(`KW  - ${TAG_PROTOCOL_CARD}`);
    expect(preview.fallbackRisExport).toContain(
      "TI  - Retracted: CH₄ Activation Under Ambient Light",
    );
    expect(preview.fallbackRisExport).toContain(
      "JO  - Angewandte Chemie International Edition",
    );
    expect(preview.fallbackRisExport).toContain(
      "AB  - Line one of abstract. Line two with α-site.",
    );

    // Every non-empty line in fallbackRisExport must be a valid single-line RIS tag
    const nonEmptyRisLines = preview.fallbackRisExport
      .split("\n")
      .filter((line) => line.length > 0);
    for (const line of nonEmptyRisLines) {
      expect(line).toMatch(/^[A-Z0-9]{2}  - .*$/);
    }

    // Direct RIS builder test with embedded CR/LF/Unicode line separators in TI, JO, AB, KW
    const directRis = buildLookupZoteroRisExport([
      {
        citation: {
          title: "Multi-line\r\nTitle\u2028With Subscript H<sub>2</sub>O",
          authors: ["A. Researcher"],
          journal: "Journal of\nClean\u2029Energy",
          year: 2026,
          doi: "10.1039/d6ee00001a",
        },
        abstract: "Paragraph 1.\r\nParagraph 2.\u2028Paragraph 3.",
        tags: [
          "Illuminate-Lookup",
          "#已核验DOI",
          "#⚠️撤稿预警",
          "Custom\nTag\r\nLine",
        ],
      },
    ]);
    expect(directRis).toContain("TI  - Multi-line Title With Subscript H₂O");
    expect(directRis).toContain("JO  - Journal of Clean Energy");
    expect(directRis).toContain("AB  - Paragraph 1. Paragraph 2. Paragraph 3.");
    expect(directRis).toContain("KW  - #已核验DOI");
    expect(directRis).toContain("KW  - #⚠️撤稿预警");
    expect(directRis).toContain("KW  - Custom Tag Line");
    for (const line of directRis.split("\n").filter(Boolean)) {
      expect(line).toMatch(/^[A-Z0-9]{2}  - .*$/);
    }
  });
});
