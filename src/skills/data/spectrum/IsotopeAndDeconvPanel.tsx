import { useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import {
  HRMS_JOURNAL_5PPM_LIMIT,
  SUPPORTED_HRMS_ADDUCTS,
  simulateIsotopeEnvelope,
  verifyMeasuredHrmsAgainstFormula,
  type HrmsAdduct,
  type HrmsFormulaVerificationResult,
  type MeasuredHrmsPeak,
  type SimulatedIsotopeEnvelope,
} from "../../../shared/scientific-engines/hrmsIsotopeEnvelope";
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
  /** When true, keeps the built-in benchmark selected initially even if external workspace XY is supplied. */
  readonly defaultToPreset?: boolean;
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

interface BuiltinHrmsPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly formula: string;
  readonly adduct: HrmsAdduct;
  readonly defaultMeasuredText: string;
}

function formatSyntheticMeasuredHrmsText(
  formula: string,
  adduct: HrmsAdduct,
  ppmShift: number,
  minRelIntensityPct: number,
): string {
  const sim = simulateIsotopeEnvelope({ formula, adduct });
  const factor = 1 + ppmShift * 1e-6;
  return sim.peaks
    .filter((pk) => pk.relativeIntensity >= minRelIntensityPct)
    .map((pk, idx) => {
      const shiftedMz = pk.mz * factor;
      // Subtle deterministic detector count variation (±0.25%) while preserving 100% base peak
      const jitter = pk.relativeIntensity >= 99.99 ? 1.0 : 1 + ((idx % 3) - 1) * 0.0025;
      const measuredInt = Math.max(0.01, pk.relativeIntensity * jitter);
      return `${shiftedMz.toFixed(5)}, ${measuredInt.toFixed(2)}`;
    })
    .join("\n");
}

function buildBuiltinHrmsPresets(): readonly BuiltinHrmsPreset[] {
  return [
    {
      id: "dff-c6h4o3-mh",
      label: "DFF C6H4O3 [M+H]+ (2,5-二甲酰基呋喃)",
      subtitle: "HMF 选择性催化氧化主产物 · 有机 C/H/O 同位素精细簇与 5.0 ppm 期刊投稿合规核验",
      formula: "C6H4O3",
      adduct: "[M+H]+",
      defaultMeasuredText: formatSyntheticMeasuredHrmsText("C6H4O3", "[M+H]+", 1.44, 0.05),
    },
    {
      id: "bromobenzaldehyde-c7h5bro-mh",
      label: "4-Bromobenzaldehyde C7H5BrO [M+H]+ (⁷⁹Br/⁸¹Br 双峰簇)",
      subtitle: "偶联反应芳基溴底物 · ⁷⁹Br (50.69%) / ⁸¹Br (49.31%) 特征 ~1:1 M/M+2 同位素双峰核验",
      formula: "C7H5BrO",
      adduct: "[M+H]+",
      defaultMeasuredText: formatSyntheticMeasuredHrmsText("C7H5BrO", "[M+H]+", -1.18, 0.15),
    },
    {
      id: "pdoac2-c4h6o4pd-mna",
      label: "Pd(OAc)2 C4H6O4Pd [M+Na]+ (¹⁰²..¹¹⁰Pd 六同位素簇)",
      subtitle: "均相乙酸钯钠加合离子 · 6 种天然钯同位素与配体离散卷积多重峰包络及余弦相似度核验",
      formula: "C4H6O4Pd",
      adduct: "[M+Na]+",
      defaultMeasuredText: formatSyntheticMeasuredHrmsText("C4H6O4Pd", "[M+Na]+", 1.82, 0.25),
    },
  ];
}

const HRMS_BUILTIN_PRESETS = buildBuiltinHrmsPresets();

function parseMeasuredHrmsPeaksText(raw: string): MeasuredHrmsPeak[] {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const peaks: MeasuredHrmsPeak[] = [];
  for (const line of lines) {
    const parts = line.split(/[,\t\s]+/).filter(Boolean);
    if (parts.length === 0) continue;
    const mz = Number(parts[0]);
    const intensity = parts.length >= 2 ? Number(parts[1]) : 100;
    if (Number.isFinite(mz) && mz > 0 && Number.isFinite(intensity) && intensity > 0) {
      peaks.push({ mz, intensity });
    }
  }
  return peaks;
}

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

export function exportHrmsVerificationCsv(params: {
  readonly envelope: SimulatedIsotopeEnvelope;
  readonly verification: HrmsFormulaVerificationResult | null;
}): string {
  const { envelope, verification } = params;
  const header = [
    "PeakIndex",
    "Formula",
    "IonFormula",
    "Adduct",
    "Charge",
    "CalcMz",
    "CalcRelativeIntensity(%)",
    "NaturalProbability",
    "FoundMz",
    "FoundNormalizedIntensity(%)",
    "PpmError",
    "Matched",
    "PassesJournal5PpmRule",
    "CosineSimilarity",
  ].join(",");

  const adductStr = envelope.adduct ?? "ion";
  if (verification) {
    const rows = verification.matchedClusterPeaks.map((mp, idx) =>
      [
        idx + 1,
        envelope.formula,
        envelope.ionFormula,
        adductStr,
        envelope.charge,
        mp.calcMz.toFixed(6),
        mp.calcRelativeIntensity.toFixed(4),
        mp.probability.toFixed(6),
        mp.foundMz !== null ? mp.foundMz.toFixed(6) : "",
        mp.matched ? mp.foundNormalizedIntensity.toFixed(4) : "0",
        mp.ppmError !== null ? mp.ppmError.toFixed(3) : "",
        mp.matched ? "true" : "false",
        verification.passesJournal5PpmRule ? "true" : "false",
        verification.cosineSimilarity.toFixed(6),
      ].join(","),
    );
    return [header, ...rows].join("\n");
  }

  const rows = envelope.peaks.map((pk, idx) =>
    [
      idx + 1,
      envelope.formula,
      envelope.ionFormula,
      adductStr,
      envelope.charge,
      pk.mz.toFixed(6),
      pk.relativeIntensity.toFixed(4),
      pk.probability.toFixed(6),
      "",
      "",
      "",
      "false",
      "",
      "",
    ].join(","),
  );
  return [header, ...rows].join("\n");
}

