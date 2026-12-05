import { APP_NAME } from "../../shared/brand";
import type { ResearchPaperSearchResult } from "../../shared/ipc";
import { researchAgents, researchStepLabels, type ResearchSkillRun } from "./researchSkill";
import type { ConversationSkillID } from "./conversationSkills";
import type { WorkspaceID } from "../components/libraryState";

export type ConversationContextKind =
  | "paper"
  | "molecule"
  | "data"
  | "project"
  | "knowledge"
  | "spectrum"
  | "drawing"
  | "modeling"
  | "wavefunction"
  | "reaction"
  | "file";

export interface ConversationContext {
  kind: ConversationContextKind;
  sourceID: string;
  title: string;
  namespace?: string;
  summary?: string;
}

export type ResearchMessageState =
  | "complete"
  | "running"
  | "interrupted"
  | "failed";
export type ResearchAgentMode = "readOnly" | "workspace";

export interface ResearchToolActivity {
  id: string;
  tool: string;
  title: string;
  arguments: string;
  result: string;
  state: ResearchMessageState;
}

export interface ResearchMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  reasoning?: string;
  createdAt: number;
  state: ResearchMessageState;
  model?: string;
  duration?: number;
  issue?: string;
  tools?: ResearchToolActivity[];
  citations?: ResearchPaperSearchResult[];
  drawing?: { id: string; title: string; namespace?: "reactio-draw" };
  citationNetwork?: { id: string; title: string };
  researchRun?: ResearchSkillRun;
  skillID?: ConversationSkillID;
}

export interface ResearchConversation {
  id: string;
  projectID: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  draft: string;
  mode: ResearchAgentMode;
  messages: ResearchMessage[];
  context?: ConversationContext;
  originContexts?: ConversationContext[];
  archivedAt?: number;
  importedReportID?: string;
  importedPaperID?: string;
}

export interface ResearchToolCall {
  action: "tool";
  tool: string;
  arguments: Record<string, unknown>;
}

export const contextKey = (context?: ConversationContext): string =>
  context ? `${context.kind}:${context.sourceID}` : "general";

export const contextKindTitle = (kind: ConversationContextKind): string =>
  ({
    paper: "论文",
    molecule: "结构分析",
    data: "数据分析",
    project: "项目",
    knowledge: "知识网络",
    spectrum: "谱图分析",
    drawing: "结构绘制",
    modeling: "三维建模",
    wavefunction: "波函数分析",
    reaction: "反应研究",
    file: "项目文件",
  })[kind];

export function workspaceForContext(context: ConversationContext): WorkspaceID {
  return ({
    paper: "library", molecule: "molecules", data: "analysis", project: "projects",
    knowledge: "concepts", spectrum: "spectroscopy", drawing: "drawing", modeling: "modeling",
    wavefunction: "wavefunction", reaction: "reaction", file: "projects",
  } as const)[context.kind];
}

export function conversationMarkdown(
  conversation: ResearchConversation,
): string {
  const lines = [
    `# ${conversation.title}`,
    "",
    `项目：${conversation.projectID}`,
    "",
  ];
  if (conversation.context)
    lines.push(
      `来源：${contextKindTitle(conversation.context.kind)} · ${conversation.context.title}`,
      "",
    );
  if (conversation.originContexts?.length)
    lines.push(
      `此前来源：${conversation.originContexts.map((context) => context.title).join(" → ")}`,
      "",
    );
  for (const message of conversation.messages) {
    lines.push(
      `## ${message.role === "user" ? "你" : APP_NAME}`,
      "",
      message.content,
      "",
    );
    for (const activity of message.tools ?? [])
      lines.push(
        `### ${activity.title}（${activity.state}）`,
        "",
        `参数：${activity.arguments}`,
        "",
        activity.result,
        "",
      );
    if (message.researchRun) {
      lines.push("### /research 运行记录", "");
      for (const stage of message.researchRun.stages) {
        lines.push(
          `#### ${researchAgents[stage.kind].title}（${researchStepLabels[stage.state]}）`, "",
          stage.result?.summary ?? stage.issue ?? "", "",
          ...(stage.result?.basis ? [`依据与方法：${stage.result.basis}`, ""] : []),
          ...(stage.result?.limitations.map((limitation) => "- " + limitation) ?? []),
          ...stage.tools.flatMap((tool) => ["", `**${tool.title} · ${tool.id}**`, "", tool.result]),
          "",
        );
      }
    }
    if (message.reasoning) lines.push("### 模型返回的思考摘要", "", message.reasoning, "");
    if (message.issue) lines.push(`> ${message.issue}`, "");
    lines.push("---", "");
  }
  return lines.join("\n");
}
