import {agentKernel} from "./runtime/kernel";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearUnifiedDataMemoryCache, unifiedDataClient } from "../data/unifiedDataClient";
import { SkillRegistry } from "../skills/registry/SkillRegistry";
import { SkillRuntime } from "../skills/runtime/SkillRuntime";
import { SkillLifecycleTracker } from "../skills/lifecycle/SkillLifecycle";
import { executeLiteratureSkill } from "../../skills/explore/literature";
import { ExperimentWorkspace } from "../../skills/explore/experiment";
import {
  EXPERIMENT_SUBPAGE_IDS,
  type SpectrumQuantPayload,
} from "../../shared/unified-skills/types";
import {
  ExperimentOrchestrator,
  StructuredAgentBus,
  decomposeGoalDeterministically,
} from "./index";

describe("ExperimentOrchestrator — Smart Decomposition, Structured JSON Handoff & Lifecycle State Machine", () => {
  let registry: SkillRegistry;
  let lifecycle: SkillLifecycleTracker;
  let runtime: SkillRuntime;
  let bus: StructuredAgentBus;
  let orchestrator: ExperimentOrchestrator;

  beforeEach(() => {
    clearUnifiedDataMemoryCache();
    registry = new SkillRegistry({ preloadDefaults: true });
    registry.setExecutor("literature", executeLiteratureSkill);
    lifecycle = new SkillLifecycleTracker();
    runtime = new SkillRuntime(registry, lifecycle);
    bus = new StructuredAgentBus();
    orchestrator = new ExperimentOrchestrator({
      registry,
      runtime,
      bus,
      dataClient: unifiedDataClient,
    });
  });

  it("selectively decomposes tasks based on user intent and project data state without firing irrelevant agents", async () => {
    const emptySnapshot = await unifiedDataClient.loadProjectSnapshot("proj-selective");

    // 1. Focused DoE + Purification request -> ONLY design + separate + result_synthesis
    const focused = decomposeGoalDeterministically({
      goal: "帮我设计首轮 DoE 实验矩阵并规划粗产物 TLC 硅胶柱层析纯化梯度",
      snapshot: emptySnapshot,
    });
    expect(focused.map((s) => s.agentId)).toEqual(["design", "separate", "result_synthesis"]);

    // 2. Broad research goal when NO data exists yet -> literature -> design (HITL approval) -> result_synthesis
    const broadCold = decomposeGoalDeterministically({
      goal: "帮我研究 HMF 到 DFF 的选择性氧化",
      snapshot: emptySnapshot,
    });
    expect(broadCold.map((s) => s.agentId)).toEqual(["literature", "design", "result_synthesis"]);
    expect(broadCold.find((s) => s.agentId === "design")?.requiresApproval).toBe(true);

    // 3. Broad research goal once high-yield HPLC/Spectrum data exists -> spectrum -> optimization (HITL) -> separate -> result_synthesis
    const seededSpec: SpectrumQuantPayload = {
      spectrumResultId: "spec-1",
      projectId: "proj-selective",
      experimentId: "exp-1",
      title: "HMF 第一轮 HPLC 定量",
      modality: "hplc",
      baselineMethod: "asls",
      pipelineCompletedStages: ["import", "quantification", "batch_analysis"],
      calibrations: [],
      samples: [
        {
          sampleId: "EXP-R1-001",
          sampleName: "EXP-R1-001",
          sourceFileName: "001.pdf",
          vendorFormat: "agilent_chemstation_pdf",
          conditionValues: { temperatureC: 90, durationMin: 180 },
          peaks: [],
          metrics: { yieldPct: 78.5, selectivityPct: 93.1 },
          qcWarnings: [],
        },
      ],
      batchSummary: {
        sampleCount: 1,
        quantifiedCount: 1,
        outlierCount: 0,
        bestSampleId: "EXP-R1-001",
        bestYieldPct: 78.5,
        bestSelectivityPct: 93.1,
      },
      createdAt: "2026-12-10T09:00:00.000Z",
      warnings: [],
    };
    const withDataSnapshot = await unifiedDataClient.saveSpectrumResult("proj-selective", seededSpec);

    const broadWithData = decomposeGoalDeterministically({
      goal: "帮我研究 HMF 到 DFF 的选择性氧化",
      snapshot: withDataSnapshot,
      experimentId: "exp-1",
    });
    expect(broadWithData.map((s) => s.agentId)).toEqual([
      "spectrum",
      "optimization",
      "separate",
      "result_synthesis",
    ]);
    expect(broadWithData.find((s) => s.agentId === "optimization")?.requiresApproval).toBe(true);

    // 4. DeepSeek JSON AI planner support
    const mockAI = {
      generate: vi.fn(async () =>
        JSON.stringify({
          steps: [
            { agentId: "separate", rationale: "用户仅需要提纯指导", requiresApproval: false },
          ],
        }),
      ),
    };
    const aiTask = await orchestrator.createTask({
      projectId: "proj-selective",
      goal: "给粗品推荐过柱子洗脱剂",
      ai: mockAI,
    });
    expect(mockAI.generate).toHaveBeenCalledOnce();
    expect(aiTask.selectedAgents).toEqual(["separate", "result_synthesis"]);
  });

  it("enforces HITL waiting_approval gate after Design and completes full 5-agent structured JSON handoff", async () => {
    // Rejects raw string payloads on StructuredAgentBus
    expect(() =>
      bus.publish({
        taskId: "t",
        stepId: "s",
        projectId: "p",
        experimentId: "e",
        fromAgent: "experiment",
        toSkillId: "design",
        action: "generate_plan",
        direction: "request",
        payload: "raw natural language string" as unknown as Record<string, unknown>,
        provenance: [],
      }),
    ).toThrow();

    const task = await orchestrator.createTask({
      projectId: "proj-hmf",
      experimentId: "exp-hmf-closed-loop",
      goal: "帮我研究 HMF 到 DFF 的选择性氧化，考察温度 70-110°C、时间 60-240 min",
      selectedAgents: [
        "literature",
        "design",
        "spectrum",
        "optimization",
        "separate",
        "result_synthesis",
      ],
      approvalGates: ["design", "optimization"],
      autoRun: true,
    });

    // Should execute Literature (completed) -> Design (generated output & parked at waiting_approval!)
    expect(task.status).toBe("waiting_approval");
    expect(task.steps[0].agentId).toBe("literature");
    expect(task.steps[0].status).toBe("completed");
    expect(task.steps[1].agentId).toBe("design");
    expect(task.steps[1].status).toBe("waiting_approval");
    expect(task.steps[1].outputPayload).toBeDefined();
    const designRows = (task.steps[1].outputPayload?.rows ?? []) as Array<{
      sampleId: string;
      factorValues: Record<string, number | string>;
    }>;
    expect(designRows.length).toBeGreaterThanOrEqual(4);

    // Simulate chemist running the lab experiment & uploading quantified Spectrum yields for those Design sampleIds!
    await unifiedDataClient.saveSpectrumResult("proj-hmf", {
      spectrumResultId: "spec-hmf-lab",
      projectId: "proj-hmf",
      experimentId: "exp-hmf-closed-loop",
      title: "HMF → DFF 首轮实测 HPLC",
      modality: "hplc-dad",
      baselineMethod: "asls",
      pipelineCompletedStages: ["import", "peak_integration", "calibration", "quantification"],
      calibrations: [],
      samples: designRows.slice(0, 4).map((row, idx) => ({
        sampleId: row.sampleId,
        sampleName: row.sampleId,
        sourceFileName: `${row.sampleId}.ch.csv`,
        vendorFormat: "agilent_ch_csv",
        conditionValues: row.factorValues,
        peaks: [],
        metrics: {
          yieldPct: 58 + idx * 9.5,
          selectivityPct: 88 + idx * 2.1,
          conversionPct: 65 + idx * 8.2,
        },
        qcWarnings: [],
      })),
      batchSummary: {
        sampleCount: 4,
        quantifiedCount: 4,
        outlierCount: 0,
        bestSampleId: designRows[3].sampleId,
        bestYieldPct: 86.5,
        bestSelectivityPct: 94.3,
      },
      createdAt: "2026-12-10T10:00:00.000Z",
      warnings: [],
    });

    // Calling runTask directly while waiting_approval must NOT bypass the human approval gate!
    const stillWaiting = await orchestrator.runTask("proj-hmf", task.taskId);
    expect(stillWaiting.status).toBe("waiting_approval");

    // Approve Design step -> runs Spectrum -> Optimization (parks at second HITL approval gate!)
    const afterDesignApproval = await orchestrator.approveStep(
      "proj-hmf",
      task.taskId,
      task.steps[1].stepId,
      { reviewer: "Prof. Wang", note: "首轮 SOP 已完成实验室投料与 HPLC 采样" },
    );
    expect(afterDesignApproval.steps[1].status).toBe("completed");
    expect(afterDesignApproval.steps[1].approvedAt).toBeDefined();
    expect(afterDesignApproval.steps[2].agentId).toBe("spectrum");
    expect(afterDesignApproval.steps[2].status).toBe("completed");
    expect(afterDesignApproval.steps[3].agentId).toBe("optimization");
    expect(afterDesignApproval.steps[3].status).toBe("waiting_approval");

    // Verify structured JSON handoff joined Design factors + Spectrum yields into Optimization observations!
    const optInputObs = afterDesignApproval.steps[3].inputPayload.observations as Array<{
      sampleId: string;
      outputs: Record<string, number>;
    }>;
    expect(optInputObs).toHaveLength(4);
    expect(optInputObs[3].sampleId).toBe(designRows[3].sampleId);
    expect(optInputObs[3].outputs.yieldPct).toBeCloseTo(86.5);

    // Approve Optimization step -> runs Separate -> result_synthesis -> completed!
    const completedTask = await orchestrator.approveStep(
      "proj-hmf",
      task.taskId,
      afterDesignApproval.steps[3].stepId,
      { reviewer: "Prof. Wang", note: "批准下一轮 BO 推荐条件并进入产物纯化" },
    );
    expect(completedTask.status).toBe("completed");
    expect(completedTask.steps.every((s) => s.status === "completed")).toBe(true);
    expect(completedTask.finalConclusionMarkdown).toContain("86.5%");
    expect(completedTask.finalConclusionMarkdown).toContain("Hexane / EtOAc");

    // Verify all domain artifacts & approved humanReview were persisted to UnifiedProjectScientificSnapshot
    const finalSnap = await unifiedDataClient.loadProjectSnapshot("proj-hmf");
    expect(finalSnap.designs.length).toBe(1);
    expect(finalSnap.spectrumResults.length).toBe(1);
    expect(finalSnap.campaigns.length).toBe(1);
    expect(finalSnap.campaigns[0].humanReview.status).toBe("approved");
    expect(finalSnap.separations.length).toBe(1);
    expect(finalSnap.tasks[0].status).toBe("completed");
    expect(bus.listMessages({ taskId: task.taskId }).length).toBeGreaterThanOrEqual(10);
  });

  it("coalesces concurrent runs, keeps approval boundaries and resumes on a new controller", async()=>{
    const id="graph-review";
    const task=await orchestrator.createTask({
      projectId:id,goal:"验证人工审核的断点",selectedAgents:["design","result_synthesis"],approvalGates:["design"],
    });
    const execute=vi.spyOn(orchestrator.stepExecutor,"executeStep");
    await expect(orchestrator.approveStep(id,task.taskId,task.steps[0].stepId)).rejects.toThrow(/审核/);
    const [first,second]=await Promise.all([orchestrator.runTask(id,task.taskId),orchestrator.runTask(id,task.taskId)]);
    expect(first.status).toBe("waiting_approval");
    expect(second.steps[0].outputPayload).toEqual(first.steps[0].outputPayload);
    expect(execute).toHaveBeenCalledOnce();
    const waiting=agentKernel.list(id).find(v=>v.owner==="experiment")!;
    expect(waiting.state.status).toBe("waiting_approval");
    expect(waiting.events.flatMap(e=>e.type==="handoff"?[e.direction]:[])).toEqual(["request","response"]);
    expect(JSON.stringify(waiting.events)).not.toContain("验证人工审核的断点");
    const restarted=new ExperimentOrchestrator({registry,runtime,bus,dataClient:unifiedDataClient});
    const after=vi.spyOn(restarted.stepExecutor,"executeStep");
    await expect(restarted.retryFailedStep(id,task.taskId,{stepId:first.steps[0].stepId})).rejects.toThrow(/失败/);
    await expect(restarted.approveStep(id,task.taskId,first.steps[1].stepId)).rejects.toThrow(/审核/);
    expect((await restarted.resumeTask(id,task.taskId)).status).toBe("waiting_approval");
    expect(after).not.toHaveBeenCalled();
    const completed=await restarted.approveStep(id,task.taskId,first.steps[0].stepId);
    expect(completed.status).toBe("completed");
    expect(after).toHaveBeenCalledOnce();
    expect(after.mock.calls[0][0].agentId).toBe("result_synthesis");
    expect(agentKernel.list(id).some(v=>v.owner==="approval"&&v.state.status==="complete")).toBe(true);
    expect(agentKernel.list(id).some(v=>v.owner==="experiment"&&v.state.status==="complete"&&v.events.some(e=>e.type==="plan"&&e.first===1))).toBe(true);
  });

  it("parks on cancellation before a skill, without replaying its completed predecessor",async()=>{
    const cancel=new AbortController(), id="graph-stop";
    const execute=vi.spyOn(orchestrator.stepExecutor,"executeStep");
    const unsubscribe=orchestrator.subscribe(record=>{
      if(record.steps[0].status==="completed")cancel.abort();
    });
    const task=await orchestrator.createTask({
      projectId:id,goal:"测试中止下游步骤",selectedAgents:["design","result_synthesis"],approvalGates:[],
      autoRun:true,signal:cancel.signal,
    });
    unsubscribe();
    expect(task.status).toBe("paused");
    expect(task.currentStepIndex).toBe(1);
    expect(execute).toHaveBeenCalledOnce();
    expect((await orchestrator.resumeTask(id,task.taskId)).status).toBe("completed");
    expect(execute.mock.calls.map(([req])=>req.agentId)).toEqual(["design","result_synthesis"]);
  });

  it("supports cooperative pause/resume and failure recovery/retry without re-running completed upstream steps", async () => {
    let designCallCount = 0;
    let spectrumAttempts = 0;

    const originalDesignExec = registry.getExecutor("design");
    registry.setExecutor("design", async (action, payload, ctx) => {
      designCallCount++;
      if (originalDesignExec) {
        return originalDesignExec(action, payload, ctx);
      }
      const { executeDesignSkill } = await import(
        "../../skills/experiment-subskills/design/executor"
      );
      return executeDesignSkill(action, payload, ctx);
    });

    registry.setExecutor("spectrum", async (action, payload) => {
      spectrumAttempts++;
      if (spectrumAttempts === 1 && !payload.calibrationFixed) {
        throw new Error("缺少内标物保留时间校准窗口，定量中断");
      }
      const now = new Date().toISOString();
      return {
        success: true,
        skillId: "spectrum",
        action,
        status: "completed",
        data: {
          spectrumResultId: "spec-recovered",
          projectId: "proj-retry",
          experimentId: "exp-retry",
          title: "重试后成功定量",
          modality: "hplc",
          baselineMethod: "asls",
          pipelineCompletedStages: ["import", "quantification"],
          calibrations: [],
          samples: [],
          batchSummary: { sampleCount: 4, quantifiedCount: 4, outlierCount: 0, bestYieldPct: 81.2 },
          createdAt: now,
          warnings: [],
        },
        summary: "重试定量成功",
        provenance: [],
        startedAt: now,
        finishedAt: now,
        durationMs: 5,
      };
    });

    // 1. Create task without autoRun, pause it, then resume
    const created = await orchestrator.createTask({
      projectId: "proj-retry",
      experimentId: "exp-retry",
      goal: "测试暂停恢复与失败重试",
      selectedAgents: ["design", "spectrum", "result_synthesis"],
      approvalGates: [],
      autoRun: false,
    });
    expect(created.status).toBe("pending");

    const paused = await orchestrator.pauseTask("proj-retry", created.taskId);
    expect(paused.status).toBe("paused");
    expect(paused.steps[0].status).toBe("paused");

    // 2. Resume -> Design succeeds (callCount = 1), Spectrum fails on attempt 1!
    const failed = await orchestrator.resumeTask("proj-retry", created.taskId);
    expect(failed.status).toBe("failed");
    expect(designCallCount).toBe(1);
    expect(failed.steps[0].status).toBe("completed");
    expect(failed.steps[0].outputPayload).toBeDefined();
    expect(failed.steps[1].status).toBe("failed");
    expect(failed.steps[1].error).toContain("缺少内标物保留时间校准窗口");
    expect(failed.steps[1].retryCount).toBe(0);

    // 3. Retry failed Spectrum step with patched JSON input -> Design is NOT re-executed (still 1)!
    const recovered = await orchestrator.retryFailedStep("proj-retry", created.taskId, {
      overrideInputPayload: { calibrationFixed: true },
    });
    expect(recovered.status).toBe("completed");
    expect(designCallCount).toBe(1);
    expect(spectrumAttempts).toBe(2);
    expect(recovered.steps[1].retryCount).toBe(1);
    expect(recovered.steps[1].status).toBe("completed");
    expect(recovered.steps[2].status).toBe("completed");
    expect(recovered.finalConclusionMarkdown).toContain("81.2%");
  });

  it("renders all 7 Level-3 subpages of ExperimentWorkspace cleanly without SSR or hydration errors", () => {
    for (const subpage of EXPERIMENT_SUBPAGE_IDS) {
      const html = renderToStaticMarkup(
        createElement(ExperimentWorkspace, {
          projectID: "proj-ssr",
          subpage,
          hideProjectBar: true,
        }),
      );
      expect(html).toContain("/experiment");
      expect(html.length).toBeGreaterThan(200);
    }
  });
});
