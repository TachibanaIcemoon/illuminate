import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const require = createRequire(import.meta.url);
const { version } = require("../package.json");
const qaRoot = join(root, ".qa", "reactio-desktop");
const packagedApp = join(root, "release", "v" + version, "win-unpacked", "resources", "app.asar");

if (!process.versions.electron) {
  const packaged = process.argv.includes("--packaged");
  if (packaged) await access(packagedApp);
  await mkdir(qaRoot, { recursive: true });
  const run = await mkdtemp(join(qaRoot, packaged ? "packaged-" : "source-"));
  const loader = join(run, "loader");
  await mkdir(loader);
  await writeFile(join(loader, "package.json"), JSON.stringify({ name: "illuminate-reactio-qa", main: "entry.mjs", version }));
  await writeFile(join(loader, "entry.mjs"), "import " + JSON.stringify(pathToFileURL(script).href) + ";\n");
  console.log("Reactio Draw evidence " + run);
  await new Promise((resolve, reject) => {
    const child = spawn(require("electron"), [loader, "--user-data-dir=" + join(run, "profile")], {
      cwd: root, windowsHide: true, stdio: "inherit",
      env: { ...process.env, ILLUMINATE_REACTIO_QA: JSON.stringify({ run, packaged }) },
    });
    const timer = setTimeout(() => { child.kill(); reject(new Error("Reactio Draw desktop test timed out.")); }, 170_000);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("close", (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error("Reactio Draw test failed (" + code + ").")); });
  });
} else {
  void desktop().catch((error) => {
    console.error(error);
    require("electron").app.exit(1);
  });
}

