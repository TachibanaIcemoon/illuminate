import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { seedReadingLibrary, measured } from "./reading-room-smoke.mjs";

export async function sourceChecks(env) {
  const { run, wait, byText, click, has, snapshot, choose, mock, fresh, tools } = env;
  const contains = (q, word) =>
    wait(() => run((q, w) => document.querySelector(q)?.innerText.includes(w), q, word), q + " " + word);
  const transfer = async (x, y) => {
    await has(".calc-transfer[open]");
    const options = await run(() =>
      Array.from(
        document.querySelectorAll('.calc-transfer [aria-label="计算器 Y 轴"] option'),
        (n) => n.textContent,
      ),
    );
    console.log("available metrics", options);
    assert(options.length > 0);
    for (const [axis, name] of [
      ["X", x],
      ["Y", y],
    ]) {
      const idx = options.findIndex((v) => v.includes(name));
      assert(idx >= 0, name);
      await choose('.calc-transfer [aria-label="计算器 ' + axis + ' 轴"]', String(idx));
    }
    await click('.calc-transfer button[type="submit"]:enabled');
    await has(".calc-svg");
    await delay(420);
    await click(".calc-data-preview summary");
    await has(".calc-origin");
  };
  const ids = await seedReadingLibrary(env);
  let calls = 0;
  mock("ai:generate", async (_, system, messages) => {
    assert(system.includes("科研参数对照摘录员"), "only comparison extraction is stubbed");
    const { sources } = JSON.parse(messages[0].content);
    const fragment = sources.find(
      (s) => s.page === 2 && measured.slice(0, 2).some((t) => s.text.includes(t)),
    );
    assert(fragment);
    const i = measured.findIndex((t) => fragment.text.includes(t));
    calls++;
    return JSON.stringify({
      rows: [
        {
          id: fragment.id,
          quote: measured[i],
          values:
            i === 0
              ? { 时间: "2 h", 产率: "82%", 溶剂: "ethanol" }
              : { 时间: "3 h", 产率: "68%", 溶剂: "water" },
        },
      ],
    });
  });
  await click('.window-detail[aria-label="整理与对照"]');
  await has(".rr-paper-table");
  for (const i of [0, 1]) await click('.rr-paper-table tr[data-paper="' + ids[i] + '"] input[type=checkbox]');
  await byText(".rr-actions button", "关联");
  await byText(".rr-batch button", "关联 2 篇");
  await has(".rr-pinned");
  await byText(".rr-tabs button", "数据对照");
  await click(".rr-plan-actions .rr-primary");
  await wait(
    () =>
      run(
        () =>
          document.querySelectorAll(".rr-data-table tbody tr").length === 2 &&
          !document.querySelector(".rr-working"),
      ),
    "two literature rows",
  );
  await byText(".rr-result-bar button", "计算器");
  await has(".calc-transfer[open]");
  assert(await run(() => document.querySelector(".calc-transfer [type=submit]").disabled));
  await click('.calc-transfer [aria-label="取消带入"]');
  for (const i of [1, 2]) {
    await click(".rr-data-table tbody tr:nth-child(" + i + ") button");
    await byText(".rr-detail footer button", "确认此行");
  }
  await byText(".rr-work-head button", "保存到项目");
  await has(".rr-done");
  await byText(".rr-result-bar button", "计算器");
  await transfer("时间", "产率");
  await contains(".calc-data-preview", "82");
  await contains(".calc-data-preview", "68");
  await snapshot("calc-literature", 1320, 840);
  await click(".calc-origin");
  await wait(
    () => run(() => document.querySelector('[aria-label="当前页码"]')?.value === "2"),
    "verified original PDF page",
  );
  assert.equal(calls, 2);
  console.log(
    "PASS unchecked papers withheld, two verified numeric pairs retained, selected source opened at page 2",
  );
  await fresh();
  const batch = await run(async () => {
    const api = window.illuminate.hplc;
    const samples = [
      ["Q1", 300],
      ["Q2", 400],
      ["Q3", 550],
    ];
    const input = samples.map(([id, value]) => ({
      path: id + ".csv",
      bytes: new TextEncoder().encode("Sample,RT (min),Peak Area\n" + id + ",1.2," + value),
    }));
    let b = await api.drop(input, "default-workspace");
    b = await api.calibration(b.id, b.revision, {
      compound: "X",
      source: "Synthetic reference",
      points: [],
      retentionMin: 1.2,
      slope: 1000,
      intercept: 100,
      correlation: 1,
      rangeMgMl: [0, 1],
    });
    b = await api.save(b.id, b.revision, {
      ...b.config,
      reaction: { initialMmol: 1, dilutionFactor: 1, volumeMl: 100 },
      analytes: [
        {
          ...b.config.analytes.find((a) => a.name === "X"),
          role: "product",
          retentionMin: 1.2,
          molecularWeight: 100,
          productPerSubstrate: 1,
          curveID: b.curves.at(-1).id,
        },
      ],
    });
    return {
      id: b.id,
      revision: b.revision,
      rows: b.analysis.results.map((r) => r.measurements[0]?.yieldPct),
      warnings: b.analysis.warnings.map((w) => w.code),
    };
  });
  assert.equal(batch.rows.length, 3);
  assert.equal(batch.rows[0], 20);
  await tools("hplc");
  await has(".hplc-worksheet .hplc-more summary");
  await click(".hplc-worksheet .hplc-more summary");
  await byText(".hplc-more button", "在计算器中打开");
  await transfer("进样浓度", "摩尔产率");
  await contains(".calc-data-preview", "Q2");
  await contains(".calc-data-preview", "45");
  const snapshotID = await run(() => document.querySelector(".calc-workspace").dataset.doc);
  assert.equal(await run(() => document.querySelector(".calc-alert")?.innerText ?? ""), "");
  await snapshot("calc-hplc", 1320, 840);
  await click(".calc-origin");
  await contains(".hplc-worksheet", "Q1");
  const after = await run(async (id) => {
    const saved = await window.illuminate.hplc.get(id);
    return { revision: saved.revision, rows: saved.analysis.results.map((r) => r.measurements[0]?.yieldPct) };
  }, batch.id);
  assert.equal(after.revision, batch.revision);
  assert.deepEqual(after.rows, batch.rows);
  assert.equal(calls, 2);
  console.log("PASS transfer quantified results by sample, same HPLC revision and original reopened");
  const changed = await run(async (id) => {
    const api = window.illuminate.hplc;
    const current = await api.get(id);
    const next = await api.save(id, current.revision, {
      ...current.config,
      reaction: { ...current.config.reaction, dilutionFactor: 2 },
    });
    return { revision: next.revision, values: next.analysis.results.map((r) => r.measurements[0]?.yieldPct) };
  }, batch.id);
  assert(changed.revision > batch.revision);
  assert.notDeepEqual(changed.values, batch.rows);
  await fresh();
  await tools("calculator");
  await contains(".calc-alert", "色谱批次已变化");
  assert.equal(await run(() => document.querySelector(".calc-workspace").dataset.doc), snapshotID);
  await click(".calc-data-preview summary");
  await contains(".calc-data-preview", "45");
  await click(".calc-origin");
  await contains(".calc-alert", "保留了当时的副本");
  assert.equal(await run(() => document.querySelector(".calc-workspace").dataset.doc), snapshotID);
  assert.equal(calls, 2);
  console.log(
    "PASS linked HPLC revision changed, stale row navigation blocked and stored snapshot unmodified",
  );
}
