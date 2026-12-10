import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(scriptPath), "..");
const TARGET_DOI = "10.1038/s41467-024-54457-x";

let activeWindow;
let allowOffscreenShow = false;
let rendererDiagnostics = [];
let diagnosticsPath;

if (process.env.ILLUMINATE_LIT_SMOKE_CHILD === "1") {
  void runElectronChild().catch(async (error) => {
    const details = error instanceof Error ? `${error.stack ?? error.message}\n` : `${String(error)}\n`;
    process.stderr.write(details);
    try {
      const runRoot = process.env.ILLUMINATE_LIT_SMOKE_ROOT;
      if (runRoot) {
        mkdirSync(runRoot, { recursive: true });
        await writeFile(join(runRoot, "error.txt"), details);
      }
    } catch {
      // Ignore secondary write error.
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
  const runRoot = join(projectRoot, ".qa", "literature-preview-smoke", runID);
  const evidenceDir = process.env.ILLUMINATE_LIT_EVIDENCE_DIR
    ? resolve(process.env.ILLUMINATE_LIT_EVIDENCE_DIR)
    : join(projectRoot, ".qa", "evidence");
  const appData = join(runRoot, "app-data");
  const userData = join(runRoot, "user-data");
  const sessionData = join(runRoot, "session-data");
  const downloadDir = join(runRoot, "downloads");

  await Promise.all([
    mkdir(appData, { recursive: true }),
    mkdir(userData, { recursive: true }),
    mkdir(sessionData, { recursive: true }),
    mkdir(downloadDir, { recursive: true }),
    mkdir(evidenceDir, { recursive: true }),
  ]);

  const electronExecutable = require("electron");
  assert.equal(typeof electronExecutable, "string", "Electron executable could not be resolved.");

  const child = spawn(electronExecutable, [scriptPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      ILLUMINATE_LIT_SMOKE_CHILD: "1",
      ILLUMINATE_LIT_SMOKE_ROOT: runRoot,
      ILLUMINATE_LIT_SMOKE_APP_DATA: appData,
      ILLUMINATE_LIT_SMOKE_USER_DATA: userData,
      ILLUMINATE_LIT_SMOKE_SESSION_DATA: sessionData,
      ILLUMINATE_LIT_SMOKE_DOWNLOADS: downloadDir,
      ILLUMINATE_LIT_EVIDENCE_DIR: evidenceDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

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
      rejectExit(new Error("Literature & Preview live E2E desktop test exceeded 240 seconds."));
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
      [`Literature & Preview E2E smoke exited with code ${exitCode}.`, stdout.trim(), stderr.trim()]
        .filter(Boolean)
        .join("\n"),
    );
  }

  if (process.env.ILLUMINATE_LIT_SMOKE_KEEP_TEMP !== "1") {
    await rm(runRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function runElectronChild() {
  const electron = require("electron");
  const { app, BrowserWindow } = electron;

  const runRoot = requiredEnv("ILLUMINATE_LIT_SMOKE_ROOT");
  const appData = requiredEnv("ILLUMINATE_LIT_SMOKE_APP_DATA");
  const userData = requiredEnv("ILLUMINATE_LIT_SMOKE_USER_DATA");
  const sessionData = requiredEnv("ILLUMINATE_LIT_SMOKE_SESSION_DATA");
  const downloadDir = requiredEnv("ILLUMINATE_LIT_SMOKE_DOWNLOADS");
  const evidenceDir = requiredEnv("ILLUMINATE_LIT_EVIDENCE_DIR");

  diagnosticsPath = join(runRoot, "renderer-diagnostics.json");
  installDiagnostics(app);

  app.setPath("appData", appData);
  app.setPath("userData", userData);
  app.setPath("sessionData", sessionData);
  app.setAppPath(projectRoot);

  await import(pathToFileURL(join(projectRoot, "dist-electron", "electron", "main.js")).href);
  await app.whenReady();

  const window = await waitForMainWindow(BrowserWindow);
  activeWindow = window;
  window.webContents.setBackgroundThrottling(false);
  window.on("show", () => {
    if (!allowOffscreenShow) window.hide();
  });
  window.hide();
  window.setSize(1360, 860);

  await waitForRenderer(
    window,
    "illuminate shell & literature IPC bridge",
    `Boolean(window.illuminate?.literature && document.readyState === "complete" && document.querySelector(".illuminate-shell"))`,
    30_000,
  );
  await installHelpers(window);

  // 1. Verify Unified 3-Level Sidebar L1 category order and expand Explore -> Literature & Data -> Preview
  const sidebarCategories = await window.webContents.executeJavaScript(
    `[...document.querySelectorAll(".illuminate-main-nav [data-category]")].map((el) => el.getAttribute("data-category"))`,
    true,
  );
  assert.deepEqual(
    sidebarCategories,
    ["projects", "explore", "data", "terminal"],
    `Unexpected sidebar category order: ${JSON.stringify(sidebarCategories)}`,
  );

  // Expand Explore and Data L1 groups, then expand Literature and Preview L2 skills
  await window.webContents.executeJavaScript(
    `(() => {
      for (const id of ["explore", "data"]) {
        const cat = document.querySelector('[data-category="' + id + '"]');
        if (cat && cat.getAttribute("data-open") !== "true") {
          cat.querySelector("button")?.click();
        }
      }
      return true;
    })()`,
    true,
  );
  await delay(150);
  await window.webContents.executeJavaScript(
    `(() => {
      const litGroup = document.querySelector('[data-skill-id="literature"]');
      if (litGroup && litGroup.getAttribute("data-open") !== "true") {
        document.querySelector('[data-skill-button="literature"]')?.click();
      }
      return true;
    })()`,
    true,
  );

  // Configure isolated download directory for this E2E run
  const envStatus = await window.webContents.executeJavaScript(
    `window.illuminate.literature.environment({ validateKeys: false })`,
    true,
  );
  assert.equal(envStatus.installed, true, "PaperSearch CLI must be detected as installed.");
  assert.equal(envStatus.version, "0.9.1", `Expected PaperSearch 0.9.1, got ${envStatus.version}`);

  await window.webContents.executeJavaScript(
    `window.illuminate.literature.saveAdapterSettings({ downloadDirectory: ${JSON.stringify(downloadDir)} })`,
    true,
  );

  // 2. Navigate to Literature -> Settings & verify Fudan CARSI preset + CLI status
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-literature-tab="settings"]')?.click()`,
    true,
  );
  await waitForRenderer(
    window,
    "Literature Settings loaded with green PaperSearch v0.9.1 status",
    `document.body.innerText.includes("PaperSearch v0.9.1 就绪")`,
    30_000,
  );
  await window.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("一键填入复旦大学"));
      if (btn) btn.click();
      return Boolean(btn);
    })()`,
    true,
  );
  await delay(300);
  await assertNoErrorBoundary(window, "Literature Settings");
  const shotSettings = join(evidenceDir, "lit-refactor-1-settings.png");
  await captureScreenshot(window, shotSettings);

  // 3. Navigate to Literature -> Search & run REAL DOI search + DOI verification on 10.1038/s41467-024-54457-x
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-literature-tab="search"]')?.click()`,
    true,
  );
  await waitForRenderer(
    window,
    "Search input visible",
    `Boolean(document.querySelector('input[aria-label="文献检索输入"]'))`,
    15_000,
  );

  await window.webContents.executeJavaScript(
    `(() => {
      const doiModeBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("DOI 精确检索"));
      doiModeBtn?.click();
      const input = document.querySelector('input[aria-label="文献检索输入"]');
      window.__litSmoke.setValue(input, ${JSON.stringify(TARGET_DOI)});
      input.closest("form")?.requestSubmit();
      return true;
    })()`,
    true,
  );

  await waitForRenderer(
    window,
    "Real search result for 10.1038/s41467-024-54457-x",
    `document.querySelectorAll(".lit-record-card").length > 0 && document.body.innerText.toLowerCase().includes("chemical synthesis")`,
    60_000,
  );

  // Run explicit DOI Verification (`核验 DOI`)
  await window.webContents.executeJavaScript(
    `(() => {
      const verifyBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "核验 DOI");
      if (verifyBtn && !verifyBtn.disabled) verifyBtn.click();
      return true;
    })()`,
    true,
  );
  await waitForRenderer(
    window,
    "DOI verified badge",
    `document.body.innerText.includes("DOI 已核验")`,
    45_000,
  );

  // Open Paper Detail Drawer (`详情`) for screenshot, then close drawer
  await window.webContents.executeJavaScript(
    `(() => {
      const detailBtn = [...document.querySelectorAll(".lit-record-card button")].find((b) => b.textContent?.trim() === "详情");
      detailBtn?.click();
      return Boolean(detailBtn);
    })()`,
    true,
  );
  await waitForRenderer(
    window,
    "Paper Detail Drawer open with verified DOI",
    `Boolean(document.querySelector('.lit-drawer')) && document.body.innerText.includes("DOI 权威核验通过")`,
    15_000,
  );
  const shotSearch = join(evidenceDir, "lit-refactor-2-search-verified.png");
  await captureScreenshot(window, shotSearch);

  await window.webContents.executeJavaScript(
    `document.querySelector('button[aria-label="关闭文献详情"]')?.click()`,
    true,
  );
  await waitForRenderer(window, "drawer closed", `!document.querySelector('.lit-drawer')`, 10_000);

  // 4. Jump to Citations (`查引文`) & verify real Crossref references + OpenAlex citations + interactive SVG network
  await window.webContents.executeJavaScript(
    `(() => {
      const citeBtn = [...document.querySelectorAll(".lit-record-card button")].find((b) => b.textContent?.trim() === "查引文");
      citeBtn?.click();
      return Boolean(citeBtn);
    })()`,
    true,
  );
  await waitForRenderer(
    window,
    "Real citation network SVG rendered",
    `!document.body.innerText.includes("追踪引文中") && !document.body.innerText.includes("正在构建真实参考文献与施引图谱") && document.querySelectorAll(".workspace-pane svg circle").length >= 10`,
    90_000,
  );
  const citationStats = await window.webContents.executeJavaScript(
    `({
      circleCount: document.querySelectorAll(".workspace-pane svg circle").length,
      lineCount: document.querySelectorAll(".workspace-pane svg line, .workspace-pane svg path").length,
    })`,
    true,
  );
  const shotCitations = join(evidenceDir, "lit-refactor-3-citations-network.png");
  await captureScreenshot(window, shotCitations);

  // 5. Verify graceful unconfigured state on Full Text, Metrics, and Zotero tabs
  for (const tabId of ["fulltext", "metrics", "zotero"]) {
    await window.webContents.executeJavaScript(
      `document.querySelector('[data-literature-tab="${tabId}"]')?.click()`,
      true,
    );
    await delay(350);
    await assertNoErrorBoundary(window, `Literature ${tabId} tab`);
  }

  // 6. Real Full-Text PDF Download + Open-Access Supporting Information (SI) Discovery & Download
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-literature-tab="downloads"]')?.click()`,
    true,
  );
  await delay(250);

  const recordsBeforeDl = await window.webContents.executeJavaScript(
    `window.illuminate.literature.listRecords()`,
    true,
  );
  const targetRecord = recordsBeforeDl.find(
    (r) => String(r.doi || "").toLowerCase() === TARGET_DOI.toLowerCase(),
  );
  assert(targetRecord, "Target record 10.1038/s41467-024-54457-x must exist in LiteratureStore.");

  await window.webContents.executeJavaScript(
    `window.illuminate.literature.enqueueDownload({
      items: [{ recordId: ${JSON.stringify(targetRecord.id)}, doi: ${JSON.stringify(TARGET_DOI)} }],
      includeSupplements: true,
      discoverOpenAccessSupplements: true,
      useEntitledAccess: false,
      useSciHub: false,
    })`,
    true,
  );

  await waitForRenderer(
    window,
    "Main OA PDF & OA Supporting Information downloaded",
    `(async () => {
      const tasks = await window.illuminate.literature.listDownloads();
      const t = tasks.find((item) => String(item.doi || "").toLowerCase() === ${JSON.stringify(TARGET_DOI)});
      if (t && t.status === "failed") {
        throw new Error("Download task failed: " + (t.error || t.stageLabel));
      }
      return Boolean(t && (t.status === "succeeded" || t.status === "partial") && t.pdfPath);
    })()`,
    150_000,
  );

  // Ensure at least one PDF supplement is saved on disk (if auto-download picked non-PDF or skipped, explicitly download first PDF SI)
  let updatedRecord = await window.webContents.executeJavaScript(
    `(async () => {
      const recs = await window.illuminate.literature.listRecords();
      let rec = recs.find((r) => r.id === ${JSON.stringify(targetRecord.id)});
      if (!rec) return null;
      const hasSavedPdfSi = rec.supplements.some((s) => s.status === "saved" && s.path && /\\.pdf$/i.test(s.path));
      if (!hasSavedPdfSi) {
        const supps = await window.illuminate.literature.discoverOaSupplements(rec.id);
        const pdfSi = supps.find((s) => /\\.pdf$/i.test(s.filename));
        if (pdfSi) {
          rec = await window.illuminate.literature.downloadOaSupplement({
            recordId: rec.id,
            supplementId: pdfSi.id,
          });
        }
      }
      return rec;
    })()`,
    true,
  );

  assert(updatedRecord?.pdfPath && existsSync(updatedRecord.pdfPath), "Downloaded main PDF file missing on disk.");
  const mainPdfStat = await stat(updatedRecord.pdfPath);
  assert(mainPdfStat.size > 50_000, `Main PDF unexpectedly small: ${mainPdfStat.size} bytes`);

  const savedPdfSupplements = (updatedRecord.supplements || []).filter(
    (s) => s.status === "saved" && s.path && /\.pdf$/i.test(s.path) && existsSync(s.path),
  );
  assert(
    savedPdfSupplements.length >= 1,
    `Expected >= 1 saved OA PDF Supporting Information file, got ${JSON.stringify(updatedRecord.supplements)}`,
  );

  // Re-open Downloads tab to ensure UI reflects latest saved SI list cleanly
  await window.webContents.executeJavaScript(
    `(() => {
      document.querySelector('[data-literature-tab="search"]')?.click();
      setTimeout(() => document.querySelector('[data-literature-tab="downloads"]')?.click(), 60);
      return true;
    })()`,
    true,
  );
  await waitForRenderer(
    window,
    "Downloads tab showing Open in Preview & saved SI",
    `document.body.innerText.includes("Open in Preview") && document.body.innerText.includes("[SI]")`,
    15_000,
  );
  const shotDownloads = join(evidenceDir, "lit-refactor-4-downloads-si.png");
  await captureScreenshot(window, shotDownloads);

  // 7. Click `Open in Preview` -> jump into Preview, verify PDF Reader + Main <-> SI 1-click switcher!
  await window.webContents.executeJavaScript(
    `(() => {
      const openBtn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Open in Preview"));
      if (!openBtn) throw new Error("Open in Preview button not found");
      openBtn.click();
      return true;
    })()`,
    true,
  );

  await waitForRenderer(
    window,
    "Preview PDF Reader loaded main Nature Communications PDF with SI linkage bar",
    `(() => {
      const pageInput = document.querySelector('input[aria-label="当前页码"]:not([disabled])');
      const linkageBar = document.querySelector('.preview-linkage-bar');
      const canvas = document.querySelector('.workspace-pdf-reader canvas');
      return Boolean(
        pageInput &&
        Number(pageInput.max) >= 5 &&
        linkageBar &&
        linkageBar.textContent?.includes(${JSON.stringify(TARGET_DOI)}) &&
        canvas &&
        canvas.width > 100
      );
    })()`,
    45_000,
  );
  await delay(600);
  const mainReaderPages = await window.webContents.executeJavaScript(
    `Number(document.querySelector('input[aria-label="当前页码"]')?.max || 0)`,
    true,
  );
  const shotPreviewMain = join(evidenceDir, "lit-refactor-5-preview-main-pdf.png");
  await captureScreenshot(window, shotPreviewMain);

  // Switch 1-click from Main PDF to Supporting Information (SI) PDF inside Preview!
  const switchedToSi = await window.webContents.executeJavaScript(
    `(() => {
      const siPill = [...document.querySelectorAll(".preview-linkage-pill")].find((b) =>
        b.textContent?.includes("补充材料 (SI")
      );
      if (!siPill) return false;
      siPill.click();
      return true;
    })()`,
    true,
  );
  assert.equal(switchedToSi, true, "Supporting Information (SI) switcher pill missing in Preview linkage bar.");

  await waitForRenderer(
    window,
    "Preview switched to Supporting Information PDF",
    `(() => {
      const siPill = [...document.querySelectorAll(".preview-linkage-pill")].find((b) =>
        b.textContent?.includes("补充材料 (SI")
      );
      const canvas = document.querySelector('.workspace-pdf-reader canvas');
      return Boolean(siPill?.getAttribute("aria-pressed") === "true" && canvas && canvas.width > 100);
    })()`,
    30_000,
  );
  await delay(600);
  const siReaderPages = await window.webContents.executeJavaScript(
    `Number(document.querySelector('input[aria-label="当前页码"]')?.max || 0)`,
    true,
  );
  const shotPreviewSi = join(evidenceDir, "lit-refactor-6-preview-si-pdf.png");
  await captureScreenshot(window, shotPreviewSi);

  // 8. Verify zero-duplication guarantee when calling openInPreview a second time
  const dedupCheck = await window.webContents.executeJavaScript(
    `(async () => {
      const libBefore = await window.illuminate.library.load();
      const second = await window.illuminate.literature.openInPreview({
        recordId: ${JSON.stringify(targetRecord.id)},
        target: "main",
      });
      const libAfter = await window.illuminate.library.load();
      return {
        countBefore: libBefore.papers.length,
        countAfter: libAfter.papers.length,
        alreadyInPreview: second.alreadyInPreview,
        importedSuppsOnSecondCall: second.importedSupplementPaperIds.length,
      };
    })()`,
    true,
  );
  assert.equal(dedupCheck.alreadyInPreview, true, "Second openInPreview call must detect existing Preview paper.");
  assert.equal(
    dedupCheck.countAfter,
    dedupCheck.countBefore,
    "Second openInPreview call must not create duplicate Paper entries.",
  );

  // 9. Assert zero fatal console / unhandled errors
  const fatalConsole = rendererDiagnostics.filter(
    (item) =>
      item.kind === "console" &&
      /Uncaught|illuminate 界面错误|lit-smoke window\.error|unhandledrejection/i.test(
        String(item.details?.message ?? ""),
      ),
  );
  assert.deepEqual(fatalConsole, [], `Unexpected fatal renderer console errors: ${JSON.stringify(fatalConsole)}`);

  const summary = {
    ok: true,
    doi: TARGET_DOI,
    paperSearchVersion: envStatus.version,
    paperSearchCommit: envStatus.testedCommit,
    toolsCount: envStatus.toolsCount,
    sidebarCategories,
    title: updatedRecord.title,
    journal: updatedRecord.journal,
    year: updatedRecord.year,
    sources: updatedRecord.sources,
    mainPdfBytes: mainPdfStat.size,
    mainPdfPages: mainReaderPages,
    savedPdfSupplementCount: savedPdfSupplements.length,
    firstSupplementFilename: savedPdfSupplements[0]?.filename,
    siPdfPages: siReaderPages,
    citationGraphNodes: citationStats.circleCount,
    dedupCheck,
    screenshots: [
      shotSettings,
      shotSearch,
      shotCitations,
      shotDownloads,
      shotPreviewMain,
      shotPreviewSi,
    ],
  };

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  activeWindow = undefined;
  app.exit(0);
}

