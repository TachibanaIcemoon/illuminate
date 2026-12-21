import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
export async function studioChecks({ run, click, has, input, send, wait, win, mock, directory }) {
  let calls = 0;
  const exportFile = async (name, action) => {
    const path = join(directory, name);
    let saved = "";
    win.webContents.session.once("will-download", (_event, item) => {
      item.setSavePath(path);
      item.once("done", (_event, state) => {
        saved = state;
      });
    });
    await action();
    await wait(() => !!saved, "export " + name);
    assert.equal(saved, "completed");
    return readFile(path);
  };
  mock("ai:generate", () => {
    calls++;
    throw Error("unexpected provider call");
  });
  const shot = async (name) => {
    await delay(450);
    const output = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if (output) await writeFile(join(output, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const text = async (root, name) => {
    await wait(
      () =>
        run(
          (q, t) => {
            const b = [...document.querySelectorAll(q + " button:enabled")].find(
              (b) => b.textContent.trim() === t,
            );
            if (!b) return false;
            b.click();
            return true;
          },
          root,
          name,
        ),
      name,
    );
    await delay(170);
  };
  const pick = (name) => text(".personal-dialog", name);
  const close = () => click(".personal-dialog .pt-close");
  const select = async (q, value) => {
    await has(q);
    await run(
      (q, value) => {
        const el = document.querySelector(q);
        el.value = value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      q,
      value,
    );
    await delay(180);
  };
  const shortcut = async (code) =>
    run(
      (code) =>
        window.dispatchEvent(
          new KeyboardEvent("keydown", { ctrlKey: true, key: code, code, bubbles: true, cancelable: true }),
        ),
      code,
    );
  const heading = ".personal-dialog input[maxlength='24']";
  const primary = ".personal-dialog .pt-primary";
  const open = async (id) => {
    await click(".toolbox-trigger");
    await has("#sidebar-tools[open]");
    await click('[data-tool="' + id + '"]');
  };
  await send("创建一个叫「双因素对照」的工具，输入温度和时间，比较每组参数");
  await has(heading);
  await click(".studio-fields summary");
  await select('[aria-label="温度输入类型"]', "series");
  await input('[aria-label="温度单位"]', "℃");
  await select('[aria-label="时间输入类型"]', "series");
  await click(primary);
  await send("用「双因素对照」温度=25,50,75；时间=1,2,3");
  await has(".personal-dialog pre");
  assert.match(
    await run(() => document.querySelector(".personal-dialog pre").textContent),
    /25, 50, 75 ℃[\s\S]*1, 2, 3/,
  );
  await shot("parameters");
  await pick("编辑");
  await input(heading, "变更后的名称");
  await click(primary);
  await click('.home-pin[title="变更后的名称"]');
  await pick("编辑");
  await select('[aria-label="恢复旧版本"]', "0");
  assert.equal(await run((q) => document.querySelector(q).value, heading), "双因素对照");
  await click(primary);
  await click(".toolbox-trigger");
  await click(".launch-new");
  await shot("studio");
  await pick("反应动力学拟合");
  await click(primary);
  await has('[aria-label="编辑反应动力学拟合"]');
  await click(".launch-close");
  await click('.home-pin[title="反应动力学拟合"]');
  await pick("载入示例");
  await has(".studio-plot svg");
  await shot("kinetics");
  assert.match(await run(() => document.querySelector(".studio-stack").innerText), /最高 · 一级/);
  const xlsx = await exportFile("models.xlsx", () => pick("导出 Excel"));
  const XLSX = await import("xlsx");
  const check = XLSX.read(xlsx);
  const grid = XLSX.utils.sheet_to_json(check.Sheets[check.SheetNames[0]], { header: 1 });
  assert.equal(grid.length, 4);
  assert.equal(grid[2][0], "一级");
  assert.ok(Math.abs(grid[2][1] - 0.2) < 0.003);
  for (const [ext, magic] of [
    ["SVG", "<svg"],
    ["PNG", "89504e47"],
    ["PDF", "%PDF"],
    ["TIFF", "49492a00"],
  ]) {
    await select('[aria-label="图片格式"]', ext);
    const raw = await exportFile("figure." + ext.toLowerCase(), () => pick("导出图"));
    assert(raw.length > 700);
    assert(raw.subarray(0, 4).toString(ext === "PNG" || ext === "TIFF" ? "hex" : "ascii") === magic);
  }
  const script = (await exportFile("fit.py", () => pick("导出 Python"))).toString("utf8");
  assert.match(script, /for order in/);
  assert.match(script, /RMSE/);
  console.log("PASS workbook readback, SVG, PNG, PDF, TIFF, reproducible numeric script");
  await click(".studio-source summary");
  await input('[aria-label="粘贴原始数据"]', "t,c\n0,4\n1,3\n2,2\n3,1");
  await pick("读取表格");
  await has(".studio-plot svg");
  assert.match(await run(() => document.querySelector(".studio-stack").innerText), /最高 · 零级/);
  await close();
  await send("创建一个密度工具，输入质量和体积，公式是质量/体积");
  await pick("试用界面");
  await input('[aria-label="质量"]', "10,15,30");
  await input('[aria-label="体积"]', "5");
  await has(".studio-plot");
  assert.deepEqual(
    await run(() =>
      [...document.querySelectorAll(".studio-table tbody td:last-child")].map((t) => t.textContent),
    ),
    ["2", "3", "6"],
  );
  await shot("formula");
  await close();
  await send("帮我创建一个全因子条件矩阵工具");
  await pick("试用界面");
  await input('[aria-label="取值1"]', "25,50,75");
  await input('[aria-label="取值2"]', "1,2,3");
  assert.equal(await run(() => document.querySelectorAll(".studio-table tbody tr").length), 9);
  await shot("matrix");
  await select('[aria-label="矩阵组合方式"]', "1");
  assert.equal(await run(() => document.querySelectorAll(".studio-table tbody tr").length), 3);
  await close();
  await send("创建一个 Python 数值笔记本工具");
  await pick("试用界面");
  await pick("载入示例");
  await pick("运行全部");
  await wait(
    () => run(() => document.querySelector(".studio-cell pre")?.innerText.includes("= 3")),
    "Python result",
  );
  await shot("notebook");
  await close();
  await input(".conversation-composer textarea", "");
  await open("calculator");
  await has(".workspace-tabs");
  await shot("tabs");
  await click('[data-edge-trigger="assistant"]');
  await input(".workspace-ai-dock-composer-form textarea", "独立窗口草稿");
  await click('[aria-label="在独立窗口打开 AI 助手"]');
  const { BrowserWindow } = (await import("electron")).default;
  const popup = () => BrowserWindow.getAllWindows().find((w) => w.id !== win.id && !w.isDestroyed());
  await wait(
    () =>
      popup() &&
      popup().webContents.executeJavaScript(
        '!!document.querySelector(".workspace-ai-dock-composer-form textarea")',
      ),
    "detached assistant",
  );
  assert.equal(
    await popup().webContents.executeJavaScript(
      'document.querySelector(".workspace-ai-dock-composer-form textarea").value',
    ),
    "独立窗口草稿",
  );
  assert.equal(await popup().webContents.executeJavaScript("typeof require"), "undefined");
  await delay(500);
  const fits = () =>
    popup().webContents.executeJavaScript(
      '[".workspace-ai-dock-header",".workspace-ai-dock-messages",".workspace-ai-dock-composer"].every(s=>{const n=document.querySelector(s),r=n.getBoundingClientRect();return r.width>=innerWidth-26 && r.left>=0 && r.right<=innerWidth&&n.scrollWidth<=n.clientWidth+2})',
    );
  assert(await fits(), "detached controls fill their own window");
  if (process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR)
    await writeFile(
      join(process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR, "assistant.png"),
      (await popup().webContents.capturePage()).toPNG(),
    );
  popup().setContentSize(620, 700);
  await delay(400);
  assert(await fits(), "detached controls resize with the window");
  await popup()
    .webContents.executeJavaScript('document.querySelector("[aria-label=放回主窗口]").click()')
    .catch(() => {});
  await wait(() => !popup(), "assistant closed");
  await has(".workspace-ai-dock-composer-form textarea");
  assert.equal(
    await run(() => document.querySelector(".workspace-ai-dock-composer-form textarea").value),
    "独立窗口草稿",
  );
  await click('[data-edge-trigger="assistant"][aria-expanded=true]');
  console.log("PASS detached assistant, no Node integration, restored draft");
  await shortcut("BracketLeft");
  await has(".conversation-start");
  await shortcut("BracketRight");
  await has(".calc-workspace");
  await click(".workspace-tab:not([data-selected=true]) .tab-open");
  await click('button[aria-label="项目"]');
  await click('.rail-project-name[title="默认工作区"]');
  await has(".project-home");
  await text(".project-home", "设定目标");
  await input('[aria-label="项目研究目标"]', "比较动力学模型并复核样品数据");
  await text(".project-home", "保存目标");
  await wait(
    () => run(() => document.querySelector(".project-home h2")?.textContent.includes("比较动力学")),
    "goal",
  );
  await shot("project");
  assert.equal(calls, 0);
  await shortcut("KeyK");
  await input(".quick-find input", ">工作流");
  await click(".quick-find [aria-selected=true]");
  await has(".flow-presets");
  await shot("workflows");
  await click(".flow-presets button:first-child");
  await has(".flow-strip");
  await click(".flow-tools summary");
  await input('[aria-label="工作流名称"]', "周报复核");
  await select('[aria-label="运行周期"]', "7");
  await shot("schedule");
  await text(".flow-tools", "保存工作流");
  await has(".flow-list .desk-primary");
  await text(".flow-list", "暂停定时");
  await text(".flow-list", "恢复定时");
  await text(".flow-list", "使用工作流");
  await has(".flow-strip");
  await click('[aria-label="关闭任务中心"]');
  await shortcut("KeyN");
  await has(".conversation-start");
  await click(".toolbox-trigger");
  await has("#sidebar-tools[open]");
  await click(".launch-folder-drop");
  await input('[aria-label="工具文件夹名称"]', "数据工作");
  await click(".tf-grid input");
  await click(".tf-grid label:nth-child(2) input");
  await shot("tool-folders");
  await click(".tf-primary");
  await delay(360);
  assert.equal(await run(() => document.querySelectorAll(".launch-tile:not([hidden])").length), 2);
  await click(".launch-close");
  await shortcut("KeyK");
  await input(".quick-find input", ">新建工具");
  await click(".quick-find [aria-selected=true]");
  await has(".pt-description");
  await close();
  await run(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: ",",
        code: "Comma",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  await input('[aria-label="搜索设置"]', "语音");
  assert.equal(await run(() => document.querySelector(".settings-tabs").innerText.trim()), "快捷键");
  assert.equal(calls, 0);
  console.log("PASS folders, command palette, schedule/save/pause/reuse, settings search, no online model");

  console.log(
    "PASS series, editable units, history rollback, kinetic fitting, paired/product matrix, actual Python notebook, tabs, project goal",
  );
}
export async function migrationChecks({ mock, run, has, send, click, wait, win }) {
  let calls = 0;
  mock("ai:generate", () => {
    calls++;
    throw Error("unexpected request");
  });
  const key = "illuminate.personal-tools.v1";
  if (process.argv.includes("--upgrade-prepare")) {
    // Electron launched as a test host reports its own version. Verify the loaded archive itself.
    const archive = process.env.ILLUMINATE_QA_APP;
    assert.equal(JSON.parse(await readFile(join(archive, "package.json"), "utf8")).version, "0.24.1-alpha");
    assert(win.webContents.getURL().includes("app.asar/dist/"));
    await send("收藏图形计算器");
    await send("创建一个叫「历史模板」的工具，每次输入关键词，解释术语并举例");
    await click(".personal-dialog .pt-primary");
    await has('.home-pin[title="历史模板"]');
    await run((key) => {
      const list = JSON.parse(localStorage.getItem(key));
      list.items.push({ id: "user-damaged", title: "corrupt", template: "{{bad" });
      localStorage.setItem(key, JSON.stringify(list));
    }, key);
    console.log("PASS original v0.24.1 profile saved favorite and tool with one additional broken record");
  } else {
    await has('.home-pin[title="历史模板"]');
    await has('.home-pin[title="图形计算器"]');
    await click('.home-pin[title="历史模板"]');
    await has('[aria-label="关键词"]');
    await click(".personal-dialog .pt-close");
    await send("收藏论文阅读");
    await has('.home-pin[title="论文阅读"]');
    win.reload();
    await delay(900);
    await has('.home-pin[title="论文阅读"]');
    await has('.home-pin[title="历史模板"]');
    assert.equal(await run((key) => JSON.parse(localStorage.getItem(key)).items.length, key), 2);
    assert.equal(await run(() => document.querySelectorAll(".home-pin").length), 3);
    console.log("PASS v1 to IndexedDB, malformed entry isolated, fresh writes and restart, v1 untouched");
  }
  assert.equal(calls, 0);
}
