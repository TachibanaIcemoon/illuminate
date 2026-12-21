import {SingleFlight,workKey} from "../runtime/admission";
import { runAgentGraph, turnLimits, type Outcome } from "../agentGraph";
import { unifiedDataClient } from "../../data/unifiedDataClient";
import { SkillRegistry, skillRegistry } from "../../skills/registry/SkillRegistry";
import { SkillRuntime, skillRuntime } from "../../skills/runtime/SkillRuntime";
import type {
  ExperimentWorkflowStep,
  ResearchWorkflowTaskRecord,
  SpecialistAgentID,
  UnifiedExperimentRecord,
  UnifiedProjectScientificSnapshot,
  UnifiedSkillsIPC,
} from "../../../shared/unified-skills/types";
import {
  StructuredAgentBus,
  buildStructuredStepInput,
  structuredAgentBus,
} from "../communication/StructuredAgentBus";
import {
  AgentStepExecutor,
  type OrchestratorAIAdapter,
} from "../executor/AgentStepExecutor";

export interface PlannedAgentStepSpec {
  agentId: SpecialistAgentID;
  skillId: string;
  title: string;
  rationale: string;
  requiresApproval: boolean;
}

export interface CreateWorkflowTaskOptions {
  projectId: string;
  goal: string;
  experimentId?: string;
  experimentTitle?: string;
  /** Optional explicit agent list override (otherwise uses Smart Non-Mechanical Task Decomposition). */
  selectedAgents?: SpecialistAgentID[];
  /** Optional explicit HITL approval gates override. */
  approvalGates?: SpecialistAgentID[];
  /** Optional initial structured JSON overrides keyed by `SpecialistAgentID`. */
  initialInputs?: Partial<Record<SpecialistAgentID, Record<string, unknown>>>;
  /** Whether to immediately start running after creating the plan (default: false). */
  autoRun?: boolean;
  signal?: AbortSignal;
  ai?: OrchestratorAIAdapter;
}

const VALID_SPECIALISTS: ReadonlySet<string> = new Set([
  "literature",
  "design",
  "spectrum",
  "optimization",
  "separate",
  "result_synthesis",
]);

const AGENT_META: Record<
  SpecialistAgentID,
  { skillId: string; title: string; defaultRationale: string }
> = {
  literature: {
    skillId: "literature",
    title: "Literature · 文献先验与反应机理检索",
    defaultRationale: "检索真实核验的反应体系文献、催化剂/溶剂先验窗口与可溯源 DOI。",
  },
  design: {
    skillId: "design",
    title: "Design · 首轮实验矩阵 (DoE) 与配液 SOP",
    defaultRationale: "生成正交/低差异空间填充首轮实验条件表、精确化学计量移液量与实验 SOP。",
  },
  spectrum: {
    skillId: "spectrum",
    title: "Spectrum · 统一色谱/光谱积分与批量定量",
    defaultRationale: "解析仪器色谱/光谱文件，完成基线校正、解卷积与内外标产率/选择性定量。",
  },
  optimization: {
    skillId: "optimization",
    title: "Optimization · 多目标贝叶斯优化 (Ask-Tell)",
    defaultRationale: "基于实测产率与选择性训练高斯过程代理模型，推荐帕累托最优下一轮候选条件。",
  },
  separate: {
    skillId: "separate",
    title: "Separate · TLC 比移值分析与柱层析纯化方案",
    defaultRationale: "根据目标产物与杂质极性差异或 TLC Rf 规划最佳洗脱体系与硅胶柱层析梯度。",
  },
  result_synthesis: {
    skillId: "experiment",
    title: "Synthesis · 实验谱系汇总与综合结论",
    defaultRationale: "聚合所有专职智能体的结构化输出与溯源证据，生成可审计研究结论报告。",
  },
};

/**
 * Deterministic & state-aware task decomposition.
 * Selects ONLY the specialist agents relevant to the user's goal and current project data state,
 * NEVER mechanically firing irrelevant agents!
 */
