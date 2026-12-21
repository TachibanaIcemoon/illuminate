import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function launchpadChecks({
  run,
  win,
  has,
  click,
  wait,
  snapshot,
  input,
  fresh,
  mock,
  reload,
  choose,
  send,
  done,
}) {
  let calls = 0;
  mock("ai:generate", async () => {
    calls++;
    throw Error("No model in this test");
  });
  const cdp = win.webContents.debugger;
  cdp.attach("1.3");
  const key = (key) =>
    run(
      (key) =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        ),
      key,
    );
  const open = async () => {
    await click(".toolbox-trigger");
    await has("#sidebar-tools[open]");
    await wait(
      () => run(() => document.activeElement === document.querySelector(".launch-search input")),
      "search focused",
    );
  };
  const visible = () =>
    run(() =>
      [...document.querySelectorAll(".launch-tile:not([hidden]) .launch-app")].map((b) =>
        b.textContent.trim(),
      ),
    );
  const point = (id) =>
    run((id) => {
      const r = document
        .querySelector('[data-slot="' + id + '"] .launch-app .launch-icon')
        .getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, id);
  const mouse = (type, p) =>
    cdp.sendCommand("Input.dispatchMouseEvent", {
      ...p,
      type,
      button: "left",
      buttons: type === "mouseReleased" ? 0 : 1,
      clickCount: 1,
    });
  const touch = (type, p) =>
    cdp.sendCommand("Input.dispatchTouchEvent", {
      type,
      touchPoints: p ? [{ ...p, id: 1, radiusX: 3, radiusY: 3 }] : [],
    });
  const order = () => run(() => [...document.querySelectorAll(".launch-tile")].map((n) => n.dataset.slot));
  const checkAlignment = async () => {
    const report = await run(() => {
      const list = [...document.querySelectorAll(".launch-tile:not([hidden]) .launch-app")];
      const rows = new Map();
      for (const el of list) {
        const icon = el.querySelector(".launch-icon").getBoundingClientRect();
        const label = el.querySelector(".launch-name").getBoundingClientRect();
        const row = el.closest(".launch-tile").style.gridRow;
        const r = rows.get(row) ?? [];
        r.push({
          x: icon.x + icon.width / 2,
          y: icon.y,
          base: label.bottom,
          size: icon.width,
          error: Math.abs(icon.x + icon.width / 2 - label.x - label.width / 2),
        });
        rows.set(row, r);
      }
      const groups = [...rows.values()];
      const first = groups[0][0];
      const pitch = groups[0][1].x - first.x;
      const close = (a, b) => Math.abs(a - b) < 1;
      return {
        size: first.size,
        pitch,
        rows: groups.map((g) => g.length),
        aligned: groups.every(
          (r) =>
            close(r[0].x + r.at(-1).x, innerWidth) &&
            r.every(
              (v, i) =>
                v.error < 1 &&
                close(v.size, first.size) &&
                close(v.y, r[0].y) &&
                close(v.base, r[0].base) &&
                close(v.x, r[0].x + pitch * i),
            ),
        ),
      };
    });
    assert(report.aligned, JSON.stringify(report));
    console.log("PASS icon centers, label baselines and pitch", JSON.stringify(report));
  };
  const arrange = async () => {
    const initial = await order();
    const after = initial.slice();
    after.splice(2, 0, after.splice(initial.indexOf("preview"), 1)[0]);
    const from = await point("preview"),
      to = await point("spectrum");
    await mouse("mousePressed", from);
    await mouse("mouseMoved", { x: from.x + 10, y: from.y - 8 });
    await has(".launch-floating");
    await mouse("mouseMoved", to);
    await wait(async () => (await order())[2] === "preview", "reflow with captured pointer");
    assert(
      await run(
        () =>
          document.querySelectorAll(".launch-tile[data-lifted=true]").length === 1 &&
          [...document.querySelectorAll(".launch-tile")].some((n) => n.getAnimations().length),
      ),
    );
    await delay(290);
    await mouse("mouseReleased", to);
    await cdp.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x: 24, y: 80 });
    await delay(360);
    assert.deepEqual(await order(), after);
    await has("#sidebar-tools[open][data-moving=false]");
    await checkAlignment();
    await reload();
    await open();
    await delay(440);
    assert.deepEqual(await order(), after);
    await snapshot("launchpad-reordered", 1440, 900);
    await mouse("mousePressed", await point("preview"));
    await mouse("mouseMoved", await point("settings"));
    await has(".launch-floating");
    await key("Escape");
    await mouse("mouseReleased", to);
    await delay(370);
    assert.deepEqual(await order(), after);
    await click(".launch-edit");
    await has('#sidebar-tools[data-editing="true"]');
    await delay(120);
    await key("ArrowRight");
    await delay(280);
    // Reordering keeps focus on the tool that just moved.
    assert.equal((await order())[1], "calculator");
    assert.equal(await run(() => document.activeElement.dataset.tool), "calculator");
    await snapshot("launchpad-arrange", 1440, 900);
    const bounds = () =>
      run(() =>
        [...document.querySelectorAll(".launch-tile:not([hidden]) .launch-app")].map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x + r.width / 2, size: el.querySelector(".launch-icon").offsetWidth };
        }),
      );
    const base = await bounds();
    await choose('[aria-label="图标大小"]', "small");
    await choose('[aria-label="图标间距"]', "compact");
    await choose('[aria-label="末行对齐"]', "left");
    await delay(380);
    const compact = await bounds();
    assert(compact[0].size < base[0].size);
    assert(compact[1].x - compact[0].x < base[1].x - base[0].x);
    assert(Math.abs(compact[0].x - compact[18].x) < 1);
    await snapshot("launchpad-custom", 1440, 900);
    await run(() => document.querySelector(".launch-app").focus());
    await key("Escape");
    await delay(340);
    assert.deepEqual(await order(), after);
    assert.deepEqual(await bounds(), base);
    await cdp.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: true });
    await touch("touchStart", await point("preview"));
    await delay(500);
    await has("#sidebar-tools[data-editing=true][data-moving=true]");
    await touch("touchMove", await point("data"));
    await delay(310);
    await touch("touchEnd");
    await delay(320);
    assert.equal((await order())[1], "preview");
    await choose('[aria-label="图标大小"]', "large");
    await choose('[aria-label="图标间距"]', "wide");
    await click(".launch-done");
    await delay(380);
    const wide = await bounds();
    assert(wide[0].size > base[0].size);
    assert(wide[1].x - wide[0].x > base[1].x - base[0].x);
    await geometry();
    await reload();
    await open();
    await delay(460);
    assert.deepEqual(await bounds(), wide);
    assert.equal((await order())[1], "preview");
    console.log("PASS icon size, spacing, last row alignment, cancel and persisted preferences");
    await cdp.sendCommand("Emulation.setTouchEmulationEnabled", { enabled: false });
    await click(".launch-edit");
    await click(".launch-reset");
    await click(".launch-done");
    await delay(370);
    assert.deepEqual(await order(), initial);
    await click(".launch-close");
    await delay(240);
    await open();
    await delay(530);
    assert.deepEqual(await order(), initial);
    console.log(
      "PASS pointer insert, FLIP, real app reload, Esc rollback, edit keyboard, touch hold, save and reset",
    );
  };
  const geometry = async () => {
    await delay(475);
    const result = await run(() => {
      const list = Array.from(document.querySelectorAll(".launch-tile:not([hidden]) .launch-app"));
      const bounds = list.map((el) => el.getBoundingClientRect());
      const first = bounds[0];
      const bad = list.filter((el, i) => {
        const b = bounds[i];
        return (
          b.top < 0 ||
          b.left < 0 ||
          b.right > innerWidth ||
          b.bottom > innerHeight ||
          !el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + 8)) ||
          el.scrollWidth > el.clientWidth + 1
        );
      });
      return {
        size: [innerWidth, innerHeight],
        count: list.length,
        firstX: first.x,
        icons: list.filter((el) => el.querySelector("svg")).length,
        overflow: bad.map((el) => el.textContent),
      };
    });
    assert.deepEqual(result.overflow, []);
    assert.equal(result.icons, result.count);
    console.log("PASS launchpad geometry", JSON.stringify(result));
  };
  try {
    win.setContentSize(1440, 900);
    await delay(480);
    const animation = await run(async () => {
      const d = document.querySelector("#sidebar-tools");
      document.querySelector(".toolbox-trigger").click();
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
      return {
        modal: d.matches(":modal"),
        animation: d.getAnimations({ subtree: true }).some((a) => a.playState === "running"),
      };
    });
    assert(animation.modal);
    assert(animation.animation);
    await geometry();
    const all = await visible();
    assert.equal(all.length, 24);
    assert.equal(all[0], "图形计算器");
    await checkAlignment();
    await snapshot("launchpad", 1440, 900);
    await arrange();
    await key("ArrowDown");
    assert.equal(await run(() => document.activeElement.dataset.tool), "calculator");
    await key("ArrowRight");
    assert.equal(await run(() => document.activeElement.dataset.tool), "data");
    await key("Escape");
    await has("#sidebar-tools[inert]");
    await delay(230);
    await open();
    await click('[data-skill-toggle="preview"]');
    await has("#tool-pages-preview:not([hidden])");
    await delay(260);
    await snapshot("launchpad-folder", 1440, 900);
    await key("Escape");
    await delay(300);
    await has("#sidebar-tools[open] #tool-pages-preview[hidden]");
    await run(() => document.querySelector(".launch-search input").focus());
    for (const text of [
      "图形计算器",
      "数学计算器",
      "/calc",
      "函数绘图",
      "graphing calculator",
      "科学计算",
      "Desmos",
    ]) {
      await input(".launch-search input", text);
      assert((await visible()).includes("图形计算器"), text);
    }
    await input(".launch-search input", "HPLC");
    assert.equal((await visible())[0], "HPLC 批量分析");
    await input(".launch-search input", "__no_such_app__");
    await has(".launch-empty");
    await key("Escape");
    await delay(150);
    assert.equal((await visible()).length, 24);
    await input(".launch-search input", "图形计算器");
    await snapshot("launchpad-search", 1440, 900);
    await key("Enter");
    await has(".calc-svg");
    await has('.calc-controls [aria-label="表达式 1"]');
    await wait(
      () => run(() => !document.querySelector("#workspace-shelf").inert),
      "expressions shelf visible",
    );
    assert(!(await run(() => document.querySelector("dialog[open]") !== null)));
    await delay(380);
    await run(() => document.querySelector(".calc-controls .calc-expression").focus());
    const typeKey = async (key, code, windowsVirtualKeyCode) => {
      const options = { key, code, windowsVirtualKeyCode };
      await cdp.sendCommand("Input.dispatchKeyEvent", {
        type: "keyDown",
        ...options,
        text: key === "Enter" ? "\r" : key,
      });
      await cdp.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", ...options });
    };
    await typeKey("y", "KeyY", 89);
    await typeKey("=", "Equal", 187);
    await typeKey("x", "KeyX", 88);
    await wait(
      () =>
        run(
          () =>
            document.querySelector(".calc-controls .calc-expression").value === "y=x" &&
            document.querySelectorAll(".calc-svg path[data-line-id]").length === 1,
        ),
      "typing = keeps the expression editable",
    );
    await typeKey("Enter", "Enter", 13);
    await has('.calc-controls [aria-label="表达式 2"]');
    await delay(100);
    await typeKey("2", "Digit2", 50);
    await typeKey("+", "NumpadAdd", 107);
    await typeKey("3", "Digit3", 51);
    await wait(
      () => run(() => document.querySelector(".calc-answer output")?.textContent.trim() === "= 5"),
      "typing in a second row",
    );
    await typeKey("Enter", "Enter", 13);
    await has(".calc-history button");
    assert.equal(await run(() => document.querySelectorAll(".calc-svg path[data-line-id]").length), 1);
    console.log("PASS physical y=x, Enter for a new row and numeric 2+3 on the same live graph");
    console.log("PASS keyboard, nested pages, alias search, clear query and launch focused graph");
    await fresh();
    await open();
    await click('[data-skill-toggle="experiment"]');
    await has('#tool-pages-experiment:not([hidden]) [data-subpage-id="design"]');
    await click('#tool-pages-experiment [data-subpage-id="design"]');
    await has('[data-testid="guided-design"],[data-testid="design-workspace"]');
    assert.equal(await run(() => !!document.querySelector("#sidebar-tools[open]")), false);
    await fresh();
    await send("打开图形计算器");
    await has(".calc-svg");
    await has(".calc-controls .calc-expression");
    await fresh();
    win.setContentSize(1000, 680);
    await delay(400);
    await cdp.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await open();
    assert.equal(
      await run(
        () =>
          document
            .querySelector("#sidebar-tools")
            .getAnimations({ subtree: true })
            .filter((a) => a.playState === "running").length,
      ),
      0,
    );
    await geometry();
    win.webContents.setZoomFactor(1.25);
    await delay(350);
    await has('.launch-pages button[aria-label="第 2 页"]');
    await geometry();
    await checkAlignment();
    await snapshot("launchpad-compact", 1024, 680);
    // Measure every control at compact widths, including the combination
    // with the least spare room between neighboring captions.
    await click(".launch-edit");
    await choose('[aria-label="图标大小"]', "large");
    await choose('[aria-label="图标间距"]', "compact");
    for (const factor of [1, 1.25, 1.5, 1.75, 2]) {
      win.webContents.setZoomFactor(factor);
      await delay(300);
      await geometry();
      await checkAlignment();
      const issues = await run(() => {
        const items = [
          ...document.querySelectorAll(
            ".launch-tile:not([hidden]) .launch-app, .launch-guide label, .launch-actions button, .launch-pages button",
          ),
        ];
        const rects = items.map((n) => n.getBoundingClientRect());
        return items
          .filter((el, i) => {
            const a = rects[i];
            if (a.top < 0 || a.left < 0 || a.bottom > innerHeight || a.right > innerWidth) return true;
            return rects.some(
              (b, j) =>
                i !== j &&
                a.left < b.right - 1 &&
                a.right > b.left + 1 &&
                a.top < b.bottom - 1 &&
                a.bottom > b.top + 1,
            );
          })
          .map((el) => el.getAttribute("aria-label") || el.innerText);
      });
      assert.deepEqual(issues, [], "layout at zoom " + factor + " overlaps: " + issues.join(","));
    }
    win.webContents.setZoomFactor(1.25);
    await delay(300);
    await click(".launch-reset");
    await click(".launch-done");
    await delay(150);
    console.log("PASS 100–200% window zoom: large icons, compact spacing, edit controls and page buttons");
    await openCompactDrag();
    async function openCompactDrag() {
      const initial = await order();
      const start = await point("calculator");
      const edge = await run(() => ({ x: innerWidth - 16, y: Math.round(innerHeight / 2) }));
      await mouse("mousePressed", start);
      await mouse("mouseMoved", edge);
      await has('.launch-pages [aria-label="第 2 页"][aria-current="page"]');
      await delay(230);
      const dest = await point("settings");
      await mouse("mouseMoved", dest);
      await mouse("mouseReleased", dest);
      await delay(225);
      assert.equal((await order()).at(-1), "calculator");
      assert.equal(
        await run(() => document.querySelector("#sidebar-tools").getAnimations({ subtree: true }).length),
        0,
      );
      await click(".launch-edit");
      await click(".launch-reset");
      await click(".launch-done");
      await delay(180);
      assert.deepEqual(await order(), initial);
      console.log("PASS edge dwell, centered short row, cross-page drop, reduced motion and restore");
    }
    await checkAlignment();
    const a = await visible();
    await run(() =>
      document
        .querySelector(".launch-stage")
        .dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true })),
    );
    await has('.launch-pages [aria-label="第 2 页"][aria-current="page"]');
    const b = await visible();
    assert.deepEqual([...a, ...b], all);
    await geometry();
    await checkAlignment();
    await snapshot("launchpad-small", 1000, 680, "dark");
    await click('.launch-pages button[aria-label="第 1 页"]');
    await click(".launch-stage");
    await has("#sidebar-tools[inert]");
    await cdp.sendCommand("Emulation.setEmulatedMedia", { features: [] });
    win.webContents.setZoomFactor(1);
    win.setContentSize(1344, 850);
    await delay(450);
    await open();
    await snapshot("launchpad-dark", 1344, 850, "dark");
    await click(".launch-close");
    await delay(260);
    await run(() =>
      window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "k", cancelable: true })),
    );
    await input(".quick-find input", "图形计算器");
    await wait(
      () =>
        run(() =>
          document.querySelector(".quick-find [aria-selected=true]")?.textContent.includes("图形计算器"),
        ),
      "global search matches graphing calculator",
    );
    await click(".quick-find [aria-selected=true]");
    await has(".calc-svg");
    assert.equal(calls, 0);
    console.log(
      "PASS animated start, reduced motion, 125% compact paging, wheel, dark and global search, zero provider calls",
    );
  } finally {
    cdp.detach();
  }
}
