import React, { useEffect, useMemo, useState } from "react";
import {
  CHEM21_SOLVENT_CATALOG,
  evaluateGreenChemistryMetrics,
  formatGreenChemistryReportMarkdown,
  type CatalystSustainabilityMode,
  type Chem21SolventTier,
  type GreenChemistryEvaluationInput,
  type GreenChemistryEvaluationResult,
  type GreenChemistryGrade,
  type ReactionHeatingMode,
} from "../../../shared/scientific-engines/greenChemistryMetrics";
import "./design.css";

export interface GreenStoichiometryPanelProps {
  readonly initialInput?: GreenChemistryEvaluationInput;
  readonly projectTitle?: string;
  readonly onEvaluationChange?: (result: GreenChemistryEvaluationResult) => void;
  readonly onExportMarkdown?: (markdown: string, filename: string) => void;
}

interface EditableReactantRow {
  id: string;
  name: string;
  molecularWeightGPerMol: number;
  stoichiometricCoeff: number;
  massMg: number;
}

interface GreenPresetOption {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly reactionTitle: string;
  readonly primarySolvent: string;
  readonly solventVolumeMl: number;
  readonly waterMassMg: number;
  readonly catalystAdditiveMassMg: number;
  readonly productName: string;
  readonly productMw: number;
  readonly isolatedProductMassMg: number;
  readonly temperatureC: number;
  readonly timeHours: number;
  readonly heatingMode: ReactionHeatingMode;
  readonly catalystMode: CatalystSustainabilityMode;
  readonly catalystLoadingMolPercent: number;
  readonly catalystRecyclable: boolean;
  readonly reactants: readonly EditableReactantRow[];
}

const GREEN_CHEMISTRY_PRESETS: readonly GreenPresetOption[] = [
  {
    id: "hmf-dff-green",
    label: "HMF → DFF 绿色有氧催化氧化 (CuOx/CeO₂, EtOAc)",
    badge: "CHEM21 推荐",
    reactionTitle: "Aerobic Catalytic Oxidation of 5-HMF to DFF over CuOx/CeO2",
    primarySolvent: "EtOAc",
    solventVolumeMl: 1.5,
    waterMassMg: 0,
    catalystAdditiveMassMg: 12,
    productName: "2,5-Diformylfuran (DFF)",
    productMw: 124.09,
    isolatedProductMassMg: 231,
    temperatureC: 55,
    timeHours: 4,
    heatingMode: "thermal",
    catalystMode: "earth_abundant_heterogeneous",
    catalystLoadingMolPercent: 2.0,
    catalystRecyclable: true,
    reactants: [
      {
        id: "r-hmf",
        name: "5-Hydroxymethylfurfural (HMF)",
        molecularWeightGPerMol: 126.11,
        stoichiometricCoeff: 1,
        massMg: 252.2,
      },
      {
        id: "r-o2",
        name: "Molecular Oxygen (O2)",
        molecularWeightGPerMol: 32.0,
        stoichiometricCoeff: 0.5,
        massMg: 32.0,
      },
    ],
  },
  {
    id: "diels-alder-water",
    label: "水相 100% 原子经济环加成 (H₂O, 25 °C)",
    badge: "零有机溶剂",
    reactionTitle: "On-Water Diels-Alder Cycloaddition at Ambient Temperature",
    primarySolvent: "Water",
    solventVolumeMl: 1.0,
    waterMassMg: 0,
    catalystAdditiveMassMg: 0,
    productName: "Bicyclic Cycloadduct",
    productMw: 166.17,
    isolatedProductMassMg: 318,
    temperatureC: 25,
    timeHours: 2.5,
    heatingMode: "ambient",
    catalystMode: "catalyst_free",
    catalystLoadingMolPercent: 0,
    catalystRecyclable: false,
    reactants: [
      {
        id: "r-diene",
        name: "Furfuryl Diene",
        molecularWeightGPerMol: 68.07,
        stoichiometricCoeff: 1,
        massMg: 136.1,
      },
      {
        id: "r-dienophile",
        name: "Maleic Anhydride",
        molecularWeightGPerMol: 98.1,
        stoichiometricCoeff: 1,
        massMg: 196.2,
      },
    ],
  },
  {
    id: "amide-dmf-legacy",
    label: "传统高废酰胺缩合对比 (DMF + 化学计量 HATU)",
    badge: "高危溶剂改造",
    reactionTitle: "Classical Stoichiometric HATU Amide Coupling in DMF",
    primarySolvent: "DMF",
    solventVolumeMl: 8.0,
    waterMassMg: 12000,
    catalystAdditiveMassMg: 260,
    productName: "Target Carboxamide",
    productMw: 211.26,
    isolatedProductMassMg: 168,
    temperatureC: 90,
    timeHours: 16,
    heatingMode: "thermal",
    catalystMode: "stoichiometric_activating_reagent",
    catalystLoadingMolPercent: 100,
    catalystRecyclable: false,
    reactants: [
      {
        id: "r-acid",
        name: "Benzoic Acid",
        molecularWeightGPerMol: 122.12,
        stoichiometricCoeff: 1,
        massMg: 122.1,
      },
      {
        id: "r-amine",
        name: "Benzylamine (1.2 eq)",
        molecularWeightGPerMol: 107.15,
        stoichiometricCoeff: 1,
        massMg: 128.6,
      },
      {
        id: "r-hatu",
        name: "HATU Coupling Reagent (1.2 eq)",
        molecularWeightGPerMol: 380.23,
        stoichiometricCoeff: 1,
        massMg: 456.3,
      },
    ],
  },
];

