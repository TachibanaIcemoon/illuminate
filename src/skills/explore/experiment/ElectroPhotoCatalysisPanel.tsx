import React, { useCallback, useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import {
  buildActionSpectrumAnalysis,
  computeApparentQuantumYield,
  exportActionSpectrumCsv,
  type PhotocatalysisMechanisticRegime,
  type UvVisAbsorptionPoint,
} from "../../../shared/scientific-engines/photocatalysisAqy";

export interface ElectroPhotoCatalysisPanelProps {
  /** Optional initial reaction or project title passed from ExperimentWorkspace. */
  readonly initialReactionTitle?: string;
  /** Optional initial catalyst label. */
  readonly initialCatalystName?: string;
}

interface EditableActionRow {
  readonly id: string;
  readonly wavelengthNm: string;
  readonly fwhmNm: string;
  readonly irradianceMwPerCm2: string;
  readonly productMmol: string;
}

interface PhotocatalysisPreset {
  readonly id: string;
  readonly badge: string;
  readonly reactionName: string;
  readonly catalystName: string;
  readonly mono: {
    readonly wavelengthNm: string;
    readonly irradianceMwPerCm2: string;
    readonly illuminatedAreaCm2: string;
    readonly irradiationTimeSec: string;
    readonly productMmol: string;
    readonly electronsPerMolecule: string;
    readonly absorbedFraction: string;
  };
  readonly rows: readonly EditableActionRow[];
  readonly uvVisText: string;
}

const PHOTOCATALYSIS_PRESETS: readonly PhotocatalysisPreset[] = [
  {
    id: "hmf-dff-gcn",
    badge: "HMF → DFF 光氧化 (mpg-C₃N₄, 2e⁻)",
    reactionName: "HMF → DFF Selective Photo-oxidation",
    catalystName: "mpg-C₃N₄",
    mono: {
      wavelengthNm: "420",
      irradianceMwPerCm2: "45",
      illuminatedAreaCm2: "4.0",
      irradiationTimeSec: "3600",
      productMmol: "0.095",
      electronsPerMolecule: "2",
      absorbedFraction: "0.86",
    },
    rows: [
      { id: "r-365", wavelengthNm: "365", fwhmNm: "10", irradianceMwPerCm2: "40", productMmol: "0.102" },
      { id: "r-395", wavelengthNm: "395", fwhmNm: "10", irradianceMwPerCm2: "42", productMmol: "0.106" },
      { id: "r-420", wavelengthNm: "420", fwhmNm: "12", irradianceMwPerCm2: "45", productMmol: "0.095" },
      { id: "r-455", wavelengthNm: "455", fwhmNm: "12", irradianceMwPerCm2: "48", productMmol: "0.036" },
      { id: "r-490", wavelengthNm: "490", fwhmNm: "15", irradianceMwPerCm2: "50", productMmol: "0.006" },
      { id: "r-530", wavelengthNm: "530", fwhmNm: "15", irradianceMwPerCm2: "50", productMmol: "0.001" },
      { id: "r-590", wavelengthNm: "590", fwhmNm: "15", irradianceMwPerCm2: "52", productMmol: "0.000" },
    ],
    uvVisText: [
      "350, 0.99",
      "365, 0.97",
      "385, 0.95",
      "400, 0.91",
      "420, 0.78",
      "440, 0.52",
      "455, 0.28",
      "470, 0.12",
      "490, 0.04",
      "530, 0.01",
      "600, 0.00",
    ].join("\n"),
  },
  {
    id: "cds-her",
    badge: "光催化产氢 HER (Pt/CdS 纳米棒, 2e⁻)",
    reactionName: "Visible-Light H₂ Evolution (HER)",
    catalystName: "1 wt% Pt/CdS Nanorods",
    mono: {
      wavelengthNm: "450",
      irradianceMwPerCm2: "50",
      illuminatedAreaCm2: "3.14",
      irradiationTimeSec: "3600",
      productMmol: "0.245",
      electronsPerMolecule: "2",
      absorbedFraction: "0.92",
    },
    rows: [
      { id: "c-400", wavelengthNm: "400", fwhmNm: "10", irradianceMwPerCm2: "42", productMmol: "0.215" },
      { id: "c-420", wavelengthNm: "420", fwhmNm: "10", irradianceMwPerCm2: "46", productMmol: "0.242" },
      { id: "c-450", wavelengthNm: "450", fwhmNm: "12", irradianceMwPerCm2: "50", productMmol: "0.245" },
      { id: "c-485", wavelengthNm: "485", fwhmNm: "12", irradianceMwPerCm2: "52", productMmol: "0.198" },
      { id: "c-510", wavelengthNm: "510", fwhmNm: "12", irradianceMwPerCm2: "54", productMmol: "0.082" },
      { id: "c-540", wavelengthNm: "540", fwhmNm: "15", irradianceMwPerCm2: "55", productMmol: "0.008" },
      { id: "c-580", wavelengthNm: "580", fwhmNm: "15", irradianceMwPerCm2: "55", productMmol: "0.000" },
    ],
    uvVisText: [
      "380, 1.00",
      "400, 0.98",
      "420, 0.96",
      "450, 0.92",
      "485, 0.74",
      "505, 0.42",
      "520, 0.14",
      "540, 0.03",
      "580, 0.00",
    ].join("\n"),
  },
  {
    id: "benzophenone-pinacol",
    badge: "二苯甲酮光还原制苯频哪醇 (UV-A, 2e⁻)",
    reactionName: "Benzophenone Photoreduction to Benzopinacol",
    catalystName: "Ph₂C=O (n→π* Triplet) / i-Pr₂NEt",
    mono: {
      wavelengthNm: "365",
      irradianceMwPerCm2: "30",
      illuminatedAreaCm2: "2.5",
      irradiationTimeSec: "7200",
      productMmol: "0.088",
      electronsPerMolecule: "2",
      absorbedFraction: "0.95",
    },
    rows: [
      { id: "b-340", wavelengthNm: "340", fwhmNm: "10", irradianceMwPerCm2: "25", productMmol: "0.081" },
      { id: "b-365", wavelengthNm: "365", fwhmNm: "10", irradianceMwPerCm2: "30", productMmol: "0.088" },
      { id: "b-385", wavelengthNm: "385", fwhmNm: "10", irradianceMwPerCm2: "32", productMmol: "0.034" },
      { id: "b-405", wavelengthNm: "405", fwhmNm: "12", irradianceMwPerCm2: "36", productMmol: "0.005" },
      { id: "b-435", wavelengthNm: "435", fwhmNm: "12", irradianceMwPerCm2: "40", productMmol: "0.000" },
    ],
    uvVisText: [
      "330, 0.96",
      "345, 1.00",
      "365, 0.84",
      "385, 0.32",
      "405, 0.05",
      "435, 0.00",
    ].join("\n"),
  },
  {
    id: "thermal-artifact-demo",
    badge: "光热伪影对照诊断 (NIR 升温异常 · r < 0)",
    reactionName: "Suspected Photothermal Heating Control",
    catalystName: "Dark-Support / TiO₂ Composite",
    mono: {
      wavelengthNm: "660",
      irradianceMwPerCm2: "85",
      illuminatedAreaCm2: "4.0",
      irradiationTimeSec: "3600",
      productMmol: "0.078",
      electronsPerMolecule: "2",
      absorbedFraction: "",
    },
    rows: [
      { id: "t-365", wavelengthNm: "365", fwhmNm: "10", irradianceMwPerCm2: "40", productMmol: "0.022" },
      { id: "t-420", wavelengthNm: "420", fwhmNm: "12", irradianceMwPerCm2: "45", productMmol: "0.015" },
      { id: "t-520", wavelengthNm: "520", fwhmNm: "15", irradianceMwPerCm2: "60", productMmol: "0.038" },
      { id: "t-630", wavelengthNm: "630", fwhmNm: "15", irradianceMwPerCm2: "75", productMmol: "0.064" },
      { id: "t-730", wavelengthNm: "730", fwhmNm: "20", irradianceMwPerCm2: "90", productMmol: "0.092" },
    ],
    uvVisText: [
      "350, 1.00",
      "380, 0.85",
      "410, 0.22",
      "450, 0.05",
      "550, 0.03",
      "650, 0.02",
      "750, 0.02",
    ].join("\n"),
  },
];

const COMMON_LED_WAVELENGTHS_NM = [365, 395, 420, 455, 525, 660] as const;

const REGIME_BADGE_META: Readonly<
  Record<
    PhotocatalysisMechanisticRegime,
    { readonly label: string; readonly statusAttr: "completed" | "waiting_approval" | "failed" | "pending" }
  >
> = {
  bandgap_or_molecular_photocatalysis: {
    label: "✓ 本征能带/分子光催化确认",
    statusAttr: "completed",
  },
  plasmonic_or_subband_selective: {
    label: "⚡ 等离激元/亚带选择性响应",
    statusAttr: "waiting_approval",
  },
  thermal_or_scattering_artifact_suspected: {
    label: "⚠ 疑似光热升温或散射伪影",
    statusAttr: "failed",
  },
  unverified_no_absorption_reference: {
    label: "待录入 UV-Vis 吸收谱核验",
    statusAttr: "pending",
  },
};

function parseUvVisSpectrumText(rawText: string): {
  readonly points: UvVisAbsorptionPoint[];
  readonly parseWarning?: string;
} {
  const lines = rawText
    .split(/\r?\n|;/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { points: [] };
  }

  const points: UvVisAbsorptionPoint[] = [];
  const badLines: number[] = [];

  lines.forEach((line, idx) => {
    // Skip optional CSV header row
    if (idx === 0 && /[a-zA-Z\u4e00-\u9fa5]/.test(line) && !/^\d/.test(line)) {
      return;
    }
    const parts = line.split(/[,\t\s:]+/).filter(Boolean);
    if (parts.length < 2) {
      badLines.push(idx + 1);
      return;
    }
    const w = Number(parts[0]);
    const a = Number(parts[1]);
    if (!Number.isFinite(w) || !Number.isFinite(a) || w < 180 || w > 2500 || a < 0) {
      badLines.push(idx + 1);
      return;
    }
    points.push({ wavelengthNm: w, absorbanceNormalized: a });
  });

  return {
    points,
    ...(badLines.length > 0
      ? { parseWarning: `已忽略第 ${badLines.join(", ")} 行格式异常的 UV-Vis 数据（需满足 180–2500 nm 且吸收值 ≥ 0）。` }
      : {}),
  };
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "photocatalysis-action-spectrum";
}

function triggerBrowserDownload(content: string, filename: string, mimeType: string): boolean {
  if (typeof document === "undefined" || typeof Blob === "undefined") return false;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return true;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }
}

