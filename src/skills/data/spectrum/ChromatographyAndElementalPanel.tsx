import { useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import {
  analyzeChromatogramSuitability,
  computeRequiredPlatesForResolution,
  convertFlowRateMlMinToLinearVelocityMmPerSec,
  convertLinearVelocityMmPerSecToFlowRateMlMin,
  evaluateVanDeemter,
  fitVanDeemter,
  type ChromatogramSystemSuitabilityReport,
  type ChromatographicPeakInput,
  type VanDeemterFitResult,
  type VanDeemterPoint,
} from "../../../shared/scientific-engines/spectroscopy/hplcResolutionVanDeemter";
import {
  analyzeChiralPeakAreas,
  computeKaganSelectivity,
  computeSpecificRotation,
  predictKaganKineticResolution,
  solveKaganConversionForTargetProductEe,
  solveKaganConversionForTargetSubstrateEe,
  type ChiralPeakAnalysisResult,
  type KaganForwardPredictionResult,
  type KaganSelectivityResult,
  type SpecificRotationResult,
} from "../../../shared/scientific-engines/spectroscopy/chiralKaganKineticResolution";
import {
  runCatalystIcpMassBalance,
  type CatalystIcpMassBalanceResult,
  type FiltrateAnalyteLeachingInput,
  type IcpAnalyteMeasurementInput,
  type IcpConcentrationUnit,
} from "../../../shared/scientific-engines/spectroscopy/icpDigestionMetalLoading";
import {
  ACS_CHNS_TOLERANCE_PERCENT,
  auditChnsAndFindSolvates,
  type CanonicalSolventId,
  type ChnsSolvateAuditReport,
  type MeasuredChns,
} from "../../../shared/scientific-engines/spectroscopy/chnsCombustionSolvateFinder";
import {
  analyzeTgaDtgCurve,
  fitKissingerActivationEnergy,
  fromKelvin,
  screenCoatsRedfernMechanisms,
  simulateNonIsothermalTgaCurve,
  solveKissingerPeakTemperatureK,
  type CoatsRedfernFitResult,
  type KissingerDataPointInput,
  type KissingerFitResult,
  type TemperatureUnit,
  type TgaDataPoint,
  type TgaDtgAnalysisResult,
  type TgaSmoothingMethod,
} from "../../../shared/scientific-engines/spectroscopy/tgaDtgKissingerPyrolysis";

export type ChromatographyElementalSubTab =
  | "hplc-van-deemter"
  | "chiral-kagan"
  | "icp-leaching"
  | "chns-solvate"
  | "tga-kissinger";

export interface ChromatographyAndElementalPanelProps {
  /** Initial active sub-tab (default: "hplc-van-deemter"). */
  readonly initialTab?: ChromatographyElementalSubTab;
  /** Whether the collapsible Liquid Glass workbench starts expanded (default: true). */
  readonly defaultExpanded?: boolean;
  /** Optional active sample label passed from SpectrumUnifiedWorkspace. */
  readonly activeSampleName?: string;
  /** Optional dismiss handler when mounted as a removable workbench card. */
  readonly onDismiss?: () => void;
}

const SUB_TABS: readonly {
  readonly id: ChromatographyElementalSubTab;
  readonly shortLabel: string;
  readonly title: string;
}[] = [
  {
    id: "hplc-van-deemter",
    shortLabel: "1 · 色谱适用性与 Van Deemter",
    title: "USP/EP Chromatographic Suitability (Rs, N, Tailing) & Van Deemter Optimal Velocity",
  },
  {
    id: "chiral-kagan",
    shortLabel: "2 · 手性拆分 Kagan s / ΔΔG‡",
    title: "Chiral Kinetic Resolution Kagan s-Factor, % ee, Polarimetry & ΔΔG‡",
  },
  {
    id: "icp-leaching",
    shortLabel: "3 · 催化剂 ICP 负载与溶出",
    title: "Catalyst Digestion ICP-OES/MS wt% Metal Loading & Filtrate Leaching Mass Balance",
  },
  {
    id: "chns-solvate",
    shortLabel: "4 · CHNS ±0.40% 审计与溶剂化物",
    title: "CHNS ±0.40% Elemental Microanalysis Audit & Residual Solvate Stoichiometry Finder",
  },
  {
    id: "tga-kissinger",
    shortLabel: "5 · TGA/DTG 分阶与 Kissinger Ea",
    title: "TGA/DTG Multi-Stage Pyrolysis Segmentation & Kissinger / Coats-Redfern Activation Energy",
  },
];

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

// ============================================================================
// 1. HPLC / GC Suitability & Van Deemter Presets, Parsers & SVG Renderer
// ============================================================================

interface HplcPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly deadTime: number;
  readonly columnLengthMm: number;
  readonly particleDiameterUm: number;
  readonly columnIdMm: number;
  readonly totalPorosity: number;
  readonly preferredMethod: "usp-tangent" | "ep-half-height";
  readonly targetResolution: number;
  readonly clampEddy: boolean;
  readonly operatingFlowMlMin: number;
  readonly peaksCsv: string;
  readonly vanDeemterCsv: string;
}

const HPLC_PRESETS: readonly HplcPreset[] = [
  {
    id: "uhplc-hmf-furans",
    label: "UHPLC C18 (100×2.1 mm, 1.7 μm) · HMF 氧化呋喃体系",
    subtitle: "FDCA / HMFCA / HMF / DFF 四组分系统适用性与超高效液相最优线速度寻优",
    deadTime: 0.42,
    columnLengthMm: 100,
    particleDiameterUm: 1.7,
    columnIdMm: 2.1,
    totalPorosity: 0.68,
    preferredMethod: "usp-tangent",
    targetResolution: 2.0,
    clampEddy: false,
    operatingFlowMlMin: 0.36,
    peaksCsv: [
      "# Name, tR(min), wb(min), w0.5(min), w0.05(min), f0.05(min)",
      "FDCA, 1.24, 0.068, 0.040, 0.084, 0.038",
      "HMFCA, 1.86, 0.084, 0.049, 0.105, 0.046",
      "HMF, 2.58, 0.102, 0.060, 0.128, 0.055",
      "DFF, 3.35, 0.122, 0.072, 0.156, 0.064",
    ].join("\n"),
    vanDeemterCsv: [
      "# u (mm/s), H (um)",
      "0.60, 6.37",
      "1.20, 4.29",
      "2.00, 3.69",
      "2.60, 3.62",
      "4.00, 3.83",
      "6.00, 4.44",
      "8.00, 5.16",
    ].join("\n"),
  },
  {
    id: "hplc-api-impurities",
    label: "USP <621> HPLC C18 (150×4.6 mm, 5.0 μm) · 原料药与临界异构体",
    subtitle: "临界峰对 Rs = 1.80 (< 2.0) 需通过 Purnell 方程反演所需理论塔板数 N_req",
    deadTime: 1.15,
    columnLengthMm: 150,
    particleDiameterUm: 5.0,
    columnIdMm: 4.6,
    totalPorosity: 0.66,
    preferredMethod: "usp-tangent",
    targetResolution: 2.0,
    clampEddy: false,
    operatingFlowMlMin: 1.0,
    peaksCsv: [
      "# Name, tR(min), wb(min), w0.5(min), w0.05(min), f0.05(min)",
      "Impurity-A, 3.80, 0.240, 0.141, 0.310, 0.130",
      "Main-API, 4.26, 0.270, 0.159, 0.390, 0.115",
      "ortho-Isomer, 5.45, 0.310, 0.182, 0.410, 0.175",
    ].join("\n"),
    vanDeemterCsv: [
      "# u (mm/s), H (um)",
      "0.50, 12.95",
      "0.90, 10.51",
      "1.40, 10.03",
      "2.20, 10.62",
      "3.50, 12.48",
      "5.00, 15.02",
    ].join("\n"),
  },
  {
    id: "gc-capillary-aromatics",
    label: "毛细管 GC-FID (30 m × 0.25 mm) · 芳烃加氢环己烷/苯/甲苯 (EP 半峰宽法)",
    subtitle: "开管毛细管柱 Golay 极限 (ε = 1.0, 非负涡流扩散项 A ≥ 0 约束拟合)",
    deadTime: 1.45,
    columnLengthMm: 30000,
    particleDiameterUm: 250,
    columnIdMm: 0.25,
    totalPorosity: 1.0,
    preferredMethod: "ep-half-height",
    targetResolution: 1.5,
    clampEddy: true,
    operatingFlowMlMin: 1.2,
    peaksCsv: [
      "# Name, tR(min), wb(min), w0.5(min), w0.05(min), f0.05(min)",
      "Cyclohexane, 3.12, 0.042, 0.025, 0.052, 0.025",
      "Benzene, 3.48, 0.046, 0.027, 0.056, 0.027",
      "Toluene, 5.24, 0.064, 0.038, 0.078, 0.037",
    ].join("\n"),
    vanDeemterCsv: [
      "# u (mm/s), H (um)",
      "50, 195.0",
      "90, 140.5",
      "140, 132.3",
      "220, 144.9",
      "320, 177.1",
      "450, 227.5",
    ].join("\n"),
  },
];

export function parseChromatographicPeaksCsv(raw: string): ChromatographicPeakInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const peaks: ChromatographicPeakInput[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cols = lines[i]!.split(/[,\t;]+/).map((c) => c.trim());
    if (cols.length < 3) continue;
    const firstAsNum = Number(cols[0]);
    const hasName = Number.isNaN(firstAsNum);
    const name = hasName ? cols[0]! : `Peak-${i + 1}`;
    const offset = hasName ? 1 : 0;
    const tR = Number(cols[offset]);
    const wb = cols[offset + 1] !== undefined && cols[offset + 1] !== "" ? Number(cols[offset + 1]) : undefined;
    const wHalf = cols[offset + 2] !== undefined && cols[offset + 2] !== "" ? Number(cols[offset + 2]) : undefined;
    const w05 = cols[offset + 3] !== undefined && cols[offset + 3] !== "" ? Number(cols[offset + 3]) : undefined;
    const f05 = cols[offset + 4] !== undefined && cols[offset + 4] !== "" ? Number(cols[offset + 4]) : undefined;
    if (!Number.isFinite(tR) || tR <= 0) continue;
    peaks.push({
      name,
      retentionTime: tR,
      ...(wb !== undefined && Number.isFinite(wb) && wb > 0 ? { widthAtBaseline: wb } : {}),
      ...(wHalf !== undefined && Number.isFinite(wHalf) && wHalf > 0 ? { widthAtHalfHeight: wHalf } : {}),
      ...(w05 !== undefined && Number.isFinite(w05) && w05 > 0 ? { widthAt5PercentHeight: w05 } : {}),
      ...(f05 !== undefined && Number.isFinite(f05) && f05 > 0 ? { frontHalfWidthAt5Percent: f05 } : {}),
    });
  }
  return peaks;
}

export function parseVanDeemterCsv(raw: string): VanDeemterPoint[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const pts: VanDeemterPoint[] = [];
  for (const line of lines) {
    const cols = line.split(/[,\t;\s]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) continue;
    const u = Number(cols[0]);
    const h = Number(cols[1]);
    if (Number.isFinite(u) && u > 0 && Number.isFinite(h) && h > 0) {
      pts.push({ linearVelocity: u, plateHeight: h });
    }
  }
  return pts;
}

export function buildVanDeemterSvg(
  points: readonly VanDeemterPoint[],
  fit: VanDeemterFitResult,
  operatingVelocityMmPerSec?: number,
): string {
  const width = 620;
  const height = 270;
  const padL = 56;
  const padR = 24;
  const padT = 24;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const uVals = points.map((p) => p.linearVelocity);
  const minU = Math.max(1e-3, Math.min(...uVals, fit.uOpt) * 0.72);
  const maxU = Math.max(...uVals, fit.uOpt, operatingVelocityMmPerSec ?? 0) * 1.12;

  const curveCount = 90;
  const curvePts: { u: number; h: number; hEddy: number; hDiff: number; hMass: number }[] = [];
  for (let i = 0; i <= curveCount; i += 1) {
    const u = minU + ((maxU - minU) * i) / curveCount;
    const h = evaluateVanDeemter(u, fit);
    curvePts.push({
      u,
      h,
      hEddy: Math.max(0, fit.A),
      hDiff: fit.B / u,
      hMass: fit.C * u,
    });
  }

  const maxH = Math.max(...points.map((p) => p.plateHeight), ...curvePts.map((c) => c.h)) * 1.12;
  const minH = 0;

  const xOf = (u: number): number => padL + ((u - minU) / Math.max(1e-9, maxU - minU)) * plotW;
  const yOf = (h: number): number => padT + plotH - ((h - minH) / Math.max(1e-9, maxH - minH)) * plotH;

  const totalPath = curvePts
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${xOf(c.u).toFixed(1)},${yOf(c.h).toFixed(1)}`)
    .join(" ");
  const massPath = curvePts
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${xOf(c.u).toFixed(1)},${yOf(fit.A + c.hMass).toFixed(1)}`)
    .join(" ");
  const diffPath = curvePts
    .filter((c) => fit.A + c.hDiff <= maxH)
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${xOf(c.u).toFixed(1)},${yOf(fit.A + c.hDiff).toFixed(1)}`)
    .join(" ");

  const optX = xOf(fit.uOpt);
  const optY = yOf(fit.hMin);

  const circles = points
    .map(
      (pt) =>
        `<circle cx="${xOf(pt.linearVelocity).toFixed(1)}" cy="${yOf(pt.plateHeight).toFixed(1)}" r="4.2" fill="#ffffff" stroke="#1d4ed8" stroke-width="2" />`,
    )
    .join("");

  const opMarker =
    operatingVelocityMmPerSec !== undefined &&
    operatingVelocityMmPerSec >= minU &&
    operatingVelocityMmPerSec <= maxU
      ? (() => {
          const hOp = evaluateVanDeemter(operatingVelocityMmPerSec, fit);
          const ox = xOf(operatingVelocityMmPerSec);
          const oy = yOf(Math.min(maxH, hOp));
          return `<line x1="${ox.toFixed(1)}" y1="${padT}" x2="${ox.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#d97706" stroke-dasharray="3 3" stroke-width="1.3" /><circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="4.2" fill="#f59e0b" stroke="#ffffff" stroke-width="1.4" />`;
        })()
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <line x1="${padL}" y1="${yOf(Math.max(0, fit.A)).toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${yOf(Math.max(0, fit.A)).toFixed(1)}" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1.2" />
  ${diffPath ? `<path d="${diffPath}" fill="none" stroke="#0891b2" stroke-dasharray="3 3" stroke-width="1.3" opacity="0.7" />` : ""}
  <path d="${massPath}" fill="none" stroke="#7c3aed" stroke-dasharray="4 3" stroke-width="1.3" opacity="0.7" />
  <path d="${totalPath}" fill="none" stroke="#2563eb" stroke-width="2.4" />
  <line x1="${optX.toFixed(1)}" y1="${optY.toFixed(1)}" x2="${optX.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#059669" stroke-dasharray="4 2" stroke-width="1.5" />
  ${opMarker}
  ${circles}
  <circle cx="${optX.toFixed(1)}" cy="${optY.toFixed(1)}" r="5.2" fill="#059669" stroke="#ffffff" stroke-width="1.6" />
  <text x="${Math.min(padL + plotW - 155, optX + 8).toFixed(1)}" y="${Math.max(padT + 16, optY - 8).toFixed(1)}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#047857">u_opt=${fit.uOpt.toFixed(2)} mm/s, H_min=${fit.hMin.toFixed(2)} μm</text>
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${(height - 10).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" fill="#334155">流动相线速度 u (mm/s)</text>
  <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})" font-family="system-ui, sans-serif" font-size="11.5" fill="#334155">理论塔板高度 H (μm)</text>
  <text x="${(padL + 6).toFixed(1)}" y="${(padT + 14).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">H(u) = ${fit.A.toFixed(2)} + ${fit.B.toFixed(2)}/u + ${fit.C.toFixed(3)}·u  (R² = ${fit.rSquared.toFixed(4)})</text>
  <text x="${padL.toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">${minU.toFixed(1)}</text>
  <text x="${(padL + plotW).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">${maxU.toFixed(1)}</text>
  <text x="${(padL - 6).toFixed(1)}" y="${(padT + 10).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">${maxH.toFixed(1)}</text>
  <text x="${(padL - 6).toFixed(1)}" y="${(padT + plotH).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">0</text>
</svg>`;
}

