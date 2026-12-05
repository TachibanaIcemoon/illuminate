import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { access, copyFile, mkdir, mkdtemp, readFile, realpath, rename, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { version, build } = require("../package.json");
const root = await realpath(fileURLToPath(new URL("../", import.meta.url)));
const changelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
if (/^## (\S+)/m.exec(changelog)?.[1] !== version) {
  throw new Error("The first version in CHANGELOG.md must match package.json (" + version + ").");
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
  const installer = build.win.artifactName
    .replace("${version}", version).replace("${arch}", "x64").replace("${ext}", "exe");
  const args = [
    require.resolve("electron-builder/cli.js"), "--win", "dir", "nsis", "--x64", "--publish", "never",
    "--config.electronDist=node_modules/electron/dist", "--config.directories.output=" + staging,
  ];
  const exitCode = await new Promise((resolve, reject) => {
    const builder = spawn(process.execPath, args, { cwd: root, stdio: "inherit", windowsHide: true });
    builder.once("error", reject);
    builder.once("close", resolve);
  });
  if (exitCode !== 0) throw new Error("Windows packaging failed (" + exitCode + ").");

  const portable = join(staging, "win-unpacked");
  await Promise.all([
    access(join(staging, installer)),
    access(join(portable, build.productName + ".exe")),
    access(join(portable, "resources", "app.asar")),
  ]);
  await copyFile(join(portable, "CHANGELOG.md"), join(staging, "CHANGELOG.md"));
  await rename(staging, destination);
  console.log("Windows installer and portable release: " + destination);
} catch (error) {
  await rm(staging, { recursive: true, force: true }).catch((cleanupError) => console.error(cleanupError));
  throw error;
}
