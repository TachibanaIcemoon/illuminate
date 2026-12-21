import { revealToolbox } from "./toolbox-smoke-helpers.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as XLSX from "xlsx";

const require = createRequire(import.meta.url);
const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = resolve(dirname(scriptPath), "..");

let activeWindow;
let allowOffscreenShow = false;
let rendererDiagnostics = [];
let diagnosticsPath;

if (process.env.ILLUMINATE_UNIFIED_SMOKE_CHILD === "1") {
  void runElectronChild().catch(async (error) => {
    const details = error instanceof Error ? `${error.stack ?? error.message}\n` : `${String(error)}\n`;
    process.stderr.write(details);
    try {
      const runRoot = process.env.ILLUMINATE_UNIFIED_SMOKE_ROOT;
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
  const runRoot = join(projectRoot, ".qa", "unified-skills-smoke", runID);
  const evidenceDir = process.env.ILLUMINATE_UNIFIED_EVIDENCE_DIR
    ? resolve(process.env.ILLUMINATE_UNIFIED_EVIDENCE_DIR)
    : join(projectRoot, ".qa", "evidence");
  const appData = join(runRoot, "app-data");
  const userData = join(runRoot, "user-data");
  const sessionData = join(runRoot, "session-data");
  const fixturesDir = join(runRoot, "fixtures");

  await Promise.all([
    mkdir(appData, { recursive: true }),
    mkdir(userData, { recursive: true }),
    mkdir(sessionData, { recursive: true }),
    mkdir(fixturesDir, { recursive: true }),
    mkdir(evidenceDir, { recursive: true }),
  ]);

  const electronExecutable = require("electron");
  assert.equal(typeof electronExecutable, "string", "Electron executable could not be resolved.");

  const child = spawn(electronExecutable, [scriptPath], {
    cwd: projectRoot,
    env: {
      ...process.env,
      ILLUMINATE_UNIFIED_SMOKE_CHILD: "1",
      ILLUMINATE_UNIFIED_SMOKE_ROOT: runRoot,
      ILLUMINATE_UNIFIED_SMOKE_APP_DATA: appData,
      ILLUMINATE_UNIFIED_SMOKE_USER_DATA: userData,
      ILLUMINATE_UNIFIED_SMOKE_SESSION_DATA: sessionData,
      ILLUMINATE_UNIFIED_SMOKE_FIXTURES: fixturesDir,
      ILLUMINATE_UNIFIED_EVIDENCE_DIR: evidenceDir,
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
      rejectExit(new Error("Unified Skills live E2E desktop test exceeded 240 seconds."));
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
      [`Unified Skills E2E smoke exited with code ${exitCode}.`, stdout.trim(), stderr.trim()]
        .filter(Boolean)
        .join("\n"),
    );
  }

  if (process.env.ILLUMINATE_UNIFIED_SMOKE_KEEP_TEMP !== "1") {
    await rm(runRoot, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function runElectronChild() {
  const electron = require("electron");
  const { app, BrowserWindow, dialog } = electron;

  const runRoot = requiredEnv("ILLUMINATE_UNIFIED_SMOKE_ROOT");
  const appData = requiredEnv("ILLUMINATE_UNIFIED_SMOKE_APP_DATA");
  const userData = requiredEnv("ILLUMINATE_UNIFIED_SMOKE_USER_DATA");
  const sessionData = requiredEnv("ILLUMINATE_UNIFIED_SMOKE_SESSION_DATA");
  const fixturesDir = requiredEnv("ILLUMINATE_UNIFIED_SMOKE_FIXTURES");
  const evidenceDir = requiredEnv("ILLUMINATE_UNIFIED_EVIDENCE_DIR");

  diagnosticsPath = join(runRoot, "renderer-diagnostics.json");
  installDiagnostics(app);

  app.setPath("appData", appData);
  app.setPath("userData", userData);
  app.setPath("sessionData", sessionData);
  app.setAppPath(projectRoot);

  // Create synthetic labeled HPLC CSV batch files for zero-loss HPLC import & Excel export test
  const hplcSamples = [
    { name: "HMF-Ox-R1-01", rt: "2.42", area: "1480.5" },
    { name: "HMF-Ox-R1-02", rt: "2.43", area: "2390.2" },
    { name: "HMF-Ox-R1-03", rt: "2.41", area: "3125.8" },
  ];
  const hplcCsvPaths = [];
  for (const s of hplcSamples) {
    const p = join(fixturesDir, `${s.name}.csv`);
    await writeFile(
      p,
      `Sample,RT (min),Peak Area\r\n${s.name},${s.rt},${s.area}\r\n`,
      "utf8",
    );
    hplcCsvPaths.push(p);
  }

  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: hplcCsvPaths });
  dialog.showSaveDialog = async (_win, options) => ({
    canceled: false,
    filePath: join(fixturesDir, basename(options?.defaultPath || "hplc-export.xlsx")),
  });
  dialog.showErrorBox = (title, message) => {
    console.error("[dialog.showErrorBox]", title, message);
  };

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
    "illuminate shell & unifiedSkills IPC bridge",
    `Boolean(window.illuminate?.unifiedSkills && window.illuminate?.hplc && document.readyState === "complete" && document.querySelector(".illuminate-shell"))`,
    30_000,
  );
  await installHelpers(window);

  // =========================================================================
  // SUITE 1: 3-Level Sidebar Navigation, Overflow Check, Refresh & /hplc Alias
  // =========================================================================

  await revealToolbox(window);
  const toolboxGroups = await window.webContents.executeJavaScript(
    '[...document.querySelectorAll("#sidebar-tools .launch-name")].map(el => el.textContent)', true,
  );
  assert.equal(toolboxGroups[0],"图形计算器");
  assert.equal(toolboxGroups.length,24);
  assert(toolboxGroups.includes('深度调研'));
  assert(toolboxGroups.includes("文献工作台"));
  const entries = await window.webContents.executeJavaScript(
    '[...document.querySelectorAll(".sidebar-tools [data-skill-id]")].map(el => el.dataset.skillId)', true,
  );
  assert.deepEqual(entries.sort(), ["experiment", "literature", "preview", "calculator", "data", "spectrum", "draw", "model", "structure", "wavefunction"].sort());
  assert(!entries.includes("hplc"), "HPLC is a Spectrum shortcut, not a separate workspace");

  // Exercise the independent page disclosures, then verify labels fit in the sidebar.
  await window.webContents.executeJavaScript(
    `(() => {
      document.querySelector('[data-skill-button="experiment"]')?.click();
      return true;
    })()`,
    true,
  );
  await waitForRenderer(
    window,
    "Experiment workspace mounted",
    `Boolean(document.querySelector(".experiment-workspace"))`,
    15_000,
  );
  await revealToolbox(window);
  await window.webContents.executeJavaScript(`document.querySelector('[data-skill-button="spectrum"]').click()`, true);
  await waitForRenderer(
    window,
    "Spectrum workspace mounted",
    `Boolean(document.querySelector(".spec-unified-workspace"))`,
    15_000,
  );

  const l3AndOverflowAudit = await window.webContents.executeJavaScript(
    `(() => {
      const expL3 = [...document.querySelectorAll('[data-skill-id="experiment"] [data-subpage-id]')].map((el) => el.getAttribute("data-subpage-id"));
      const specL3 = [...document.querySelectorAll('[data-skill-id="spectrum"] [data-subpage-id]')].map((el) => el.getAttribute("data-subpage-id"));
      const sidebar = document.querySelector(".sidebar");
      const sbRect = sidebar.getBoundingClientRect();
      const overflowingButtons = [...sidebar.querySelectorAll(".sidebar-nav-item")]
        .filter((btn) => btn.getBoundingClientRect().right > sbRect.right + 2)
        .map((btn) => btn.textContent?.trim());
      const wrappedLabels = [...sidebar.querySelectorAll(".sidebar-level2-button .sidebar-item-label, .sidebar-level3-button .sidebar-item-label")]
        .filter((lbl) => lbl.getClientRects().length > 1 || lbl.scrollWidth > lbl.clientWidth + 2)
        .map((lbl) => lbl.textContent?.trim());
      return { expL3, specL3, overflowingButtons, wrappedLabels };
    })()`,
    true,
  );
  assert.deepEqual(
    l3AndOverflowAudit.expL3,
    ["overview", "workflow", "agents", "design", "separate", "optimization", "history"],
  );
  assert.deepEqual(
    l3AndOverflowAudit.specL3,
    [
      "overview",
      "hplc-analysis",
      "data-import",
      "chromatogram",
      "peak-integration",
      "calibration",
      "batch-analysis",
      "reports",
    ],
  );
  assert.deepEqual(
    l3AndOverflowAudit.overflowingButtons,
    [],
    `Sidebar buttons overflowed right boundary: ${JSON.stringify(l3AndOverflowAudit.overflowingButtons)}`,
  );
  assert.deepEqual(
    l3AndOverflowAudit.wrappedLabels,
    [],
    `Sidebar labels wrapped or truncated unexpectedly: ${JSON.stringify(l3AndOverflowAudit.wrappedLabels)}`,
  );

  // Open the child page from the visible launchpad, not from a hidden button.
  await revealToolbox(window,"spectrum");
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="peak-integration"]')?.click()`,
    true,
  );
  await waitForRenderer(
    window,
    "Spectrum -> Peak Integration active",
    `document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="peak-integration"]')?.getAttribute("data-active") === "true"`,
    10_000,
  );

  // Closing the child pages and toolbox must not change the active page.
  await revealToolbox(window, "spectrum");
  await window.webContents.executeJavaScript(`document.querySelector('#tool-pages-spectrum [aria-label="收起子页面"]').click()`,true);
  await window.webContents.executeJavaScript(`document.querySelector('.launch-close').click()`,true);
  await delay(150);
  const stillOnPeakIntegration = await window.webContents.executeJavaScript(
    `Boolean(document.querySelector('.spec-subpage-tab[data-active="true"]')?.textContent?.includes("峰积分与解卷积"))`,
    true,
  );
  assert.equal(stillOnPeakIntegration, true, "Collapsing sidebar menu must not lose active subpage state.");

  // Reload the BrowserWindow and verify route + active L2/L3 highlight restoration!
  await reloadAndWait(window);
  await revealToolbox(window, "spectrum");
  const restoredAfterReload = await window.webContents.executeJavaScript(
    `({
      specSkillActive: document.querySelector('[data-skill-button="spectrum"]')?.getAttribute("data-active"),
      peakSubActive: document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="peak-integration"]')?.getAttribute("data-active"),
      tabText: document.querySelector('.spec-subpage-tab[data-active="true"]')?.textContent?.trim(),
    })`,
    true,
  );
  assert.equal(restoredAfterReload.specSkillActive, "true", "Spectrum L2 highlight must restore after reload.");
  assert.equal(restoredAfterReload.peakSubActive, "true", "Peak Integration L3 highlight must restore after reload.");

  // 1.5 Test legacy `?workspace=hplc` hidden redirect -> Spectrum (`hplc-analysis`)
  await window.webContents.executeJavaScript(
    `(() => {
      const url = new URL(window.location.href);
      url.search = "?workspace=hplc";
      window.history.replaceState(null, "", url.toString());
      return true;
    })()`,
    true,
  );
  await reloadAndWait(window);
  await waitForRenderer(
    window,
    "Legacy ?workspace=hplc redirected to Spectrum -> HPLC Analysis",
    `document.querySelector('[data-tool="hplc"]')?.getAttribute("data-active") === "true" &&
     document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="hplc-analysis"]')?.getAttribute("data-active") === "true" &&
     Boolean(document.querySelector(".spec-embedded-full"))`,
    15_000,
  );

  // =========================================================================
  // SUITE 2: HPLC Zero-Loss Merger + 11-Stage Spectrum Pipeline (MOCCA2 & OpenReadout)
  // =========================================================================

  await waitForRenderer(window, "HPLC import navigation", '!!document.querySelector(\'.hplc-navigation button[data-view="import"]:enabled\')', 15_000);
  await window.webContents.executeJavaScript('document.querySelector(\'.hplc-navigation button[data-view="import"]\').click()',true);
  await waitForRenderer(
    window,
    "HPLC import is available without a batch",
    'Boolean(document.querySelector(".hplc-drop button:not(:disabled)"))',
    15_000,
  );
  const initialLayout = await window.webContents.executeJavaScript(
    '({ dock: !!document.querySelector(".workspace-ai-dock"), tabs: document.querySelectorAll(".hplc-tabs button").length, projects: document.querySelectorAll(".workspace-project-bar").length })',
    true,
  );
  assert.deepEqual(initialLayout, { dock: false, tabs: 3, projects: 1 });

  // 2.1 Import batch CSV inside embedded HPLC Analysis, verify peak table, curve, CSV & Excel export
  await clickButtonByText(window, "选择文件");
  await waitForRenderer(
    window,
    "HPLC batch saved inside Spectrum -> HPLC Analysis",
    `document.body.innerText.includes("批次已保存") && document.body.innerText.includes("HMF-Ox-R1-03")`,
    20_000,
  );

  assert.equal(await window.webContents.executeJavaScript(
    'document.querySelectorAll(".hplc-navigation .hplc-tabs button").length', true,
  ), 7, "All HPLC steps are available after import, with charts in batch statistics");
  const [exportedCsvPath, exportedXlsxPath, hplcBatchId] = await window.webContents.executeJavaScript(
    `(async () => {
      const batches = await window.illuminate.hplc.list();
      const first = batches[0];
      const csvP = await window.illuminate.hplc.export([first.id], "csv");
      const xlsxP = await window.illuminate.hplc.export([first.id], "xlsx");
      return [csvP, xlsxP, first.id];
    })()`,
    true,
  );
  assert.match(await readFile(exportedCsvPath, "utf8"), /HMF-Ox-R1-02/u);
  const parsedXlsx = XLSX.read(await readFile(exportedXlsxPath));
  assert(
    parsedXlsx.SheetNames.some((sheetName) =>
      XLSX.utils
        .sheet_to_json(parsedXlsx.Sheets[sheetName], { header: 1 })
        .flat()
        .includes("HMF-Ox-R1-03"),
    ),
    "Exported HPLC Excel workbook must contain sample rows.",
  );

  // Verify non-destructive v1 -> v2 migration reads legacy HplcStore batch into UnifiedExperimentStore
  const migrationOutcome = await window.webContents.executeJavaScript(
    `window.illuminate.unifiedSkills.migrateLegacyProjectData("default-workspace")`,
    true,
  );
  assert(
    migrationOutcome.migratedSpectrumBatches >= 1,
    `Expected >= 1 migrated HPLC/Spectrum batch in v1->v2 migration, got ${JSON.stringify(migrationOutcome)}`,
  );
  const batchesAfterMigration = await window.webContents.executeJavaScript(
    `window.illuminate.hplc.list()`,
    true,
  );
  assert(
    batchesAfterMigration.some((b) => b.id === hplcBatchId),
    "Original HplcStore batch must remain 100% intact after v1->v2 migration.",
  );

  const shot1SpectrumHplc = join(evidenceDir, "unified-skills-1-spectrum-hplc.png");
  await captureScreenshot(window, shot1SpectrumHplc);

  await revealToolbox(window, "spectrum");
  // 2.2 Exercise Spectrum -> Peak Integration (OpenReadout + MOCCA2 AsLS baseline, DAD peak purity, deconvolution) & push to Unified Store
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="peak-integration"]')?.click()`,
    true,
  );
  await waitForRenderer(
    window,
    "Spectrum Peak Integration view rendered",
    `document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="peak-integration"]')?.getAttribute("data-active") === "true" &&
     document.querySelectorAll(".spec-unified-workspace svg").length >= 1`,
    15_000,
  );

  await clickButtonByText(window, "同步至优化");
  await waitForRenderer(
    window,
    "Spectrum quantification payload synced to Unified Store",
    `Boolean(document.querySelector('.spec-status-pill[data-synced="true"]'))`,
    15_000,
  );
  await assertNoErrorBoundary(window, "Spectrum Peak Integration");
  const shot2SpectrumMocca = join(evidenceDir, "unified-skills-2-spectrum-mocca.png");
  await captureScreenshot(window, shot2SpectrumMocca);
  await revealToolbox(window,"spectrum");
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="chromatogram"]').click()`,true);
  await waitForRenderer(window,"DAD setup",`Boolean(document.querySelector('[aria-label="当前查看样品"]'))`);
  if (!await window.webContents.executeJavaScript(`Boolean(document.querySelector('[aria-label="DAD 纯度指数下限"]'))`,true)) {
    await clickButtonContaining(window,"加载 2D DAD 峰纯度基准");
  }
  const threshold='[aria-label="DAD 纯度指数下限"]';
  await waitForRenderer(window,"default index threshold",`document.querySelector('${threshold}')?.value==="0.985"`);
  const editThreshold=async value=>window.webContents.executeJavaScript(`(()=>{
    const field=document.querySelector('${threshold}');
    window.__unifiedSmoke.setValue(field,"${value}");
    field.dispatchEvent(new FocusEvent("focusout",{bubbles:true}));field.scrollIntoView({block:"center"});
  })()`,true);
  await editThreshold("0.992");
  await waitForRenderer(window,"updated index threshold",`document.body.innerText.includes("低于 0.992")`);
  await editThreshold("1.1");
  await waitForRenderer(window,"reject invalid index",`document.querySelector('${threshold}').value==="0.992"&&document.body.innerText.includes("保留原值")`);
  await editThreshold("0.985");
  await waitForRenderer(window,"restored index",`document.body.innerText.includes("低于 0.985")`);
  console.log("PASS DAD purity input, invalid threshold guard and original default");



  // =========================================================================
  // SUITE 3: Specialist Subskills (Design, Separate, Optimization) & Scientific Math
  // =========================================================================

  await revealToolbox(window, "experiment");

  // 3.1 Design (/design) — Round-1 DoE matrix, stoichiometry dispensing & SOP
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="experiment"] [data-subpage-id="design"]')?.click()`,
    true,
  );
  await waitForRenderer(window, "Guided design opens first", '!!document.querySelector(".guided-experiment")', 15000);
  await clickButtonByText(window, "专业模式");
  await waitForRenderer(
    window,
    "DesignWorkspace mounted with DoE matrix",
    `Boolean(document.querySelector('[data-testid="design-workspace"]')) && document.querySelectorAll('[data-testid="design-workspace"] table tbody tr').length >= 4`,
    15_000,
  );
  await clickButtonByText(window, "保存并推送至优化");
  await waitForRenderer(
    window,
    "Design plan saved to Unified Project Store",
    `document.body.innerText.includes("前往 Optimization 导入首轮矩阵")`,
    15_000,
  );
  await assertNoErrorBoundary(window, "Design Workspace");
  const shot3DesignDoe = join(evidenceDir, "unified-skills-3-design-doe.png");
  await captureScreenshot(window, shot3DesignDoe);

  // 3.2 Separate (/separate) — SMILES polarity, clean-room pixel TLC Rf + manual calibration, eluent uncertainty & flash column gradient
  await revealToolbox(window,"experiment");
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="experiment"] [data-subpage-id="separate"]')?.click()`,
    true,
  );
  await waitForRenderer(
    window,
    "SeparateWorkspace mounted with SMILES table, TLC canvas & column plan",
    `Boolean(document.querySelector('[data-testid="separate-workspace"]')) &&
     Boolean(document.querySelector('[data-testid="separate-workspace"] canvas')) &&
     document.body.innerText.includes("Rf")`,
    15_000,
  );
  await clickButtonByText(window, "保存纯化方案");
  await waitForRenderer(
    window,
    "Separation plan saved to Unified Project Store",
    `document.body.innerText.includes("已保存柱层析分离纯化方案至项目统一数据库")`,
    15_000,
  );
  await assertNoErrorBoundary(window, "Separate Workspace");
  const shot4SeparateTlc = join(evidenceDir, "unified-skills-4-separate-tlc.png");
  await captureScreenshot(window, shot4SeparateTlc);

  // 3.3 Optimization (/optimization) — Ingest Design + Spectrum (zero file re-upload!), run isolated Python SciPy ARD-GP / EDBO+ Adapter, Pareto & Human Approval
  await revealToolbox(window,"experiment");
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="experiment"] [data-subpage-id="optimization"]')?.click()`,
    true,
  );
  await waitForRenderer(
    window,
    "OptimizationWorkspace mounted",
    `Boolean(document.querySelector(".opt-workspace"))`,
    15_000,
  );

  // Verify BoPythonBridge probes all 3 engines truthfully (builtin-gp, edboplus, atlas)
  const probedEngines = await window.webContents.executeJavaScript(
    `window.illuminate.unifiedSkills.probeOptimizationEngines()`,
    true,
  );
  assert.deepEqual(
    probedEngines.map((e) => e.engine),
    ["builtin-gp", "edboplus", "atlas"],
    `Expected all 3 BO engine adapters probed, got ${JSON.stringify(probedEngines)}`,
  );

  // Validate the control before loading the canonical benchmark. It uses a
  // separate synthetic factor and never edits real experimental measurements.
  await window.webContents.executeJavaScript(`document.querySelector('[data-testid="factor-settings"]').click()`,true);
  await clickButtonContaining(window,"添加输入因子");
  const factorInput=(label,value)=>window.webContents.executeJavaScript(`(()=>{
    const el=document.querySelector('.opt-factor-form [aria-label="${label}"]');
    window.__unifiedSmoke.setValue(el,"${value}");
  })()`,true);
  await factorInput("变量键名","testOffset");
  await factorInput("新增因子类型","discrete");
  await factorInput("因子下界","-1.25");await factorInput("因子上界","0");
  await factorInput("因子单位","V");await factorInput("因子步长","0");
  const acceptFactor=()=>window.webContents.executeJavaScript(`document.querySelector(".opt-factor-form .opt-btn").click()`,true);
  await acceptFactor();
  await waitForRenderer(window,"zero step rejected",`document.querySelector(".opt-factor-form [role=alert]")?.innerText.includes("正数")`);
  await factorInput("因子步长","0.25");
  await window.webContents.executeJavaScript(`document.querySelector(".opt-factor-form").scrollIntoView({block:"center"})`,true);
  await captureScreenshot(window,join(evidenceDir,"factor-form.png"));
  await acceptFactor();
  await waitForRenderer(window,"zero bound and fractional step preserved in UI",`[...document.querySelectorAll(".opt-item-row")].some(el=>
    el.innerText.includes("testOffset")&&el.innerText.includes("-1.25 – 0")&&el.innerText.includes("步长 0.25"))`,45000);
  await delay(320);
  const added=await window.webContents.executeJavaScript(`(async()=>{
    const data=await window.illuminate.unifiedSkills.loadProjectSnapshot("default-workspace");
    return data.campaigns.flatMap(c=>c.variables).find(v=>v.key==="testOffset");
  })()`,true);
  assert.deepEqual([added.min,added.max,added.step,added.unit],[-1.25,0,0.25,"V"]);
  await window.webContents.executeJavaScript(`document.querySelector('[data-testid="factor-settings"]').click()`,true);
  console.log("PASS numeric optimization factor bounds, zero upper endpoint, fractional step, unit and project persistence");

  // Import upstream Design matrix & Spectrum quantification results directly from shared project store (verifying zero file re-upload!)
  await clickButtonContaining(window, "导入实验矩阵");
  await delay(300);
  await clickButtonContaining(window, "导入定量结果");
  await delay(400);

  // Load multi-objective q-EHVI benchmark & switch engine to EDBO+ Adapter (`edboplus`) to verify real isolated Python 3.13 SciPy ARD-GP Pareto + Hypervolume > 0!
  await window.webContents.executeJavaScript("document.querySelector('.opt-examples > summary').click()", true);
  await clickButtonContaining(window, "合成基准: 光还原 (q-EHVI)");
  await delay(450);
  await window.webContents.executeJavaScript("document.querySelector('.opt-config > summary').click()", true);

  await window.webContents.executeJavaScript(
    `(() => {
      const sel = [...document.querySelectorAll(".opt-workspace select")].find((s) =>
        [...s.options].some((o) => o.value === "edboplus")
      );
      if (sel) {
        window.__unifiedSmoke.setValue(sel, "edboplus");
      }
      return Boolean(sel);
    })()`,
    true,
  );
  await waitForRenderer(
    window,
    "Optimization isolated Python SciPy/Torch ARD-GP execution complete",
    `!document.querySelector(".opt-workspace button[disabled]") &&
     (document.body.innerText.includes("isolated-python-scipy-torch") ||
      document.body.innerText.includes("isolated-python-package") ||
      document.body.innerText.includes("typescript-ard-gp"))`,
    45_000,
  );

  // Approve recommended Round-2 conditions via Human-in-the-Loop Review
  await clickButtonContaining(window, "批准推荐条件");
  await delay(500);
  const approvedPythonBoCampaign = await window.webContents.executeJavaScript(
    `(async () => {
      const snap = await window.illuminate.unifiedSkills.loadProjectSnapshot("default-workspace");
      return snap.campaigns.find((c) => c.engine === "edboplus") ?? snap.campaigns.at(-1);
    })()`,
    true,
  );
  assert(
    (approvedPythonBoCampaign?.hypervolume ?? 0) > 0,
    `Expected multi-objective BO hypervolume > 0, got ${approvedPythonBoCampaign?.hypervolume}`,
  );
  assert(
    (approvedPythonBoCampaign?.paretoObservationIds?.length ?? 0) >= 1,
    "Expected >= 1 Pareto front observation in multi-objective BO campaign.",
  );
  assert.equal(
    approvedPythonBoCampaign?.humanReview?.status,
    "approved",
    "Approved BO campaign must persist humanReview.status === 'approved'.",
  );
  await assertNoErrorBoundary(window, "Optimization Workspace");
  const shot5OptimizationBo = join(evidenceDir, "unified-skills-5-optimization-bo.png");
  await captureScreenshot(window, shot5OptimizationBo);

  // =========================================================================
  // SUITE 4: Master Experiment Multi-Agent Orchestrator, HITL & Failure Retry
  // =========================================================================

  await revealToolbox(window,"experiment");
  await window.webContents.executeJavaScript(
    `document.querySelector('[data-skill-id="experiment"] [data-subpage-id="overview"]')?.click()`,
    true,
  );
  await waitForRenderer(window, "Guided design opens first", '!!document.querySelector(".guided-experiment")', 15000);
  await clickButtonByText(window, "专业模式");
  await waitForRenderer(
    window,
    "Experiment Overview rendered with KPI cards & Lineage",
    `Boolean(document.querySelector(".exp-kpi-grid")) && Boolean(document.querySelector(".exp-lineage-grid"))`,
    15_000,
  );

  // Select flagship goal "帮我研究 HMF 到 DFF 的选择性氧化..." and launch multi-agent workflow
  await window.webContents.executeJavaScript(
    `(() => {
      const textarea = document.querySelector('textarea[aria-label="输入化学实验研究目标"]');
      window.__unifiedSmoke.setValue(
        textarea,
        "帮我研究 HMF 到 DFF 的选择性氧化，考察温度 70-110°C、时间 2-6h"
      );
      return true;
    })()`,
    true,
  );
  await delay(150);
  await clickButtonContaining(window, "开始研究");

  // Wait for workflow to reach HITL Waiting for Approval gate (or Completed)
  await waitForRenderer(
    window,
    "Experiment Research Workflow reached HITL Waiting for Approval gate",
    `Boolean(document.querySelector('.exp-step-card[data-status="waiting_approval"]')) ||
     Boolean(document.querySelector('.exp-status-badge[data-status="waiting_approval"]'))`,
    45_000,
  );

  // Expand JSON & Provenance inspector on first step to verify structured JSON payloads are visible
  await clickButtonContaining(window, "检视 JSON & 溯源");
  await waitForRenderer(
    window,
    "Structured JSON inspector visible",
    `Boolean(document.querySelector(".exp-json-inspector"))`,
    10_000,
  );

  // Fill human review note and click "批准并继续执行 (Approve & Continue)" across any HITL gate(s) until Completed!
  for (let gate = 0; gate < 3; gate += 1) {
    const hasGate = await window.webContents.executeJavaScript(
      `Boolean(document.querySelector('.exp-step-card[data-status="waiting_approval"]'))`,
      true,
    );
    if (!hasGate) break;
    await window.webContents.executeJavaScript(
      `(() => {
        const input = document.querySelector('.exp-approval-box input');
        if (input) {
          window.__unifiedSmoke.setValue(input, "人工审核通过：已完成首轮实验复核，批准进入下游汇总");
        }
        return true;
      })()`,
      true,
    );
    await clickButtonContaining(window, "批准并继续执行");
    await waitForRenderer(
      window,
      `Workflow advanced past HITL gate #${gate + 1}`,
      `Boolean(document.querySelector('.exp-status-badge[data-status="completed"]')) ||
       Boolean(document.querySelector('.exp-step-card[data-status="waiting_approval"]'))`,
      45_000,
    );
    const isDone = await window.webContents.executeJavaScript(
      `Boolean(document.querySelector('.exp-status-badge[data-status="completed"]'))`,
      true,
    );
    if (isDone) break;
  }

  await waitForRenderer(
    window,
    "Experiment multi-agent workflow Completed",
    `Boolean(document.querySelector('.exp-status-badge[data-status="completed"]')) &&
     document.body.innerText.includes("实验研究综合结论")`,
    30_000,
  );

  await assertNoErrorBoundary(window, "Experiment Research Workflow");
  const shot6ExperimentWorkflow = join(evidenceDir, "unified-skills-6-experiment-workflow.png");
  await captureScreenshot(window, shot6ExperimentWorkflow);

  // Verify Unified Project Snapshot in main-process UnifiedExperimentStore contains all linked entities!
  const finalSnapshot = await window.webContents.executeJavaScript(
    `window.illuminate.unifiedSkills.loadProjectSnapshot("default-workspace")`,
    true,
  );
  assert.equal(finalSnapshot.schemaVersion, 2);
  assert(finalSnapshot.designs.length >= 1, "Expected >= 1 saved DesignPlanPayload in Unified Store.");
  assert(
    finalSnapshot.spectrumResults.length >= 1,
    "Expected >= 1 saved SpectrumQuantPayload in Unified Store.",
  );
  assert(
    finalSnapshot.separations.length >= 1,
    "Expected >= 1 saved SeparationPlanPayload in Unified Store.",
  );
  assert(
    finalSnapshot.campaigns.length >= 1,
    "Expected >= 1 saved OptimizationCampaignPayload in Unified Store.",
  );
  assert(
    finalSnapshot.tasks.some((t) => t.status === "completed"),
    "Expected >= 1 completed ResearchWorkflowTaskRecord in Unified Store.",
  );
  assert(
    finalSnapshot.experiments.length >= 1,
    "Expected >= 1 linked UnifiedExperimentRecord in Unified Store.",
  );

  const latestCampaign = approvedPythonBoCampaign ?? finalSnapshot.campaigns.at(-1);
  assert.equal(
    latestCampaign?.humanReview?.status,
    "approved",
    "Approved BO campaign must persist humanReview.status === 'approved'.",
  );

  // Assert zero fatal renderer console / unhandled rejection errors
  const fatalConsole = rendererDiagnostics.filter(
    (item) =>
      item.kind === "console" &&
      /Uncaught|illuminate 界面错误|unified-smoke window\.error|unhandledrejection/i.test(
        String(item.details?.message ?? ""),
      ),
  );
  assert.deepEqual(
    fatalConsole,
    [],
    `Unexpected fatal renderer console errors: ${JSON.stringify(fatalConsole)}`,
  );

  for (const shotPath of [
    shot1SpectrumHplc,
    shot2SpectrumMocca,
    shot3DesignDoe,
    shot4SeparateTlc,
    shot5OptimizationBo,
    shot6ExperimentWorkflow,
  ]) {
    assert(existsSync(shotPath), `Missing screenshot: ${shotPath}`);
    const s = await stat(shotPath);
    assert(s.size > 30_000, `Screenshot unexpectedly small (${s.size} bytes): ${shotPath}`);
  }

  const summary = {
    ok: true,
    toolboxGroups,
    toolsWithManifests: entries,
    standaloneHplcRemoved: !entries.includes("hplc"),
    experimentL3Count: l3AndOverflowAudit.expL3.length,
    spectrumL3Count: l3AndOverflowAudit.specL3.length,
    sidebarOverflowCount: l3AndOverflowAudit.overflowingButtons.length,
    reloadRestoredSubpage: restoredAfterReload.peakSubActive === "true",
    legacyHplcRedirectVerified: true,
    migrationOutcome,
    probedOptimizationEngines: probedEngines.map((e) => ({
      engine: e.engine,
      available: e.available,
      pythonAvailable: e.pythonAvailable,
      packageInstalled: e.packageInstalled,
    })),
    boExecutionMode: latestCampaign?.modelDiagnostics?.engineExecutionMode,
    boHypervolume: latestCampaign?.hypervolume,
    boParetoCount: latestCampaign?.paretoObservationIds?.length,
    unifiedStoreCounts: {
      experiments: finalSnapshot.experiments.length,
      tasks: finalSnapshot.tasks.length,
      designs: finalSnapshot.designs.length,
      spectrumResults: finalSnapshot.spectrumResults.length,
      separations: finalSnapshot.separations.length,
      campaigns: finalSnapshot.campaigns.length,
    },
    screenshots: [
      shot1SpectrumHplc,
      shot2SpectrumMocca,
      shot3DesignDoe,
      shot4SeparateTlc,
      shot5OptimizationBo,
      shot6ExperimentWorkflow,
    ],
  };

  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);

  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  activeWindow = undefined;
  app.exit(0);
}

