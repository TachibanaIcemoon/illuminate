import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import type { ChatMessage } from "../../shared/models";
import type { IlluminateAPI } from "../../shared/ipc";
import { trajectoryMetrics, type TrajectoryMetric } from "./analysis";
import {
  computeCVSeries,
  type CVDefinition,
  type CVKind,
  type CVSeries,
} from "./collectiveVariables";
import { trajectoryMetricsToCsv } from "./exports";
import {
  buildMoleculeAgentSystemPrompt,
  buildMoleculeContext,
  cvDefinitionFromToolArguments,
  parseLocalWorkspaceCommand,
  parseMoleculeAssistantResponse,
  recentMoleculeMessages,
  resolveLocalCVRequest,
  type MoleculeAIReport,
  type MoleculeToolCall,
} from "./molecularAssistant";
import type { MoleculePlot } from "./plotExports";
import { lengthUnitLabel, type MoleculeDataset } from "./types";
import { AssistantView } from "./analysis/AssistantView";
import { CVEditor } from "./analysis/CVEditor";
import { ExportButtons } from "./analysis/ExportButtons";
import { PlotPreview } from "./analysis/PlotPreview";
import { cvPlot, metricsPlot } from "./analysis/plots";
import type { MoleculeAnalysisState } from "./analysis/state";
import "./moleculeAnalysis.css";

export { emptyMoleculeAnalysisState, restoreMoleculeAnalysisState } from "./analysis/state";
export type { MoleculeAnalysisState } from "./analysis/state";

export interface MoleculeAnalysisPanelProps {
  display?: import("./moleculeView").MoleculeDisplaySettings;
  dataset: MoleculeDataset;
  frameIndex: number;
  selectedSerials: readonly number[];
  analysisIndices?: readonly number[];
  projectTitle: string;
  activeProjectID: string;
  state: MoleculeAnalysisState;
  onStateChange: (next: MoleculeAnalysisState) => void;
  onFrameChange: (index: number) => void;
  onSelectAtoms: (serials: number[]) => void;
  onColoringChange?: (mode: "element" | "chain" | "residue" | "type") => void;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  tab?: "analysis" | "assistant";
  className?: string;
}

type AnalysisSubtab = "trajectory" | "cv";

function id(prefix: string): string {
  const value = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${value}`;
}

function mergeByID<T extends { id: string }>(values: readonly T[], addition: T): T[] {
  const index = values.findIndex((item) => item.id === addition.id);
  if (index < 0) return [...values, addition];
  const result = [...values];
  result[index] = addition;
  return result;
}

function defaultDefinition(kind: CVKind, dataset: MoleculeDataset, selectedSerials: readonly number[]): CVDefinition {
  const available = dataset.atoms.map((atom) => atom.serial);
  const selected = selectedSerials.filter((serial) => available.includes(serial));
  const serial = (index: number) => selected[index] ?? available[index] ?? available[0] ?? 1;
  const definitionID = id("cv");
  switch (kind) {
    case "distance": return { id: definitionID, name: `距离 #${serial(0)}–#${serial(1)}`, kind, atom1: serial(0), atom2: serial(1) };
    case "angle": return { id: definitionID, name: `角度 #${serial(0)}–#${serial(1)}–#${serial(2)}`, kind, atom1: serial(0), atom2: serial(1), atom3: serial(2) };
    case "dihedral": return { id: definitionID, name: `二面角 #${serial(0)}–#${serial(1)}–#${serial(2)}–#${serial(3)}`, kind, atom1: serial(0), atom2: serial(1), atom3: serial(2), atom4: serial(3) };
    case "coordination": return { id: definitionID, name: `CN #${serial(0)}`, kind, atom1: serial(0), cutoff: 2.5, groupA: (selected.length ? selected : [serial(0)]).join(","), groupB: "", nn: 6, mm: 12, d0: 0 };
  }
}

