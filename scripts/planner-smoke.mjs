import assert from "node:assert/strict";
import { mkdir, readFile, writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

// Real directory, terminal, change review, project store and two processes.
// Only the model and the folder picker are synthetic.
export async function plannerChecks({ run, click, has, wait, win, mock, fresh, send, dialog, directory }) {
  const folder = join(directory, "Demo");
  const reopened = process.argv.includes("--account-reopen");
  const report = join(folder, "周报.md");
  const code = join(folder, "sum.cjs");
  const executions = async () => readFile(join(folder, "calls.txt"), "utf8").catch(() => "");
  const snap = async (name) => {
    const out = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if (!out) return;
    await pause(370);
    await writeFile(join(out, "planner-" + name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const task = "先读 README，再运行测试，最后修复失败项";
  const approve = ".local-sheet footer .primary-button:enabled";
  const start = () => click(".desk-footer .desk-primary:enabled");
  const close = () => click('[aria-label="关闭任务中心"]');
  const state = (expected) => has('.desk-body [data-state="' + expected + '"]');
  const plan = async (q, actions) => {
    await fresh();
    await send(q);
    await has(".desk-panel[open] .plan-scope");
    await wait(() => run(() => !!document.querySelector(".desk-footer .desk-primary:enabled")), "plan ready");
    assert.deepEqual(
      await run(() => Array.from(document.querySelectorAll(".desk-step select"), (s) => s.value)),
      actions,
    );
  };
  const calls = [];
  let parallel = 0,
    peak = 0;
  mock("ai:cancel", async () => {});
  mock("ai:generate", async (_, system, messages, max, progress, format, scope, meter) => {
    if (system.includes("通用任务规划器")) {
      const plan = JSON.parse(messages[0].content).draft;
      assert.deepEqual(
        plan.map((p) => p.action),
        ["file", "delegate", "delegate", "delegate"],
      );
      assert(!messages[0].content.includes("TESTING-README"));
      plan[1].role = "入门体验";
      plan[2].role = "运行条件";
      const text = JSON.stringify({ steps: plan });
      return meter ? { text, usage: { input: 40, output: 24, estimated: false } } : text;
    }
    assert(system.includes("独立执行者"), "unexpected scientific dispatch");
    assert(scope?.startsWith("desk-"));
    const text = messages.map((m) => m.content).join("\n");
    calls.push(text);
    const give = (text) => (meter ? { text, usage: { input: 40, output: 24, estimated: false } } : text);
    if (text.includes("入门体验") || text.includes("运行条件")) {
      assert.match(text, /TESTING-README/);
      if (text.includes("整合各角色")) return give("两个角度均已核对。");
      return give(text.includes("入门体验") ? "入门体验良好。" : "运行条件齐全。");
    }
    if (system.includes("edit_project_file")) {
      assert.match(text, /退出码 1/);
      assert.match(text, /TESTING-README/);
      if (!text.includes("只读工具返回的数据"))
        return give(
          JSON.stringify({ action: "tool", tool: "read_project_file", arguments: { path: "sum.cjs" } }),
        );
      assert.match(text, /a - b/);
      return give(
        JSON.stringify({
          action: "tool",
          tool: "edit_project_file",
          arguments: { path: "sum.cjs", oldText: "a - b", newText: "a + b" },
        }),
      );
    }
    if (text.includes("独立分析")) {
      assert(text.includes("NORTH-72") !== text.includes("SOUTH-39"), "one worker saw sibling input");
      peak = Math.max(peak, ++parallel);
      await pause(350);
      parallel--;
      return give(text.includes("NORTH-72") ? "北区交付 72 项。" : "南区交付 39 项。");
    }
    if (text.includes("北区交付")) {
      assert.match(text, /南区交付 39/);
      return give("北区比南区多 33 项。");
    }
    assert.match(text, /核对交付时间/);
    return give(
      text.includes("按任务要求撰写") ? "# 本周进度\n\n周三核对交付时间。" : "待办 · 周三核对交付时间。",
    );
  });
  if (!reopened) {
    await mkdir(folder);
    for (const [file, content] of Object.entries({
      "README.md": "TESTING-README\nRun the test suite.",
      "package.json": JSON.stringify({ name: "demo", private: true, scripts: { test: "node check.cjs" } }),
      "check.cjs":
        "require('node:fs').appendFileSync('calls.txt','x'); require('node:assert/strict').equal(require('./sum.cjs')(4,2),6); console.log('sum passed')",
      "sum.cjs": "module.exports=(a,b)=>a - b;",
      "会议记录.md": "周三需要核对交付时间。",
      "north.txt": "NORTH-72",
      "south.txt": "SOUTH-39",
    }))
      await writeFile(join(folder, file), content);
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    await click(".composer-workspace .local-folder-trigger");
    await has(".local-item");
    await click(".local-sheet [aria-label=关闭]");
    await plan("分别总结 north.txt 和 south.txt，最后对比差异", [
      "file",
      "file",
      "delegate",
      "delegate",
      "delegate",
    ]);
    assert.equal(calls.length, 0);
    await snap("branches");
    await start();
    await state("complete");
    assert.equal(peak, 2);
    assert.equal(calls.length, 3);
    assert.match(await run(() => document.querySelector(".desk-body").innerText), /多 33 项/);
    await close();
    await plan("请用多个智能体从内容和结构两个角度审查 README", ["file", "delegate", "delegate", "delegate"]);
    await run(() =>
      Array.from(document.querySelectorAll(".desk-body button"))
        .find((b) => b.innerText === "AI 规划")
        .click(),
    );
    await wait(
      () => run(() => document.querySelector('[aria-label="第 2 步角色"]')?.value === "入门体验"),
      "fresh role assignments",
    );
    await snap("roles");
    await start();
    await state("complete");
    assert.match(await run(() => document.querySelector(".desk-body").innerText), /两个角度均已核对/);
    await close();
    await plan("先整理会议记录，再提取待办，最后写入周报", ["file", "delegate", "delegate", "write"]);
    await start();
    await has(approve);
    await assert.rejects(stat(report), { code: "ENOENT" });
    assert.match(await run(() => document.querySelector(".local-diff").innerText), /周三核对交付时间/);
    await click(approve);
    await state("complete");
    assert.match(await readFile(report, "utf8"), /周三核对交付时间/);
    await snap("report");
    await close();
    await plan(task, ["file", "command", "patch", "command"]);
    await snap("code");
    await start();
    await has(approve);
    assert.equal(await executions(), "");
    assert.match(await run(() => document.querySelector(".local-preview").innerText), /npm test/);
    await click(approve);
    await has(".local-sheet .removed");
    assert.equal(await executions(), "x");
    await click(".local-sheet footer .secondary-button");
    await state("paused");
    assert.match(await readFile(code, "utf8"), /a - b/);
    console.log(
      "PASS isolated parallel roles, real meeting file and approved weekly report, npm test failed, rejected diff paused",
    );
    return;
  }
  await pause(300);
  assert.equal(calls.length, 0);
  assert.equal(await executions(), "x");
  await click(".desk-launch");
  await has(".desk-job");
  await wait(
    () =>
      run((q) => {
        const b = Array.from(document.querySelectorAll(".desk-job")).find((x) => x.innerText.includes(q));
        b?.click();
        return !!b;
      }, task),
    "reopen code job",
  );
  await state("paused");
  await start();
  await has(".local-sheet .removed");
  assert.equal(await executions(), "x");
  await click(approve);
  await has(".local-sheet .local-preview");
  assert.equal(await readFile(code, "utf8"), "module.exports=(a,b)=>a + b;");
  await click(approve);
  await state("complete");
  assert.equal(await executions(), "xx");
  assert.equal(calls.length, 2);
  assert.match(await run(() => document.querySelector(".plan-scope").innerText), /修复后复测通过/);
  assert.match(await run(() => document.querySelector(".desk-body").textContent), /sum passed/);
  await snap("verified");
  await close();
  await plan(task, ["file", "command", "patch", "command"]);
  await start();
  await has(approve);
  await click(approve);
  await state("complete");
  assert.equal(await executions(), "xxx");
  assert.equal(calls.length, 2);
  assert.match(await run(() => document.querySelector(".desk-body").textContent), /无需重测/);
  console.log(
    "PASS no automatic replay on restart, manual resume, real single-file diff and test rerun, green run skipped edits",
  );
}
