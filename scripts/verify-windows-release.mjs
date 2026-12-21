import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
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
const extractSetup = process.argv.includes("--extract-setup");
const upgradeFromAlpha = process.argv.includes("--upgrade-from-alpha");
const localBaseline = process.argv.includes("--upgrade-from-local");
if (localBaseline && (checkInstaller || upgradeFromAlpha || process.argv.includes("--upgrade-from-previous"))) {
  throw Error("A local baseline can only be used for the isolated portable update test.");
}
// Use the signed-off baseline for all public release checks. Only CI may install NSIS.
const upgradePrevious = !upgradeFromAlpha && (checkInstaller || localBaseline || process.argv.includes("--upgrade-from-previous"));
if (extractSetup && (checkInstaller || upgradeFromAlpha || upgradePrevious || local)) {
  throw Error("Use --extract-setup alone for a shareable build without installing it.");
}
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
// The older scientific loader predates long-path support. Keep its first
// startup under MAX_PATH. Test extra-deep installs independently on the new binary.
const bundle = join(testRoot, localBaseline ? "previous portable 版本" :
  upgradeFromAlpha || upgradePrevious || process.argv.includes("--long-path")
    ? "portable bundle under a long Windows directory with spaces" : "portable");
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
  const previous = localBaseline ? await extractLocalBaseline() :
    upgradeFromAlpha || upgradePrevious ? await fetchBaseline() : undefined;
  if (!localBaseline) {
    await launch(archiver, ["x", previous?.portable ?? portable, "-o" + bundle, "-y", "-bd"],
      { windowsHide: true, timeout: 120_000 });
  }
  if (upgradeFromAlpha) await recordLegacyInventory(bundle);
  if(upgradePrevious)assert.equal(JSON.parse(await readFile(join(bundle,".illuminate-portable.json"),"utf8")).version,previous.version);
  const portableExecutable = join(bundle, "illuminate.exe");
  let firstGraph;
  const batch = await startApp(portableExecutable, async (evaluate) => {
    if (previous) await saveUpgradeSettings(evaluate, "light", "portable-upgrade-test");
    const batch=await importSample(evaluate);
    if(extractSetup)firstGraph=await testCalculation(evaluate,"svg");
    return batch;
  }, previous?.version);
  if (previous) {
    await writeFile(join(bundle, "keep-my-file.txt"), "keep the file beside the program\n");
    // Give the updater only a disposable copy. Nothing in either release is writable by the test.
    const updateCopy=join(testRoot,portable.slice(release.length+1));
    await copyFile(portable,updateCopy);
    await applyUpgrade("portable", bundle, updateCopy);
    assert.equal(JSON.parse(await readFile(join(bundle,".illuminate-portable.json"),"utf8")).version,version);
    assert.equal(await readFile(join(bundle, "keep-my-file.txt"), "utf8"), "keep the file beside the program\n");
    await startApp(portableExecutable, async (evaluate) => {
      await checkSaved(evaluate, batch);
      await checkUpgradeSettings(evaluate, "light", "portable-upgrade-test");
    });
    console.log("PASS original v"+previous.version+" portable upgraded to " + version + " with settings, credentials, HPLC data and an adjacent file preserved");
  } else {
    console.log("PASS portable ZIP, visible workspaces and brand, Python Worker, engine discovery and saved HPLC data");
  }

  if (extractSetup) {
    await startApp(portableExecutable, async evaluate=>{
      await checkSaved(evaluate,batch);
      await testCalculation(evaluate,undefined,firstGraph,1.2);
    });
    console.log("PASS portable ZIP cold restart with preserved HPLC data");
  }
  if (local || extractSetup) {
    const payload = join(testRoot, "installer");
    const options = { windowsHide: true, timeout: 120_000 };
    await launch(archiver, ["e", setup, "$PLUGINSDIR\\app-64.7z", "-o" + testRoot, "-bd"], options);
    await launch(archiver, ["x", join(testRoot, "app-64.7z"), "-o" + payload, "-bd"], options);
    if (extractSetup) {
      assert(!existsSync(join(payload,".illuminate-portable.json")), "Portable marker in installer");
      const inventory=JSON.parse(await readFile(join(bundle,".illuminate-portable.json"),"utf8"));
      assert.equal(inventory.version,version);
      const regular=(await readdir(payload,{recursive:true,withFileTypes:true}));
      assert(!regular.some(f=>f.isSymbolicLink()));
      const names=regular.filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name).slice(payload.length+1).replaceAll("\\","/"));
      assert.deepEqual(names.sort(),[...inventory.files].sort(),"Setup and ZIP contents differ");
      // Compare every shipped file. Files created on first launch are not part of the manifest.
      for (const name of names) {
        const a=await readFile(join(payload,name));
        const b=await readFile(join(bundle,name));
        assert(a.equals(b),"Content mismatch in "+name);
      }
      console.log("PASS all "+names.length+" installer files match the portable inventory byte for byte");
    }
    await startApp(join(payload, "illuminate.exe"), async (evaluate) => {
      await checkSaved(evaluate, batch);
      const water = await evaluate(async () => {
        const model = await window.illuminate.atomic.perform({ operation: "molecule", parameters: { smiles: "O", optimize: false } });
        return model.structure.atoms.length;
      });
      assert.equal(water, 3);
    });
    if(extractSetup){
      let secondGraph;
      const secondBatch=await startApp(join(payload,"illuminate.exe"),async evaluate=>{
        const id=await importSample(evaluate);
        secondGraph=await testCalculation(evaluate,"png");
        return id;
      });
      await startApp(join(payload,"illuminate.exe"),async evaluate=>{
        await checkSaved(evaluate,secondBatch);
        await testCalculation(evaluate,undefined,secondGraph,.6);
      });
      console.log("PASS extracted NSIS payload restart, Python, engine discovery and HPLC persistence");
    }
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
      assert.equal(await evaluate(()=>window.illuminate.voice.localAvailable()),true,"missing packaged speech model");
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

