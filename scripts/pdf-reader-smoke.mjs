import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Exercise Chromium's real wheel handling on an isolated, synthetic library.
export async function checkContinuousReader(win, takeScreenshot) {
  const contents = win.webContents;
  const run = (fn, ...args) => contents.executeJavaScript(
    "(" + String(fn) + ")(..." + JSON.stringify(args) + ")", true,
  );
  const wait = async (test, label) => {
    const start = Date.now();
    do {
      if (await test()) return;
      await delay(60);
    } while (Date.now() - start < 10_000);
    throw Error("PDF reader did not reach " + label + " " + JSON.stringify(await status()));
  };
  const status = () => run(() => {
    const doc = document.querySelector(".pdf-reader__workspace");
    const bar = document.querySelector(".pdf-reader__toolbar");
    const rect = doc.getBoundingClientRect();
    const pages = [...doc.querySelectorAll("[data-page-number]")];
    const visible = pages.filter(p => p.getBoundingClientRect().bottom > rect.top &&
      p.getBoundingClientRect().top < rect.bottom && p.dataset.renderState === "ready");
    return {
      current: Number(bar.querySelector('[aria-label="当前页码"]').value),
      zoom: parseInt(bar.querySelector(".pdf-reader__zoom").textContent),
      top: doc.scrollTop, height: doc.clientHeight, width: doc.clientWidth,
      wide: doc.scrollWidth - doc.clientWidth,
      barWidth: bar.clientWidth, barOverflow: bar.scrollWidth - bar.clientWidth, barHeight: bar.clientHeight,
      max: doc.scrollHeight - doc.clientHeight,
      count: pages.length,
      visible: visible.map(p => +p.dataset.pageNumber),
      offset: visible.map(p => Math.round(p.getBoundingClientRect().top - rect.top)),
      x: Math.floor(rect.left + doc.clientWidth * .48), y: Math.floor(rect.top + doc.clientHeight * .5),
    };
  });
  const click = selector => run(s => document.querySelector(s).click(), selector);
  const at = async n => {
    const state = await status();
    return state.current === n && state.visible.includes(n);
  };
  const goto = async n => {
    await run(page => {
      const field = document.querySelector('input[aria-label="当前页码"]');
      field.focus();
      window.__litSmoke.setValue(field, String(page));
      field.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter",bubbles:true}));
    }, n);
    await wait(() => at(n), "page " + n);
  };

  const inspector = contents.debugger;
  inspector.attach("1.3");
  try {
    const wheel = async (deltaY, ctrl = false) => {
      const {x, y} = await status();
      await inspector.sendCommand("Input.dispatchMouseEvent", {
        type: "mouseWheel", x, y, deltaX: 0, deltaY, modifiers: ctrl ? 2 : 0,
      });
      await delay(265);
    };
    await wait(() => at(1), "first page");
    await wait(() => run(() => !!document.querySelector('[data-page-number="2"][data-render-state="ready"]')), "next bitmap");
    const start = await status();
    assert.equal(start.wide, 0, "fit width must avoid a horizontal scrollbar");
    assert.equal(start.barOverflow, 0, "tools must fit the reader");
    assert(start.barHeight <= 52, "tools must fit one row");
    const gap = await run(() => {
      const [p, q] = document.querySelectorAll(".pdf-reader__page-surface");
      return q.offsetTop - p.offsetTop - p.offsetHeight;
    });
    assert(gap > 0 && gap <= 22);
    const secondTop = await run(() => document.querySelector('[data-page-number="2"]').offsetTop);
    await wheel(Math.round(secondTop - start.height * .64));
    await wait(async () => (await status()).visible.join() === "1,2", "end of page one and start of page two");
    const middle = await status();
    assert.equal(middle.current,1);
    assert(middle.top > 0 && middle.top < secondTop);
    await takeScreenshot("reader-boundary");
    await wheel(Math.ceil(start.height * .35));
    await wait(() => at(2), "forward wheel");
    assert((await status()).top < secondTop, "the wheel must not snap to page two");
    await wheel(-Math.ceil(start.height * .35));
    await wait(() => at(1), "reverse wheel");
    assert((await status()).top > 0, "reverse wheel must not jump to the beginning");
    console.log("PASS real wheel scroll across page break in both directions", JSON.stringify(middle));
    await goto(7);
    await wheel(165);
    const before = await status();
    const anchor = () => run(() => {
      const sheet = document.querySelector('[data-page-number="7"]').getBoundingClientRect();
      const el = document.querySelector(".pdf-reader__workspace");
      const rect = el.getBoundingClientRect();
      return (rect.top + el.clientHeight / 2 - sheet.top) / sheet.height;
    });
    const initialY = await anchor();
    await wheel(-110,true);
    await wait(async () => (await status()).zoom > before.zoom, "Ctrl + wheel");
    assert(Math.abs(await anchor()-initialY)<.01, "zoom should keep the reading point under the mouse");
    await click('button[aria-label="适合宽度"]');
    await wait(() => run(()=>{
      const sheet=document.querySelector('[data-page-number="7"]');
      const doc=document.querySelector(".pdf-reader__workspace");
      return sheet?.dataset.renderState==="ready" && Math.abs(doc.clientWidth-sheet.offsetWidth-32)<=1 &&
        document.querySelector('[aria-label="适合宽度"]').getAttribute("aria-pressed")==="true";
    }),"fit full available width");
    assert.equal((await status()).wide,0);
    await click('button[aria-label="适合宽度"]');
    await wait(async () => (await status()).zoom === before.zoom && await at(7), "restore reading width");
    assert.equal((await status()).wide,0);
    await click('button[title="为当前页添加书签"]');
    await wait(() => run(() => !!document.querySelector('button[title="移除当前页书签"]')), "bookmark");
    await goto(12);
    await wait(() => run(() => {
      const p = document.querySelector('[data-page-number="12"]');
      return p && p.offsetWidth > p.offsetHeight && p.dataset.renderState === "ready";
    }),"mixed paper formats");
    assert.equal((await status()).wide,0);
    await goto(16);
    await wheel(1900);
    const end = await status();
    assert.equal(end.current,16);
    assert(Math.abs(end.top-end.max) < 2 && end.count <= 4);
    await click('button[aria-label="导航"]');
    await click(".pdf-reader__navigation-link");
    await wait(() => at(7),"jump from bookmark");
    console.log("PASS page field, Ctrl + wheel anchoring, fit, bounded page count, end and bookmark");

    await click('button[aria-label="搜索论文"]');
    await run(() => window.__litSmoke.setValue(document.querySelector(".pdf-reader__search input"), "reader check"));
    const matchAt = n => run(page => {
      const selected = document.querySelector(".pdf-reader__search-highlight.is-current");
      const body = document.querySelector(".pdf-reader__workspace").getBoundingClientRect();
      return +selected?.closest("[data-page-number]")?.dataset.pageNumber === page &&
        selected.getBoundingClientRect().top >= body.top && selected.getBoundingClientRect().bottom <= body.bottom;
    },n);
    await wait(() => matchAt(1), "find in article");
    await run(() => document.querySelector(".pdf-reader__search input")
      .dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})));
    await wait(() => matchAt(2),"next search match");
    await goto(10);
    await wheel(-225);
    assert((await status()).current > 8,"a manual scroll cannot be pulled back to the last match");
    await click('button[aria-label="关闭搜索"]');
    await goto(4);
    await click('button[aria-label="旋转"]');
    await wait(() => run(() => {
      const el=document.querySelector('[data-page-number="4"][data-render-state="ready"]');
      return el && el.offsetWidth > el.offsetHeight;
    }),"landscape");
    assert.equal((await status()).current,4);
    await click('button[aria-label="旋转"]');
    await click('button[aria-label="旋转"]');
    await click('button[aria-label="旋转"]');
    await wait(() => run(() => {
      const el=document.querySelector('[data-page-number="4"][data-render-state="ready"]');
      return el && el.offsetHeight > el.offsetWidth && el.querySelector(".pdf-reader__text-layer span");
    }),"portrait");
    await click('button[aria-label="更多 PDF 操作"]');
    assert.equal(await run(() => document.querySelectorAll(".pdf-reader__file-menu button").length),3);
    await click('button[aria-label="更多 PDF 操作"]');
    console.log("PASS cross-page search, rotation and reading controls");
    await run(() => {
      const text=document.querySelector('[data-page-number="4"] .pdf-reader__text-layer span');
      const range=document.createRange();
      range.selectNodeContents(text);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
    await wait(() => run(() => !!document.querySelector('[data-page-number="4"] .pdf-reader__selection-toolbar')), "text selection");
    await click('.pdf-reader__highlight-color--yellow');
    await wait(() => run(() => document.querySelector(".pdf-reader__annotation-notice")?.innerText.includes("高亮已写入 PDF。")),
      "persist highlight on the synthetic document");
    await wait(() => at(4), "same page after highlight");
    await click('[aria-label="关闭批注状态消息"]');
    await goto(1);
    await wheel(-600);
    const first = await status();
    assert.equal(first.top,0);
    assert.equal(first.current,1);
    console.log("PASS mixed sheet sizes, page-specific highlight write, first page boundary");

    const dimensions = win.getSize();
    try {
      win.setSize(1024, 730);
      await delay(500);
      const narrow = await status();
      assert.equal(narrow.barOverflow,0,"narrow toolbar");
      assert.equal(narrow.wide,0,"narrow fit");
      const nextTop = await run(() => document.querySelector('[data-page-number="2"]').offsetTop);
      await wheel(Math.round(nextTop - narrow.height * .3));
      await wait(() => at(2), "narrow scroll");
      await takeScreenshot("reader-narrow");
    } finally {
      win.setSize(...dimensions);
    }
    await delay(550);
    await goto(7);
    await wait(() => run(async () => {
      const lib = await window.illuminate.library.load();
      return lib.papers.some(p => p.pageCount === 16 && p.lastPage === 6);
    }),"saved reading position");
    console.log("PASS narrow layout, wheel and persisted position");
  } finally {
    if (inspector.isAttached()) inspector.detach();
  }
}
