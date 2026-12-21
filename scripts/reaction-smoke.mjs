import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const projectName = "Desktop reaction fixture";
const researchTopic = "比较绑定的 UPLC 数据并计算下一轮候选";
const generalResearchTopic = "研究 5-HMF 的选择性氧化，候选催化组分涉及：\n- 铜盐\n- MeObpy\n- ABNO\n- DMAP\n- 乙腈\n- 空气";
const benzenePrompt = "帮我画一个苯环分子";
const drawingTopic = "请新建一张名为「调用验收」的图并插入苯环";
const drawingPrompt = "/draw " + drawingTopic;
const expandedSummaryMarker = "这里是只在展开后显示的结论末尾。";
const { version } = createRequire(import.meta.url)("../package.json");
const releaseDirectory = process.env.ILLUMINATE_REACTION_QA_RELEASE ?? join("release", "v" + version);
const runRoot = process.env.ILLUMINATE_REACTION_QA_ROOT;
const phaseZero = process.env.ILLUMINATE_PHASE0_NATIVE_SMOKE === "1";

if (!process.versions.electron) {
  const electron = createRequire(import.meta.url)("electron");
  const folder = join(root, ".qa", "reaction-smoke", new Date().toISOString().replaceAll(":", "-"));
  const packaged = process.argv.includes("--packaged");
  if (packaged) await access(join(root, releaseDirectory, "win-unpacked", "resources", "app.asar"));
  const launcher = join(folder, "launcher");
  await mkdir(launcher, { recursive: true });
  await writeFile(join(launcher, "package.json"), JSON.stringify({ name: "illuminate", version, main: "entry.mjs" }));
  await writeFile(join(launcher, "entry.mjs"), "import " + JSON.stringify(pathToFileURL(script).href) + ";\n");
  const { writeDialogueSkillFixtures } = await import("./dialog-skill-fixtures.mjs");
  await writeDialogueSkillFixtures(join(folder, "skills-fixtures"));
  const observedRoles = { bound: [], general: [] };
  const observedDrawingSteps = [];
  let observedDataCalculation = false;
  let observedSpectrumAgent = false;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += String(chunk);
    const json = JSON.parse(body);
    if (request.url !== "/chat/completions") {
      response.writeHead(400).end();
      return;
    }
    const system = json.messages?.find((message) => message.role === "system")?.content ?? "";
    const inputs = json.messages?.filter((message) => message.role !== "system") ?? [];
    const role = system.match(/当前角色：[^\n]+\((literature|chemistry|design|results|optimization|coordinator)\)/)?.[1];
    let content;
    if (role) {
      const initial = inputs[0]?.content ?? "";
      const bound = initial.includes(researchTopic);
      if (json.response_format?.type !== "json_object" ||
          (bound && (!initial.includes(projectName) || !initial.includes('"measurementCount": 1'))) ||
          (!bound && (!initial.includes(generalResearchTopic) || !initial.includes("无直接绑定来源")))) {
        response.writeHead(422).end();
        return;
      }
      if (inputs.length === 1) observedRoles[bound ? "bound" : "general"].push(role);
      if (bound && role === "optimization" && inputs.length === 1) {
        content = JSON.stringify({
          action: "tool", tool: "rank_reaction",
          arguments: { count: 1, objectives: [{ metric: "yieldPct", direction: "maximize", weight: 1 }] },
        });
      } else if (!bound && role === "literature") {
        content = "这是一条用于验证失败状态的非 JSON 文献回复。";
      } else {
        if (bound && role === "results") await delay(3800);
        const ranked = bound && role === "optimization";
        if (ranked && !inputs.at(-1)?.content.includes('"strategy": "initial-exploration"')) {
          response.writeHead(422).end();
          return;
        }
        content = JSON.stringify({
          summary: role === "coordinator" ? "已汇总六阶段的受控调研结果。"
            : bound && role === "chemistry" ? "已完成当前角色的评估。".repeat(15) + expandedSummaryMarker
              : "已完成当前角色的评估。",
          basis: role === "results" && bound ? "根据当前项目的 UPLC 定量结果核对证据。" : "根据当前可用资料核对证据。",
          evidenceIds: ranked ? ["optimization-1"] : bound ? ["source"] : [],
          limitations: ["桌面测试使用受控模型回执。"],
          candidateKeys: [],
        });
      }
    } else if (system.includes("(spectrum_agent)")) {
      const evidence = inputs[0]?.content ?? "";
      if (json.response_format?.type !== "json_object" || !evidence.includes("本地谱图计算回执") ||
          !evidence.includes("粘贴谱图.txt") || !evidence.includes("积分范围=2…8") || !evidence.includes("实际计算：101点")) {
        response.writeHead(422).end();
        return;
      }
      observedSpectrumAgent = true;
      content = JSON.stringify({
        summary: "已根据实际谱图计算解释峰和积分。",
        findings: ["指定积分范围内包含主要峰。"],
        limitations: ["本次数值谱没有附带参考谱库。"],
      });
    } else if (inputs.some(m=>m.role==="user" && m.content===drawingPrompt)) {
      const drawingIndex=inputs.findLastIndex(m=>m.role==="user" && m.content===drawingPrompt);
      const previous = inputs.length > drawingIndex+1 ? JSON.parse(inputs.at(-2).content).tool : undefined;
      const receipt = inputs.at(-1)?.content ?? "";
      observedDrawingSteps.push(previous ?? "request");
      if (!system.includes("reactio_draw") || system.includes("drawing_tool")) {
        response.writeHead(422).end();
        return;
      }
      if (previous === undefined) {
        content = JSON.stringify({ action: "tool", tool: "list_project_assets", arguments: {} });
      } else if (previous === "list_project_assets" && receipt.includes('"title": "苯环"')) {
        content = '<｜｜DSML｜｜ calls> <｜｜DSML｜｜ invoke name="reactio_draw"> ' +
          '<｜｜DSML｜｜ parameter name="smiles" string="true">c1ccccc1</｜｜DSML｜｜ parameter> ' +
          '<｜｜DSML｜｜ parameter name="title" string="true">调用验收</｜｜DSML｜｜ parameter> ' +
          '</｜｜DSML｜｜ invoke> </｜｜DSML｜｜ calls>';
      } else if (previous === "reactio_draw" && receipt.includes('"saved":true') && receipt.includes('"namespace":"reactio-draw"')) {
        content = "已生成带苯环的对照图。";
      } else {
        response.writeHead(422).end();
        return;
      }
    } else if (system.includes("意图路由")) {
      content = JSON.stringify({ kind: "answer" });
    } else if (system.includes("选择一个工具处理")) {
      content = JSON.stringify({ tool: "analyze_data", arguments: { x: 0, ys: [1] } });
    } else if (system.includes("你负责解读")) {
      const evidence = inputs[0]?.content ?? "";
      if (!evidence.includes("49.666") || !evidence.includes("yield")) {
        response.writeHead(422).end();
        return;
      }
      observedDataCalculation = true;
      content = "数据技能已读取实际统计结果。";
    } else if (json.response_format?.type === "json_object") {
      content = JSON.stringify({
        summary: "One supported source field", findings: [], candidateKeys: [],
        literature: [{ page: 1, fields: [{ field: "solvent", value: "water", quote: "water is listed as the solvent" }] }],
      });
    } else {
      const evidence=inputs.find(m=>m.role==="user" && m.content.includes("当前绑定来源："))?.content??"";
      if (system.includes('"measurementCount": 1') || !evidence.includes("绑定的反应项目") ||
          !evidence.includes(projectName) || !evidence.includes('"yieldPct"') ||
          !evidence.includes('"measurementCount": 1')) {
        response.writeHead(422).end();
        return;
      }
      content = "已读取绑定反应项目的定量结果。";
    }
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content } }],
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    for (const phase of ["write", "reopen"]) {
    await new Promise((resolve, reject) => {
      const processHandle = spawn(electron, [launcher, "--user-data-dir=" + join(folder, "profile")], {
        cwd: root, windowsHide: true, stdio: "inherit",
        env: { ...process.env, ILLUMINATE_REACTION_QA_ROOT: folder, ILLUMINATE_REACTION_QA_PHASE: phase,
          ILLUMINATE_REACTION_QA_PACKAGED: packaged ? "1" : "0", ILLUMINATE_REACTION_QA_API_PORT: String(server.address().port) },
      });
      const timeout = setTimeout(() => { processHandle.kill(); reject(new Error("Desktop smoke timed out: " + phase)); }, 140_000);
      processHandle.once("error", (error) => { clearTimeout(timeout); reject(error); });
      processHandle.once("exit", (code) => {
        clearTimeout(timeout);
        if (code === 0) resolve();
        else reject(new Error("Desktop smoke failed: " + phase + " (" + code + ")"));
      });
    });
    }
    const expectedRoles = ["literature", "chemistry", "design", "results", "optimization", "coordinator"];
    assert.deepEqual(observedRoles.bound, expectedRoles);
    assert.deepEqual(observedRoles.general, expectedRoles);
    assert.deepEqual(observedDrawingSteps, ["request", "list_project_assets", "reactio_draw"]);
    assert(observedDataCalculation, "The data skill executed actual local statistics");
    assert(observedSpectrumAgent, "The dedicated spectrum agent received actual local evidence");
    if (phaseZero) console.log(JSON.stringify({ provider: "controlled loopback", roles: observedRoles }));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
  console.log("Reaction desktop smoke passed. Evidence: " + folder);
} else {
  void runDesktop();
}

