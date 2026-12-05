import { agentKinds, type AgentKind } from "../../shared/reaction/agents";
import type { ConversationContext, ResearchToolActivity } from "./types";
import type { ExploratoryDraft } from "./reactionPlanning";

export const researchSkill = {
  command: "/research",
  title: "六智能体调研",
} as const;

export const researchAgents: Record<AgentKind, { title: string; description: string }> = {
  literature: { title: "文献智能体", description: "查找资料与来源，区分原文、摘要和未核实信息。" },
  chemistry: { title: "化学智能体", description: "核对研究条件、已知机理和证据边界。" },
  design: { title: "实验设计智能体", description: "组织可检验假设与候选条件，列出前置约束。" },
  results: { title: "结果分析智能体", description: "分析实测数据、异常和统计局限。" },
  optimization: { title: "优化智能体", description: "评估变量与目标，并比较下一轮候选。" },
  coordinator: { title: "协调智能体", description: "汇合实际结果、核对不确定性并生成对话报告。" },
};

export type ResearchRunState = "running" | "complete" | "partial" | "failed" | "interrupted";
export type ResearchStepState = "queued" | "running" | "complete" | "failed" | "interrupted" | "skipped";

export interface ResearchSkillResult {
  summary: string;
  basis: string;
  evidenceIds: string[];
  limitations: string[];
  candidateKeys: string[];
  explorationDraft?: ExploratoryDraft;
}

export interface ResearchSkillTool extends ResearchToolActivity {
  startedAt: number;
  finishedAt?: number;
}

export interface ResearchStep {
  kind: AgentKind;
  state: ResearchStepState;
  status?: string;
  issue?: string;
  startedAt?: number;
  finishedAt?: number;
  result?: ResearchSkillResult;
  tools: ResearchSkillTool[];
}

export interface ResearchSkillRun {
  skill: typeof researchSkill.command;
  topic: string;
  state: ResearchRunState;
  source?: Pick<ConversationContext, "kind" | "sourceID" | "title">;
  startedAt: number;
  finishedAt?: number;
  stages: ResearchStep[];
  reactionProposal?: string;
}

export const researchRunLabels: Record<ResearchRunState, string> = {
  running: "运行中", complete: "已完成", partial: "部分完成", failed: "失败", interrupted: "已停止",
};

export const researchStepLabels: Record<ResearchStepState, string> = {
  queued: "等待", running: "运行中", complete: "完成", failed: "失败", interrupted: "已停止", skipped: "未运行",
};

export function parseResearchSkill(message: string): { topic: string } | undefined {
  const match = message.trim().match(/^\/research(?:\s+([\s\S]+))?$/i);
  return match ? { topic: match[1]?.trim() ?? "" } : undefined;
}

export function createResearchSkillRun(topic: string, startedAt: number, source?: ConversationContext): ResearchSkillRun {
  return {
    skill: researchSkill.command, topic, startedAt, state: "running",
    source: source && { kind: source.kind, sourceID: source.sourceID, title: source.title },
    stages: agentKinds.map((kind) => ({ kind, state: "queued", tools: [] })),
  };
}

export function closeResearchSkillRun(
  run: ResearchSkillRun,
  state: "interrupted" | "failed",
  issue: string,
  finishedAt: number,
): ResearchSkillRun {
  return {
    ...run, state, finishedAt,
    stages: run.stages.map((stage) => {
      if (stage.state === "queued") return { ...stage, state: "skipped", finishedAt };
      if (stage.state !== "running") return stage;
      return {
        ...stage, state, issue, status: undefined, finishedAt,
        tools: stage.tools.map((tool) => tool.state === "running"
          ? { ...tool, state, result: issue, finishedAt }
          : tool),
      };
    }),
  };
}
