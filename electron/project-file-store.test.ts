import { afterEach, describe, expect, it } from "vitest";
import { link, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProjectFileStore, projectFilePath } from "./project-file-store.js";
import { LocalWorkspace } from "./local-workspace.js";
import { terminalExecRequest, terminalRequest } from "./terminal-profiles.js";
import { TerminalSessions, stripTerminalAnsi } from "./terminal-sessions.js";
import type { TerminalEvent } from "../src/shared/terminal.js";

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "illuminate-project-files-"));
  roots.push(root);
  return { root, store: new ProjectFileStore(join(root, "profile")) };
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (!root.startsWith(join(tmpdir(), "illuminate-project-files-"))) throw Error("Unexpected fixture path");
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe("project working files", () => {
  it("writes real binary files into nested paths and reads them back per project", async () => {
    const { store } = await fixture();
    expect(await store.list("batch-a")).toEqual([]);
    expect(await store.write("batch-a", "Results/sub/structure.cdx", new Uint8Array([0, 255, 42])))
      .toMatchObject({ path: "Results/sub/structure.cdx", bytesWritten: 3 });
    expect((await store.read("batch-a", "Results\\sub\\structure.cdx")).bytes).toEqual(new Uint8Array([0, 255, 42]));
    expect(await store.list("batch-b")).toEqual([]);
    expect(await store.list("batch-a", "Results/sub")).toMatchObject([{ name: "structure.cdx", size: 3, directory: false }]);
  });
  it("never overwrites an existing result", async () => {
    const { store } = await fixture();
    await store.write("one", "result.txt", new TextEncoder().encode("original"));
    await expect(store.write("one", "result.txt", new TextEncoder().encode("changed"))).rejects.toThrow("同名");
    expect(new TextDecoder().decode((await store.read("one", "result.txt")).bytes)).toBe("original");
  });
  it("copies imported originals and preserves both copies of repeated filenames", async () => {
    const { root, store } = await fixture();
    const source = join(root, "molecule.sdf");
    await writeFile(source, "original molecule");
    const first = await store.import("one", [source]), second = await store.import("one", [source]);
    expect(first[0].path).toBe("Sources/molecule.sdf");
    expect(second[0].path).toBe("Sources/molecule (2).sdf");
    expect(await readFile(source, "utf8")).toBe("original molecule");
  });
  it("rejects system paths, invalid Windows filenames and other project traversal", async () => {
    for (const path of ["../other/file", "C:\\outside.txt", "/tmp/other", "file:stream", "Results/NUL.txt", "Results/end."])
      expect(() => projectFilePath(path)).toThrow();
    const { store } = await fixture();
    await expect(store.read("../other", "file")).rejects.toThrow("项目标识");
  });
  it("preflights every imported source before creating any destination file", async () => {
    const { root, store } = await fixture();
    const original = join(root, "valid.sdf");
    await writeFile(original, "unchanged original");
    await expect(store.import("one", [original, join(root, "missing.sdf")])).rejects.toThrow();
    expect(await store.list("one")).toEqual([]);
    expect(await readFile(original, "utf8")).toBe("unchanged original");
  });
  it("rejects a file where the requested export parent must be a directory", async () => {
    const { store } = await fixture();
    await store.write("one", "result", new Uint8Array([42]));
    await expect(store.write("one", "result/changed.txt", new Uint8Array([1]))).rejects.toThrow("非目录");
    expect((await store.read("one", "result")).bytes).toEqual(new Uint8Array([42]));
  });
});

