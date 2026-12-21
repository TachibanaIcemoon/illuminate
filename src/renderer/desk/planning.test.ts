import { describe, expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import { defaultPreferences } from "../../shared/models";
import { type ResearchConversation } from "../research/types";
import { ResearchDesk } from "./engine";
import { type Notebook, type PlanStep, type Job, suggest, isPlanPrompt } from "./domain";
import { assess, runSummary } from "./contract";
import { dependencies, instantiate, recipeFrom } from "./workflows";
import { generalIntent, validateWork, constrainPlan } from "./planning";
import { planConversation } from "../research/agentIntent";
import type { ReviewChange } from "../research/localFiles";

const code = "先读 README，再运行测试，最后修复失败项";
const office = "先整理会议记录，再提取待办，最后写入周报";
const branches = "分别总结 a.md 和 b.md，最后比较差异";
const chat: ResearchConversation = {
  id: "t",
  mode: "workspace",
  projectID: "A",
  title: "测试",
  draft: "",
  createdAt: 1,
  updatedAt: 1,
  messages: [],
};

function setup() {
  const saved = new Map<string, Notebook>();
  const files: Record<string, string> = {
    "a.md": "ALPHA-321",
    "b.md": "BETA-456",
    "README.md": "TEST-README",
    "会议记录.md": "周三核对内容",
    "package.json": JSON.stringify({ scripts: { test: "node check.js" } }),
    "sum.js": "a - b",
  };
  const project = {
    id: "A",
    name: "demo",
    createdAt: 1,
    updatedAt: 1,
    paperFolderIDs: [],
    localFolderPath: "C:\\test",
  };
  const thread = { ...chat };
  let staged = { kind: "", path: "", content: "" };
  const prepare = vi.fn(async (id: string, change: any) => {
    staged = change;
    return { ...change, folder: project.localFolderPath, ticket: "test" };
  });
  const apply = vi.fn(async (id: string, ticket: string, yes: boolean) => {
    if (!yes) return null;
    files[staged.path] = staged.content ?? "changed";
    return { path: staged.path };
  });
  const review = vi.fn<ReviewChange>(async () => true);
  const execute = vi.fn(async (_opts: unknown) => ({ exitCode: 0, output: "passed", timedOut: false }));
  const generate = vi.fn<IlluminateAPI["ai"]["generate"]>(async () => "已核对。");
  const api = {
    ai: { generate, cancel: vi.fn(async () => {}) },
    terminal: { execute },
    projectFiles: {
      getLocalFolder: async () => project.localFolderPath,
      listLocal: async () => Object.keys(files).map((name) => ({ kind: "file", name })),
      readLocal: async (_id: string, path: string) => ({ bytes: new TextEncoder().encode(files[path]) }),
      readLocalChunk: vi.fn(async (_id: string, path: string) => {
        if (!Object.hasOwn(files, path)) throw Error("missing " + path);
        const bytes = new TextEncoder().encode(files[path]);
        return { path, size: bytes.length, bytes, revision: "test" };
      }),
      prepareLocalChange: prepare,
      resolveLocalChange: apply,
    },
  } as unknown as IlluminateAPI;
  const create = () =>
    new ResearchDesk(
      () => ({
        api,
        reviewChange: review,
        preferences: defaultPreferences,
        conversations: [thread],
        papers: [],
        projects: [project],
      }),
      {
        read: async (id) => saved.get(id),
        write: async (book) => {
          saved.set(book.projectID, structuredClone(book));
        },
      },
    );
  const desk = create();
  return { files, thread, review, desk, api, execute, generate, create, project, prepare, apply };
}
async function run(desk: ResearchDesk, j: Job) {
  await desk.start("A", j.id);
  await vi.waitFor(() => expect(desk.processing(j.id, "A")).toBe(false), { interval: 10, timeout: 5000 });
  return desk.job("A", j.id)!;
}
describe("general planning", () => {
  it("routes development and meeting requests to different executable graphs", () => {
    expect(isPlanPrompt(code)).toBe(true);
    expect(isPlanPrompt(office)).toBe(true);
    expect(suggest(code, 0).map((s) => s.action)).toEqual(["file", "command", "patch", "command"]);
    expect(suggest(office, 0).map((s) => s.action)).toEqual(["file", "delegate", "delegate", "write"]);
    expect(suggest(office, 0).at(-1)?.text).toBe("周报.md");
    expect(
      suggest("先读「笔记 A.md」和「笔记 B.md」，最后保存到「本周进度.md」", 0).map((s) => s.text),
    ).toEqual(expect.arrayContaining(["笔记 A.md", "笔记 B.md", "本周进度.md"]));
    expect(suggest("先阅读会议记录.md，再汇总，最后写入周报.md", 0)[0].text).toBe("会议记录.md");
  });
  it("creates task-specific reviewers and then consolidates the results", () => {
    const q = "用多个智能体从性能、兼容性和可维护性三个角度审查 api.ts，最后汇总";
    const plan = suggest(q, 0);
    expect(isPlanPrompt(q)).toBe(true);
    expect(plan.slice(1).map((s) => s.role)).toEqual(["性能", "兼容性", "可维护性", "汇总核对"]);
    expect(plan.at(-1)?.after).toEqual([2, 3, 4]);
    expect(isPlanPrompt("多智能体调研锂电池材料")).toBe(false);
    expect(isPlanPrompt("/research 讨论会议")).toBe(false);
    expect(suggest("在后台起草宣传文案", 0).map((s) => s.action)).toEqual(["delegate"]);
    expect(suggest("帮我修复项目测试失败", 0).map((s) => s.action)).toEqual(["command", "patch", "command"]);
  });
  it("preserves research, numerical cells and single-step chat", () => {
    expect(isPlanPrompt("解释一下构建日志")).toBe(false);
    expect(isPlanPrompt("只查 5 篇图神经网络文献")).toBe(false);
    expect(suggest("先查文献，再分析 HPLC 批次，最后设计实验", 2).map((n) => n.action)).toContain("design");
    expect(suggest("在后台 Python 数值单元：mean([2,4])", 0)).toEqual([
      { action: "cell", text: "mean([2,4])" },
    ]);
    expect(suggest("只查 2 篇代码生成论文", 0).map((n) => n.action)).toEqual(["library"]);
    expect(generalIntent("我想研究一个有机反应，请设计实验方案")).toBe(false);
  });
  it("does not accept model misclassification as a reason to start an experiment", async () => {
    const result = await planConversation(
      { generate: async () => '{"kind":"study"}', cancel: vi.fn() },
      new AbortController().signal,
      "帮我研究这个仓库的编译错误",
      chat,
    );
    expect(result.guided).toBeUndefined();
  });
  it("does not allow AI to add a file path, a new operation, a dependency cycle or a new command", () => {
    const old = suggest(code, 0);
    for (const bad of [
      [...old, { action: "file", text: "extra.md" }],
      [...old, { action: "write", text: "extra.md" }],
      old.map((n, i) => (i === 1 ? { ...n, text: "unexpected" } : n)),
      [...old, { action: "delegate", text: "test", after: [5] }],
    ] as PlanStep[][])
      expect(() => constrainPlan(code, old, bad)).toThrow();
    expect(() => validateWork("只汇总，不要修改文件", [{ action: "patch", text: "改" }])).toThrow();
    expect(() => validateWork("只读，不要运行命令", [{ action: "command", text: "test" }])).toThrow();
    for (const path of [".env.sample", "../out.txt", "C:\\test.txt", ".ssh/config", "credentials.json"])
      expect(() => validateWork("读取文件", [{ action: "file", text: path }])).toThrow();
  });
  it("creates independent roles with isolated inputs and brings both outputs into the join", async () => {
    const { desk, generate } = setup();
    const scopes = new Set<string>();
    let count = 0,
      peak = 0;
    generate.mockImplementation(async (_, messages, _m, _p, _r, scope) => {
      scopes.add(scope!);
      const prompt = messages[0].content;
      if (prompt.includes("独立分析")) {
        expect(prompt.includes("ALPHA-321")).not.toBe(prompt.includes("BETA-456"));
        peak = Math.max(peak, ++count);
        await new Promise((r) => setTimeout(r, 25));
        count--;
        return prompt.includes("ALPHA-321") ? "output A" : "output B";
      }
      expect(prompt).toContain("output A");
      expect(prompt).toContain("output B");
      return "joined";
    });
    const j = await desk.draft("A", branches);
    expect(dependencies(j)).toEqual([[0, 1], [2, 3], [4]]);
    const result = await run(desk, j);
    expect(result.state).toBe("complete");
    expect(result.steps[4].result).toBe("joined");
    expect(peak).toBe(2);
    expect(scopes.size).toBe(3);
    expect(result.requests).toBe(3);
    expect(JSON.stringify(runSummary(result))).not.toMatch(/ALPHA|BETA|joined/);
    const copied = instantiate(recipeFrom(result, "同步", 0), "B");
    expect(copied.steps.map((n) => n.after)).toEqual(j.steps.map((n) => n.after));
    expect(copied.steps.every((s) => !s.result && !s.done)).toBe(true);
    expect(copied.folderFingerprint).toBeUndefined();
  });
  it("runs the configured test in the bound folder and skips changes when tests pass", async () => {
    const { desk, generate, execute, review, apply } = setup();
    const j = await desk.draft("A", code, [], "t");
    expect(generate).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    const result = await run(desk, j);
    expect(result.state).toBe("complete");
    expect(result.steps[2].changed).toBe(false);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ cwd: "C:\\test", command: "npm test", shell: "cmd" }),
    );
    expect(review).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
    expect(apply).not.toHaveBeenCalled();
  });
  it("keeps nonzero exit codes visible and refuses to claim a fix after an unsuccessful rerun", async () => {
    const { desk, execute, generate, apply } = setup();
    execute.mockResolvedValue({ exitCode: 1, output: "not yet", timedOut: false });
    generate
      .mockResolvedValueOnce('{"action":"tool","tool":"read_project_file","arguments":{"path":"sum.js"}}')
      .mockResolvedValueOnce(
        '{"action":"tool","tool":"edit_project_file","arguments":{"path":"sum.js","oldText":"a - b","newText":"a + b"}}',
      );
    const j = await run(desk, await desk.draft("A", code));
    expect(execute).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(j.state).toBe("partial");
    expect(assess(j)).toMatch(/退出码/);
  });
  it("does not turn an unverified model edit into a write", async () => {
    const { desk, execute, generate, prepare } = setup();
    execute.mockResolvedValue({ exitCode: 1, output: "fail", timedOut: false });
    generate.mockResolvedValue(
      '{"action":"tool","tool":"edit_project_file","arguments":{"path":"sum.js","oldText":"a - b","newText":"a + b"}}',
    );
    const result = await run(desk, await desk.draft("A", code));
    expect(result.state).toBe("partial");
    expect(prepare).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("honors project and source permissions before dispatch and again after a review", async () => {
    const { desk, execute, review, thread } = setup();
    const j = await desk.draft("A", code, [], "t");
    await desk.update("A", { blockWrites: true });
    await expect(desk.start("A", j.id)).rejects.toThrow("禁止");
    await desk.update("A", { blockWrites: false, chatDisabled: ["terminal"] });
    await expect(desk.start("A", j.id)).rejects.toThrow("停用");
    await desk.update("A", { chatDisabled: [] });
    review.mockImplementation(async () => {
      thread.mode = "readOnly";
      return true;
    });
    const result = await run(desk, j);
    expect(result.state).toBe("paused");
    expect(execute).not.toHaveBeenCalled();
  });
  it("blocks a different workspace on resume, releases rejected changes and keeps completed outputs", async () => {
    const { desk, review, create, project, generate, apply } = setup();
    review.mockResolvedValueOnce(false);
    const j = await run(desk, await desk.draft("A", office));
    expect(j.state).toBe("paused");
    expect(apply).toHaveBeenCalledWith("A", "test", false);
    const restart = create();
    await restart.load("A");
    project.localFolderPath = "C:\\another";
    await expect(restart.start("A", j.id)).rejects.toThrow("工作文件夹");
    project.localFolderPath = "C:\\test";
    const result = await run(restart, j);
    expect(result.state).toBe("complete");
    expect(generate).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledWith("A", "test", true);
  });
  it("uses an explicitly referenced conversation snapshot and never later replies", async () => {
    const { desk, thread, generate } = setup();
    const m = {
      id: "q",
      role: "user" as const,
      state: "complete" as const,
      createdAt: 1,
      content: "材料 71",
    };
    thread.messages.push(m, { ...m, id: "a", role: "assistant", content: "结论 81" });
    const j = await desk.draft("A", "根据上文整理会议内容", [], "t");
    thread.messages.push({ ...m, id: "unrelated", content: "不能带入 82" });
    const r = await run(desk, j);
    expect(r.state).toBe("complete");
    const data = generate.mock.calls[0][1][0].content;
    expect(data).toContain("结论 81");
    expect(data).not.toContain("不能带入 82");
    const next = await desk.draft("A", "根据上文整理会议内容", [], "t");
    thread.contextStart = thread.messages.length;
    expect((await run(desk, next)).state).toBe("paused");
    expect(generate).toHaveBeenCalledTimes(1);
  });
  it("does not send command or file content to the model in a local-only plan", async () => {
    const { desk, generate } = setup();
    const result = await run(desk, await desk.draft("A", "仅本地，先读取 a.md，再运行测试"));
    expect(result.state).toBe("complete");
    expect(generate).not.toHaveBeenCalled();
  });
});
