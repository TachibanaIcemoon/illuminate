import { z } from "zod";
import {
  analyticalResult, batch, batchRequest, calibration, calibrationInput, chemicalSpace, designRequest,
  executionInput, id, notes, quantitationInput, reactionInfo, screening, short, timestamp,
  type Candidate, type ExperimentBatch,
} from "./schema.js";
import {
  agentRun, literatureRecord, literatureSource, literatureCondition, validateEvidence,
  type LiteratureCondition, type LiteratureSource,
} from "./agents.js";
import { assertBatchReady, hardwareAdapters, makeBatch } from "./experiments.js";
import { fitCalibration, quantify } from "./quantitation.js";
import { optimization, optimizationInput, optimizeReaction, type Observation, type OptimizationInput, type PreviewOptimizationInput } from "./optimizer.js";
import { conditionExclusion, conditionKey, MAX_CANDIDATES, screenSpace, validateSpace } from "./space.js";

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const projectSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id,
  revision,
  spaceRevision: revision,
  name: short,
  isDemo: z.boolean(),
  reaction: reactionInfo,
  createdAt: timestamp,
  updatedAt: timestamp,
  space: chemicalSpace,
  spaceHistory: z.array(z.strictObject({ at: timestamp, spaceRevision: revision, space: chemicalSpace })).max(2_000).default([]),
  metadataHistory: z.array(z.strictObject({ at: timestamp, revision, name: short, reaction: reactionInfo })).max(2_000).default([]),
  screenings: z.array(screening).max(300),
  batches: z.array(batch).max(500),
  curves: z.array(calibration).max(300),
  results: z.array(analyticalResult).max(10_000),
  literature: z.array(literatureRecord).max(2_000),
  agentRuns: z.array(agentRun).max(1_000),
  optimizationRuns: z.array(optimization).max(500),
  audit: z.array(z.strictObject({ at: timestamp, revision, action: short, subject: z.string().max(4_000) })).max(40_000),
});
export const projectTemplates = ["blank", "hmf-demo", "photoreaction-bo"] as const;
export const createProjectInput = z.strictObject({
  name: short,
  reaction: reactionInfo,
  isDemo: z.boolean().default(false),
  template: z.enum(projectTemplates).optional(),
});
export const projectVersion = z.strictObject({ projectId: id, revision });
export const projectCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("edit"), name: short, reaction: reactionInfo }),
  z.strictObject({ type: z.literal("space"), space: chemicalSpace, confirmRemoval: z.boolean() }),
  z.strictObject({ type: z.literal("screen"), request: designRequest }),
  z.strictObject({ type: z.literal("batch"), request: batchRequest }),
  z.strictObject({ type: z.literal("approveBatch"), batchId: id, reviewer: short }),
  z.strictObject({ type: z.literal("startBatch"), batchId: id }),
  z.strictObject({ type: z.literal("cancelBatch"), batchId: id }),
  z.strictObject({ type: z.literal("saveRecord"), batchId: id, conditionId: id, record: executionInput }),
  z.strictObject({ type: z.literal("finishBatch"), batchId: id }),
  z.strictObject({ type: z.literal("calibration"), input: calibrationInput }),
  z.strictObject({ type: z.literal("quantify"), input: quantitationInput }),
  z.strictObject({ type: z.literal("literature"), source: literatureSource, condition: literatureCondition }),
  z.strictObject({ type: z.literal("reviewAgent"), runId: id, decision: z.enum(["accepted", "rejected"]), reviewer: short, note: notes }),
  z.strictObject({ type: z.literal("optimize"), input: optimizationInput }),
  z.strictObject({ type: z.literal("reviewOptimization"), runId: id, decision: z.enum(["accepted", "rejected"]), reviewer: short, note: notes }),
]);

export type ReactionProject = z.infer<typeof projectSchema>;
export type CreateProject = z.input<typeof createProjectInput>;
export type ReactionCommand = z.infer<typeof projectCommand>;
export type ReactionProjectSummary = Pick<ReactionProject, "id" | "name" | "updatedAt" | "isDemo">;

export function newProject(input: z.infer<typeof createProjectInput>, now: string): ReactionProject {
  return {
    schemaVersion: 1, id: crypto.randomUUID(), revision: 0, spaceRevision: 0,
    name: input.name, reaction: input.reaction, isDemo: input.isDemo,
    createdAt: now, updatedAt: now, space: { reagents: [], factors: [], rules: [] },
    spaceHistory: [], metadataHistory: [], screenings: [], batches: [], curves: [], results: [], literature: [], agentRuns: [], optimizationRuns: [],
    audit: [{ at: now, revision: 0, action: "create", subject: input.name }],
  };
}

