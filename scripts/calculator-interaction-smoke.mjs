import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

/** Visual, keyboard and pointer regression against the real window. */
export async function interactionChecks({
  win,
  mock,
  run,
  tools,
  input,
  click,
  has,
  wait,
  byText,
  snapshot,
  fresh,
  send,
  done,
}) {
  let calls = 0;
  mock("ai:generate", async () => {
    calls++;
    throw Error("Unexpected cloud step");
  });
  const shelf = '[data-edge-trigger="shelf"]',
    assist = '[data-edge-trigger="assistant"]';
  const key = async (code, ctrl = true) => {
    await run(
      (code, ctrl) => {
        const el = document.activeElement ?? document.body;
        el.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: code.startsWith("Key") ? code.slice(-1).toLowerCase() : code,
            code,
            ctrlKey: ctrl,
            bubbles: true,
            cancelable: true,
          }),
        );
      },
      code,
      ctrl,
    );
  };
  const native = async () =>
    wait(() => run(() => !!document.querySelector(".calc-derivative .calc-math")), "Python exact derivative");
  const val = (s) => run((q) => document.querySelector(q)?.value, s);
  const page = ".calc-workspace";
  const graph = ".calc-svg";
  const controls = ".calc-controls";
  const open = async (title) => {
    await click('.calc-toolbar [aria-label="模板"]');
    await byText(".calc-templates button", title);
    await has(graph);
    await has(controls);
    await delay(420);
  };
  const layout = async (label) => {
    await delay(420);
    const dims = await run(() => {
      const result = { overflow: [], covered: [], collisions: [], width: innerWidth };
      const area = document.querySelector(".workspace-pane").getBoundingClientRect();
      for (const el of document.querySelectorAll(
        ".calc-toolbar,.calc-workspace,.calc-controls,.calc-plot-footer,.calc-desk,.calc-answer,.calc-panel,.calc-entry,.calc-python,.calc-matrix-inner,.calc-dialog,.calc-list,.calc-residual,.calc-field-preview,.calc-python pre",
      )) {
        if (el.closest("[inert]") || !el.checkVisibility()) continue;
        if (el.scrollWidth > el.clientWidth + 2)
          result.overflow.push([el.className, el.clientWidth, el.scrollWidth]);
      }
      for (const el of document.querySelectorAll(".calc-toolbar>button,.calc-toolbar>.calc-menu>button")) {
        const b = el.getBoundingClientRect();
        if (b.width < 2 || el.disabled || !el.checkVisibility()) continue;
        if (!el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)))
          result.covered.push(el.title);
      }
      for (const el of document.querySelectorAll(
        ".tool-shelf:not([inert]),.workspace-ai-dock:not([inert])",
      )) {
        const b = el.getBoundingClientRect();
        if (Math.min(area.right, b.right) - Math.max(area.left, b.left) > 1) result.collisions.push(el.id);
      }
      return result;
    });
    console.log(label, JSON.stringify(dims));
    for (const k of ["overflow", "covered", "collisions"]) assert.deepEqual(dims[k], [], label + " " + k);
  };
  await delay(520);
  const frameMetrics = async (name) => {
    await delay(450);
    await snapshot(name, 1440, 900);
    return run(() => {
      const panel = document.querySelector(".workspace-pane");
      const shelf = document.querySelector(".tool-shelf:not([inert])");
      const rect = panel.getBoundingClientRect();
      const style = getComputedStyle(panel);
      return {
        top: rect.top,
        bottom: innerHeight - rect.bottom,
        right: innerWidth - rect.right,
        radius: style.borderTopRightRadius,
        gap: shelf ? Math.round(rect.left - shelf.getBoundingClientRect().right) : null,
        ink: style.getPropertyValue("--ink").trim(),
        blue: style.getPropertyValue("--system-blue").trim(),
      };
    });
  };
  await tools("data");
  await has(".workspace-scientific");
  await byText(".numeric-toolbar button", "粘贴数据");
  await input('[aria-label="粘贴数值数据"]', "x,y\n-2,4\n-1,-1\n0,0\n1,1\n2,4");
  await byText(".numeric-paste button", "导入粘贴内容");
  await has(".numeric-table tbody tr");
  if (await run((q) => document.querySelector(q)?.getAttribute("aria-expanded") === "false", shelf))
    await click(shelf);
  const existing = await frameMetrics("layout-data");
  await fresh();
  await tools("calculator");
  await has(".calc-controls .calc-expression");
  await has(".calc-svg");
  await snapshot("calc-entry", 1366, 850);
  await input('.calc-controls [aria-label="表达式 1"]', "sin(x)");
  await has(".calc-svg path[data-line-id]");
  await click(".calc-controls .calc-add");
  await input('.calc-controls [aria-label="表达式 2"]', "2+3*4");
  await wait(
    () => run(() => document.querySelector(".calc-answer output")?.textContent.trim() === "= 14"),
    "numeric value beside a live curve",
  );
  await click(".calc-record");
  await click(".calc-add");
  await input('.calc-controls [aria-label="表达式 3"]', "Ans/2");
  await wait(
    () => run(() => document.querySelectorAll(".calc-answer output")[1]?.textContent.trim() === "= 7"),
    "next line reuses Ans",
  );
  assert.equal(
    await run(() => document.querySelectorAll(".calc-svg path[data-line-id]").length),
    1,
    "arithmetic leaves existing graph unchanged",
  );
  await snapshot("calc-inline", 1366, 850);
  console.log("PASS graph immediately visible, inline arithmetic and Ans preserve curves");
  await layout("new page");
  await open("函数与切线");
  await native();
  const calculator = await frameMetrics("layout-calculator");
  console.log("Workspace comparison", JSON.stringify({ existing, calculator }));
  assert(existing.gap !== null && calculator.gap !== null);
  assert.deepEqual(calculator, existing, "use the same workspace bounds, sidebar gap and theme");
  const cdp = win.webContents.debugger;
  cdp.attach("1.3");
  const mouse = async (type, x, y, other = {}) =>
    cdp.sendCommand("Input.dispatchMouseEvent", { type, x, y, ...other });
  const locate = (selector) =>
    run((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height };
    }, selector);
  try {
    const readValue = () => val("[data-param=probe] input[type=number]");
    const point = await locate(".calc-svg [data-mark] circle:last-of-type"),
      box = await locate(graph);
    assert.equal(Number(await readValue()), 1.5);
    await mouse("mouseMoved", point.x, point.y);
    await mouse("mousePressed", point.x, point.y, { button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 8; i++)
      await mouse("mouseMoved", point.x - (box.width * i) / 80, point.y, { button: "left", buttons: 1 });
    await mouse("mouseReleased", point.x - box.width / 10, point.y, {
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await wait(async () => Math.abs(Number(await readValue()) - 1.02) < 0.02, "real pointer x drag");
    await native();
    await click('.calc-toolbar [aria-label="撤销"]');
    assert.equal(Number(await readValue()), 1.5, "one undo per pointer drag");
    const before = await locate(".calc-svg [data-mark] circle:last-of-type");
    await mouse("mouseWheel", box.x, box.y, { deltaX: 0, deltaY: -135 });
    await delay(360);
    const zoomed = await locate(".calc-svg [data-mark] circle:last-of-type");
    assert(Math.abs(zoomed.x - before.x) > 12, "zoom changes view");
    await click('.calc-plot-tools [aria-label="恢复范围"]');
    const reset = await locate(".calc-svg [data-mark] circle:last-of-type");
    assert(Math.abs(reset.x - before.x) < 2, "view restored");
    await mouse("mousePressed", box.x, box.y, { button: "left", buttons: 1, clickCount: 1 });
    await mouse("mouseMoved", box.x - 48, box.y + 30, { button: "left", buttons: 1 });
    await mouse("mouseReleased", box.x - 48, box.y + 30, { button: "left", buttons: 0, clickCount: 1 });
    await delay(120);
    const panned = await locate(".calc-svg [data-mark] circle:last-of-type");
    assert(
      Math.abs(panned.x - reset.x + 48) < 2 && Math.abs(panned.y - reset.y - 30) < 2,
      "pan preserves coordinate axes",
    );
    console.log("PASS native pointer drag / zoom / restore / pan");
    await click('.calc-plot-tools [aria-label="恢复范围"]');
    const transition = async (selector) => {
      const m = await run(async (selector) => {
        const panel = document.querySelector(selector),
          center = document.querySelector(".workspace-pane");
        const start = performance.now(),
          widths = [],
          overlap = [],
          times = [];
        panel.click();
        while (performance.now() - start < 480) {
          await new Promise((r) => requestAnimationFrame(r));
          const graph = center.getBoundingClientRect();
          times.push(Math.round(performance.now() - start));
          widths.push(Math.round(graph.width));
          for (const n of document.querySelectorAll(".tool-shelf,.workspace-ai-dock")) {
            const b = n.getBoundingClientRect();
            overlap.push(Math.max(0, Math.min(graph.right, b.right) - Math.max(graph.left, b.left)));
          }
        }
        return {
          frames: times.length,
          widths: new Set(widths).size,
          overlap: Math.max(...overlap),
          largestGap: Math.max(...times.map((t, i) => t - (times[i - 1] ?? 0))),
        };
      }, selector);
      console.log("transition", selector, JSON.stringify(m));
      assert(m.overlap < 1);
      assert(m.widths > 1);
    };
    await transition(assist);
    await transition(shelf);
    await transition(shelf);
    await transition(assist);
    await native();
    assert.equal(Number(await readValue()), 1.5);
    await key("KeyL");
    await has(shelf + "[aria-expanded=false]");
    await delay(350);
    await key("KeyL");
    await has(shelf + "[aria-expanded=true]");
    await layout("keyboard");
    const oldZoom = win.webContents.getZoomFactor();
    win.setContentSize(1290, 900);
    win.webContents.setZoomFactor(1.25);
    await layout("scaled");
    await snapshot("calc-scaled", 1290, 900);
    await click(assist);
    await layout("scaled right assistant");
    await click(assist);
    await click(shelf);
    win.webContents.setZoomFactor(oldZoom);
    await cdp.sendCommand("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: "reduce" },
        { name: "prefers-reduced-transparency", value: "reduce" },
      ],
    });
    await delay(340);
    await click(shelf);
    await wait(() => run(() => document.querySelector(".tool-shelf").inert), "shelf closed");
    assert.equal(
      await run(() =>
        document
          .querySelector(".tool-shelf")
          .getAnimations()
          .some((a) => a.playState === "running"),
      ),
      false,
    );
    await click(shelf);
    await layout("reduced motion");
    await cdp.sendCommand("Emulation.setEmulatedMedia", { features: [] });
    await open("矩形区域拉普拉斯方程");
    const field = await locate(".calc-field-preview canvas");
    await mouse("mousePressed", field.x, field.y - field.height / 4, {
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await mouse("mouseReleased", field.x, field.y - field.height / 4, {
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    assert(Math.abs(Number(await val("[data-param=p] input[type=number]")) - 0.75) < 0.02);
    await snapshot("calc-laplace-section", 1290, 860);
    await layout("potential section");
    await open("参数与多函数");
    const scene = await locate(graph);
    const fixed = graph + " [data-fixed-point]";
    const selectPoint = async (x, y) => {
      await mouse("mouseMoved", x, y);
      await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount: 1 });
      await mouse("mouseReleased", x, y, { button: "left", buttons: 0, clickCount: 1 });
    };
    await selectPoint(scene.x, scene.y - scene.height / 16);
    await has(fixed);
    const chosen = await run((q) => Number(document.querySelector(q).dataset.fixedPoint), fixed);
    assert(Math.abs(chosen) < 0.03);
    const pinnedValue = () =>
      run((q) => Number(document.querySelector(q + " circle").getAttribute("cy")), fixed);
    const v0 = await pinnedValue();
    await input('[data-param="b"] input[type=range]', "1.5");
    await wait(
      async () => Math.abs(v0 - (await pinnedValue()) - scene.height / 8) < 3,
      "pinned ordinate follows parameter",
    );
    const pin = await locate(fixed + " circle:last-of-type");
    await mouse("mousePressed", pin.x, pin.y, { button: "left", buttons: 1, clickCount: 1 });
    await mouse("mouseMoved", pin.x + scene.width / 12, pin.y, { button: "left", buttons: 1 });
    await mouse("mouseReleased", pin.x + scene.width / 12, pin.y, {
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await wait(
      () => run((q) => Math.abs(Number(document.querySelector(q)?.dataset.fixedPoint) - 1) < 0.03, fixed),
      "drag fixed point along curve",
    );
    await snapshot("calc-readout", 1366, 840);
    const resized = await locate(graph);
    await selectPoint(resized.x, resized.y + resized.height * 0.35);
    await wait(
      () => run((q) => !document.querySelector(q), fixed),
      "release pin on empty graph after resize",
    );
    await input('.calc-controls [aria-label="表达式 1"]', "y=x+100");
    await click('.calc-plot-tools [aria-label="适合曲线"]');
    await wait(
      () =>
        run(() => {
          const lines = [...document.querySelectorAll(".calc-svg path[data-line-id]")];
          return lines.length === 2 && lines.every((p) => !!p.getAttribute("d"));
        }),
      "fit external curve",
    );
    console.log("PASS fixed readout, slider, pointer trace and fitting offscreen functions");
  } finally {
    cdp.detach();
  }
  await click('.calc-toolbar [aria-label="新建计算"]');
  await has(".calc-controls .calc-expression");
  await has(".calc-svg");
  await run(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "2x+y=5\nx-y=1");
    document
      .querySelector(".calc-expression")
      .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await has('[data-mark="交点"]');
  await layout("multiline");
  await click('.calc-toolbar [aria-label="新建计算"]');
  await has(".calc-controls .calc-expression");
  await has(".calc-svg");
  await input(".calc-expression", "1/(x-.137)");

  await has("path[data-line-id]");
  const data = await run(() => document.querySelector("path[data-line-id]").getAttribute("d"));
  assert.equal((data.match(/M/g) ?? []).length, 2);
  await click('.calc-toolbar [aria-label="新建计算"]');
  await has(".calc-controls .calc-expression");
  await has(".calc-svg");
  await run(() => {
    const payload = new DataTransfer();
    payload.setData(
      "text/plain",
      Array.from({ length: 12 }, (_, i) => "y=sin(" + (i + 1) + "x)+a").join("\n"),
    );
    document
      .querySelector(".calc-controls .calc-expression")
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: payload, bubbles: true, cancelable: true }),
      );
  });
  const lineCount = () => run(() => document.querySelectorAll(".calc-svg path[data-line-id]").length);
  await wait(async () => (await lineCount()) === 12, "12 layers on one plot");
  await input('.calc-controls [aria-label="表达式 8"]', "sqrt(");
  await wait(async () => (await lineCount()) === 11, "unrelated layers survive a syntax error");
  await has('.calc-controls [aria-label="表达式 8"][aria-invalid=true]');
  await input('.calc-controls [aria-label="表达式 8"]', "y=sin(8x)+a");
  await wait(async () => (await lineCount()) === 12, "restored a valid curve");
  await click("[data-param=a] button[aria-pressed=false]");
  await wait(
    () => run(() => Number(document.querySelector("[data-param=a] input[type=number]").value) > 1.2),
    "parameter playback in a full chart",
  );
  await key("Escape", false);
  await has("[data-param=a] button[aria-pressed=false]");
  await has(shelf + "[aria-expanded=true]");
  await click('.calc-toolbar [aria-label="撤销"]');
  assert.equal(Number(await val("[data-param=a] input[type=number]")), 1);
  await layout("12 layers");
  console.log(
    "PASS common app shell, 12 expressions, temporary syntax error, Esc stops playback but preserves sidebar",
  );
  await fresh();
  await send("只画 sin(x)");
  await done(1);
  assert(
    await run(() => !!document.querySelector(".output-card") && !document.querySelector(".study-matrix")),
  );
  assert.equal(calls, 0);
  console.log("PASS multiequation paste, two disconnected branches, direct plotting without study flow");
}