async function desktop() {
  const { app, BrowserWindow, dialog } = require("electron");
  const { run, packaged } = JSON.parse(process.env.ILLUMINATE_REACTIO_QA);
  assert.equal(dirname(run), qaRoot);
  const profile = join(run, "profile");
  await mkdir(profile, { recursive: true });
  for (const key of ["appData", "userData", "sessionData", "crashDumps"]) app.setPath(key, profile);
  app.setAppLogsPath(profile);
  const appPath = packaged ? packagedApp : root;
  app.setAppPath(appPath);
  dialog.showErrorBox = (title, message) => console.error(title, message);
  await import(pathToFileURL(join(appPath, "dist-electron", "electron", "main.js")).href);
  const window = await until(() => BrowserWindow.getAllWindows()[0], "desktop window");
  window.setSize(1280, 880);
  const outside = [];
  let modelOrigin;
  window.webContents.session.webRequest.onBeforeRequest((request, callback) => {
    const cancel = /^https?:/i.test(request.url) && new URL(request.url).origin !== modelOrigin;
    if (cancel) outside.push(new URL(request.url).origin);
    callback({ cancel });
  });
  const runJS = (fn, ...args) => window.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")", true);
  const visible = (selector) => until(() => runJS((selector) => !!document.querySelector(selector), selector), selector);

  async function click(label, selector = "button") {
    await until(() => runJS((label, selector) => {
      const el = [...document.querySelectorAll(selector)].find((node) => !node.disabled &&
        (node.textContent.trim() === label || node.getAttribute("aria-label") === label));
      if (!el) return false;
      el.click();
      return true;
    }, label, selector), "button " + label);
  }
  async function message(text) {
    await visible('[aria-label="研究消息"]');
    await runJS((text) => {
      const box = document.querySelector('[aria-label="研究消息"]');
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value").set.call(box, text);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    }, text);
  }
  async function newConversation() {
    await click("新对话", ".sidebar button");
    await until(() => runJS(() => {
      const box = document.querySelector('[aria-label="研究消息"]');
      return box?.value === "" && !!document.querySelector('.conversation-main[data-empty="true"]');
    }), "new conversation ready");
  }
  async function graph() {
    await until(() => runJS(() => {
      const image = [...document.querySelectorAll(".reactio-chat-card img")].at(-1);
      return image?.complete && image.naturalWidth > 10 && image.naturalHeight > 10;
    }), "actual image in the conversation");
  }
  async function frameCall(op, args = {}) {
    return runJS((op, args) => new Promise((resolve, reject) => {
      const frame = document.querySelector('.reactio-sheet iframe');
      const originWindow = frame?.contentWindow;
      if (!originWindow) { reject(Error("drawing frame missing")); return; }
      const id = 321987512;
      const timeout = setTimeout(() => { window.removeEventListener("message", receive); reject(Error(op + " timed out")); }, 8000);
      const receive = (event) => {
        if (event.source !== originWindow || event.data?.id !== id) return;
        clearTimeout(timeout);
        window.removeEventListener("message", receive);
        if (event.data.ok) resolve(event.data.result);
        else reject(Error(event.data.error));
      };
      window.addEventListener("message", receive);
      originWindow.postMessage({ reactio: 1, id, op, args }, "*");
    }), op, args);
  }
  async function snapshot() {
    await visible('.reactio-export-buttons button:not(:disabled)');
    return JSON.parse(await frameCall("illuminate-snapshot")).state.mol;
  }
  async function testQuickPreview3D() {
    const original = await snapshot();
    const editor = window.webContents.mainFrame.frames.find((candidate) => candidate.url.includes("/reactio-draw/index.html"));
    assert(editor, "the open drawing frame exists");
    const inEditor = (fn) => editor.executeJavaScript("(" + fn + ")()", true);
    const previewOpen = () => inEditor(() => !!document.querySelector(".illuminate-3d-preview[open]"));
    const press = (keyCode) => {
      window.webContents.sendInputEvent({ type: "keyDown", keyCode });
      window.webContents.sendInputEvent({ type: "keyUp", keyCode });
    };
    assert(await runJS(() => document.activeElement === document.querySelector(".reactio-sheet iframe")),
      "opening a drawing makes the Space shortcut available");
    window.focus();
    press("Space");
    await until(() => inEditor(() => {
      const canvas = document.querySelector(".illuminate-3d-preview[open] .illuminate-3d-view:not([hidden]) canvas");
      return Boolean(canvas?.clientWidth && canvas.clientHeight);
    }), "Space opens the 3D model");
    const changed = await inEditor(() => {
      const canvas = document.querySelector(".illuminate-3d-preview canvas");
      const before = canvas.toDataURL();
      const pointer = (type, clientX, clientY, buttons) => {
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY, buttons, pointerId: 1 }));
      };
      pointer("pointerdown", 100, 100, 1);
      pointer("pointermove", 205, 146, 1);
      pointer("pointerup", 205, 146, 0);
      const rotated = canvas.toDataURL();
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, cancelable: true }));
      const zoomed = canvas.toDataURL();
      return { rotated: before !== rotated, zoomed: rotated !== zoomed };
    });
    assert.deepEqual(changed, { rotated: true, zoomed: true }, "the preview canvas reacts to drag and wheel input");
    await writeFile(join(run, "reactio-3d-preview.png"), (await window.capturePage()).toPNG());
    press("Escape");
    await until(async () => !await previewOpen(), "Escape closes the 3D preview");

    await click("3D 预览", ".reactio-toolbar button");
    await until(previewOpen, "the toolbar opens the same 3D preview");
    press("Space");
    await until(async () => !await previewOpen(), "Space toggles the preview closed");
    assert.deepEqual(await snapshot(), original, "opening and rotating the 3D preview preserves the drawing");

    const originalTitle = await runJS(() => {
      const title = document.querySelector('[aria-label="图稿名称"]');
      title.focus();
      title.setSelectionRange(title.value.length, title.value.length);
      return title.value;
    });
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    window.webContents.sendInputEvent({ type: "char", keyCode: " " });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await until(() => runJS((title) => document.querySelector('[aria-label="图稿名称"]').value === title + " ", originalTitle),
      "Space remains an ordinary character in the title field");
    assert.equal(await previewOpen(), false);
    press("Backspace");
    await until(() => runJS((title) => document.querySelector('[aria-label="图稿名称"]').value === title, originalTitle),
      "the drawing title is restored");
    console.log("PASS Space opens real 3D preview, drag rotates it, Space and Escape close it, drawing and typing are preserved");
  }
  async function download(label, filename) {
    const saved = join(run, filename);
    const completion = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("No download for " + label)), 22_000);
      window.webContents.session.once("will-download", (_event, item) => {
        item.setSavePath(saved);
        item.once("done", (_itemEvent, state) => {
          clearTimeout(timer);
          if (state === "completed") resolve(saved);
          else reject(Error("Download " + state));
        });
      });
    });
    await click(label);
    return readFile(await completion);
  }
  async function supply(selector, name, bytes) {
    await visible(selector);
    await runJS((selector, name, base64) => {
      const input = document.querySelector(selector);
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, selector, name, bytes.toString("base64"));
  }
  async function testLegacyDrawing() {
    const id = "legacy-drawing-smoke";
    const title = "升级前的乙醇图稿";
    const navigate = () => runJS((id) => {
      window.dispatchEvent(new CustomEvent("illuminate:open-workspace-document", {
        detail: { namespace: "drawing", projectID: "default-workspace", id },
      }));
    }, id);
    await runJS(async (id, title) => {
      localStorage.setItem("illuminate.structure-drawing-editor", "legacy");
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open("illuminate-workbench", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const projectID = "default-workspace", namespace = "drawing", updatedAt = Date.now();
      const key = JSON.stringify([projectID, namespace, id]);
      const atom = (id, element, x, y) => ({ id, element, x, y, charge: 0 });
      const bond = (id, begin, end) => ({ id, begin, end, order: 1, stereo: "plain" });
      const record = { id, title, updatedAt: new Date(updatedAt).toISOString(),
        atoms: [atom("c1", "C", 0, 0), atom("c2", "C", 32, 17), atom("o1", "O", 64, 0)],
        bonds: [bond("b1", "c1", "c2"), bond("b2", "c2", "o1")], annotations: [], warnings: [] };
      const asset = { key, id, namespace, projectID, title, updatedAt };
      await new Promise((resolve, reject) => {
        const transaction = db.transaction(["documents", "assets"], "readwrite");
        transaction.oncomplete = resolve;
        transaction.onabort = () => reject(transaction.error);
        transaction.objectStore("documents").put({ ...asset, record });
        transaction.objectStore("assets").put(asset);
      });
      db.close();
    }, id, title);
    await navigate();
    await until(() => runJS((title, id) => document.querySelector('input[aria-label="图稿名称"]')?.value === title &&
      document.querySelector('select[aria-label="选择 Reactio 图稿"]')?.value === id, title, id), "legacy drawing opens in Reactio");
    assert.equal((await snapshot()).atoms.length, 3);
    assert.equal(await runJS(() => !!document.querySelector(".structure-editor-tabs, .structure-documents")), false);
    await frameCall("illuminate-smiles", { text: "O" });
    await until(() => runJS(() => document.querySelector(".reactio-status")?.textContent.includes("已保存")), "converted drawing saved");
    const frame = window.webContents.mainFrame.frames.find((item) => item.url.includes("/reactio-draw/index.html"));
    assert(frame);
    assert.equal(await frame.executeJavaScript('document.body.innerText.includes("Browser storage is full")'), false);
    await navigate();
    assert.equal((await snapshot()).atoms.length, 4);
    const backup = await runJS((id) => new Promise((resolve, reject) => {
      const open = indexedDB.open("illuminate-workbench", 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const get = db.transaction("documents").objectStore("documents").get(JSON.stringify(["default-workspace", "drawing", id]));
        get.onsuccess = () => { db.close(); resolve(get.result?.record?.atoms.length); };
        get.onerror = () => { db.close(); reject(get.error); };
      };
    }), id);
    assert.equal(backup, 3);
    console.log("PASS existing drawing opens and keeps its edited Reactio copy through the prior link");
  }
  try {
    await visible(".conversation-main");
    assert(await runJS(() => !!document.querySelector(".sidebar-new-conversation button:enabled")),
      "The first interactive chat frame has the project index needed by legacy drawing links");
    assert.equal(await runJS(() => window.illuminate.app.version()), version);
    await testLegacyDrawing();
    await newConversation();
    await message("帮我画一个苯环分子");
    await click("发送", ".conversation-composer button");
    await graph();
    const molecule = await download("下载 CDXML", "benzene.cdxml");
    assert.match(molecule.toString("utf8"), /<CDXML\b/);
    await click("打开二维结构", ".reactio-chat-actions button");
    assert.equal((await snapshot()).atoms.length, 6);
    assert.equal(await runJS(() => document.querySelector(".reactio-sheet iframe").getAttribute("sandbox")), "allow-scripts");
    await testQuickPreview3D();
    await frameCall("illuminate-smiles", { text: "O" });
    assert.equal((await snapshot()).atoms.length, 7);
    await until(() => runJS(() => document.querySelector(".reactio-status")?.textContent.includes("已保存")), "the editable drawing is saved");
    await click("后退", ".window-toolbar button");
    await graph();
    await click("打开二维结构", ".reactio-chat-actions button");
    assert.equal((await snapshot()).atoms.length, 7);
    console.log("PASS natural-language offline benzene in Reactio, editable handoff and saved changes");

    const fixture = join(root, "src", "renderer", "chemistry", "fixtures", "chemdraw", "retro-scheme.cdx");
    const target = window.webContents.mainFrame.frames.find((candidate) => candidate.url.includes("/reactio-draw/index.html"));
    assert(target);
    const bytes = (await readFile(fixture)).toString("base64");
    await target.executeJavaScript("(" + ((name, base64) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name));
      document.getElementById("cv").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }).toString() + ")(..." + JSON.stringify([basename(fixture), bytes]) + ")");
    await until(() => runJS(() => document.querySelector('input[aria-label="图稿名称"]')?.value === "retro-scheme"), "ChemDraw binary fixture");
    assert.equal(await runJS(() => [...document.querySelectorAll('select[aria-label="选择 Reactio 图稿"] option')]
      .some((option) => option.textContent === "苯环")), true);
    const imported = await snapshot();
    assert(imported.atoms.length > 0 && imported.arrows.length > 0);
    const exportedCdx = await download("导出 CDX", "imported-reaction.cdx");
    const exportedXml = await download("导出 CDXML", "imported-reaction.cdxml");
    assert.equal(exportedCdx.subarray(0, 8).toString("ascii"), "VjCD0100");
    assert.match(exportedXml.toString("utf8"), /<CDXML\b/);
    console.log("PASS real CDX fixture, original arrow and atoms, CDX/CDXML export");

    await newConversation();
    await message("/draw 反应 CCO>>CC=O");
    await click("发送", ".conversation-composer button");
    await graph();
    await writeFile(join(run, "reaction-in-chat.png"), (await window.capturePage()).toPNG());
    const reaction = await download("下载 CDX", "chat-reaction.cdx");
    assert.equal(reaction.subarray(0, 8).toString("ascii"), "VjCD0100");
    await click("打开二维结构", ".reactio-chat-actions button");
    const first = await snapshot();
    assert.equal(first.atoms.length, 6);
    assert.equal(first.arrows.length, 1);

    await newConversation();
    await message("/draw ");
    await supply('.conversation-composer input[aria-label="选择对话附件"]', "chat-reaction.cdx", reaction);
    await until(() => runJS(() => document.querySelector('.conversation-composer .file-chip')?.textContent.includes("chat-reaction.cdx")), "parsed chat attachment");
    await click("发送", ".conversation-composer button");
    await graph();
    await click("打开二维结构", ".reactio-chat-actions button");
    const roundTrip = await snapshot();
    assert.equal(roundTrip.atoms.length, first.atoms.length);
    assert.equal(roundTrip.bonds.length, first.bonds.length);
    assert.equal(roundTrip.arrows.length, first.arrows.length);
    const xmlFixture = join(root, "src", "renderer", "chemistry", "fixtures", "chemdraw", "alanine.cdxml");
    await supply('input[aria-label="打开 ChemDraw 图稿"]', basename(xmlFixture), await readFile(xmlFixture));
    await until(() => runJS(() => document.querySelector('input[aria-label="图稿名称"]')?.value === "alanine"), "CDXML fixture");
    assert((await snapshot()).atoms.length > 0);
    await writeFile(join(run, "reactio-workbench.png"), (await window.capturePage()).toPNG());
    await newConversation();
    await message("/draw SMILES C[C@H](N)C(=O)O");
    await click("发送", ".conversation-composer button");
    await graph();
    const stereochemistry = await download("下载 CDXML", "stereochemistry.cdxml");
    assert.match(stereochemistry.toString("utf8"), /Display="(?:Wedge|WedgedHash|HollowWedge)[^"]*"/i);
    assert.deepEqual(outside, []);
    console.log("PASS /draw reaction and chiral SMILES, chat attachment, CDX round trip and CDXML import");

    let modelCalls = 0;
    const mock = createServer(async (request, response) => {
      let payload = "";
      for await (const chunk of request) payload += chunk;
      const { messages } = JSON.parse(payload);
      if (!messages[0]?.content.includes("reactio_draw") || (modelCalls && !messages.at(-1)?.content.includes('"namespace":"reactio-draw"'))) {
        response.writeHead(400).end("The drawing tool or its receipt was missing");
        return;
      }
      const content = modelCalls++ ? "图稿已保存。"
        : JSON.stringify({ action: "tool", tool: "reactio_draw", arguments: { smiles: "CC(O)CO", title: "1,2-丙二醇" } });
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve));
    modelOrigin = "http://127.0.0.1:" + mock.address().port;
    try {
      await runJS(async (origin) => {
        const { settings, library, credentials } = window.illuminate;
        await credentials.write("deepseek", "loopback-drawing-test");
        const { preferences } = await library.load();
        await settings.save({ ...preferences, provider: "deepseek", configurations: {
          ...preferences.configurations, deepseek: { baseURL: origin, model: "reactio-loopback" },
        } });
      }, modelOrigin);
      await newConversation();
      await message("/draw 请绘制1,2-丙二醇");
      await click("发送", ".conversation-composer button");
      await graph();
      await until(() => modelCalls === 2, "model received the completed Reactio drawing receipt");
      console.log("PASS natural-language /draw dispatch with a loopback model response");
    } finally {
      await new Promise((resolve) => mock.close(resolve));
    }
    await writeFile(join(run, "results.json"), JSON.stringify({
      version, packaged, offline: true, priorDrawingLinkMigrated: true, benzeneAtoms: 6, quickPreview3D: true, modelToolDispatch: true,
      reaction: { atoms: roundTrip.atoms.length, bonds: roundTrip.bonds.length, arrows: roundTrip.arrows.length },
    }, null, 2));
    app.exit(0);
  } catch (error) {
    await writeFile(join(run, "failure-ui.txt"), await runJS(() => document.body.innerText).catch(() => ""));
    await writeFile(join(run, "failure.png"), (await window.capturePage()).toPNG()).catch(() => undefined);
    throw error;
  }
}

async function until(work, label, timeout = 24_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await work();
    if (result) return result;
    await delay(85);
  }
  throw new Error("Timed out waiting for " + label);
}
