import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import * as XLSX from "xlsx";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = require("../package.json");

if (process.versions.electron) {
  void smoke().catch((error) => {
    console.error(error);
    require("electron").app.exit(1);
  });
} else {
  const asarArg = process.argv.indexOf("--asar");
  const appPath = asarArg === -1 ? root : await realpath(process.argv[asarArg + 1]);
  const evidence = join(root, ".qa", "hplc-synthetic");
  await mkdir(evidence, { recursive: true });
  const run = await mkdtemp(join(evidence, "desktop-"));
  await writeFile(join(run, "package.json"), JSON.stringify({ name: "illuminate-hplc-qa", version, main: "entry.mjs" }));
  await writeFile(join(run, "entry.mjs"), "import " + JSON.stringify(import.meta.url) + ";\n");
  const { stdout } = await promisify(execFile)(require("electron"), [run, "--user-data-dir=" + join(run, "profile")], {
    cwd: root, windowsHide: true, timeout: 120_000, env: {
      ...process.env, ILLUMINATE_HPLC_QA_ROOT: run, ILLUMINATE_HPLC_QA_APP: appPath,
    },
  });
  process.stdout.write(stdout);
}

async function smoke() {
  const { app, BrowserWindow, dialog } = require("electron");
  const run = process.env.ILLUMINATE_HPLC_QA_ROOT;
  const appPath = process.env.ILLUMINATE_HPLC_QA_APP || root;
  assert(run);
  const profile = join(run, "profile");
  await mkdir(profile, { recursive: true });
  for (const key of ["appData", "userData", "sessionData", "crashDumps"]) app.setPath(key, profile);
  app.setAppLogsPath(profile);
  app.setAppPath(appPath);
  const samples = ["样品甲", "样品乙"];
  const paths = samples.map((sample) => join(run, sample + ".csv"));
  await Promise.all(paths.map((path, index) =>
    writeFile(path, "Sample,RT (min),Peak Area\r\n" + samples[index] + ",1.5," + (45 + index * 19) + "\r\n")));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths });
  dialog.showSaveDialog = async (_window, options) => ({ canceled: false, filePath: join(run, basename(options.defaultPath)) });
  dialog.showErrorBox = (title, message) => console.error(title, message);
  await import(pathToFileURL(join(appPath, "dist-electron/electron/main.js")).href);

  const window = await until(() => BrowserWindow.getAllWindows()[0], "desktop window");
  const evaluate = (fn, ...args) => window.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")");
  const click = (name) => until(() => evaluate((name) => {
    const target = Array.from(document.querySelectorAll("button")).find((item) => !item.disabled &&
      (item.textContent.trim() === name || item.getAttribute("aria-label") === name));
    target?.click();
    return !!target;
  }, name), name);
  const expectText = (selector, expected) => until(() => evaluate((selector, expected) =>
    !!document.querySelector(selector)?.textContent.includes(expected), selector, expected), expected);

  await until(() => evaluate(() => !!window.illuminate?.hplc), "HPLC preload");
  assert.equal(await evaluate(() => window.illuminate.app.version()), version);
  await evaluate(() => {
    const dataCat = document.querySelector('[data-category="data"]');
    if (dataCat && dataCat.getAttribute("data-open") !== "true") {
      dataCat.querySelector('[data-category-toggle="data"]')?.click();
    }
    return true;
  });
  await until(() => evaluate(() => {
    const specGroup = document.querySelector('[data-skill-id="spectrum"]');
    if (!specGroup) return false;
    if (specGroup.getAttribute("data-open") !== "true") {
      document.querySelector('[data-skill-button="spectrum"]')?.click();
    }
    const hplcSub = document.querySelector('[data-skill-id="spectrum"] [data-subpage-id="hplc-analysis"]');
    hplcSub?.click();
    return Boolean(hplcSub);
  }), "Spectrum -> HPLC Analysis");
  await click("选择文件");
  await expectText(".hplc-banner", "批次已保存");
  await expectText(".hplc-worksheet", "样品乙");
  const [csv, xlsx] = await evaluate(async () => {
    const { hplc } = window.illuminate;
    const [batch] = await hplc.list();
    return [await hplc.export([batch.id], "csv"), await hplc.export([batch.id], "xlsx")];
  });
  assert.match(await readFile(csv, "utf8"), /样品甲/u);
  const exportedWorkbook = XLSX.read(await readFile(xlsx));
  assert(exportedWorkbook.SheetNames.some((name) =>
    XLSX.utils.sheet_to_json(exportedWorkbook.Sheets[name], { header: 1 }).flat().includes("样品乙")));
  await click("数据曲线");
  await expectText(".hplc-trend-svg", "样品编号");
  await click("统计表格");
  await click("Excel 工作簿");
  await until(() => evaluate(() => !!document.querySelector('input[aria-label="选择 Excel 工作簿"]')), "workbook picker");

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["样品编号", "产率 (%)", "来源文件"],
    ["样品甲", 126.25, "报告/样品-02.pdf"],
    ["样品乙", 75, "报告/样品-01.pdf"],
  ]), "合成样例");
  const encoded = XLSX.write(book, { type: "base64", bookType: "xlsx" });
  await evaluate((data) => {
    const picker = document.querySelector('input[aria-label="选择 Excel 工作簿"]');
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(data), (character) => character.charCodeAt(0))], "合成统计.xlsx"));
    picker.files = files.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  }, encoded);
  await expectText("table[aria-label=合成样例]", "126.25");
  await click("统计曲线");
  await expectText(".hplc-trend-svg", "来源文件");
  await expectText('.hplc-trend-svg circle[data-anomaly=true][data-sample="样品-02.pdf"]', "126.25");
  assert.equal(await evaluate(() => document.querySelector('[aria-label="查看曲线文件"] option')?.textContent), "1 · 样品-02.pdf");
  console.log("PASS synthetic HPLC CSV import, saved batch, CSV and XLSX export, Excel preview, file order and anomaly highlight.");
  app.exit(0);
}

async function until(check, label) {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(120);
  }
  throw new Error("Timed out waiting for " + label);
}