export function MoleculeAnalysisPanel({
  dataset,
  frameIndex,
  display,
  selectedSerials,
  analysisIndices,
  projectTitle,
  activeProjectID,
  state,
  onStateChange,
  onFrameChange,
  onSelectAtoms,
  onColoringChange,
  ai,
  tab = "analysis",
  className,
}: MoleculeAnalysisPanelProps) {
  const [analysisSubtab, setAnalysisSubtab] = useState<AnalysisSubtab>("trajectory");
  const [activeSeriesID, setActiveSeriesID] = useState<string>();
  const [useTimestep, setUseTimestep] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const stateRef = useRef(state);
  const projectRef = useRef(activeProjectID);
  const datasetRef = useRef(dataset);
  const analysisScopeSignature = analysisIndices === undefined
    ? `all:${dataset.atoms.length}`
    : analysisIndices.join(",");
  const analysisScopeRef = useRef(analysisScopeSignature);
  const generationRef = useRef(0);
  const pendingAIGenerationRef = useRef<number | undefined>(undefined);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => { stateRef.current = state; }, [state]);
  useEffect(() => {
    projectRef.current = activeProjectID;
    generationRef.current += 1;
    setAssistantBusy(false);
    setAnalysisBusy(false);
    setStatus("");
    setError("");
    setActiveSeriesID(state.cvSeries[0]?.id);
  }, [activeProjectID]);
  useEffect(() => {
    if (datasetRef.current === dataset && analysisScopeRef.current === analysisScopeSignature) return;
    datasetRef.current = dataset;
    analysisScopeRef.current = analysisScopeSignature;
    generationRef.current += 1;
    setAssistantBusy(false);
    setAnalysisBusy(false);
    setStatus("");
    setError("");
    if (pendingAIGenerationRef.current !== undefined) {
      pendingAIGenerationRef.current = undefined;
      void ai?.cancel();
    }
  }, [ai, analysisScopeSignature, dataset]);
  useEffect(() => () => {
    generationRef.current += 1;
    if (pendingAIGenerationRef.current !== undefined) {
      pendingAIGenerationRef.current = undefined;
      void ai?.cancel();
    }
  }, [ai]);
  useEffect(() => {
    if (tab === "assistant") chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [state.messages.length, state.report, assistantBusy, tab]);

  const commit = useCallback((next: MoleculeAnalysisState) => {
    stateRef.current = next;
    onStateChange(next);
  }, [onStateChange]);
  const update = useCallback((patch: Partial<MoleculeAnalysisState>) => {
    commit({ ...stateRef.current, ...patch });
  }, [commit]);
  const addMessage = useCallback((role: "user" | "assistant", content: string) => {
    update({ messages: [...stateRef.current.messages, { id: id("message"), role, content }] });
  }, [update]);

  const exportError = (message: string) => setError(message);
  const runMetrics = useCallback(async (): Promise<TrajectoryMetric[]> => {
    const requestedProjectID = projectRef.current;
    const requestedDataset = dataset;
    const requestedGeneration = generationRef.current;
    const requestedIndices = analysisIndices === undefined ? undefined : [...analysisIndices];
    const requestedScopeSignature = analysisScopeSignature;
    setAnalysisBusy(true);
    setError("");
    setStatus("正在计算 RMSD 与回转半径…");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      if (projectRef.current !== requestedProjectID || datasetRef.current !== requestedDataset || analysisScopeRef.current !== requestedScopeSignature || generationRef.current !== requestedGeneration) throw new DOMException("项目、数据或分析范围已切换。", "AbortError");
      const metrics = trajectoryMetrics(dataset, requestedIndices);
      if (projectRef.current !== requestedProjectID || datasetRef.current !== requestedDataset || analysisScopeRef.current !== requestedScopeSignature || generationRef.current !== requestedGeneration) throw new DOMException("项目、数据或分析范围已切换。", "AbortError");
      update({ metrics });
      return metrics;
    } finally {
      if (projectRef.current === requestedProjectID && datasetRef.current === requestedDataset && analysisScopeRef.current === requestedScopeSignature && generationRef.current === requestedGeneration) {
        setAnalysisBusy(false);
        setStatus("");
      }
    }
  }, [analysisIndices, analysisScopeSignature, dataset, update]);

  const runCVDefinitions = useCallback(async (definitions: readonly CVDefinition[]): Promise<CVSeries[]> => {
    const requestedProjectID = projectRef.current;
    const requestedDataset = dataset;
    const requestedGeneration = generationRef.current;
    setAnalysisBusy(true);
    setError("");
    setStatus("正在逐帧计算集体变量…");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    try {
      if (projectRef.current !== requestedProjectID || datasetRef.current !== requestedDataset || generationRef.current !== requestedGeneration) throw new DOMException("项目或数据已切换。", "AbortError");
      const series = computeCVSeries(dataset, definitions);
      if (projectRef.current !== requestedProjectID || datasetRef.current !== requestedDataset || generationRef.current !== requestedGeneration) throw new DOMException("项目或数据已切换。", "AbortError");
      return series;
    } finally {
      if (projectRef.current === requestedProjectID && datasetRef.current === requestedDataset && generationRef.current === requestedGeneration) {
        setAnalysisBusy(false);
        setStatus("");
      }
    }
  }, [dataset]);

  const currentSeries = state.cvSeries.find((series) => series.id === activeSeriesID) ?? state.cvSeries[0];
  const analysisAtomCount = analysisIndices?.length ?? dataset.atoms.length;
  const rootClass = ["molecule-analysis", className].filter(Boolean).join(" ");

  if (tab === "assistant") {
    const send = async (event?: FormEvent) => {
      event?.preventDefault();
      const question = stateRef.current.prompt.trim();
      if (!question || assistantBusy) return;
      const generation = ++generationRef.current;
      const projectID = activeProjectID;
      const userMessage: ChatMessage = { id: id("message"), role: "user", content: question };
      const started = { ...stateRef.current, prompt: "", report: undefined,
        messages: [...stateRef.current.messages, userMessage] };
      commit(started);
      setError("");

      const local = resolveLocalCVRequest(question, dataset, selectedSerials, started.cvDefinitions);
      if (local.kind === "clarify") {
        addMessage("assistant", local.message);
        return;
      }
      if (local.kind === "ready") {
        setAnalysisBusy(true);
        setStatus("正在读取本地轨迹并计算曲线…");
        try {
          const [series] = computeCVSeries(dataset, [local.definition]);
          const definitions = local.existingID
            ? started.cvDefinitions
            : mergeByID(started.cvDefinitions, local.definition);
          const allSeries = mergeByID(started.cvSeries, series);
          const plot = cvPlot(series, true);
          const summary = `已根据本地轨迹计算 **${series.name}**，共 ${series.points.length} 个有效帧。${plot.xLabel === "帧" ? "源数据没有物理 timestep，横轴使用帧号。" : "横轴使用源文件 timestep。"}`;
          const report: MoleculeAIReport = { summary, findings: [], chart: plot };
          commit({ ...started, cvDefinitions: definitions, cvSeries: allSeries, report,
            messages: [...started.messages, { id: id("message"), role: "assistant", content: summary }] });
          setActiveSeriesID(series.id);
        } catch (caught) {
          const message = caught instanceof Error ? caught.message : "无法计算该曲线。";
          commit({ ...started, messages: [...started.messages, { id: id("message"), role: "assistant", content: message }] });
        } finally {
          setAnalysisBusy(false);
          setStatus("");
        }
        return;
      }
      const localCommand = parseLocalWorkspaceCommand(question);
      if (localCommand.kind === "clarify") {
        addMessage("assistant", localCommand.message);
        return;
      }
      if (localCommand.kind === "tool") {
        setAssistantBusy(true);
        setStatus(toolStatus(localCommand.call.tool));
        try {
          const result = await executeTool(localCommand.call);
          if (generation !== generationRef.current || projectID !== projectRef.current) return;
          const content = result.plot ? `本地计算已完成：${result.plot.title}。` : result.text;
          const report = result.plot ? { summary: content, findings: [], chart: result.plot } : undefined;
          commit({ ...stateRef.current, ...(report ? { report } : {}),
            messages: [...stateRef.current.messages, { id: id("message"), role: "assistant", content }] });
        } catch (caught) {
          if (!(caught instanceof DOMException && caught.name === "AbortError")) {
            setError(caught instanceof Error ? caught.message : "本地命令执行失败。");
          }
        } finally {
          if (generation === generationRef.current && projectID === projectRef.current) {
            setAssistantBusy(false);
            setStatus("");
          }
        }
        return;
      }
      if (!ai) {
        addMessage("assistant", "当前环境没有可用的 AI 连接。仍可使用本地命令，例如 `/距离 12 34`、`/角度 1 2 3` 或选择两个原子后输入“生成 dCO 随时间变化曲线”。");
        return;
      }

      setAssistantBusy(true);
      setStatus("正在读取当前结构…");
      let authoritativePlot: MoleculePlot | undefined;
      try {
        const context = buildMoleculeContext(dataset, {
          projectTitle,
            display,
          frameIndex,
          selectedSerials,
          metrics: started.metrics,
        });
        const history = recentMoleculeMessages(started.messages.slice(0, -1));
        let working: Array<{ role: "user" | "assistant"; content: string }> = [
          ...history,
          { role: "user", content: `当前结构数据：\n${context}\n\n用户问题：${question}` },
        ];
        let finished = false;
        for (let iteration = 0; iteration < 5; iteration += 1) {
          pendingAIGenerationRef.current = generation;
          let reply: string;
          try {
            reply = await ai.generate(buildMoleculeAgentSystemPrompt(projectTitle), working, 4_000);
          } finally {
            if (pendingAIGenerationRef.current === generation) pendingAIGenerationRef.current = undefined;
          }
          if (generation !== generationRef.current || projectID !== projectRef.current) return;
          const parsed = parseMoleculeAssistantResponse(reply);
          if (parsed.kind === "tool") {
            setStatus(toolStatus(parsed.call.tool));
            const result = await executeTool(parsed.call);
            if (generation !== generationRef.current || projectID !== projectRef.current) return;
            if (result.plot) authoritativePlot = result.plot;
            working = [...working,
              { role: "assistant", content: reply },
              { role: "user", content: `工具结果（${parsed.call.tool}）：\n${result.text}\n请基于结果继续；不要重复调用相同工具。` },
            ];
            continue;
          }
          if (parsed.kind === "report") {
            const report = authoritativePlot ? { ...parsed.report, chart: authoritativePlot } : parsed.report;
            const content = report.summary || "分析完成。";
            commit({ ...stateRef.current, report,
              messages: [...stateRef.current.messages, { id: id("message"), role: "assistant", content }] });
          } else {
            const report = authoritativePlot
              ? { summary: parsed.text, findings: [], chart: authoritativePlot }
              : undefined;
            commit({ ...stateRef.current, ...(report ? { report } : {}),
              messages: [...stateRef.current.messages, { id: id("message"), role: "assistant", content: parsed.text }] });
          }
          finished = true;
          break;
        }
        if (!finished) addMessage("assistant", "工具调用次数达到上限。请缩小问题范围，或直接给出原子 serial。");
      } catch (caught) {
        if (generation === generationRef.current && projectID === projectRef.current) {
          setError(caught instanceof Error ? caught.message : "分子助手暂时无法完成请求。");
        }
      } finally {
        if (generation === generationRef.current && projectID === projectRef.current) {
          setAssistantBusy(false);
          setStatus("");
        }
      }
    };

    const executeTool = async (call: MoleculeToolCall): Promise<{ text: string; plot?: MoleculePlot }> => {
      switch (call.tool) {
        case "structure_context":
            return { text: buildMoleculeContext(dataset, { projectTitle, frameIndex, selectedSerials, display, metrics: stateRef.current.metrics }) };
        case "analyze_trajectory": {
          const metrics = stateRef.current.metrics.length ? stateRef.current.metrics : await runMetrics();
          const plot = metricsPlot(dataset, metrics);
          const stride = Math.max(1, Math.ceil(metrics.length / 120));
          const rows = metrics.filter((_, index) => index % stride === 0 || index === metrics.length - 1)
            .map((metric) => `${metric.frameIndex + 1},${metric.rmsd},${metric.radiusOfGyration}`);
          return { text: `frame,rmsd,rg\n${rows.join("\n")}`, plot };
        }
        case "compute_cv": {
          const resolved = cvDefinitionFromToolArguments(call.arguments, dataset, selectedSerials);
          if (!resolved.definition) return { text: resolved.error ?? "CV 参数无效。" };
          const [series] = await runCVDefinitions([resolved.definition]);
          update({
            cvDefinitions: mergeByID(stateRef.current.cvDefinitions, resolved.definition),
            cvSeries: mergeByID(stateRef.current.cvSeries, series),
          });
          setActiveSeriesID(series.id);
          const plot = cvPlot(series, true);
          const stride = Math.max(1, Math.ceil(series.points.length / 160));
          const rows = series.points.filter((_, index) => index % stride === 0 || index === series.points.length - 1)
            .map((point) => `${point.frameIndex + 1},${point.timestep ?? ""},${point.value}`);
          return { text: `已由本地轨迹计算 ${series.name}。\nframe,timestep,value\n${rows.join("\n")}`, plot };
        }
        case "set_frame": {
          const raw = Number(call.arguments.frame);
          if (!Number.isInteger(raw)) return { text: "缺少有效的 frame 参数。" };
          const next = Math.min(Math.max(0, raw - 1), dataset.frames.length - 1);
          onFrameChange(next);
          return { text: `已切换到第 ${next + 1} 帧。` };
        }
        case "select_atoms": {
          const raw = Array.isArray(call.arguments.serials) ? call.arguments.serials : [];
          const available = new Set(dataset.atoms.map((atom) => atom.serial));
          const serials = raw.map(Number).filter((value) => Number.isSafeInteger(value) && available.has(value)).slice(0, 64);
          if (!serials.length) return { text: "没有收到有效的原子 serial。" };
          onSelectAtoms(serials);
          return { text: `已选中原子 ${serials.map((serial) => `#${serial}`).join("、")}。` };
        }
        case "clear_selection":
          onSelectAtoms([]);
          return { text: "已清除原子选择。" };
        case "set_coloring": {
          const value = typeof call.arguments.coloring === "string" ? call.arguments.coloring.toLowerCase() : "";
          if (!onColoringChange || !["element", "chain", "residue", "type"].includes(value)) {
            return { text: "当前视图不支持该着色方式。" };
          }
          onColoringChange(value as "element" | "chain" | "residue" | "type");
          return { text: `着色已切换为 ${value}。` };
        }
      }
    };

    return (
      <section className={rootClass} aria-label="分子助手">
        <AssistantView state={state} projectTitle={projectTitle} activeProjectID={activeProjectID}
          assistantBusy={assistantBusy} status={status} error={error} chatEndRef={chatEndRef}
          update={update} send={send} exportError={exportError} onStop={() => {
            generationRef.current += 1;
            setAssistantBusy(false);
            setStatus("");
            pendingAIGenerationRef.current = undefined;
            void ai?.cancel();
          }} />
      </section>
    );
  }

  const metricPlot = state.metrics.length ? metricsPlot(dataset, state.metrics) : undefined;
  return (
    <section className={rootClass} aria-label="分子分析">
      <div className="molecule-analysis__subtabs" role="tablist" aria-label="分子分析类型">
        <button type="button" role="tab" aria-selected={analysisSubtab === "trajectory"} onClick={() => setAnalysisSubtab("trajectory")}>轨迹统计</button>
        <button type="button" role="tab" aria-selected={analysisSubtab === "cv"} onClick={() => setAnalysisSubtab("cv")}>自定义 CV</button>
      </div>
      {error && <p className="molecule-analysis__error" role="alert">{error}</p>}
      {status && <div className="molecule-analysis__status" role="status"><span />{status}</div>}
      {analysisSubtab === "trajectory" ? (
        <div className="molecule-analysis__section">
          <div className="molecule-analysis__section-heading">
            <div><h3>RMSD 与回转半径</h3><p>按第一帧对齐，使用当前筛选的 {analysisAtomCount.toLocaleString("zh-CN")} 个原子；仅在点击后计算。</p></div>
            <button type="button" className="button primary-button" disabled={analysisBusy || analysisAtomCount === 0} onClick={() => {
              void runMetrics().catch((caught: unknown) => {
                if (!(caught instanceof DOMException && caught.name === "AbortError")) {
                  setError(caught instanceof Error ? caught.message : "轨迹统计失败。");
                }
              });
            }}>{state.metrics.length ? "重新计算" : "开始计算"}</button>
          </div>
          {metricPlot ? <>
            <PlotPreview plot={metricPlot} />
            <div className="molecule-analysis__current-values">
              <span>当前帧 RMSD <strong>{state.metrics[frameIndex]?.rmsd.toFixed(4) ?? "—"} {lengthUnitLabel(dataset)}</strong></span>
              <span>回转半径 <strong>{state.metrics[frameIndex]?.radiusOfGyration.toFixed(4) ?? "—"} {lengthUnitLabel(dataset)}</strong></span>
            </div>
            <ExportButtons plot={metricPlot} stem={`${projectTitle}-轨迹统计`}
              csv={trajectoryMetricsToCsv(state.metrics, dataset)} onError={exportError} />
          </> : <div className="molecule-analysis__empty"><strong>尚未计算轨迹统计</strong><p>计算会读取所有已载入帧。单帧结构的 RMSD 为 0。</p></div>}
        </div>
      ) : (
        <div className="molecule-analysis__section">
          <div className="molecule-analysis__cv-actions">
            <span>新增</span>
            {(["distance", "angle", "dihedral", "coordination"] as const).map((kind) => (
              <button type="button" key={kind} onClick={() => update({
                cvDefinitions: [...stateRef.current.cvDefinitions, defaultDefinition(kind, dataset, selectedSerials)],
              })}>{{ distance: "距离", angle: "角度", dihedral: "二面角", coordination: "配位数" }[kind]}</button>
            ))}
          </div>
          {!state.cvDefinitions.length ? <div className="molecule-analysis__empty"><strong>添加一个集体变量</strong><p>选择原子后添加会自动带入 serial；也可手动输入。</p></div> : (
            <div className="molecule-analysis__cv-list">
              {state.cvDefinitions.map((definition) => <CVEditor key={definition.id} definition={definition} disabled={analysisBusy}
                onChange={(next) => update({
                  cvDefinitions: stateRef.current.cvDefinitions.map((item) => item.id === next.id ? next : item),
                  cvSeries: stateRef.current.cvSeries.filter((item) => item.id !== next.id),
                })}
                onRemove={() => update({
                  cvDefinitions: stateRef.current.cvDefinitions.filter((item) => item.id !== definition.id),
                  cvSeries: stateRef.current.cvSeries.filter((item) => item.id !== definition.id),
                })} />)}
              <button type="button" className="button primary-button" disabled={analysisBusy} onClick={() => {
                void runCVDefinitions(stateRef.current.cvDefinitions).then((series) => {
                  update({ cvSeries: series });
                  setActiveSeriesID(series[0]?.id);
                }).catch((caught: unknown) => {
                  if (!(caught instanceof DOMException && caught.name === "AbortError")) {
                    setError(caught instanceof Error ? caught.message : "CV 计算失败。");
                  }
                });
              }}>计算全部 CV</button>
            </div>
          )}
          {currentSeries && <div className="molecule-analysis__cv-result">
            <div className="molecule-analysis__result-controls">
              <label>曲线<select value={currentSeries.id} onChange={(event) => setActiveSeriesID(event.currentTarget.value)}>{state.cvSeries.map((series) => <option key={series.id} value={series.id}>{series.name}</option>)}</select></label>
              {currentSeries.points.every((point) => point.timestep !== undefined) && <label><input type="checkbox" checked={useTimestep} onChange={(event) => setUseTimestep(event.currentTarget.checked)} /> 使用 timestep</label>}
            </div>
            <PlotPreview plot={cvPlot(currentSeries, useTimestep)} />
            <div className="molecule-analysis__current-values"><span>当前帧 <strong>{currentSeries.points.find((point) => point.frameIndex === frameIndex)?.value.toFixed(6) ?? "—"} {currentSeries.unit}</strong></span></div>
            <ExportButtons plot={cvPlot(currentSeries, useTimestep)} stem={`${projectTitle}-${currentSeries.name}`} onError={exportError} />
          </div>}
        </div>
      )}
    </section>
  );
}

function toolStatus(tool: MoleculeToolCall["tool"]): string {
  switch (tool) {
    case "structure_context": return "正在读取结构数据…";
    case "analyze_trajectory": return "正在计算 RMSD 与回转半径…";
    case "compute_cv": return "正在逐帧计算集体变量…";
    case "set_frame": return "正在切换帧…";
    case "select_atoms":
    case "clear_selection": return "正在更新原子选择…";
    case "set_coloring": return "正在切换着色…";
  }
}