describe("project local folder binding", () => {
  it("binds, persists, lists directories-first, reads nested files and merges into list/read", async () => {
    const { root, store } = await fixture();
    const localDir = join(root, "lab-folder");
    await mkdir(join(localDir, "spectra"), { recursive: true });
    await mkdir(join(localDir, "alpha-dir"), { recursive: true });
    await writeFile(join(localDir, "zeta.txt"), "hello local");
    await writeFile(join(localDir, "alpha.csv"), "a,b\n1,2\n");
    await writeFile(join(localDir, "spectra", "ir.dat"), new Uint8Array([10, 20, 30, 40]));

    expect(await store.getLocalFolder("proj-1")).toBeNull();
    const bound = await store.bindLocalFolder("proj-1", localDir);
    expect(bound).toBe(await realpath(localDir));

    // Persists in project-local-folders.v1.json across store instances
    const reloaded = new ProjectFileStore(join(root, "profile"));
    expect(await reloaded.getLocalFolder("proj-1")).toBe(bound);
    expect(await reloaded.resolveRevealFolder("proj-1")).toBe(bound);

    // listLocal sorts directories first, then file names
    const rootEntries = await reloaded.listLocal("proj-1");
    expect(rootEntries.map((item) => [item.name, item.kind, item.relativePath])).toEqual([
      ["alpha-dir", "directory", "alpha-dir"],
      ["spectra", "directory", "spectra"],
      ["alpha.csv", "file", "alpha.csv"],
      ["zeta.txt", "file", "zeta.txt"],
    ]);
    expect(rootEntries.find((item) => item.name === "zeta.txt")?.size).toBe(11);
    expect(rootEntries.find((item) => item.name === "zeta.txt")?.updatedAt).toBeGreaterThan(0);

    const subEntries = await reloaded.listLocal("proj-1", "spectra");
    expect(subEntries).toMatchObject([
      { name: "ir.dat", relativePath: "spectra/ir.dat", kind: "file", size: 4 },
    ]);

    const readNested = await reloaded.readLocal("proj-1", "spectra\\ir.dat");
    expect(readNested).toEqual({
      path: "spectra/ir.dat",
      bytes: new Uint8Array([10, 20, 30, 40]),
    });

    // Transparent merge into store.list and store.read for AI tools
    await reloaded.write("proj-1", "internal-only.txt", new TextEncoder().encode("internal"));
    await reloaded.write("proj-1", "zeta.txt", new TextEncoder().encode("internal override"));

    const merged = await reloaded.list("proj-1");
    expect(merged.map((item) => [item.name, item.directory])).toEqual([
      ["alpha-dir", true],
      ["spectra", true],
      ["alpha.csv", false],
      ["internal-only.txt", false],
      ["zeta.txt", false],
    ]);

    // Internal file wins on same relative path without altering local file on disk
    expect(new TextDecoder().decode((await reloaded.read("proj-1", "zeta.txt")).bytes)).toBe("internal override");
    expect(await readFile(join(localDir, "zeta.txt"), "utf8")).toBe("hello local");
    // Bound local file resolves transparently via store.read
    expect(new TextDecoder().decode((await reloaded.read("proj-1", "alpha.csv")).bytes)).toBe("a,b\n1,2\n");
    expect((await reloaded.read("proj-1", "spectra/ir.dat")).bytes).toEqual(new Uint8Array([10, 20, 30, 40]));
  });

  it("rejects path traversal, invalid project IDs, non-directory bindings and escaping symlinks", async () => {
    const { root, store } = await fixture();
    const localDir = join(root, "bound");
    const outsideDir = join(root, "outside");
    await mkdir(localDir, { recursive: true });
    await mkdir(outsideDir, { recursive: true });
    const outsideFile = join(outsideDir, "secret.txt");
    await writeFile(outsideFile, "top-secret");
    await writeFile(join(localDir, "inside.txt"), "safe");

    await expect(store.bindLocalFolder("../escape", localDir)).rejects.toThrow("项目标识");
    await expect(store.bindLocalFolder("proj-1", "relative/folder")).rejects.toThrow("绝对路径");
    await expect(store.bindLocalFolder("proj-1", outsideFile)).rejects.toThrow("不是文件夹");

    await store.bindLocalFolder("proj-1", localDir);

    for (const badPath of ["../outside/secret.txt", "..\\outside\\secret.txt", "/etc/passwd", "C:\\Windows\\win.ini"]) {
      await expect(store.readLocal("proj-1", badPath)).rejects.toThrow();
      await expect(store.listLocal("proj-1", badPath)).rejects.toThrow();
    }

    // If the OS allows creating a directory junction or file symlink in tests, verify containment rejects it
    let linkCreated = false;
    try {
      await symlink(
        outsideDir,
        join(localDir, "escape-link"),
        process.platform === "win32" ? "junction" : "dir",
      );
      linkCreated = true;
    } catch {
      linkCreated = false;
    }
    if (linkCreated) {
      const listed = await store.listLocal("proj-1");
      expect(listed.some((item) => item.name === "escape-link")).toBe(false);
      await expect(store.listLocal("proj-1", "escape-link")).rejects.toThrow("超出");
      await expect(store.readLocal("proj-1", "escape-link/secret.txt")).rejects.toThrow("超出");
    }
  });

  it("unbinds local folder cleanly without deleting any disk files", async () => {
    const { root, store } = await fixture();
    const localDir = join(root, "keep-files");
    await mkdir(localDir, { recursive: true });
    const importantFile = join(localDir, "experiment.xyz");
    await writeFile(importantFile, "2\nH2\nH 0 0 0\nH 0 0 0.74\n");

    await store.bindLocalFolder("proj-keep", localDir);
    expect(await store.listLocal("proj-keep")).toHaveLength(1);

    await store.unbindLocalFolder("proj-keep");
    expect(await store.getLocalFolder("proj-keep")).toBeNull();
    expect(await store.listLocal("proj-keep")).toEqual([]);
    await expect(store.readLocal("proj-keep", "experiment.xyz")).rejects.toThrow("未关联");
    await expect(store.read("proj-keep", "experiment.xyz")).rejects.toThrow("没有此文件");

    // Reveal falls back to internal project folder once unbound
    const fallbackReveal = await store.resolveRevealFolder("proj-keep");
    expect(fallbackReveal).toBe(store.root("proj-keep"));

    // Disk file remains 100% untouched
    expect(await readFile(importantFile, "utf8")).toContain("0.74");
  });
});