export function decomposeGoalDeterministically(params: {
  goal: string;
  snapshot: UnifiedProjectScientificSnapshot;
  experimentId?: string;
}): PlannedAgentStepSpec[] {
  const { goal, snapshot, experimentId } = params;
  const text = goal.trim();

  const exp = experimentId
    ? snapshot.experiments.find((e) => e.experimentId === experimentId)
    : snapshot.experiments[0];

  const expSpectrumResults = experimentId
    ? snapshot.spectrumResults.filter((s) => s.experimentId === experimentId)
    : snapshot.spectrumResults;

  const hasMeasuredSpectrum =
    expSpectrumResults.some((s) => s.samples.length > 0) ||
    Boolean(exp?.samples.some((s) => s.measuredMetrics && Object.keys(s.measuredMetrics).length > 0));

  const bestYield = Math.max(
    0,
    ...expSpectrumResults.map((s) => s.batchSummary.bestYieldPct ?? 0),
    ...(exp?.samples.map((s) => s.measuredMetrics?.yieldPct ?? 0) ?? []),
  );

  // Explicit domain intent matchers
  const mentionsLiterature =
    /(文献|调研|论文|先验|机理|doi|literature|paper|review|prior art)/i.test(text);
  const mentionsDesign =
    /(首轮|实验设计|因子|矩阵|正交|拉丁超立方|配液|移液|sop|doe\b|factorial|sobol|latin|plackett|design)/i.test(
      text,
    );
  const mentionsSpectrum =
    /(光谱|色谱|液相|谱图|定量|积分|基线|解卷积|标准曲线|hplc|uplc|spectrum|chromatogram|calibration|quantif)/i.test(
      text,
    );
  const mentionsOptimization =
    /(贝叶斯|多目标优化|条件优化|下一轮|主动学习|帕累托|超体积|代理模型|edbo|atlas|pareto|q-?ehvi|bayesian|bo\b|optimi[sz])/i.test(
      text,
    );
  const mentionsSeparate =
    /(分离|纯化|过柱|柱层析|层析|洗脱|薄层|点板|馏分|tlc\b|rf\b|eluent|column|silica|separat|purif)/i.test(
      text,
    );

  const specificCount = [
    mentionsLiterature,
    mentionsDesign,
    mentionsSpectrum,
    mentionsOptimization,
    mentionsSeparate,
  ].filter(Boolean).length;

  const isBroadResearchGoal =
    specificCount === 0 ||
    (/(帮我研究|系统研究|完整研究|全流程|端到端|开展.*研究|探索.*反应|investigate|research the)/i.test(
      text,
    ) &&
      specificCount <= 1 &&
      !mentionsSeparate &&
      !mentionsSpectrum &&
      !mentionsOptimization);

  const selected: PlannedAgentStepSpec[] = [];
  const pushAgent = (
    agentId: SpecialistAgentID,
    rationale?: string,
    requiresApproval = false,
  ) => {
    if (selected.some((s) => s.agentId === agentId)) return;
    const meta = AGENT_META[agentId];
    selected.push({
      agentId,
      skillId: meta.skillId,
      title: meta.title,
      rationale: rationale ?? meta.defaultRationale,
      requiresApproval,
    });
  };

  if (!isBroadResearchGoal && specificCount > 0) {
    // Focused / selective user request: ONLY invoke the requested specialist capabilities!
    if (mentionsLiterature) {
      pushAgent("literature");
    }
    if (mentionsDesign) {
      // Require HITL approval if downstream lab-dependent steps follow, otherwise direct output
      const needsLabGate = mentionsSpectrum || mentionsOptimization;
      pushAgent(
        "design",
        "按用户要求生成首轮实验因子设计矩阵、试剂计量配比与标准操作规程（SOP）。",
        needsLabGate && !hasMeasuredSpectrum,
      );
    }
    if (mentionsSpectrum) {
      pushAgent("spectrum");
    }
    if (mentionsOptimization) {
      pushAgent(
        "optimization",
        hasMeasuredSpectrum
          ? "读取当前项目已定量的样品产率/选择性数据，执行高斯过程主动学习推荐。"
          : "基于上游定量数据训练代理模型并生成下一轮候选实验。",
        true,
      );
    }
    if (mentionsSeparate) {
      pushAgent(
        "separate",
        "针对目标产物与杂质极性特征规划 TLC 洗脱体系及快速硅胶柱层析纯化方案。",
        false,
      );
    }
    pushAgent("result_synthesis");
    return selected;
  }

  // Broad / open-ended reaction research goal (e.g. "帮我研究 HMF 到 DFF 的选择性氧化"):
  // Adapt decomposition strictly to the current project's scientific data state!
  if (!hasMeasuredSpectrum) {
    pushAgent(
      "literature",
      "当前项目尚无该体系实测数据，先检索权威文献获取反应温度、催化剂与溶剂先验窗口。",
      false,
    );
    pushAgent(
      "design",
      "结合文献先验构建首轮空间填充 DoE 实验矩阵与配液 SOP，并在此处暂停等待人工审核与实验室投料执行。",
      true,
    );
    if (mentionsSeparate) {
      pushAgent("separate");
    }
    pushAgent("result_synthesis");
    return selected;
  }

  // Project ALREADY has HPLC / Spectrum experimental data!
  pushAgent(
    "spectrum",
    "检测到当前项目已包含色谱/光谱检测记录，自动校验批量定量产率、选择性与离群质控指标。",
    false,
  );
  pushAgent(
    "optimization",
    "基于已定量的实验样本训练多目标高斯过程模型，生成下一轮推荐条件并提交人工审核确认。",
    true,
  );
  if (bestYield >= 70 || mentionsSeparate) {
    pushAgent(
      "separate",
      `当前最高实测产率已达 ${bestYield.toFixed(1)}%，同步生成粗产物 TLC 与硅胶柱层析分离纯化方案。`,
      false,
    );
  }
  pushAgent("result_synthesis");
  return selected;
}

