import { revealToolbox } from "./toolbox-smoke-helpers.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { loopbackKeys, loopbackPassword, terminalLoopback } from "./terminal-loopback-fixture.mjs";

const script = fileURLToPath(import.meta.url);
const root = dirname(dirname(script));
const require = createRequire(import.meta.url);
const { version } = require("../package.json");
const testRoot = join(root, ".qa", "terminal-desktop");
const packagedApp = join(root, "release", "v" + version, "win-unpacked", "resources", "app.asar");
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (!process.versions.electron) {
  const packaged = process.argv.includes("--packaged");
  if (packaged) await access(packagedApp);
  await mkdir(testRoot, { recursive: true });
  const run = await mkdtemp(join(testRoot, packaged ? "package-" : "source-"));
  const launcher = join(run, "launcher");
  await mkdir(launcher, { recursive: true });
  await writeFile(join(launcher, "package.json"), JSON.stringify({ name: "illuminate-terminal-qa", version, main: "entry.mjs" }));
  await writeFile(join(launcher, "entry.mjs"), "import " + JSON.stringify(pathToFileURL(script).href) + ";\n");
  console.log("Terminal evidence " + run);
  await new Promise((resolve, reject) => {
    const child = spawn(require("electron"), [launcher, "--user-data-dir=" + join(run, "profile")], {
      windowsHide: true, stdio: "inherit", cwd: root,
      env: { ...process.env, ILLUMINATE_TERMINAL_QA: JSON.stringify({ run, packaged }) },
    });
    const timeout = setTimeout(() => { child.kill(); reject(new Error("Terminal desktop test timed out.")); }, 140_000);
    child.once("error", (error) => { clearTimeout(timeout); reject(error); });
    child.once("close", (code) => { clearTimeout(timeout); code === 0 ? resolve() : reject(new Error("Terminal desktop test failed (" + code + ").")); });
  });
} else {
  void desktop().catch((error) => { console.error(error); require("electron").app.exit(1); });
}