const TIER_META: Readonly<
  Record<
    Chem21SolventTier,
    {
      label: string;
      shortLabel: string;
      color: string;
      bg: string;
      border: string;
    }
  >
> = {
  recommended: {
    label: "CHEM21 Recommended · 推荐绿色溶剂",
    shortLabel: "Recommended",
    color: "#147d4b",
    bg: "rgba(20, 125, 75, 0.12)",
    border: "rgba(20, 125, 75, 0.36)",
  },
  problematic: {
    label: "CHEM21 Problematic · 需谨慎评估/放大替换",
    shortLabel: "Problematic",
    color: "#b36b00",
    bg: "rgba(204, 128, 0, 0.13)",
    border: "rgba(204, 128, 0, 0.38)",
  },
  hazardous: {
    label: "CHEM21 Hazardous · 高危受限溶剂",
    shortLabel: "Hazardous",
    color: "#c93b2b",
    bg: "rgba(201, 59, 43, 0.13)",
    border: "rgba(201, 59, 43, 0.38)",
  },
  highly_hazardous: {
    label: "CHEM21 Highly Hazardous · 极高危/严禁放大",
    shortLabel: "Highly Hazardous",
    color: "#991b1b",
    bg: "rgba(153, 27, 27, 0.16)",
    border: "rgba(153, 27, 27, 0.48)",
  },
};

const GRADE_STYLE: Readonly<
  Record<GreenChemistryGrade, { stroke: string; fill: string; text: string }>
> = {
  "A+": {
    stroke: "#12804c",
    fill: "rgba(18, 128, 76, 0.24)",
    text: "#0f6d40",
  },
  A: {
    stroke: "#1b8a5a",
    fill: "rgba(27, 138, 90, 0.21)",
    text: "#15734a",
  },
  B: {
    stroke: "#1d6fd6",
    fill: "rgba(29, 111, 214, 0.20)",
    text: "#1859ad",
  },
  C: {
    stroke: "#c27803",
    fill: "rgba(194, 120, 3, 0.20)",
    text: "#9c6002",
  },
  D: {
    stroke: "#c93b2b",
    fill: "rgba(201, 59, 43, 0.20)",
    text: "#a82d20",
  },
};

const CATALYST_MODE_OPTIONS: ReadonlyArray<{
  value: CatalystSustainabilityMode;
  label: string;
}> = [
  { value: "earth_abundant_heterogeneous", label: "丰产金属多相可回收催化 (Fe/Cu/Mn/Ce)" },
  { value: "biocatalyst", label: "酶催化 / 生物催化 (Biocatalysis)" },
  { value: "catalyst_free", label: "无催化剂自发高原子经济反应" },
  { value: "organocatalyst", label: "有机小分子催化 (Organocatalysis)" },
  { value: "earth_abundant_homogeneous", label: "丰产金属均相催化 (Cu/Ni/Fe/Co)" },
  { value: "precious_metal_heterogeneous", label: "贵金属多相催化 (Pd/C, Pt/C, Ru)" },
  { value: "precious_metal_homogeneous", label: "贵金属均相络合物 (Pd/Ir/Rh)" },
  { value: "stoichiometric_activating_reagent", label: "化学计量活化/缩合试剂 (HATU/DCC/氧化剂)" },
];

function sheScoreBadgeStyle(score: number): React.CSSProperties {
  if (score <= 3) {
    return {
      padding: "2px 8px",
      borderRadius: 999,
      fontSize: 11.5,
      fontWeight: 640,
      color: "#147d4b",
      background: "rgba(20, 125, 75, 0.13)",
      border: "1px solid rgba(20, 125, 75, 0.34)",
    };
  }
  if (score <= 6) {
    return {
      padding: "2px 8px",
      borderRadius: 999,
      fontSize: 11.5,
      fontWeight: 640,
      color: "#b36b00",
      background: "rgba(204, 128, 0, 0.14)",
      border: "1px solid rgba(204, 128, 0, 0.36)",
    };
  }
  return {
    padding: "2px 8px",
    borderRadius: 999,
    fontSize: 11.5,
    fontWeight: 660,
    color: "#b91c1c",
    background: "rgba(201, 59, 43, 0.15)",
    border: "1px solid rgba(201, 59, 43, 0.4)",
  };
}

function triggerMarkdownDownload(filename: string, content: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}

interface RadarAxisPoint {
  readonly key: string;
  readonly shortLabel: string;
  readonly zhLabel: string;
  readonly score: number;
  readonly angleRad: number;
  readonly outerX: number;
  readonly outerY: number;
  readonly valueX: number;
  readonly valueY: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly textAnchor: "start" | "middle" | "end";
}