export async function planWorkflowStepsWithAIOrFallback(params: {
  goal: string;
  snapshot: UnifiedProjectScientificSnapshot;
  experimentId?: string;
  ai?: OrchestratorAIAdapter;
}): Promise<PlannedAgentStepSpec[]> {
  const deterministic = decomposeGoalDeterministically(params);
  if (!params.ai) {
    return deterministic;
  }

  try {
    const exp = params.experimentId
      ? params.snapshot.experiments.find((e) => e.experimentId === params.experimentId)
      : params.snapshot.experiments[0];
    const hasSpectrumData =
      params.snapshot.spectrumResults.some(
        (s) => (!params.experimentId || s.experimentId === params.experimentId) && s.samples.length > 0,
      ) ||
      Boolean(exp?.samples.some((s) => s.measuredMetrics && Object.keys(s.measuredMetrics).length > 0));

    const systemPrompt = [
      "你是 Illuminate 化学实验主控智能体 (Experiment Master Orchestrator)。",
      "请根据用户研究目标与当前项目数据状态，按需选择最少且必要的专职智能体（严禁机械式全部调用！）。",
      "可用 agentId 枚举：literature, design, spectrum, optimization, separate, result_synthesis。",
      "规则：",
      "1. 用户只要求特定步骤（如仅实验设计+柱层析纯化）时，绝不调用无关智能体。",
      "2. 若项目尚无光谱/HPLC实测数据且为全新课题研究，应规划 literature -> design（requiresApproval: true）-> result_synthesis。",
      "3. 若项目已有光谱/HPLC定量数据，应规划 spectrum -> optimization（requiresApproval: true），高产率或要求提纯时加入 separate，最后 result_synthesis。",
      '严格返回 JSON 对象：{"steps":[{"agentId":"...","rationale":"...","requiresApproval":true|false}]}',
    ].join("\n");

    const raw = await params.ai.generate(
      systemPrompt,
      [
        {
          role: "user",
          content: JSON.stringify({
            goal: params.goal,
            hasSpectrumData,
            designCount: params.snapshot.designs.length,
            spectrumCount: params.snapshot.spectrumResults.length,
            campaignCount: params.snapshot.campaigns.length,
          }),
        },
      ],
      900,
      undefined,
      "json",
    );

    const parsed = JSON.parse(raw) as {
      steps?: Array<{ agentId?: string; rationale?: string; requiresApproval?: boolean }>;
    };

    if (!Array.isArray(parsed?.steps) || parsed.steps.length === 0) {
      return deterministic;
    }

    const mapped: PlannedAgentStepSpec[] = [];
    for (const item of parsed.steps) {
      if (!item?.agentId || !VALID_SPECIALISTS.has(item.agentId)) continue;
      const agentId = item.agentId as SpecialistAgentID;
      if (mapped.some((m) => m.agentId === agentId)) continue;
      const meta = AGENT_META[agentId];
      mapped.push({
        agentId,
        skillId: meta.skillId,
        title: meta.title,
        rationale:
          typeof item.rationale === "string" && item.rationale.trim()
            ? item.rationale.trim()
            : meta.defaultRationale,
        requiresApproval: Boolean(item.requiresApproval),
      });
    }

    if (mapped.length === 0) return deterministic;
    if (!mapped.some((s) => s.agentId === "result_synthesis")) {
      mapped.push({
        agentId: "result_synthesis",
        skillId: AGENT_META.result_synthesis.skillId,
        title: AGENT_META.result_synthesis.title,
        rationale: AGENT_META.result_synthesis.defaultRationale,
        requiresApproval: false,
      });
    }
    return mapped;
  } catch {
    return deterministic;
  }
}

