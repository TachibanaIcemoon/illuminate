import {shareText} from "./shareText";
import { studyMarkdown, type StudyRecord } from "./studyRoute";
import type { ScientificOutput } from "./chatFiles";
import { APP_NAME } from "../../shared/brand";
import type { HplcCurveCommentary, HplcCurveSpec } from "../../shared/hplc/curve-assistant";
import type { ResearchPaperSearchResult } from "../../shared/ipc";
import { researchAgents, researchStepLabels, type ResearchSkillRun } from "./researchSkill";
import type { ConversationSkillID } from "./conversationSkills";
import type { WorkspaceID } from "../components/libraryState";

export type ConversationContextKind =
  | "calculator"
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
  | "hplc"
  | "terminal"
  | "folder"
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
  /** Snapshot of this tool's returned text. Kept out of Markdown and prompt history. */
  archive?: Blob;
  originalLength?: number;
  state: ResearchMessageState;
}

export interface ResearchHplcBatchResult {
  batchID: string;
  batchName: string;
  sampleCount: number;
  quantifiedCount: number;
  anomalyCount: number;
  spec?: HplcCurveSpec;
  commentary?: HplcCurveCommentary;
}

export interface ResearchMessage {
  /** Saved artifacts stay in their original project when a chat moves. */
  sourceProjectID?: string;
  /** Marks inherited snapshots. A branch becomes an independent track on the first new result. */
  copiedFrom?: string;
  contextExcluded?: boolean;
  contextStats?: import("../../core/agents/runtime/context").ContextStats;
  /** Stable local links only. Source text stays in the original record. */
  continuity?: {threadID:string; through:string; start:string};
  id: string;
  role: "user" | "assistant";
  content: string;
  jobID?:string;
  attached?:boolean;
  usageModel?:string;
  usage?:import("../../shared/ipc").TokenUsage;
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
  hplcBatchResult?: ResearchHplcBatchResult;
  /** An import has no effect on experimental results until this preview is confirmed. */
  batchPreview?:{sourceID:string;batchID:string};
  studyQuery?:import("./studyInsights").StudyReply;
  reading?:import("../reading/intent").ReadingLink;
  study?: StudyRecord;
  outputs?: ScientificOutput[];
  researchRun?: ResearchSkillRun;
  skillID?: ConversationSkillID;
}

export interface ResearchConversation {
  id: string;
  projectID: string;
  title: string;
  customTitle?: boolean;
  createdAt: number;
  updatedAt: number;
  draft: string;
  mode: ResearchAgentMode;
  messages: ResearchMessage[];
  context?: ConversationContext;
  originContexts?: ConversationContext[];
  contextStart?: number;
  parentThread?: string;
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
    calculator: "图形计算器",
    project: "项目",
    knowledge: "知识网络",
    spectrum: "谱图分析",
    drawing: "结构绘制",
    modeling: "三维建模",
    wavefunction: "波函数分析",
    reaction: "反应研究",
    hplc: "HPLC 批次",
    terminal: "终端",
    folder: "文献文件夹",
    file: "项目文件",
  })[kind];

export function workspaceForContext(context: ConversationContext): WorkspaceID {
  return ({
    paper: "library", molecule: "molecules", data: "analysis", project: "projects",
    calculator: "calculator",
    knowledge: "concepts", spectrum: "spectroscopy", drawing: "drawing", modeling: "modeling",
    wavefunction: "wavefunction", reaction: "reaction", hplc: "hplc", terminal: "terminal",
    folder: "library", file: "projects",
  } as const)[context.kind];
}

export function conversationMarkdown(
  conversation: ResearchConversation,
): string {
  const moved=conversation.messages.some(m=>m.sourceProjectID&&m.sourceProjectID!==conversation.projectID);
  const lines = [
    moved?"# 项目对话 · 仅含当前项目消息":`# ${conversation.title}`,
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
    if(message.sourceProjectID && message.sourceProjectID!==conversation.projectID)continue;
    lines.push(
      `## ${message.role === "user" ? "你" : APP_NAME}`,
      "",
      message.study ? studyMarkdown(message.study, message.content) : message.content,
      "",
    );
    for (const output of message.outputs ?? []) lines.push(
      "### "+output.title+" · "+output.caption, "", output.summary, "");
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
    if (message.hplcBatchResult) {
      const hplc = message.hplcBatchResult;
      lines.push(
        `### HPLC 批次结果 · ${hplc.batchName}`,
        "",
        `- 样品数：${hplc.sampleCount}，已定量：${hplc.quantifiedCount}，异常提示：${hplc.anomalyCount}`,
        ...(hplc.commentary ? [`- 曲线结论：${hplc.commentary.headline}`, ...hplc.commentary.findings.map((finding) => `  - ${finding}`)] : []),
        "",
      );
    }
    if (message.reasoning) lines.push("### 模型返回的思考摘要", "", message.reasoning, "");
    if (message.issue) lines.push(`> ${message.issue}`, "");
    lines.push("---", "");
  }
  return shareText(lines.join("\n"));
}
