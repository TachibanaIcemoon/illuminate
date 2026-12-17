import { useCallback, useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import { downloadText } from "../../../renderer/utils/download";
import {
  analyzeGibbsPathways,
  DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS,
  exportGibbsProfileCsv,
  renderGibbsFreeEnergyProfileSvg,
  STANDARD_TEMPERATURE_K,
  type GibbsPathwayInput,
  type GibbsStateKind,
} from "../../../shared/scientific-engines/gibbsFreeEnergyProfile";

export interface KineticsAndGibbsPanelProps {
  initialPathways?: ReadonlyArray<GibbsPathwayInput>;
  initialTemperatureK?: number;
  initialTitle?: string;
}

interface EditableStateRow {
  label: string;
  kind: GibbsStateKind;
  deltaGKJPerMol: number;
}

interface EditablePathway {
  id: string;
  name: string;
  color: string;
  states: EditableStateRow[];
}

const TEMPERATURE_PRESETS_K: ReadonlyArray<{ label: string; kelvin: number }> = [
  { label: "25 °C (298.15 K)", kelvin: 298.15 },
  { label: "70 °C (343.15 K)", kelvin: 343.15 },
  { label: "90 °C (363.15 K)", kelvin: 363.15 },
  { label: "110 °C (383.15 K)", kelvin: 383.15 },
];

const STATE_KIND_OPTIONS: ReadonlyArray<{ value: GibbsStateKind; label: string }> = [
  { value: "reactant", label: "Reactant · 反应物基准" },
  { value: "intermediate", label: "Intermediate · 中间体" },
  { value: "ts", label: "TS (‡) · 过渡态鞍点" },
  { value: "product", label: "Product · 终产物" },
];

const FALLBACK_COLORS = ["#2563eb", "#ea580c", "#059669", "#7c3aed", "#db2777"];

function clonePathways(source: ReadonlyArray<GibbsPathwayInput>): EditablePathway[] {
  return source.map((pw) => ({
    id: pw.id,
    name: pw.name,
    color: pw.color,
    states: pw.states.map((st) => ({
      label: st.label,
      kind: st.kind,
      deltaGKJPerMol: st.deltaGKJPerMol,
    })),
  }));
}

function formatTofValue(tof: number): string {
  if (!Number.isFinite(tof)) return "∞";
  if (tof === 0) return "0";
  if (tof >= 0.01 && tof < 10_000) {
    return tof >= 100 ? tof.toFixed(1) : tof.toPrecision(3);
  }
  return tof.toExponential(2);
}

function isValidStateKind(val: unknown): val is GibbsStateKind {
  return (
    val === "reactant" ||
    val === "intermediate" ||
    val === "ts" ||
    val === "product"
  );
}

function parsePathwaysJson(rawJson: string): {
  ok: true;
  pathways: EditablePathway[];
} | {
  ok: false;
  error: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error: `JSON 语法错误：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, error: "JSON 顶层必须是非空路径数组 GibbsPathwayInput[]。" };
  }

  const result: EditablePathway[] = [];
  for (let i = 0; i < parsed.length; i += 1) {
    const item = parsed[i] as Record<string, unknown> | null;
    if (!item || typeof item !== "object") {
      return { ok: false, error: `第 ${i + 1} 条路径不是有效对象。` };
    }
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : `pathway-${i + 1}`;
    const name =
      typeof item.name === "string" && item.name.trim()
        ? item.name.trim()
        : `Pathway ${i + 1}`;
    const color =
      typeof item.color === "string" && item.color.trim()
        ? item.color.trim()
        : FALLBACK_COLORS[i % FALLBACK_COLORS.length]!;

    if (!Array.isArray(item.states) || item.states.length === 0) {
      return { ok: false, error: `路径 "${name}" 的 states 必须是非空数组。` };
    }

    const states: EditableStateRow[] = [];
    for (let j = 0; j < item.states.length; j += 1) {
      const st = item.states[j] as Record<string, unknown> | null;
      if (!st || typeof st !== "object") {
        return { ok: false, error: `路径 "${name}" 第 ${j + 1} 个能量态格式无效。` };
      }
      const label =
        typeof st.label === "string" && st.label.trim()
          ? st.label.trim()
          : `S${j + 1}`;
      if (!isValidStateKind(st.kind)) {
        return {
          ok: false,
          error: `路径 "${name}" 状态 "${label}" 的 kind 必须是 reactant | intermediate | ts | product。`,
        };
      }
      const g = Number(st.deltaGKJPerMol);
      if (!Number.isFinite(g)) {
        return {
          ok: false,
          error: `路径 "${name}" 状态 "${label}" 的 deltaGKJPerMol 必须是有效数值。`,
        };
      }
      states.push({ label, kind: st.kind, deltaGKJPerMol: g });
    }

    result.push({ id, name, color, states });
  }

  return { ok: true, pathways: result };
}

export function KineticsAndGibbsPanel({
  initialPathways = DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS,
  initialTemperatureK = 363.15,
  initialTitle = "HMF → DFF Selective Oxidation: CuOx/CeO2 vs Unpromoted CuOx",
}: KineticsAndGibbsPanelProps) {
  const [pathways, setPathways] = useState<EditablePathway[]>(() =>
    clonePathways(initialPathways),
  );
  const [temperatureK, setTemperatureK] = useState<number>(() =>
    Number.isFinite(initialTemperatureK) && initialTemperatureK > 0
      ? initialTemperatureK
      : STANDARD_TEMPERATURE_K,
  );
  const [diagramTitle, setDiagramTitle] = useState<string>(initialTitle);
  const [editorMode, setEditorMode] = useState<"table" | "json">("table");
  const [activePathwayId, setActivePathwayId] = useState<string>(
    () => initialPathways[0]?.id ?? "cuox-ceo2",
  );
  const [jsonDraft, setJsonDraft] = useState<string>(() =>
    JSON.stringify(initialPathways, null, 2),
  );
  const [jsonFeedback, setJsonFeedback] = useState<string>("");

  const safeTemperatureK =
    Number.isFinite(temperatureK) && temperatureK > 1 ? temperatureK : STANDARD_TEMPERATURE_K;

  const analysis = useMemo(
    () => analyzeGibbsPathways(pathways, safeTemperatureK),
    [pathways, safeTemperatureK],
  );

  const svgMarkup = useMemo(
    () =>
      renderGibbsFreeEnergyProfileSvg(pathways, {
        title: diagramTitle.trim() || "Gibbs Free Energy Profile",
        temperatureK: safeTemperatureK,
      }),
    [pathways, diagramTitle, safeTemperatureK],
  );

  const inlineSvgHtml = useMemo(
    () =>
      svgMarkup.replace(
        'width="760" height="400"',
        'style="width:100%;height:auto;display:block;"',
      ),
    [svgMarkup],
  );

  const activePathway = useMemo(
    () => pathways.find((p) => p.id === activePathwayId) ?? pathways[0],
    [pathways, activePathwayId],
  );

  const activePathwayAnalysis = useMemo(
    () =>
      activePathway
        ? analysis.pathways.find((a) => a.pathwayId === activePathway.id)
        : undefined,
    [analysis.pathways, activePathway],
  );

  const syncJsonFromPathways = useCallback((next: EditablePathway[]) => {
    setJsonDraft(JSON.stringify(next, null, 2));
    setJsonFeedback("");
  }, []);

  const handleResetPreset = useCallback(() => {
    const reset = clonePathways(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS);
    setPathways(reset);
    setActivePathwayId(reset[0]?.id ?? "cuox-ceo2");
    setTemperatureK(363.15);
    setDiagramTitle("HMF → DFF Selective Oxidation: CuOx/CeO2 vs Unpromoted CuOx");
    syncJsonFromPathways(reset);
  }, [syncJsonFromPathways]);

  const handleExportSvg = useCallback(() => {
    downloadText(
      "gibbs-free-energy-profile.svg",
      svgMarkup,
      "image/svg+xml;charset=utf-8",
    );
  }, [svgMarkup]);

  const handleExportCsv = useCallback(() => {
    const csv = exportGibbsProfileCsv(pathways, {
      temperatureK: safeTemperatureK,
      includeBom: true,
    });
    downloadText("gibbs-free-energy-steps.csv", csv, "text/csv;charset=utf-8");
  }, [pathways, safeTemperatureK]);

  const updateActivePathway = useCallback(
    (updater: (pw: EditablePathway) => EditablePathway) => {
      if (!activePathway) return;
      setPathways((prev) => {
        const next = prev.map((item) =>
          item.id === activePathway.id ? updater(item) : item,
        );
        setJsonDraft(JSON.stringify(next, null, 2));
        return next;
      });
    },
    [activePathway],
  );

  const handleAddPathway = useCallback(() => {
    const idx = pathways.length + 1;
    const newId = `pathway-${Date.now().toString(36)}-${idx}`;
    const newPw: EditablePathway = {
      id: newId,
      name: `Catalyst Pathway ${idx}`,
      color: FALLBACK_COLORS[(idx - 1) % FALLBACK_COLORS.length]!,
      states: [
        { label: "HMF + ½O₂ + *", kind: "reactant", deltaGKJPerMol: 0.0 },
        { label: "HMF* + O*", kind: "intermediate", deltaGKJPerMol: -14.0 },
        { label: "TS1 (O-H)", kind: "ts", deltaGKJPerMol: 32.0 },
        { label: "Alkoxide* + OH*", kind: "intermediate", deltaGKJPerMol: -20.0 },
        { label: "TS2 (β-C-H)", kind: "ts", deltaGKJPerMol: 72.0 },
        { label: "DFF + H₂O + *", kind: "product", deltaGKJPerMol: -136.8 },
      ],
    };
    const next = [...pathways, newPw];
    setPathways(next);
    setActivePathwayId(newId);
    syncJsonFromPathways(next);
  }, [pathways, syncJsonFromPathways]);

  const handleRemoveActivePathway = useCallback(() => {
    if (!activePathway || pathways.length <= 1) return;
    const next = pathways.filter((p) => p.id !== activePathway.id);
    setPathways(next);
    setActivePathwayId(next[0]?.id ?? "");
    syncJsonFromPathways(next);
  }, [activePathway, pathways, syncJsonFromPathways]);

  const handleApplyJson = useCallback(() => {
    const parsed = parsePathwaysJson(jsonDraft);
    if (!parsed.ok) {
      setJsonFeedback(parsed.error);
      return;
    }
    setPathways(parsed.pathways);
    if (!parsed.pathways.some((p) => p.id === activePathwayId)) {
      setActivePathwayId(parsed.pathways[0]?.id ?? "");
    }
    setJsonFeedback(`已成功载入 ${parsed.pathways.length} 条催化反应自由能路径。`);
  }, [jsonDraft, activePathwayId]);

  const fastestPathway = useMemo(
    () => analysis.pathways.find((p) => p.pathwayId === analysis.fastestPathwayId),
    [analysis],
  );

  const tempCelsius = safeTemperatureK - 273.15;

  return (
    <section
      className="exp-glass-card"
      data-testid="experiment-kinetics-gibbs-panel"
      aria-label="多路径吉布斯自由能剖面与动力学能垒跨度分析"
    >
      <div className="exp-card-header">
        <div>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Icon name="chart" size={16} />
            <span>多路径吉布斯自由能剖面与能垒跨度工作台 (Gibbs Free Energy &amp; Kozuch–Shaik Span)</span>
          </h3>
          <p>
            预载 HMF → DFF 选择性有氧氧化双催化体系对比（CuOx/CeO2 界面氧空位协同路径 vs 未促进
            CuOx），自动识别决速中间体 (TDI)、决速过渡态 (TDTS)、能垒跨度 δE、表观活化自由能
            ΔG‡_eff 及 Eyring 转换频率 TOF。
          </p>
        </div>

        <div className="exp-btn-row">
          <button
            type="button"
            className="button primary-button compact-button"
            data-testid="export-gibbs-svg-btn"
            onClick={handleExportSvg}
          >
            <Icon name="drawing" size={14} />
            <span>导出自由能剖面 SVG</span>
          </button>
          <button
            type="button"
            className="button secondary-button compact-button"
            data-testid="export-gibbs-csv-btn"
            onClick={handleExportCsv}
          >
            <Icon name="document" size={14} />
            <span>导出能量台阶 CSV</span>
          </button>
          <button
            type="button"
            className="button secondary-button compact-button"
            data-testid="reset-gibbs-preset-btn"
            onClick={handleResetPreset}
          >
            <Icon name="refresh" size={14} />
            <span>恢复 HMF → DFF 预设</span>
          </button>
        </div>
      </div>

      {/* Temperature & Diagram Controls */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: "10px 12px",
          borderRadius: 11,
          background: "var(--exp-surface-subtle)",
          border: "1px solid var(--exp-glass-border)",
          marginBottom: 14,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <label
            htmlFor="gibbs-temperature-k-input"
            style={{ fontSize: 12, fontWeight: 600 }}
          >
            反应温度 T (K)：
          </label>
          <input
            id="gibbs-temperature-k-input"
            data-testid="gibbs-temperature-input"
            type="number"
            min={50}
            max={2000}
            step={5}
            className="exp-input"
            style={{ width: 96 }}
            value={temperatureK}
            onChange={(e) => setTemperatureK(Number(e.target.value))}
          />
          <span className="experiment-command-pill">
            {tempCelsius >= 0 ? `+${tempCelsius.toFixed(1)}` : tempCelsius.toFixed(1)} °C · RT ={" "}
            {analysis.thermalEnergyRTKJPerMol.toFixed(2)} kJ/mol
          </span>
          <div className="exp-preset-chips">
            {TEMPERATURE_PRESETS_K.map((preset) => (
              <button
                key={preset.kelvin}
                type="button"
                className="exp-chip"
                style={
                  Math.abs(safeTemperatureK - preset.kelvin) < 0.2
                    ? {
                        borderColor: "var(--exp-accent-border)",
                        background: "var(--exp-accent-soft)",
                        fontWeight: 620,
                      }
                    : undefined
                }
                onClick={() => setTemperatureK(preset.kelvin)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            type="text"
            aria-label="自由能剖面图标题"
            className="exp-input"
            style={{ minWidth: 230 }}
            value={diagramTitle}
            onChange={(e) => setDiagramTitle(e.target.value)}
            placeholder="输入 SVG 图表标题"
          />
          <div className="exp-btn-row">
            <button
              type="button"
              data-testid="gibbs-editor-mode-table"
              className={`button compact-button ${
                editorMode === "table" ? "primary-button" : "secondary-button"
              }`}
              onClick={() => setEditorMode("table")}
            >
              表格行编辑
            </button>
            <button
              type="button"
              data-testid="gibbs-editor-mode-json"
              className={`button compact-button ${
                editorMode === "json" ? "primary-button" : "secondary-button"
              }`}
              onClick={() => {
                setJsonDraft(JSON.stringify(pathways, null, 2));
                setJsonFeedback("");
                setEditorMode("json");
              }}
            >
              JSON 编辑
            </button>
          </div>
        </div>
      </div>

      {/* Publication-Grade SVG Viewer */}
      <div
        data-testid="gibbs-profile-svg-preview"
        style={{
          width: "100%",
          borderRadius: 12,
          overflow: "hidden",
          border: "1px solid var(--exp-glass-border)",
          background: "#ffffff",
          marginBottom: 14,
        }}
        // SVG markup is generated deterministically with XML entity escaping on all labels and colors
        dangerouslySetInnerHTML={{ __html: inlineSvgHtml }}
      />

      {/* Multi-Pathway Kinetic Comparison Summary */}
      {fastestPathway && (
        <div
          className="exp-plan-preview"
          style={{ marginBottom: 14, justifyContent: "space-between" }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="experiment-command-pill">动力学最优路径</span>
            <strong>{fastestPathway.pathwayName}</strong>
            <span style={{ color: "var(--exp-muted)" }}>
              δE = {fastestPathway.energeticSpanKJPerMol.toFixed(1)} kJ/mol · ΔG‡_eff ={" "}
              {fastestPathway.apparentBarrierKJPerMol.toFixed(2)} kJ/mol · TOF ={" "}
              {formatTofValue(fastestPathway.tofPerSec)} s⁻¹
            </span>
          </div>
          {analysis.barrierAdvantageTopTwoKJPerMol !== null &&
            analysis.selectivityRatioTopTwo !== null && (
              <span className="experiment-command-pill">
                ΔΔG‡_eff = -{analysis.barrierAdvantageTopTwoKJPerMol.toFixed(2)} kJ/mol · 速率提升{" "}
                {formatTofValue(analysis.selectivityRatioTopTwo)}×
              </span>
            )}
        </div>
      )}

      {/* Per-Pathway Kozuch–Shaik Energetic Span Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
          gap: 12,
          marginBottom: 16,
        }}
      >
        {analysis.pathways.map((pw) => {
          const isFastest = pw.pathwayId === analysis.fastestPathwayId;
          return (
            <div
              key={pw.pathwayId}
              data-testid={`gibbs-pathway-summary-${pw.pathwayId}`}
              style={{
                padding: "12px 14px",
                borderRadius: 12,
                border: isFastest
                  ? "1.5px solid var(--exp-accent-border)"
                  : "1px solid var(--exp-glass-border)",
                background: "var(--exp-surface-subtle)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: "50%",
                      background: pw.color,
                      display: "inline-block",
                      flexShrink: 0,
                    }}
                  />
                  <strong style={{ fontSize: 13 }}>{pw.pathwayName}</strong>
                </div>
                {isFastest && (
                  <span className="exp-status-badge" data-status="completed">
                    最优活性路径
                  </span>
                )}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: "6px 10px",
                  fontSize: 12,
                }}
              >
                <div>
                  <span style={{ color: "var(--exp-muted)" }}>热力学驱动力 ΔG_rxn：</span>
                  <strong>
                    {pw.deltaGRxnKJPerMol > 0 ? "+" : ""}
                    {pw.deltaGRxnKJPerMol.toFixed(1)} kJ/mol
                  </strong>
                </div>
                <div>
                  <span style={{ color: "var(--exp-muted)" }}>能垒跨度 δE：</span>
                  <strong>{pw.energeticSpanKJPerMol.toFixed(1)} kJ/mol</strong>
                </div>
                <div>
                  <span style={{ color: "var(--exp-muted)" }}>表观活化能 ΔG‡_eff：</span>
                  <strong>{pw.apparentBarrierKJPerMol.toFixed(2)} kJ/mol</strong>
                </div>
                <div>
                  <span style={{ color: "var(--exp-muted)" }}>Eyring TOF：</span>
                  <strong>
                    {formatTofValue(pw.tofPerSec)} s⁻¹ ({formatTofValue(pw.tofPerHour)} h⁻¹)
                  </strong>
                </div>
                <div>
                  <span style={{ color: "var(--exp-muted)" }}>决速中间体 TDI：</span>
                  <span>
                    {pw.tdi
                      ? `${pw.tdi.label} (${pw.tdi.deltaGKJPerMol.toFixed(1)} kJ/mol)`
                      : "—"}
                  </span>
                </div>
                <div>
                  <span style={{ color: "var(--exp-muted)" }}>决速过渡态 TDTS：</span>
                  <span>
                    {pw.tdts
                      ? `${pw.tdts.label} (${pw.tdts.deltaGKJPerMol >= 0 ? "+" : ""}${pw.tdts.deltaGKJPerMol.toFixed(1)}‡)`
                      : "—"}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Pathway Editor: Table Mode vs JSON Mode */}
      {editorMode === "table" && activePathway ? (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            border: "1px solid var(--exp-glass-border)",
            background: "var(--exp-surface-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div className="exp-preset-chips" role="tablist" aria-label="选择要编辑的催化路径">
              {pathways.map((pw) => (
                <button
                  key={pw.id}
                  type="button"
                  role="tab"
                  aria-selected={pw.id === activePathway.id}
                  className="exp-chip"
                  style={
                    pw.id === activePathway.id
                      ? {
                          borderColor: pw.color,
                          background: "var(--exp-accent-soft)",
                          fontWeight: 650,
                        }
                      : undefined
                  }
                  onClick={() => setActivePathwayId(pw.id)}
                >
                  <span
                    style={{
                      display: "inline-block",
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: pw.color,
                      marginRight: 6,
                    }}
                  />
                  {pw.name}
                </button>
              ))}
              <button
                type="button"
                className="button secondary-button compact-button"
                data-testid="add-gibbs-pathway-btn"
                onClick={handleAddPathway}
              >
                + 新增对比路径
              </button>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <input
                type="text"
                aria-label="当前路径名称"
                className="exp-input"
                style={{ width: 220 }}
                value={activePathway.name}
                onChange={(e) =>
                  updateActivePathway((pw) => ({ ...pw, name: e.target.value }))
                }
              />
              <input
                type="color"
                aria-label="当前路径颜色"
                value={
                  /^#[0-9a-fA-F]{6}$/.test(activePathway.color)
                    ? activePathway.color
                    : "#2563eb"
                }
                style={{
                  width: 34,
                  height: 32,
                  padding: 2,
                  borderRadius: 8,
                  border: "1px solid var(--exp-glass-border)",
                  cursor: "pointer",
                }}
                onChange={(e) =>
                  updateActivePathway((pw) => ({ ...pw, color: e.target.value }))
                }
              />
              {pathways.length > 1 && (
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  onClick={handleRemoveActivePathway}
                >
                  删除此路径
                </button>
              )}
            </div>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                fontSize: 12,
              }}
            >
              <thead>
                <tr
                  style={{
                    borderBottom: "1px solid var(--exp-glass-border)",
                    textAlign: "left",
                    color: "var(--exp-muted)",
                  }}
                >
                  <th style={{ padding: "6px 8px", width: 44 }}>步骤</th>
                  <th style={{ padding: "6px 8px" }}>物种 / 过渡态标签</th>
                  <th style={{ padding: "6px 8px", width: 190 }}>状态类型 (Kind)</th>
                  <th style={{ padding: "6px 8px", width: 145 }}>相对自由能 ΔG (kJ/mol)</th>
                  <th style={{ padding: "6px 8px", width: 115 }}>单步 ΔG</th>
                  <th style={{ padding: "6px 8px", width: 105 }}>动力学角色</th>
                  <th style={{ padding: "6px 8px", width: 76 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {activePathway.states.map((st, idx) => {
                  const prevG =
                    idx > 0 ? activePathway.states[idx - 1]!.deltaGKJPerMol : st.deltaGKJPerMol;
                  const stepDelta = idx > 0 ? st.deltaGKJPerMol - prevG : 0;
                  const isTdi = activePathwayAnalysis?.tdi?.stateIndex === idx;
                  const isTdts = activePathwayAnalysis?.tdts?.stateIndex === idx;

                  return (
                    <tr
                      key={`${activePathway.id}-row-${idx}`}
                      style={{ borderBottom: "1px solid var(--exp-glass-border)" }}
                    >
                      <td style={{ padding: "6px 8px", fontFamily: "var(--mono, monospace)" }}>
                        #{idx + 1}
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        <input
                          type="text"
                          aria-label={`状态 ${idx + 1} 标签`}
                          className="exp-input"
                          style={{ width: "100%", minWidth: 140 }}
                          value={st.label}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateActivePathway((pw) => ({
                              ...pw,
                              states: pw.states.map((row, rIdx) =>
                                rIdx === idx ? { ...row, label: val } : row,
                              ),
                            }));
                          }}
                        />
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        <select
                          aria-label={`状态 ${idx + 1} 类型`}
                          className="experiment-select"
                          style={{ width: "100%" }}
                          value={st.kind}
                          onChange={(e) => {
                            const nextKind = e.target.value as GibbsStateKind;
                            updateActivePathway((pw) => ({
                              ...pw,
                              states: pw.states.map((row, rIdx) =>
                                rIdx === idx ? { ...row, kind: nextKind } : row,
                              ),
                            }));
                          }}
                        >
                          {STATE_KIND_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        <input
                          type="number"
                          step="0.5"
                          aria-label={`状态 ${idx + 1} 自由能`}
                          className="exp-input"
                          style={{ width: "100%" }}
                          value={st.deltaGKJPerMol}
                          onChange={(e) => {
                            const num = Number(e.target.value);
                            if (!Number.isFinite(num)) return;
                            updateActivePathway((pw) => ({
                              ...pw,
                              states: pw.states.map((row, rIdx) =>
                                rIdx === idx ? { ...row, deltaGKJPerMol: num } : row,
                              ),
                            }));
                          }}
                        />
                      </td>
                      <td
                        style={{
                          padding: "6px 8px",
                          fontFamily: "var(--mono, monospace)",
                          color:
                            idx === 0
                              ? "var(--exp-muted)"
                              : stepDelta > 0
                                ? "#dc2626"
                                : "#059669",
                        }}
                      >
                        {idx === 0
                          ? "基准 (0.0)"
                          : `${stepDelta > 0 ? "+" : ""}${stepDelta.toFixed(1)} kJ/mol`}
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        {isTdi && (
                          <span className="experiment-command-pill" title="决速中间体 (TDI)">
                            TDI
                          </span>
                        )}
                        {isTdts && (
                          <span
                            className="exp-status-badge"
                            data-status="waiting_approval"
                            title="决速过渡态 (TDTS)"
                          >
                            TDTS‡
                          </span>
                        )}
                        {!isTdi && !isTdts && (
                          <span style={{ color: "var(--exp-muted)" }}>—</span>
                        )}
                      </td>
                      <td style={{ padding: "6px 8px" }}>
                        <button
                          type="button"
                          className="button secondary-button compact-button"
                          disabled={activePathway.states.length <= 2}
                          title="删除此能量态"
                          onClick={() =>
                            updateActivePathway((pw) => ({
                              ...pw,
                              states: pw.states.filter((_, rIdx) => rIdx !== idx),
                            }))
                          }
                        >
                          删除
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="exp-btn-row" style={{ marginTop: 4 }}>
            <button
              type="button"
              className="button secondary-button compact-button"
              data-testid="add-gibbs-state-row-btn"
              onClick={() =>
                updateActivePathway((pw) => {
                  const last = pw.states[pw.states.length - 1];
                  const nextKind: GibbsStateKind =
                    last?.kind === "intermediate" || last?.kind === "reactant"
                      ? "ts"
                      : "intermediate";
                  const nextG = last
                    ? Number((last.deltaGKJPerMol + (nextKind === "ts" ? 35 : -25)).toFixed(1))
                    : 0;
                  return {
                    ...pw,
                    states: [
                      ...pw.states,
                      {
                        label:
                          nextKind === "ts"
                            ? `TS${pw.states.filter((s) => s.kind === "ts").length + 1}`
                            : `Int${pw.states.filter((s) => s.kind === "intermediate").length + 1}*`,
                        kind: nextKind,
                        deltaGKJPerMol: nextG,
                      },
                    ],
                  };
                })
              }
            >
              + 添加能量台阶 / 过渡态
            </button>
          </div>
        </div>
      ) : (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 12,
            border: "1px solid var(--exp-glass-border)",
            background: "var(--exp-surface-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <strong style={{ fontSize: 12.5 }}>
              GibbsPathwayInput[] JSON 批量编辑（支持直接粘贴 DFT 计算相对自由能数组）
            </strong>
            <div className="exp-btn-row">
              <button
                type="button"
                className="button primary-button compact-button"
                data-testid="apply-gibbs-json-btn"
                onClick={handleApplyJson}
              >
                解析并应用 JSON
              </button>
              <button
                type="button"
                className="button secondary-button compact-button"
                onClick={() => syncJsonFromPathways(pathways)}
              >
                从当前剖面同步 JSON
              </button>
            </div>
          </div>

          <textarea
            data-testid="gibbs-json-textarea"
            aria-label="多路径吉布斯自由能 JSON 编辑器"
            className="exp-launcher-textarea"
            style={{
              minHeight: 200,
              fontFamily: "var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
              fontSize: 11.5,
            }}
            value={jsonDraft}
            onChange={(e) => setJsonDraft(e.target.value)}
          />

          {jsonFeedback && (
            <div className="exp-inline-notice" role="status">
              <span>{jsonFeedback}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default KineticsAndGibbsPanel;