export class ExperimentOrchestrator {
  readonly registry: SkillRegistry;
  readonly runtime: SkillRuntime;
  readonly bus: StructuredAgentBus;
  readonly dataClient: UnifiedSkillsIPC;
  readonly stepExecutor: AgentStepExecutor;

  private readonly activeTasks = new SingleFlight<ResearchWorkflowTaskRecord>();
  private readonly pausedTaskIds = new Set<string>();
  private readonly initialInputsByTask = new Map<
    string,
    Partial<Record<SpecialistAgentID, Record<string, unknown>>>
  >();
  private readonly listeners = new Set<(task: ResearchWorkflowTaskRecord) => void>();

  constructor(options?: {
    registry?: SkillRegistry;
    runtime?: SkillRuntime;
    bus?: StructuredAgentBus;
    dataClient?: UnifiedSkillsIPC;
  }) {
    this.registry = options?.registry ?? skillRegistry;
    this.runtime = options?.runtime ?? new SkillRuntime(this.registry, skillRuntime.lifecycle);
    this.bus = options?.bus ?? structuredAgentBus;
    this.dataClient = options?.dataClient ?? unifiedDataClient;
    this.stepExecutor = new AgentStepExecutor({
      runtime: this.runtime,
      bus: this.bus,
      dataClient: this.dataClient,
    });
  }

