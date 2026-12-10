import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import {
  mkdirSync,
  writeFileSync,
} from "node:fs";
import {
  mkdir,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(scriptPath), "..");
const syntheticAPIKey = "illuminate-smoke-key-not-real";
const fixtureTitle = "illuminate Smoke Paper";
const fixtureTokens = [
  "ILLUMINATE_PAGE_ONE_TOKEN introduction and background for the smoke paper.",
  "ILLUMINATE_PAGE_TWO_EVIDENCE_TOKEN experimental evidence on the second page.",
  "ILLUMINATE_PAGE_THREE_TOKEN limitations and conclusion for the smoke paper.",
];
let activeSmokeWindow;
let rendererDiagnostics = [];
let rendererDiagnosticsPath;
let allowOffscreenShow = false;

if (process.env.ILLUMINATE_SMOKE_CHILD === "1") {
  // Do not top-level-await app readiness in Electron. Electron emits `ready`
  // only after the entry module finishes evaluating, so awaiting here would
  // deadlock the application before main.ts can create its first window.
  void runElectronChild().catch(async (error) => {
    await recordChildFailure(error);
    process.exitCode = 1;
    const electron = require("electron");
    electron.app.exit(1);
  });
} else {
  await runOrchestrator();
}

async function runOrchestrator() {
  const runID = new Date().toISOString().replace(/[:.]/g, "-");
  const runRoot = join(projectRoot, ".qa", "electron-smoke", runID);
  const evidenceRoot = join(projectRoot, ".qa", "evidence");
  const appData = join(runRoot, "app-data");
  const userData = join(runRoot, "user-data");
  const sessionData = join(runRoot, "session-data");
  const fixturePath = join(runRoot, "illuminate-smoke.pdf");
  const exportedPath = join(runRoot, "illuminate-smoke-export.pdf");
  await Promise.all([
    mkdir(appData, { recursive: true }),
    mkdir(userData, { recursive: true }),
    mkdir(sessionData, { recursive: true }),
    mkdir(evidenceRoot, { recursive: true }),
  ]);
  await createFixturePDF(fixturePath);

  const requests = [];
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) throw new Error("Smoke request exceeded 4 MiB.");
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const content = JSON.stringify(body);
      const isAnalysis = content.includes("严格只返回一个 JSON 对象");
      const isQuestion = content.includes("问题：");
      requests.push({
        path: request.url,
        isAnalysis,
        isQuestion,
        hasPageOne: content.includes("[p.1]") && content.includes(fixtureTokens[0]),
        hasPageTwo: content.includes("[p.2]") && content.includes(fixtureTokens[1]),
        hasPageThree: content.includes("[p.3]") && content.includes(fixtureTokens[2]),
        usedSyntheticCredential: request.headers.authorization === `Bearer ${syntheticAPIKey}`,
      });

      const generated = isAnalysis
        ? JSON.stringify(smokeAnalysis())
        : isQuestion
          ? "SMOKE_QA_OK：第二页给出了实验依据 [p.2]。"
          : "SMOKE_RESPONSE_OK";
      const payload = JSON.stringify({ choices: [{ message: { content: generated } }] });
      response.writeHead(200, {
        "content-type": "application/json; charset=utf-8",
        "content-length": Buffer.byteLength(payload),
      });
      response.end(payload);
    } catch (error) {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  });
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  assert(address && typeof address === "object", "Local AI stub did not expose a TCP port.");
  const baseURL = `http://127.0.0.1:${address.port}/v1`;

  const sharedEnvironment = {
    ...process.env,
    ILLUMINATE_SMOKE_CHILD: "1",
    ILLUMINATE_SMOKE_ROOT: runRoot,
    ILLUMINATE_SMOKE_APP_DATA: appData,
    ILLUMINATE_SMOKE_USER_DATA: userData,
    ILLUMINATE_SMOKE_SESSION_DATA: sessionData,
    ILLUMINATE_SMOKE_FIXTURE: fixturePath,
    ILLUMINATE_SMOKE_EXPORT: exportedPath,
    ILLUMINATE_SMOKE_EVIDENCE: evidenceRoot,
    ILLUMINATE_SMOKE_RUN_ID: runID,
    ILLUMINATE_SMOKE_AI_BASE_URL: baseURL,
    ILLUMINATE_SMOKE_API_KEY: syntheticAPIKey,
    ILLUMINATE_SMOKE_SETTINGS_ONLY: process.env.ILLUMINATE_SMOKE_SETTINGS_ONLY ?? "1",
  };

  try {
    if (sharedEnvironment.ILLUMINATE_SMOKE_SETTINGS_ONLY === "1") {
      await runElectronPhase("settings", sharedEnvironment);
      const report = {
        ok: true,
        mode: "settings-white-screen-regression",
        runID,
        runRoot,
        evidence: [
          join(evidenceRoot, `electron-smoke-${runID}-settings-four-selects-before-cancel.png`),
          join(evidenceRoot, `electron-smoke-${runID}-settings-reopened-after-save.png`),
          join(evidenceRoot, `electron-smoke-${runID}-main-after-settings-save.png`),
        ],
      };
      const credentialPath = join(appData, "illuminate", "credentials.v1.json");
      const credentialFile = await readFile(credentialPath, "utf8");
      assert(!credentialFile.includes(syntheticAPIKey), "The API key was written to disk as plaintext.");
      await writeFile(join(runRoot, "summary.json"), `${JSON.stringify(report, null, 2)}\n`);
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      return;
    }

    await runElectronPhase("write", sharedEnvironment);
    await runElectronPhase("verify", sharedEnvironment);

    const analysisRequest = requests.find((item) => item.isAnalysis);
    const questionRequest = requests.find((item) => item.isQuestion);
    assert(analysisRequest, "The renderer did not send an analysis request.");
    assert(questionRequest, "The renderer did not send a paper question.");
    for (const [label, request] of [["analysis", analysisRequest], ["question", questionRequest]]) {
      assert.equal(request.path, "/v1/chat/completions", `${label} used the wrong local endpoint.`);
      assert(request.hasPageOne && request.hasPageTwo && request.hasPageThree,
        `${label} did not receive all three page-labelled PDF text sections.`);
      assert(request.usedSyntheticCredential, `${label} did not use the synthetic encrypted credential.`);
    }

    const credentialPath = join(appData, "illuminate", "credentials.v1.json");
    const credentialFile = await readFile(credentialPath, "utf8");
    assert(!credentialFile.includes(syntheticAPIKey), "The API key was written to disk as plaintext.");
    assert.equal(typeof JSON.parse(credentialFile).ollama, "string", "Encrypted Ollama credential is missing.");
    assert((await stat(exportedPath)).size > 500, "The exported annotated PDF is missing or empty.");

    const report = {
      ok: true,
      runID,
      runRoot,
      evidence: [
        join(evidenceRoot, `electron-smoke-${runID}-write.png`),
        join(evidenceRoot, `electron-smoke-${runID}-verify.png`),
      ],
      requests,
    };
    await writeFile(join(runRoot, "summary.json"), `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

async function runElectronPhase(phase, environment) {
  const electronExecutable = require("electron");
  assert.equal(typeof electronExecutable, "string", "Electron executable could not be resolved.");
  const child = spawn(electronExecutable, [scriptPath], {
    cwd: projectRoot,
    env: { ...environment, ILLUMINATE_SMOKE_PHASE: phase },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let standardOutput = "";
  let standardError = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    standardOutput += chunk;
    process.stdout.write(`[electron:${phase}] ${chunk}`);
  });
  child.stderr.on("data", (chunk) => {
    standardError += chunk;
    process.stderr.write(`[electron:${phase}] ${chunk}`);
  });

  const exitCode = await new Promise((resolveExit, rejectExit) => {
    const timeout = setTimeout(() => {
      child.kill();
      rejectExit(new Error(`Electron ${phase} phase exceeded 90 seconds.`));
    }, 90_000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      rejectExit(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      resolveExit(code);
    });
  });
  if (exitCode !== 0) {
    throw new Error([
      `Electron ${phase} phase exited with code ${exitCode}.`,
      standardOutput.trim(),
      standardError.trim(),
    ].filter(Boolean).join("\n"));
  }
}

async function createFixturePDF(destination) {
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const document = await PDFDocument.create();
  document.setTitle(fixtureTitle);
  document.setAuthor("illuminate smoke test");
  const font = await document.embedFont(StandardFonts.Helvetica);
  fixtureTokens.forEach((token, index) => {
    const page = document.addPage([612, 792]);
    page.drawText(`illuminate smoke fixture - page ${index + 1}`, {
      x: 54, y: 728, size: 18, font, color: rgb(0.08, 0.12, 0.2),
    });
    page.drawText(token, { x: 54, y: 690, size: 11, font });
    page.drawText("This sentence supplies enough selectable source text for extraction and citation checks.", {
      x: 54, y: 668, size: 10, font,
    });
  });
  await writeFile(destination, await document.save());
}

function smokeAnalysis() {
  return {
    summary: "SMOKE_ANALYSIS_OK。三页原文已被主进程、本地模型接口与渲染器完整处理。",
    mindmap: {
      id: "root",
      label: "Smoke paper",
      detail: "Three-page validation",
      children: [
        { id: "background", label: "Background", children: [] },
        { id: "method", label: "Method", children: [] },
        { id: "evidence", label: "Evidence", children: [] },
        { id: "limitations", label: "Limitations", children: [] },
      ],
    },
    review: "SMOKE_REVIEW_OK。依据完整，但这里只验证软件数据通路。",
    concepts: [
      { name: "Smoke path", definition: "Desktop integration path", related_concepts: ["IPC"] },
      { name: "IPC", definition: "Preload-mediated calls", related_concepts: ["Persistence"] },
      { name: "Persistence", definition: "Atomic local storage", related_concepts: ["Restart"] },
      { name: "Restart", definition: "Second cold launch", related_concepts: ["Verification"] },
      { name: "Verification", definition: "Observed UI and stored state", related_concepts: ["Smoke path"] },
    ],
    figures: "SMOKE_FIGURES_OK。文本夹具没有图像；第三页给出结论 [p.3]。",
  };
}

async function runElectronChild() {
  const electron = require("electron");
  const { app, BrowserWindow, dialog } = electron;
  const phase = requiredEnvironment("ILLUMINATE_SMOKE_PHASE");
  const runRoot = requiredEnvironment("ILLUMINATE_SMOKE_ROOT");
  const appData = requiredEnvironment("ILLUMINATE_SMOKE_APP_DATA");
  const userData = requiredEnvironment("ILLUMINATE_SMOKE_USER_DATA");
  const sessionData = requiredEnvironment("ILLUMINATE_SMOKE_SESSION_DATA");
  const fixturePath = requiredEnvironment("ILLUMINATE_SMOKE_FIXTURE");
  const exportedPath = requiredEnvironment("ILLUMINATE_SMOKE_EXPORT");
  const evidenceRoot = requiredEnvironment("ILLUMINATE_SMOKE_EVIDENCE");
  const runID = requiredEnvironment("ILLUMINATE_SMOKE_RUN_ID");

  for (const directory of [runRoot, appData, userData, sessionData, evidenceRoot]) {
    mkdirSync(directory, { recursive: true });
  }
  rendererDiagnostics = [];
  rendererDiagnosticsPath = join(runRoot, `renderer-${phase}-diagnostics.json`);
  installElectronDiagnostics(app);
  app.setPath("appData", appData);
  app.setPath("userData", userData);
  app.setPath("sessionData", sessionData);
  assert.equal(typeof app.setAppPath, "function", "Electron runtime does not expose app.setAppPath().");
  app.setAppPath(projectRoot);
  assert.equal(resolve(app.getAppPath()), projectRoot, "Electron app path was not redirected to the project root.");

  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixturePath] });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: exportedPath });

  await import(pathToFileURL(join(projectRoot, "dist-electron", "electron", "main.js")).href);
  await app.whenReady();
  const window = await waitForMainWindow(BrowserWindow);
  activeSmokeWindow = window;
  window.webContents.setBackgroundThrottling(false);
  // QA drives the real renderer off-screen so a failing regression never
  // leaves a blank test window on the user's desktop.
  window.on("show", () => {
    if (!allowOffscreenShow) window.hide();
  });
  window.hide();
  await waitForRenderer(window, "desktop API and main shell", `
    Boolean(window.illuminate && document.readyState === "complete" && document.querySelector(".illuminate-shell"))
  `, 30_000);
  if (!(await window.webContents.executeJavaScript('Boolean(document.querySelector(".paper-list"))', true))) {
    await window.webContents.executeJavaScript(`(() => {
      const dataCat = document.querySelector('[data-category="data"]');
      if (dataCat && dataCat.getAttribute("data-open") !== "true") {
        dataCat.querySelector('[data-category-toggle="data"]')?.click();
      }
    })()`, true);
    await waitForRenderer(window, "data category expanded", 'Boolean(document.querySelector(\'[data-skill-button="preview"]\') || document.querySelector(\'button[aria-label^="PDF 阅读器"]\'))', 10_000);
    await window.webContents.executeJavaScript(`(() => {
      const previewSub = document.querySelector('[data-skill-id="preview"] [data-subpage-id="reader"]')
        ?? document.querySelector('button[aria-label^="PDF 阅读器"]');
      if (previewSub) { previewSub.click(); return; }
      const previewSkill = document.querySelector('[data-skill-button="preview"]');
      if (previewSkill) { previewSkill.click(); return; }
      document.querySelector('button[title="技能"]')?.click();
    })()`, true);
    await waitForRenderer(window, "preview reader entry", 'Boolean(document.querySelector(".paper-list") || document.querySelector(\'[data-skill-id="preview"] [data-subpage-id="reader"]\') || document.querySelector(\'button[aria-label^="PDF 阅读器"]\'))', 15_000);
    await window.webContents.executeJavaScript(`(() => {
      if (document.querySelector(".paper-list")) return;
      const btn = document.querySelector('[data-skill-id="preview"] [data-subpage-id="reader"]')
        ?? document.querySelector('button[aria-label^="PDF 阅读器"]')
        ?? document.querySelector('[data-skill-button="preview"]');
      btn?.click();
    })()`, true);
  }
  await waitForRenderer(window, "initial library", `Boolean(document.querySelector(".paper-list"))`, 15_000);
  await installRendererHelpers(window);
  await assertRendererVisible(window, "initial load");
  await captureCheckpoint(window, join(evidenceRoot, `electron-smoke-${runID}-${phase}-initial.png`));

  const result = phase === "settings"
    ? await exerciseSettingsRegression(window)
    : phase === "write"
      ? await exerciseFirstLaunch(window)
      : await verifyRestart(window);
  const screenshotPath = join(evidenceRoot, `electron-smoke-${runID}-${phase}.png`);
  await captureCheckpoint(window, screenshotPath);
  flushRendererDiagnostics();
  await writeFile(join(runRoot, `phase-${phase}.json`), `${JSON.stringify({ ok: true, phase, result, screenshotPath }, null, 2)}\n`);

  for (const openWindow of BrowserWindow.getAllWindows()) openWindow.destroy();
  activeSmokeWindow = undefined;
  app.exit(0);
}

function installElectronDiagnostics(app) {
  app.on("web-contents-created", (_event, contents) => {
    recordRendererDiagnostic("web-contents-created", { id: contents.id, type: contents.getType() });
    contents.on("console-message", (details) => {
      recordRendererDiagnostic("console", {
        level: details.level,
        message: details.message,
        lineNumber: details.lineNumber,
        sourceId: details.sourceId,
      });
    });
    contents.on("preload-error", (_preloadEvent, preloadPath, error) => {
      recordRendererDiagnostic("preload-error", {
        preloadPath,
        error: error instanceof Error ? error.stack ?? error.message : String(error),
      });
    });
    contents.on("did-fail-load", (_loadEvent, errorCode, errorDescription, validatedURL, isMainFrame) => {
      recordRendererDiagnostic("did-fail-load", { errorCode, errorDescription, validatedURL, isMainFrame });
    });
    contents.on("render-process-gone", (_goneEvent, details) => {
      recordRendererDiagnostic("render-process-gone", details);
    });
    contents.on("unresponsive", () => recordRendererDiagnostic("unresponsive", {}));
    contents.on("dom-ready", () => recordRendererDiagnostic("dom-ready", { url: contents.getURL() }));
    contents.on("did-finish-load", () => recordRendererDiagnostic("did-finish-load", { url: contents.getURL() }));
  });
  app.on("child-process-gone", (_event, details) => {
    recordRendererDiagnostic("child-process-gone", details);
  });
}

function recordRendererDiagnostic(kind, details) {
  rendererDiagnostics.push({
    time: new Date().toISOString(),
    kind,
    details: sanitizeDiagnostic(details),
  });
  if (rendererDiagnostics.length > 250) rendererDiagnostics = rendererDiagnostics.slice(-250);
  flushRendererDiagnostics();
}

function sanitizeDiagnostic(value) {
  try {
    return JSON.parse(JSON.stringify(value, (_key, item) =>
      typeof item === "string" && item.length > 8_000 ? `${item.slice(0, 8_000)}…` : item));
  } catch {
    return String(value);
  }
}

function flushRendererDiagnostics() {
  if (!rendererDiagnosticsPath) return;
  try {
    writeFileSync(rendererDiagnosticsPath, `${JSON.stringify(rendererDiagnostics, null, 2)}\n`);
  } catch {
    // Failure reporting must not mask the renderer failure under investigation.
  }
}

async function waitForMainWindow(BrowserWindow) {
  const started = Date.now();
  while (Date.now() - started < 30_000) {
    const window = BrowserWindow.getAllWindows().find((candidate) => !candidate.isDestroyed());
    if (window) return window;
    await delay(100);
  }
  throw new Error("Main BrowserWindow was not created within 30 seconds.");
}

async function installRendererHelpers(window) {
  await window.webContents.executeJavaScript(`(() => {
    if (!window.__illuminateSmokeErrorCapture) {
      window.__illuminateSmokeErrorCapture = true;
      window.addEventListener("error", (event) => {
        console.error("[illuminate-smoke window.error]", event.error?.stack ?? event.message);
      });
      window.addEventListener("unhandledrejection", (event) => {
        console.error("[illuminate-smoke unhandledrejection]", event.reason?.stack ?? String(event.reason));
      });
    }
    const exact = (selector, text) => [...document.querySelectorAll(selector)]
      .find((element) => element.textContent?.trim() === text);
    const field = (label) => [...document.querySelectorAll("dialog label")]
      .find((element) => element.querySelector("span")?.textContent?.trim().startsWith(label))
      ?.querySelector("input, select, textarea");
    const setValue = (element, value) => {
      if (!element) throw new Error("Smoke field was not found.");
      const prototype = element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : element instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
      element.dispatchEvent(new Event(
        element instanceof HTMLSelectElement ? "change" : "input",
        { bubbles: true },
      ));
    };
    window.__illuminateSmoke = { exact, field, setValue };
    return true;
  })()`, true);
}

async function assertRendererVisible(window, label) {
  const state = await window.webContents.executeJavaScript(`(() => {
    const root = document.querySelector("#root");
    const shell = document.querySelector(".illuminate-shell");
    const rectangle = shell?.getBoundingClientRect();
    return {
      rootChildren: root?.childElementCount ?? 0,
      hasShell: Boolean(shell),
      textLength: document.body.innerText.trim().length,
      width: rectangle?.width ?? 0,
      height: rectangle?.height ?? 0,
      title: document.title,
      errorBoundary: Boolean(document.querySelector('.boot-state[data-kind="error"]')) ||
        document.body.innerText.includes("界面暂时无法显示"),
    };
  })()`, true);
  recordRendererDiagnostic("visibility-check", { label, ...state });
  assert.equal(state.errorBoundary, false, `${label}: AppErrorBoundary was rendered.`);
  assert(state.rootChildren > 0, `${label}: #root has no rendered children (white-screen regression).`);
  assert(state.hasShell, `${label}: the illuminate shell is missing (white-screen regression).`);
  assert(state.textLength > 30, `${label}: the renderer has no meaningful visible text.`);
  assert(state.width > 500 && state.height > 400, `${label}: the application shell has an invalid size.`);
}

async function captureCheckpoint(window, destination) {
  const originalBounds = window.getBounds();
  let lastError;
  try {
    allowOffscreenShow = true;
    window.setBounds({ ...originalBounds, x: -20_000, y: -20_000 });
    window.showInactive();
    await delay(250);
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const image = await withTimeout(window.capturePage(), 5_000, "capturePage timed out");
        await writeFile(destination, image.toPNG());
        recordRendererDiagnostic("screenshot", { destination, attempt });
        return true;
      } catch (error) {
        lastError = error;
        await delay(250);
      }
    }
  } finally {
    window.hide();
    allowOffscreenShow = false;
    try {
      window.setBounds(originalBounds);
    } catch {
      // The window may already be closing after a renderer failure.
    }
  }
  recordRendererDiagnostic("screenshot-error", {
    destination,
    error: lastError instanceof Error ? lastError.stack ?? lastError.message : String(lastError),
  });
  return false;
}