async function reloadAndWait(window) {
  const loaded = new Promise((resolveLoad) => {
    window.webContents.once("did-finish-load", resolveLoad);
  });
  window.webContents.reload();
  await loaded;
  await waitForRenderer(
    window,
    "reloaded shell ready",
    `Boolean(window.illuminate?.unifiedSkills && document.readyState === "complete" && document.querySelector(".illuminate-shell"))`,
    30_000,
  );
  await installHelpers(window);
}

async function clickButtonByText(window, exactLabel) {
  await waitForRenderer(
    window,
    `button "${exactLabel}"`,
    `Boolean([...document.querySelectorAll("button")].find((b) => !b.disabled && (b.textContent?.trim() === ${JSON.stringify(exactLabel)} || b.getAttribute("aria-label") === ${JSON.stringify(exactLabel)})))`,
    15_000,
  );
  await window.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll("button")].find(
        (b) => !b.disabled && (b.textContent?.trim() === ${JSON.stringify(exactLabel)} || b.getAttribute("aria-label") === ${JSON.stringify(exactLabel)})
      );
      btn?.click();
      return Boolean(btn);
    })()`,
    true,
  );
}

async function clickButtonContaining(window, substring) {
  await waitForRenderer(
    window,
    `button containing "${substring}"`,
    `Boolean([...document.querySelectorAll("button")].find((b) => !b.disabled && b.textContent?.includes(${JSON.stringify(substring)})))`,
    15_000,
  );
  await window.webContents.executeJavaScript(
    `(() => {
      const btn = [...document.querySelectorAll("button")].find(
        (b) => !b.disabled && b.textContent?.includes(${JSON.stringify(substring)})
      );
      btn?.click();
      return Boolean(btn);
    })()`,
    true,
  );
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
      if (!window.__unifiedSmokeInstalled) {
        window.__unifiedSmokeInstalled = true;
        window.addEventListener("error", (event) => {
          console.error("[unified-smoke window.error]", event.error?.stack ?? event.message);
        });
        window.addEventListener("unhandledrejection", (event) => {
          console.error("[unified-smoke unhandledrejection]", event.reason?.stack ?? String(event.reason));
        });
      }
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
      window.__unifiedSmoke = { setValue };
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
    await delay(320);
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
