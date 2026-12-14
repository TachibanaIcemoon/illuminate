import { z } from "zod";
import { buildHplcBackfillCommands, ensurePhotoreactionCalibrations } from "../../shared/reaction/hplc-bridge";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import { previewOptimizationInput } from "../../shared/reaction/optimizer";
import { photoreactionTemplate } from "../../shared/reaction/photoreaction-bo";
import { previouslyDesigned, previewProjectRound, type ReactionProject } from "../../shared/reaction/project";
import { designRequest } from "../../shared/reaction/schema";
import { screenSpace } from "../../shared/reaction/space";
import { boundedJSON, argumentString, summarizeReactionProject } from "./context";
import { executeHplcTool, isHplcToolName, resolveHplcClient, type HplcToolExecutionContext } from "./hplcTools";
import type { ResearchConversation, ResearchToolCall } from "./types";

const limitedRank = previewOptimizationInput.extend({ count: z.number().int().min(1).max(12) });
const boundAssetID = (call: ResearchToolCall, conversation: ResearchConversation, kind: "reaction" | "wavefunction" | "molecule") => {
  if (call.arguments.id === undefined && conversation.context?.kind === kind) return conversation.context.sourceID;
  return argumentString(call, "id");
};

export async function executeSkillAnalysisTool(
  call: ResearchToolCall,
  conversation: ResearchConversation,
  reactionAPI: ReactionAPI | undefined,
  signal: AbortSignal,
  hplcContext?: HplcToolExecutionContext,
): Promise<string> {
  signal.throwIfAborted();
  if (isHplcToolName(call.tool)) {
    return executeHplcTool(call, conversation, hplcContext ?? {}, signal);
  }
  if (call.tool === "analyze_molecule") {
    const id = boundAssetID(call, conversation, "molecule");
    const [{ defaultMoleculeProjectStore, loadMoleculeProject }, { scopedMoleculeProjectStore },
      { trajectoryMetrics }, { computeCVSeries }, { buildMoleculeContext, cvDefinitionFromToolArguments },
      { lengthUnitLabel }] = await Promise.all([
      import("../molecule/projectStore"), import("../molecule/scopedProjectStore"), import("../molecule/analysis"),
      import("../molecule/collectiveVariables"), import("../molecule/molecularAssistant"), import("../molecule/types"),
    ]);
    const { activeTrajectory, prepareTrajectoryView } = await import("../molecule/trajectoryCommands");
    const { applyTypeMapping, restoreMoleculeDisplay } = await import("../molecule/moleculeView");
    const mode = call.arguments.mode ?? "structure";
    signal.throwIfAborted();
    const view = activeTrajectory(conversation.projectID,id);
    if (mode === "view") {
      if (conversation.mode !== "workspace") throw Error("只读模式下不能修改轨迹显示。");
      if (!view || conversation.context?.kind !== "molecule" || conversation.context.sourceID !== id)
        throw Error("请先打开绑定的轨迹结果，在对应视图右侧继续操作。");
      const patch = prepareTrajectoryView(view,call.arguments);
      signal.throwIfAborted();
      view.apply(patch);
      return JSON.stringify(patch.receipt);
    }
    const store = scopedMoleculeProjectStore(defaultMoleculeProjectStore(), conversation.projectID);
    const state = view ?? await store.getProjectState(id);
    const display = view?.display ?? restoreMoleculeDisplay(state?.display);
    const stored = view ? undefined : await loadMoleculeProject(store,id);
    const dataset = view?.dataset ?? applyTypeMapping(stored!.dataset,display.typeMapping);
    const title = stored?.metadata.title ?? conversation.context?.title ?? dataset.title;
    const selected = Array.isArray(state?.selectedSerials) ? state.selectedSerials.filter(Number.isSafeInteger).slice(0,8) : [];
    const frameIndex = typeof state?.frameIndex==="number" && Number.isInteger(state.frameIndex) ? state.frameIndex : 0;
    signal.throwIfAborted();
    if (mode === "structure")
      return buildMoleculeContext(dataset, { projectTitle: title, frameIndex, selectedSerials: selected, display });
    const info = { name: title, loadedFrames: dataset.frames.length, sampling: dataset.sampling, unit: lengthUnitLabel(dataset) };
    if (mode === "trajectory") {
      const points = trajectoryMetrics(dataset);
      signal.throwIfAborted();
      return boundedJSON({ ...info, alignment: "以第一帧为参考，纳入所有载入原子", points });
    }
    if (mode !== "cv") throw new Error("mode 支持 structure、trajectory 或 cv。");
    const { definition, error } = cvDefinitionFromToolArguments(call.arguments, dataset, selected);
    if (!definition) throw new Error(error ?? "集体变量参数无效。");
    const [result] = computeCVSeries(dataset, [definition]);
    signal.throwIfAborted();
    return boundedJSON({ ...info, series: result });
  }

  if (call.tool === "analyze_volume") {
    const id = boundAssetID(call, conversation, "wavefunction");
    const [{ listDocuments }, { runWavefunctionWorker }] = await Promise.all([
      import("../workbench/persistence"), import("../wavefunction/documents"),
    ]);
    const documents = await listDocuments<import("../wavefunction/documents").WavefunctionDocument>("wavefunction", conversation.projectID);
    const document = documents.find((item) => item.id === id);
    if (!document) throw new Error("当前项目没有此体数据。");
    const { parsed } = document;
    if (parsed.type !== "volume") throw new Error("请在波函数工作区先生成网格，再对场进行分析。");
    const field = z.number().int().min(0).max(parsed.volume.fields.length - 1).parse(call.arguments.field ?? 0);
    const axis = z.number().int().min(0).max(2).parse(call.arguments.axis ?? 2);
    signal.throwIfAborted();
    const results = await runWavefunctionWorker({
      action: "analyze", volume: parsed.volume, field, axis,
    }, signal);
    return boundedJSON({ source: parsed.volume.source, name: document.title, field, axis, results });
  }

  if (!reactionAPI) throw new Error("当前桌面程序未提供反应项目接口。");
  if (call.tool === "list_reaction_projects") {
    const result = await reactionAPI.list();
    signal.throwIfAborted();
    return boundedJSON(result.projects);
  }

  if (call.tool === "create_photoreaction_bo_project") {
    if (conversation.mode !== "workspace") {
      throw new Error("创建二苯甲酮光还原多目标 BO 项目需要「工作区内修改」权限模式。");
    }
    const customName =
      typeof call.arguments.name === "string" && call.arguments.name.trim()
        ? argumentString(call, "name", 180)
        : undefined;
    const created = await reactionAPI.create({
      ...photoreactionTemplate,
      ...(customName ? { name: customName } : {}),
    });
    signal.throwIfAborted();
    const latestRun = created.optimizationRuns.at(-1);
    return boundedJSON({
      projectId: created.id,
      name: created.name,
      revision: created.revision,
      reaction: created.reaction,
      chemicalSpace: {
        factorCount: created.space.factors.length,
        factors: created.space.factors.map((factor) => ({
          key: factor.key,
          label: factor.label,
          levels: factor.levels,
        })),
        rules: created.space.rules,
      },
      calibrationCount: created.curves.length,
      batchCount: created.batches.length,
      resultCount: created.results.length,
      initialOptimization: latestRun
        ? {
            runId: latestRun.id,
            strategy: latestRun.strategy,
            trainingConditions: latestRun.trainingConditions,
            modelConditions: latestRun.modelConditions,
            objectives: latestRun.input.objectives,
            recommendations: latestRun.recommendations,
          }
        : null,
      message: `已创建二苯甲酮光还原多目标贝叶斯优化项目「${created.name}」（id=${created.id}），内置 6 维光化学空间、${created.curves.length} 条外标校准曲线、${created.results.length} 组初始 DoE 基线及首轮 GP-EI 推荐。`,
    });
  }

  if (call.tool === "backfill_hplc_to_reaction") {
    if (conversation.mode !== "workspace") {
      throw new Error("将 HPLC 定量结果回填到反应项目需要「工作区内修改」权限模式。");
    }
    const hplcClient = resolveHplcClient(hplcContext?.hplcAPI);
    if (!hplcClient) {
      throw new Error("当前桌面程序未提供 HPLC 批次接口。");
    }

    let reactionProjectId: string;
    if (typeof call.arguments.reactionProjectId === "string" && call.arguments.reactionProjectId.trim()) {
      reactionProjectId = argumentString(call, "reactionProjectId", 200);
    } else if (typeof call.arguments.id === "string" && call.arguments.id.trim()) {
      reactionProjectId = argumentString(call, "id", 200);
    } else if (conversation.context?.kind === "reaction" && conversation.context.sourceID) {
      reactionProjectId = conversation.context.sourceID;
    } else {
      const listed = await reactionAPI.list();
      signal.throwIfAborted();
      if (!listed.projects.length) {
        throw new Error("当前没有可用的反应项目，请先调用 create_photoreaction_bo_project 或在 /reaction 中新建项目。");
      }
      reactionProjectId = listed.projects[0].id;
    }

    let currentProject = await reactionAPI.get(reactionProjectId);
    signal.throwIfAborted();

    let hplcBatchId: string;
    if (typeof call.arguments.hplcBatchId === "string" && call.arguments.hplcBatchId.trim()) {
      hplcBatchId = argumentString(call, "hplcBatchId", 200);
    } else if (conversation.context?.kind === "hplc" && conversation.context.sourceID) {
      hplcBatchId = conversation.context.sourceID;
    } else {
      const hplcList = await hplcClient.list();
      signal.throwIfAborted();
      if (!hplcList.length) {
        throw new Error("当前尚无已导入的 HPLC 批次，请先在 /hplc 导入色谱数据包。");
      }
      hplcBatchId = hplcList[0].id;
    }

    const hplcBatch = await hplcClient.get(hplcBatchId);
    signal.throwIfAborted();

    const activeBatches = currentProject.batches.filter((item) => item.status !== "cancelled");
    if (!activeBatches.length) {
      throw new Error("目标反应项目中没有可回填的实验批次，请先在实验设计页面创建批次。");
    }

    let reactionBatchId: string;
    if (typeof call.arguments.reactionBatchId === "string" && call.arguments.reactionBatchId.trim()) {
      reactionBatchId = argumentString(call, "reactionBatchId", 200);
      if (!activeBatches.some((item) => item.id === reactionBatchId)) {
        throw new Error(`目标反应项目中找不到批次 ${reactionBatchId}（或该批次已取消）。`);
      }
    } else {
      const quantifiedIds = new Set(currentProject.results.map((item) => item.input.conditionId));
      const preferred =
        [...activeBatches].reverse().find((item) =>
          item.conditions.some((cond) => !quantifiedIds.has(cond.id)),
        ) ?? activeBatches.at(-1)!;
      reactionBatchId = preferred.id;
    }

    const missingCurves = ensurePhotoreactionCalibrations(currentProject, hplcBatch);
    for (const input of missingCurves) {
      signal.throwIfAborted();
      currentProject = await reactionAPI.apply(currentProject.id, currentProject.revision, {
        type: "calibration",
        input,
      });
    }

    const plan = buildHplcBackfillCommands(currentProject, reactionBatchId, hplcBatch);
    for (const command of plan.commands) {
      signal.throwIfAborted();
      currentProject = await reactionAPI.apply(currentProject.id, currentProject.revision, command);
    }

    const updatedBatch = currentProject.batches.find((item) => item.id === reactionBatchId);
    const batchConditionIds = new Set(updatedBatch?.conditions.map((cond) => cond.id) ?? []);
    const latestByCondition = new Map(
      currentProject.results
        .filter((res) => batchConditionIds.has(res.input.conditionId))
        .map((res) => [res.input.conditionId, res]),
    );
    const backfilledResults = (updatedBatch?.conditions ?? [])
      .filter((cond) => latestByCondition.has(cond.id))
      .map((cond) => {
        const res = latestByCondition.get(cond.id)!;
        return {
          conditionNumber: cond.number,
          position: cond.position,
          conditions: cond.values,
          analyte: res.product.analyte,
          yieldPct: res.yieldPct,
          conversionPct: res.conversionPct,
          selectivityPct: res.selectivityPct,
          byproducts: res.byproducts.map((bp) => ({
            analyte: bp.analyte,
            amountMmol: bp.amountMmol,
            concentrationMm: bp.reactionConcentrationMm,
          })),
          flags: res.flags,
        };
      });

    return boundedJSON({
      reactionProjectId: currentProject.id,
      reactionProjectName: currentProject.name,
      reactionBatchId,
      reactionBatchName: updatedBatch?.request.name,
      reactionBatchStatus: updatedBatch?.status,
      hplcBatchId: hplcBatch.id,
      hplcBatchName: hplcBatch.name,
      addedCalibrations: missingCurves.length,
      appliedCommands: plan.commands.length,
      matchedCount: plan.matchedCount,
      skippedSamples: plan.skippedSamples,
      qcWarnings: plan.qcWarnings,
      backfilledResults,
      message: `已将 HPLC 批次「${hplcBatch.name}」的 ${plan.matchedCount} 组定量结果回填至反应项目「${currentProject.name}」批次「${updatedBatch?.request.name ?? reactionBatchId}」。`,
    });
  }

  const id = boundAssetID(call, conversation, "reaction");
  const project: ReactionProject = await reactionAPI.get(id);
  signal.throwIfAborted();
  if (call.tool === "read_reaction_project") return summarizeReactionProject(project);

  const { id: _id, ...parameters } = call.arguments;
  if (call.tool === "screen_reaction_conditions") {
    const result = screenSpace(project.space, designRequest.parse(parameters), previouslyDesigned(project), project.spaceRevision);
    const exclusions = new Map<string, number>();
    for (const row of result.filtered) exclusions.set(row.reason, (exclusions.get(row.reason) ?? 0) + 1);
    return boundedJSON({
      design: result.request, theoretical: result.theoretical, generated: result.generated,
      selectedCount: result.selected.length, exclusions: Object.fromEntries(exclusions), selected: result.selected,
    });
  }
  if (call.tool !== "rank_reaction_conditions") throw new Error("工具未接入。");
  const input = limitedRank.parse(parameters);
  return boundedJSON(previewProjectRound(project, input));
}