export function renderHrmsIsotopeStickSvg(params: {
  readonly envelope: SimulatedIsotopeEnvelope;
  readonly verification: HrmsFormulaVerificationResult | null;
  readonly measuredPeaks: readonly MeasuredHrmsPeak[];
}): string {
  const { envelope, verification, measuredPeaks } = params;
  const width = 840;
  const height = 278;
  const padL = 62;
  const padR = 26;
  const padT = 38;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const visibleTheo = envelope.peaks.filter((p) => p.relativeIntensity >= 0.05);
  const theoPeaks = visibleTheo.length > 0 ? visibleTheo : envelope.peaks.slice(0, 12);
  if (theoPeaks.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"></svg>`;
  }

  let minMz = theoPeaks[0]!.mz;
  let maxMz = theoPeaks[theoPeaks.length - 1]!.mz;
  for (const mp of measuredPeaks) {
    if (Math.abs(mp.mz - envelope.monoisotopicMz) <= 25) {
      if (mp.mz < minMz) minMz = mp.mz;
      if (mp.mz > maxMz) maxMz = mp.mz;
    }
  }
  const rawSpan = Math.max(maxMz - minMz, 1.6);
  const padMz = Math.max(0.75, rawSpan * 0.16);
  const xMin = minMz - padMz;
  const xMax = maxMz + padMz;
  const xSpan = Math.max(xMax - xMin, 1e-6);

  const mapX = (mz: number): number => padL + ((mz - xMin) / xSpan) * plotW;
  const mapY = (relPct: number): number =>
    padT + plotH - (Math.max(0, Math.min(108, relPct)) / 108) * plotH;
  const baseY = mapY(0);

  const hasMeasured = measuredPeaks.length > 0;
  const maxMeasRaw = measuredPeaks.reduce((m, p) => (p.intensity > m ? p.intensity : m), 0);
  const theoOffset = hasMeasured ? -2.6 : 0;
  const measOffset = 2.6;

  const yTicks = [0, 25, 50, 75, 100]
    .map((pct) => {
      const py = mapY(pct);
      return [
        `<line x1="${padL}" y1="${py.toFixed(2)}" x2="${padL + plotW}" y2="${py.toFixed(2)}" stroke="#e2e8f0" stroke-dasharray="3 3" />`,
        `<text x="${padL - 8}" y="${(py + 3.5).toFixed(2)}" text-anchor="end" font-size="10.5" fill="#475569">${pct}%</text>`,
      ].join("\n");
    })
    .join("\n");

  const xTicks = Array.from({ length: 6 }, (_, i) => {
    const frac = i / 5;
    const mzVal = xMin + frac * xSpan;
    const px = padL + frac * plotW;
    return [
      `<line x1="${px.toFixed(2)}" y1="${baseY.toFixed(2)}" x2="${px.toFixed(2)}" y2="${(baseY + 4).toFixed(2)}" stroke="#64748b" />`,
      `<text x="${px.toFixed(2)}" y="${(baseY + 17).toFixed(2)}" text-anchor="middle" font-size="10.5" fill="#475569">${mzVal.toFixed(2)}</text>`,
    ].join("\n");
  }).join("\n");

  const theoSticks = theoPeaks
    .map((pk) => {
      const sx = mapX(pk.mz) + theoOffset;
      const sy = mapY(pk.relativeIntensity);
      const showLabel = pk.relativeIntensity >= 4.5 || Math.abs(pk.mz - envelope.monoisotopicMz) < 1e-4;
      return [
        `<line x1="${sx.toFixed(2)}" y1="${baseY.toFixed(2)}" x2="${sx.toFixed(2)}" y2="${sy.toFixed(2)}" stroke="#2563eb" stroke-width="3.2" stroke-linecap="round" />`,
        `<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="2.8" fill="#2563eb" />`,
        showLabel
          ? `<text x="${sx.toFixed(2)}" y="${Math.max(padT + 10, sy - 6).toFixed(2)}" text-anchor="middle" font-size="9.8" font-weight="600" fill="#1d4ed8">${pk.mz.toFixed(4)} (${pk.relativeIntensity.toFixed(1)}%)</text>`
          : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const measSticks = hasMeasured
    ? measuredPeaks
        .filter((mp) => mp.mz >= xMin && mp.mz <= xMax)
        .map((mp) => {
          const normPct = maxMeasRaw > 0 ? (mp.intensity / maxMeasRaw) * 100 : 0;
          const sx = mapX(mp.mz) + measOffset;
          const sy = mapY(normPct);
          const color =
            verification && verification.passesJournal5PpmRule ? "#059669" : "#d97706";
          return [
            `<line x1="${sx.toFixed(2)}" y1="${baseY.toFixed(2)}" x2="${sx.toFixed(2)}" y2="${sy.toFixed(2)}" stroke="${color}" stroke-width="3.0" stroke-linecap="round" />`,
            `<circle cx="${sx.toFixed(2)}" cy="${sy.toFixed(2)}" r="2.6" fill="${color}" />`,
          ].join("\n");
        })
        .join("\n")
    : "";

  const adductLabel =
    envelope.adduct ??
    (envelope.charge > 0
      ? `[M]${envelope.charge > 1 ? envelope.charge : ""}+`
      : envelope.charge < 0
        ? `[M]${Math.abs(envelope.charge) > 1 ? Math.abs(envelope.charge) : ""}-`
        : "[M]");

  const headerRight =
    verification && Number.isFinite(verification.monoisotopicPpmError)
      ? `蓝棒: IUPAC 理论簇 / 绿橙棒: 实测 HRMS · Δ = ${verification.monoisotopicPpmError >= 0 ? "+" : ""}${verification.monoisotopicPpmError.toFixed(2)} ppm · Cosine = ${verification.cosineSimilarity.toFixed(4)}`
      : "蓝棒: IUPAC/NIST 理论精细同位素簇 (相对丰度 %)";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="HRMS Isotope Stick Spectrum ${escapeXml(envelope.formula)}">`,
    `  <rect width="${width}" height="${height}" fill="#ffffff" rx="10" />`,
    `  <text x="${padL}" y="22" font-size="12.2" font-weight="700" fill="#0f172a">${escapeXml(envelope.formula)} ${escapeXml(adductLabel)} (离子式 ${escapeXml(envelope.ionFormula)}) · 理论单同位素 m/z = ${envelope.monoisotopicMz.toFixed(5)}</text>`,
    `  <text x="${width - padR}" y="22" text-anchor="end" font-size="10.8" fill="#475569">${escapeXml(headerRight)}</text>`,
    yTicks,
    xTicks,
    `  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" />`,
    `  <line x1="${padL}" y1="${baseY.toFixed(2)}" x2="${padL + plotW}" y2="${baseY.toFixed(2)}" stroke="#64748b" stroke-width="1.1" />`,
    theoSticks,
    measSticks,
    `  <text x="16" y="${(padT + plotH * 0.5).toFixed(1)}" transform="rotate(-90 16 ${(padT + plotH * 0.5).toFixed(1)})" text-anchor="middle" font-size="11" fill="#334155">Relative Intensity (%)</text>`,
    `  <text x="${padL + plotW * 0.5}" y="${height - 7}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#334155">m/z (Da/e)</text>`,
    `</svg>`,
  ].join("\n");
}

export function IsotopeAndDeconvPanel({
  initialX,
  initialY,
  activeSampleName,
  xUnitLabel,
  yUnitLabel,
  defaultCalibrationSlope,
  concentrationUnit = "mM",
  defaultToPreset = false,
  onApplyDeconvolvedPeaks,
  onDismiss,
}: IsotopeAndDeconvPanelProps) {
  const hasExternalSpectrum = Boolean(
    initialX && initialY && Math.min(initialX.length, initialY.length) >= 5,
  );

  const defaultPreset = BUILTIN_PRESETS[0]!;
  const [sourceMode, setSourceMode] = useState<string>(() =>
    hasExternalSpectrum && !defaultToPreset ? "workspace" : defaultPreset.id,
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
    hasExternalSpectrum && !defaultToPreset ? "" : defaultPreset.defaultNoiseWindow,
  );

  // =========================================================================
  // Integrated IUPAC HRMS Isotope Fine-Envelope Simulator & 5.0 ppm Verifier
  // =========================================================================
  const defaultHrmsPreset = HRMS_BUILTIN_PRESETS[0]!;
  const [hrmsPresetId, setHrmsPresetId] = useState<string>(defaultHrmsPreset.id);
  const [hrmsFormula, setHrmsFormula] = useState<string>(defaultHrmsPreset.formula);
  const [hrmsAdductMode, setHrmsAdductMode] = useState<HrmsAdduct | "formula_charge">(
    defaultHrmsPreset.adduct,
  );
  const [hrmsResolutionDa, setHrmsResolutionDa] = useState<number>(0.002);
  const [hrmsTolerancePpm, setHrmsTolerancePpm] = useState<number>(10.0);
  const [hrmsMeasuredText, setHrmsMeasuredText] = useState<string>(
    defaultHrmsPreset.defaultMeasuredText,
  );
  const [selectedHrmsPeakIdx, setSelectedHrmsPeakIdx] = useState<number>(0);

  const handleSelectHrmsPreset = (presetId: string) => {
    setHrmsPresetId(presetId);
    const found = HRMS_BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (found) {
      setHrmsFormula(found.formula);
      setHrmsAdductMode(found.adduct);
      setHrmsMeasuredText(found.defaultMeasuredText);
      setSelectedHrmsPeakIdx(0);
    }
  };

  const parsedMeasuredHrmsPeaks = useMemo(
    () => parseMeasuredHrmsPeaksText(hrmsMeasuredText),
    [hrmsMeasuredText],
  );

  const hrmsEvaluation = useMemo((): {
    readonly envelope: SimulatedIsotopeEnvelope | null;
    readonly verification: HrmsFormulaVerificationResult | null;
    readonly error: string | null;
  } => {
    const trimmedFormula = hrmsFormula.trim();
    if (!trimmedFormula) {
      return { envelope: null, verification: null, error: "请输入有效的分子式（如 C6H4O3、C7H5BrO、C4H6O4Pd）。" };
    }
    try {
      const adductOpt = hrmsAdductMode === "formula_charge" ? undefined : hrmsAdductMode;
      if (parsedMeasuredHrmsPeaks.length > 0) {
        const verification = verifyMeasuredHrmsAgainstFormula({
          formula: trimmedFormula,
          ...(adductOpt !== undefined ? { adduct: adductOpt } : {}),
          resolutionMergeDa: hrmsResolutionDa,
          tolerancePpm: hrmsTolerancePpm,
          measuredPeaks: parsedMeasuredHrmsPeaks,
        });
        return {
          envelope: verification.simulatedEnvelope,
          verification,
          error: null,
        };
      }
      const envelope = simulateIsotopeEnvelope({
        formula: trimmedFormula,
        ...(adductOpt !== undefined ? { adduct: adductOpt } : {}),
        resolutionMergeDa: hrmsResolutionDa,
      });
      return {
        envelope,
        verification: null,
        error: null,
      };
    } catch (err) {
      return {
        envelope: null,
        verification: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    hrmsAdductMode,
    hrmsFormula,
    hrmsResolutionDa,
    hrmsTolerancePpm,
    parsedMeasuredHrmsPeaks,
  ]);

  const hrmsStickSvgExportMarkup = useMemo(() => {
    if (!hrmsEvaluation.envelope) return "";
    return renderHrmsIsotopeStickSvg({
      envelope: hrmsEvaluation.envelope,
      verification: hrmsEvaluation.verification,
      measuredPeaks: parsedMeasuredHrmsPeaks,
    });
  }, [hrmsEvaluation.envelope, hrmsEvaluation.verification, parsedMeasuredHrmsPeaks]);

  const handleDownloadHrmsSvg = () => {
    if (!hrmsStickSvgExportMarkup) return;
    downloadTextBlob(
      "hrms-isotope-envelope.svg",
      hrmsStickSvgExportMarkup,
      "image/svg+xml;charset=utf-8",
    );
  };

  const handleDownloadHrmsCsv = () => {
    if (!hrmsEvaluation.envelope) return;
    const csv = exportHrmsVerificationCsv({
      envelope: hrmsEvaluation.envelope,
      verification: hrmsEvaluation.verification,
    });
    downloadTextBlob("hrms-isotope-verification.csv", csv, "text/csv;charset=utf-8");
  };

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

      {/* Integrated IUPAC HRMS Isotope Fine-Envelope Simulator & 5.0 ppm Journal Compliance Card */}
      <div
        className="spec-card"
        style={{ marginTop: 14 }}
        data-testid="hrms-isotope-envelope-section"
      >
        <div className="spec-card-header">
          <div>
            <h3 className="spec-card-title">
              <Icon name="molecule" size={16} />
              <span>IUPAC 高分辨质谱同位素精细包络模拟与 5 ppm 核验</span>
              {hrmsEvaluation.envelope && (
                <span
                  className="spec-badge spec-badge-blue"
                  data-testid="hrms-monoisotopic-badge"
                >
                  单同位素 m/z = {hrmsEvaluation.envelope.monoisotopicMz.toFixed(5)}
                </span>
              )}
              {hrmsEvaluation.verification &&
              Number.isFinite(hrmsEvaluation.verification.monoisotopicPpmError) ? (
                <>
                  <span
                    className={`spec-badge ${
                      hrmsEvaluation.verification.passesJournal5PpmRule
                        ? "spec-badge-green"
                        : "spec-badge-danger"
                    }`}
                    data-testid="hrms-5ppm-badge"
                  >
                    {hrmsEvaluation.verification.passesJournal5PpmRule
                      ? `✓ ≤ ${HRMS_JOURNAL_5PPM_LIMIT.toFixed(1)} ppm 期刊合规 (${hrmsEvaluation.verification.monoisotopicPpmError >= 0 ? "+" : ""}${hrmsEvaluation.verification.monoisotopicPpmError.toFixed(2)} ppm)`
                      : `✗ 超出 ±${HRMS_JOURNAL_5PPM_LIMIT.toFixed(1)} ppm 阈值 (${hrmsEvaluation.verification.monoisotopicPpmError >= 0 ? "+" : ""}${hrmsEvaluation.verification.monoisotopicPpmError.toFixed(2)} ppm)`}
                  </span>
                  <span
                    className={`spec-badge ${
                      hrmsEvaluation.verification.cosineSimilarity >= 0.9
                        ? "spec-badge-green"
                        : "spec-badge-warn"
                    }`}
                    data-testid="hrms-cosine-badge"
                  >
                    Cosine = {hrmsEvaluation.verification.cosineSimilarity.toFixed(4)}
                  </span>
                </>
              ) : (
                <span className="spec-badge spec-badge-blue" data-testid="hrms-5ppm-badge">
                  理论同位素模拟模式 (±{HRMS_JOURNAL_5PPM_LIMIT.toFixed(1)} ppm 核验就绪)
                </span>
              )}
            </h3>
            <p className="spec-card-subtitle">
              {HRMS_BUILTIN_PRESETS.find((p) => p.id === hrmsPresetId)?.subtitle ??
                "基于 IUPAC CIAAW / NIST AME2020 精确核素质量与天然丰度离散多项式卷积（含电子静止质量修正）"}
            </p>
          </div>

          <div className="spec-btn-row">
            <button
              type="button"
              className="spec-btn"
              data-testid="hrms-toggle-measured-clear"
              onClick={() => {
                if (parsedMeasuredHrmsPeaks.length > 0) {
                  setHrmsMeasuredText("");
                } else {
                  const preset =
                    HRMS_BUILTIN_PRESETS.find((p) => p.id === hrmsPresetId) ??
                    defaultHrmsPreset;
                  setHrmsMeasuredText(
                    preset.formula === hrmsFormula.trim() &&
                      preset.adduct === hrmsAdductMode
                      ? preset.defaultMeasuredText
                      : hrmsAdductMode !== "formula_charge" && hrmsEvaluation.envelope
                        ? formatSyntheticMeasuredHrmsText(
                            hrmsFormula.trim(),
                            hrmsAdductMode,
                            1.35,
                            0.1,
                          )
                        : preset.defaultMeasuredText,
                  );
                }
              }}
            >
              <Icon name="refresh" size={13} />
              <span>
                {parsedMeasuredHrmsPeaks.length > 0
                  ? "清空实测峰 (仅看理论包络)"
                  : "载入示例实测 HRMS 峰"}
              </span>
            </button>
            <button
              type="button"
              className="spec-btn"
              data-testid="hrms-export-svg"
              disabled={!hrmsEvaluation.envelope}
              onClick={handleDownloadHrmsSvg}
            >
              <Icon name="spectrum" size={13} />
              <span>导出同位素谱 SVG</span>
            </button>
            <button
              type="button"
              className="spec-btn spec-btn-soft"
              data-testid="hrms-export-csv"
              disabled={!hrmsEvaluation.envelope}
              onClick={handleDownloadHrmsCsv}
            >
              <Icon name="download" size={13} />
              <span>导出同位素核验 CSV</span>
            </button>
          </div>
        </div>

        {/* HRMS Preset, Formula, Adduct, Resolution & Measured Peaks Controls */}
        <div className="spec-form-grid" style={{ marginBottom: 12 }}>
          <label className="spec-field">
            <span>催化与有机特征同位素标准算例</span>
            <select
              className="spec-select"
              data-testid="hrms-preset-select"
              value={hrmsPresetId}
              onChange={(e) => handleSelectHrmsPreset(e.target.value)}
            >
              {HRMS_BUILTIN_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
              <option value="custom">自定义分子式 / 配合物</option>
            </select>
          </label>

          <label className="spec-field">
            <span>中性分子式 / 配合物式 (支持括号与结晶水)</span>
            <input
              type="text"
              className="spec-input"
              data-testid="hrms-formula-input"
              placeholder="如 C6H4O3, C7H5BrO, C4H6O4Pd, [Ru(C10H8N2)3]2+"
              value={hrmsFormula}
              onChange={(e) => {
                setHrmsFormula(e.target.value);
                setHrmsPresetId("custom");
                setSelectedHrmsPeakIdx(0);
              }}
            />
          </label>

          <label className="spec-field">
            <span>电离加合离子模式 (Adduct)</span>
            <select
              className="spec-select"
              data-testid="hrms-adduct-select"
              value={hrmsAdductMode}
              onChange={(e) => {
                setHrmsAdductMode(e.target.value as HrmsAdduct | "formula_charge");
                setHrmsPresetId("custom");
                setSelectedHrmsPeakIdx(0);
              }}
            >
              {SUPPORTED_HRMS_ADDUCTS.map((adduct) => (
                <option key={adduct} value={adduct}>
                  {adduct}
                </option>
              ))}
              <option value="formula_charge">按分子式内禀电荷 (如 [Ru(bpy)3]2+)</option>
            </select>
          </label>

          <label className="spec-field">
            <span>仪器质心合并阈值 Δm (Da)</span>
            <select
              className="spec-select"
              data-testid="hrms-resolution-select"
              value={String(hrmsResolutionDa)}
              onChange={(e) => setHrmsResolutionDa(Number(e.target.value))}
            >
              <option value="0">0 Da (超高分辨超精细同位素裂分)</option>
              <option value="0.002">0.002 Da (Orbitrap / FT-ICR 标准质心)</option>
              <option value="0.01">0.010 Da (常规 Q-TOF 质心)</option>
              <option value="0.05">0.050 Da (中分辨质谱合并)</option>
            </select>
          </label>

          <label className="spec-field">
            <span>同位素簇匹配容差 (ppm)</span>
            <input
              type="number"
              className="spec-input"
              data-testid="hrms-tolerance-input"
              min={1}
              max={100}
              step={1}
              value={hrmsTolerancePpm}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v > 0) setHrmsTolerancePpm(v);
              }}
            />
          </label>

          <label className="spec-field" style={{ gridColumn: "span 2" }}>
            <span>实测 HRMS 质谱峰 (可选，每行 `m/z, intensity` 或单列 `m/z`)</span>
            <textarea
              className="spec-textarea"
              style={{ minHeight: 62 }}
              data-testid="hrms-measured-peaks-input"
              placeholder={"125.02350, 100.00\n126.02685, 6.56\n(留空则仅展示理论 IUPAC 同位素包络)"}
              value={hrmsMeasuredText}
              onChange={(e) => setHrmsMeasuredText(e.target.value)}
            />
          </label>
        </div>

        {hrmsEvaluation.error && (
          <div className="spec-notice-bar" data-error="true" role="alert" style={{ margin: "0 0 12px" }}>
            <span>分子式或参数解析提示：{hrmsEvaluation.error}</span>
          </div>
        )}

        {hrmsEvaluation.envelope && (
          <>
            {/* HRMS KPI Metrics Grid */}
            <div className="spec-kpi-grid" style={{ marginBottom: 12 }}>
              <div className="spec-kpi-card">
                <div className="spec-kpi-label">
                  理论精确单同位素质量 (Exact Monoisotopic m/z)
                </div>
                <div className="spec-kpi-value" data-testid="hrms-exact-mz-value">
                  {hrmsEvaluation.envelope.monoisotopicMz.toFixed(5)}
                </div>
                <div className="spec-kpi-note">
                  离子式 [{hrmsEvaluation.envelope.ionFormula}]
                  {hrmsEvaluation.envelope.charge > 0
                    ? `${hrmsEvaluation.envelope.charge > 1 ? hrmsEvaluation.envelope.charge : ""}+`
                    : hrmsEvaluation.envelope.charge < 0
                      ? `${Math.abs(hrmsEvaluation.envelope.charge) > 1 ? Math.abs(hrmsEvaluation.envelope.charge) : ""}-`
                      : ""}{" "}
                  · 最强峰 {hrmsEvaluation.envelope.mostAbundantMz.toFixed(5)} · 平均分子量{" "}
                  {hrmsEvaluation.envelope.molecularWeightAverage.toFixed(3)}
                </div>
              </div>

              <div className="spec-kpi-card">
                <div className="spec-kpi-label">实测单同位素质量误差 (ppm Error)</div>
                <div className="spec-kpi-value" data-testid="hrms-ppm-error-value">
                  {hrmsEvaluation.verification &&
                  Number.isFinite(hrmsEvaluation.verification.monoisotopicPpmError)
                    ? `${hrmsEvaluation.verification.monoisotopicPpmError >= 0 ? "+" : ""}${hrmsEvaluation.verification.monoisotopicPpmError.toFixed(2)} ppm`
                    : "— (可选实测峰)"}
                </div>
                <div className="spec-kpi-note">
                  {hrmsEvaluation.verification && hrmsEvaluation.verification.foundMz !== null
                    ? `实测 m/z = ${hrmsEvaluation.verification.foundMz.toFixed(5)} · Δm = ${(
                        (hrmsEvaluation.verification.foundMz -
                          hrmsEvaluation.verification.calcMz) *
                        1000
                      ).toFixed(2)} mDa`
                    : "在上方文本框填入实测 HRMS m/z 自动核算 ppm 偏差"}
                </div>
              </div>

              <div className="spec-kpi-card">
                <div className="spec-kpi-label">ACS / RSC / Nature 5.0 ppm 期刊合规判定</div>
                <div className="spec-kpi-value" data-testid="hrms-journal-rule-value">
                  {hrmsEvaluation.verification
                    ? hrmsEvaluation.verification.passesJournal5PpmRule
                      ? "≤ 5.0 ppm 通过"
                      : "> 5.0 ppm 超差"
                    : "待输入实测 m/z"}
                </div>
                <div className="spec-kpi-note">
                  {hrmsEvaluation.verification
                    ? `判定状态: ${
                        hrmsEvaluation.verification.verdict === "verified"
                          ? "精确质量与同位素簇双重通过"
                          : hrmsEvaluation.verification.verdict === "isotope_pattern_mismatch"
                            ? "质量达标但同位素丰度比异常"
                            : hrmsEvaluation.verification.verdict === "mass_drift_warning"
                              ? "同位素形状吻合但需锁质量校正"
                              : "未通过 ±5.0 ppm 投稿标准"
                      }`
                    : "国际化学核心期刊新化合物表征门槛 |Δm/m| ≤ 5.0 ppm"}
                </div>
              </div>

              <div className="spec-kpi-card">
                <div className="spec-kpi-label">同位素精细包络余弦相似度 (Cosine Similarity)</div>
                <div className="spec-kpi-value" data-testid="hrms-cosine-value">
                  {hrmsEvaluation.verification
                    ? hrmsEvaluation.verification.cosineSimilarity.toFixed(4)
                    : `理论 ${hrmsEvaluation.envelope.peaks.length} 峰`}
                </div>
                <div className="spec-kpi-note">
                  {hrmsEvaluation.verification
                    ? `已匹配 ${hrmsEvaluation.verification.matchedPeakCount} / ${hrmsEvaluation.verification.theoreticalPeakCount} 个理论同位素峰 (容差 ±${hrmsEvaluation.verification.tolerancePpm} ppm)`
                    : `最轻同位素峰 m/z ${hrmsEvaluation.envelope.lightestIsotopologueMz.toFixed(5)}`}
                </div>
              </div>
            </div>

            {hrmsEvaluation.verification && (
              <div
                className="spec-lit-fp-feedback"
                data-error={!hrmsEvaluation.verification.passesJournal5PpmRule}
                data-testid="hrms-diagnostic-summary"
                style={{ marginBottom: 12 }}
              >
                {hrmsEvaluation.verification.diagnosticSummary}
              </div>
            )}

            {/* Interactive SVG Stick-Spectrum Bar Plot + Isotopologue Comparison Table */}
            <div className="spec-two-col">
              <div className="spec-svg-frame" data-testid="hrms-isotope-svg-container">
                <HrmsInteractiveStickPlotSvg
                  envelope={hrmsEvaluation.envelope}
                  verification={hrmsEvaluation.verification}
                  measuredPeaks={parsedMeasuredHrmsPeaks}
                  selectedIdx={selectedHrmsPeakIdx}
                  onSelectIdx={setSelectedHrmsPeakIdx}
                />
              </div>

              <div className="spec-table-wrap">
                <table className="spec-table" data-testid="hrms-peaks-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>理论 m/z</th>
                      <th>理论丰度 %</th>
                      <th>天然概率</th>
                      <th>实测 m/z</th>
                      <th>实测 %</th>
                      <th>误差 (ppm)</th>
                      <th>核验</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(hrmsEvaluation.verification
                      ? hrmsEvaluation.verification.matchedClusterPeaks
                          .map((row, idx) => ({
                            idx,
                            calcMz: row.calcMz,
                            calcRel: row.calcRelativeIntensity,
                            prob: row.probability,
                            foundMz: row.foundMz,
                            foundRel: row.foundNormalizedIntensity,
                            ppmError: row.ppmError,
                            matched: row.matched,
                          }))
                          .filter((row) => row.calcRel >= 0.05 || row.matched)
                      : hrmsEvaluation.envelope.peaks
                          .map((pk, idx) => ({
                            idx,
                            calcMz: pk.mz,
                            calcRel: pk.relativeIntensity,
                            prob: pk.probability,
                            foundMz: null,
                            foundRel: 0,
                            ppmError: null,
                            matched: false,
                          }))
                          .filter((row) => row.calcRel >= 0.05)
                    ).map((row) => {
                      const isMono =
                        Math.abs(row.calcMz - hrmsEvaluation.envelope!.monoisotopicMz) < 0.0025;
                      const absPpm = row.ppmError !== null ? Math.abs(row.ppmError) : null;
                      const badgeCls =
                        absPpm === null
                          ? "spec-badge spec-badge-blue"
                          : absPpm <= HRMS_JOURNAL_5PPM_LIMIT
                            ? "spec-badge spec-badge-green"
                            : "spec-badge spec-badge-warn";
                      return (
                        <tr
                          key={`${row.idx}-${row.calcMz.toFixed(5)}`}
                          data-selected={row.idx === selectedHrmsPeakIdx}
                          style={{ cursor: "pointer" }}
                          onClick={() => setSelectedHrmsPeakIdx(row.idx)}
                        >
                          <td>
                            <strong>#{row.idx + 1}</strong>
                            {isMono && (
                              <span
                                className="spec-badge spec-badge-blue"
                                style={{ marginLeft: 5 }}
                              >
                                M₀
                              </span>
                            )}
                          </td>
                          <td>{row.calcMz.toFixed(5)}</td>
                          <td>
                            <strong>{row.calcRel.toFixed(2)}%</strong>
                          </td>
                          <td>{(row.prob * 100).toFixed(3)}%</td>
                          <td>{row.foundMz !== null ? row.foundMz.toFixed(5) : "—"}</td>
                          <td>{row.matched ? `${row.foundRel.toFixed(2)}%` : "—"}</td>
                          <td>
                            {row.ppmError !== null
                              ? `${row.ppmError >= 0 ? "+" : ""}${row.ppmError.toFixed(2)}`
                              : "—"}
                          </td>
                          <td>
                            <span className={badgeCls}>
                              {absPpm === null
                                ? hrmsEvaluation.verification
                                  ? "未检出"
                                  : "理论峰"
                                : absPpm <= HRMS_JOURNAL_5PPM_LIMIT
                                  ? "≤ 5.0 ppm"
                                  : `>${HRMS_JOURNAL_5PPM_LIMIT.toFixed(0)} ppm`}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function HrmsInteractiveStickPlotSvg({
  envelope,
  verification,
  measuredPeaks,
  selectedIdx,
  onSelectIdx,
}: {
  readonly envelope: SimulatedIsotopeEnvelope;
  readonly verification: HrmsFormulaVerificationResult | null;
  readonly measuredPeaks: readonly MeasuredHrmsPeak[];
  readonly selectedIdx: number;
  readonly onSelectIdx: (idx: number) => void;
}) {
  const width = 840;
  const height = 286;
  const padL = 60;
  const padR = 24;
  const padT = 40;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const indexedTheo = envelope.peaks
    .map((pk, idx) => ({ pk, idx }))
    .filter(({ pk }) => pk.relativeIntensity >= 0.05);
  const displayTheo =
    indexedTheo.length > 0
      ? indexedTheo
      : envelope.peaks.slice(0, 12).map((pk, idx) => ({ pk, idx }));

  if (displayTheo.length === 0) {
    return <svg viewBox={`0 0 ${width} ${height}`} />;
  }

  let minMz = displayTheo[0]!.pk.mz;
  let maxMz = displayTheo[displayTheo.length - 1]!.pk.mz;
  for (const mp of measuredPeaks) {
    if (Math.abs(mp.mz - envelope.monoisotopicMz) <= 25) {
      if (mp.mz < minMz) minMz = mp.mz;
      if (mp.mz > maxMz) maxMz = mp.mz;
    }
  }
  const rawSpan = Math.max(maxMz - minMz, 1.6);
  const padMz = Math.max(0.75, rawSpan * 0.16);
  const xMin = minMz - padMz;
  const xMax = maxMz + padMz;
  const xSpan = Math.max(xMax - xMin, 1e-6);

  const mapX = (mz: number): number => padL + ((mz - xMin) / xSpan) * plotW;
  const mapY = (relPct: number): number =>
    padT + plotH - (Math.max(0, Math.min(108, relPct)) / 108) * plotH;
  const baseY = mapY(0);

  const hasMeasured = measuredPeaks.length > 0;
  const maxMeasRaw = measuredPeaks.reduce((m, p) => (p.intensity > m ? p.intensity : m), 0);
  const theoOffset = hasMeasured ? -2.8 : 0;
  const measOffset = 2.8;

  const activeEntry =
    displayTheo.find((item) => item.idx === selectedIdx) ?? displayTheo[0]!;
  const activeMatch = verification?.matchedClusterPeaks[activeEntry.idx];

  const adductLabel =
    envelope.adduct ??
    (envelope.charge > 0
      ? `[M]${envelope.charge > 1 ? envelope.charge : ""}+`
      : envelope.charge < 0
        ? `[M]${Math.abs(envelope.charge) > 1 ? Math.abs(envelope.charge) : ""}-`
        : "[M]");

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`IUPAC HRMS 同位素棒状质谱对比图 ${envelope.formula} ${adductLabel}`}
    >
      <rect width={width} height={height} fill="#ffffff" rx={10} />
      <text x={padL} y={20} fontSize={12.2} fontWeight={700} fill="#0f172a">
        {envelope.formula} {adductLabel} (离子 [{envelope.ionFormula}]) · 单同位素 m/z ={" "}
        {envelope.monoisotopicMz.toFixed(5)}
      </text>
      <text x={width - padR} y={20} textAnchor="end" fontSize={10.8} fill="#475569">
        {hasMeasured
          ? "蓝棒: IUPAC 理论同位素簇 / 绿·橙棒: 实测 HRMS 质谱峰 (点击谱峰查看精细误差)"
          : "蓝棒: IUPAC 理论精细同位素簇 (点击谱峰查看天然丰度)"}
      </text>

      {/* Active Peak Callout Subtitle */}
      <text x={padL} y={34} fontSize={10.5} fill="#1e40af">
        选中峰 #{activeEntry.idx + 1}: 理论 m/z {activeEntry.pk.mz.toFixed(5)} (
        {activeEntry.pk.relativeIntensity.toFixed(2)}%, 概率{" "}
        {(activeEntry.pk.probability * 100).toFixed(3)}%)
        {activeMatch && activeMatch.foundMz !== null && activeMatch.ppmError !== null
          ? ` · 实测 m/z ${activeMatch.foundMz.toFixed(5)} (${activeMatch.foundNormalizedIntensity.toFixed(2)}%) · Δ = ${activeMatch.ppmError >= 0 ? "+" : ""}${activeMatch.ppmError.toFixed(2)} ppm`
          : ""}
      </text>

      {/* Horizontal Y Gridlines */}
      {[0, 25, 50, 75, 100].map((pct) => {
        const py = mapY(pct);
        return (
          <g key={`y-${pct}`}>
            <line
              x1={padL}
              y1={py}
              x2={padL + plotW}
              y2={py}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text
              x={padL - 8}
              y={py + 3.5}
              textAnchor="end"
              fontSize={10.5}
              fill="#475569"
            >
              {pct}%
            </text>
          </g>
        );
      })}

      {/* X Ticks */}
      {Array.from({ length: 6 }, (_, i) => {
        const frac = i / 5;
        const mzVal = xMin + frac * xSpan;
        const px = padL + frac * plotW;
        return (
          <g key={`x-${i}`}>
            <line
              x1={px}
              y1={padT}
              x2={px}
              y2={baseY}
              stroke="#f1f5f9"
              strokeDasharray="3 3"
            />
            <line x1={px} y1={baseY} x2={px} y2={baseY + 4} stroke="#64748b" />
            <text
              x={px}
              y={baseY + 17}
              textAnchor="middle"
              fontSize={10.5}
              fill="#475569"
            >
              {mzVal.toFixed(2)}
            </text>
          </g>
        );
      })}

      <rect x={padL} y={padT} width={plotW} height={plotH} fill="none" stroke="#cbd5e1" />
      <line
        x1={padL}
        y1={baseY}
        x2={padL + plotW}
        y2={baseY}
        stroke="#64748b"
        strokeWidth={1.1}
      />

      {/* Selected Isotopologue Highlight Band */}
      <rect
        x={mapX(activeEntry.pk.mz) - 9}
        y={padT + 1}
        width={18}
        height={plotH - 2}
        fill="#2563eb"
        fillOpacity={0.09}
        rx={4}
      />

      {/* Theoretical IUPAC Isotope Stick Bars */}
      {displayTheo.map(({ pk, idx }) => {
        const sx = mapX(pk.mz) + theoOffset;
        const sy = mapY(pk.relativeIntensity);
        const isSelected = idx === activeEntry.idx;
        const showLabel =
          isSelected ||
          pk.relativeIntensity >= 5.0 ||
          Math.abs(pk.mz - envelope.monoisotopicMz) < 0.002;
        return (
          <g
            key={`theo-${idx}`}
            style={{ cursor: "pointer" }}
            onClick={() => onSelectIdx(idx)}
            onMouseEnter={() => onSelectIdx(idx)}
          >
            <line
              x1={sx}
              y1={baseY}
              x2={sx}
              y2={padT}
              stroke="transparent"
              strokeWidth={14}
            />
            <line
              x1={sx}
              y1={baseY}
              x2={sx}
              y2={sy}
              stroke={isSelected ? "#1d4ed8" : "#2563eb"}
              strokeWidth={isSelected ? 4.2 : 3.2}
              strokeLinecap="round"
            />
            <circle
              cx={sx}
              cy={sy}
              r={isSelected ? 3.8 : 2.9}
              fill={isSelected ? "#1d4ed8" : "#2563eb"}
            />
            {showLabel && (
              <text
                x={sx}
                y={Math.max(padT + 11, sy - 7)}
                textAnchor="middle"
                fontSize={9.8}
                fontWeight={isSelected ? 700 : 600}
                fill="#1d4ed8"
              >
                {pk.mz.toFixed(4)}
              </text>
            )}
          </g>
        );
      })}

      {/* Optional Measured HRMS Stick Bars */}
      {hasMeasured &&
        measuredPeaks
          .filter((mp) => mp.mz >= xMin && mp.mz <= xMax)
          .map((mp, mIdx) => {
            const normPct = maxMeasRaw > 0 ? (mp.intensity / maxMeasRaw) * 100 : 0;
            const sx = mapX(mp.mz) + measOffset;
            const sy = mapY(normPct);
            const matchedRow = verification?.matchedClusterPeaks.find(
              (row) => row.foundMz !== null && Math.abs(row.foundMz - mp.mz) < 0.005,
            );
            const stickColor =
              matchedRow && matchedRow.ppmError !== null
                ? Math.abs(matchedRow.ppmError) <= HRMS_JOURNAL_5PPM_LIMIT
                  ? "#059669"
                  : "#d97706"
                : "#dc2626";
            return (
              <g key={`meas-${mIdx}-${mp.mz.toFixed(5)}`}>
                <line
                  x1={sx}
                  y1={baseY}
                  x2={sx}
                  y2={sy}
                  stroke={stickColor}
                  strokeWidth={3.0}
                  strokeLinecap="round"
                />
                <circle cx={sx} cy={sy} r={2.7} fill={stickColor} />
              </g>
            );
          })}

      <text
        x={16}
        y={padT + plotH * 0.5}
        transform={`rotate(-90 16 ${(padT + plotH * 0.5).toFixed(1)})`}
        textAnchor="middle"
        fontSize={11}
        fill="#334155"
      >
        Relative Intensity (%)
      </text>
      <text
        x={padL + plotW * 0.5}
        y={height - 7}
        textAnchor="middle"
        fontSize={11.5}
        fontWeight={600}
        fill="#334155"
      >
        m/z (Da/e)
      </text>
    </svg>
  );
}