  subscribe(listener: (task: ResearchWorkflowTaskRecord) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(task: ResearchWorkflowTaskRecord): void {
    for (const listener of this.listeners) {
      try {
        listener(task);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private async persistTaskAndSyncExperiment(
    projectId: string,
    task: ResearchWorkflowTaskRecord,
  ): Promise<ResearchWorkflowTaskRecord> {
    const savedSnapshot = await this.dataClient.saveTask(projectId, task);
    const persisted = savedSnapshot.tasks.find((t) => t.taskId === task.taskId) ?? task;

    const exp = savedSnapshot.experiments.find((e) => e.experimentId === persisted.experimentId);
    if (exp && exp.status !== persisted.status) {
      await this.dataClient.saveExperiment(projectId, {
        ...exp,
        taskId: persisted.taskId,
        status: persisted.status,
        updatedAt: new Date().toISOString(),
      });
    }

    this.notify(persisted);
    return persisted;
  }

  /**
   * Creates a smart, selectively decomposed `ResearchWorkflowTaskRecord` (and ensures a linked
   * `UnifiedExperimentRecord` exists in the project store).
   */
  async createTask(options: CreateWorkflowTaskOptions): Promise<ResearchWorkflowTaskRecord> {
    const projectId = options.projectId.trim() || "default-workspace";
    const goal = options.goal.trim();
    if (!goal) {
      throw new Error("请输入明确的实验研究目标。");
    }

    const now = new Date().toISOString();
    let snapshot = await this.dataClient.loadProjectSnapshot(projectId);

    const experimentId = options.experimentId?.trim() || `exp-${crypto.randomUUID().slice(0, 8)}`;
    const existingExp = snapshot.experiments.find((e) => e.experimentId === experimentId);
    if (!existingExp) {
      const newExp: UnifiedExperimentRecord = {
        experimentId,
        projectId,
        title: options.experimentTitle?.trim() || goal.slice(0, 72),
        reactionSummary: goal,
        status: "pending",
        literatureRecordIds: [],
        literatureDois: [],
        designIds: [],
        spectrumResultIds: [],
        separationIds: [],
        campaignIds: [],
        samples: [],
        fileRefs: [],
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      snapshot = await this.dataClient.saveExperiment(projectId, newExp);
    }

    let plannedSpecs: PlannedAgentStepSpec[];
    if (options.selectedAgents && options.selectedAgents.length > 0) {
      const approvalSet = new Set(options.approvalGates ?? []);
      plannedSpecs = options.selectedAgents.map((agentId) => {
        const meta = AGENT_META[agentId];
        return {
          agentId,
          skillId: meta.skillId,
          title: meta.title,
          rationale: meta.defaultRationale,
          requiresApproval: approvalSet.has(agentId),
        };
      });
    } else {
      const adapter=options.ai;
      if(adapter){
        let result:PlannedAgentStepSpec[]|undefined;
        await runAgentGraph(execution=>({
          path:"experiment",stages:1,maxTurns:turnLimits.experiment,
          prepare:()=>({decide:async()=>{
            result=await planWorkflowStepsWithAIOrFallback({goal,snapshot,experimentId,
              ai:{generate:(...args)=>execution.activity("model",()=>adapter.generate(...args))}
            });
            return "next" as const;
          }})
        }),{path:"experiment",identity:{projectID:projectId,owner:"experimentPlan",ownerID:crypto.randomUUID()},signal:options.signal});
        plannedSpecs=result??decomposeGoalDeterministically({goal,snapshot,experimentId});
      }else plannedSpecs=decomposeGoalDeterministically({goal,snapshot,experimentId});
      if (options.approvalGates) {
        const gateSet = new Set(options.approvalGates);
        plannedSpecs = plannedSpecs.map((spec) => ({
          ...spec,
          requiresApproval: gateSet.has(spec.agentId),
        }));
      }
    }

    const taskId = `task-${crypto.randomUUID().slice(0, 8)}`;
    if (options.initialInputs) {
      this.initialInputsByTask.set(workKey(projectId,taskId), options.initialInputs);
    }

    const steps: ExperimentWorkflowStep[] = plannedSpecs.map((spec, index) => {
      const built = buildStructuredStepInput({
        agentId: spec.agentId,
        goal,
        projectId,
        experimentId,
        completedSteps: [],
        snapshot,
        seedInput: options.initialInputs?.[spec.agentId],
      });
      return {
        stepId: `${taskId}-step-${index + 1}`,
        order: index + 1,
        agentId: spec.agentId,
        skillId: built.skillId,
        title: spec.title,
        rationale: spec.rationale,
        status: "pending",
        requiresApproval: spec.requiresApproval,
        inputPayload: built.payload,
        provenance: [],
        retryCount: 0,
      };
    });

    const task: ResearchWorkflowTaskRecord = {
      taskId,
      projectId,
      experimentId,
      goal,
      status: "pending",
      selectedAgents: plannedSpecs.map((s) => s.agentId),
      currentStepIndex: 0,
      steps,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };

    const saved = await this.persistTaskAndSyncExperiment(projectId, task);
    if (options.autoRun) {
      return this.runTask(projectId, saved.taskId, { ai: options.ai, signal: options.signal });
    }
    return saved;
  }

  /**
   * Runs or continues a workflow task from its `currentStepIndex`, stopping cleanly on:
   * - `waiting_approval` (HITL approval checkpoint after generating output for review),
   * - `paused` (user pause request),
   * - `failed` (step error, preserving `inputPayload` and all completed upstream steps),
   * - `completed` (all steps completed and final conclusion synthesized).
   */
  async runTask(
    projectId: string, taskId: string, options?: { ai?: OrchestratorAIAdapter; signal?: AbortSignal },
  ): Promise<ResearchWorkflowTaskRecord> {
    // Coalesce a double click or concurrent requests from chat and the workbench.
    return this.activeTasks.run(workKey(projectId,taskId),()=>this.dispatchTask(projectId,taskId,options));
  }

  private async dispatchTask(
    projectId: string, taskId: string, options?: { ai?: OrchestratorAIAdapter; signal?: AbortSignal },
  ): Promise<ResearchWorkflowTaskRecord> {
    this.pausedTaskIds.delete(workKey(projectId,taskId));
    const snapshot = await this.dataClient.loadProjectSnapshot(projectId);
    const found = snapshot.tasks.find(t => t.taskId === taskId);
    if (!found) throw new Error("找不到研究工作流任务 (" + taskId + ")。");
    if (found.status === "completed") return found;
    let task = structuredClone(found);
    const persist = async () => {
      task.updatedAt = new Date().toISOString();
      task = await this.persistTaskAndSyncExperiment(projectId, task);
    };
    const paused = () => this.pausedTaskIds.has(workKey(projectId,taskId)) || !!options?.signal?.aborted;
    const park = async (index:number) => {
      task.status = "paused";
      task.currentStepIndex = index;
      task.steps[index] = {...task.steps[index],status:"paused"};
      await persist();
    };
    // The persisted scientific task is the sole checkpoint. Never replay an
    // upstream step or a step with a result that is awaiting approval.
    const first = task.steps.findIndex(s=>s.status !== "completed");
    const seeds = this.initialInputsByTask.get(workKey(projectId,taskId));
    await runAgentGraph(execution=>({
      path:"experiment", stages:task.steps.length, first:first<0?task.steps.length:first, maxTurns:turnLimits.experiment,
      prepare: async i => {
        const step = task.steps[i];
        if (step.status === "completed") return "skip";
        task.currentStepIndex = i;
        if (step.status === "waiting_approval") {
          task.status = "waiting_approval";
          await persist();
          return "stop";
        }
        if (paused()) { await park(i); return "stop"; }
        const latest = await this.dataClient.loadProjectSnapshot(projectId);
        const built = buildStructuredStepInput({
          agentId:step.agentId, goal:task.goal, projectId, experimentId:task.experimentId,
          completedSteps:task.steps.slice(0,i).filter(s=>s.status==="completed"), snapshot:latest,
          seedInput:seeds?.[step.agentId],
        });
        const inputPayload = step.retryCount > 0 ? {...built.payload,...step.inputPayload} : built.payload;
        task.status = "running";
        task.steps[i] = {...step,skillId:built.skillId,status:"running",inputPayload,
          error:undefined,startedAt:new Date().toISOString()};
        await persist();
        return {execute: async ():Promise<Outcome> => {
          if (paused()) { await park(i); return "stop"; }
          const adapter=options?.ai;
          const outcome = await execution.activity("skill",async()=>{
            if(paused())return;
            return this.stepExecutor.executeStep({
            onHandoff:direction=>execution.handoff(direction),
            taskId:task.taskId,stepId:step.stepId,agentId:step.agentId,
            skillId:built.skillId,action:built.action,inputPayload,
            projectId,experimentId:task.experimentId,ai:adapter?{
              generate:(...args)=>execution.activity("model",()=>adapter.generate(...args))
            }:undefined,
          });
          });
          if(!outcome){await park(i);return "stop";}
          const review = step.requiresApproval && !step.approvedAt;
          task.steps[i] = {
            ...task.steps[i], status:review?"waiting_approval":"completed",
            outputPayload:outcome.outputPayload,provenance:outcome.provenance,
            outputSummary:outcome.outputSummary+(review?"（等待人工审核确认后继续下游流程）":""),
            finishedAt:review?undefined:outcome.finishedAt,
          };
          if (outcome.synthesisMarkdown) task.finalConclusionMarkdown = outcome.synthesisMarkdown;
          if (review) task.status = "waiting_approval";
          await persist();
          return review?"stop":"next";
        }};
      },
      failed: async (error,i) => {
        task.status = "failed";
        task.currentStepIndex = i;
        task.steps[i] = {...task.steps[i],status:"failed",finishedAt:new Date().toISOString(),
          error:error instanceof Error?error.message:String(error)};
        await persist();
        return "stop";
      },
      finish: async () => {
        task.status = "completed";
        task.currentStepIndex = Math.max(0,task.steps.length-1);
        await persist();
        this.initialInputsByTask.delete(workKey(projectId,taskId));
      },
    }),{
      path:"experiment",identity:{projectID:projectId,owner:"experiment",ownerID:taskId},
      // An admitted specialist may commit its result. Stop at the next safe
      // boundary so resuming cannot repeat a write whose result was received.
      stop:async()=>{await this.pauseTask(projectId,taskId);},
      completed:()=>task.status==="completed"?"complete":task.status==="waiting_approval"?"waiting_approval":task.status==="failed"?"failed":"paused",
    });
    return task;
  }

  /**
   * Pauses a running or waiting task without losing completed upstream steps.
   */
  async pauseTask(projectId: string, taskId: string): Promise<ResearchWorkflowTaskRecord> {
    this.pausedTaskIds.add(workKey(projectId,taskId));
    const snapshot = await this.dataClient.loadProjectSnapshot(projectId);
    const found = snapshot.tasks.find((t) => t.taskId === taskId);
    if (!found) {
      throw new Error(`找不到研究工作流任务 (${taskId})。`);
    }
    if (found.status === "completed") {
      return found;
    }
    const task = structuredClone(found);
    const idx = task.currentStepIndex;
    if (task.steps[idx] && (task.steps[idx].status === "pending" || task.steps[idx].status === "running")) {
      task.steps[idx] = { ...task.steps[idx], status: "paused" };
    }
    task.status = "paused";
    task.updatedAt = new Date().toISOString();
    return this.persistTaskAndSyncExperiment(projectId, task);
  }

  /**
   * Resumes a paused workflow task from its saved `currentStepIndex`.
   */
  async resumeTask(
    projectId: string,
    taskId: string,
    options?: { ai?: OrchestratorAIAdapter },
  ): Promise<ResearchWorkflowTaskRecord> {
    this.pausedTaskIds.delete(workKey(projectId,taskId));
    const snapshot = await this.dataClient.loadProjectSnapshot(projectId);
    const found = snapshot.tasks.find((t) => t.taskId === taskId);
    if (!found) {
      throw new Error(`找不到研究工作流任务 (${taskId})。`);
    }
    const task = structuredClone(found);
    for (let i = 0; i < task.steps.length; i++) {
      if (task.steps[i].status === "paused") {
        task.steps[i] = { ...task.steps[i], status: "pending" };
      }
    }
    await this.persistTaskAndSyncExperiment(projectId, task);
    return this.runTask(projectId, taskId, options);
  }

  /**
   * Human-in-the-Loop (HITL) approval gate: approves a `waiting_approval` step
   * (recording timestamp, reviewer note, and optional output refinement) and continues execution!
   */
  async approveStep(projectId:string,taskId:string,stepId?:string,approval?:{
      note?:string;reviewer?:string;autoContinue?:boolean;ai?:OrchestratorAIAdapter;
    }):Promise<ResearchWorkflowTaskRecord>{
    let saved:ResearchWorkflowTaskRecord|undefined;
    await runAgentGraph(execution=>({
      path:"experiment",stages:1,maxTurns:turnLimits.experiment,prepare:()=>({execute:async()=>{
        saved=await execution.activity("approval",()=>this.acceptReview(projectId,taskId,stepId,approval));
        return "next" as const;
      }})
    }),{identity:{projectID:projectId,owner:"approval",ownerID:taskId},path:"experiment"});
    // Only the call which committed this approval can continue the task.
    if(!saved){
      const existing=(await this.dataClient.loadProjectSnapshot(projectId)).tasks.find(t=>t.taskId===taskId);
      if(!existing)throw Error("工作流任务不存在。");
      return existing;
    }
    if(approval?.autoContinue!==false&&saved.status!=="completed"){
      return this.runTask(projectId,taskId,{ai:approval?.ai});
    }
    return saved;
  }
  private async acceptReview(
    projectId: string,
    taskId: string,
    stepId?: string,
    approval?: {
      note?: string;
      reviewer?: string;
      autoContinue?: boolean;
      ai?: OrchestratorAIAdapter;
    },
  ): Promise<ResearchWorkflowTaskRecord> {
    const snapshot = await this.dataClient.loadProjectSnapshot(projectId);
    const found = snapshot.tasks.find((t) => t.taskId === taskId);
    if (!found) {
      throw new Error(`找不到研究工作流任务 (${taskId})。`);
    }
    const task = structuredClone(found);
    const targetIdx = stepId
      ? task.steps.findIndex((s) => s.stepId === stepId)
      : task.steps.findIndex((s) => s.status === "waiting_approval");

    if (targetIdx === -1 || task.steps[targetIdx].status !== "waiting_approval" || targetIdx !== task.currentStepIndex) {
      throw new Error("当前没有处于待人工审核（Waiting for Approval）状态的步骤。");
    }

    const now = new Date().toISOString();
    const targetStep = task.steps[targetIdx];
    const reviewerPrefix = approval?.reviewer ? `[${approval.reviewer}] ` : "";
    const note = `${reviewerPrefix}${approval?.note ?? "已人工审核批准，继续下游执行。"}`.trim();

    // If approving an Optimization campaign step, also update humanReview on the saved campaign!
    if (
      targetStep.agentId === "optimization" &&
      targetStep.outputPayload &&
      typeof targetStep.outputPayload.campaignId === "string"
    ) {
      const existingCamp = snapshot.campaigns.find(
        (c) => c.campaignId === targetStep.outputPayload?.campaignId,
      );
      if (existingCamp) {
        await this.dataClient.saveCampaign(projectId, {
          ...existingCamp,
          humanReview: {
            status: "approved",
            reviewer: approval?.reviewer ?? "Researcher",
            note: approval?.note,
            reviewedAt: now,
          },
          updatedAt: now,
        });
      }
    }

    task.steps[targetIdx] = {
      ...targetStep,
      status: "completed",
      approvedAt: now,
      approvalNote: note,
      finishedAt: now,
      provenance: [
        ...targetStep.provenance,
        {
          sourceType: "user-edit",
          sourceId: `approval:${targetStep.stepId}`,
          label: "Human-in-the-Loop Approval",
          timestamp: now,
          note,
        },
      ],
    };
    task.currentStepIndex = Math.min(task.steps.length - 1, targetIdx + 1);
    task.status = targetIdx === task.steps.length - 1 ? "completed" : "pending";
    task.updatedAt = now;

    return this.persistTaskAndSyncExperiment(projectId,task);
  }

  /**
   * Retries a failed step from its saved structured `inputPayload` (with optional JSON patch)
   * while keeping all completed upstream steps intact!
   */
  async retryFailedStep(
    projectId: string,
    taskId: string,
    options?: {
      stepId?: string;
      overrideInputPayload?: Record<string, unknown>;
      ai?: OrchestratorAIAdapter;
    },
  ): Promise<ResearchWorkflowTaskRecord> {
    this.pausedTaskIds.delete(workKey(projectId,taskId));
    const snapshot = await this.dataClient.loadProjectSnapshot(projectId);
    const found = snapshot.tasks.find((t) => t.taskId === taskId);
    if (!found) {
      throw new Error(`找不到研究工作流任务 (${taskId})。`);
    }
    const task = structuredClone(found);
    const failedIdx = options?.stepId
      ? task.steps.findIndex((s) => s.stepId === options.stepId)
      : task.steps.findIndex((s) => s.status === "failed");

    if (failedIdx === -1 || task.steps[failedIdx].status !== "failed" || failedIdx !== task.currentStepIndex) {
      throw new Error("该工作流中没有处于失败（Failed）状态的步骤。");
    }

    const failedStep = task.steps[failedIdx];
    task.steps[failedIdx] = {
      ...failedStep,
      status: "pending",
      error: undefined,
      finishedAt: undefined,
      retryCount: failedStep.retryCount + 1,
      inputPayload: options?.overrideInputPayload
        ? { ...failedStep.inputPayload, ...options.overrideInputPayload }
        : { ...failedStep.inputPayload },
    };
    task.currentStepIndex = failedIdx;
    task.status = "pending";
    task.updatedAt = new Date().toISOString();

    await this.persistTaskAndSyncExperiment(projectId, task);
    return this.runTask(projectId, taskId, { ai: options?.ai });
  }
}

export const experimentOrchestrator = new ExperimentOrchestrator();
