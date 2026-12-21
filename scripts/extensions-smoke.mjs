import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
export async function extensionChecks({
  run,
  click,
  input,
  wait,
  win,
  has,
  mock,
  directory,
  dialog,
  send,
  fresh,
  done,
}) {
  const second = process.argv.includes("--account-reopen");
  const folder = join(directory, "workspace");
  const example = join(folder, "my-tools.illuminate.mjs");
  const project = "default-workspace";
  const confirmations = [];
  let accept = true,
    modelCalls = 0;
  const original = dialog.showMessageBox;
  dialog.showMessageBox = async (w, options) => {
    if (options.title !== "illuminate · 本地工具") return original(w, options);
    confirmations.push(options.message);
    return { response: accept ? 1 : 0, checkboxChecked: false };
  };
  dialog.showOpenDialog = async (w, options) => ({
    canceled: false,
    filePaths: [options.properties?.includes("openDirectory") ? folder : example],
  });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: example });
  const shot = async (name) => {
    const out = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if (!out) return;
    await pause(430);
    await writeFile(join(out, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const button = async (scope, text) => {
    await wait(
      () =>
        run(
          (s, t) => {
            const el = Array.from(document.querySelectorAll(s + " button:enabled")).find(
              (e) => e.textContent.trim() === t && e.checkVisibility(),
            );
            el?.click();
            return !!el;
          },
          scope,
          text,
        ),
      text,
    );
    await pause(100);
  };
  const open = async () => {
    await click(".sidebar-footer button");
    await button(".settings-tabs", "工具扩展");
    await has(".extension-settings");
  };
  const close = async () => {
    await click(".settings-header .icon-button");
    await wait(() => run(() => !document.querySelector(".settings-dialog")), "closed");
  };
  const list = () => run((id) => window.illuminate.extensions.list(id), project);
  const response = () =>
    run(() => Array.from(document.querySelectorAll(".conversation-message")).at(-1)?.innerText ?? "");
  mock("ai:generate", async (_, system, messages) => {
    modelCalls++;
    if (system.includes("意图路由")) return JSON.stringify({ kind: "answer" });
    const context = messages.map((m) => m.content).join("\n");
    assert(!context.includes(directory));
    if (messages.at(-1).content.startsWith("工具 mcp_")) {
      assert.match(messages.at(-1).content, /平均值.{1,3}9/);
      return "根据扩展返回的统计结果，平均值为 9。";
    }
    const found = context.match(/"tool":"(mcp_[a-f0-9]{24})","name":"quick_stats"/);
    assert(found, "project tool descriptor missing");
    return JSON.stringify({ action: "tool", tool: found[1], arguments: { values: [7, 9, 11] } });
  });
  if (second) {
    const rows = await list();
    assert.equal(rows.length, 2);
    assert(rows.every((row) => row.state === "offline" && !row.tools.length));
    assert.equal(confirmations.length, 0);
    await open();
    await has(".ext-card");
    await button(".ext-card", "连接");
    await has(".ext-tool");
    assert((await list())[0].tools.find((t) => t.name === "quick_stats").enabled);
    await button(".ext-card", "断开");
    await wait(async () => (await list())[0].state === "offline", "offline");
    await close();
    console.log(
      "PASS cold restart has no active tools or auto-execution, explicit reconnect restores grants, disconnect",
    );
    return;
  }
  await mkdir(folder);
  await writeFile(join(folder, "numbers.py"), "print('PY_CHECK',sum([3,4,5]))\n");
  await writeFile(join(folder, "demo.mjs"), "console.log('JS_CHECK', Math.max(1,18))\n");
  await click(".composer-workspace .local-folder-trigger:enabled");
  await has(".local-item");
  await click(".local-sheet [aria-label=关闭]");
  await open();
  await button(".extension-settings", "体验示例");
  await has(".ext-tool");
  let rows = await list();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].tools.length, 2);
  assert(rows[0].tools.every((t) => !t.enabled));
  await click('[aria-label="启用 快速统计"]:enabled');
  await wait(async () => (await list())[0].tools[0].enabled, "grant stored");
  await shot("extensions");
  await click(".ext-tool summary");
  await button(".ext-tool", "试运行");
  await has(".ext-output");
  assert.match(await run(() => document.querySelector(".ext-output").textContent), /平均值.{1,3}5/);
  assert.equal(modelCalls, 0);
  await shot("extensions-test");
  await button(".extension-settings", "保存插件模板");
  assert.match(await readFile(example, "utf8"), /export const tools/);
  await button(".extension-settings", "添加本地服务");
  await wait(async () => (await list()).filter((r) => r.state === "connected").length === 2, "custom plugin");
  rows = await list();
  assert.notEqual(rows[0].tools[0].key, rows[1].tools[0].key);
  assert.equal(await run(async () => (await window.illuminate.extensions.list("another-project")).length), 0);
  assert(
    await run(
      () =>
        document.querySelector(".extension-settings").scrollWidth <=
        document.querySelector(".extension-settings").clientWidth + 1,
    ),
  );
  await close();
  await fresh();
  await send('/mcp quick_stats {"values":[4,6,8]}');
  await done(1);
  assert.match(await response(), /平均值.{1,3}6/);
  assert.equal(modelCalls, 0);
  await fresh();
  await send("使用我的快速统计扩展计算 7、9、11 的平均数");
  await done(1);
  assert.match(await response(), /平均值为 9/);
  assert(modelCalls >= 2);
  await shot("extensions-chat");
  const before = modelCalls;
  await fresh();
  accept = false;
  await send('/mcp quick_stats {"values":[1,2]}');
  await done(1);
  assert.match(await response(), /已取消/);
  accept = true;
  await send("/run numbers.py");
  await done(2);
  assert.match(await response(), /PY_CHECK 12/);
  await send("/run demo.mjs");
  await done(3);
  assert.match(await response(), /JS_CHECK 18/);
  assert.equal(modelCalls, before);
  await shot("extensions-scripts");
  await fresh();
  await send('在后台 /mcp quick_stats {"values":[3,9]}');
  await has('.desk-panel[open] [data-state="draft"]');
  const count = confirmations.length;
  await click(".desk-footer .desk-primary:enabled");
  await has('.desk-panel[open] [data-state="complete"]');
  assert.equal(confirmations.length, count + 1);
  assert.match(await run(() => document.querySelector(".desk-body").textContent), /平均值.{1,3}6/);
  assert.equal(modelCalls, before);
  console.log(
    "PASS real MCP discovery, plugin export/import, per-project grants, model fixture, approval, local scripts and task execution",
  );
}
