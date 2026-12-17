import { useCallback, useMemo, useState } from "react";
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
  const [selectedDomain, setSelectedDomain] = useState<ScientificEngineDomainId | "all">(
    defaultDomain,
  );
  const [searchQuery, setSearchQuery] = useState("");

  const initialPreset = useMemo(() => {
    if (defaultDomain !== "all") {
      return (
        FEATURED_SCIENTIFIC_PRESETS.find((p) => p.domain === defaultDomain) ??
        FEATURED_SCIENTIFIC_PRESETS[0]!
      );
    }
    return FEATURED_SCIENTIFIC_PRESETS[0]!;
  }, [defaultDomain]);

  const [selectedEngineId, setSelectedEngineId] = useState<string>(initialPreset.engineId);
  const [selectedFnName, setSelectedFnName] = useState<string>(initialPreset.functionName);
  const [argsJsonText, setArgsJsonText] = useState<string>(() =>
    JSON.stringify(initialPreset.args, null, 2),
  );
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastOutput, setLastOutput] = useState<InvokeScientificEngineResponse | null>(null);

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

  const handleSelectEngine = useCallback((engineId: string) => {
    setSelectedEngineId(engineId);
    const entry = findScientificEngine(engineId);
    if (entry) {
      setSelectedFnName(entry.defaultFunction);
      const matchingPreset = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.engineId === entry.id);
      if (matchingPreset) {
        setSelectedFnName(matchingPreset.functionName);
        setArgsJsonText(JSON.stringify(matchingPreset.args, null, 2));
      } else {
        setArgsJsonText("[]");
      }
      setRunError(null);
    }
  }, []);

  const handleApplyPreset = useCallback((preset: FeaturedScientificPreset) => {
    setSelectedDomain(preset.domain);
    setSelectedEngineId(preset.engineId);
    setSelectedFnName(preset.functionName);
    setArgsJsonText(JSON.stringify(preset.args, null, 2));
    setRunError(null);
  }, []);

  const handleExecute = useCallback(async () => {
    setRunning(true);
    setRunError(null);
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

  return (
    <section
      aria-label={title}
      data-testid="scientific-engine-hub-panel"
      style={{
        borderRadius: 16,
        border: "1px solid rgba(37, 99, 235, 0.16)",
        background: "linear-gradient(180deg, rgba(255,255,255,0.92), rgba(248,250,255,0.88))",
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
              8 大科研领域 × 16 专职模块 = 128 项零幻觉确定性计算引擎（同步接入自然语言 AI 工具{" "}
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
              一键科研算例：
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
              <span style={{ fontWeight: 600, color: "#334155" }}>目标计算模块</span>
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
            }}
          >
            <strong>{activeEngine.titleZh}</strong> ({activeEngine.titleEn}) —{" "}
            {activeEngine.summaryZh}
          </div>

          {/* JSON Arguments Input + Run Button */}
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                输入参数 JSON（数组按位置参数展开 <code>fn(...args)</code>，对象按单参数{" "}
                <code>fn(args)</code> 调用）
              </span>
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
            <textarea
              aria-label="科学计算引擎 JSON 参数输入"
              value={argsJsonText}
              onChange={(e) => setArgsJsonText(e.target.value)}
              rows={4}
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
          </div>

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

          {lastOutput && (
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
                  fontSize: 12,
                  color: "#93c5fd",
                }}
              >
                <span>
                  确定性输出：{lastOutput.engineId}.{lastOutput.functionName}()
                </span>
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
                  复制 JSON 结果
                </button>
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
        </div>
      )}
    </section>
  );
}