async function exerciseSettingsRegression(window) {
  logSmokeStep("cold-start-visible");
  await assertRendererVisible(window, "settings regression cold start");

  logSmokeStep("open-settings-first-time");
  await openSettings(window, "first settings open");
  await switchAllPreferenceSelects(window);
  logSmokeStep("four-selects-changed-before-cancel");
  await captureNamedCheckpoint(window, "settings-four-selects-before-cancel");

  await runRenderer(window, `window.__illuminateSmoke.exact("button", "取消").click(); return true;`);
  await waitForRenderer(window, "cancelled settings dialog", `!document.querySelector('dialog[aria-labelledby="settings-title"]')`);
  await assertRendererVisible(window, "main after cancelling four setting changes");
  logSmokeStep("cancelled-without-error-boundary");

  await openSettings(window, "settings reopened after cancellation");
  await waitForRenderer(window, "cancelled general values restored", `
    window.__illuminateSmoke.field("外观")?.value === "light" &&
    window.__illuminateSmoke.field("读者身份")?.value === "researcher" &&
    window.__illuminateSmoke.field("AI 输出语言")?.value === "zh"
  `);
  await openModelSettings(window);
  await waitForRenderer(window, "cancelled provider restored", `window.__illuminateSmoke.field("服务商")?.value === "deepseek"`);
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "通用").click(); return true;`);
  await waitForRenderer(window, "general settings after cancellation", `Boolean(window.__illuminateSmoke.field("外观"))`);
  logSmokeStep("cancelled-values-restored");

  await switchAllPreferenceSelects(window);
  await delay(300);
  await changeSettingField(window, "API 根地址", requiredEnvironment("ILLUMINATE_SMOKE_AI_BASE_URL"), "local API base URL");
  await changeSettingField(window, "模型名称", "illuminate-smoke-model", "smoke model");
  await changeSettingField(window, "API Key", requiredEnvironment("ILLUMINATE_SMOKE_API_KEY"), "synthetic API credential");
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "保存设置").click(); return true;`);
  await waitForRenderer(window, "saved settings", `
    !document.querySelector('dialog[aria-labelledby="settings-title"]') && document.documentElement.dataset.theme === "dark"
  `, 20_000);
  await assertRendererVisible(window, "main after saving four setting changes");
  logSmokeStep("saved-without-error-boundary");
  await captureNamedCheckpoint(window, "main-after-settings-save");

  await openSettings(window, "settings reopened after save");
  await waitForRenderer(window, "saved general values restored", `
    window.__illuminateSmoke.field("外观")?.value === "dark" &&
    window.__illuminateSmoke.field("读者身份")?.value === "reviewer" &&
    window.__illuminateSmoke.field("AI 输出语言")?.value === "en"
  `);
  await openModelSettings(window);
  await waitForRenderer(window, "saved model values restored", `
    window.__illuminateSmoke.field("服务商")?.value === "ollama" &&
    window.__illuminateSmoke.field("API 根地址")?.value === ${JSON.stringify(requiredEnvironment("ILLUMINATE_SMOKE_AI_BASE_URL"))} &&
    window.__illuminateSmoke.field("模型名称")?.value === "illuminate-smoke-model"
  `);
  await assertRendererVisible(window, "settings reopened with saved values");
  logSmokeStep("saved-values-restored-without-error-boundary");
  await captureNamedCheckpoint(window, "settings-reopened-after-save");

  const library = await window.webContents.executeJavaScript(`window.illuminate.library.load()`, true);
  assert.equal(library.preferences.appearance, "dark");
  assert.equal(library.preferences.readerLevel, "reviewer");
  assert.equal(library.preferences.outputLanguage, "en");
  assert.equal(library.preferences.provider, "ollama");
  const fatalConsole = rendererDiagnostics.filter((item) => item.kind === "console" &&
    /Uncaught|illuminate 界面错误|illuminate-smoke window\.error|unhandledrejection/i.test(String(item.details?.message ?? "")));
  assert.deepEqual(fatalConsole, [], "Renderer emitted an uncaught error during the fixed settings workflow.");

  await runRenderer(window, `window.__illuminateSmoke.exact("button", "取消").click(); return true;`);
  await waitForRenderer(window, "closed final settings dialog", `!document.querySelector('dialog[aria-labelledby="settings-title"]')`);
  await assertRendererVisible(window, "final main window");
  logSmokeStep("settings-regression-complete");
  return { preferences: library.preferences };
}

