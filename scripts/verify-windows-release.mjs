import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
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
const release = await realpath(process.argv.slice(2).find(arg => !arg.startsWith("--")) ?? join(root, "release", "v" + version));
const local = process.argv.includes("--local");
const checkInstaller = process.argv.includes("--install-on-runner");
const upgradeFromAlpha = process.argv.includes("--upgrade-from-alpha");
// Use the signed-off baseline for all public release checks. Only CI may install NSIS.
const upgradePrevious = !upgradeFromAlpha && (checkInstaller || process.argv.includes("--upgrade-from-previous"));
if (local && (checkInstaller || upgradeFromAlpha || upgradePrevious)) {
  throw new Error("Local verification only extracts the payload. Install and upgrade tests require a public build.");
}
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
const bundle = join(testRoot, upgradeFromAlpha || upgradePrevious ? "portable bundle under a long Windows directory with spaces" : "portable");
const setup = join(release, local ? "illuminate-" + version + "-Windows-x64.exe" : "illuminate-Setup-" + baseVersion + ".exe");
const portable = join(release, "illuminate-Portable-" + (local ? version + "-Windows-x64" : baseVersion) + ".zip");
const archiver = join(root, "resources", "hplc-archive", "7z.exe");
try {
  {
    const sums = (await readFile(join(release, "SHA256SUMS.txt"), "utf8")).trim().split(/\r?\n/);
    for (const file of [setup, portable]) {
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      assert(sums.includes(hash.digest("hex") + "  " + file.slice(release.length + 1)), "Release checksum mismatch");
    }
  }
  const previous = upgradeFromAlpha || upgradePrevious ? await fetchBaseline() : undefined;
  await launch(archiver, ["x", previous?.portable ?? portable, "-o" + bundle, "-y", "-bd"],
    { windowsHide: true, timeout: 120_000 });
  if (upgradeFromAlpha) await recordLegacyInventory(bundle);
  if(upgradePrevious)assert.equal(JSON.parse(await readFile(join(bundle,".illuminate-portable.json"),"utf8")).version,previous.version);
  const portableExecutable = join(bundle, "illuminate.exe");
  const batch = await startApp(portableExecutable, async (evaluate) => {
    if (previous) await saveUpgradeSettings(evaluate, "light", "portable-upgrade-test");
    return importSample(evaluate);
  }, previous?.version);
  if (previous) {
    await writeFile(join(bundle, "keep-my-file.txt"), "keep the file beside the program\n");
    await applyUpgrade("portable", bundle, portable);
    assert.equal(await readFile(join(bundle, "keep-my-file.txt"), "utf8"), "keep the file beside the program\n");
    await startApp(portableExecutable, async (evaluate) => {
      await checkSaved(evaluate, batch);
      await checkUpgradeSettings(evaluate, "light", "portable-upgrade-test");
    });
    console.log("PASS original v"+previous.version+" portable upgraded to " + version + " with settings, credentials, HPLC data and an adjacent file preserved");
  } else {
    console.log("PASS portable ZIP, visible workspaces and brand, Python Worker, engine discovery and saved HPLC data");
  }

  if (local) {
    const payload = join(testRoot, "installer");
    const options = { windowsHide: true, timeout: 120_000 };
    await launch(archiver, ["e", setup, "$PLUGINSDIR\\app-64.7z", "-o" + testRoot, "-bd"], options);
    await launch(archiver, ["x", join(testRoot, "app-64.7z"), "-o" + payload, "-bd"], options);
    await startApp(join(payload, "illuminate.exe"), async (evaluate) => {
      await checkSaved(evaluate, batch);
      const water = await evaluate(async () => {
        const model = await window.illuminate.atomic.perform({ operation: "molecule", parameters: { smiles: "O", optimize: false } });
        return model.structure.atoms.length;
      });
      assert.equal(water, 3);
    });
    console.log("PASS checksums, extracted NSIS payload startup, Python, chat toolbox and data saved by ZIP build (no installation)");
  } else if (checkInstaller) {
    const installedDirectory = join(testRoot, "installed");
    await launch(previous?.setup ?? setup, ["/S", "/D=" + installedDirectory], {
      windowsHide: true, windowsVerbatimArguments: true, timeout: 180_000,
    });
    const installed = join(installedDirectory, "illuminate.exe");
    if (previous) {
      await startApp(installed, async (evaluate) => {
        await checkSaved(evaluate, batch);
        await saveUpgradeSettings(evaluate, "dark", "installer-upgrade-test");
      }, previous.version);
      await applyUpgrade("installer", installedDirectory, setup);
      await startApp(installed, async (evaluate) => {
        await checkSaved(evaluate, batch);
        await checkUpgradeSettings(evaluate, "dark", "installer-upgrade-test");
      });
      console.log("PASS original v"+previous.version+" NSIS installation upgraded in its original directory to " +
        version + " with settings, credentials and HPLC data preserved");
    } else {
      await startApp(installed, (evaluate) => checkSaved(evaluate, batch));
    }
    const uninstallerName = (await readdir(installedDirectory)).find((name) => /^uninstall.*\.exe$/i.test(name));
    assert(uninstallerName, "NSIS must include an uninstaller");
    const uninstaller = join(installedDirectory, uninstallerName);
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

async function startApp(executable, test, expectedVersion = version) {
  await access(executable);
  const brandPath = join(dirname(executable), "resources");
  if (!local) {
    assert(!(await access(join(brandPath, "hplc-workbooks")).then(() => true, () => false)), "Local workbook present");
    await access(join(brandPath, "atomic-runtime", "illuminate-runtime.json"));
  }
  await access(join(brandPath, "atomic-runtime", "python.exe"));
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
      const announced = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)(\/devtools\/browser\/[a-f\d-]+)/i.exec(stderr);
      if (announced) return [announced[1], announced[2]];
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
    await until(() => evaluate((legacy) => {
      const mark = document.querySelector(".brand-lockup svg.illuminate-logo");
      const previous = legacy && document.querySelector(".brand-lockup img.illuminate-logo");
      return !!window.illuminate?.hplc && (
        (mark?.querySelectorAll(".brand-wing").length === 4 && mark.getBoundingClientRect().width > 0) ||
        (previous?.complete && previous.naturalWidth > 0)
      );
    }, expectedVersion !== version), "the illuminate UI and loaded logo");
    assert.equal(await evaluate(() => window.illuminate.app.version()), expectedVersion);
    if (!local && expectedVersion === version) {
      const status=await evaluate(()=>window.illuminate.app.updateStatus());
      assert.equal(status.kind,existsSync(join(dirname(executable),".illuminate-portable.json"))?"portable":"installer");
      assert.equal(status.phase,"idle");
      assert.equal(await evaluate(()=>document.querySelectorAll(".sidebar-update, .sidebar kbd").length),0);
    }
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

async function fetchBaseline() {
  const { downloadWindowsUpdate } = await import("../dist-electron/electron/update-release.js");
  const tag = upgradeFromAlpha ? "v0.1.0-alpha" : "v0.15.0-alpha";
  const base = "https://github.com/TachibanaIcemoon/illuminate/releases/download/" + tag + "/";
  const names = upgradePrevious ? [
    ["illuminate-Setup-0.15.0.exe",315577735,"bc0b39a88c6a88ac1aad97393ee9a16c359c9a3bc370c82ed0de4d79432fd2e3"],
    ["illuminate-Portable-0.15.0.zip",404360679,"b8bda0e7c1744ad3a43cba0b4bef78712098ffd016a6056a64a6453c49176642"],
  ] : [
    ["illuminate-Setup-0.1.0.exe", 312979478, "9019aef530389270f9c587e9c767cb23ec18ead53700cdb8c5b7e03c78da613a"],
    ["illuminate-Portable-0.1.0.zip", 401154099, "dac0a5d5fbf004328eb2895750b6581a4fe594e045ef20e6710fba6de583c263"],
  ];
  const [setup, portable] = await Promise.all(names.map(async ([name, bytes, sha256]) => {
    const path = join(testRoot, name);
    if(!checkInstaller && name.endsWith(".exe"))return;
    if(!checkInstaller && process.env.ILLUMINATE_QA_OLD_ZIP && name.endsWith(".zip")){
      const zip=await realpath(process.env.ILLUMINATE_QA_OLD_ZIP);
      const hash=createHash("sha256");
      for await(const chunk of createReadStream(zip))hash.update(chunk);
      assert.equal(hash.digest("hex"),sha256);
      return zip;
    }
    await downloadWindowsUpdate({ name, url: base + name, bytes, sha256 }, path, () => undefined, AbortSignal.timeout(6 * 60_000));
    return path;
  }));
  return { version: tag.slice(1), setup, portable };
}

async function recordLegacyInventory(directory) {
  const files = (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1).replaceAll("\\", "/"));
  await writeFile(join(directory, ".illuminate-portable.json"), JSON.stringify({ schema: 1, version: "0.1.0-alpha", files }), { flag: "wx" });
}

async function applyUpgrade(kind, directory, packagePath) {
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(packagePath)) { hash.update(chunk); bytes += chunk.length; }
  const plan = join(dirname(packagePath), "verify-upgrade-" + kind + ".json");
  await writeFile(plan, JSON.stringify({
    kind, directory, version, package: packagePath.split(/[\\/]/).at(-1),
    sha256: hash.digest("hex"), bytes, preview: true, pid: 0,
  }), { flag: "wx" });
  try {
    const result = await launch("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", join(upgradePrevious ? directory : root, "resources", "windows-update", "apply.ps1"), "-Plan", plan, "-NoRestart"],
    { windowsHide: true, timeout: 240_000 });
    assert.match(result.stdout, /Applied illuminate/);
  } finally {
    await rm(plan, { force: true });
  }
}

