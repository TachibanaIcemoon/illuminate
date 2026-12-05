import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper, ResearchReport } from "../../shared/models";
import type { WorkspaceProject } from "../projects/types";
import { createResearchToolRunner } from "./researchToolRunner";
import { migrateLegacyConversations, restoreConversationRecords } from "./conversationRecords";
import type { ResearchConversation, ResearchToolCall } from "./types";

const storage = vi.hoisted(() => ({
  listDocuments: vi.fn(async () => []),
  listProjectAssets: vi.fn(async () => [{ id: "data", namespace: "analysis", title: "数据", updatedAt: 1 }]),
  saveDocument: vi.fn(async () => undefined),
}));
const extended = vi.hoisted(() => vi.fn(async () => "extended receipt"));
vi.mock("../workbench/persistence", () => storage);
vi.mock("./workspaceAutomation", () => ({ executeExtendedResearchTool: extended }));

const conversation = (id: string, state: "complete" | "running" = "complete"): ResearchConversation => ({
  id, projectID: "bound", title: id, createdAt: 1, updatedAt: 1, draft: "", mode: "workspace",
  messages: [{ id: `${id}-message`, role: "assistant", content: id, createdAt: 1, state,
    tools: [{ id: `${id}-tool`, tool: "read", title: "读取", arguments: "{}", result: "", state }] }],
});
const project: WorkspaceProject = { id: "bound", name: "原项目", createdAt: 1, updatedAt: 1, paperFolderIDs: [] };
const call = (tool: string, args: Record<string, unknown> = {}): ResearchToolCall => ({ action: "tool", tool, arguments: args });
function environment() {
  let projects = [project], current = conversation("origin");
  const controller = new AbortController();
  const create = vi.fn(async () => project), onNavigate = vi.fn(), persist = vi.fn(async (_record: ResearchConversation) => undefined);
  const options: Parameters<typeof createResearchToolRunner>[0] = {
    conversation: current, question: "解释当前数据", currentOptions: { projects: { projects, create }, papers: [], onNavigate },
    getCurrentProjects: () => projects, getConversation: () => current,
    persist, api: {} as IlluminateAPI, signal: controller.signal, sessionID: "fixed-message", citations: [],
  };
  return { options, controller, create, onNavigate, persist,
    setProjects: (value: WorkspaceProject[]) => { projects = value; },
    setConversation: (value: ResearchConversation) => { current = value; } };
}
beforeEach(() => vi.clearAllMocks());

describe("research lifecycle extraction boundaries", () => {
  it("checks project availability again after source handoff is persisted", async () => {
    const env = environment();
    env.persist.mockImplementation(async () => { env.setProjects([{ ...project, archivedAt: 2 }]); });
    await expect(createResearchToolRunner(env.options)(call("open_workspace", { workspace: "analysis", id: "data" })))
      .rejects.toThrow("绑定项目已归档");
    expect(env.persist.mock.calls[0][0]).toMatchObject({ id: "origin", projectID: "bound", context: { sourceID: "data" } });
    expect(env.onNavigate).not.toHaveBeenCalled();
  });

  it("retains explicit-write gates and the originating message while reading updated bound context", async () => {
    const env = environment(), run = createResearchToolRunner(env.options);
    await expect(run(call("create_project", { name: "Unrequested" }))).rejects.toThrow("明确的创建请求");
    await expect(run(call("save_note", { title: "Unrequested", markdown: "text" }))).rejects.toThrow("明确的保存请求");
    expect(env.create).not.toHaveBeenCalled();
    expect(storage.saveDocument).not.toHaveBeenCalled();
    env.setConversation({ ...conversation("origin"), context: { kind: "drawing", sourceID: "new-bound-drawing", title: "结构" } });
    await run(call("reactio_draw", { smiles: "CCO" }));
    expect(extended.mock.calls[0]).toMatchObject([expect.anything(), { projectID: "bound", sessionID: "fixed-message", context: { sourceID: "new-bound-drawing" } }]);
    env.controller.abort();
    await expect(run(call("reactio_draw"))).rejects.toThrow();
    expect(extended).toHaveBeenCalledTimes(1);
  });

  it("preserves pending and active records while recovering only inactive interrupted replies", () => {
    const pending = conversation("pending"), active = conversation("active", "running"), inactive = conversation("inactive", "running");
    const stored = [{ ...pending, updatedAt: 9, draft: "older disk content" }, conversation("active"), inactive];
    const before = structuredClone(stored);
    const { next, recovered } = restoreConversationRecords(stored, [pending, active], new Map([["pending", 1]]), "active");
    expect(next.get("pending")).toBe(pending);
    expect(next.get("active")).toBe(active);
    expect(next.get("active")?.messages[0].state).toBe("running");
    expect(recovered.map((record) => record.id)).toEqual(["inactive"]);
    expect(next.get("inactive")?.messages[0]).toMatchObject({ state: "interrupted", tools: [{ state: "interrupted" }] });
    expect(stored).toEqual(before);
  });

  it("migrates sequentially without reviving existing history and honors stop after a pending save", async () => {
    const reports: ResearchReport[] = [{ id: "archived", topic: "保留归档", markdown: "old", date: 1 }, { id: "new", topic: "新报告", markdown: "new", date: 2 }];
    const papers = [{ id: "paper", messages: [{ id: "chat", role: "user", content: "question" }] }] as Paper[];
    const existing = new Set(["report-archived"]), saved: ResearchConversation[] = [];
    let stopped = false, papersRead = false, release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const migration = migrateLegacyConversations({
      reports: () => reports, papers: () => { papersRead = true; return papers; },
      hasConversation: (id) => existing.has(id), stopped: () => stopped,
      persist: async (record) => { saved.push(record); await waiting; existing.add(record.id); },
    });
    expect(saved.map((record) => record.id)).toEqual(["report-new"]);
    expect(papersRead).toBe(false);
    stopped = true;
    release();
    await migration;
    expect(saved.map((record) => record.id)).toEqual(["report-new"]);
    expect(papersRead).toBe(true);
    expect(saved[0]).toMatchObject({ projectID: "default-workspace", mode: "readOnly", createdAt: 978_307_202_000 });
  });
});
