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
  const { stdout } = await promisify(execFile)(require("electron"), [run, "--user-data-dir=" + join(run, "profile"), "--enable-automation", "--force-device-scale-factor=1"], {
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
  await until(()=>evaluate(()=>!!document.querySelector('.hplc-navigation button[data-view="import"]')), "HPLC navigation");
  await evaluate(()=>document.querySelector('.hplc-navigation button[data-view="import"]').click());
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
  const saved=[];
  window.webContents.session.on("will-download",(_event,item)=>{
    const file=join(run,"table-"+saved.length+".xlsx");
    item.setSavePath(file);
    item.once("done",(_,state)=>{if(state==="completed")saved.push(file);});
  });
  const tableExport=async()=>{
    const n=saved.length;
    await click("导出 Excel");
    await until(()=>saved.length>n,"XLSX saved by table toolbar");
    return XLSX.read(await readFile(saved[n]),{cellStyles:true});
  };
  const capture=async name=>{
    if(!process.env.ILLUMINATE_HPLC_EVIDENCE)return;
    await delay(280);
    const rect=await evaluate(()=>{
      const b=document.querySelector('.hplc-workspace').getBoundingClientRect();
      return {x:Math.floor(b.left),y:Math.floor(b.top),width:Math.floor(b.width),height:Math.floor(b.height)};
    });
    await writeFile(join(process.env.ILLUMINATE_HPLC_EVIDENCE,name+".png"),(await window.webContents.capturePage(rect)).toPNG());
  };
  assert(!await evaluate(()=>!!document.querySelector('[aria-label="统计表格来源"],[data-view="curves"],[aria-label="工作簿显示方式"]')));
  const table=await tableExport();
  assert.equal(table.SheetNames.length,1);
  assert.equal(table.Sheets["样品统计表"]["!ref"].split(":")[1].match(/\d+/)[0],"5");
  await capture("imported");
  await evaluate(()=>{
    const input=document.querySelector('input[aria-label="搜索统计样品"]');
    input.closest("details").open=true;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"样品甲");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await until(()=>evaluate(()=>document.querySelectorAll('.hplc-live-grid tbody tr').length===1),"one filtered row");
  const filtered=await tableExport();
  assert.equal(filtered.Sheets["样品统计表"].A4.v,"样品甲");
  assert.equal(filtered.Sheets["样品统计表"].A5,undefined);
  await evaluate(()=>{
    const input=document.querySelector('input[aria-label="搜索统计样品"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"");
    input.dispatchEvent(new Event("input",{bubbles:true}));input.closest("details").open=false;
  });
  await click("批量统计");
  await expectText(".hplc-trend-svg", "样品编号");
  await click("柱状图");
  await until(()=>evaluate(()=>!!document.querySelector('svg[data-chart="bar"] rect[data-sample]')),"batch bars");
  await click("分组对比");
  await until(()=>evaluate(()=>!!document.querySelector('select[aria-label="统计图类型"]')),"comparison");
  await click("统计表格");
  await until(() => evaluate(() => !!document.querySelector('input[aria-label="选择统计表文件"]')), "sheet picker");
  const selectTable=async id=>evaluate(id=>{
    const select=document.querySelector('select[aria-label="HPLC 数据选择"]');
    select.value=id;select.dispatchEvent(new Event("change",{bubbles:true}));
  },id);
  const hasReference=await evaluate(()=>!!document.querySelector('option[value="ref:0"]'));
  if(hasReference){
    for(const [i,count] of [[0,92],[1,137]]){
      await selectTable("ref:"+i);
      await until(()=>evaluate(count=>document.querySelectorAll('.hplc-workbook-grid tbody tr').length===count,count),"reference samples");
      await capture("sheet-"+i);
      const file=await tableExport();
      const label=await evaluate(()=>document.querySelector(".hplc-workbook-grid").getAttribute("aria-label"));
      assert.deepEqual(file.SheetNames,[label]);
      assert.equal(file.Sheets[label].A4.v,await evaluate(()=>document.querySelector('[data-cell="A4"]').textContent));
      assert.equal(file.Sheets[label]["!merges"].length,5);
      assert.equal(XLSX.utils.decode_range(file.Sheets[label]["!ref"]).e.r+1,count+3);
      await click("批量统计");
      await until(()=>evaluate(()=>!!document.querySelector(".hplc-trend-svg")),"reference trends");
      await capture("line-"+i);
      await click("柱状图");
      await until(()=>evaluate(()=>!!document.querySelector('svg[data-chart="bar"] rect[data-sample]')),"sheet bar chart");
      await capture("bar-"+i);
      await click("散点图");
      await until(()=>evaluate(()=>!!document.querySelector('.hplc-trend-svg[aria-label="指标相关性"] circle')),"paired scatter");
      await capture("scatter-"+i);
      await click("分组对比");
      await until(()=>evaluate(()=>document.querySelectorAll('table[aria-label="工作表分组统计"] tbody tr').length>0),"sheet group comparison");
      await capture("groups-"+i);
      await click("折线图");
      await click("统计表格");
      assert.equal(await evaluate(()=>document.querySelector('select[aria-label="HPLC 数据选择"]').value),"ref:"+i);
    }
    console.log("PASS built-in 92 and 137 row sheets, XLSX headers, sheet selection across plots and return");
  }

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["样品编号", "产率 (%)", "来源文件"],
    ["样品甲", 126.25, "报告/样品-02.pdf"],
    ["样品乙", 75, "报告/样品-01.pdf"],
  ]), "合成样例");
  const encoded = XLSX.write(book, { type: "base64", bookType: "xlsx" });
  await evaluate((data) => {
    const picker = document.querySelector('input[aria-label="选择统计表文件"]');
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(data), (character) => character.charCodeAt(0))], "合成统计.xlsx"));
    picker.files = files.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  }, encoded);
  await expectText("table[aria-label=合成样例]", "126.25");
  const remote=await tableExport();
  assert.equal(remote.Sheets["合成样例"].B2.v,126.25);
  assert.equal(remote.Sheets["合成样例"].B2.s.fgColor.rgb,"FDE5E2");
  await click("批量统计");
  await expectText(".hplc-trend-svg", "来源文件");
  await expectText('.hplc-trend-svg circle[data-anomaly=true][data-sample="样品-02.pdf"]', "126.25");
  assert.equal(await evaluate(() => document.querySelector('[aria-label="查看曲线文件"] option')?.textContent), "1 · 样品-02.pdf");
  await click("柱状图");
  await expectText('rect[data-anomaly=true][data-sample="样品-02.pdf"]',"126.25");
  await selectTable(await evaluate(()=>document.querySelector('option[value^="batch:"]').value));
  await expectText(".hplc-trend-svg","样品编号");
  await click("统计表格");await expectText(".hplc-worksheet", "样品乙");
  console.log("PASS real one-click XLSX, unified table/plot navigation, batch comparison, CSV, worksheet file order and anomalies.");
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