function installDiagnostics(app) {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("console-message", (details) => {
      rendererDiagnostics.push({
        time: new Date().toISOString(),
        kind: "console",
        details: { level: details.level, message: details.message },
      });
      flushDiagnostics();
    });
    contents.on("preload-error", (_e, preloadPath, err) => {
      rendererDiagnostics.push({
        time: new Date().toISOString(),
        kind: "preload-error",
        details: { preloadPath, error: String(err) },
      });
      flushDiagnostics();
    });
  });
}

function flushDiagnostics() {
  if (!diagnosticsPath) return;
  try {
    writeFileSync(diagnosticsPath, `${JSON.stringify(rendererDiagnostics.slice(-200), null, 2)}\n`);
  } catch {
    // ignore
  }
}

async function installHelpers(window) {
  await window.webContents.executeJavaScript(
    `(() => {
      window.addEventListener("error", (event) => {
        console.error("[lit-smoke window.error]", event.error?.stack ?? event.message);
      });
      window.addEventListener("unhandledrejection", (event) => {
        console.error("[lit-smoke unhandledrejection]", event.reason?.stack ?? String(event.reason));
      });
      const setValue = (element, value) => {
        if (!element) throw new Error("Input element not found");
        const proto = element instanceof HTMLSelectElement
          ? HTMLSelectElement.prototype
          : element instanceof HTMLTextAreaElement
            ? HTMLTextAreaElement.prototype
            : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, "value").set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      };
      window.__litSmoke = { setValue };
      return true;
    })()`,
    true,
  );
}

