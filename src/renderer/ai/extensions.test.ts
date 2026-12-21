import { describe, expect, it, vi } from "vitest";
import {
  catalogBlock,
  checkExternal,
  extensionCommand,
  loadCatalog,
  runExtensionCommand,
  toolByName,
} from "./extensions";
import { emptyBook, suggest } from "../desk/domain";
import { constrainPlan } from "../desk/planning";
import { parseToolArgs, type ExtensionAPI, type ExternalTool } from "../../shared/extensions";

const key = "mcp_" + "a".repeat(24);
const stats: ExternalTool = {
  key,
  name: "stats",
  label: "数字统计",
  enabled: true,
  description: "求平均值",
  input: { type: "object", properties: { n: { type: "number" } } },
};
const tools = [{ ...stats, service: "local" }];
describe("external tool routing", () => {
  it("keeps user scripts separate from command strings and accepts explicit requests", () => {
    expect(extensionCommand("/mcp")).toEqual({ kind: "list" });
    expect(extensionCommand('/mcp stats {"n":2}')).toMatchObject({
      kind: "tool",
      name: "stats",
      args: { n: 2 },
    });
    expect(extensionCommand("请运行脚本「代码/例子.py」")).toEqual({ kind: "script", path: "代码/例子.py" });
    expect(extensionCommand("怎么运行脚本 main.js")).toBeUndefined();
    expect(extensionCommand("不要运行脚本 demo.py")).toBeUndefined();
    expect(extensionCommand("/runner test.py")).toBeUndefined();
    expect(() => extensionCommand("/mcp example not-json")).toThrow("JSON");
    expect(() => parseToolArgs('{"password":"sample"}')).toThrow("密钥");
    expect(() => parseToolArgs("[]")).toThrow("对象");
  });
  it("filters disconnected and disabled entries and sends no launch metadata", async () => {
    const api = {
      list: vi.fn(async () => [
        {
          state: "connected",
          id: "s",
          label: "demo",
          file: "private-path",
          tools: [stats, { ...stats, enabled: false, key: "disabled" }],
        },
        { state: "offline", tools: [stats] },
      ]),
    } as unknown as ExtensionAPI;
    const result = await loadCatalog(api, "A");
    expect(api.list).toHaveBeenCalledWith("A");
    expect(result).toHaveLength(1);
    const prompt = catalogBlock(result, "计算", 500);
    expect(prompt).toContain(key);
    expect(prompt).not.toMatch(/disabled|private-path/);
    expect(catalogBlock(result, "计算", 1)).toBe("");
    expect(() => toolByName([...tools, ...tools], "stats")).toThrow("多个同名");
    expect(() => toolByName(tools, "missing")).toThrow("未启用");
    expect(toolByName(tools, key)).toEqual(tools[0]);
  });
  it("runs only granted keys and checks the project again before dispatch", async () => {
    const execute = vi.fn(async () => ({ text: "ok" }));
    const api = {
      list: async () => [{ state: "connected", tools: [stats] }],
      execute,
    } as unknown as ExtensionAPI;
    let allowed = true;
    await expect(
      runExtensionCommand(
        api,
        "A",
        { kind: "tool", name: "stats", args: {} },
        new AbortController().signal,
        () => {
          if (!allowed) throw Error("项目已变");
          allowed = false;
        },
      ),
    ).rejects.toThrow("项目已变");
    expect(execute).not.toHaveBeenCalled();
    await runExtensionCommand(
      api,
      "A",
      { kind: "tool", name: "stats", args: {} },
      new AbortController().signal,
      () => {},
    );
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ key, project: "A", via: "manual" }));
  });
  it("respects workspace restrictions and disallows plan expansion", () => {
    const book = emptyBook("A");
    expect(() => checkExternal({ ...book, blockWrites: true })).toThrow("禁止");
    expect(() => checkExternal({ ...book, chatDisabled: ["terminal"] }, true)).toThrow("停用");
    expect(() => checkExternal({ ...book, chatDisabled: ["project"] })).toThrow("停用");
    const q = "在后台 /mcp stats {}";
    const steps = suggest(q, 0);
    expect(steps).toEqual([{ action: "extension", text: "/mcp stats {}", after: [] }]);
    expect(suggest("/run runme.py", 0)[0].action).toBe("script");
    expect(() => constrainPlan(q, steps, [{ action: "extension", text: "/mcp extra {}" }])).toThrow("变更");
  });
});