function logSmokeStep(step) {
  recordRendererDiagnostic("smoke-step", { step });
  process.stdout.write(`${JSON.stringify({ smokeStep: step })}\n`);
}

function withTimeout(promise, milliseconds, message) {
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => setTimeout(() => reject(new Error(message)), milliseconds)),
  ]);
}

async function exerciseFirstLaunch(window) {
  await runRenderer(window, `
    const button = document.querySelector('button[title^="导入 PDF"]');
    if (!button) throw new Error("Import button missing.");
    button.click();
    return true;
  `);
  await waitForRenderer(window, "imported three-page PDF", `
    document.querySelector(".paper-row")?.textContent?.includes(${JSON.stringify(fixtureTitle)}) &&
    document.querySelector('input[aria-label="当前页码"]:not([disabled])')?.max === "3"
  `, 30_000);

  await runRenderer(window, `
    const next = window.__illuminateSmoke.exact("button", "下一页");
    if (!next || next.disabled) throw new Error("Next-page button is unavailable.");
    next.click();
    return true;
  `);
  await waitForRenderer(window, "page two", `document.querySelector('input[aria-label="当前页码"]')?.value === "2"`);
  await runRenderer(window, `
    const bookmark = document.querySelector('button[title="为当前页添加书签"]');
    const favorite = document.querySelector('button[title="加入收藏"]');
    if (!bookmark || !favorite) throw new Error("Bookmark or favorite control missing.");
    bookmark.click();
    favorite.click();
    return true;
  `);
  await waitForRenderer(window, "bookmark and favorite", `
    document.querySelector('button[aria-pressed="true"]') && document.querySelector('button[title="取消收藏"]')
  `);

  await runRenderer(window, `
    if (!document.querySelector('[role="tab"][data-tab="notes"]')) {
      [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("论文导读与笔记"))?.click();
    }
    return true;
  `);
  await waitForRenderer(window, "paper assistant tabs", `Boolean(document.querySelector('[role="tab"][data-tab="notes"]'))`);
  await runRenderer(window, `
    document.querySelector('[role="tab"][data-tab="notes"]')?.click();
    return true;
  `);
  await waitForRenderer(window, "notes editor", `Boolean(document.querySelector("#paper-notes"))`);
  await runRenderer(window, `
    const notes = document.querySelector("#paper-notes");
    window.__illuminateSmoke.setValue(notes, "SMOKE_NOTES_OK：第二页证据需要复核。");
    return true;
  `);
  await waitForRenderer(window, "edited notes", `!window.__illuminateSmoke.exact("button", "保存笔记")?.disabled`);
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "保存笔记").click(); return true;`);

  await openSettings(window, "first settings open");
  await switchAllPreferenceSelects(window);
  await captureNamedCheckpoint(window, "settings-four-selects-before-cancel");
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "取消").click(); return true;`);
  await waitForRenderer(window, "cancelled settings dialog", `!document.querySelector('dialog[aria-labelledby="settings-title"]')`);
  await assertRendererVisible(window, "main window after settings cancellation");

  await openSettings(window, "settings reopened after cancellation");
  await waitForRenderer(window, "cancelled general preferences restored", `
    window.__illuminateSmoke.field("外观")?.value === "light" &&
    window.__illuminateSmoke.field("读者身份")?.value === "researcher" &&
    window.__illuminateSmoke.field("AI 输出语言")?.value === "zh"
  `);
  await openModelSettings(window);
  await waitForRenderer(window, "cancelled provider restored", `window.__illuminateSmoke.field("服务商")?.value === "deepseek"`);
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "通用").click(); return true;`);
  await waitForRenderer(window, "general settings restored", `Boolean(window.__illuminateSmoke.field("外观"))`);

  await switchAllPreferenceSelects(window);
  await delay(300);
  await changeSettingField(window, "API 根地址", requiredEnvironment("ILLUMINATE_SMOKE_AI_BASE_URL"), "local API base URL");
  await changeSettingField(window, "模型名称", "illuminate-smoke-model", "smoke model");
  await changeSettingField(window, "API Key", requiredEnvironment("ILLUMINATE_SMOKE_API_KEY"), "synthetic API credential");
  await waitForRenderer(window, "local model configuration", `
    window.__illuminateSmoke.field("API 根地址")?.value === ${JSON.stringify(requiredEnvironment("ILLUMINATE_SMOKE_AI_BASE_URL"))} &&
    window.__illuminateSmoke.field("模型名称")?.value === "illuminate-smoke-model" &&
    window.__illuminateSmoke.field("API Key")?.value === ${JSON.stringify(requiredEnvironment("ILLUMINATE_SMOKE_API_KEY"))}
  `);
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "保存设置").click(); return true;`);
  await waitForRenderer(window, "saved settings", `
    !document.querySelector('dialog[aria-labelledby="settings-title"]') && document.documentElement.dataset.theme === "dark"
  `, 20_000);
  await assertRendererVisible(window, "main window after settings save");
  await captureNamedCheckpoint(window, "main-after-settings-save");

  await openSettings(window, "settings reopened after save");
  await waitForRenderer(window, "saved general preferences restored", `
    window.__illuminateSmoke.field("外观")?.value === "dark" &&
    window.__illuminateSmoke.field("读者身份")?.value === "reviewer" &&
    window.__illuminateSmoke.field("AI 输出语言")?.value === "en"
  `);
  await openModelSettings(window);
  await waitForRenderer(window, "saved model preferences restored", `
    window.__illuminateSmoke.field("服务商")?.value === "ollama" &&
    window.__illuminateSmoke.field("API 根地址")?.value === ${JSON.stringify(requiredEnvironment("ILLUMINATE_SMOKE_AI_BASE_URL"))} &&
    window.__illuminateSmoke.field("模型名称")?.value === "illuminate-smoke-model"
  `);
  await assertRendererVisible(window, "settings reopened with saved values");
  await captureNamedCheckpoint(window, "settings-reopened-after-save");
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "取消").click(); return true;`);
  await waitForRenderer(window, "closed verified settings", `!document.querySelector('dialog[aria-labelledby="settings-title"]')`);
  await assertRendererVisible(window, "main window after saved settings verification");

  await runRenderer(window, `
    document.querySelector('[role="tab"][data-tab="overview"]')?.click();
    return true;
  `);
  await waitForRenderer(window, "analysis button", `Boolean(window.__illuminateSmoke.exact("button", "分析论文"))`);
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "分析论文").click(); return true;`);
  await waitForRenderer(window, "analysis result", `document.body.innerText.includes("SMOKE_ANALYSIS_OK")`, 45_000);

  await runRenderer(window, `document.querySelector('[role="tab"][data-tab="chat"]')?.click(); return true;`);
  await waitForRenderer(window, "paper chat", `Boolean(document.querySelector("#assistant-question"))`);
  await runRenderer(window, `
    window.__illuminateSmoke.setValue(document.querySelector("#assistant-question"), "第二页提供了什么证据？");
    return true;
  `);
  await waitForRenderer(window, "enabled send button", `!window.__illuminateSmoke.exact("button", "发送")?.disabled`);
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "发送").click(); return true;`);
  await waitForRenderer(window, "paper answer", `document.body.innerText.includes("SMOKE_QA_OK")`, 45_000);

  const state = await window.webContents.executeJavaScript(`(async () => {
    const library = await window.illuminate.library.load();
    const paper = library.papers[0];
    const credentialMatches = await window.illuminate.credentials.read("ollama") === ${JSON.stringify(syntheticAPIKey)};
    const highlightCount = await window.illuminate.pdf.addHighlights(paper.id, [{
      pageIndex: 0,
      rects: [{ left: 50, bottom: 680, right: 260, top: 700 }],
      color: "yellow",
      text: "Smoke highlight",
    }]);
    const exported = await window.illuminate.pdf.export(paper.id);
    const removedHighlights = await window.illuminate.pdf.removeHighlights(paper.id);
    return {
      paperCount: library.papers.length,
      title: paper.title,
      pageCount: paper.pageCount,
      lastPage: paper.lastPage,
      favorite: paper.isFavorite,
      bookmarks: paper.bookmarks,
      notes: paper.notes,
      summary: paper.analysis?.summary,
      messageCount: paper.messages.length,
      lastMessage: paper.messages.at(-1)?.content,
      provider: library.preferences.provider,
      appearance: library.preferences.appearance,
      outputLanguage: library.preferences.outputLanguage,
      model: library.preferences.configurations.ollama?.model,
      baseURL: library.preferences.configurations.ollama?.baseURL,
      credentialMatches,
      highlightCount,
      exported,
      removedHighlights,
    };
  })()`, true);
  assertStoredState(state);
  assert.equal(state.highlightCount, 1);
  assert.equal(state.exported, true);
  assert.equal(state.removedHighlights, 1);
  return state;
}

async function openSettings(window, label) {
  await runRenderer(window, `
    const settings = document.querySelector('button[title^="设置"]');
    if (!settings) throw new Error("Settings button missing.");
    settings.click();
    return true;
  `);
  await waitForRenderer(window, label, `Boolean(document.querySelector('dialog[aria-labelledby="settings-title"]'))`);
  await assertRendererVisible(window, label);
}

async function openModelSettings(window) {
  await runRenderer(window, `window.__illuminateSmoke.exact("button", "AI 模型").click(); return true;`);
  await waitForRenderer(window, "model settings", `Boolean(window.__illuminateSmoke.field("服务商"))`);
  await assertRendererVisible(window, "model settings");
}

async function switchAllPreferenceSelects(window) {
  await changeSettingField(window, "外观", "dark", "dark appearance draft");
  await changeSettingField(window, "读者身份", "reviewer", "reviewer identity draft");
  await changeSettingField(window, "AI 输出语言", "en", "English output draft");
  await openModelSettings(window);
  await changeSettingField(window, "服务商", "ollama", "Ollama provider draft");
}

async function changeSettingField(window, label, value, description) {
  await runRenderer(window, `
    window.__illuminateSmoke.setValue(window.__illuminateSmoke.field(${JSON.stringify(label)}), ${JSON.stringify(value)});
    return true;
  `);
  await waitForRenderer(window, description, `window.__illuminateSmoke.field(${JSON.stringify(label)})?.value === ${JSON.stringify(value)}`);
  await assertRendererVisible(window, description);
}

async function captureNamedCheckpoint(window, suffix) {
  return captureCheckpoint(window, join(
    requiredEnvironment("ILLUMINATE_SMOKE_EVIDENCE"),
    `electron-smoke-${requiredEnvironment("ILLUMINATE_SMOKE_RUN_ID")}-${suffix}.png`,
  ));
}

async function verifyRestart(window) {
  await waitForRenderer(window, "restored PDF", `
    document.querySelector(".paper-row")?.textContent?.includes(${JSON.stringify(fixtureTitle)}) &&
    document.querySelector('input[aria-label="当前页码"]:not([disabled])')?.value === "2"
  `, 30_000);
  await waitForRenderer(window, "restored favorite and bookmark", `
    document.querySelector('button[title="取消收藏"]') && document.querySelector('button[aria-pressed="true"]')
  `);
  await runRenderer(window, `
    if (!document.querySelector('[role="tab"][data-tab="notes"]')) {
      [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("论文导读与笔记"))?.click();
    }
    return true;
  `);
  await waitForRenderer(window, "paper assistant tabs on restart", `Boolean(document.querySelector('[role="tab"][data-tab="notes"]'))`);
  await runRenderer(window, `document.querySelector('[role="tab"][data-tab="notes"]')?.click(); return true;`);
  await waitForRenderer(window, "restored notes", `document.querySelector("#paper-notes")?.value.includes("SMOKE_NOTES_OK")`);
  await runRenderer(window, `document.querySelector('[role="tab"][data-tab="overview"]')?.click(); return true;`);
  await waitForRenderer(window, "restored analysis", `document.body.innerText.includes("SMOKE_ANALYSIS_OK")`);
  await runRenderer(window, `document.querySelector('[role="tab"][data-tab="chat"]')?.click(); return true;`);
  await waitForRenderer(window, "restored answer", `document.body.innerText.includes("SMOKE_QA_OK")`);

  const state = await window.webContents.executeJavaScript(`(async () => {
    const library = await window.illuminate.library.load();
    const paper = library.papers[0];
    return {
      paperCount: library.papers.length,
      title: paper.title,
      pageCount: paper.pageCount,
      lastPage: paper.lastPage,
      favorite: paper.isFavorite,
      bookmarks: paper.bookmarks,
      notes: paper.notes,
      summary: paper.analysis?.summary,
      messageCount: paper.messages.length,
      lastMessage: paper.messages.at(-1)?.content,
      provider: library.preferences.provider,
      appearance: library.preferences.appearance,
      outputLanguage: library.preferences.outputLanguage,
      model: library.preferences.configurations.ollama?.model,
      baseURL: library.preferences.configurations.ollama?.baseURL,
      credentialMatches: await window.illuminate.credentials.read("ollama") === ${JSON.stringify(syntheticAPIKey)},
    };
  })()`, true);
  assertStoredState(state);
  return state;
}

function assertStoredState(state) {
  assert.equal(state.paperCount, 1);
  assert.equal(state.title, fixtureTitle);
  assert.equal(state.pageCount, 3);
  assert.equal(state.lastPage, 1);
  assert.equal(state.favorite, true);
  assert.deepEqual(state.bookmarks, [1]);
  assert.match(state.notes, /SMOKE_NOTES_OK/);
  assert.match(state.summary, /SMOKE_ANALYSIS_OK/);
  assert.equal(state.messageCount, 2);
  assert.match(state.lastMessage, /SMOKE_QA_OK/);
  assert.equal(state.provider, "ollama");
  assert.equal(state.appearance, "dark");
  assert.equal(state.outputLanguage, "en");
  assert.equal(state.model, "illuminate-smoke-model");
  assert.equal(state.baseURL, requiredEnvironment("ILLUMINATE_SMOKE_AI_BASE_URL"));
  assert.equal(state.credentialMatches, true);
}

async function runRenderer(window, body) {
  try {
    return await window.webContents.executeJavaScript(`(() => { ${body} })()`, true);
  } catch (error) {
    const preview = body.replace(/\s+/g, " ").trim().slice(0, 180);
    throw new Error(`Renderer action failed (${preview}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function waitForRenderer(window, label, expression, timeout = 15_000) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeout) {
    if (window.isDestroyed() || window.webContents.isDestroyed()) {
      throw new Error(`Renderer was destroyed while waiting for ${label}.`);
    }
    try {
      if (await window.webContents.executeJavaScript(`Boolean(${expression})`, true)) return;
    } catch (error) {
      lastError = error;
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${label}.${lastError ? ` ${String(lastError)}` : ""}`);
}

async function recordChildFailure(error) {
  const runRoot = process.env.ILLUMINATE_SMOKE_ROOT;
  const phase = process.env.ILLUMINATE_SMOKE_PHASE ?? "unknown";
  const details = error instanceof Error ? `${error.stack ?? error.message}\n` : `${String(error)}\n`;
  if (runRoot) {
    try {
      mkdirSync(runRoot, { recursive: true });
      await writeFile(join(runRoot, `phase-${phase}-error.txt`), details);
    } catch {
      // The parent process still receives the failure through the exit code.
    }
  }
  try {
    const evidenceRoot = process.env.ILLUMINATE_SMOKE_EVIDENCE;
    const runID = process.env.ILLUMINATE_SMOKE_RUN_ID;
    if (activeSmokeWindow && !activeSmokeWindow.isDestroyed() && evidenceRoot && runID) {
      const failureScreenshot = join(evidenceRoot, `electron-smoke-${runID}-${phase}-failure.png`);
      const captured = await captureCheckpoint(activeSmokeWindow, failureScreenshot);
      recordRendererDiagnostic("failure-screenshot", { destination: failureScreenshot, captured });
    }
  } catch (screenshotError) {
    recordRendererDiagnostic("failure-screenshot-error", {
      error: screenshotError instanceof Error ? screenshotError.stack ?? screenshotError.message : String(screenshotError),
    });
  }
  flushRendererDiagnostics();
  process.stderr.write(details);
}

function requiredEnvironment(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}.`);
  return value;
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}