export function recordChange(project: ReactionProject, at: string, action: string, subject: string): void {
  project.revision++;
  project.updatedAt = at;
  project.audit.push({ at, revision: project.revision, action, subject });
}

export function previouslyDesigned(project: ReactionProject): Set<string> {
  return new Set(project.batches.filter((batch) => batch.status !== "cancelled")
    .flatMap((batch) => batch.conditions.map((condition) => condition.key)));
}

export function latestMeasurements(project: ReactionProject): ReactionProject["results"] {
  return [...new Map(project.results.map((result) => [result.input.conditionId, result])).values()];
}

function observations(project: ReactionProject, analyte: string | undefined): Observation[] {
  const measurements = new Map(latestMeasurements(project).filter((result) => !result.flags.length &&
    (analyte === undefined || result.product.analyte.toLowerCase() === analyte.toLowerCase()))
    .map((result) => [result.input.conditionId, result]));
  return project.batches.filter((batch) => batch.request.mode === "manual" && batch.status === "completed")
    .flatMap((batch) => {
      const conditions = new Map(batch.conditions.map((condition) => [condition.id, condition]));
      return batch.records.flatMap((record) => {
        const result = measurements.get(record.conditionId);
        const condition = conditions.get(record.conditionId);
        if (!condition) return [];
        return [{
          id: result?.id ?? condition.id, condition: condition.values,
          metrics: {
            yieldPct: result?.yieldPct, selectivityPct: result?.selectivityPct, conversionPct: result?.conversionPct,
            durationMin: record.durationMin, cost: record.cost,
          },
        }];
      });
    });
}

function untestedCandidates(project: ReactionProject, selected: Candidate[]) {
  const used = previouslyDesigned(project);
  const available = new Set(project.space.reagents.filter((item) => item.available).map((item) => item.code));
  return selected.filter((item) => !used.has(item.key) && !conditionExclusion(project.space, item.values, available));
}

function rankWithObservations<T extends PreviewOptimizationInput>(project: ReactionProject, input: T, candidates: Candidate[]) {
  const quantified = input.objectives.some(({ metric }) => metric === "yieldPct" || metric === "selectivityPct" || metric === "conversionPct");
  const manualIds = new Set(project.batches.filter((batch) => batch.request.mode === "manual" && batch.status === "completed")
    .flatMap((batch) => batch.conditions.map((condition) => condition.id)));
  const analytes = new Set(latestMeasurements(project).filter((result) => manualIds.has(result.input.conditionId) && !result.flags.length)
    .map((item) => item.product.analyte.toLowerCase()));
  if (quantified && analytes.size > 1 && !input.analyte)
    throw new Error("当前项目有多个待测物。请明确指定优化使用的目标产物。");
  return optimizeReaction(input, candidates, observations(project, input.analyte));
}

export function rankProjectCandidates(project: ReactionProject, input: OptimizationInput) {
  const screen = project.screenings.find((item) => item.id === input.screeningId);
  if (!screen) throw new Error("请先生成当前项目的候选空间。");
  return rankWithObservations(project, input, untestedCandidates(project, screen.selected));
}

/** A read-only proposal. A preview is not a saved screening or an experiment batch. */
export function previewProjectRound(project: ReactionProject, input: PreviewOptimizationInput) {
  const target = { ...input, analyte: input.analyte ?? (project.reaction.product.trim() || undefined) };
  if (input.screeningId) {
    const existing = project.screenings.find((item) => item.id === input.screeningId);
    if (!existing) throw new Error("找不到指定的筛选记录。");
    const candidates = untestedCandidates(project, existing.selected);
    return {
      source: "saved-screening" as const, design: existing.request.design, candidateCount: candidates.length,
      ...rankWithObservations(project, target, candidates),
    };
  }
  const last = project.screenings.at(-1);
  const saved = last?.spaceRevision === project.spaceRevision ? untestedCandidates(project, last.selected) : [];
  if (last && saved.length) {
    return {
      source: "saved-screening" as const, design: last.request.design, candidateCount: saved.length,
      ...rankWithObservations(project, { ...target, screeningId: last.id }, saved),
    };
  }
  const size = project.space.factors.reduce((total, factor) => total * factor.levels.length, 1);
  const design = size > MAX_CANDIDATES ? "oneFactor" : "cartesian";
  const screen = screenSpace(project.space, { design, sampleSize: 12, repeats: 1 },
    previouslyDesigned(project), project.spaceRevision);
  return {
    source: "chemical-space" as const, design, candidateCount: screen.selected.length,
    ...rankWithObservations(project, target, screen.selected),
  };
}

