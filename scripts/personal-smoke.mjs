import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function personalChecks({ run, mock, has, click, wait, win, input, send, fresh, done }) {
  const queries = [],
    models = [];
  mock("ai:cancel", async () => {});
  mock("ai:generate", async (_, system, messages, _limit, _p, _format, scope, meter) => {
    models.push({ system, messages, scope });
    const text = JSON.stringify({
      title: "对照词典",
      template: "用中文解释术语 {{术语}}",
      icon: "preview",
      mode: "chat",
    });
    return meter ? { text, usage: { input: 100, output: 30, estimated: false } } : text;
  });
  mock("literature:search", async (_, payload) => {
    queries.push(payload.query);
    return {
      records: Array.from({ length: 20 }, (_, i) => ({
        id: "sample-" + i,
        title: "锂电池材料性能 · 合成数据 " + i,
        year: 2025,
        doi: "10.1234/example." + i,
        abstract: "界面测试用资料",
        verified: { doiVerified: true, verifiedSources: ["fixture"] },
      })),
      warnings: [],
    };
  });
  const screenshot = async (name) => {
    const output = process.env.ILLUMINATE_TOOLBOX_EVIDENCE_DIR;
    if (output) {
      await delay(510);
      await writeFile(join(output, name + ".png"), (await win.webContents.capturePage()).toPNG());
    }
  };
  const pick = async (text) => {
    await wait(
      () =>
        run((t) => {
          const dlg =
            document.querySelector("dialog.personal-dialog[open]") ??
            document.querySelector("#sidebar-tools[open]");
          const b = [...dlg.querySelectorAll("button:enabled")].find((el) => el.textContent.trim() === t);
          if (!b) return false;
          b.click();
          return true;
        }, text),
      text,
    );
    await delay(150);
  };
  const saved = () =>
    run(async () => {
      const read = (r) =>
        new Promise((ok, fail) => {
          r.onsuccess = () => ok(r.result);
          r.onerror = () => fail(r.error);
        });
      const db = await read(indexedDB.open("illuminate.personal.v2"));
      try {
        const tx = db.transaction(["items", "meta"]);
        const [rows, favorites] = await Promise.all([
          read(tx.objectStore("items").getAll()),
          read(tx.objectStore("meta").get("pins")),
        ]);
        return { items: rows.map((t) => t.current), favorites };
      } finally {
        db.close();
      }
    });
  const launch = async () => {
    await click(".toolbox-trigger");
    await has("#sidebar-tools[open]");
    await delay(300);
  };
  const close = () => click(".personal-dialog .pt-close");
  const home = (name) => click('.home-pin[title="' + name + '"]');
  const title = () => run(() => document.querySelector(".personal-dialog input")?.value);
  const field = ".personal-dialog .pt-value";
  const composer = ".conversation-composer textarea";
  const primary = ".personal-dialog .pt-primary";
  const submit = () => click(".conversation-composer form button[type=submit]:enabled");
  const check = async () => {
    const wrong = await run(() =>
      [
        ...document.querySelectorAll(
          ".personal-dialog[open],.launch-heading button,.launch-scopes button,.launch-tile:not([hidden]) .launch-app",
        ),
      ]
        .filter((t) => {
          const b = t.getBoundingClientRect();
          return b.width && (b.top < 0 || b.right > innerWidth || b.left < 0 || b.bottom > innerHeight);
        })
        .map((t) => t.textContent.trim().slice(0, 36)),
    );
    assert.deepEqual(wrong, []);
  };
  if (!process.argv.includes("--account-reopen")) {
    await launch();
    await click('[aria-label="收藏图形计算器"]');
    await click(".launch-new");
    await has(".pt-description");
    await input(".pt-description", "每次输入一段学术术语，解释原意并给出中英文对照");
    assert.equal(models.length, 0);
    await screenshot("create");
    await pick("AI 整理");
    await has("#pt-template");
    assert.equal(await title(), "对照词典");
    assert.equal(models.length, 1);
    assert.equal(models[0].messages.length, 1);
    assert(!JSON.stringify(models[0].messages).includes("默认工作区"));
    assert.equal((await saved()).items.length, 0);
    await close();
    await click(".launch-new");
    await pick("样本统计");
    await has("#pt-template");
    await click(primary);
    await has("[data-personal]");
    await click(".launch-close");
    await has(".home-pin");
    await send("创建一个叫「文献速查」的工具，每次输入主题，检索 20 篇带 DOI 的论文");
    await has("#pt-template");
    assert.equal(await title(), "文献速查");
    await check();
    await screenshot("editor");
    assert.equal((await saved()).items.length, 1);
    await click(primary);
    await has('.home-pin[title="文献速查"]');
    await send("收藏论文阅读");
    await has('.home-pin[title="论文阅读"]');
    await screenshot("favorites");
    assert.equal((await saved()).items.length, 2);
    assert.equal((await saved()).favorites.length, 4);
    await launch();
    await pick("常用");
    await check();
    await screenshot("toolbox");
    await pick("自建");
    await click(".launch-edit");
    await run(() => {
      const button = document.querySelector(".launch-tile:not([hidden]) .launch-app");
      button.focus();
      button.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
    });
    await delay(330);
    await click(".launch-done");
    const titles = await run(() =>
      [...document.querySelectorAll(".launch-tile:not([hidden]) .launch-app")].map((t) =>
        t.textContent.trim(),
      ),
    );
    assert.deepEqual(titles, ["文献速查", "样本统计"]);
    await pick("全部");
    await input(".launch-search input", "文献速查");
    await click(".launch-tile:not([hidden]) [data-personal]");
    await click(primary);
    await has(".pt-error");
    await close();
    await input(".launch-search input", "");
    await delay(350);
    await check();
    await screenshot("all");
    await click(".launch-close");
    assert.equal(queries.length, 0);
    assert.equal(models.length, 1);
    console.log(
      "PASS real launcher, optional mocked AI draft, cancel, favorite, local creation, chat, filtered reorder, validation, no implicit runs",
    );
    return;
  }
  await fresh();
  await has('.home-pin[title="文献速查"]');
  assert.equal((await saved()).favorites.length, 4);
  const pins = await run(() => [...document.querySelectorAll(".home-pin")].map((t) => t.title));
  assert.deepEqual(pins.slice(-2), ["文献速查", "样本统计"]);
  const switchMode = async (mode) => {
    await run((mode) => {
      const node = document.querySelector('[aria-label="研究助手权限模式"]');
      node.value = mode;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    }, mode);
    await delay(170);
  };
  await switchMode("readOnly");
  await home("文献速查");
  await input(field, "只读测试");
  await click(primary);
  await has(".pt-error");
  assert.match(await run(() => document.querySelector(".pt-error").textContent), /只读/);
  await close();
  await launch();
  await pick("自建");
  await click(".launch-tile:not([hidden]) [data-personal]");
  await input(field, "只读测试");
  await click(primary);
  await has(".pt-error");
  assert.match(await run(() => document.querySelector(".pt-error").textContent), /只读/);
  await close();
  await click(".launch-close");
  await switchMode("workspace");
  await send("用「文献速查」锂电池");
  await has(field);
  assert.equal(await run((q) => document.querySelector(q).value, field), "锂电池");
  await screenshot("preview");
  await check();
  await pick("填入对话");
  await wait(
    () => run((q) => document.querySelector(q)?.value.includes("核验 DOI"), composer),
    "draft preview",
  );
  assert.equal(queries.length, 0);
  assert.equal(models.length, 0);
  await input(composer, "/文献速查 锂电池");
  await submit();
  await has(field);
  await click(primary);
  await has('.desk-panel[open] [data-state="draft"]');
  await done(1);
  assert.equal(await run(() => document.querySelector('[aria-label="目标篇数"]').value), "20");
  assert.equal(queries.length, 0);
  await click(".desk-footer .desk-primary:enabled");
  await has('.desk-panel[open] [data-state="complete"]');
  assert.equal(queries[0], "锂电池");
  assert.equal(models.length, 0);
  await screenshot("result");
  assert(!JSON.stringify(await saved()).includes("锂电池"));
  await click('[aria-label="关闭任务中心"]');
  await click('[aria-label="保存为工具"]');
  await has("#pt-template");
  await close();
  await fresh();
  await home("样本统计");
  await input(field, "12，15，18");
  await click(primary);
  await has('.desk-panel[open] [data-state="draft"]');
  await click(".desk-footer .desk-primary:enabled");
  await has('.desk-panel[open] [data-state="complete"]');
  const report = await run(() => document.querySelector(".desk-panel[open] .desk-body").innerText);
  assert.match(report, /第 2 行 = 15/);
  assert.match(report, /第 3 行 = 3/);
  await screenshot("stats");
  await click('[aria-label="关闭任务中心"]');
  await fresh();
  await home("样本统计");
  await pick("编辑");
  await pick("创建副本");
  await input(".personal-dialog input", "第二组统计");
  await click(primary);
  assert.equal((await saved()).items.length, 3);
  await launch();
  await pick("自建");
  await click('[aria-label="编辑第二组统计"]');
  await pick("删除");
  await pick("确认删除");
  assert.equal((await saved()).items.length, 2);
  assert.equal((await saved()).favorites.length, 4);
  await click(".launch-close");
  await send("取消收藏论文阅读");
  assert.equal((await saved()).favorites.length, 3);
  await send("帮我创建一个加法工具，输入甲和乙，求两数之和");
  await input("#pt-template", "计算 {{甲}}+{{乙}}");
  await click(".pt-icon");
  await click('[aria-label="图形计算器图标"]');
  await click(primary);
  await run(() =>
    window.dispatchEvent(new KeyboardEvent("keydown", { ctrlKey: true, key: "k", cancelable: true })),
  );
  await input(".quick-find input", "加法");
  await click(".quick-find [aria-selected=true]");
  await has(field);
  await close();
  await send("运行加法，甲=5，乙=7");
  await has(field);
  assert.equal(await run(() => document.querySelector(".personal-dialog pre").innerText), "计算 5+7");
  await click(primary);
  await done(1);
  assert.match(
    await run(
      () => document.querySelector(".conversation-message:last-child")?.innerText ?? document.body.innerText,
    ),
    /12/,
  );
  await send("把上一条提问保存为工具，叫上次求和");
  await has("#pt-template");
  assert.equal(await title(), "上次求和");
  await close();
  await launch();
  await pick("自建");
  await click('[aria-label="编辑加法"]');
  await click(".pt-check input[type=checkbox]");
  await click(primary);
  await click(".launch-close");
  await click('button[aria-label="项目"]');
  await click('button[aria-label="创建项目"]');
  await input('dialog[aria-labelledby="project-editor-title"] input[required]', "模拟项目");
  await click('dialog[aria-labelledby="project-editor-title"] [type=submit]');
  await click('.rail-add-chat[aria-label="在模拟项目中新建对话"]');
  await has(".conversation-start");
  await has('.home-pin[title="加法"]');
  assert.equal(await run(() => document.querySelectorAll('.home-pin[title="文献速查"]').length), 0);
  await send("创建一个叫「文献速查」的工具，输入关键词，总结我提供的资料");
  await has("#pt-template");
  await click(primary);
  assert.equal(
    new Set((await saved()).items.filter((t) => t.title === "文献速查").map((t) => t.project)).size,
    2,
  );
  await launch();
  await pick("自建");
  assert.equal(
    await run(() => document.querySelectorAll(".launch-tile:not([hidden]) [data-personal]").length),
    2,
  );
  await click(".launch-close");
  assert.equal(models.length, 0);
  console.log(
    "PASS read-only in chat and launcher, quick find, save previous, same name isolated between projects, shared tool",
  );
  console.log(
    "PASS actual restart, slashes, draft, plan approval, 20 synthetic DOI records, Python mean 15 and sample SD 3, clone/delete, calculator, no remote model",
  );
}
