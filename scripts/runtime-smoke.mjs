import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Both processes use the stock desktop bridge, the real IndexedDB journal
// and the real graph. Only the provider and public paper service are fixtures.
export async function runtimeChecks({
  run,
  click,
  input,
  wait,
  win,
  has,
  mock,
  directory,
  done,
  fresh,
  send,
}) {
  const reopening = process.argv.includes("--account-reopen");
  let block = false,
    queries = 0,
    models = 0;
  mock("ai:cancel", async () => {});
  mock("ai:generate", async (_event, system) => {
    models++;
    if (system.includes("当前角色："))
      return JSON.stringify({
        summary: "合成证据核对完成",
        basis: "离线测试",
        evidenceIds: [],
        limitations: [],
        candidateKeys: [],
      });
    if (system.includes("意图路由")) return JSON.stringify({ kind: "answer" });
    return "QA_REPLY_PRIVATE";
  });
  mock("literature:search", async () => {
    queries++;
    if (block) return new Promise(() => {});
    return {
      records: [1, 2].map((i) => ({
        id: "test-" + i,
        title: "QA_ARTICLE_PRIVATE " + i,
        year: 2025,
        doi: "10.1234/qa." + i,
        abstract: "QA_ABSTRACT_PRIVATE",
        verified: { doiVerified: true },
      })),
      warnings: [],
    };
  });
  const shot = async (name) => {
    const dir = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if (!dir) return;
    await pause(440);
    await writeFile(join(dir, name + ".png"), (await win.webContents.capturePage()).toPNG());
  };
  const read = () =>
    run(async () => {
      const get = (r) =>
        new Promise((ok, fail) => {
          r.onsuccess = () => ok(r.result);
          r.onerror = () => fail(r.error);
        });
      const db = await get(indexedDB.open("illuminate.agent-runs.v1"));
      try {
        return await get(db.transaction("runs").objectStore("runs").getAll());
      } finally {
        db.close();
      }
    });
  const clickText = async (root, name) => {
    await wait(
      () =>
        run(
          (root, name) => {
            const b = [...document.querySelectorAll(root + " button:enabled")].find(
              (n) => n.textContent.trim() === name,
            );
            b?.click();
            return !!b;
          },
          root,
          name,
        ),
      name,
    );
    await pause(130);
  };
  const tab = async () => {
    await clickText(".desk-top nav", "运行记录");
    await has(".exec-history");
  };
  const exit = () => click('[aria-label="关闭任务中心"]');
  const show = async () => {
    await click(".desk-launch");
    await tab();
  };
  const stored = async (predicate) => wait(async () => predicate(await read()), "saved journal state");
  const check = async () => {
    const rows = await read();
    for (const row of rows) {
      assert.deepEqual(
        row.events.map((e) => e.seq),
        row.events.map((_, i) => i + 1),
      );
      assert.equal(row.events[0].type, "open");
      assert(
        !JSON.stringify(row).includes("_PRIVATE") &&
          !JSON.stringify(row).includes("样本标准差") &&
          !JSON.stringify(row).includes("锂电池"),
      );
      assert.equal(row.events.filter((e) => e.type === "end").length <= 1, true);
    }
    return rows;
  };
  const launch = async () => {
    await fresh();
    await send("在后台只查 2 篇锂电池文献");
    await has('.desk-panel[open] [data-state="draft"]');
    await click(".desk-footer .desk-primary:enabled");
  };
  if (!reopening) {
    await send("/calculator 计算 12+35");
    await done(1);
    await show();
    await has("[data-entry=chat][data-outcome=complete]");
    await exit();
    await fresh();
    await send("请用一句话解释样本标准差");
    await done(1);
    await fresh();
    await send("/research 比较两种数据拟合方法");
    await done(1);
    await show();
    await has("[data-entry=research][data-outcome=complete]");
    const trace = (await read()).find((r) =>
      r.events.some((e) => e.type === "plan" && e.path === "research"),
    );
    assert(trace);
    assert.equal(trace.events.filter((e) => e.type === "returned" && e.activity === "model").length, 6);
    await shot("run-team");
    await exit();
    await launch();
    await has('.desk-panel[open] [data-state="complete"]');
    await tab();
    await has("[data-owner=job][data-outcome=complete]");
    const first = await check();
    assert.ok(first.some((row) => row.events.some((e) => e.type === "returned" && e.activity === "lookup")));
    assert.ok(first.some((row) => row.events.some((e) => e.type === "returned" && e.activity === "model")));
    await has(".exec-attempt");
    assert.equal(await run(() => document.querySelectorAll(".exec-attempt option").length), 2);
    await click(".exec-details .exec-inline label input");
    await shot("run-history");
    win.setContentSize(1024, 690);
    await pause(525);
    assert(
      await run(() =>
        [
          ...document.querySelectorAll(".exec-history,.exec-controls,.desk-top,.exec-details,.exec-list"),
        ].every((el) => {
          const b = el.getBoundingClientRect();
          return (
            b.bottom <= innerHeight + 1 &&
            b.top >= 0 &&
            b.left >= 0 &&
            b.right <= innerWidth + 1 &&
            el.scrollWidth <= el.clientWidth + 3
          );
        }),
      ),
      "compact runtime layout",
    );
    await shot("run-small");
    win.setContentSize(1390, 850);
    await pause(500);
    const target = join(directory, "safe-trace.json");
    let status;
    win.webContents.session.once("will-download", (_, item) => {
      item.setSavePath(target);
      item.once("done", (_e, value) => (status = value));
    });
    await clickText(".exec-controls", "导出脱敏轨迹");
    await wait(() => !!status, "safe export");
    assert.equal(status, "completed");
    const raw = await readFile(target, "utf8");
    const report = JSON.parse(raw);
    assert(
      report.events.length > 2 &&
        !raw.includes("_PRIVATE") &&
        !raw.includes("样本标准差") &&
        !raw.includes("锂电池") &&
        !raw.includes("projectID") &&
        !raw.includes("ownerID"),
    );
    await exit();
    block = true;
    const firstCount = queries;
    await launch();
    await wait(() => queries > firstCount, "first in-flight search");
    await tab();
    await has(".exec-controls .exec-stop");
    await shot("run-live");
    await click(".exec-controls .exec-stop");
    await has("[data-owner=job][data-outcome=paused]");
    await exit();
    const before = queries;
    await launch();
    await wait(() => queries > before, "second in-flight search");
    await stored((rows) => rows.some((r) => r.owner === "job" && r.events.at(-1).type === "started"));
    console.log(
      "PASS cold profile: model, calculator, approval, actual task cancellation and metadata-only export; one unfinished search",
    );
    return;
  }
  await show();
  await has("[data-owner=job][data-outcome=interrupted]");
  await has("[data-owner=job][data-outcome=paused]");
  await shot("run-recovery");
  assert.equal(models + queries, 0);
  await click("[data-owner=job][data-outcome=interrupted]");
  await clickText(".exec-controls", "查看任务");
  await has('.desk-panel [data-state="paused"]');
  assert.equal(queries, 0);
  await click(".desk-footer .desk-primary:enabled");
  await has('.desk-panel [data-state="complete"]');
  assert.equal(queries, 1);
  await tab();
  await has("[data-outcome=complete][data-owner=job]");
  await check();
  await exit();
  await click('button[aria-label="项目"]');
  await click('button[aria-label="创建项目"]');
  await input('dialog[aria-labelledby="project-editor-title"] input[required]', "隔离项目");
  await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
  await click('.rail-add-chat[aria-label="在隔离项目中新建对话"]');
  await show();
  await pause(300);
  assert.equal(await run(() => document.querySelectorAll(".exec-list button").length), 0);
  assert.equal(models, 0);
  console.log(
    "PASS new process: interrupted trace, no unapproved dispatch, explicit resume once, no cross-project events",
  );
}
