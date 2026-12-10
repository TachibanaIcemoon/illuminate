import { lstat, mkdir, readdir, readFile, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import { atomicWriteJson } from "./atomic-file.js";
import { id } from "../src/shared/reaction/schema.js";
import { demoProject, demoTemplate, photoreactionProject } from "../src/shared/reaction/demo.js";
import {
  applyReactionCommand, createProjectInput, newProject, projectCommand, projectSchema,
  recordChange, validateProjectReferences,
  type CreateProject, type ReactionCommand, type ReactionProject, type ReactionProjectSummary,
} from "../src/shared/reaction/project.js";

export const MAX_REACTION_BYTES = 32 * 1024 * 1024;

export function parseReactionJSON(text: string): ReactionProject {
  if (Buffer.byteLength(text) > MAX_REACTION_BYTES) throw new Error("反应项目快照超过 32 MB。");
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("反应项目 JSON 无法解析。");
  }
  const parsed = projectSchema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error("项目数据格式无效（" + issue.path.join(".") + "）。");
  }
  return parsed.data;
}

export class ReactionStore {
  private readonly pending = new Map<string, Promise<void>>();
  readonly root: string;

  constructor(private readonly profileRoot: string, private readonly timestamp = () => new Date().toISOString()) {
    this.root = join(profileRoot, "ReactionResearch");
  }

  private async directory(): Promise<string> {
    await mkdir(this.root, { recursive: true });
    const profile = await realpath(this.profileRoot);
    if (resolve(await realpath(this.root)) !== resolve(profile, "ReactionResearch"))
      throw new Error("反应项目目录需位于当前应用工作区。");
    return this.root;
  }

  private async write(project: ReactionProject): Promise<ReactionProject> {
    const validated = projectSchema.parse(project);
    if (Buffer.byteLength(JSON.stringify(validated, null, 2)) + 1 > MAX_REACTION_BYTES)
      throw new Error("项目超过 32 MB。请为新一轮建立独立项目并保留当前备份。");
    await atomicWriteJson(join(await this.directory(), id.parse(project.id) + ".json"), validated);
    return validated;
  }

  async get(projectId: string): Promise<ReactionProject> {
    const safeId = id.parse(projectId);
    const path = join(await this.directory(), safeId + ".json");
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_REACTION_BYTES)
      throw new Error("反应项目文件类型或大小不符合要求。");
    const project = parseReactionJSON(await readFile(path, "utf8"));
    if (project.id !== safeId) throw new Error("反应项目标识与文件名不一致。");
    return project;
  }

  async list(): Promise<{ projects: ReactionProjectSummary[]; unreadable: string[] }> {
    const entries = await readdir(await this.directory(), { withFileTypes: true });
    const projects: ReactionProjectSummary[] = [];
    const unreadable: string[] = [];
    for (const entry of entries) {
      if (!entry.name.endsWith(".json")) continue;
      const projectId = entry.name.slice(0, -5);
      if (!id.safeParse(projectId).success) continue;
      try {
        const { id, name, updatedAt, isDemo } = await this.get(projectId);
        projects.push({ id, name, updatedAt, isDemo });
      } catch {
        unreadable.push(projectId);
      }
    }
    projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { projects, unreadable };
  }

  async create(input: CreateProject): Promise<ReactionProject> {
    const data = createProjectInput.parse(input);
    const at = this.timestamp();
    if (data.template === "photoreaction-bo") {
      return this.write(photoreactionProject(data, at));
    }
    if (data.isDemo || data.template === "hmf-demo") {
      return this.write(demoProject({ ...demoTemplate, name: data.name }, at));
    }
    return this.write(newProject(data, at));
  }

  async restore(text: string): Promise<ReactionProject> {
    const project = parseReactionJSON(text);
    validateProjectReferences(project);
    const original = project.id;
    const at = this.timestamp();
    project.id = crypto.randomUUID();
    project.name = (project.name.slice(0, 170) + " · 恢复");
    for (const run of project.agentRuns.filter((item) => item.status === "running")) {
      run.status = "failed";
      run.error = "原请求在备份时仍在运行。";
      run.finishedAt = at;
    }
    recordChange(project, at, "restore", original);
    return this.write(project);
  }

  async transaction(projectId: string, revision: number | undefined, edit: (project: ReactionProject, at: string) => void): Promise<ReactionProject> {
    const safeId = id.parse(projectId);
    const previous = this.pending.get(safeId) ?? Promise.resolve();
    const work = previous.then(async () => {
      const project = await this.get(safeId);
      if (revision !== undefined && revision !== project.revision)
        throw new Error("项目在其他操作中已更新，请刷新后重试。");
      edit(project, this.timestamp());
      return this.write(project);
    });
    const settled = work.then(() => undefined, () => undefined);
    this.pending.set(safeId, settled);
    try {
      return await work;
    } finally {
      if (this.pending.get(safeId) === settled) this.pending.delete(safeId);
    }
  }

  apply(projectId: string, revision: number, command: ReactionCommand): Promise<ReactionProject> {
    const validated = projectCommand.parse(command);
    return this.transaction(projectId, revision, (project, at) => applyReactionCommand(project, validated, at));
  }
}
