import type { AgentRequest } from "./agents.js";
import type { CreateProject, ReactionCommand, ReactionProject, ReactionProjectSummary } from "./project.js";

export const reactionChannels = {
  list: "reaction:list",
  get: "reaction:get",
  create: "reaction:create",
  apply: "reaction:apply",
  restore: "reaction:restore",
  agent: "reaction:agent",
  cancelAgent: "reaction:cancel-agent",
  export: "reaction:export",
} as const;

export type ExportFormat = "csv" | "xlsx" | "json" | "png";
export interface ReactionAPI {
  list(): Promise<{ projects: ReactionProjectSummary[]; unreadable: string[] }>;
  get(projectId: string): Promise<ReactionProject>;
  create(input: CreateProject): Promise<ReactionProject>;
  apply(projectId: string, revision: number, command: ReactionCommand): Promise<ReactionProject>;
  restore(text: string): Promise<ReactionProject>;
  agent(projectId: string, revision: number, request: AgentRequest): Promise<ReactionProject>;
  cancelAgent(projectId: string): Promise<void>;
  export(name: string, format: ExportFormat, bytes: Uint8Array): Promise<boolean>;
}