async function desktop() {
  const { app, BrowserWindow, clipboard, dialog } = require("electron");
  const { run, packaged } = JSON.parse(process.env.ILLUMINATE_TERMINAL_QA);
  assert.equal(dirname(run), testRoot);
  const profile = join(run, "profile"), remote = join(run, "remote");
  const binary = randomBytes(86_807);
  const uploadName = "验收二进制.bin";
  const upload = join(run, uploadName), download = join(run, "下载副本.bin"), identity = join(run, "qa-identity.pem");
  const cancelFile = join(run, "取消上传.bin");
  await Promise.all([mkdir(profile, { recursive: true }), mkdir(remote)]);
  const keys = loopbackKeys();
  assert(!(keys.publicKey instanceof Error));
  await Promise.all([writeFile(identity, keys.identity), writeFile(upload, binary), writeFile(cancelFile, randomBytes(3 * 1024 * 1024))]);
  for (const key of ["appData", "userData", "sessionData", "crashDumps"]) app.setPath(key, profile);
  app.setAppLogsPath(profile);
  const appPath = packaged ? packagedApp : root;
  app.setAppPath(appPath);
  dialog.showErrorBox = (title, message) => console.error(title, message);
  let clipboardText = "";
  clipboard.writeText = (text) => { clipboardText = text; };
  clipboard.readText = () => clipboardText;
  let fileForUpload = upload;
  dialog.showOpenDialog = async (_window, options) => ({ canceled: false, filePaths: [options.title === "选择 SSH 私钥" ? identity : fileForUpload] });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: download });
  const fingerprints = [];
  let approve = true;
  dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.title, "核对 SSH 主机指纹");
    fingerprints.push(options.detail.match(/SHA256:[A-Za-z0-9+/]{43}/g));
    return { response: approve ? 1 : 0, checkboxChecked: false };
  };
  let server = await terminalLoopback(remote, keys.hosts[0], keys.publicKey);
  let window;
  try {
    const port = server.port;
    await import(pathToFileURL(join(appPath, "dist-electron", "electron", "main.js")).href);
    window = await until(() => BrowserWindow.getAllWindows()[0], "desktop window");
    window.setSize(1240, 810);
    const runJS = (fn, ...args) => window.webContents.executeJavaScript("(" + fn + ")(..." + JSON.stringify(args) + ")", true);
    const invoke = (method, ...args) => runJS((method, args) => window.illuminate.terminal[method](...args), method, args);
    const text = (selector, value) => until(() => runJS((selector, value) =>
      document.querySelector(selector)?.textContent.includes(value), selector, value), selector + " / " + value);
    const active = '[role="tabpanel"]:not([hidden])';
    const consoleText = (value) => text(active + " .terminal-viewport .xterm-rows", value);
    const status = (value) => text(active + " .terminal-session-state", value);
    const capture = async (name) => {
      await delay(130);
      await writeFile(join(run, name + ".png"), (await window.capturePage()).toPNG());
    };

    async function click(label, scope = "button") {
      await until(() => runJS((label, scope) => {
        const item = [...document.querySelectorAll(scope)].find((e) => !e.disabled &&
          (e.textContent.trim() === label || e.getAttribute("aria-label") === label || e.querySelector("strong")?.textContent === label));
        if (!item) return false;
        item.click();
        return true;
      }, label, scope), "clickable control " + label);
    }
    async function field(label, value) {
      assert(await runJS((label, value) => {
        const labels = [...document.querySelectorAll(".terminal-host-form label")];
        const element = document.querySelector('[aria-label="' + label + '"]') ??
          labels.find((item) => item.firstChild?.textContent === label)?.querySelector("input,select");
        if (!element) return false;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }, label, value), "Missing field: " + label);
    }
    async function connection(name, user) {
      await click("SSH", ".terminal-mode-selector button");
      await text(".terminal-connection-dialog h2", "SSH 与 SFTP 连接");
      await field("连接名称", name);
      await field("主机地址", "127.0.0.1");
      await field("用户名", user);
      await field("端口", String(port));
    }

    await until(() => runJS(() => !!window.illuminate?.terminal), "the trusted terminal bridge");
    await until(() => runJS(() => !!document.querySelector(".sidebar-new-conversation button:enabled")), "project ready");
    assert.equal(await runJS(() => window.illuminate.app.version()), version);
    await revealToolbox(window);
    await click("终端与文件传输", ".sidebar-tools [data-tool=terminal]");
    await text(".terminal-mode-selector", "PowerShell");
    await status("本地会话运行中");
    await invoke("copy", "[string]::Concat('PTY_', 'LIVE_OK')\r");
    await click("粘贴", active + " button");
    await consoleText("PTY_LIVE_OK");
    await click("CMD", ".terminal-mode-selector button");
    await status("本地会话运行中");
    const commandId = await runJS(() => document.querySelector('.terminal-tab [aria-selected="true"]').id.replace("terminal-tab-", ""));
    await invoke("input", commandId, "echo CMD_^PROBE_OK\r");
    await consoleText("CMD_PROBE_OK");
    await click("新对话", ".sidebar button");
    await until(() => runJS(() => document.querySelector(".workspace-terminal-host")?.hidden), "terminal workspace hidden");
    await revealToolbox(window);
    await click("终端与文件传输", ".sidebar-tools [data-tool=terminal]");
    await click("PowerShell", '.terminal-tab button[role="tab"]');
    await consoleText("PTY_LIVE_OK");
    console.log("PASS local ConPTY, PowerShell, CMD, terminal input, clipboard paste and preserved tabs");

    await connection("本机 SSH 验收", "lab-qa");
    await click("保存主机", ".terminal-connection-dialog button");
    await text(".terminal-connection-dialog .terminal-notice", "主机资料已保存");
    await field("密码", loopbackPassword);
    await click("连接 SSH", ".terminal-connection-dialog button");
    await status("会话已连接");
    assert.equal(fingerprints.length, 1);
    await consoleText("SSH 已连接");
    const sshId = await runJS(() => document.querySelector('.terminal-tab [aria-selected="true"]').id.replace("terminal-tab-", ""));
    await invoke("input", sshId, "qa-probe\r");
    await consoleText("SSH 往返测试通过");
    window.webContents.sendInputEvent({ type: "keyDown", keyCode: "C", modifiers: ["control"] });
    window.webContents.sendInputEvent({ type: "keyUp", keyCode: "C", modifiers: ["control"] });
    await until(() => server.observations.interrupt, "Ctrl+C forwarded to the SSH terminal");
    await click("SFTP 文件", active + " button");
    await text(active + " .terminal-file-note", "此目录为空");
    await click("新建文件夹", active + " button");
    await field("新文件夹名称", "项目资料");
    await click("创建", active + " button");
    await text(active + " .terminal-file-table", "项目资料");
    await field("远端目录", "/项目资料");
    await click("前往", active + " button");
    await until(() => runJS(() => document.querySelector('[aria-label="远端目录"]')?.value === "/项目资料"), "SFTP path");
    await click("上传文件", active + " button");
    await text(active + " .terminal-notice", "已上传 1 个文件");
    await text(active + " .terminal-file-table", uploadName);
    assert.equal(checksum(await readFile(join(remote, "项目资料", uploadName))), checksum(binary));
    await click("上传文件", active + " button");
    await text(active + " .terminal-notice", "远端已有同名文件");
    assert.equal(checksum(await readFile(join(remote, "项目资料", uploadName))), checksum(binary));
    await click(uploadName, active + " .terminal-file-name");
    await click("重命名", active + " button");
    await field("新名称", "复核记录.bin");
    await click("保存名称", active + " button");
    await text(active + " .terminal-file-table", "复核记录.bin");
    await click("复核记录.bin", active + " .terminal-file-name");
    await click("下载文件", active + " button");
    await text(active + " .terminal-notice", "已下载至");
    assert.equal(checksum(await readFile(download)), checksum(binary));
    await click("下载文件", active + " button");
    await text(active + " .terminal-notice", "本地已有同名文件");
    assert.equal(checksum(await readFile(download)), checksum(binary));
    fileForUpload = cancelFile;
    await click("上传文件", active + " button");
    await click("取消传输", active + " button");
    await text(active + " .terminal-notice", "传输已取消");
    assert.deepEqual(await readdir(join(remote, "项目资料")), ["复核记录.bin"]);
    await capture("SSH-and-SFTP");
    console.log("PASS password SSH, keyboard interrupt, SFTP upload/download and cancellation without a partial file");

    await click("关闭 本机 SSH 验收", ".terminal-tab-close");
    const first = server.observations;
    await server.close();
    server = await terminalLoopback(remote, keys.hosts[1], keys.publicKey, port);
    approve = false;
    await connection("更换指纹测试", "lab-qa");
    await field("密码", loopbackPassword);
    await click("连接 SSH", ".terminal-connection-dialog button");
    await status("指纹未确认");
    assert.equal(fingerprints.length, 2);
    assert.notEqual(fingerprints[0][0], fingerprints[1][0]);
    assert.equal(fingerprints[1][1], fingerprints[0][0]);
    assert.equal(server.observations.passwordAttempts, 0);
    await click("关闭 更换指纹测试", ".terminal-tab-close");

    approve = true;
    await connection("文件专用验收", "file-qa");
    await field("认证方式", "key");
    await click("选择文件", ".terminal-connection-dialog button");
    await until(() => runJS(() => [...document.querySelectorAll(".terminal-key-field input")].some((node) => node.value.endsWith("qa-identity.pem"))),
      "private key selected through the desktop dialog");
    await field("私钥口令（可选）", keys.passphrase);
    await click("连接 SFTP", ".terminal-connection-dialog button");
    await text(active + " .terminal-file-table", "项目资料");
    assert.equal(server.observations.keyAccepted, 1);
    assert.equal(server.observations.shellRequests + server.observations.refusedShells, 0);
    assert.equal(await runJS((active) => !!document.querySelector(active + " .terminal-viewport"), active), false);
    await capture("SFTP-only");
    const stored = await readFile(join(profile, "Terminal", "hosts.json"), "utf8");
    assert(stored.includes("本机 SSH 验收") && !stored.includes(loopbackPassword) && !stored.includes(keys.passphrase));
    const savedFingerprints = JSON.parse(await readFile(join(profile, "Terminal", "host-keys.json"), "utf8"));
    assert.deepEqual(Object.values(savedFingerprints.pins), [fingerprints[1][0]]);
    await click("关闭 文件专用验收", ".terminal-tab-close");
    await click("关闭 CMD", ".terminal-tab-close");
    await click("关闭 PowerShell", ".terminal-tab-close");
    const results = { version, packaged, local: ["PowerShell", "CMD"], ssh: first, passwordNotSentToUntrustedHost: true,
      sftpOnly: server.observations, bytesTransferred: binary.length, sha256: checksum(binary), cancelledWithoutPartial: true,
      onlyProfileMetadataSaved: true };
    await writeFile(join(run, "results.json"), JSON.stringify(results, null, 2));
    console.log("PASS changed fingerprint refused before authentication, encrypted key, independent SFTP, host persistence and closing sessions");
    console.log(JSON.stringify(results));
  } catch (error) {
    if (window) {
      await writeFile(join(run, "failure.png"), (await window.capturePage()).toPNG()).catch(() => undefined);
      const state = await window.webContents.executeJavaScript("document.body.innerText").catch(() => "");
      await writeFile(join(run, "failure-ui.txt"), state);
    }
    throw error;
  } finally {
    if (window && !window.isDestroyed()) window.destroy();
    await server.close();
  }
  app.exit(0);
}

async function until(work, label, wait = 22_000) {
  const by = Date.now() + wait;
  do {
    try { const value = await work(); if (value) return value; }
    catch {}
    await delay(100);
  } while (Date.now() < by);
  throw new Error("Timed out: " + label);
}