// ============================================================================
// 2. Chiral Kinetic Resolution (Kagan s-Factor & Polarimetry) Presets & SVG
// ============================================================================

interface ChiralKaganPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly conversionPct: string;
  readonly eeSubstratePct: string;
  readonly eeProductPct: string;
  readonly temperatureC: number;
  readonly targetSubstrateEePct: number;
  readonly chiralPeaksCsv: string;
  readonly observedRotationDeg: number;
  readonly pathLengthDm: number;
  readonly concentrationGPer100Ml: number;
  readonly solvent: string;
  readonly referencePureRotation: number;
}

const CHIRAL_PRESETS: readonly ChiralKaganPreset[] = [
  {
    id: "jacobsen-hkr-epoxide",
    label: "Jacobsen Co(salen) 末端环氧化物水解动力学拆分 (HKR, 25 °C)",
    subtitle: "超定三参数质量守恒审计 (c + ee_S + ee_P) 与旋光 Horeau 非线性效应核查",
    conversionPct: "51.2",
    eeSubstratePct: "98.4",
    eeProductPct: "93.8",
    temperatureC: 25,
    targetSubstrateEePct: 99.0,
    chiralPeaksCsv: "R-Epoxide, 99200\nS-Epoxide, 800",
    observedRotationDeg: 1.42,
    pathLengthDm: 1.0,
    concentrationGPer100Ml: 1.65,
    solvent: "CHCl3",
    referencePureRotation: 87.5,
  },
  {
    id: "noyori-dual-ee",
    label: "Noyori Ru-TsDPEN 仲醇氧化拆分 (双 ee 免内标转化率模式, 20 °C)",
    subtitle: "无需 GC/NMR 内标转化率，直接由 c_Kagan = ee_S / (ee_S + ee_P) 解算精确 s 因子",
    conversionPct: "",
    eeSubstratePct: "95.6",
    eeProductPct: "88.2",
    temperatureC: 20,
    targetSubstrateEePct: 99.0,
    chiralPeaksCsv: "S-Alcohol, 97800\nR-Alcohol, 2200",
    observedRotationDeg: -2.18,
    pathLengthDm: 1.0,
    concentrationGPer100Ml: 2.0,
    solvent: "MeOH",
    referencePureRotation: -114.0,
  },
  {
    id: "fu-dmap-acylation",
    label: "Fu 平面手性 DMAP 芳基烷基仲醇低温酰化拆分 (-40 °C)",
    subtitle: "低温转化率 + 回收底物 ee_S 模式与 ΔΔG‡ 过渡态自由能差标定",
    conversionPct: "48.0",
    eeSubstratePct: "85.2",
    eeProductPct: "",
    temperatureC: -40,
    targetSubstrateEePct: 98.0,
    chiralPeaksCsv: "R-Substrate, 92600\nS-Substrate, 7400",
    observedRotationDeg: 0.94,
    pathLengthDm: 1.0,
    concentrationGPer100Ml: 1.2,
    solvent: "THF",
    referencePureRotation: 91.8,
  },
];

export function parseChiralPeakCsv(raw: string): {
  readonly labels: [string, string];
  readonly areas: [number, number];
} | null {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const parsed: { label: string; area: number }[] = [];
  for (let i = 0; i < lines.length && parsed.length < 2; i += 1) {
    const cols = lines[i]!.split(/[,\t;]+/).map((c) => c.trim());
    if (cols.length >= 2 && Number.isFinite(Number(cols[1])) && Number(cols[1]) >= 0) {
      parsed.push({ label: cols[0] || `Peak-${i + 1}`, area: Number(cols[1]) });
    } else if (cols.length === 1 && Number.isFinite(Number(cols[0])) && Number(cols[0]) >= 0) {
      parsed.push({ label: i === 0 ? "R" : "S", area: Number(cols[0]) });
    }
  }
  if (parsed.length < 2 || parsed[0]!.area + parsed[1]!.area <= 0) return null;
  return {
    labels: [parsed[0]!.label, parsed[1]!.label],
    areas: [parsed[0]!.area, parsed[1]!.area],
  };
}

export function buildKaganProfileSvg(
  kagan: KaganSelectivityResult,
  targetQuench: KaganForwardPredictionResult | null,
): string {
  const width = 620;
  const height = 260;
  const padL = 52;
  const padR = 24;
  const padT = 24;
  const padB = 40;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const gridCount = 80;
  const subPts: string[] = [];
  const prodPts: string[] = [];
  for (let i = 1; i < gridCount; i += 1) {
    const c = i / gridCount;
    const pred = predictKaganKineticResolution(kagan.sFactor, c);
    const x = padL + c * plotW;
    const yS = padT + plotH - (pred.eeSubstratePercent / 100) * plotH;
    const yP = padT + plotH - (pred.eeProductPercent / 100) * plotH;
    subPts.push(`${subPts.length === 0 ? "M" : "L"}${x.toFixed(1)},${yS.toFixed(1)}`);
    prodPts.push(`${prodPts.length === 0 ? "M" : "L"}${x.toFixed(1)},${yP.toFixed(1)}`);
  }

  const curX = padL + kagan.conversion * plotW;
  const curYS = padT + plotH - (kagan.eeSubstratePercent / 100) * plotH;
  const curYP = padT + plotH - (kagan.eeProductPercent / 100) * plotH;

  const quenchLine = targetQuench
    ? (() => {
        const qx = padL + targetQuench.conversion * plotW;
        const qy = padT + plotH - (targetQuench.eeSubstratePercent / 100) * plotH;
        return `<line x1="${qx.toFixed(1)}" y1="${padT}" x2="${qx.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#7c3aed" stroke-dasharray="4 2" stroke-width="1.4" /><circle cx="${qx.toFixed(1)}" cy="${qy.toFixed(1)}" r="4.5" fill="#7c3aed" stroke="#ffffff" stroke-width="1.5" />`;
      })()
    : "";

  const sDisplay = Number.isFinite(kagan.sFactor) ? kagan.sFactor.toFixed(1) : "∞";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <line x1="${(padL + 0.5 * plotW).toFixed(1)}" y1="${padT}" x2="${(padL + 0.5 * plotW).toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="1" />
  <path d="${subPts.join(" ")}" fill="none" stroke="#2563eb" stroke-width="2.4" />
  <path d="${prodPts.join(" ")}" fill="none" stroke="#059669" stroke-width="2.2" stroke-dasharray="5 3" />
  ${quenchLine}
  <circle cx="${curX.toFixed(1)}" cy="${curYS.toFixed(1)}" r="5" fill="#2563eb" stroke="#ffffff" stroke-width="1.6" />
  <circle cx="${curX.toFixed(1)}" cy="${curYP.toFixed(1)}" r="5" fill="#059669" stroke="#ffffff" stroke-width="1.6" />
  <text x="${(padL + 8).toFixed(1)}" y="${(padT + 15).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#1e3a8a">Kagan s = ${sDisplay} · 实线: 回收底物 ee_S(c) · 虚线: 产物 ee_P(c)</text>
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${(height - 9).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" fill="#334155">反应转化率 Conversion c (%)</text>
  <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})" font-family="system-ui, sans-serif" font-size="11.5" fill="#334155">对映体过量 % ee</text>
  <text x="${padL}" y="${(padT + plotH + 15).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">0%</text>
  <text x="${(padL + 0.5 * plotW).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">50%</text>
  <text x="${(padL + plotW).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">100%</text>
  <text x="${(padL - 6).toFixed(1)}" y="${(padT + 10).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">100</text>
  <text x="${(padL - 6).toFixed(1)}" y="${(padT + plotH).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">0</text>
</svg>`;
}

// ============================================================================
// 3. Catalyst ICP-OES/MS Metal Loading & Filtrate Leaching Presets & SVG
// ============================================================================

interface IcpPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly digestedMassMg: number;
  readonly flaskVolumeMl: number;
  readonly moistureLossPct: number;
  readonly digestionDf: number;
  readonly reactorCatalystMg: number;
  readonly filtrateVolumeMl: number;
  readonly filtrateDf: number;
  readonly isolatedProductMg: number;
  readonly recoveredSpentDryMg: string;
  readonly freshAnalytesCsv: string;
  readonly filtrateAnalytesCsv: string;
}

const ICP_PRESETS: readonly IcpPreset[] = [
  {
    id: "ptco-carbon-orr",
    label: "Pt₃Co/C 双金属氧还原电催化剂 · 王水消解与酸性脱合金滤液质量衡算",
    subtitle: "干基 wt%、Pt:Co = 3:1 原子化学计量比、过渡金属选择性溶出与三向质量闭合审计",
    digestedMassMg: 20.0,
    flaskVolumeMl: 50,
    moistureLossPct: 2.0,
    digestionDf: 5,
    reactorCatalystMg: 40.0,
    filtrateVolumeMl: 25.0,
    filtrateDf: 2,
    isolatedProductMg: 250.0,
    recoveredSpentDryMg: "38.5",
    freshAnalytesCsv: [
      "# Element, Readings(; separated), Unit, Blank, AnalyteDF, NominalWt%",
      "Pt, 11.80;11.76;11.84, ppm, 0.02, 1, 15.0",
      "Co, 1.19;1.20;1.18, ppm, 0.01, 1, 1.55",
    ].join("\n"),
    filtrateAnalytesCsv: [
      "# Element, FiltrateReading, Unit, Blank, AnalyteDF, SpentWt%(optional)",
      "Pt, 24.0, ppb, 0.5, 1, 15.15",
      "Co, 780.0, ppb, 2.0, 1, 1.42",
    ].join("\n"),
  },
  {
    id: "pd-ceo2-suzuki",
    label: "Pd/CeO₂ 单原子/纳米偶联催化剂 · 热过滤 API 粗品残余钯 ppm 审计",
    subtitle: "微波混酸消解重复测定 %RSD 与医药中间体残留重金属 ppm (ICH Q3D) 评估",
    digestedMassMg: 25.0,
    flaskVolumeMl: 25.0,
    moistureLossPct: 1.2,
    digestionDf: 2,
    reactorCatalystMg: 50.0,
    filtrateVolumeMl: 40.0,
    filtrateDf: 1,
    isolatedProductMg: 500.0,
    recoveredSpentDryMg: "48.8",
    freshAnalytesCsv: [
      "# Element, Readings(; separated), Unit, Blank, AnalyteDF, NominalWt%",
      "Pd, 4.95;5.01;4.92, ppm, 0.01, 1, 1.00",
    ].join("\n"),
    filtrateAnalytesCsv: [
      "# Element, FiltrateReading, Unit, Blank, AnalyteDF, SpentWt%(optional)",
      "Pd, 92.0, ppb, 1.5, 1, 0.99",
    ].join("\n"),
  },
  {
    id: "runi-al2o3-reforming",
    label: "Ru-Ni/Al₂O₃ 双金属重整催化剂 · 高温水相溶出失活诊断",
    subtitle: "高 Ni 溶出导致载体残余合金富 Ru 重构及固液相质量守恒校核",
    digestedMassMg: 30.0,
    flaskVolumeMl: 50.0,
    moistureLossPct: 3.5,
    digestionDf: 4,
    reactorCatalystMg: 60.0,
    filtrateVolumeMl: 50.0,
    filtrateDf: 5,
    isolatedProductMg: 400.0,
    recoveredSpentDryMg: "55.0",
    freshAnalytesCsv: [
      "# Element, Readings(; separated), Unit, Blank, AnalyteDF, NominalWt%",
      "Ru, 2.95;2.92;2.98, ppm, 0.01, 1, 2.0",
      "Ni, 8.75;8.82;8.68, ppm, 0.03, 1, 6.0",
    ].join("\n"),
    filtrateAnalytesCsv: [
      "# Element, FiltrateReading, Unit, Blank, AnalyteDF, SpentWt%(optional)",
      "Ru, 18.0, ppb, 0.5, 1, 2.08",
      "Ni, 1.45, ppm, 0.01, 1, 5.15",
    ].join("\n"),
  },
];

const VALID_ICP_UNITS = new Set<IcpConcentrationUnit>([
  "ppm",
  "mg/L",
  "ug/mL",
  "ppb",
  "ug/L",
  "ng/mL",
  "ppt",
  "ng/L",
  "pg/mL",
]);

function normalizeIcpUnit(raw: string | undefined, fallback: IcpConcentrationUnit): IcpConcentrationUnit {
  const trimmed = (raw ?? "").trim() as IcpConcentrationUnit;
  return VALID_ICP_UNITS.has(trimmed) ? trimmed : fallback;
}

export function parseFreshIcpAnalytesCsv(raw: string): IcpAnalyteMeasurementInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const out: IcpAnalyteMeasurementInput[] = [];
  for (const line of lines) {
    const cols = line.split(/[,\t]+/).map((c) => c.trim());
    if (cols.length < 2 || !cols[0]) continue;
    const reps = cols[1]!
      .split(/[;/\s]+/)
      .map((v) => Number(v.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0);
    if (reps.length === 0) continue;
    const unit = normalizeIcpUnit(cols[2], "ppm");
    const blank = cols[3] !== undefined && cols[3] !== "" ? Number(cols[3]) : 0;
    const df = cols[4] !== undefined && cols[4] !== "" ? Number(cols[4]) : 1;
    const nominal = cols[5] !== undefined && cols[5] !== "" ? Number(cols[5]) : undefined;
    out.push({
      element: cols[0],
      ...(reps.length > 1 ? { replicateReadings: reps } : { measuredReading: reps[0] }),
      unit,
      blankReading: Number.isFinite(blank) && blank >= 0 ? blank : 0,
      dilutionFactor: Number.isFinite(df) && df >= 1 ? df : 1,
      ...(nominal !== undefined && Number.isFinite(nominal) && nominal > 0
        ? { nominalWtPercent: nominal }
        : {}),
    });
  }
  return out;
}

export function parseFiltrateIcpAnalytesCsv(raw: string): {
  readonly analytes: FiltrateAnalyteLeachingInput[];
  readonly spentWtByElement: Record<string, number>;
} {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const analytes: FiltrateAnalyteLeachingInput[] = [];
  const spentWtByElement: Record<string, number> = {};
  for (const line of lines) {
    const cols = line.split(/[,\t]+/).map((c) => c.trim());
    if (cols.length < 2 || !cols[0]) continue;
    const reps = cols[1]!
      .split(/[;/\s]+/)
      .map((v) => Number(v.trim()))
      .filter((n) => Number.isFinite(n) && n >= 0);
    if (reps.length === 0) continue;
    const unit = normalizeIcpUnit(cols[2], "ppb");
    const blank = cols[3] !== undefined && cols[3] !== "" ? Number(cols[3]) : 0;
    const df = cols[4] !== undefined && cols[4] !== "" ? Number(cols[4]) : 1;
    const spentWt = cols[5] !== undefined && cols[5] !== "" ? Number(cols[5]) : undefined;
    analytes.push({
      element: cols[0],
      ...(reps.length > 1 ? { replicateReadings: reps } : { measuredReading: reps[0] }),
      unit,
      blankReading: Number.isFinite(blank) && blank >= 0 ? blank : 0,
      dilutionFactor: Number.isFinite(df) && df >= 1 ? df : 1,
    });
    if (spentWt !== undefined && Number.isFinite(spentWt) && spentWt >= 0) {
      spentWtByElement[cols[0]] = spentWt;
    }
  }
  return { analytes, spentWtByElement };
}

export function buildIcpMassBalanceSvg(res: CatalystIcpMassBalanceResult): string {
  const width = 620;
  const height = 225;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const items = res.leaching.analytes;
  const maxWt = Math.max(
    1,
    ...items.flatMap((a) => [
      a.freshCatalystWtPercent,
      a.predictedSpentCatalystWtPercent,
      a.measuredSpentWtPercent ?? 0,
    ]),
  ) * 1.16;

  const groupW = plotW / Math.max(1, items.length);
  const barW = Math.min(34, groupW * 0.22);

  const bars = items
    .map((item, idx) => {
      const cx = padL + (idx + 0.5) * groupW;
      const hFresh = (item.freshCatalystWtPercent / maxWt) * plotH;
      const hPred = (item.predictedSpentCatalystWtPercent / maxWt) * plotH;
      const hMeas = ((item.measuredSpentWtPercent ?? 0) / maxWt) * plotH;
      const leachText =
        item.percentMetalLeached !== null ? `溶出 ${item.percentMetalLeached.toFixed(2)}%` : "";
      return `
      <rect x="${(cx - barW * 1.6).toFixed(1)}" y="${(padT + plotH - hFresh).toFixed(1)}" width="${barW.toFixed(1)}" height="${hFresh.toFixed(1)}" rx="3" fill="#2563eb" />
      <rect x="${(cx - barW * 0.45).toFixed(1)}" y="${(padT + plotH - hPred).toFixed(1)}" width="${barW.toFixed(1)}" height="${hPred.toFixed(1)}" rx="3" fill="#0891b2" />
      ${
        item.measuredSpentWtPercent !== null
          ? `<rect x="${(cx + barW * 0.7).toFixed(1)}" y="${(padT + plotH - hMeas).toFixed(1)}" width="${barW.toFixed(1)}" height="${hMeas.toFixed(1)}" rx="3" fill="#059669" />`
          : ""
      }
      <text x="${cx.toFixed(1)}" y="${(padT + plotH + 17).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#1e293b">${escapeXml(item.element)} (${escapeXml(leachText)})</text>
      <text x="${(cx - barW * 1.1).toFixed(1)}" y="${Math.max(padT + 11, padT + plotH - hFresh - 4).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" fill="#1d4ed8">${item.freshCatalystWtPercent.toFixed(2)}%</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  ${bars}
  <text x="${(padL + 8).toFixed(1)}" y="${(padT - 8).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#334155">蓝: 新鲜干基 wt% · 青: 滤液推算反应后 wt% · 绿: 实测回收催化剂 wt%</text>
  <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})" font-family="system-ui, sans-serif" font-size="11" fill="#334155">金属负载 wt%</text>
