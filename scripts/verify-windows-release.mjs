import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = require("../package.json");
const baseVersion = version.split("-")[0];
const launch = promisify(execFile);
const release = await realpath(process.argv[2] ?? join(root, "release", "v" + version));
const checkInstaller = process.argv.includes("--install-on-runner");
if (checkInstaller && process.env.GITHUB_ACTIONS !== "true") {
  throw new Error("The NSIS install and uninstall test requires an isolated GitHub runner.");
}
assert.equal(process.platform, "win32");
assert.equal(process.arch, "x64");

const appData = await realpath((await launch("powershell.exe", [
  "-NoProfile", "-NonInteractive", "-Command", "[Environment]::GetFolderPath('ApplicationData')",
], { encoding: "utf8", windowsHide: true })).stdout.trim());
const temporaryRoot = await realpath(tmpdir());
const testRoot = await mkdtemp(join(temporaryRoot, "illuminate-release-test-"));
const profile = join(appData, "illuminate-preview");
await mkdir(profile);
const marker = join(profile, ".owned-release-preview");
await writeFile(marker, testRoot, { flag: "wx" });
const bundle = join(testRoot, "portable");
const setup = join(release, "illuminate-Setup-" + baseVersion + ".exe");
const portable = join(release, "illuminate-Portable-" + baseVersion + ".zip");
const archiver = join(root, "resources", "hplc-archive", "7z.exe");
try {
  await launch(archiver, ["x", portable, "-o" + bundle, "-y", "-bd"], { windowsHide: true, timeout: 120_000 });
  const portableExecutable = join(bundle, "illuminate.exe");
  const batch = await startApp(portableExecutable, importSample);
  console.log("PASS portable ZIP, visible workspaces and brand, Python Worker, engine discovery and saved HPLC data");

  if (checkInstaller) {
    const installedDirectory = join(testRoot, "installed");
    await launch(setup, ["/S", "/D=" + installedDirectory], {
      windowsHide: true, windowsVerbatimArguments: true, timeout: 180_000,
    });
    const uninstallerName = (await readdir(installedDirectory)).find((name) => /^uninstall.*\.exe$/i.test(name));
    assert(uninstallerName, "NSIS must include an uninstaller");
    const uninstaller = join(installedDirectory, uninstallerName);
    const installed = join(installedDirectory, "illuminate.exe");
    await startApp(installed, (evaluate) => checkSaved(evaluate, batch));
    await launch(uninstaller, ["/S"], { windowsHide: true, timeout: 120_000 });
    await until(async () => !(await access(installed).then(() => true, () => false)), "NSIS uninstall");
    assert.equal(await readFile(marker, "utf8"), testRoot);
    console.log("PASS silent NSIS install, installed application startup, shared HPLC data after closing and restarting, uninstall");
  } else {
    await startApp(portableExecutable, (evaluate) => checkSaved(evaluate, batch));
    console.log("PASS standalone portable restart and persistence");
  }
} finally {
  assert.equal(await readFile(marker, "utf8"), testRoot);
  assert.equal(await realpath(profile), profile);
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  assert.equal(dirname(await realpath(testRoot)), temporaryRoot);
  await rm(testRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function startApp(executable, test) {
  await access(executable);
  const brandPath = join(dirname(executable), "resources");
  assert(!(await access(join(brandPath, "hplc-workbooks")).then(() => true, () => false)), "Local workbook present");
  await access(join(brandPath, "atomic-runtime", "illuminate-runtime.json"));
  const devToolsFile = join(profile, "DevToolsActivePort");
  await rm(devToolsFile, { force: true });
  const child = spawn(executable, ["--data-preview", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"], {
    cwd: dirname(executable), windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-1800); });
  const stopped = new Promise((done, reject) => {
    child.once("error", reject);
    child.once("close", (exitCode) => done({ exitCode }));
  });
  let browser;
  let page;
  try {
    const [port, address] = await until(async () => {
      if (child.exitCode !== null) throw new Error("Desktop exited " + child.exitCode + "\n" + stderr);
      const active = await readFile(devToolsFile, "utf8").catch(() => "");
      const [number, socket] = active.trim().split(/\r?\n/);
      return /^\d+$/.test(number) && socket?.startsWith("/devtools/browser/") ? [number, socket] : undefined;
    }, "an isolated desktop instance");
    browser = await connect("ws://127.0.0.1:" + port + address);
    const endpoint = await until(async () => {
      const targets = await fetch("http://127.0.0.1:" + port + "/json/list").then((response) => response.json()).catch(() => []);
      return targets.find((item) => item.type === "page" && item.url.startsWith("file:"))?.webSocketDebuggerUrl;
    }, "the packaged renderer");
    page = await connect(endpoint);
    const evaluate = async (fn, ...args) => {
      const response = await page.request("Runtime.evaluate", {
        expression: "(" + fn + ")(..." + JSON.stringify(args) + ")", awaitPromise: true, returnByValue: true,
      });
      if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text);
      return response.result.value;
    };
    await until(() => evaluate(() => [...document.querySelectorAll("img.illuminate-logo")].some((img) =>
      img.complete && img.naturalWidth > 0) && !!window.illuminate?.hplc), "the illuminate UI and loaded logo");
    assert.equal(await evaluate(() => window.illuminate.app.version()), version);
    return await test(evaluate);
  } finally {
    page?.close();
    if (browser) await browser.request("Browser.close", {}, 3_000).catch(() => undefined);
    browser?.close();
    let closed = await Promise.race([stopped, delay(8_000)]);
    if (!closed) {
      child.kill();
      closed = await Promise.race([stopped, delay(8_000)]);
    }
    assert(closed, "The desktop test process did not exit");
  }
}