function batchCandidates(project: ReactionProject, request: z.infer<typeof batchRequest>): Candidate[] {
  if (request.source === "screening") return project.screenings.find((run) => run.id === request.sourceId)?.selected ?? [];
  if (request.source === "optimization") {
    const run = project.optimizationRuns.find((run) => run.id === request.sourceId);
    if (run?.review?.decision !== "accepted") throw new Error("优化建议需要先人工审核。");
    return run.recommendations.map(({ key, values }) => ({ key, values }));
  }

  const run = project.agentRuns.find((run) => run.id === request.sourceId && run.status === "accepted");
  const values = project.screenings.find((screen) => screen.id === run?.request.screeningId)?.selected ?? [];
  const keys = new Set(run?.response?.candidateKeys ?? []);
  return values.filter((item) => keys.has(item.key));
}

function addLiterature(
  project: ReactionProject, source: LiteratureSource, condition: LiteratureCondition, at: string, agentId?: string,
): void {
  validateEvidence(source, condition);
  project.literature.push({
    ...condition, id: crypto.randomUUID(), createdAt: at, agentId,
    source: { title: source.title, reference: source.reference, paperId: source.paperId },
  });
}

function getBatch(project: ReactionProject, batchId: string): ExperimentBatch {
  const batch = project.batches.find((item) => item.id === batchId);
  if (!batch) throw new Error("批次不属于当前项目。");
  return batch;
}

export function applyReactionCommand(project: ReactionProject, command: ReactionCommand, at: string): void {
  let subject = "";
  switch (command.type) {
    case "edit":
      project.metadataHistory.push({ at, revision: project.revision, name: project.name, reaction: project.reaction });
      project.name = subject = command.name;
      project.reaction = command.reaction;
      break;
    case "space": {
      const next = validateSpace(command.space);
      const removed = project.space.reagents.filter((r) => !next.reagents.some((item) => item.code === r.code));
      const removedFactors = project.space.factors.filter((factor) => !next.factors.some((item) => item.key === factor.key));
      const removedRules = project.space.rules.filter((rule) => !next.rules.some((item) => item.label === rule.label));
      if ((removed.length || removedFactors.length || removedRules.length) && !command.confirmRemoval)
        throw new Error("移除试剂、变量或规则前需要确认。");
      project.spaceHistory.push({ at, spaceRevision: project.spaceRevision, space: project.space });
      project.space = next;
      project.spaceRevision++;
      subject = JSON.stringify({
        version: project.spaceRevision, reagents: next.reagents.length, factors: next.factors.length,
        rules: next.rules.length, removed: removed.map((r) => r.code).slice(0, 30),
      });
      break;
    }
    case "screen": {
      const result = screenSpace(project.space, command.request, previouslyDesigned(project), project.spaceRevision);
      subject = crypto.randomUUID();
      project.screenings.push({ ...result, id: subject, createdAt: at });
      break;
    }
    case "batch": {
      const previous = previouslyDesigned(project);
      if (command.request.keys.some((key) => previous.has(key))) throw new Error("选择包含已有批次条件，请重新筛选。");
      const result = makeBatch(command.request, batchCandidates(project, command.request), project.space, project.batches.length + 1, at);
      project.batches.push(result);
      subject = result.id;
      break;
    }
    case "approveBatch": {
      const batch = getBatch(project, command.batchId);
      if (batch.status !== "draft") throw new Error("只有草稿批次可以审核。");
      assertBatchReady(batch, project.space);
      batch.approval = { reviewer: command.reviewer, at };
      batch.status = "approved";
      subject = batch.id;
      break;
    }
    case "startBatch": {
      const batch = getBatch(project, command.batchId);
      if (batch.status !== "approved" || !batch.approval) throw new Error("批次必须先通过人工审核。");
      assertBatchReady(batch, project.space);
      batch.status = "running";
      batch.startedAt = at;
      subject = batch.id;
      break;
    }
    case "cancelBatch": {
      const batch = getBatch(project, command.batchId);
      if (!["draft", "approved"].includes(batch.status)) throw new Error("仅可取消草稿或尚未开始的批次。");
      batch.status = "cancelled";
      subject = batch.id;
      break;
    }
    case "saveRecord": {
      const batch = getBatch(project, command.batchId);
      const condition = batch.conditions.find((item) => item.id === command.conditionId);
      if (!condition || batch.status !== "running") throw new Error("仅可记录进行中的实验。");
      if (batch.records.some((item) => item.conditionId === condition.id)) throw new Error("该实验已有原始执行记录。");
      const record = { ...command.record, conditionId: condition.id, createdAt: at };
      hardwareAdapters[batch.request.mode].validateRecord(condition, record);
      batch.records.push(record);
      subject = condition.id;
      break;
    }
    case "finishBatch": {
      const batch = getBatch(project, command.batchId);
      if (batch.status !== "running" || batch.records.length !== batch.conditions.length) throw new Error("请完成此批次的所有实验记录。");
      batch.finishedAt = at;
      batch.status = "completed";
      subject = batch.id;
      break;
    }
    case "calibration":
      subject = crypto.randomUUID();
      project.curves.push({ ...fitCalibration(command.input), id: subject, createdAt: at });
      break;
    case "quantify": {
      const input = command.input;
      if (!project.batches.some((batch) => batch.records.some((row) => row.conditionId === input.conditionId)))
        throw new Error("量化结果需要关联此项目中有执行记录的实验。");
      subject = crypto.randomUUID();
      project.results.push({ ...quantify(input, project.curves), id: subject, createdAt: at });
      break;
    }
    case "literature":
      addLiterature(project, command.source, command.condition, at);
      subject = project.literature.at(-1)!.id;
      break;
    case "reviewAgent": {
      const run = project.agentRuns.find((item) => item.id === command.runId);
      if (!run?.response || run.status !== "pending") throw new Error("智能体记录不可审核。");
      if (command.decision === "accepted" && run.request.source) {
        for (const condition of run.response.literature) addLiterature(project, run.request.source, condition, at, run.id);
      }
      if (command.decision === "accepted") {
        const group = project.screenings.find((item) => item.id === run.request.screeningId);
        const used = previouslyDesigned(project);
        for (const key of run.response.candidateKeys) {
          const candidate = group?.selected.find((item) => item.key === key);
          if (!candidate || used.has(key) || conditionExclusion(project.space, candidate.values))
            throw new Error("候选已执行或不再满足当前约束，请重新生成建议。");
        }
      }
      run.status = command.decision;
      run.review = { reviewer: command.reviewer, time: at, note: command.note };
      subject = run.id;
      break;
    }
    case "optimize": {
      const opt = rankProjectCandidates(project, command.input);
      subject = crypto.randomUUID();
      project.optimizationRuns.push({ ...opt, id: subject, createdAt: at });
      break;
    }
    case "reviewOptimization": {
      const run = project.optimizationRuns.find((item) => item.id === command.runId);
      if (!run || run.review) throw new Error("优化记录不可审核。");
      if (command.decision === "accepted") {
        const used = previouslyDesigned(project);
        if (run.recommendations.some((item) => used.has(item.key) || conditionExclusion(project.space, item.values)))
          throw new Error("候选已执行或不再满足当前约束，请重新优化。");
      }
      run.review = { reviewer: command.reviewer, at, decision: command.decision, note: command.note };
      subject = run.id;
      break;
    }
  }
  recordChange(project, at, command.type, subject);
}

