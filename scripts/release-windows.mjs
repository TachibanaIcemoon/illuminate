import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { version, build } = require("../package.json");
const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const publicRelease = process.argv.includes("--public");
const resourcePath = (path) => join(root, "resources", path);
const changelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
if (/^## (\S+)/m.exec(changelog)?.[1] !== version) {
  throw new Error("The first version in CHANGELOG.md must match package.json (" + version + ").");
}
const lock = require("../package-lock.json");
if (lock.version !== version || lock.packages[""].version !== version) {
  throw new Error("package-lock.json must match the version in package.json.");
}
if (publicRelease && process.env.GITHUB_REF_TYPE === "tag" && process.env.GITHUB_REF_NAME !== "v" + version) {
  throw new Error("The Git tag must match the package version.");
}
if (publicRelease) {
  if(process.env.ILLUMINATE_REFERENCE_CSV || existsSync(resourcePath("hplc-workbooks/HPLC_2024与2025_样品统计.xlsx")))
    throw Error("Build public releases in a clean source directory without personal reference data.");
  const runtime = require("../resources/release-runtime-win-x64.json");
  const restored = JSON.parse(await readFile(resourcePath("atomic-runtime/illuminate-runtime.json"), "utf8"));
  const locks = await sha256(resourcePath("atomic-modeling/requirements-windows-x64.txt"));
  if (restored.python !== runtime.python.version || restored.architecture !== "win-x64" ||
      restored.pythonArchiveSha256 !== runtime.python.sha256 || restored.engineArchiveSha256 !== runtime.engineArchive.sha256 ||
      restored.requirementsSha256 !== locks) {
    throw new Error("The release runtime is stale. Run scripts/restore-release-runtime.ps1 in a clean checkout.");
  }
}

// A fresh source checkout contains the pinned archive, not the ignored
// executables. Never let a local preview silently omit the scientific tools.
await access(resourcePath("atomic-runtime/python.exe"));
const calculatorResources = [
  "extensions/host.mjs", "extensions/example.illuminate.mjs",
  "atomic-modeling/calculator_worker.py",
  ...["numpy", "sympy", "scipy"].map(name => "atomic-runtime/Lib/site-packages/" + name + "/__init__.py"),
];
await Promise.all(calculatorResources.map(file => access(resourcePath(file))));
await run(process.execPath,[join(root,"scripts","restore-speech.mjs")],root,"Verify bundled SenseVoice model");
const speech = require("../resources/speech-models/manifest.json");
const nativeDir = resourcePath("wavefunction-engine");
const nativeFiles = ["Multiwfn.exe", "libiomp5md.dll", "bader/bader.exe"];
if (!publicRelease && nativeFiles.some(file => !existsSync(join(nativeDir, file)))) {
  const archive = join(nativeDir, "windows-x64-engines.7z");
  const pinned = require("../resources/release-runtime-win-x64.json").engineArchive;
  if (await sha256(archive) !== pinned.sha256) throw new Error("Scientific engine archive checksum mismatch.");
  await run(resourcePath("hplc-archive/7z.exe"), ["x", "-aos", "-bd", "-o" + nativeDir, archive, ...nativeFiles],
    root, "Restore bundled scientific engines");
}
const nativeHashes = require("../resources/wavefunction-engine/manifest.json").files;
const baderHashes = require("../resources/wavefunction-engine/bader/manifest.json").files;
for (const file of nativeFiles) {
  const expected = file === "bader/bader.exe" ? baderHashes["bader.exe"] : nativeHashes[file];
  if (await sha256(join(nativeDir, file)) !== expected) throw new Error("Scientific engine checksum mismatch: " + file);
}

const releasePath = join(root, "release");
await mkdir(releasePath, { recursive: true });
const releases = await realpath(releasePath);
const destination = join(releases, "v" + version);
if (releases !== releasePath || dirname(destination) !== releases) {
  throw new Error("The release directory must be inside the application workspace.");
}
if (existsSync(destination)) {
  throw new Error("This version already has a release at " + destination + ".");
}