</svg>`;
}

// ============================================================================
// 4. CHNS ±0.40% Elemental Audit & Residual Solvate Finder Presets & SVG
// ============================================================================

interface ChnsPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly formula: string;
  readonly measuredC: string;
  readonly measuredH: string;
  readonly measuredN: string;
  readonly measuredS: string;
  readonly tolerancePct: number;
  readonly maxEquivalents: number;
  readonly step: number;
  readonly maxCoSolvents: 1 | 2;
}

const CHNS_PRESETS: readonly ChnsPreset[] = [
  {
    id: "sulfonamide-hemi-etoac",
    label: "磺酰胺重结晶晶体 · C15H14N2O2S (自动检出 0.5 eq EtOAc 晶格溶剂)",
    subtitle: "无水物不满足 ±0.40% 容差 (max |Δ| = 1.50%)，网格搜索锁定半乙酸乙酯溶剂化物",
    formula: "C15H14N2O2S",
    measuredC: "61.74",
    measuredH: "5.53",
    measuredN: "8.44",
    measuredS: "9.66",
    tolerancePct: ACS_CHNS_TOLERANCE_PERCENT,
    maxEquivalents: 3,
    step: 0.25,
    maxCoSolvents: 1,
  },
  {
    id: "pd-pincer-dcm-hydrate",
    label: "钳形钯催化配合物 · C22H27ClN2Pd (二元共溶剂 0.5 DCM · 0.5 H2O)",
    subtitle: "开启双溶剂共包合搜索 (maxCoSolvents = 2)，还原二氯甲烷/水半水合配合物",
    formula: "C22H27ClN2Pd",
    measuredC: "52.64",
    measuredH: "5.74",
    measuredN: "5.42",
    measuredS: "",
    tolerancePct: ACS_CHNS_TOLERANCE_PERCENT,
    maxEquivalents: 2,
    step: 0.25,
    maxCoSolvents: 2,
  },
  {
    id: "pure-anhydrous-ligand",
    label: "高纯无水含氮杂环配体 · C18H15N3O (直接通过 ACS ±0.40% 微量分析)",
    subtitle: "无水理论值与实测燃烧分析完全吻合，一键生成期刊实验部分标准文本",
    formula: "C18H15N3O",
    measuredC: "74.65",
    measuredH: "5.31",
    measuredN: "14.47",
    measuredS: "",
    tolerancePct: ACS_CHNS_TOLERANCE_PERCENT,
    maxEquivalents: 3,
    step: 0.25,
    maxCoSolvents: 1,
  },
];

const ALL_CANONICAL_SOLVENTS: readonly CanonicalSolventId[] = [
  "H2O",
  "EtOAc",
  "DCM",
  "MeOH",
  "THF",
  "hexane",
];

export function parseQuickChnsLine(raw: string): MeasuredChns {
  const result: MeasuredChns = {};
  const labeledMatches = raw.matchAll(/\b([CHNS])\s*[:=,]?\s*(\d+(?:\.\d+)?)/gi);
  let matchedAny = false;
  for (const m of labeledMatches) {
    const sym = m[1]!.toUpperCase() as keyof MeasuredChns;
    const val = Number(m[2]);
    if (Number.isFinite(val)) {
      result[sym] = val;
      matchedAny = true;
    }
  }
  if (matchedAny) return result;
  const nums = raw
    .split(/[,\t;\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
  const order: (keyof MeasuredChns)[] = ["C", "H", "N", "S"];
  nums.slice(0, 4).forEach((v, idx) => {
    const key = order[idx];
    if (key) result[key] = v;
  });
  return result;
}

export function buildChnsResidualSvg(report: ChnsSolvateAuditReport): string {
  const width = 620;
  const height = 215;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const elements = report.anhydrous.auditedElements;
  const tol = report.tolerancePercent;
  const maxAbs = Math.max(tol * 2.2, report.anhydrous.maxAbsDelta * 1.18, report.bestMatch.evaluation.maxAbsDelta * 1.18);

  const yOf = (delta: number): number => padT + plotH / 2 - (delta / maxAbs) * (plotH / 2);
  const yZero = yOf(0);
  const yTopTol = yOf(tol);
  const yBotTol = yOf(-tol);

  const groupW = plotW / Math.max(1, elements.length);
  const barW = Math.min(30, groupW * 0.24);

  const bars = elements
    .map((el, idx) => {
      const cx = padL + (idx + 0.5) * groupW;
      const dAnhyd = report.anhydrous.elementAudits[el]?.delta ?? 0;
      const dBest = report.bestMatch.evaluation.elementAudits[el]?.delta ?? 0;
      const yA = yOf(dAnhyd);
      const yB = yOf(dBest);
      return `
      <rect x="${(cx - barW - 3).toFixed(1)}" y="${Math.min(yZero, yA).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, Math.abs(yA - yZero)).toFixed(1)}" rx="2.5" fill="#f59e0b" />
      <rect x="${(cx + 3).toFixed(1)}" y="${Math.min(yZero, yB).toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, Math.abs(yB - yZero)).toFixed(1)}" rx="2.5" fill="#059669" />
      <text x="${cx.toFixed(1)}" y="${(padT + plotH + 18).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="650" fill="#1e293b">%${el}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <rect x="${padL}" y="${yTopTol.toFixed(1)}" width="${plotW}" height="${(yBotTol - yTopTol).toFixed(1)}" fill="#ecfdf5" />
  <line x1="${padL}" y1="${yTopTol.toFixed(1)}" x2="${padL + plotW}" y2="${yTopTol.toFixed(1)}" stroke="#10b981" stroke-dasharray="4 3" stroke-width="1.2" />
  <line x1="${padL}" y1="${yBotTol.toFixed(1)}" x2="${padL + plotW}" y2="${yBotTol.toFixed(1)}" stroke="#10b981" stroke-dasharray="4 3" stroke-width="1.2" />
  <line x1="${padL}" y1="${yZero.toFixed(1)}" x2="${padL + plotW}" y2="${yZero.toFixed(1)}" stroke="#64748b" stroke-width="1" />
  ${bars}
  <text x="${(padL + 8).toFixed(1)}" y="${(padT - 8).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#334155">实测 − 理论偏差 Δwt% · 绿带: ±${tol.toFixed(2)}% 期刊合格区 · 橙: 无水物 · 绿: 最优拟合 (${escapeXml(report.bestMatch.solvateFormula)})</text>
  <text x="${(padL - 5).toFixed(1)}" y="${(yTopTol + 3).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="9.5" fill="#047857">+${tol.toFixed(2)}</text>
  <text x="${(padL - 5).toFixed(1)}" y="${(yBotTol + 3).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="9.5" fill="#047857">-${tol.toFixed(2)}</text>
</svg>`;
}

// ============================================================================
// 5. TGA/DTG Multi-Stage Pyrolysis & Kissinger Kinetics Presets & SVGs
// ============================================================================

interface TgaPreset {
  readonly id: string;
  readonly label: string;
  readonly subtitle: string;
  readonly heatingRateKPerMin: number;
  readonly smoothingMethod: TgaSmoothingMethod;
  readonly smoothingWindow: number;
  readonly minStepMassLossPct: number;
  readonly kissingerTempUnit: TemperatureUnit;
  readonly tgaCurveCsv: string;
  readonly kissingerCsv: string;
}

function formatSimulatedTgaCsv(points: readonly TgaDataPoint[]): string {
  const lines = ["# Temperature (C), Mass (wt%)"];
  for (const pt of points) {
    lines.push(`${pt.temperature.toFixed(1)}, ${pt.mass.toFixed(3)}`);
  }
  return lines.join("\n");
}

function buildKissingerCsvFromSpec(
  eaKj: number,
  aPerSec: number,
  betas: readonly number[],
): string {
  const lines = ["# HeatingRate_beta (K/min), T_peak (C)"];
  betas.forEach((beta, idx) => {
    const tpK = solveKissingerPeakTemperatureK({
      activationEnergyKjPerMol: eaKj,
      preExponentialPerSecond: aPerSec,
      heatingRateKPerMin: beta,
    });
    const jitterC = ((idx % 3) - 1) * 0.18;
    const tpC = fromKelvin(tpK, "C") + jitterC;
    lines.push(`${beta}, ${tpC.toFixed(2)}`);
  });
  return lines.join("\n");
}

function buildTgaPresets(): readonly TgaPreset[] {
  const mofCurve = simulateNonIsothermalTgaCurve({
    startTemperature: 40,
    endTemperature: 620,
    temperatureStep: 5,
    temperatureUnit: "C",
    heatingRateKPerMin: 10,
    initialMassPercent: 100,
    stages: [
      {
        massLossPercent: 14.5,
        activationEnergyKjPerMol: 58.0,
        preExponentialPerSecond: 2.5e5,
        reactionOrder: 1,
      },
      {
        massLossPercent: 48.0,
        activationEnergyKjPerMol: 142.0,
        preExponentialPerSecond: 4.0e9,
        reactionOrder: 1,
      },
    ],
  });

  const caoxCurve = simulateNonIsothermalTgaCurve({
    startTemperature: 50,
    endTemperature: 850,
    temperatureStep: 8,
    temperatureUnit: "C",
    heatingRateKPerMin: 10,
    initialMassPercent: 100,
    stages: [
      {
        massLossPercent: 12.3,
        activationEnergyKjPerMol: 68.0,
        preExponentialPerSecond: 1.4e6,
        reactionOrder: 1,
      },
      {
        massLossPercent: 19.2,
        activationEnergyKjPerMol: 158.0,
        preExponentialPerSecond: 1.2e9,
        reactionOrder: 1,
      },
      {
        massLossPercent: 30.1,
        activationEnergyKjPerMol: 212.0,
        preExponentialPerSecond: 6.5e9,
        reactionOrder: 1,
      },
    ],
  });

  const celluloseCurve = simulateNonIsothermalTgaCurve({
    startTemperature: 180,
    endTemperature: 500,
    temperatureStep: 4,
    temperatureUnit: "C",
    heatingRateKPerMin: 15,
    initialMassPercent: 100,
    stages: [
      {
        massLossPercent: 86.5,
        activationEnergyKjPerMol: 168.0,
        preExponentialPerSecond: 1.8e12,
        reactionOrder: 1,
      },
    ],
  });

  return [
    {
      id: "mof-solvate-thermolysis",
      label: "MOF-74 晶格溶剂脱附 + 有机配体热解双阶曲线 (β = 10 K/min)",
      subtitle: "第 1 阶孔道溶剂脱除 (14.5 wt%) + 第 2 阶骨架崩塌 (48.0 wt%) 与四升温速率 Kissinger Ea",
      heatingRateKPerMin: 10,
      smoothingMethod: "savitzky-golay",
      smoothingWindow: 7,
      minStepMassLossPct: 1.0,
      kissingerTempUnit: "C",
      tgaCurveCsv: formatSimulatedTgaCsv(mofCurve),
      kissingerCsv: buildKissingerCsvFromSpec(142.0, 4.0e9, [5, 10, 20, 40]),
    },
    {
      id: "caox-three-step-astm",
      label: "CaC₂O₄·H₂O 一水草酸钙 ASTM E2550 三阶标准热重基准",
      subtitle: "依次脱除 H₂O (12.3%)、CO (19.2%) 与 CO₂ (30.1%)，残余 CaO 灰分 ~38.4 wt%",
      heatingRateKPerMin: 10,
      smoothingMethod: "savitzky-golay",
      smoothingWindow: 7,
      minStepMassLossPct: 1.0,
      kissingerTempUnit: "C",
      tgaCurveCsv: formatSimulatedTgaCsv(caoxCurve),
      kissingerCsv: buildKissingerCsvFromSpec(158.0, 1.2e9, [5, 10, 15, 25, 40]),
    },
    {
      id: "biomass-cellulose-pyrolysis",
      label: "微晶纤维素催化热解挥发分析出 (β = 15 K/min) & Coats-Redfern 机理筛选",
      subtitle: "单主失重阶梯 (86.5 wt%) 的 11 种 ICTAC 固态积分动力学机理 g(α) 自动排序",
      heatingRateKPerMin: 15,
      smoothingMethod: "tricube-poly2",
      smoothingWindow: 7,
      minStepMassLossPct: 1.0,
      kissingerTempUnit: "C",
      tgaCurveCsv: formatSimulatedTgaCsv(celluloseCurve),
      kissingerCsv: buildKissingerCsvFromSpec(168.0, 1.8e12, [5, 10, 15, 30]),
    },
  ];
}

const TGA_PRESETS = buildTgaPresets();

export function parseTgaCurveCsv(raw: string): TgaDataPoint[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const out: TgaDataPoint[] = [];
  for (const line of lines) {
    const cols = line.split(/[,\t;\s]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) continue;
    const temp = Number(cols[0]);
    const mass = Number(cols[1]);
    if (Number.isFinite(temp) && Number.isFinite(mass)) {
      out.push({ temperature: temp, mass });
    }
  }
  return out;
}

export function parseKissingerCsv(
  raw: string,
  temperatureUnit: TemperatureUnit,
): KissingerDataPointInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  const out: KissingerDataPointInput[] = [];
  for (const line of lines) {
    const cols = line.split(/[,\t;\s]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) continue;
    const beta = Number(cols[0]);
    const tp = Number(cols[1]);
    if (Number.isFinite(beta) && beta > 0 && Number.isFinite(tp)) {
      out.push({ heatingRateKPerMin: beta, peakTemperature: tp, temperatureUnit });
    }
  }
  return out;
}

export function buildTgaDtgSvg(analysis: TgaDtgAnalysisResult): string {
  const width = 620;
  const height = 255;
  const padL = 50;
  const padR = 52;
  const padT = 24;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const pts = analysis.points;
  const minT = pts[0]?.temperature ?? 0;
  const maxT = pts[pts.length - 1]?.temperature ?? 100;
  const maxMass = Math.max(102, ...pts.map((p) => p.smoothedMassPercent));
  const minMass = Math.max(0, Math.min(...pts.map((p) => p.smoothedMassPercent)) - 5);
  const maxDtg = Math.max(0.05, ...pts.map((p) => p.dtg)) * 1.15;

  const xOf = (t: number): number => padL + ((t - minT) / Math.max(1e-9, maxT - minT)) * plotW;
  const yMassOf = (m: number): number =>
    padT + plotH - ((m - minMass) / Math.max(1e-9, maxMass - minMass)) * plotH;
  const yDtgOf = (d: number): number =>
    padT + plotH - (Math.max(0, d) / Math.max(1e-9, maxDtg)) * plotH;

  const tgaPath = pts
    .map((p, idx) => `${idx === 0 ? "M" : "L"}${xOf(p.temperature).toFixed(1)},${yMassOf(p.smoothedMassPercent).toFixed(1)}`)
    .join(" ");
  const dtgPath = pts
    .map((p, idx) => `${idx === 0 ? "M" : "L"}${xOf(p.temperature).toFixed(1)},${yDtgOf(p.dtg).toFixed(1)}`)
    .join(" ");

  const stepMarkers = analysis.steps
    .map((st) => {
      const xp = xOf(st.T_max);
      const yp = yDtgOf(st.maxDtgRatePercentPerK);
      return `<line x1="${xp.toFixed(1)}" y1="${padT}" x2="${xp.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#dc2626" stroke-dasharray="3 3" stroke-width="1.1" opacity="0.7" /><circle cx="${xp.toFixed(1)}" cy="${yp.toFixed(1)}" r="4.2" fill="#dc2626" stroke="#ffffff" stroke-width="1.4" /><text x="${xp.toFixed(1)}" y="${Math.max(padT + 12, yp - 6).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" font-weight="600" fill="#b91c1c">S${st.stepNumber}: ${st.T_max.toFixed(1)}°${analysis.temperatureUnit}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <path d="${dtgPath}" fill="none" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="4 2" />
  <path d="${tgaPath}" fill="none" stroke="#2563eb" stroke-width="2.4" />
  ${stepMarkers}
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${(height - 8).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#334155">温度 Temperature (°${analysis.temperatureUnit})</text>
  <text x="15" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 15 ${(padT + plotH / 2).toFixed(1)})" font-family="system-ui, sans-serif" font-size="11" fill="#1d4ed8">TGA 质量分数 (wt%)</text>
  <text x="${(width - 12).toFixed(1)}" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(90 ${(width - 12).toFixed(1)} ${(padT + plotH / 2).toFixed(1)})" font-family="system-ui, sans-serif" font-size="11" fill="#dc2626">DTG -dm/dT (%/K)</text>
  <text x="${padL}" y="${(padT + plotH + 14).toFixed(1)}" font-family="system-ui, sans-serif" font-size="9.5" fill="#64748b">${minT.toFixed(0)}</text>
  <text x="${padL + plotW}" y="${(padT + plotH + 14).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="9.5" fill="#64748b">${maxT.toFixed(0)}</text>
