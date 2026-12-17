import { useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import {
  computeAlsBaseline,
  deconvolveOverlappingPeaks,
  evaluatePeakProfile,
  evaluateSignalToNoiseLodLoq,
  type DeconvolvedPeak,
  type DeconvolutionResult,
  type PeakProfileType,
  type SignalToNoiseResult,
} from "../../../shared/scientific-engines/spectralDeconvolutionAls";

export interface IsotopeAndDeconvPanelProps {
  /** Optional external spectrum X coordinates from active workspace sample. */
  readonly initialX?: readonly number[];
  /** Optional external spectrum Y intensities from active workspace sample. */
  readonly initialY?: readonly number[];
  /** Optional display name of the active workspace sample. */
  readonly activeSampleName?: string;
  /** Optional X-axis physical unit label (e.g. "tR (min)", "Binding Energy (eV)", "ν (cm⁻¹)"). */
  readonly xUnitLabel?: string;
  /** Optional Y-axis physical unit label (e.g. "mAU", "Intensity (cps)", "Absorbance"). */
  readonly yUnitLabel?: string;
  /** Optional linear calibration slope S (response / concentration) for ICH Q2 LOD/LOQ. */
  readonly defaultCalibrationSlope?: number;
  /** Optional concentration unit label for LOD/LOQ display (default: "mM"). */
  readonly concentrationUnit?: string;
  /** Optional callback to push deconvolved sub-peaks back to the parent workspace. */
  readonly onApplyDeconvolvedPeaks?: (peaks: readonly DeconvolvedPeak[]) => void;
  /** Optional dismiss handler when rendered as a collapsible workbench dock. */
  readonly onDismiss?: () => void;
}

interface BuiltinSpectrumPreset {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly xUnit: string;
  readonly yUnit: string;
  readonly concUnit: string;
  readonly defaultLambda: number;
  readonly defaultAsymmetryP: number;
  readonly defaultProfile: PeakProfileType;
  readonly defaultSlope: number;
  readonly defaultNoiseWindow: string;
  readonly x: readonly number[];
  readonly y: readonly number[];
}

const SUBPEAK_PALETTE = [
  "#2563eb",
  "#059669",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#0891b2",
] as const;

/**
 * Deterministic zero-mean pseudo-Gaussian noise generator (Box-Muller over Mulberry32 PRNG)
 * so benchmark presets render identically across server/client renders.
 */
function deterministicGaussianNoise(count: number, seed: number, sigma: number): number[] {
  let state = seed >>> 0;
  const nextUniform = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const out = new Array<number>(count);
  for (let i = 0; i < count; i += 2) {
    const u1 = Math.max(nextUniform(), 1e-12);
    const u2 = nextUniform();
    const mag = sigma * Math.sqrt(-2 * Math.log(u1));
    const z0 = mag * Math.cos(2 * Math.PI * u2);
    const z1 = mag * Math.sin(2 * Math.PI * u2);
    out[i] = z0;
    if (i + 1 < count) {
      out[i + 1] = z1;
    }
  }
  return out;
}

function buildBuiltinPresets(): readonly BuiltinSpectrumPreset[] {
  // 1. HPLC UV 284 nm: HMF oxidation co-eluting DFF + FFCA with gradient baseline drift
  const hplcN = 226;
  const hplcX = Array.from({ length: hplcN }, (_, i) => Number((6.0 + i * 0.02).toFixed(4)));
  const hplcNoise = deterministicGaussianNoise(hplcN, 20260401, 0.16);
  const hplcY = hplcX.map((t, i) => {
    const dt = t - 6.0;
    const drift = 12.0 + 2.4 * dt + 1.8 * Math.sin(0.65 * dt);
    const dff = evaluatePeakProfile(t, {
      center: 8.14,
      amplitude: 112.0,
      fwhm: 0.34,
      eta: 0.24,
    });
    const ffca = evaluatePeakProfile(t, {
      center: 8.47,
      amplitude: 66.0,
      fwhm: 0.36,
      eta: 0.34,
    });
    return drift + dff + ffca + hplcNoise[i]!;
  });

  // 2. XPS Cu 2p3/2: CuOx/CeO2 catalyst Cu+ (932.4 eV) / Cu2+ (933.78 eV) overlapping multiplet
  const xpsN = 181;
  const xpsX = Array.from({ length: xpsN }, (_, i) => Number((929.0 + i * 0.05).toFixed(3)));
  const xpsNoise = deterministicGaussianNoise(xpsN, 20260402, 2.2);
  const xpsY = xpsX.map((be, i) => {
    const de = be - 929.0;
    const bg = 140.0 + 11.5 * de + 1.15 * de * de;
    const cu1 = evaluatePeakProfile(be, {
      center: 932.4,
      amplitude: 890.0,
      fwhm: 1.36,
      eta: 0.32,
    });
    const cu2 = evaluatePeakProfile(be, {
      center: 933.78,
      amplitude: 620.0,
      fwhm: 1.54,
      eta: 0.46,
    });
    return bg + cu1 + cu2 + xpsNoise[i]!;
  });

  // 3. In-situ ATR-FTIR: Free C=O (1685 cm-1) + Lewis-acid coordinated C=O hidden shoulder (1698.2 cm-1)
  const irN = 201;
  const irX = Array.from({ length: irN }, (_, i) => Number((1640.0 + i * 0.5).toFixed(2)));
  const irNoise = deterministicGaussianNoise(irN, 20260403, 0.0018);
  const irY = irX.map((wn, i) => {
    const dw = (wn - 1640.0) / 100.0;
    const bg = 0.065 + 0.045 * dw + 0.03 * Math.sin(Math.PI * dw);
    const freeCo = evaluatePeakProfile(wn, {
      center: 1685.0,
      amplitude: 0.84,
      fwhm: 14.0,
      eta: 0.48,
    });
    const coordCo = evaluatePeakProfile(wn, {
      center: 1698.2,
      amplitude: 0.45,
      fwhm: 14.4,
      eta: 0.44,
    });
    return bg + freeCo + coordCo + irNoise[i]!;
  });

  return [
    {
      id: "hplc-hmf-dff-coelution",
      title: "HPLC 共洗脱重叠峰 (DFF / FFCA, UV 284 nm)",
      subtitle: "梯度洗脱二次漂移基线 + ΔtR = 0.33 min (< 1.0 FWHM) 共洗脱双峰定量解卷积",
      xUnit: "tR (min)",
      yUnit: "mAU",
      concUnit: "mM",
      defaultLambda: 5e4,
      defaultAsymmetryP: 0.002,
      defaultProfile: "pseudo-voigt",
      defaultSlope: 148.5,
      defaultNoiseWindow: "6.05, 7.15",
      x: hplcX,
      y: hplcY,
    },
    {
      id: "xps-cu2p-multiplet",
      title: "XPS Cu 2p₃/₂ 双价态分峰 (Cu⁺ 932.4 / Cu²⁺ 933.8 eV)",
      subtitle: "CuOₓ/CeO₂ 催化表面 Cu⁺/Cu²⁺ Pseudo-Voigt 混合线型比例与面积占比解析",
      xUnit: "Binding Energy (eV)",
      yUnit: "Intensity (cps)",
      concUnit: "at.%",
      defaultLambda: 2e4,
      defaultAsymmetryP: 0.008,
      defaultProfile: "pseudo-voigt",
      defaultSlope: 85.0,
      defaultNoiseWindow: "929.1, 930.4",
      x: xpsX,
      y: xpsY,
    },
    {
      id: "ftir-carbonyl-shoulder",
      title: "原位 FTIR C=O 羰基隐藏肩峰 (1685 / 1698 cm⁻¹)",
      subtitle: "单调下降侧翼无局部极大值肩峰：基于 -d²y/dx² 二阶导数自动识别路易斯酸配位态",
      xUnit: "ν (cm⁻¹)",
      yUnit: "Absorbance",
      concUnit: "mM",
      defaultLambda: 1.5e4,
      defaultAsymmetryP: 0.01,
      defaultProfile: "pseudo-voigt",
      defaultSlope: 0.042,
      defaultNoiseWindow: "1641, 1658",
      x: irX,
      y: irY,
    },
  ];
}

const BUILTIN_PRESETS = buildBuiltinPresets();

function parseCsvXYText(raw: string): { readonly x: number[]; readonly y: number[] } | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const xs: number[] = [];
  const ys: number[] = [];
  for (const line of lines) {
    const parts = line.split(/[,;\t\s]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const xv = Number(parts[0]);
    const yv = Number(parts[1]);
    if (Number.isFinite(xv) && Number.isFinite(yv)) {
      xs.push(xv);
      ys.push(yv);
    }
  }
  if (xs.length < 5) return null;
  return { x: xs, y: ys };
}

function parseOptionalNumberList(raw: string): number[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const nums = trimmed
    .split(/[,;，；\s]+/)
    .map((tok) => Number(tok.trim()))
    .filter((n) => Number.isFinite(n));
  return nums.length > 0 ? nums : undefined;
}

function parseOptionalWindow(raw: string): readonly [number, number] | undefined {
  const nums = parseOptionalNumberList(raw);
  if (!nums || nums.length < 2) return undefined;
  return [nums[0]!, nums[1]!];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function downloadTextBlob(filename: string, content: string, mimeType: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

/**
 * Generates a publication-grade standalone `<svg>` document displaying:
 *   - Upper panel: raw spectrum, ALS baseline curve, shaded Pseudo-Voigt sub-peaks, and composite fit
 *   - Lower panel: residual trace (y_corr - ŷ) with ±3σ_noise ICH detection band
 */
export function renderAlsDeconvolutionSvg(params: {
  readonly x: readonly number[];
  readonly rawY: readonly number[];
  readonly baseline: readonly number[];
  readonly correctedY: readonly number[];
  readonly deconv: DeconvolutionResult;
  readonly snrResult: SignalToNoiseResult;
  readonly xUnitLabel: string;
  readonly yUnitLabel: string;
  readonly title: string;
}): string {
  const { x, rawY, baseline, correctedY, deconv, snrResult, xUnitLabel, yUnitLabel, title } =
    params;
  const width = 840;
  const height = 410;
  const padL = 66;
  const padR = 24;
  const topY0 = 36;
  const topH = 228;
  const resY0 = 286;
  const resH = 74;
  const plotW = width - padL - padR;

  const n = Math.min(x.length, rawY.length, correctedY.length);
  if (n < 2) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"></svg>`;
  }

  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = 0;
  let yMax = -Infinity;
  for (let i = 0; i < n; i += 1) {
    const xv = x[i]!;
    if (xv < xMin) xMin = xv;
    if (xv > xMax) xMax = xv;
    const candidates = [
      rawY[i]!,
      baseline[i] ?? 0,
      correctedY[i]!,
      deconv.reconstructedY[i] ?? 0,
    ];
    for (const yv of candidates) {
      if (yv < yMin) yMin = yv;
      if (yv > yMax) yMax = yv;
    }
  }
  const xSpan = Math.max(xMax - xMin, 1e-9);
  const ySpan = Math.max((yMax - yMin) * 1.1, 1e-6);
  const yPlotMin = yMin - 0.03 * ySpan;
  const yPlotMax = yMin + ySpan;

  const mapX = (xv: number): number => padL + ((xv - xMin) / xSpan) * plotW;
  const mapTopY = (yv: number): number =>
    topY0 + topH - ((yv - yPlotMin) / Math.max(yPlotMax - yPlotMin, 1e-9)) * topH;

  let maxAbsRes = Math.max(3.5 * snrResult.sigmaNoise, 1e-6);
  for (const r of deconv.residuals) {
    if (Math.abs(r) > maxAbsRes) maxAbsRes = Math.abs(r);
  }
  maxAbsRes *= 1.12;
  const mapResY = (rv: number): number =>
    resY0 + resH * 0.5 - (rv / Math.max(maxAbsRes, 1e-9)) * (resH * 0.46);

  const buildPolyline = (ys: readonly number[], mapper: (v: number) => number): string =>
    Array.from({ length: n }, (_, i) => `${mapX(x[i]!).toFixed(2)},${mapper(ys[i] ?? 0).toFixed(2)}`).join(" ");

  const zeroY = mapTopY(0);
  const subPeakElements = deconv.peaks
    .map((pk, idx) => {
      const color = SUBPEAK_PALETTE[idx % SUBPEAK_PALETTE.length]!;
      const polyPts = Array.from(
        { length: n },
        (_, i) => `${mapX(x[i]!).toFixed(2)},${mapTopY(pk.curve[i] ?? 0).toFixed(2)}`,
      ).join(" ");
      const firstX = mapX(x[0]!).toFixed(2);
      const lastX = mapX(x[n - 1]!).toFixed(2);
      const areaPts = `${firstX},${zeroY.toFixed(2)} ${polyPts} ${lastX},${zeroY.toFixed(2)}`;
      const apexX = mapX(pk.center);
      const apexY = Math.max(topY0 + 12, mapTopY(pk.amplitude) - 6);
      return [
        `<polygon points="${areaPts}" fill="${color}" fill-opacity="0.16" />`,
        `<polyline points="${polyPts}" fill="none" stroke="${color}" stroke-width="1.8" />`,
        `<text x="${apexX.toFixed(2)}" y="${apexY.toFixed(2)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="${color}">#${idx + 1} ${pk.center.toFixed(2)} (${pk.areaPercent.toFixed(1)}%)</text>`,
      ].join("\n");
    })
    .join("\n");

  const xTicks = Array.from({ length: 6 }, (_, idx) => {
    const frac = idx / 5;
    const val = xMin + frac * xSpan;
    const px = padL + frac * plotW;
    return [
      `<line x1="${px.toFixed(2)}" y1="${topY0}" x2="${px.toFixed(2)}" y2="${topY0 + topH}" stroke="#e2e8f0" stroke-dasharray="3 3" />`,
      `<line x1="${px.toFixed(2)}" y1="${resY0 + resH}" x2="${px.toFixed(2)}" y2="${resY0 + resH + 4}" stroke="#64748b" />`,
      `<text x="${px.toFixed(2)}" y="${resY0 + resH + 17}" text-anchor="middle" font-size="10.5" fill="#475569">${val.toFixed(2)}</text>`,
    ].join("\n");
  }).join("\n");

  const yTicks = Array.from({ length: 5 }, (_, idx) => {
    const frac = idx / 4;
    const val = yPlotMin + frac * (yPlotMax - yPlotMin);
    const py = topY0 + topH - frac * topH;
    return [
      `<line x1="${padL}" y1="${py.toFixed(2)}" x2="${padL + plotW}" y2="${py.toFixed(2)}" stroke="#e2e8f0" stroke-dasharray="3 3" />`,
      `<text x="${padL - 8}" y="${(py + 3.5).toFixed(2)}" text-anchor="end" font-size="10.5" fill="#475569">${Math.abs(val) >= 10 ? val.toFixed(1) : val.toFixed(3)}</text>`,
    ].join("\n");
  }).join("\n");

  const band3SigmaTop = mapResY(3 * snrResult.sigmaNoise);
  const band3SigmaBot = mapResY(-3 * snrResult.sigmaNoise);
  const resZero = mapResY(0);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <rect width="${width}" height="${height}" fill="#ffffff" rx="10" />`,
    `  <text x="${padL}" y="21" font-size="12.5" font-weight="700" fill="#0f172a">${escapeXml(title)} · R² = ${deconv.rSquared.toFixed(5)} · RMSE = ${deconv.rmse.toFixed(4)}</text>`,
    `  <text x="${width - padR}" y="21" text-anchor="end" font-size="11" fill="#475569">灰: 原始谱 / 橙虚线: ALS基线 / 黑: 扣基线谱 / 彩色: 分峰 / 红虚线: 拟合包络</text>`,
    yTicks,
    xTicks,
    `  <rect x="${padL}" y="${topY0}" width="${plotW}" height="${topH}" fill="none" stroke="#cbd5e1" />`,
    `  <line x1="${padL}" y1="${zeroY.toFixed(2)}" x2="${padL + plotW}" y2="${zeroY.toFixed(2)}" stroke="#94a3b8" stroke-width="1" />`,
    `  <polyline points="${buildPolyline(rawY, mapTopY)}" fill="none" stroke="#94a3b8" stroke-width="1.3" stroke-opacity="0.75" />`,
    `  <polyline points="${buildPolyline(baseline, mapTopY)}" fill="none" stroke="#ea580c" stroke-width="1.5" stroke-dasharray="5 3" />`,
    subPeakElements,
    `  <polyline points="${buildPolyline(correctedY, mapTopY)}" fill="none" stroke="#0f172a" stroke-width="1.6" />`,
    `  <polyline points="${buildPolyline(deconv.reconstructedY, mapTopY)}" fill="none" stroke="#dc2626" stroke-width="1.6" stroke-dasharray="4 2.5" />`,
    `  <text x="16" y="${(topY0 + topH * 0.5).toFixed(1)}" transform="rotate(-90 16 ${(topY0 + topH * 0.5).toFixed(1)})" text-anchor="middle" font-size="11" fill="#334155">${escapeXml(yUnitLabel)}</text>`,
    `  <rect x="${padL}" y="${resY0}" width="${plotW}" height="${resH}" fill="#f8fafc" stroke="#cbd5e1" />`,
    `  <rect x="${padL}" y="${band3SigmaTop.toFixed(2)}" width="${plotW}" height="${Math.max(0, band3SigmaBot - band3SigmaTop).toFixed(2)}" fill="#16a34a" fill-opacity="0.08" />`,
    `  <line x1="${padL}" y1="${resZero.toFixed(2)}" x2="${padL + plotW}" y2="${resZero.toFixed(2)}" stroke="#64748b" stroke-dasharray="3 3" />`,
    `  <polyline points="${buildPolyline(deconv.residuals, mapResY)}" fill="none" stroke="#475569" stroke-width="1.2" />`,
    `  <text x="${padL + 6}" y="${resY0 + 13}" font-size="10" fill="#475569">拟合残差 (绿带: ±3σ_noise = ±${(3 * snrResult.sigmaNoise).toFixed(4)})</text>`,
    `  <text x="${padL + plotW * 0.5}" y="${height - 8}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#334155">${escapeXml(xUnitLabel)}</text>`,
    `</svg>`,
  ].join("\n");
}

export function exportDeconvolutionReportCsv(params: {
  readonly deconv: DeconvolutionResult;
  readonly snrResult: SignalToNoiseResult;
  readonly xUnitLabel: string;
  readonly yUnitLabel: string;
  readonly concentrationUnit: string;
}): string {
  const { deconv, snrResult, xUnitLabel, yUnitLabel, concentrationUnit } = params;
  const header = [
    "PeakIndex",
    `Center (${xUnitLabel})`,
    `Amplitude (${yUnitLabel})`,
    `FWHM (${xUnitLabel})`,
    "LorentzianEta",
    "Profile",
    "AnalyticalArea",
    "AreaPercent(%)",
    "PeakSNR",
    "SigmaNoise",
    `LOD (${concentrationUnit})`,
    `LOQ (${concentrationUnit})`,
    "OverallRSquared",
    "OverallRMSE",
  ].join(",");

  const rows = deconv.peaks.map((pk, idx) => {
    const evalRow = snrResult.peakEvaluations[idx];
    const peakSnr = evalRow ? evalRow.snr : snrResult.sigmaNoise > 0 ? pk.amplitude / snrResult.sigmaNoise : 0;
    return [
      idx + 1,
      pk.center.toFixed(5),
      pk.amplitude.toFixed(5),
      pk.fwhm.toFixed(5),
      pk.eta.toFixed(4),
      pk.profile,
      pk.area.toFixed(6),
      pk.areaPercent.toFixed(3),
      peakSnr.toFixed(2),
      snrResult.sigmaNoise.toFixed(6),
      snrResult.lod !== null ? snrResult.lod.toFixed(6) : "N/A",
      snrResult.loq !== null ? snrResult.loq.toFixed(6) : "N/A",
      deconv.rSquared.toFixed(6),
      deconv.rmse.toFixed(6),
    ].join(",");
  });

  return [header, ...rows].join("\n");
}

export function IsotopeAndDeconvPanel({
  initialX,
  initialY,
  activeSampleName,
  xUnitLabel,
  yUnitLabel,
  defaultCalibrationSlope,
  concentrationUnit = "mM",
  onApplyDeconvolvedPeaks,
  onDismiss,
}: IsotopeAndDeconvPanelProps) {
  const hasExternalSpectrum = Boolean(
    initialX && initialY && Math.min(initialX.length, initialY.length) >= 5,
  );

  const defaultPreset = BUILTIN_PRESETS[0]!;
  const [sourceMode, setSourceMode] = useState<string>(() =>
    hasExternalSpectrum ? "workspace" : defaultPreset.id,
  );
  const [customCsvOpen, setCustomCsvOpen] = useState<boolean>(false);
  const [customCsvText, setCustomCsvText] = useState<string>("");

  const [enableAls, setEnableAls] = useState<boolean>(true);
  const [alsLambda, setAlsLambda] = useState<number>(defaultPreset.defaultLambda);
  const [alsAsymmetryP, setAlsAsymmetryP] = useState<number>(defaultPreset.defaultAsymmetryP);
  const [alsIterations, setAlsIterations] = useState<number>(10);

  const [profile, setProfile] = useState<PeakProfileType>(defaultPreset.defaultProfile);
  const [maxPeaks, setMaxPeaks] = useState<number>(4);
  const [seedCentersText, setSeedCentersText] = useState<string>("");

  const [slopeInput, setSlopeInput] = useState<string>(() =>
    String(defaultCalibrationSlope ?? defaultPreset.defaultSlope),
  );
  const [noiseWindowInput, setNoiseWindowInput] = useState<string>(() =>
    hasExternalSpectrum ? "" : defaultPreset.defaultNoiseWindow,
  );

  const handleSelectPreset = (nextId: string) => {
    setSourceMode(nextId);
    const found = BUILTIN_PRESETS.find((p) => p.id === nextId);
    if (found) {
      setAlsLambda(found.defaultLambda);
      setAlsAsymmetryP(found.defaultAsymmetryP);
      setProfile(found.defaultProfile);
      setSlopeInput(String(found.defaultSlope));
      setNoiseWindowInput(found.defaultNoiseWindow);
      setSeedCentersText("");
    } else if (nextId === "workspace") {
      setNoiseWindowInput("");
      setSeedCentersText("");
      if (defaultCalibrationSlope !== undefined) {
        setSlopeInput(String(defaultCalibrationSlope));
      }
    }
  };

  const activeDataset = useMemo(() => {
    if (sourceMode === "custom") {
      const parsed = parseCsvXYText(customCsvText);
      if (parsed) {
        return {
          title: "自定义粘贴 XY 实验谱图",
          subtitle: `共 ${parsed.x.length} 个采样点 · 实时 ALS 基线扣除与重叠峰分峰`,
          xUnit: xUnitLabel ?? "x",
          yUnit: yUnitLabel ?? "Intensity",
          concUnit: concentrationUnit,
          x: parsed.x,
          y: parsed.y,
        };
      }
    }
    if (sourceMode === "workspace" && hasExternalSpectrum && initialX && initialY) {
      const len = Math.min(initialX.length, initialY.length);
      return {
        title: activeSampleName ? `当前样品：${activeSampleName}` : "当前工作台实测谱图",
        subtitle: `共 ${len} 个实测数据点 · 实时 ALS 基线校正与重叠峰解卷积`,
        xUnit: xUnitLabel ?? "tR (min)",
        yUnit: yUnitLabel ?? "mAU",
        concUnit: concentrationUnit,
        x: initialX.slice(0, len),
        y: initialY.slice(0, len),
      };
    }
    const preset = BUILTIN_PRESETS.find((p) => p.id === sourceMode) ?? defaultPreset;
    return {
      title: preset.title,
      subtitle: preset.subtitle,
      xUnit: preset.xUnit,
      yUnit: preset.yUnit,
      concUnit: preset.concUnit,
      x: preset.x,
      y: preset.y,
    };
  }, [
    activeSampleName,
    concentrationUnit,
    customCsvText,
    defaultPreset,
    hasExternalSpectrum,
    initialX,
    initialY,
    sourceMode,
    xUnitLabel,
    yUnitLabel,
  ]);

  const alsResult = useMemo(() => {
    if (!enableAls) {
      return {
        baseline: new Array<number>(activeDataset.y.length).fill(0),
        correctedY: [...activeDataset.y],
        weights: new Array<number>(activeDataset.y.length).fill(1),
        iterations: 0,
      };
    }
    return computeAlsBaseline(activeDataset.y, {
      lambda: alsLambda,
      asymmetryP: alsAsymmetryP,
      iterations: alsIterations,
    });
  }, [activeDataset.y, alsAsymmetryP, alsIterations, alsLambda, enableAls]);

  const manualCenters = useMemo(
    () => parseOptionalNumberList(seedCentersText),
    [seedCentersText],
  );

  const deconvResult = useMemo(
    () =>
      deconvolveOverlappingPeaks(activeDataset.x, alsResult.correctedY, {
        profile,
        maxPeaks,
        ...(manualCenters !== undefined ? { initialCenters: manualCenters } : {}),
      }),
    [activeDataset.x, alsResult.correctedY, manualCenters, maxPeaks, profile],
  );

  const snrResult = useMemo(() => {
    const parsedSlope = Number(slopeInput);
    const validSlope =
      Number.isFinite(parsedSlope) && parsedSlope > 0 ? parsedSlope : undefined;
    const parsedWindow = parseOptionalWindow(noiseWindowInput);
    return evaluateSignalToNoiseLodLoq({
      x: activeDataset.x,
      y: alsResult.correctedY,
      ...(parsedWindow !== undefined ? { noiseWindow: parsedWindow } : {}),
      ...(validSlope !== undefined ? { calibrationSlope: validSlope } : {}),
      peaks: deconvResult.peaks.map((pk, idx) => ({
        center: pk.center,
        amplitude: pk.amplitude,
        label: `Sub-Peak #${idx + 1}`,
      })),
    });
  }, [
    activeDataset.x,
    alsResult.correctedY,
    deconvResult.peaks,
    noiseWindowInput,
    slopeInput,
  ]);

  const svgMarkup = useMemo(
    () =>
      renderAlsDeconvolutionSvg({
        x: activeDataset.x,
        rawY: activeDataset.y,
        baseline: alsResult.baseline,
        correctedY: alsResult.correctedY,
        deconv: deconvResult,
        snrResult,
        xUnitLabel: activeDataset.xUnit,
        yUnitLabel: activeDataset.yUnit,
        title: activeDataset.title,
      }),
    [activeDataset, alsResult.baseline, alsResult.correctedY, deconvResult, snrResult],
  );

  const handleDownloadSvg = () => {
    downloadTextBlob("als-peak-deconvolution.svg", svgMarkup, "image/svg+xml;charset=utf-8");
  };

  const handleDownloadCsv = () => {
    const csv = exportDeconvolutionReportCsv({
      deconv: deconvResult,
      snrResult,
      xUnitLabel: activeDataset.xUnit,
      yUnitLabel: activeDataset.yUnit,
      concentrationUnit: activeDataset.concUnit,
    });
    downloadTextBlob("als-peak-deconvolution-lod-loq.csv", csv, "text/csv;charset=utf-8");
  };

  return (
    <section
      className="spec-card glass-surface"
      data-testid="spectrum-isotope-deconv-panel"
      aria-label="ALS 非对称最小二乘基线与重叠峰 Pseudo-Voigt 解卷积工作台"
    >
      <div className="spec-card-header">
        <div>
          <h2 className="spec-card-title">
            <Icon name="spark" size={16} />
            <span>ALS 基线扣除 · Pseudo-Voigt 重叠峰解卷积与 ICH Q2 LOD/LOQ 定量工作台</span>
            <span className="spec-badge spec-badge-blue">
              检出 {deconvResult.peaks.length} 个子峰
            </span>
            <span
              className={`spec-badge ${deconvResult.rSquared >= 0.99 ? "spec-badge-green" : "spec-badge-warn"}`}
              data-testid="deconv-r2-badge"
            >
              R² = {deconvResult.rSquared.toFixed(5)}
            </span>
          </h2>
          <p className="spec-card-subtitle">{activeDataset.subtitle}</p>
        </div>

        <div className="spec-btn-row">
          <button
            type="button"
            className={`spec-btn ${customCsvOpen ? "spec-btn-soft" : ""}`.trim()}
            data-testid="deconv-toggle-custom-xy"
            onClick={() => setCustomCsvOpen((prev) => !prev)}
          >
            <Icon name="document" size={13} />
            <span>粘贴 XY 谱图数据</span>
          </button>
          <button
            type="button"
            className="spec-btn"
            data-testid="deconv-export-svg"
            onClick={handleDownloadSvg}
          >
            <Icon name="spectrum" size={13} />
            <span>导出分峰谱图 SVG</span>
          </button>
          <button
            type="button"
            className="spec-btn spec-btn-primary"
            data-testid="deconv-export-csv"
            onClick={handleDownloadCsv}
          >
            <Icon name="chart" size={13} />
            <span>导出积分与 LOD/LOQ CSV</span>
          </button>
          {onApplyDeconvolvedPeaks && (
            <button
              type="button"
              className="spec-btn spec-btn-soft"
              data-testid="deconv-apply-to-workspace"
              onClick={() => onApplyDeconvolvedPeaks(deconvResult.peaks)}
            >
              <Icon name="check" size={13} />
              <span>回写分峰结果</span>
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              className="spec-btn"
              data-testid="deconv-dismiss"
              onClick={onDismiss}
            >
              <Icon name="close" size={13} />
              <span>收起</span>
            </button>
          )}
        </div>
      </div>

      {/* Benchmark & Workspace Source Selector + Scientific Parameter Controls */}
      <div className="spec-form-grid" style={{ marginBottom: 12 }}>
        <label className="spec-field">
          <span>谱图数据源 / 催化标准算例</span>
          <select
            className="spec-select"
            data-testid="deconv-preset-select"
            value={sourceMode}
            onChange={(e) => handleSelectPreset(e.target.value)}
          >
            {hasExternalSpectrum && (
              <option value="workspace">
                当前工作台实测谱图{activeSampleName ? ` (${activeSampleName})` : ""}
              </option>
            )}
            {BUILTIN_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.title}
              </option>
            ))}
            {parseCsvXYText(customCsvText) && (
              <option value="custom">自定义粘贴 XY 数据</option>
            )}
          </select>
        </label>

        <label className="spec-field">
          <span>峰型基函数 (Profile Basis)</span>
          <select
            className="spec-select"
            data-testid="deconv-profile-select"
            value={profile}
            onChange={(e) => setProfile(e.target.value as PeakProfileType)}
          >
            <option value="pseudo-voigt">Pseudo-Voigt · η·L + (1-η)·G</option>
            <option value="gaussian">Gaussian · 纯高斯 (η = 0)</option>
            <option value="lorentzian">Lorentzian · 纯洛伦兹 (η = 1)</option>
          </select>
        </label>

        <label className="spec-field">
          <span>ALS 平滑惩罚 λ (Whittaker)</span>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              type="checkbox"
              checked={enableAls}
              aria-label="启用 ALS 基线扣除"
              onChange={(e) => setEnableAls(e.target.checked)}
            />
            <select
              className="spec-select"
              style={{ flex: 1 }}
              disabled={!enableAls}
              value={String(alsLambda)}
              onChange={(e) => setAlsLambda(Number(e.target.value))}
            >
              <option value="1000">10³ (强弯曲基线)</option>
              <option value="10000">10⁴ (标准色谱/光谱)</option>
              <option value="15000">1.5×10⁴ (FTIR 宽峰基线)</option>
              <option value="20000">2×10⁴ (XPS 背景)</option>
              <option value="50000">5×10⁴ (重叠双峰稳健基线)</option>
              <option value="100000">10⁵ (高刚度平缓基线)</option>
            </select>
          </div>
        </label>

        <label className="spec-field">
          <span>ALS 非对称权重 p &amp; 迭代次数</span>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              type="number"
              className="spec-input"
              style={{ width: "58%" }}
              step="0.002"
              min="0.0005"
              max="0.2"
              disabled={!enableAls}
              value={alsAsymmetryP}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0 && v < 1) setAlsAsymmetryP(v);
              }}
            />
            <input
              type="number"
              className="spec-input"
              style={{ width: "42%" }}
              min="4"
              max="30"
              disabled={!enableAls}
              value={alsIterations}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value));
                if (Number.isFinite(v) && v >= 1 && v <= 50) setAlsIterations(v);
              }}
            />
          </div>
        </label>

        <label className="spec-field">
          <span>初始峰位种子 (留空自动寻峰/肩峰)</span>
          <input
            type="text"
            className="spec-input"
            data-testid="deconv-seed-centers-input"
            placeholder="自动 -d²y/dx² 检出 (或如 8.15, 8.48)"
            value={seedCentersText}
            onChange={(e) => setSeedCentersText(e.target.value)}
          />
        </label>

        <label className="spec-field">
          <span>最大自动子峰数</span>
          <input
            type="number"
            className="spec-input"
            min="1"
            max="10"
            value={maxPeaks}
            onChange={(e) => {
              const v = Math.round(Number(e.target.value));
              if (Number.isFinite(v) && v >= 1 && v <= 12) setMaxPeaks(v);
            }}
          />
        </label>

        <label className="spec-field">
          <span>基线噪声区间 (留空取最静默 15% 段)</span>
          <input
            type="text"
            className="spec-input"
            data-testid="deconv-noise-window-input"
            placeholder="自动 15% 分位静默段 (或 x1, x2)"
            value={noiseWindowInput}
            onChange={(e) => setNoiseWindowInput(e.target.value)}
          />
        </label>

        <label className="spec-field">
          <span>
            外标校准斜率 S ({activeDataset.yUnit}/{activeDataset.concUnit})
          </span>
          <input
            type="number"
            className="spec-input"
            data-testid="deconv-calibration-slope-input"
            step="any"
            min="0"
            value={slopeInput}
            onChange={(e) => setSlopeInput(e.target.value)}
          />
        </label>
      </div>

      {customCsvOpen && (
        <div
          className="spec-card"
          style={{ marginBottom: 12, padding: "10px 12px" }}
          data-testid="deconv-custom-xy-drawer"
        >
          <div className="spec-field">
            <span>粘贴两列 XY 数据（每行 `x, y` 或空格/Tab 分隔，≥ 5 点）</span>
            <textarea
              className="spec-textarea"
              placeholder={"8.00, 14.2\n8.05, 25.8\n8.10, 68.4\n..."}
              value={customCsvText}
              onChange={(e) => {
                setCustomCsvText(e.target.value);
                if (parseCsvXYText(e.target.value)) {
                  setSourceMode("custom");
                }
              }}
            />
          </div>
        </div>
      )}

      {/* KPI Metrics Grid */}
      <div className="spec-kpi-grid" style={{ marginBottom: 12 }}>
        <div className="spec-kpi-card">
          <div className="spec-kpi-label">非线性解卷积拟合优度 (R² / RMSE)</div>
          <div className="spec-kpi-value">{deconvResult.rSquared.toFixed(5)}</div>
          <div className="spec-kpi-note">
            RMSE = {deconvResult.rmse.toFixed(4)} {activeDataset.yUnit} · 迭代{" "}
            {deconvResult.iterations} 步
          </div>
        </div>

        <div className="spec-kpi-card">
          <div className="spec-kpi-label">解析总峰面积 (Analytical Integral)</div>
          <div className="spec-kpi-value">{deconvResult.totalArea.toFixed(3)}</div>
          <div className="spec-kpi-note">
            共 {deconvResult.peaks.length} 个解卷积子峰 ·{" "}
            {enableAls ? `ALS 基线 (${alsResult.iterations} 轮)` : "未扣基线"}
          </div>
        </div>

        <div className="spec-kpi-card">
          <div className="spec-kpi-label">基线 RMS 噪声 σ_noise &amp; 主峰 SNR</div>
          <div className="spec-kpi-value" data-testid="deconv-primary-snr">
            SNR {snrResult.snr.toFixed(1)}
          </div>
          <div className="spec-kpi-note">
            σ = {snrResult.sigmaNoise.toFixed(4)} {activeDataset.yUnit} (
            {snrResult.noiseMethod === "window" ? "指定窗口" : "最静默 15% 分位段"})
          </div>
        </div>

        <div className="spec-kpi-card">
          <div className="spec-kpi-label">
            ICH Q2 检出限 LOD / 定量限 LOQ ({activeDataset.concUnit})
          </div>
          <div className="spec-kpi-value" data-testid="deconv-lod-loq-value">
            {snrResult.lod !== null && snrResult.loq !== null
              ? `${snrResult.lod.toFixed(4)} / ${snrResult.loq.toFixed(4)}`
              : "待输入斜率 S"}
          </div>
          <div className="spec-kpi-note">
            LOD = 3.3σ/S · LOQ = 10σ/S (信号阈值 {snrResult.signalLoq.toFixed(3)}{" "}
            {activeDataset.yUnit})
          </div>
        </div>
      </div>

      {/* Interactive SVG Chart + Sub-Peak Quantitative Table */}
      <div className="spec-two-col">
        <div
          className="spec-svg-frame"
          data-testid="deconv-svg-container"
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />

        <div className="spec-table-wrap">
          <table className="spec-table" data-testid="deconv-peaks-table">
            <thead>
              <tr>
                <th>子峰</th>
                <th>中心 ({activeDataset.xUnit})</th>
                <th>峰高 ({activeDataset.yUnit})</th>
                <th>FWHM</th>
                <th>洛伦兹权 η</th>
                <th>解析峰面积</th>
                <th>面积占比</th>
                <th>SNR &amp; ICH 判定</th>
              </tr>
            </thead>
            <tbody>
              {deconvResult.peaks.map((pk, idx) => {
                const color = SUBPEAK_PALETTE[idx % SUBPEAK_PALETTE.length]!;
                const snrEval = snrResult.peakEvaluations[idx];
                const peakSnr = snrEval
                  ? snrEval.snr
                  : snrResult.sigmaNoise > 0
                    ? pk.amplitude / snrResult.sigmaNoise
                    : 0;
                const badgeClass =
                  peakSnr >= 10
                    ? "spec-badge spec-badge-green"
                    : peakSnr >= 3.3
                      ? "spec-badge spec-badge-warn"
                      : "spec-badge spec-badge-danger";
                const verdictText =
                  peakSnr >= 10 ? "≥ LOQ 定量" : peakSnr >= 3.3 ? "≥ LOD 检出" : "< LOD 痕量";

                return (
                  <tr key={`${pk.index}-${pk.center.toFixed(4)}`}>
                    <td>
                      <span
                        style={{
                          display: "inline-block",
                          width: 9,
                          height: 9,
                          borderRadius: 999,
                          backgroundColor: color,
                          marginRight: 6,
                        }}
                      />
                      <strong>#{idx + 1}</strong>
                    </td>
                    <td>{pk.center.toFixed(3)}</td>
                    <td>{pk.amplitude.toFixed(3)}</td>
                    <td>{pk.fwhm.toFixed(3)}</td>
                    <td>{pk.eta.toFixed(3)}</td>
                    <td>{pk.area.toFixed(4)}</td>
                    <td>
                      <strong>{pk.areaPercent.toFixed(2)}%</strong>
                    </td>
                    <td>
                      <span className={badgeClass}>
                        {peakSnr.toFixed(1)} · {verdictText}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
