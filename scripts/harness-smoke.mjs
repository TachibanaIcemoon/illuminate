import { strict as assert } from "node:assert";
import { setTimeout as delay } from "node:timers/promises";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Two real Electron processes share only the harness's disposable profile.
// The paper service and model are replaced. Calculation and persistence use IPC.
export async function harnessChecks({
  run,
  mock,
  has,
  click,
  done,
  fresh,
  wait,
  win,
  input,
  send,
  drop,
  dialog,
  directory,
}) {
  const reopening = process.argv.includes("--reopen-harness");
  const queries = [],
    models = [];
  const fixture = (start, n) =>
    Array.from({ length: n }, (_, i) => ({
      id: "sample-" + (start + i),
      title: "锂电池材料性能研究 · 测试样本 " + (start + i),
      doi: "10.1234/example." + (start + i),
      abstract: "合成的测试摘要，不是实际出版物。",
      year: 2025,
      verified: { doiVerified: true, verifiedSources: ["fixture"] },
    }));
  const shot = async (name) => {
    const output = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if (!output) return;
    await delay(425);
    await writeFile(join(output, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const press = async (name) => {
    await wait(
      () =>
        run((t) => {
          const b = [...document.querySelectorAll("dialog[open] button:enabled")].find(
            (b) => b.innerText.trim() === t,
          );
          b?.click();
          return !!b;
        }, name),
      name,
    );
    await delay(100);
  };
  const select = async (label, value) => {
    await has('[aria-label="' + label + '"]:enabled');
    await run(
      (label, value) => {
        const el = document.querySelector('[aria-label="' + label + '"]');
        if (!el || el.disabled) throw Error(label);
        el.value = value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      },
      label,
      value,
    );
    await delay(90);
  };
  const closed = () => click('[aria-label="关闭任务中心"]');
  const state = (s) => has('.desk-panel[open] [data-state="' + s + '"]');
  const review = () => run(() => document.querySelector(".desk-panel[open] .desk-body")?.innerText ?? "");
  const status = () =>
    run(() => document.querySelector(".desk-panel[open] .desk-body [data-state]")?.dataset.state);
  const confirm = () => click(".desk-footer .desk-primary:enabled");
  const plan = async (goal, mode = "persistent") => {
    await fresh();
    await select("执行模式", mode);
    await send(goal);
    await state("draft");
    await done(1);
  };
  mock("ai:cancel", async () => {});
  mock("ai:generate", async (_, system, msg, _limit, _p, _format, scope, meter) => {
    models.push({ scope, system });
    const text = system.includes("不超过三组")
      ? JSON.stringify({ terms: ["battery materials", "https://example.invalid"] })
      : "已检查回执，样本为本机测试数据，仍需人工确认。";
    return meter ? { text, usage: { input: 113, output: 26, estimated: false } } : text;
  });
  mock("literature:search", async (_, payload) => {
    queries.push(payload.query);
    if (!reopening && queries.length > 1) return await new Promise(() => {});
    if (!reopening) return { records: fixture(0, 16), warnings: [] };
    if (queries.length === 1) return { records: fixture(12, 9), warnings: [] };
    if (payload.query === "新词" || payload.query === "battery materials")
      return { records: fixture(1, 22), warnings: [] };
    return { records: fixture(0, 2), warnings: [] };
  });
  win.setContentSize(1420, 930);
  await delay(540);
  if (!reopening) {
    await plan("检索 20 篇锂电池文献，不足 20 篇就换关键词补检，最后整理报告");
    assert.equal(queries.length + models.length, 0);
    assert.equal(await run(() => document.querySelector('[aria-label="目标篇数"]').value), "20");
    await shot("plan");
    await confirm();
    await wait(() => queries.length === 2, "second query pending");
    await wait(async () => (await review()).includes("16/20"), "saved first pass");
    await shot("working");
    await closed();
    await has(".run-inline[data-run=running]");
    await shot("chat");
    assert.equal(models.length, 0);
    console.log(
      "PASS explicit approval, 16 of 20 persisted, app exits with next request still pending",
      queries,
    );
    return;
  }
  await click(".desk-launch");
  await click(".desk-job");
  await state("paused");
  assert.equal(queries.length, 0);
  assert.match(await review(), /16\/20/);
  await shot("restart");
  await press("确认继续");
  await state("complete");
  assert.equal(queries.length, 1);
  assert.notEqual(queries[0], "锂电池");
  assert.match(await review(), /20\/20/);
  assert.equal(models.length, 3);
  assert.equal(
    await run(
      () =>
        document.querySelectorAll(".desk-step:first-of-type .desk-sources b").length ||
        document.querySelector(".desk-step .desk-sources")?.children.length,
    ),
    20,
  );
  await shot("verified");
  const capture = await run(async () => {
    const old = URL.createObjectURL,
      click = HTMLAnchorElement.prototype.click;
    let pending;
    try {
      URL.createObjectURL = (blob) => {
        pending = blob;
        return old.call(URL, blob);
      };
      HTMLAnchorElement.prototype.click = () => {};
      const b = [...document.querySelectorAll(".desk-panel[open] button")].find(
        (x) => x.innerText.trim() === "导出题录 Excel",
      );
      b.click();
      for (let i = 0; i < 60 && !pending; i++) await new Promise((ok) => setTimeout(ok, 30));
      const bytes = new Uint8Array(await pending.arrayBuffer());
      const decoded = new TextDecoder().decode(bytes);
      return [
        bytes[0],
        bytes[1],
        decoded.includes("10.1234/example.19"),
        decoded.includes("10.1234/example.20"),
      ];
    } finally {
      URL.createObjectURL = old;
      HTMLAnchorElement.prototype.click = click;
    }
  });
  assert.deepEqual(capture, [80, 75, true, false]);
  console.log("PASS actual citation XLSX contains exactly the accepted range");
  await click(".run-log summary");
  await shot("log");
  await closed();
  console.log("PASS fresh process resumed with confirmation, no replay, exactly 20 unique records", queries);
  await plan("只查 20 篇锂电池文献");
  await confirm();
  await state("partial");
  assert.match(await review(), /2\/20/);
  await shot("gap");
  await input('[aria-label="补充检索词"]', "新词");
  await confirm();
  await state("complete");
  assert.equal(models.length, 3);
  assert.equal(queries.at(-1), "新词");
  await closed();
  console.log("PASS incomplete state, manual extension and no AI call for literature only");
  await plan("Python 复算：积分 x^2; 0; 1");
  await confirm();
  await state("complete");
  assert.match(await review(), /0\.33333/);
  await shot("python");
  await closed();
  await plan("Python 数值单元：values = [12, 15, 18]\nmean(values)\nstdev(values)");
  await confirm();
  await state("complete");
  assert.match(await review(), /第 2 行 = 15/);
  assert.match(await review(), /第 3 行 = 3/);
  await shot("cell");
  await closed();
  await plan("Python 复算：求导 x^2; 3");
  await confirm();
  await state("complete");
  assert.match(await review(), /导数 = 6/);
  await closed();
  await plan("Python 复算：求根 x^2=4");
  await confirm();
  await state("complete");
  assert.match(await review(), /实根/);
  await closed();
  console.log("PASS actual numeric Python cell and independent derivative and root checks");
  await fresh();
  await drop(
    [1, 2].map((i) => ["Test-0" + i + ".csv", "Sample,RT (min),Peak Area\nTest-0" + i + ",1.2," + i * 21]),
  );
  await done(1);
  await has(".conversation-message .hplc-card");
  await select("执行模式", "agent");
  await send("仅本地核对 HPLC 批次");
  await state("draft");
  const n = models.length;
  await confirm();
  await wait(async () => ["partial", "complete"].includes(await status()), "HPLC batch audit");
  assert.match(await review(), /1\/1 个关联批次/);
  assert.equal(models.length, n);
  assert.match(await review(), /报告 2 份，有效峰 2 个/);
  const originalSave = dialog.showSaveDialog;
  const saved = join(directory, "harness-validated-batch.xlsx");
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: saved });
    await press("导出 Excel");
    await wait(async () => {
      const data = await readFile(saved).catch(() => null);
      return data && data[0] === 80 && data[1] === 75 && data.length > 1000;
    }, "XLSX file");
  } finally {
    dialog.showSaveDialog = originalSave;
  }
  await shot("hplc");
  await closed();
  console.log("PASS Python integral, two HPLC reports and peaks, audited batch XLSX export");
  await plan("只查 20 篇锂电池文献");
  await click('.run-options:has([aria-label="文献必含词"]) summary');
  await click('[aria-label="建议新词"]');
  await confirm();
  await state("partial");
  await has(".run-hints button");
  assert(!queries.includes("battery materials"));
  await shot("suggested");
  await click(".run-hints button");
  assert(!queries.includes("battery materials"));
  await confirm();
  await state("complete");
  assert.equal(queries.at(-1), "battery materials");
  await closed();
  console.log("PASS model suggestion held until manual selection and confirmation");
  const numModels = models.length;
  await fresh();
  await send("在后台只查 2 篇锂电池文献");
  await state("draft");
  await confirm();
  await state("complete");
  assert.equal(models.length, numModels);
  await press("任务技能");
  await click('[aria-label="启用检索文献"]');
  await shot("tasks");
  await closed();
  await plan("只查 2 篇锂电池文献");
  const prior = queries.length;
  await confirm();
  await has(".desk-panel[open] [role=alert]");
  assert.match(await run(() => document.querySelector(".desk-panel[open] [role=alert]").innerText), /停用/);
  assert.equal(queries.length, prior);
  await press("任务技能");
  await click('[aria-label="启用检索文献"]');
  await closed();
  await plan("只查 2 篇锂电池文献");
  win.setContentSize(1024, 680);
  await run(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await delay(350);
  await shot("compact-dark");
  const fits = await run(() => {
    const dialog = document.querySelector(".desk-panel[open]");
    const footer = dialog.querySelector(".desk-footer .desk-primary").getBoundingClientRect();
    const body = dialog.querySelector(".desk-body");
    return [body.scrollWidth <= body.clientWidth + 2, footer.top > 0, footer.bottom < innerHeight];
  });
  assert.deepEqual(fits, [true, true, true]);
  await run(() => {
    document.documentElement.dataset.theme = "light";
  });
  win.setContentSize(1420, 930);
  await closed();
  console.log("PASS direct plan phrasing, disabled task rejected before network and compact dark layout");
  await plan("整理项目资料");
  await click(".run-options summary");
  await input('[aria-label="费用上限"]', "0.03");
  await shot("limits");
  await confirm();
  await has(".desk-panel [role=alert]");
  assert.match(await run(() => document.querySelector(".desk-panel[open]").innerText), /填写模型单价/);
  await shot("budget");
  await closed();
  await fresh();
  await click('[aria-label="选择技能"]');
  await run(() => [...document.querySelectorAll(".conversation-skill-picker header button")]
    .find(button=>button.textContent.trim()==="浏览全部").click());
  await has('.skill-catalogue-row[data-skill="calculator"]');
  await click('.skill-catalogue-row[data-skill="calculator"] [role=switch]');
  await shot("skills");
  await fresh();
  await send("/calculator 计算 5+7");
  await wait(
    () => run(() => document.querySelector(".conversation-messages")?.innerText.includes("已停用")),
    "direct skill block",
  );
  assert.equal(models.length, numModels);
  console.log("PASS preflight cost guard and project skill permission");
}
