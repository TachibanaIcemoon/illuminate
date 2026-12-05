import type { Paper, ResearchReport } from "../../shared/models";
import { DEFAULT_PROJECT_ID } from "../projects/types";
import type { ResearchConversation } from "./types";
import { closeResearchSkillRun } from "./researchSkill";

const swiftDateMS = (timestamp: number) => timestamp * 1000 + 978_307_200_000;

/** Validate stored records, keep in-flight local work, and recover interrupted replies. */
export function restoreConversationRecords(
  stored: readonly ResearchConversation[],
  localRecords: readonly ResearchConversation[],
  pending: ReadonlyMap<string, number>,
  activeConversationID?: string,
) {
  if (
    stored.some(
      (record) =>
        !record.id ||
        !record.projectID ||
        typeof record.title !== "string" ||
        !Number.isFinite(record.createdAt) ||
        !Number.isFinite(record.updatedAt) ||
        !Array.isArray(record.messages) ||
        typeof record.draft !== "string" ||
        !["readOnly", "workspace"].includes(record.mode) ||
        record.messages.some(
          (message) =>
            !message.id ||
            !["user", "assistant"].includes(message.role) ||
            typeof message.content !== "string" ||
            (message.reasoning !== undefined && typeof message.reasoning !== "string") ||
            !Number.isFinite(message.createdAt) ||
            !["complete", "running", "failed", "interrupted"].includes(
              message.state,
            ),
        ),
    )
  )
    throw new Error("对话记录格式不完整，已停止自动改写。原资料仍然保留。");
  const next = new Map<string, ResearchConversation>();
  for (const record of stored)
    if (
      !next.has(record.id) ||
      next.get(record.id)!.updatedAt < record.updatedAt
    )
      next.set(record.id, record);
  for (const record of localRecords)
    if (
      pending.has(record.id) ||
      activeConversationID === record.id
    )
      next.set(record.id, record);
  const recovered: ResearchConversation[] = [];
  const recoveredAt = Date.now();
  for (const [id, record] of next) {
    if (activeConversationID === id) continue;
    if (record.messages.some((message) => message.state === "running")) {
      const saved = {
        ...record,
        messages: record.messages.map((message) =>
          message.state === "running"
            ? {
                ...message,
                state: "interrupted" as const,
                issue: "上次回复已中断，可以继续提问。",
                researchRun: message.researchRun && closeResearchSkillRun(
                  message.researchRun, "interrupted", "应用关闭前本阶段仍在运行。", recoveredAt,
                ),
                tools: message.tools?.map((tool) =>
                  tool.state === "running"
                    ? { ...tool, state: "interrupted" as const }
                    : tool,
                ),
              }
            : message,
        ),
      };
      next.set(id, saved);
      recovered.push(saved);
    }
  }
  return { next, recovered };
}

/** Stable legacy IDs keep repeated migration from resurrecting archived history. */
export async function migrateLegacyConversations({
  reports,
  papers,
  stopped,
  hasConversation,
  persist,
}: {
  reports(): readonly ResearchReport[];
  papers(): readonly Paper[];
  stopped(): boolean;
  hasConversation(id: string): boolean;
  persist(record: ResearchConversation): Promise<void>;
}): Promise<void> {
  for (const report of reports()) {
    if (stopped()) return;
    const id = `report-${report.id}`;
    if (hasConversation(id)) continue;
    const date = swiftDateMS(report.date);
    const conversation: ResearchConversation = {
      id,
      projectID: DEFAULT_PROJECT_ID,
      title: report.topic,
      createdAt: date,
      updatedAt: date,
      draft: "",
      mode: "readOnly",
      importedReportID: report.id,
      messages: [
        {
          id: `${id}-question`,
          role: "user",
          content: report.topic,
          createdAt: date,
          state: "complete",
        },
        {
          id: `${id}-answer`,
          role: "assistant",
          content: report.markdown,
          createdAt: date,
          state: "complete",
        },
      ],
    };
    await persist(conversation);
  }
  for (const paper of papers()) {
    if (stopped()) return;
    if (!paper.messages.length) continue;
    const id = `paper-chat-${paper.id}`;
    if (hasConversation(id)) continue;
    const date = swiftDateMS(paper.addedAt);
    await persist({
      id,
      projectID: DEFAULT_PROJECT_ID,
      title: `论文 · ${paper.title.slice(0, 60)}`,
      createdAt: date,
      updatedAt: date,
      draft: "",
      mode: "readOnly",
      importedPaperID: paper.id,
      context: { kind: "paper", sourceID: paper.id, title: paper.title },
      messages: paper.messages
        .filter((message) => message.role !== "system")
        .map((message) => ({
          id: message.id,
          role: message.role as "user" | "assistant",
          content: message.content,
          state: "complete",
          createdAt: date,
        })),
    });
  }
}
