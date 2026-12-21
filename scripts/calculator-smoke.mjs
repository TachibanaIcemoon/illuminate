import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Runs inside the same isolated Electron harness as the other scientific workspaces.
// Only the language model is stubbed. The calculator IPC, Python process and project DB are real.
export async function calculatorChecks(env) {
  const {
    run,
    click,
    input,
    has,
    byText,
    choose,
    win,
    wait,
    snapshot,
    send,
    done,
    fresh,
    mock,
    reload,
    tools,
  } = env;
  const body = () => run(() => document.body.innerText.slice(-800));
  const title = (name) => '.calc-toolbar [aria-label="' + name + '"]';
  const tab = (id) => '[data-edge-trigger="' + id + '"]';
  const calc = ".calc-workspace",
    desk = ".calc-controls",
    chart = ".calc-svg",
    shelf = ".calc-controls";
  const row = (n) => '.calc-controls [aria-label="表达式 ' + n + '"]';
  const field = async (sel, v) => {
    await run((q) => document.querySelector(q).focus(), sel);
    await input(sel, String(v));
    await run((q) => {
      const el = document.querySelector(q);
      // An inactive Windows automation window may never acquire system focus.
      if (document.hasFocus() && document.activeElement === el) el.blur();
      else el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    }, sel);
    await delay(100);
    assert.equal(Number(await val(sel)), v, "committed " + sel);
  };
  const contains = (selector, needle) =>
    wait(
      () => run((q, s) => document.querySelector(q)?.innerText.includes(s), selector, needle),
      selector + " contains " + needle,
    );
  const val = (q) => run((sel) => document.querySelector(sel)?.value, q);
  const current = () => run(() => document.querySelector(".calc-workspace")?.dataset.doc);
  const toggle = async (id) => {
    await click(tab(id));
    await delay(370);
  };
  const openModel = async (label) => {
    const before = await current();
    await click(title("模板"));
    await byText(".calc-templates button", label);
    await wait(async () => {
      const id = await current();
      return !!id && id !== before;
    }, "new " + label);
    await has(chart);
    await delay(440);
  };
  const size = () =>
    run(() => {
      const s = document.querySelector(".calc-svg")?.getBoundingClientRect(),
        w = document.querySelector(".calc-workspace");
      const overlap = [...document.querySelectorAll("[data-edge-panel]:not(.rail-divider)")]
        .filter((e) => !e.inert)
        .some((el) => {
          const rect = el.getBoundingClientRect();
          return s && Math.min(rect.right, s.right) - Math.max(rect.left, s.left) > 1;
        });
      return { width: s?.width, height: s?.height, overlap, overflow: w.scrollWidth - w.clientWidth };
    });
  const point = async () => run(() => document.querySelector(".calc-svg [data-mark] title")?.textContent);
  let modelCalls = 0;
  const checkpoint = join(env.directory, "calc-smoke.json");
  const oldTable = async () => {
    await contains(".numeric-table", "321.1234");
    assert.deepEqual(
      await run(() =>
        Array.from(document.querySelectorAll("details .numeric-table tbody tr"), (tr) =>
          Array.from(tr.cells, (c) => c.textContent.trim()).slice(-2),
        ),
      ),
      [
        ["0", "0"],
        ["1", "123.4567"],
        ["2", "321.1234"],
      ],
    );
  };
  const pasteSheet = async (text) => {
    await tools("data");
    await has(".workspace-scientific");
    await byText(".numeric-toolbar button", "粘贴数据");
    await input('[aria-label="粘贴数值数据"]', text);
    await byText(".numeric-paste button", "导入粘贴内容");
    await has(".numeric-table tbody tr");
  };
  if (process.argv.includes("--upgrade-prepare")) {
    mock("ai:generate", async () => {
      throw Error("No provider allowed");
    });
    await delay(500);
    await pasteSheet("x,y\n0,0\n1,123.4567\n2,321.1234");
    await oldTable();
    await delay(700);
    console.log("PASS saved synthetic numeric table using previous application");
    return;
  }
  if (process.argv.includes("--upgrade-check")) {
    await delay(500);
    await tools("data");
    await oldTable();
    await click(".numeric-to-calculator button:enabled");
    await contains(".calc-facts", "3 对");
    await delay(400);
    await fresh();
    console.log("PASS migrated previous-version table, transferred without changing source");
  }
  if (process.argv.includes("--reopen-calculator")) {
    mock("ai:generate", async () => {
      throw Error("No provider allowed");
    });
    const { id } = JSON.parse(await readFile(checkpoint, "utf8"));
    await delay(600);
    await tools("calculator");
    await has(chart);
    assert.equal(await current(), id, "restores chosen page after a full process restart");
    await has(row(1));
    assert.equal(await val(row(1)), "y=x²");
    await contains(".calc-facts", "4 对");
    await openModel("一元二次方程");
    await contains(".calc-facts", "x₁ = 2");
    await has('[data-mark^="零点"]');
    console.log("PASS restored project, copied samples, expressions and native solver after fresh process");
    return;
  }
  const downloads = new Map();
  win.webContents.session.on("will-download", (_event, item) => {
    const ext = item.getFilename().split(".").pop().toLowerCase();
    if (!["csv", "png", "svg"].includes(ext)) {
      item.cancel();
      return;
    }
    const file = join(env.directory, "calculator-output." + ext);
    item.setSavePath(file);
    item.once("done", (_, state) => downloads.set(ext, { file, state }));
  });
  const download = async (format) => {
    await click(title("导出"));
    await byText("dialog.calc-dialog .calc-formats button", format);
    if (format === "CSV") await snapshot("calc-export", 1280, 800);
    await click(".calc-dialog button[type=submit]");
    const ext = format.toLowerCase();
    await wait(() => downloads.has(ext), "actual file " + ext);
    const record = downloads.get(ext);
    assert.equal(record.state, "completed");
    return readFile(record.file);
  };
  mock("ai:generate", async () => {
    modelCalls++;
    throw Error("Unexpected network/model step");
  });
  const versions = await run(() => ({
    ui: !!window.illuminate?.calculator,
    compute: typeof window.illuminate?.calculator?.compute,
  }));
  assert.deepEqual(versions, { ui: true, compute: "function" });
  await delay(500);
  await tools("calculator");
  await has(calc);
  if (process.argv.includes("--upgrade-check")) {
    await contains(".calc-facts", "3 对");
    await click(title("新建计算"));
  }
  await has(desk);
  await has(chart);
  assert.equal(await run(() => document.querySelectorAll(".calc-svg path[data-line-id]").length), 0);
  await input(".calc-controls .calc-expression", "sqrt(2)^2+sin(pi/2)");
  await contains(".calc-answer output", "3");
  await click(".calc-controls .calc-record:enabled");
  await has(".calc-history button");
  const operator = (key, composing = false) =>
    run(
      (key, composing) => {
        const control = document.querySelector(".calc-controls .calc-expression");
        return control.dispatchEvent(
          new KeyboardEvent("keydown", { key, isComposing: composing, bubbles: true, cancelable: true }),
        );
      },
      key,
      composing,
    );
  assert.equal(await operator("*", true), true, "ignore composition");
  assert.equal(await operator("*"), false, "continue after Enter");
  await wait(
    async () => (await val(".calc-controls .calc-expression")) === "Ans*",
    "physical operator uses Ans",
  );
  await input(".calc-controls .calc-expression", "Ans*2");
  await contains(".calc-answer output", "6");
  await byText(".calc-controls .calc-segment button", "DEG");
  await input(".calc-controls .calc-expression", "sin(30)");
  await contains(".calc-answer output", "0.5");
  await click(".calc-controls .calc-record:enabled");
  await click('[aria-label="科学键盘"]');
  await snapshot("calc-science", 1200, 780);
  await byText(".calc-keys button", "×");
  assert.equal(await val(".calc-controls .calc-expression"), "Ans×");
  await byText(".calc-keys button", "2");
  await contains(".calc-answer output", "= 1");
  await byText(".calc-keys button", "AC");
  await input(".calc-controls .calc-expression", "sin(");
  await has(".calc-formula .calc-invalid");
  await input(".calc-controls .calc-expression", "Ans*2");
  await contains(".calc-answer output", "= 1");
  await click(".calc-past summary");
  await byText(".calc-history button span", "sqrt(2)^2+sin(pi/2)");
  await contains(".calc-answer output", "= 3");
  assert.equal(
    await run(
      () => document.querySelector(".calc-controls .calc-segment button[aria-pressed=true]").textContent,
    ),
    "RAD",
  );
  console.log("PASS science, Ans, DEG, history and keyboard");
  await openModel("函数与切线");
  await contains(".calc-derivative", "3.75");
  await has('.calc-derivative .calc-math[aria-label="3*x^2 - 3"]');
  assert.match(await point(), /-?1\.125/);
  assert.equal(
    await run(() => document.querySelector("[data-edge-trigger=shelf]").getAttribute("aria-expanded")),
    "true",
  );
  await snapshot("calc-tangent", 1440, 900);
  const initial = await size();
  assert.ok(!initial.overlap && initial.width > 620 && initial.overflow <= 1);
  await toggle("shelf");
  assert.ok((await size()).width > initial.width + 180);
  await toggle("shelf");
  await input('[data-param="probe"] input[type=range]', "1.2");
  await contains(".calc-derivative", "1.32");
  await click(title("查看 Python"));
  await contains(".calc-python", "sp.diff");
  assert(
    await run(() =>
      document
        .querySelector(".calc-python pre code")
        ?.textContent.startsWith("import sympy as sp\nimport numpy as np\n"),
    ),
  );
  await has('.calc-python [data-token="keyword"]');
  await snapshot("calc-python", 1220, 800);
  await click('.calc-python [aria-label="收起 Python"]');
  await click(title("撤销"));
  await contains(".calc-derivative", "3.75");
  await click(title("重做"));
  await contains(".calc-derivative", "1.32");
  await click('.calc-plot-tools [aria-label="放大"]');
  await click('.calc-plot-tools [aria-label="恢复范围"]');
  await snapshot("calc-dark", 1024, 720, "dark");
  const compact = await size();
  assert.ok(compact.width > 520 && compact.height > 280 && compact.overflow <= 1 && !compact.overlap);
  await toggle("assistant");
  assert.equal(
    await run(() => document.querySelector("[data-edge-trigger=shelf]").getAttribute("aria-expanded")),
    "false",
  );
  await toggle("assistant");
  await toggle("shelf");
  console.log("PASS Python derivative, undo/redo, zoom, compact shelf and dock");
  await openModel("一维热传导");
  await contains(".calc-facts", "0.37270784");
  await snapshot("calc-heat", 1366, 850);
  const timeInput = '[data-param="t"] input[type=number]';
  await click('[data-param="t"] button[aria-pressed=false]');
  await wait(async () => Number(await val(timeInput)) > 1.25, "play heat equation");
  await click('[data-param="t"] button[aria-pressed=true]');
  const paused = await val(timeInput);
  await delay(240);
  assert.equal(await val(timeInput), paused, "time is stable after pause");
  await click(title("撤销"));
  assert.equal(Number(await val(timeInput)), 1, "whole playback is one undo item");
  await contains(".calc-facts", "0.37270784");
  console.log("PASS heat playback, pause and single-step undo");
  await openModel("弦振动");
  await contains(".calc-facts", "周期");
  await contains(".calc-facts", "−1");
  await input('[data-param="t"] input[type=range]', ".5");
  await snapshot("calc-wave", 1366, 850);
  await openModel("阻尼振动");
  await contains(".calc-facts", "欠阻尼");
  await input('[data-param="z"] input[type=range]', "1");
  await contains(".calc-facts", "临界阻尼");
  await input('[data-param="z"] input[type=range]', "1.5");
  await contains(".calc-facts", "过阻尼");
  await openModel("矩形区域拉普拉斯方程");
  await contains(".calc-facts", "0.199268");
  await has(".calc-field-preview canvas");
  await snapshot("calc-laplace", 1350, 850);
  await input('[data-param="p"] input[type=range]', "1");
  await contains(".calc-facts", "1 V");
  await openModel("一阶常微分方程");
  await contains(".calc-facts", "4.013475");
  await input('[aria-label="微分方程右端"]', "-2y");
  await field('[aria-label="终点"]', 1);
  await field('[aria-label="初值 y₀"]', 3);
  await contains(".calc-facts", "0.40600584");
  await snapshot("calc-ode", 1340, 830);
  await click(title("模板"));
  await byText(".calc-templates button", "矩阵运算");
  await has(".calc-matrix-values");
  await contains(".calc-matrix-output", "0.666666");
  await choose('[aria-label="矩阵运算"]', "det");
  await contains(".calc-matrix-output", "det(A) = 3");
  await choose('[aria-label="矩阵运算"]', "inverse");
  await input('[aria-label="矩阵 A"]', "1,2\n2,4");
  await contains(".calc-alert", "奇异");
  await input('[aria-label="矩阵 A"]', "2,1\n1,2");
  await contains(".calc-matrix-output", "0.666666");
  await snapshot("calc-matrix", 1180, 760);
  console.log(
    "PASS damped oscillator, Laplace slice, ODE convergence, determinant, inverse and singular matrix",
  );
  await openModel("标准曲线");
  await contains(".calc-facts", "1.5");
  await field('[aria-label="待测响应值"]', 0.82);
  await contains(".calc-alert", "外推");
  await snapshot("calc-calibration", 1280, 800);
  const csv = (await download("CSV")).toString("utf8");
  assert.equal(csv.split("\n").filter((line) => line.startsWith("simulated,")).length, 4);
  assert.ok(csv.includes("mmol/L") && csv.includes("prediction,") && !csv.includes("AppData"));
  const svg = (await download("SVG")).toString("utf8");
  assert(svg.includes("mmol/L") && !svg.includes("<button") && !svg.includes("AppData"));
  assert(
    await run(
      (text) => !new DOMParser().parseFromString(text, "image/svg+xml").querySelector("parsererror"),
      svg,
    ),
  );
  const png = await download("PNG");
  assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
  assert(png.readUInt32BE(16) > 1800 && png.readUInt32BE(20) > 1000);
  console.log("PASS actual SVG, PNG and CSV downloads", png.readUInt32BE(16), png.readUInt32BE(20));
  await input('[aria-label="待测响应值"]', "");
  await run(() =>
    document
      .querySelector('[aria-label="待测响应值"]')
      .dispatchEvent(new FocusEvent("focusout", { bubbles: true })),
  );
  await wait(
    () =>
      run(
        () =>
          !document.querySelector(".calc-alert") && !document.querySelector('.calc-svg [data-mark^="反算"]'),
      ),
    "clear optional measurement",
  );
  await openModel("一元二次方程");
  await contains(".calc-facts", "2");
  await contains(".calc-facts", "3");
  await input(row(1), "x^2+1=0");
  await contains(".calc-alert", "无实根");
  assert.equal(await run(() => document.querySelectorAll("[data-mark]").length), 0);
  await input(row(1), "x²−5x+6=0");
  await has('[data-mark^="零点"]');
  await snapshot("calc-equation", 1320, 820);
  await click(".calc-coeff summary");
  await field('[aria-label="方程系数 c"]', 4);
  await contains(".calc-facts", "x₂ = 4");
  await has(".calc-coeff[open]");
  await field('[aria-label="方程系数 b"]', -4);
  await contains(".calc-facts", "二重根");
  await input(row(1), "t²-5t+6=0");
  await contains(".calc-facts", "t₂ = 3");
  await wait(
    () =>
      run(() => [...document.querySelectorAll(".calc-svg text")].some((el) => el.textContent === "t = 3")),
    "root label follows the unknown",
  );
  await input(row(1), "cos(x)=x");
  await contains(".calc-alert", "求根区间");
  await byText(".calc-controls .calc-checkbox", "区间数值求根");
  await field('[aria-label="求根下限"]', 0);
  await field('[aria-label="求根上限"]', 1);
  await contains(".calc-facts", "0.739085133215");
  await snapshot("calc-interval", 1320, 820);
  await field('[aria-label="求根下限"]', -1);
  await input(row(1), "1/x=0");
  await contains(".calc-facts", "未检出");
  assert.equal(await run(() => document.querySelectorAll(".calc-svg [data-mark]").length), 0);
  console.log(
    "PASS coefficient editing, double root, non-x axis, numeric root and excluded pole in desktop UI",
  );
  console.log("PASS real Python roots, complex roots, heat, wave, fit and extrapolation");
  await fresh();
  const ask = async (text, turn) => {
    await send(text);
    await done(turn);
    const issue = await run(
      () => document.querySelector(".conversation-message:last-child .research-message-error")?.textContent,
    );
    assert(!issue, text + " " + (issue ?? ""));
  };
  await ask("在同一张图画 y=a sin(x)+b 和 y=cos(x)，给 a、b 加滑块", 1);
  await has(".conversation-message:last-child .output-card .result-tile");
  await snapshot("calc-chat", 1330, 840);
  await click(".conversation-message:last-child .output-card .result-tile");
  await has(chart);
  await has(row(2));
  const id = await current();
  const original = await val(row(1));
  assert.match(original, /sin/);
  await send("只把第二条改成 cos(2x)，保留第一条", true);
  await wait(async () => (await val(row(2))) === "cos(2x)", "follow-up in assistant");
  assert.equal(await val(row(1)), original);
  assert.equal(await current(), id);
  await snapshot("calc-dock", 1440, 900);
  assert(!(await size()).overlap);
  await click(title("撤销"));
  assert.equal(await val(row(2)), "y=cos(x)");
  await click(title("重做"));
  assert.equal(await val(row(2)), "cos(2x)");
  await send("把第二条曲线改成橙色实线", true);
  await wait(
    () =>
      run(() =>
        [...document.querySelectorAll(".calc-svg path[data-line-id]")].some(
          (p) => p.getAttribute("stroke") === "#c46115" && !p.getAttribute("stroke-dasharray"),
        ),
      ),
    "assistant changed color and line style",
  );
  assert.equal(await current(), id);
  assert.equal(await val(row(1)), original);
  await click(title("撤销"));
  assert.equal(await val(row(2)), "cos(2x)");
  await send("把 a 的范围设为 -2 到 2，步长 0.05", true);
  await wait(
    () =>
      run(() => {
        const r = document.querySelector('[data-param="a"] input[type=range]');
        return r?.min === "-2" && r.max === "2" && r.step === "0.05" && r.value === "1";
      }),
    "assistant targets one slider range",
  );
  await delay(700);
  await reload();
  if (!(await run(() => !!document.querySelector(".calc-workspace")))) {
    if (!(await run(() => !!document.querySelector(".conversation-main")))) await fresh();
    await tools("calculator");
  }
  await has(row(2));
  assert.equal(await current(), id);
  assert.equal(await val(row(2)), "cos(2x)");
  assert.equal(await run(() => document.querySelector('[data-param="a"] input[type=range]').step), "0.05");
  console.log("PASS chat to plot, dock targeted edit, preserved first curve, undo/redo and persisted page");
  await fresh();
  await ask("计算 1/3", 1);
  await ask("Ans*3", 2);
  await contains(".conversation-message:last-child", "= 1");
  await fresh();
  await ask("解 x²−5x+6=0，并在图上标出根", 1);
  assert.match(await body(), /2.*3/s);
  await has(".conversation-message:last-child .output-card .result-tile");
  await click(".conversation-message:last-child .output-card .result-tile");
  await has('[data-mark^="零点"]');
  assert.equal(await run(() => document.querySelectorAll(".calc-svg [data-mark]").length), 2);
  const solvedID = await current();
  await has(row(1));
  const solution = () =>
    run(() => [...document.querySelectorAll(".calc-svg [data-mark] title")].map((el) => el.textContent));
  const mainRoots = await solution();
  await input(row(1), "x^2-4=0");
  await contains(".calc-facts", "x₁ = −2");
  await send("只把第一条改成 x²-5x+6=0", true);
  await contains(".calc-facts", "x₂ = 3");
  assert.deepEqual(await solution(), mainRoots, "assistant roots");
  assert.equal(await current(), solvedID);
  await input(row(1), "x^2-5*x+6=0");
  await contains(".calc-facts", "x₁ = 2");
  await click(".calc-check summary");
  await contains(".calc-check", "根 2 · 残差 0");
  assert.deepEqual(await solution(), mainRoots, "manual roots");
  console.log(
    "PASS chat, assistant and manual input matched, verified residuals and unrounded Ans",
    JSON.stringify(mainRoots),
  );
  await fresh();
  await ask("联立 2x+y=5 和 x−y=1", 1);
  await click(".conversation-message:last-child .output-card .result-tile");
  await has('[data-mark="交点"]');
  assert.match(await point(), /2, 1/);
  await fresh();
  await ask("在 [0,1] 上解 cos(x)=x", 1);
  assert.match(await body(), /0.73908513/);
  await fresh();
  await ask("求矩阵 [[2,1],[1,2]] 的行列式", 1);
  await contains(".conversation-message:last-child", "det(A) = 3");
  await fresh();
  await ask("求解 dy/dx=x-y，y(0)=1，在[0,2]，步长为0.01", 1);
  await contains(".conversation-message:last-child", "1.270670");
  assert.equal(modelCalls, 0);
  console.log("PASS native solve through real natural chat, no model required for explicit math");
  await fresh();
  await pasteSheet("x,y\n0,0\n1,1\n2,4\n3,9");
  await click(".numeric-to-calculator button:enabled");
  await contains(".calc-facts", "4 对");
  await click(".calc-add");
  await input(row(1), "y=x²");
  await has(".calc-svg path[data-line-id]");
  await snapshot("calc-overlay", 1300, 820);
  await byText(".calc-fit .calc-checkbox", "比较残差");
  await contains(".calc-residual-scores", "RMSE 0");
  await click(".calc-residual-detail button");
  await has('.calc-data-preview[open] tr[data-focus="true"]');
  await click('[aria-label="收起残差"]');
  await click(title("叠加数据"));
  await input(".calc-dialog textarea", "x,y\n0,0\n1,2\n2,\n3,6");
  await click(".calc-dialog input[name=fit]");
  await click(".calc-dialog button[type=submit]");
  await contains(".calc-facts", "3 对");
  await contains(".calc-alert", "跳过 1 行");
  await contains(".calc-fit", "R² = 1");
  await byText(".calc-fit .calc-checkbox", "比较残差");
  await contains(".calc-residual-detail", "共同 3 对");
  assert.equal(await run(() => document.querySelectorAll(".calc-residual-scores button").length), 2);
  await wait(() => run(() => !document.querySelector(".calc-toast")), "brief save confirmation dismissed");
  await snapshot("calc-residual", 1340, 820);
  await click(title("撤销"));
  await click(title("撤销"));
  await contains(".calc-facts", "4 对");
  await click(title("计算页与历史"));
  await byText(".calc-document button", "另存副本");
  await contains(".calc-document", "副本");
  await delay(350);
  const copyID = await current();
  await writeFile(checkpoint, JSON.stringify({ id: copyID }));
  assert.equal(modelCalls, 0);
  console.log(
    "PASS existing data table → independent chart, replace observation snapshot, missing pairs, undo and save a copy",
  );
  await click(title("计算页与历史"));
  await byText(".calc-list button", "保存为模板");
  await input(".calc-dialog input[name=name]", "平方函数模板");
  await click(".calc-dialog button[type=submit]");
  await openModel("平方函数模板");
  await has(row(1));
  assert.equal(await val(row(1)), "y=x²");
  assert.equal(await run(() => !!document.querySelector(".calc-fit")), false);
  await click(title("计算页与历史"));
  await run(() =>
    Array.from(document.querySelectorAll(".calc-list button[aria-pressed]"))
      .find((b) => b.textContent.endsWith(" · 副本"))
      ?.click(),
  );
  await wait(async () => (await current()) === copyID, "copied page still holds its data after templating");
  console.log("PASS comparison on shared rows, locating outliers, template without measurements");
  await fresh();
  await click('button[aria-label="项目"]');
  await click('button[aria-label="创建项目"]');
  await input('dialog[aria-labelledby="project-editor-title"] input[required]', "数学项目 B");
  await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
  await click('.rail-add-chat[aria-label="在数学项目 B中新建对话"]');
  await has(".conversation-start");
  await run(() =>
    window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "k", cancelable: true })),
  );
  await input(".quick-find input", "图形计算器");
  await contains(".quick-find [aria-selected=true]", "图形计算器");
  await click(".quick-find [aria-selected=true]");
  await has(desk);
  await input(".calc-controls .calc-expression", "Ans+1");
  await contains(".calc-controls .calc-invalid", "先计算");
  assert(!(await run(() => document.querySelector(".calc-answer output"))));
  await click(title("计算页与历史"));
  const otherPages = await run(() =>
    Array.from(document.querySelectorAll(".calc-list button[aria-pressed]"), (b) => b.textContent),
  );
  assert(
    !otherPages.some((title) => /副本|粘贴数据|cos\(|标准曲线|热传导/.test(title)),
    JSON.stringify(otherPages),
  );
  await click(title("计算页与历史"));
  await input(".calc-controls .calc-expression", "38+4");
  await click(".calc-controls .calc-record:enabled");
  await click(".calc-past summary");
  await contains(".calc-history", "42");
  await fresh();
  await choose(".window-chat-project select", "default-workspace");
  await has(".conversation-start");
  await tools("calculator");
  await has(chart);
  await has(row(1));
  assert.equal(await current(), copyID);
  await delay(620);
  console.log("PASS search, new project isolation, independent Ans and switching back");
  await fresh();
  await choose(".local-permission select", "readOnly");
  await ask("计算 3*7", 1);
  await contains(".conversation-message:last-child", "21");
  assert.equal(
    await run(() => document.querySelectorAll(".conversation-message:last-child .output-card").length),
    0,
  );
  await choose(".local-permission select", "workspace");
  for (const scenario of ["duplicate", "timeout"]) {
    await fresh();
    let invoked = 0;
    const name = scenario === "duplicate" ? "复用已完成计算" : "保留已完成计算";
    const command = JSON.stringify({
      action: "tool",
      tool: "calculate_math",
      arguments: { action: "plot", expressions: ["x^3-x"], title: name },
    });
    mock("ai:generate", async (_, system, history) => {
      if (system.includes("意图路由")) return JSON.stringify({ kind: "task", skill: "/calculator" });
      if (system.includes("用户当前请求：")) {
        invoked++;
        if (history.at(-1).content.startsWith("工具 calculate_math") && scenario === "timeout")
          throw Error("模拟解释阶段超时");
        return command;
      }
      throw Error("Unexpected provider request");
    });
    await ask("/calc 画一个过原点的三次函数，帮我解释它的拐点", 1);
    await contains(
      ".conversation-message:last-child",
      scenario === "timeout" ? "计算器的结果已保留" : "已绘制 1 条曲线",
    );
    assert(invoked >= 2);
    assert.equal(
      await run(
        () => document.querySelectorAll(".conversation-message:last-child .output-card .result-tile").length,
      ),
      1,
    );
    await click(".conversation-message:last-child .output-card .result-tile");
    await has(chart);
    await click(title("计算页与历史"));
    const count = () =>
      run(
        (name) =>
          Array.from(document.querySelectorAll(".calc-document button[aria-pressed]")).filter(
            (b) => b.textContent.trim() === name,
          ).length,
        name,
      );
    await wait(async () => (await count()) > 0, "saved graph in project");
    assert.equal(await count(), 1, "exactly one real calculator document");
    console.log("PASS " + scenario + " after a calculator result does not repeat a write");
  }
  await fresh();
  await send("/calc 在同一张图画 y=a sin(x)+b 和 y=cos(x)，给 a、b 加滑块");
  await done(1);
  await click(".conversation-message:last-child .output-card .result-tile");
  await has(row(2));
  let release,
    started = false,
    receipt = false;
  const response = new Promise((ok) => {
    release = ok;
  });
  mock("ai:generate", async (_, system, history) => {
    if (system.includes("意图路由")) return JSON.stringify({ kind: "task", skill: "/calculator" });
    if (system.includes("用户当前请求：")) {
      const prompt = history.at(-1).content;
      if (prompt.startsWith("工具 calculate_math")) {
        receipt = prompt.includes("计算页已更新");
        return "已保留手工改动";
      }
      started = true;
      await response;
      return JSON.stringify({
        action: "tool",
        tool: "calculate_math",
        arguments: { action: "update", expressions: ["cos(x/2)"], line: 2 },
      });
    }
    throw Error("Unexpected provider request");
  });
  try {
    await send("用计算器把第二条改为低频余弦函数", true);
    await wait(() => started, "model began preparing calculator operation");
    await input(row(2), "cos(3x)");
    release();
    await wait(() => receipt, "stale model response rejected");
    assert.equal(await val(row(2)), "cos(3x)");
  } finally {
    release();
  }
  await delay(520);
  await click(title("计算页与历史"));
  await run(() =>
    Array.from(document.querySelectorAll(".calc-list button[aria-pressed]"))
      .find((b) => b.textContent.endsWith(" · 副本"))
      ?.click(),
  );
  await wait(async () => (await current()) === copyID, "return to copy before restart");
  await delay(800);
  console.log("PASS read-only mode and stale provider update cannot overwrite a manual revision");
}
