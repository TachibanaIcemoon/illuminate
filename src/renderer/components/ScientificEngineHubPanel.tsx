import { useCallback, useMemo, useState } from "react";
import {
  recommendScientificEngines,
  type ScientificEngineRecommendation,
} from "../../shared/scientific-engines/nlEngineRecommender";
import {
  getPresetForEngine,
} from "../../shared/scientific-engines/presets/allEnginePresets";
import {
  FEATURED_SCIENTIFIC_PRESETS,
  SCIENTIFIC_ENGINE_CATALOG,
  SCIENTIFIC_ENGINE_DOMAINS,
  findScientificEngine,
  invokeScientificSuiteEngine,
  listScientificEngines,
  type FeaturedScientificPreset,
  type InvokeScientificEngineResponse,
  type ScientificEngineDomainId,
} from "../../shared/scientific-engines/scientificEngineCatalog";
import {
  CURATED_SCIENTIFIC_PIPELINES,
  runCuratedScientificPipeline,
  type ScientificPipelineRunResult,
} from "../../shared/scientific-engines/scientificPipelineRunner";
import {
  extractStandaloneSvgArtifacts,
  formatEngineRunCsvSummary,
  formatEngineRunLatexAppendix,
  formatEngineRunMarkdownReport,
} from "../../shared/scientific-engines/scientificReportExporter";
import {
  applyEditableFormFieldChange,
  inferEditableFormFields,
  parseClipboardTabularText,
} from "../../shared/scientific-engines/tabularInputAdapter";
import { downloadText } from "../utils/download";
import { Icon } from "./Icon";

export interface ScientificEngineHubPanelProps {
  defaultDomain?: ScientificEngineDomainId | "all";
  defaultExpanded?: boolean;
  title?: string;
}