/** Reconstruct an extracted, local-only previous release without zipping a user's
 * working folder. Trust only the pinned checksums, NSIS payload and portable marker. */
async function extractLocalBaseline() {
  const old=await realpath(process.env.ILLUMINATE_QA_BASELINE_DIR || "");
  const pinned=process.env.ILLUMINATE_QA_BASELINE_SHA256?.toLowerCase();
  assert(process.env.ILLUMINATE_QA_BASELINE_DIR && /^[a-f0-9]{64}$/.test(pinned??""),
    "Specify ILLUMINATE_QA_BASELINE_DIR and an independently verified SHA-256 of SHA256SUMS.txt.");
  const sums=await readFile(join(old,"SHA256SUMS.txt"));
  assert.equal(createHash("sha256").update(sums).digest("hex"),pinned,"Untrusted baseline manifest");
  const records=sums.toString("utf8").trim().split(/\r?\n/);
  const verified=async name=>{
    const data=join(old,name);
    const hash=createHash("sha256");
    for await (const chunk of createReadStream(data)) hash.update(chunk);
    assert(records.includes(hash.digest("hex")+"  "+name),"Baseline content mismatch: "+name);
    return data;
  };
  const marker=await verified("win-unpacked/.illuminate-portable.json");
  const manifest=JSON.parse(await readFile(marker,"utf8"));
  assert.match(manifest.version,/^\d+\.\d+\.\d+-alpha$/);
  assert.notEqual(manifest.version,version);
  const setup=await verified("illuminate-Setup-"+manifest.version.split("-")[0]+".exe");
  const options={windowsHide:true,timeout:120_000};
  await launch(archiver,["e",setup,"$PLUGINSDIR\\app-64.7z","-o"+testRoot,"-bd"],options);
  await launch(archiver,["x",join(testRoot,"app-64.7z"),"-o"+bundle,"-bd"],options);
  const files=await readdir(bundle,{recursive:true,withFileTypes:true});
  assert(!files.some(file=>file.isSymbolicLink()));
  assert.deepEqual(files.filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name)
    .slice(bundle.length+1).replaceAll("\\","/")).sort(),[...manifest.files].sort());
  await copyFile(marker,join(bundle,".illuminate-portable.json"));
  console.log("PASS reconstructed previous portable build from pinned installer and manifest",manifest.version);
  return {version:manifest.version};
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

