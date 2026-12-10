import { mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { afterEach, describe, expect, it } from "vitest";
import { LibraryStore } from "./library-store.js";
import {
  createDefaultLiteratureSettings,
  LiteratureStore,
} from "./literature-store.js";
import {
  PaperSearchAdapter,
  resolvePaperSearchRuntime,
  type SpawnExecutionRequest,
  type SpawnExecutionResult,
} from "./paper-search-adapter.js";

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createMinimalValidPdf(path: string, title: string): Promise<void> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const page = pdf.addPage([400, 300]);
  page.drawText(title, { x: 24, y: 240, size: 14 });
  const bytes = await pdf.save();
  await writeFile(path, bytes);
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
});

describe("PaperSearchAdapter and LiteratureStore", () => {
  it("resolves Windows .cmd npm shim to sibling dist/cli.js and executes real subprocesses with shell:false and @tempFile JSON args", async () => {
    const dir = await makeTempDir("illuminate-ps-cli-");
    const pkgDir = join(dir, "node_modules", "papersearch", "dist");
    await mkdir(pkgDir, { recursive: true });
    const cliJsPath = join(pkgDir, "cli.js");
    const cmdShimPath = join(dir, "paper-search.cmd");

    // Mock external CLI script reading --json-args @<file> and writing progress to stderr + JSON to stdout
    const mockCliSource = `
      import { readFileSync } from "node:fs";
      const argv = process.argv.slice(2);
      if (argv[0] === "--version") {
        process.stdout.write("0.9.1\\n");
        process.exit(0);
      }
      if (argv[0] === "run") {
        const tool = argv[1];
        const flagIdx = argv.indexOf("--json-args");
        const argSpec = argv[flagIdx + 1] || "";
        const raw = argSpec.startsWith("@") ? readFileSync(argSpec.slice(1), "utf8") : argSpec;
        if (raw.charCodeAt(0) === 0xFEFF) {
          throw new Error("Unexpected UTF-8 BOM");
        }
        const parsed = JSON.parse(raw);
        process.stderr.write("[progress] querying authoritative sources...\\n");
        process.stdout.write(JSON.stringify({
          ok: true,
          tool,
          message: "DOI lookup: 1 of 1 found.",
          data: {
            doi: parsed.doi,
            papers: [
              {
                paper_id: "10.1038/s41586-023-06792-0",
                doi: parsed.doi,
                title: "光催化多目标贝叶斯优化：" + (parsed.note || "verified"),
                authors: "Alice Chen; Bob Li",
                journal: "Nature",
                year: 2024,
                abstract: "Short abstract.",
                citation_count: 18,
                source: "crossref"
              },
              {
                paper_id: "W1234567",
                doi: parsed.doi,
                title: "光催化多目标贝叶斯优化：" + (parsed.note || "verified"),
                authors: "Alice Chen; Bob Li",
                journal: "Nature",
                year: 2024,
                abstract: "Full detailed abstract from OpenAlex with Chinese query intact.",
                citation_count: 64,
                pdf_url: "https://example.org/oa.pdf",
                source: "openalex",
                extra: JSON.stringify({ pmcid: "PMC9988776" })
              }
            ],
            sources_used: ["crossref", "openalex"],
            source_results: { crossref: 1, openalex: 1 },
            failed_sources: [],
            errors: {},
            warnings: []
          }
        }) + "\\n");
        process.exit(0);
      }
    `;
    await writeFile(cliJsPath, mockCliSource, "utf8");
    await writeFile(
      cmdShimPath,
      '@ECHO off\r\n"%~dp0\\node.exe" "%~dp0\\node_modules\\papersearch\\dist\\cli.js" %*\r\n',
      "utf8",
    );

    const resolved = resolvePaperSearchRuntime(cmdShimPath, process.env, "win32");
    expect(resolved.installed).toBe(true);
    expect(resolved.entryScript).toBe(cliJsPath);
    expect(resolved.executable?.toLowerCase().endsWith(".cmd")).toBe(false);

    const adapter = new PaperSearchAdapter();
    const settings = {
      ...createDefaultLiteratureSettings(dir),
      customCliPath: cmdShimPath,
    };

    const beforeTmp = (await readdir(tmpdir())).filter((f) => f.startsWith("illuminate-ps-"));
    const searchRes = await adapter.search(settings, {
      query: "https://doi.org/10.1038/s41586-023-06792-0",
    });
    const afterTmp = (await readdir(tmpdir())).filter((f) => f.startsWith("illuminate-ps-"));

    // Ensures temporary JSON args file is always deleted in finally
    expect(afterTmp.length).toBeLessThanOrEqual(beforeTmp.length);
    expect(searchRes.mode).toBe("doi");
    expect(searchRes.records).toHaveLength(1);
    expect(searchRes.records[0].sources).toEqual(["crossref", "openalex"]);
    expect(searchRes.records[0].citationCount).toBe(64);
    expect(searchRes.records[0].pmcid).toBe("PMC9988776");
    expect(searchRes.records[0].abstract).toContain("Full detailed abstract");
    expect(searchRes.records[0].verified?.doiVerified).toBe(true);
  });

  it("enforces config key allowlisting, masks secrets in recentLogs, and enforces zero-hallucination gates for snippets and metrics", async () => {
    const dir = await makeTempDir("illuminate-ps-mock-");
    const cliJs = join(dir, "cli.js");
    await writeFile(cliJs, "// stub", "utf8");

    const configuredKeys = new Map<string, string>();

    const mockRunner = async (req: SpawnExecutionRequest): Promise<SpawnExecutionResult> => {
      const args = req.args.slice(1); // strip cliJs
      if (args[0] === "config" && args[1] === "set") {
        configuredKeys.set(args[2], args[3]);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, key: args[2], value: "***" }),
          stderr: "",
          timedOut: false,
          durationMs: 5,
        };
      }
      if (args[0] === "config" && args[1] === "get") {
        const key = args[2];
        const has = configuredKeys.has(key);
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, key, configured: has, value: has ? "***" : "" }),
          stderr: "",
          timedOut: false,
          durationMs: 4,
        };
      }
      if (args[0] === "school" && args[1] === "status") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, installed: false, complete: false, enabled: false, executable: "" }),
          stderr: "",
          timedOut: false,
          durationMs: 4,
        };
      }
      if (args[0] === "run" && args[1] === "get_paper_by_doi") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            tool: "get_paper_by_doi",
            message: "DOI lookup: 1 of 1 found.",
            data: {
              papers: [
                {
                  paper_id: "W999",
                  doi: "10.1038/s41557-024-01500-1",
                  title: "Photoredox Catalysis Paper",
                  journal: "Nature Chemistry",
                  citation_count: 112,
                  source: "openalex",
                },
              ],
            },
          }),
          stderr: "",
          timedOut: false,
          durationMs: 8,
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ ok: true }),
        stderr: "",
        timedOut: false,
        durationMs: 3,
      };
    };

    const adapter = new PaperSearchAdapter({
      runner: mockRunner,
      env: { PATH: process.env.PATH },
    });
    const settings = {
      ...createDefaultLiteratureSettings(dir),
      customCliPath: cliJs,
    };

    await expect(
      adapter.setConfigKey(settings, "ARBITRARY_UNSAFE_KEY", "abc"),
    ).rejects.toThrow(/不允许写入/);

    const superSecret = "sk-secret-value-987654321";
    await adapter.setConfigKey(settings, "EASYSCHOLAR_KEY", superSecret);
    const logsText = JSON.stringify(adapter.getRecentLogs());
    expect(logsText).not.toContain(superSecret);
    expect(logsText).toContain("EASYSCHOLAR_KEY ***");

    // Clear key to test unconfigured metrics & snippets zero-hallucination behavior
    configuredKeys.clear();

    const snippetRes = await adapter.snippets(settings, {
      query: "photocatalytic stock solution preparation",
    });
    expect(snippetRes.configured).toBe(false);
    expect(snippetRes.requiresApiKey).toBe(true);
    expect(snippetRes.items).toEqual([]);

    const metricsRes = await adapter.metrics(settings, {
      journals: ["Nature Chemistry"],
      dois: ["10.1038/s41557-024-01500-1"],
    });
    expect(metricsRes.configured).toBe(false);
    expect(metricsRes.rows).toHaveLength(1);
    expect(metricsRes.rows[0].status).toBe("unconfigured");
    expect(metricsRes.rows[0].impactFactor).toBeUndefined();
    expect(metricsRes.rows[0].jcrQuartile).toBeUndefined();
    // Real citation count from OpenAlex is still preserved without fabricating IF/quartiles
    expect(metricsRes.rows[0].citationCount).toBe(112);

    const schoolRes = await adapter.configureSchool(settings, {
      institution: "CARSI Test Institution",
      carsiOnly: true,
    });
    expect(schoolRes.ok).toBe(false);
    expect(schoolRes.code).toBe("school_extension_not_installed");
  });

  it("discovers and downloads Open-Access Supporting Information via NCBI PMC JATS XML and Springer Nature ESM URLs", async () => {
    const dir = await makeTempDir("illuminate-oa-si-");
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return new Response(
          JSON.stringify({ esearchresult: { idlist: ["10887766"] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("efetch.fcgi")) {
        const jatsXml = `<?xml version="1.0"?>
          <article xmlns:xlink="http://www.w3.org/1999/xlink">
            <body>
              <supplementary-material id="MOESM1">
                <caption><p>Supplementary Information: Experimental Procedures and HPLC Spectra</p></caption>
                <media xlink:href="41586_2024_7123_MOESM1_ESM.pdf" mimetype="application" mime-subtype="pdf" />
              </supplementary-material>
            </body>
          </article>`;
        return new Response(jatsXml, {
          status: 200,
          headers: { "content-type": "application/xml" },
        });
      }
      if (
        url ===
          "https://static-content.springer.com/esm/art%3A10.1038%2Fs41586-024-07123-4/MediaObjects/41586_2024_7123_MOESM1_ESM.pdf" &&
        init?.method === "HEAD"
      ) {
        return new Response(null, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": String(pdfBytes.byteLength),
          },
        });
      }
      if (url.includes("MOESM1_ESM.pdf") && (!init?.method || init.method === "GET")) {
        return new Response(pdfBytes, {
          status: 200,
          headers: {
            "content-type": "application/pdf",
            "content-length": String(pdfBytes.byteLength),
          },
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new PaperSearchAdapter({ fetchImpl: mockFetch });
    const discovered = await adapter.discoverOaSupplements({
      doi: "10.1038/s41586-024-07123-4",
      supplements: [],
    });

    expect(discovered).toHaveLength(1);
    expect(discovered[0].filename).toBe("41586_2024_7123_MOESM1_ESM.pdf");
    expect(discovered[0].status).toBe("available");
    expect(discovered[0].source).toBe("oa-pmc-springer");

    const saved = await adapter.downloadOaSupplement(discovered[0], dir);
    expect(saved.status).toBe("saved");
    expect(saved.path).toBe(join(dir, "supplements", "41586_2024_7123_MOESM1_ESM.pdf"));
    expect(saved.size).toBe(pdfBytes.byteLength);
  });

  it("bridges Literature -> Open in Preview with 100% zero duplication, links Main + SI PDFs, and enforces the Zotero 2-step dry-run gate", async () => {
    const dataRoot = await makeTempDir("illuminate-lit-store-");
    const downloadsDir = join(dataRoot, "Downloads");
    await mkdir(downloadsDir, { recursive: true });

    const cliJs = join(dataRoot, "cli.js");
    await writeFile(cliJs, "// stub", "utf8");

    const mainPdfPath = join(downloadsDir, "article-main.pdf");
    const siPdfPath = join(downloadsDir, "article-si.pdf");
    await createMinimalValidPdf(mainPdfPath, "Closed-Loop Photochemistry Main Text");
    await createMinimalValidPdf(siPdfPath, "Closed-Loop Photochemistry Supporting Information");

    const zoteroSaveCalls: Array<Record<string, unknown>> = [];

    const mockRunner = async (req: SpawnExecutionRequest): Promise<SpawnExecutionResult> => {
      const args = req.args.slice(1);
      if (args[0] === "run") {
        const tool = args[1];
        const jsonArgPath = args[3].slice(1);
        const { readFile } = await import("node:fs/promises");
        const parsedArgs = JSON.parse(await readFile(jsonArgPath, "utf8")) as Record<
          string,
          unknown
        >;

        if (tool === "get_paper_by_doi") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              tool,
              message: "DOI lookup: 1 of 1 found.",
              data: {
                papers: [
                  {
                    paper_id: "10.1038/s41586-025-00001-9",
                    doi: "10.1038/s41586-025-00001-9",
                    title: "Closed-Loop Photochemistry Automation",
                    authors: "Lin Zhou; Clara Wang",
                    journal: "Nature",
                    year: 2025,
                    abstract: "Real verified abstract.",
                    citation_count: 29,
                    source: "crossref",
                  },
                ],
                sources_used: ["crossref"],
              },
            }),
            stderr: "",
            timedOut: false,
            durationMs: 5,
          };
        }

        if (tool === "download_with_fallback") {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              tool,
              message: "Download with fallback ok.",
              data: {
                status: "ok",
                path: mainPdfPath,
                supplements: [
                  {
                    label: "Supporting Information PDF",
                    status: "saved",
                    file: siPdfPath,
                  },
                ],
                attempts: [
                  { stage: "repositories", status: "ok", message: "Saved from PMC" },
                ],
              },
            }),
            stderr: "",
            timedOut: false,
            durationMs: 10,
          };
        }

        if (tool === "zotero_save") {
          zoteroSaveCalls.push(parsedArgs);
          const isDry = Boolean(parsedArgs.dryRun);
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              tool,
              message: isDry ? "1 new item. Nothing was written (dryRun)." : "Written: 1 new item.",
              data: {
                dryRun: isDry,
                summary: ["1 篇新建条目并挂载 PDF 与 1 份 SI"],
                rows: [
                  {
                    doi: "10.1038/s41586-025-00001-9",
                    title: "Closed-Loop Photochemistry Automation",
                    kind: "new",
                    item: isDry ? undefined : "ZKEY9988",
                    pdf: mainPdfPath,
                    supplements: 1,
                  },
                ],
              },
            }),
            stderr: "",
            timedOut: false,
            durationMs: 8,
          };
        }
      }

      return {
        exitCode: 0,
        stdout: JSON.stringify({ ok: true }),
        stderr: "",
        timedOut: false,
        durationMs: 3,
      };
    };

    const libraryStore = new LibraryStore(dataRoot);
    await libraryStore.initialize();

    const adapter = new PaperSearchAdapter({
      runner: mockRunner,
      fetchImpl: async () => new Response("Not Found", { status: 404 }),
    });
    const litStore = new LiteratureStore(dataRoot, libraryStore, adapter);
    await litStore.saveAdapterSettings({
      customCliPath: cliJs,
      downloadDirectory: downloadsDir,
      discoverOaSupplements: false,
    });

    const searchOut = await litStore.search({
      query: "10.1038/s41586-025-00001-9",
    });
    expect(searchOut.records).toHaveLength(1);
    const recordId = searchOut.records[0].id;

    // Wait for download task completion via onDownloadEvent
    const finishedPromise = new Promise<void>((resolveDone, rejectDone) => {
      const timer = setTimeout(() => rejectDone(new Error("Download task timed out")), 5_000);
      const unsub = litStore.onDownloadEvent((event) => {
        if (event.task?.status === "succeeded") {
          clearTimeout(timer);
          unsub();
          resolveDone();
        } else if (event.task?.status === "failed") {
          clearTimeout(timer);
          unsub();
          rejectDone(new Error(event.task.error || "Download failed"));
        }
      });
    });

    await litStore.enqueueDownload({
      items: [{ recordId }],
      includeSupplements: true,
    });
    await finishedPromise;

    // First Open in Preview: imports main PDF + linked SI PDF into LibraryStore
    const firstOpen = await litStore.openInPreview({ recordId, target: "main" });
    expect(firstOpen.alreadyInPreview).toBe(false);
    expect(firstOpen.importedSupplementPaperIds).toHaveLength(1);

    const libraryAfterFirst = await libraryStore.load();
    expect(libraryAfterFirst.papers).toHaveLength(2);
    const mainPaper = libraryAfterFirst.papers.find((p) => p.id === firstOpen.paperId)!;
    const siPaper = libraryAfterFirst.papers.find(
      (p) => p.id === firstOpen.importedSupplementPaperIds[0],
    )!;
    expect(mainPaper.doi).toBe("10.1038/s41586-025-00001-9");
    expect(mainPaper.attachmentRole).toBe("main");
    expect(siPaper.attachmentRole).toBe("supplement");
    expect(siPaper.parentPaperId).toBe(mainPaper.id);

    // Second Open in Preview: 100% zero duplication!
    const secondOpen = await litStore.openInPreview({ recordId, target: "main" });
    expect(secondOpen.alreadyInPreview).toBe(true);
    expect(secondOpen.paperId).toBe(firstOpen.paperId);
    expect(secondOpen.importedSupplementPaperIds).toHaveLength(0);
    expect((await libraryStore.load()).papers).toHaveLength(2);

    // Opening the SI PDF directly also reuses the linked SI Paper without duplication
    const siOpen = await litStore.openInPreview({ recordId, target: "supplement" });
    expect(siOpen.alreadyInPreview).toBe(true);
    expect(siOpen.paperId).toBe(siPaper.id);
    expect((await libraryStore.load()).papers).toHaveLength(2);

    // Zotero two-step authorization gate
    await expect(litStore.zoteroCommitSave("forged-token")).rejects.toThrow(/授权令牌无效/);

    const preview = await litStore.zoteroPreviewSave({
      recordIds: [recordId],
      collection: "Photochemistry",
    });
    expect(preview.operation).toBe("save");
    expect(zoteroSaveCalls).toHaveLength(1);
    expect(zoteroSaveCalls[0].dryRun).toBe(true);

    const commitRes = await litStore.zoteroCommitSave(preview.approvalToken);
    expect(zoteroSaveCalls).toHaveLength(2);
    expect(zoteroSaveCalls[1].dryRun).toBe(false);
    expect(commitRes.dryRun).toBe(false);

    // Single-use token cannot be replayed
    await expect(litStore.zoteroCommitSave(preview.approvalToken)).rejects.toThrow(
      /授权令牌无效/,
    );

    const updatedRec = (await litStore.listRecords()).find((r) => r.id === recordId);
    expect(updatedRec?.zoteroKey).toBe("ZKEY9988");

    litStore.dispose();
  });

  it("enforces strict 1-by-1 serial execution for CNKI items even when concurrencyMode is parallel, supports cancellation, and categorizes environment entries", async () => {
    const dataRoot = await makeTempDir("illuminate-cnki-serial-");
    const cliJs = join(dataRoot, "cli.js");
    await writeFile(cliJs, "// stub", "utf8");

    let activeCnkiCount = 0;
    let peakCnkiConcurrency = 0;

    const mockRunner = async (req: SpawnExecutionRequest): Promise<SpawnExecutionResult> => {
      const args = req.args.slice(1);
      if (args[0] === "--version") {
        return { exitCode: 0, stdout: "0.9.1\n", stderr: "", timedOut: false, durationMs: 2 };
      }
      if (args[0] === "doctor") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            config: {
              path: join(dataRoot, "config.json"),
              entries: [
                { key: "EASYSCHOLAR_KEY", configured: true, source: "user_config", value: "es_***99" },
                { key: "SEMANTIC_SCHOLAR_API_KEY", configured: false, source: "missing", value: "" },
                { key: "ZOTERO_LOCAL_KEY", configured: true, source: "user_config", value: "hidden" },
              ],
            },
            school: { installed: false, complete: false, enabled: false, upToDate: false, notes: [] },
          }),
          stderr: "",
          timedOut: false,
          durationMs: 4,
        };
      }
      if (args[0] === "tools") {
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            tools: [{ name: "search_papers", description: "Multi-source search" }],
          }),
          stderr: "",
          timedOut: false,
          durationMs: 3,
        };
      }
      if (args[0] === "run" && args[1] === "download_cnki") {
        activeCnkiCount += 1;
        peakCnkiConcurrency = Math.max(peakCnkiConcurrency, activeCnkiCount);
        await new Promise<void>((resolveDelay, rejectDelay) => {
          const timer = setTimeout(resolveDelay, 40);
          req.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              rejectDelay(new Error("操作已取消。"));
            },
            { once: true },
          );
        });
        activeCnkiCount -= 1;
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            tool: "download_cnki",
            message: "Downloaded 1 CNKI item.",
            data: { succeeded: 1, folder: dataRoot },
          }),
          stderr: "",
          timedOut: false,
          durationMs: 40,
        };
      }
      return {
        exitCode: 0,
        stdout: JSON.stringify({ ok: true }),
        stderr: "",
        timedOut: false,
        durationMs: 2,
      };
    };

    const libraryStore = new LibraryStore(dataRoot);
    await libraryStore.initialize();
    const adapter = new PaperSearchAdapter({ runner: mockRunner });
    const litStore = new LiteratureStore(dataRoot, libraryStore, adapter);
    await litStore.saveAdapterSettings({
      customCliPath: cliJs,
      concurrencyMode: "parallel",
      maxConcurrentDownloads: 4,
      discoverOaSupplements: false,
    });

    const envStatus = await litStore.environment();
    expect(envStatus.installed).toBe(true);
    expect(envStatus.version).toBe("0.9.1");
    expect(envStatus.toolsCount).toBe(1);
    expect(envStatus.configEntries.some((e) => e.key === "ZOTERO_LOCAL_KEY")).toBe(false);
    expect(
      envStatus.configEntries.find((e) => e.key === "EASYSCHOLAR_KEY")?.category,
    ).toBe("recommended");

    const allDone = new Promise<void>((resolveAll) => {
      const unsub = litStore.onDownloadEvent((ev) => {
        if (
          ev.tasks.length >= 3 &&
          ev.tasks.every((t) => t.status === "succeeded" || t.status === "cancelled")
        ) {
          unsub();
          resolveAll();
        }
      });
    });

    const tasks = await litStore.enqueueDownload({
      items: [
        { cnkiId: "cnki:1", title: "光化学反应连续流自动化研究一", source: "cnki" },
        { cnkiId: "cnki:2", title: "光化学反应连续流自动化研究二", source: "cnki" },
        { cnkiId: "cnki:3", title: "光化学反应连续流自动化研究三", source: "cnki" },
      ],
    });

    // Cancel the third queued task immediately while the first runs serially
    await litStore.cancelDownload(tasks[2].taskId);
    await allDone;

    expect(peakCnkiConcurrency).toBe(1);
    const finalTasks = await litStore.listDownloads();
    expect(finalTasks.find((t) => t.taskId === tasks[2].taskId)?.status).toBe("cancelled");

    litStore.dispose();
  });
});
