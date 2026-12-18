import React, { useCallback, useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import {
  AG_KALPHA1_WAVELENGTH_A,
  analyzeUnitCellCrystallography,
  CO_KALPHA1_WAVELENGTH_A,
  CU_KALPHA1_WAVELENGTH_A,
  MO_KALPHA1_WAVELENGTH_A,
  type CrystalSystem,
} from "../../../shared/scientific-engines/materials/unitCellMetricTensorDensity";
import {
  evaluatePerovskiteStability,
  scanBinaryASitePerovskiteAlloy,
  SHANNON_PEROVSKITE_IONS,
  type PerovskiteStabilityClass,
} from "../../../shared/scientific-engines/materials/perovskiteGoldschmidtBartel";
import {
  auditDftConvergenceGate,
  fitBirchMurnaghanEos,
  type CubicCellConvention,
  type EnergyVolumeDataPoint,
} from "../../../shared/scientific-engines/materials/birchMurnaghanEosDft";
import {
  convertUniversalCalibrationMolarMass,
  evaluateCarothersStepGrowth,
  evaluateGpcMolarMassDistribution,
  evaluateMarkHouwinkViscosity,
  type GpcDistributionBasis,
  type GpcIntegrationMethod,
  type GpcSliceInput,
  type MarkHouwinkUnit,
} from "../../../shared/scientific-engines/materials/polymerGpcMarkHouwink";
import {
  classifyCopolymerizationTendency,
  computeFloryFoxTg,
  fitMayoLewisReactivityRatios,
  predictCopolymerCompositionAndTg,
  solveAzeotropicFeed,
  type CopolymerCompositionDataPoint,
} from "../../../shared/scientific-engines/materials/copolymerMayoLewisFoxTg";
import {
  compareSurfaceEnergyModels,
  evaluateWettingRegimeTransition,
  PROBE_LIQUIDS,
  type ContactAngleMeasurement,
} from "../../../shared/scientific-engines/materials/surfaceEnergyOwensWendt";
import {
  computeDlvoPotentialProfile,
  computeSchulzeHardyCcc,
  REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J,
  type DlvoPotentialProfileResult,
  type EdlModel,
  type VdwModel,
} from "../../../shared/scientific-engines/materials/colloidDlvoZetaPotential";
import {
  fitAdsorptionIsothermSuite,
  type AdsorptionIsothermPoint,
} from "../../../shared/scientific-engines/materials/adsorptionIsothermSuite";
import {
  COMMON_MEDIUM_REFRACTIVE_INDICES,
  simulatePlasmonicLsprSpectrum,
  type DielectricModelPreset,
  type MieDipoleApproximation,
  type PlasmonicMetal,
} from "../../../shared/scientific-engines/materials/plasmonicMieDrudeExtinction";
import {
  computePhotothermalRoperEfficiency,
  computeSolarEvaporationEfficiency,
  type PhotothermalTemperaturePoint,
} from "../../../shared/scientific-engines/materials/photothermalRoperEfficiency";
import {
  evaluateRobesonUpperBound,
  predictFreemanTheoreticalSlope,
  separateTimeLagDiffusivitySolubility,
  type RobesonGasPair,
} from "../../../shared/scientific-engines/materials/membranePermeabilityRobeson";
import {
  evaluateEngineeringThermoelectricCurve,
  evaluateThermoelectricState,
  type LorenzNumberModel,
  type ThermoelectricStateInput,
} from "../../../shared/scientific-engines/materials/thermoelectricZtWiedemannFranz";
import {
  analyzeStressStrainCurve,
  type LoadingMode,
  type StrainUnit,
  type StressStrainAnalysisResult,
  type StressStrainPoint,
  type StressUnit,
} from "../../../shared/scientific-engines/materials/stressStrainMechanicalCurve";

export type MaterialsSubTabId =
  | "crystallography"
  | "polymers"
  | "surfaces"
  | "plasmonic-photothermal"
  | "functional-transport";

export interface MaterialsCrystallographyPanelProps {
  /** Optional initial active sub-tab (defaults to `"crystallography"`). */
  readonly initialTab?: MaterialsSubTabId;
  /** Optional initial collapsed state (defaults to `false`). */
  readonly defaultCollapsed?: boolean;
  /** Optional custom panel header title override. */
  readonly initialTitle?: string;
}

const SUB_TABS: ReadonlyArray<{
  readonly id: MaterialsSubTabId;
  readonly shortLabel: string;
  readonly badge: string;
}> = [
  {
    id: "crystallography",
    shortLabel: "晶体学 · 钙钛矿 · DFT EOS",
    badge: "G/G* · t/τ · BM3",
  },
  {
    id: "polymers",
    shortLabel: "高分子 GPC · Mark-Houwink · 共聚 Tg",
    badge: "Mn/Mw/Đ · r₁r₂",
  },
  {
    id: "surfaces",
    shortLabel: "表面能 · 胶体 DLVO · 吸附等温线",
    badge: "OWRK · ζ · 5-Isotherm",
  },
  {
    id: "plasmonic-photothermal",
    shortLabel: "等离激元 LSPR · Roper 光热转换",
    badge: "Mie SVG · η_PT SVG",
  },
  {
    id: "functional-transport",
    shortLabel: "气体分离膜 · 热电 ZT · 应力应变",
    badge: "Robeson · ZT · UTS",
  },
];

// ============================================================================
// Pure Deterministic Text Parsers & SVG Plot Builders (Exported for Vitest)
// ============================================================================

export function parseMillerReflectionsText(
  raw: string,
): Array<readonly [number, number, number]> {
  const tokens = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const hkls: Array<readonly [number, number, number]> = [];
  for (const line of tokens) {
    const cleaned = line.replace(/[()[\]]/g, " ").trim();
    const parts = cleaned.split(/[,\t\s]+/).filter(Boolean);
    if (parts.length < 3) continue;
    const h = Number(parts[0]);
    const k = Number(parts[1]);
    const l = Number(parts[2]);
    if (
      Number.isFinite(h) &&
      Number.isFinite(k) &&
      Number.isFinite(l) &&
      !(h === 0 && k === 0 && l === 0)
    ) {
      hkls.push([h, k, l]);
    }
  }
  return hkls;
}

export function parseTwoColumnNumericText(
  raw: string,
): Array<readonly [number, number]> {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const pairs: Array<readonly [number, number]> = [];
  lines.forEach((line, idx) => {
    if (idx === 0 && /[a-zA-Z\u4e00-\u9fa5]/.test(line) && !/^[-+\d.]/.test(line)) {
      return;
    }
    const parts = line.split(/[,\t\s]+/).filter(Boolean);
    if (parts.length < 2) return;
    const x = Number(parts[0]);
    const y = Number(parts[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      pairs.push([x, y]);
    }
  });
  return pairs;
}

export function parseKMeshSeriesText(
  raw: string,
): Array<{ readonly kMesh: string; readonly totalEnergyEv: number }> {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const out: Array<{ readonly kMesh: string; readonly totalEnergyEv: number }> = [];
  for (const line of lines) {
    const parts = line.split(/[,\t]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      const energy = Number(parts[1]);
      if (/\d+\s*[xX×]\s*\d+\s*[xX×]\s*\d+/.test(parts[0]!) && Number.isFinite(energy)) {
        out.push({ kMesh: parts[0]!.replace(/\s+/g, ""), totalEnergyEv: energy });
      }
      continue;
    }
    const ws = line.split(/\s+/).filter(Boolean);
    if (ws.length >= 2) {
      const energy = Number(ws[1]);
      if (/\d+[xX×]\d+[xX×]\d+/.test(ws[0]!) && Number.isFinite(energy)) {
        out.push({ kMesh: ws[0]!, totalEnergyEv: energy });
      }
    }
  }
  return out;
}

export function parseContactAngleMeasurementsText(
  raw: string,
): ContactAngleMeasurement[] {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const list: ContactAngleMeasurement[] = [];
  for (const line of lines) {
    const idx = line.lastIndexOf(",");
    const sepIdx = idx >= 0 ? idx : line.lastIndexOf("\t");
    if (sepIdx > 0) {
      const liquid = line.slice(0, sepIdx).trim();
      const angle = Number(line.slice(sepIdx + 1).trim());
      if (liquid && Number.isFinite(angle) && angle >= 0 && angle <= 180) {
        list.push({ liquid, contactAngleDeg: angle });
      }
    }
  }
  return list;
}

export function parseThermoelectricCurveText(
  raw: string,
  lorenzModel: LorenzNumberModel = "kim",
): ThermoelectricStateInput[] {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const states: ThermoelectricStateInput[] = [];
  lines.forEach((line, idx) => {
    if (idx === 0 && /[a-zA-Z\u4e00-\u9fa5]/.test(line) && !/^[-+\d.]/.test(line)) {
      return;
    }
    const parts = line.split(/[,\t\s]+/).filter(Boolean);
    if (parts.length < 4) return;
    const temperatureK = Number(parts[0]);
    const seebeckUvPerK = Number(parts[1]);
    const electricalConductivitySPerCm = Number(parts[2]);
    const totalThermalConductivityWPerMK = Number(parts[3]);
    if (
      Number.isFinite(temperatureK) &&
      temperatureK > 0 &&
      Number.isFinite(seebeckUvPerK) &&
      Number.isFinite(electricalConductivitySPerCm) &&
      electricalConductivitySPerCm > 0 &&
      Number.isFinite(totalThermalConductivityWPerMK) &&
      totalThermalConductivityWPerMK > 0
    ) {
      states.push({
        temperatureK,
        seebeckUvPerK,
        electricalConductivitySPerCm,
        totalThermalConductivityWPerMK,
        lorenzModel,
      });
    }
  });
  return states;
}

function escapeXmlAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function toSvgDataUri(svgMarkup: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
}

export function renderDlvoBarrierSvg(
  profile: DlvoPotentialProfileResult,
  title = "DLVO Total Interaction Potential V(h) / k_B T",
): string {
  const width = 560;
  const height = 260;
  const padL = 56;
  const padR = 22;
  const padT = 36;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const filtered = profile.points.filter((p) => p.separationNm >= 0.25);
  const pts = filtered.length >= 4 ? filtered : profile.points;
  const maxH = Math.max(10, pts[pts.length - 1]?.separationNm ?? 30);
  const clampKt = (v: number) => Math.max(-25, Math.min(Math.max(30, profile.barrierHeightKt * 1.25), v));

  const yMax = Math.max(15, Math.ceil(Math.max(20, profile.barrierHeightKt * 1.2)));
  const yMin = -20;
  const ySpan = yMax - yMin;

  const sx = (h: number) => padL + Math.max(0, Math.min(1, h / maxH)) * plotW;
  const sy = (kt: number) =>
    padT + plotH - Math.max(0, Math.min(1, (clampKt(kt) - yMin) / ySpan)) * plotH;

  const buildPath = (sel: (p: (typeof pts)[number]) => number) =>
    pts
      .map((p, idx) => `${idx === 0 ? "M" : "L"} ${sx(p.separationNm).toFixed(2)} ${sy(sel(p)).toFixed(2)}`)
      .join(" ");

  const zeroY = sy(0).toFixed(1);
  const barrierMarker =
    profile.hasEnergyBarrier && profile.barrierSeparationNm !== null
      ? `<circle cx="${sx(profile.barrierSeparationNm).toFixed(2)}" cy="${sy(profile.barrierHeightKt).toFixed(2)}" r="4.5" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.4" />`
      : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <text x="${padL}" y="22" font-size="12.5" font-weight="700" font-family="system-ui, sans-serif" fill="#0f172a">${escapeXmlAttr(title)}</text>
  <line x1="${padL}" y1="${zeroY}" x2="${padL + plotW}" y2="${zeroY}" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1.1" />
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1.1" />
  <path d="${buildPath((p) => p.vdwKt)}" fill="none" stroke="#dc2626" stroke-width="1.4" stroke-dasharray="4 3" />
  <path d="${buildPath((p) => p.edlKt)}" fill="none" stroke="#059669" stroke-width="1.4" stroke-dasharray="3 3" />
  <path d="${buildPath((p) => p.totalDlvoKt)}" fill="none" stroke="#2563eb" stroke-width="2.3" />
  ${barrierMarker}
  <text x="${padL - 8}" y="${Number(zeroY) + 4}" text-anchor="end" font-size="10" font-family="system-ui, sans-serif" fill="#475569">0</text>
  <text x="${padL - 8}" y="${padT + 8}" text-anchor="end" font-size="10" font-family="system-ui, sans-serif" fill="#475569">+${yMax}</text>
  <text x="${padL - 8}" y="${padT + plotH}" text-anchor="end" font-size="10" font-family="system-ui, sans-serif" fill="#475569">${yMin}</text>
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="11" font-weight="600" font-family="system-ui, sans-serif" fill="#334155">Surface Separation h (nm) [0 .. ${maxH.toFixed(0)} nm]</text>
  <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" font-family="system-ui, sans-serif" fill="#1e3a8a" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})">V / k_B T</text>
</svg>`;
}

export function renderStressStrainCurveSvg(
  result: StressStrainAnalysisResult,
  title = "Engineering vs True Stress-Strain & 0.2% Offset Yield",
): string {
  const width = 560;
  const height = 264;
  const padL = 58;
  const padR = 22;
  const padT = 36;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const curve = result.curve;
  const maxStrainPct = Math.max(
    0.5,
    ...curve.map((c) => Math.max(c.engineeringStrainPercent, c.trueStrain * 100)),
  ) * 1.06;
  const maxStress = Math.max(
    10,
    ...curve.map((c) =>
      c.isUniformDeformationValid
        ? Math.max(c.engineeringStressMPa, c.trueStressMPa)
        : c.engineeringStressMPa,
    ),
  ) * 1.1;

  const sx = (pct: number) => padL + Math.max(0, Math.min(1, pct / maxStrainPct)) * plotW;
  const sy = (mpa: number) => padT + plotH - Math.max(0, Math.min(1, mpa / maxStress)) * plotH;

  const engPath = curve
    .map(
      (pt, i) =>
        `${i === 0 ? "M" : "L"} ${sx(pt.engineeringStrainPercent).toFixed(2)} ${sy(pt.engineeringStressMPa).toFixed(2)}`,
    )
    .join(" ");

  const uniformTruePts = curve.filter((c) => c.isUniformDeformationValid);
  const truePath = uniformTruePts
    .map(
      (pt, i) =>
        `${i === 0 ? "M" : "L"} ${sx(pt.trueStrain * 100).toFixed(2)} ${sy(pt.trueStressMPa).toFixed(2)}`,
    )
    .join(" ");

  const utsPt = curve[result.utsIndex]!;
  const yieldSvg = result.offsetYield
    ? `<circle cx="${sx(result.offsetYield.yieldStrainPercent).toFixed(2)}" cy="${sy(result.offsetYield.yieldStrengthMPa).toFixed(2)}" r="4.6" fill="#059669" stroke="#ffffff" stroke-width="1.5" />`
    : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#ffffff" stroke="#dbeafe" stroke-width="1" />
  <text x="${padL}" y="22" font-size="12.5" font-weight="700" font-family="system-ui, sans-serif" fill="#0f172a">${escapeXmlAttr(title)}</text>
  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1.1" />
  ${truePath ? `<path d="${truePath}" fill="none" stroke="#7c3aed" stroke-width="1.7" stroke-dasharray="5 3" />` : ""}
  <path d="${engPath}" fill="none" stroke="#2563eb" stroke-width="2.4" />
  ${yieldSvg}
  <circle cx="${sx(utsPt.engineeringStrainPercent).toFixed(2)}" cy="${sy(utsPt.engineeringStressMPa).toFixed(2)}" r="4.8" fill="#dc2626" stroke="#ffffff" stroke-width="1.5" />
  <text x="${padL - 7}" y="${padT + 9}" text-anchor="end" font-size="10" font-family="system-ui, sans-serif" fill="#475569">${maxStress.toFixed(0)}</text>
  <text x="${padL - 7}" y="${padT + plotH}" text-anchor="end" font-size="10" font-family="system-ui, sans-serif" fill="#475569">0</text>
  <text x="${(padL + plotW / 2).toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="11" font-weight="600" font-family="system-ui, sans-serif" fill="#334155">Strain ε (%) [Blue: Eng · Dashed: True · Green: σ_y0.2 · Red: UTS]</text>
  <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" font-family="system-ui, sans-serif" fill="#1e3a8a" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})">Stress σ (MPa)</text>
</svg>`;
}

function triggerSvgDownload(svgContent: string, filename: string): void {
  if (typeof document === "undefined" || typeof Blob === "undefined") return;
  const blob = new Blob([svgContent], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 400);
  }
}

// ============================================================================
// Wet-Lab Presets Across All 5 Sub-Tabs
// ============================================================================

interface CrystSubTabPreset {
  readonly id: string;
  readonly label: string;
  readonly cell: {
    readonly a: string;
    readonly b: string;
    readonly c: string;
    readonly alphaDeg: string;
    readonly betaDeg: string;
    readonly gammaDeg: string;
  };
  readonly wavelengthA: string;
  readonly molarMass: string;
  readonly formulaUnitsZ: string;
  readonly bulkDensity: string;
  readonly hklsText: string;
  readonly perovskite: {
    readonly siteA: string;
    readonly dopantA: string;
    readonly dopantFraction: string;
    readonly siteB: string;
    readonly siteBPrime: string;
    readonly siteX: string;
  };
  readonly eos: {
    readonly atomCount: string;
    readonly cellType: CubicCellConvention;
    readonly enmaxEv: string;
    readonly thresholdMeV: string;
    readonly evText: string;
    readonly encutText: string;
    readonly kMeshText: string;
  };
}

const CRYST_PRESETS: readonly CrystSubTabPreset[] = [
  {
    id: "anatase-fapbi3-si",
    label: "锐钛矿 TiO₂ (四方) + Cs₀.₁₅FA₀.₈₅PbI₃ 钙钛矿 + 金刚石 Si DFT EOS",
    cell: {
      a: "3.7845",
      b: "3.7845",
      c: "9.5143",
      alphaDeg: "90",
      betaDeg: "90",
      gammaDeg: "90",
    },
    wavelengthA: String(CU_KALPHA1_WAVELENGTH_A),
    molarMass: "79.866",
    formulaUnitsZ: "4",
    bulkDensity: "3.62",
    hklsText: ["1 0 1", "0 0 4", "2 0 0", "1 0 5", "2 1 1"].join("\n"),
    perovskite: {
      siteA: "FA+",
      dopantA: "Cs+",
      dopantFraction: "0.15",
      siteB: "Pb2+",
      siteBPrime: "",
      siteX: "I-",
    },
    eos: {
      atomCount: "2",
      cellType: "primitive-fcc",
      enmaxEv: "245.3",
      thresholdMeV: "1.0",
      evText: [
        "37.5, -10.7522",
        "38.6, -10.8031",
        "39.7, -10.8321",
        "40.9, -10.8420",
        "42.1, -10.8323",
        "43.3, -10.8056",
        "44.6, -10.7597",
      ].join("\n"),
      encutText: [
        "300, -10.8180",
        "350, -10.8364",
        "400, -10.8406",
        "450, -10.8415",
        "520, -10.8419",
        "600, -10.8420",
      ].join("\n"),
      kMeshText: [
        "4x4x4, -10.8120",
        "6x6x6, -10.8384",
        "8x8x8, -10.8412",
        "10x10x10, -10.8418",
        "12x12x12, -10.8420",
      ].join("\n"),
    },
  },
  {
    id: "hkust1-double-mgo",
    label: "HKUST-1 MOF (立方) + Cs₂AgBiBr₆ 无铅双钙钛矿 + 岩盐 MgO EOS",
    cell: {
      a: "26.343",
      b: "26.343",
      c: "26.343",
      alphaDeg: "90",
      betaDeg: "90",
      gammaDeg: "90",
    },
    wavelengthA: String(CU_KALPHA1_WAVELENGTH_A),
    molarMass: "604.87",
    formulaUnitsZ: "16",
    bulkDensity: "0.72",
    hklsText: ["2 0 0", "2 2 0", "2 2 2", "4 0 0", "4 2 0"].join("\n"),
    perovskite: {
      siteA: "Cs+",
      dopantA: "",
      dopantFraction: "0",
      siteB: "Ag+",
      siteBPrime: "Bi3+",
      siteX: "Br-",
    },
    eos: {
      atomCount: "2",
      cellType: "primitive-fcc",
      enmaxEv: "400.0",
      thresholdMeV: "1.0",
      evText: [
        "17.2, -11.8382",
        "17.8, -11.8832",
        "18.3, -11.9062",
        "18.85, -11.9150",
        "19.4, -11.9073",
        "20.0, -11.8835",
        "20.6, -11.8465",
      ].join("\n"),
      encutText: [
        "400, -11.8890",
        "480, -11.9112",
        "520, -11.9136",
        "580, -11.9146",
        "650, -11.9150",
      ].join("\n"),
      kMeshText: [
        "4x4x4, -11.8960",
        "6x6x6, -11.9138",
        "8x8x8, -11.9148",
        "10x10x10, -11.9150",
      ].join("\n"),
    },
  },
  {
    id: "zro2-srtio3",
    label: "单斜氧化锆 m-ZrO₂ (β=99.23°) + SrTiO₃ 理想立方氧化物",
    cell: {
      a: "5.1477",
      b: "5.2030",
      c: "5.3156",
      alphaDeg: "90",
      betaDeg: "99.23",
      gammaDeg: "90",
    },
    wavelengthA: String(CU_KALPHA1_WAVELENGTH_A),
    molarMass: "123.218",
    formulaUnitsZ: "4",
    bulkDensity: "5.56",
    hklsText: ["-1 1 1", "1 1 1", "0 0 2", "0 2 0", "2 0 0"].join("\n"),
    perovskite: {
      siteA: "Sr2+",
      dopantA: "Ba2+",
      dopantFraction: "0.20",
      siteB: "Ti4+",
      siteBPrime: "",
      siteX: "O2-",
    },
    eos: {
      atomCount: "2",
      cellType: "primitive-fcc",
      enmaxEv: "245.3",
      thresholdMeV: "1.0",
      evText: [
        "37.5, -10.7522",
        "38.6, -10.8031",
        "39.7, -10.8321",
        "40.9, -10.8420",
        "42.1, -10.8323",
        "43.3, -10.8056",
      ].join("\n"),
      encutText: [
        "350, -10.8364",
        "400, -10.8406",
        "520, -10.8419",
        "600, -10.8420",
      ].join("\n"),
      kMeshText: [
        "6x6x6, -10.8384",
        "8x8x8, -10.8412",
        "12x12x12, -10.8420",
      ].join("\n"),
    },
  },
];

interface PolymerSubTabPreset {
  readonly id: string;
  readonly label: string;
  readonly gpcSlicesText: string;
  readonly repeatUnitMolarMass: string;
  readonly mhK: string;
  readonly mhA: string;
  readonly mhUnit: MarkHouwinkUnit;
  readonly analyteK: string;
  readonly analyteA: string;
  readonly apparentStdM: string;
  readonly carothersP: string;
  readonly carothersR: string;
  readonly f1: string;
  readonly r1: string;
  readonly r2: string;
  readonly m1: string;
  readonly m2: string;
  readonly tg1C: string;
  readonly tg2C: string;
  readonly floryFoxK: string;
  readonly mayoLewisFitText: string;
}

const POLYMER_PRESETS: readonly PolymerSubTabPreset[] = [
  {
    id: "raft-ps-mma",
    label: "RAFT 窄分布聚苯乙烯 SEC + PS/THF Mark-Houwink + St/MMA 共聚 Tg",
    gpcSlicesText: [
      "32000, 0.08",
      "38000, 0.28",
      "44000, 0.66",
      "50000, 0.98",
      "54000, 1.00",
      "60000, 0.74",
      "68000, 0.35",
      "76000, 0.11",
    ].join("\n"),
    repeatUnitMolarMass: "104.15",
    mhK: "0.0141",
    mhA: "0.70",
    mhUnit: "mL/g",
    analyteK: "0.0128",
    analyteA: "0.69",
    apparentStdM: "52000",
    carothersP: "0.985",
    carothersR: "0.995",
    f1: "0.50",
    r1: "0.52",
    r2: "0.46",
    m1: "104.15",
    m2: "100.12",
    tg1C: "100.0",
    tg2C: "105.0",
    floryFoxK: "100000",
    mayoLewisFitText: [
      "0.15, 0.2324",
      "0.30, 0.3710",
      "0.50, 0.5101",
      "0.70, 0.6490",
      "0.85, 0.7850",
    ].join("\n"),
  },
  {
    id: "alt-st-mah",
    label: "自由基宽分布 GPC + 苯乙烯/马来酸酐 (St/MAh) 强交替共聚",
    gpcSlicesText: [
      "12000, 0.14",
      "24000, 0.42",
      "45000, 0.84",
      "75000, 1.00",
      "120000, 0.78",
      "185000, 0.44",
      "280000, 0.18",
      "410000, 0.05",
    ].join("\n"),
    repeatUnitMolarMass: "101.10",
    mhK: "0.0160",
    mhA: "0.68",
    mhUnit: "mL/g",
    analyteK: "0.0110",
    analyteA: "0.72",
    apparentStdM: "85000",
    carothersP: "0.960",
    carothersR: "1.000",
    f1: "0.35",
    r1: "0.04",
    r2: "0.01",
    m1: "104.15",
    m2: "98.06",
    tg1C: "100.0",
    tg2C: "155.0",
    floryFoxK: "115000",
    mayoLewisFitText: [
      "0.20, 0.496",
      "0.35, 0.503",
      "0.50, 0.507",
      "0.65, 0.514",
      "0.80, 0.531",
    ].join("\n"),
  },
  {
    id: "ba-mma-acrylic",
    label: "丙烯酸丁酯/MMA 涂料乳液共聚 (低 Tg 增韧配方设计)",
    gpcSlicesText: [
      "22000, 0.20",
      "42000, 0.62",
      "68000, 1.00",
      "98000, 0.82",
      "145000, 0.41",
      "210000, 0.14",
    ].join("\n"),
    repeatUnitMolarMass: "114.15",
    mhK: "0.0128",
    mhA: "0.69",
    mhUnit: "mL/g",
    analyteK: "0.0145",
    analyteA: "0.66",
    apparentStdM: "74000",
    carothersP: "0.990",
    carothersR: "0.990",
    f1: "0.45",
    r1: "0.30",
    r2: "1.80",
    m1: "128.17",
    m2: "100.12",
    tg1C: "-54.0",
    tg2C: "105.0",
    floryFoxK: "85000",
    mayoLewisFitText: [
      "0.15, 0.082",
      "0.30, 0.175",
      "0.50, 0.328",
      "0.70, 0.532",
      "0.85, 0.737",
    ].join("\n"),
  },
];

interface SurfaceSubTabPreset {
  readonly id: string;
  readonly label: string;
  readonly contactAnglesText: string;
  readonly wenzelR: string;
  readonly cassieFs: string;
  readonly dlvoRadiusNm: string;
  readonly dlvoZetaMv: string;
  readonly dlvoHamakerKey: keyof typeof REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J;
  readonly dlvoSaltMm: string;
  readonly dlvoValence: string;
  readonly isothermTempC: string;
  readonly isothermText: string;
}

const SURFACE_PRESETS: readonly SurfaceSubTabPreset[] = [
  {
    id: "ptfe-silica-ac",
    label: "PTFE 氟聚合物疏水膜接触角 + SiO₂ 胶体溶胶 DLVO + 活性炭亚甲基蓝吸附",
    contactAnglesText: [
      "water, 112.0",
      "diiodomethane, 82.0",
      "ethylene glycol, 88.5",
      "glycerol, 100.5",
    ].join("\n"),
    wenzelR: "1.80",
    cassieFs: "0.22",
    dlvoRadiusNm: "25",
    dlvoZetaMv: "-42",
    dlvoHamakerKey: "amorphousSilica",
    dlvoSaltMm: "5.0",
    dlvoValence: "1",
    isothermTempC: "25.0",
    isothermText: [
      "2.0, 34.2",
      "5.0, 66.8",
      "12.0, 108.5",
      "25.0, 145.2",
      "50.0, 173.6",
      "100.0, 192.4",
      "180.0, 203.8",
    ].join("\n"),
  },
  {
    id: "uvo3-au-mof",
    label: "UV-O₃ 亲水改性氧化物表面 + 柠檬酸金胶体高盐失稳诊断 + UiO-66 吸附",
    contactAnglesText: [
      "water, 38.5",
      "diiodomethane, 32.0",
      "ethylene glycol, 25.5",
      "formamide, 28.0",
    ].join("\n"),
    wenzelR: "1.35",
    cassieFs: "0.45",
    dlvoRadiusNm: "15",
    dlvoZetaMv: "-28",
    dlvoHamakerKey: "gold",
    dlvoSaltMm: "35.0",
    dlvoValence: "1",
    isothermTempC: "30.0",
    isothermText: [
      "1.5, 18.0",
      "4.0, 35.4",
      "10.0, 62.1",
      "22.0, 95.8",
      "45.0, 134.5",
      "90.0, 178.2",
      "160.0, 219.6",
    ].join("\n"),
  },
];

interface PlasmonicPhotothermalPreset {
  readonly id: string;
  readonly label: string;
  readonly metal: PlasmonicMetal;
  readonly radiusNm: string;
  readonly mediumN: string;
  readonly approximation: MieDipoleApproximation;
  readonly dielectricModel: DielectricModelPreset;
  readonly surfaceScatteringA: string;
  readonly sampleName: string;
  readonly laserWavelengthNm: string;
  readonly ambientTempC: string;
  readonly solutionMassG: string;
  readonly containerMassG: string;
  readonly laserPowerW: string;
  readonly absorbanceLambda: string;
  readonly baselineHeatMw: string;
  readonly coolingText: string;
  readonly solarLightRate: string;
  readonly solarDarkRate: string;
  readonly solarVapTempC: string;
}

const PLASMONIC_PRESETS: readonly PlasmonicPhotothermalPreset[] = [
  {
    id: "au-water-808",
    label: "Au 纳米球水相 LSPR (R=10 nm) + Au 纳米棒 808 nm 近红外光热冷却实验",
    metal: "Au",
    radiusNm: "10",
    mediumN: String(COMMON_MEDIUM_REFRACTIVE_INDICES.water),
    approximation: "quasi_static",
    dielectricModel: "default_drude_lorentz",
    surfaceScatteringA: "1.0",
    sampleName: "Au Nanorods (AR 3.8, Aqueous)",
    laserWavelengthNm: "808",
    ambientTempC: "25.0",
    solutionMassG: "1.00",
    containerMassG: "0.45",
    laserPowerW: "1.00",
    absorbanceLambda: "0.88",
    baselineHeatMw: "18.0",
    coolingText: [
      "0, 48.60",
      "60, 43.18",
      "120, 39.01",
      "180, 35.79",
      "240, 33.31",
      "300, 31.40",
      "420, 28.80",
      "540, 27.26",
      "720, 25.98",
    ].join("\n"),
    solarLightRate: "1.56",
    solarDarkRate: "0.14",
    solarVapTempC: "38.5",
  },
  {
    id: "ag-mlwa-mxene",
    label: "Ag 纳米球折射率传感 (R=22 nm, MLWA) + Ti₃C₂Tₓ MXene 光热与界面蒸发",
    metal: "Ag",
    radiusNm: "22",
    mediumN: String(COMMON_MEDIUM_REFRACTIVE_INDICES.water),
    approximation: "mlwa",
    dielectricModel: "default_drude_lorentz",
    surfaceScatteringA: "1.0",
    sampleName: "Ti₃C₂Tₓ MXene Nanosheet Dispersion",
    laserWavelengthNm: "808",
    ambientTempC: "24.5",
    solutionMassG: "1.20",
    containerMassG: "0.45",
    laserPowerW: "1.00",
    absorbanceLambda: "1.15",
    baselineHeatMw: "16.5",
    coolingText: [
      "0, 54.20",
      "60, 47.65",
      "120, 42.53",
      "180, 38.55",
      "240, 35.44",
      "300, 33.02",
      "420, 29.68",
      "540, 27.65",
      "720, 25.92",
    ].join("\n"),
    solarLightRate: "1.82",
    solarDarkRate: "0.15",
    solarVapTempC: "41.0",
  },
  {
    id: "cu-toluene-catalysis",
    label: "Cu 等离激元纳米晶甲苯相 (R=8 nm, n=1.496) + 1064 nm 光热催化",
    metal: "Cu",
    radiusNm: "8",
    mediumN: String(COMMON_MEDIUM_REFRACTIVE_INDICES.toluene),
    approximation: "quasi_static",
    dielectricModel: "default_drude_lorentz",
    surfaceScatteringA: "1.0",
    sampleName: "Cu Plasmonic Nanocrystals",
    laserWavelengthNm: "1064",
    ambientTempC: "25.0",
    solutionMassG: "1.00",
    containerMassG: "0.40",
    laserPowerW: "1.20",
    absorbanceLambda: "0.74",
    baselineHeatMw: "20.0",
    coolingText: [
      "0, 46.80",
      "60, 41.45",
      "120, 37.42",
      "180, 34.37",
      "240, 32.08",
      "360, 29.02",
      "480, 27.28",
      "660, 25.95",
    ].join("\n"),
    solarLightRate: "1.42",
    solarDarkRate: "0.13",
    solarVapTempC: "36.5",
  },
];

interface FunctionalTransportPreset {
  readonly id: string;
  readonly label: string;
  readonly gasPair: RobesonGasPair;
  readonly fastBarrer: string;
  readonly slowBarrer: string;
  readonly thicknessUm: string;
  readonly timeLagSec: string;
  readonly lorenzModel: LorenzNumberModel;
  readonly teCurveText: string;
  readonly stressMode: LoadingMode;
  readonly strainUnit: StrainUnit;
  readonly stressUnit: StressUnit;
  readonly stressStrainText: string;
}

const FUNCTIONAL_PRESETS: readonly FunctionalTransportPreset[] = [
  {
    id: "pim1-snse-304ss",
    label: "PIM-1 超微孔 CO₂/N₂ 捕集膜 + p-SnSe 单晶热电曲线 + 304 奥氏体不锈钢拉伸",
    gasPair: "CO2/N2",
    fastBarrer: "6500",
    slowBarrer: "340",
    thicknessUm: "45",
    timeLagSec: "18.5",
    lorenzModel: "kim",
    teCurveText: [
      "300, 510, 12, 0.68",
      "450, 480, 22, 0.55",
      "600, 430, 42, 0.45",
      "750, 365, 68, 0.38",
      "823, 340, 82, 0.36",
    ].join("\n"),
    stressMode: "tension",
    strainUnit: "percent",
    stressUnit: "MPa",
    stressStrainText: [
      "0.00, 0.0",
      "0.04, 78.0",
      "0.08, 156.0",
      "0.12, 234.0",
      "0.20, 248.0",
      "0.33, 256.0",
      "0.40, 261.0",
      "1.00, 285.0",
      "3.00, 348.0",
      "8.00, 445.0",
      "15.0, 532.0",
      "25.0, 592.0",
      "35.0, 615.0",
      "42.0, 580.0",
      "48.0, 515.0",
    ].join("\n"),
  },
  {
    id: "matrimid-bi2te3-pla",
    label: "Matrimid 5218 商业聚酰亚胺膜 (CO₂/CH₄) + Bi₀.₅Sb₁.₅Te₃ 室温热电 + PLA 脆性拉伸",
    gasPair: "CO2/CH4",
    fastBarrer: "10.0",
    slowBarrer: "0.28",
    thicknessUm: "30",
    timeLagSec: "42.0",
    lorenzModel: "kim",
    teCurveText: [
      "300, 215, 980, 1.28",
      "340, 222, 860, 1.24",
      "380, 218, 740, 1.26",
      "420, 202, 650, 1.35",
      "460, 178, 590, 1.52",
    ].join("\n"),
    stressMode: "tension",
    strainUnit: "percent",
    stressUnit: "MPa",
    stressStrainText: [
      "0.00, 0.0",
      "0.30, 10.5",
      "0.60, 21.0",
      "0.90, 31.5",
      "1.20, 42.0",
      "1.60, 53.2",
      "2.00, 61.0",
      "2.35, 64.5",
      "2.60, 59.8",
    ].join("\n"),
  },
];

const CRYSTAL_SYSTEM_ZH: Readonly<Record<CrystalSystem, string>> = {
  cubic: "立方晶系 (Cubic)",
  tetragonal: "四方晶系 (Tetragonal)",
  orthorhombic: "正交晶系 (Orthorhombic)",
  hexagonal: "六方晶系 (Hexagonal)",
  trigonal: "三方晶系 (Trigonal)",
  monoclinic: "单斜晶系 (Monoclinic)",
  triclinic: "三斜晶系 (Triclinic)",
};

const PEROVSKITE_CLASS_BADGE: Readonly<
  Record<
    PerovskiteStabilityClass,
    { readonly label: string; readonly status: "completed" | "waiting_approval" | "failed" }
  >
> = {
  cubic: { label: "✓ 立方/准立方钙钛矿稳定相 (Cubic)", status: "completed" },
  orthorhombic: { label: "⚡ 八面体倾转正交钙钛矿相 (Orthorhombic Pnma)", status: "waiting_approval" },
  "non-perovskite": { label: "⚠ 非钙钛矿相 / 几何失稳 (Non-Perovskite)", status: "failed" },
};

const A_SITE_ION_OPTIONS = SHANNON_PEROVSKITE_IONS.filter((ion) =>
  ion.preferredSites.includes("A"),
);
const B_SITE_ION_OPTIONS = SHANNON_PEROVSKITE_IONS.filter((ion) =>
  ion.preferredSites.includes("B"),
);
const X_SITE_ION_OPTIONS = SHANNON_PEROVSKITE_IONS.filter((ion) =>
  ion.preferredSites.includes("X"),
);

// ============================================================================
// Main Component
// ============================================================================

export const MaterialsCrystallographyPanel: React.FC<MaterialsCrystallographyPanelProps> = ({
  initialTab = "crystallography",
  defaultCollapsed = false,
  initialTitle,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<MaterialsSubTabId>(initialTab);

  // --- Sub-Tab 1 State: Crystallography, Perovskite & DFT Birch-Murnaghan EOS ---
  const crystDefault = CRYST_PRESETS[0]!;
  const [activeCrystPresetId, setActiveCrystPresetId] = useState<string>(crystDefault.id);
  const [cellA, setCellA] = useState<string>(crystDefault.cell.a);
  const [cellB, setCellB] = useState<string>(crystDefault.cell.b);
  const [cellC, setCellC] = useState<string>(crystDefault.cell.c);
  const [cellAlpha, setCellAlpha] = useState<string>(crystDefault.cell.alphaDeg);
  const [cellBeta, setCellBeta] = useState<string>(crystDefault.cell.betaDeg);
  const [cellGamma, setCellGamma] = useState<string>(crystDefault.cell.gammaDeg);
  const [xrayWavelengthA, setXrayWavelengthA] = useState<string>(crystDefault.wavelengthA);
  const [formulaMolarMass, setFormulaMolarMass] = useState<string>(crystDefault.molarMass);
  const [formulaUnitsZ, setFormulaUnitsZ] = useState<string>(crystDefault.formulaUnitsZ);
  const [bulkDensity, setBulkDensity] = useState<string>(crystDefault.bulkDensity);
  const [hklsText, setHklsText] = useState<string>(crystDefault.hklsText);

  const [perovSiteA, setPerovSiteA] = useState<string>(crystDefault.perovskite.siteA);
  const [perovDopantA, setPerovDopantA] = useState<string>(crystDefault.perovskite.dopantA);
  const [perovDopantFrac, setPerovDopantFrac] = useState<string>(
    crystDefault.perovskite.dopantFraction,
  );
  const [perovSiteB, setPerovSiteB] = useState<string>(crystDefault.perovskite.siteB);
  const [perovSiteBPrime, setPerovSiteBPrime] = useState<string>(
    crystDefault.perovskite.siteBPrime,
  );
  const [perovSiteX, setPerovSiteX] = useState<string>(crystDefault.perovskite.siteX);

  const [eosAtomCount, setEosAtomCount] = useState<string>(crystDefault.eos.atomCount);
  const [eosCellType, setEosCellType] = useState<CubicCellConvention>(crystDefault.eos.cellType);
  const [eosEnmaxEv, setEosEnmaxEv] = useState<string>(crystDefault.eos.enmaxEv);
  const [eosThresholdMeV, setEosThresholdMeV] = useState<string>(crystDefault.eos.thresholdMeV);
  const [eosEvText, setEosEvText] = useState<string>(crystDefault.eos.evText);
  const [eosEncutText, setEosEncutText] = useState<string>(crystDefault.eos.encutText);
  const [eosKMeshText, setEosKMeshText] = useState<string>(crystDefault.eos.kMeshText);

  const handleLoadCrystPreset = useCallback((p: CrystSubTabPreset) => {
    setActiveCrystPresetId(p.id);
    setCellA(p.cell.a);
    setCellB(p.cell.b);
    setCellC(p.cell.c);
    setCellAlpha(p.cell.alphaDeg);
    setCellBeta(p.cell.betaDeg);
    setCellGamma(p.cell.gammaDeg);
    setXrayWavelengthA(p.wavelengthA);
    setFormulaMolarMass(p.molarMass);
    setFormulaUnitsZ(p.formulaUnitsZ);
    setBulkDensity(p.bulkDensity);
    setHklsText(p.hklsText);
    setPerovSiteA(p.perovskite.siteA);
    setPerovDopantA(p.perovskite.dopantA);
    setPerovDopantFrac(p.perovskite.dopantFraction);
    setPerovSiteB(p.perovskite.siteB);
    setPerovSiteBPrime(p.perovskite.siteBPrime);
    setPerovSiteX(p.perovskite.siteX);
    setEosAtomCount(p.eos.atomCount);
    setEosCellType(p.eos.cellType);
    setEosEnmaxEv(p.eos.enmaxEv);
    setEosThresholdMeV(p.eos.thresholdMeV);
    setEosEvText(p.eos.evText);
    setEosEncutText(p.eos.encutText);
    setEosKMeshText(p.eos.kMeshText);
  }, []);

  // --- Sub-Tab 2 State: Polymers GPC, Mark-Houwink, Mayo-Lewis & Fox Tg ---
  const polyDefault = POLYMER_PRESETS[0]!;
  const [activePolyPresetId, setActivePolyPresetId] = useState<string>(polyDefault.id);
  const [gpcSlicesText, setGpcSlicesText] = useState<string>(polyDefault.gpcSlicesText);
  const [gpcBasis, setGpcBasis] = useState<GpcDistributionBasis>("weight");
  const [gpcMethod] = useState<GpcIntegrationMethod>("discrete");
  const [repeatM0, setRepeatM0] = useState<string>(polyDefault.repeatUnitMolarMass);
  const [mhK, setMhK] = useState<string>(polyDefault.mhK);
  const [mhA, setMhA] = useState<string>(polyDefault.mhA);
  const [mhUnit, setMhUnit] = useState<MarkHouwinkUnit>(polyDefault.mhUnit);
  const [analyteK, setAnalyteK] = useState<string>(polyDefault.analyteK);
  const [analyteA, setAnalyteA] = useState<string>(polyDefault.analyteA);
  const [apparentStdM, setApparentStdM] = useState<string>(polyDefault.apparentStdM);
  const [carothersP, setCarothersP] = useState<string>(polyDefault.carothersP);
  const [carothersR, setCarothersR] = useState<string>(polyDefault.carothersR);

  const [copolyF1, setCopolyF1] = useState<string>(polyDefault.f1);
  const [copolyR1, setCopolyR1] = useState<string>(polyDefault.r1);
  const [copolyR2, setCopolyR2] = useState<string>(polyDefault.r2);
  const [copolyM1, setCopolyM1] = useState<string>(polyDefault.m1);
  const [copolyM2, setCopolyM2] = useState<string>(polyDefault.m2);
  const [copolyTg1C, setCopolyTg1C] = useState<string>(polyDefault.tg1C);
  const [copolyTg2C, setCopolyTg2C] = useState<string>(polyDefault.tg2C);
  const [floryFoxK, setFloryFoxK] = useState<string>(polyDefault.floryFoxK);
  const [mayoLewisFitText, setMayoLewisFitText] = useState<string>(polyDefault.mayoLewisFitText);

  const handleLoadPolyPreset = useCallback((p: PolymerSubTabPreset) => {
    setActivePolyPresetId(p.id);
    setGpcSlicesText(p.gpcSlicesText);
    setRepeatM0(p.repeatUnitMolarMass);
    setMhK(p.mhK);
    setMhA(p.mhA);
    setMhUnit(p.mhUnit);
    setAnalyteK(p.analyteK);
    setAnalyteA(p.analyteA);
    setApparentStdM(p.apparentStdM);
    setCarothersP(p.carothersP);
    setCarothersR(p.carothersR);
    setCopolyF1(p.f1);
    setCopolyR1(p.r1);
    setCopolyR2(p.r2);
    setCopolyM1(p.m1);
    setCopolyM2(p.m2);
    setCopolyTg1C(p.tg1C);
    setCopolyTg2C(p.tg2C);
    setFloryFoxK(p.floryFoxK);
    setMayoLewisFitText(p.mayoLewisFitText);
  }, []);

  // --- Sub-Tab 3 State: Owens-Wendt, DLVO Zeta Barrier & 5-Model Isotherm Suite ---
  const surfDefault = SURFACE_PRESETS[0]!;
  const [activeSurfPresetId, setActiveSurfPresetId] = useState<string>(surfDefault.id);
  const [contactAnglesText, setContactAnglesText] = useState<string>(surfDefault.contactAnglesText);
  const [wenzelR, setWenzelR] = useState<string>(surfDefault.wenzelR);
  const [cassieFs, setCassieFs] = useState<string>(surfDefault.cassieFs);
  const [dlvoRadiusNm, setDlvoRadiusNm] = useState<string>(surfDefault.dlvoRadiusNm);
  const [dlvoZetaMv, setDlvoZetaMv] = useState<string>(surfDefault.dlvoZetaMv);
  const [dlvoHamakerKey, setDlvoHamakerKey] = useState<
    keyof typeof REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J
  >(surfDefault.dlvoHamakerKey);
  const [dlvoSaltMm, setDlvoSaltMm] = useState<string>(surfDefault.dlvoSaltMm);
  const [dlvoValence, setDlvoValence] = useState<string>(surfDefault.dlvoValence);
  const [dlvoVdwModel, setDlvoVdwModel] = useState<VdwModel>("hamaker_exact");
  const [dlvoEdlModel, setDlvoEdlModel] = useState<EdlModel>("hhf_constant_potential");
  const [isothermTempC, setIsothermTempC] = useState<string>(surfDefault.isothermTempC);
  const [isothermText, setIsothermText] = useState<string>(surfDefault.isothermText);

  const handleLoadSurfPreset = useCallback((p: SurfaceSubTabPreset) => {
    setActiveSurfPresetId(p.id);
    setContactAnglesText(p.contactAnglesText);
    setWenzelR(p.wenzelR);
    setCassieFs(p.cassieFs);
    setDlvoRadiusNm(p.dlvoRadiusNm);
    setDlvoZetaMv(p.dlvoZetaMv);
    setDlvoHamakerKey(p.dlvoHamakerKey);
    setDlvoSaltMm(p.dlvoSaltMm);
    setDlvoValence(p.dlvoValence);
    setIsothermTempC(p.isothermTempC);
    setIsothermText(p.isothermText);
  }, []);

  // --- Sub-Tab 4 State: Plasmonic Mie LSPR SVG & Roper Photothermal SVG ---
  const plasDefault = PLASMONIC_PRESETS[0]!;
  const [activePlasPresetId, setActivePlasPresetId] = useState<string>(plasDefault.id);
  const [lsprMetal, setLsprMetal] = useState<PlasmonicMetal>(plasDefault.metal);
  const [lsprRadiusNm, setLsprRadiusNm] = useState<string>(plasDefault.radiusNm);
  const [lsprMediumN, setLsprMediumN] = useState<string>(plasDefault.mediumN);
  const [lsprApprox, setLsprApprox] = useState<MieDipoleApproximation>(plasDefault.approximation);
  const [lsprDielectricModel, setLsprDielectricModel] = useState<DielectricModelPreset>(
    plasDefault.dielectricModel,
  );
  const [lsprScatteringA, setLsprScatteringA] = useState<string>(plasDefault.surfaceScatteringA);

  const [ptSampleName, setPtSampleName] = useState<string>(plasDefault.sampleName);
  const [ptLaserNm, setPtLaserNm] = useState<string>(plasDefault.laserWavelengthNm);
  const [ptAmbientC, setPtAmbientC] = useState<string>(plasDefault.ambientTempC);
  const [ptSolMassG, setPtSolMassG] = useState<string>(plasDefault.solutionMassG);
  const [ptCellMassG, setPtCellMassG] = useState<string>(plasDefault.containerMassG);
  const [ptLaserPowerW, setPtLaserPowerW] = useState<string>(plasDefault.laserPowerW);
  const [ptAbsorbance, setPtAbsorbance] = useState<string>(plasDefault.absorbanceLambda);
  const [ptBaselineMw, setPtBaselineMw] = useState<string>(plasDefault.baselineHeatMw);
  const [ptCoolingText, setPtCoolingText] = useState<string>(plasDefault.coolingText);
  const [solarLightRate, setSolarLightRate] = useState<string>(plasDefault.solarLightRate);
  const [solarDarkRate, setSolarDarkRate] = useState<string>(plasDefault.solarDarkRate);
  const [solarVapTempC, setSolarVapTempC] = useState<string>(plasDefault.solarVapTempC);

  const handleLoadPlasPreset = useCallback((p: PlasmonicPhotothermalPreset) => {
    setActivePlasPresetId(p.id);
    setLsprMetal(p.metal);
    setLsprRadiusNm(p.radiusNm);
    setLsprMediumN(p.mediumN);
    setLsprApprox(p.approximation);
    setLsprDielectricModel(p.dielectricModel);
    setLsprScatteringA(p.surfaceScatteringA);
    setPtSampleName(p.sampleName);
    setPtLaserNm(p.laserWavelengthNm);
    setPtAmbientC(p.ambientTempC);
    setPtSolMassG(p.solutionMassG);
    setPtCellMassG(p.containerMassG);
    setPtLaserPowerW(p.laserPowerW);
    setPtAbsorbance(p.absorbanceLambda);
    setPtBaselineMw(p.baselineHeatMw);
    setPtCoolingText(p.coolingText);
    setSolarLightRate(p.solarLightRate);
    setSolarDarkRate(p.solarDarkRate);
    setSolarVapTempC(p.solarVapTempC);
  }, []);

  // --- Sub-Tab 5 State: Robeson Membrane, Thermoelectric ZT & Stress-Strain ---
  const funcDefault = FUNCTIONAL_PRESETS[0]!;
  const [activeFuncPresetId, setActiveFuncPresetId] = useState<string>(funcDefault.id);
  const [memGasPair, setMemGasPair] = useState<RobesonGasPair>(funcDefault.gasPair);
  const [memFastBarrer, setMemFastBarrer] = useState<string>(funcDefault.fastBarrer);
  const [memSlowBarrer, setMemSlowBarrer] = useState<string>(funcDefault.slowBarrer);
  const [memThicknessUm, setMemThicknessUm] = useState<string>(funcDefault.thicknessUm);
  const [memTimeLagSec, setMemTimeLagSec] = useState<string>(funcDefault.timeLagSec);
  const [teLorenzModel, setTeLorenzModel] = useState<LorenzNumberModel>(funcDefault.lorenzModel);
  const [teCurveText, setTeCurveText] = useState<string>(funcDefault.teCurveText);
  const [ssMode, setSsMode] = useState<LoadingMode>(funcDefault.stressMode);
  const [ssStrainUnit, setSsStrainUnit] = useState<StrainUnit>(funcDefault.strainUnit);
  const [ssStressUnit, setSsStressUnit] = useState<StressUnit>(funcDefault.stressUnit);
  const [ssCompensateToe, setSsCompensateToe] = useState<boolean>(false);
  const [ssCurveText, setSsCurveText] = useState<string>(funcDefault.stressStrainText);

  const handleLoadFuncPreset = useCallback((p: FunctionalTransportPreset) => {
    setActiveFuncPresetId(p.id);
    setMemGasPair(p.gasPair);
    setMemFastBarrer(p.fastBarrer);
    setMemSlowBarrer(p.slowBarrer);
    setMemThicknessUm(p.thicknessUm);
    setMemTimeLagSec(p.timeLagSec);
    setTeLorenzModel(p.lorenzModel);
    setTeCurveText(p.teCurveText);
    setSsMode(p.stressMode);
    setSsStrainUnit(p.strainUnit);
    setSsStressUnit(p.stressUnit);
    setSsCurveText(p.stressStrainText);
  }, []);

  // ============================================================================
  // Memoized Scientific Engine Evaluations
  // ============================================================================

  const unitCellEval = useMemo(() => {
    try {
      const hkls = parseMillerReflectionsText(hklsText);
      const mVal = formulaMolarMass.trim() ? Number(formulaMolarMass) : undefined;
      const zVal = formulaUnitsZ.trim() ? Number(formulaUnitsZ) : undefined;
      const rhoVal = bulkDensity.trim() ? Number(bulkDensity) : undefined;

      const report = analyzeUnitCellCrystallography({
        cell: {
          a: Number(cellA),
          b: Number(cellB),
          c: Number(cellC),
          alphaDeg: Number(cellAlpha),
          betaDeg: Number(cellBeta),
          gammaDeg: Number(cellGamma),
        },
        reflections: hkls,
        wavelengthA: Number(xrayWavelengthA),
        sortReflectionsByDSpacingDesc: true,
        ...(mVal !== undefined && mVal > 0 ? { formulaMolarMassGPerMol: mVal } : {}),
        ...(zVal !== undefined && zVal > 0 ? { formulaUnitsZ: zVal } : {}),
        ...(rhoVal !== undefined && rhoVal > 0 ? { bulkOrMeasuredDensityGPerCm3: rhoVal } : {}),
      });
      return { ok: true as const, report };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    cellA,
    cellB,
    cellC,
    cellAlpha,
    cellBeta,
    cellGamma,
    xrayWavelengthA,
    formulaMolarMass,
    formulaUnitsZ,
    bulkDensity,
    hklsText,
  ]);

  const perovskiteEval = useMemo(() => {
    try {
      const xFrac = Number(perovDopantFrac);
      const hasDopant =
        perovDopantA.trim().length > 0 &&
        perovDopantA !== perovSiteA &&
        Number.isFinite(xFrac) &&
        xFrac > 0 &&
        xFrac < 1;

      const siteA = hasDopant
        ? [
            { ion: perovSiteA, fraction: 1 - xFrac },
            { ion: perovDopantA, fraction: xFrac },
          ]
        : perovSiteA;

      const stability = evaluatePerovskiteStability({
        siteA,
        siteB: perovSiteB,
        ...(perovSiteBPrime.trim() ? { siteBPrime: perovSiteBPrime.trim() } : {}),
        siteX: perovSiteX,
      });

      const alloyScan =
        perovDopantA.trim().length > 0 && perovDopantA !== perovSiteA
          ? scanBinaryASitePerovskiteAlloy({
              baseIonA: perovSiteA,
              dopantIonA: perovDopantA,
              siteB: perovSiteB,
              ...(perovSiteBPrime.trim() ? { siteBPrime: perovSiteBPrime.trim() } : {}),
              siteX: perovSiteX,
              steps: 40,
            })
          : null;

      return { ok: true as const, stability, alloyScan };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [perovSiteA, perovDopantA, perovDopantFrac, perovSiteB, perovSiteBPrime, perovSiteX]);

  const birchMurnaghanEval = useMemo(() => {
    try {
      const atomCount = Number(eosAtomCount);
      const evPoints: EnergyVolumeDataPoint[] = parseTwoColumnNumericText(eosEvText).map(
        ([volumeA3, energyEv]) => ({ volumeA3, energyEv }),
      );
      const eosFit = fitBirchMurnaghanEos(evPoints, {
        atomCount,
        cellType: eosCellType,
      });

      const encutSeries = parseTwoColumnNumericText(eosEncutText).map(
        ([encutEv, totalEnergyEv]) => ({ encutEv, totalEnergyEv }),
      );
      const kMeshSeries = parseKMeshSeriesText(eosKMeshText);
      const enmaxVal = eosEnmaxEv.trim() ? Number(eosEnmaxEv) : undefined;
      const gate = auditDftConvergenceGate({
        atomCount,
        thresholdMeVPerAtom: Number(eosThresholdMeV),
        ...(enmaxVal !== undefined && enmaxVal > 0 ? { enmaxEv: enmaxVal } : {}),
        ...(encutSeries.length >= 2 ? { encutSeries } : {}),
        ...(kMeshSeries.length >= 2 ? { kMeshSeries } : {}),
      });

      return { ok: true as const, eosFit, gate };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    eosAtomCount,
    eosCellType,
    eosEnmaxEv,
    eosThresholdMeV,
    eosEvText,
    eosEncutText,
    eosKMeshText,
  ]);

  const polymerEval = useMemo(() => {
    try {
      const slices: GpcSliceInput[] = parseTwoColumnNumericText(gpcSlicesText).map(
        ([molarMass, signal]) => ({ molarMass, signal }),
      );
      const mhParams = { K: Number(mhK), a: Number(mhA), unit: mhUnit };
      const m0Val = repeatM0.trim() ? Number(repeatM0) : undefined;

      const gpc = evaluateGpcMolarMassDistribution(slices, {
        basis: gpcBasis,
        integrationMethod: gpcMethod,
        markHouwink: mhParams,
        ...(m0Val !== undefined && m0Val > 0 ? { repeatUnitMolarMass: m0Val } : {}),
      });

      const mhAtMw = evaluateMarkHouwinkViscosity(mhParams, gpc.mw);
      const universalCal = convertUniversalCalibrationMolarMass({
        apparentStandardMolarMass: Number(apparentStdM),
        standard: mhParams,
        analyte: { K: Number(analyteK), a: Number(analyteA), unit: mhUnit },
      });

      const carothers = evaluateCarothersStepGrowth({
        conversionP: Number(carothersP),
        stoichiometricRatioR: Number(carothersR),
        ...(m0Val !== undefined && m0Val > 0 ? { repeatUnitMolarMass: m0Val } : {}),
      });

      const r1Num = Number(copolyR1);
      const r2Num = Number(copolyR2);
      const copolyTg = predictCopolymerCompositionAndTg({
        f1: Number(copolyF1),
        r1: r1Num,
        r2: r2Num,
        molarMass1: Number(copolyM1),
        molarMass2: Number(copolyM2),
        tg1C: Number(copolyTg1C),
        tg2C: Number(copolyTg2C),
      });
      const tendency = classifyCopolymerizationTendency(r1Num, r2Num);
      const azeotrope = solveAzeotropicFeed(r1Num, r2Num);

      const floryFox = computeFloryFoxTg({
        tgInfinityK: copolyTg.foxTgK,
        floryFoxK: Number(floryFoxK),
        mn: gpc.mn,
      });

      const fitPts: CopolymerCompositionDataPoint[] = parseTwoColumnNumericText(
        mayoLewisFitText,
      ).map(([f1, F1]) => ({ f1, F1 }));
      const mlFit = fitPts.length >= 2 ? fitMayoLewisReactivityRatios(fitPts) : null;

      return {
        ok: true as const,
        gpc,
        mhAtMw,
        universalCal,
        carothers,
        copolyTg,
        tendency,
        azeotrope,
        floryFox,
        mlFit,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    gpcSlicesText,
    gpcBasis,
    gpcMethod,
    repeatM0,
    mhK,
    mhA,
    mhUnit,
    analyteK,
    analyteA,
    apparentStdM,
    carothersP,
    carothersR,
    copolyF1,
    copolyR1,
    copolyR2,
    copolyM1,
    copolyM2,
    copolyTg1C,
    copolyTg2C,
    floryFoxK,
    mayoLewisFitText,
  ]);

  const surfaceEval = useMemo(() => {
    try {
      const measurements = parseContactAngleMeasurementsText(contactAnglesText);
      const surfaceModels = compareSurfaceEnergyModels(measurements);
      const waterMeas = measurements.find(
        (m) =>
          (typeof m.liquid === "string" ? m.liquid : m.liquid.name)
            .trim()
            .toLowerCase() === "water",
      );
      const rNum = Number(wenzelR);
      const fsNum = Number(cassieFs);
      const wettingTransition =
        waterMeas && rNum > 1 && fsNum > 0 && fsNum < 1
          ? evaluateWettingRegimeTransition({
              youngContactAngleDeg: waterMeas.contactAngleDeg,
              roughnessFactor: rNum,
              solidAreaFraction: fsNum,
            })
          : null;

      const hamakerJ = REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J[dlvoHamakerKey];
      const valenceInt = Math.max(1, Math.round(Number(dlvoValence)));
      const zetaNum = Number(dlvoZetaMv);

      const dlvoProfile = computeDlvoPotentialProfile({
        particleRadiusNm: Number(dlvoRadiusNm),
        zetaPotentialMv: zetaNum,
        hamakerConstantJ: hamakerJ,
        salt: {
          concentrationMm: Number(dlvoSaltMm),
          cationValence: valenceInt,
          anionValence: valenceInt,
        },
        vdwModel: dlvoVdwModel,
        edlModel: dlvoEdlModel,
      });

      const schulzeHardy = computeSchulzeHardyCcc({
        hamakerConstantJ: hamakerJ,
        counterionValence: valenceInt,
        ...(Math.abs(zetaNum) > 0 ? { zetaPotentialMv: zetaNum } : {}),
      });

      const dlvoSvg = renderDlvoBarrierSvg(dlvoProfile);

      const isoPts: AdsorptionIsothermPoint[] = parseTwoColumnNumericText(isothermText).map(
        ([ce, qe]) => ({ ce, qe }),
      );
      const isothermSuite = fitAdsorptionIsothermSuite(isoPts, {
        temperatureC: Number(isothermTempC),
      });

      return {
        ok: true as const,
        surfaceModels,
        wettingTransition,
        dlvoProfile,
        schulzeHardy,
        dlvoSvg,
        isothermSuite,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    contactAnglesText,
    wenzelR,
    cassieFs,
    dlvoRadiusNm,
    dlvoZetaMv,
    dlvoHamakerKey,
    dlvoSaltMm,
    dlvoValence,
    dlvoVdwModel,
    dlvoEdlModel,
    isothermTempC,
    isothermText,
  ]);

  const plasmonicPhotothermalEval = useMemo(() => {
    try {
      const lspr = simulatePlasmonicLsprSpectrum({
        metal: lsprMetal,
        radiusNm: Number(lsprRadiusNm),
        mediumRefractiveIndex: Number(lsprMediumN),
        minWavelengthNm: 320,
        maxWavelengthNm: 880,
        stepNm: 2,
        surfaceScatteringA: Number(lsprScatteringA),
        approximation: lsprApprox,
        dielectricModel: lsprDielectricModel,
        renderSvg: true,
      });

      const coolingCurve: PhotothermalTemperaturePoint[] = parseTwoColumnNumericText(
        ptCoolingText,
      ).map(([timeSec, tempC]) => ({ timeSec, tempC }));

      const roper = computePhotothermalRoperEfficiency({
        sampleName: ptSampleName.trim() || undefined,
        wavelengthNm: Number(ptLaserNm),
        ambientTempC: Number(ptAmbientC),
        coolingCurve,
        solutionMassGrams: Number(ptSolMassG),
        containerMassGrams: Number(ptCellMassG),
        laserPowerWatts: Number(ptLaserPowerW),
        absorbanceAtWavelength: Number(ptAbsorbance),
        baselineHeatMw: Number(ptBaselineMw),
      });

      const solarEvap = computeSolarEvaporationEfficiency({
        lightEvaporationRateKgPerM2H: Number(solarLightRate),
        darkEvaporationRateKgPerM2H: Number(solarDarkRate),
        initialWaterTempC: Number(ptAmbientC),
        vaporizationTempC: Number(solarVapTempC),
      });

      return { ok: true as const, lspr, roper, solarEvap };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    lsprMetal,
    lsprRadiusNm,
    lsprMediumN,
    lsprApprox,
    lsprDielectricModel,
    lsprScatteringA,
    ptSampleName,
    ptLaserNm,
    ptAmbientC,
    ptSolMassG,
    ptCellMassG,
    ptLaserPowerW,
    ptAbsorbance,
    ptBaselineMw,
    ptCoolingText,
    solarLightRate,
    solarDarkRate,
    solarVapTempC,
  ]);

  const functionalTransportEval = useMemo(() => {
    try {
      const fastP = Number(memFastBarrer);
      const slowP = Number(memSlowBarrer);
      const robeson = evaluateRobesonUpperBound({
        gasPair: memGasPair,
        fastGasPermeabilityBarrer: fastP,
        slowGasPermeabilityBarrer: slowP,
      });
      const freeman = predictFreemanTheoreticalSlope(memGasPair);
      const timeLag = separateTimeLagDiffusivitySolubility({
        thickness: Number(memThicknessUm),
        thicknessUnit: "um",
        timeLagSeconds: Number(memTimeLagSec),
        permeabilityBarrer: fastP,
      });

      const teStates = parseThermoelectricCurveText(teCurveText, teLorenzModel);
      const teSingle = teStates.length > 0 ? evaluateThermoelectricState(teStates[0]!) : null;
      const teEngineering =
        teStates.length >= 2
          ? evaluateEngineeringThermoelectricCurve({ points: teStates })
          : null;

      const ssPoints: StressStrainPoint[] = parseTwoColumnNumericText(ssCurveText).map(
        ([strain, stress]) => ({ strain, stress }),
      );
      const stressStrain = analyzeStressStrainCurve(ssPoints, {
        mode: ssMode,
        strainUnit: ssStrainUnit,
        stressUnit: ssStressUnit,
        compensateToeRegion: ssCompensateToe,
      });
      const stressStrainSvg = renderStressStrainCurveSvg(stressStrain);

      return {
        ok: true as const,
        robeson,
        freeman,
        timeLag,
        teSingle,
        teEngineering,
        stressStrain,
        stressStrainSvg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    memGasPair,
    memFastBarrer,
    memSlowBarrer,
    memThicknessUm,
    memTimeLagSec,
    teLorenzModel,
    teCurveText,
    ssMode,
    ssStrainUnit,
    ssStressUnit,
    ssCompensateToe,
    ssCurveText,
  ]);

  const panelTitle =
    initialTitle?.trim() ||
    "晶体学、高分子、表面胶体与功能材料表征工作台 (Crystallography, Polymers, Surfaces & Functional Materials)";

  return (
    <section
      className="exp-glass-card"
      data-testid="materials-crystallography-panel"
      aria-label={panelTitle}
      style={{
        border: "1px solid rgba(37,99,235,0.16)",
        borderRadius: 16,
        background:
          "linear-gradient(180deg, rgba(255,255,255,0.94) 0%, rgba(246,250,255,0.90) 100%)",
        boxShadow:
          "0 14px 34px -16px rgba(37, 99, 235, 0.14), 0 2px 6px rgba(15, 23, 42, 0.04)",
      }}
    >
      <div className="exp-card-header" style={{ marginBottom: collapsed ? 0 : 12 }}>
        <div>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8, color: "#0f172a" }}>
            <Icon name="cube" size={16} />
            <span>{panelTitle}</span>
            <span
              className="experiment-command-pill"
              style={{
                border: "1px solid rgba(37,99,235,0.22)",
                background: "rgba(37,99,235,0.08)",
                color: "#1d4ed8",
              }}
            >
              13 Engines · 5 Sub-Tabs
            </span>
          </h3>
          <p style={{ marginTop: 4 }}>
            集成七大晶系度量张量 G/G*、钙钛矿 Goldschmidt t / Bartel τ、DFT Birch-Murnaghan EOS
            收敛门控、高分子 SEC/GPC 与 Mayo-Lewis/Fox Tg、Owens-Wendt 表面能、胶体 DLVO 势垒与五模型等温线、Au/Ag/Cu
            Mie LSPR 与 Roper 光热 SVG、气体膜 Robeson 上限、热电 ZT 及拉伸韧性解析。
          </p>
        </div>

        <div className="exp-btn-row">
          <button
            type="button"
            className="button secondary-button compact-button"
            data-testid="materials-panel-collapse-btn"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
            style={{
              border: "1px solid rgba(37,99,235,0.20)",
              borderRadius: 999,
              padding: "5px 12px",
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            <Icon name="chevron" size={13} />
            <span>{collapsed ? "展开材料工作台" : "收起工作台"}</span>
          </button>
        </div>
      </div>

      {!collapsed && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Sub-Tab Pill Bar */}
          <div
            role="tablist"
            aria-label="材料物理化学子工作台切换"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 7,
              padding: "6px 8px",
              borderRadius: 12,
              background: "rgba(239, 246, 255, 0.72)",
              border: "1px solid rgba(37,99,235,0.14)",
            }}
          >
            {SUB_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`materials-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 12px",
                    borderRadius: 999,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.38)"
                      : "1px solid transparent",
                    background: isActive ? "#2563eb" : "rgba(255,255,255,0.82)",
                    color: isActive ? "#ffffff" : "#1e293b",
                    fontSize: 12,
                    fontWeight: isActive ? 640 : 540,
                    cursor: "pointer",
                    boxShadow: isActive ? "0 4px 12px -4px rgba(37,99,235,0.45)" : "none",
                  }}
                >
                  <span>{tab.shortLabel}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.09)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                    }}
                  >
                    {tab.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: CRYSTALLOGRAPHY, PEROVSKITE & DFT BIRCH-MURNAGHAN EOS
             ================================================================ */}
          {activeTab === "crystallography" && (
            <div
              data-testid="materials-pane-crystallography"
              style={{ display: "flex", flexDirection: "column", gap: 14 }}
            >
              <div className="exp-preset-chips">
                {CRYST_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="exp-chip"
                    data-testid={`cryst-preset-${preset.id}`}
                    onClick={() => handleLoadCrystPreset(preset)}
                    style={{
                      borderColor:
                        activeCrystPresetId === preset.id
                          ? "rgba(37,99,235,0.45)"
                          : "rgba(37,99,235,0.16)",
                      background:
                        activeCrystPresetId === preset.id
                          ? "rgba(37,99,235,0.11)"
                          : "rgba(255,255,255,0.9)",
                      fontWeight: activeCrystPresetId === preset.id ? 630 : 500,
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {/* KPI Strip */}
              <div className="exp-kpi-grid">
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">晶系与晶胞体积 V</span>
                  <strong className="exp-kpi-value" data-testid="cryst-kpi-volume">
                    {unitCellEval.ok
                      ? `${unitCellEval.report.metrics.volumeA3.toFixed(2)} Å³`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {unitCellEval.ok
                      ? `${CRYSTAL_SYSTEM_ZH[unitCellEval.report.metrics.metricCrystalSystem]} · ρ_calc = ${
                          unitCellEval.report.densityAndPorosity
                            ? `${unitCellEval.report.densityAndPorosity.rhoCalcGPerCm3.toFixed(3)} g/cm³`
                            : "—"
                        }`
                      : "待检查晶胞参数"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">钙钛矿 Goldschmidt t / Bartel τ</span>
                  <strong className="exp-kpi-value" data-testid="cryst-kpi-perovskite">
                    {perovskiteEval.ok
                      ? `t = ${perovskiteEval.stability.goldschmidtToleranceFactor.toFixed(3)} · τ = ${
                          Number.isFinite(perovskiteEval.stability.bartelToleranceFactor)
                            ? perovskiteEval.stability.bartelToleranceFactor.toFixed(2)
                            : "∞"
                        }`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {perovskiteEval.ok
                      ? `${perovskiteEval.stability.formula} · P(钙钛矿) = ${(
                          perovskiteEval.stability.bartelProbability * 100
                        ).toFixed(1)}%`
                      : "待检查离子半径"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">Birch-Murnaghan 体弹模量 B₀</span>
                  <strong className="exp-kpi-value" data-testid="cryst-kpi-b0">
                    {birchMurnaghanEval.ok
                      ? `${birchMurnaghanEval.eosFit.b0GPa.toFixed(2)} GPa`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {birchMurnaghanEval.ok
                      ? `V₀ = ${birchMurnaghanEval.eosFit.v0A3.toFixed(3)} Å³ · B₀' = ${birchMurnaghanEval.eosFit.b0Prime.toFixed(2)}`
                      : "待录入 ≥4 组 E(V)"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">DFT 平面波收敛门控 (ENCUT &amp; k-Mesh)</span>
                  <strong className="exp-kpi-value" data-testid="cryst-kpi-dft-gate">
                    {birchMurnaghanEval.ok
                      ? birchMurnaghanEval.gate.gatePassed
                        ? "PASS ✓"
                        : "BLOCKED ⚠"
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {birchMurnaghanEval.ok
                      ? `EOS ENCUT: ${birchMurnaghanEval.gate.encutReport?.recommendedEosEncutEv ?? "—"} eV · k-Mesh: ${
                          birchMurnaghanEval.gate.kMeshReport?.recommendedKMeshLabel ?? "—"
                        }`
                      : "待审计"}
                  </span>
                </div>
              </div>

              {/* 3-Column Structured Forms & Tables */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(305px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Card 1A: 7-Crystal-System Metric Tensor & d_hkl */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <div className="exp-step-top">
                    <strong style={{ fontSize: 13 }}>
                      1. 七大晶系度量张量 G / G* · 晶面间距 d_hkl 与理论密度
                    </strong>
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
                      gap: 6,
                    }}
                  >
                    <label style={{ fontSize: 11.5 }}>
                      a (Å)
                      <input
                        type="number"
                        step="0.001"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cellA}
                        onChange={(e) => setCellA(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      b (Å)
                      <input
                        type="number"
                        step="0.001"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cellB}
                        onChange={(e) => setCellB(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      c (Å)
                      <input
                        type="number"
                        step="0.001"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cellC}
                        onChange={(e) => setCellC(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      α (°)
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cellAlpha}
                        onChange={(e) => setCellAlpha(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      β (°)
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cellBeta}
                        onChange={(e) => setCellBeta(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      γ (°)
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cellGamma}
                        onChange={(e) => setCellGamma(e.target.value)}
                      />
                    </label>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                      gap: 6,
                    }}
                  >
                    <label style={{ fontSize: 11.5 }}>
                      X-Ray 靶材 λ (Å)
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={xrayWavelengthA}
                        onChange={(e) => setXrayWavelengthA(e.target.value)}
                      >
                        <option value={String(CU_KALPHA1_WAVELENGTH_A)}>Cu Kα₁ (1.5406 Å)</option>
                        <option value={String(MO_KALPHA1_WAVELENGTH_A)}>Mo Kα₁ (0.7093 Å)</option>
                        <option value={String(CO_KALPHA1_WAVELENGTH_A)}>Co Kα₁ (1.7890 Å)</option>
                        <option value={String(AG_KALPHA1_WAVELENGTH_A)}>Ag Kα₁ (0.5594 Å)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      式量 M (g/mol)
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={formulaMolarMass}
                        onChange={(e) => setFormulaMolarMass(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      晶胞分子数 Z
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={formulaUnitsZ}
                        onChange={(e) => setFormulaUnitsZ(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      实测表观密度 ρ_bulk
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={bulkDensity}
                        onChange={(e) => setBulkDensity(e.target.value)}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 11.5 }}>
                    Miller 晶面指数 (每行 h k l)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 54, width: "100%", fontFamily: "monospace" }}
                      value={hklsText}
                      onChange={(e) => setHklsText(e.target.value)}
                    />
                  </label>

                  {unitCellEval.ok ? (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 6 }}>
                      <div>
                        倒易晶胞: a*={unitCellEval.report.metrics.reciprocalCell.aStarInvA.toFixed(4)}{" "}
                        Å⁻¹, c*={unitCellEval.report.metrics.reciprocalCell.cStarInvA.toFixed(4)}{" "}
                        Å⁻¹ · ||G·G* - I||_F ={" "}
                        {unitCellEval.report.metrics.inversionIdentityResidual.toExponential(1)}
                      </div>
                      {unitCellEval.report.densityAndPorosity?.bulkVoidPorosityFraction != null && (
                        <div>
                          宏观孔隙率 φ_void ={" "}
                          {(
                            unitCellEval.report.densityAndPorosity.bulkVoidPorosityFraction * 100
                          ).toFixed(2)}
                          % (致密度{" "}
                          {(
                            (unitCellEval.report.densityAndPorosity.relativeDensityFraction ?? 0) *
                            100
                          ).toFixed(1)}
                          %)
                        </div>
                      )}
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.18)", textAlign: "left" }}>
                            <th>(h k l)</th>
                            <th>d_hkl (Å)</th>
                            <th>2θ (°)</th>
                            <th>q (Å⁻¹)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {unitCellEval.report.reflections.slice(0, 6).map((r, i) => (
                            <tr key={`hkl-${i}`} style={{ borderBottom: "1px solid rgba(148,163,184,0.16)" }}>
                              <td>({r.h} {r.k} {r.l})</td>
                              <td>{r.dSpacingA.toFixed(4)}</td>
                              <td>{r.twoThetaDeg !== null ? r.twoThetaDeg.toFixed(2) : "不可观测"}</td>
                              <td>{r.scatteringVectorQInvA.toFixed(3)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {unitCellEval.error}
                    </div>
                  )}
                </div>

                {/* Card 1B: Perovskite Goldschmidt t & Bartel tau */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <div className="exp-step-top">
                    <strong style={{ fontSize: 13 }}>
                      2. 钙钛矿 ABX₃ / A₂BB&apos;X₆ 几何容忍因子 (Goldschmidt t &amp; Bartel τ)
                    </strong>
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                      gap: 6,
                    }}
                  >
                    <label style={{ fontSize: 11.5 }}>
                      主 A 位阳离子 (CN=12)
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={perovSiteA}
                        onChange={(e) => setPerovSiteA(e.target.value)}
                      >
                        {A_SITE_ION_OPTIONS.map((ion) => (
                          <option key={ion.symbol} value={ion.symbol}>
                            {ion.symbol} ({ion.name})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      掺杂 A&apos; 位阳离子 (可选)
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={perovDopantA}
                        onChange={(e) => setPerovDopantA(e.target.value)}
                      >
                        <option value="">无掺杂 (纯单 A 位)</option>
                        {A_SITE_ION_OPTIONS.map((ion) => (
                          <option key={ion.symbol} value={ion.symbol}>
                            {ion.symbol} ({ion.name})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      A&apos; 掺杂摩尔分数 x (0..1)
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={perovDopantFrac}
                        onChange={(e) => setPerovDopantFrac(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      主 B 位八面体阳离子
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={perovSiteB}
                        onChange={(e) => setPerovSiteB(e.target.value)}
                      >
                        {B_SITE_ION_OPTIONS.map((ion) => (
                          <option key={ion.symbol} value={ion.symbol}>
                            {ion.symbol} ({ion.name})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      双钙钛矿 B&apos; 位 (A₂BB&apos;X₆)
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={perovSiteBPrime}
                        onChange={(e) => setPerovSiteBPrime(e.target.value)}
                      >
                        <option value="">单 B 位 (ABX₃)</option>
                        {B_SITE_ION_OPTIONS.map((ion) => (
                          <option key={ion.symbol} value={ion.symbol}>
                            {ion.symbol} ({ion.name})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      X 位阴离子 (CN=6)
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={perovSiteX}
                        onChange={(e) => setPerovSiteX(e.target.value)}
                      >
                        {X_SITE_ION_OPTIONS.map((ion) => (
                          <option key={ion.symbol} value={ion.symbol}>
                            {ion.symbol} ({ion.name})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {perovskiteEval.ok ? (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 6 }}>
                      <div>
                        <span
                          className="exp-status-badge"
                          data-status={PEROVSKITE_CLASS_BADGE[perovskiteEval.stability.stabilityClass].status}
                        >
                          {PEROVSKITE_CLASS_BADGE[perovskiteEval.stability.stabilityClass].label}
                        </span>
                      </div>
                      <div>
                        有效半径 r_A={perovskiteEval.stability.effectiveRadii_A.rA.toFixed(3)} Å, r_B=
                        {perovskiteEval.stability.effectiveRadii_A.rB.toFixed(3)} Å, r_X=
                        {perovskiteEval.stability.effectiveRadii_A.rX.toFixed(3)} Å · 八面体因子 μ ={" "}
                        {perovskiteEval.stability.octahedralFactor.toFixed(3)}
                      </div>
                      <div>
                        准立方晶格常数 a₀ ≈{" "}
                        {perovskiteEval.stability.estimatedPseudoCubicLattice_A.toFixed(3)} Å · A 位方差
                        σ_A² = {perovskiteEval.stability.cationSizeVarianceA_A2.toFixed(4)} Å²
                      </div>
                      {perovskiteEval.stability.doublePerovskiteMetrics && (
                        <div>
                          岩盐型 B/B&apos; 有序化倾向:{" "}
                          <strong>
                            {perovskiteEval.stability.doublePerovskiteMetrics.rockSaltOrderingTendency}
                          </strong>{" "}
                          (Δr_B ={" "}
                          {perovskiteEval.stability.doublePerovskiteMetrics.deltaRB_A.toFixed(3)} Å)
                        </div>
                      )}
                      {perovskiteEval.alloyScan?.optimalCubicPoint && (
                        <div style={{ color: "#1d4ed8" }}>
                          固溶体扫描最优立方组分 x* ={" "}
                          {perovskiteEval.alloyScan.optimalCubicPoint.dopantFractionX.toFixed(2)} (t ={" "}
                          {perovskiteEval.alloyScan.optimalCubicPoint.goldschmidtToleranceFactor.toFixed(
                            3,
                          )}
                          )
                        </div>
                      )}
                      {perovskiteEval.stability.warnings.map((w, idx) => (
                        <div key={`pv-w-${idx}`} style={{ color: "#b45309" }}>
                          ⚠ {w}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {perovskiteEval.error}
                    </div>
                  )}
                </div>

                {/* Card 1C: DFT Birch-Murnaghan EOS & ENCUT/k-Mesh Gate */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <div className="exp-step-top">
                    <strong style={{ fontSize: 13 }}>
                      3. 三阶 Birch-Murnaghan EOS 拟合与 DFT 收敛门控
                    </strong>
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                      gap: 6,
                    }}
                  >
                    <label style={{ fontSize: 11.5 }}>
                      晶胞原子数 N_atom
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={eosAtomCount}
                        onChange={(e) => setEosAtomCount(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      立方惯例 Cell Type
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={eosCellType}
                        onChange={(e) => setEosCellType(e.target.value as CubicCellConvention)}
                      >
                        <option value="primitive-fcc">Primitive FCC / Diamond</option>
                        <option value="primitive-bcc">Primitive BCC</option>
                        <option value="conventional-cubic">Conventional Cubic</option>
                        <option value="general">General Non-Cubic</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      赝势 ENMAX (eV)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={eosEnmaxEv}
                        onChange={(e) => setEosEnmaxEv(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      门控阈值 (meV/atom)
                      <input
                        type="number"
                        step="0.1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={eosThresholdMeV}
                        onChange={(e) => setEosThresholdMeV(e.target.value)}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 11.5 }}>
                    DFT E(V) 扫描 (V_Å³, E_eV)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 54, width: "100%", fontFamily: "monospace" }}
                      value={eosEvText}
                      onChange={(e) => setEosEvText(e.target.value)}
                    />
                  </label>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      ENCUT 序列 (eV, E_tot)
                      <textarea
                        className="exp-launcher-textarea"
                        style={{ minHeight: 52, width: "100%", fontFamily: "monospace" }}
                        value={eosEncutText}
                        onChange={(e) => setEosEncutText(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      k-Mesh 序列 (kx×ky×kz, E)
                      <textarea
                        className="exp-launcher-textarea"
                        style={{ minHeight: 52, width: "100%", fontFamily: "monospace" }}
                        value={eosKMeshText}
                        onChange={(e) => setEosKMeshText(e.target.value)}
                      />
                    </label>
                  </div>

                  {birchMurnaghanEval.ok ? (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      <div>
                        E₀ = {birchMurnaghanEval.eosFit.e0Ev.toFixed(4)} eV · R² ={" "}
                        {birchMurnaghanEval.eosFit.rSquared.toFixed(6)} · RMSE ={" "}
                        {(birchMurnaghanEval.eosFit.rmseMeVPerAtom ?? 0).toFixed(3)} meV/atom
                      </div>
                      {birchMurnaghanEval.eosFit.cubicLatticeConstantA !== null && (
                        <div>
                          平衡立方晶格常数 a₀ ={" "}
                          <strong>{birchMurnaghanEval.eosFit.cubicLatticeConstantA.toFixed(4)} Å</strong>
                        </div>
                      )}
                      <div>
                        Pulay 安全截断能 ≥{" "}
                        {birchMurnaghanEval.gate.encutReport?.eosPulaySafeEncutEv?.toFixed(1) ?? "—"}{" "}
                        eV · 综合正交误差 ={" "}
                        {birchMurnaghanEval.gate.combinedQuadratureErrorMeVPerAtom?.toFixed(3) ?? "—"}{" "}
                        meV/atom
                      </div>
                      {birchMurnaghanEval.gate.blockingReasons.map((b, i) => (
                        <div key={`dft-blk-${i}`} style={{ color: "#b91c1c" }}>
                          ⚠ {b}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {birchMurnaghanEval.error}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: POLYMERS GPC, MARK-HOUWINK & MAYO-LEWIS / FOX Tg
             ================================================================ */}
          {activeTab === "polymers" && (
            <div
              data-testid="materials-pane-polymers"
              style={{ display: "flex", flexDirection: "column", gap: 14 }}
            >
              <div className="exp-preset-chips">
                {POLYMER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="exp-chip"
                    data-testid={`poly-preset-${preset.id}`}
                    onClick={() => handleLoadPolyPreset(preset)}
                    style={{
                      borderColor:
                        activePolyPresetId === preset.id
                          ? "rgba(37,99,235,0.45)"
                          : "rgba(37,99,235,0.16)",
                      background:
                        activePolyPresetId === preset.id
                          ? "rgba(37,99,235,0.11)"
                          : "rgba(255,255,255,0.9)",
                      fontWeight: activePolyPresetId === preset.id ? 630 : 500,
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="exp-kpi-grid">
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">GPC 数均 / 重均分子量 Mn · Mw</span>
                  <strong className="exp-kpi-value" data-testid="poly-kpi-mn-mw">
                    {polymerEval.ok
                      ? `${(polymerEval.gpc.mn / 1000).toFixed(1)}k / ${(polymerEval.gpc.mw / 1000).toFixed(1)}k`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {polymerEval.ok
                      ? `分散度 Đ = ${polymerEval.gpc.dispersity.toFixed(3)} · Mz = ${(
                          polymerEval.gpc.mz / 1000
                        ).toFixed(1)}k g/mol`
                      : "待录入 GPC 切片"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">Mark-Houwink 特性黏数 [η] (Mw)</span>
                  <strong className="exp-kpi-value" data-testid="poly-kpi-viscosity">
                    {polymerEval.ok
                      ? `${polymerEval.mhAtMw.intrinsicViscosityMlPerG.toFixed(2)} mL/g`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {polymerEval.ok
                      ? `R_η = ${polymerEval.mhAtMw.viscometricHydrodynamicRadiusNm.toFixed(2)} nm · c* = ${(
                          polymerEval.mhAtMw.overlapConcentrationCStarGPerMl * 1000
                        ).toFixed(1)} mg/mL`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">Mayo-Lewis 瞬时共聚组成 F₁</span>
                  <strong className="exp-kpi-value" data-testid="poly-kpi-mayo-lewis">
                    {polymerEval.ok ? `F₁ = ${(polymerEval.copolyTg.F1 * 100).toFixed(1)} mol%` : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {polymerEval.ok
                      ? `r₁·r₂ = ${polymerEval.tendency.productR1R2.toFixed(3)} (${polymerEval.tendency.tendency})`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">共聚物 Fox / Flory-Fox Tg</span>
                  <strong className="exp-kpi-value" data-testid="poly-kpi-fox-tg">
                    {polymerEval.ok ? `${polymerEval.copolyTg.foxTgC.toFixed(1)} °C` : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {polymerEval.ok
                      ? `有限链长 Tg(Mn) = ${polymerEval.floryFox.tgC.toFixed(1)} °C (ΔTg = -${polymerEval.floryFox.depressionK.toFixed(
                          1,
                        )} K)`
                      : "—"}
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
                  gap: 12,
                }}
              >
                {/* GPC + Mark-Houwink + Carothers */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    1. SEC/GPC 切片积分 · Benoit 普适校正与 Carothers 缩聚度
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      信号基准 Basis
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={gpcBasis}
                        onChange={(e) => setGpcBasis(e.target.value as GpcDistributionBasis)}
                      >
                        <option value="weight">Weight (dRI/UV)</option>
                        <option value="number">Number (链摩尔分数)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      结构单元 M₀ (g/mol)
                      <input
                        type="number"
                        step="0.1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={repeatM0}
                        onChange={(e) => setRepeatM0(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      黏数单位
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={mhUnit}
                        onChange={(e) => setMhUnit(e.target.value as MarkHouwinkUnit)}
                      >
                        <option value="mL/g">mL/g</option>
                        <option value="dL/g">dL/g</option>
                      </select>
                    </label>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      标样 K₁
                      <input
                        type="number"
                        step="0.001"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={mhK}
                        onChange={(e) => setMhK(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      标样 a₁
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={mhA}
                        onChange={(e) => setMhA(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      待测 K₂
                      <input
                        type="number"
                        step="0.001"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={analyteK}
                        onChange={(e) => setAnalyteK(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      待测 a₂
                      <input
                        type="number"
                        step="0.01"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={analyteA}
                        onChange={(e) => setAnalyteA(e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      表观标样 M₁ (g/mol)
                      <input
                        type="number"
                        step="500"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={apparentStdM}
                        onChange={(e) => setApparentStdM(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      缩聚转化率 p (0..1)
                      <input
                        type="number"
                        step="0.005"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={carothersP}
                        onChange={(e) => setCarothersP(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      官能团配比 r (0..1]
                      <input
                        type="number"
                        step="0.005"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={carothersR}
                        onChange={(e) => setCarothersR(e.target.value)}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 11.5 }}>
                    SEC/GPC 切片序列 (每行: M_i [g/mol], Signal)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 68, width: "100%", fontFamily: "monospace" }}
                      value={gpcSlicesText}
                      onChange={(e) => setGpcSlicesText(e.target.value)}
                    />
                  </label>

                  {polymerEval.ok && (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      <div>
                        黏均 Mv = {polymerEval.gpc.mv ? Math.round(polymerEval.gpc.mv) : "—"} g/mol ·
                        Mp = {Math.round(polymerEval.gpc.mp)} g/mol · 构象:{" "}
                        <strong>{polymerEval.mhAtMw.conformation}</strong>
                      </div>
                      <div>
                        Benoit 普适校正真实分子量 M₂ ={" "}
                        <strong>{Math.round(polymerEval.universalCal.trueAnalyteMolarMass)} g/mol</strong>{" "}
                        (校正因子 {polymerEval.universalCal.molarMassCorrectionRatio.toFixed(3)}×)
                      </div>
                      <div>
                        Carothers 逐步聚合: Xn = {polymerEval.carothers.xn.toFixed(1)}, Xw ={" "}
                        {polymerEval.carothers.xw.toFixed(1)}, Đ ={" "}
                        {polymerEval.carothers.dispersity.toFixed(3)}
                      </div>
                    </div>
                  )}
                </div>

                {/* Mayo-Lewis + Fineman-Ross / Kelen-Tudos + Fox Tg */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    2. Mayo-Lewis 竞聚率 (r₁, r₂) · Kelen-Tüdős 回归与 Fox / Flory-Fox Tg
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      投料摩尔分数 f₁
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyF1}
                        onChange={(e) => setCopolyF1(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      竞聚率 r₁
                      <input
                        type="number"
                        step="0.02"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyR1}
                        onChange={(e) => setCopolyR1(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      竞聚率 r₂
                      <input
                        type="number"
                        step="0.02"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyR2}
                        onChange={(e) => setCopolyR2(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      Flory-Fox K
                      <input
                        type="number"
                        step="5000"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={floryFoxK}
                        onChange={(e) => setFloryFoxK(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      单体1式量 M₁
                      <input
                        type="number"
                        step="0.1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyM1}
                        onChange={(e) => setCopolyM1(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      单体2式量 M₂
                      <input
                        type="number"
                        step="0.1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyM2}
                        onChange={(e) => setCopolyM2(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      均聚 Tg₁ (°C)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyTg1C}
                        onChange={(e) => setCopolyTg1C(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      均聚 Tg₂ (°C)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={copolyTg2C}
                        onChange={(e) => setCopolyTg2C(e.target.value)}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 11.5 }}>
                    共聚组成拟合实验点 (每行: f₁_feed, F₁_copolymer · 位于 (0,1) 内部)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 62, width: "100%", fontFamily: "monospace" }}
                      value={mayoLewisFitText}
                      onChange={(e) => setMayoLewisFitText(e.target.value)}
                    />
                  </label>

                  {polymerEval.ok ? (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      <div>
                        质量分数 w₁ = {(polymerEval.copolyTg.w1 * 100).toFixed(1)} wt% · 恒比共聚点
                        (Azeotrope):{" "}
                        <strong>
                          {polymerEval.azeotrope.hasInteriorAzeotrope &&
                          polymerEval.azeotrope.f1Azeotropic !== undefined
                            ? `f₁,azeo = ${polymerEval.azeotrope.f1Azeotropic.toFixed(3)}`
                            : "无内部恒比点"}
                        </strong>
                      </div>
                      <div>序列倾向: {polymerEval.tendency.summary}</div>
                      {polymerEval.mlFit && (
                        <div style={{ color: "#1d4ed8" }}>
                          非线性 LM 竞聚率拟合: r₁ = {polymerEval.mlFit.r1.toFixed(3)}, r₂ ={" "}
                          {polymerEval.mlFit.r2.toFixed(3)} (R² = {polymerEval.mlFit.rSquared.toFixed(4)}
                          ; Kelen-Tüdős r₁ = {polymerEval.mlFit.kelenTudos.r1.toFixed(3)}, r₂ ={" "}
                          {polymerEval.mlFit.kelenTudos.r2.toFixed(3)})
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {polymerEval.error}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: OWENS-WENDT SFE, COLLOID DLVO & 5-MODEL ISOTHERMS
             ================================================================ */}
          {activeTab === "surfaces" && (
            <div
              data-testid="materials-pane-surfaces"
              style={{ display: "flex", flexDirection: "column", gap: 14 }}
            >
              <div className="exp-preset-chips">
                {SURFACE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="exp-chip"
                    data-testid={`surf-preset-${preset.id}`}
                    onClick={() => handleLoadSurfPreset(preset)}
                    style={{
                      borderColor:
                        activeSurfPresetId === preset.id
                          ? "rgba(37,99,235,0.45)"
                          : "rgba(37,99,235,0.16)",
                      background:
                        activeSurfPresetId === preset.id
                          ? "rgba(37,99,235,0.11)"
                          : "rgba(255,255,255,0.9)",
                      fontWeight: activeSurfPresetId === preset.id ? 630 : 500,
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="exp-kpi-grid">
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">Owens-Wendt 表面自由能 γ_S</span>
                  <strong className="exp-kpi-value" data-testid="surf-kpi-owrk">
                    {surfaceEval.ok
                      ? `${surfaceEval.surfaceModels.owensWendt.gammaTotalMnPerM.toFixed(2)} mN/m`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {surfaceEval.ok
                      ? `γ^d = ${surfaceEval.surfaceModels.owensWendt.gammaDispersiveMnPerM.toFixed(
                          1,
                        )} · γ^p = ${surfaceEval.surfaceModels.owensWendt.gammaPolarMnPerM.toFixed(
                          1,
                        )} (${surfaceEval.surfaceModels.owensWendt.polarityPercent.toFixed(1)}% 极性)`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">DLVO 静电排斥能垒 V_max</span>
                  <strong className="exp-kpi-value" data-testid="surf-kpi-dlvo-barrier">
                    {surfaceEval.ok
                      ? `${surfaceEval.dlvoProfile.barrierHeightKt.toFixed(1)} k_B T`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {surfaceEval.ok
                      ? `κ⁻¹ = ${surfaceEval.dlvoProfile.debyeLengthNm.toFixed(2)} nm · ${surfaceEval.dlvoProfile.stabilityRegime}`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">Schulze-Hardy 临界聚沉浓度 CCC</span>
                  <strong className="exp-kpi-value" data-testid="surf-kpi-ccc">
                    {surfaceEval.ok ? `${surfaceEval.schulzeHardy.cccMm.toFixed(1)} mM` : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {surfaceEval.ok
                      ? `反离子价态 z = ${surfaceEval.schulzeHardy.counterionValence} · Fuchs W = ${surfaceEval.dlvoProfile.fuchsStabilityRatioW.toExponential(
                          2,
                        )}`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">AICc 最优吸附等温线模型</span>
                  <strong className="exp-kpi-value" data-testid="surf-kpi-isotherm-best">
                    {surfaceEval.ok
                      ? surfaceEval.isothermSuite.bestModelByAicc.toUpperCase()
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {surfaceEval.ok
                      ? `Langmuir q_max = ${surfaceEval.isothermSuite.models.langmuir.qMax.toFixed(
                          1,
                        )} · D-R E = ${surfaceEval.isothermSuite.models.dubininRadushkevich.meanFreeEnergyKJPerMol.toFixed(
                          2,
                        )} kJ/mol`
                      : "—"}
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(305px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Owens-Wendt + Wu Harmonic + Wenzel/Cassie */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    1. Owens-Wendt / Wu 调和平均表面能与 Wenzel-Cassie 润湿相变
                  </strong>
                  <label style={{ fontSize: 11.5 }}>
                    探针液体接触角 θ (°) [内置: {Object.keys(PROBE_LIQUIDS).join(", ")}]
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 68, width: "100%", fontFamily: "monospace" }}
                      value={contactAnglesText}
                      onChange={(e) => setContactAnglesText(e.target.value)}
                    />
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      Wenzel 粗糙度因子 r (&gt;1)
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={wenzelR}
                        onChange={(e) => setWenzelR(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      Cassie 固相分数 f_s (0..1)
                      <input
                        type="number"
                        step="0.02"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={cassieFs}
                        onChange={(e) => setCassieFs(e.target.value)}
                      />
                    </label>
                  </div>
                  {surfaceEval.ok && (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      <div>
                        OWRK R² = {surfaceEval.surfaceModels.owensWendt.rSquared.toFixed(4)} (RMSE ={" "}
                        {surfaceEval.surfaceModels.owensWendt.contactAngleRmseDeg.toFixed(2)}°) · Wu
                        Harmonic γ_S ={" "}
                        {surfaceEval.surfaceModels.wuHarmonic.gammaTotalMnPerM.toFixed(2)} mN/m
                      </div>
                      {surfaceEval.wettingTransition && (
                        <div>
                          水滴粗糙态: Wenzel θ* ={" "}
                          {surfaceEval.wettingTransition.wenzelApparentAngleDeg.toFixed(1)}° vs
                          Cassie-Baxter θ* ={" "}
                          {surfaceEval.wettingTransition.cassieBaxterApparentAngleDeg.toFixed(1)}° (
                          <strong>{surfaceEval.wettingTransition.thermodynamicallyStableState}</strong>
                          )
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Colloid DLVO Potential & Schulze-Hardy CCC */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    2. 纳米胶体 DLVO 相互作用势垒与 Schulze-Hardy 聚沉阈值
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      粒径半径 a (nm)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoRadiusNm}
                        onChange={(e) => setDlvoRadiusNm(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      Zeta 电位 ζ (mV)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoZetaMv}
                        onChange={(e) => setDlvoZetaMv(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      盐浓度 (mM)
                      <input
                        type="number"
                        step="0.5"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoSaltMm}
                        onChange={(e) => setDlvoSaltMm(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      水相 Hamaker 常数
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoHamakerKey}
                        onChange={(e) =>
                          setDlvoHamakerKey(
                            e.target.value as keyof typeof REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J,
                          )
                        }
                      >
                        <option value="amorphousSilica">SiO₂ (0.83×10⁻²⁰ J)</option>
                        <option value="polystyreneLatex">PS Latex (1.3×10⁻²⁰ J)</option>
                        <option value="aluminaAlpha">α-Al₂O₃ (4.17×10⁻²⁰ J)</option>
                        <option value="titaniaAnatase">Anatase TiO₂ (5.35×10⁻²⁰ J)</option>
                        <option value="silver">Ag (2.0×10⁻¹⁹ J)</option>
                        <option value="gold">Au (2.5×10⁻¹⁹ J)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      反离子价态 z
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoValence}
                        onChange={(e) => setDlvoValence(e.target.value)}
                      >
                        <option value="1">1:1 (NaCl/KCl)</option>
                        <option value="2">2:2 (MgSO₄/二价)</option>
                        <option value="3">3:3 (高价絮凝离子)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      双电层模型
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoEdlModel}
                        onChange={(e) => setDlvoEdlModel(e.target.value as EdlModel)}
                      >
                        <option value="hhf_constant_potential">HHF 恒电位</option>
                        <option value="lsa_gouy_chapman">Gouy-Chapman LSA</option>
                        <option value="bell_levine_mccartney">Bell-Levine-McCartney</option>
                        <option value="constant_charge">Wiese-Healy 恒电荷</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      vdW 吸引模型
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={dlvoVdwModel}
                        onChange={(e) => setDlvoVdwModel(e.target.value as VdwModel)}
                      >
                        <option value="hamaker_exact">Hamaker 1937 精确球体</option>
                        <option value="derjaguin">Derjaguin 近场近似</option>
                      </select>
                    </label>
                  </div>

                  {surfaceEval.ok && (
                    <>
                      <img
                        alt="胶体 DLVO 总势能与静电势垒曲线"
                        data-testid="dlvo-potential-svg-img"
                        src={toSvgDataUri(surfaceEval.dlvoSvg)}
                        style={{ width: "100%", height: "auto", borderRadius: 10 }}
                      />
                      <div style={{ fontSize: 11 }}>
                        z=1/2/3 CCC 对比:{" "}
                        {surfaceEval.schulzeHardy.valenceComparison
                          .map((v) => `z=${v.valence}: ${v.cccMm.toFixed(2)} mM`)
                          .join(" · ")}
                      </div>
                    </>
                  )}
                </div>

                {/* 5-Model Adsorption Isotherm Suite */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    3. 五模型非线性吸附等温线套件 (Langmuir / Freundlich / Sips / Temkin / D-R)
                  </strong>
                  <label style={{ fontSize: 11.5 }}>
                    等温吸附温度 (°C)
                    <input
                      type="number"
                      step="1"
                      className="exp-input"
                      style={{ width: "100%" }}
                      value={isothermTempC}
                      onChange={(e) => setIsothermTempC(e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5 }}>
                    平衡浓度与吸附量 (每行: C_e, q_e · 至少 3 组不同 C_e &gt; 0)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 74, width: "100%", fontFamily: "monospace" }}
                      value={isothermText}
                      onChange={(e) => setIsothermText(e.target.value)}
                    />
                  </label>
                  {surfaceEval.ok ? (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 5 }}>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.18)", textAlign: "left" }}>
                            <th>#</th>
                            <th>模型</th>
                            <th>R²</th>
                            <th>RMSE</th>
                            <th>AICc</th>
                            <th>权重 w_i</th>
                          </tr>
                        </thead>
                        <tbody>
                          {surfaceEval.isothermSuite.rankings.map((rk) => (
                            <tr key={rk.model} style={{ borderBottom: "1px solid rgba(148,163,184,0.16)" }}>
                              <td>{rk.rankByAicc}</td>
                              <td style={{ fontWeight: rk.rankByAicc === 1 ? 650 : 400 }}>
                                {rk.model}
                              </td>
                              <td>{rk.rSquared.toFixed(4)}</td>
                              <td>{rk.rmse.toFixed(2)}</td>
                              <td>{Number.isFinite(rk.aicc) ? rk.aicc.toFixed(1) : "∞"}</td>
                              <td>
                                {rk.akaikeWeight !== undefined
                                  ? `${(rk.akaikeWeight * 100).toFixed(1)}%`
                                  : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div>
                        Langmuir 分离因子 R_L ={" "}
                        {surfaceEval.isothermSuite.models.langmuir.rL.toFixed(4)} (
                        {surfaceEval.isothermSuite.models.langmuir.separationRegime}) ·{" "}
                        {surfaceEval.isothermSuite.models.dubininRadushkevich.mechanismSummary}
                      </div>
                    </div>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {surfaceEval.error}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: PLASMONIC MIE LSPR SVG & ROPER PHOTOTHERMAL SVG
             ================================================================ */}
          {activeTab === "plasmonic-photothermal" && (
            <div
              data-testid="materials-pane-plasmonic-photothermal"
              style={{ display: "flex", flexDirection: "column", gap: 14 }}
            >
              <div className="exp-preset-chips">
                {PLASMONIC_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="exp-chip"
                    data-testid={`plas-preset-${preset.id}`}
                    onClick={() => handleLoadPlasPreset(preset)}
                    style={{
                      borderColor:
                        activePlasPresetId === preset.id
                          ? "rgba(37,99,235,0.45)"
                          : "rgba(37,99,235,0.16)",
                      background:
                        activePlasPresetId === preset.id
                          ? "rgba(37,99,235,0.11)"
                          : "rgba(255,255,255,0.9)",
                      fontWeight: activePlasPresetId === preset.id ? 630 : 500,
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="exp-kpi-grid">
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">LSPR 共振峰波长 λ_LSPR</span>
                  <strong className="exp-kpi-value" data-testid="plas-kpi-lspr-nm">
                    {plasmonicPhotothermalEval.ok
                      ? `${plasmonicPhotothermalEval.lspr.lambdaLsprNm.toFixed(1)} nm`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {plasmonicPhotothermalEval.ok
                      ? `FWHM = ${
                          plasmonicPhotothermalEval.lspr.fwhmNm?.toFixed(1) ?? "—"
                        } nm · Q = ${plasmonicPhotothermalEval.lspr.qualityFactor?.toFixed(1) ?? "—"}`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">折射率灵敏度 S 与品质因数 FOM</span>
                  <strong className="exp-kpi-value" data-testid="plas-kpi-sensitivity">
                    {plasmonicPhotothermalEval.ok &&
                    plasmonicPhotothermalEval.lspr.refractiveIndexSensitivityNmPerRiu !== null
                      ? `${plasmonicPhotothermalEval.lspr.refractiveIndexSensitivityNmPerRiu.toFixed(
                          1,
                        )} nm/RIU`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {plasmonicPhotothermalEval.ok
                      ? `FOM = ${
                          plasmonicPhotothermalEval.lspr.figureOfMeritPerRiu?.toFixed(2) ?? "—"
                        } RIU⁻¹ · ε_mol = ${plasmonicPhotothermalEval.lspr.peakMolarExtinctionPerMPerCm.toExponential(
                          2,
                        )} M⁻¹cm⁻¹`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">Roper 光热转换效率 η_PT</span>
                  <strong className="exp-kpi-value" data-testid="plas-kpi-eta-pt">
                    {plasmonicPhotothermalEval.ok
                      ? `${plasmonicPhotothermalEval.roper.etaPtPercent.toFixed(2)}%`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {plasmonicPhotothermalEval.ok
                      ? `τ_s = ${plasmonicPhotothermalEval.roper.tauSec.toFixed(1)} s · hS = ${plasmonicPhotothermalEval.roper.hSMwPerK.toFixed(
                          2,
                        )} mW/K`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">1-Sun 界面光热蒸汽转换效率 η_solar</span>
                  <strong className="exp-kpi-value" data-testid="plas-kpi-eta-solar">
                    {plasmonicPhotothermalEval.ok
                      ? `${plasmonicPhotothermalEval.solarEvap.solarToVaporEfficiencyPercent.toFixed(
                          1,
                        )}%`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {plasmonicPhotothermalEval.ok
                      ? `净蒸发通量 = ${plasmonicPhotothermalEval.solarEvap.netEvaporationRateKgPerM2H.toFixed(
                          2,
                        )} kg·m⁻²·h⁻¹`
                      : "—"}
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Au / Ag / Cu Plasmonic Mie LSPR Simulator + SVG */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <div className="exp-step-top">
                    <strong style={{ fontSize: 13 }}>
                      1. Au / Ag / Cu 等离激元纳米球 Drude-Lorentz Mie 消光谱
                    </strong>
                    {plasmonicPhotothermalEval.ok && (
                      <button
                        type="button"
                        className="button secondary-button compact-button"
                        onClick={() =>
                          triggerSvgDownload(
                            plasmonicPhotothermalEval.lspr.svg,
                            `${lsprMetal}-lspr-extinction.svg`,
                          )
                        }
                      >
                        下载 LSPR SVG
                      </button>
                    )}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      贵金属种类
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={lsprMetal}
                        onChange={(e) => setLsprMetal(e.target.value as PlasmonicMetal)}
                      >
                        <option value="Au">Gold (Au)</option>
                        <option value="Ag">Silver (Ag)</option>
                        <option value="Cu">Copper (Cu)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      颗粒半径 R (nm)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={lsprRadiusNm}
                        onChange={(e) => setLsprRadiusNm(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      介质折射率 n_m
                      <input
                        type="number"
                        step="0.001"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={lsprMediumN}
                        onChange={(e) => setLsprMediumN(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      偶极近似模型
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={lsprApprox}
                        onChange={(e) => setLsprApprox(e.target.value as MieDipoleApproximation)}
                      >
                        <option value="quasi_static">Quasi-Static (Rayleigh)</option>
                        <option value="mlwa">MLWA (含辐射阻尼/延迟)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      介电函数库
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={lsprDielectricModel}
                        onChange={(e) =>
                          setLsprDielectricModel(e.target.value as DielectricModelPreset)
                        }
                      >
                        <option value="default_drude_lorentz">Rakic / Johnson-Christy</option>
                        <option value="rakic_1998">Rakic 1998 Broadband</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      Kreibig 表面散射 A
                      <input
                        type="number"
                        step="0.1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={lsprScatteringA}
                        onChange={(e) => setLsprScatteringA(e.target.value)}
                      />
                    </label>
                  </div>

                  {plasmonicPhotothermalEval.ok ? (
                    <>
                      <img
                        alt={`${lsprMetal} 等离激元纳米球 LSPR 消光与吸收散射截面谱`}
                        data-testid="plasmonic-lspr-svg-img"
                        src={toSvgDataUri(plasmonicPhotothermalEval.lspr.svg)}
                        style={{ width: "100%", height: "auto", borderRadius: 10 }}
                      />
                      <div style={{ fontSize: 11.5 }}>
                        峰值截面 C_ext = {plasmonicPhotothermalEval.lspr.peakCExtNm2.toFixed(1)} nm²
                        (散射反照率{" "}
                        {(plasmonicPhotothermalEval.lspr.peakScatteringAlbedo * 100).toFixed(1)}%) ·
                        Γ₀(R) ={" "}
                        {plasmonicPhotothermalEval.lspr.sizeDamping.totalDampingEv.toFixed(3)} eV
                      </div>
                      {plasmonicPhotothermalEval.lspr.physicalWarnings.map((w, i) => (
                        <div key={`lspr-w-${i}`} style={{ fontSize: 11.5, color: "#b45309" }}>
                          ⚠ {w}
                        </div>
                      ))}
                    </>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {plasmonicPhotothermalEval.error}
                    </div>
                  )}
                </div>

                {/* Roper Photothermal Efficiency + Dual-Panel SVG */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <div className="exp-step-top">
                    <strong style={{ fontSize: 13 }}>
                      2. Roper 暗冷却时间常数光热转换效率 (η_PT) 与界面光蒸汽
                    </strong>
                    {plasmonicPhotothermalEval.ok && (
                      <button
                        type="button"
                        className="button secondary-button compact-button"
                        onClick={() =>
                          triggerSvgDownload(
                            plasmonicPhotothermalEval.roper.svg,
                            "roper-photothermal-efficiency.svg",
                          )
                        }
                      >
                        下载 Roper SVG
                      </button>
                    )}
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      激光波长 (nm)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptLaserNm}
                        onChange={(e) => setPtLaserNm(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      环境温度 T_amb
                      <input
                        type="number"
                        step="0.1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptAmbientC}
                        onChange={(e) => setPtAmbientC(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      溶液质量 m (g)
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptSolMassG}
                        onChange={(e) => setPtSolMassG(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      石英皿有效 m (g)
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptCellMassG}
                        onChange={(e) => setPtCellMassG(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      激光功率 I (W)
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptLaserPowerW}
                        onChange={(e) => setPtLaserPowerW(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      吸光度 A_λ
                      <input
                        type="number"
                        step="0.02"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptAbsorbance}
                        onChange={(e) => setPtAbsorbance(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      空白热基线 Q₀ (mW)
                      <input
                        type="number"
                        step="0.5"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ptBaselineMw}
                        onChange={(e) => setPtBaselineMw(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      1-Sun 蒸发率
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={solarLightRate}
                        onChange={(e) => setSolarLightRate(e.target.value)}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 11.5 }}>
                    激光关闭后暗冷却温度曲线 (每行: t_sec, T_°C)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 62, width: "100%", fontFamily: "monospace" }}
                      value={ptCoolingText}
                      onChange={(e) => setPtCoolingText(e.target.value)}
                    />
                  </label>

                  {plasmonicPhotothermalEval.ok && (
                    <>
                      <img
                        alt="Roper 暗冷却指数衰减与 -ln(θ) 线性化光热效率图"
                        data-testid="photothermal-roper-svg-img"
                        src={toSvgDataUri(plasmonicPhotothermalEval.roper.svg)}
                        style={{ width: "100%", height: "auto", borderRadius: 10 }}
                      />
                      <div style={{ fontSize: 11.5 }}>
                        ΔT_max = {plasmonicPhotothermalEval.roper.deltaTMaxK.toFixed(2)} K · 吸收光功率
                        P_abs ={" "}
                        {(plasmonicPhotothermalEval.roper.absorbedOpticalPowerWatts * 1000).toFixed(1)}{" "}
                        mW · -ln(θ) 拟合 R² ={" "}
                        {plasmonicPhotothermalEval.roper.coolingFit?.rSquared.toFixed(4) ?? "—"}
                      </div>
                      {plasmonicPhotothermalEval.roper.warnings.map((w, i) => (
                        <div key={`pt-w-${i}`} style={{ fontSize: 11.5, color: "#b45309" }}>
                          ⚠ {w}
                        </div>
                      ))}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 5: ROBESON MEMBRANE, THERMOELECTRIC ZT & STRESS-STRAIN
             ================================================================ */}
          {activeTab === "functional-transport" && (
            <div
              data-testid="materials-pane-functional-transport"
              style={{ display: "flex", flexDirection: "column", gap: 14 }}
            >
              <div className="exp-preset-chips">
                {FUNCTIONAL_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="exp-chip"
                    data-testid={`func-preset-${preset.id}`}
                    onClick={() => handleLoadFuncPreset(preset)}
                    style={{
                      borderColor:
                        activeFuncPresetId === preset.id
                          ? "rgba(37,99,235,0.45)"
                          : "rgba(37,99,235,0.16)",
                      background:
                        activeFuncPresetId === preset.id
                          ? "rgba(37,99,235,0.11)"
                          : "rgba(255,255,255,0.9)",
                      fontWeight: activeFuncPresetId === preset.id ? 630 : 500,
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="exp-kpi-grid">
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">气体膜理想选择性 α ({memGasPair})</span>
                  <strong className="exp-kpi-value" data-testid="func-kpi-robeson">
                    {functionalTransportEval.ok
                      ? `α = ${functionalTransportEval.robeson.idealSelectivity.toFixed(2)}`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {functionalTransportEval.ok
                      ? `2008 距离: ${
                          functionalTransportEval.robeson.bound2008.signedOrthogonalLog10Distance >= 0
                            ? "+"
                            : ""
                        }${functionalTransportEval.robeson.bound2008.signedOrthogonalLog10Distance.toFixed(
                          3,
                        )} dec`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">峰值与工程累积热电优值 ZT</span>
                  <strong className="exp-kpi-value" data-testid="func-kpi-zt">
                    {functionalTransportEval.ok && functionalTransportEval.teEngineering
                      ? `zT_max = ${functionalTransportEval.teEngineering.peakZt.toFixed(2)}`
                      : functionalTransportEval.ok && functionalTransportEval.teSingle
                        ? `zT = ${functionalTransportEval.teSingle.zT.toFixed(2)}`
                        : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {functionalTransportEval.ok && functionalTransportEval.teEngineering
                      ? `(ZT)_eng = ${functionalTransportEval.teEngineering.zTEngineering.toFixed(
                          2,
                        )} · η_max = ${functionalTransportEval.teEngineering.engineeringMaxEfficiencyPercent.toFixed(
                          2,
                        )}%`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">杨氏模量 E 与 0.2% 屈服强度</span>
                  <strong className="exp-kpi-value" data-testid="func-kpi-modulus-yield">
                    {functionalTransportEval.ok
                      ? `${functionalTransportEval.stressStrain.youngsModulusGPa.toFixed(1)} GPa`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {functionalTransportEval.ok
                      ? `σ_y0.2 = ${
                          functionalTransportEval.stressStrain.yieldStrength02MPa !== null
                            ? `${functionalTransportEval.stressStrain.yieldStrength02MPa.toFixed(1)} MPa`
                            : "脆性断裂(无屈服)"
                        } · UTS = ${functionalTransportEval.stressStrain.utsMPa.toFixed(1)} MPa`
                      : "—"}
                  </span>
                </div>

                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <span className="exp-kpi-label">断裂韧性 U_T 与延展性分级</span>
                  <strong className="exp-kpi-value" data-testid="func-kpi-toughness">
                    {functionalTransportEval.ok
                      ? `${functionalTransportEval.stressStrain.toughnessMJPerM3.toFixed(2)} MJ/m³`
                      : "—"}
                  </strong>
                  <span className="exp-kpi-meta">
                    {functionalTransportEval.ok
                      ? `断裂延伸率 = ${functionalTransportEval.stressStrain.elongationAtBreakPercent.toFixed(
                          1,
                        )}% (${functionalTransportEval.stressStrain.ductilityClassification})`
                      : "—"}
                  </span>
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(305px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Card 5A: Gas Separation Membrane Robeson 2008/2019 & Daynes-Barrer Time-Lag */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    1. 气体分离膜 Robeson 2008/2019 上限与 Time-Lag 扩散/溶解度分解
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      标准气体对
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={memGasPair}
                        onChange={(e) => setMemGasPair(e.target.value as RobesonGasPair)}
                      >
                        <option value="CO2/N2">CO₂ / N₂ (烟气碳捕集)</option>
                        <option value="CO2/CH4">CO₂ / CH₄ (天然气脱碳)</option>
                        <option value="O2/N2">O₂ / N₂ (富氧空分)</option>
                        <option value="H2/N2">H₂ / N₂ (合成氨尾气回收)</option>
                        <option value="H2/CO2">H₂ / CO₂ (变换气提氢)</option>
                        <option value="C3H6/C3H8">C₃H₆ / C₃H₈ (丙烯/丙烷分离)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      膜选择层厚度 L (μm)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={memThicknessUm}
                        onChange={(e) => setMemThicknessUm(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      快气渗透系数 P_fast (Barrer)
                      <input
                        type="number"
                        step="1"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={memFastBarrer}
                        onChange={(e) => setMemFastBarrer(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      慢气渗透系数 P_slow (Barrer)
                      <input
                        type="number"
                        step="0.05"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={memSlowBarrer}
                        onChange={(e) => setMemSlowBarrer(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      Daynes-Barrer 时滞 θ (s)
                      <input
                        type="number"
                        step="0.5"
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={memTimeLagSec}
                        onChange={(e) => setMemTimeLagSec(e.target.value)}
                      />
                    </label>
                  </div>

                  {functionalTransportEval.ok && (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 5 }}>
                      <div>
                        <span
                          className="exp-status-badge"
                          data-status={
                            functionalTransportEval.robeson.bound2008.surpassesUpperBound
                              ? "completed"
                              : "waiting_approval"
                          }
                        >
                          {functionalTransportEval.robeson.performanceTier}
                        </span>
                      </div>
                      <div>
                        2008 上限选择性 @ P_fast ={" "}
                        {functionalTransportEval.robeson.bound2008.upperBoundSelectivityAtP.toFixed(2)}{" "}
                        · 2019 PIMs 上限选择性 ={" "}
                        {functionalTransportEval.robeson.bound2019.upperBoundSelectivityAtP.toFixed(2)}
                      </div>
                      <div>
                        渗透通量 Q = {functionalTransportEval.timeLag.permeanceGpu.toFixed(2)} GPU · D ={" "}
                        {functionalTransportEval.timeLag.diffusivityCm2PerS.toExponential(2)} cm²/s · S ={" "}
                        {functionalTransportEval.timeLag.solubilityCm3StpPerCm3CmHg.toExponential(2)}{" "}
                        cm³(STP)/(cm³·cmHg)
                      </div>
                      <div>
                        Freeman 理论分子筛分斜率 λ_theo ={" "}
                        {functionalTransportEval.freeman.theoreticalLambdaSlope.toFixed(3)} (经验 2008
                        λ = {functionalTransportEval.freeman.empirical2008LambdaSlope.toFixed(3)})
                      </div>
                    </div>
                  )}
                </div>

                {/* Card 5B: Thermoelectric Wiedemann-Franz & Kim Engineering ZT */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    2. 热电输运 Wiedemann-Franz 晶格热导分解与工程转换效率
                  </strong>
                  <label style={{ fontSize: 11.5 }}>
                    Lorenz 数模型 L (10⁻⁸ W·Ω·K⁻²)
                    <select
                      className="exp-input"
                      style={{ width: "100%" }}
                      value={teLorenzModel}
                      onChange={(e) => setTeLorenzModel(e.target.value as LorenzNumberModel)}
                    >
                      <option value="kim">Kim 2015 经验公式 1.5 + exp(-|S|/116)</option>
                      <option value="sommerfeld">Sommerfeld 简并金属极限 (2.443)</option>
                      <option value="non_degenerate">非简并声学声子散射极限 (1.485)</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5 }}>
                    多温区热电参数 (每行: T_K, S_μV/K, σ_S/cm, κ_tot_W/mK)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 84, width: "100%", fontFamily: "monospace" }}
                      value={teCurveText}
                      onChange={(e) => setTeCurveText(e.target.value)}
                    />
                  </label>

                  {functionalTransportEval.ok && functionalTransportEval.teEngineering && (
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 5 }}>
                      <div>
                        温差区间 [{functionalTransportEval.teEngineering.coldSideTemperatureK} K →{" "}
                        {functionalTransportEval.teEngineering.hotSideTemperatureK} K] · 平均 zT_avg ={" "}
                        {functionalTransportEval.teEngineering.averageZt.toFixed(2)} · 峰值 @{" "}
                        {functionalTransportEval.teEngineering.peakZtTemperatureK} K
                      </div>
                      <div>
                        开路电压 V_oc ={" "}
                        {(functionalTransportEval.teEngineering.openCircuitVoltageV * 1000).toFixed(1)}{" "}
                        mV · 匹配负载功率密度 ={" "}
                        {functionalTransportEval.teEngineering.matchedLoadPowerDensityWPerCm2.toFixed(2)}{" "}
                        W/cm² (Carnot{" "}
                        {functionalTransportEval.teEngineering.carnotEfficiencyPercent.toFixed(1)}%)
                      </div>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid rgba(37,99,235,0.18)", textAlign: "left" }}>
                            <th>T (K)</th>
                            <th>PF (μW/cmK²)</th>
                            <th>κ_e / κ_L</th>
                            <th>zT</th>
                          </tr>
                        </thead>
                        <tbody>
                          {functionalTransportEval.teEngineering.evaluatedPoints.map((pt) => (
                            <tr
                              key={`te-${pt.temperatureK}`}
                              style={{ borderBottom: "1px solid rgba(148,163,184,0.16)" }}
                            >
                              <td>{pt.temperatureK}</td>
                              <td>{pt.powerFactorUwPerCmK2.toFixed(1)}</td>
                              <td>
                                {pt.electronicThermalConductivityWPerMK.toFixed(2)} /{" "}
                                {pt.latticeThermalConductivityWPerMK.toFixed(2)}
                              </td>
                              <td style={{ fontWeight: 630 }}>{pt.zT.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Card 5C: Uniaxial Tensile/Compressive Stress-Strain Analyzer */}
                <div className="exp-step-card" style={{ border: "1px solid rgba(37,99,235,0.16)" }}>
                  <strong style={{ fontSize: 13 }}>
                    3. 单轴拉伸/压缩应力-应变力学曲线 (ASTM E8 / D638 屈服、韧性与 Hollomon 硬化)
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11.5 }}>
                      加载模式
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ssMode}
                        onChange={(e) => setSsMode(e.target.value as LoadingMode)}
                      >
                        <option value="tension">Tension (拉伸)</option>
                        <option value="compression">Compression (压缩)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      应变单位
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ssStrainUnit}
                        onChange={(e) => setSsStrainUnit(e.target.value as StrainUnit)}
                      >
                        <option value="percent">Percent (%)</option>
                        <option value="ratio">Ratio (mm/mm)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5 }}>
                      应力单位
                      <select
                        className="exp-input"
                        style={{ width: "100%" }}
                        value={ssStressUnit}
                        onChange={(e) => setSsStressUnit(e.target.value as StressUnit)}
                      >
                        <option value="MPa">MPa</option>
                        <option value="GPa">GPa</option>
                      </select>
                    </label>
                  </div>

                  <label style={{ fontSize: 11.5, display: "flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={ssCompensateToe}
                      onChange={(e) => setSsCompensateToe(e.target.checked)}
                    />
                    <span>启用 ASTM E8 / D638 初始松弛趾区补偿 (Toe-Region Slack Compensation)</span>
                  </label>

                  <label style={{ fontSize: 11.5 }}>
                    工程应力-应变数据 (每行: Strain, Stress · 应变单调递增)
                    <textarea
                      className="exp-launcher-textarea"
                      style={{ minHeight: 74, width: "100%", fontFamily: "monospace" }}
                      value={ssCurveText}
                      onChange={(e) => setSsCurveText(e.target.value)}
                    />
                  </label>

                  {functionalTransportEval.ok ? (
                    <>
                      <img
                        alt="单轴工程与真实应力-应变曲线及 0.2% 偏置屈服点"
                        data-testid="stress-strain-svg-img"
                        src={toSvgDataUri(functionalTransportEval.stressStrainSvg)}
                        style={{ width: "100%", height: "auto", borderRadius: 10 }}
                      />
                      <div style={{ fontSize: 11.5 }}>
                        弹性回弹模量 U_r ={" "}
                        {functionalTransportEval.stressStrain.modulusOfResilienceMJPerM3.toFixed(3)}{" "}
                        MJ/m³ · 真实抗拉强度 σ_UTS,true ={" "}
                        {functionalTransportEval.stressStrain.trueUtsMPa.toFixed(1)} MPa
                        {functionalTransportEval.stressStrain.hollomonHardening &&
                          ` · Hollomon n = ${functionalTransportEval.stressStrain.hollomonHardening.strainHardeningExponentN.toFixed(
                            3,
                          )}, K = ${functionalTransportEval.stressStrain.hollomonHardening.strengthCoefficientKMPa.toFixed(
                            0,
                          )} MPa`}
                      </div>
                    </>
                  ) : (
                    <div className="exp-status-badge" data-status="failed">
                      {functionalTransportEval.error}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default MaterialsCrystallographyPanel;
