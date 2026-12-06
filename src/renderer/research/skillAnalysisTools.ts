import { z } from "zod";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import { previewOptimizationInput } from "../../shared/reaction/optimizer";
import { previouslyDesigned, previewProjectRound, type ReactionProject } from "../../shared/reaction/project";
import { designRequest } from "../../shared/reaction/schema";
import { screenSpace } from "../../shared/reaction/space";
import { boundedJSON, argumentString, summarizeReactionProject } from "./context";
import { executeHplcTool, isHplcToolName, type HplcToolExecutionContext } from "./hplcTools";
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
    const { metadata, dataset } = await loadMoleculeProject(scopedMoleculeProjectStore(defaultMoleculeProjectStore(), conversation.projectID), id);
    signal.throwIfAborted();
    const mode = call.arguments.mode ?? "structure";
    if (mode === "structure")
      return buildMoleculeContext(dataset, { projectTitle: metadata.title, frameIndex: 0, selectedSerials: [] });
    const info = { name: metadata.title, loadedFrames: dataset.frames.length, sampling: dataset.sampling, unit: lengthUnitLabel(dataset) };
    if (mode === "trajectory") {
      const points = trajectoryMetrics(dataset);
      signal.throwIfAborted();
      return boundedJSON({ ...info, alignment: "以第一帧为参考，纳入所有载入原子", points });
    }
    if (mode !== "cv") throw new Error("mode 支持 structure、trajectory 或 cv。");
    const { definition, error } = cvDefinitionFromToolArguments(call.arguments, dataset, []);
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
