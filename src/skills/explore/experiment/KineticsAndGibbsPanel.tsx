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
import {
  DEFAULT_REF_TEMPERATURE_K,
  evaluateKineticIsotopeEffect,
  fitArrheniusEquation,
  fitEyringEquation,
  type EyringFitResult,
  type KieMechanisticRegime,
} from "../../../shared/scientific-engines/kineticsThermodynamics";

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

interface EditableKineticRow {
  id: string;
  temperatureK: string;
  rateConstant: string;
  sigmaK: string;
}

interface KineticsEyringKiePreset {
  readonly id: string;
  readonly label: string;
  readonly rateUnit: string;
  readonly refTemperatureK: string;
  readonly kappa: string;
  readonly rows: ReadonlyArray<EditableKineticRow>;
  readonly kie: {
    readonly kH: string;
    readonly sigmaKH: string;
    readonly kD: string;
    readonly sigmaKD: string;
    readonly temperatureK: string;
  };
}

const KINETICS_EYRING_PRESETS: ReadonlyArray<KineticsEyringKiePreset> = [
  {
    id: "hmf-cuox-ceo2",
    label: "HMF → DFF 催化氧化动力学 (CuOx/CeO₂, 60–100 °C, β-C–H/D)",
    rateUnit: "s⁻¹",
    refTemperatureK: "298.15",
    kappa: "1",
    rows: [
      { id: "k-333", temperatureK: "333.15", rateConstant: "0.00142", sigmaK: "0.00006" },
      { id: "k-343", temperatureK: "343.15", rateConstant: "0.00318", sigmaK: "0.00012" },
      { id: "k-353", temperatureK: "353.15", rateConstant: "0.00675", sigmaK: "0.00024" },
      { id: "k-363", temperatureK: "363.15", rateConstant: "0.01380", sigmaK: "0.00045" },
      { id: "k-373", temperatureK: "373.15", rateConstant: "0.02710", sigmaK: "0.00090" },
    ],
    kie: {
      kH: "0.01380",
      sigmaKH: "0.00045",
      kD: "0.00315",
      sigmaKD: "0.00012",
      temperatureK: "363.15",
    },
  },
  {
    id: "quantum-tunneling-hat",
    label: "氢原子转移量子隧穿对照 (Cu(III)–OH HAT 活化, 15–35 °C, kH/kD > 7.5)",
    rateUnit: "s⁻¹",
    refTemperatureK: "298.15",
    kappa: "1",
    rows: [
      { id: "qt-288", temperatureK: "288.15", rateConstant: "0.00850", sigmaK: "0.00030" },
      { id: "qt-293", temperatureK: "293.15", rateConstant: "0.01120", sigmaK: "0.00040" },
      { id: "qt-298", temperatureK: "298.15", rateConstant: "0.01460", sigmaK: "0.00050" },
      { id: "qt-303", temperatureK: "303.15", rateConstant: "0.01890", sigmaK: "0.00060" },
      { id: "qt-308", temperatureK: "308.15", rateConstant: "0.02420", sigmaK: "0.00080" },
    ],
    kie: {
      kH: "0.01460",
      sigmaKH: "0.00050",
      kD: "0.00118",
      sigmaKD: "0.00005",
      temperatureK: "298.15",
    },
  },
];

const KIE_REGIME_META: Readonly<
  Record<
    KieMechanisticRegime,
    { readonly label: string; readonly statusAttr: "completed" | "waiting_approval" | "failed" | "running" }
  >
> = {
  inverse_or_equilibrium: {
    label: "反同位素效应 / 前平衡配位归属 (kH/kD < 1)",
    statusAttr: "running",
  },
  secondary_kie: {
    label: "二级同位素效应 / 非决速步 (Secondary KIE)",
    statusAttr: "waiting_approval",
  },
  primary_classical_kie: {
    label: "✓ 经典一级动力学同位素效应 (Primary Classical KIE)",
    statusAttr: "completed",
  },
  quantum_tunneling_suspected: {
    label: "⚡ 突破半经典极限 · 疑似氢量子隧穿 (Quantum Tunneling)",
    statusAttr: "failed",
  },
};

function formatCi95Badge(
  ci: [number, number] | undefined,
  unit: string,
  digits = 2,
): string {
  if (!ci) {
    return "95% CI: df = 0 (需 ≥3 温度点)";
  }
  return `95% CI [${ci[0].toFixed(digits)}, ${ci[1].toFixed(digits)}] ${unit}`;
}

