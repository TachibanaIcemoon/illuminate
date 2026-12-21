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
  it("opens an existing project PDF after a web search and keeps the indexed file and history",async()=>{
    const root=await createTempDir();
    const fixture=sampleRecord();
    const pdfPath=join(root,"old.pdf");
    await writeFile(pdfPath,await createValidPdfBytes("Old archive","Example"));
    const store=new LiteratureStore(root,new LibraryStore(root),{fetchImpl:async input=>String(input).includes("openalex")?
      Response.json({results:[{doi:fixture.doi,title:fixture.title}]}):new Response("")});
    await import("node:fs/promises").then(fs=>fs.mkdir(store.literatureDirectory,{recursive:true}));
    await writeFile(store.statePath,JSON.stringify({version:1,records:[{...fixture,pdfPath,downloadStatus:"downloaded"}],downloads:[],searchHistory:[]}));
    const result=await store.search({query:"chemical synthesis",maxResults:1});
    expect(result.records[0]).toMatchObject({id:fixture.id,pdfPath});
    const preview=await store.openInPreview({recordId:fixture.id});
    expect((await store.openInPreview({recordId:fixture.id})).paperId).toBe(preview.paperId);
    await store.search({query:"private query",readOnly:true});
    expect(await store.searchHistory()).toHaveLength(1);
    expect((await store.searchHistory())[0].query).toBe("chemical synthesis");
    store.dispose();
  });
  it("aborts discovery and pagination without writing search history",async()=>{
    const root=await createTempDir();
    const store=new LiteratureStore(root,new LibraryStore(root),{fetchImpl:async(_url,init)=>new Promise((_ok,bad)=>{
      init?.signal?.addEventListener("abort",()=>bad(new Error("cancelled")));
    })});
    const job=store.search({query:"example",requestId:"qa"});
    store.cancelSearch("qa");
    await expect(job).rejects.toThrow();
    expect(await store.searchHistory()).toHaveLength(0);
    store.dispose();
  });
});