async function saveUpgradeSettings(evaluate, appearance, secret) {
  await evaluate(async (theme, credential) => {
    const { library, settings, credentials } = window.illuminate;
    const { preferences } = await library.load();
    await settings.save({ ...preferences, appearance: theme,voiceKey:"F9" });
    await credentials.write("deepseek", credential);
  }, appearance, secret);
}

async function checkUpgradeSettings(evaluate, appearance, secret) {
  const checked = await evaluate(async (credential) => {
    const { library, credentials } = window.illuminate;
    const prefs=(await library.load()).preferences;
    return { voiceKey:prefs.voiceKey, appearance:prefs.appearance, credentialIntact: (await credentials.read("deepseek")) === credential };
  }, secret);
  assert.equal(checked.appearance,appearance);assert(checked.credentialIntact);if(upgradePrevious)assert.equal(checked.voiceKey,"F9");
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
  { host: true, water: 3, multiwfn: true, bader: true, peak: 42, reference: local });
  assert(report.atoms > 0);
  await checkSaved(evaluate, report.id);
  return report.id;
}

async function checkSaved(evaluate, id) {
  const saved = await evaluate(async (batchID) => (await window.illuminate.hplc.get(batchID)).reports[0]?.sampleName, id);
  assert.equal(saved, "Alpha-QA");
  if (await evaluate(()=>!!document.querySelector(".sidebar-find"))) {
    // Verify that search and the toolbox are separate even in the packaged UI.
    await until(() => click(evaluate, "新对话"), "new conversation");
    await until(() => evaluate(() => !!document.querySelector(".conversation-composer textarea")), "chat inputs ready");
    await until(() => click(evaluate, "打开工具箱"), "toolbox");
    await until(() => evaluate(() => {
      const item = document.querySelector("#sidebar-tools [data-tool=hplc]");
      if (!item || item.closest("[inert]") || !item.checkVisibility() || document.querySelector(".quick-find")) return false;
      item.scrollIntoView({ block: "nearest" });
      item.click();
      return true;
    }), "HPLC in the tool list");
  } else {
    await until(() => click(evaluate, "HPLC Analyzer"), "legacy HPLC navigation");
  }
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
