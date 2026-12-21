import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ExtensionHost } from "./extension-host.js";
import { ProjectFileStore } from "./project-file-store.js";
import type { Consent } from "./extension-process.js";

let dir: string, host: ExtensionHost;
const resources = resolve("resources");
const approve = vi.fn<Consent>(async () => true);
const list = () => host.list("demo");
const invoke = (key: string, args: Record<string, unknown> = { values: [-2, 4, 7] }) =>
  host.execute({ project: "demo", kind: "tool", via: "manual", key, args, id: "test" });
async function example() {
  const item = await host.add("demo", undefined, []);
  expect(item.state).toBe("offline");
  await host.manage("demo", item.id, "connect");
  const row = (await list())[0];
  expect(row.state).toBe("connected");
  return { id: row.id, key: row.tools[0].key };
}
beforeEach(async () => {
  approve.mockReset().mockResolvedValue(true);
  dir = await mkdtemp(join(tmpdir(), "illuminate-mcp-check-"));
  host = new ExtensionHost(dir, resources, approve);
});
afterEach(async () => {
  for (const item of await list()) await host.manage("demo", item.id, "disconnect");
  host.dispose();
  if (dirname(dir) === tmpdir() && /^illuminate-mcp-check-[\w-]+$/.test(basename(dir)))
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
});
describe("project MCP host", () => {
  it("starts with tools disabled, validates parameters before approval and honors a cancelled operation", async () => {
    const { key, id } = await example();
    await expect(invoke(key)).rejects.toThrow("未启用");
    await host.enable("demo", id, key, true);
    await expect(invoke(key, { values: ["4"] })).rejects.toThrow("参数");
    await expect(invoke(key, { values: [], extra: 1 })).rejects.toThrow("参数");
    expect(approve).toHaveBeenCalledTimes(1);
    approve.mockResolvedValueOnce(false);
    expect((await invoke(key)).cancelled).toBe(true);
    expect(JSON.parse((await invoke(key)).text)).toMatchObject({ 数量: 3, 中位数: 4, 极差: 9, 平均值: 3 });
    await host.enable("demo", id, key, false);
    await expect(invoke(key)).rejects.toThrow("未启用");
  }, 20000);
  it("isolates projects, stores neither outputs nor argument values and does not reconnect automatically", async () => {
    const { key, id } = await example();
    await host.enable("demo", id, key, true);
    await invoke(key, { values: [545455, 2222] });
    await expect(
      host.execute({ id: "test", project: "B", kind: "tool", key, args: {}, via: "chat" }),
    ).rejects.toThrow("当前项目");
    expect(await host.list("B")).toEqual([]);
    await expect(host.list("../A")).rejects.toThrow();
    const json = await readFile(join(dir, "tool-services", "demo.json"), "utf8");
    expect(json).not.toMatch(/545455|平均值|quick_stats/);
    const again = new ExtensionHost(dir, resources, approve);
    expect((await again.list("demo"))[0]).toMatchObject({ state: "offline", tools: [] });
    again.dispose();
    await host.manage("demo", id, "remove");
    expect(await list()).toEqual([]);
  }, 20000);
  it("rejects duplicate imports and does not launch after a refused startup", async () => {
    const item = await host.add("demo", undefined, []);
    await expect(host.add("demo", undefined, [])).rejects.toThrow("已添加");
    await expect(host.add("demo", undefined, ["--token", "dummy"])).rejects.toThrow("凭据");
    approve.mockResolvedValueOnce(false);
    await host.manage("demo", item.id, "connect");
    expect((await list())[0].state).toBe("offline");
  });
  it("rechecks grants and refresh generation at the approval boundary", async () => {
    const { key, id } = await example();
    await host.enable("demo", id, key, true);
    approve.mockImplementationOnce(async () => {
      await host.enable("demo", id, key, false);
      return true;
    });
    await expect(invoke(key)).rejects.toThrow("状态已改变");
    await host.enable("demo", id, key, true);
    approve.mockImplementationOnce(async () => {
      await host.manage("demo", id, "refresh");
      return true;
    });
    await expect(invoke(key)).rejects.toThrow("状态已改变");
  }, 20000);
  it("interoperates with a standalone MCP SDK server, refreshes on change and cancels a real pending request", async () => {
    const file = join(dir, "service.mjs");
    const server = pathToFileURL(
      resolve("node_modules/@modelcontextprotocol/sdk/dist/esm/server/mcp.js"),
    ).href;
    const transport = pathToFileURL(
      resolve("node_modules/@modelcontextprotocol/sdk/dist/esm/server/stdio.js"),
    ).href;
    await writeFile(
      file,
      [
        "import {McpServer} from " + JSON.stringify(server),
        "import {StdioServerTransport} from " + JSON.stringify(transport),
        'const app=new McpServer({name:"external",version:"1.0.0"})',
        'app.registerTool("first",{description:"one"},async()=>{app.registerTool("second",{description:"two"},async()=>({content:[{type:"text",text:"new"}]}));return {content:[{type:"text",text:process.argv.at(-1)}]}})',
        'app.registerTool("slow",{description:"wait"},async(_extra)=>new Promise(resolve=>setTimeout(()=>resolve({content:[]}),30000)))',
        "await app.connect(new StdioServerTransport())",
      ].join(";\n"),
    );
    const { id } = await host.add("demo", file, ["one argument & two"]);
    await host.manage("demo", id, "connect");
    const tools = (await list())[0].tools;
    for (const t of tools) await host.enable("demo", id, t.key, true);
    expect((await invoke(tools.find((t) => t.name === "first")!.key, {})).text).toBe("one argument & two");
    await vi.waitFor(
      async () => expect((await list())[0].tools.find((t) => t.name === "second")?.enabled).toBe(false),
      { timeout: 4000 },
    );
    const slow = invoke(tools.find((t) => t.name === "slow")!.key, {});
    await new Promise((r) => setTimeout(r, 150));
    host.cancel("demo", "test");
    await expect(slow).rejects.toMatchObject({ name: "AbortError" });
  }, 25000);
  it("binds reviewed scripts to local files, checks the snapshot and reports failures", async () => {
    const files = new ProjectFileStore(dir);
    const path = join(dir, "main.mjs");
    await writeFile(path, "console.log('verified')");
    await files.bindLocalFolder("demo", dir);
    const run = (name: string) => host.execute({ kind: "script", project: "demo", id: "run", path: name });
    await expect(run("../main.mjs")).rejects.toThrow();
    await expect(run(".env")).rejects.toThrow();
    await expect(run("fake.txt")).rejects.toThrow("仅支持");
    approve.mockResolvedValueOnce(false);
    expect((await run("main.mjs")).cancelled).toBe(true);
    approve.mockImplementationOnce(async () => {
      await writeFile(path, "process.exitCode=2");
      return true;
    });
    await expect(run("main.mjs")).rejects.toThrow("已修改");
    expect(await run("main.mjs")).toMatchObject({ failed: true, text: expect.stringContaining("退出码 2") });
    await expect(run("missing.py")).rejects.toThrow();
  }, 10000);
});
