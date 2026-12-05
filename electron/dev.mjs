import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import electronPath from "electron";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverURL = "http://127.0.0.1:5173";
const viteBin = resolve(projectRoot, "node_modules", "vite", "bin", "vite.js");
const vite = spawn(process.execPath, [viteBin, "--host", "127.0.0.1", "--strictPort"], {
  cwd: projectRoot,
  stdio: "inherit",
  shell: false,
});

async function waitForVite() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(serverURL);
      if (response.ok) return;
    } catch {
      // Vite is still starting.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 200));
  }
  throw new Error("Vite 开发服务器启动超时。");
}

let electron;
try {
  await waitForVite();
  electron = spawn(electronPath, [projectRoot], {
    cwd: projectRoot,
    stdio: "inherit",
    shell: false,
    env: { ...process.env, VITE_DEV_SERVER_URL: serverURL },
  });
  const exitCode = await new Promise((resolveExit, rejectExit) => {
    electron.once("error", rejectExit);
    electron.once("exit", (code) => resolveExit(code ?? 1));
  });
  process.exitCode = exitCode;
} finally {
  if (electron && !electron.killed) electron.kill();
  if (!vite.killed) vite.kill();
}