export function validateProjectReferences(project: ReactionProject): void {
  validateSpace(project.space);
  const allIDs = new Set<string>();
  const register = (id: string) => {
    if (allIDs.has(id)) throw new Error("备份包含重复的记录 ID。");
    allIDs.add(id);
  };
  for (const entries of [project.batches, project.curves, project.results, project.screenings,
    project.literature, project.agentRuns, project.optimizationRuns]) {
    for (const item of entries) register(item.id);
  }
  const records = new Set<string>();
  for (const batch of project.batches) {
    const ids = new Set(batch.conditions.map((item) => item.id));
    for (const item of batch.conditions) {
      register(item.id);
      if (conditionKey(item.values) !== item.key) throw new Error("备份包含不一致的实验条件键。");
    }
    if (["approved", "running", "completed"].includes(batch.status) && !batch.approval)
      throw new Error("备份包含未经审核的批次。");
    if (batch.status === "completed" && batch.records.length !== batch.conditions.length)
      throw new Error("备份包含执行记录不全的已结束批次。");
    for (const record of batch.records) {
      if (!ids.has(record.conditionId) || records.has(record.conditionId))
        throw new Error("备份的实验记录引用无效。");
      records.add(record.conditionId);
    }
  }
  const curves = new Set(project.curves.map((item) => item.id));
  for (const result of project.results) {
    const { input } = result;
    if (!records.has(input.conditionId) ||
      [input.product, ...input.byproducts, ...(input.substrate ? [input.substrate] : [])].some((sample) => !curves.has(sample.curveId)))
      throw new Error("备份缺少量化记录对应的实验或校准曲线。");
  }
  if (project.audit.at(-1)?.revision !== project.revision ||
      project.audit.some((entry, i) => i > 0 && entry.revision !== project.audit[i - 1].revision + 1))
    throw new Error("备份的审计版本与项目版本不一致。");
}
