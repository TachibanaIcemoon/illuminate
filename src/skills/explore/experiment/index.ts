import { decomposeGoalDeterministically, experimentOrchestrator } from "../../../core/agents";
import { unifiedDataClient } from "../../../core/data";
import { createSkillProvenance } from "../../../core/skills/lifecycle/SkillLifecycle";
import { SkillRegistry, skillRegistry } from "../../../core/skills/registry/SkillRegistry";
import type {
  SkillContext,
  SkillExecutorFn,
  SkillResult,
} from "../../../core/skills/interfaces/types";
import { experimentManifest } from "./manifest";

export const executeExperimentSkill: SkillExecutorFn<
  Record<string, unknown>,
  Record<string, unknown>
> = async (
  action: string,
  payload: Record<string, unknown>,
  context: SkillContext,
): Promise<SkillResult<Record<string, unknown>>> => {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const goal =
    typeof payload.goal === "string" && payload.goal.trim()
      ? payload.goal.trim()
      : typeof payload.prompt === "string" && payload.prompt.trim()
        ? payload.prompt.trim()
        : "实验研究总控任务";

  if (action === "create_and_run_workflow") {
    const task = await experimentOrchestrator.createTask({
      projectId: context.projectId,
      experimentId:
        typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId,
      goal,
      autoRun: payload.autoRun !== false,
    });
    const finishedAt = new Date().toISOString();
    return {
      success: true,
      skillId: experimentManifest.id,
      action,
      status: task.status,
      data: task as unknown as Record<string, unknown>,
      summary: `已创建并执行多智能体研究工作流 (${task.taskId})，当前状态：${task.status}。`,
      provenance: [
        createSkillProvenance({
          sourceType: "experiment-record",
          sourceId: task.taskId,
          label: `Experiment Workflow (${task.taskId})`,
          timestamp: finishedAt,
          engine: "experiment-orchestrator",
          version: experimentManifest.version,
        }),
      ],
      startedAt,
      finishedAt,
      durationMs: Math.max(1, Date.now() - startMs),
    };
  }

  const snapshot = await unifiedDataClient.loadProjectSnapshot(context.projectId);
  const plan = decomposeGoalDeterministically({
    goal,
    snapshot,
    experimentId:
      typeof payload.experimentId === "string" ? payload.experimentId : context.experimentId,
  });
  const finishedAt = new Date().toISOString();

  return {
    success: true,
    skillId: experimentManifest.id,
    action,
    status: "completed",
    data: {
      projectId: context.projectId,
      goal,
      plannedAgents: plan.map((s) => s.agentId),
      steps: plan,
    },
    summary: `已按需拆解研究目标「${goal}」为 ${plan.length} 个步骤：${plan.map((s) => s.agentId).join(" -> ")}。`,
    provenance: [
      createSkillProvenance({
        sourceType: "experiment-record",
        sourceId: `plan:${context.projectId}`,
        label: "Experiment Task Decomposition",
        timestamp: finishedAt,
        engine: "experiment-orchestrator",
        version: experimentManifest.version,
      }),
    ],
    startedAt,
    finishedAt,
    durationMs: Math.max(1, Date.now() - startMs),
  };
};

export function registerExperimentSkill(registry: SkillRegistry = skillRegistry) {
  return registry.register(experimentManifest, executeExperimentSkill);
}

registerExperimentSkill();

export { experimentManifest } from "./manifest";
export {
  ExperimentWorkspace,
  type ExperimentWorkspaceProps,
} from "./ExperimentWorkspace";
export default experimentManifest;
