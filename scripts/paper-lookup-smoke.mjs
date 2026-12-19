import { revealToolbox } from "./toolbox-smoke-helpers.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(scriptPath), "..");

let activeWindow;
let allowOffscreenShow = false;
let rendererDiagnostics = [];
let diagnosticsPath;

if (process.env.ILLUMINATE_LOOKUP_SMOKE_CHILD === "1") {
  void runElectronChild().catch(async (error) => {
    const details = error instanceof Error ? `${error.stack ?? error.message}\n` : `${String(error)}\n`;
    process.stderr.write(details);
    try {
      const runRoot = process.env.ILLUMINATE_LOOKUP_SMOKE_ROOT;
      if (runRoot) {
        mkdirSync(runRoot, { recursive: true });
        await writeFile(join(runRoot, "error.txt"), details);
      }
    } catch {
      // Ignore secondary write failure.
    }
    process.exitCode = 1;
    const electron = require("electron");
    electron.app.exit(1);
  });
} else {
  await runOrchestrator();
}

async function runOrchestrator() {
  const runID = new Date().toISOString().replace(/[:.]/g, "-");
  const runRoot = join(projectRoot, ".qa", "paper-lookup-smoke", runID);
  const evidenceDir = process.env.ILLUMINATE_LOOKUP_EVIDENCE_DIR
    ? resolve(process.env.ILLUMINATE_LOOKUP_EVIDENCE_DIR)
    : join(projectRoot, ".qa", "evidence");
  const appData = join(runRoot, "app-data");
  const userData = join(runRoot, "user-data");
  const sessionData = join(runRoot, "session-data");
  const downloadsDir = join(runRoot, "downloads");
  const fixturesDir = join(runRoot, "fixtures");

  await Promise.all([
    mkdir(appData, { recursive: true }),
    mkdir(userData, { recursive: true }),
    mkdir(sessionData, { recursive: true }),
    mkdir(downloadsDir, { recursive: true }),
    mkdir(fixturesDir, { recursive: true }),
    mkdir(evidenceDir, { recursive: true }),
  ]);

  const electronExecutable = require("electron");
  assert.equal(typeof electronExecutable, "string", "Electron executable could not be resolved.");

  const child = spawn(
    electronExecutable,
    [scriptPath, "--enable-automation", "--force-device-scale-factor=1"],
    {
      cwd: projectRoot,
      env: {
        ...process.env,
        ILLUMINATE_LOOKUP_SMOKE_CHILD: "1",
        ILLUMINATE_LOOKUP_SMOKE_ROOT: runRoot,
        ILLUMINATE_LOOKUP_SMOKE_APP_DATA: appData,
        ILLUMINATE_LOOKUP_SMOKE_USER_DATA: userData,
        ILLUMINATE_LOOKUP_SMOKE_SESSION_DATA: sessionData,
        ILLUMINATE_LOOKUP_SMOKE_FIXTURES: fixturesDir,
        ILLUMINATE_LOOKUP_EVIDENCE_DIR: evidenceDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    process.stdout.write(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    process.stderr.write(chunk);
  });

  const exitCode = await new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => {
      child.kill();
      rejectExit(new Error("Paper Lookup desktop E2E smoke exceeded 240 seconds."));
    }, 240_000);
    child.once("error", (err) => {
      clearTimeout(timer);
      rejectExit(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });

  if (exitCode !== 0) {
    throw new Error(
      [`Paper Lookup desktop smoke exited with code ${exitCode}.`, stdout.trim(), stderr.trim()]
        .filter(Boolean)
        .join("\n"),
    );
  }

  if (process.env.ILLUMINATE_LOOKUP_SMOKE_KEEP_TEMP !== "1") {
    await rm(runRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function createAcademicFixturePdf(destination, spec) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  doc.setTitle(spec.title);
  doc.setAuthor(spec.authors.join(", "));
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontBody = await doc.embedFont(StandardFonts.Helvetica);

  spec.pages.forEach((pageSpec, idx) => {
    const page = doc.addPage([612, 792]);
    page.drawText(spec.title, {
      x: 52,
      y: 742,
      size: 13,
      font: fontBold,
      color: rgb(0.08, 0.16, 0.32),
    });
    page.drawText(`${spec.journal} (${spec.year}) | DOI: ${spec.doi} | Page ${idx + 1}`, {
      x: 52,
      y: 722,
      size: 9.5,
      font: fontBody,
      color: rgb(0.35, 0.41, 0.52),
    });

    let cursorY = 684;
    for (const block of pageSpec.blocks) {
      page.drawText(block.heading, {
        x: 52,
        y: cursorY,
        size: 12,
        font: fontBold,
        color: rgb(0.06, 0.12, 0.24),
      });
      cursorY -= 20;
      if (block.table) {
        const { colXs, headers, rows } = block.table;
        headers.forEach((headerText, colIdx) => {
          if (!headerText) return;
          page.drawText(headerText, {
            x: colXs[colIdx],
            y: cursorY,
            size: 9.5,
            font: fontBold,
            color: rgb(0.08, 0.14, 0.26),
          });
        });
        cursorY -= 16;
        for (const row of rows) {
          row.forEach((cellText, colIdx) => {
            if (!cellText) return;
            page.drawText(cellText, {
              x: colXs[colIdx],
              y: cursorY,
              size: 9.5,
              font: fontBody,
              color: rgb(0.12, 0.16, 0.22),
            });
          });
          cursorY -= 16;
        }
      }
      for (const line of block.lines ?? []) {
        page.drawText(line, {
          x: 52,
          y: cursorY,
          size: 10,
          font: fontBody,
          color: rgb(0.12, 0.16, 0.22),
        });
        cursorY -= 17;
      }
      cursorY -= 12;
    }
  });

  await writeFile(destination, await doc.save());
}

async function runElectronChild() {
  const electron = require("electron");
  const { app, BrowserWindow, dialog } = electron;

  const runRoot = requiredEnv("ILLUMINATE_LOOKUP_SMOKE_ROOT");
  const appData = requiredEnv("ILLUMINATE_LOOKUP_SMOKE_APP_DATA");
  const userData = requiredEnv("ILLUMINATE_LOOKUP_SMOKE_USER_DATA");
  const sessionData = requiredEnv("ILLUMINATE_LOOKUP_SMOKE_SESSION_DATA");
  const fixturesDir = requiredEnv("ILLUMINATE_LOOKUP_SMOKE_FIXTURES");
  const evidenceDir = requiredEnv("ILLUMINATE_LOOKUP_EVIDENCE_DIR");

  diagnosticsPath = join(runRoot, "renderer-diagnostics.json");
  installDiagnostics(app);

  app.setPath("appData", appData);
  app.setPath("userData", userData);
  app.setPath("sessionData", sessionData);
  app.setPath("downloads", join(runRoot, "downloads"));
  app.setAppPath(projectRoot);
  app.commandLine.appendSwitch("disable-background-timer-throttling");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("force-device-scale-factor", "1");

  const pdf1Path = join(fixturesDir, "hmf-pdc-aerobic-oxidation.pdf");
  const pdf2Path = join(fixturesDir, "hmf-ruceo2-photocatalytic-dff.pdf");
  const pdf1SiPath = join(fixturesDir, "hmf-pdc-supporting-information.pdf");

  await createAcademicFixturePdf(pdf1Path, {
    title: "Selective Aerobic Oxidation of HMF to DFF over Bifunctional Pd/C Catalyst",
    authors: ["Lin Chen", "Minghao Zhang", "Elena Rostova"],
    journal: "ACS Catalysis",
    year: 2025,
    doi: "10.1021/acscatal.5c01042",
    pages: [
      {
        blocks: [
          {
            heading: "Abstract",
            lines: [
              "Selective oxidation of 5-hydroxymethylfurfural (HMF) to 2,5-diformylfuran (DFF)",
              "remains a benchmark transformation in biomass valorization under mild O2 pressure.",
            ],
          },
          {
            heading: "1. Introduction",
            lines: [
              "Suppressing over-oxidation to FDCA requires tuned Pd0/Pd2+ surface sites.",
              "Here we report an aqueous-organic biphasic protocol with high aldehyde retention.",
            ],
          },
        ],
      },
      {
        blocks: [
          {
            heading: "2. Experimental Section",
            lines: [
              "HMF (1.0 mmol) and Pd/C (5 mol%) were stirred in toluene/water at 80 C under 1 atm O2.",
              "External standard HPLC calibration showed R2 = 0.9994 across five concentration levels.",
            ],
          },
          {
            heading: "3. Results and Discussion",
            lines: [
              "The optimized Pd/C catalyst delivered 94.2% yield of DFF with 97.5% selectivity in 4 h.",
              "Kinetic isotope experiments confirmed beta-hydride elimination as rate-determining.",
            ],
          },
          {
            heading: "Table 1. Catalyst screening",
            table: {
              colXs: [52, 96, 162, 218, 290, 368, 430, 492],
              headers: [
                "Entry",
                "Substrate",
                "Product",
                "Catalyst",
                "Solvent",
                "Temp (C)",
                "Time (h)",
                "Yield (%)",
              ],
              rows: [
                ["1", "HMF", "DFF", "Pd/C", "Toluene/H2O", "80", "4", "94.2%"],
                ["2", "HMF", "DFF", "CuOx/CeO2", "DMSO", "110", "6", "94%"],
                ["3", "HMF", "DFF", "Au-Pd/TiO2", "1,4-Dioxane", "90", "5", "89.5%"],
              ],
            },
          },
          {
            heading: "3.2 Product Spectral Characterization",
            lines: [
              "2,5-Diformylfuran (DFF): 1H NMR (400 MHz, CDCl3) delta 9.86 (s, 2H), 7.32 (s, 2H).",
              "13C NMR (100 MHz, CDCl3) delta 179.2, 154.1, 119.4.",
              "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236. HPLC: tR = 6.42 min (284 nm).",
            ],
          },
        ],
      },
      {
        blocks: [
          {
            heading: "4. Conclusion",
            lines: [
              "Bifunctional Pd/C achieves 94.2% yield at 80 C without soluble base additives.",
              "Catalyst recycling over six runs retained 91.0% DFF yield with minimal Pd leaching.",
            ],
          },
        ],
      },
    ],
  });

  await createAcademicFixturePdf(pdf2Path, {
    title: "Visible-Light Photocatalytic Oxidation of HMF to DFF on Ru-CeO2 Nanosheets",
    authors: ["Yuxuan Wang", "Haruto Sato"],
    journal: "Journal of Catalysis",
    year: 2024,
    doi: "10.1016/j.jcat.2024.115408",
    pages: [
      {
        blocks: [
          {
            heading: "Abstract",
            lines: [
              "Visible-light-driven HMF oxidation offers an ambient-temperature route to pure DFF.",
              "Oxygen-vacancy-rich Ru-CeO2 nanosheets activate molecular oxygen selectively.",
            ],
          },
        ],
      },
      {
        blocks: [
          {
            heading: "2. Experimental Section",
            lines: [
              "Irradiation with 420 nm blue LED at 25 C in acetonitrile under ambient air for 6 h.",
            ],
          },
          {
            heading: "3. Results and Discussion",
            lines: [
              "Ru-CeO2 achieved 88.6% yield and 96.4% selectivity toward DFF at 25 C.",
              "EPR trapping identified superoxide radical anions as the primary reactive species.",
            ],
          },
        ],
      },
      {
        blocks: [
          {
            heading: "4. Conclusion",
            lines: [
              "Photocatalytic O2 activation avoids thermal humin formation at room temperature.",
            ],
          },
        ],
      },
    ],
  });

  await createAcademicFixturePdf(pdf1SiPath, {
    title: "Supporting Information: Kinetic & HPLC Calibration Data for Bifunctional Pd/C",
    authors: ["Lin Chen", "Minghao Zhang", "Elena Rostova"],
    journal: "ACS Catalysis (Supporting Information)",
    year: 2025,
    doi: "10.1021/acscatal.5c01042",
    pages: [
      {
        blocks: [
          {
            heading: "S1. General Experimental Procedures & Stoichiometry",
            lines: [
              "HMF (1.0 mmol, 126.1 mg) and 5 wt% Pd/C (5 mol% Pd, 106.4 mg) in toluene/H2O (5 mL).",
              "Heated in a sealed Schlenk tube at 80 C under 1 atm O2 balloon for 4 h.",
            ],
          },
          {
            heading: "S2. HPLC External Standard Calibration Curve",
            lines: [
              "C18 column (4.6 x 250 mm), mobile phase MeCN/0.1% acetic acid (20:80), UV 284 nm.",
              "DFF retention time tR = 6.42 min, linearity R2 = 0.9994 (0.05 - 5.0 mM).",
            ],
          },
          {
            heading: "S3. Product Spectral Characterization (NMR, HRMS & HPLC)",
            lines: [
              "2,5-Diformylfuran (DFF): 1H NMR (400 MHz, CDCl3) delta 9.86 (s, 2H), 7.32 (s, 2H).",
              "13C NMR (100 MHz, CDCl3) delta 179.2, 154.1, 119.4.",
              "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236. HPLC: tR = 6.42 min (284 nm).",
            ],
          },
          {
            heading: "Table 1. Catalyst screening",
            table: {
              colXs: [52, 96, 162, 218, 290, 368, 430, 492],
              headers: [
                "Entry",
                "Substrate",
                "Product",
                "Catalyst",
                "Solvent",
                "Temp (C)",
                "Time (h)",
                "Yield (%)",
              ],
              rows: [
                ["1", "HMF", "DFF", "Pd/C", "Toluene/H2O", "80", "4", "94.2%"],
                ["2", "HMF", "DFF", "CuOx/CeO2", "DMSO", "110", "6", "94%"],
                ["3", "HMF", "DFF", "Au-Pd/TiO2", "1,4-Dioxane", "90", "5", "89.5%"],
              ],
            },
          },
        ],
      },
    ],
  });

  let openBatch = [pdf1Path, pdf2Path, pdf1SiPath];
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: openBatch });
  dialog.showErrorBox = (title, message) => {
    console.error("[dialog.showErrorBox]", title, message);
  };

  await import(pathToFileURL(join(projectRoot, "dist-electron", "electron", "main.js")).href);
  await app.whenReady();

  const window = await waitForMainWindow(BrowserWindow);
  activeWindow = window;
  window.setSkipTaskbar(true);
  window.webContents.setBackgroundThrottling(false);
  window.on("show", () => {
    if (!allowOffscreenShow) window.hide();
  });
  window.hide();
  window.setContentSize(1360, 860);

  await waitForRenderer(
    window,
    "illuminate desktop shell & publicLookup bridge",
    `Boolean(
      window.illuminate?.literature?.publicLookup &&
      window.illuminate?.literature?.publicFetchPdf &&
      window.illuminate?.literature?.publicSnowball &&
      window.illuminate?.literature?.publicVerifyBibliography &&
      document.readyState === "complete" &&
      document.querySelector(".illuminate-shell") &&
      !document.querySelector(".splash-transition")
    )`,
    30_000,
  );

  // =========================================================================
  // STEP 1: Toolbox Navigation -> First-Class `论文查阅` (`/lookup`)
  // =========================================================================
  logStep("open-toolbox-and-verify-lookup-entry");
  await revealToolbox(window);

  const literatureGroupTools = await runJs(
    window,
    `(() => {
      const group = [...document.querySelectorAll(".toolbox-group")]
        .find((el) => el.querySelector("h2")?.textContent?.trim() === "文献与资料");
      return [...(group?.querySelectorAll("[data-tool]") ?? [])].map((el) => ({
        tool: el.getAttribute("data-tool"),
        command: el.getAttribute("data-command"),
        label: el.textContent?.trim(),
      }));
    })()`,
  );
  assert(literatureGroupTools.length >= 4, "文献与资料 toolbox group is missing.");
  assert.equal(literatureGroupTools[0].tool, "lookup", "论文查阅 must be first in 文献与资料.");
  assert.equal(literatureGroupTools[0].command, "/lookup");
  assert.equal(literatureGroupTools[0].label, "论文查阅");

  await runJs(window, `(() => { document.querySelector('[data-tool="lookup"]').click(); return true; })()`);
  await waitForRenderer(
    window,
    "PaperLookupWorkspace mounted on default public web lookup tab",
    `Boolean(
      document.querySelector(".paper-lookup-root") &&
      document.querySelector('[aria-label="公开学术接口全网查阅输入框"]') &&
      document.querySelectorAll(".paper-lookup-source-pill[data-active='true']").length === 7
    )`,
    15_000,
  );

  // =========================================================================
  // STEP 2: LIVE Public-API-First Autonomous Multi-Query Academic Web Lookup
  // =========================================================================
  logStep("live-public-api-autonomous-lookup");
  await runJs(
    window,
    `(() => {
      const chip = [...document.querySelectorAll(".paper-lookup-query-chip")]
        .find((btn) => btn.textContent?.includes("HMF 选择性氧化"));
      if (!chip) throw new Error("HMF example topic chip not found.");
      chip.click();
      return true;
    })()`,
  );

  await waitForRenderer(
    window,
    "Live 5-source public academic API lookup completed with deduplicated papers",
    `Boolean(
      document.querySelector('[aria-label="公开接口自主查阅轨迹"]') &&
      document.querySelector('[aria-label="查阅综述与核心发现"]') &&
      document.querySelectorAll(".paper-lookup-web-card").length >= 3 &&
      !document.querySelector(".paper-lookup-hero-submit")?.disabled
    )`,
    45_000,
  );

  const webLookupSummary = await runJs(
    window,
    `(() => {
      const executedPills = [...document.querySelectorAll(".paper-lookup-executed-pill")]
        .map((el) => el.textContent?.trim());
      const sourceChips = [...document.querySelectorAll(".paper-lookup-trace-source-chip")]
        .map((el) => el.textContent?.replace(/\\s+/g, " ").trim());
      const cards = [...document.querySelectorAll(".paper-lookup-web-card")];
      const doiCount = cards.filter((c) => /DOI:\\s*10\\./i.test(c.innerText)).length;
      const oaCount = cards.filter((c) => c.innerText.includes("公开全文 OA")).length;
      const restrictedCount = cards.filter((c) => Boolean(c.querySelector('[data-testid="paper-access-restricted"]'))).length;
      const openLitBtnCount = cards.filter((c) => Boolean(c.querySelector('[data-testid="paper-lookup-open-literature"]'))).length;
      const synthesisLen = document.querySelector('[aria-label="查阅综述与核心发现"]')?.innerText?.length ?? 0;
      const refJumpCount = document.querySelectorAll(".paper-lookup-ref-jumps button").length;
      const sortBtnCount = document.querySelectorAll('[aria-label="检索结果排序"] button').length;
      const traceMeta = document.querySelector(".paper-lookup-trace-meta")?.innerText ?? "";
      return {
        executedPills,
        sourceChips,
        cardCount: cards.length,
        doiCount,
        oaCount,
        restrictedCount,
        openLitBtnCount,
        synthesisLen,
        refJumpCount,
        sortBtnCount,
        traceMeta,
      };
    })()`,
  );
  process.stdout.write(`[lookup-live-summary] ${JSON.stringify(webLookupSummary)}\n`);
  assert(webLookupSummary.executedPills.length >= 2, "Expected bilingual multi-query expansion.");
  assert(webLookupSummary.cardCount >= 3, "Expected >= 3 real deduplicated papers from public APIs.");
  assert(webLookupSummary.doiCount >= 2, "Expected verified real DOIs on public lookup results.");
  assert.equal(webLookupSummary.openLitBtnCount, webLookupSummary.restrictedCount, "Every restricted non-OA card must provide /literature campus handoff button.");
  assert(webLookupSummary.synthesisLen > 120, "Expected non-empty grounded Lookup Synthesis Report.");
  assert(webLookupSummary.refJumpCount >= 3, "Expected [#1]..[#N] reference jump pills in synthesis card.");
  assert.equal(webLookupSummary.sortBtnCount, 4, "Expected 4 result sort mode buttons.");

  const shot1 = join(evidenceDir, "paper-lookup-1-public-web-lookup.png");
  await captureFullWindow(window, shot1);

  // Scroll body to capture the cited Lookup Synthesis Report + Retrieved OA Paper Cards (`[#1]`, `公开接口取全文并精读`)
  await runJs(
    window,
    `(() => {
      const scroller = document.querySelector(".paper-lookup-body") || document.querySelector(".paper-lookup-root");
      document.querySelector('[aria-label="查阅综述与核心发现"]')?.scrollIntoView({ block: "start" });
      if (scroller && scroller.scrollTop === 0) scroller.scrollTop = 360;
      return true;
    })()`,
  );
  await delay(250);
  const shot1b = join(evidenceDir, "paper-lookup-1b-public-web-results.png");
  await captureFullWindow(window, shot1b);

  // Isolate LiteratureStore downloadDirectory inside runRoot/downloads so user's Downloads folder stays untouched
  await runJs(
    window,
    `window.illuminate.literature.saveAdapterSettings({ downloadDirectory: ${JSON.stringify(join(runRoot, "downloads"))} })`,
  );

  // Also test real live publicFetchPdf IPC against arXiv Open-Access PDF (or OA hit)
  logStep("verify-live-public-oa-pdf-fetch");
  const liveFetchResult = await runJs(
    window,
    `window.illuminate.literature.publicFetchPdf({
      doi: "10.48550/arxiv.1511.08458",
      arxivId: "1511.08458",
      title: "An Introduction to Convolutional Neural Networks",
      authors: ["Keiron O'Shea", "Ryan Nash"],
      journal: "arXiv",
      year: 2015,
      importToPreview: true
    })`,
  );
  process.stdout.write(`[lookup-live-fetch-pdf] ${JSON.stringify(liveFetchResult)}\n`);
  assert.equal(liveFetchResult.ok, true, `Live arXiv OA PDF fetch failed: ${liveFetchResult.error}`);
  assert(liveFetchResult.previewPaperId, "Expected previewPaperId from publicFetchPdf.");
  assert((await stat(liveFetchResult.pdfPath)).size > 10_000, "Downloaded OA PDF file is unexpectedly small.");

  // =========================================================================
  // STEP 3: Import 2 Multi-Page Catalysis PDFs & Test Tab 2 Cross-PDF Search
  // =========================================================================
  logStep("import-catalysis-pdfs-and-seed-metadata");
  // publicFetchPdf(importToPreview: true) automatically opens Preview; re-enter `/lookup` to test Tab 2 import & passage search
  await revealToolbox(window);
  await runJs(window, `(() => { document.querySelector('[data-tool="lookup"]').click(); return true; })()`);
  await waitForRenderer(
    window,
    "PaperLookupWorkspace visible after publicFetchPdf",
    `Boolean(document.querySelector(".paper-lookup-root"))`,
    10_000,
  );
  // Switch to Tab 2 (`本地 PDF 跨篇原文检索`) and import our 2 catalysis PDFs
  await runJs(
    window,
    `(() => {
      const tab2 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("本地 PDF 跨篇原文检索"));
      tab2.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 2 local PDF passage search active",
    `Boolean(document.querySelector('[aria-label="跨论文全文检索输入框"]'))`,
    10_000,
  );

  await runJs(
    window,
    `(() => {
      const importBtn = [...document.querySelectorAll("button")]
        .find((b) => b.textContent?.includes("导入本地 PDF"));
      if (!importBtn) throw new Error("导入本地 PDF button missing on Tab 2.");
      importBtn.click();
      return true;
    })()`,
  );

  await waitForRenderer(
    window,
    "3 PDFs in LibraryStore (1 live OA arXiv PDF + 2 catalysis fixture PDFs)",
    `(async () => {
      const lib = await window.illuminate.library.load();
      return lib.papers.length >= 3;
    })()`,
    20_000,
  );

  // Enrich the 2 catalysis papers in LibraryStore with clean bibliographic metadata & [p.2]/[p.3] AI analysis so citations & reader jumps are tested end-to-end
  await runJs(
    window,
    `(async () => {
      const lib = await window.illuminate.library.load();
      const mainPaper = lib.papers.find((p) => p.filename.includes("hmf-pdc-aerobic"));
      const siPaper = lib.papers.find((p) => p.filename.includes("hmf-pdc-supporting"));
      const updatedPapers = lib.papers.map((p) => {
        if (p.filename.includes("hmf-pdc-aerobic")) {
          return {
            ...p,
            title: "Selective Aerobic Oxidation of HMF to DFF over Bifunctional Pd/C Catalyst",
            authors: ["Lin Chen", "Minghao Zhang", "Elena Rostova"],
            journal: "ACS Catalysis",
            year: 2025,
            doi: "10.1021/acscatal.5c01042",
            literatureRecordId: "rec-hmf-pdc-2025",
            attachmentRole: "main",
            bookmarks: [1],
            analysis: {
              summary: "双功能 Pd/C 在 80 °C 常压氧气下实现 HMF 选择性氧化制 DFF，实测收率达 94.2% yield（选择性 97.5%）[p.2]，六次循环后仍保持 91.0% 收率 [p.3]。",
              mindmap: {
                id: "root",
                label: "Pd/C HMF → DFF 选择性氧化",
                detail: "80 °C, 1 atm O2, 94.2% yield [p.2]",
                children: [
                  { id: "c1", label: "实验条件 5 mol% Pd/C [p.2]", children: [] },
                  { id: "c2", label: "循环稳定性 91.0% [p.3]", children: [] },
                ],
              },
              review: "外标法定量线性优异（R² = 0.9994）[p.2]，动力学同位素实验证实 β-氢消除为决速步 [p.2]。",
              concepts: [
                { name: "HMF 选择性氧化", definition: "5-羟甲基糠醛氧化制备 DFF [p.1]", related_concepts: ["Pd/C 催化剂"] },
                { name: "Pd/C 催化剂", definition: "双功能负载钯碳催化剂 [p.2]", related_concepts: ["β-氢消除"] },
              ],
              figures: "第 2 页汇报主反应收率 94.2% [p.2]，第 3 页汇报六次循环稳定性 [p.3]。",
              model: "deepseek-chat",
              createdAt: 787000000,
              sourceTruncated: false,
            },
          };
        }
        if (p.filename.includes("hmf-pdc-supporting")) {
          return {
            ...p,
            title: "Supporting Information: Kinetic & HPLC Calibration Data for Bifunctional Pd/C",
            authors: ["Lin Chen", "Minghao Zhang", "Elena Rostova"],
            journal: "ACS Catalysis",
            year: 2025,
            doi: "10.1021/acscatal.5c01042",
            literatureRecordId: "rec-hmf-pdc-2025",
            parentPaperId: mainPaper?.id,
            attachmentRole: "supplement",
            notes: [
              "2,5-Diformylfuran (DFF): 1H NMR (400 MHz, CDCl3) delta 9.86 (s, 2H), 7.32 (s, 2H). 13C NMR (100 MHz, CDCl3) delta 179.2, 154.1, 119.4. HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236. HPLC: tR = 6.42 min (284 nm).",
              "",
              "Table 1. Catalyst screening",
              "Entry   Substrate   Product   Catalyst   Solvent   Temp (C)   Time (h)   Yield (%)",
              "1   HMF   DFF   Pd/C   Toluene/H2O   80   4   94.2%",
              "2   HMF   DFF   CuOx/CeO2   DMSO   110   6   94%",
              "3   HMF   DFF   Au-Pd/TiO2   1,4-Dioxane   90   5   89.5%",
            ].join("\\n"),
          };
        }
        if (p.filename.includes("hmf-ruceo2")) {
          return {
            ...p,
            title: "Visible-Light Photocatalytic Oxidation of HMF to DFF on Ru-CeO2 Nanosheets",
            authors: ["Yuxuan Wang", "Haruto Sato"],
            journal: "Journal of Catalysis",
            year: 2024,
            doi: "10.1016/j.jcat.2024.115408",
            analysis: {
              summary: "富含氧空位的 Ru-CeO2 纳米片在 420 nm 蓝光与 25 °C 室温空气下实现 88.6% yield 与 96.4% selectivity [p.2]。",
              mindmap: { id: "root", label: "Ru-CeO2 光催化氧化", children: [] },
              review: "EPR 捕获证实超氧自由基为关键活性氧物种 [p.2]。",
              concepts: [
                { name: "HMF 选择性氧化", definition: "室温可见光驱动氧化 [p.1]", related_concepts: ["氧空位"] },
                { name: "氧空位", definition: "活化分子氧生成超氧自由基 [p.2]", related_concepts: [] },
              ],
              figures: "室温光催化动力学与自由基捕获实验 [p.2]。",
              model: "deepseek-chat",
              createdAt: 787000000,
              sourceTruncated: false,
            },
          };
        }
        return p;
      });
      await window.illuminate.library.save({ ...lib, papers: updatedPapers });
      return true;
    })()`,
  );

  // Reload renderer so useLibrary picks up the enriched LibraryStore records from disk
  window.webContents.reload();
  await waitForRenderer(
    window,
    "illuminate shell reloaded with updated library papers",
    `Boolean(
      window.illuminate?.literature?.publicLookup &&
      document.readyState === "complete" &&
      document.querySelector(".illuminate-shell") &&
      !document.querySelector(".splash-transition")
    )`,
    20_000,
  );
  await revealToolbox(window);
  await runJs(window, `(() => { document.querySelector('[data-tool="lookup"]').click(); return true; })()`);
  await waitForRenderer(
    window,
    "PaperLookupWorkspace re-entered with updated library papers",
    `Boolean(document.querySelector(".paper-lookup-root"))`,
    10_000,
  );

  // Re-run quick public web lookup so Tab 1 + Tab 3 have both live web items AND local PDFs in session!
  await runJs(
    window,
    `(() => {
      const chip = [...document.querySelectorAll(".paper-lookup-query-chip")]
        .find((btn) => btn.textContent?.includes("HMF 选择性氧化"));
      chip.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Public lookup ready in combined session",
    `document.querySelectorAll(".paper-lookup-web-card").length >= 3 && !document.querySelector(".paper-lookup-hero-submit")?.disabled`,
    45_000,
  );

  // Add top 2 live public web papers into the Comparison Matrix & test Citation Snowballing!
  await runJs(
    window,
    `(() => {
      const matrixBtns = [...document.querySelectorAll(".paper-lookup-web-card button")]
        .filter((b) => b.textContent?.includes("加入对比矩阵"));
      matrixBtns.slice(0, 2).forEach((b) => b.click());
      return matrixBtns.length;
    })()`,
  );
  await waitForRenderer(
    window,
    "Project lookup snapshot auto-saved & snowball trigger enabled",
    `Boolean(
      document.querySelector('[data-testid="paper-lookup-snapshots-bar"]') &&
      document.querySelector('[data-testid="paper-lookup-snowball-trigger"]:not([disabled])')
    )`,
    10_000,
  );
  logStep("verify-live-multi-seed-citation-snowball");
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-snowball-trigger"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Live OpenAlex multi-seed citation snowballing panel loaded",
    `(() => {
      const panel = document.querySelector('[data-testid="paper-lookup-snowball-panel"]');
      return Boolean(panel && !panel.innerText.includes("正在从公开引文图谱解析") && panel.innerText.includes("参考文献"));
    })()`,
    35_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-snowball-panel"]')?.scrollIntoView({ block: "start" });
      return true;
    })()`,
  );
  await delay(250);
  const shot6 = join(evidenceDir, "paper-lookup-6-snowball-panel.png");
  await captureFullWindow(window, shot6);

  // Now open Tab 2 (`本地 PDF 跨篇原文检索`), build full-text index, and search "yield"
  logStep("tab2-local-pdf-passage-search");
  await runJs(
    window,
    `(() => {
      const tab2 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("本地 PDF 跨篇原文检索"));
      tab2.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Local PDF full-text index finished across 4 PDFs",
    `(() => {
      const pill = document.querySelector(".paper-lookup-index-pill")?.innerText ?? "";
      return pill.includes("本地已索引 4/4 篇 PDF") || pill.includes("本地已索引 3/");
    })()`,
    25_000,
  );

  await runJs(
    window,
    `(() => {
      const input = document.querySelector('[aria-label="跨论文全文检索输入框"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "yield | selectivity");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );

  await waitForRenderer(
    window,
    "Per-page PDF passage hits rendered with [p.2] provenance",
    `(() => {
      const cards = [...document.querySelectorAll(".paper-lookup-hit-card")];
      return cards.length >= 2 && cards.some((c) => c.innerText.includes("第 2 页 [p.2]") && c.innerText.includes("94.2% yield"));
    })()`,
    10_000,
  );

  // Click `摘录至该文笔记` on the first Pd/C hit
  await runJs(
    window,
    `(() => {
      const card = [...document.querySelectorAll(".paper-lookup-hit-card")]
        .find((c) => c.innerText.includes("94.2% yield"));
      const quoteBtn = [...(card?.querySelectorAll("button") ?? [])]
        .find((b) => b.textContent?.includes("摘录至该文笔记"));
      quoteBtn?.click();
      return Boolean(quoteBtn);
    })()`,
  );
  await waitForRenderer(
    window,
    "Passage quoted to paper notes",
    `document.body.innerText.includes("已摘录至笔记 ✓")`,
    8_000,
  );

  const shot2 = join(evidenceDir, "paper-lookup-2-local-pdf-passage-search.png");
  await captureFullWindow(window, shot2);

  // =========================================================================
  // STEP 4: Tab 3 (`多篇横向对比矩阵`) Combining Public Web Papers + Local PDFs
  // =========================================================================
  logStep("tab3-cross-paper-comparison-matrix");
  await runJs(
    window,
    `(() => {
      const tab3 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("多篇横向对比矩阵"));
      tab3.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Comparison matrix table rendered",
    `Boolean(document.querySelector(".paper-lookup-table"))`,
    10_000,
  );

  // Ensure both catalysis PDFs + top 2 public web papers are checked in the matrix
  await runJs(
    window,
    `(() => {
      const checks = [...document.querySelectorAll(".paper-lookup-paper-check")];
      for (const label of checks) {
        const txt = label.innerText;
        const input = label.querySelector("input[type='checkbox']");
        const shouldCheck =
          txt.includes("Selective Aerobic Oxidation of HMF") ||
          txt.includes("Visible-Light Photocatalytic Oxidation of HMF");
        if (shouldCheck && input && !input.checked) {
          input.click();
        }
      }
      return true;
    })()`,
  );

  await waitForRenderer(
    window,
    "Matrix displays >= 3 rows with [p.2] quantitative yield metrics and real <sub> chemical subscripts",
    `(() => {
      const table = document.querySelector(".paper-lookup-table");
      const tableText = table?.innerText ?? "";
      const rowCount = document.querySelectorAll(".paper-lookup-table tbody tr").length;
      const subCount = table?.querySelectorAll("sub").length ?? 0;
      return rowCount >= 3 && tableText.includes("94.2% yield") && tableText.includes("[p.2]") && subCount >= 1;
    })()`,
    10_000,
  );

  await runJs(
    window,
    `(() => {
      const saveBtn = [...document.querySelectorAll("button")]
        .find((b) => b.textContent?.includes("存入当前研究笔记"));
      saveBtn?.click();
      document.querySelector('[aria-label="多篇文献横向归纳"]')?.scrollIntoView({ block: "start" });
      return Boolean(saveBtn);
    })()`,
  );
  await delay(300);

  const shot3 = join(evidenceDir, "paper-lookup-3-comparison-matrix.png");
  await captureFullWindow(window, shot3);

  await runJs(
    window,
    `(() => {
      let node = document.querySelector(".paper-lookup-table-wrap");
      const targetTop = node?.getBoundingClientRect().top ?? 0;
      let p = node?.parentElement;
      while (p) {
        if (p.scrollHeight > p.clientHeight + 20) {
          p.scrollTop += Math.max(280, targetTop - 140);
          break;
        }
        p = p.parentElement;
      }
      return true;
    })()`,
  );
  await delay(250);
  const shot3b = join(evidenceDir, "paper-lookup-3b-comparison-table.png");
  await captureFullWindow(window, shot3b);

  // Verify Tab 3 Reaction Condition Extraction panel (`data-testid="paper-lookup-conditions-panel"`)
  logStep("verify-reaction-condition-extraction-panel");
  await waitForRenderer(
    window,
    "Structured reaction condition table extracted Pd/C 5 mol% 80 C and Ru-CeO2 420 nm 25 C",
    `(() => {
      const panelText = document.querySelector('[data-testid="paper-lookup-conditions-panel"]')?.innerText ?? "";
      return panelText.includes("Pd/C") && panelText.includes("5 mol%") && panelText.includes("420 nm") && panelText.includes("94.2% yield");
    })()`,
    10_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-conditions-panel"]')?.scrollIntoView({ block: "center" });
      return true;
    })()`,
  );
  await delay(250);
  const shot7 = join(evidenceDir, "paper-lookup-7-conditions-extractor.png");
  await captureFullWindow(window, shot7);

  // =========================================================================
  // STEP 5: Tab 4 (`标准引文与题录导出`) GB/T 7714 & BibTeX Verification
  // =========================================================================
  logStep("tab4-standard-citations-export");
  await runJs(
    window,
    `(() => {
      const tab4 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("标准引文与题录导出"));
      tab4.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "GB/T 7714 formatted bibliography preview rendered",
    `(() => {
      const pre = document.querySelector(".paper-lookup-citation-preview")?.innerText ?? "";
      return pre.includes("[1]") && /\\[J(?:\\/OL)?\\]\\./.test(pre) && pre.includes("10.1021/acscatal.5c01042");
    })()`,
    10_000,
  );

  // Verify BibTeX & CSL-JSON mode switches work, then switch back to GB/T 7714 for screenshot
  await runJs(
    window,
    `(() => {
      const bibBtn = [...document.querySelectorAll('[role="radiogroup"] button')]
        .find((b) => b.textContent?.includes("BibTeX"));
      bibBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "BibTeX formatted preview",
    `document.querySelector(".paper-lookup-citation-preview")?.innerText?.includes("@article{")`,
    5_000,
  );
  await runJs(
    window,
    `(() => {
      const cslBtn = [...document.querySelectorAll('[role="radiogroup"] button')]
        .find((b) => b.textContent?.includes("CSL-JSON"));
      if (!cslBtn) throw new Error("CSL-JSON button missing in Tab 4.");
      cslBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "CSL-JSON formatted preview, EndNote (.enw) export & PRISMA export buttons present",
    `Boolean(
      document.querySelector('[data-testid="paper-lookup-export-prisma"]') &&
      document.querySelector('[data-testid="paper-lookup-export-endnote"]:not([disabled])') &&
      document.querySelector(".paper-lookup-citation-preview")?.innerText?.includes('"article-journal"')
    )`,
    5_000,
  );
  await runJs(
    window,
    `(() => {
      const gbtBtn = [...document.querySelectorAll('[role="radiogroup"] button')]
        .find((b) => b.textContent?.includes("GB/T 7714"));
      gbtBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "GB/T 7714 restored",
    `/\\[J(?:\\/OL)?\\]\\./.test(document.querySelector(".paper-lookup-citation-preview")?.innerText ?? "")`,
    5_000,
  );

  const shot4 = join(evidenceDir, "paper-lookup-4-standard-citations.png");
  await captureFullWindow(window, shot4);

  // Test Live Batch Bibliography Hallucination Verifier (`data-testid="paper-lookup-bib-verifier"`)
  logStep("verify-live-batch-bibliography-hallucination-guard");
  await runJs(
    window,
    `(() => {
      const ta = document.querySelector('[aria-label="批量引文核验输入框"]');
      if (!ta) throw new Error("Batch bibliography verifier textarea missing.");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(
        ta,
        [
          "10.1038/s41467-024-54457-x",
          "[2] Hallucinated Author, X. (2026). Totally Fabricated Perpetual Catalyst Paper. Imaginary Journal, 99, 1-9. doi:10.9999/fake.hallucinated.2026.9999"
        ].join("\\n")
      );
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );
  await delay(100);
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-bib-verify-btn"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Batch bibliography verifier verified real Nature Comms DOI and caught fake hallucinated DOI",
    `(() => {
      const summary = document.querySelector('[aria-label="批量引文核验统计汇总"]')?.innerText ?? "";
      return summary.includes("已核验真引文 1") && summary.includes("未检出疑似幻觉 1");
    })()`,
    35_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-bib-verifier"]')?.scrollIntoView({ block: "start" });
      return true;
    })()`,
  );
  await delay(250);
  const shot9 = join(evidenceDir, "paper-lookup-9-bib-verifier.png");
  await captureFullWindow(window, shot9);

  // Test 1-Click Literature -> `/design` Experiment Design Factor Handoff
  logStep("verify-literature-to-design-doe-handoff");
  await runJs(
    window,
    `(() => {
      const tab3 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("多篇横向对比矩阵"));
      tab3.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 3 handoff-to-design button ready",
    `Boolean(document.querySelector('[data-testid="paper-lookup-handoff-design"]'))`,
    5_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-handoff-design"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "DesignWorkspace mounted with Literature provenance banner & DoE matrix",
    `Boolean(
      document.querySelector('[data-testid="design-workspace"]') &&
      document.querySelector('[data-testid="design-literature-handoff-banner"]')
    )`,
    15_000,
  );
  await delay(300);
  const shot8 = join(evidenceDir, "paper-lookup-8-design-doe-handoff.png");
  await captureFullWindow(window, shot8);

  // Navigate back to `/lookup` so Step 6 tests `[p.2]` jump -> PdfReader + Split-Screen Main <-> SI
  await revealToolbox(window);
  await runJs(window, `(() => { document.querySelector('[data-tool="lookup"]').click(); return true; })()`);
  await waitForRenderer(
    window,
    "Returned to PaperLookupWorkspace from DesignWorkspace",
    `Boolean(document.querySelector(".paper-lookup-root"))`,
    10_000,
  );

  // =========================================================================
  // STEP 6: 1-Click `[p.2]` Jump -> Preview PDF Reader Deep Navigation & Cite Pills
  // =========================================================================
  logStep("jump-to-pdf-reader-page-2-and-verify-deep-reading");
  await runJs(
    window,
    `(() => {
      const tab3 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("多篇横向对比矩阵"));
      tab3.click();
      return true;
    })()`,
  );
  await waitForRenderer(window, "Back on Tab 3", `Boolean(document.querySelector(".paper-lookup-table"))`, 5_000);
  await runJs(
    window,
    `(() => {
      for (const label of document.querySelectorAll(".paper-lookup-paper-check")) {
        const input = label.querySelector("input[type='checkbox']");
        if (label.innerText.includes("Selective Aerobic Oxidation of HMF") && input && !input.checked) {
          input.click();
        }
      }
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Matrix row for Selective Aerobic Oxidation of HMF hydrated with [p.2] jump pill",
    `(() => {
      const row = [...document.querySelectorAll(".paper-lookup-table tbody tr")]
        .find((tr) => tr.innerText.includes("Selective Aerobic Oxidation of HMF"));
      return [...(row?.querySelectorAll(".paper-lookup-page-jump") ?? [])].some((b) => b.textContent?.trim() === "[p.2]");
    })()`,
    10_000,
  );

  await runJs(
    window,
    `(() => {
      const row = [...document.querySelectorAll(".paper-lookup-table tbody tr")]
        .find((tr) => tr.innerText.includes("Selective Aerobic Oxidation of HMF"));
      const jumpBtn = [...(row?.querySelectorAll(".paper-lookup-page-jump") ?? [])]
        .find((b) => b.textContent?.trim() === "[p.2]");
      if (!jumpBtn) throw new Error("[p.2] metric page-jump button missing in comparison matrix.");
      jumpBtn.click();
      return true;
    })()`,
  );

  await waitForRenderer(
    window,
    "PDF Reader opened directly at Page 2 with full-text index ready",
    `Boolean(
      document.querySelector(".pdf-reader") &&
      document.querySelector('input[aria-label="当前页码"]')?.value === "2" &&
      document.querySelector(".pdf-reader__canvas")
    )`,
    25_000,
  );

  // Wait for PdfReader internal index to finish so `智能章节速览` & `搜索命中预览` appear
  await delay(900);
  await runJs(
    window,
    `(() => {
      const searchInput = document.querySelector('.pdf-reader__search input[type="search"]');
      if (searchInput) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(searchInput, "94.2% yield");
        searchInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
      const navBtn = [...document.querySelectorAll(".pdf-reader__toolbar button")]
        .find((b) => b.textContent?.trim().startsWith("导航"));
      if (navBtn && navBtn.getAttribute("aria-expanded") !== "true") {
        navBtn.click();
      }
      return true;
    })()`,
  );

  await waitForRenderer(
    window,
    "PDF Navigation drawer displays 智能章节速览 and 搜索命中预览",
    `Boolean(
      document.querySelector(".pdf-reader__navigation") &&
      document.querySelector(".pdf-reader__smart-sections-list") &&
      document.querySelector(".pdf-reader__snippet-list")
    )`,
    15_000,
  );

  // Close toolbox disclosure if expanded so Preview left paper list & right dock have full layout space
  await runJs(
    window,
    `(() => {
      const tb = document.querySelector(".toolbox-trigger");
      if (tb?.getAttribute("aria-expanded") === "true") tb.click();
      return true;
    })()`,
  );

  // Open right AI dock (`AI 助手`) if collapsed, then switch to `论文导读与笔记` and test clickable `.markdown-page-cite` `[p.3]` -> page 3 -> `[p.2]` -> page 2!
  await runJs(
    window,
    `(() => {
      if (!document.querySelector('[role="tab"][data-tab="overview"]') && !document.querySelector(".workspace-ai-dock--open, .workspace-ai-dock[data-open='true']")) {
        const aiBtn = [...document.querySelectorAll("button")]
          .find((b) => b.textContent?.trim() === "AI 助手" && b.getAttribute("aria-pressed") !== "true" && b.getAttribute("aria-expanded") !== "true");
        aiBtn?.click();
      }
      return true;
    })()`,
  );
  await delay(200);
  await runJs(
    window,
    `(() => {
      if (!document.querySelector('[role="tab"][data-tab="overview"]')) {
        const paperDockBtn = [...document.querySelectorAll("button")]
          .find((b) => b.textContent?.includes("论文导读与笔记"));
        paperDockBtn?.click();
      }
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Paper Assistant overview tab with clickable .markdown-page-cite badges",
    `(() => {
      document.querySelector('[role="tab"][data-tab="overview"]')?.click();
      return document.querySelectorAll(".markdown-page-cite").length >= 2;
    })()`,
    10_000,
  );

  await runJs(
    window,
    `(() => {
      const p3 = [...document.querySelectorAll(".markdown-page-cite")]
        .find((b) => b.textContent?.includes("3"));
      if (!p3) throw new Error("[p.3] citation pill not found in AssistantPane.");
      p3.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Clicking [p.3] pill jumped PDF Reader to Page 3",
    `document.querySelector('input[aria-label="当前页码"]')?.value === "3"`,
    8_000,
  );

  await runJs(
    window,
    `(() => {
      const p2 = [...document.querySelectorAll(".markdown-page-cite")]
        .find((b) => b.textContent?.includes("2"));
      p2?.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Clicking [p.2] pill jumped PDF Reader back to Page 2",
    `document.querySelector('input[aria-label="当前页码"]')?.value === "2"`,
    8_000,
  );
  await delay(400);

  const shot5 = join(evidenceDir, "paper-lookup-5-pdf-deep-reader.png");
  await captureFullWindow(window, shot5);

  // Test Split-Screen Main PDF <-> Supporting Information (SI) PDF side-by-side comparison (`双栏对照`)
  logStep("verify-pdf-split-screen-main-and-si");
  await runJs(
    window,
    `(() => {
      // Collapse navigation drawer & right AI dock so both side-by-side PDF canvases have full wide viewport room
      const navBtn = [...document.querySelectorAll(".pdf-reader__toolbar button")]
        .find((b) => b.textContent?.trim().startsWith("导航"));
      if (navBtn?.getAttribute("aria-expanded") === "true") navBtn.click();
      const closeDockBtn = [...document.querySelectorAll("button")]
        .find((b) => b.getAttribute("aria-label")?.includes("收起 AI 助手") || (b.textContent?.trim() === "AI 助手" && (b.getAttribute("aria-pressed") === "true" || b.getAttribute("aria-expanded") === "true")));
      closeDockBtn?.click();
      const splitBtn =
        document.querySelector('[data-testid="preview-linkage-split-btn"]') ||
        document.querySelector('[data-testid="pdf-split-toggle"]');
      if (!splitBtn) throw new Error("PDF split-screen toggle button missing.");
      splitBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Split-Screen PDF Reader renders both Main PDF and Companion SI PDF canvases side-by-side with sync-page & lookup bridge",
    `(() => {
      const secondary = document.querySelector('[data-testid="pdf-split-secondary-pane"]');
      const select = document.querySelector('[data-testid="pdf-split-target-select"]');
      const syncBtn = document.querySelector('[data-testid="pdf-split-sync-page"]');
      const lookupBridgeBtn = document.querySelector('[data-testid="preview-open-in-lookup-btn"]');
      const canvases = document.querySelectorAll(".pdf-reader__canvas");
      const selectedOptText = select?.selectedOptions?.[0]?.textContent ?? "";
      return Boolean(secondary && syncBtn && lookupBridgeBtn && canvases.length >= 2 && selectedOptText.includes("Supporting Information"));
    })()`,
    20_000,
  );
  await delay(500);
  const shot10 = join(evidenceDir, "paper-lookup-10-pdf-split-main-si.png");
  await captureFullWindow(window, shot10);

  // =========================================================================
  // STEP 11B: PdfReader Split-Screen Bilingual Alignment & Table/SMILES OCSR
  // =========================================================================
  logStep("verify-pdf-bilingual-alignment-pane");
  await runJs(
    window,
    `(() => {
      const pill = document.querySelector('[data-testid="pdf-bilingual-split-pill"]');
      if (!pill) throw new Error("pdf-bilingual-split-pill button missing in PdfReader toolbar.");
      pill.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "PdfReader Bilingual Split Pane rendered aligned Chinese blocks & scientific term badges",
    `(() => {
      const pane = document.querySelector('[data-testid="pdf-bilingual-pane"]');
      const block0 = document.querySelector('[data-testid="pdf-bilingual-block-0"]');
      const termPills = pane?.querySelectorAll(".pdf-term-pill") ?? [];
      return Boolean(pane && block0 && termPills.length >= 2);
    })()`,
    15_000,
  );
  await runJs(
    window,
    `(() => {
      const block0 = document.querySelector('[data-testid="pdf-bilingual-block-0"]');
      if (!block0) throw new Error("pdf-bilingual-block-0 missing.");
      block0.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "First aligned bilingual block highlighted & synced with left PDF canvas while staying locked on Page 2",
    `(() => {
      const block0 = document.querySelector('[data-testid="pdf-bilingual-block-0"]');
      const pageVal = document.querySelector('input[aria-label="当前页码"]')?.value;
      return Boolean(
        block0 &&
        pageVal === "2" &&
        (block0.classList.contains("is-active") || block0.getAttribute("aria-pressed") === "true")
      );
    })()`,
    8_000,
  );
  await delay(300);
  const shot11 = join(evidenceDir, "paper-lookup-11-pdf-bilingual.png");
  await captureFullWindow(window, shot11);

  logStep("verify-pdf-table-and-smiles-ocsr-pane");
  await runJs(
    window,
    `(() => {
      const pill = document.querySelector('[data-testid="pdf-table-ocsr-split-pill"]');
      if (!pill) throw new Error("pdf-table-ocsr-split-pill button missing in PdfReader toolbar.");
      pill.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "PdfReader Table & Chemical OCSR Split Pane reconstructed Table 1, rendered chemical subscripts, and recognized HMF/DFF SMILES",
    `(() => {
      const pane = document.querySelector('[data-testid="pdf-table-ocsr-pane"]');
      if (!pane) return false;
      const tableCard = pane.querySelector('[data-testid="pdf-ocsr-table-card-0"]');
      const chemCard = pane.querySelector('[data-testid="pdf-ocsr-chemical-card-0"]');
      const subCount = pane.querySelectorAll("sub").length;
      const txt = pane.innerText ?? "";
      return Boolean(
        tableCard &&
        chemCard &&
        subCount >= 2 &&
        txt.includes("2,5-Diformylfuran (DFF)") &&
        txt.includes("CuOx/CeO2") &&
        (txt.includes("HMF") || txt.includes("DFF")) &&
        txt.includes("C1=CC=C(C=O)O1")
      );
    })()`,
    15_000,
  );
  await delay(300);
  const shot12 = join(evidenceDir, "paper-lookup-12-pdf-table-ocsr.png");
  await captureFullWindow(window, shot12);

  // =========================================================================
  // STEP 11C: Topic / ORCID / ISSN Watch Subscriptions & Delta Digest Card
  // =========================================================================
  logStep("verify-topic-watch-and-digest");
  await revealToolbox(window);
  await runJs(window, `(() => { document.querySelector('[data-tool="lookup"]').click(); return true; })()`);
  await waitForRenderer(
    window,
    "Returned to PaperLookupWorkspace Tab 1 with Topic Watch panel",
    `Boolean(
      document.querySelector(".paper-lookup-root") &&
      document.querySelector('[data-testid="paper-lookup-watch-panel"]')
    )`,
    15_000,
  );
  await runJs(
    window,
    `(() => {
      const tb = document.querySelector(".toolbox-trigger");
      if (tb?.getAttribute("aria-expanded") === "true") tb.click();
      const input = document.querySelector('[data-testid="paper-lookup-watch-input"]');
      if (!input) throw new Error("paper-lookup-watch-input missing.");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
        input,
        "HMF selective oxidation DFF catalyst"
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Watch add subscription button enabled",
    `Boolean(document.querySelector('[data-testid="paper-lookup-watch-add-btn"]:not([disabled])'))`,
    5_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-watch-add-btn"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Topic watch subscription pill created",
    `Boolean(document.querySelector('[data-testid="paper-lookup-watch-sub-pill"]'))`,
    5_000,
  );
  await runJs(
    window,
    `(() => {
      const runBtn = document.querySelector('[data-testid="paper-lookup-watch-run-btn"]');
      if (!runBtn) throw new Error("paper-lookup-watch-run-btn missing.");
      runBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Project topic watch digest card generated and displayed",
    `(() => {
      const digest = document.querySelector('[data-testid="paper-lookup-watch-digest"]');
      const runBtn = document.querySelector('[data-testid="paper-lookup-watch-run-btn"]');
      return Boolean(
        digest &&
        digest.innerText.includes("项目课题追踪新文献简报") &&
        runBtn &&
        !runBtn.disabled
      );
    })()`,
    45_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-watch-panel"]')?.scrollIntoView({ block: "start" });
      return true;
    })()`,
  );
  await delay(300);
  const shot13 = join(evidenceDir, "paper-lookup-13-watch-digest.png");
  await captureFullWindow(window, shot13);

  // =========================================================================
  // STEP 11D: Tab 4 Authorized Local Zotero Bidirectional Dry-Run Sync Preview
  // =========================================================================
  logStep("verify-zotero-bidirectional-dryrun-preview");
  await runJs(
    window,
    `(() => {
      const tab4 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("标准引文与题录导出"));
      if (!tab4) throw new Error("Tab 4 citations tab missing.");
      tab4.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 4 Zotero Sync Card mounted with items ready for Dry-Run preview",
    `Boolean(
      document.querySelector('[data-testid="paper-lookup-zotero-sync-card"]') &&
      document.querySelector('[data-testid="paper-lookup-zotero-preview-btn"]:not([disabled])')
    )`,
    10_000,
  );
  await runJs(
    window,
    `(() => {
      const colInput = document.querySelector('[data-testid="paper-lookup-zotero-collection-input"]');
      if (colInput) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
          colInput,
          "HMF-选择性氧化课题"
        );
        colInput.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return true;
    })()`,
  );
  await delay(100);
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-zotero-preview-btn"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Zotero Dry-Run authorization preview box rendered with #已核验DOI & Zotero/bundle status",
    `(() => {
      const box = document.querySelector(
        '[data-testid="paper-lookup-zotero-dryrun-preview"], [data-testid="paper-lookup-zotero-dryrun-box"]'
      );
      if (!box) return false;
      const txt = box.innerText ?? "";
      return (
        txt.includes("#已核验DOI") &&
        (txt.includes(".ris") || txt.includes("CSL-JSON") || txt.includes("Zotero"))
      );
    })()`,
    15_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-zotero-sync-card"]')?.scrollIntoView({ block: "center" });
      return true;
    })()`,
  );
  await delay(300);
  const shot14 = join(evidenceDir, "paper-lookup-14-zotero-dryrun.png");
  await captureFullWindow(window, shot14);

  // =========================================================================
  // STEP 11E: Tab 3 SI Spectral Fingerprints -> `/spectrum` Peak Verification
  // =========================================================================
  logStep("verify-si-fingerprints-handoff-to-spectrum");
  await runJs(
    window,
    `(() => {
      const tab3 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("多篇横向对比矩阵"));
      if (!tab3) throw new Error("Tab 3 matrix tab missing.");
      tab3.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 3 mounted with paper checkboxes",
    `document.querySelectorAll(".paper-lookup-paper-check").length >= 3`,
    10_000,
  );
  await runJs(
    window,
    `(() => {
      for (const label of document.querySelectorAll(".paper-lookup-paper-check")) {
        const txt = label.innerText ?? "";
        const input = label.querySelector("input[type='checkbox']");
        const shouldCheck =
          txt.includes("Selective Aerobic Oxidation of HMF") ||
          txt.includes("Supporting Information") ||
          txt.includes("Visible-Light Photocatalytic Oxidation of HMF");
        if (shouldCheck && input && !input.checked) {
          input.click();
        }
      }
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 3 renders LookupSotaBenchmarkCard & LookupSiAndTableCard with extracted SI fingerprints",
    `(() => {
      const sotaCard = document.querySelector('[data-testid="paper-lookup-sota-card"]');
      const siCard = document.querySelector('[data-testid="paper-lookup-si-table-card"]');
      const specBtn = document.querySelector('[data-testid="paper-lookup-handoff-spectrum"]');
      return Boolean(sotaCard && siCard && specBtn && !specBtn.disabled);
    })()`,
    20_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-handoff-spectrum"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "/spectrum workspace mounted LiteratureFingerprintPanel showing 1H NMR, HRMS, and HPLC badges",
    `(() => {
      const panel = document.querySelector('[data-testid="spectrum-literature-fingerprint-panel"]');
      if (!panel) return false;
      const card = panel.querySelector('[data-testid="spectrum-fp-compound-card"]');
      const txt = panel.innerText ?? "";
      return Boolean(
        card &&
        (txt.includes("¹H NMR") || txt.includes("1H NMR")) &&
        txt.includes("HRMS") &&
        txt.includes("HPLC") &&
        txt.includes("9.86")
      );
    })()`,
    15_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="spectrum-literature-fingerprint-panel"]')?.scrollIntoView({ block: "start" });
      return true;
    })()`,
  );
  await delay(350);
  const shot15 = join(evidenceDir, "paper-lookup-15-spectrum-handoff.png");
  await captureFullWindow(window, shot15);

  // =========================================================================
  // STEP 11F: Tab 3 Literature SOTA Benchmark -> `/optimization` Dual-Series Overlay
  // =========================================================================
  logStep("verify-sota-benchmark-handoff-to-optimization");
  await revealToolbox(window);
  await runJs(window, `(() => { document.querySelector('[data-tool="lookup"]').click(); return true; })()`);
  await waitForRenderer(
    window,
    "Returned to PaperLookupWorkspace from Spectrum workspace",
    `Boolean(document.querySelector(".paper-lookup-root"))`,
    15_000,
  );
  await runJs(
    window,
    `(() => {
      const tb = document.querySelector(".toolbox-trigger");
      if (tb?.getAttribute("aria-expanded") === "true") tb.click();
      const tab3 = [...document.querySelectorAll('[role="tab"]')]
        .find((b) => b.textContent?.includes("多篇横向对比矩阵"));
      if (!tab3) throw new Error("Tab 3 matrix tab missing.");
      tab3.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 3 mounted for optimization SOTA handoff",
    `document.querySelectorAll(".paper-lookup-paper-check").length >= 3`,
    10_000,
  );
  await runJs(
    window,
    `(() => {
      for (const label of document.querySelectorAll(".paper-lookup-paper-check")) {
        const txt = label.innerText ?? "";
        const input = label.querySelector("input[type='checkbox']");
        const shouldCheck =
          txt.includes("Selective Aerobic Oxidation of HMF") ||
          txt.includes("Visible-Light Photocatalytic Oxidation of HMF");
        if (shouldCheck && input && !input.checked) {
          input.click();
        }
      }
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Tab 3 SOTA benchmark card ready for /optimization handoff",
    `(() => {
      const btn = document.querySelector('[data-testid="paper-lookup-handoff-optimization"]');
      return Boolean(btn && !btn.disabled);
    })()`,
    20_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="paper-lookup-handoff-optimization"]').click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "/optimization workspace mounted LiteratureSotaOverlayCard with dual-series SVG chart & Discussion copy button",
    `(() => {
      const card = document.querySelector('[data-testid="optimization-sota-overlay-card"]');
      if (!card) return false;
      const svg = card.querySelector('[data-testid="optimization-sota-svg-chart"]');
      const litMarkers = svg?.querySelectorAll('[data-series="literature"]') ?? [];
      const copyBtn = card.querySelector('[data-testid="optimization-sota-copy-discussion"]');
      return Boolean(svg && litMarkers.length >= 1 && copyBtn);
    })()`,
    15_000,
  );
  await runJs(
    window,
    `(() => {
      document.querySelector('[data-testid="optimization-sota-overlay-card"]')?.scrollIntoView({ block: "start" });
      return true;
    })()`,
  );
  await delay(350);
  const shot16 = join(evidenceDir, "paper-lookup-16-optimization-sota.png");
  await captureFullWindow(window, shot16);

  // =========================================================================
  // STEP 7: Zero-Key `/lookup` Execution Directly in Main Chat (`新对话`)
  // =========================================================================
  logStep("verify-zero-key-chat-slash-lookup");
  await runJs(
    window,
    `(() => {
      const newChatBtn = document.querySelector(".sidebar-new-conversation button:enabled");
      if (!newChatBtn) throw new Error("New conversation button missing.");
      newChatBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Main chat composer visible",
    `Boolean(document.querySelector(".conversation-composer textarea"))`,
    10_000,
  );
  await runJs(
    window,
    `(() => {
      const ta = document.querySelector(".conversation-composer textarea");
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(
        ta,
        "/lookup 仅本地 94.2% yield"
      );
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`,
  );
  await delay(100);
  await runJs(
    window,
    `(() => {
      const sendBtn = document.querySelector(".conversation-composer form button[type=submit]:enabled");
      if (!sendBtn) throw new Error("Chat submit button disabled.");
      sendBtn.click();
      return true;
    })()`,
  );
  await waitForRenderer(
    window,
    "Zero-key /lookup in Main Chat completed with [p.2] passage hit",
    `(() => {
      const msgs = [...document.querySelectorAll(".conversation-message")];
      return (
        msgs.length >= 2 &&
        !document.querySelector(".research-response-status") &&
        msgs.some((m) => m.innerText.includes("Selective Aerobic Oxidation of HMF") && m.innerText.includes("[p.2]"))
      );
    })()`,
    15_000,
  );

  const fatalErrors = rendererDiagnostics.filter(
    (d) =>
      d.kind === "console" &&
      /Uncaught|illuminate 界面错误|AppErrorBoundary/i.test(String(d.details?.message ?? "")),
  );
  assert.deepEqual(fatalErrors, [], `Unexpected fatal renderer console errors: ${JSON.stringify(fatalErrors)}`);

  const report = {
    ok: true,
    liveWebLookupCount: webLookupSummary.cardCount,
    liveWebVerifiedDois: webLookupSummary.doiCount,
    liveFetchedPdfSource: liveFetchResult.source,
    screenshots: [
      shot1,
      shot1b,
      shot2,
      shot3,
      shot3b,
      shot4,
      shot5,
      shot6,
      shot7,
      shot8,
      shot9,
      shot10,
      shot11,
      shot12,
      shot13,
      shot14,
      shot15,
      shot16,
    ],
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  activeWindow = undefined;
  app.exit(0);
}

function requiredEnv(name) {
  const val = process.env[name];
  assert(val, `Missing required environment variable ${name}`);
  return val;
}

function logStep(step) {
  process.stdout.write(`${JSON.stringify({ lookupSmokeStep: step })}\n`);
}

async function waitForMainWindow(BrowserWindow) {
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (win) return win;
    await delay(100);
  }
  throw new Error("Main BrowserWindow was not created within 30 seconds.");
}

async function runJs(window, expression) {
  const wrapped = `(async () => {
    try {
      return { __ok: true, value: await (${expression}) };
    } catch (err) {
      return { __ok: false, error: err instanceof Error ? (err.stack || err.message) : String(err) };
    }
  })()`;
  const res = await window.webContents.executeJavaScript(wrapped, true);
  if (!res || !res.__ok) {
    throw new Error(`Renderer JS threw in runJs:\nExpression: ${expression.slice(0, 220)}\nError: ${res?.error}`);
  }
  return res.value;
}

async function waitForRenderer(window, label, predicateJs, timeoutMs = 20_000) {
  const started = Date.now();
  let lastErr;
  while (Date.now() - started < timeoutMs) {
    try {
      const ok = await window.webContents.executeJavaScript(predicateJs, true);
      if (ok) return;
    } catch (err) {
      lastErr = err;
    }
    await delay(120);
  }
  const tail = await window.webContents
    .executeJavaScript(`document.body?.innerText?.slice(0, 900) ?? ""`, true)
    .catch(() => "");
  throw new Error(
    `Timed out waiting for ${label} (${timeoutMs}ms).${lastErr ? ` Last error: ${lastErr.message}` : ""}\nVisible text: ${tail}`,
  );
}

async function captureFullWindow(window, destination) {
  const originalBounds = window.getBounds();
  try {
    allowOffscreenShow = true;
    window.setBounds({ x: -20_000, y: -20_000, width: 1360, height: 860 });
    window.setContentSize(1360, 860);
    window.showInactive();
    await delay(320);
    const image = await window.capturePage();
    await writeFile(destination, image.toPNG());
    const info = await stat(destination);
    assert(info.size > 15_000, `Screenshot ${destination} looks empty (${info.size} bytes).`);
  } finally {
    window.hide();
    allowOffscreenShow = false;
    try {
      window.setBounds(originalBounds);
    } catch {
      // Ignore during shutdown.
    }
  }
}

function installDiagnostics(app) {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("console-message", (details) => {
      rendererDiagnostics.push({
        time: new Date().toISOString(),
        kind: "console",
        details: {
          level: details.level,
          message: String(details.message ?? "").slice(0, 2_000),
        },
      });
      if (diagnosticsPath) {
        try {
          writeFileSync(diagnosticsPath, JSON.stringify(rendererDiagnostics.slice(-200), null, 2));
        } catch {
          // Ignore diagnostic write failure.
        }
      }
    });
  });
}