</svg>`;
}

export function buildKissingerSvg(fit: KissingerFitResult): string {
  const width = 620;
  const height = 225;
  const padL = 58;
  const padR = 24;
  const padT = 24;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xs = fit.points.map((p) => p.invPeakTemperatureK * 1000);
  const ys = fit.points.map((p) => p.lnBetaOverTpSquared);
  const minX = Math.min(...xs) - 0.04;
  const maxX = Math.max(...xs) + 0.04;
  const yLineMin = fit.intercept + (fit.slopeK / 1000) * minX;
  const yLineMax = fit.intercept + (fit.slopeK / 1000) * maxX;
  const minY = Math.min(...ys, yLineMin, yLineMax) - 0.25;
  const maxY = Math.max(...ys, yLineMin, yLineMax) + 0.25;

  const xOf = (x: number): number => padL + ((x - minX) / Math.max(1e-9, maxX - minX)) * plotW;
  const yOf = (y: number): number => padT + plotH - ((y - minY) / Math.max(1e-9, maxY - minY)) * plotH;

  const dots = fit.points
    .map((pt) => {
      const xk = pt.invPeakTemperatureK * 1000;
      return `<circle cx="${xOf(xk).toFixed(1)}" cy="${yOf(pt.lnBetaOverTpSquared).toFixed(1)}" r="4.5" fill="#7c3aed" stroke="#ffffff" stroke-width="1.5" />`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect width="${width}" height="${height}" rx="12" fill="#f8fbff" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <line x1="${xOf(minX).toFixed(1)}" y1="${yOf(yLineMin).toFixed(1)}" x2="${xOf(maxX).toFixed(1)}" y2="${yOf(yLineMax).toFixed(1)}" stroke="#2563eb" stroke-width="2.2" />
  ${dots}
  <text x="${(padL + 8).toFixed(1)}" y="${(padT + 15).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#1e3a8a">Kissinger: Ea = ${fit.activationEnergyKjPerMol.toFixed(2)} ± ${fit.activationEnergyStdErrKjPerMol.toFixed(2)} kJ/mol · R² = ${fit.rSquared.toFixed(5)}</text>
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${(height - 8).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="#334155">1000 / T_p (K⁻¹)</text>
  <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})" font-family="system-ui, sans-serif" font-size="11" fill="#334155">ln(β / T_p²)</text>
</svg>`;
}

// ============================================================================
// Main Workbench Component
// ============================================================================