const staging = await realpath(await mkdtemp(join(releases, ".build-")));
if (dirname(staging) !== releases) throw new Error("Invalid Windows build directory.");
try {
  const releaseVersion = version.split("-")[0];
  const artifactName = publicRelease ? "illuminate-Setup-" + releaseVersion + ".exe" : build.win.artifactName;
  const installer = artifactName
    .replace("${version}", version).replace("${arch}", "x64").replace("${ext}", "exe");
  // Electron 44 installs its executable lazily, including on a fresh npm ci.
  const electronDist = dirname(require("electron"));
  const configPath = join(staging, "builder-config.json");
  const config = {
    ...build, electronDist, directories: { ...build.directories, output: staging },
    win: { ...build.win, artifactName },
    extraResources: publicRelease ? [
      ...build.extraResources.filter((entry) => entry.to !== "hplc-workbooks"),
      { from: "resources/windows-update", to: "windows-update" },
    ] : build.extraResources,
  };
  await writeFile(configPath, JSON.stringify(config));
  await run(process.execPath, [require.resolve("electron-builder/cli.js"), "--win", "dir", "nsis",
    "--x64", "--publish", "never", "--config", configPath], root, "Windows packaging");
  await unlink(configPath);

  const portable = join(staging, "win-unpacked");
  await Promise.all([
    access(join(staging, installer)),
    access(join(portable, build.productName + ".exe")),
    access(join(portable, "resources", "app.asar")),
    access(join(portable, "resources", "atomic-runtime", "python.exe")),
    ...calculatorResources.map(async file => {
      if (await sha256(resourcePath(file)) !== await sha256(join(portable, "resources", file))) {
        throw new Error("Packaged calculator resource mismatch: " + file);
      }
    }),
    ...["sherpa-onnx.node", "onnxruntime.dll", "onnxruntime_providers_shared.dll", "sherpa-onnx-c-api.dll"].map(file =>
      access(join(portable, "resources", "app.asar.unpacked", "node_modules", "sherpa-onnx-win-x64", file))),
    ...["README.md","manifest.json","funasr-license.txt","onnxruntime-license.txt","sherpa-license.txt"].map(file =>
      access(join(portable, "resources", "speech-models", file))),
    ...Object.keys(speech.files).map(async file => {
      if (await sha256(join(portable, "resources", "speech-models", speech.name, file)) !== speech.files[file])
        throw new Error("Packaged speech model checksum mismatch: " + file);
    }),
    ...nativeFiles.map(file => access(join(portable, "resources", "wavefunction-engine", file))),
  ]);
  await copyFile(join(portable, "CHANGELOG.md"), join(staging, "CHANGELOG.md"));
  if (publicRelease) {
    if (existsSync(join(portable, "resources", "hplc-workbooks")) ||
        existsSync(join(portable, "resources", "atomic-runtime", "install-manifest.json"))) {
      throw new Error("Local-only resources are present in the public release.");
    }
    const files = await readdir(portable, { recursive: true, withFileTypes: true });
    const owned = files.filter((entry) => entry.isFile()).map((entry) =>
      join(entry.parentPath, entry.name).slice(portable.length + 1).replaceAll("\\", "/")).sort();
    const {listPackage,extractFile}=require("@electron/asar");
    const asar=join(portable,"resources","app.asar");
    const bundled=listPackage(asar).map(file=>file.replaceAll("\\","/").replace(/^\/+/, ""));
    const blocked=/(?:^|\/)(?:\.env(?:\..*)?|\.qa|\.git|hplc-workbooks|cookies|login data|credentials\.v\d+\.json|school-account\.v\d+\.bin|[^/]+\.(?:xlsx?|docx|rar|pfx|key|wav|log))$/i;
    if([...owned,...bundled].some(file=>blocked.test(file)))throw Error("Unexpected private data or attachment in public release.");
    // Optional native ssh2 accelerators built by node-gyp can embed paths in PE debug
    // records as well as UTF-16 build logs. The ssh2 JS/Node crypto fallback is bundled.
    if([...owned,...bundled].some(file=>/(?:^|\/)ssh2\/lib\/protocol\/crypto\/build(?:\/|$)|\.(?:tlog|recipe|lastbuildstate|vcxproj|ipdb|iobj|pdb)$/i.test(file)))
      throw Error("Local compiler artifacts in public payload.");
    const markers=[root,homedir()].filter(path=>path.length>4).flatMap(path=>
      [...new Set([path,path.toUpperCase(),path.toLowerCase()])].flatMap(name=>
        [name,name.replaceAll("\\","/"),name.replaceAll("\\","\\\\")].flatMap(value=>
          [Buffer.from(value,"utf8"),Buffer.from(value,"utf16le")])) );
    for(const name of owned.filter(file=>/\.(?:asar|node|dll|exe|pyd|js|json|ini|txt|config|xml|md|ps1|py)$/i.test(file))) {
      const contents=await readFile(join(portable,name));
      if(markers.some(m=>contents.includes(m)))throw Error("Build path embedded in "+name);
    }
    for(const file of bundled.filter(n=>/^(dist|dist-electron)\/.*\.(js|cjs|html|json|css)$/.test(n))){
      const body=extractFile(asar,join(...file.split("/"))).toString("utf8");
      if(/wxid_|[\\/]Desktop[\\/]PROJECTS[\\/]|github_pat_|sk-[a-zA-Z0-9_]{25,}/i.test(body))
        throw Error("Local path or credential found in public application code.");
    }
    if(!owned.includes("resources/windows-update/apply.ps1"))throw Error("Missing Windows update helper.");
    if (files.some((entry) => entry.isSymbolicLink())) throw new Error("The public portable directory contains a symbolic link.");
    await writeFile(join(portable, ".illuminate-portable.json"), JSON.stringify({ schema: 1, version, files: owned }));
  }
  // Both local and public builds archive exactly the same directory as the
  // corresponding installer, with the portable update manifest only for public releases.
  const zip = publicRelease ? "illuminate-Portable-" + releaseVersion + ".zip"
    : "illuminate-Portable-" + version + "-Windows-x64.zip";
  await run(resourcePath("hplc-archive/7z.exe"), ["a", "-tzip", "-mx=5", "-bd", join(staging, zip), "."],
    portable, "Portable ZIP creation");
  await run(resourcePath("hplc-archive/7z.exe"), ["t", "-bd", join(staging, zip)], portable, "Portable ZIP verification");
  const hashes = await Promise.all([installer, zip].map(async (name) => await sha256(join(staging, name)) + "  " + name));
  await writeFile(join(staging, "SHA256SUMS.txt"), hashes.join("\n") + "\n", {flag:"wx"});
  await rename(staging, destination);
  console.log("Windows installer and portable release: " + destination);
} catch (error) {
  await rm(staging, { recursive: true, force: true }).catch((cleanupError) => console.error(cleanupError));
  throw error;
}

function run(executable, args, cwd, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(label + " failed (" + code + ").")));
  });
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