describe("local agent filesystem", () => {
  async function setup() {
    const {root,store}=await fixture();
    const dir=join(root,"本地工作区");
    await mkdir(dir);
    await store.bindLocalFolder("project",dir);
    return {root,store,dir,workspace:new LocalWorkspace(store)};
  }

  it("previews without filesystem side effects and applies a ticket once to its original project",async()=>{
    const {dir,workspace}=await setup();
    const proposal=await workspace.prepare("project",{kind:"create",path:"结果/报告.md",content:"成功\n"});
    expect(proposal.parents).toEqual(["结果"]);
    await expect(stat(join(dir,"结果"))).rejects.toMatchObject({code:"ENOENT"});
    await expect(workspace.resolve("other",proposal.ticket,true)).rejects.toThrow();
    expect(await workspace.resolve("project",proposal.ticket,true)).toMatchObject({path:"结果/报告.md",kind:"create"});
    await expect(workspace.resolve("project",proposal.ticket,true)).rejects.toThrow(/过期/);
    await expect(workspace.prepare("project",{kind:"create",path:"结果/报告.md",content:"覆盖"})).rejects.toThrow(/存在/);
    expect(await readFile(join(dir,"结果","报告.md"),"utf8")).toBe("成功\n");
  });

  it("supports exact text edits with a BOM and CRLF, rejects ambiguous or stale input",async()=>{
    const {dir,workspace}=await setup();
    const path="统计.csv";
    const file=join(dir,path);
    await writeFile(file,"\ufeffx,y\r\n1,15\r\n2,15\r\n");
    const edit={kind:"edit" as const,path,oldText:"1,15\n2,15",newText:"1,20\n2,30"};
    await expect(workspace.prepare("project",{...edit,oldText:"15"})).rejects.toThrow(/一处/);
    const preview=await workspace.prepare("project",edit);
    expect(preview.line).toBe(2);
    await workspace.resolve("project",preview.ticket,true);
    expect(await readFile(file,"utf8")).toBe("\ufeffx,y\r\n1,20\r\n2,30\r\n");
    const other=await workspace.prepare("project",{...edit,oldText:"30",newText:"31"});
    await writeFile(file,"changed");
    await expect(workspace.resolve("project",other.ticket,true)).rejects.toThrow(/变化/);
    expect(await readFile(file,"utf8")).toBe("changed");
  });

  it("undo is scoped, checks the latest revision, restores exact bytes and expires after use",async()=>{
    const {dir,workspace}=await setup();
    const file=join(dir,"qa.csv"),before="\ufeffa,b\r\nX,5\r\n";
    await writeFile(file,before);
    const apply=async()=>{
      const t=await workspace.prepare("project",{kind:"edit",path:"qa.csv",oldText:"X,5",newText:"X,6"});
      const receipt=await workspace.resolve("project",t.ticket,true);
      expect(receipt).not.toHaveProperty("id");
      return (await workspace.recent("project"))[0];
    };
    const entry=await apply();
    expect(entry.before).toBe("X,5");
    await expect(workspace.undo("other",entry.id)).rejects.toThrow();
    await workspace.undo("project",entry.id);
    expect(await readFile(file,"utf8")).toBe(before);
    await expect(workspace.undo("project",entry.id)).rejects.toThrow();
    const recent=await apply();
    await writeFile(file,"other edit");
    await expect(workspace.undo("project",recent.id)).rejects.toThrow(/变化/);
    expect(await readFile(file,"utf8")).toBe("other edit");
  });

  it("does not overwrite new entries, reuse cancelled proposals or follow a re-bound root",async()=>{
    const {dir,workspace,root,store}=await setup();
    const a=await workspace.prepare("project",{kind:"mkdir",path:"实验组"});
    expect(await workspace.resolve("project",a.ticket,false)).toBeNull();
    await expect(workspace.resolve("project",a.ticket,true)).rejects.toThrow();
    const b=await workspace.prepare("project",{kind:"create",path:"a.md",content:"proposed"});
    await writeFile(join(dir,"a.md"),"external");
    await expect(workspace.resolve("project",b.ticket,true)).rejects.toThrow(/变化/);
    const c=await workspace.prepare("project",{kind:"mkdir",path:"实验组"});
    await store.bindLocalFolder("project",root);
    await expect(workspace.resolve("project",c.ticket,true)).rejects.toThrow(/变化/);
    for (const parent of [dir,root]) await expect(stat(join(parent,"实验组"))).rejects.toMatchObject({code:"ENOENT"});
  });

  it("restricts traversal, links, Windows alternate streams and sensitive entries",async()=>{
    const {dir,root,workspace,store}=await setup();
    await writeFile(join(dir,".env.local"),"never send");
    await writeFile(join(root,"outside.txt"),"private");
    await link(join(root,"outside.txt"),join(dir,"alias.txt"));
    await symlink(root,join(dir,"linked"),process.platform==="win32"?"junction":"dir");
    for (const path of ["../escape.txt","C:\\other\\escape.md","file.txt:alt","NUL.txt","alias.txt","linked/new.txt",".env.local",".ssh/config.txt",".git/config.txt","credentials.json"]) {
      await expect(workspace.prepare("project",{kind:"create",path,content:"bad"})).rejects.toThrow();
      await expect(workspace.readChunk("project",path,0)).rejects.toThrow();
    }
    expect(await store.listLocal("project")).toEqual([]);
    expect((await workspace.search("project",{query:"never",inContent:true})).matches).toEqual([]);
    expect(await readFile(join(root,"outside.txt"),"utf8")).toBe("private");
  });

  it("returns only relative matches and rejects changes between IPC chunks",async()=>{
    const {dir,workspace}=await setup();
    await mkdir(join(dir,"批次"));
    await writeFile(join(dir,"批次","sample.txt"),"A\nhello Sample\nB");
    const result=await workspace.search("project",{query:"HELLO",inContent:true});
    expect(result.matches).toEqual([{path:"批次/sample.txt",line:2,excerpt:"hello Sample"}]);
    expect((await workspace.search("project",{query:"SAMPLE"})).matches[0].path).toBe("批次/sample.txt");
    await writeFile(join(dir,"big.csv"),new Uint8Array(4*1024*1024+10));
    const page=await workspace.readChunk("project","big.csv",0);
    expect(page.bytes.length).toBe(4194304);
    expect((await workspace.readChunk("project","big.csv",page.bytes.length,page.revision)).bytes.length).toBe(10);
    await writeFile(join(dir,"big.csv"),"changed");
    await expect(workspace.readChunk("project","big.csv",0,page.revision)).rejects.toThrow(/变化/);
  });
});