export function ChromatographyAndElementalPanel({
  initialTab = "hplc-van-deemter",
  defaultExpanded = true,
  activeSampleName,
  onDismiss,
}: ChromatographyAndElementalPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<ChromatographyElementalSubTab>(initialTab);

  // --- Tab 1 State: HPLC/GC Suitability & Van Deemter ---
  const defaultHplc = HPLC_PRESETS[0]!;
  const [hplcPresetId, setHplcPresetId] = useState<string>(defaultHplc.id);
  const [deadTime, setDeadTime] = useState<number>(defaultHplc.deadTime);
  const [columnLengthMm, setColumnLengthMm] = useState<number>(defaultHplc.columnLengthMm);
  const [particleDiameterUm, setParticleDiameterUm] = useState<number>(defaultHplc.particleDiameterUm);
  const [columnIdMm, setColumnIdMm] = useState<number>(defaultHplc.columnIdMm);
  const [totalPorosity, setTotalPorosity] = useState<number>(defaultHplc.totalPorosity);
  const [preferredMethod, setPreferredMethod] = useState<"usp-tangent" | "ep-half-height">(
    defaultHplc.preferredMethod,
  );
  const [targetResolution, setTargetResolution] = useState<number>(defaultHplc.targetResolution);
  const [clampEddy, setClampEddy] = useState<boolean>(defaultHplc.clampEddy);
  const [operatingFlowMlMin, setOperatingFlowMlMin] = useState<number>(
    defaultHplc.operatingFlowMlMin,
  );
  const [peaksCsv, setPeaksCsv] = useState<string>(defaultHplc.peaksCsv);
  const [vanDeemterCsv, setVanDeemterCsv] = useState<string>(defaultHplc.vanDeemterCsv);

  const loadHplcPreset = (id: string) => {
    const found = HPLC_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setHplcPresetId(found.id);
    setDeadTime(found.deadTime);
    setColumnLengthMm(found.columnLengthMm);
    setParticleDiameterUm(found.particleDiameterUm);
    setColumnIdMm(found.columnIdMm);
    setTotalPorosity(found.totalPorosity);
    setPreferredMethod(found.preferredMethod);
    setTargetResolution(found.targetResolution);
    setClampEddy(found.clampEddy);
    setOperatingFlowMlMin(found.operatingFlowMlMin);
    setPeaksCsv(found.peaksCsv);
    setVanDeemterCsv(found.vanDeemterCsv);
  };

  const hplcEval = useMemo((): {
    readonly suitability: ChromatogramSystemSuitabilityReport | null;
    readonly vanDeemter: VanDeemterFitResult | null;
    readonly vdPoints: readonly VanDeemterPoint[];
    readonly optimalFlowMlMin: number | null;
    readonly operatingVelocityMmSec: number | null;
    readonly criticalRequiredPlates: number | null;
    readonly error: string | null;
  } => {
    try {
      const parsedPeaks = parseChromatographicPeaksCsv(peaksCsv);
      const suitability =
        parsedPeaks.length > 0
          ? analyzeChromatogramSuitability(parsedPeaks, {
              deadTime,
              columnLengthMm,
              particleDiameterUm,
              preferredMethod,
            })
          : null;

      let criticalRequiredPlates: number | null = null;
      if (suitability && suitability.adjacentPairs.length > 0) {
        const crit = [...suitability.adjacentPairs].sort(
          (a, b) => a.resolutionPrimary - b.resolutionPrimary,
        )[0]!;
        if (
          crit.selectivityAlpha !== null &&
          crit.selectivityAlpha > 1 &&
          crit.lateRetentionFactor > 0 &&
          targetResolution > 0
        ) {
          criticalRequiredPlates = computeRequiredPlatesForResolution(
            targetResolution,
            crit.selectivityAlpha,
            crit.lateRetentionFactor,
          );
        }
      }

      const vdPoints = parseVanDeemterCsv(vanDeemterCsv);
      const vanDeemter =
        vdPoints.length >= 3
          ? fitVanDeemter(vdPoints, {
              columnLengthInPlateHeightUnits: columnLengthMm * 1000,
              clampNonNegativeEddyTerm: clampEddy,
            })
          : null;

      const colSpec = { columnInnerDiameterMm: columnIdMm, totalPorosity };
      const optimalFlowMlMin =
        vanDeemter && columnIdMm > 0 && totalPorosity > 0 && totalPorosity <= 1
          ? convertLinearVelocityMmPerSecToFlowRateMlMin(vanDeemter.uOpt, colSpec)
          : null;
      const operatingVelocityMmSec =
        operatingFlowMlMin > 0 && columnIdMm > 0 && totalPorosity > 0 && totalPorosity <= 1
          ? convertFlowRateMlMinToLinearVelocityMmPerSec(operatingFlowMlMin, colSpec)
          : null;

      return {
        suitability,
        vanDeemter,
        vdPoints,
        optimalFlowMlMin,
        operatingVelocityMmSec,
        criticalRequiredPlates,
        error: null,
      };
    } catch (err) {
      return {
        suitability: null,
        vanDeemter: null,
        vdPoints: [],
        optimalFlowMlMin: null,
        operatingVelocityMmSec: null,
        criticalRequiredPlates: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    clampEddy,
    columnIdMm,
    columnLengthMm,
    deadTime,
    operatingFlowMlMin,
    particleDiameterUm,
    peaksCsv,
    preferredMethod,
    targetResolution,
    totalPorosity,
    vanDeemterCsv,
  ]);

  // --- Tab 2 State: Chiral Kagan Kinetic Resolution & Polarimetry ---
  const defaultChiral = CHIRAL_PRESETS[0]!;
  const [chiralPresetId, setChiralPresetId] = useState<string>(defaultChiral.id);
  const [kaganConversionInput, setKaganConversionInput] = useState<string>(
    defaultChiral.conversionPct,
  );
  const [kaganEeSubInput, setKaganEeSubInput] = useState<string>(defaultChiral.eeSubstratePct);
  const [kaganEeProdInput, setKaganEeProdInput] = useState<string>(defaultChiral.eeProductPct);
  const [kaganTempC, setKaganTempC] = useState<number>(defaultChiral.temperatureC);
  const [targetSubstrateEePct, setTargetSubstrateEePct] = useState<number>(
    defaultChiral.targetSubstrateEePct,
  );
  const [chiralPeaksCsv, setChiralPeaksCsv] = useState<string>(defaultChiral.chiralPeaksCsv);
  const [obsRotationDeg, setObsRotationDeg] = useState<number>(defaultChiral.observedRotationDeg);
  const [pathLengthDm, setPathLengthDm] = useState<number>(defaultChiral.pathLengthDm);
  const [concGPer100Ml, setConcGPer100Ml] = useState<number>(defaultChiral.concentrationGPer100Ml);
  const [polarSolvent, setPolarSolvent] = useState<string>(defaultChiral.solvent);
  const [refPureRotation, setRefPureRotation] = useState<number>(
    defaultChiral.referencePureRotation,
  );

  const loadChiralPreset = (id: string) => {
    const found = CHIRAL_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setChiralPresetId(found.id);
    setKaganConversionInput(found.conversionPct);
    setKaganEeSubInput(found.eeSubstratePct);
    setKaganEeProdInput(found.eeProductPct);
    setKaganTempC(found.temperatureC);
    setTargetSubstrateEePct(found.targetSubstrateEePct);
    setChiralPeaksCsv(found.chiralPeaksCsv);
    setObsRotationDeg(found.observedRotationDeg);
    setPathLengthDm(found.pathLengthDm);
    setConcGPer100Ml(found.concentrationGPer100Ml);
    setPolarSolvent(found.solvent);
    setRefPureRotation(found.referencePureRotation);
  };

  const chiralEval = useMemo((): {
    readonly kagan: KaganSelectivityResult | null;
    readonly targetQuench: KaganForwardPredictionResult | null;
    readonly targetProductWindow: KaganForwardPredictionResult | null;
    readonly peakAreaAnalysis: ChiralPeakAnalysisResult | null;
    readonly polarimetry: SpecificRotationResult | null;
    readonly error: string | null;
  } => {
    try {
      const cTrim = kaganConversionInput.trim();
      const sTrim = kaganEeSubInput.trim();
      const pTrim = kaganEeProdInput.trim();

      const cNum = cTrim !== "" ? Number(cTrim) : undefined;
      const sNum = sTrim !== "" ? Number(sTrim) : undefined;
      const pNum = pTrim !== "" ? Number(pTrim) : undefined;

      const kagan = computeKaganSelectivity({
        ...(cNum !== undefined && Number.isFinite(cNum) ? { conversionPercent: cNum } : {}),
        ...(sNum !== undefined && Number.isFinite(sNum) ? { eeSubstratePercent: sNum } : {}),
        ...(pNum !== undefined && Number.isFinite(pNum) ? { eeProductPercent: pNum } : {}),
        temperatureC: kaganTempC,
      });

      const targetFrac = targetSubstrateEePct / 100;
      const targetQuench =
        kagan.sFactor > 1 && targetFrac > 0 && targetFrac < 1
          ? solveKaganConversionForTargetSubstrateEe(kagan.sFactor, targetFrac)
          : null;

      const maxInitialProdEe =
        Number.isFinite(kagan.sFactor) && kagan.sFactor > 1
          ? (kagan.sFactor - 1) / (kagan.sFactor + 1)
          : 0;
      const prodTargetFrac = Math.min(0.9, maxInitialProdEe * 0.92);
      const targetProductWindow =
        kagan.sFactor > 1 && prodTargetFrac > 0.01 && prodTargetFrac < maxInitialProdEe
          ? solveKaganConversionForTargetProductEe(kagan.sFactor, prodTargetFrac)
          : null;

      const parsedPeaks = parseChiralPeakCsv(chiralPeaksCsv);
      const peakAreaAnalysis = parsedPeaks
        ? analyzeChiralPeakAreas(parsedPeaks.areas[0], parsedPeaks.areas[1], parsedPeaks.labels)
        : null;

      const polarimetry =
        pathLengthDm > 0 && concGPer100Ml > 0
          ? computeSpecificRotation({
              observedRotationDeg: obsRotationDeg,
              pathLengthDm,
              concentrationGPer100Ml: concGPer100Ml,
              temperatureC: kaganTempC > -50 ? kaganTempC : 20,
              solvent: polarSolvent,
              ...(refPureRotation !== 0
                ? {
                    referencePureSpecificRotation: refPureRotation,
                    chiralChromatographyEePercent:
                      peakAreaAnalysis?.eePercent ?? kagan.eeSubstratePercent,
                  }
                : {}),
            })
          : null;

      return {
        kagan,
        targetQuench,
        targetProductWindow,
        peakAreaAnalysis,
        polarimetry,
        error: null,
      };
    } catch (err) {
      return {
        kagan: null,
        targetQuench: null,
        targetProductWindow: null,
        peakAreaAnalysis: null,
        polarimetry: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    chiralPeaksCsv,
    concGPer100Ml,
    kaganConversionInput,
    kaganEeProdInput,
    kaganEeSubInput,
    kaganTempC,
    obsRotationDeg,
    pathLengthDm,
    polarSolvent,
    refPureRotation,
    targetSubstrateEePct,
  ]);

  // --- Tab 3 State: Catalyst ICP Digestion & Leaching Mass Balance ---
  const defaultIcp = ICP_PRESETS[0]!;
  const [icpPresetId, setIcpPresetId] = useState<string>(defaultIcp.id);
  const [digestedMassMg, setDigestedMassMg] = useState<number>(defaultIcp.digestedMassMg);
  const [flaskVolumeMl, setFlaskVolumeMl] = useState<number>(defaultIcp.flaskVolumeMl);
  const [moistureLossPct, setMoistureLossPct] = useState<number>(defaultIcp.moistureLossPct);
  const [digestionDf, setDigestionDf] = useState<number>(defaultIcp.digestionDf);
  const [reactorCatalystMg, setReactorCatalystMg] = useState<number>(
    defaultIcp.reactorCatalystMg,
  );
  const [filtrateVolumeMl, setFiltrateVolumeMl] = useState<number>(defaultIcp.filtrateVolumeMl);
  const [filtrateDf, setFiltrateDf] = useState<number>(defaultIcp.filtrateDf);
  const [isolatedProductMg, setIsolatedProductMg] = useState<number>(
    defaultIcp.isolatedProductMg,
  );
  const [recoveredSpentDryMg, setRecoveredSpentDryMg] = useState<string>(
    defaultIcp.recoveredSpentDryMg,
  );
  const [freshAnalytesCsv, setFreshAnalytesCsv] = useState<string>(defaultIcp.freshAnalytesCsv);
  const [filtrateAnalytesCsv, setFiltrateAnalytesCsv] = useState<string>(
    defaultIcp.filtrateAnalytesCsv,
  );

  const loadIcpPreset = (id: string) => {
    const found = ICP_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setIcpPresetId(found.id);
    setDigestedMassMg(found.digestedMassMg);
    setFlaskVolumeMl(found.flaskVolumeMl);
    setMoistureLossPct(found.moistureLossPct);
    setDigestionDf(found.digestionDf);
    setReactorCatalystMg(found.reactorCatalystMg);
    setFiltrateVolumeMl(found.filtrateVolumeMl);
    setFiltrateDf(found.filtrateDf);
    setIsolatedProductMg(found.isolatedProductMg);
    setRecoveredSpentDryMg(found.recoveredSpentDryMg);
    setFreshAnalytesCsv(found.freshAnalytesCsv);
    setFiltrateAnalytesCsv(found.filtrateAnalytesCsv);
  };

  const icpEval = useMemo((): {
    readonly result: CatalystIcpMassBalanceResult | null;
    readonly error: string | null;
  } => {
    try {
      const freshAnalytes = parseFreshIcpAnalytesCsv(freshAnalytesCsv);
      const { analytes: filtrateAnalytes, spentWtByElement } =
        parseFiltrateIcpAnalytesCsv(filtrateAnalytesCsv);
      const hasSpent = Object.keys(spentWtByElement).length > 0;
      const spentMassNum =
        recoveredSpentDryMg.trim() !== "" ? Number(recoveredSpentDryMg) : undefined;

      const result = runCatalystIcpMassBalance({
        freshDigestion: {
          digestedCatalystMassMg: digestedMassMg,
          volumetricFlaskVolumeMl: flaskVolumeMl,
          moistureLossPercent: moistureLossPct,
          dilutionFactor: digestionDf,
          analytes: freshAnalytes,
        },
        catalystMassInReactorMg: reactorCatalystMg,
        totalFiltrateVolumeMl: filtrateVolumeMl,
        filtrateDilutionFactor: filtrateDf,
        filtrateAnalytes,
        ...(isolatedProductMg > 0 ? { isolatedProductMassMg: isolatedProductMg } : {}),
        ...(hasSpent
          ? {
              spentCatalyst: {
                measuredWtPercentByElement: spentWtByElement,
                ...(spentMassNum !== undefined && Number.isFinite(spentMassNum) && spentMassNum > 0
                  ? { recoveredDryCatalystMassMg: spentMassNum }
                  : {}),
              },
            }
          : {}),
      });
      return { result, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    digestedMassMg,
    digestionDf,
    filtrateAnalytesCsv,
    filtrateDf,
    filtrateVolumeMl,
    flaskVolumeMl,
    freshAnalytesCsv,
    isolatedProductMg,
    moistureLossPct,
    reactorCatalystMg,
    recoveredSpentDryMg,
  ]);

  // --- Tab 4 State: CHNS ±0.40% Audit & Solvate Finder ---
  const defaultChns = CHNS_PRESETS[0]!;
  const [chnsPresetId, setChnsPresetId] = useState<string>(defaultChns.id);
  const [chnsFormula, setChnsFormula] = useState<string>(defaultChns.formula);
  const [measuredC, setMeasuredC] = useState<string>(defaultChns.measuredC);
  const [measuredH, setMeasuredH] = useState<string>(defaultChns.measuredH);
  const [measuredN, setMeasuredN] = useState<string>(defaultChns.measuredN);
  const [measuredS, setMeasuredS] = useState<string>(defaultChns.measuredS);
  const [chnsPasteLine, setChnsPasteLine] = useState<string>("");
  const [chnsTolerancePct, setChnsTolerancePct] = useState<number>(defaultChns.tolerancePct);
  const [chnsMaxEq, setChnsMaxEq] = useState<number>(defaultChns.maxEquivalents);
  const [chnsStep, setChnsStep] = useState<number>(defaultChns.step);
  const [chnsMaxCoSolvents, setChnsMaxCoSolvents] = useState<1 | 2>(defaultChns.maxCoSolvents);
  const [selectedSolvents, setSelectedSolvents] = useState<readonly CanonicalSolventId[]>(
    ALL_CANONICAL_SOLVENTS,
  );

  const loadChnsPreset = (id: string) => {
    const found = CHNS_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setChnsPresetId(found.id);
    setChnsFormula(found.formula);
    setMeasuredC(found.measuredC);
    setMeasuredH(found.measuredH);
    setMeasuredN(found.measuredN);
    setMeasuredS(found.measuredS);
    setChnsTolerancePct(found.tolerancePct);
    setChnsMaxEq(found.maxEquivalents);
    setChnsStep(found.step);
    setChnsMaxCoSolvents(found.maxCoSolvents);
    setSelectedSolvents(ALL_CANONICAL_SOLVENTS);
  };

  const applyChnsPasteLine = (line: string) => {
    setChnsPasteLine(line);
    const parsed = parseQuickChnsLine(line);
    if (parsed.C !== undefined) setMeasuredC(String(parsed.C));
    if (parsed.H !== undefined) setMeasuredH(String(parsed.H));
    if (parsed.N !== undefined) setMeasuredN(String(parsed.N));
    if (parsed.S !== undefined) setMeasuredS(String(parsed.S));
  };

  const toggleSolvent = (solv: CanonicalSolventId) => {
    setSelectedSolvents((prev) => {
      if (prev.includes(solv)) {
        return prev.length > 1 ? prev.filter((s) => s !== solv) : prev;
      }
      return [...prev, solv];
    });
  };

  const chnsEval = useMemo((): {
    readonly report: ChnsSolvateAuditReport | null;
    readonly error: string | null;
  } => {
    try {
      const measured: MeasuredChns = {};
      if (measuredC.trim() !== "") measured.C = Number(measuredC);
      if (measuredH.trim() !== "") measured.H = Number(measuredH);
      if (measuredN.trim() !== "") measured.N = Number(measuredN);
      if (measuredS.trim() !== "") measured.S = Number(measuredS);

      const report = auditChnsAndFindSolvates(chnsFormula, measured, {
        tolerancePercent: chnsTolerancePct,
        maxEquivalents: chnsMaxEq,
        step: chnsStep,
        maxCoSolvents: chnsMaxCoSolvents,
        solvents: selectedSolvents,
        topK: 8,
      });
      return { report, error: null };
    } catch (err) {
      return {
        report: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    chnsFormula,
    chnsMaxCoSolvents,
    chnsMaxEq,
    chnsStep,
    chnsTolerancePct,
    measuredC,
    measuredH,
    measuredN,
    measuredS,
    selectedSolvents,
  ]);

  // --- Tab 5 State: TGA/DTG Multi-Stage Pyrolysis & Kissinger Activation Energy ---
  const defaultTga = TGA_PRESETS[0]!;
  const [tgaPresetId, setTgaPresetId] = useState<string>(defaultTga.id);
  const [tgaHeatingRate, setTgaHeatingRate] = useState<number>(defaultTga.heatingRateKPerMin);
  const [tgaSmoothing, setTgaSmoothing] = useState<TgaSmoothingMethod>(defaultTga.smoothingMethod);
  const [tgaWindow, setTgaWindow] = useState<number>(defaultTga.smoothingWindow);
  const [tgaMinLossPct, setTgaMinLossPct] = useState<number>(defaultTga.minStepMassLossPct);
  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(0);
  const [kissingerUnit, setKissingerUnit] = useState<TemperatureUnit>(
    defaultTga.kissingerTempUnit,
  );
  const [tgaCurveCsv, setTgaCurveCsv] = useState<string>(defaultTga.tgaCurveCsv);
  const [kissingerCsv, setKissingerCsv] = useState<string>(defaultTga.kissingerCsv);

  const loadTgaPreset = (id: string) => {
    const found = TGA_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setTgaPresetId(found.id);
    setTgaHeatingRate(found.heatingRateKPerMin);
    setTgaSmoothing(found.smoothingMethod);
    setTgaWindow(found.smoothingWindow);
    setTgaMinLossPct(found.minStepMassLossPct);
    setSelectedStepIdx(0);
    setKissingerUnit(found.kissingerTempUnit);
    setTgaCurveCsv(found.tgaCurveCsv);
    setKissingerCsv(found.kissingerCsv);
  };

  const tgaEval = useMemo((): {
    readonly analysis: TgaDtgAnalysisResult | null;
    readonly kissinger: KissingerFitResult | null;
    readonly coatsRedfern: readonly CoatsRedfernFitResult[];
    readonly error: string | null;
  } => {
    try {
      const rawPoints = parseTgaCurveCsv(tgaCurveCsv);
      const analysis = analyzeTgaDtgCurve(rawPoints, {
        temperatureUnit: "C",
        smoothingMethod: tgaSmoothing,
        smoothingWindow: tgaWindow,
        minStepMassLossPercent: tgaMinLossPct,
      });

      const kissPoints = parseKissingerCsv(kissingerCsv, kissingerUnit);
      const kissinger = kissPoints.length >= 2 ? fitKissingerActivationEnergy(kissPoints) : null;

      let coatsRedfern: CoatsRedfernFitResult[] = [];
      if (analysis.steps.length > 0) {
        const targetStep =
          analysis.steps[Math.min(selectedStepIdx, analysis.steps.length - 1)]!;
        try {
          coatsRedfern = screenCoatsRedfernMechanisms({
            curve: rawPoints,
            temperatureUnit: "C",
            heatingRateKPerMin: tgaHeatingRate,
            temperatureWindow: [
              targetStep.stepStartTemperature,
              targetStep.stepEndTemperature,
            ],
            alphaRange: [0.1, 0.9],
          });
        } catch {
          coatsRedfern = [];
        }
      }

      return { analysis, kissinger, coatsRedfern, error: null };
    } catch (err) {
      return {
        analysis: null,
        kissinger: null,
        coatsRedfern: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    kissingerCsv,
    kissingerUnit,
    selectedStepIdx,
    tgaCurveCsv,
    tgaHeatingRate,
    tgaMinLossPct,
    tgaSmoothing,
    tgaWindow,
  ]);

  // Shared Liquid Glass styles
  const glassCardStyle = {
    border: "1px solid rgba(37,99,235,0.16)",
    borderRadius: 16,
    background:
      "linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(243,248,255,0.94) 100%)",
    boxShadow:
      "0 10px 28px rgba(37,99,235,0.07), inset 0 1px 0 rgba(255,255,255,0.9)",
    padding: "14px 16px",
  } as const;

  const pillBarStyle = {
    display: "flex",
    flexWrap: "wrap" as const,
    gap: 6,
    padding: 5,
    borderRadius: 12,
    border: "1px solid rgba(37,99,235,0.14)",
    background: "rgba(239,246,255,0.72)",
    marginBottom: 14,
  };

  const sectionBoxStyle = {
    border: "1px solid rgba(37,99,235,0.14)",
    borderRadius: 12,
    background: "rgba(255,255,255,0.88)",
    padding: "12px 14px",
  } as const;

  return (
    <section
      className="spec-card"
      style={glassCardStyle}
      data-testid="chromatography-elemental-panel"
    >
      {/* Collapsible Header */}
      <div
        className="spec-card-header"
        style={{ marginBottom: expanded ? 12 : 0 }}
      >
        <div>
          <h2 className="spec-card-title" style={{ flexWrap: "wrap" }}>
            <Icon name="spectrum" size={16} />
            <span>
              色谱系统适用性 · 手性动力学拆分 · ICP 金属溶出 · CHNS 溶剂化物与 TGA/DTG 热解工作台
            </span>
            <span className="spec-badge spec-badge-blue">5 合 1 定量引擎</span>
            {activeSampleName && (
              <span className="spec-badge spec-badge-green">
                样品: {activeSampleName}
              </span>
            )}
          </h2>
          <p className="spec-card-subtitle">
            覆盖 USP/EP 色谱与 Van Deemter 最优流速、Kagan s-因子与 ΔΔG‡、ICP-OES/MS 负载/溶出衡算、ACS ±0.40% 元素分析及 Kissinger 热解动力学
          </p>
        </div>

        <div className="spec-btn-row">
          <button
            type="button"
            className="spec-btn"
            aria-expanded={expanded}
            data-testid="chrom-elem-collapse-toggle"
            onClick={() => setExpanded((prev) => !prev)}
          >
            <Icon name="chevron" size={13} />
            <span>{expanded ? "折叠面板" : "展开工作台"}</span>
          </button>
          {onDismiss && (
            <button
              type="button"
              className="spec-btn"
              data-testid="chrom-elem-dismiss"
              onClick={onDismiss}
            >
              <Icon name="close" size={13} />
              <span>关闭</span>
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div>
          {/* 5 Sub-Tab Liquid Glass Pills */}
          <div role="tablist" aria-label="色谱与元素热分析子工作台" style={pillBarStyle}>
            {SUB_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  title={tab.title}
                  data-testid={`chrom-elem-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.34)"
                      : "1px solid transparent",
                    background: isActive ? "#2563eb" : "rgba(255,255,255,0.7)",
                    color: isActive ? "#ffffff" : "#1e3a8a",
                    fontSize: 12.2,
                    fontWeight: isActive ? 650 : 560,
                    cursor: "pointer",
                    boxShadow: isActive
                      ? "0 2px 8px rgba(37,99,235,0.22)"
                      : "none",
                  }}
                >
                  {tab.shortLabel}
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: USP/EP Chromatographic Suitability & Van Deemter
             ================================================================ */}
          {activeTab === "hplc-van-deemter" && (
            <div data-testid="subtab-hplc-van-deemter" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 1-Click Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                  一键加载色谱标准算例:
                </span>
                {HPLC_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`spec-btn ${hplcPresetId === p.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`hplc-preset-${p.id}`}
                    onClick={() => loadHplcPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Structured Form Inputs */}
              <div className="spec-form-grid" style={sectionBoxStyle}>
                <label className="spec-field">
                  <span>死时间 t₀ (min)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.05"
                    min="0.01"
                    value={deadTime}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setDeadTime(v);
                    }}
                  />
                </label>
                <label className="spec-field">
                  <span>柱长 L (mm)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="10"
                    min="10"
                    value={columnLengthMm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setColumnLengthMm(v);
                    }}
                  />
                </label>
                <label className="spec-field">
                  <span>填料粒径 d_p (μm)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.1"
                    min="0.5"
                    value={particleDiameterUm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setParticleDiameterUm(v);
                    }}
                  />
                </label>
                <label className="spec-field">
                  <span>柱内径 d_c (mm) &amp; 孔隙率 ε</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="0.1"
                      min="0.05"
                      value={columnIdMm}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setColumnIdMm(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="0.02"
                      min="0.1"
                      max="1"
                      value={totalPorosity}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0 && v <= 1) setTotalPorosity(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>药典评价准则</span>
                  <select
                    className="spec-select"
                    value={preferredMethod}
                    onChange={(e) =>
                      setPreferredMethod(e.target.value as "usp-tangent" | "ep-half-height")
                    }
                  >
                    <option value="usp-tangent">USP &lt;621&gt; 基线切线峰宽法 (wb)</option>
                    <option value="ep-half-height">EP 2.2.46 半峰全宽法 (w0.5)</option>
                  </select>
                </label>
                <label className="spec-field">
                  <span>目标分离度 Rs &amp; 当前流速 (mL/min)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="0.1"
                      min="0.5"
                      value={targetResolution}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setTargetResolution(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="0.05"
                      min="0.01"
                      value={operatingFlowMlMin}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setOperatingFlowMlMin(v);
                      }}
                    />
                  </div>
                </label>
              </div>

              {/* Multi-Row CSV/TSV Inputs */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
                <div style={sectionBoxStyle}>
                  <div style={{ fontSize: 12, fontWeight: 620, marginBottom: 6, color: "#1e3a8a" }}>
                    色谱峰表 CSV/TSV 批量粘贴 (Name, tR, wb, w0.5, w0.05, f0.05)
                  </div>
                  <textarea
                    rows={5}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="hplc-peaks-csv-input"
                    value={peaksCsv}
                    onChange={(e) => setPeaksCsv(e.target.value)}
                  />
                </div>
                <div style={sectionBoxStyle}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                      Van Deemter 线速度实验点 CSV/TSV (u [mm/s], H [μm])
                    </span>
                    <label style={{ fontSize: 11.5, display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <input
                        type="checkbox"
                        checked={clampEddy}
                        onChange={(e) => setClampEddy(e.target.checked)}
                      />
                      <span>约束 A ≥ 0 (Golay)</span>
                    </label>
                  </div>
                  <textarea
                    rows={5}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="hplc-vandeemter-csv-input"
                    value={vanDeemterCsv}
                    onChange={(e) => setVanDeemterCsv(e.target.value)}
                  />
                </div>
              </div>

              {hplcEval.error && (
                <div className="spec-notice-bar" data-error="true">
                  <span>计算提示：{hplcEval.error}</span>
                </div>
              )}

              {/* KPI Metric Cards */}
              <div className="spec-kpi-grid" data-testid="hplc-kpi-grid">
                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">最小临界峰对分离度 Rs,min</div>
                  <div className="spec-kpi-value">
                    {hplcEval.suitability?.minimumResolution !== null &&
                    hplcEval.suitability?.minimumResolution !== undefined
                      ? hplcEval.suitability.minimumResolution.toFixed(2)
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    {hplcEval.suitability?.allBaselineResolved
                      ? "全部相邻峰实现基线分离 (Rs ≥ 1.5)"
                      : "存在重叠临界峰对 (Rs < 1.5)"}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">达标所需理论塔板数 N_req</div>
                  <div className="spec-kpi-value">
                    {hplcEval.criticalRequiredPlates !== null
                      ? Math.ceil(hplcEval.criticalRequiredPlates).toLocaleString("en-US")
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    Purnell 方程反演临界峰对达到 Rs = {targetResolution.toFixed(1)}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">Van Deemter 最优线速度 u_opt</div>
                  <div className="spec-kpi-value">
                    {hplcEval.vanDeemter ? `${hplcEval.vanDeemter.uOpt.toFixed(2)} mm/s` : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    {hplcEval.vanDeemter
                      ? `H_min = ${hplcEval.vanDeemter.hMin.toFixed(2)} μm · N_max = ${Math.round(hplcEval.vanDeemter.maxTheoreticalPlates ?? 0).toLocaleString("en-US")}`
                      : "需至少 3 个不同线速度点"}
                  </div>
                </div>

                <div className="spec-kpi-card">
                  <div className="spec-kpi-label">最优体积流速 F_opt</div>
                  <div className="spec-kpi-value">
                    {hplcEval.optimalFlowMlMin !== null
                      ? `${hplcEval.optimalFlowMlMin.toFixed(3)} mL/min`
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    {hplcEval.operatingVelocityMmSec !== null
                      ? `当前操作线速度 u = ${hplcEval.operatingVelocityMmSec.toFixed(2)} mm/s`
                      : "基于柱内径与总孔隙率换算"}
                  </div>
                </div>
              </div>

              {/* Van Deemter SVG Plot via safe <img> data URI */}
              {hplcEval.vanDeemter && (
                <div style={sectionBoxStyle}>
                  <img
                    alt="Van Deemter H(u) plate-height kinetic optimization curve"
                    data-testid="van-deemter-svg-img"
                    src={toSvgDataUri(
                      buildVanDeemterSvg(
                        hplcEval.vdPoints,
                        hplcEval.vanDeemter,
                        hplcEval.operatingVelocityMmSec ?? undefined,
                      ),
                    )}
                    style={{ width: "100%", maxHeight: 280, objectFit: "contain", display: "block" }}
                  />
                </div>
              )}

              {/* Suitability Tables */}
              {hplcEval.suitability && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))", gap: 12 }}>
                  <div style={{ ...sectionBoxStyle, overflowX: "auto" }}>
                    <div style={{ fontSize: 12.2, fontWeight: 640, marginBottom: 8, color: "#0f172a" }}>
                      单峰柱效与 USP 拖尾因子审计表
                    </div>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.8 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left", color: "#475569" }}>
                          <th style={{ padding: "5px 6px" }}>组分</th>
                          <th style={{ padding: "5px 6px" }}>tR</th>
                          <th style={{ padding: "5px 6px" }}>k&apos;</th>
                          <th style={{ padding: "5px 6px" }}>塔板数 N</th>
                          <th style={{ padding: "5px 6px" }}>HETP (μm)</th>
                          <th style={{ padding: "5px 6px" }}>拖尾 T_f</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hplcEval.suitability.peaks.map((pk, idx) => (
                          <tr key={pk.name ?? idx} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "5px 6px", fontWeight: 600 }}>{pk.name ?? `Peak ${idx + 1}`}</td>
                            <td style={{ padding: "5px 6px" }}>{pk.retentionTime.toFixed(2)}</td>
                            <td style={{ padding: "5px 6px" }}>{pk.retentionFactor.toFixed(2)}</td>
                            <td style={{ padding: "5px 6px" }}>{Math.round(pk.theoreticalPlatesPrimary).toLocaleString("en-US")}</td>
                            <td style={{ padding: "5px 6px" }}>{pk.hetpUm !== undefined ? pk.hetpUm.toFixed(2) : "—"}</td>
                            <td style={{ padding: "5px 6px" }}>
                              {pk.uspTailingFactor !== undefined
                                ? `${pk.uspTailingFactor.toFixed(2)} (${pk.meetsUspTailingSuitability ? "合格" : "超标"})`
                                : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div style={{ ...sectionBoxStyle, overflowX: "auto" }}>
                    <div style={{ fontSize: 12.2, fontWeight: 640, marginBottom: 8, color: "#0f172a" }}>
                      相邻峰对选择性 α 与分离度 Rs 审计表
                    </div>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.8 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left", color: "#475569" }}>
                          <th style={{ padding: "5px 6px" }}>相邻峰对</th>
                          <th style={{ padding: "5px 6px" }}>α</th>
                          <th style={{ padding: "5px 6px" }}>实测 Rs</th>
                          <th style={{ padding: "5px 6px" }}>Purnell Rs</th>
                          <th style={{ padding: "5px 6px" }}>USP 判定</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hplcEval.suitability.adjacentPairs.map((pair, idx) => (
                          <tr key={idx} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                              {pair.earlyPeakName ?? "P1"} / {pair.latePeakName ?? "P2"}
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {pair.selectivityAlpha !== null ? pair.selectivityAlpha.toFixed(3) : "—"}
                            </td>
                            <td style={{ padding: "5px 6px", fontWeight: 650 }}>
                              {pair.resolutionPrimary.toFixed(2)}
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              {pair.purnellTheoreticalResolution !== undefined
                                ? pair.purnellTheoreticalResolution.toFixed(2)
                                : "—"}
                            </td>
                            <td style={{ padding: "5px 6px" }}>
                              <span
                                className={`spec-badge ${
                                  pair.meetsUspSuitabilityResolution
                                    ? "spec-badge-green"
                                    : pair.baselineResolved
                                      ? "spec-badge-warn"
                                      : "spec-badge-danger"
                                }`}
                              >
                                {pair.meetsUspSuitabilityResolution
                                  ? "Rs ≥ 2.0 达标"
                                  : pair.baselineResolved
                                    ? "1.5 ≤ Rs < 2.0"
                                    : "Rs < 1.5 未基线分离"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: Chiral Kinetic Resolution Kagan s-Factor, %ee & ΔΔG‡
             ================================================================ */}
          {activeTab === "chiral-kagan" && (
            <div data-testid="subtab-chiral-kagan" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 1-Click Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                  一键加载不对称催化算例:
                </span>
                {CHIRAL_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`spec-btn ${chiralPresetId === p.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`chiral-preset-${p.id}`}
                    onClick={() => loadChiralPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Kagan Inputs */}
              <div className="spec-form-grid" style={sectionBoxStyle}>
                <label className="spec-field">
                  <span>转化率 c % (双 ee 模式可留空)</span>
                  <input
                    type="text"
                    className="spec-input"
                    placeholder="如 51.2 或留空自动解算"
                    value={kaganConversionInput}
                    onChange={(e) => setKaganConversionInput(e.target.value)}
                  />
                </label>
                <label className="spec-field">
                  <span>回收底物 ee_S (%)</span>
                  <input
                    type="text"
                    className="spec-input"
                    placeholder="0 - 100"
                    value={kaganEeSubInput}
                    onChange={(e) => setKaganEeSubInput(e.target.value)}
                  />
                </label>
                <label className="spec-field">
                  <span>生成产物 ee_P (%)</span>
                  <input
                    type="text"
                    className="spec-input"
                    placeholder="0 - 100 或留空"
                    value={kaganEeProdInput}
                    onChange={(e) => setKaganEeProdInput(e.target.value)}
                  />
                </label>
                <label className="spec-field">
                  <span>反应温度 T (°C)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="5"
                    value={kaganTempC}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > -270) setKaganTempC(v);
                    }}
                  />
                </label>
                <label className="spec-field">
                  <span>目标底物淬灭 ee_S,target (%)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.5"
                    min="50"
                    max="99.9"
                    value={targetSubstrateEePct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0 && v < 100) setTargetSubstrateEePct(v);
                    }}
                  />
                </label>
              </div>

              {/* Chiral Peak Integration CSV + Polarimetry */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
                <div style={sectionBoxStyle}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                      手性色谱双峰积分面积粘贴 (Label, PeakArea)
                    </span>
                    {chiralEval.peakAreaAnalysis && (
                      <button
                        type="button"
                        className="spec-btn"
                        onClick={() =>
                          setKaganEeSubInput(chiralEval.peakAreaAnalysis!.eePercent.toFixed(2))
                        }
                      >
                        带入 ee_S ({chiralEval.peakAreaAnalysis.eePercent.toFixed(2)}%)
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="chiral-peaks-csv-input"
                    value={chiralPeaksCsv}
                    onChange={(e) => setChiralPeaksCsv(e.target.value)}
                  />
                  {chiralEval.peakAreaAnalysis && (
                    <div style={{ marginTop: 6, fontSize: 11.8, color: "#334155" }}>
                      实测积分: <strong>{chiralEval.peakAreaAnalysis.eePercent.toFixed(2)}% ee</strong> ·{" "}
                      e.r. = <strong>{chiralEval.peakAreaAnalysis.formattedPercentRatio}</strong> (主构型:{" "}
                      {chiralEval.peakAreaAnalysis.majorEnantiomer})
                    </div>
                  )}
                </div>

                <div style={sectionBoxStyle}>
                  <div style={{ fontSize: 12, fontWeight: 620, marginBottom: 6, color: "#1e3a8a" }}>
                    Biot 比旋光度 [α]_D 与 Horeau 非线性旋光偏差核查
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                    <label className="spec-field">
                      <span>α_obs (°)</span>
                      <input
                        type="number"
                        className="spec-input"
                        step="0.05"
                        value={obsRotationDeg}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) setObsRotationDeg(v);
                        }}
                      />
                    </label>
                    <label className="spec-field">
                      <span>c (g/100mL)</span>
                      <input
                        type="number"
                        className="spec-input"
                        step="0.1"
                        min="0.01"
                        value={concGPer100Ml}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v > 0) setConcGPer100Ml(v);
                        }}
                      />
                    </label>
                    <label className="spec-field">
                      <span>纯品 [α]_max</span>
                      <input
                        type="number"
                        className="spec-input"
                        step="1"
                        value={refPureRotation}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) setRefPureRotation(v);
                        }}
                      />
                    </label>
                  </div>
                  {chiralEval.polarimetry && (
                    <div style={{ marginTop: 8, fontSize: 11.8, color: "#1e293b" }}>
                      <div>
                        ACS 格式: <code>{chiralEval.polarimetry.acsFormattedCitation}</code>
                      </div>
                      {chiralEval.polarimetry.opticalPurityPercent !== undefined && (
                        <div style={{ marginTop: 3 }}>
                          光学纯度 %op = {chiralEval.polarimetry.opticalPurityPercent.toFixed(2)}%
                          {chiralEval.polarimetry.horeauDeviationPercent !== undefined && (
                            <span>
                              {" "}· Horeau 偏差 (%op − %ee) ={" "}
                              <strong>
                                {chiralEval.polarimetry.horeauDeviationPercent >= 0 ? "+" : ""}
                                {chiralEval.polarimetry.horeauDeviationPercent.toFixed(2)}%
                              </strong>
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {chiralEval.error && (
                <div className="spec-notice-bar" data-error="true">
                  <span>动力学拆分提示：{chiralEval.error}</span>
                </div>
              )}

              {/* KPI Cards */}
              {chiralEval.kagan && (
                <>
                  <div className="spec-kpi-grid" data-testid="chiral-kpi-grid">
                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">Kagan 选择性因子 s = k_fast / k_slow</div>
                      <div className="spec-kpi-value">
                        {Number.isFinite(chiralEval.kagan.sFactor)
                          ? chiralEval.kagan.sFactor.toFixed(1)
                          : "∞"}
                      </div>
                      <div className="spec-kpi-note">
                        等级: {chiralEval.kagan.selectivityTier} · 模式: {chiralEval.kagan.mode}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">活化自由能差 ΔΔG‡ ({kaganTempC} °C)</div>
                      <div className="spec-kpi-value">
                        {Number.isFinite(chiralEval.kagan.deltaDeltaGKcalPerMol)
                          ? `${chiralEval.kagan.deltaDeltaGKcalPerMol.toFixed(2)} kcal/mol`
                          : "∞"}
                      </div>
                      <div className="spec-kpi-note">
                        {Number.isFinite(chiralEval.kagan.deltaDeltaGKjPerMol)
                          ? `${chiralEval.kagan.deltaDeltaGKjPerMol.toFixed(2)} kJ/mol (RT·ln s)`
                          : "理想绝对立体选择性"}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">反应转化率与对映体比例</div>
                      <div className="spec-kpi-value">
                        c = {chiralEval.kagan.conversionPercent.toFixed(2)}%
                      </div>
                      <div className="spec-kpi-note">
                        底物 e.r. {chiralEval.kagan.erSubstrate.formattedPercentRatio} · 产物 e.r.{" "}
                        {chiralEval.kagan.erProduct.formattedPercentRatio}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">
                        达到 {targetSubstrateEePct.toFixed(1)}% ee_S 所需转化率
                      </div>
                      <div className="spec-kpi-value">
                        {chiralEval.targetQuench
                          ? `${chiralEval.targetQuench.conversionPercent.toFixed(2)}%`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {chiralEval.targetQuench
                          ? `理论最高回收收率 ${chiralEval.targetQuench.recoveredSubstrateMaxYieldPercent.toFixed(2)}%`
                          : "需 s > 1"}
                        {chiralEval.targetProductWindow
                          ? ` · 产物高 ee 窗口 c ≤ ${chiralEval.targetProductWindow.conversionPercent.toFixed(1)}%`
                          : ""}
                      </div>
                    </div>
                  </div>

                  {chiralEval.kagan.massBalanceAudit && (
                    <div
                      style={{
                        ...sectionBoxStyle,
                        borderColor: chiralEval.kagan.massBalanceAudit.isMassBalanceConsistent
                          ? "rgba(5,150,105,0.3)"
                          : "rgba(220,38,38,0.35)",
                        background: chiralEval.kagan.massBalanceAudit.isMassBalanceConsistent
                          ? "rgba(236,253,245,0.85)"
                          : "rgba(254,242,242,0.9)",
                        fontSize: 12,
                      }}
                    >
                      <strong>超定对映体质量守恒审计:</strong> 实测转化率{" "}
                      {(chiralEval.kagan.massBalanceAudit.measuredConversion * 100).toFixed(2)}% vs
                      双 ee 理论转化率 c_Kagan ={" "}
                      {(chiralEval.kagan.massBalanceAudit.inferredConversionFromDualEe * 100).toFixed(2)}%
                      (偏差 |Δc| ={" "}
                      {(chiralEval.kagan.massBalanceAudit.conversionDiscrepancy * 100).toFixed(2)}%) —{" "}
                      <strong>
                        {chiralEval.kagan.massBalanceAudit.isMassBalanceConsistent
                          ? "质量守恒自洽通过"
                          : "超出容差：请检查副反应消旋化或内标定量偏差"}
                      </strong>
                    </div>
                  )}

                  <div style={sectionBoxStyle}>
                    <img
                      alt="Kagan kinetic resolution substrate and product ee vs conversion profile"
                      data-testid="kagan-profile-svg-img"
                      src={toSvgDataUri(
                        buildKaganProfileSvg(chiralEval.kagan, chiralEval.targetQuench),
                      )}
                      style={{ width: "100%", maxHeight: 265, objectFit: "contain", display: "block" }}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: Catalyst ICP-OES/MS Metal Loading & Filtrate Leaching
             ================================================================ */}
          {activeTab === "icp-leaching" && (
            <div data-testid="subtab-icp-leaching" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 1-Click Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                  一键加载催化剂消解/溶出算例:
                </span>
                {ICP_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`spec-btn ${icpPresetId === p.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`icp-preset-${p.id}`}
                    onClick={() => loadIcpPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Structured Form Inputs */}
              <div className="spec-form-grid" style={sectionBoxStyle}>
                <label className="spec-field">
                  <span>消解称样量 (mg) &amp; 容量瓶 (mL)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="0.5"
                      min="0.1"
                      value={digestedMassMg}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setDigestedMassMg(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="5"
                      min="1"
                      value={flaskVolumeMl}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setFlaskVolumeMl(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>含水率失重 (wt%) &amp; 消解稀释倍数</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="0.2"
                      min="0"
                      max="95"
                      value={moistureLossPct}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0 && v < 100) setMoistureLossPct(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="1"
                      min="1"
                      value={digestionDf}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 1) setDigestionDf(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>反应器投料催化剂 (mg) &amp; 滤液总体积 (mL)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="1"
                      min="0.1"
                      value={reactorCatalystMg}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setReactorCatalystMg(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="5"
                      min="1"
                      value={filtrateVolumeMl}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setFiltrateVolumeMl(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>滤液稀释倍数 &amp; 有机产物质量 (mg)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="1"
                      min="1"
                      value={filtrateDf}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 1) setFiltrateDf(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="10"
                      min="0"
                      value={isolatedProductMg}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0) setIsolatedProductMg(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>回收废催化剂干重 (mg, 可选)</span>
                  <input
                    type="text"
                    className="spec-input"
                    placeholder="留空则按扣除溶出估算"
                    value={recoveredSpentDryMg}
                    onChange={(e) => setRecoveredSpentDryMg(e.target.value)}
                  />
                </label>
              </div>

              {/* CSV/TSV Channel Pastes */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
                <div style={sectionBoxStyle}>
                  <div style={{ fontSize: 12, fontWeight: 620, marginBottom: 6, color: "#1e3a8a" }}>
                    新鲜催化剂消解 ICP 通道 CSV (Element, Readings(;), Unit, Blank, DF, NominalWt%)
                  </div>
                  <textarea
                    rows={4}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="icp-fresh-csv-input"
                    value={freshAnalytesCsv}
                    onChange={(e) => setFreshAnalytesCsv(e.target.value)}
                  />
                </div>
                <div style={sectionBoxStyle}>
                  <div style={{ fontSize: 12, fontWeight: 620, marginBottom: 6, color: "#1e3a8a" }}>
                    反应后滤液溶出与废催化剂 CSV (Element, Reading, Unit, Blank, DF, SpentWt%)
                  </div>
                  <textarea
                    rows={4}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="icp-filtrate-csv-input"
                    value={filtrateAnalytesCsv}
                    onChange={(e) => setFiltrateAnalytesCsv(e.target.value)}
                  />
                </div>
              </div>

              {icpEval.error && (
                <div className="spec-notice-bar" data-error="true">
                  <span>ICP 计算提示：{icpEval.error}</span>
                </div>
              )}

              {icpEval.result && (
                <>
                  {icpEval.result.warnings.length > 0 && (
                    <div className="spec-notice-bar">
                      <span>QC 审计提醒：{icpEval.result.warnings.join(" | ")}</span>
                    </div>
                  )}

                  <div className="spec-kpi-grid" data-testid="icp-kpi-grid">
                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">总干基金属负载量</div>
                      <div className="spec-kpi-value">
                        {icpEval.result.freshLoading.totalMetalWtPercent.toFixed(2)} wt%
                      </div>
                      <div className="spec-kpi-note">
                        总活性位点密度 {icpEval.result.freshLoading.totalMetalMolarLoadingMmolPerG.toFixed(3)} mmol/g
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">新鲜催化剂原子化学计量</div>
                      <div className="spec-kpi-value">
                        {icpEval.result.freshLoading.stoichiometry.empiricalAtomicFormula || "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {icpEval.result.freshLoading.stoichiometry.primaryM1M2
                          ? `${icpEval.result.freshLoading.stoichiometry.primaryM1M2.formattedM1Normalized}${
                              icpEval.result.freshLoading.stoichiometry.primaryM1M2.integerApprox
                                ? ` (约 ${icpEval.result.freshLoading.stoichiometry.primaryM1M2.integerApprox.label})`
                                : ""
                            }`
                          : "单金属体系"}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">总金属滤液溶出率</div>
                      <div className="spec-kpi-value">
                        {icpEval.result.leaching.overallPercentTotalMetalLeached !== null
                          ? `${icpEval.result.leaching.overallPercentTotalMetalLeached.toFixed(2)}%`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        溶出后推算计量:{" "}
                        {icpEval.result.leaching.predictedResidualStoichiometry.empiricalAtomicFormula || "—"}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">产物最大残留重金属 (API)</div>
                      <div className="spec-kpi-value">
                        {(() => {
                          const ppms = icpEval.result.leaching.analytes
                            .map((a) => a.maxProductContaminationPpm)
                            .filter((v): v is number => v !== null);
                          return ppms.length > 0
                            ? `${Math.max(...ppms).toFixed(1)} ppm`
                            : "—";
                        })()}
                      </div>
                      <div className="spec-kpi-note">
                        溶出总金属质量 {(icpEval.result.leaching.totalLeachedMetalMassMg * 1000).toFixed(2)} μg
                      </div>
                    </div>
                  </div>

                  <div style={sectionBoxStyle}>
                    <img
                      alt="Catalyst fresh vs post-reaction metal wt% loading and leaching comparison"
                      data-testid="icp-balance-svg-img"
                      src={toSvgDataUri(buildIcpMassBalanceSvg(icpEval.result))}
                      style={{ width: "100%", maxHeight: 230, objectFit: "contain", display: "block" }}
                    />
                  </div>

                  <div style={{ ...sectionBoxStyle, overflowX: "auto" }}>
                    <div style={{ fontSize: 12.2, fontWeight: 640, marginBottom: 8, color: "#0f172a" }}>
                      多元素 ICP 消解负载、滤液溶出与三向质量守恒明细表
                    </div>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.8 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left", color: "#475569" }}>
                          <th style={{ padding: "5px 6px" }}>元素</th>
                          <th style={{ padding: "5px 6px" }}>干基负载 (wt%)</th>
                          <th style={{ padding: "5px 6px" }}>摩尔密度 (μmol/g)</th>
                          <th style={{ padding: "5px 6px" }}>原子占比 (at%)</th>
                          <th style={{ padding: "5px 6px" }}>滤液溶出率</th>
                          <th style={{ padding: "5px 6px" }}>产物残留 (ppm)</th>
                          <th style={{ padding: "5px 6px" }}>三向质量闭合</th>
                        </tr>
                      </thead>
                      <tbody>
                        {icpEval.result.freshLoading.analytes.map((fresh, idx) => {
                          const leach = icpEval.result!.leaching.analytes[idx];
                          return (
                            <tr key={fresh.element} style={{ borderBottom: "1px solid #f1f5f9" }}>
                              <td style={{ padding: "5px 6px", fontWeight: 650 }}>{fresh.element}</td>
                              <td style={{ padding: "5px 6px" }}>
                                {fresh.wtPercent.toFixed(3)}
                                {fresh.wtPercentStdDev !== null ? ` ± ${fresh.wtPercentStdDev.toFixed(3)}` : ""}
                              </td>
                              <td style={{ padding: "5px 6px" }}>{fresh.molarLoadingUmolPerG.toFixed(1)}</td>
                              <td style={{ padding: "5px 6px" }}>{fresh.atomicPercent.toFixed(1)}%</td>
                              <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                                {leach?.percentMetalLeached !== null && leach?.percentMetalLeached !== undefined
                                  ? `${leach.percentMetalLeached.toFixed(2)}% (${leach.leachedMetalMassUg.toFixed(1)} μg)`
                                  : "—"}
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {leach?.maxProductContaminationPpm !== null &&
                                leach?.maxProductContaminationPpm !== undefined
                                  ? `${leach.maxProductContaminationPpm.toFixed(1)} ppm`
                                  : "—"}
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {leach?.massBalanceClosurePercent !== null &&
                                leach?.massBalanceClosurePercent !== undefined
                                  ? `${leach.massBalanceClosurePercent.toFixed(1)}%`
                                  : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: CHNS ±0.40% Elemental Audit & Solvate Finder
             ================================================================ */}
          {activeTab === "chns-solvate" && (
            <div data-testid="subtab-chns-solvate" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 1-Click Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                  一键加载元素微量分析算例:
                </span>
                {CHNS_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`spec-btn ${chnsPresetId === p.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`chns-preset-${p.id}`}
                    onClick={() => loadChnsPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Structured Form + Quick Paste */}
              <div className="spec-form-grid" style={sectionBoxStyle}>
                <label className="spec-field">
                  <span>目标无水化学式 (支持配位括号)</span>
                  <input
                    type="text"
                    className="spec-input"
                    data-testid="chns-formula-input"
                    value={chnsFormula}
                    onChange={(e) => setChnsFormula(e.target.value)}
                  />
                </label>
                <label className="spec-field">
                  <span>实测 %C / %H</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="text"
                      className="spec-input"
                      placeholder="%C"
                      value={measuredC}
                      onChange={(e) => setMeasuredC(e.target.value)}
                    />
                    <input
                      type="text"
                      className="spec-input"
                      placeholder="%H"
                      value={measuredH}
                      onChange={(e) => setMeasuredH(e.target.value)}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>实测 %N / %S (未测留空)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="text"
                      className="spec-input"
                      placeholder="%N"
                      value={measuredN}
                      onChange={(e) => setMeasuredN(e.target.value)}
                    />
                    <input
                      type="text"
                      className="spec-input"
                      placeholder="%S"
                      value={measuredS}
                      onChange={(e) => setMeasuredS(e.target.value)}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>合格容差 (±wt%) &amp; 最大当量</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="0.05"
                      min="0.1"
                      max="2"
                      value={chnsTolerancePct}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setChnsTolerancePct(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="0.5"
                      min="0.5"
                      max="6"
                      value={chnsMaxEq}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0.25) setChnsMaxEq(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>当量步长 &amp; 共包合溶剂数</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <select
                      className="spec-select"
                      value={String(chnsStep)}
                      onChange={(e) => setChnsStep(Number(e.target.value))}
                    >
                      <option value="0.25">0.25 eq 步长</option>
                      <option value="0.5">0.50 eq 步长</option>
                    </select>
                    <select
                      className="spec-select"
                      value={String(chnsMaxCoSolvents)}
                      onChange={(e) => setChnsMaxCoSolvents(Number(e.target.value) as 1 | 2)}
                    >
                      <option value="1">单一残留溶剂</option>
                      <option value="2">二元共溶剂/水合物</option>
                    </select>
                  </div>
                </label>
                <label className="spec-field">
                  <span>一键粘贴仪器报告行 (如 C 61.74, H 5.53, N 8.44)</span>
                  <input
                    type="text"
                    className="spec-input"
                    placeholder="粘贴 CHNS 实测行自动拆分..."
                    value={chnsPasteLine}
                    onChange={(e) => applyChnsPasteLine(e.target.value)}
                  />
                </label>
              </div>

              {/* Candidate Solvent Filter */}
              <div style={{ ...sectionBoxStyle, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                  候选结晶溶剂库:
                </span>
                {ALL_CANONICAL_SOLVENTS.map((solv) => (
                  <label
                    key={solv}
                    style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4, cursor: "pointer" }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedSolvents.includes(solv)}
                      onChange={() => toggleSolvent(solv)}
                    />
                    <span>{solv}</span>
                  </label>
                ))}
              </div>

              {chnsEval.error && (
                <div className="spec-notice-bar" data-error="true">
                  <span>CHNS 审计提示：{chnsEval.error}</span>
                </div>
              )}

              {chnsEval.report && (
                <>
                  <div className="spec-kpi-grid" data-testid="chns-kpi-grid">
                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">ACS ±{chnsEval.report.tolerancePercent.toFixed(2)}% 审计结论</div>
                      <div className="spec-kpi-value" style={{ fontSize: 17 }}>
                        {chnsEval.report.diagnosis === "anhydrous_pass"
                          ? "无水物直接合格"
                          : chnsEval.report.diagnosis === "solvate_resolved"
                            ? "检出晶格溶剂化物"
                            : "存在未解偏差"}
                      </div>
                      <div className="spec-kpi-note">
                        共搜索 {chnsEval.report.searchedCandidateCount} 种化学计量组合
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">最优匹配化学计量式</div>
                      <div className="spec-kpi-value" style={{ fontSize: 16 }}>
                        {chnsEval.report.bestMatch.solvateFormula}
                      </div>
                      <div className="spec-kpi-note">
                        MW = {chnsEval.report.bestMatch.evaluation.molarMass.toFixed(2)} g/mol
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">最大绝对误差 max |Δ%|</div>
                      <div className="spec-kpi-value">
                        {chnsEval.report.bestMatch.evaluation.maxAbsDelta.toFixed(2)}%
                      </div>
                      <div className="spec-kpi-note">
                        无水物 max |Δ%| = {chnsEval.report.anhydrous.maxAbsDelta.toFixed(2)}%
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">晶格溶剂质量分数 (TGA 互验)</div>
                      <div className="spec-kpi-value">
                        {chnsEval.report.bestMatch.totalSolventWeightPercent.toFixed(2)} wt%
                      </div>
                      <div className="spec-kpi-note">
                        可与热重 TGA 第一失重台阶直接交叉核验
                      </div>
                    </div>
                  </div>

                  {/* Publication ACS Microanalysis String */}
                  <div
                    style={{
                      ...sectionBoxStyle,
                      background: "rgba(239,246,255,0.75)",
                      fontSize: 12.2,
                    }}
                    data-testid="chns-acs-report-box"
                  >
                    <div style={{ fontWeight: 650, color: "#1e3a8a", marginBottom: 4 }}>
                      ACS 期刊实验部分标准报道格式 (Experimental Section):
                    </div>
                    <code>{chnsEval.report.bestMatch.evaluation.acsReportText}</code>
                  </div>

                  <div style={sectionBoxStyle}>
                    <img
                      alt="CHNS elemental microanalysis residual deviation bar chart"
                      data-testid="chns-residual-svg-img"
                      src={toSvgDataUri(buildChnsResidualSvg(chnsEval.report))}
                      style={{ width: "100%", maxHeight: 220, objectFit: "contain", display: "block" }}
                    />
                  </div>

                  <div style={{ ...sectionBoxStyle, overflowX: "auto" }}>
                    <div style={{ fontSize: 12.2, fontWeight: 640, marginBottom: 8, color: "#0f172a" }}>
                      候选残留溶剂化物排序表 (按 Chebyshev max |Δ%| 升序)
                    </div>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.8 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left", color: "#475569" }}>
                          <th style={{ padding: "5px 6px" }}>排名</th>
                          <th style={{ padding: "5px 6px" }}>候选溶剂化物化学式</th>
                          <th style={{ padding: "5px 6px" }}>溶剂 wt%</th>
                          <th style={{ padding: "5px 6px" }}>max |Δ%|</th>
                          <th style={{ padding: "5px 6px" }}>RMSE</th>
                          <th style={{ padding: "5px 6px" }}>判定</th>
                        </tr>
                      </thead>
                      <tbody>
                        {chnsEval.report.topCandidates.map((cand) => (
                          <tr key={cand.solvateFormula} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "5px 6px" }}>#{cand.rank}</td>
                            <td style={{ padding: "5px 6px", fontWeight: 600 }}>{cand.solvateFormula}</td>
                            <td style={{ padding: "5px 6px" }}>{cand.totalSolventWeightPercent.toFixed(2)}%</td>
                            <td style={{ padding: "5px 6px", fontWeight: 650 }}>{cand.evaluation.maxAbsDelta.toFixed(2)}%</td>
                            <td style={{ padding: "5px 6px" }}>{cand.evaluation.rmse.toFixed(3)}%</td>
                            <td style={{ padding: "5px 6px" }}>
                              <span
                                className={`spec-badge ${
                                  cand.evaluation.passesTolerance ? "spec-badge-green" : "spec-badge-warn"
                                }`}
                              >
                                {cand.evaluation.passesTolerance ? "通过 ±0.40%" : "超差"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 5: TGA/DTG Multi-Stage Pyrolysis & Kissinger Ea
             ================================================================ */}
          {activeTab === "tga-kissinger" && (
            <div data-testid="subtab-tga-kissinger" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 1-Click Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 620, color: "#1e3a8a" }}>
                  一键加载热重与热解动力学算例:
                </span>
                {TGA_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`spec-btn ${tgaPresetId === p.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`tga-preset-${p.id}`}
                    onClick={() => loadTgaPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Controls */}
              <div className="spec-form-grid" style={sectionBoxStyle}>
                <label className="spec-field">
                  <span>DTG 平滑微分算法</span>
                  <select
                    className="spec-select"
                    value={tgaSmoothing}
                    onChange={(e) => setTgaSmoothing(e.target.value as TgaSmoothingMethod)}
                  >
                    <option value="savitzky-golay">Savitzky-Golay 二阶局部多项式</option>
                    <option value="tricube-poly2">Tricube 加权鲁棒局部多项式</option>
                    <option value="none">原始有限差分 (无平滑)</option>
                  </select>
                </label>
                <label className="spec-field">
                  <span>窗口点数 &amp; 最小台阶失重 (wt%)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      step="2"
                      min="3"
                      max="25"
                      value={tgaWindow}
                      onChange={(e) => {
                        const v = Math.round(Number(e.target.value));
                        if (Number.isFinite(v) && v >= 3) setTgaWindow(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      step="0.5"
                      min="0.2"
                      max="20"
                      value={tgaMinLossPct}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 0.1) setTgaMinLossPct(v);
                      }}
                    />
                  </div>
                </label>
                <label className="spec-field">
                  <span>单曲线升温速率 β (K/min)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="1"
                    min="0.5"
                    value={tgaHeatingRate}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setTgaHeatingRate(v);
                    }}
                  />
                </label>
                <label className="spec-field">
                  <span>Coats-Redfern 分析目标台阶</span>
                  <select
                    className="spec-select"
                    value={String(selectedStepIdx)}
                    onChange={(e) => setSelectedStepIdx(Number(e.target.value))}
                  >
                    {(tgaEval.analysis?.steps ?? []).map((st, idx) => (
                      <option key={st.stepNumber} value={String(idx)}>
                        Step {st.stepNumber} (T_max = {st.T_max.toFixed(1)} °C, Δm = {st.deltaMassPercent.toFixed(1)}%)
                      </option>
                    ))}
                    {(!tgaEval.analysis || tgaEval.analysis.steps.length === 0) && (
                      <option value="0">自动检出台阶 #1</option>
                    )}
                  </select>
                </label>
                <label className="spec-field">
                  <span>Kissinger 峰值温度 T_p 单位</span>
                  <select
                    className="spec-select"
                    value={kissingerUnit}
                    onChange={(e) => setKissingerUnit(e.target.value as TemperatureUnit)}
                  >
                    <option value="C">摄氏度 (°C)</option>
                    <option value="K">开尔文 (K)</option>
                  </select>
                </label>
              </div>

              {/* CSV/TSV Pastes */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
                <div style={sectionBoxStyle}>
                  <div style={{ fontSize: 12, fontWeight: 620, marginBottom: 6, color: "#1e3a8a" }}>
                    TGA 热重曲线 CSV/TSV 粘贴 (Temperature [°C], Mass [wt%])
                  </div>
                  <textarea
                    rows={5}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="tga-curve-csv-input"
                    value={tgaCurveCsv}
                    onChange={(e) => setTgaCurveCsv(e.target.value)}
                  />
                </div>
                <div style={sectionBoxStyle}>
                  <div style={{ fontSize: 12, fontWeight: 620, marginBottom: 6, color: "#1e3a8a" }}>
                    多升温速率 Kissinger 峰值表 CSV/TSV (β [K/min], T_p [°{kissingerUnit}])
                  </div>
                  <textarea
                    rows={5}
                    className="spec-input"
                    style={{ width: "100%", fontFamily: "monospace", fontSize: 11.5 }}
                    data-testid="tga-kissinger-csv-input"
                    value={kissingerCsv}
                    onChange={(e) => setKissingerCsv(e.target.value)}
                  />
                </div>
              </div>

              {tgaEval.error && (
                <div className="spec-notice-bar" data-error="true">
                  <span>TGA/Kissinger 提示：{tgaEval.error}</span>
                </div>
              )}

              {tgaEval.analysis && (
                <>
                  <div className="spec-kpi-grid" data-testid="tga-kpi-grid">
                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">识别失重台阶与残余灰分</div>
                      <div className="spec-kpi-value">
                        {tgaEval.analysis.steps.length} 个台阶
                      </div>
                      <div className="spec-kpi-note">
                        总失重 {tgaEval.analysis.totalMassLossPercent.toFixed(2)}% · 残余灰分{" "}
                        {tgaEval.analysis.residualAshPercent.toFixed(2)} wt%
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">Kissinger 表观活化能 Ea</div>
                      <div className="spec-kpi-value">
                        {tgaEval.kissinger
                          ? `${tgaEval.kissinger.activationEnergyKjPerMol.toFixed(2)} kJ/mol`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {tgaEval.kissinger
                          ? `± ${tgaEval.kissinger.activationEnergyStdErrKjPerMol.toFixed(2)} kJ/mol · R² = ${tgaEval.kissinger.rSquared.toFixed(5)}`
                          : "需至少 2 组升温速率"}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">Kissinger 指前因子 A</div>
                      <div className="spec-kpi-value">
                        {tgaEval.kissinger
                          ? `${tgaEval.kissinger.preExponentialPerSecond.toExponential(2)} s⁻¹`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {tgaEval.kissinger
                          ? `ln(A [s⁻¹]) = ${tgaEval.kissinger.lnPreExponentialPerSecond.toFixed(2)}`
                          : "一级反应截距标定"}
                      </div>
                    </div>

                    <div className="spec-kpi-card">
                      <div className="spec-kpi-label">Coats-Redfern 最优固态机理</div>
                      <div className="spec-kpi-value">
                        {tgaEval.coatsRedfern[0]
                          ? `${tgaEval.coatsRedfern[0].mechanism} (${tgaEval.coatsRedfern[0].activationEnergyKjPerMol.toFixed(1)} kJ/mol)`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {tgaEval.coatsRedfern[0]
                          ? `R² = ${tgaEval.coatsRedfern[0].rSquared.toFixed(5)} (α ∈ [0.1, 0.9])`
                          : "单曲线积分动力学筛选"}
                      </div>
                    </div>
                  </div>

                  {/* Dual SVG Charts */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12 }}>
                    <div style={sectionBoxStyle}>
                      <img
                        alt="TGA mass percent and DTG derivative thermogravimetry segmentation plot"
                        data-testid="tga-dtg-svg-img"
                        src={toSvgDataUri(buildTgaDtgSvg(tgaEval.analysis))}
                        style={{ width: "100%", maxHeight: 255, objectFit: "contain", display: "block" }}
                      />
                    </div>
                    {tgaEval.kissinger && (
                      <div style={sectionBoxStyle}>
                        <img
                          alt="Kissinger multi-heating-rate activation energy linear regression plot"
                          data-testid="kissinger-svg-img"
                          src={toSvgDataUri(buildKissingerSvg(tgaEval.kissinger))}
                          style={{ width: "100%", maxHeight: 255, objectFit: "contain", display: "block" }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Segmented Steps & Coats-Redfern Mechanism Tables */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))", gap: 12 }}>
                    <div style={{ ...sectionBoxStyle, overflowX: "auto" }}>
                      <div style={{ fontSize: 12.2, fontWeight: 640, marginBottom: 8, color: "#0f172a" }}>
                        ASTM E2550 / ISO 11358 多阶热解失重特征温度表
                      </div>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.8 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left", color: "#475569" }}>
                            <th style={{ padding: "5px 6px" }}>台阶</th>
                            <th style={{ padding: "5px 6px" }}>T_onset (°C)</th>
                            <th style={{ padding: "5px 6px" }}>T_max (°C)</th>
                            <th style={{ padding: "5px 6px" }}>T_endset (°C)</th>
                            <th style={{ padding: "5px 6px" }}>失重 Δm (wt%)</th>
                            <th style={{ padding: "5px 6px" }}>峰值速率 (%/K)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tgaEval.analysis.steps.map((st) => (
                            <tr key={st.stepNumber} style={{ borderBottom: "1px solid #f1f5f9" }}>
                              <td style={{ padding: "5px 6px", fontWeight: 650 }}>Step {st.stepNumber}</td>
                              <td style={{ padding: "5px 6px" }}>{st.T_onset.toFixed(1)}</td>
                              <td style={{ padding: "5px 6px", fontWeight: 600 }}>{st.T_max.toFixed(1)}</td>
                              <td style={{ padding: "5px 6px" }}>{st.T_endset.toFixed(1)}</td>
                              <td style={{ padding: "5px 6px", fontWeight: 650 }}>{st.deltaMassPercent.toFixed(2)}%</td>
                              <td style={{ padding: "5px 6px" }}>{st.maxDtgRatePercentPerK.toFixed(3)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {tgaEval.coatsRedfern.length > 0 && (
                      <div style={{ ...sectionBoxStyle, overflowX: "auto" }}>
                        <div style={{ fontSize: 12.2, fontWeight: 640, marginBottom: 8, color: "#0f172a" }}>
                          Coats-Redfern 固态动力学机理 Top-5 拟合排名
                        </div>
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.8 }}>
                          <thead>
                            <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left", color: "#475569" }}>
                              <th style={{ padding: "5px 6px" }}>机理 g(α)</th>
                              <th style={{ padding: "5px 6px" }}>Ea (kJ/mol)</th>
                              <th style={{ padding: "5px 6px" }}>A (s⁻¹)</th>
                              <th style={{ padding: "5px 6px" }}>R²</th>
                            </tr>
                          </thead>
                          <tbody>
                            {tgaEval.coatsRedfern.slice(0, 5).map((cr) => (
                              <tr key={cr.mechanism} style={{ borderBottom: "1px solid #f1f5f9" }}>
                                <td style={{ padding: "5px 6px", fontWeight: 650 }}>{cr.mechanism}</td>
                                <td style={{ padding: "5px 6px" }}>{cr.activationEnergyKjPerMol.toFixed(2)}</td>
                                <td style={{ padding: "5px 6px" }}>{cr.preExponentialPerSecond.toExponential(2)}</td>
                                <td style={{ padding: "5px 6px", fontWeight: 600 }}>{cr.rSquared.toFixed(5)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default ChromatographyAndElementalPanel;
