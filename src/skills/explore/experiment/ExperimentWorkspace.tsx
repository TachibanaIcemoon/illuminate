import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import {
  decomposeGoalDeterministically,
  ensureSpecialistExecutorsRegistered,
  experimentOrchestrator,
  structuredAgentBus,
  type OrchestratorAIAdapter,
  type StructuredAgentMessage,
} from "../../../core/agents";
import { useUnifiedProjectData } from "../../../core/data";
import {
  dispatchSkillRouteNavigate,
  subscribeSkillRouteNavigate,
} from "../../../core/routing";
import { skillRegistry, skillRuntime } from "../../../core/skills";
import { Icon, type IconName } from "../../../renderer/components/Icon";
import { useSelectionMotion } from "../../../renderer/app/useSelectionMotion";
import { MarkdownText } from "../../../renderer/components/MarkdownText";
import {
  WorkspaceProjectBar,
  type WorkspaceModuleChromeProps,
} from "../../../renderer/modules/shared/WorkspaceProjectBar";
import {
  EXPERIMENT_SUBPAGE_IDS,
  type ExperimentSubpageID,
  type ResearchWorkflowTaskRecord,
  type SkillExecutionStatus,
  type SkillManifest,
  type UnifiedExperimentRecord,
} from "../../../shared/unified-skills/types";
import { DesignWorkspace } from "../../experiment-subskills/design";
import { GuidedInquiryStudio } from "./GuidedInquiryStudio";
import "./experiment.css";

const LazySeparateWorkspace = lazy(() =>
  import("../../experiment-subskills/separate").then((mod) => ({
    default: mod.SeparateWorkspace,
  })),
);

const LazyOptimizationWorkspace = lazy(() =>
  import("../../experiment-subskills/optimization").then((mod) => ({
    default: mod.OptimizationWorkspace,
  })),
);

export interface ExperimentWorkspaceProps extends WorkspaceModuleChromeProps {
  requestedOutput?: { id:string; namespace:string };
  subpage?: ExperimentSubpageID;
  initialSubpage?: ExperimentSubpageID;
  onSubpageChange?: (subpage: ExperimentSubpageID) => void;
  ai?: OrchestratorAIAdapter;
  onNavigateWorkspace?: (workspace: string, subpageId?: string) => void;
}

const PRIMARY_SUBPAGE_TABS: ReadonlyArray<{
  id: ExperimentSubpageID;
  label: string;
  zhLabel: string;
  icon: IconName;
}> = [
  { id: "overview", label: "Overview", zhLabel: "实验探究", icon: "flask" },
  { id: "design", label: "Design", zhLabel: "配液设计", icon: "compose" },
  { id: "optimization", label: "Optimization", zhLabel: "贝叶斯优化", icon: "chart" },
  { id: "separate", label: "Separate", zhLabel: "分离纯化", icon: "molecule" },
  { id: "history", label: "Research History", zhLabel: "历史记录", icon: "note" },
];

const SUBPAGE_TABS: ReadonlyArray<{
  id: ExperimentSubpageID;
  label: string;
  zhLabel: string;
  icon: IconName;
}> = [
  ...PRIMARY_SUBPAGE_TABS,
  { id: "workflow", label: "Research Workflow", zhLabel: "多智能体流程", icon: "spark" },
  { id: "agents", label: "Agent Management", zhLabel: "智能体管理", icon: "network" },
];

const QUICK_RESEARCH_GOALS: readonly string[] = [
  "帮我研究 HMF 到 DFF 的选择性氧化，考察温度 70-110°C、时间 2-6h",
  "基于当前已定量的 HPLC 产率与选择性数据，执行下一轮多目标贝叶斯优化",
  "设计二苯甲酮光还原首轮 DoE 实验矩阵并规划粗产物 TLC 硅胶柱层析纯化",
  "为当前反应粗产物推荐正相 TLC 洗脱剂配比与快速硅胶柱层析梯度方案",
];

const SPECIALIST_IDS = new Set([
  "literature",
  "design",
  "separate",
  "spectrum",
  "optimization",
]);

function isValidExperimentSubpage(value?: string | null): value is ExperimentSubpageID {
  return Boolean(
    value && (EXPERIMENT_SUBPAGE_IDS as readonly string[]).includes(value),
  );
}

function statusLabel(status: SkillExecutionStatus): string {
  switch (status) {
    case "pending":
      return "Pending · 待执行";
    case "running":
      return "Running · 运行中";
    case "waiting_approval":
      return "Waiting for Approval · 待人工审核";
    case "paused":
      return "Paused · 已暂停";
    case "completed":
      return "Completed · 已完成";
    case "failed":
      return "Failed · 失败可重试";
  }
}

