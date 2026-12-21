import {agentKernel} from "../../core/agents/runtime/kernel";
import { describe, expect, it, vi } from "vitest";
import { agentKinds } from "../../shared/reaction/agents";
import { demoProject, demoTemplate } from "../../shared/reaction/demo";
import { conditionKey } from "../../shared/reaction/space";
import { restoreConversationRecords } from "./conversationRecords";
import { planProjectRound } from "./reactionPlanning";
import { closeResearchSkillRun, createResearchSkillRun, parseResearchSkill, type ResearchSkillRun } from "./researchSkill";
import { runResearchSkill } from "./runResearchSkill";
import type { AIGenerateMessage } from "../../shared/ipc";
import type { ResearchConversation } from "./types";

const reply = (summary: string, evidenceIds: string[] = [], candidateKeys: string[] = []) =>
  JSON.stringify({ summary, basis: "依据与方法摘要", evidenceIds, candidateKeys, limitations: [] });

describe("the conversation research skill", () => {
  it("recognizes /research with a topic and leaves other messages alone", () => {
    expect(parseResearchSkill("/research 比较产率\n只读已有数据")?.topic)
      .toBe("比较产率\n只读已有数据");
    expect(parseResearchSkill("/research ")).toEqual({ topic: "" });
    expect(parseResearchSkill("/researcher example")).toBeUndefined();
    expect(parseResearchSkill("解释 /research 是什么")).toBeUndefined();
  });

  it("calls all six roles and passes real completed tool receipts to the coordinator", async () => {
    const published: ResearchSkillRun[] = [];
    const readTool = vi.fn(async () => "真实检索记录：测试文献 A");
    const invoked: string[] = [];
    const generate = vi.fn(async (system: string, messages: AIGenerateMessage[]) => {
      const kind = agentKinds.find((item) => system.includes("(" + item + ")"));
      expect(kind).toBeDefined();
      invoked.push(kind!);
      if (kind === "literature" && messages.length === 1)
        return JSON.stringify({ action: "tool", tool: "search_literature", arguments: { query: "测试主题" } });
      if (kind === "coordinator") {
        expect(messages[0].content).toContain("真实检索记录：测试文献 A");
        return reply("综合调研结果", ["literature-1"]);
      }
      return reply(kind === "literature" ? "文献摘要" : kind!, kind === "literature" ? ["literature-1"] : []);
    });
    const result = await runResearchSkill({
      projectID:"journal-research",run: createResearchSkillRun("测试主题", 1), source: "当前对话", history: [],
      language: "zh", ai: { generate }, signal: new AbortController().signal,
      readTool, publish: async (run) => { published.push(run); },
    });
    expect(result.answer).toBe("综合调研结果");
    const trace=agentKernel.list("journal-research")[0];
    expect(trace.state).toMatchObject({status:"complete",path:"research",stages:6,requests:7,actions:1});
    expect(JSON.stringify(trace)).not.toContain("真实检索记录");
    expect(result.run.state).toBe("complete");
    expect(result.run.stages.map((stage) => stage.kind)).toEqual(agentKinds);
    expect(invoked).toEqual(["literature", ...agentKinds]);
    expect(published.some((run) => run.stages[0].tools[0]?.state === "running")).toBe(true);
    expect(result.run.stages[0].tools[0]).toMatchObject({ state: "complete", result: "真实检索记录：测试文献 A" });
    expect(readTool).toHaveBeenCalledExactlyOnceWith({
      action: "tool", tool: "search_literature", arguments: { query: "测试主题" },
    });
  });

  it("disallows a write tool and a recommendation outside the project candidates", async () => {
    const readTool = vi.fn(async () => "unexpected");
    const generate = async (system: string) =>
      system.includes("(literature)") ? '{"action":"tool","tool":"create_project","arguments":{}}'
        : system.includes("(design)") ? reply("不在候选中", [], ["unknown-candidate"]) : reply("可用研究结果");
    const result = await runResearchSkill({
      run: createResearchSkillRun("项目研究", 1), source: "已读取当前资料", history: [], language: "zh",
      ai: { generate }, signal: new AbortController().signal, readTool, publish: async () => {},
    });
    expect(readTool).not.toHaveBeenCalled();
    expect(result.run.state).toBe("partial");
    expect(result.run.stages.find((stage) => stage.kind === "literature")?.issue).toContain("范围以外");
    expect(result.run.stages.find((stage) => stage.kind === "design")?.issue).toContain("候选空间以外");
  });

  it("uses the existing read-only reaction ranking and marks sparse data as exploration", async () => {
    const project = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
    project.screenings = [];
    const snapshot = JSON.stringify(project);
    const generate = async (system: string, messages: AIGenerateMessage[]) => {
      if (system.includes("(optimization)") && messages.length === 1)
        return JSON.stringify({
          action: "tool", tool: "rank_reaction",
          arguments: { count: 2, objectives: [{ metric: "yieldPct", direction: "maximize", weight: 1 }] },
        });
      if (system.includes("(optimization)")) {
        expect(messages.at(-1)?.content).toContain('"strategy": "initial-exploration"');
        return reply("已运行初始探索", ["optimization-1"]);
      }
      return reply("可用研究结果");
    };
    const result = await runResearchSkill({
      run: createResearchSkillRun("给出下一轮候选", 1, { kind: "reaction", sourceID: project.id, title: project.name }),
      source: "示例反应项目", reaction: project, history: [], language: "zh", ai: { generate },
      signal: new AbortController().signal, readTool: async () => { throw new Error("unexpected"); }, publish: async () => {},
    });
    expect(result.run.state).toBe("complete");
    expect(result.run.stages.find((stage) => stage.kind === "optimization")?.tools[0]?.result).toContain('"trainingConditions": 0');
    expect(result.answer).toContain("当前化学空间的临时筛选");
    expect(result.answer).not.toContain("| 45 | 45 |");
    expect(JSON.stringify(project)).toBe(snapshot);
  });

  it("returns an initial draft for the user's listed components when literature search fails", async () => {
    const topic = "研究 5-HMF 的选择性氧化，候选催化组分涉及：\n- 铜盐\n- MeObpy\n- ABNO\n- DMAP\n- 乙腈\n- 空气";
    const readTool = vi.fn(async () => { throw new Error("检索频率过高"); });
    const generate = async (system: string, messages: AIGenerateMessage[]) => {
      if (system.includes("(literature)") && messages.length === 1) {
        return JSON.stringify({ action: "tool", tool: "search_literature", arguments: { query: "5-HMF" } });
      }
      if (system.includes("(design)")) {
        expect(system).toContain("提交一组完整基线");
      }
      return reply("未取得可核验文献。");
    };
    const result = await runResearchSkill({
      run: createResearchSkillRun(topic, 1), source: "当前对话", history: [], language: "zh",
      ai: { generate }, signal: new AbortController().signal, readTool, publish: async () => {},
    });
    expect(readTool).toHaveBeenCalledOnce();
    expect(result.run.stages[0].tools[0]).toMatchObject({ state: "failed", result: "检索频率过高" });
    expect(result.answer.startsWith("### 首轮初探方案（待审核）")).toBe(true);
    expect(result.run.reactionProposal).toContain("目标产物待确认");
    expect(result.answer).toContain("| 基线组分 | 铜盐、MeObpy、ABNO、DMAP、乙腈、空气 | 用户给定 |");
    expect(result.answer).toContain("无铜对照");
    expect(result.answer).toContain("无 ABNO 对照");
    expect(result.answer).toContain("条件和结果回填到反应项目");
  });

  it("keeps a structured design hypothesis and requires a user-stated target", async () => {
    const generate = async (system: string) => system.includes("(design)") ? JSON.stringify({
      summary: "提出起始条件", basis: "待核实",
      explorationDraft: {
        target: "DFF",
        conditions: [{ factor: "温度", setting: "使用用户允许区间的中点", basis: "hypothesis" }],
        controls: ["加入独立空白"], measurements: ["记录各产物产率"], next: "根据测定结果安排下一轮。",
      },
    }) : reply("已整理候选。");
    const result = await runResearchSkill({
      run: createResearchSkillRun("研究 5-HMF 氧化，考虑 DFF 和 FFCA 两种产物", 1),
      source: "当前对话", language: "zh", ai: { generate },
      history: [{ role: "assistant", content: "目标产物：DFF" }], signal: new AbortController().signal,
      readTool: async () => "", publish: async () => {},
    });
    expect(result.answer).toContain("使用用户允许区间的中点 | 待审核假设");
    expect(result.answer).toContain("目标产物待确认");
  });

  it("uses completed manual measurements to rank a subsequent round from the current factor space", () => {
    const project = demoProject(demoTemplate, "2026-12-04T01:00:00.000Z");
    const fixture = project.batches[0];
    const levels = [20, 25, 30, 35, 40, 45, 50, 55, 60];
    project.isDemo = false;
    project.screenings = [];
    project.space.factors = [{ key: "temperatureC", label: "温度（°C）", kind: "numeric", levels }];
    project.space.rules = [];
    const conditions = levels.slice(0, 6).map((temperatureC) => {
      const values = { temperatureC };
      return { ...fixture.conditions[0], id: crypto.randomUUID(), key: conditionKey(values), values };
    });
    project.batches = [{
      ...fixture, request: { ...fixture.request, mode: "manual" }, conditions,
      records: conditions.map(({ id: conditionId }) => ({ ...fixture.records[0], conditionId })),
    }];
    const measurement = project.results[0];
    project.results = conditions.map(({ id: conditionId }, index) => ({
      ...measurement, id: crypto.randomUUID(), input: { ...measurement.input, conditionId },
      yieldPct: [10, 38, 52, 69, 61, 44][index], flags: [],
    }));
    const snapshot = JSON.stringify(project);
    const round = planProjectRound(project, "根据新增实测产率推荐下一轮");
    expect(round).toMatchObject({ source: "chemical-space", strategy: "matern-ei", trainingConditions: 6 });
    expect(round.recommendations).toHaveLength(3);
    expect(round.recommendations.every((item) => Number.isFinite(item.expectedImprovement))).toBe(true);
    expect(round.recommendations.every((item) => !conditions.some(({ key }) => key === item.key))).toBe(true);
    expect(JSON.stringify(project)).toBe(snapshot);
    project.reaction.product = "DFF";
    expect(planProjectRound(project, "根据新增实测产率推荐下一轮"))
      .toMatchObject({ strategy: "initial-exploration", trainingConditions: 0 });
  });

  it("stops promptly and restores interrupted stages with remaining roles unstarted", async () => {
    let run = createResearchSkillRun("取消调研", 1);
    const controller = new AbortController();
    const generate = vi.fn(() => new Promise<string>(() => {}));
    const work = runResearchSkill({
      run, source: "", history: [], language: "zh", ai: { generate }, signal: controller.signal,
      readTool: async () => "", publish: async (next) => { run = next; },
    });
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    const interrupted = expect(work).rejects.toThrow();
    controller.abort();
    await interrupted;
    const stopped = closeResearchSkillRun(run, "interrupted", "已停止", 10);
    expect(stopped.stages.map((stage) => stage.state)).toEqual(["interrupted", ...Array(5).fill("skipped")]);
    const dialog: ResearchConversation = {
      id: "dialog", projectID: "scope", title: "Research", createdAt: 1, updatedAt: 1,
      draft: "", mode: "readOnly",
      messages: [{ id: "run", role: "assistant", content: "", state: "running", createdAt: 1, researchRun: run }],
    };
    const reopened = restoreConversationRecords([dialog], [], new Map()).recovered[0].messages[0];
    expect(reopened.state).toBe("interrupted");
    expect(reopened.researchRun?.stages.map((stage) => stage.state)).toEqual(stopped.stages.map((stage) => stage.state));
  });
});
