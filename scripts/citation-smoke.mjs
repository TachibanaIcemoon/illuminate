import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const require = createRequire(import.meta.url);
const { version } = require("../package.json");
const evidenceRoot = join(root, ".qa", "citation-desktop");
const offlineDOI = ["10.5555/citation-qa-a", "10.5555/citation-qa-b", "10.5555/citation-qa-shared"];

if (!process.versions.electron) {
  const packaged = process.argv.includes("--packaged"), live = process.argv.includes("--live");
  await mkdir(evidenceRoot, { recursive: true });
  const directory = await mkdtemp(join(evidenceRoot, packaged ? "packaged-" : "source-"));
  const loader = join(directory, "loader");
  await mkdir(loader);
  await writeFile(join(loader, "package.json"), JSON.stringify({ name: "illuminate-citation-qa", main: "entry.mjs", version }));
  await writeFile(join(loader, "entry.mjs"), "import " + JSON.stringify(pathToFileURL(script).href) + ";\n");
  console.log("Citation desktop evidence " + directory);
  await new Promise((resolve, reject) => {
    const child = spawn(require("electron"), [loader, "--user-data-dir=" + join(directory, "profile")], {
      cwd: root, windowsHide: true, stdio: "inherit", env: { ...process.env, ILLUMINATE_CITATION_QA: JSON.stringify({ directory, packaged, live }) },
    });
    const timeout = setTimeout(() => { child.kill(); reject(Error("Citation desktop test timed out.")); }, 180_000);
    child.once("error", (error) => { clearTimeout(timeout); reject(error); });
    child.once("close", (code) => { clearTimeout(timeout); code === 0 ? resolve() : reject(Error("Citation desktop test failed (" + code + ").")); });
  });
} else {
  void desktop().catch((error) => { console.error(error); require("electron").app.exit(1); });
}