function EyringLinearMiniPlot({ eyring }: { readonly eyring: EyringFitResult }) {
  const width = 480;
  const height = 252;
  const padL = 56;
  const padR = 20;
  const padT = 30;
  const padB = 40;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const sortedPts = [...eyring.predictedPoints].sort(
    (a, b) => a.invTemperature1000PerK - b.invTemperature1000PerK,
  );

  const xs = sortedPts.map((p) => p.invTemperature1000PerK);
  const ys = sortedPts.flatMap((p) => [p.observedLnKOverT, p.predictedLnKOverT]);

  const rawMinX = Math.min(...xs);
  const rawMaxX = Math.max(...xs);
  const spanX = Math.max(rawMaxX - rawMinX, 0.08);
  const xMin = rawMinX - spanX * 0.12;
  const xMax = rawMaxX + spanX * 0.12;

  const rawMinY = Math.min(...ys);
  const rawMaxY = Math.max(...ys);
  const spanY = Math.max(rawMaxY - rawMinY, 0.6);
  const yMin = rawMinY - spanY * 0.15;
  const yMax = rawMaxY + spanY * 0.15;

  const toX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
  const toY = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

  const first = sortedPts[0]!;
  const last = sortedPts[sortedPts.length - 1]!;
  const dx = last.invTemperature1000PerK - first.invTemperature1000PerK;
  const slope1000 =
    Math.abs(dx) > 1e-12
      ? (last.predictedLnKOverT - first.predictedLnKOverT) / dx
      : 0;
  const lineX0 = rawMinX - spanX * 0.06;
  const lineX1 = rawMaxX + spanX * 0.06;
  const lineY0 = first.predictedLnKOverT + slope1000 * (lineX0 - first.invTemperature1000PerK);
  const lineY1 = first.predictedLnKOverT + slope1000 * (lineX1 - first.invTemperature1000PerK);

  const xTicks = [0, 1, 2, 3, 4].map((i) => xMin + (i / 4) * (xMax - xMin));
  const yTicks = [0, 1, 2, 3, 4].map((i) => yMin + (i / 4) * (yMax - yMin));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", height: "auto", display: "block" }}
      role="img"
      aria-label="Eyring 线性回归图 ln(k/T) vs 1000/T"
      data-testid="eyring-linear-svg-plot"
    >
      <rect x={0} y={0} width={width} height={height} fill="#ffffff" rx={10} />
      <text
        x={padL}
        y={19}
        fontSize={11.5}
        fontWeight={650}
        fill="#0f172a"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        {`Eyring 线性拟合 ln(k/T) vs 1000/T · R² = ${eyring.rSquared.toFixed(4)}`}
      </text>

      {yTicks.map((yt, idx) => {
        const py = toY(yt);
        return (
          <g key={`ey-y-${idx}`}>
            <line
              x1={padL}
              y1={py}
              x2={padL + plotW}
              y2={py}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <text
              x={padL - 6}
              y={py + 3.5}
              textAnchor="end"
              fontSize={10}
              fill="#64748b"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              {yt.toFixed(1)}
            </text>
          </g>
        );
      })}

      {xTicks.map((xt, idx) => {
        const px = toX(xt);
        return (
          <g key={`ey-x-${idx}`}>
            <line
              x1={px}
              y1={padT}
              x2={px}
              y2={padT + plotH}
              stroke="#f1f5f9"
              strokeWidth={1}
            />
            <text
              x={px}
              y={padT + plotH + 14}
              textAnchor="middle"
              fontSize={10}
              fill="#64748b"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              {xt.toFixed(2)}
            </text>
          </g>
        );
      })}

      <rect
        x={padL}
        y={padT}
        width={plotW}
        height={plotH}
        fill="none"
        stroke="#cbd5e1"
        strokeWidth={1.1}
      />

      {/* Fitted Eyring Regression Line */}
      <line
        x1={toX(lineX0)}
        y1={toY(lineY0)}
        x2={toX(lineX1)}
        y2={toY(lineY1)}
        stroke="#2563eb"
        strokeWidth={2.2}
      />

      {/* Observed Points & Residual Stems */}
      {sortedPts.map((pt, idx) => {
        const cx = toX(pt.invTemperature1000PerK);
        const cyObs = toY(pt.observedLnKOverT);
        const cyPred = toY(pt.predictedLnKOverT);
        return (
          <g key={`ey-pt-${idx}`}>
            <line
              x1={cx}
              y1={cyObs}
              x2={cx}
              y2={cyPred}
              stroke="#94a3b8"
              strokeDasharray="2 2"
              strokeWidth={1}
            />
            <circle
              cx={cx}
              cy={cyObs}
              r={4.5}
              fill="#ea580c"
              stroke="#ffffff"
              strokeWidth={1.5}
            />
            <text
              x={cx}
              y={cyObs - 8}
              textAnchor="middle"
              fontSize={9.5}
              fill="#334155"
              fontFamily="system-ui, -apple-system, sans-serif"
            >
              {`${Math.round(pt.temperatureK)}K`}
            </text>
          </g>
        );
      })}

      {/* Axis Titles */}
      <text
        x={padL + plotW / 2}
        y={height - 7}
        textAnchor="middle"
        fontSize={11}
        fontWeight={600}
        fill="#334155"
        fontFamily="system-ui, -apple-system, sans-serif"
      >
        1000 / T (K⁻¹)
      </text>
      <text
        x={14}
        y={padT + plotH / 2}
        textAnchor="middle"
        fontSize={11}
        fontWeight={600}
        fill="#334155"
        fontFamily="system-ui, -apple-system, sans-serif"
        transform={`rotate(-90 14 ${padT + plotH / 2})`}
      >
        ln(k / T)
      </text>
    </svg>
  );
}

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

  // Arrhenius · Eyring · KIE Transition-State Kinetics Calculator State
  const defaultKineticsPreset = KINETICS_EYRING_PRESETS[0]!;
  const [activeKineticsPresetId, setActiveKineticsPresetId] = useState<string>(
    defaultKineticsPreset.id,
  );
  const [kineticRows, setKineticRows] = useState<EditableKineticRow[]>(() =>
    defaultKineticsPreset.rows.map((r) => ({ ...r })),
  );
  const [eyringRefTempKInput, setEyringRefTempKInput] = useState<string>(
    defaultKineticsPreset.refTemperatureK,
  );
  const [eyringKappaInput, setEyringKappaInput] = useState<string>(
    defaultKineticsPreset.kappa,
  );
  const [kieKHInput, setKieKHInput] = useState<string>(defaultKineticsPreset.kie.kH);
  const [kieSigmaKHInput, setKieSigmaKHInput] = useState<string>(
    defaultKineticsPreset.kie.sigmaKH,
  );
  const [kieKDInput, setKieKDInput] = useState<string>(defaultKineticsPreset.kie.kD);
  const [kieSigmaKDInput, setKieSigmaKDInput] = useState<string>(
    defaultKineticsPreset.kie.sigmaKD,
  );
  const [kieTempKInput, setKieTempKInput] = useState<string>(
    defaultKineticsPreset.kie.temperatureK,
  );

  const handleLoadKineticsPreset = useCallback((preset: KineticsEyringKiePreset) => {
    setActiveKineticsPresetId(preset.id);
    setKineticRows(preset.rows.map((r) => ({ ...r })));
    setEyringRefTempKInput(preset.refTemperatureK);
    setEyringKappaInput(preset.kappa);
    setKieKHInput(preset.kie.kH);
    setKieSigmaKHInput(preset.kie.sigmaKH);
    setKieKDInput(preset.kie.kD);
    setKieSigmaKDInput(preset.kie.sigmaKD);
    setKieTempKInput(preset.kie.temperatureK);
  }, []);

  const handleUpdateKineticRow = useCallback(
    (id: string, field: keyof Omit<EditableKineticRow, "id">, value: string) => {
      setKineticRows((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
      );
    },
    [],
  );

  const handleAddKineticRow = useCallback(() => {
    setKineticRows((prev) => {
      const last = prev[prev.length - 1];
      const lastT = last ? Number(last.temperatureK) : 353.15;
      const lastK = last ? Number(last.rateConstant) : 0.01;
      const nextT = Number.isFinite(lastT) && lastT > 0 ? lastT + 10 : 383.15;
      const nextK = Number.isFinite(lastK) && lastK > 0 ? Number((lastK * 1.85).toPrecision(3)) : 0.05;
      return [
        ...prev,
        {
          id: `k-custom-${Date.now().toString(36)}-${prev.length + 1}`,
          temperatureK: nextT.toFixed(2),
          rateConstant: String(nextK),
          sigmaK: last?.sigmaK.trim() ? Number((nextK * 0.035).toPrecision(2)).toString() : "",
        },
      ];
    });
  }, []);

  const handleRemoveKineticRow = useCallback((id: string) => {
    setKineticRows((prev) => (prev.length > 2 ? prev.filter((r) => r.id !== id) : prev));
  }, []);

  const kineticsEvaluation = useMemo(() => {
    try {
      const parsedPoints = kineticRows.map((row) => {
        const temperatureKVal = Number(row.temperatureK);
        const rateConstantVal = Number(row.rateConstant);
        const sigmaTrimmed = row.sigmaK.trim();
        const sigmaVal = sigmaTrimmed ? Number(sigmaTrimmed) : undefined;
        return {
          temperatureK: temperatureKVal,
          rateConstant: rateConstantVal,
          ...(sigmaVal !== undefined ? { sigmaK: sigmaVal } : {}),
        };
      });

      const refT = eyringRefTempKInput.trim()
        ? Number(eyringRefTempKInput)
        : DEFAULT_REF_TEMPERATURE_K;
      const kappaVal = eyringKappaInput.trim() ? Number(eyringKappaInput) : 1;

      const arrhenius = fitArrheniusEquation(parsedPoints);
      const eyring = fitEyringEquation(parsedPoints, {
        refTemperatureK: refT,
        transmissionCoefficientKappa: kappaVal,
      });

      return { ok: true as const, arrhenius, eyring };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [kineticRows, eyringRefTempKInput, eyringKappaInput]);

  const kieEvaluation = useMemo(() => {
    try {
      const sigmaKHTrimmed = kieSigmaKHInput.trim();
      const sigmaKDTrimmed = kieSigmaKDInput.trim();
      const tempTrimmed = kieTempKInput.trim();
      const result = evaluateKineticIsotopeEffect({
        kH: Number(kieKHInput),
        kD: Number(kieKDInput),
        ...(sigmaKHTrimmed ? { sigmaKH: Number(sigmaKHTrimmed) } : {}),
        ...(sigmaKDTrimmed ? { sigmaKD: Number(sigmaKDTrimmed) } : {}),
        temperatureK: tempTrimmed ? Number(tempTrimmed) : DEFAULT_REF_TEMPERATURE_K,
      });
      return { ok: true as const, result };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [kieKHInput, kieSigmaKHInput, kieKDInput, kieSigmaKDInput, kieTempKInput]);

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

      {/* Integrated Arrhenius · Eyring Transition-State Fitting & KIE (kH/kD) Calculator Card */}
      <div
        data-testid="experiment-arrhenius-eyring-kie-card"
        style={{
          marginTop: 18,
          padding: "16px 16px",
          borderRadius: 13,
          border: "1px solid var(--exp-accent-border)",
          background: "var(--exp-surface-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="experiment-command-pill">
                Transition-State Theory · Arrhenius · Eyring · KIE
              </span>
              <h4 style={{ margin: 0, fontSize: 14, fontWeight: 650 }}>
                Arrhenius (Eₐ, ln A) · Eyring (ΔH‡, ΔS‡, ΔG‡) 过渡态拟合与 KIE (k_H/k_D) 计算器
              </h4>
            </div>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--exp-muted)" }}>
              支持多温度速率常数 (T, k, σ_k) 加权/常规最小二乘回归、Student-t 双侧 95% 置信区间协方差传播，以及氘代动力学同位素效应 (KIE) 半经典零点能极限与氢量子隧穿诊断。
            </p>
          </div>

          <div className="exp-preset-chips" role="group" aria-label="动力学与 KIE 实验预设">
            {KINETICS_EYRING_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="exp-chip"
                data-testid={`kinetics-preset-${preset.id}`}
                style={
                  activeKineticsPresetId === preset.id
                    ? {
                        borderColor: "var(--exp-accent-border)",
                        background: "var(--exp-accent-soft)",
                        color: "var(--exp-accent)",
                        fontWeight: 620,
                      }
                    : undefined
                }
                onClick={() => handleLoadKineticsPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Eyring Reference Temperature & Kappa Options + Interactive (T, k, sigma_k) Table + Eyring Mini SVG */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(330px, 1fr))",
            gap: 14,
            alignItems: "start",
          }}
        >
          {/* Left: Multi-temperature (T, k) Editor */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 11,
              border: "1px solid var(--exp-glass-border)",
              background: "var(--exp-glass-card)",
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
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <strong style={{ fontSize: 12.5 }}>
                多温度动力学实测序列 (T, k, σ_k)
              </strong>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <span>T_ref (K):</span>
                  <input
                    type="number"
                    step="5"
                    min={10}
                    className="exp-input"
                    style={{ width: 78, height: 28, padding: "0 6px" }}
                    aria-label="Eyring 参考温度 T_ref (K)"
                    data-testid="eyring-ref-temp-input"
                    value={eyringRefTempKInput}
                    onChange={(e) => setEyringRefTempKInput(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="exp-chip"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  title="将 Eyring T_ref 同步为上方自由能剖面温度"
                  onClick={() => setEyringRefTempKInput(safeTemperatureK.toFixed(2))}
                >
                  同步 {safeTemperatureK.toFixed(2)} K
                </button>
                <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <span>κ:</span>
                  <input
                    type="number"
                    step="0.1"
                    min={0.01}
                    className="exp-input"
                    style={{ width: 56, height: 28, padding: "0 6px" }}
                    aria-label="透射系数 kappa"
                    value={eyringKappaInput}
                    onChange={(e) => setEyringKappaInput(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  data-testid="kinetics-add-point-btn"
                  onClick={handleAddKineticRow}
                >
                  ＋ 新增温度点
                </button>
              </div>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--exp-glass-border)",
                      color: "var(--exp-muted)",
                      textAlign: "left",
                    }}
                  >
                    <th style={{ padding: "5px 4px" }}>T (K)</th>
                    <th style={{ padding: "5px 4px" }}>°C</th>
                    <th style={{ padding: "5px 4px" }}>速率常数 k (s⁻¹)</th>
                    <th style={{ padding: "5px 4px" }}>不确定度 σ_k (选填)</th>
                    <th style={{ padding: "5px 4px" }} aria-label="删除行" />
                  </tr>
                </thead>
                <tbody>
                  {kineticRows.map((row, idx) => {
                    const tNum = Number(row.temperatureK);
                    const tC = Number.isFinite(tNum) ? (tNum - 273.15).toFixed(1) : "—";
                    return (
                      <tr
                        key={row.id}
                        style={{ borderBottom: "1px solid rgba(148, 163, 184, 0.14)" }}
                      >
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            step="5"
                            className="exp-input"
                            style={{ width: 80, height: 28, padding: "0 6px" }}
                            aria-label={`动力学点 ${idx + 1} 温度 K`}
                            value={row.temperatureK}
                            onChange={(e) =>
                              handleUpdateKineticRow(row.id, "temperatureK", e.target.value)
                            }
                          />
                        </td>
                        <td
                          style={{
                            padding: "4px",
                            color: "var(--exp-muted)",
                            fontFamily: "var(--mono, monospace)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {tC} °C
                        </td>
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            step="0.0005"
                            className="exp-input"
                            style={{ width: 96, height: 28, padding: "0 6px" }}
                            aria-label={`动力学点 ${idx + 1} 速率常数 k`}
                            value={row.rateConstant}
                            onChange={(e) =>
                              handleUpdateKineticRow(row.id, "rateConstant", e.target.value)
                            }
                          />
                        </td>
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            step="0.0001"
                            placeholder="OLS 无权重"
                            className="exp-input"
                            style={{ width: 92, height: 28, padding: "0 6px" }}
                            aria-label={`动力学点 ${idx + 1} 误差 sigma_k`}
                            value={row.sigmaK}
                            onChange={(e) =>
                              handleUpdateKineticRow(row.id, "sigmaK", e.target.value)
                            }
                          />
                        </td>
                        <td style={{ padding: "4px", textAlign: "right" }}>
                          <button
                            type="button"
                            className="button secondary-button compact-button"
                            style={{ padding: "2px 6px", height: 26 }}
                            disabled={kineticRows.length <= 2}
                            title="删除该温度点"
                            onClick={() => handleRemoveKineticRow(row.id)}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Linear ln(k/T) vs 1000/T Eyring SVG Mini-Plot */}
          <div
            style={{
              borderRadius: 11,
              border: "1px solid var(--exp-glass-border)",
              background: "#ffffff",
              overflow: "hidden",
              padding: 4,
            }}
          >
            {kineticsEvaluation.ok ? (
              <EyringLinearMiniPlot eyring={kineticsEvaluation.eyring} />
            ) : (
              <div className="exp-approval-box" role="alert" style={{ margin: 8, fontSize: 12 }}>
                动力学拟合校验提示：{kineticsEvaluation.error}
              </div>
            )}
          </div>
        </div>

        {/* Fitted Arrhenius & Eyring KPI Cards with 95% CI Badges */}
        {kineticsEvaluation.ok && (
          <div className="exp-kpi-grid" data-testid="arrhenius-eyring-kpis">
            <div className="exp-kpi-card" style={{ cursor: "default" }}>
              <span className="exp-kpi-label">
                Arrhenius 表观活化能 Eₐ ({kineticsEvaluation.arrhenius.isWeighted ? "加权 WLS" : "OLS"})
              </span>
              <span className="exp-kpi-value" data-testid="arrhenius-ea-value">
                {kineticsEvaluation.arrhenius.activationEnergyKJPerMol.toFixed(2)} kJ·mol⁻¹
              </span>
              <span
                className="experiment-command-pill"
                data-testid="arrhenius-ea-ci95-badge"
              >
                {formatCi95Badge(kineticsEvaluation.arrhenius.eaCi95, "kJ/mol")}
              </span>
              <span className="exp-kpi-meta">
                ln A = {kineticsEvaluation.arrhenius.lnA.toFixed(2)} · A ={" "}
                {kineticsEvaluation.arrhenius.preExponentialA.toExponential(2)} s⁻¹ · R² ={" "}
                {kineticsEvaluation.arrhenius.rSquared.toFixed(4)}
              </span>
            </div>

            <div className="exp-kpi-card" style={{ cursor: "default" }}>
              <span className="exp-kpi-label">Eyring 活化焓 ΔH‡</span>
              <span className="exp-kpi-value" data-testid="eyring-dh-value">
                {kineticsEvaluation.eyring.deltaHDaggerKJPerMol.toFixed(2)} kJ·mol⁻¹
              </span>
              <span
                className="experiment-command-pill"
                data-testid="eyring-dh-ci95-badge"
              >
                {formatCi95Badge(
                  kineticsEvaluation.eyring.deltaHDaggerCi95KJPerMol,
                  "kJ/mol",
                )}
              </span>
              <span className="exp-kpi-meta">
                df = {kineticsEvaluation.eyring.degreesOfFreedom} · κ ={" "}
                {kineticsEvaluation.eyring.transmissionCoefficientKappa}
              </span>
            </div>

            <div className="exp-kpi-card" style={{ cursor: "default" }}>
              <span className="exp-kpi-label">Eyring 活化熵 ΔS‡</span>
              <span className="exp-kpi-value" data-testid="eyring-ds-value">
                {kineticsEvaluation.eyring.deltaSDaggerJPerMolK.toFixed(2)} J·mol⁻¹·K⁻¹
              </span>
              <span
                className="experiment-command-pill"
                data-testid="eyring-ds-ci95-badge"
              >
                {formatCi95Badge(
                  kineticsEvaluation.eyring.deltaSDaggerCi95JPerMolK,
                  "J/(mol·K)",
                )}
              </span>
              <span className="exp-kpi-meta">
                {kineticsEvaluation.eyring.deltaSDaggerJPerMolK < -40
                  ? "缔合型有序过渡态 (ΔS‡ 显著为负)"
                  : kineticsEvaluation.eyring.deltaSDaggerJPerMolK > 20
                    ? "解离型松散过渡态 (ΔS‡ 为正)"
                    : "协同紧凑过渡态熵变区间"}
              </span>
            </div>

            <div className="exp-kpi-card" style={{ cursor: "default" }}>
              <span className="exp-kpi-label">
                活化自由能 ΔG‡ ({kineticsEvaluation.eyring.refTemperatureK.toFixed(2)} K)
              </span>
              <span className="exp-kpi-value" data-testid="eyring-dg-value">
                {kineticsEvaluation.eyring.deltaGDaggerKJPerMolAtRefT.toFixed(2)} kJ·mol⁻¹
              </span>
              <span
                className="experiment-command-pill"
                data-testid="eyring-dg-ci95-badge"
              >
                {formatCi95Badge(
                  kineticsEvaluation.eyring.deltaGDaggerCi95KJPerMolAtRefT,
                  "kJ/mol",
                )}
              </span>
              <span className="exp-kpi-meta">
                含斜率-截距精确协方差传播 · R² = {kineticsEvaluation.eyring.rSquared.toFixed(4)}
              </span>
            </div>
          </div>
        )}

        {/* Deuterium Kinetic Isotope Effect (KIE = kH / kD) & Tunneling Regime Diagnosis */}
        <div
          data-testid="kie-calculator-section"
          style={{
            padding: "12px 14px",
            borderRadius: 11,
            border: "1px solid var(--exp-glass-border)",
            background: "var(--exp-glass-card)",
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
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <strong style={{ fontSize: 13 }}>
              氘代动力学同位素效应 KIE (k_H / k_D) 与氢量子隧穿机理判据
            </strong>
            {kieEvaluation.ok && (
              <span
                className="exp-status-badge"
                data-status={KIE_REGIME_META[kieEvaluation.result.regime].statusAttr}
                data-testid="kie-regime-badge"
              >
                {KIE_REGIME_META[kieEvaluation.result.regime].label}
              </span>
            )}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
              gap: 10,
            }}
          >
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
              <span>轻同位素速率 k_H</span>
              <input
                type="number"
                step="0.0005"
                min={0.000001}
                className="exp-input"
                aria-label="轻同位素速率常数 k_H"
                data-testid="kie-input-kh"
                value={kieKHInput}
                onChange={(e) => setKieKHInput(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
              <span>误差 σ(k_H) (选填)</span>
              <input
                type="number"
                step="0.0001"
                min={0}
                className="exp-input"
                aria-label="k_H 实验标准差"
                value={kieSigmaKHInput}
                onChange={(e) => setKieSigmaKHInput(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
              <span>氘代底物速率 k_D</span>
              <input
                type="number"
                step="0.0005"
                min={0.000001}
                className="exp-input"
                aria-label="氘代速率常数 k_D"
                data-testid="kie-input-kd"
                value={kieKDInput}
                onChange={(e) => setKieKDInput(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
              <span>误差 σ(k_D) (选填)</span>
              <input
                type="number"
                step="0.0001"
                min={0}
                className="exp-input"
                aria-label="k_D 实验标准差"
                value={kieSigmaKDInput}
                onChange={(e) => setKieSigmaKDInput(e.target.value)}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
              <span>测定温度 T_KIE (K)</span>
              <input
                type="number"
                step="5"
                min={10}
                className="exp-input"
                aria-label="KIE 测定温度 K"
                data-testid="kie-input-temp-k"
                value={kieTempKInput}
                onChange={(e) => setKieTempKInput(e.target.value)}
              />
            </label>
          </div>

          {kieEvaluation.ok ? (
            <div
              className="exp-plan-preview"
              style={{ justifyContent: "space-between", alignItems: "flex-start" }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <strong data-testid="kie-ratio-value" style={{ fontSize: 13 }}>
                    k_H / k_D = {kieEvaluation.result.kie.toFixed(2)}
                    {kieEvaluation.result.kieSigma !== undefined
                      ? ` ± ${kieEvaluation.result.kieSigma.toFixed(2)}`
                      : ""}
                  </strong>
                  <span className="experiment-command-pill">
                    ΔΔG‡(D−H) = {kieEvaluation.result.deltaDeltaGDaggerKJPerMol.toFixed(2)}
                    {kieEvaluation.result.deltaDeltaGDaggerSigmaKJPerMol !== undefined
                      ? ` ± ${kieEvaluation.result.deltaDeltaGDaggerSigmaKJPerMol.toFixed(2)}`
                      : ""}{" "}
                    kJ·mol⁻¹
                  </span>
                  <span className="experiment-command-pill">
                    半经典 ZPE 上限 ≤ {kieEvaluation.result.semiclassicalPrimaryUpperLimit.toFixed(2)}{" "}
                    @ {kieEvaluation.result.temperatureK.toFixed(1)} K
                  </span>
                </div>
                <span style={{ color: "var(--exp-muted)", fontSize: 12 }}>
                  {kieEvaluation.result.mechanisticSummary}
                </span>
              </div>
            </div>
          ) : (
            <div className="exp-approval-box" role="alert" style={{ fontSize: 12 }}>
              KIE 参数校验提示：{kieEvaluation.error}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default KineticsAndGibbsPanel;
