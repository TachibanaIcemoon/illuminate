import { describe, expect, it, vi } from "vitest";
import { demoProject, demoTemplate } from "../../shared/reaction/demo";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import * as moleculeStorage from "../molecule/projectStore";
import { parseMoleculeText } from "../molecule/parsers";
import {
  checkSkillToolAccess, conversationSkills, findConversationSkill, isLocalSkillInvocation,
  parseConversationSkill, searchConversationSkills, skillDraft, skillSourceMatches,
} from "./conversationSkills";
import { researchToolSpecification, resolveOpenWorkspaceTarget } from "./context";
import { executeSkillAnalysisTool } from "./skillAnalysisTools";
import type { ResearchConversation, ResearchToolCall } from "./types";

const call = (tool: string, args: Record<string, unknown>): ResearchToolCall => ({ action: "tool", tool, arguments: args });

describe("conversation skills", () => {
  it("exposes every workbench and parses its canonical and alias commands", () => {
    expect(conversationSkills.map((skill) => skill.workspace).filter(Boolean)).toEqual([
      "research-runs", "projects", "library", "concepts", "analysis", "spectroscopy",
      "molecules", "drawing", "modeling", "wavefunction", "reaction",
    ]);
    for (const skill of conversationSkills) {
      const invocation = parseConversationSkill(skill.command);
      expect(invocation?.skill.id).toBe(skill.id);
      expect(isLocalSkillInvocation(invocation!)).toBe(skill.id === "settings" || (!!skill.workspace && skill.id !== "research"));
    }
    expect(parseConversationSkill("/MODEL 核对模型")?.topic).toBe("核对模型");
    expect(parseConversationSkill("/wave")?.skill.id).toBe("wavefunction");
    expect(parseConversationSkill("/data-info")).toBeUndefined();
    expect(searchConversationSkills("网格").map((skill) => skill.id)).toContain("wavefunction");
  });

  it("preserves the user's question while selecting or switching skills", () => {
    const data = findConversationSkill("data")!;
    expect(skillDraft(data, "计算统计\n使用第二列")).toBe("/data 计算统计\n使用第二列");
    expect(skillDraft(data, "/re")).toBe("/data ");
    expect(skillDraft(data, "/model 导出摘要")).toBe("/data 导出摘要");
  });

  it("limits skill disclosure and actual tool targets to the selected area", () => {
    const skill = findConversationSkill("data")!;
    expect(researchToolSpecification(skill.tools)).toContain("analyze_data");
    expect(researchToolSpecification(skill.tools)).not.toContain("analyze_spectrum");
    expect(() => checkSkillToolAccess(skill, call("drawing_tool", {}))).toThrow("操作范围");
    expect(() => checkSkillToolAccess(skill, call("inspect_asset", { namespace: "wavefunction" }))).toThrow("来源类型");
    expect(() => checkSkillToolAccess(skill, call("open_workspace", { workspace: "analysis" }))).not.toThrow();
    expect(() => checkSkillToolAccess(skill, call("open_workspace", { workspace: "reaction" }))).toThrow("工作区");
    expect(skillSourceMatches(skill, { kind: "paper", title: "论文", sourceID: "p" })).toBe(false);
  });

  it("opens a real reaction project with its typed source", () => {
    const resolve = (id: string) => resolveOpenWorkspaceTarget(
      call("open_workspace", { workspace: "reaction", id }), { id: "work", name: "项目" }, [], [],
      [{ id: "rx", name: "反应项目 A" }],
    );
    expect(resolve("rx")).toMatchObject({ workspace: "reaction", namespace: "reaction", context: { sourceID: "rx" } });
    expect(() => resolve("invented")).toThrow("找不到");
  });

  it("computes screening and optimization from the actual reaction workspace without saving either", async () => {
    const project = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
    const get = vi.fn(async () => project);
    const api = { get } as unknown as ReactionAPI;
    const conversation: ResearchConversation = {
      id: "chat", projectID: "product", title: "配置", createdAt: 1, updatedAt: 1, draft: "",
      mode: "readOnly", messages: [], context: { kind: "reaction", sourceID: project.id, title: project.name },
    };
    const signal = new AbortController().signal;
    const snapshot = JSON.stringify(project);
    const screened = await executeSkillAnalysisTool(call("screen_reaction_conditions", { design: "cartesian" }), conversation, api, signal);
    const ranked = await executeSkillAnalysisTool(call("rank_reaction_conditions", {
      count: 1, objectives: [{ metric: "yieldPct", direction: "maximize", weight: 1 }],
    }), conversation, api, signal);
    expect(JSON.parse(screened).generated).toBeGreaterThan(0);
    expect(JSON.parse(ranked).strategy).toBe("initial-exploration");
    expect(get).toHaveBeenNthCalledWith(1, project.id);
    expect(get).toHaveBeenNthCalledWith(2, project.id);
    expect(JSON.stringify(project)).toBe(snapshot);
  });

  it("computes a saved molecule distance and rejects the same id from another project", async () => {
    const store = new moleculeStorage.InMemoryMoleculeProjectStore();
    const text = "2\nfirst frame\nH 0 0 0\nH 1.5 0 0\n";
    await store.putProject({
      id: "molecule-skill", title: "Two atoms", filename: "fixture.xyz", createdAt: 1,
      source: new Blob([text]), dataset: parseMoleculeText(text, "xyz"), workspaceProjectID: "work",
    });
    const mock = vi.spyOn(moleculeStorage, "defaultMoleculeProjectStore").mockReturnValue(store);
    try {
      const record: ResearchConversation = {
        id: "chat", projectID: "work", title: "结构", createdAt: 1, updatedAt: 1, draft: "", mode: "readOnly", messages: [],
        context: { kind: "molecule", sourceID: "molecule-skill", title: "Two atoms" },
      };
      const signal = new AbortController().signal;
      const request = call("analyze_molecule", { mode: "cv", kind: "distance", atoms: [1, 2] });
      const result = await executeSkillAnalysisTool(request, record, undefined, signal);
      expect(JSON.parse(result).series.points[0].value).toBeCloseTo(1.5);
      await expect(executeSkillAnalysisTool(request, { ...record, projectID: "other" }, undefined, signal))
        .rejects.toThrow("不属于当前项目");
    } finally {
      mock.mockRestore();
    }
  });
});