async function desktop() {
  const { app, BrowserWindow, dialog } = require("electron");
  const { directory, packaged, live } = JSON.parse(process.env.ILLUMINATE_CITATION_QA);
  assert.equal(dirname(directory), evidenceRoot);
  const profile = join(directory, "profile");
  await mkdir(profile, { recursive: true });
  for (const key of ["appData", "userData", "sessionData", "crashDumps"]) app.setPath(key, profile);
  app.setAppLogsPath(profile);
  const appPath = packaged ? join(root, "release", "v" + version, "win-unpacked", "resources", "app.asar") : root;
  app.setAppPath(appPath);
  dialog.showErrorBox = (title, message) => console.error(title, message);
  await import(pathToFileURL(join(appPath, "dist-electron", "electron", "main.js")).href);
  const window = await until(() => BrowserWindow.getAllWindows()[0], "desktop window");
  window.setSize(1450, 900);
  const evaluate = (fn, ...args) => window.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")", true);
  const visible = (selector) => until(() => evaluate((selector) => Boolean(document.querySelector(selector)), selector), selector);
  const text = (needle, selector) => until(() => evaluate((needle, selector) =>
    document.querySelector(selector)?.textContent.includes(needle), needle, selector), needle);
  const screenshot = async (name) => writeFile(join(directory, name + ".png"), (await window.capturePage()).toPNG());
  async function click(label, selector = "button") {
    await until(() => evaluate((label, selector) => {
      const button = [...document.querySelectorAll(selector)].find((node) => !node.disabled &&
        (node.textContent.trim() === label || node.getAttribute("aria-label") === label ||
          node.querySelector("strong")?.textContent.trim() === label));
      if (!button) return false;
      button.click();
      return true;
    }, label, selector), label);
  }
  async function fill(selector, value) {
    await visible(selector);
    await evaluate((selector, value) => {
      const input = document.querySelector(selector);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, selector, value);
  }
  async function send(value) {
    await until(async () => {
      const state = await evaluate(() => {
        const input = document.querySelector('[aria-label="研究消息"]');
        return input ? { value: input.value, enabled: !!document.querySelector('.conversation-composer button[type="submit"]:not(:disabled)') } : undefined;
      });
      if (!state) return false;
      if (state.value !== value) { await fill('[aria-label="研究消息"]', value); return false; }
      return state.enabled;
    }, "conversation draft ready");
    await click("发送", ".conversation-composer button");
  }
  async function choose(selector, value) {
    await visible(selector);
    await evaluate((selector, value) => {
      const input = document.querySelector(selector);
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, selector, value);
  }

  try {
    await visible(".conversation-main");
    assert.equal(await evaluate(() => window.illuminate.app.version()), version);
    await send("打开知识网络");
    await visible(".citation-workspace");
    await click("概念知识图谱", ".citation-primary-tabs button");
    await visible('[aria-label="知识网络分析模式"]');
    await click("引用关联分析", ".citation-primary-tabs button");
    for (const label of ["单篇探索", "双篇对比", "关系路径"])
      await text(label, ".citation-tabs");
    await click("单篇探索", ".citation-tabs button");

    // A deterministic local fixture exercises cache-only behavior. Live checks below
    // use public DOIs through the production IPC and do not use these fixture edges.
    await evaluate(async (dois) => {
      const papers = dois.map((doi, index) => ({
        id: "doi:" + doi, doi, title: ["离线验证论文 A", "离线验证论文 B", "离线验证共同参考"][index],
        authors: ["Test Author"], year: 2020 + index, url: "https://doi.org/" + doi,
      }));
      const namespace = "citation-network", projectID = "default-workspace", updatedAt = Date.now();
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open("illuminate-workbench", 1);
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(["documents", "assets"], "readwrite");
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        for (const root of papers.slice(0, 2)) {
          const asset = { id: root.id, title: root.title, namespace, projectID, updatedAt, key: JSON.stringify([projectID, namespace, root.id]) };
          const record = { id: root.id, title: root.title, roots: [root.id], view: "explore", updatedAt, notices: [],
            coverage: [{ root: root.id, incoming: true, outgoing: true, limited: false }],
            papers: [root, papers[2]], edges: [{ from: root.id, to: papers[2].id, evidence: [{ source: "Crossref", url: "https://example.test/fixture" }] }] };
          transaction.objectStore("documents").put({ ...asset, record });
          transaction.objectStore("assets").put(asset);
        }
      });
      db.close();
      window.dispatchEvent(new CustomEvent("illuminate:workspace-documents-changed", { detail: { namespace, projectID } }));
    }, offlineDOI);
    await evaluate(() => document.querySelector(".citation-offline input").click());
    await fill('[aria-label="搜索引用论文"]', "离线验证论文");
    await click("搜索论文", ".citation-search button");
    await text("离线验证论文 A", ".citation-paper-list");
    await click("离线验证论文 A", ".citation-paper-row");
    await visible(".citation-map-edge.outgoing");
    await click("被引论文", ".citation-filters button");
    assert.equal(await evaluate(() => document.querySelectorAll(".citation-map-edge").length), 0);
    await click("全部关联", ".citation-filters button");
    await click("设为 A", ".citation-inspector-actions button");
    await choose('[aria-label="论文 B"]', "doi:" + offlineDOI[1]);
    await click("对比两篇论文", ".citation-endpoints-inline button");
    await until(() => evaluate(() => document.querySelectorAll(".citation-compare .citation-map").length === 2), "two comparison maps");
    await screenshot("citation-compare");
    await click("查看关系路径", ".citation-compare button");
    await text("共同参考文献", ".citation-paths");
    assert.equal(await evaluate(() => document.querySelectorAll(".citation-paths li a").length), 2);
    await screenshot("citation-path");
    await click("在对话中讨论", ".citation-actions button");
    await send("读取当前引用网络");
    await text("共同参考文献", ".conversation-messages");
    await send("/preview 仅本地 路径 " + offlineDOI[0] + " | " + offlineDOI[1]);
    await until(() => evaluate(() => document.querySelectorAll(".conversation-messages .research-run-link button").length === 2), "two actual skill receipts");
    await evaluate(() => [...document.querySelectorAll(".conversation-messages .research-run-link button")].at(-1).click());
    await text("共同参考文献", ".citation-paths");
    console.log("PASS workbench filters, two-panel comparison, evidence links, local skill and return to the saved result");

    if (live) {
      await click("新对话", ".sidebar button");
      await send("/preview 路径 10.1038/nature16961 | 10.1038/nature14236");
      await text("直接引用", ".conversation-messages");
      await click("打开引用网络", ".conversation-messages .research-run-link button");
      await text("Human-level control through deep reinforcement learning", ".citation-paths");
      const reference = await evaluate(() => [...document.querySelectorAll(".citation-paths li a")].find((link) =>
        link.href.includes("api.crossref.org") && link.href.includes("nature16961"))?.href);
      assert(reference, "the live direct reference includes its Crossref record");
      await screenshot("citation-live-path");
      console.log("PASS real live public DOI pair through the dialogue skill and the verified reference in the workbench");
    }
    await writeFile(join(directory, "results.json"), JSON.stringify({ version, packaged, offlineFixture: true, live }, null, 2));
    app.exit(0);
  } catch (error) {
    await screenshot("failure").catch(() => undefined);
    await writeFile(join(directory, "failure-ui.txt"), await evaluate(() => document.body.innerText).catch(() => ""));
    throw error;
  }
}

async function until(check, label) {
  const deadline = Date.now() + 36_000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(90);
  }
  throw Error("Timed out waiting for " + label);
}
