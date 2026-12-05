import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir, open, readdir, rename, rm, stat } from "node:fs/promises";
import { join, posix, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import ssh2 from "ssh2";

const { Server, utils } = ssh2;
const { STATUS_CODE, flagsToString } = utils.sftp;
export const loopbackPassword = "terminal-qa-password-" + randomBytes(8).toString("hex");

export function loopbackKeys() {
  const host = () => generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" } }).privateKey;
  const passphrase = randomBytes(10).toString("hex");
  const identity = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem", cipher: "aes-256-cbc", passphrase },
  }).privateKey;
  return { hosts: [host(), host()], identity, passphrase, publicKey: utils.parseKey(identity, passphrase) };
}

export async function terminalLoopback(root, hostKey, publicKey, port = 0) {
  const sockets = new Set();
  const observations = { passwordAttempts: 0, keyAccepted: 0, shellRequests: 0, refusedShells: 0, sftpRequests: 0, interrupt: false };
  const server = new Server({ hostKeys: [hostKey] }, (client) => {
    sockets.add(client);
    let account = "";
    client.on("error", () => {});
    client.on("close", () => sockets.delete(client));
    client.on("authentication", (context) => {
      if (context.method === "password") observations.passwordAttempts++;
      if (context.username === "lab-qa" && context.method === "password" && context.password === loopbackPassword) {
        account = context.username;
        context.accept();
        return;
      }
      if (context.username === "file-qa" && context.method === "publickey" &&
        context.key.data.equals(publicKey.getPublicSSH())) {
        if (!context.signature) { context.accept(); return; }
        if (publicKey.verify(context.blob, context.signature, context.hashAlgo) === true) {
          observations.keyAccepted++;
          account = context.username;
          context.accept();
          return;
        }
      }
      context.reject(["password", "publickey"]);
    });
    client.on("ready", () => client.on("session", (accept) => {
      const session = accept();
      session.on("pty", (yes, no) => account === "file-qa" ? no?.() : yes?.());
      session.on("window-change", (yes) => yes?.());
      session.on("shell", (yes, no) => {
        if (account === "file-qa") { observations.refusedShells++; no(); return; }
        observations.shellRequests++;
        const stream = yes();
        stream.write("SSH 已连接（本机验收端点）\r\n");
        stream.on("data", (data) => {
          const text = data.toString("utf8");
          if (text.includes("qa-probe")) stream.write("\x1b[32mSSH 往返测试通过\x1b[0m\r\n");
          if (text.includes("\x03")) { observations.interrupt = true; stream.write("^C\r\n"); }
        });
      });
      session.on("sftp", (accept) => { observations.sftpRequests++; serveFiles(accept(), root); });
    }));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    port: server.address().port,
    observations,
    close: async () => {
      for (const client of sockets) client.end();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function serveFiles(sftp, root) {
  const handles = new Map();
  let nextHandle = 0;
  function resolved(remote) {
    const components = posix.resolve("/", remote).split("/").filter(Boolean);
    if (components.some((part) => /[:\\]/.test(part))) throw Object.assign(new Error("Invalid QA path"), { code: "EACCES" });
    const full = resolve(root, ...components);
    if (full !== root && !full.startsWith(root + sep)) throw Object.assign(new Error("Invalid QA path"), { code: "EACCES" });
    return full;
  }
  const get = (buffer) => {
    const handle = handles.get(buffer.readUInt32BE());
    if (!handle) throw Error("Invalid QA handle");
    return handle;
  };
  function allocate(req, resource) {
    const id = ++nextHandle, buffer = Buffer.alloc(4);
    buffer.writeUInt32BE(id);
    handles.set(id, resource);
    sftp.handle(req, buffer);
  }
  const attrs = ({ size, mode, atimeMs, mtimeMs }) => ({
    size, mode, uid: 0, gid: 0, atime: Math.floor(atimeMs / 1000), mtime: Math.floor(mtimeMs / 1000),
  });
  function on(name, work) {
    sftp.on(name, (req, ...args) => void Promise.resolve().then(() => work(req, ...args)).catch((error) => {
      const status = error.code === "ENOENT" ? STATUS_CODE.NO_SUCH_FILE
        : error.code === "EACCES" ? STATUS_CODE.PERMISSION_DENIED : STATUS_CODE.FAILURE;
      sftp.status(req, status, error.message);
    }));
  }
  sftp.on("error", () => {});
  sftp.on("close", () => {
    for (const handle of handles.values()) if (handle.file) void handle.file.close().catch(() => {});
    handles.clear();
  });
  on("REALPATH", async (req, path) => {
    await stat(resolved(path));
    const filename = posix.resolve("/", path);
    sftp.name(req, [{ filename, longname: filename, attrs: {} }]);
  });
  for (const name of ["LSTAT", "STAT"]) on(name, async (req, path) => sftp.attrs(req, attrs(await stat(resolved(path)))));
  on("FSTAT", async (req, handle) => sftp.attrs(req, attrs(await get(handle).file.stat())));
  on("OPENDIR", async (req, path) => {
    const dir = resolved(path), entries = await readdir(dir);
    allocate(req, { entries: await Promise.all(entries.map(async (filename) => ({
      filename, longname: filename, attrs: attrs(await stat(join(dir, filename))),
    }))) });
  });
  on("READDIR", (req, handle) => {
    const data = get(handle);
    if (data.entries.length) { sftp.name(req, data.entries); data.entries = []; }
    else sftp.status(req, STATUS_CODE.EOF);
  });
  on("OPEN", async (req, path, flags) => {
    const representation = flagsToString(flags);
    if (!representation) throw Error("Unsupported QA open flags");
    allocate(req, { file: await open(resolved(path), representation) });
  });
  on("WRITE", async (req, handle, offset, data) => {
    const { file } = get(handle);
    await delay(35);
    await file.write(data, 0, data.length, offset);
    sftp.status(req, STATUS_CODE.OK);
  });
  on("READ", async (req, handle, offset, length) => {
    const buffer = Buffer.alloc(Math.min(length, 1024 * 1024));
    const { bytesRead } = await get(handle).file.read(buffer, 0, buffer.length, offset);
    if (bytesRead) sftp.data(req, buffer.subarray(0, bytesRead));
    else sftp.status(req, STATUS_CODE.EOF);
  });
  on("CLOSE", async (req, buffer) => {
    const handle = get(buffer);
    handles.delete(buffer.readUInt32BE());
    await handle.file?.close();
    sftp.status(req, STATUS_CODE.OK);
  });
  on("MKDIR", async (req, path) => { await mkdir(resolved(path)); sftp.status(req, STATUS_CODE.OK); });
  on("RENAME", async (req, oldPath, newPath) => {
    const destination = resolved(newPath);
    const existing = await stat(destination).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (existing) throw Error("Destination exists in the QA fixture");
    await rename(resolved(oldPath), destination);
    sftp.status(req, STATUS_CODE.OK);
  });
  on("REMOVE", async (req, path) => { await rm(resolved(path)); sftp.status(req, STATUS_CODE.OK); });
}
