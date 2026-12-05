import { describe, expect, it, vi } from "vitest";
import type { IlluminateAPI } from "../../shared/ipc";
import { demoProject, demoTemplate } from "../../shared/reaction/demo";
import { inspectBoundContext, resolveOpenWorkspaceTarget } from "./context";
import type { ResearchToolCall } from "./types";

const project = { id: "p", name: "项目P" };
const assets = [
  { id: "data-a", namespace: "analysis", title: "测量表", updatedAt: 1 },
  { id: "spectrum-a", namespace: "spectroscopy", title: "IR", updatedAt: 1 },
  { id: "note-a", namespace: "notes", title: "笔记", updatedAt: 1 },
];
const call = (args: Record<string, unknown>): ResearchToolCall => ({
  action: "tool",
  tool: "open_workspace",
  arguments: args,
});

it("reads the selected reaction project with simulation and measured data labelled", async () => {
  const reaction = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
  const get = vi.fn(async () => reaction);
  const api = { reaction: { get } } as unknown as IlluminateAPI;
  const context = await inspectBoundContext({
    id: "conversation", projectID: project.id, title: "新对话", createdAt: 1, updatedAt: 1,
    draft: "", mode: "readOnly", messages: [],
    context: { kind: "reaction", sourceID: reaction.id, title: reaction.name },
  }, [{ ...project, createdAt: 1, updatedAt: 1, paperFolderIDs: [] }], [], api, new AbortController().signal);
  expect(get).toHaveBeenCalledExactlyOnceWith(reaction.id);
  expect(context).toContain('"demoProject": true');
  expect(context).toContain('"executionMode": "simulation"');
  expect(context).toContain('"yieldPct"');
  expect(context).not.toContain('"conversionPct"');
  expect(context).not.toContain('"rawOutput"');
});

describe("research workspace navigation targets", () => {
  it("infers a module's real namespace when the model only provides workspace and id", () => {
    expect(
      resolveOpenWorkspaceTarget(
        call({ workspace: "analysis", id: "data-a" }),
        project,
        assets,
        [],
      ),
    ).toEqual({
      workspace: "analysis",
      id: "data-a",
      namespace: "analysis",
      context: {
        kind: "data",
        sourceID: "data-a",
        title: "测量表",
        namespace: "analysis",
      },
    });
  });
  it("rejects a valid resource routed to the wrong module and nonexistent targets", () => {
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({
          workspace: "analysis",
          namespace: "spectroscopy",
          id: "spectrum-a",
        }),
        project,
        assets,
        [],
      ),
    ).toThrow("不匹配");
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "analysis", id: "missing" }),
        project,
        assets,
        [],
      ),
    ).toThrow("没有此资源");
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "analysis", id: 17 }),
        project,
        assets,
        [],
      ),
    ).toThrow();
  });
  it("resolves notes within the project page and prevents unsupported knowledge-node selection", () => {
    expect(
      resolveOpenWorkspaceTarget(
        call({ workspace: "projects", id: "note-a" }),
        project,
        assets,
        [],
      ).namespace,
    ).toBe("notes");
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "concepts", id: "data-a" }),
        project,
        assets,
        [],
      ),
    ).toThrow("请指定本项目实际保存的引用网络标识");
  });
  it("validates real library paper IDs without dispatching a project-file event", () => {
    const target = resolveOpenWorkspaceTarget(
      call({ workspace: "library", id: "paper-a" }),
      project,
      [],
      [{ id: "paper-a", title: "论文A" }],
    );
    expect(target.namespace).toBeUndefined();
    expect(target.context).toEqual({
      kind: "paper",
      sourceID: "paper-a",
      title: "论文A",
    });
    expect(() =>
      resolveOpenWorkspaceTarget(
        call({ workspace: "library", id: "missing" }),
        project,
        [],
        [],
      ),
    ).toThrow("没有此论文");
  });
});