export function ScientificEngineHubPanel({
  defaultDomain = "all",
  defaultExpanded = false,
  title = "八大领域 128 项科研与文献确定性计算总控台",
}: ScientificEngineHubPanelProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [hubMode, setHubMode] = useState<"single" | "pipeline">("single");
  const [selectedDomain, setSelectedDomain] = useState<ScientificEngineDomainId | "all">(
    defaultDomain,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [nlIntentQuery, setNlIntentQuery] = useState("");
  const [inputEditMode, setInputEditMode] = useState<"form" | "json" | "table">("form");
  const [tabularPasteText, setTabularPasteText] = useState(
    "twoThetaDeg\tfwhmDeg\n25.32\t0.48\n37.80\t0.51\n48.05\t0.55",
  );

  const initialEngineId = useMemo(() => {
    if (defaultDomain !== "all") {
      return (
        FEATURED_SCIENTIFIC_PRESETS.find((p) => p.domain === defaultDomain)?.engineId ??
        listScientificEngines({ domain: defaultDomain })[0]?.id ??
        "casRegistryValidator"
      );
    }
    return FEATURED_SCIENTIFIC_PRESETS[0]!.engineId;
  }, [defaultDomain]);

  const initialSpec = useMemo(() => getPresetForEngine(initialEngineId), [initialEngineId]);

  const [selectedEngineId, setSelectedEngineId] = useState<string>(initialEngineId);
  const [selectedFnName, setSelectedFnName] = useState<string>(
    initialSpec?.defaultFunction ?? "validateCasNumber",
  );
  const [argsJsonText, setArgsJsonText] = useState<string>(() =>
    JSON.stringify(initialSpec?.args ?? ["50-78-2"], null, 2),
  );
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastOutput, setLastOutput] = useState<InvokeScientificEngineResponse | null>(null);
  const [exportStatusMsg, setExportStatusMsg] = useState<string | null>(null);

  // Multi-step pipeline state
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>(
    CURATED_SCIENTIFIC_PIPELINES[0]?.id ?? "",
  );
  const [pipelineResult, setPipelineResult] = useState<ScientificPipelineRunResult | null>(null);

  const filteredEngines = useMemo(
    () =>
      listScientificEngines({
        domain: selectedDomain,
        query: searchQuery,
      }),
    [selectedDomain, searchQuery],
  );

  const activeEngine = useMemo(
    () =>
      findScientificEngine(selectedEngineId) ??
      filteredEngines[0] ??
      SCIENTIFIC_ENGINE_CATALOG[0]!,
    [selectedEngineId, filteredEngines],
  );

  const activeEnginePreset = useMemo(
    () => getPresetForEngine(activeEngine.id),
    [activeEngine.id],
  );

  const nlRecommendations = useMemo<ScientificEngineRecommendation[]>(() => {
    const q = nlIntentQuery.trim();
    if (!q) return [];
    return recommendScientificEngines(q, { limit: 4 });
  }, [nlIntentQuery]);

  const parsedCurrentArgs = useMemo<readonly unknown[]>(() => {
    try {
      const parsed: unknown = JSON.parse(argsJsonText);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }, [argsJsonText]);

  const editableFormFields = useMemo(
    () => inferEditableFormFields(parsedCurrentArgs),
    [parsedCurrentArgs],
  );

  const parsedTablePreview = useMemo(
    () => parseClipboardTabularText(tabularPasteText),
    [tabularPasteText],
  );

  const handleSelectEngine = useCallback((engineId: string, overrideFn?: string) => {
    setSelectedEngineId(engineId);
    const entry = findScientificEngine(engineId);
    if (entry) {
      const fullPreset = getPresetForEngine(entry.id);
      const targetFn = overrideFn ?? fullPreset?.defaultFunction ?? entry.defaultFunction;
      setSelectedFnName(targetFn);
      if (fullPreset) {
        setArgsJsonText(JSON.stringify(fullPreset.args, null, 2));
      } else {
        const featured = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.engineId === entry.id);
        setArgsJsonText(JSON.stringify(featured?.args ?? [], null, 2));
      }
      setRunError(null);
      setExportStatusMsg(null);
    }
  }, []);

  const handleApplyPreset = useCallback((preset: FeaturedScientificPreset) => {
    setHubMode("single");
    setSelectedDomain(preset.domain);
    setSelectedEngineId(preset.engineId);
    setSelectedFnName(preset.functionName);
    setArgsJsonText(JSON.stringify(preset.args, null, 2));
    setRunError(null);
  }, []);

  const handleFormFieldChange = useCallback(
    (path: string, rawVal: string) => {
      try {
        const updated = applyEditableFormFieldChange(parsedCurrentArgs, path, rawVal);
        setArgsJsonText(JSON.stringify(updated, null, 2));
        setRunError(null);
      } catch {
        /* Wait until user completes valid literal */
      }
    },
    [parsedCurrentArgs],
  );

  const handleInjectParsedTable = useCallback(() => {
    if (parsedTablePreview.pointObjects.length === 0) return;
    setArgsJsonText(JSON.stringify([parsedTablePreview.pointObjects], null, 2));
    setInputEditMode("json");
  }, [parsedTablePreview.pointObjects]);

  const handleExecute = useCallback(async () => {
    setRunning(true);
    setRunError(null);
    setExportStatusMsg(null);
    try {
      const trimmed = argsJsonText.trim();
      const parsedArgs: unknown = trimmed ? JSON.parse(trimmed) : undefined;
      const response = await invokeScientificSuiteEngine({
        engineId: activeEngine.id,
        functionName: selectedFnName || activeEngine.defaultFunction,
        args: parsedArgs,
      });
      setLastOutput(response);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [activeEngine.defaultFunction, activeEngine.id, argsJsonText, selectedFnName]);

  const handleRunPipeline = useCallback(async () => {
    if (!selectedPipelineId) return;
    setRunning(true);
    setRunError(null);
    setExportStatusMsg(null);
    try {
      const res = await runCuratedScientificPipeline(selectedPipelineId);
      setPipelineResult(res);
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }, [selectedPipelineId]);

  const handleExportReport = useCallback(
    (kind: "md" | "latex" | "csv" | "svg") => {
      const source = hubMode === "pipeline" ? pipelineResult : lastOutput;
      if (!source) return;
      if (kind === "md") {
        const md = formatEngineRunMarkdownReport(source);
        downloadText(`scientific-report-${Date.now()}.md`, md, "text/markdown;charset=utf-8");
        setExportStatusMsg("已导出 ELN Markdown 实验计算报告");
      } else if (kind === "latex") {
        const tex = formatEngineRunLatexAppendix(source);
        downloadText(`scientific-table-${Date.now()}.tex`, tex, "text/plain;charset=utf-8");
        setExportStatusMsg("已导出 LaTeX booktabs 三线表附录");
      } else if (kind === "csv") {
        const csv = formatEngineRunCsvSummary(source);
        downloadText(`scientific-metrics-${Date.now()}.csv`, csv, "text/csv;charset=utf-8");
        setExportStatusMsg("已导出 RFC-4180 CSV 定量汇总表");
      } else {
        const svgs = extractStandaloneSvgArtifacts(source);
        if (svgs.length > 0) {
          downloadText(svgs[0]!.filename, svgs[0]!.content, "image/svg+xml;charset=utf-8");
          setExportStatusMsg(`已导出矢量图 ${svgs[0]!.filename}`);
        }
      }
    },
    [hubMode, lastOutput, pipelineResult],
  );

  const activePipelineTemplate = useMemo(
    () => CURATED_SCIENTIFIC_PIPELINES.find((p) => p.id === selectedPipelineId),
    [selectedPipelineId],
  );

  return (
    <section
      aria-label={title}
      data-testid="scientific-engine-hub-panel"
      style={{
        borderRadius: 16,
        border: "1px solid rgba(37, 99, 235, 0.16)",
        background: "linear-gradient(180deg, rgba(255,255,255,0.94), rgba(248,250,255,0.9))",
        boxShadow: "0 8px 24px rgba(15, 23, 42, 0.05)",
        padding: "14px 16px",
        marginTop: 12,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              width: 30,
              height: 30,
              borderRadius: 9,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: "rgba(37, 99, 235, 0.1)",
              color: "#1d4ed8",
            }}
          >
            <Icon name="spark" size={15} />
          </span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 650, color: "#0f172a" }}>{title}</div>
            <div style={{ fontSize: 12, color: "#475569" }}>
              8 大科研领域 × 16 专职模块 = 128 项全预置确定性引擎 · 智能表单/TSV 粘贴 · 跨领域多步 DAG 管线（AI 工具{" "}
              <code>run_scientific_suite_engine</code>）
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="toggle-scientific-engine-hub"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            padding: "6px 12px",
            borderRadius: 10,
            border: "1px solid rgba(37, 99, 235, 0.25)",
            background: expanded ? "rgba(241, 245, 249, 0.9)" : "#2563eb",
            color: expanded ? "#1e293b" : "#ffffff",
            fontSize: 12.5,
            fontWeight: 600,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Icon name={expanded ? "chevron" : "spark"} size={13} />
          <span>{expanded ? "收起 128 引擎总控台" : "展开 128 引擎计算总控台"}</span>
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Mode Switcher + Natural-Language Intent Router */}
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 10px",
              borderRadius: 12,
              background: "rgba(37, 99, 235, 0.05)",
              border: "1px solid rgba(37, 99, 235, 0.14)",
            }}
          >
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                aria-pressed={hubMode === "single"}
                onClick={() => setHubMode("single")}
                style={{
                  padding: "5px 12px",
                  borderRadius: 8,
                  border: hubMode === "single" ? "1px solid #2563eb" : "1px solid rgba(148,163,184,0.35)",
                  background: hubMode === "single" ? "#2563eb" : "#ffffff",
                  color: hubMode === "single" ? "#ffffff" : "#334155",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                单引擎交互计算 (128 全预置)
              </button>
              <button
                type="button"
                aria-pressed={hubMode === "pipeline"}
                onClick={() => setHubMode("pipeline")}
                style={{
                  padding: "5px 12px",
                  borderRadius: 8,
                  border: hubMode === "pipeline" ? "1px solid #2563eb" : "1px solid rgba(148,163,184,0.35)",
                  background: hubMode === "pipeline" ? "#2563eb" : "#ffffff",
                  color: hubMode === "pipeline" ? "#ffffff" : "#334155",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                跨领域多步 DAG 管线 ({CURATED_SCIENTIFIC_PIPELINES.length} 套)
              </button>
            </div>

            <div style={{ flex: "1 1 280px", display: "flex", alignItems: "center", gap: 8 }}>
              <input
                type="search"
                value={nlIntentQuery}
                onChange={(e) => setNlIntentQuery(e.target.value)}
                placeholder="自然语言智能推荐引擎，例如：计算 XRD 晶粒尺寸、NaH 与 DMF 安全吗、森林图异质性…"
                aria-label="自然语言推荐科学计算引擎"
                style={{
                  width: "100%",
                  padding: "5px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(37, 99, 235, 0.28)",
                  fontSize: 12,
                  background: "#ffffff",
                }}
              />
            </div>
          </div>

          {nlRecommendations.length > 0 && (
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 6,
                alignItems: "center",
                padding: "6px 10px",
                borderRadius: 10,
                background: "rgba(239, 246, 255, 0.85)",
              }}
            >
              <span style={{ fontSize: 11.5, fontWeight: 650, color: "#1d4ed8" }}>
                智能匹配引擎：
              </span>
              {nlRecommendations.map((rec) => (
                <button
                  key={`${rec.engineId}-${rec.recommendedFunction}`}
                  type="button"
                  onClick={() => {
                    setHubMode("single");
                    setSelectedDomain(rec.domain);
                    handleSelectEngine(rec.engineId, rec.recommendedFunction);
                  }}
                  title={rec.rationaleZh}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    border: "1px solid rgba(37, 99, 235, 0.3)",
                    background: "#ffffff",
                    color: "#1e3a8a",
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  [{rec.domain}] {rec.titleZh} · {rec.recommendedFunction}()
                </button>
              ))}
            </div>
          )}

          {hubMode === "single" ? (
            <>
              {/* 8-Domain Filter Bar */}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setSelectedDomain("all")}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    border:
                      selectedDomain === "all"
                        ? "1px solid #2563eb"
                        : "1px solid rgba(148, 163, 184, 0.35)",
                    background: selectedDomain === "all" ? "rgba(37, 99, 235, 0.1)" : "#ffffff",
                    color: selectedDomain === "all" ? "#1d4ed8" : "#334155",
                    fontSize: 12,
                    fontWeight: selectedDomain === "all" ? 650 : 500,
                    cursor: "pointer",
                  }}
                >
                  全部领域 (128)
                </button>
                {SCIENTIFIC_ENGINE_DOMAINS.map((dom) => {
                  const active = selectedDomain === dom.id;
                  return (
                    <button
                      key={dom.id}
                      type="button"
                      onClick={() => {
                        setSelectedDomain(dom.id);
                        const firstInDom = listScientificEngines({ domain: dom.id })[0];
                        if (firstInDom) handleSelectEngine(firstInDom.id);
                      }}
                      title={dom.descriptionZh}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 999,
                        border: active
                          ? "1px solid #2563eb"
                          : "1px solid rgba(148, 163, 184, 0.35)",
                        background: active ? "rgba(37, 99, 235, 0.1)" : "#ffffff",
                        color: active ? "#1d4ed8" : "#334155",
                        fontSize: 12,
                        fontWeight: active ? 650 : 500,
                        cursor: "pointer",
                      }}
                    >
                      {dom.titleZh} ({dom.engineCount})
                    </button>
                  );
                })}
              </div>

              {/* Featured One-Click Presets */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: "8px 10px",
                  borderRadius: 10,
                  background: "rgba(241, 245, 249, 0.72)",
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>
                  精选跨学科快算：
                </span>
                {FEATURED_SCIENTIFIC_PRESETS.map((preset) => (
                  <button
                    key={preset.presetId}
                    type="button"
                    data-testid={`preset-${preset.presetId}`}
                    onClick={() => handleApplyPreset(preset)}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 8,
                      border: "1px solid rgba(37, 99, 235, 0.22)",
                      background: "#ffffff",
                      color: "#1e3a8a",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    {preset.labelZh}
                  </button>
                ))}
              </div>

              {/* Search + Engine + Function Selectors */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(180px, 1fr) minmax(240px, 1.6fr) minmax(180px, 1fr)",
                  gap: 10,
                }}
              >
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>
                    检索引擎 ({filteredEngines.length} / 128)
                  </span>
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索如 XRD、Marcus、Karplus、CAS、PCA…"
                    aria-label="检索 128 项科学计算引擎"
                    style={{
                      padding: "6px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12.5,
                    }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>
                    目标计算模块（全部 128 模块均附真实默认算例）
                  </span>
                  <select
                    aria-label="选择科学计算引擎模块"
                    value={activeEngine.id}
                    onChange={(e) => handleSelectEngine(e.target.value)}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12.5,
                      background: "#ffffff",
                    }}
                  >
                    {filteredEngines.map((eng) => (
                      <option key={eng.id} value={eng.id}>
                        [{eng.domain}] {eng.titleZh} ({eng.id})
                      </option>
                    ))}
                  </select>
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span style={{ fontWeight: 600, color: "#334155" }}>调用导出函数</span>
                  <select
                    aria-label="选择引擎导出函数"
                    value={
                      activeEngine.exportedFunctions.includes(selectedFnName)
                        ? selectedFnName
                        : activeEngine.defaultFunction
                    }
                    onChange={(e) => setSelectedFnName(e.target.value)}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontSize: 12.5,
                      background: "#ffffff",
                    }}
                  >
                    {activeEngine.exportedFunctions.map((fn) => (
                      <option key={fn} value={fn}>
                        {fn}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div
                style={{
                  fontSize: 12,
                  color: "#334155",
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "rgba(37, 99, 235, 0.05)",
                  border: "1px solid rgba(37, 99, 235, 0.12)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                }}
              >
                <div>
                  <strong>{activeEngine.titleZh}</strong> ({activeEngine.titleEn}) —{" "}
                  {activeEngine.summaryZh}
                </div>
                {activeEnginePreset && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                    <span style={{ fontSize: 11.5, color: "#1d4ed8", fontWeight: 600 }}>
                      已载入默认算例：{activeEnginePreset.labelZh}
                    </span>
                    {activeEnginePreset.parameterHints.map((hint) => (
                      <span
                        key={hint.name}
                        style={{
                          padding: "1px 7px",
                          borderRadius: 6,
                          background: "#ffffff",
                          border: "1px solid rgba(148,163,184,0.3)",
                          fontSize: 11,
                          color: "#475569",
                        }}
                      >
                        <code>{hint.name}</code>: {hint.labelZh}
                        {hint.unit ? ` (${hint.unit})` : ""}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Input Editor Mode Tabs: Smart Form / Excel TSV Paste / Raw JSON */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => setInputEditMode("form")}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 7,
                        border:
                          inputEditMode === "form"
                            ? "1px solid #2563eb"
                            : "1px solid rgba(148,163,184,0.35)",
                        background: inputEditMode === "form" ? "rgba(37,99,235,0.1)" : "#ffffff",
                        color: inputEditMode === "form" ? "#1d4ed8" : "#475569",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      智能表单参数 ({editableFormFields.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputEditMode("table")}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 7,
                        border:
                          inputEditMode === "table"
                            ? "1px solid #2563eb"
                            : "1px solid rgba(148,163,184,0.35)",
                        background: inputEditMode === "table" ? "rgba(37,99,235,0.1)" : "#ffffff",
                        color: inputEditMode === "table" ? "#1d4ed8" : "#475569",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Excel / Origin 表格粘贴导入
                    </button>
                    <button
                      type="button"
                      onClick={() => setInputEditMode("json")}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 7,
                        border:
                          inputEditMode === "json"
                            ? "1px solid #2563eb"
                            : "1px solid rgba(148,163,184,0.35)",
                        background: inputEditMode === "json" ? "rgba(37,99,235,0.1)" : "#ffffff",
                        color: inputEditMode === "json" ? "#1d4ed8" : "#475569",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      高级 JSON 参数编辑
                    </button>
                  </div>

                  <div style={{ display: "flex", gap: 6 }}>
                    {activeEnginePreset && (
                      <button
                        type="button"
                        onClick={() =>
                          setArgsJsonText(JSON.stringify(activeEnginePreset.args, null, 2))
                        }
                        style={{
                          padding: "6px 10px",
                          borderRadius: 9,
                          border: "1px solid rgba(148,163,184,0.4)",
                          background: "#ffffff",
                          color: "#334155",
                          fontSize: 12,
                          cursor: "pointer",
                        }}
                      >
                        重置默认算例
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="execute-scientific-engine-btn"
                      disabled={running}
                      onClick={() => void handleExecute()}
                      style={{
                        padding: "6px 14px",
                        borderRadius: 9,
                        border: "none",
                        background: "#2563eb",
                        color: "#ffffff",
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: running ? "wait" : "pointer",
                      }}
                    >
                      {running ? "计算中…" : "立即运行确定性计算"}
                    </button>
                  </div>
                </div>

                {inputEditMode === "form" && editableFormFields.length > 0 && (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))",
                      gap: 8,
                      padding: 10,
                      borderRadius: 10,
                      border: "1px solid rgba(148, 163, 184, 0.3)",
                      background: "#ffffff",
                    }}
                  >
                    {editableFormFields.map((field) => {
                      const hint = activeEnginePreset?.parameterHints.find(
                        (h) => h.name === field.propertyKey || h.name === field.label,
                      );
                      return (
                        <label
                          key={field.path}
                          style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}
                        >
                          <span style={{ fontWeight: 600, color: "#334155" }}>
                            {hint ? `${hint.labelZh} (${field.label})` : field.label}
                            {hint?.unit ? ` [${hint.unit}]` : ""}
                          </span>
                          {field.kind === "boolean" ? (
                            <select
                              value={String(field.value)}
                              onChange={(e) => handleFormFieldChange(field.path, e.target.value)}
                              style={{
                                padding: "5px 8px",
                                borderRadius: 7,
                                border: "1px solid rgba(148,163,184,0.45)",
                                fontSize: 12,
                              }}
                            >
                              <option value="true">true (是)</option>
                              <option value="false">false (否)</option>
                            </select>
                          ) : (
                            <input
                              type={field.kind === "number" ? "number" : "text"}
                              step="any"
                              defaultValue={field.rawValue}
                              key={`${activeEngine.id}-${field.path}-${field.rawValue}`}
                              onBlur={(e) => handleFormFieldChange(field.path, e.target.value)}
                              style={{
                                padding: "5px 8px",
                                borderRadius: 7,
                                border: "1px solid rgba(148,163,184,0.45)",
                                fontSize: 12,
                              }}
                            />
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}

                {inputEditMode === "form" && editableFormFields.length === 0 && (
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 9,
                      background: "rgba(241,245,249,0.75)",
                      fontSize: 12,
                      color: "#475569",
                    }}
                  >
                    当前算例为深层嵌套结构或批量表格数组，可直接点击右上角「立即运行确定性计算」，或切换至「Excel / Origin 表格粘贴导入」/「高级 JSON 参数编辑」微调。
                  </div>
                )}

                {inputEditMode === "table" && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      padding: 10,
                      borderRadius: 10,
                      border: "1px solid rgba(148,163,184,0.35)",
                      background: "#ffffff",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        fontSize: 12,
                      }}
                    >
                      <span>
                        直接粘贴 Excel / Origin TSV、CSV 或 Markdown 数据表（已识别{" "}
                        <strong>{parsedTablePreview.rows.length}</strong> 行 ×{" "}
                        <strong>{parsedTablePreview.headers.length}</strong> 列，格式:{" "}
                        <code>{parsedTablePreview.detectedFormat}</code>）
                      </span>
                      <button
                        type="button"
                        onClick={handleInjectParsedTable}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 7,
                          border: "1px solid #2563eb",
                          background: "rgba(37,99,235,0.1)",
                          color: "#1d4ed8",
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        转为结构化点集填入参数
                      </button>
                    </div>
                    <textarea
                      aria-label="粘贴 Excel 或 Origin 实验数据表"
                      rows={4}
                      value={tabularPasteText}
                      onChange={(e) => setTabularPasteText(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "7px 9px",
                        borderRadius: 8,
                        border: "1px solid rgba(148,163,184,0.45)",
                        fontFamily: "Cascadia Mono, Consolas, ui-monospace, monospace",
                        fontSize: 11.5,
                      }}
                    />
                  </div>
                )}

                {inputEditMode === "json" && (
                  <textarea
                    aria-label="科学计算引擎 JSON 参数输入"
                    value={argsJsonText}
                    onChange={(e) => setArgsJsonText(e.target.value)}
                    rows={5}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      borderRadius: 10,
                      border: "1px solid rgba(148, 163, 184, 0.45)",
                      fontFamily: "Cascadia Mono, Consolas, ui-monospace, monospace",
                      fontSize: 12,
                      resize: "vertical",
                    }}
                  />
                )}
              </div>
            </>
          ) : (
            /* MULTI-STEP SCIENTIFIC DAG PIPELINE MODE */
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                padding: 12,
                borderRadius: 12,
                background: "#ffffff",
                border: "1px solid rgba(37, 99, 235, 0.16)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                  alignItems: "end",
                  justifyContent: "space-between",
                }}
              >
                <label
                  style={{
                    flex: "1 1 320px",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    fontSize: 12,
                  }}
                >
                  <span style={{ fontWeight: 650, color: "#1e293b" }}>
                    选择跨领域自动化科研计算管线 (DAG 数据流自动传递 + SHA-256 溯源哈希)
                  </span>
                  <select
                    aria-label="选择跨领域科研计算管线"
                    value={selectedPipelineId}
                    onChange={(e) => setSelectedPipelineId(e.target.value)}
                    style={{
                      padding: "7px 10px",
                      borderRadius: 8,
                      border: "1px solid rgba(148,163,184,0.45)",
                      fontSize: 12.5,
                    }}
                  >
                    {CURATED_SCIENTIFIC_PIPELINES.map((pipe) => (
                      <option key={pipe.id} value={pipe.id}>
                        {pipe.titleZh} ({pipe.steps.length} 步串联 · {pipe.domains.join(" → ")})
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  data-testid="execute-scientific-pipeline-btn"
                  disabled={running}
                  onClick={() => void handleRunPipeline()}
                  style={{
                    padding: "7px 16px",
                    borderRadius: 9,
                    border: "none",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: running ? "wait" : "pointer",
                  }}
                >
                  {running ? "管线执行中…" : "一键运行多步科研管线"}
                </button>
              </div>

              {activePipelineTemplate && (
                <div style={{ fontSize: 12, color: "#475569" }}>
                  <div>{activePipelineTemplate.descriptionZh}</div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                    {activePipelineTemplate.steps.map((st, idx) => (
                      <span
                        key={st.stepId}
                        style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          background: "rgba(37,99,235,0.08)",
                          color: "#1e40af",
                          fontSize: 11.5,
                          fontWeight: 600,
                        }}
                      >
                        Step {idx + 1}: {st.labelZh} (<code>{st.engineId}</code>)
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {runError && (
            <div
              role="alert"
              style={{
                padding: "8px 12px",
                borderRadius: 9,
                background: "rgba(239, 68, 68, 0.08)",
                border: "1px solid rgba(239, 68, 68, 0.28)",
                color: "#b91c1c",
                fontSize: 12,
              }}
            >
              参数或计算错误：{runError}
            </div>
          )}

          {exportStatusMsg && (
            <div
              role="status"
              style={{
                padding: "6px 10px",
                borderRadius: 8,
                background: "rgba(16, 185, 129, 0.1)",
                color: "#065f46",
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              ✓ {exportStatusMsg}
            </div>
          )}

          {/* SINGLE ENGINE OUTPUT */}
          {hubMode === "single" && lastOutput && (
            <div
              data-testid="scientific-engine-output"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                padding: 12,
                borderRadius: 12,
                background: "#0f172a",
                color: "#e2e8f0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  fontSize: 12,
                  color: "#93c5fd",
                }}
              >
                <span>
                  确定性输出：{lastOutput.engineId}.{lastOutput.functionName}()
                </span>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => handleExportReport("md")}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    导出 ELN Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReport("latex")}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    导出 LaTeX 三线表
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReport("csv")}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    导出 CSV
                  </button>
                  {lastOutput.svgPreview && (
                    <button
                      type="button"
                      onClick={() => handleExportReport("svg")}
                      style={{
                        padding: "3px 9px",
                        borderRadius: 6,
                        border: "1px solid rgba(96, 165, 250, 0.5)",
                        background: "rgba(30, 58, 138, 0.85)",
                        color: "#bfdbfe",
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                    >
                      下载 SVG 矢量图
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(
                        JSON.stringify(lastOutput.result, null, 2),
                      );
                    }}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    复制 JSON
                  </button>
                </div>
              </div>

              {lastOutput.svgPreview && (
                <div
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    background: "#ffffff",
                    overflowX: "auto",
                  }}
                >
                  <img
                    alt={`${lastOutput.titleZh} 矢量图预览`}
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                      lastOutput.svgPreview,
                    )}`}
                    style={{ maxWidth: "100%", height: "auto", display: "block" }}
                  />
                </div>
              )}

              <pre
                style={{
                  margin: 0,
                  maxHeight: 260,
                  overflow: "auto",
                  fontSize: 11.5,
                  lineHeight: 1.45,
                  fontFamily: "Cascadia Mono, Consolas, ui-monospace, monospace",
                }}
              >
                {typeof lastOutput.result === "string"
                  ? lastOutput.result
                  : JSON.stringify(lastOutput.result, null, 2)}
              </pre>
            </div>
          )}

          {/* PIPELINE OUTPUT */}
          {hubMode === "pipeline" && pipelineResult && (
            <div
              data-testid="scientific-pipeline-output"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                padding: 12,
                borderRadius: 12,
                background: "#0f172a",
                color: "#e2e8f0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                  fontSize: 12,
                  color: "#93c5fd",
                }}
              >
                <span>
                  管线完成：{pipelineResult.titleZh} · 共 {pipelineResult.steps.length} 步 · 溯源摘要{" "}
                  <code>{pipelineResult.provenanceHash.slice(0, 22)}…</code>
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => handleExportReport("md")}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    导出管线 ELN Markdown
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReport("latex")}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    导出 LaTeX 三线表
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReport("csv")}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(148, 163, 184, 0.35)",
                      background: "rgba(30, 41, 59, 0.9)",
                      color: "#e2e8f0",
                      fontSize: 11.5,
                      cursor: "pointer",
                    }}
                  >
                    导出 CSV
                  </button>
                </div>
              </div>

              {pipelineResult.svgPreviews.map((svgItem) => (
                <div
                  key={svgItem.stepId}
                  style={{
                    padding: 10,
                    borderRadius: 10,
                    background: "#ffffff",
                    overflowX: "auto",
                  }}
                >
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: "#1e293b",
                      marginBottom: 6,
                    }}
                  >
                    {svgItem.labelZh} ({svgItem.engineId})
                  </div>
                  <img
                    alt={`${svgItem.labelZh} 矢量图`}
                    src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgItem.svg)}`}
                    style={{ maxWidth: "100%", height: "auto", display: "block" }}
                  />
                </div>
              ))}

              <pre
                style={{
                  margin: 0,
                  maxHeight: 260,
                  overflow: "auto",
                  fontSize: 11.5,
                  lineHeight: 1.45,
                  fontFamily: "Cascadia Mono, Consolas, ui-monospace, monospace",
                }}
              >
                {JSON.stringify(
                  pipelineResult.steps.map((s) => ({
                    stepId: s.stepId,
                    labelZh: s.labelZh,
                    engineId: s.engineId,
                    result: s.result,
                  })),
                  null,
                  2,
                )}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
