import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LiteratureDoiVerifyResponse,
  LiteratureDownloadTask,
  LiteratureSearchResponse,
  LiteratureSupplementItem,
  UnifiedLiteratureRecord,
} from "../src/shared/literature/types.js";
import { LibraryStore } from "./library-store.js";
import { LiteratureStore, retainDownloadHistory } from "./literature-store.js";
import type { PaperSearchAdapter } from "./paper-search-adapter.js";

const temporaryDirectories: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(process.cwd(), ".illuminate-lit-test-"));
  temporaryDirectories.push(dir);
  return dir;
}

async function createValidPdfBytes(title: string, bodyLine: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  page.drawText(title, { x: 48, y: 720, size: 16, font });
  page.drawText(bodyLine, { x: 48, y: 690, size: 11, font });
  return doc.save();
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function sampleRecord(overrides: Partial<UnifiedLiteratureRecord> = {}): UnifiedLiteratureRecord {
  const now = "2026-12-09T10:00:00.000Z";
  return {
    id: "lit-rec-54457",
    doi: "10.1038/s41467-024-54457-x",
    pmid: "39578459",
    pmcid: "PMC11585555",
    title:
      "An automatic end-to-end chemical synthesis development platform powered by large language models",
    authors: ["Y. Ruan", "C. Lu", "N. Xu"],
    journal: "Nature Communications",
    year: 2024,
    abstract: "Autonomous LLM-driven chemical synthesis workflow.",
    sources: ["crossref", "openalex", "pubmed"],
    citationCount: 280,
    supplements: [],
    downloadStatus: "none",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("LiteratureStore & LibraryStore Preview linkage integration", () => {
  it("keeps queued work and unique project papers beyond the recent history limit", () => {
    const archive={status:"succeeded",projectID:"project-1",projectFile:"论文/a.pdf",pdfPath:"project-1/论文/a.pdf"} as LiteratureDownloadTask;
    const tasks=[archive,...Array.from({length:299},()=>({status:"failed"} as LiteratureDownloadTask)),
      {status:"cancelled"} as LiteratureDownloadTask,{status:"queued"} as LiteratureDownloadTask,
      {...archive},{...archive,projectID:"project-2"},{status:"running"} as LiteratureDownloadTask];
    expect(retainDownloadHistory(tasks)).toEqual([...tasks.slice(0,300),tasks[301],tasks[303],tasks[304]]);
  });
  it("merges multi-source search results, persists history, and verifies DOIs cleanly", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 2 }));
    await libraryStore.initialize();

    const searchSpy = vi.fn(async (): Promise<LiteratureSearchResponse> => ({
      query: "10.1038/s41467-024-54457-x",
      effectiveQuery: "10.1038/s41467-024-54457-x",
      mode: "doi",
      sourcesRequested: ["crossref", "openalex", "pubmed"],
      sourcesUsed: ["crossref", "openalex", "pubmed"],
      sourceCounts: { crossref: 1, openalex: 1, pubmed: 1 },
      failedSources: [],
      errors: {},
      rawTotal: 3,
      deduplicatedTotal: 1,
      records: [sampleRecord()],
      warnings: [],
      searchedAt: "2026-12-09T10:01:00.000Z",
    }));

    const verifySpy = vi.fn(async (): Promise<LiteratureDoiVerifyResponse> => ({
      requested: ["10.1038/s41467-024-54457-x", "10.9999/fake-fabricated-doi"],
      found: [
        sampleRecord({
          verified: {
            doiVerified: true,
            verifiedAt: "2026-12-09T10:02:00.000Z",
            verifiedSources: ["crossref", "openalex", "pubmed", "europepmc"],
          },
        }),
      ],
      notFound: ["10.9999/fake-fabricated-doi"],
      lookupFailed: [],
      verifiedAt: "2026-12-09T10:02:00.000Z",
    }));

    const fakeAdapter = {
      search: searchSpy,
      verifyDois: verifySpy,
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const litStore = new LiteratureStore(root, libraryStore, fakeAdapter);
    const searchRes = await litStore.search({
      query: "10.1038/s41467-024-54457-x",
      mode: "doi",
    });

    expect(searchRes.records).toHaveLength(1);
    expect(searchRes.records[0].doi).toBe("10.1038/s41467-024-54457-x");
    const history = await litStore.searchHistory();
    expect(history).toHaveLength(1);
    expect(history[0].query).toBe("10.1038/s41467-024-54457-x");

    const verifyRes = await litStore.verifyDois([
      "10.1038/s41467-024-54457-x",
      "10.9999/fake-fabricated-doi",
    ]);
    expect(verifyRes.found[0].verified?.doiVerified).toBe(true);
    expect(verifyRes.notFound).toEqual(["10.9999/fake-fabricated-doi"]);

    // Reload from disk in a fresh LiteratureStore instance to prove persistence
    const reloaded = new LiteratureStore(root, libraryStore, fakeAdapter);
    const records = await reloaded.listRecords();
    expect(records).toHaveLength(1);
    expect(records[0].verified?.doiVerified).toBe(true);
    expect(records[0].verified?.verifiedSources).toContain("crossref");
  });

  it("downloads main PDF + OA SI PDF and bridges into Preview with zero duplicate imports", async () => {
    const root = await createTempDir();
    const mainPdfFile = join(root, "s41467-024-54457-x.pdf");
    const siPdfFile = join(root, "41467_2024_54457_MOESM1_ESM.pdf");
    await writeFile(
      mainPdfFile,
      await createValidPdfBytes(
        "Main Article 10.1038/s41467-024-54457-x",
        "LLM chemical synthesis platform main manuscript body.",
      ),
    );
    await writeFile(
      siPdfFile,
      await createValidPdfBytes(
        "Supplementary Information 10.1038/s41467-024-54457-x",
        "Supplementary experimental procedures, NMR and HPLC spectra.",
      ),
    );

    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 2 }));
    await libraryStore.initialize();

    const siCandidate: LiteratureSupplementItem = {
      id: "si-moesm1",
      label: "Supplementary Information",
      filename: "41467_2024_54457_MOESM1_ESM.pdf",
      remoteUrl:
        "https://static-content.springer.com/esm/art%3A10.1038%2Fs41467-024-54457-x/MediaObjects/41467_2024_54457_MOESM1_ESM.pdf",
      mimeType: "application/pdf",
      status: "available",
      source: "oa-pmc-springer",
    };

    const fakeAdapter = {
      search: vi.fn(async (): Promise<LiteratureSearchResponse> => ({
        query: "10.1038/s41467-024-54457-x",
        effectiveQuery: "10.1038/s41467-024-54457-x",
        mode: "doi",
        sourcesRequested: ["crossref", "pmc"],
        sourcesUsed: ["crossref", "pmc"],
        sourceCounts: { crossref: 1, pmc: 1 },
        failedSources: [],
        errors: {},
        rawTotal: 2,
        deduplicatedTotal: 1,
        records: [sampleRecord()],
        warnings: [],
        searchedAt: "2026-12-09T10:05:00.000Z",
      })),
      downloadSinglePaper: vi.fn(async () => ({
        ok: true,
        pdfPath: mainPdfFile,
        supplements: [],
        attempts: [{ stage: "repositories" as const, status: "ok" as const, detail: "PMC11585555" }],
      })),
      discoverOaSupplements: vi.fn(async () => [siCandidate]),
      downloadOaSupplement: vi.fn(async () => ({
        ...siCandidate,
        path: siPdfFile,
        size: 1420,
        status: "saved" as const,
      })),
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const litStore = new LiteratureStore(root, libraryStore, fakeAdapter);
    const searched = await litStore.search({
      query: "10.1038/s41467-024-54457-x",
      mode: "doi",
    });
    const recordId = searched.records[0].id;

    // Wait for download task completion event
    const completedPromise = new Promise<void>((resolveDone, rejectDone) => {
      const timer = setTimeout(() => rejectDone(new Error("Download queue timed out")), 10_000);
      const unsub = litStore.onDownloadEvent((event) => {
        if (!event.task) return;
        if (event.task.status === "succeeded" || event.task.status === "partial") {
          clearTimeout(timer);
          unsub();
          resolveDone();
        } else if (event.task.status === "failed") {
          clearTimeout(timer);
          unsub();
          rejectDone(new Error(event.task.error || "Download failed"));
        }
      });
    });

    await litStore.enqueueDownload({
      items: [{ recordId, doi: "10.1038/s41467-024-54457-x" }],
      includeSupplements: true,
      discoverOpenAccessSupplements: true,
    });
    await completedPromise;

    // First Open in Preview: imports BOTH Main PDF and linked SI PDF cleanly
    const firstOpen = await litStore.openInPreview({ recordId, target: "main" });
    expect(firstOpen.alreadyInPreview).toBe(false);
    expect(firstOpen.importedSupplementPaperIds).toHaveLength(1);

    const libraryAfterFirst = await libraryStore.load();
    expect(libraryAfterFirst.papers).toHaveLength(2);
    const mainPaper = libraryAfterFirst.papers.find((p) => p.id === firstOpen.paperId);
    const siPaper = libraryAfterFirst.papers.find(
      (p) => p.id === firstOpen.importedSupplementPaperIds[0],
    );
    expect(mainPaper?.doi).toBe("10.1038/s41467-024-54457-x");
    expect(mainPaper?.journal).toBe("Nature Communications");
    expect(mainPaper?.year).toBe(2024);
    expect(mainPaper?.attachmentRole).toBe("main");
    expect(mainPaper?.supplementPaths).toContain(siPdfFile);
    expect(siPaper?.attachmentRole).toBe("supplement");
    expect(siPaper?.parentPaperId).toBe(mainPaper?.id);

    // Second Open in Preview: MUST reuse existing papers with ZERO duplicate storage!
    const secondOpen = await litStore.openInPreview({ recordId, target: "main" });
    expect(secondOpen.alreadyInPreview).toBe(true);
    expect(secondOpen.paperId).toBe(firstOpen.paperId);
    expect(secondOpen.importedSupplementPaperIds).toHaveLength(0);

    const libraryAfterSecond = await libraryStore.load();
    expect(libraryAfterSecond.papers).toHaveLength(2);
  });

  it("enforces mandatory dryRun preview and single-use user authorization token before Zotero write", async () => {
    const root = await createTempDir();
    const libraryStore = new LibraryStore(root, async () => ({ pageCount: 1 }));
    await libraryStore.initialize();

    const zoteroRunSave = vi.fn(async (_settings: unknown, payload: Record<string, unknown>) => ({
      message: payload.dryRun ? "Dry-run preview ready" : "Saved 1 item to Zotero",
      data: {
        collection: { path: "LLM Synthesis", created: true },
        rows: [
          {
            kind: "new",
            doi: "10.1038/s41467-024-54457-x",
            title: "An automatic end-to-end chemical synthesis development platform",
            item: payload.dryRun ? undefined : "ZOTKEY88",
            pdf: true,
            supplements: 1,
          },
        ],
      },
    }));

    const fakeAdapter = {
      search: vi.fn(async (): Promise<LiteratureSearchResponse> => ({
        query: "10.1038/s41467-024-54457-x",
        effectiveQuery: "10.1038/s41467-024-54457-x",
        mode: "doi",
        sourcesRequested: ["crossref"],
        sourcesUsed: ["crossref"],
        sourceCounts: { crossref: 1 },
        failedSources: [],
        errors: {},
        rawTotal: 1,
        deduplicatedTotal: 1,
        records: [sampleRecord()],
        warnings: [],
        searchedAt: "2026-12-09T10:10:00.000Z",
      })),
      zoteroRunSave,
      dispose: vi.fn(),
    } as unknown as PaperSearchAdapter;

    const litStore = new LiteratureStore(root, libraryStore, fakeAdapter);
    const searched = await litStore.search({
      query: "10.1038/s41467-024-54457-x",
      mode: "doi",
    });

    // Direct commit without preview token MUST reject without calling Zotero
    await expect(litStore.zoteroCommitSave("unapproved-token")).rejects.toThrow(/授权令牌无效/);
    expect(zoteroRunSave).not.toHaveBeenCalled();

    // Preview invokes dryRun: true
    const preview = await litStore.zoteroPreviewSave({
      recordIds: [searched.records[0].id],
      collection: "LLM Synthesis",
      tags: ["NatureComm", "Synthesis"],
    });
    expect(zoteroRunSave).toHaveBeenCalledTimes(1);
    expect(zoteroRunSave.mock.calls[0][1].dryRun).toBe(true);
    expect(preview.approvalToken).toBeTruthy();
    expect(preview.summaryLines.join("\n")).toContain("LLM Synthesis");

    // Authorized commit invokes dryRun: false and records zoteroKey
    await litStore.zoteroCommitSave(preview.approvalToken);
    expect(zoteroRunSave).toHaveBeenCalledTimes(2);
    expect(zoteroRunSave.mock.calls[1][1].dryRun).toBe(false);

    const updated = (await litStore.listRecords())[0];
    expect(updated.zoteroKey).toBe("ZOTKEY88");

    // Token is single-use and cannot be replayed
    await expect(litStore.zoteroCommitSave(preview.approvalToken)).rejects.toThrow(/授权令牌无效/);
  });
});