async function assertNoErrorBoundary(window, label) {
  const errState = await window.webContents.executeJavaScript(
    `Boolean(document.querySelector('.boot-state[data-kind="error"]')) || document.body.innerText.includes("界面暂时无法显示")`,
    true,
  );
  assert.equal(errState, false, `${label}: ErrorBoundary rendered unexpectedly.`);
}

async function captureScreenshot(window, destination) {
  const originalBounds = window.getBounds();
  try {
    allowOffscreenShow = true;
    window.setBounds({ x: -20_000, y: -20_000, width: 1360, height: 860 });
    window.showInactive();
    await delay(280);
    const image = await window.capturePage();
    await writeFile(destination, image.toPNG());
  } finally {
    window.hide();
    allowOffscreenShow = false;
    try {
      window.setBounds(originalBounds);
    } catch {
      // ignore
    }
  }
}

async function waitForMainWindow(BrowserWindow) {
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (win) return win;
    await delay(100);
  }
  throw new Error("Main BrowserWindow was not created within 30s.");
}

async function waitForRenderer(window, label, expression, timeoutMs = 20_000) {
  const started = Date.now();
  let lastErr;
  while (Date.now() - started < timeoutMs) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error(`Window destroyed while waiting for ${label}.`);
    }
    try {
      const ok = Boolean(await window.webContents.executeJavaScript(`(${expression})`, true));
      if (ok) return;
    } catch (err) {
      if (String(err).includes("Download task failed:")) throw err;
      lastErr = err;
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${label}.${lastErr ? ` (${String(lastErr)})` : ""}`);
}

function requiredEnv(name) {
  const val = process.env[name];
  if (!val) throw new Error(`Missing env ${name}`);
  return val;
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