function buildRadarGeometry(
  scores: GreenChemistryEvaluationResult["radarScores"],
  cx: number,
  cy: number,
  maxR: number,
): {
  axes: readonly RadarAxisPoint[];
  gridPolygons: ReadonlyArray<{ level: number; pointsAttr: string }>;
  dataPointsAttr: string;
} {
  const definitions: ReadonlyArray<{
    key: string;
    shortLabel: string;
    zhLabel: string;
    score: number;
  }> = [
    { key: "atomEconomy", shortLabel: "AE", zhLabel: "原子经济性", score: scores.atomEconomy },
    {
      key: "wasteMinimization",
      shortLabel: "PMI/RME",
      zhLabel: "减废效率",
      score: scores.wasteMinimization,
    },
    {
      key: "solventSafety",
      shortLabel: "CHEM21",
      zhLabel: "溶剂安全",
      score: scores.solventSafety,
    },
    {
      key: "energyMildness",
      shortLabel: "Energy",
      zhLabel: "能耗温和度",
      score: scores.energyMildness,
    },
    {
      key: "catalystSustainability",
      shortLabel: "Catalyst",
      zhLabel: "催化可持续",
      score: scores.catalystSustainability,
    },
  ];

  const axes: RadarAxisPoint[] = definitions.map((item, idx) => {
    const angleRad = -Math.PI / 2 + (idx * 2 * Math.PI) / 5;
    const cos = Math.cos(angleRad);
    const sin = Math.sin(angleRad);
    const ratio = Math.max(0.04, Math.min(1, item.score / 100));
    const labelRadius = maxR + 25;
    const textAnchor: "start" | "middle" | "end" =
      Math.abs(cos) < 0.22 ? "middle" : cos > 0 ? "start" : "end";

    return {
      key: item.key,
      shortLabel: item.shortLabel,
      zhLabel: item.zhLabel,
      score: item.score,
      angleRad,
      outerX: cx + maxR * cos,
      outerY: cy + maxR * sin,
      valueX: cx + maxR * ratio * cos,
      valueY: cy + maxR * ratio * sin,
      labelX: cx + labelRadius * cos,
      labelY: cy + labelRadius * sin,
      textAnchor,
    };
  });

  const gridLevels = [20, 40, 60, 80, 100];
  const gridPolygons = gridLevels.map((level) => {
    const r = (maxR * level) / 100;
    const pts = axes
      .map((axis) => {
        const x = cx + r * Math.cos(axis.angleRad);
        const y = cy + r * Math.sin(axis.angleRad);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
    return { level, pointsAttr: pts };
  });

  const dataPointsAttr = axes
    .map((axis) => `${axis.valueX.toFixed(1)},${axis.valueY.toFixed(1)}`)
    .join(" ");

  return { axes, gridPolygons, dataPointsAttr };
}

export function GreenStoichiometryPanel({
  initialInput,
  projectTitle,
  onEvaluationChange,
  onExportMarkdown,
}: GreenStoichiometryPanelProps): React.ReactElement {
  const defaultPreset = GREEN_CHEMISTRY_PRESETS[0];

  const [activePresetId, setActivePresetId] = useState<string>(
    initialInput ? "" : defaultPreset.id,
  );
  const [reactionTitle, setReactionTitle] = useState<string>(
    initialInput?.reactionTitle ?? projectTitle ?? defaultPreset.reactionTitle,
  );
  const [primarySolvent, setPrimarySolvent] = useState<string>(
    initialInput?.primarySolvent ?? defaultPreset.primarySolvent,
  );
  const [solventVolumeMl, setSolventVolumeMl] = useState<number>(
    initialInput?.solventVolumeMl ?? defaultPreset.solventVolumeMl,
  );
  const [waterMassMg, setWaterMassMg] = useState<number>(
    initialInput?.waterMassMg ??
      (initialInput?.waterMassG !== undefined
        ? initialInput.waterMassG * 1000
        : defaultPreset.waterMassMg),
  );
  const [catalystAdditiveMassMg, setCatalystAdditiveMassMg] = useState<number>(
    defaultPreset.catalystAdditiveMassMg,
  );
  const [excludeSolventsFromSimpleE, setExcludeSolventsFromSimpleE] = useState<boolean>(
    initialInput?.excludeSolventsFromSimpleEFactor ?? true,
  );
  const [productName, setProductName] = useState<string>(
    initialInput?.product.name ?? defaultPreset.productName,
  );
  const [productMw, setProductMw] = useState<number>(
    initialInput?.product.molecularWeightGPerMol ?? defaultPreset.productMw,
  );
  const [isolatedProductMassMg, setIsolatedProductMassMg] = useState<number>(
    initialInput?.product.isolatedMassMg ??
      (initialInput?.product.isolatedMassG !== undefined
        ? initialInput.product.isolatedMassG * 1000
        : defaultPreset.isolatedProductMassMg),
  );
  const [temperatureC, setTemperatureC] = useState<number>(
    initialInput?.conditions?.temperatureC ?? defaultPreset.temperatureC,
  );
  const [timeHours, setTimeHours] = useState<number>(
    initialInput?.conditions?.timeHours ?? defaultPreset.timeHours,
  );
  const [heatingMode, setHeatingMode] = useState<ReactionHeatingMode>(
    initialInput?.conditions?.heatingMode ?? defaultPreset.heatingMode,
  );
  const [catalystMode, setCatalystMode] = useState<CatalystSustainabilityMode>(
    initialInput?.catalystProfile?.mode ?? defaultPreset.catalystMode,
  );
  const [catalystLoadingMolPercent, setCatalystLoadingMolPercent] = useState<number>(
    initialInput?.catalystProfile?.loadingMolPercent ?? defaultPreset.catalystLoadingMolPercent,
  );
  const [catalystRecyclable, setCatalystRecyclable] = useState<boolean>(
    initialInput?.catalystProfile?.recyclable ?? defaultPreset.catalystRecyclable,
  );
  const [reactants, setReactants] = useState<EditableReactantRow[]>(() => {
    if (initialInput && initialInput.reactants.length > 0) {
      return initialInput.reactants.map((item, idx) => ({
        id: `init-r-${idx}`,
        name: item.name,
        molecularWeightGPerMol: item.molecularWeightGPerMol,
        stoichiometricCoeff: item.stoichiometricCoeff ?? 1,
        massMg: item.massMg ?? (item.massG !== undefined ? item.massG * 1000 : 100),
      }));
    }
    return [...defaultPreset.reactants];
  });

  const [hoveredAxisKey, setHoveredAxisKey] = useState<string | null>(null);
  const [showMarkdownPreview, setShowMarkdownPreview] = useState<boolean>(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const evaluation = useMemo<GreenChemistryEvaluationResult>(() => {
    const result = evaluateGreenChemistryMetrics({
      reactionTitle,
      primarySolvent,
      solventVolumeMl,
      waterMassMg,
      excludeSolventsFromSimpleEFactor: excludeSolventsFromSimpleE,
      reactants: reactants.map((row) => ({
        name: row.name,
        molecularWeightGPerMol: row.molecularWeightGPerMol,
        stoichiometricCoeff: row.stoichiometricCoeff,
        massMg: row.massMg,
      })),
      product: {
        name: productName,
        molecularWeightGPerMol: productMw,
        isolatedMassMg: isolatedProductMassMg,
      },
      auxiliaries:
        catalystAdditiveMassMg > 0
          ? [
              {
                name: "Catalyst & Additives",
                role: "catalyst",
                massMg: catalystAdditiveMassMg,
              },
            ]
          : [],
      conditions: {
        temperatureC,
        timeHours,
        heatingMode,
      },
      catalystProfile: {
        mode: catalystMode,
        loadingMolPercent: catalystLoadingMolPercent,
        recyclable: catalystRecyclable,
      },
    });
    return result;
  }, [
    reactionTitle,
    primarySolvent,
    solventVolumeMl,
    waterMassMg,
    excludeSolventsFromSimpleE,
    reactants,
    productName,
    productMw,
    isolatedProductMassMg,
    catalystAdditiveMassMg,
    temperatureC,
    timeHours,
    heatingMode,
    catalystMode,
    catalystLoadingMolPercent,
    catalystRecyclable,
  ]);

  useEffect(() => {
    onEvaluationChange?.(evaluation);
  }, [evaluation, onEvaluationChange]);

  const markdownReport = useMemo(
    () => formatGreenChemistryReportMarkdown(evaluation),
    [evaluation],
  );

  const applyPreset = (preset: GreenPresetOption): void => {
    setActivePresetId(preset.id);
    setReactionTitle(preset.reactionTitle);
    setPrimarySolvent(preset.primarySolvent);
    setSolventVolumeMl(preset.solventVolumeMl);
    setWaterMassMg(preset.waterMassMg);
    setCatalystAdditiveMassMg(preset.catalystAdditiveMassMg);
    setProductName(preset.productName);
    setProductMw(preset.productMw);
    setIsolatedProductMassMg(preset.isolatedProductMassMg);
    setTemperatureC(preset.temperatureC);
    setTimeHours(preset.timeHours);
    setHeatingMode(preset.heatingMode);
    setCatalystMode(preset.catalystMode);
    setCatalystLoadingMolPercent(preset.catalystLoadingMolPercent);
    setCatalystRecyclable(preset.catalystRecyclable);
    setReactants([...preset.reactants]);
    setExportNotice(null);
  };

  const handleApplyGreenerSolvent = (): void => {
    const firstAlt = evaluation.solventAssessment.greenerAlternatives[0];
    if (firstAlt) {
      setPrimarySolvent(firstAlt);
      setActivePresetId("");
      setExportNotice(`已将主溶剂替换为 CHEM21 推荐替代溶剂：${firstAlt}`);
    }
  };

  const handleExportReport = (): void => {
    const slug =
      reactionTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 42) || "green-chemistry-report";
    const filename = `${slug}-chem21.md`;
    triggerMarkdownDownload(filename, markdownReport);
    onExportMarkdown?.(markdownReport, filename);
    setExportNotice(`已导出绿色化学评估报告：${filename}`);
  };

  const handleUpdateReactant = (
    id: string,
    patch: Partial<Omit<EditableReactantRow, "id">>,
  ): void => {
    setActivePresetId("");
    setReactants((prev) =>
      prev.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const handleAddReactant = (): void => {
    setActivePresetId("");
    setReactants((prev) => [
      ...prev,
      {
        id: `r-${Date.now()}-${prev.length + 1}`,
        name: `Co-reactant ${prev.length + 1}`,
        molecularWeightGPerMol: 100.0,
        stoichiometricCoeff: 1,
        massMg: 100.0,
      },
    ]);
  };

  const handleRemoveReactant = (id: string): void => {
    if (reactants.length <= 1) return;
    setActivePresetId("");
    setReactants((prev) => prev.filter((row) => row.id !== id));
  };

  const tierStyle = TIER_META[evaluation.solventAssessment.tier];
  const gradePalette = GRADE_STYLE[evaluation.grade];
  const radarGeometry = useMemo(
    () => buildRadarGeometry(evaluation.radarScores, 185, 144, 92),
    [evaluation.radarScores],
  );

  const solventGroups = useMemo(() => {
    const tiers: readonly Chem21SolventTier[] = [
      "recommended",
      "problematic",
      "hazardous",
      "highly_hazardous",
    ];
    return tiers.map((tier) => ({
      tier,
      label: TIER_META[tier].label,
      items: CHEM21_SOLVENT_CATALOG.filter((entry) => entry.tier === tier),
    }));
  }, []);

  return (
    <section
      className="design-card"
      data-testid="design-green-chemistry-panel"
      style={{ gap: 13 }}
    >
      <div className="design-card-header">
        <div className="design-title-group">
          <div className="design-title-row">
            <h3 className="design-card-title">
              ACS GCI / CHEM21 绿色化学计量与溶剂安全雷达
            </h3>
            <span
              className="design-pill"
              data-testid="green-overall-grade-badge"
              style={{
                color: gradePalette.text,
                borderColor: gradePalette.stroke,
                background: gradePalette.fill,
                fontWeight: 700,
              }}
            >
              综合评级 {evaluation.grade} · {evaluation.overallScore100.toFixed(1)} / 100
            </span>
          </div>
          <span className="design-card-hint">
            定量核算原子经济性 (AE)、反应质量效率 (RME)、过程质量强度 (PMI = cEF + 1) 及 CHEM21 46 种实验室溶剂 (S, H, E) 分级
          </span>
        </div>

        <div className="design-banner-actions">
          <button
            type="button"
            className="design-btn"
            onClick={() => setShowMarkdownPreview((prev) => !prev)}
          >
            {showMarkdownPreview ? "收起报告预览" : "预览 Markdown"}
          </button>
          <button
            type="button"
            className="design-btn design-btn-primary"
            data-testid="export-green-chemistry-markdown-btn"
            onClick={handleExportReport}
          >
            导出绿色化学报告 (.md)
          </button>
        </div>
      </div>

      {/* Preset Switcher */}
      <div className="design-preset-bar" role="group" aria-label="Green Chemistry Presets">
        {GREEN_CHEMISTRY_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="design-preset-chip"
            data-active={activePresetId === preset.id ? "true" : "false"}
            onClick={() => applyPreset(preset)}
          >
            <span>{preset.label}</span>
            <span style={{ opacity: 0.75, fontSize: 11 }}>({preset.badge})</span>
          </button>
        ))}
      </div>

      {exportNotice ? (
        <div className="design-resolution-box" role="status">
          {exportNotice}
        </div>
      ) : null}

      {/* Metric Cards Row: AE / RME / PMI / E-Factor */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
          gap: 9,
        }}
      >
        <div
          data-testid="green-metric-card-ae"
          style={{
            padding: "10px 12px",
            borderRadius: 11,
            border: "1px solid var(--line)",
            background: "var(--surface)",
          }}
        >
          <div style={{ fontSize: 11, color: "var(--graphite)", fontWeight: 600 }}>
            Atom Economy (AE · 原子经济性)
          </div>
          <div
            style={{
              fontSize: 20,
              fontWeight: 720,
              color: "var(--ink)",
              marginTop: 3,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {evaluation.atomEconomyPercent.toFixed(1)}%
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
            MW<sub>prod</sub> / Σ ν<sub>i</sub>MW<sub>i</sub>
          </div>
        </div>

        <div
          data-testid="green-metric-card-rme"
          style={{
            padding: "10px 12px",
            borderRadius: 11,
            border: "1px solid var(--line)",
            background: "var(--surface)",
          }}
        >
          <div style={{ fontSize: 11, color: "var(--graphite)", fontWeight: 600 }}>
            Reaction Mass Efficiency (RME)
          </div>
          <div
            style={{
              fontSize: 20,
              fontWeight: 720,
              color: "var(--ink)",
              marginTop: 3,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {evaluation.reactionMassEfficiencyPercent.toFixed(1)}%
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
            最优效率 OE = {evaluation.optimumEfficiencyPercent.toFixed(1)}% (RME/AE)
          </div>
        </div>

        <div
          data-testid="green-metric-card-pmi"
          style={{
            padding: "10px 12px",
            borderRadius: 11,
            border: "1px solid var(--line)",
            background: "var(--surface)",
          }}
        >
          <div style={{ fontSize: 11, color: "var(--graphite)", fontWeight: 600 }}>
            Process Mass Intensity (PMI)
          </div>
          <div
            style={{
              fontSize: 20,
              fontWeight: 720,
              color: "var(--ink)",
              marginTop: 3,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {evaluation.processMassIntensity.toFixed(2)}{" "}
            <span style={{ fontSize: 12, fontWeight: 560, color: "var(--graphite)" }}>
              g/g
            </span>
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
            严格满足 PMI = cEF + 1 · 总投料 {(evaluation.massBreakdown.totalInputMassG * 1000).toFixed(0)} mg
          </div>
        </div>

        <div
          data-testid="green-metric-card-efactor"
          style={{
            padding: "10px 12px",
            borderRadius: 11,
            border: "1px solid var(--line)",
            background: "var(--surface)",
          }}
        >
          <div style={{ fontSize: 11, color: "var(--graphite)", fontWeight: 600 }}>
            E-Factor (cEF 完整 / sEF 简单)
          </div>
          <div
            style={{
              fontSize: 20,
              fontWeight: 720,
              color: "var(--ink)",
              marginTop: 3,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {evaluation.eFactorComplete.toFixed(2)}{" "}
            <span style={{ fontSize: 12.5, fontWeight: 560, color: "var(--graphite)" }}>
              / sEF {evaluation.eFactorSimple.toFixed(2)}
            </span>
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
            总废弃物 {(evaluation.massBreakdown.totalWasteMassG * 1000).toFixed(0)} mg
          </div>
        </div>
      </div>

      {/* Two-Column Core Workbench: Left = 5-Axis SVG Radar + CHEM21 Card; Right = Stoichiometry & Process Inputs */}
      <div className="design-two-col">
        {/* Left Column: 5-Axis SVG Radar + CHEM21 Solvent EHS Card */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div
            style={{
              padding: "10px 12px",
              border: "1px solid var(--line)",
              borderRadius: 12,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
            }}
          >
            <svg
              viewBox="0 0 370 288"
              role="img"
              aria-label="5-Axis Green Chemistry Sustainability Radar Chart"
              data-testid="green-chemistry-radar-svg"
              style={{ width: "100%", maxWidth: 390, height: "auto" }}
            >
              {/* Concentric pentagon grid rings */}
              {radarGeometry.gridPolygons.map((ring) => (
                <polygon
                  key={ring.level}
                  points={ring.pointsAttr}
                  fill={ring.level === 100 ? "rgba(128, 128, 128, 0.03)" : "none"}
                  stroke="var(--line)"
                  strokeWidth={ring.level === 100 ? 1.2 : 0.8}
                  strokeDasharray={ring.level === 100 ? undefined : "3 3"}
                />
              ))}

              {/* Radial axis spokes */}
              {radarGeometry.axes.map((axis) => (
                <line
                  key={`spoke-${axis.key}`}
                  x1={185}
                  y1={144}
                  x2={axis.outerX}
                  y2={axis.outerY}
                  stroke="var(--line)"
                  strokeWidth={0.9}
                />
              ))}

              {/* Filled 5-Axis Sustainability Polygon */}
              <polygon
                points={radarGeometry.dataPointsAttr}
                fill={gradePalette.fill}
                stroke={gradePalette.stroke}
                strokeWidth={2.2}
                strokeLinejoin="round"
              />

              {/* Data vertices & Axis labels */}
              {radarGeometry.axes.map((axis) => {
                const isHovered = hoveredAxisKey === axis.key;
                return (
                  <g
                    key={`node-${axis.key}`}
                    onMouseEnter={() => setHoveredAxisKey(axis.key)}
                    onMouseLeave={() => setHoveredAxisKey(null)}
                    style={{ cursor: "pointer" }}
                  >
                    <circle
                      cx={axis.valueX}
                      cy={axis.valueY}
                      r={isHovered ? 5.5 : 4.2}
                      fill={gradePalette.stroke}
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                    <text
                      x={axis.labelX}
                      y={axis.labelY - 4}
                      textAnchor={axis.textAnchor}
                      fill="var(--ink)"
                      fontSize={11}
                      fontWeight={650}
                    >
                      {axis.zhLabel}
                    </text>
                    <text
                      x={axis.labelX}
                      y={axis.labelY + 10}
                      textAnchor={axis.textAnchor}
                      fill={gradePalette.text}
                      fontSize={10.5}
                      fontWeight={680}
                    >
                      {axis.shortLabel}: {axis.score.toFixed(0)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* CHEM21 Solvent EHS Assessment Card */}
          <div
            data-testid="chem21-solvent-card"
            style={{
              padding: "11px 13px",
              borderRadius: 12,
              border: `1px solid ${tierStyle.border}`,
              background: "var(--surface)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
              }}
            >
              <strong style={{ fontSize: 12.8, color: "var(--ink)" }}>
                CHEM21 溶剂 EHS 评估：{evaluation.solventAssessment.canonicalName} (
                {evaluation.solventAssessment.zhName})
              </strong>
              <span
                data-testid="chem21-solvent-tier-badge"
                data-tier={evaluation.solventAssessment.tier}
                style={{
                  padding: "3px 10px",
                  borderRadius: 999,
                  fontSize: 11.5,
                  fontWeight: 680,
                  color: tierStyle.color,
                  background: tierStyle.bg,
                  border: `1px solid ${tierStyle.border}`,
                }}
              >
                {tierStyle.label}
              </span>
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 7, alignItems: "center" }}>
              <span style={sheScoreBadgeStyle(evaluation.solventAssessment.safetyScore)}>
                Safety S = {evaluation.solventAssessment.safetyScore}/10
              </span>
              <span style={sheScoreBadgeStyle(evaluation.solventAssessment.healthScore)}>
                Health H = {evaluation.solventAssessment.healthScore}/10
              </span>
              <span style={sheScoreBadgeStyle(evaluation.solventAssessment.environmentScore)}>
                Environment E = {evaluation.solventAssessment.environmentScore}/10
              </span>
              {evaluation.solventAssessment.boilingPointC !== undefined ? (
                <span style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                  bp {evaluation.solventAssessment.boilingPointC} °C · ρ{" "}
                  {evaluation.solventAssessment.densityGPerMl} g/mL
                </span>
              ) : null}
            </div>

            <div style={{ fontSize: 11.8, color: "var(--graphite)", lineHeight: 1.45 }}>
              {evaluation.solventAssessment.ehsNotes}
            </div>

            <div
              data-testid="chem21-greener-replacement-box"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "7px 10px",
                borderRadius: 9,
                background: tierStyle.bg,
                border: `1px dashed ${tierStyle.border}`,
                fontSize: 11.8,
              }}
            >
              <span>
                <strong>推荐绿色替代溶剂：</strong>
                {evaluation.solventAssessment.recommendedReplacement}
              </span>
              {evaluation.solventAssessment.tier !== "recommended" &&
              evaluation.solventAssessment.greenerAlternatives.length > 0 ? (
                <button
                  type="button"
                  className="design-btn design-btn-soft"
                  data-testid="apply-greener-solvent-btn"
                  onClick={handleApplyGreenerSolvent}
                >
                  一键替换为 {evaluation.solventAssessment.greenerAlternatives[0]}
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {/* Right Column: Interactive Reaction Mass Balance & Solvent Controls */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="design-controls-row" style={{ paddingTop: 0 }}>
            <div className="design-field" style={{ flex: "1 1 170px" }}>
              <label htmlFor="green-solvent-select">CHEM21 溶剂目录快速选择</label>
              <select
                id="green-solvent-select"
                className="design-select"
                value={
                  CHEM21_SOLVENT_CATALOG.some(
                    (item) =>
                      item.canonicalName.toLowerCase() === primarySolvent.trim().toLowerCase(),
                  )
                    ? CHEM21_SOLVENT_CATALOG.find(
                        (item) =>
                          item.canonicalName.toLowerCase() ===
                          primarySolvent.trim().toLowerCase(),
                      )?.canonicalName
                    : "__custom__"
                }
                onChange={(e) => {
                  if (e.target.value !== "__custom__") {
                    setPrimarySolvent(e.target.value);
                    setActivePresetId("");
                  }
                }}
              >
                <option value="Solvent-free">无溶剂体系 (Solvent-free / Neat)</option>
                {solventGroups.map((group) => (
                  <optgroup key={group.tier} label={group.label}>
                    {group.items.map((sol) => (
                      <option key={sol.id} value={sol.canonicalName}>
                        {sol.canonicalName} ({sol.zhName}) [S={sol.safetyScore}, H=
                        {sol.healthScore}, E={sol.environmentScore}]
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value="__custom__">自定义 / 混合溶剂查询...</option>
              </select>
            </div>

            <div className="design-field" style={{ flex: "1 1 140px" }}>
              <label htmlFor="green-solvent-query">溶剂名称 / 混合比 (如 EtOAc/Hexane)</label>
              <input
                id="green-solvent-query"
                className="design-input"
                data-testid="green-solvent-query-input"
                type="text"
                value={primarySolvent}
                onChange={(e) => {
                  setPrimarySolvent(e.target.value);
                  setActivePresetId("");
                }}
              />
            </div>

            <div className="design-field" style={{ width: 92 }}>
              <label htmlFor="green-solvent-vol">溶剂体积 (mL)</label>
              <input
                id="green-solvent-vol"
                className="design-input"
                type="number"
                min={0}
                step={0.1}
                value={solventVolumeMl}
                onChange={(e) => {
                  setSolventVolumeMl(Math.max(0, Number(e.target.value) || 0));
                  setActivePresetId("");
                }}
              />
            </div>
          </div>

          {/* Reactants Stoichiometry & Mass Table */}
          <div className="design-table-wrap">
            <table className="design-table">
              <thead>
                <tr>
                  <th>化学计量反应物</th>
                  <th>MW (g/mol)</th>
                  <th>计量系数 ν</th>
                  <th>投料质量 (mg)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {reactants.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <input
                        className="design-cell-input"
                        type="text"
                        aria-label="Reactant name"
                        value={row.name}
                        onChange={(e) =>
                          handleUpdateReactant(row.id, { name: e.target.value })
                        }
                      />
                    </td>
                    <td>
                      <input
                        className="design-cell-input"
                        type="number"
                        min={1}
                        step={0.01}
                        aria-label="Reactant molecular weight"
                        value={row.molecularWeightGPerMol}
                        onChange={(e) =>
                          handleUpdateReactant(row.id, {
                            molecularWeightGPerMol: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                      />
                    </td>
                    <td>
                      <input
                        className="design-cell-input"
                        type="number"
                        min={0.1}
                        step={0.5}
                        aria-label="Reactant stoichiometric coefficient"
                        value={row.stoichiometricCoeff}
                        onChange={(e) =>
                          handleUpdateReactant(row.id, {
                            stoichiometricCoeff: Math.max(0.05, Number(e.target.value) || 1),
                          })
                        }
                      />
                    </td>
                    <td>
                      <input
                        className="design-cell-input"
                        type="number"
                        min={0}
                        step={1}
                        aria-label="Reactant charged mass mg"
                        value={row.massMg}
                        onChange={(e) =>
                          handleUpdateReactant(row.id, {
                            massMg: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="design-btn"
                        disabled={reactants.length <= 1}
                        onClick={() => handleRemoveReactant(row.id)}
                        title="移除该反应物"
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <button type="button" className="design-btn" onClick={handleAddReactant}>
              + 添加共反应物
            </button>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11.5,
                color: "var(--graphite)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={excludeSolventsFromSimpleE}
                onChange={(e) => setExcludeSolventsFromSimpleE(e.target.checked)}
              />
              Simple E-Factor 扣除溶剂与水 (ACS GCI sEF 标准)
            </label>
          </div>

          {/* Product, Workup, Temperature & Catalyst Controls */}
          <div className="design-controls-row">
            <div className="design-field" style={{ flex: "1 1 130px" }}>
              <label htmlFor="green-prod-mw">目标产物 MW (g/mol)</label>
              <input
                id="green-prod-mw"
                className="design-input"
                type="number"
                min={1}
                step={0.01}
                value={productMw}
                onChange={(e) => {
                  setProductMw(Math.max(0.1, Number(e.target.value) || 0));
                  setActivePresetId("");
                }}
              />
            </div>

            <div className="design-field" style={{ flex: "1 1 130px" }}>
              <label htmlFor="green-prod-mass">分离产物质量 (mg)</label>
              <input
                id="green-prod-mass"
                className="design-input"
                type="number"
                min={0.1}
                step={1}
                value={isolatedProductMassMg}
                onChange={(e) => {
                  setIsolatedProductMassMg(Math.max(0, Number(e.target.value) || 0));
                  setActivePresetId("");
                }}
              />
            </div>

            <div className="design-field" style={{ width: 115 }}>
              <label htmlFor="green-water-mass">后处理水质量 (mg)</label>
              <input
                id="green-water-mass"
                className="design-input"
                type="number"
                min={0}
                step={100}
                value={waterMassMg}
                onChange={(e) => {
                  setWaterMassMg(Math.max(0, Number(e.target.value) || 0));
                  setActivePresetId("");
                }}
              />
            </div>

            <div className="design-field" style={{ width: 115 }}>
              <label htmlFor="green-cat-mass">催化剂/助剂 (mg)</label>
              <input
                id="green-cat-mass"
                className="design-input"
                type="number"
                min={0}
                step={1}
                value={catalystAdditiveMassMg}
                onChange={(e) => {
                  setCatalystAdditiveMassMg(Math.max(0, Number(e.target.value) || 0));
                  setActivePresetId("");
                }}
              />
            </div>
          </div>

          <div className="design-controls-row">
            <div className="design-field" style={{ width: 92 }}>
              <label htmlFor="green-temp-c">反应温度 (°C)</label>
              <input
                id="green-temp-c"
                className="design-input"
                type="number"
                step={5}
                value={temperatureC}
                onChange={(e) => {
                  setTemperatureC(Number(e.target.value) || 0);
                  setActivePresetId("");
                }}
              />
            </div>

            <div className="design-field" style={{ width: 88 }}>
              <label htmlFor="green-time-h">反应时间 (h)</label>
              <input
                id="green-time-h"
                className="design-input"
                type="number"
                min={0.1}
                step={0.5}
                value={timeHours}
                onChange={(e) => {
                  setTimeHours(Math.max(0, Number(e.target.value) || 0));
                  setActivePresetId("");
                }}
              />
            </div>

            <div className="design-field" style={{ flex: "1 1 195px" }}>
              <label htmlFor="green-cat-mode">催化体系可持续性类别</label>
              <select
                id="green-cat-mode"
                className="design-select"
                value={catalystMode}
                onChange={(e) => {
                  setCatalystMode(e.target.value as CatalystSustainabilityMode);
                  setActivePresetId("");
                }}
              >
                {CATALYST_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Actionable Recommendations & Warnings */}
          <div className="design-resolution-box">
            <strong>绿色工艺优化建议：</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {evaluation.recommendations.map((rec, idx) => (
                <li key={idx}>{rec}</li>
              ))}
            </ul>
          </div>

          {evaluation.warnings.length > 0 ? (
            <div className="design-warning-box" role="alert">
              {evaluation.warnings.map((warn, idx) => (
                <div key={idx}>{warn}</div>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {showMarkdownPreview ? (
        <pre className="design-sop-pre" data-testid="green-chemistry-markdown-preview">
          {markdownReport}
        </pre>
      ) : null}
    </section>
  );
}

export default GreenStoichiometryPanel;