describe("terminal cwd schema and live AI command execution", () => {
  it("validates optional cwd on local terminal open and execute requests", () => {
    const id = "0b9f1c5e-3a35-4c3f-9d3e-5f5a9f7a2f10";
    expect(terminalRequest.safeParse({ id, type: "local", shell: "powershell", cwd: "D:\\lab" }).success).toBe(true);
    expect(terminalRequest.safeParse({ id, type: "local", shell: "cmd", cwd: "" }).data).toMatchObject({
      type: "local",
      shell: "cmd",
      cwd: undefined,
    });
    expect(terminalExecRequest.safeParse({ command: "Get-Location", shell: "powershell", timeoutMs: 5000 }).success).toBe(true);
    expect(terminalExecRequest.safeParse({ command: "   " }).success).toBe(false);
  });

  it("strips ANSI and ConPTY cursor-forward escape sequences cleanly", () => {
    const raw = "\x1b]0;PowerShell\x07\x1b[32mHello\x1b[0m\x1b[3CWorld\r\nLine2\x1b[?25h";
    expect(stripTerminalAnsi(raw)).toBe("Hello   World\nLine2");
  });

  it.runIf(process.platform === "win32")(
    "auto-opens a local session in cwd, emits opened+ready+output and captures exit code",
    async () => {
      const { root } = await fixture();
      const workDir = join(root, "term-cwd");
      await mkdir(workDir, { recursive: true });
      await writeFile(join(workDir, "marker.txt"), "hello-pty");

      const events: TerminalEvent[] = [];
      const manager = new TerminalSessions((event) => events.push(event));
      try {
        const res = await manager.execute(
          {
            shell: "powershell",
            cwd: workDir,
            command: "Get-Content -Raw marker.txt",
            timeoutMs: 12000,
          },
          async () => false,
        );
        expect(res.timedOut).toBe(false);
        expect(res.exitCode).toBe(0);
        expect(res.shell).toBe("powershell");
        expect(res.output).toContain("hello-pty");
        expect(res.output).not.toContain("__ILLUMINATE_DONE_");

        expect(events.some((e) => e.type === "opened" && e.id === res.sessionID)).toBe(true);
        expect(events.some((e) => e.type === "ready" && e.id === res.sessionID)).toBe(true);

        const sessions = manager.listSessions();
        expect(sessions).toHaveLength(1);
        expect(sessions[0]).toMatchObject({
          id: res.sessionID,
          type: "local",
          shell: "powershell",
          state: "ready",
        });

        const snapshot = manager.readOutput(res.sessionID);
        expect(snapshot.state).toBe("ready");
        expect(snapshot.output).toContain("hello-pty");
      } finally {
        manager.closeAll();
        await new Promise((r) => setTimeout(r, 150));
      }
    },
    15000,
  );
});