/** Exercise the actual packaged preload, worker, editor, exports and IDB in both distributions. */
async function testCalculation(evaluate,format,expectedID,priorX) {
  await until(()=>evaluate(()=>{
    const navigation=document.querySelector("[data-edge-trigger=navigation]");
    if(navigation?.getAttribute("aria-expanded")==="false")navigation.click();
    return !!document.querySelector(".sidebar:not([inert])");
  }),"main navigation");
  await until(()=>evaluate(()=>{
    const toolbox=document.querySelector(".toolbox-trigger");
    if(toolbox?.getAttribute("aria-expanded")==="false")toolbox.click();
    const item=document.querySelector("#sidebar-tools [data-tool=calculator]");
    if(!item || item.closest("[inert]") || !item.checkVisibility())return false;
    item.scrollIntoView({block:"nearest"});item.click();return true;
  }),"packaged calculator workspace");
  const id=()=>evaluate(()=>document.querySelector(".calc-workspace")?.dataset.doc);
  const opened=await until(id,"current calculator page");
  if(expectedID){
    assert.equal(opened,expectedID,"wrong calculation after cold restart");
  }else{
    const template=async title=>{
      const before=await id();
      await until(()=>click(evaluate,"模板"),"template menu");
      await until(()=>evaluate(name=>{
        const item=[...document.querySelectorAll(".calc-templates button")].find(b=>b.textContent.trim()===name);
        item?.click();
        return !!item;
      },title),title+" template");
      await until(async()=>{const next=await id();return next&&next!==before},"new "+title+" document");
    };
    const input=async(selector,text)=>until(()=>evaluate((sel,value)=>{
      const field=document.querySelector(sel);
      if(!field)return false;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(field,value);
      field.dispatchEvent(new Event("input",{bubbles:true}));
      return true;
    },selector,String(text)),"calculator input "+selector);
    await until(()=>click(evaluate,"新建计算"),"new calculation");
    await until(async()=>{const next=await id();return next&&next!==opened},"blank calculation page");
    await until(()=>evaluate(()=>!!document.querySelector(".calc-svg")&&!!document.querySelector(".calc-controls .calc-expression")),"graph-first calculator");
    await input(".calc-controls .calc-expression","sqrt(2)^2+sin(pi/2)");
    await until(()=>evaluate(()=>document.querySelector(".calc-answer output")?.textContent.trim()==="= 3"),"scientific answer");
    await until(()=>evaluate(()=>{
      const submit=document.querySelector(".calc-answer .calc-record:enabled");
      submit?.click();return !!submit;
    }),"commit result");
    await until(()=>evaluate(()=>!!document.querySelector(".calc-history button")),"calculator history");
    await input(".calc-controls .calc-expression","Ans*2");
    await until(()=>evaluate(()=>document.querySelector(".calc-answer output")?.textContent.trim()==="= 6"),"reuse Ans");
    await template("一元二次方程");
    await until(()=>evaluate(()=>{
      const text=document.querySelector(".calc-facts")?.innerText;
      return text?.includes("x₁ = 2")&&text.includes("x₂ = 3")&&document.querySelectorAll('.calc-svg [data-mark^="零点"]').length===2;
    }),"equation roots and chart");
    await template("一维热传导");
    await until(()=>evaluate(()=>document.querySelector(".calc-facts")?.innerText.includes("0.37270784 K")),"heat midpoint at 1 s");
    await input('[data-param="t"] input[type=range]',0);
    await until(()=>evaluate(()=>document.querySelector(".calc-facts")?.innerText.includes("1 K")),"heat midpoint at 0 s");
    console.log("PASS packaged scientific calculation, Ans, Python quadratic roots and adjusted heat equation");
    await template("函数与切线");
    await until(()=>evaluate(()=>!!document.querySelector('[data-param="probe"] input[type=range]')),"tangent controls");
    await evaluate((value)=>{
      const input=document.querySelector('[data-param="probe"] input[type=range]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    },format==="svg"?1.2:.6);
  }
  const point=await until(()=>evaluate(()=>{
    const marker=document.querySelector(".calc-svg [data-mark]");
    const answer=document.querySelector(".calc-derivative .calc-math");
    if(!marker||!answer||document.querySelector(".calc-workspace .calc-alert"))return;
    return {x:Number(document.querySelector('[data-param="probe"] input[type=number]').value),
      slope:Number(document.querySelector(".calc-derivative strong").textContent.replace("−","-")),
      kind:document.querySelector(".calc-workspace").dataset.doc};
  }),"Python tangent through application UI");
  const x=format?(format==="svg"?1.2:.6):priorX;
  assert(Math.abs(point.x-x)<1e-8&&Math.abs(point.slope-(3*x*x-3))<1e-7,"unexpected numerical result "+JSON.stringify(point));
  if(format){
    await until(()=>evaluate(()=>{const b=document.querySelector('.calc-toolbar [aria-label="导出"]:enabled');b?.click();return !!b}),"calculator export");
    await until(()=>evaluate((type)=>{
      const b=[...document.querySelectorAll(".calc-formats button")].find(el=>el.textContent===type);
      b?.click();return !!b;
    },format.toUpperCase()),"export type");
    await until(()=>evaluate(()=>{const b=document.querySelector(".calc-dialog button[type=submit]:enabled");b?.click();return !!b}),"export action");
    const path=join(profile,"Exports","函数与切线."+format);
    const file=await until(async()=>{try{const bytes=await readFile(path);if(bytes.length>200)return bytes}catch{}},"calculator output file");
    if(format==="svg")assert(file.toString("utf8").includes("<svg") && file.toString("utf8").includes("切线"));
    else assert.equal(file.subarray(1,4).toString("ascii"),"PNG");
    console.log("PASS packaged calculator: drag value, Python result and saved "+format.toUpperCase());
  }else console.log("PASS packaged calculator: document ID, value and slope preserved across process restart");
  return point.kind;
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