export function ExperimentWorkspace({
  requestedOutput,
  subpage,
  initialSubpage = "overview",
  onSubpageChange,
  ai,
  projectID,
  projects,
  hideProjectBar,
  onCreateProject,
  onOpenProjectWorkspace,
  onNavigateWorkspace,
}: ExperimentWorkspaceProps) {
  const effectiveProjectId =
    projects?.selectedID ?? projectID ?? "default-workspace";

  const [internalSubpage, setInternalSubpage] = useState<ExperimentSubpageID>(() =>
    isValidExperimentSubpage(subpage) ? subpage : initialSubpage,
  );
  const selectionRef = useSelectionMotion("x");
  const activeSubpage = isValidExperimentSubpage(subpage)
    ? subpage
    : internalSubpage;

  const selectSubpage = useCallback(
    (next: ExperimentSubpageID) => {
      setInternalSubpage(next);
      onSubpageChange?.(next);
      dispatchSkillRouteNavigate({ skillId: "experiment", subpageId: next });
    },
    [onSubpageChange],
  );

  // Sync controlled subpage prop & listen to global 3-level sidebar navigation event
  useEffect(() => {
    if (isValidExperimentSubpage(subpage)) {
      setInternalSubpage(subpage);
    }
  }, [subpage]);

  useEffect(() => {
    return subscribeSkillRouteNavigate((detail) => {
      if (
        detail.skillId === "experiment" &&
        isValidExperimentSubpage(detail.subpageId)
      ) {
        setInternalSubpage(detail.subpageId);
        onSubpageChange?.(detail.subpageId);
      } else if (detail.skillId === "design") {
        setInternalSubpage("design");
        onSubpageChange?.("design");
      } else if (detail.skillId === "separate") {
        setInternalSubpage("separate");
        onSubpageChange?.("separate");
      } else if (detail.skillId === "optimization") {
        setInternalSubpage("optimization");
        onSubpageChange?.("optimization");
      }
    });
  }, [onSubpageChange]);

  const {
    snapshot,
    loading,
    error,
    refresh,
    saveExperiment,
    migrateLegacyProjectData,
  } = useUnifiedProjectData(effectiveProjectId);

  const [selectedExperimentId, setSelectedExperimentId] = useState<string>("");
  const [selectedTaskId, setSelectedTaskId] = useState<string>(requestedOutput?.namespace==="workflow"?requestedOutput.id:"");
  const linkedDesign=requestedOutput?.namespace==="design" ? snapshot.designs.find(d=>d.designId===requestedOutput.id) : undefined;
  const linkedSeparation=requestedOutput?.namespace==="separate" ? snapshot.separations.find(d=>d.separationId===requestedOutput.id) : undefined;
  const linkedCampaign=requestedOutput?.namespace==="optimization" ? snapshot.campaigns.find(d=>d.campaignId===requestedOutput.id) : undefined;
  const linkedTask=requestedOutput?.namespace==="workflow" ? snapshot.tasks.find(d=>d.taskId===requestedOutput.id) : undefined;
  const linkedExperiment=(linkedDesign ?? linkedCampaign ?? linkedSeparation ?? linkedTask)?.experimentId;
  useEffect(()=>{if (linkedExperiment) setSelectedExperimentId(linkedExperiment);},[linkedExperiment]);
  const [creatingExperiment, setCreatingExperiment] = useState(false);
  const [newExpTitle, setNewExpTitle] = useState("");
  const [newExpSummary, setNewExpSummary] = useState("");
  const [goalInput, setGoalInput] = useState("");
  const [busyAction, setBusyAction] = useState<string>("");
  const [statusBanner, setStatusBanner] = useState<string>("");
  const [approvalNotes, setApprovalNotes] = useState<Record<string, string>>({});
  const [retryPayloadDrafts, setRetryPayloadDrafts] = useState<Record<string, string>>({});
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});
  const [agentTestOutputs, setAgentTestOutputs] = useState<
    Record<string, { summary: string; json: string; ok: boolean }>
  >({});
  const [busMessages, setBusMessages] = useState<StructuredAgentMessage[]>(() =>
    structuredAgentBus.listMessages({ projectId: effectiveProjectId }),
  );

  useEffect(() => {
    ensureSpecialistExecutorsRegistered(skillRegistry);
  }, []);

  useEffect(() => {
    setBusMessages(structuredAgentBus.listMessages({ projectId: effectiveProjectId }));
    return structuredAgentBus.subscribe((msg) => {
      if (msg.projectId === effectiveProjectId) {
        setBusMessages(structuredAgentBus.listMessages({ projectId: effectiveProjectId }));
      }
    });
  }, [effectiveProjectId]);

  const activeExperiment = useMemo<UnifiedExperimentRecord | undefined>(() => {
    if (!snapshot.experiments.length) return undefined;
    return (
      snapshot.experiments.find((e) => e.experimentId === (selectedExperimentId || linkedExperiment)) ??
      snapshot.experiments[snapshot.experiments.length - 1]
    );
  }, [snapshot.experiments, selectedExperimentId, linkedExperiment]);

  useEffect(() => {
    if (activeExperiment && activeExperiment.experimentId !== selectedExperimentId) {
      setSelectedExperimentId(activeExperiment.experimentId);
    }
  }, [activeExperiment, selectedExperimentId]);

  const activeTask = useMemo<ResearchWorkflowTaskRecord | undefined>(() => {
    if (!snapshot.tasks.length) return undefined;
    if (selectedTaskId) {
      const explicit = snapshot.tasks.find((t) => t.taskId === selectedTaskId);
      if (explicit) return explicit;
    }
    if (activeExperiment) {
      const byExp = [...snapshot.tasks]
        .reverse()
        .find((t) => t.experimentId === activeExperiment.experimentId);
      if (byExp) return byExp;
    }
    return snapshot.tasks[snapshot.tasks.length - 1];
  }, [snapshot.tasks, selectedTaskId, activeExperiment]);

  useEffect(() => {
    if (activeTask && activeTask.taskId !== selectedTaskId) {
      setSelectedTaskId(activeTask.taskId);
    }
  }, [activeTask, selectedTaskId]);

  const previewPlan = useMemo(
    () => !goalInput.trim() ? [] :
      decomposeGoalDeterministically({
        goal: goalInput.trim(),
        snapshot,
        experimentId: activeExperiment?.experimentId,
      }),
    [goalInput, snapshot, activeExperiment?.experimentId],
  );

  // Scoped metrics for active experiment (or whole project if none yet)
  const expDesigns = useMemo(
    () =>
      activeExperiment
        ? snapshot.designs.filter((d) => d.experimentId === activeExperiment.experimentId)
        : snapshot.designs,
    [snapshot.designs, activeExperiment],
  );
  const expSpectra = useMemo(
    () =>
      activeExperiment
        ? snapshot.spectrumResults.filter(
            (s) => !s.experimentId || s.experimentId === activeExperiment.experimentId,
          )
        : snapshot.spectrumResults,
    [snapshot.spectrumResults, activeExperiment],
  );
  const expCampaigns = useMemo(
    () =>
      activeExperiment
        ? snapshot.campaigns.filter(
            (c) => !c.experimentId || c.experimentId === activeExperiment.experimentId,
          )
        : snapshot.campaigns,
    [snapshot.campaigns, activeExperiment],
  );
  const expSeparations = useMemo(
    () =>
      activeExperiment
        ? snapshot.separations.filter(
            (s) => !s.experimentId || s.experimentId === activeExperiment.experimentId,
          )
        : snapshot.separations,
    [snapshot.separations, activeExperiment],
  );

  const totalDoERuns = useMemo(
    () => expDesigns.reduce((acc, d) => acc + d.rows.length, 0),
    [expDesigns],
  );
  const totalQuantSamples = useMemo(
    () => expSpectra.reduce((acc, s) => acc + s.batchSummary.quantifiedCount, 0),
    [expSpectra],
  );
  const bestObservedYield = useMemo(() => {
    const vals = expSpectra
      .map((s) => s.batchSummary.bestYieldPct)
      .filter((v): v is number => typeof v === "number");
    return vals.length ? Math.max(...vals) : undefined;
  }, [expSpectra]);

  const handleCreateExperiment = async () => {
    const title = newExpTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const expId = `exp-${crypto.randomUUID().slice(0, 8)}`;
    const record: UnifiedExperimentRecord = {
      experimentId: expId,
      projectId: effectiveProjectId,
      title,
      reactionSummary: newExpSummary.trim() || title,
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
    await saveExperiment(record);
    setSelectedExperimentId(expId);
    setNewExpTitle("");
    setNewExpSummary("");
    setCreatingExperiment(false);
    setStatusBanner(`已创建实验课题「${title}」（ID: ${expId}）。`);
  };

  const handleLaunchWorkflow = async () => {
    const goal = goalInput.trim();
    if (!goal || busyAction) return;
    setBusyAction("launch");
    setStatusBanner("");
    try {
      const created = await experimentOrchestrator.createTask({
        projectId: effectiveProjectId,
        goal,
        experimentId: activeExperiment?.experimentId,
        experimentTitle: activeExperiment?.title ?? goal.slice(0, 56),
        autoRun: true,
        ai,
      });
      await refresh();
      setSelectedExperimentId(created.experimentId);
      setSelectedTaskId(created.taskId);
      selectSubpage("workflow");
      setStatusBanner(
        created.status === "waiting_approval"
          ? "工作流已执行至人工审核节点（Waiting for Approval），请审阅结构化输出后批准继续。"
          : `工作流「${created.taskId}」状态：${statusLabel(created.status)}`,
      );
    } catch (cause) {
      setStatusBanner(
        `启动工作流失败：${cause instanceof Error ? cause.message : String(cause)}`,
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleWorkflowLifecycleAction = async (
    kind: "run" | "pause" | "resume" | "approve" | "retry",
    stepId?: string,
  ) => {
    if (!activeTask || busyAction) return;
    setBusyAction(`${kind}:${stepId ?? activeTask.taskId}`);
    setStatusBanner("");
    try {
      let updated: ResearchWorkflowTaskRecord;
      if (kind === "run") {
        updated = await experimentOrchestrator.runTask(
          effectiveProjectId,
          activeTask.taskId,
          { ai },
        );
      } else if (kind === "pause") {
        updated = await experimentOrchestrator.pauseTask(
          effectiveProjectId,
          activeTask.taskId,
        );
      } else if (kind === "resume") {
        updated = await experimentOrchestrator.resumeTask(
          effectiveProjectId,
          activeTask.taskId,
          { ai },
        );
      } else if (kind === "approve") {
        const note = stepId ? approvalNotes[stepId] : undefined;
        updated = await experimentOrchestrator.approveStep(
          effectiveProjectId,
          activeTask.taskId,
          stepId,
          { reviewer: "Researcher", note, ai },
        );
      } else {
        let overridePayload: Record<string, unknown> | undefined;
        const draftJson = stepId ? retryPayloadDrafts[stepId]?.trim() : "";
        if (draftJson) {
          overridePayload = JSON.parse(draftJson) as Record<string, unknown>;
        }
        updated = await experimentOrchestrator.retryFailedStep(
          effectiveProjectId,
          activeTask.taskId,
          { stepId, overrideInputPayload: overridePayload, ai },
        );
      }
      await refresh();
      setStatusBanner(`工作流已更新：${statusLabel(updated.status)}`);
    } catch (cause) {
      setStatusBanner(
        `操作失败：${cause instanceof Error ? cause.message : String(cause)}`,
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleMigrateLegacy = async () => {
    if (busyAction) return;
    setBusyAction("migrate");
    try {
      const res = await migrateLegacyProjectData();
      setStatusBanner(
        `已完成非破坏性历史数据迁移：导入 ${res.migratedExperiments} 个历史反应实验、${res.migratedSpectrumBatches} 个 HPLC/光谱定量批次、${res.migratedCampaigns} 个 BO 优化记录（原数据 100% 保留未改动）。`,
      );
    } catch (cause) {
      setStatusBanner(
        `历史数据迁移失败：${cause instanceof Error ? cause.message : String(cause)}`,
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleDirectTestSkill = async (manifest: SkillManifest) => {
    setBusyAction(`test:${manifest.id}`);
    try {
      const hasExec = Boolean(skillRegistry.getExecutor(manifest.id));
      if (!hasExec && manifest.id === "experiment") {
        const plan = decomposeGoalDeterministically({
          goal: QUICK_RESEARCH_GOALS[0],
          snapshot,
          experimentId: activeExperiment?.experimentId,
        });
        setAgentTestOutputs((prev) => ({
          ...prev,
          [manifest.id]: {
            ok: true,
            summary: `Experiment 主控规划器健康就绪，生成 ${plan.length} 步按需调用计划。`,
            json: JSON.stringify(plan, null, 2),
          },
        }));
        return;
      }
      if (!hasExec) {
        dispatchSkillRouteNavigate({
          skillId: manifest.id,
          subpageId: manifest.defaultSubpage,
        });
        onNavigateWorkspace?.(manifest.workspace, manifest.defaultSubpage);
        setAgentTestOutputs((prev) => ({
          ...prev,
          [manifest.id]: {
            ok: true,
            summary: `已发送导航路由事件至 ${manifest.name} (${manifest.route})。`,
            json: JSON.stringify(
              { skillId: manifest.id, route: manifest.route, workspace: manifest.workspace },
              null,
              2,
            ),
          },
        }));
        return;
      }

      const samplePayload: Record<string, unknown> =
        manifest.id === "literature"
          ? { query: "HMF selective oxidation to DFF", limit: 3 }
          : manifest.id === "design"
            ? {
                projectId: effectiveProjectId,
                experimentId: activeExperiment?.experimentId,
                objectiveText: "HMF 选择性氧化首轮筛选 温度 70-110°C 时间 2-6h",
                method: "latin_hypercube",
                sampleCount: 6,
              }
            : manifest.id === "spectrum"
              ? {
                  projectId: effectiveProjectId,
                  experimentId: activeExperiment?.experimentId,
                  title: "Spectrum 连通性测试",
                }
              : manifest.id === "optimization"
                ? {
                    projectId: effectiveProjectId,
                    experimentId: activeExperiment?.experimentId,
                    title: "Optimization 代理模型自检",
                    batchSize: 2,
                  }
                : {
                    projectId: effectiveProjectId,
                    experimentId: activeExperiment?.experimentId,
                    title: "Separate 洗脱体系推荐自检",
                    crudeMassMg: 120,
                  };

      const res = await experimentOrchestrator.stepExecutor.invokeAnyRegisteredSkill({
        skillId: manifest.id,
        action: "health_test",
        payload: samplePayload,
        projectId: effectiveProjectId,
        experimentId: activeExperiment?.experimentId,
        callerId: "user",
      });

      setAgentTestOutputs((prev) => ({
        ...prev,
        [manifest.id]: {
          ok: res.success,
          summary: `${res.summary} (${res.durationMs} ms)`,
          json: JSON.stringify(res.data, null, 2).slice(0, 1800),
        },
      }));
    } catch (cause) {
      setAgentTestOutputs((prev) => ({
        ...prev,
        [manifest.id]: {
          ok: false,
          summary: cause instanceof Error ? cause.message : String(cause),
          json: "",
        },
      }));
    } finally {
      setBusyAction("");
    }
  };

  const navigateExternalSkill = useCallback(
    (targetSkillId: string, targetSubpage?: string) => {
      if (
        targetSkillId === "design" ||
        targetSkillId === "separate" ||
        targetSkillId === "optimization"
      ) {
        selectSubpage(targetSkillId);
        return;
      }
      dispatchSkillRouteNavigate({ skillId: targetSkillId, subpageId: targetSubpage });
      if (targetSkillId === "spectrum") {
        onNavigateWorkspace?.("spectroscopy", targetSubpage ?? "overview");
      } else if (targetSkillId === "literature") {
        onNavigateWorkspace?.("literature", targetSubpage ?? "search");
      }
    },
    [onNavigateWorkspace, selectSubpage],
  );

  const registeredSkills = useMemo(() => skillRegistry.getAll(), []);
  const dependencyHealth = useMemo(() => skillRegistry.validateDependencies(), []);
  const runtimeHistory = useMemo(
    () => skillRuntime.getExecutionHistory(effectiveProjectId),
    [effectiveProjectId, snapshot.updatedAt],
  );

  const isEmbeddedSubskill =
    activeSubpage === "design" ||
    activeSubpage === "separate" ||
    activeSubpage === "optimization";

  return (
    <section
      className="experiment-workspace"
      aria-label="Experiment 实验总控与多智能体工作台"
    >
      {!hideProjectBar && projects && (
        <WorkspaceProjectBar
          title="Experiment"
          command="/experiment"
          icon="flask"
          projects={projects}
          projectID={effectiveProjectId}
          onCreateProject={onCreateProject}
          onOpenProjectWorkspace={onOpenProjectWorkspace}
        />
      )}

      <header className="experiment-header">
        <div className="experiment-header-top">
          <div className="experiment-brand">
            <div className="experiment-brand-text">
              <div className="experiment-brand-title-row">
                <h1 title="Experiment · /experiment">{SUBPAGE_TABS.find((tab) => tab.id === activeSubpage)?.zhLabel}</h1>
                {activeTask && (
                  <span
                    className="exp-status-badge"
                    data-status={activeTask.status}
                  >
                    {statusLabel(activeTask.status)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="experiment-context-controls">
            {activeSubpage !== "overview" && snapshot.experiments.length > 0 && (
              <select
                className="experiment-select"
                aria-label="切换当前活跃实验课题"
                value={activeExperiment?.experimentId ?? ""}
                onChange={(e) => setSelectedExperimentId(e.target.value)}
              >
                {snapshot.experiments.map((exp) => (
                  <option key={exp.experimentId} value={exp.experimentId}>
                    {exp.title}
                  </option>
                ))}
              </select>
            )}
            <details className="focus-details experiment-links">
              <summary>更多</summary>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  onClick={() => selectSubpage("workflow")}
                >
                  多智能体流程
                </button>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  onClick={() => selectSubpage("agents")}
                >
                  智能体状态
                </button>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  onClick={() => navigateExternalSkill("spectrum", "overview")}
                >
                  谱图与 HPLC
                </button>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  onClick={() => setCreatingExperiment((v) => !v)}
                >
                  {creatingExperiment ? "取消新建" : "新建课题记录"}
                </button>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  disabled={Boolean(busyAction)}
                  onClick={() => void handleMigrateLegacy()}
                >
                  导入历史数据
                </button>
              </div>
            </details>
          </div>
        </div>

        {creatingExperiment && (
          <div className="exp-plan-preview" role="region" aria-label="新建实验课题表单">
            <input
              className="exp-input"
              style={{ flex: "1 1 200px" }}
              placeholder="实验课题名称（例如：HMF → DFF 选择性氧化）"
              value={newExpTitle}
              onChange={(e) => setNewExpTitle(e.target.value)}
            />
            <input
              className="exp-input"
              style={{ flex: "2 1 280px" }}
              placeholder="反应式或研究摘要（选填）"
              value={newExpSummary}
              onChange={(e) => setNewExpSummary(e.target.value)}
            />
            <button
              type="button"
              className="button primary-button compact-button"
              disabled={!newExpTitle.trim()}
              onClick={() => void handleCreateExperiment()}
            >
              创建课题
            </button>
            <button
              type="button"
              className="button secondary-button compact-button"
              onClick={() => setCreatingExperiment(false)}
            >
              取消
            </button>
          </div>
        )}

        <nav className="experiment-subnav" role="tablist" aria-label="Experiment 子页面导航">
          {PRIMARY_SUBPAGE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeSubpage === tab.id}
              ref={activeSubpage === tab.id ? selectionRef : undefined}
              data-active={activeSubpage === tab.id}
              className="experiment-subnav-tab"
              onClick={() => selectSubpage(tab.id)}
            >
              <Icon name={tab.icon} size={14} />
              <span title={tab.label}>{tab.zhLabel}</span>
            </button>
          ))}
          {(activeSubpage === "workflow" || activeSubpage === "agents") && (
            <button
              type="button"
              role="tab"
              aria-selected={true}
              data-active={true}
              className="experiment-subnav-tab"
              onClick={() => selectSubpage(activeSubpage)}
            >
              <Icon name={activeSubpage === "workflow" ? "spark" : "network"} size={14} />
              <span>{activeSubpage === "workflow" ? "多智能体流程" : "智能体管理"}</span>
            </button>
          )}
        </nav>
      </header>

      {(statusBanner || error) && (
        <div
          className="exp-inline-notice"
          style={{ margin: "10px 20px 0" }}
          role="status"
        >
          <span>{statusBanner || error}</span>
          <button
            type="button"
            className="button secondary-button compact-button"
            onClick={() => setStatusBanner("")}
          >
            关闭
          </button>
        </div>
      )}

      {requestedOutput?.namespace===activeSubpage && !(linkedDesign || linkedSeparation || linkedCampaign || linkedTask) ? (
        <div className="experiment-body" role="status">{loading ? "正在读取对话结果…" : "当前项目未找到这份记录。请返回原对话核对来源。"}</div>
      ) : isEmbeddedSubskill ? (
        <div className="experiment-body" data-embedded="true">
          <div className="experiment-embedded-host">
            <Suspense
              fallback={
                <div style={{ padding: 24 }} role="status">
                  正在加载实验专职模块…
                </div>
              }
            >
              {activeSubpage === "design" ? (
                <DesignWorkspace
                  initialDesign={linkedDesign?.experimentId===activeExperiment?.experimentId ? linkedDesign : undefined}
                  projectId={effectiveProjectId}
                  experimentId={activeExperiment?.experimentId}
                  ai={ai}
                  onNavigateToSkill={(skillId, subId) =>
                    navigateExternalSkill(skillId, subId)
                  }
                />
              ) : activeSubpage === "separate" ? (
                <LazySeparateWorkspace
                  initialSeparation={linkedSeparation?.experimentId===activeExperiment?.experimentId ? linkedSeparation : undefined}
                  projectId={effectiveProjectId}
                  experimentId={activeExperiment?.experimentId}
                  onNavigateToSkill={(skillId, subId) =>
                    navigateExternalSkill(skillId, subId)
                  }
                />
              ) : (
                <LazyOptimizationWorkspace
                  initialCampaign={linkedCampaign?.experimentId===activeExperiment?.experimentId ? linkedCampaign : undefined}
                  projectId={effectiveProjectId}
                  experimentId={activeExperiment?.experimentId}
                  designs={expDesigns}
                  spectrumResults={expSpectra}
                  campaigns={expCampaigns}
                  embedded={true}
                  onNavigateToSkill={(skillId, subId) =>
                    navigateExternalSkill(skillId, subId)
                  }
                />
              )}
            </Suspense>
          </div>
        </div>
      ) : (
        <div className="experiment-body">
          {activeSubpage === "overview" && (
            <GuidedInquiryStudio
              projectId={effectiveProjectId}
              projects={projects as never}
              ai={ai}
              onNavigateWorkspace={onNavigateWorkspace}
              onSwitchSubpage={(sub) => selectSubpage(sub)}
              onRefreshSnapshot={refresh}
            />
          )}

          {activeSubpage === "workflow" && (
            <>
              <article className="exp-glass-card">
                <div className="exp-card-header">
                  <div>
                    <h2>研究进度</h2>
                    <p>
                      可暂停或继续任务，展开步骤查看依据和审核请求。
                    </p>
                  </div>
                  <div className="exp-btn-row">
                    {snapshot.tasks.length > 0 && (
                      <select
                        className="experiment-select"
                        aria-label="选择研究工作流任务"
                        value={activeTask?.taskId ?? ""}
                        onChange={(e) => setSelectedTaskId(e.target.value)}
                      >
                        {snapshot.tasks.map((t) => (
                          <option key={t.taskId} value={t.taskId}>
                            {t.goal.slice(0, 34)} ({t.status})
                          </option>
                        ))}
                      </select>
                    )}
                    {activeTask?.status === "pending" && (
                      <button
                        type="button"
                        className="button primary-button compact-button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleWorkflowLifecycleAction("run")}
                      >
                        启动执行
                      </button>
                    )}
                    {activeTask?.status === "running" && (
                      <button
                        type="button"
                        className="button secondary-button compact-button"
                        onClick={() => void handleWorkflowLifecycleAction("pause")}
                      >
                        暂停工作流
                      </button>
                    )}
                    {activeTask?.status === "paused" && (
                      <button
                        type="button"
                        className="button primary-button compact-button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleWorkflowLifecycleAction("resume")}
                      >
                        恢复执行
                      </button>
                    )}
                    {activeTask?.status === "failed" && (
                      <button
                        type="button"
                        className="button primary-button compact-button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleWorkflowLifecycleAction("retry")}
                      >
                        重试失败节点
                      </button>
                    )}
                  </div>
                </div>

                {!activeTask ? (
                  <div className="exp-plan-preview">
                    <span>当前项目尚未启动工作流任务，可在上方或 Overview 输入研究目标一键启动：</span>
                    <button
                      type="button"
                      className="button primary-button compact-button"
                      onClick={() => selectSubpage("overview")}
                    >
                      前往启动研究任务
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="exp-plan-preview" style={{ marginBottom: 12 }}>
                      <strong>任务目标：</strong>
                      <span>{activeTask.goal}</span>
                      <span className="exp-status-badge" data-status={activeTask.status}>
                        {statusLabel(activeTask.status)}
                      </span>
                      <span style={{ fontSize: 11.5, color: "var(--exp-muted)" }}>
                        Task ID: {activeTask.taskId} · 选中智能体:{" "}
                        {activeTask.selectedAgents.join(" → ")}
                      </span>
                    </div>

                    <div className="exp-workflow-steps">
                      {activeTask.steps.map((step) => {
                        const expanded = Boolean(expandedStepIds[step.stepId]);
                        return (
                          <div
                            key={step.stepId}
                            className="exp-step-card"
                            data-status={step.status}
                          >
                            <div className="exp-step-top">
                              <div className="exp-step-title-group">
                                <span className="exp-step-index">{step.order}</span>
                                <strong>{step.title}</strong>
                                <code className="experiment-command-pill">
                                  skill:{step.skillId}
                                </code>
                                {step.requiresApproval && (
                                  <span className="exp-tag">HITL 人工审核节点</span>
                                )}
                                {step.retryCount > 0 && (
                                  <span className="exp-tag">已重试 {step.retryCount} 次</span>
                                )}
                              </div>

                              <div className="exp-btn-row">
                                <span
                                  className="exp-status-badge"
                                  data-status={step.status}
                                >
                                  {statusLabel(step.status)}
                                </span>
                                {step.agentId !== "result_synthesis" && (
                                  <button
                                    type="button"
                                    className="button secondary-button compact-button"
                                    onClick={() => navigateExternalSkill(step.skillId)}
                                  >
                                    打开对应工作台
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="button secondary-button compact-button"
                                  aria-expanded={expanded}
                                  onClick={() =>
                                    setExpandedStepIds((prev) => ({
                                      ...prev,
                                      [step.stepId]: !prev[step.stepId],
                                    }))
                                  }
                                >
                                  {expanded ? "收起结构化 JSON" : "检视 JSON & 溯源"}
                                </button>
                              </div>
                            </div>

                            <p style={{ margin: 0, fontSize: 12, color: "var(--exp-muted)" }}>
                              选型依据：{step.rationale}
                            </p>

                            {step.outputSummary && (
                              <p style={{ margin: 0, fontSize: 12.5 }}>
                                <strong>执行摘要：</strong>
                                {step.outputSummary}
                              </p>
                            )}

                            {step.approvalNote && (
                              <p style={{ margin: 0, fontSize: 12, color: "#047857" }}>
                                ✓ 人工审核记录：{step.approvalNote}（{step.approvedAt}）
                              </p>
                            )}

                            {step.status === "waiting_approval" && (
                              <div className="exp-approval-box" role="alert">
                                <strong>
                                  人工审核关卡（Human-in-the-Loop）：请审阅当前节点生成的结构化方案/候选条件（或在完成实验并导入 Spectrum 数据后）点击批准继续下游步骤。
                                </strong>
                                <div className="exp-approval-actions">
                                  <input
                                    className="exp-input"
                                    style={{ flex: "1 1 260px" }}
                                    placeholder="填写审核批注（例如：首轮 8 组实验已完成投料与 HPLC 采样）"
                                    value={approvalNotes[step.stepId] ?? ""}
                                    onChange={(e) =>
                                      setApprovalNotes((prev) => ({
                                        ...prev,
                                        [step.stepId]: e.target.value,
                                      }))
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="button primary-button compact-button"
                                    disabled={Boolean(busyAction)}
                                    onClick={() =>
                                      void handleWorkflowLifecycleAction(
                                        "approve",
                                        step.stepId,
                                      )
                                    }
                                  >
                                    批准并继续执行 (Approve & Continue)
                                  </button>
                                </div>
                              </div>
                            )}

                            {step.status === "failed" && (
                              <div className="exp-approval-box" role="alert">
                                <strong style={{ color: "#b91c1c" }}>
                                  节点执行失败：{step.error || "未知异常"}（已完成的上游步骤结果已完整保留，可直接重试）
                                </strong>
                                <div className="exp-approval-actions">
                                  <input
                                    className="exp-input"
                                    style={{ flex: "1 1 280px" }}
                                    placeholder='可选：输入 JSON 覆盖参数（如 {"sampleCount": 6}），留空则按原输入重试'
                                    value={retryPayloadDrafts[step.stepId] ?? ""}
                                    onChange={(e) =>
                                      setRetryPayloadDrafts((prev) => ({
                                        ...prev,
                                        [step.stepId]: e.target.value,
                                      }))
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="button primary-button compact-button"
                                    disabled={Boolean(busyAction)}
                                    onClick={() =>
                                      void handleWorkflowLifecycleAction(
                                        "retry",
                                        step.stepId,
                                      )
                                    }
                                  >
                                    重试此失败步骤
                                  </button>
                                </div>
                              </div>
                            )}

                            {expanded && (
                              <div className="exp-json-inspector">
                                <div className="exp-json-grid">
                                  <div>
                                    <strong style={{ fontSize: 11.5 }}>
                                      结构化输入 Payload (JSON)
                                    </strong>
                                    <pre className="exp-json-pre">
                                      {JSON.stringify(step.inputPayload, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <strong style={{ fontSize: 11.5 }}>
                                      结构化输出 Payload (JSON)
                                    </strong>
                                    <pre className="exp-json-pre">
                                      {step.outputPayload
                                        ? JSON.stringify(step.outputPayload, null, 2)
                                        : "// 尚未产生输出"}
                                    </pre>
                                  </div>
                                </div>
                                {step.provenance.length > 0 && (
                                  <div style={{ marginTop: 8 }}>
                                    <strong style={{ fontSize: 11.5 }}>
                                      数据溯源链 (Provenance · {step.provenance.length})
                                    </strong>
                                    <pre className="exp-json-pre">
                                      {JSON.stringify(step.provenance, null, 2)}
                                    </pre>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {activeTask.finalConclusionMarkdown && (
                      <div
                        className="exp-glass-card"
                        style={{ marginTop: 14, borderColor: "var(--exp-accent-border)" }}
                      >
                        <MarkdownText text={activeTask.finalConclusionMarkdown} />
                      </div>
                    )}
                  </>
                )}
              </article>

              {busMessages.length > 0 && (
                <article className="exp-glass-card">
                  <div className="exp-card-header">
                    <div>
                      <h3>StructuredAgentBus 实时结构化通信总线日志 ({busMessages.length})</h3>
                      <p>严禁自然语言字符串拼接传参，全部智能体间通信均通过 Schema 校验后的 JSON 信封传输。</p>
                    </div>
                  </div>
                  <pre className="exp-json-pre" style={{ maxHeight: 220 }}>
                    {JSON.stringify(busMessages.slice(-12), null, 2)}
                  </pre>
                </article>
              )}
            </>
          )}

          {activeSubpage === "agents" && (
            <article className="exp-glass-card">
              <div className="exp-card-header">
                <div>
                  <h2>专职智能体与统一技能注册中心 (Agent Management)</h2>
                  <p>
                    实时连接 5 大实验核心专职智能体（Literature、Design、Separate、Spectrum、Optimization）及全部已注册开放技能。依赖图健康校验：
                    <strong>
                      {dependencyHealth.valid
                        ? ` ✓ 全部通过（已检查 ${dependencyHealth.checkedSkillCount} 个技能）`
                        : ` 发现 ${dependencyHealth.issues.length} 项依赖问题`}
                    </strong>
                  </p>
                </div>
              </div>

              <div className="exp-agents-grid">
                {registeredSkills.map((manifest) => {
                  const isSpecialist =
                    SPECIALIST_IDS.has(manifest.id) || manifest.id === "experiment";
                  const hasExec = Boolean(skillRegistry.getExecutor(manifest.id));
                  const testResult = agentTestOutputs[manifest.id];
                  return (
                    <div
                      key={manifest.id}
                      className="exp-agent-card"
                      data-specialist={isSpecialist}
                    >
                      <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                        <div className="exp-step-top">
                          <div className="exp-step-title-group">
                            <strong>{manifest.name}</strong>
                            {manifest.zhName && (
                              <span style={{ fontSize: 12, color: "var(--exp-muted)" }}>
                                {manifest.zhName}
                              </span>
                            )}
                          </div>
                          <span
                            className="exp-status-badge"
                            data-status={manifest.status === "ready" ? "completed" : "running"}
                          >
                            v{manifest.version} · {manifest.status}
                          </span>
                        </div>

                        <p style={{ margin: 0, fontSize: 12, color: "var(--exp-muted)" }}>
                          {manifest.description}
                        </p>

                        <div className="exp-tag-list">
                          <span className="experiment-command-pill">
                            {manifest.commands[0] ?? manifest.route}
                          </span>
                          <span className="exp-tag">category: {manifest.category}</span>
                          <span className="exp-tag">
                            callableBy: {manifest.callableBy.join(", ")}
                          </span>
                          <span className="exp-tag">
                            executor: {hasExec ? "已绑定结构化执行器" : "UI 工作区路由"}
                          </span>
                        </div>

                        {manifest.dependencies && manifest.dependencies.length > 0 && (
                          <div style={{ fontSize: 11.5, color: "var(--exp-muted)" }}>
                            依赖上游：{manifest.dependencies.join(", ")}
                          </div>
                        )}

                        <div className="exp-tag-list">
                          {manifest.capabilities.slice(0, 4).map((cap) => (
                            <span key={cap} className="exp-tag">
                              {cap}
                            </span>
                          ))}
                        </div>

                        {testResult && (
                          <div style={{ marginTop: 4 }}>
                            <div
                              style={{
                                fontSize: 11.5,
                                color: testResult.ok ? "#047857" : "#b91c1c",
                                fontWeight: 600,
                              }}
                            >
                              {testResult.summary}
                            </div>
                            {testResult.json && (
                              <pre className="exp-json-pre" style={{ maxHeight: 120 }}>
                                {testResult.json}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="exp-btn-row" style={{ marginTop: 4 }}>
                        <button
                          type="button"
                          className="button primary-button compact-button"
                          disabled={busyAction === `test:${manifest.id}`}
                          onClick={() => void handleDirectTestSkill(manifest)}
                        >
                          {busyAction === `test:${manifest.id}`
                            ? "调用中…"
                            : "一键测试结构化调用"}
                        </button>
                        <button
                          type="button"
                          className="button secondary-button compact-button"
                          onClick={() =>
                            navigateExternalSkill(manifest.id, manifest.defaultSubpage)
                          }
                        >
                          打开模块
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </article>
          )}

          {activeSubpage === "history" && (
            <>
              <article className="exp-glass-card">
                <div className="exp-card-header">
                  <div>
                    <h2>研究审计历史与历史反应/HPLC 数据非破坏性迁移</h2>
                    <p>
                      所有工作流拆解、专职技能调用回执、人工审核记录与数据溯源时间线均持久化于项目 v2 科学快照中。旧版 ReactionStore 与 HplcStore 数据可一键无损导入（原文件 100% 保持不变）。
                    </p>
                  </div>
                  <div className="exp-btn-row">
                    <button
                      type="button"
                      className="button primary-button compact-button"
                      disabled={busyAction === "migrate"}
                      onClick={() => void handleMigrateLegacy()}
                    >
                      {busyAction === "migrate"
                        ? "正在迁移…"
                        : "一键迁移历史反应与 HPLC 数据"}
                    </button>
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() => void refresh()}
                    >
                      刷新项目快照
                    </button>
                  </div>
                </div>

                {snapshot.migratedFromV1At && (
                  <div className="exp-plan-preview" style={{ marginBottom: 12 }}>
                    <span>
                      ✓ 已于 <strong>{snapshot.migratedFromV1At}</strong> 完成 v1 → v2 非破坏性历史科学数据同步
                    </span>
                  </div>
                )}

                <div className="exp-history-list">
                  {snapshot.tasks.length === 0 &&
                    snapshot.experiments.length === 0 &&
                    runtimeHistory.length === 0 && (
                      <p style={{ margin: 0, fontSize: 12.5, color: "var(--exp-muted)" }}>
                        当前项目暂无历史执行记录。可点击「一键迁移历史反应与 HPLC 数据」或在「研究总览」启动新的实验研究目标。
                      </p>
                    )}

                  {[...snapshot.tasks].reverse().map((task) => (
                    <div key={task.taskId} className="exp-history-item">
                      <div className="exp-step-top">
                        <strong>工作流任务：{task.goal}</strong>
                        <span className="exp-status-badge" data-status={task.status}>
                          {statusLabel(task.status)}
                        </span>
                      </div>
                      <span style={{ fontSize: 11.5, color: "var(--exp-muted)" }}>
                        Task ID: {task.taskId} · Experiment ID: {task.experimentId} · 更新时间:{" "}
                        {task.updatedAt}
                      </span>
                      <div className="exp-tag-list">
                        {task.steps.map((s) => (
                          <span key={s.stepId} className="exp-tag">
                            {s.order}. {s.agentId}: {s.status}
                            {s.provenance.length ? ` (${s.provenance.length} 溯源)` : ""}
                          </span>
                        ))}
                      </div>
                      <div className="exp-btn-row">
                        <button
                          type="button"
                          className="button secondary-button compact-button"
                          onClick={() => {
                            setSelectedTaskId(task.taskId);
                            selectSubpage("workflow");
                          }}
                        >
                          在 Workflow 中查看详情
                        </button>
                      </div>
                    </div>
                  ))}

                  {[...snapshot.experiments].reverse().map((exp) => (
                    <div key={exp.experimentId} className="exp-history-item">
                      <div className="exp-step-top">
                        <strong>实验课题记录：{exp.title}</strong>
                        <span className="exp-tag">v{exp.version}</span>
                      </div>
                      <span style={{ fontSize: 12 }}>{exp.reactionSummary}</span>
                      <span style={{ fontSize: 11.5, color: "var(--exp-muted)" }}>
                        ID: {exp.experimentId} · DoE: {exp.designIds.length} · Spectrum:{" "}
                        {exp.spectrumResultIds.length} · BO: {exp.campaignIds.length} · Separate:{" "}
                        {exp.separationIds.length} · 样本: {exp.samples.length}
                      </span>
                    </div>
                  ))}

                  {runtimeHistory.slice(0, 10).map((rec) => (
                    <div key={rec.executionId} className="exp-history-item">
                      <div className="exp-step-top">
                        <strong>
                          SkillRuntime 执行回执：{rec.skillId}.{rec.action}
                        </strong>
                        <span className="exp-status-badge" data-status={rec.status}>
                          {rec.status}
                        </span>
                      </div>
                      <span style={{ fontSize: 11.5, color: "var(--exp-muted)" }}>
                        Caller: {rec.callerId} · 耗时: {rec.durationMs ?? 0} ms · 时间:{" "}
                        {rec.startedAt}
                      </span>
                    </div>
                  ))}
                </div>
              </article>
            </>
          )}
        </div>
      )}
    </section>
  );
}