async function runDesktop() {
  const { app, BrowserWindow, dialog, Menu } = await import("electron");
  dialog.showErrorBox = (title, message) => console.error(title + " · " + message);
  try {
    assert(runRoot?.startsWith(join(root, ".qa", "reaction-smoke")));
    const profile = join(runRoot, "profile");
    await mkdir(profile, { recursive: true });
    app.setPath("appData", runRoot);
    app.setPath("userData", profile);
    app.setPath("sessionData", profile);
    app.setPath("crashDumps", profile);
    app.setAppLogsPath(profile);
    const appPath = process.env.ILLUMINATE_REACTION_QA_PACKAGED === "1"
      ? join(root, releaseDirectory, "win-unpacked", "resources", "app.asar")
      : root;
    app.setAppPath(appPath);
    const downloads = [];
    dialog.showSaveDialog = async (_window, options) => {
      const extension = options.filters[0].extensions[0];
      const filePath = join(runRoot, "smoke-export-" + (downloads.length + 1) + "." + extension);
      downloads.push(filePath);
      return { canceled: false, filePath };
    };
    await import(pathToFileURL(join(appPath, "dist-electron", "electron", "main.js")).href);
    const window = await eventually(() => BrowserWindow.getAllWindows()[0], "desktop window");
    window.webContents.setBackgroundThrottling(false);
    const evaluate = (fn, ...args) =>
      window.webContents.executeJavaScript("(" + fn.toString() + ")(..." + JSON.stringify(args) + ")", true);
    const reactioTitle = (title) => eventually(() => evaluate((title) => {
      const workspace = document.querySelector(".workspace-drawing");
      return workspace?.querySelector('input[aria-label="图稿名称"]')?.value === title &&
        !!workspace.querySelector(".reactio-sheet iframe") &&
        !!workspace.querySelector(".reactio-export-buttons button:not(:disabled)");
    }, title), "Reactio Draw opens " + title);
    const found = (text, selector = "body") => eventually(() => evaluate(
      (text, selector) => document.querySelector(selector)?.textContent?.includes(text), text, selector), text);
    const welcomeBrand = () => eventually(() => evaluate(() => {
      const log = document.querySelector(".conversation-main[data-empty='true'] .conversation-messages");
      const image = log?.querySelector(".conversation-start svg.illuminate-logo");
      const name = log?.querySelector(".conversation-start .brand-wordmark");
      if (image?.querySelectorAll(".brand-wing").length !== 4 || name?.textContent !== "illuminate" ||
        log.textContent.trim() !== "illuminate" || !image.querySelector(".brand-source")) return false;
      const markBounds = image.getBoundingClientRect();
      const nameBounds = name.getBoundingClientRect();
      return markBounds.width > 0 && markBounds.right < nameBounds.left &&
        Math.abs((markBounds.top + markBounds.bottom) / 2 - (nameBounds.top + nameBounds.bottom) / 2) < 2;
    }), "the welcome mark and name on the same row");
    const workspaceChrome = (title) => eventually(() => evaluate((expected) => {
      const sidebar = document.querySelector(".sidebar");
      const workspace = document.querySelector(".workspace-pane");
      const surface = workspace?.querySelector(".workspace-surface");
      const name = sidebar?.querySelector(".brand-lockup .workspace-title, .brand-lockup .brand-wordmark");
      const strip=workspace?.querySelector(":scope > .workspace-tabs");
      const aligned=surface&&sidebar&&workspace&&Math.abs(workspace.getBoundingClientRect().top-sidebar.getBoundingClientRect().top)<2&&
        Math.abs((strip??surface).getBoundingClientRect().top-sidebar.getBoundingClientRect().top)<2&&
        (!strip||(strip.querySelector('[aria-current=page]')&&Math.abs(strip.getBoundingClientRect().bottom-surface.getBoundingClientRect().top)<2));
      return name?.textContent === expected && surface?.classList.contains("workspace-surface") &&
        (expected === "illuminate" ? aligned :
          !!document.querySelector('[data-edge-trigger="navigation"]')&&workspace.clientWidth>innerWidth*.87);
    }, title), "aligned workspace below the window toolbar with sidebar title " + title);
    const click = async (text, selector = "button") => {
      if (selector.startsWith(".sidebar") && await evaluate(()=>!!document.querySelector("[data-edge-trigger=navigation][aria-expanded=false]"))) {
        await evaluate(()=>document.querySelector("[data-edge-trigger=navigation]").click());
      }
      await eventually(() => evaluate((text, selector) => {
        const element = [...document.querySelectorAll(selector)].find((node) =>
          !node.disabled && (node.textContent?.trim() === text || node.getAttribute("aria-label") === text));
        if (!element) return false;
        element.click();
        return true;
      }, text, selector), "control " + text + " in " + selector);
    };
    const fill = async (query, value) => {
      await eventually(() => evaluate((query, value) => {
        const field = document.querySelector(query);
        if (!field) return false;
        const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value");
        descriptor.set.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }, query, value), "input " + query);
    };
    const sendSkill = async (prompt) => {
      await fill('[aria-label="研究消息"]', prompt);
      await eventually(() => evaluate(() => document.querySelector(".conversation-composer button[type=submit]")?.disabled === false),
        "the conversation can send the next skill");
      await click("发送", ".conversation-composer button");
    };
    const openTool = async (command, label) => {
      await click("搜索对话和工具", ".sidebar-find button");
      await click("工具", ".quick-find nav button");
      await eventually(() => evaluate((cmd, name) => {
        const item = [...document.querySelectorAll(".quick-find [role=option]")]
          .find(el => el.querySelector("small")?.textContent === cmd && (!name || el.querySelector("span")?.textContent === name));
        item?.click();
        return !!item;
      }, command, label), "tool " + command);
      await eventually(() => evaluate(() => !document.querySelector(".quick-find")), "toolbox closes");
    };
    const openCatalogue = async () => {
      await click("选择技能", ".conversation-composer button");
      await click("浏览全部", ".conversation-skill-picker button");
      await found("/wavefunction", ".skills-card-list");
    };
    const bindSource = async (kind, id) => {
      await click("新对话", ".sidebar-new-conversation button");
      await welcomeBrand();
      const select = '[aria-label="绑定研究来源"]';
      await eventually(() => evaluate(q => document.querySelector(q)?.value === "general", select), "new chat is unbound");
      await click("项目与资料", ".conversation-composer button");
      const value = await eventually(() => evaluate((q, kind, id) => [...document.querySelector(q).options]
        .find(option => id ? option.value === kind + ":" + id : option.value.startsWith(kind + ":"))?.value,
      select, kind, id), kind + " available to bind");
      await fill(select, value);
      await eventually(() => evaluate((q, v) => document.querySelector(q)?.value === v, select, value), "bound " + kind);
      await click("项目与资料", ".conversation-composer button");
    };
    const choose = async (query) => {
      const value = await evaluate((query) => [...document.querySelector(query).options].find((item) => item.value)?.value, query);
      assert(value, "Select has no entries: " + query);
      await fill(query, value);
    };
    const screenshot = async (name) => {
      await eventually(() => evaluate(() => !document.querySelector(".splash-transition")), "startup transition finishes");
      await delay(180);
      await writeFile(join(runRoot, name + ".png"), (await window.capturePage()).toPNG());
    };
    const snapshot = async () => evaluate(async () => {
      const selected = document.querySelector('[aria-label="切换反应项目"]')?.value;
      return selected ? window.illuminate.reaction.get(selected) : null;
    });
    const toggleStage = async (name) => {
      assert(await evaluate((name) => {
        const stage = [...document.querySelectorAll("details.research-stage")]
          .find((item) => item.getAttribute("aria-label") === name);
        const summary = stage?.querySelector(":scope > summary");
        if (!summary) return false;
        summary.click();
        return true;
      }, name), "Missing research stage " + name);
    };
    const compactStagesAreAligned = () => evaluate(() => {
      const rows = [...document.querySelectorAll(".research-stage-list .research-stage-row")];
      if (rows.length !== 6) return false;
      const columns = [...rows[0].children].map((cell) => cell.getBoundingClientRect().left);
      const bounds = rows.map((row) => row.getBoundingClientRect());
      return rows.every((row, index) => !row.parentElement.open && !row.parentElement.querySelector(".research-stage-details") &&
        Math.abs(bounds[index].height - bounds[0].height) < 1 &&
        (index === 0 || bounds[index].top >= bounds[index - 1].bottom) &&
        [...row.children].every((cell, i) => Math.abs(cell.getBoundingClientRect().left - columns[i]) < 1));
    });

    // Interact only when the user can see the controls and the project index
    // has loaded, including on cold launch with history to restore.
    await eventually(() => evaluate(() => !document.querySelector(".splash-transition") &&
      !!document.querySelector(".sidebar-new-conversation button:enabled")), "interactive chat shell");
    if (process.env.ILLUMINATE_REACTION_QA_PHASE === "reopen") {
      await eventually(() => evaluate(() => !!document.querySelector(".conversation-composer")), "cold launch opens chat");
      await openTool("/research");
      await click("反应项目", ".research-activity-toolbar button");
      await found(projectName, ".rx-hero");
      await workspaceChrome("反应项目");
      const restored = await snapshot();
      assert.equal(restored.name, projectName);
      assert.equal(restored.batches[0].status, "completed");
      assert.equal(restored.results.length, 1);
      assert(Math.abs(restored.results[0].yieldPct - 50) < 1e-9);
      assert.equal(restored.optimizationRuns[0].review.decision, "accepted");
      assert.equal(restored.literature[0].fields[0].value, "water");
      await openTool("/research");
      await found(researchTopic, ".research-activity-history");
      await click("展开 AI 助手",".window-toolbar .panel-buttons button");
      await found("研究 5-HMF", ".workspace-ai-dock-message[data-role=user]");
      await click("展开调研记录",".window-toolbar .panel-buttons button");
      await eventually(()=>evaluate(()=>document.querySelector(".illuminate-shell").dataset.left==="shelf"),"expanded history panel");
      await evaluate((topic) => {
        [...document.querySelectorAll(".research-activity-history button")]
          .find((button) => button.title === topic)?.click();
      }, researchTopic);
      await found("6/6 个阶段已完成", ".research-run-progress");
      await click("展开 AI 助手",".window-toolbar .panel-buttons button");
      await found(researchTopic, ".workspace-ai-dock-message[data-role=user]");
      await toggleStage("优化智能体");
      await found("initial-exploration", '[aria-label="优化智能体"] .research-stage-receipt');
      window.setSize(1024, 700);
      const otherRecord = await eventually(() => evaluate(() => {
        const picker = document.querySelector(".research-history-switch");
        if (!picker?.checkVisibility() || document.querySelector(".research-activity-history")?.checkVisibility({visibilityProperty:true})) return;
        return [...picker.options].find(option => option.value !== picker.value)?.value;
      }), "compact run history selector");
      await fill(".research-history-switch", otherRecord);
      await click("展开 AI 助手",".window-toolbar .panel-buttons button");
      await found("5/6 个阶段已完成", ".research-run-progress");
      await found("研究 5-HMF", ".workspace-ai-dock-message[data-role=user]");
      await eventually(compactStagesAreAligned, "Switching records keeps six aligned rows");
      await screenshot("history-switch-narrow");
      window.setSize(1440, 900);
      console.log("PASS run history changes update the right-hand conversation after restarting");
      await click(drawingTopic, ".sidebar-recent .sidebar-conversation-row");
      await found("已生成带苯环的对照图。", ".conversation-messages");
      await click("打开二维结构", ".conversation-messages button");
      await reactioTitle("调用验收");
      await click("Sources/技能验收.docx", ".sidebar-recent .sidebar-conversation-row");
      await found("正文读取标记 RDL-472", ".conversation-messages");
      await found("SCAN PAGE TWO 731", ".conversation-messages");
      await click("解读主要峰并积分 --range 2:8", ".sidebar-recent .sidebar-conversation-row");
      await found("实际计算：101点", ".conversation-messages");
      await found("已根据实际谱图计算解释峰和积分。", ".conversation-messages");
      console.log("Cold restart restored experiment, UPLC result and accepted recommendation.");
    } else {
      await welcomeBrand();
      if (phaseZero) {
        const atomic = await evaluate(async () => {
          const { atomic } = window.illuminate;
          const capabilities = await atomic.capabilities();
          const copper = await atomic.perform({ operation: "bulk", parameters: { element: "Cu", crystal: "fcc", a: 3.6 } });
          const molecule = await atomic.perform({ operation: "molecule", parameters: { smiles: "CCO", optimize: false } });
          const failed = await atomic.perform({ operation: "bulk", parameters: { element: "invalid" } })
            .then(() => null, (error) => error.message);
          const pending = atomic.perform({ operation: "bulk", parameters: { element: "Cu" } })
            .then(() => null, (error) => error.message);
          await new Promise((resolve) => setTimeout(resolve, 30));
          await atomic.cancel();
          const cancelled = await pending;
          const recovery = await atomic.perform({ operation: "chemistry", parameters: { action: "read_smiles", smiles: "CCO" } });
          return { capabilities, aseAtoms: copper.structure.atoms.length, rdkitAtoms: molecule.structure.atoms.length,
            workerError: failed, cancelled, chemistryAtomsAfterCancel: recovery.drawing.atoms.length };
        });
        assert.equal(atomic.capabilities.available, true);
        assert.equal(atomic.capabilities.python, "3.13.9");
        assert.equal(atomic.aseAtoms, 4);
        assert.equal(atomic.rdkitAtoms, 9);
        assert.match(atomic.workerError, /体相元素无效/);
        assert.match(atomic.cancelled, /已停止/);
        assert.equal(atomic.chemistryAtomsAfterCancel, 3);
        console.log("Native Worker through Electron IPC: " + JSON.stringify(atomic));
      }
      assert(await evaluate(() => {
        const logo = document.querySelector(".brand-lockup svg.illuminate-logo");
        return logo?.querySelectorAll(".brand-wing").length === 4 && logo.getBoundingClientRect().width > 0;
      }), "Navigation shows the four-wing vector mark");
      if (process.platform === "win32") {
        await eventually(() => evaluate(() => {
          const overlay = navigator.windowControlsOverlay;
          const controls = document.querySelector(".window-menus").getBoundingClientRect();
          const header = document.querySelector(".window-toolbar").getBoundingClientRect();
          const titleArea = overlay?.getTitlebarAreaRect();
          return overlay?.visible && titleArea?.height > 0 && controls.right <= titleArea.right && header.height <= 41 && header.height >= titleArea.height - 1;
        }), "native title bar with safe control area");
      }
      assert(await evaluate(() => !document.querySelector(".workspace-pane > .workspace-header") &&
        Math.abs(document.querySelector(".workspace-surface").getBoundingClientRect().top -
          document.querySelector(".sidebar").getBoundingClientRect().top) < 2),
      "The conversation starts directly below the window toolbar");
      assert(await evaluate(() => getComputedStyle(document.querySelector(".sidebar")).backdropFilter !== "none" &&
        getComputedStyle(document.querySelector(".conversation-start")).backdropFilter === "none"),
      "Navigation uses blur and the content surface stays clear");
      assert(await evaluate(() => document.querySelector('.window-toolbar [aria-label="后退"]').disabled &&
        document.querySelector('.window-toolbar [aria-label="前进"]').disabled), "New windows start with empty navigation history");
      const menu = Menu.getApplicationMenu();
      for (const [id, name] of [["file", "文件"], ["edit", "编辑"], ["view", "视图"], ["help", "帮助"]]) {
        const section = menu.getMenuItemById(id)?.submenu;
        assert(section?.items.length, "Missing native menu section " + name);
        let closed = false;
        section.once("menu-will-close", () => { closed = true; });
        section.once("menu-will-show", () => setTimeout(() => section.closePopup(window), 50));
        await click(name, ".window-menus button");
        await eventually(() => closed, name + " native menu opens and closes");
      }
      await screenshot("conversation");
      await click("设置", ".sidebar-footer button");
      await click("资料库与关于", ".settings-dialog button");
      const currentVersion = await evaluate(() => window.illuminate.app.version());
      assert.equal(currentVersion, version, "Electron loads the app version from the package metadata");
      await eventually(() => evaluate((expected) => {
        const label = [...document.querySelectorAll(".settings-dialog .data-summary dt")]
          .find((item) => item.textContent === "应用版本");
        return label?.nextElementSibling?.textContent === "V" + expected;
      }, currentVersion), "settings displays only the current version");
      await screenshot("settings-version");
      await click("取消", ".settings-dialog button");
      await eventually(() => evaluate(() => !document.querySelector(".settings-dialog")), "settings closes");
      const setAppearance = (appearance) => evaluate(async (appearance) => {
        const data = await window.illuminate.library.load();
        await window.illuminate.settings.save({ ...data.preferences, appearance });
      }, appearance);
      await setAppearance("dark");
      await eventually(() => evaluate(() => document.documentElement.dataset.theme === "dark"), "dark appearance");
      await screenshot("conversation-dark");
      await setAppearance("light");
      await eventually(() => evaluate(() => document.documentElement.dataset.theme === "light"), "light appearance");
      const debuggerSession = window.webContents.debugger;
      debuggerSession.attach("1.3");
      try {
        await debuggerSession.sendCommand("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
        });
        await eventually(() => evaluate(() => getComputedStyle(document.querySelector(".sidebar")).backdropFilter === "none"),
          "reduced transparency appearance");
      } finally {
        await debuggerSession.sendCommand("Emulation.setEmulatedMedia", { features: [] });
        debuggerSession.detach();
      }
      window.setSize(1024, 700);
      await eventually(() => evaluate(() => document.body.clientWidth < 1_100 &&
        document.querySelector(".illuminate-shell").dataset.navigation === "compact" &&
        document.querySelector('.sidebar-find button[aria-label="打开工具箱"]')?.getBoundingClientRect().width > 0), "collapsed navigation");
      assert(await evaluate(() => document.body.scrollWidth === document.body.clientWidth), "Narrow desktop shell overflows");
      await click("展开侧栏", ".window-toolbar button");
      await eventually(() => evaluate(() => document.querySelector(".illuminate-shell").dataset.navigation === "expanded"),
        "navigation can expand in a narrow window");
      await openTool("/hplc");
      await workspaceChrome("Spectrum");
      await click("数据导入", ".hplc-navigation button");
      await found("导入色谱批次", ".hplc-drop");
      await click("展开主导航",".window-toolbar .panel-buttons button");await delay(350);
      assert(await evaluate(() => {
        const name = document.querySelector(".brand-lockup .workspace-title");
        return name.clientWidth > 0 && name.scrollWidth <= name.clientWidth + 1;
      }), "The complete Spectrum title fits the expanded sidebar at 1024 px");
      await screenshot("hplc-sidebar-title-narrow");
      await click("收起主导航",".window-toolbar .panel-buttons button");
      await click("后退", ".window-toolbar button");
      await workspaceChrome("illuminate");
      await click("收起侧栏", ".window-toolbar button");
      await eventually(() => evaluate(() => document.querySelector(".illuminate-shell").dataset.navigation === "compact"),
        "navigation can collapse again");
      await screenshot("conversation-compact");
      window.setSize(1440, 900);
      assert(await evaluate(() => document.querySelector(".sidebar button")?.getAttribute("aria-label") === "新对话"),
        "New conversation is the first sidebar action");
      assert.deepEqual(await evaluate(() => [...document.querySelectorAll(".sidebar-new-conversation button, .sidebar-find button")]
        .map((button) => button.getAttribute("aria-label"))), ["新对话", "搜索对话和工具", "任务中心", "打开工具箱"],
      "The sidebar has one conversation entry point and a separate task center");
      await click("任务中心", ".sidebar-find button");
      await eventually(()=>evaluate(()=>!!document.querySelector('.desk-panel[open] #desk-goal')),"task center opens on tasks");
      await click("关闭任务中心", ".desk-panel button");
      await eventually(()=>evaluate(()=>!document.querySelector(".desk-panel[open]")&&!!document.querySelector(".conversation-start")),"task center returns to the same conversation");
      if (await evaluate(() => document.querySelector(".illuminate-shell").dataset.navigation === "compact"))
        await click("展开侧栏", ".window-toolbar button");
      await fill('[aria-label="研究消息"]', "待发送的研究草稿");
      await openCatalogue();
      await workspaceChrome("研究技能");
      await click("新对话", ".sidebar-new-conversation button");
      await welcomeBrand();
      await workspaceChrome("illuminate");
      await eventually(() => evaluate(() =>
        document.querySelector('[aria-label="研究消息"]')?.value === "待发送的研究草稿"),
      "opening the conversation space keeps the draft");
      await fill('[aria-label="研究消息"]', "");
      assert.equal(await evaluate(() => document.querySelectorAll(".sidebar-recent .sidebar-conversation-row").length), 0);
      assert.equal(await evaluate(() => document.querySelector('[aria-label="绑定研究来源"]').value), "general");
      for (const filename of ["技能验收.docx", "扫描报告.pdf", "中文扫描.png"]) {
        const content = (await readFile(join(runRoot, "skills-fixtures", filename))).toString("base64");
        await evaluate(async (name, base64) => {
          const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
          await window.illuminate.projectFiles.write("default-workspace", "Sources/" + name, bytes);
        }, filename, content);
      }
      await sendSkill("/docx Sources/技能验收.docx");
      await found("中文科研记录", ".conversation-messages");
      await eventually(() => evaluate(() => [...document.querySelectorAll(".conversation-messages h2, .conversation-messages h3, .conversation-messages h4")]
        .some((heading) => heading.textContent === "实验方法章节")), "the DOCX heading is rendered");
      await found("正文读取标记 RDL-472", ".conversation-messages");
      await found("42.75", ".conversation-messages table");
      await sendSkill("/ocr Sources/扫描报告.pdf --pages 2 --lang eng");
      await found("SCAN PAGE TWO 731", ".conversation-messages");
      assert(await evaluate(() => !document.querySelector(".conversation-messages").textContent.includes("OMIT FIRST PAGE")),
        "OCR processed the requested page of a two-page raster-only PDF");
      await sendSkill("/ocr Sources/中文扫描.png");
      await eventually(() => evaluate(() => document.querySelector(".conversation-messages").textContent.replace(/\s/g, "")
        .includes("实验样品登记")), "actual Chinese image OCR");
      await screenshot("dialogue-document-skills");
      console.log("Dialogue verified a DOCX heading, paragraph and table, page-specific scanned PDF OCR, and Chinese image OCR.");
      await click("新对话", ".sidebar-new-conversation button");
      await welcomeBrand();
      await fill('[aria-label="研究消息"]', benzenePrompt);
      await click("发送", ".conversation-composer button");
      await found("苯环", ".reactio-chat-card figcaption");
      await screenshot("benzene-conversation");
      await click("打开二维结构", ".conversation-messages button");
      await reactioTitle("苯环");
      await screenshot("benzene-canvas");
      await click("后退", ".window-toolbar button");
      await found("苯环", ".reactio-chat-card figcaption");
      await click("前进", ".window-toolbar button");
      await reactioTitle("苯环");
      await click("后退", ".window-toolbar button");
      await found("苯环", ".reactio-chat-card figcaption");
      await click("新对话", ".sidebar-new-conversation button");
      await welcomeBrand();
      assert(await evaluate(() => document.querySelector('.window-toolbar [aria-label="前进"]').disabled),
        "Opening a new conversation clears the previous forward path");
      await fill('[aria-label="研究消息"]', "/");
      await found("/wavefunction", ".conversation-skill-picker");
      const expectedSkills=["experiment","design","separate","optimization","research","deepresearch","project","literature","preview",
        "docx","ocr","data","calculator","spectrum","structure","draw","model","wavefunction","reaction","terminal","settings"].sort();
      assert.deepEqual(await evaluate(() => Array.from(document.querySelectorAll(".conversation-skill-list button code"),
        el=>el.textContent.slice(1)).sort()), expectedSkills);
      await screenshot("skill-menu");
      await click("/data Data", ".conversation-skill-list button");
      await eventually(() => evaluate(() => document.querySelector('[aria-label="研究消息"]').value === "/data "), "insert data skill");
      await click("发送", ".conversation-composer button");
      await found("粘贴数据", ".workspace-scientific");
      await click("粘贴数据", ".workspace-scientific button");
      await fill('[aria-label="粘贴数值数据"]', "time,yield\n1,45\n2,50\n3,54");
      await click("导入粘贴内容", ".workspace-scientific button");
      await found("粘贴数据", ".numeric-title");
      await bindSource("data");
      await evaluate(async (port) => {
        const desktop = window.illuminate;
        const info = await desktop.library.load();
        await desktop.credentials.write("deepseek", "isolated-smoke-credential");
        await desktop.settings.save({ ...info.preferences, provider: "deepseek", configurations: {
          ...info.preferences.configurations, deepseek: {
            baseURL: "http://127.0.0.1:" + port, model: "controlled-smoke-model",
          },
        } });
      }, process.env.ILLUMINATE_REACTION_QA_API_PORT);
      await fill('[aria-label="研究消息"]', "/data 统计当前数据表");
      await click("发送", ".conversation-composer button");
      await found("数据技能已读取实际统计结果。", ".conversation-messages");
      await found("49.666", ".output-card");
      const recentChat = await evaluate(() => document
        .querySelector('.sidebar-recent button[aria-current="page"]')?.getAttribute("aria-label"));
      assert(recentChat, "The active conversation has its own history row");
      await fill('[aria-label="研究消息"]', "准备继续追问");
      if (await evaluate(() => document.querySelector(".illuminate-shell").dataset.navigation === "expanded"))
        await click("收起侧栏", ".window-toolbar button");
      await eventually(() => evaluate(() => document.querySelector(".illuminate-shell").dataset.navigation === "compact"),
        "chat rail can be collapsed before opening a tool");
      await openCatalogue();
      await eventually(()=>evaluate(()=>document.querySelector("#main-navigation")?.inert),"tool starts with navigation closed");
      await click("展开主导航",".window-toolbar .panel-buttons button");
      await click("最近",".rail-view button");
      await click(recentChat, ".sidebar-recent .sidebar-conversation-row");
      await eventually(()=>evaluate(()=>document.querySelector(".illuminate-shell").dataset.navigation==="compact"),"chat rail preference survived");
      await click("最近", ".rail-mini button");
      await eventually(() => evaluate(() => document.querySelector('.rail-view [aria-label="最近"]')?.getAttribute("aria-pressed")==="true"),
        "recent conversations expand from compact navigation");
      await found("数据技能已读取实际统计结果。", ".conversation-messages");
      assert.equal(await evaluate(() => document.querySelector('[aria-label="研究消息"]').value), "准备继续追问");
      await fill('[aria-label="研究消息"]', "");
      assert(await evaluate(() => document.querySelector(".illuminate-shell").dataset.navigation==="expanded"));
      await openCatalogue();
      assert.deepEqual(await evaluate(() => Array.from(document.querySelectorAll(".skill-catalogue-row"),
        el=>el.dataset.skill).sort()),expectedSkills);
      await screenshot("skills-catalogue");
      const workbenchSkills = {
        calculator: ["calculator", ".calc-workspace", "图形计算器"],
        project: ["projects", ".projects-workspace", "项目"],
        literature: ["literature", ".lit-workspace", "Literature"],
        preview: ["library", ".paper-list", "Preview"],
        spectrum: ["spectroscopy", ".workspace-spectroscopy", "Spectrum"],
        structure: ["molecules", ".workspace-molecule", "Structure"],
        draw: ["drawing", ".workspace-drawing", "Draw"],
        model: ["modeling", ".workspace-modeling", "Model"],
        wavefunction: ["wavefunction", ".workspace-wavefunction", "Wavefunction"],
        reaction: ["experiment", ".experiment-workspace", "Experiment"],
      };
      for (const [skill, [page, loadedSelector, title]] of Object.entries(workbenchSkills)) {
        await click("打开工作区", '[data-skill="' + skill + '"] button');
        await eventually(() => evaluate((page, selector) =>
          document.querySelector(".illuminate-shell").dataset.page === page && !!document.querySelector(selector),
        page, loadedSelector), skill + " opened its workbench");
        await workspaceChrome(title);
        if (page === "library") {
          if (await evaluate(() => document.querySelector(".illuminate-shell").dataset.assistant === "closed")) {
            await click("展开 AI 助手", ".window-toolbar .panel-buttons button");
            await eventually(() => evaluate(() => document.querySelector(".illuminate-shell").dataset.assistant === "open"),
              "The toolbar toggle can open the assistant");
          }
          await click("收起 AI 助手", ".window-toolbar .panel-buttons button");
          await eventually(() => evaluate(() => document.querySelector(".illuminate-shell").dataset.assistant === "closed"),
            "The toolbar toggle can hide the paper assistant");
          await click("展开 AI 助手", ".window-toolbar .panel-buttons button");
          await eventually(() => evaluate(() => document.querySelector(".illuminate-shell").dataset.assistant === "open"),
            "The toolbar toggle can reopen the paper assistant");
        }
        if (page === "spectroscopy") {
          assert(await evaluate(() => {
            const actions = document.querySelector(".window-toolbar-actions");
            const selector = document.querySelector('select[aria-label="工作区所属项目"]:not(:disabled)');
            const discuss = document.querySelector('.window-toolbar .panel-buttons button.workspace-assistant-toggle');
            const titleArea = navigator.windowControlsOverlay?.getTitlebarAreaRect();
            return !!selector && !!discuss && (!titleArea?.width || actions.getBoundingClientRect().right <= titleArea.right);
          }), "The project selector and AI dock are accessible");
        }
        await click("后退", ".window-toolbar button");
        await found("/wavefunction", ".skills-card-list");
      }
      await openTool("/knowledge", "知识网络");
      await workspaceChrome("知识网络");
      await eventually(() => evaluate(() => !!document.querySelector(".citation-workspace")), "knowledge network");
      await openTool("/spectrum");
      await click("多厂商导入", ".spec-subpage-tab");
      await click("切换至 UV / IR / Raman / NMR 光谱工作台", ".workspace-spectroscopy button");
      await found("粘贴数值谱", ".workspace-spectroscopy");
      await click("粘贴数值谱", ".workspace-spectroscopy button");
      const numericalSpectrum = "x,y\n" + Array.from({ length: 101 }, (_, i) => {
        const x = i / 10;
        const y = 2 + 12 * Math.exp(-((x - 4) ** 2) / .4) + 6 * Math.exp(-((x - 7) ** 2) / .3);
        return x + "," + y;
      }).join("\n");
      await fill('[aria-label="粘贴数值谱"]', numericalSpectrum);
      await click("导入粘贴内容", ".workspace-spectroscopy button");
      await found("粘贴谱图", ".workspace-spectroscopy .numeric-title");
      await bindSource("spectrum");
      await sendSkill("/spectrum 解读主要峰并积分 --range 2:8");
      await found("实际计算：101点", ".conversation-messages");
      await found("积分范围=2…8", ".conversation-messages");
      await found("已根据实际谱图计算解释峰和积分。", ".conversation-messages");
      await found("谱图智能体解读", ".conversation-messages .research-tools");
      await screenshot("dialogue-spectrum-agent");
      console.log("The independent spectrum agent received the numerical calculation for all 101 points and the requested integration range.");
      await openCatalogue();
      await found("/research", ".skills-card-list");
      await click("查看研究记录", '[data-skill="research"] button');
      await found("从对话开始研究");
      await workspaceChrome("Research");
      await screenshot("research-sidebar-title");
      assert.equal(await evaluate(() => document.querySelectorAll(".research-role-preview").length), 6);
      await click("反应项目", ".research-activity-toolbar button");
      await found("创建项目", ".rx-workspace");
      await fill('[name="projectName"]', projectName);
      await fill('[name="reaction"]', "5-HMF → FFCA (QA)");
      await click("创建项目", ".rx-workspace button");
      await found(projectName, ".rx-hero");
      await click("化学空间");
      assert(await evaluate(() => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([
          "code,name,category,molarMass,chargeValue,chargeBasis\nHMF,5-HMF,fixture,126.11,0.1,amountMmol",
        ], "fixture.csv", { type: "text/csv" }));
        const input = document.querySelector('[aria-label="导入试剂"]');
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }));
      await found("编辑 HMF");
      if (phaseZero) {
        const fixture = await readFile(join(root, ".qa", "phase0", "fixtures", "中文验收试剂.xlsx"));
        await evaluate((bytes) => {
          const input = document.querySelector('[aria-label="导入试剂"]');
          const transfer = new DataTransfer();
          transfer.items.add(new File([Uint8Array.from(bytes)], "中文验收试剂.xlsx",
            { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
          input.files = transfer.files;
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }, [...fixture]);
        const reagents = await eventually(async () => {
          const fixture = (await snapshot())?.space.reagents.find((item) => item.code === "PHASE0-XLSX");
          return fixture && { code: fixture.code, name: fixture.name, molarMass: fixture.molarMass };
        }, "Chinese XLSX imported through the renderer");
        assert.deepEqual(reagents, { code: "PHASE0-XLSX", name: "验收试剂", molarMass: 18.015 });
        console.log("Imported XLSX from Chromium: " + JSON.stringify(reagents));
      }
      await fill('[name="key"]', "temperatureC");
      await fill('[name="label"]', "温度");
      await fill('[name="levels"]', "25,35");
      await click("保存变量");
      await eventually(async () => (await snapshot())?.space.factors.length === 1, "stored factor");
      await click("实验设计", ".rx-tabs button");
      await click("生成候选条件");
      await found("选择本页");
      assert(await evaluate(() => { const check = document.querySelector('[aria-label="选择条件 1"]'); check?.click(); return !!check; }));
      await fill('[name="name"]', "QA batch");
      await fill('[name="fixed"]', "HMF");
      await fill('[name="reference"]', "0.1");
      await fill('[name="operator"]', "Fixture operator");
      await fill('[name="protocol"]', "Synthetic test workflow.");
      await click("创建批次草稿");
      await found("确认审核通过");
      await fill('[name="reviewer"]', "Fixture reviewer");
      await click("确认审核通过");
      await found("开始人工执行记录");
      await click("开始人工执行记录");
      await found("保存实际记录");
      await fill('[name="amount-HMF"]', "12.611");
      await click("保存实际记录");
      await eventually(async () => (await snapshot())?.batches[0].records.length === 1, "stored execution record");
      await click("结束批次");
      await eventually(async () => (await snapshot())?.batches[0].status === "completed", "completed batch");
      await click("导出投料 Excel");
      await found("文件已保存。");
      assert.equal((await readFile(downloads[0])).subarray(0, 2).toString("utf8"), "PK");
      await click("HPLC / UPLC", ".rx-tabs button");
      await fill('.rx-field select:has(option[value="external"])', "external");
      await fill('[name="retentionMin"]', "4");
      await fill('[name="source"]', "Synthetic calibration");
      await fill('[name="points"]', "concentrationMm,area\n0.2,25\n0.4,45\n0.6,65");
      await click("拟合并保存曲线");
      await found("标准曲线与残差");
      await choose('select[name="conditionId"]');
      await choose('select[name="productCurve"]');
      await fill('.rx-field:has(span) textarea[required]:not([name])', "retentionMin,area\n4,55");
      await fill('[name="initial"]', "0.1");
      await fill('[name="volume"]', "1");
      await fill('[name="dilution"]', "100");
      await click("计算并保存结果");
      await found("50%", '[aria-label="最近定量结果"]');
      await screenshot("uplc");
      await click("结果分析", ".rx-tabs button");
      await found("50%", ".rx-content");
      await click("导出 实验结果 PNG");
      await found("文件已保存。");
      const png = await readFile(downloads[1]);
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert(png.readUInt32BE(16) >= 1900);
      await screenshot("results");
      await click("优化", ".rx-tabs button");
      await click("计算下一轮推荐");
      await found("初始探索 · 观测");
      await fill('[name="reviewer"]', "Fixture reviewer");
      await click("保存优化审核");
      await found("在实验设计中选择本轮建议");
      const optimized = await snapshot();
      assert.equal(optimized.optimizationRuns[0].recommendations.length, 1);
      assert.equal(optimized.optimizationRuns[0].recommendations[0].values.temperatureC, 35);
      await click("文献证据");
      await click("单角色取证", ".rx-details summary");
      await fill('[name="title"]', "Synthetic PDF excerpt");
      await fill('[name="reference"]', "fixture-paper.pdf");
      await fill('[name="excerpt"]', "In the source, water is listed as the solvent.");
      await click("运行智能体");
      await found("待人工审查");
      await fill('[name="reviewer"]', "Fixture reviewer");
      await click("保存智能体审核");
      await eventually(async () => (await snapshot())?.literature.length === 1, "reviewed evidence");
      await click("项目", ".rx-tabs button");
      await click("导出项目备份");
      await found("文件已保存。");
      const backup = await readFile(downloads[2], "utf8");
      assert.equal(JSON.parse(backup).results.length, 1);
      await evaluate((content) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([content], "backup.json", { type: "application/json" }));
        const input = document.querySelector('[aria-label="恢复反应项目备份"]');
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, backup);
      await found("已从备份创建独立项目。");
      assert.notEqual((await snapshot()).id, optimized.id);
      await click("新建反应项目");
      await click("打开 5-HMF → FFCA 演示");
      await found("内置批次和峰面积为合成数据。");
      await click("结果分析", ".rx-tabs button");
      await found("平行实验统计");
      assert.equal((await snapshot()).results.length, 4);
      await screenshot("demo-results");
      await fill('[aria-label="切换反应项目"]', optimized.id);
      await found(projectName, ".rx-hero");
      await bindSource("reaction", optimized.id);
      await fill('[aria-label="研究消息"]', "概括这个项目已保存的定量结果。");
      await click("发送", ".conversation-composer button");
      await found("已读取绑定反应项目的定量结果。", ".conversation-main");
      await screenshot("research-handoff");
      await click("项目与资料", ".research-composer-toolbar button");
      const demoSource = await eventually(() => evaluate(() => [...document.querySelector('[aria-label="绑定研究来源"]').options]
        .find((option) => option.value.startsWith("reaction:") && option.textContent.includes("演示"))?.value), "demo in source picker");
      await fill('[aria-label="绑定研究来源"]', demoSource);
      await eventually(() => evaluate((source) => document.querySelector('[aria-label="绑定研究来源"]').value === source, demoSource),
        "selected a different reaction source");
      await click("打开来源");
      await found("内置批次和峰面积为合成数据。");
      assert.equal((await snapshot()).id, demoSource.slice("reaction:".length));
      await fill('[aria-label="切换反应项目"]', optimized.id);
      await found(projectName, ".rx-hero");
      await click("在对话中调研", ".rx-toolbar button");
      await eventually(() => evaluate((id) =>
        document.querySelector('[aria-label="绑定研究来源"]')?.value === "reaction:" + id &&
        document.querySelector('[aria-label="研究消息"]')?.value === "/research ", optimized.id),
      "open /research in a conversation bound to the current reaction project");
      await fill('[aria-label="研究消息"]', "/research " + researchTopic);
      await click("发送", ".conversation-composer button");
      await found("查看研究过程", ".research-run-link");
      await click("查看研究过程", ".research-run-link button");
      await found("等待模型回复", '[aria-label="结果分析智能体"][data-state="running"] .research-stage-preview');
      const liveDuration = await evaluate(() =>
        document.querySelector('[aria-label="结果分析智能体"] .research-stage-duration').textContent);
      await eventually(() => evaluate((before) => {
        const value = document.querySelector('[aria-label="结果分析智能体"][data-state="running"] .research-stage-duration')?.textContent;
        return value && value !== before;
      }, liveDuration), "running stage time updates while waiting for a reply");
      assert(await compactStagesAreAligned(), "Six compact running-stage summaries share the same columns and height");
      await screenshot("research-skill-running");
      await found("6/6 个阶段已完成", ".research-run-progress");
      assert.equal(await evaluate(() => document.querySelectorAll(".research-stage[data-state=complete]").length), 6);
      assert(await compactStagesAreAligned(), "Six compact completed-stage summaries share the same columns and height");
      assert(await evaluate((marker) => !document.querySelector(".research-stage-list").innerText.includes(marker), expandedSummaryMarker),
        "Long findings are only visible on expansion");
      await screenshot("research-skill-run");
      await toggleStage("化学智能体");
      await found(expandedSummaryMarker, '[aria-label="化学智能体"] .research-stage-details');
      await toggleStage("结果分析智能体");
      await found("依据与方法", '[aria-label="结果分析智能体"] .research-stage-details');
      await eventually(() => evaluate(() => document.querySelectorAll(".research-stage[open]").length === 1 &&
        !document.querySelector('[aria-label="化学智能体"] .research-stage-details')), "previous stage closes when another opens");
      await toggleStage("优化智能体");
      await found("计算下一轮候选 · optimization-1 · 成功", '[aria-label="优化智能体"] .research-stage-receipt');
      await found("initial-exploration", '[aria-label="优化智能体"] .research-stage-receipt');
      await screenshot("research-skill-expanded");
      await toggleStage("优化智能体");
      window.setSize(1024, 700);
      await eventually(() => evaluate(() => document.body.clientWidth < 1100), "narrow research window");
      // The native <details> toggle is delivered after the resize event.
      await eventually(compactStagesAreAligned, "Six rows remain aligned after collapsing in a narrow research window");
      await screenshot("research-skill-narrow");
      window.setSize(1440, 900);
      console.log("Research display verified six aligned rows, live status and time, and details on demand.");
      await click("返回对话", ".research-activity-detail button");
      await found("已汇总六阶段的受控调研结果。", ".conversation-main");
      await found("初探条件", ".conversation-main");
      await found("温度", ".conversation-main .markdown-table-scroll thead");
      if (phaseZero) {
        const report = join(runRoot, "phase0-research-report.md");
        let finished = false;
        window.webContents.session.once("will-download", (_event, item) => {
          item.setSavePath(report);
          item.once("done", (_event, state) => { finished = state === "completed"; });
        });
        await click("导出", ".conversation-actions button");
        await eventually(() => finished, "the coordinated research report downloads");
        const markdown = await readFile(report, "utf8");
        assert(markdown.includes("已汇总六阶段的受控调研结果。") && markdown.includes("初探条件"));
        console.log("Research report export: " + report + " (" + Buffer.byteLength(markdown, "utf8") + " bytes)");
      }
      await openTool("/research");
      await found("在对话中发起调研");
      await click("展开 AI 助手",".window-toolbar .panel-buttons button");
      await found(researchTopic, ".workspace-ai-dock-message[data-role=user]");
      await click("在对话中发起调研", ".research-activity-toolbar button");
      await welcomeBrand();
      await fill('[aria-label="研究消息"]', "/research " + generalResearchTopic);
      await click("发送", ".conversation-composer button");
      await found("查看研究过程", ".research-run-link");
      await found("首轮初探方案", ".conversation-main");
      await found("目标产物待确认", ".conversation-main");
      await found("MeObpy", ".conversation-main .markdown-table-scroll tbody");
      await found("无 ABNO 对照", ".conversation-main");
      await evaluate(() => document.querySelector(".conversation-main .markdown-table-scroll")
        ?.closest(".markdown-text")?.querySelector("h4")?.scrollIntoView({ block: "start" }));
      await screenshot("initial-exploration");
      await click("查看研究过程", ".research-run-link button");
      await found("5/6 个阶段已完成", ".research-run-progress");
      assert(await compactStagesAreAligned(), "A failed stage keeps the compact row alignment");
      await found("模型未返回有效 JSON", '[aria-label="文献智能体"][data-state="failed"] .research-stage-preview');
      await toggleStage("文献智能体");
      await found("模型未返回有效 JSON", '[aria-label="文献智能体"] .research-stage-details');
      await click("新对话", ".sidebar-new-conversation button");
      await welcomeBrand();
      await fill('[aria-label="研究消息"]', drawingPrompt);
      await click("发送", ".conversation-composer button");
      await found("已生成带苯环的对照图。", ".conversation-messages");
      assert.equal(await evaluate(() => document.querySelector(".conversation-messages").textContent.includes("DSML")), false);
      await click("打开二维结构", ".conversation-messages button");
      await reactioTitle("调用验收");
      await openTool("/research");
      await click("反应项目", ".research-activity-toolbar button");
      await found(projectName, ".rx-hero");
      console.log("Desktop UI verified the fixture batch, UPLC, reviewed AI evidence, optimization, XLSX/PNG/JSON, backup, and the demo.");
      console.log("Desktop UI verified local candidate ranking and the unbound first-round draft in /research.");
      console.log("Desktop UI verified benzene creation without a model and the observed DeepSeek tool protocol.");
    }
    app.exit(0);
  } catch (error) {
    const window = BrowserWindow.getAllWindows()[0];
    if (window && runRoot) {
      const state = await window.webContents.executeJavaScript("document.body.innerText").catch(() => "");
      await writeFile(join(runRoot, "failure-state.txt"), String(state));
      await writeFile(join(runRoot, "failure.png"), (await window.capturePage()).toPNG()).catch(() => {});
    }
    console.error(error);
    app.exit(1);
  }
}

async function eventually(probe, label) {
  for (let i = 0; i < 150; i++) {
    const result = await Promise.resolve().then(probe).catch(() => undefined);
    if (result) return result;
    await delay(75);
  }
  throw new Error("Timed out waiting for " + label);
}