async function importSample(evaluate) {
  const report = await evaluate(async () => {
    const { atomic, wavefunction, hplc } = window.illuminate;
    const capabilities = await atomic.capabilities();
    const copper = await atomic.perform({ operation: "bulk", parameters: { element: "Cu", crystal: "fcc", a: 3.6 } });
    const water = await atomic.perform({ operation: "molecule", parameters: { smiles: "O", optimize: false } });
    const native = await wavefunction.status();
    const batch = await hplc.drop([{ path: "Alpha-QA.csv",
      bytes: new TextEncoder().encode("Sample,RT (min),Peak Area\nAlpha-QA,1.5,42\n") }]);
    return { host: capabilities.available, atoms: copper.structure.atoms.length, water: water.structure.atoms.length,
      multiwfn: native.multiwfn.available, bader: native.bader.available,
      peak: batch.reports[0]?.peaks[0]?.area, id: batch.id, reference: !!(await hplc.referenceWorkbook()) };
  });
  assert.deepEqual({ host: report.host, water: report.water, multiwfn: report.multiwfn,
    bader: report.bader, peak: report.peak, reference: report.reference },
  { host: true, water: 3, multiwfn: true, bader: true, peak: 42, reference: false });
  assert(report.atoms > 0);
  await checkSaved(evaluate, report.id);
  return report.id;
}

async function checkSaved(evaluate, id) {
  const saved = await evaluate(async (batchID) => (await window.illuminate.hplc.get(batchID)).reports[0]?.sampleName, id);
  assert.equal(saved, "Alpha-QA");
  await until(() => click(evaluate, "HPLC Analyzer"), "the HPLC navigation control");
  await until(() => click(evaluate, "统计表格"), "the HPLC statistics tab");
  await until(() => evaluate(() => document.querySelector(".hplc-worksheet")?.textContent.includes("Alpha-QA") ?? false),
    "the persisted batch in the renderer");
}

async function click(evaluate, label) {
  return evaluate((name) => {
    const control = [...document.querySelectorAll("button")].find((item) => !item.disabled &&
      (item.textContent.trim() === name || item.getAttribute("aria-label") === name));
    control?.click();
    return !!control;
  }, label);
}

async function until(check, label) {
  const deadline = Date.now() + 35_000;
  do {
    const value = await check();
    if (value) return value;
    await delay(180);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label);
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  return {
    close: () => socket.close(),
    request(method, params = {}, timeout = 35_000) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const finish = (event) => {
          const response = JSON.parse(event.data);
          if (response.id !== id) return;
          clearTimeout(timer);
          socket.removeEventListener("message", finish);
          if (response.error) reject(new Error(response.error.message));
          else resolve(response.result);
        };
        const timer = setTimeout(() => {
          socket.removeEventListener("message", finish);
          reject(new Error("Timed out calling " + method));
        }, timeout);
        socket.addEventListener("message", finish);
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}