export const ElectroPhotoCatalysisPanel: React.FC<ElectroPhotoCatalysisPanelProps> = ({
  initialReactionTitle,
  initialCatalystName,
}) => {
  const defaultPreset = PHOTOCATALYSIS_PRESETS[0];

  const [activePresetId, setActivePresetId] = useState<string>(defaultPreset.id);
  const [reactionName, setReactionName] = useState<string>(
    initialReactionTitle?.trim() || defaultPreset.reactionName,
  );
  const [catalystName, setCatalystName] = useState<string>(
    initialCatalystName?.trim() || defaultPreset.catalystName,
  );

  // Single-wavelength Monochromatic AQY Calculator State
  const [monoWavelengthNm, setMonoWavelengthNm] = useState<string>(defaultPreset.mono.wavelengthNm);
  const [monoIrradiance, setMonoIrradiance] = useState<string>(defaultPreset.mono.irradianceMwPerCm2);
  const [illuminatedAreaCm2, setIlluminatedAreaCm2] = useState<string>(defaultPreset.mono.illuminatedAreaCm2);
  const [irradiationTimeSec, setIrradiationTimeSec] = useState<string>(defaultPreset.mono.irradiationTimeSec);
  const [monoProductMmol, setMonoProductMmol] = useState<string>(defaultPreset.mono.productMmol);
  const [electronsPerMolecule, setElectronsPerMolecule] = useState<string>(defaultPreset.mono.electronsPerMolecule);
  const [monoAbsorbedFraction, setMonoAbsorbedFraction] = useState<string>(defaultPreset.mono.absorbedFraction);

  // Multi-wavelength Action Spectrum & UV-Vis DRS State
  const [actionRows, setActionRows] = useState<readonly EditableActionRow[]>(defaultPreset.rows);
  const [uvVisText, setUvVisText] = useState<string>(defaultPreset.uvVisText);
  const [exportFeedback, setExportFeedback] = useState<string>("");

  const handleLoadPreset = useCallback((preset: PhotocatalysisPreset) => {
    setActivePresetId(preset.id);
    setReactionName(preset.reactionName);
    setCatalystName(preset.catalystName);
    setMonoWavelengthNm(preset.mono.wavelengthNm);
    setMonoIrradiance(preset.mono.irradianceMwPerCm2);
    setIlluminatedAreaCm2(preset.mono.illuminatedAreaCm2);
    setIrradiationTimeSec(preset.mono.irradiationTimeSec);
    setMonoProductMmol(preset.mono.productMmol);
    setElectronsPerMolecule(preset.mono.electronsPerMolecule);
    setMonoAbsorbedFraction(preset.mono.absorbedFraction);
    setActionRows(preset.rows);
    setUvVisText(preset.uvVisText);
    setExportFeedback(`已载入「${preset.badge}」光化学实验参数与漫反射光谱。`);
  }, []);

  const monoEvaluation = useMemo(() => {
    try {
      const absTrimmed = monoAbsorbedFraction.trim();
      const parsedAbs = absTrimmed ? Number(absTrimmed) : undefined;
      const result = computeApparentQuantumYield({
        wavelengthNm: Number(monoWavelengthNm),
        irradianceMwPerCm2: Number(monoIrradiance),
        illuminatedAreaCm2: Number(illuminatedAreaCm2),
        irradiationTimeSec: Number(irradiationTimeSec),
        productMmol: Number(monoProductMmol),
        electronsPerMolecule: Number(electronsPerMolecule),
        ...(parsedAbs !== undefined ? { absorbedFraction: parsedAbs } : {}),
      });
      return { ok: true as const, result };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    monoWavelengthNm,
    monoIrradiance,
    illuminatedAreaCm2,
    irradiationTimeSec,
    monoProductMmol,
    electronsPerMolecule,
    monoAbsorbedFraction,
  ]);

  const parsedUvVis = useMemo(() => parseUvVisSpectrumText(uvVisText), [uvVisText]);

  const actionEvaluation = useMemo(() => {
    try {
      const area = Number(illuminatedAreaCm2);
      const timeSec = Number(irradiationTimeSec);
      const nuE = Number(electronsPerMolecule);
      const validMeasurements = actionRows
        .map((row) => ({
          wavelengthNm: Number(row.wavelengthNm),
          fwhmNm: row.fwhmNm.trim() ? Number(row.fwhmNm) : undefined,
          irradianceMwPerCm2: Number(row.irradianceMwPerCm2),
          productMmol: Number(row.productMmol),
        }))
        .filter(
          (m) =>
            Number.isFinite(m.wavelengthNm) &&
            Number.isFinite(m.irradianceMwPerCm2) &&
            Number.isFinite(m.productMmol),
        );

      const analysis = buildActionSpectrumAnalysis({
        measurements: validMeasurements,
        illuminatedAreaCm2: area,
        irradiationTimeSec: timeSec,
        electronsPerMolecule: nuE,
        absorptionSpectrum: parsedUvVis.points,
        catalystName,
        reactionName,
      });
      return { ok: true as const, analysis };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    actionRows,
    illuminatedAreaCm2,
    irradiationTimeSec,
    electronsPerMolecule,
    parsedUvVis.points,
    catalystName,
    reactionName,
  ]);

  const handleAppendMonoToAction = useCallback(() => {
    if (!monoEvaluation.ok) return;
    const { wavelengthNm, irradianceMwPerCm2, productMmol } = monoEvaluation.result;
    setActionRows((prev) => {
      const existingIdx = prev.findIndex((r) => Number(r.wavelengthNm) === wavelengthNm);
      const nextRow: EditableActionRow = {
        id: `row-${wavelengthNm}-${Date.now()}`,
        wavelengthNm: String(wavelengthNm),
        fwhmNm: "10",
        irradianceMwPerCm2: String(irradianceMwPerCm2),
        productMmol: String(productMmol),
      };
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = nextRow;
        return copy;
      }
      return [...prev, nextRow];
    });
    setExportFeedback(`已将 λ = ${wavelengthNm} nm 单色测试点同步至作用光谱序列。`);
  }, [monoEvaluation]);

  const handleUpdateRow = useCallback(
    (id: string, field: keyof Omit<EditableActionRow, "id">, value: string) => {
      setActionRows((prev) =>
        prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
      );
    },
    [],
  );

  const handleAddBlankRow = useCallback(() => {
    setActionRows((prev) => [
      ...prev,
      {
        id: `row-custom-${Date.now()}`,
        wavelengthNm: "470",
        fwhmNm: "12",
        irradianceMwPerCm2: "45",
        productMmol: "0.020",
      },
    ]);
  }, []);

  const handleRemoveRow = useCallback((id: string) => {
    setActionRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  }, []);

  const handleDownloadSvg = useCallback(() => {
    if (!actionEvaluation.ok) return;
    const base = sanitizeFilenameSegment(`${reactionName}-${catalystName}-action-spectrum`);
    const ok = triggerBrowserDownload(
      actionEvaluation.analysis.svg,
      `${base}.svg`,
      "image/svg+xml;charset=utf-8",
    );
    if (ok) {
      setExportFeedback(`已导出出版级双轴作用光谱矢量图 ${base}.svg`);
    }
  }, [actionEvaluation, reactionName, catalystName]);

  const handleDownloadCsv = useCallback(() => {
    if (!actionEvaluation.ok) return;
    const csv = exportActionSpectrumCsv(actionEvaluation.analysis);
    const base = sanitizeFilenameSegment(`${reactionName}-${catalystName}-aqy-table`);
    const ok = triggerBrowserDownload(csv, `${base}.csv`, "text/csv;charset=utf-8");
    if (ok) {
      setExportFeedback(`已导出量子产率与光子通量明细表 ${base}.csv`);
    }
  }, [actionEvaluation, reactionName, catalystName]);

  return (
    <section
      className="exp-glass-card"
      data-testid="experiment-photocatalysis-aqy-panel"
      aria-label="光催化表观量子产率 AQY 与作用光谱工作台"
      style={{ display: "flex", flexDirection: "column", gap: 16 }}
    >
      {/* Header & Presets */}
      <div className="exp-card-header" style={{ marginBottom: 0 }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="experiment-command-pill">Photochemistry · AQY &amp; Action Spectrum</span>
            <h3>光催化表观量子产率 (AQY) 与双轴作用光谱核验工作台</h3>
            {actionEvaluation.ok && (
              <span
                className="exp-status-badge"
                data-status={REGIME_BADGE_META[actionEvaluation.analysis.mechanisticRegime].statusAttr}
                data-testid="aqy-mechanistic-regime-badge"
              >
                {REGIME_BADGE_META[actionEvaluation.analysis.mechanisticRegime].label}
              </span>
            )}
          </div>
          <p>
            严格基于 CODATA 精确常数（h, c, Nₐ）核算单色光辐射功率、Einstein 光子通量与表观量子产率，并通过作用光谱 vs UV-Vis 漫反射吸收边相关性区分本征光生载流子催化与光热伪影。
          </p>
        </div>

        <div className="exp-btn-row">
          <button
            type="button"
            className="button secondary-button compact-button"
            disabled={!actionEvaluation.ok}
            onClick={handleDownloadSvg}
            data-testid="aqy-download-svg-btn"
          >
            <Icon name="import" size={14} />
            <span>导出作用光谱 SVG</span>
          </button>
          <button
            type="button"
            className="button secondary-button compact-button"
            disabled={!actionEvaluation.ok}
            onClick={handleDownloadCsv}
            data-testid="aqy-download-csv-btn"
          >
            <Icon name="document" size={14} />
            <span>导出 AQY 数据表 CSV</span>
          </button>
        </div>
      </div>

      {/* Preset Chips */}
      <div className="exp-preset-chips" role="group" aria-label="光催化典型体系预设">
        {PHOTOCATALYSIS_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="exp-chip"
            data-testid={`aqy-preset-${preset.id}`}
            style={
              activePresetId === preset.id
                ? {
                    borderColor: "var(--exp-accent-border)",
                    background: "var(--exp-accent-soft)",
                    color: "var(--exp-accent)",
                    fontWeight: 620,
                  }
                : undefined
            }
            onClick={() => handleLoadPreset(preset)}
          >
            {preset.badge}
          </button>
        ))}
      </div>

      {exportFeedback && (
        <div className="exp-inline-notice" role="status">
          <span>{exportFeedback}</span>
          <button
            type="button"
            className="button secondary-button compact-button"
            onClick={() => setExportFeedback("")}
          >
            关闭
          </button>
        </div>
      )}

      {/* Block 1: Monochromatic AQY Calculator */}
      <div
        style={{
          padding: "14px 16px",
          borderRadius: 12,
          border: "1px solid var(--exp-glass-border)",
          background: "var(--exp-surface-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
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
          <div>
            <strong style={{ fontSize: 13.5 }}>1. 单色光表观量子产率 (Monochromatic AQY) 精确计算器</strong>
            <div style={{ fontSize: 11.5, color: "var(--exp-muted)", marginTop: 2 }}>
              AQY (%) = [νₑ × n_product (mol) / N_incident_photons (mol)] × 100%
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11.5, color: "var(--exp-muted)" }}>常用单色 LED:</span>
            {COMMON_LED_WAVELENGTHS_NM.map((nm) => (
              <button
                key={nm}
                type="button"
                className="exp-chip"
                style={{ padding: "2px 8px", fontSize: 11 }}
                onClick={() => setMonoWavelengthNm(String(nm))}
              >
                {nm} nm
              </button>
            ))}
            <button
              type="button"
              className="button primary-button compact-button"
              disabled={!monoEvaluation.ok}
              onClick={handleAppendMonoToAction}
              data-testid="aqy-append-mono-btn"
            >
              ＋ 同步至作用光谱
            </button>
          </div>
        </div>

        {/* Monochromatic Input Grid */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: 10,
          }}
        >
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>单色波长 λ (200–1200 nm)</span>
            <input
              type="number"
              min={200}
              max={1200}
              step="1"
              className="exp-input"
              aria-label="单色波长 λ (nm)"
              data-testid="aqy-input-wavelength"
              value={monoWavelengthNm}
              onChange={(e) => setMonoWavelengthNm(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>光功率计辐照度 I (mW/cm²)</span>
            <input
              type="number"
              min={0.001}
              step="0.5"
              className="exp-input"
              aria-label="辐照度 I (mW/cm²)"
              data-testid="aqy-input-irradiance"
              value={monoIrradiance}
              onChange={(e) => setMonoIrradiance(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>有效受光面积 A (cm²)</span>
            <input
              type="number"
              min={0.01}
              step="0.1"
              className="exp-input"
              aria-label="受光面积 A (cm²)"
              data-testid="aqy-input-area"
              value={illuminatedAreaCm2}
              onChange={(e) => setIlluminatedAreaCm2(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>光照反应时间 t (s)</span>
            <input
              type="number"
              min={1}
              step="60"
              className="exp-input"
              aria-label="光照时间 t (s)"
              data-testid="aqy-input-time"
              value={irradiationTimeSec}
              onChange={(e) => setIrradiationTimeSec(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>定量产物生成量 n (mmol)</span>
            <input
              type="number"
              min={0}
              step="0.005"
              className="exp-input"
              aria-label="产物摩尔量 n (mmol)"
              data-testid="aqy-input-product"
              value={monoProductMmol}
              onChange={(e) => setMonoProductMmol(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>电子计量数 νₑ (如 H₂/DFF=2, CH₄=8)</span>
            <input
              type="number"
              min={1}
              step="1"
              className="exp-input"
              aria-label="电子转移化学计量数 νₑ"
              data-testid="aqy-input-electrons"
              value={electronsPerMolecule}
              onChange={(e) => setElectronsPerMolecule(e.target.value)}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
            <span>单色吸收率 f_abs (选填 0–1, 算 IQY)</span>
            <input
              type="number"
              min={0.01}
              max={1}
              step="0.01"
              placeholder="例如 0.85"
              className="exp-input"
              aria-label="吸收分数 f_abs"
              data-testid="aqy-input-absorbed-fraction"
              value={monoAbsorbedFraction}
              onChange={(e) => setMonoAbsorbedFraction(e.target.value)}
            />
          </label>
        </div>

        {/* Live Monochromatic KPI Readout */}
        {monoEvaluation.ok ? (
          <>
            <div className="exp-kpi-grid">
              <div className="exp-kpi-card" style={{ cursor: "default" }}>
                <span className="exp-kpi-label">表观量子产率 AQY</span>
                <span className="exp-kpi-value" data-testid="aqy-mono-percent">
                  {monoEvaluation.result.aqyPercent.toFixed(2)}%
                </span>
                <span className="exp-kpi-meta">
                  {monoEvaluation.result.internalQuantumYieldPercent !== undefined
                    ? `内量子产率 IQY ≈ ${monoEvaluation.result.internalQuantumYieldPercent.toFixed(2)}%`
                    : `转化电子 ${(monoEvaluation.result.reactedElectronsMol * 1e3).toFixed(3)} mmol e⁻`}
                </span>
              </div>

              <div className="exp-kpi-card" style={{ cursor: "default" }}>
                <span className="exp-kpi-label">单光子能量 hν</span>
                <span className="exp-kpi-value" data-testid="aqy-mono-energy-ev">
                  {monoEvaluation.result.photonEnergyEv.toFixed(3)} eV
                </span>
                <span className="exp-kpi-meta">
                  {monoEvaluation.result.molarPhotonEnergyKJPerMol.toFixed(1)} kJ·mol⁻¹ (1 Einstein)
                </span>
              </div>

              <div className="exp-kpi-card" style={{ cursor: "default" }}>
                <span className="exp-kpi-label">入射光子通量 Einstein Flux</span>
                <span className="exp-kpi-value" data-testid="aqy-mono-flux">
                  {monoEvaluation.result.incidentPhotonFluxUmolPerSec.toFixed(3)} μmol·s⁻¹
                </span>
                <span className="exp-kpi-meta">
                  {monoEvaluation.result.incidentPhotonFluxMolPerSec.toExponential(3)} mol·s⁻¹
                </span>
              </div>

              <div className="exp-kpi-card" style={{ cursor: "default" }}>
                <span className="exp-kpi-label">累计入射光子 &amp; 辐射功率</span>
                <span className="exp-kpi-value">
                  {monoEvaluation.result.totalIncidentPhotonsMmol.toFixed(3)} mmol
                </span>
                <span className="exp-kpi-meta">
                  P = {monoEvaluation.result.incidentPowerMw.toFixed(1)} mW ({monoEvaluation.result.incidentPowerWatts.toFixed(3)} W) · 速率 {monoEvaluation.result.averageProductionRateUmolPerHour.toFixed(1)} μmol·h⁻¹
                </span>
              </div>
            </div>

            {monoEvaluation.result.physicalWarning && (
              <div
                className="exp-approval-box"
                role="alert"
                data-testid="aqy-chain-warning"
                style={{ fontSize: 12 }}
              >
                <strong>光化学机理提示：</strong> {monoEvaluation.result.physicalWarning}
              </div>
            )}
          </>
        ) : (
          <div className="exp-approval-box" role="alert" style={{ fontSize: 12 }}>
            参数范围校验提示：{monoEvaluation.error}
          </div>
        )}
      </div>

      {/* Block 2: Multi-Wavelength Action Spectrum vs UV-Vis Absorption Dual-Axis Chart & Table */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
          gap: 16,
          alignItems: "start",
        }}
      >
        {/* Left Column: Dual-Axis Publication SVG Preview + Mechanistic Diagnosis */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              className="exp-input"
              style={{ flex: "2 1 200px" }}
              aria-label="光催化反应体系名称"
              placeholder="反应名称（如 HMF → DFF Selective Photo-oxidation）"
              value={reactionName}
              onChange={(e) => setReactionName(e.target.value)}
            />
            <input
              className="exp-input"
              style={{ flex: "1 1 140px" }}
              aria-label="光催化剂名称"
              placeholder="催化剂（如 mpg-C₃N₄）"
              value={catalystName}
              onChange={(e) => setCatalystName(e.target.value)}
            />
          </div>

          {actionEvaluation.ok ? (
            <>
              <div
                data-testid="aqy-action-spectrum-svg"
                style={{
                  width: "100%",
                  borderRadius: 12,
                  overflow: "hidden",
                  border: "1px solid var(--exp-glass-border)",
                  background: "#ffffff",
                }}
                // SVG is generated deterministically with strict XML escaping on all strings
                dangerouslySetInnerHTML={{
                  __html: actionEvaluation.analysis.svg.replace(
                    'width="760" height="420"',
                    'style="width:100%;height:auto;display:block;"',
                  ),
                }}
              />

              <div
                style={{
                  padding: "11px 14px",
                  borderRadius: 11,
                  border: "1px solid var(--exp-glass-border)",
                  background: "var(--exp-surface-subtle)",
                  fontSize: 12,
                  lineHeight: 1.55,
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <strong data-testid="aqy-pearson-badge">
                    光谱匹配度 Pearson r ={" "}
                    {actionEvaluation.analysis.pearsonR !== null
                      ? actionEvaluation.analysis.pearsonR.toFixed(3)
                      : "N/A"}
                  </strong>
                  <span>
                    峰值 AQY:{" "}
                    <strong>
                      {actionEvaluation.analysis.peakAqyPercent.toFixed(2)}% @{" "}
                      {actionEvaluation.analysis.peakWavelengthNm} nm
                    </strong>
                  </span>
                  {actionEvaluation.analysis.estimatedCutoffWavelengthNm !== undefined && (
                    <span>
                      光学阈值边:{" "}
                      <strong>
                        λ_onset ≈ {actionEvaluation.analysis.estimatedCutoffWavelengthNm.toFixed(0)} nm (
                        {actionEvaluation.analysis.estimatedOpticalBandGapEv?.toFixed(2)} eV)
                      </strong>
                    </span>
                  )}
                </div>
                <div style={{ color: "var(--exp-muted)" }}>
                  {actionEvaluation.analysis.diagnosisSummary}
                </div>
              </div>
            </>
          ) : (
            <div className="exp-approval-box" role="alert" style={{ fontSize: 12 }}>
              作用光谱计算提示：{actionEvaluation.error}
            </div>
          )}
        </div>

        {/* Right Column: Editable Action Spectrum Table & UV-Vis DRS Curve Input */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 12,
              border: "1px solid var(--exp-glass-border)",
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
              <strong style={{ fontSize: 12.5 }}>
                2. 多波长作用光谱实测序列 (共享 A={illuminatedAreaCm2} cm², t={irradiationTimeSec} s, νₑ={electronsPerMolecule})
              </strong>
              <button
                type="button"
                className="button secondary-button compact-button"
                onClick={handleAddBlankRow}
                data-testid="aqy-add-wavelength-row-btn"
              >
                ＋ 新增波长点
              </button>
            </div>

            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 11.5,
                }}
              >
                <thead>
                  <tr
                    style={{
                      borderBottom: "1px solid var(--exp-glass-border)",
                      color: "var(--exp-muted)",
                      textAlign: "left",
                    }}
                  >
                    <th style={{ padding: "5px 4px" }}>λ (nm)</th>
                    <th style={{ padding: "5px 4px" }}>FWHM</th>
                    <th style={{ padding: "5px 4px" }}>I (mW/cm²)</th>
                    <th style={{ padding: "5px 4px" }}>产物 (mmol)</th>
                    <th style={{ padding: "5px 4px" }}>AQY (%)</th>
                    <th style={{ padding: "5px 4px" }} aria-label="操作" />
                  </tr>
                </thead>
                <tbody>
                  {actionRows.map((row) => {
                    const matchedEval = actionEvaluation.ok
                      ? actionEvaluation.analysis.points.find(
                          (p) => Math.abs(p.wavelengthNm - Number(row.wavelengthNm)) < 1e-6,
                        )
                      : undefined;
                    return (
                      <tr
                        key={row.id}
                        style={{ borderBottom: "1px solid rgba(148, 163, 184, 0.14)" }}
                      >
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            className="exp-input"
                            style={{ width: 68, height: 28, padding: "0 6px" }}
                            aria-label="作用光谱波长 nm"
                            value={row.wavelengthNm}
                            onChange={(e) => handleUpdateRow(row.id, "wavelengthNm", e.target.value)}
                          />
                        </td>
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            className="exp-input"
                            style={{ width: 54, height: 28, padding: "0 6px" }}
                            aria-label="半峰宽 FWHM nm"
                            value={row.fwhmNm}
                            onChange={(e) => handleUpdateRow(row.id, "fwhmNm", e.target.value)}
                          />
                        </td>
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            step="0.5"
                            className="exp-input"
                            style={{ width: 72, height: 28, padding: "0 6px" }}
                            aria-label="波长点辐照度 mW/cm²"
                            value={row.irradianceMwPerCm2}
                            onChange={(e) =>
                              handleUpdateRow(row.id, "irradianceMwPerCm2", e.target.value)
                            }
                          />
                        </td>
                        <td style={{ padding: "4px" }}>
                          <input
                            type="number"
                            step="0.002"
                            className="exp-input"
                            style={{ width: 78, height: 28, padding: "0 6px" }}
                            aria-label="波长点产物 mmol"
                            value={row.productMmol}
                            onChange={(e) => handleUpdateRow(row.id, "productMmol", e.target.value)}
                          />
                        </td>
                        <td
                          style={{
                            padding: "4px",
                            fontWeight: 650,
                            color: "var(--exp-accent)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {matchedEval ? `${matchedEval.aqyPercent.toFixed(2)}%` : "—"}
                        </td>
                        <td style={{ padding: "4px", textAlign: "right" }}>
                          <button
                            type="button"
                            className="button secondary-button compact-button"
                            style={{ padding: "2px 6px", height: 26 }}
                            disabled={actionRows.length <= 1}
                            title="移除该波长点"
                            onClick={() => handleRemoveRow(row.id)}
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

          {/* UV-Vis Diffuse Reflectance / Absorption Spectrum Editor */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 12,
              border: "1px solid var(--exp-glass-border)",
              background: "var(--exp-surface-subtle)",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong style={{ fontSize: 12.5 }}>
                3. UV-Vis DRS 漫反射 / 吸收谱数据 (λ_nm, F(R∞) 或 Absorbance)
              </strong>
              <span style={{ fontSize: 11, color: "var(--exp-muted)" }}>
                已解析 {parsedUvVis.points.length} 点（峰值 &gt; 1 自动归一化）
              </span>
            </div>
            <textarea
              className="exp-launcher-textarea"
              style={{
                minHeight: 110,
                fontFamily: "var(--mono, ui-monospace, SFMono-Regular, Menlo, monospace)",
                fontSize: 11.5,
              }}
              aria-label="UV-Vis 漫反射或吸收光谱两列数据"
              data-testid="aqy-uvvis-textarea"
              placeholder={"每行输入：波长(nm), 归一化吸收强度\n例如：\n365, 0.97\n420, 0.78\n455, 0.28"}
              value={uvVisText}
              onChange={(e) => setUvVisText(e.target.value)}
            />
            {parsedUvVis.parseWarning && (
              <div style={{ fontSize: 11, color: "#b45309" }}>{parsedUvVis.parseWarning}</div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default ElectroPhotoCatalysisPanel;
