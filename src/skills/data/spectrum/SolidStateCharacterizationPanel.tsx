import { useMemo, useState, type CSSProperties } from "react";
import { Icon, type IconName } from "../../../renderer/components/Icon";
import {
  DEFAULT_SCHERRER_SHAPE_FACTOR_K,
  XRD_ANODE_WAVELENGTHS_ANGSTROM,
  computeScherrerCrystalliteSize,
  fitWilliamsonHall,
  refineLatticeParameters,
  resolveXrdWavelengthAngstrom,
  type BroadeningProfileMode,
  type LatticeRefinementResult,
  type MillerReflectionInput,
  type WilliamsonHallPeakInput,
  type WilliamsonHallResult,
  type XrdAnodeType,
} from "../../../shared/scientific-engines/spectroscopy/xrdScherrerWilliamsonHall";
import {
  HC_EV_NM,
  analyzeUvVisKubelkaMunkTauc,
  fitTaucBandGap,
  kubelkaMunkFromReflectance,
  reflectanceFromKubelkaMunk,
  wavelengthNmToEv,
  type DualTaucComparisonResult,
  type ReflectanceUnit,
  type TaucBandGapResult,
  type TaucBaselineMode,
  type TaucTransitionType,
  type UvVisDrsPoint,
} from "../../../shared/scientific-engines/spectroscopy/uvVisKubelkaMunkTauc";
import {
  analyzePhysisorptionPorosity,
  computeHarkinsJuraThicknessNm,
  computeRouquerolBetSurfaceArea,
  resolveAdsorbateProperties,
  type BetSurfaceAreaResult,
  type IsothermPoint,
  type PhysisorptionAdsorbateId,
  type PhysisorptionPorosityResult,
  type ThicknessModel,
  type UptakeUnit,
} from "../../../shared/scientific-engines/spectroscopy/betRouquerolPorosity";
import {
  DEFAULT_ADVENTITIOUS_C1S_EV,
  XPS_ANODE_ENERGIES_EV,
  auditXpsSpectrumFit,
  type XpsAnodeSource,
  type XpsFittedDoubletInput,
  type XpsPeakMeasurement,
  type XpsSpectrumAuditReport,
} from "../../../shared/scientific-engines/spectroscopy/xpsChargeSpinOrbitAudit";
import {
  STANDARD_RAMAN_LASERS_NM,
  STAGE1_STAGE2_CROSSOVER_LA_NM,
  analyzeRamanCarbonDefects,
  evaluateLuccheseCancadoIdIg,
  extractAndAnalyzeCarbonRamanSpectrum,
  predictMultiLaserRamanResponse,
  type DefectDensityFormula,
  type MultiLaserRamanPrediction,
  type RamanCarbonDefectResult,
  type SpectrumRamanDefectResult,
} from "../../../shared/scientific-engines/spectroscopy/ramanCarbonDefectIdIg";

export type SolidStateSubTabId =
  | "xrd"
  | "uvvis-drs"
  | "bet-porosity"
  | "xps-audit"
  | "raman-carbon";

export interface SolidStateCharacterizationPanelProps {
  /** Initial active sub-tab (default: "xrd"). */
  readonly initialTab?: SolidStateSubTabId;
  /** Whether the Liquid Glass collapsible workbench starts expanded (default: true). */
  readonly defaultExpanded?: boolean;
  /** Optional active sample name passed from parent `/spectrum` workspace. */
  readonly activeSampleName?: string;
  /** Optional dismiss handler when docked inside `/spectrum`. */
  readonly onDismiss?: () => void;
}

const SUB_TABS: ReadonlyArray<{
  readonly id: SolidStateSubTabId;
  readonly label: string;
  readonly shortBadge: string;
  readonly icon: IconName;
}> = [
  {
    id: "xrd",
    label: "1. Powder XRD Scherrer & W-H",
    shortBadge: "Bragg · Scherrer · W-H · Cell",
    icon: "cube",
  },
  {
    id: "uvvis-drs",
    label: "2. UV-Vis DRS Kubelka-Munk & Tauc",
    shortBadge: "F(R∞) · Makula Eg SVG",
    icon: "spectrum",
  },
  {
    id: "bet-porosity",
    label: "3. ISO-9277 Rouquerol BET & BJH",
    shortBadge: "N₂/Ar · t-Plot · BJH",
    icon: "chart",
  },
  {
    id: "xps-audit",
    label: "4. XPS C 1s & Spin-Orbit Auditor",
    shortBadge: "ΔBE · 2J+1 · Coster-Kronig",
    icon: "shield",
  },
  {
    id: "raman-carbon",
    label: "5. Carbon Raman ID/IG & La / nD",
    shortBadge: "Cançado λ⁴ · Lucchese",
    icon: "wave",
  },
] as const;

// ============================================================================
// Liquid Glass Style Tokens (macOS 26 Blue-and-White Crisp Palette)
// ============================================================================

const GLASS_CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  background:
    "linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(241,247,255,0.90) 100%)",
  backdropFilter: "blur(18px) saturate(145%)",
  WebkitBackdropFilter: "blur(18px) saturate(145%)",
  boxShadow:
    "inset 0 1px 0 rgba(255,255,255,0.82), 0 10px 28px rgba(37,99,235,0.06)",
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 12,
  color: "#0f172a",
};

const SUB_PANEL_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 13,
  background: "rgba(255,255,255,0.88)",
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const KPI_CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.15)",
  borderRadius: 12,
  background:
    "linear-gradient(180deg, rgba(255,255,255,0.97) 0%, rgba(239,246,255,0.72) 100%)",
  padding: "11px 13px",
};

function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ============================================================================
// 1. Powder XRD Presets, Parsers & Williamson-Hall SVG Renderer
// ============================================================================

interface XrdCatalystPreset {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly anode: XrdAnodeType;
  readonly shapeFactorK: number;
  readonly fwhmInstrumentalDeg: number;
  readonly broadeningMode: BroadeningProfileMode;
  readonly crystalSystem: "cubic" | "hexagonal" | "none";
  readonly singleTwoThetaDeg: number;
  readonly singleFwhmDeg: number;
  readonly peaksCsv: string;
}

const XRD_PRESETS: readonly XrdCatalystPreset[] = [
  {
    id: "ceo2-fluorite-nano",
    name: "CeO₂ Fluorite Nanocatalyst (Fm-3m, Cu Kα)",
    subtitle:
      "Ceria redox support (a ≈ 5.411 Å): separates D_WH ≈ 14.5 nm coherent domains from oxygen-vacancy lattice microstrain ε ≈ 0.145%",
    anode: "Cu_Ka",
    shapeFactorK: 0.9,
    fwhmInstrumentalDeg: 0.08,
    broadeningMode: "gaussian_quadrature",
    crystalSystem: "cubic",
    singleTwoThetaDeg: 28.55,
    singleFwhmDeg: 0.655,
    peaksCsv: [
      "# 2theta_deg, fwhm_deg, h, k, l, label",
      "28.55, 0.655, 1, 1, 1, (111)",
      "33.08, 0.679, 2, 0, 0, (200)",
      "47.48, 0.769, 2, 2, 0, (220)",
      "56.34, 0.836, 3, 1, 1, (311)",
      "59.09, 0.859, 2, 2, 2, (222)",
      "69.41, 0.956, 4, 0, 0, (400)",
    ].join("\n"),
  },
  {
    id: "pt-c-fcc-electrocatalyst",
    name: "Pt/C PEMFC ORR Electrocatalyst (FCC Fm-3m, Cu Kα)",
    subtitle:
      " Ultrafine ~4.2 nm Pt nanoparticles on Vulcan XC-72 (a ≈ 3.923 Å) with surface contraction microstrain",
    anode: "Cu_Ka",
    shapeFactorK: 0.9,
    fwhmInstrumentalDeg: 0.09,
    broadeningMode: "gaussian_quadrature",
    crystalSystem: "cubic",
    singleTwoThetaDeg: 39.76,
    singleFwhmDeg: 2.12,
    peaksCsv: [
      "# 2theta_deg, fwhm_deg, h, k, l, label",
      "39.76, 2.120, 1, 1, 1, Pt(111)",
      "46.24, 2.215, 2, 0, 0, Pt(200)",
      "67.45, 2.585, 2, 2, 0, Pt(220)",
      "81.29, 2.940, 3, 1, 1, Pt(311)",
    ].join("\n"),
  },
  {
    id: "zno-wurtzite-hex",
    name: "ZnO Wurtzite Photocatalyst (Hexagonal P6₃mc, Cu Kα)",
    subtitle:
      "Hexagonal 2-parameter reciprocal-metric OLS cell refinement (a ≈ 3.250 Å, c ≈ 5.207 Å, c/a ≈ 1.602) & W-H size-strain fit",
    anode: "Cu_Ka",
    shapeFactorK: 0.9,
    fwhmInstrumentalDeg: 0.075,
    broadeningMode: "gaussian_quadrature",
    crystalSystem: "hexagonal",
    singleTwoThetaDeg: 36.25,
    singleFwhmDeg: 0.442,
    peaksCsv: [
      "# 2theta_deg, fwhm_deg, h, k, l, label",
      "31.77, 0.425, 1, 0, 0, (100)",
      "34.42, 0.434, 0, 0, 2, (002)",
      "36.25, 0.442, 1, 0, 1, (101)",
      "47.54, 0.488, 1, 0, 2, (102)",
      "56.60, 0.531, 1, 1, 0, (110)",
      "62.86, 0.565, 1, 0, 3, (103)",
    ].join("\n"),
  },
];

interface ParsedXrdTable {
  readonly whPeaks: WilliamsonHallPeakInput[];
  readonly millerReflections: MillerReflectionInput[];
}

function parseXrdPeaksText(raw: string): ParsedXrdTable {
  const whPeaks: WilliamsonHallPeakInput[] = [];
  const millerReflections: MillerReflectionInput[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));

  for (const line of lines) {
    const tokens = line.split(/[,\t;]+|\s+/).filter(Boolean);
    if (tokens.length < 2) continue;
    const twoThetaDeg = Number(tokens[0]);
    const fwhmMeasuredDeg = Number(tokens[1]);
    if (
      !Number.isFinite(twoThetaDeg) ||
      twoThetaDeg <= 0 ||
      twoThetaDeg >= 180 ||
      !Number.isFinite(fwhmMeasuredDeg) ||
      fwhmMeasuredDeg <= 0
    ) {
      continue;
    }

    let hkl: readonly [number, number, number] | undefined;
    let label: string | undefined;
    if (tokens.length >= 5) {
      const h = Number(tokens[2]);
      const k = Number(tokens[3]);
      const l = Number(tokens[4]);
      if (
        Number.isInteger(h) &&
        Number.isInteger(k) &&
        Number.isInteger(l) &&
        !(h === 0 && k === 0 && l === 0)
      ) {
        hkl = [h, k, l];
        millerReflections.push({ twoThetaDeg, h, k, l });
        label = tokens[5] ?? `(${h}${k}${l})`;
      } else {
        label = tokens.slice(2).join(" ");
      }
    } else if (tokens.length >= 3) {
      label = tokens.slice(2).join(" ");
    }

    whPeaks.push({
      twoThetaDeg,
      fwhmMeasuredDeg,
      hkl,
      label,
    });
  }
  return { whPeaks, millerReflections };
}

export function renderWilliamsonHallSvg(wh: WilliamsonHallResult): string {
  const width = 660;
  const height = 340;
  const padL = 74;
  const padR = 26;
  const padT = 40;
  const padB = 50;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xs = wh.points.map((p) => p.fourSinTheta);
  const ys = wh.points.map((p) => p.observedBetaCosTheta * 1000); // mrad for clean readability
  const xMin = 0;
  const xMax = Math.max(...xs, 0.5) * 1.12;
  const yRawMax = Math.max(...ys, wh.intercept * 1000, 1);
  const yMin = Math.min(0, wh.intercept * 1000 * 1.1, ...ys) * 1.05;
  const yMax = yRawMax * 1.16;

  const mapX = (x: number): number => padL + ((x - xMin) / Math.max(1e-9, xMax - xMin)) * plotW;
  const mapY = (yMrad: number): number =>
    padT + plotH - ((yMrad - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;

  const lineY0 = wh.intercept * 1000;
  const lineY1 = (wh.intercept + wh.microstrainEpsilon * xMax) * 1000;

  const gridLines: string[] = [];
  for (let i = 0; i <= 5; i += 1) {
    const fx = i / 5;
    const xv = xMin + fx * (xMax - xMin);
    const px = mapX(xv);
    gridLines.push(
      `<line x1="${px.toFixed(1)}" y1="${padT}" x2="${px.toFixed(1)}" y2="${padT + plotH}" stroke="#e2e8f0" stroke-width="1"/>`,
      `<text x="${px.toFixed(1)}" y="${padT + plotH + 17}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">${xv.toFixed(2)}</text>`,
    );
    const yv = yMin + fx * (yMax - yMin);
    const py = mapY(yv);
    gridLines.push(
      `<line x1="${padL}" y1="${py.toFixed(1)}" x2="${padL + plotW}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>`,
      `<text x="${padL - 8}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10.5" fill="#475569">${yv.toFixed(2)}</text>`,
    );
  }

  const pointCircles = wh.points
    .map((pt) => {
      const cx = mapX(pt.fourSinTheta);
      const cy = mapY(pt.observedBetaCosTheta * 1000);
      const tag = pt.label ?? `${pt.twoThetaDeg.toFixed(1)}°`;
      return [
        `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="#2563eb" stroke="#ffffff" stroke-width="1.5"/>`,
        `<text x="${cx.toFixed(1)}" y="${Math.max(padT + 12, cy - 8).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="#1e40af">${escapeXml(tag)}</text>`,
      ].join("");
    })
    .join("");

  const sizeText = Number.isFinite(wh.crystalliteSizeNm)
    ? `${wh.crystalliteSizeNm.toFixed(2)} nm`
    : "∞";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <rect width="${width}" height="${height}" fill="#ffffff" rx="10"/>`,
    `  <text x="${width / 2}" y="22" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="#0f172a">Williamson–Hall UDM Plot · D = ${escapeXml(sizeText)} · ε = ${wh.microstrainPercent.toFixed(3)}% · R² = ${wh.rSquared.toFixed(4)}</text>`,
    `  <g>${gridLines.join("")}</g>`,
    `  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#334155" stroke-width="1.2"/>`,
    `  <line x1="${mapX(xMin).toFixed(1)}" y1="${mapY(lineY0).toFixed(1)}" x2="${mapX(xMax).toFixed(1)}" y2="${mapY(lineY1).toFixed(1)}" stroke="#dc2626" stroke-width="2" stroke-dasharray="6,4"/>`,
    `  <circle cx="${mapX(0).toFixed(1)}" cy="${mapY(lineY0).toFixed(1)}" r="4" fill="#059669"/>`,
    `  <g>${pointCircles}</g>`,
    `  <text x="${padL + plotW / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">4·sin(θ) (dimensionless)</text>`,
    `  <text transform="translate(18, ${padT + plotH / 2}) rotate(-90)" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">β·cos(θ) (10⁻³ rad)</text>`,
    `</svg>`,
  ].join("\n");
}

// ============================================================================
// 2. UV-Vis DRS Synthetic-Experimental Preset Builder & Parser
// ============================================================================

interface DrsCatalystPreset {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly transition: Exclude<TaucTransitionType, "custom">;
  readonly baselineMode: TaucBaselineMode;
  readonly csvText: string;
}

function buildRealisticDrsSpectrumCsv(params: {
  readonly minNm: number;
  readonly maxNm: number;
  readonly stepNm: number;
  readonly bandGapEv: number;
  readonly gamma: number;
  readonly slopeB: number;
  readonly baselineTaucY: number;
  readonly maxFrCap: number;
}): string {
  const { minNm, maxNm, stepNm, bandGapEv, gamma, slopeB, baselineTaucY, maxFrCap } = params;
  const lines = ["# wavelength_nm, reflectance_percent"];
  for (let nm = minNm; nm <= maxNm + 1e-6; nm += stepNm) {
    const hv = HC_EV_NM / nm;
    const active = hv > bandGapEv ? slopeB * (hv - bandGapEv) : 0;
    const targetTaucY = baselineTaucY + active;
    const rawFr = Math.pow(targetTaucY, gamma) / hv;
    // Smooth high-energy saturation above absorption edge
    const cappedFr =
      rawFr <= maxFrCap
        ? rawFr
        : maxFrCap + (rawFr - maxFrCap) / (1 + 0.85 * (rawFr - maxFrCap));
    const reflectancePct = reflectanceFromKubelkaMunk(Math.max(1e-5, cappedFr), "percent");
    lines.push(`${nm.toFixed(1)}, ${reflectancePct.toFixed(3)}`);
  }
  return lines.join("\n");
}

const DRS_PRESETS: readonly DrsCatalystPreset[] = [
  {
    id: "anatase-tio2-drs",
    name: "Anatase TiO₂ Photocatalyst (Indirect Allowed, Eg ≈ 3.20 eV)",
    subtitle:
      "Powder DRS %R (315–540 nm) with sub-bandgap diffuse reflectance offset corrected via Makula et al. (JPCL 2018) baseline intersection",
    transition: "indirect",
    baselineMode: "makula",
    csvText: buildRealisticDrsSpectrumCsv({
      minNm: 315,
      maxNm: 540,
      stepNm: 7.5,
      bandGapEv: 3.2,
      gamma: 2,
      slopeB: 3.1,
      baselineTaucY: 0.13,
      maxFrCap: 1.95,
    }),
  },
  {
    id: "g-c3n4-nanosheets",
    name: "Polymeric g-C₃N₄ Nanosheets (Indirect Allowed, Eg ≈ 2.70 eV)",
    subtitle:
      "Visible-light H₂-evolution melon/tri-s-triazine semiconductor (350–620 nm, λ_edge ≈ 459 nm)",
    transition: "indirect",
    baselineMode: "makula",
    csvText: buildRealisticDrsSpectrumCsv({
      minNm: 350,
      maxNm: 620,
      stepNm: 9,
      bandGapEv: 2.7,
      gamma: 2,
      slopeB: 2.75,
      baselineTaucY: 0.11,
      maxFrCap: 1.85,
    }),
  },
  {
    id: "zno-direct-drs",
    name: "Wurtzite ZnO Nanorods (Direct Allowed, Eg ≈ 3.26 eV)",
    subtitle:
      "Direct optical transition (γ = 1/2, [F(R)·hν]² vs hν) showing superior broad-edge linearity over indirect exponent",
    transition: "direct",
    baselineMode: "makula",
    csvText: buildRealisticDrsSpectrumCsv({
      minNm: 325,
      maxNm: 525,
      stepNm: 7,
      bandGapEv: 3.26,
      gamma: 0.5,
      slopeB: 28.0,
      baselineTaucY: 0.24,
      maxFrCap: 2.2,
    }),
  },
];

function parseDrsSpectrumCsv(raw: string): UvVisDrsPoint[] {
  const pts: UvVisDrsPoint[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  for (const line of lines) {
    const parts = line.split(/[,\t;\s]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const wavelengthNm = Number(parts[0]);
    const reflectancePercent = Number(parts[1]);
    if (
      Number.isFinite(wavelengthNm) &&
      wavelengthNm > 0 &&
      Number.isFinite(reflectancePercent) &&
      reflectancePercent > 0
    ) {
      pts.push({ wavelengthNm, reflectancePercent });
    }
  }
  return pts;
}

// ============================================================================
// 3. N2 / Ar Physisorption BET, t-Plot & BJH Presets, Parsers & SVG Renderer
// ============================================================================

interface BetCatalystPreset {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly adsorbate: PhysisorptionAdsorbateId;
  readonly uptakeUnit: UptakeUnit;
  readonly thicknessModel: ThicknessModel;
  readonly adsorptionCsv: string;
  readonly desorptionCsv: string;
}

function buildMesoporousSba15Isotherm(): { adsorptionCsv: string; desorptionCsv: string } {
  // Exact BET multilayer below P/P0=0.30 (Vm = 165.4 cm3/g -> S_BET ~ 720 m2/g, C = 115) + H1 mesopore condensation
  const vm = 165.4;
  const c = 115;
  const pAds = [
    0.02, 0.04, 0.06, 0.08, 0.1, 0.13, 0.16, 0.2, 0.24, 0.28, 0.35, 0.42, 0.5, 0.6, 0.68, 0.73,
    0.77, 0.84, 0.92, 0.97,
  ];
  const adsLines = ["# P_over_P0, uptake_cm3_STP_g"];
  for (const x of pAds) {
    let vCm3: number;
    if (x <= 0.3) {
      vCm3 = (vm * c * x) / ((1 - x) * (1 + (c - 1) * x));
    } else {
      const tNm = computeHarkinsJuraThicknessNm(x);
      // External + uncondensed mesopore wall film (~680 m2/g -> 0.68 cm3/(g*nm)) transitioning into capillary condensation at x ~ 0.73
      const step = 1 / (1 + Math.exp(-(x - 0.73) / 0.022));
      const filmLiq = 0.008 + 0.68 * tNm;
      const condensedLiq = 0.92 + 0.055 * tNm;
      const totalLiq = (1 - step) * filmLiq + step * condensedLiq;
      vCm3 = totalLiq / 0.0015468;
    }
    adsLines.push(`${x.toFixed(3)}, ${vCm3.toFixed(2)}`);
  }

  // H1 desorption branch emptying around P/P0 ~ 0.665 (modal BJH D_p ~ 7.6 nm)
  const pDes = [0.97, 0.92, 0.85, 0.78, 0.72, 0.69, 0.66, 0.63, 0.58, 0.5, 0.42];
  const desLines = ["# P_over_P0, uptake_cm3_STP_g"];
  for (const x of pDes) {
    const tNm = computeHarkinsJuraThicknessNm(x);
    const step = 1 / (1 + Math.exp(-(x - 0.665) / 0.018));
    const filmLiq = 0.008 + 0.68 * tNm;
    const condensedLiq = 0.92 + 0.055 * tNm;
    const totalLiq = (1 - step) * filmLiq + step * condensedLiq;
    const vCm3 = totalLiq / 0.0015468;
    desLines.push(`${x.toFixed(3)}, ${vCm3.toFixed(2)}`);
  }
  return {
    adsorptionCsv: adsLines.join("\n"),
    desorptionCsv: desLines.join("\n"),
  };
}

function buildMicroporousZsm5ArIsotherm(): { adsorptionCsv: string; desorptionCsv: string } {
  // Ar 87K Type Ia microporous H-ZSM-5: Rouquerol turnover at P/P0 = 0.09, V_micro ~ 0.135 cm3/g, S_ext ~ 34 m2/g
  const arProps = resolveAdsorbateProperties("Ar_87K");
  const liqPerCm3Stp = arProps.liquidVolumePerCm3Stp;
  const vm = 107.0;
  const c = 380;
  const pAds = [
    0.004, 0.008, 0.015, 0.025, 0.04, 0.058, 0.075, 0.09, 0.14, 0.22, 0.32, 0.42, 0.55, 0.7, 0.85,
    0.95,
  ];
  const adsLines = ["# P_over_P0, uptake_cm3_STP_g (Ar 87.3 K)"];
  for (const x of pAds) {
    let vCm3: number;
    if (x <= 0.092) {
      vCm3 = (vm * c * x) / ((1 - x) * (1 + (c - 1) * x));
    } else {
      const tNm = computeHarkinsJuraThicknessNm(x) * (arProps.monolayerThicknessNm / 0.354);
      const vLiq = 0.135 + 0.034 * tNm;
      vCm3 = vLiq / liqPerCm3Stp;
    }
    adsLines.push(`${x.toFixed(4)}, ${vCm3.toFixed(2)}`);
  }
  return {
    adsorptionCsv: adsLines.join("\n"),
    desorptionCsv: "",
  };
}

function buildHierarchicalBetaIsotherm(): { adsorptionCsv: string; desorptionCsv: string } {
  // Hierarchical micro-mesoporous Beta zeolite (N2 77K): V_micro ~ 0.162 cm3/g + BJH mesopore step V_meso ~ 0.31 cm3/g
  const vm = 132.0;
  const c = 260;
  const pAds = [
    0.006, 0.012, 0.025, 0.045, 0.07, 0.095, 0.12, 0.18, 0.26, 0.36, 0.46, 0.58, 0.68, 0.76, 0.83,
    0.91, 0.97,
  ];
  const adsLines = ["# P_over_P0, uptake_cm3_STP_g"];
  for (const x of pAds) {
    let vCm3: number;
    if (x <= 0.125) {
      vCm3 = (vm * c * x) / ((1 - x) * (1 + (c - 1) * x));
    } else {
      const tNm = computeHarkinsJuraThicknessNm(x);
      const mesoStep = 0.31 / (1 + Math.exp(-(x - 0.78) / 0.038));
      const vLiq = 0.162 + 0.166 * tNm + mesoStep;
      vCm3 = vLiq / 0.0015468;
    }
    adsLines.push(`${x.toFixed(4)}, ${vCm3.toFixed(2)}`);
  }
  return {
    adsorptionCsv: adsLines.join("\n"),
    desorptionCsv: "",
  };
}

const SBA15_ISO = buildMesoporousSba15Isotherm();
const ZSM5_ISO = buildMicroporousZsm5ArIsotherm();
const BETA_ISO = buildHierarchicalBetaIsotherm();

const BET_PRESETS: readonly BetCatalystPreset[] = [
  {
    id: "sba15-mesoporous-silica",
    name: "SBA-15 Ordered Mesoporous Silica (N₂ 77 K, Type IVa H1)",
    subtitle:
      "Mesoporous catalyst support (S_BET ≈ 720 m²/g, BJH desorption modal pore D_p ≈ 7.6 nm, all 4 ISO-9277 Rouquerol criteria passed)",
    adsorbate: "N2_77K",
    uptakeUnit: "cm3_STP_g",
    thicknessModel: "harkins-jura",
    adsorptionCsv: SBA15_ISO.adsorptionCsv,
    desorptionCsv: SBA15_ISO.desorptionCsv,
  },
  {
    id: "zsm5-microporous-zeolite",
    name: "H-ZSM-5 Microporous Acid Zeolite (Ar 87 K, Type Ia)",
    subtitle:
      "Early micropore saturation drives n(1 - P/P₀) turnover below P/P₀ = 0.10; Harkins-Jura t-plot resolves V_micro ≈ 0.17 cm³/g",
    adsorbate: "Ar_87K",
    uptakeUnit: "cm3_STP_g",
    thicknessModel: "harkins-jura",
    adsorptionCsv: ZSM5_ISO.adsorptionCsv,
    desorptionCsv: ZSM5_ISO.desorptionCsv,
  },
  {
    id: "hierarchical-beta-zeolite",
    name: "Desilicated Hierarchical Beta Zeolite (N₂ 77 K, Micro + Meso)",
    subtitle:
      "Dual micro/mesoporous architecture combining micropore filling (V_micro ≈ 0.15 cm³/g) with alkaline-leached mesopore channels",
    adsorbate: "N2_77K",
    uptakeUnit: "cm3_STP_g",
    thicknessModel: "harkins-jura",
    adsorptionCsv: BETA_ISO.adsorptionCsv,
    desorptionCsv: BETA_ISO.desorptionCsv,
  },
];

function parseIsothermCsv(raw: string): IsothermPoint[] {
  const pts: IsothermPoint[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  for (const line of lines) {
    const parts = line.split(/[,\t;\s]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const relativePressure = Number(parts[0]);
    const uptake = Number(parts[1]);
    if (
      Number.isFinite(relativePressure) &&
      relativePressure > 0 &&
      relativePressure < 1 &&
      Number.isFinite(uptake) &&
      uptake > 0
    ) {
      pts.push({ relativePressure, uptake });
    }
  }
  return pts;
}

export function renderBetAndBjhSvg(
  bet: BetSurfaceAreaResult,
  fullResult: PhysisorptionPorosityResult | null,
  desorptionPts: readonly IsothermPoint[],
): string {
  const width = 740;
  const height = 310;
  const leftX0 = 58;
  const leftW = 295;
  const rightX0 = 425;
  const rightW = 285;
  const topY = 42;
  const plotH = 218;

  // Left panel: Physisorption Isotherm + Highlighted Rouquerol Window
  const adsPts = bet.normalizedPoints;
  const maxUptake = Math.max(...adsPts.map((p) => p.uptakeCm3StpPerG), 1) * 1.08;
  const mapLX = (p: number): number => leftX0 + p * leftW;
  const mapLY = (v: number): number => topY + plotH - (v / maxUptake) * plotH;

  const adsPoly = adsPts
    .map((p) => `${mapLX(p.relativePressure).toFixed(1)},${mapLY(p.uptakeCm3StpPerG).toFixed(1)}`)
    .join(" ");

  const winX0 = mapLX(bet.windowRelativePressure[0]);
  const winX1 = mapLX(bet.windowRelativePressure[1]);

  let desPoly = "";
  if (desorptionPts.length >= 2) {
    const sortedDes = [...desorptionPts].sort((a, b) => a.relativePressure - b.relativePressure);
    desPoly = sortedDes
      .map((p) => `${mapLX(p.relativePressure).toFixed(1)},${mapLY(p.uptake).toFixed(1)}`)
      .join(" ");
  }

  // Right panel: BJH dV/dlog10(D) Pore Size Distribution (or Linearized BET plot if BJH unavailable)
  const bjhBins = fullResult?.bjh.bins.filter((b) => b.poreDiameterNm <= 60) ?? [];
  let rightContent = "";
  if (bjhBins.length >= 2) {
    const ascBins = [...bjhBins].sort((a, b) => a.poreDiameterNm - b.poreDiameterNm);
    const minD = Math.max(1, ascBins[0]!.poreDiameterNm * 0.9);
    const maxD = Math.max(minD + 2, ascBins[ascBins.length - 1]!.poreDiameterNm * 1.06);
    const maxDv = Math.max(...ascBins.map((b) => b.dVdLog10D), 0.01) * 1.12;
    const mapRX = (d: number): number => rightX0 + ((d - minD) / (maxD - minD)) * rightW;
    const mapRY = (dv: number): number => topY + plotH - (dv / maxDv) * plotH;
    const bjhPoly = ascBins
      .map((b) => `${mapRX(b.poreDiameterNm).toFixed(1)},${mapRY(b.dVdLog10D).toFixed(1)}`)
      .join(" ");
    const modalD = fullResult!.bjh.modalLogPoreDiameterNm;
    const modalPx = modalD >= minD && modalD <= maxD ? mapRX(modalD) : null;
    rightContent = [
      `<text x="${rightX0 + rightW / 2}" y="24" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#0f172a">BJH Pore Distribution (${fullResult!.bjhBranch}) · D_mode = ${modalD.toFixed(2)} nm</text>`,
      `<rect x="${rightX0}" y="${topY}" width="${rightW}" height="${plotH}" fill="#f8fafc" stroke="#334155" stroke-width="1.15"/>`,
      modalPx !== null
        ? `<line x1="${modalPx.toFixed(1)}" y1="${topY}" x2="${modalPx.toFixed(1)}" y2="${topY + plotH}" stroke="#7c3aed" stroke-dasharray="4,3" stroke-width="1.4"/>`
        : "",
      `<polyline fill="none" stroke="#059669" stroke-width="2.2" points="${bjhPoly}"/>`,
      ...ascBins.map(
        (b) =>
          `<circle cx="${mapRX(b.poreDiameterNm).toFixed(1)}" cy="${mapRY(b.dVdLog10D).toFixed(1)}" r="3" fill="#059669"/>`,
      ),
      `<text x="${rightX0 + rightW / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#0f172a">Pore Diameter D_p (nm)</text>`,
      `<text transform="translate(${rightX0 - 34}, ${topY + plotH / 2}) rotate(-90)" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#0f172a">dV / dlog₁₀D (cm³/g)</text>`,
    ].join("\n");
  } else {
    const fitPts = bet.fittedPoints;
    const x0 = fitPts[0]!.relativePressure * 0.9;
    const x1 = Math.max(x0 + 0.02, fitPts[fitPts.length - 1]!.relativePressure * 1.08);
    const maxY = Math.max(...fitPts.map((p) => p.betOrdinateGPerMmol), 0.01) * 1.15;
    const mapRX = (p: number): number => rightX0 + ((p - x0) / (x1 - x0)) * rightW;
    const mapRY = (y: number): number => topY + plotH - (y / maxY) * plotH;
    const lineY0 = bet.interceptGPerMmol + bet.slopeGPerMmol * x0;
    const lineY1 = bet.interceptGPerMmol + bet.slopeGPerMmol * x1;
    rightContent = [
      `<text x="${rightX0 + rightW / 2}" y="24" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#0f172a">Linearized Rouquerol BET (R² = ${bet.rSquared.toFixed(5)})</text>`,
      `<rect x="${rightX0}" y="${topY}" width="${rightW}" height="${plotH}" fill="#f8fafc" stroke="#334155" stroke-width="1.15"/>`,
      `<line x1="${mapRX(x0).toFixed(1)}" y1="${mapRY(Math.max(0, lineY0)).toFixed(1)}" x2="${mapRX(x1).toFixed(1)}" y2="${mapRY(Math.min(maxY, lineY1)).toFixed(1)}" stroke="#dc2626" stroke-width="1.8" stroke-dasharray="5,3"/>`,
      ...fitPts.map(
        (p) =>
          `<circle cx="${mapRX(p.relativePressure).toFixed(1)}" cy="${mapRY(p.betOrdinateGPerMmol).toFixed(1)}" r="3.8" fill="#2563eb"/>`,
      ),
      `<text x="${rightX0 + rightW / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#0f172a">Relative Pressure P / P₀</text>`,
    ].join("\n");
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <rect width="${width}" height="${height}" fill="#ffffff" rx="10"/>`,
    `  <text x="${leftX0 + leftW / 2}" y="24" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="#0f172a">${escapeXml(bet.adsorbate.id)} Isotherm · S_BET = ${bet.sBetM2PerG.toFixed(1)} m²/g</text>`,
    `  <rect x="${leftX0}" y="${topY}" width="${leftW}" height="${plotH}" fill="#f8fafc" stroke="#334155" stroke-width="1.15"/>`,
    `  <rect x="${winX0.toFixed(1)}" y="${topY}" width="${Math.max(3, winX1 - winX0).toFixed(1)}" height="${plotH}" fill="#2563eb" fill-opacity="0.13"/>`,
    `  <polyline fill="none" stroke="#2563eb" stroke-width="2.1" points="${adsPoly}"/>`,
    desPoly
      ? `  <polyline fill="none" stroke="#ea580c" stroke-width="1.9" stroke-dasharray="5,3" points="${desPoly}"/>`
      : "",
    ...bet.fittedPoints.map(
      (p) =>
        `  <circle cx="${mapLX(p.relativePressure).toFixed(1)}" cy="${mapLY(p.uptakeCm3StpPerG).toFixed(1)}" r="3.4" fill="#dc2626"/>`,
    ),
    `  <text x="${leftX0 + leftW / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#0f172a">Relative Pressure P / P₀ (Shaded: Rouquerol Window)</text>`,
    `  <text transform="translate(16, ${topY + plotH / 2}) rotate(-90)" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#0f172a">Uptake (cm³ STP/g)</text>`,
    rightContent,
    `</svg>`,
  ].join("\n");
}

// ============================================================================
// 4. XPS Charge Referencing & Spin-Orbit Doublet Auditor Presets & SVG
// ============================================================================

interface XpsCatalystPreset {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly measuredC1sEv: number;
  readonly targetReferenceEv: number;
  readonly measuredC1sFwhmEv: number;
  readonly anodeSource: XpsAnodeSource;
  readonly areaTolerancePct: number;
  readonly doubletsCsv: string;
  readonly singletsCsv: string;
}

const XPS_PRESETS: readonly XpsCatalystPreset[] = [
  {
    id: "pt-tio2-compliant",
    name: "Pt⁰/TiO₂ Photocatalyst (Measured C 1s = 285.45 eV, Compliant 4f & 2p)",
    subtitle:
      "ΔBE = -0.65 eV charge shift · Pt 4f (4:3 branching, Δ = 3.33 eV) + Ti⁴⁺ 2p (2:1 branching, Δ = 5.72 eV, Coster-Kronig 2p₁/₂ broadening)",
    measuredC1sEv: 285.45,
    targetReferenceEv: DEFAULT_ADVENTITIOUS_C1S_EV,
    measuredC1sFwhmEv: 1.38,
    anodeSource: "Al_Ka_mono",
    areaTolerancePct: 6,
    doubletsCsv: [
      "# coreLevel, state, highJ_BE_eV, highJ_Area, highJ_FWHM_eV, lowJ_BE_eV, lowJ_Area, lowJ_FWHM_eV",
      "Pt 4f, metal, 71.75, 12000, 1.15, 75.08, 9000, 1.16",
      "Ti 2p, Ti4+, 459.35, 28400, 1.18, 465.07, 14200, 1.92",
    ].join("\n"),
    singletsCsv: [
      "# label, measured_BE_eV, FWHM_eV, Area",
      "O 1s (Ti-O lattice), 530.60, 1.24, 41200",
      "O 1s (Surface -OH), 532.15, 1.58, 9600",
    ].join("\n"),
  },
  {
    id: "pd-ceo2-dual-oxidation",
    name: "PdO/Pd⁰ on CeO₂ Redox Catalyst (Pd 3d 3:2 Dual-Valence Fit)",
    subtitle:
      "Measured C 1s = 285.12 eV (ΔBE = -0.32 eV) · Metallic Pd⁰ (335.10 eV) + Pd²⁺ (336.80 eV) 3d₅/₂–3d₃/₂ doublets locked at Δ = 5.26 eV",
    measuredC1sEv: 285.12,
    targetReferenceEv: DEFAULT_ADVENTITIOUS_C1S_EV,
    measuredC1sFwhmEv: 1.32,
    anodeSource: "Al_Ka_mono",
    areaTolerancePct: 6,
    doubletsCsv: [
      "# coreLevel, state, highJ_BE_eV, highJ_Area, highJ_FWHM_eV, lowJ_BE_eV, lowJ_Area, lowJ_FWHM_eV",
      "Pd 3d, Pd0, 335.42, 15600, 1.12, 340.68, 10400, 1.14",
      "Pd 3d, Pd2+, 337.12, 11700, 1.36, 342.38, 7800, 1.38",
    ].join("\n"),
    singletsCsv: ["O 1s (Ce-O), 529.72, 1.28, 36500"].join("\n"),
  },
  {
    id: "unconstrained-misfit-demo",
    name: "Unconstrained Peak-Fit Violation Audit Demo (Broken Fe 2p & Noise-Overfit Pd 3d)",
    subtitle:
      "Flags unphysical 1.25:1 area ratio & wrong splitting on Fe 2p plus < 0.45 eV noise-overfit FWHM on Pd 3d, generating quantum-locked fixes",
    measuredC1sEv: 286.1,
    targetReferenceEv: DEFAULT_ADVENTITIOUS_C1S_EV,
    measuredC1sFwhmEv: 2.38,
    anodeSource: "Al_Ka_mono",
    areaTolerancePct: 6,
    doubletsCsv: [
      "# coreLevel, state, highJ_BE_eV, highJ_Area, highJ_FWHM_eV, lowJ_BE_eV, lowJ_Area, lowJ_FWHM_eV",
      "Fe 2p, Fe3+, 712.20, 10000, 2.10, 723.80, 8000, 2.15",
      "Pd 3d, metal, 336.40, 9000, 0.32, 341.66, 6000, 0.35",
    ].join("\n"),
    singletsCsv: ["N 1s (Pyridinic-N), 399.85, 1.35, 5400"].join("\n"),
  },
];

function parseXpsDoubletsCsv(raw: string): XpsFittedDoubletInput[] {
  const doublets: XpsFittedDoubletInput[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  lines.forEach((line, idx) => {
    const parts = line.split(/[,\t;]+/).map((s) => s.trim());
    if (parts.length < 8) return;
    const coreLevel = parts[0]!;
    const stateRaw = parts[1]!;
    const highBe = Number(parts[2]);
    const highArea = Number(parts[3]);
    const highFwhm = Number(parts[4]);
    const lowBe = Number(parts[5]);
    const lowArea = Number(parts[6]);
    const lowFwhm = Number(parts[7]);
    if (
      !coreLevel ||
      !Number.isFinite(highBe) ||
      !(highArea > 0) ||
      !(highFwhm > 0) ||
      !Number.isFinite(lowBe) ||
      !(lowArea > 0) ||
      !(lowFwhm > 0)
    ) {
      return;
    }
    doublets.push({
      id: `${coreLevel}${stateRaw ? ` (${stateRaw})` : ""} #${idx + 1}`,
      coreLevel,
      chemicalState: stateRaw || undefined,
      highJComponent: {
        bindingEnergyEv: highBe,
        area: highArea,
        fwhmEv: highFwhm,
      },
      lowJComponent: {
        bindingEnergyEv: lowBe,
        area: lowArea,
        fwhmEv: lowFwhm,
      },
    });
  });
  return doublets;
}

function parseXpsSingletsCsv(raw: string): XpsPeakMeasurement[] {
  const singlets: XpsPeakMeasurement[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  lines.forEach((line, idx) => {
    const parts = line.split(/[,\t;]+/).map((s) => s.trim());
    if (parts.length < 2) return;
    const label = parts[0] || `Singlet #${idx + 1}`;
    const be = Number(parts[1]);
    const fwhm = parts.length >= 3 ? Number(parts[2]) : undefined;
    const area = parts.length >= 4 ? Number(parts[3]) : undefined;
    if (!Number.isFinite(be)) return;
    singlets.push({
      id: `singlet-${idx + 1}`,
      label,
      measuredBindingEnergyEv: be,
      fwhmEv: fwhm && fwhm > 0 ? fwhm : undefined,
      area: area && area > 0 ? area : undefined,
    });
  });
  return singlets;
}

export function renderXpsDoubletAuditSvg(report: XpsSpectrumAuditReport): string {
  const width = 680;
  const height = 250;
  const padL = 60;
  const padR = 24;
  const padT = 38;
  const padB = 44;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (report.doubletAudits.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#ffffff"/></svg>`;
  }

  // Render first audited doublet Gaussian envelope + quantum-locked reference sticks (standard XPS reversed BE axis!)
  const primary = report.doubletAudits[0]!;
  const beLowEdge = Math.min(primary.calibratedHighJBeEv, primary.calibratedLowJBeEv) - 4.0;
  const beHighEdge =
    Math.max(
      primary.calibratedHighJBeEv,
      primary.calibratedLowJBeEv,
      primary.recommendedConstrainedLowJ.bindingEnergyEv,
    ) + 4.0;

  // XPS convention: higher binding energy on the left, lower binding energy on the right
  const mapX = (be: number): number =>
    padL + ((beHighEdge - be) / Math.max(1e-6, beHighEdge - beLowEdge)) * plotW;

  const sigmaHigh = primary.highJFwhmEv / 2.35482;
  const sigmaLow = primary.lowJFwhmEv / 2.35482;
  const ampHigh = primary.calibratedHighJBeEv ? 1.0 : 1.0;
  const ampLow =
    (1 / Math.max(1e-6, primary.measuredAreaRatioHighToLow)) *
    (primary.highJFwhmEv / Math.max(0.15, primary.lowJFwhmEv));

  const gridN = 160;
  const xs = Array.from(
    { length: gridN },
    (_, i) => beHighEdge - (i / (gridN - 1)) * (beHighEdge - beLowEdge),
  );
  const comp1 = xs.map((e) =>
    ampHigh * Math.exp(-0.5 * Math.pow((e - primary.calibratedHighJBeEv) / Math.max(0.08, sigmaHigh), 2)),
  );
  const comp2 = xs.map((e) =>
    ampLow * Math.exp(-0.5 * Math.pow((e - primary.calibratedLowJBeEv) / Math.max(0.08, sigmaLow), 2)),
  );
  const sumY = xs.map((_, i) => comp1[i]! + comp2[i]!);
  const yMax = Math.max(...sumY, 1) * 1.16;
  const mapY = (y: number): number => padT + plotH - (y / yMax) * plotH;

  const toPoly = (ys: readonly number[]): string =>
    xs.map((e, i) => `${mapX(e).toFixed(1)},${mapY(ys[i]!).toFixed(1)}`).join(" ");

  const lockedBe = primary.recommendedConstrainedLowJ.bindingEnergyEv;
  const statusColor = primary.passed ? "#059669" : "#dc2626";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <rect width="${width}" height="${height}" fill="#ffffff" rx="10"/>`,
    `  <text x="${width / 2}" y="22" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12.2" font-weight="700" fill="#0f172a">XPS Spin-Orbit Profile (${escapeXml(primary.id)}) · Ratio = ${primary.measuredAreaRatioHighToLow.toFixed(2)} (Theo ${primary.branchingSpec.ratioLabel}) · Δ = ${primary.measuredSplittingEv.toFixed(2)} eV</text>`,
    `  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#334155" stroke-width="1.15"/>`,
    `  <polyline fill="none" stroke="#2563eb" stroke-width="1.9" points="${toPoly(comp1)}"/>`,
    `  <polyline fill="none" stroke="${statusColor}" stroke-width="1.9" points="${toPoly(comp2)}"/>`,
    `  <polyline fill="none" stroke="#0f172a" stroke-width="1.5" stroke-dasharray="5,3" points="${toPoly(sumY)}"/>`,
    `  <line x1="${mapX(lockedBe).toFixed(1)}" y1="${padT}" x2="${mapX(lockedBe).toFixed(1)}" y2="${padT + plotH}" stroke="#7c3aed" stroke-width="1.4" stroke-dasharray="3,3"/>`,
    `  <text x="${mapX(primary.calibratedHighJBeEv).toFixed(1)}" y="${padT + 16}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="#1d4ed8">j=${primary.branchingSpec.jHigh} (${primary.calibratedHighJBeEv.toFixed(2)} eV)</text>`,
    `  <text x="${mapX(primary.calibratedLowJBeEv).toFixed(1)}" y="${padT + 30}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="${statusColor}">j=${primary.branchingSpec.jLow} (${primary.calibratedLowJBeEv.toFixed(2)} eV)</text>`,
    `  <text x="${padL + plotW / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Calibrated Binding Energy (eV, IUPAC Reversed Scale · Shift ${report.chargeCalibration.calibrationShiftEv >= 0 ? "+" : ""}${report.chargeCalibration.calibrationShiftEv.toFixed(2)} eV)</text>`,
    `</svg>`,
  ].join("\n");
}

// ============================================================================
// 5. Carbon Raman ID/IG, Cançado La & Lucchese Defect Density Presets & SVG
// ============================================================================

interface RamanCatalystPreset {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly laserWavelengthNm: number;
  readonly iD: number;
  readonly iG: number;
  readonly i2D: string;
  readonly iDPrime: string;
  readonly baselineOffset: number;
  readonly fwhm2DCm1: string;
  readonly formula: DefectDensityFormula;
}

const RAMAN_PRESETS: readonly RamanCatalystPreset[] = [
  {
    id: "fe-n-c-orr-carbon",
    name: "Fe–N–C Single-Atom ORR Carbon Catalyst (532 nm, Vacancy-Rich)",
    subtitle:
      "Pyrolyzed ZIF-8 Fe-N₄ carbon: ID/IG = 1.14, ID/ID' ≈ 7.04 (Eckmann vacancy-like active sites), Cançado La ≈ 16.9 nm",
    laserWavelengthNm: 532,
    iD: 1140,
    iG: 1000,
    i2D: "380",
    iDPrime: "162",
    baselineOffset: 0,
    fwhm2DCm1: "74",
    formula: "geometric",
  },
  {
    id: "cvd-monolayer-graphene",
    name: "sp³-Functionalized Monolayer CVD Graphene (514.5 nm, 1L)",
    subtitle:
      "Low-defect monolayer graphene: I2D/IG = 2.65 (FWHM_2D = 29 cm⁻¹ → 1L), ID/ID' = 12.6 (Eckmann sp³ functionalization)",
    laserWavelengthNm: 514.5,
    iD: 240,
    iG: 1000,
    i2D: "2650",
    iDPrime: "19",
    baselineOffset: 0,
    fwhm2DCm1: "29",
    formula: "geometric",
  },
  {
    id: "rgo-electrocatalyst-support",
    name: "Thermally Reduced Graphene Oxide rGO Support (633 nm He–Ne)",
    subtitle:
      "Red-laser λ⁴ dispersion scaling (C_A = 38.5 nm at 633 nm vs 19.2 nm at 532 nm) & boundary-edge defect regime (ID/ID' ≈ 3.52)",
    laserWavelengthNm: 633,
    iD: 1480,
    iG: 1050,
    i2D: "410",
    iDPrime: "420",
    baselineOffset: 0,
    fwhm2DCm1: "68",
    formula: "geometric",
  },
];

function parseRamanSpectrumCsv(
  raw: string,
): { readonly wavenumberCm1: number[]; readonly intensity: number[] } | null {
  const wn: number[] = [];
  const inten: number[] = [];
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  for (const line of lines) {
    const parts = line.split(/[,\t;\s]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const x = Number(parts[0]);
    const y = Number(parts[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      wn.push(x);
      inten.push(y);
    }
  }
  return wn.length >= 10 ? { wavenumberCm1: wn, intensity: inten } : null;
}

export function renderLuccheseCancadoSvg(res: RamanCarbonDefectResult): string {
  const width = 660;
  const height = 270;
  const padL = 66;
  const padR = 26;
  const padT = 38;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const ldMin = 0.5;
  const ldMax = 35;
  const logMin = Math.log10(ldMin);
  const logMax = Math.log10(ldMax);

  const gridCount = 140;
  const lds = Array.from({ length: gridCount }, (_, i) =>
    Math.pow(10, logMin + (i / (gridCount - 1)) * (logMax - logMin)),
  );
  const ys = lds.map((ld) => evaluateLuccheseCancadoIdIg(ld, res.laserWavelengthNm));
  const yMax = Math.max(...ys, res.idIgRatio, 1) * 1.14;

  const mapX = (ld: number): number => {
    const clamped = Math.max(ldMin, Math.min(ldMax, ld));
    return padL + ((Math.log10(clamped) - logMin) / (logMax - logMin)) * plotW;
  };
  const mapY = (val: number): number => padT + plotH - (Math.min(yMax, val) / yMax) * plotH;

  const curvePts = lds.map((ld, i) => `${mapX(ld).toFixed(1)},${mapY(ys[i]!).toFixed(1)}`).join(" ");
  const peakX = mapX(res.luccheseBranches.peakActivationLdNm);
  const targetY = mapY(res.idIgRatio);

  const s1 = res.luccheseBranches.stage1LowDefectLdNm;
  const s2 = res.luccheseBranches.stage2HighDefectLdNm;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `  <rect width="${width}" height="${height}" fill="#ffffff" rx="10"/>`,
    `  <text x="${width / 2}" y="22" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12.2" font-weight="700" fill="#0f172a">Lucchese–Cançado Local-Activation Curve (λ = ${res.laserWavelengthNm} nm) · Measured ID/IG = ${res.idIgRatio.toFixed(3)}</text>`,
    `  <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="#f8fafc" stroke="#334155" stroke-width="1.15"/>`,
    `  <line x1="${peakX.toFixed(1)}" y1="${padT}" x2="${peakX.toFixed(1)}" y2="${padT + plotH}" stroke="#94a3b8" stroke-dasharray="4,3"/>`,
    `  <line x1="${padL}" y1="${targetY.toFixed(1)}" x2="${padL + plotW}" y2="${targetY.toFixed(1)}" stroke="#dc2626" stroke-width="1.5" stroke-dasharray="5,3"/>`,
    `  <polyline fill="none" stroke="#2563eb" stroke-width="2.2" points="${curvePts}"/>`,
    s1 !== null && Number.isFinite(s1) && s1 <= ldMax
      ? `  <circle cx="${mapX(s1).toFixed(1)}" cy="${targetY.toFixed(1)}" r="4.5" fill="#059669" stroke="#ffffff" stroke-width="1.5"/>`
      : "",
    s2 !== null && Number.isFinite(s2) && s2 >= ldMin
      ? `  <circle cx="${mapX(s2).toFixed(1)}" cy="${targetY.toFixed(1)}" r="4.5" fill="#d97706" stroke="#ffffff" stroke-width="1.5"/>`
      : "",
    `  <text x="${padL + 10}" y="${padT + 18}" font-family="system-ui, sans-serif" font-size="10.5" fill="#64748b">Stage 2 (High Defect, L_D &lt; ${res.luccheseBranches.peakActivationLdNm.toFixed(1)} nm)</text>`,
    `  <text x="${padL + plotW - 10}" y="${padT + 18}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10.5" fill="#1d4ed8">Stage 1 (Low Defect, Cançado L_D = ${Number.isFinite(res.ldNm) ? `${res.ldNm.toFixed(2)} nm` : "∞"})</text>`,
    `  <text x="${padL + plotW / 2}" y="${height - 10}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Inter-Defect Distance L_D (nm, log₁₀ scale: 0.5 – 35 nm)</text>`,
    `  <text transform="translate(18, ${padT + plotH / 2}) rotate(-90)" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="#0f172a">Raman Ratio I_D / I_G</text>`,
    `</svg>`,
  ].join("\n");
}

// ============================================================================
// Main Collapsible Workbench Component
// ============================================================================

export function SolidStateCharacterizationPanel({
  initialTab = "xrd",
  defaultExpanded = true,
  activeSampleName,
  onDismiss,
}: SolidStateCharacterizationPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<SolidStateSubTabId>(initialTab);

  // ---------------- Tab 1: Powder XRD State ----------------
  const defaultXrd = XRD_PRESETS[0]!;
  const [xrdPresetId, setXrdPresetId] = useState<string>(defaultXrd.id);
  const [xrdAnode, setXrdAnode] = useState<XrdAnodeType | "custom">(defaultXrd.anode);
  const [xrdCustomLambda, setXrdCustomLambda] = useState<string>("1.5406");
  const [xrdShapeK, setXrdShapeK] = useState<number>(defaultXrd.shapeFactorK);
  const [xrdInstFwhm, setXrdInstFwhm] = useState<number>(defaultXrd.fwhmInstrumentalDeg);
  const [xrdBroadeningMode, setXrdBroadeningMode] = useState<BroadeningProfileMode>(
    defaultXrd.broadeningMode,
  );
  const [xrdCrystalSystem, setXrdCrystalSystem] = useState<"cubic" | "hexagonal" | "none">(
    defaultXrd.crystalSystem,
  );
  const [xrdSingleTwoTheta, setXrdSingleTwoTheta] = useState<number>(defaultXrd.singleTwoThetaDeg);
  const [xrdSingleFwhm, setXrdSingleFwhm] = useState<number>(defaultXrd.singleFwhmDeg);
  const [xrdPeaksCsv, setXrdPeaksCsv] = useState<string>(defaultXrd.peaksCsv);

  const loadXrdPreset = (preset: XrdCatalystPreset) => {
    setXrdPresetId(preset.id);
    setXrdAnode(preset.anode);
    setXrdCustomLambda(String(XRD_ANODE_WAVELENGTHS_ANGSTROM[preset.anode]));
    setXrdShapeK(preset.shapeFactorK);
    setXrdInstFwhm(preset.fwhmInstrumentalDeg);
    setXrdBroadeningMode(preset.broadeningMode);
    setXrdCrystalSystem(preset.crystalSystem);
    setXrdSingleTwoTheta(preset.singleTwoThetaDeg);
    setXrdSingleFwhm(preset.singleFwhmDeg);
    setXrdPeaksCsv(preset.peaksCsv);
  };

  const xrdEvaluation = useMemo(() => {
    try {
      const wavelengthAngstrom =
        xrdAnode === "custom"
          ? resolveXrdWavelengthAngstrom(Number(xrdCustomLambda))
          : resolveXrdWavelengthAngstrom(xrdAnode);

      const singlePeak = computeScherrerCrystalliteSize({
        twoThetaDeg: xrdSingleTwoTheta,
        fwhmMeasuredDeg: xrdSingleFwhm,
        fwhmInstrumentalDeg: xrdInstFwhm,
        broadeningMode: xrdBroadeningMode,
        wavelengthAngstrom,
        shapeFactorK: xrdShapeK,
      });

      const parsed = parseXrdPeaksText(xrdPeaksCsv);
      const whResult =
        parsed.whPeaks.length >= 2
          ? fitWilliamsonHall(parsed.whPeaks, {
              wavelengthAngstrom,
              shapeFactorK: xrdShapeK,
              fwhmInstrumentalDeg: xrdInstFwhm,
              broadeningMode: xrdBroadeningMode,
            })
          : null;

      let latticeResult: LatticeRefinementResult | null = null;
      let latticeWarning: string | null = null;
      if (xrdCrystalSystem !== "none" && parsed.millerReflections.length >= 1) {
        try {
          latticeResult = refineLatticeParameters({
            crystalSystem: xrdCrystalSystem,
            reflections: parsed.millerReflections,
            wavelengthAngstrom,
          });
        } catch (err) {
          latticeWarning = err instanceof Error ? err.message : String(err);
        }
      }

      const svg = whResult ? renderWilliamsonHallSvg(whResult) : null;
      return {
        wavelengthAngstrom,
        singlePeak,
        whResult,
        latticeResult,
        latticeWarning,
        svg,
        error: null as string | null,
      };
    } catch (err) {
      return {
        wavelengthAngstrom: 1.5406,
        singlePeak: null,
        whResult: null,
        latticeResult: null,
        latticeWarning: null,
        svg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    xrdAnode,
    xrdCustomLambda,
    xrdSingleTwoTheta,
    xrdSingleFwhm,
    xrdInstFwhm,
    xrdBroadeningMode,
    xrdShapeK,
    xrdPeaksCsv,
    xrdCrystalSystem,
  ]);

  // ---------------- Tab 2: UV-Vis DRS Kubelka-Munk & Tauc State ----------------
  const defaultDrs = DRS_PRESETS[0]!;
  const [drsPresetId, setDrsPresetId] = useState<string>(defaultDrs.id);
  const [drsTransition, setDrsTransition] = useState<Exclude<TaucTransitionType, "custom">>(
    defaultDrs.transition,
  );
  const [drsBaselineMode, setDrsBaselineMode] = useState<TaucBaselineMode>(
    defaultDrs.baselineMode,
  );
  const [drsUnit, setDrsUnit] = useState<ReflectanceUnit>("percent");
  const [drsClampOvershoot, setDrsClampOvershoot] = useState<boolean>(true);
  const [drsQuickNm, setDrsQuickNm] = useState<number>(385);
  const [drsQuickRefl, setDrsQuickRefl] = useState<number>(42.5);
  const [drsCsvText, setDrsCsvText] = useState<string>(defaultDrs.csvText);

  const loadDrsPreset = (preset: DrsCatalystPreset) => {
    setDrsPresetId(preset.id);
    setDrsTransition(preset.transition);
    setDrsBaselineMode(preset.baselineMode);
    setDrsUnit("percent");
    setDrsCsvText(preset.csvText);
  };

  const drsEvaluation = useMemo(() => {
    try {
      const quickEv = wavelengthNmToEv(drsQuickNm);
      const quickFr = kubelkaMunkFromReflectance(drsQuickRefl, {
        unit: drsUnit,
        clampOvershoot: drsClampOvershoot,
      });

      const points = parseDrsSpectrumCsv(drsCsvText);
      const taucResult: TaucBandGapResult = fitTaucBandGap(points, {
        transition: drsTransition,
        baselineMode: drsBaselineMode,
        reflectanceUnit: drsUnit,
        clampReflectanceOvershoot: drsClampOvershoot,
      });
      const dualComparison: DualTaucComparisonResult = analyzeUvVisKubelkaMunkTauc(points, {
        baselineMode: drsBaselineMode,
        reflectanceUnit: drsUnit,
        clampReflectanceOvershoot: drsClampOvershoot,
      });
      return {
        quickEv,
        quickFr,
        pointCount: points.length,
        taucResult,
        dualComparison,
        error: null as string | null,
      };
    } catch (err) {
      return {
        quickEv: null,
        quickFr: null,
        pointCount: 0,
        taucResult: null,
        dualComparison: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [drsQuickNm, drsQuickRefl, drsUnit, drsClampOvershoot, drsCsvText, drsTransition, drsBaselineMode]);

  // ---------------- Tab 3: ISO-9277 Rouquerol BET & BJH State ----------------
  const defaultBet = BET_PRESETS[0]!;
  const [betPresetId, setBetPresetId] = useState<string>(defaultBet.id);
  const [betAdsorbate, setBetAdsorbate] = useState<PhysisorptionAdsorbateId>(defaultBet.adsorbate);
  const [betUptakeUnit, setBetUptakeUnit] = useState<UptakeUnit>(defaultBet.uptakeUnit);
  const [betThicknessModel, setBetThicknessModel] = useState<ThicknessModel>(
    defaultBet.thicknessModel,
  );
  const [betFixedWindowText, setBetFixedWindowText] = useState<string>("");
  const [betAdsorptionCsv, setBetAdsorptionCsv] = useState<string>(defaultBet.adsorptionCsv);
  const [betDesorptionCsv, setBetDesorptionCsv] = useState<string>(defaultBet.desorptionCsv);

  const loadBetPreset = (preset: BetCatalystPreset) => {
    setBetPresetId(preset.id);
    setBetAdsorbate(preset.adsorbate);
    setBetUptakeUnit(preset.uptakeUnit);
    setBetThicknessModel(preset.thicknessModel);
    setBetFixedWindowText("");
    setBetAdsorptionCsv(preset.adsorptionCsv);
    setBetDesorptionCsv(preset.desorptionCsv);
  };

  const betEvaluation = useMemo(() => {
    try {
      const adsorptionPoints = parseIsothermCsv(betAdsorptionCsv);
      const desorptionPoints = parseIsothermCsv(betDesorptionCsv);

      let fixedWindow: readonly [number, number] | undefined;
      if (betFixedWindowText.trim()) {
        const nums = betFixedWindowText
          .split(/[,\s;]+/)
          .map((t) => Number(t.trim()))
          .filter((n) => Number.isFinite(n));
        if (nums.length >= 2 && nums[0]! < nums[1]!) {
          fixedWindow = [nums[0]!, nums[1]!];
        }
      }

      try {
        const fullPorosity = analyzePhysisorptionPorosity({
          adsorptionPoints,
          desorptionPoints: desorptionPoints.length >= 2 ? desorptionPoints : undefined,
          adsorbate: betAdsorbate,
          uptakeUnit: betUptakeUnit,
          betOptions: fixedWindow ? { fixedWindow } : undefined,
          tPlotOptions: { thicknessModel: betThicknessModel },
        });
        const svg = renderBetAndBjhSvg(fullPorosity.bet, fullPorosity, desorptionPoints);
        return {
          bet: fullPorosity.bet,
          fullPorosity,
          svg,
          error: null as string | null,
        };
      } catch {
        // Fallback if user pasted low-pressure BET points only (< 0.35 P/P0) without BJH range
        const betOnly = computeRouquerolBetSurfaceArea(adsorptionPoints, {
          adsorbate: betAdsorbate,
          uptakeUnit: betUptakeUnit,
          fixedWindow,
        });
        const svg = renderBetAndBjhSvg(betOnly, null, []);
        return {
          bet: betOnly,
          fullPorosity: null,
          svg,
          error: null as string | null,
        };
      }
    } catch (err) {
      return {
        bet: null,
        fullPorosity: null,
        svg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    betAdsorptionCsv,
    betDesorptionCsv,
    betAdsorbate,
    betUptakeUnit,
    betThicknessModel,
    betFixedWindowText,
  ]);

  // ---------------- Tab 4: XPS C 1s & Spin-Orbit Auditor State ----------------
  const defaultXps = XPS_PRESETS[0]!;
  const [xpsPresetId, setXpsPresetId] = useState<string>(defaultXps.id);
  const [xpsMeasuredC1s, setXpsMeasuredC1s] = useState<number>(defaultXps.measuredC1sEv);
  const [xpsTargetRef, setXpsTargetRef] = useState<number>(defaultXps.targetReferenceEv);
  const [xpsC1sFwhm, setXpsC1sFwhm] = useState<number>(defaultXps.measuredC1sFwhmEv);
  const [xpsAnode, setXpsAnode] = useState<XpsAnodeSource>(defaultXps.anodeSource);
  const [xpsAreaTolPct, setXpsAreaTolPct] = useState<number>(defaultXps.areaTolerancePct);
  const [xpsDoubletsCsv, setXpsDoubletsCsv] = useState<string>(defaultXps.doubletsCsv);
  const [xpsSingletsCsv, setXpsSingletsCsv] = useState<string>(defaultXps.singletsCsv);

  const loadXpsPreset = (preset: XpsCatalystPreset) => {
    setXpsPresetId(preset.id);
    setXpsMeasuredC1s(preset.measuredC1sEv);
    setXpsTargetRef(preset.targetReferenceEv);
    setXpsC1sFwhm(preset.measuredC1sFwhmEv);
    setXpsAnode(preset.anodeSource);
    setXpsAreaTolPct(preset.areaTolerancePct);
    setXpsDoubletsCsv(preset.doubletsCsv);
    setXpsSingletsCsv(preset.singletsCsv);
  };

  const xpsEvaluation = useMemo(() => {
    try {
      const doublets = parseXpsDoubletsCsv(xpsDoubletsCsv);
      const singlets = parseXpsSingletsCsv(xpsSingletsCsv);
      const report = auditXpsSpectrumFit({
        measuredC1sEv: xpsMeasuredC1s,
        targetReferenceEv: xpsTargetRef,
        measuredC1sFwhmEv: xpsC1sFwhm,
        singlets,
        doublets,
        options: {
          anodeSource: xpsAnode,
          areaRatioRelativeTolerance: Math.max(0.01, xpsAreaTolPct / 100),
        },
      });
      const svg = renderXpsDoubletAuditSvg(report);
      return {
        report,
        svg,
        error: null as string | null,
      };
    } catch (err) {
      return {
        report: null,
        svg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    xpsMeasuredC1s,
    xpsTargetRef,
    xpsC1sFwhm,
    xpsAnode,
    xpsAreaTolPct,
    xpsDoubletsCsv,
    xpsSingletsCsv,
  ]);

  const handleApplyQuantumLockedDoublets = () => {
    if (!xpsEvaluation.report) return;
    const shift = xpsEvaluation.report.chargeCalibration.calibrationShiftEv;
    const rawDoublets = parseXpsDoubletsCsv(xpsDoubletsCsv);
    const updatedLines = ["# coreLevel, state, highJ_BE_eV, highJ_Area, highJ_FWHM_eV, lowJ_BE_eV, lowJ_Area, lowJ_FWHM_eV"];
    xpsEvaluation.report.doubletAudits.forEach((audit, idx) => {
      const orig = rawDoublets[idx];
      if (!orig) return;
      const lockedHighFwhm = audit.recommendedConstrainedLowJ.fwhmEv;
      const rawLockedLowBe = audit.recommendedConstrainedLowJ.bindingEnergyEv - shift;
      updatedLines.push(
        [
          audit.coreLevel,
          orig.chemicalState ?? "",
          orig.highJComponent.bindingEnergyEv.toFixed(2),
          orig.highJComponent.area.toFixed(1),
          lockedHighFwhm.toFixed(2),
          rawLockedLowBe.toFixed(2),
          audit.recommendedConstrainedLowJ.area.toFixed(1),
          audit.recommendedConstrainedLowJ.fwhmEv.toFixed(2),
        ].join(", "),
      );
    });
    setXpsDoubletsCsv(updatedLines.join("\n"));
  };

  // ---------------- Tab 5: Carbon Raman ID/IG & Defect Density State ----------------
  const defaultRaman = RAMAN_PRESETS[0]!;
  const [ramanPresetId, setRamanPresetId] = useState<string>(defaultRaman.id);
  const [ramanLaserNm, setRamanLaserNm] = useState<number>(defaultRaman.laserWavelengthNm);
  const [ramanIdVal, setRamanIdVal] = useState<number>(defaultRaman.iD);
  const [ramanIgVal, setRamanIgVal] = useState<number>(defaultRaman.iG);
  const [ramanI2dText, setRamanI2dText] = useState<string>(defaultRaman.i2D);
  const [ramanIdPrimeText, setRamanIdPrimeText] = useState<string>(defaultRaman.iDPrime);
  const [ramanBaseline, setRamanBaseline] = useState<number>(defaultRaman.baselineOffset);
  const [ramanFwhm2dText, setRamanFwhm2dText] = useState<string>(defaultRaman.fwhm2DCm1);
  const [ramanFormula, setRamanFormula] = useState<DefectDensityFormula>(defaultRaman.formula);
  const [ramanRawCsvOpen, setRamanRawCsvOpen] = useState<boolean>(false);
  const [ramanRawCsvText, setRamanRawCsvText] = useState<string>("");

  const loadRamanPreset = (preset: RamanCatalystPreset) => {
    setRamanPresetId(preset.id);
    setRamanLaserNm(preset.laserWavelengthNm);
    setRamanIdVal(preset.iD);
    setRamanIgVal(preset.iG);
    setRamanI2dText(preset.i2D);
    setRamanIdPrimeText(preset.iDPrime);
    setRamanBaseline(preset.baselineOffset);
    setRamanFwhm2dText(preset.fwhm2DCm1);
    setRamanFormula(preset.formula);
    setRamanRawCsvText("");
  };

  const ramanEvaluation = useMemo(() => {
    try {
      const parsedRaw = parseRamanSpectrumCsv(ramanRawCsvText);
      let extractedSpectrum: SpectrumRamanDefectResult | null = null;
      let result: RamanCarbonDefectResult;

      if (parsedRaw) {
        extractedSpectrum = extractAndAnalyzeCarbonRamanSpectrum({
          wavenumberCm1: parsedRaw.wavenumberCm1,
          intensity: parsedRaw.intensity,
          laserWavelengthNm: ramanLaserNm,
          defectDensityFormula: ramanFormula,
        });
        result = extractedSpectrum.analysis;
      } else {
        const i2D = ramanI2dText.trim() !== "" ? Number(ramanI2dText) : undefined;
        const iDPrime = ramanIdPrimeText.trim() !== "" ? Number(ramanIdPrimeText) : undefined;
        const fwhm2DCm1 = ramanFwhm2dText.trim() !== "" ? Number(ramanFwhm2dText) : undefined;
        result = analyzeRamanCarbonDefects({
          laserWavelengthNm: ramanLaserNm,
          iD: ramanIdVal,
          iG: ramanIgVal,
          i2D: i2D !== undefined && Number.isFinite(i2D) ? i2D : undefined,
          iDPrime: iDPrime !== undefined && Number.isFinite(iDPrime) ? iDPrime : undefined,
          baselineOffset: ramanBaseline,
          fwhm2DCm1: fwhm2DCm1 !== undefined && Number.isFinite(fwhm2DCm1) ? fwhm2DCm1 : undefined,
          defectDensityFormula: ramanFormula,
        });
      }

      const multiLaser: MultiLaserRamanPrediction[] =
        Number.isFinite(result.laNm) && result.laNm > 0
          ? predictMultiLaserRamanResponse({
              laNm: result.laNm,
              lasersNm: STANDARD_RAMAN_LASERS_NM,
              defectDensityFormula: ramanFormula,
            })
          : [];
      const svg = renderLuccheseCancadoSvg(result);
      return {
        result,
        extractedSpectrum,
        multiLaser,
        svg,
        error: null as string | null,
      };
    } catch (err) {
      return {
        result: null,
        extractedSpectrum: null,
        multiLaser: [],
        svg: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    ramanRawCsvText,
    ramanLaserNm,
    ramanIdVal,
    ramanIgVal,
    ramanI2dText,
    ramanIdPrimeText,
    ramanBaseline,
    ramanFwhm2dText,
    ramanFormula,
  ]);

  return (
    <section
      className="glass-surface"
      style={GLASS_CARD_STYLE}
      data-testid="solid-state-characterization-panel"
      aria-label="Solid-State Materials Characterization Workbench"
    >
      {/* Collapsible Top Header */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px 12px",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 28,
                height: 28,
                borderRadius: 8,
                background: "rgba(37,99,235,0.12)",
                color: "#1d4ed8",
              }}
              aria-hidden="true"
            >
              <Icon name="cube" size={16} />
            </span>
            <h2 style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "#0f172a" }}>
              固态催化与功能材料多模态表征工作台 (Solid-State Characterization Workbench)
            </h2>
            <span className="spec-badge spec-badge-blue">
              PXRD · UV-Vis DRS · ISO-9277 BET · XPS · Raman
            </span>
            {activeSampleName && (
              <span className="spec-badge spec-badge-green">Sample: {activeSampleName}</span>
            )}
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#475569" }}>
            Deterministic physics &amp; IUPAC/ISO metrology engines for powder diffraction, diffuse
            reflectance band-gap fitting, physisorption porosity, XPS spin-orbit auditing, and sp²
            carbon defect quantification.
          </p>
        </div>

        <div className="spec-btn-row">
          <button
            type="button"
            className="spec-btn spec-btn-soft"
            data-testid="solid-state-collapse-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <Icon name={expanded ? "chevron" : "expand"} size={13} />
            <span>{expanded ? "收起工作台" : "展开工作台"}</span>
          </button>
          {onDismiss && (
            <button
              type="button"
              className="spec-btn"
              data-testid="solid-state-dismiss-btn"
              onClick={onDismiss}
            >
              <Icon name="close" size={13} />
              <span>关闭</span>
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <>
          {/* 5 Sub-Tab Liquid Glass Pills */}
          <div
            role="tablist"
            aria-label="Solid-State Characterization Sub-Tabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              padding: "6px 8px",
              borderRadius: 12,
              background: "rgba(239,246,255,0.75)",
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
                  data-testid={`solid-state-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 11px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.42)"
                      : "1px solid rgba(37,99,235,0.08)",
                    background: isActive ? "#ffffff" : "transparent",
                    color: isActive ? "#1d4ed8" : "#334155",
                    fontWeight: isActive ? 660 : 560,
                    fontSize: 12.1,
                    cursor: "pointer",
                    boxShadow: isActive ? "0 2px 6px rgba(37,99,235,0.10)" : "none",
                  }}
                >
                  <Icon name={tab.icon} size={13} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: POWDER XRD BRAGG / SCHERRER & WILLIAMSON-HALL
             ================================================================ */}
          {activeTab === "xrd" && (
            <div style={SUB_PANEL_STYLE} data-testid="solid-state-view-xrd">
              {/* 1-Click Realistic Catalyst Preset Bar */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11.8, fontWeight: 650, color: "#1e40af" }}>
                    催化晶体预设 (1-Click Presets):
                  </span>
                  {XRD_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`spec-btn ${xrdPresetId === preset.id ? "spec-btn-primary" : ""}`.trim()}
                      data-testid={`xrd-preset-${preset.id}`}
                      onClick={() => loadXrdPreset(preset)}
                    >
                      <Icon name="spark" size={12} />
                      <span>{preset.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Structured Form Controls */}
              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>X-Ray Tube Anode / λ (Å)</span>
                  <select
                    className="spec-select"
                    data-testid="xrd-anode-select"
                    value={xrdAnode}
                    onChange={(e) => setXrdAnode(e.target.value as XrdAnodeType | "custom")}
                  >
                    <option value="Cu_Ka">Cu Kα₁ (1.5406 Å)</option>
                    <option value="Cu_Ka_avg">Cu Kα₁,₂ avg (1.54184 Å)</option>
                    <option value="Co_Ka">Co Kα₁ (1.78897 Å · Fe/Co samples)</option>
                    <option value="Mo_Ka">Mo Kα (0.71073 Å)</option>
                    <option value="Cr_Ka">Cr Kα₁ (2.2897 Å)</option>
                    <option value="Fe_Ka">Fe Kα₁ (1.93604 Å)</option>
                    <option value="Ag_Ka">Ag Kα₁ (0.55941 Å)</option>
                    <option value="custom">Synchrotron / Custom λ (Å)</option>
                  </select>
                </label>

                {xrdAnode === "custom" && (
                  <label className="spec-field">
                    <span>Custom Wavelength λ (Å)</span>
                    <input
                      type="number"
                      className="spec-input"
                      step="0.0001"
                      min="0.05"
                      value={xrdCustomLambda}
                      onChange={(e) => setXrdCustomLambda(e.target.value)}
                    />
                  </label>
                )}

                <label className="spec-field">
                  <span>Scherrer Shape Factor K</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.01"
                    min="0.5"
                    max="1.5"
                    value={xrdShapeK}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setXrdShapeK(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>Instrumental FWHM_inst (° 2θ, LaB₆)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.005"
                    min="0"
                    max="1"
                    value={xrdInstFwhm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0) setXrdInstFwhm(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>Broadening Deconvolution Rule</span>
                  <select
                    className="spec-select"
                    value={xrdBroadeningMode}
                    onChange={(e) => setXrdBroadeningMode(e.target.value as BroadeningProfileMode)}
                  >
                    <option value="gaussian_quadrature">
                      Warren–Biscoe Gaussian √(β_obs² - β_inst²)
                    </option>
                    <option value="halder_wagner">Halder–Wagner Voigt Parabolic</option>
                    <option value="lorentzian_linear">Lorentzian Linear (β_obs - β_inst)</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Unit-Cell Lattice OLS System</span>
                  <select
                    className="spec-select"
                    value={xrdCrystalSystem}
                    onChange={(e) =>
                      setXrdCrystalSystem(e.target.value as "cubic" | "hexagonal" | "none")
                    }
                  >
                    <option value="cubic">Cubic (a, Bravais P/I/F/Fd-3m parity)</option>
                    <option value="hexagonal">Hexagonal (a, c, c/a, Volume)</option>
                    <option value="none">Disable Lattice Refinement</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Quick Single-Peak 2θ (°) &amp; FWHM (°)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      style={{ width: "52%" }}
                      step="0.01"
                      value={xrdSingleTwoTheta}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0 && v < 180) setXrdSingleTwoTheta(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      style={{ width: "48%" }}
                      step="0.01"
                      value={xrdSingleFwhm}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setXrdSingleFwhm(v);
                      }}
                    />
                  </div>
                </label>
              </div>

              {xrdEvaluation.error && (
                <div className="spec-notice-bar" data-error="true" role="alert">
                  <span>XRD Calculation Error: {xrdEvaluation.error}</span>
                </div>
              )}

              {/* KPI Metrics Cards */}
              <div className="spec-kpi-grid">
                <div style={KPI_CARD_STYLE} data-testid="xrd-kpi-wh-size">
                  <div className="spec-kpi-label">Williamson–Hall Crystallite D_WH</div>
                  <div className="spec-kpi-value">
                    {xrdEvaluation.whResult
                      ? Number.isFinite(xrdEvaluation.whResult.crystalliteSizeNm)
                        ? `${xrdEvaluation.whResult.crystalliteSizeNm.toFixed(2)} nm`
                        : "∞ (Intercept ≤ 0)"
                      : "Need ≥ 2 Peaks"}
                  </div>
                  <div className="spec-kpi-note">
                    {xrdEvaluation.whResult
                      ? `Mean Scherrer = ${xrdEvaluation.whResult.meanScherrerSizeNm.toFixed(2)} nm · K = ${DEFAULT_SCHERRER_SHAPE_FACTOR_K}`
                      : "Paste ≥ 2 reflections below"}
                  </div>
                </div>

                <div style={KPI_CARD_STYLE} data-testid="xrd-kpi-microstrain">
                  <div className="spec-kpi-label">Lattice Microstrain ε = Δd / d</div>
                  <div className="spec-kpi-value">
                    {xrdEvaluation.whResult
                      ? `${xrdEvaluation.whResult.microstrainPercent.toFixed(3)}%`
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    {xrdEvaluation.whResult
                      ? `${xrdEvaluation.whResult.microstrainPpm.toFixed(0)} ppm · R² = ${xrdEvaluation.whResult.rSquared.toFixed(4)} (${xrdEvaluation.whResult.strainRegime})`
                      : "UDM OLS slope on 4·sinθ"}
                  </div>
                </div>

                <div style={KPI_CARD_STYLE} data-testid="xrd-kpi-single-bragg">
                  <div className="spec-kpi-label">Single-Peak Bragg d &amp; Scherrer D</div>
                  <div className="spec-kpi-value">
                    {xrdEvaluation.singlePeak
                      ? `d = ${xrdEvaluation.singlePeak.dSpacingAngstrom.toFixed(4)} Å`
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    {xrdEvaluation.singlePeak
                      ? `D_Scherrer = ${xrdEvaluation.singlePeak.crystalliteSizeNm.toFixed(2)} nm · δ = ${xrdEvaluation.singlePeak.dislocationDensityPerNm2.toExponential(2)} nm⁻²`
                      : "Check 2θ / FWHM"}
                  </div>
                </div>

                <div style={KPI_CARD_STYLE} data-testid="xrd-kpi-lattice">
                  <div className="spec-kpi-label">Refined Unit-Cell Parameters</div>
                  <div className="spec-kpi-value">
                    {xrdEvaluation.latticeResult
                      ? xrdEvaluation.latticeResult.crystalSystem === "cubic"
                        ? `a = ${xrdEvaluation.latticeResult.aAngstrom.toFixed(4)} Å`
                        : `a = ${xrdEvaluation.latticeResult.aAngstrom.toFixed(3)}, c = ${xrdEvaluation.latticeResult.cAngstrom.toFixed(3)} Å`
                      : "—"}
                  </div>
                  <div className="spec-kpi-note">
                    {xrdEvaluation.latticeResult
                      ? xrdEvaluation.latticeResult.crystalSystem === "cubic"
                        ? `V = ${xrdEvaluation.latticeResult.unitCellVolumeAngstrom3.toFixed(2)} Å³ · Bravais: ${xrdEvaluation.latticeResult.compatibleCubicCenterings.join("/")}`
                        : `c/a = ${xrdEvaluation.latticeResult.cOverARatio.toFixed(4)} · V = ${xrdEvaluation.latticeResult.unitCellVolumeAngstrom3.toFixed(2)} Å³`
                      : (xrdEvaluation.latticeWarning ?? "Include integer h, k, l columns")}
                  </div>
                </div>
              </div>

              {/* Multi-row CSV/TSV Input + Williamson-Hall SVG Plot */}
              <div className="spec-two-col">
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <label className="spec-field">
                    <span>
                      Multi-Reflection CSV / TSV Paste (`2theta_deg, fwhm_deg, h, k, l, label`)
                    </span>
                    <textarea
                      className="spec-textarea"
                      rows={7}
                      data-testid="xrd-peaks-textarea"
                      value={xrdPeaksCsv}
                      onChange={(e) => setXrdPeaksCsv(e.target.value)}
                    />
                  </label>
                  {xrdEvaluation.svg && (
                    <div className="spec-svg-frame" data-testid="xrd-wh-svg-box">
                      <img
                        alt="Williamson-Hall Uniform Deformation Model Regression Plot"
                        src={toSvgDataUri(xrdEvaluation.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>
                  )}
                </div>

                {xrdEvaluation.whResult && (
                  <div className="spec-table-wrap">
                    <table className="spec-table" data-testid="xrd-reflections-table">
                      <thead>
                        <tr>
                          <th>Peak</th>
                          <th>2θ (°)</th>
                          <th>d (Å)</th>
                          <th>FWHM_int (°)</th>
                          <th>4·sinθ</th>
                          <th>β·cosθ (mrad)</th>
                          <th>D_Scherrer (nm)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {xrdEvaluation.whResult.points.map((pt, idx) => (
                          <tr key={`${pt.twoThetaDeg}-${idx}`}>
                            <td>
                              <strong>{pt.label ?? `#${idx + 1}`}</strong>
                            </td>
                            <td>{pt.twoThetaDeg.toFixed(2)}</td>
                            <td>{pt.dSpacingAngstrom.toFixed(4)}</td>
                            <td>{pt.fwhmIntrinsicDeg.toFixed(3)}</td>
                            <td>{pt.fourSinTheta.toFixed(4)}</td>
                            <td>{(pt.observedBetaCosTheta * 1000).toFixed(3)}</td>
                            <td>{pt.scherrerSizeNm.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: UV-VIS DRS KUBELKA-MUNK & TAUC BAND-GAP SVG
             ================================================================ */}
          {activeTab === "uvvis-drs" && (
            <div style={SUB_PANEL_STYLE} data-testid="solid-state-view-uvvis-drs">
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.8, fontWeight: 650, color: "#1e40af" }}>
                  半导体光催化剂预设 (Semiconductor DRS Presets):
                </span>
                {DRS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`spec-btn ${drsPresetId === preset.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`drs-preset-${preset.id}`}
                    onClick={() => loadDrsPreset(preset)}
                  >
                    <Icon name="spark" size={12} />
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Electronic Transition Exponent γ</span>
                  <select
                    className="spec-select"
                    data-testid="drs-transition-select"
                    value={drsTransition}
                    onChange={(e) =>
                      setDrsTransition(e.target.value as Exclude<TaucTransitionType, "custom">)
                    }
                  >
                    <option value="indirect">Indirect Allowed (γ = 2 → [F(R)·hν]¹/²)</option>
                    <option value="direct">Direct Allowed (γ = 1/2 → [F(R)·hν]²)</option>
                    <option value="indirect-forbidden">
                      Indirect Forbidden (γ = 3 → [F(R)·hν]¹/³)
                    </option>
                    <option value="direct-forbidden">
                      Direct Forbidden (γ = 3/2 → [F(R)·hν]²/³)
                    </option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Sub-Bandgap Baseline Correction</span>
                  <select
                    className="spec-select"
                    data-testid="drs-baseline-select"
                    value={drsBaselineMode}
                    onChange={(e) => setDrsBaselineMode(e.target.value as TaucBaselineMode)}
                  >
                    <option value="makula">Makula et al. (JPCL 2018) Baseline Intersection</option>
                    <option value="kubelka-munk-offset">Pre-Edge F(R∞) Plateau Subtraction</option>
                    <option value="none">Uncorrected Extrapolation to Y = 0</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Reflectance Scale</span>
                  <select
                    className="spec-select"
                    value={drsUnit}
                    onChange={(e) => setDrsUnit(e.target.value as ReflectanceUnit)}
                  >
                    <option value="percent">Percent Diffuse Reflectance (%R, 0–100)</option>
                    <option value="fraction">Fractional Reflectance (R, 0–1)</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Quick λ (nm) &amp; %R → hν / F(R∞)</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="number"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={drsQuickNm}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setDrsQuickNm(v);
                      }}
                    />
                    <input
                      type="number"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={drsQuickRefl}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v > 0) setDrsQuickRefl(v);
                      }}
                    />
                  </div>
                </label>

                <label className="spec-field" style={{ justifyContent: "center" }}>
                  <span>BaSO₄ / PTFE Overshoot Guard</span>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={drsClampOvershoot}
                      onChange={(e) => setDrsClampOvershoot(e.target.checked)}
                    />
                    <span>Clamp &gt;100% R to F(R) = 0</span>
                  </span>
                </label>
              </div>

              {drsEvaluation.error && (
                <div className="spec-notice-bar" data-error="true" role="alert">
                  <span>UV-Vis DRS Error: {drsEvaluation.error}</span>
                </div>
              )}

              {drsEvaluation.taucResult && drsEvaluation.dualComparison && (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE} data-testid="drs-kpi-bandgap">
                      <div className="spec-kpi-label">Optical Band Gap E_g (Baseline-Corrected)</div>
                      <div className="spec-kpi-value">
                        {drsEvaluation.taucResult.bandGapEv.toFixed(3)} eV
                      </div>
                      <div className="spec-kpi-note">
                        λ_edge = {drsEvaluation.taucResult.absorptionEdgeNm.toFixed(1)} nm ·
                        Uncorrected Y=0: {drsEvaluation.taucResult.uncorrectedBandGapEv.toFixed(3)}{" "}
                        eV
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="drs-kpi-linearity">
                      <div className="spec-kpi-label">Steepest Inflection Tangent Fit</div>
                      <div className="spec-kpi-value">
                        R² = {drsEvaluation.taucResult.tangentFit.rSquared.toFixed(4)}
                      </div>
                      <div className="spec-kpi-note">
                        Window [{drsEvaluation.taucResult.tangentFit.windowStartEv.toFixed(2)},{" "}
                        {drsEvaluation.taucResult.tangentFit.windowEndEv.toFixed(2)}] eV (
                        {drsEvaluation.taucResult.tangentFit.pointCount} pts)
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="drs-kpi-dual-compare">
                      <div className="spec-kpi-label">Direct vs Indirect Linearity Verdict</div>
                      <div className="spec-kpi-value" style={{ textTransform: "capitalize" }}>
                        {drsEvaluation.dualComparison.preferredTransition} Preferred
                      </div>
                      <div className="spec-kpi-note">
                        Direct E_g = {drsEvaluation.dualComparison.direct.bandGapEv.toFixed(2)} eV
                        (Score {drsEvaluation.dualComparison.directLinearityScore.toFixed(3)}) vs
                        Indirect {drsEvaluation.dualComparison.indirect.bandGapEv.toFixed(2)} eV (
                        {drsEvaluation.dualComparison.indirectLinearityScore.toFixed(3)})
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Quick Point Kubelka-Munk Remission</div>
                      <div className="spec-kpi-value">
                        F(R∞) ={" "}
                        {drsEvaluation.quickFr !== null ? drsEvaluation.quickFr.toFixed(4) : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        λ = {drsQuickNm} nm → hν ={" "}
                        {drsEvaluation.quickEv !== null ? drsEvaluation.quickEv.toFixed(3) : "—"} eV
                      </div>
                    </div>
                  </div>

                  <div className="spec-two-col">
                    <div className="spec-svg-frame" data-testid="drs-tauc-svg-box">
                      <img
                        alt={`UV-Vis DRS Tauc Plot Eg = ${drsEvaluation.taucResult.bandGapEv.toFixed(3)} eV`}
                        src={toSvgDataUri(drsEvaluation.taucResult.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>

                    <label className="spec-field">
                      <span>
                        Diffuse Reflectance Spectrum CSV / TSV (`wavelength_nm, reflectance` ·{" "}
                        {drsEvaluation.pointCount} points)
                      </span>
                      <textarea
                        className="spec-textarea"
                        rows={13}
                        data-testid="drs-spectrum-textarea"
                        value={drsCsvText}
                        onChange={(e) => setDrsCsvText(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: ISO-9277 ROUQUEROL BET & t-PLOT / BJH POROSITY
             ================================================================ */}
          {activeTab === "bet-porosity" && (
            <div style={SUB_PANEL_STYLE} data-testid="solid-state-view-bet-porosity">
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.8, fontWeight: 650, color: "#1e40af" }}>
                  多孔载体与分子筛预设 (Porous Catalyst Isotherm Presets):
                </span>
                {BET_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`spec-btn ${betPresetId === preset.id ? "spec-btn-primary" : ""}`.trim()}
                    data-testid={`bet-preset-${preset.id}`}
                    onClick={() => loadBetPreset(preset)}
                  >
                    <Icon name="spark" size={12} />
                    <span>{preset.name}</span>
                  </button>
                ))}
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Probe Gas Adsorbate &amp; Bath T</span>
                  <select
                    className="spec-select"
                    data-testid="bet-adsorbate-select"
                    value={betAdsorbate}
                    onChange={(e) => setBetAdsorbate(e.target.value as PhysisorptionAdsorbateId)}
                  >
                    <option value="N2_77K">N₂ at 77.35 K (σ_m = 0.162 nm²)</option>
                    <option value="Ar_87K">Ar at 87.30 K (σ_m = 0.142 nm² · IUPAC Zeolite/MOF)</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Isotherm Uptake Unit</span>
                  <select
                    className="spec-select"
                    value={betUptakeUnit}
                    onChange={(e) => setBetUptakeUnit(e.target.value as UptakeUnit)}
                  >
                    <option value="cm3_STP_g">cm³(STP) / g</option>
                    <option value="mmol_g">mmol / g</option>
                    <option value="mol_kg">mol / kg</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Statistical Film Thickness Model</span>
                  <select
                    className="spec-select"
                    value={betThicknessModel}
                    onChange={(e) => setBetThicknessModel(e.target.value as ThicknessModel)}
                  >
                    <option value="harkins-jura">Harkins–Jura Thickness t(P/P₀)</option>
                    <option value="halsey">Halsey Thickness t(P/P₀)</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>BET P/P₀ Window (Blank = Auto ISO-9277 Rouquerol)</span>
                  <input
                    type="text"
                    className="spec-input"
                    data-testid="bet-fixed-window-input"
                    placeholder="Auto Rouquerol (or e.g. 0.05, 0.30)"
                    value={betFixedWindowText}
                    onChange={(e) => setBetFixedWindowText(e.target.value)}
                  />
                </label>
              </div>

              {betEvaluation.error && (
                <div className="spec-notice-bar" data-error="true" role="alert">
                  <span>Physisorption Analysis Error: {betEvaluation.error}</span>
                </div>
              )}

              {betEvaluation.bet && (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE} data-testid="bet-kpi-surface-area">
                      <div className="spec-kpi-label">Rouquerol BET Specific Surface Area</div>
                      <div className="spec-kpi-value">
                        {betEvaluation.bet.sBetM2PerG.toFixed(1)} ±{" "}
                        {betEvaluation.bet.sBetStdErrM2PerG.toFixed(1)} m²/g
                      </div>
                      <div className="spec-kpi-note">
                        Window [{betEvaluation.bet.windowRelativePressure[0].toFixed(3)},{" "}
                        {betEvaluation.bet.windowRelativePressure[1].toFixed(3)}] (
                        {betEvaluation.bet.pointCount} pts, R² ={" "}
                        {betEvaluation.bet.rSquared.toFixed(5)})
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="bet-kpi-constant-c">
                      <div className="spec-kpi-label">BET Energetic Constant C &amp; V_m</div>
                      <div className="spec-kpi-value">C = {betEvaluation.bet.betC.toFixed(1)}</div>
                      <div className="spec-kpi-note">
                        V_m = {betEvaluation.bet.monolayerCapacityCm3StpPerG.toFixed(2)} cm³(STP)/g
                        ({betEvaluation.bet.monolayerCapacityMmolPerG.toFixed(3)} mmol/g)
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="bet-kpi-tplot">
                      <div className="spec-kpi-label">t-Plot Micropore Volume &amp; S_ext</div>
                      <div className="spec-kpi-value">
                        {betEvaluation.fullPorosity
                          ? `V_micro = ${betEvaluation.fullPorosity.tPlot.microporeVolumeCm3PerG.toFixed(3)} cm³/g`
                          : "Need P/P₀ ≥ 0.35"}
                      </div>
                      <div className="spec-kpi-note">
                        {betEvaluation.fullPorosity
                          ? `S_ext = ${betEvaluation.fullPorosity.tPlot.externalSurfaceAreaM2PerG.toFixed(1)} m²/g · S_micro = ${betEvaluation.fullPorosity.tPlot.microporeSurfaceAreaM2PerG.toFixed(1)} m²/g`
                          : "Add higher P/P₀ points for t-plot"}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="bet-kpi-bjh">
                      <div className="spec-kpi-label">Kelvin–Halsey BJH &amp; IUPAC Regime</div>
                      <div className="spec-kpi-value">
                        {betEvaluation.fullPorosity
                          ? `D_mode = ${betEvaluation.fullPorosity.bjh.modalLogPoreDiameterNm.toFixed(2)} nm`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {betEvaluation.fullPorosity
                          ? `V_total = ${betEvaluation.fullPorosity.totalPoreVolumeCm3PerG.toFixed(3)} cm³/g · Regime: ${betEvaluation.fullPorosity.porosityRegime}`
                          : "BJH requires ≥ 2 points in [0.35, 0.998]"}
                      </div>
                    </div>
                  </div>

                  {/* 4-Criterion ISO 9277:2022 Rouquerol Consistency Audit Strip */}
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 8,
                      padding: "8px 11px",
                      borderRadius: 10,
                      background: "rgba(239,246,255,0.65)",
                      border: "1px solid rgba(37,99,235,0.14)",
                      fontSize: 11.8,
                    }}
                    data-testid="bet-rouquerol-audit-strip"
                  >
                    <strong>ISO 9277:2022 Rouquerol Audit:</strong>
                    <span
                      className={`spec-badge ${betEvaluation.bet.criteriaAudit.criterion1MonotonicRouquerol ? "spec-badge-green" : "spec-badge-danger"}`}
                    >
                      C1 Monotonic n(1-P/P₀):{" "}
                      {betEvaluation.bet.criteriaAudit.criterion1MonotonicRouquerol
                        ? "PASS"
                        : "FAIL"}
                    </span>
                    <span
                      className={`spec-badge ${betEvaluation.bet.criteriaAudit.criterion2PositiveC ? "spec-badge-green" : "spec-badge-danger"}`}
                    >
                      C2 Positive C &gt; 0:{" "}
                      {betEvaluation.bet.criteriaAudit.criterion2PositiveC ? "PASS" : "FAIL"}
                    </span>
                    <span
                      className={`spec-badge ${betEvaluation.bet.criteriaAudit.criterion3MonolayerInWindow ? "spec-badge-green" : "spec-badge-warn"}`}
                    >
                      C3 n_m in Window:{" "}
                      {betEvaluation.bet.criteriaAudit.criterion3MonolayerInWindow
                        ? "PASS"
                        : "FAIL"}
                    </span>
                    <span
                      className={`spec-badge ${betEvaluation.bet.criteriaAudit.criterion4PressureConsistency ? "spec-badge-green" : "spec-badge-warn"}`}
                    >
                      C4 |Δx_m| ≤ 20%:{" "}
                      {betEvaluation.bet.criteriaAudit.criterion4PressureConsistency
                        ? "PASS"
                        : "FAIL"}
                    </span>
                  </div>

                  {betEvaluation.svg && (
                    <div className="spec-svg-frame" data-testid="bet-bjh-svg-box">
                      <img
                        alt="Physisorption Isotherm, Rouquerol BET Window, and BJH Pore Size Distribution"
                        src={toSvgDataUri(betEvaluation.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>
                  )}

                  <div className="spec-two-col">
                    <label className="spec-field">
                      <span>Adsorption Branch CSV / TSV (`P/P0, uptake`)</span>
                      <textarea
                        className="spec-textarea"
                        rows={7}
                        data-testid="bet-adsorption-textarea"
                        value={betAdsorptionCsv}
                        onChange={(e) => setBetAdsorptionCsv(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>
                        Optional Desorption Branch CSV / TSV (`P/P0, uptake`, preferred for BJH)
                      </span>
                      <textarea
                        className="spec-textarea"
                        rows={7}
                        data-testid="bet-desorption-textarea"
                        placeholder="# Leave blank to evaluate BJH on adsorption branch"
                        value={betDesorptionCsv}
                        onChange={(e) => setBetDesorptionCsv(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: XPS C 1s CHARGE CALIBRATION & SPIN-ORBIT AUDITOR
             ================================================================ */}
          {activeTab === "xps-audit" && (
            <div style={SUB_PANEL_STYLE} data-testid="solid-state-view-xps-audit">
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11.8, fontWeight: 650, color: "#1e40af" }}>
                    XPS 分峰物理核验预设 (XPS Audit Presets):
                  </span>
                  {XPS_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`spec-btn ${xpsPresetId === preset.id ? "spec-btn-primary" : ""}`.trim()}
                      data-testid={`xps-preset-${preset.id}`}
                      onClick={() => loadXpsPreset(preset)}
                    >
                      <Icon name="shield" size={12} />
                      <span>{preset.name}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="spec-btn spec-btn-soft"
                  data-testid="xps-apply-quantum-lock"
                  onClick={handleApplyQuantumLockedDoublets}
                >
                  <Icon name="check" size={13} />
                  <span>一键锁定量子分支比与分裂距 (Lock Low-J Peaks)</span>
                </button>
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Measured C 1s (C–C/C–H) BE (eV)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.01"
                    data-testid="xps-measured-c1s-input"
                    value={xpsMeasuredC1s}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setXpsMeasuredC1s(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>Target Reference BE (eV)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.01"
                    value={xpsTargetRef}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setXpsTargetRef(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>Measured C 1s FWHM (eV)</span>
                  <input
                    type="number"
                    className="spec-input"
                    step="0.02"
                    value={xpsC1sFwhm}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setXpsC1sFwhm(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>X-Ray Source Anode (hν)</span>
                  <select
                    className="spec-select"
                    value={xpsAnode}
                    onChange={(e) => setXpsAnode(e.target.value as XpsAnodeSource)}
                  >
                    <option value="Al_Ka_mono">
                      Monochromatic Al Kα ({XPS_ANODE_ENERGIES_EV.Al_Ka_mono} eV)
                    </option>
                    <option value="Al_Ka_nonmono">Non-mono Al Kα (1486.6 eV, FWHM ≥ 0.90)</option>
                    <option value="Mg_Ka_nonmono">Non-mono Mg Kα (1253.6 eV, FWHM ≥ 0.75)</option>
                    <option value="Ag_La_mono">Monochromatic Ag Lα (2984.3 eV · HAXPES)</option>
                    <option value="Cr_Ka_mono">Monochromatic Cr Kα (5414.7 eV · HAXPES)</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>2J+1 Area Ratio Tolerance (±%)</span>
                  <input
                    type="number"
                    className="spec-input"
                    min="1"
                    max="25"
                    step="0.5"
                    value={xpsAreaTolPct}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setXpsAreaTolPct(v);
                    }}
                  />
                </label>
              </div>

              {xpsEvaluation.error && (
                <div className="spec-notice-bar" data-error="true" role="alert">
                  <span>XPS Audit Error: {xpsEvaluation.error}</span>
                </div>
              )}

              {xpsEvaluation.report && (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE} data-testid="xps-kpi-charge-shift">
                      <div className="spec-kpi-label">Charge Calibration Shift ΔBE</div>
                      <div className="spec-kpi-value">
                        {xpsEvaluation.report.chargeCalibration.calibrationShiftEv >= 0 ? "+" : ""}
                        {xpsEvaluation.report.chargeCalibration.calibrationShiftEv.toFixed(2)} eV
                      </div>
                      <div className="spec-kpi-note">
                        Regime: {xpsEvaluation.report.chargeCalibration.chargingRegime}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="xps-kpi-compliance">
                      <div className="spec-kpi-label">Quantum Spin-Orbit Compliance</div>
                      <div className="spec-kpi-value">
                        {xpsEvaluation.report.passedDoublets} / {xpsEvaluation.report.totalDoublets}{" "}
                        Passed
                      </div>
                      <div className="spec-kpi-note">
                        {xpsEvaluation.report.allCompliant
                          ? "All 2J+1 ratios, splittings & FWHM bounds valid"
                          : `${xpsEvaluation.report.failedDoublets} doublet(s) violate quantum constraints`}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Calibrated Singlets (BE &amp; KE)</div>
                      <div className="spec-kpi-value">
                        {xpsEvaluation.report.calibratedSinglets.length} Line(s)
                      </div>
                      <div className="spec-kpi-note">
                        {xpsEvaluation.report.calibratedSinglets[0]
                          ? `${xpsEvaluation.report.calibratedSinglets[0].label}: ${xpsEvaluation.report.calibratedSinglets[0].calibratedBindingEnergyEv.toFixed(2)} eV (KE ${xpsEvaluation.report.calibratedSinglets[0].calibratedKineticEnergyEv?.toFixed(1) ?? "—"} eV)`
                          : "Paste O 1s / N 1s singlets below"}
                      </div>
                    </div>
                  </div>

                  {xpsEvaluation.svg && (
                    <div className="spec-svg-frame" data-testid="xps-doublet-svg-box">
                      <img
                        alt="XPS Calibrated Spin-Orbit Doublet Profile Audit"
                        src={toSvgDataUri(xpsEvaluation.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>
                  )}

                  {/* Doublet Audit Verdict Table */}
                  <div className="spec-table-wrap">
                    <table className="spec-table" data-testid="xps-audit-table">
                      <thead>
                        <tr>
                          <th>Core Level</th>
                          <th>Calibrated BE (j_high / j_low)</th>
                          <th>Splitting Δ (eV)</th>
                          <th>Area Ratio (Theo 2J+1)</th>
                          <th>FWHM (j_high / j_low)</th>
                          <th>Recommended Low-J Lock</th>
                          <th>Physics Audit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {xpsEvaluation.report.doubletAudits.map((aud) => (
                          <tr key={aud.id}>
                            <td>
                              <strong>{aud.id}</strong>
                            </td>
                            <td>
                              {aud.calibratedHighJBeEv.toFixed(2)} /{" "}
                              {aud.calibratedLowJBeEv.toFixed(2)} eV
                            </td>
                            <td>
                              {aud.measuredSplittingEv.toFixed(2)}
                              {aud.nominalSplittingEv !== undefined
                                ? ` (ref ${aud.nominalSplittingEv.toFixed(2)})`
                                : ""}
                            </td>
                            <td>
                              {aud.measuredAreaRatioHighToLow.toFixed(3)} ({aud.branchingSpec.ratioLabel})
                            </td>
                            <td>
                              {aud.highJFwhmEv.toFixed(2)} / {aud.lowJFwhmEv.toFixed(2)} eV
                            </td>
                            <td>
                              {aud.recommendedConstrainedLowJ.bindingEnergyEv.toFixed(2)} eV · Area{" "}
                              {aud.recommendedConstrainedLowJ.area.toFixed(0)}
                            </td>
                            <td>
                              <span
                                className={`spec-badge ${aud.passed ? "spec-badge-green" : "spec-badge-danger"}`}
                              >
                                {aud.passed
                                  ? "PASS"
                                  : `FAIL (${aud.violations.filter((v) => v.severity === "error").length})`}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Detailed Violation & Warning Feed */}
                  {(xpsEvaluation.report.doubletAudits.some((a) => a.violations.length > 0) ||
                    xpsEvaluation.report.summaryWarnings.length > 0) && (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                        padding: "9px 12px",
                        borderRadius: 10,
                        background: "rgba(254,242,242,0.75)",
                        border: "1px solid rgba(220,38,38,0.22)",
                        fontSize: 11.8,
                        color: "#991b1b",
                      }}
                      data-testid="xps-violations-box"
                    >
                      {xpsEvaluation.report.summaryWarnings.map((w, idx) => (
                        <div key={`warn-${idx}`}>• [Advisory] {w}</div>
                      ))}
                      {xpsEvaluation.report.doubletAudits.flatMap((a) =>
                        a.violations
                          .filter((v) => v.severity === "error")
                          .map((v, idx) => (
                            <div key={`${a.id}-err-${idx}`}>• [Constraint Error] {v.message}</div>
                          )),
                      )}
                    </div>
                  )}

                  <div className="spec-two-col">
                    <label className="spec-field">
                      <span>
                        Spin-Orbit Doublets CSV (`coreLevel, state, highBE, highArea, highFWHM,
                        lowBE, lowArea, lowFWHM`)
                      </span>
                      <textarea
                        className="spec-textarea"
                        rows={5}
                        data-testid="xps-doublets-textarea"
                        value={xpsDoubletsCsv}
                        onChange={(e) => setXpsDoubletsCsv(e.target.value)}
                      />
                    </label>
                    <label className="spec-field">
                      <span>Raw Singlet Peaks CSV (`label, measured_BE_eV, FWHM_eV, Area`)</span>
                      <textarea
                        className="spec-textarea"
                        rows={5}
                        data-testid="xps-singlets-textarea"
                        value={xpsSingletsCsv}
                        onChange={(e) => setXpsSingletsCsv(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 5: CARBON RAMAN ID/IG CANÇADO La & DEFECT DENSITY nD
             ================================================================ */}
          {activeTab === "raman-carbon" && (
            <div style={SUB_PANEL_STYLE} data-testid="solid-state-view-raman-carbon">
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: 11.8, fontWeight: 650, color: "#1e40af" }}>
                    碳纳米材料与单原子催化剂预设 (Carbon Raman Presets):
                  </span>
                  {RAMAN_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className={`spec-btn ${ramanPresetId === preset.id ? "spec-btn-primary" : ""}`.trim()}
                      data-testid={`raman-preset-${preset.id}`}
                      onClick={() => loadRamanPreset(preset)}
                    >
                      <Icon name="wave" size={12} />
                      <span>{preset.name}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className={`spec-btn ${ramanRawCsvOpen ? "spec-btn-soft" : ""}`.trim()}
                  data-testid="raman-toggle-raw-csv"
                  onClick={() => setRamanRawCsvOpen((prev) => !prev)}
                >
                  <Icon name="document" size={13} />
                  <span>粘贴 1D Raman 光谱 XY</span>
                </button>
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Excitation Laser λ_L (nm)</span>
                  <select
                    className="spec-select"
                    data-testid="raman-laser-select"
                    value={String(ramanLaserNm)}
                    onChange={(e) => setRamanLaserNm(Number(e.target.value))}
                  >
                    <option value="514.5">514.5 nm (Ar⁺ · E_L = 2.41 eV)</option>
                    <option value="532">532.0 nm (Nd:YAG · E_L = 2.33 eV)</option>
                    <option value="633">633.0 nm (He–Ne · E_L = 1.96 eV)</option>
                    <option value="785">785.0 nm (NIR Diode · E_L = 1.58 eV)</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>D-Band (~1350 cm⁻¹) Area / Int</span>
                  <input
                    type="number"
                    className="spec-input"
                    min="0"
                    step="10"
                    value={ramanIdVal}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v >= 0) setRamanIdVal(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>G-Band (~1582 cm⁻¹) Area / Int</span>
                  <input
                    type="number"
                    className="spec-input"
                    min="1"
                    step="10"
                    value={ramanIgVal}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v) && v > 0) setRamanIgVal(v);
                    }}
                  />
                </label>

                <label className="spec-field">
                  <span>Optional 2D (~2680 cm⁻¹) &amp; FWHM_2D</span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      type="text"
                      className="spec-input"
                      style={{ width: "55%" }}
                      placeholder="I_2D"
                      value={ramanI2dText}
                      onChange={(e) => setRamanI2dText(e.target.value)}
                    />
                    <input
                      type="text"
                      className="spec-input"
                      style={{ width: "45%" }}
                      placeholder="FWHM"
                      value={ramanFwhm2dText}
                      onChange={(e) => setRamanFwhm2dText(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Optional D&apos; (~1620 cm⁻¹ · Eckmann)</span>
                  <input
                    type="text"
                    className="spec-input"
                    placeholder="I_D' for sp3/vacancy typing"
                    value={ramanIdPrimeText}
                    onChange={(e) => setRamanIdPrimeText(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Defect Density n_D Formula</span>
                  <select
                    className="spec-select"
                    value={ramanFormula}
                    onChange={(e) => setRamanFormula(e.target.value as DefectDensityFormula)}
                  >
                    <option value="geometric">Exact Geometric 10¹⁴ / (π·L_D²)</option>
                    <option value="cancado_eq3">Cançado (2011) Eq. 3 (1.8×10²² / λ⁴ · ID/IG)</option>
                  </select>
                </label>
              </div>

              {ramanRawCsvOpen && (
                <label className="spec-field">
                  <span>
                    Optional Raw 1D Carbon Raman Spectrum CSV (`wavenumber_cm-1, intensity`, ≥ 10
                    pts spanning 1200–1750 cm⁻¹; overrides manual peak fields when populated)
                  </span>
                  <textarea
                    className="spec-textarea"
                    rows={5}
                    data-testid="raman-raw-csv-textarea"
                    placeholder={"1200, 45\n1348, 860\n1450, 110\n1582, 750\n1720, 48"}
                    value={ramanRawCsvText}
                    onChange={(e) => setRamanRawCsvText(e.target.value)}
                  />
                </label>
              )}

              {ramanEvaluation.error && (
                <div className="spec-notice-bar" data-error="true" role="alert">
                  <span>Carbon Raman Error: {ramanEvaluation.error}</span>
                </div>
              )}

              {ramanEvaluation.result && (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE} data-testid="raman-kpi-la">
                      <div className="spec-kpi-label">
                        I_D / I_G &amp; Cançado Crystallite L_a
                      </div>
                      <div className="spec-kpi-value">
                        L_a ={" "}
                        {Number.isFinite(ramanEvaluation.result.laNm)
                          ? `${ramanEvaluation.result.laNm.toFixed(2)} nm`
                          : "∞ (Pristine)"}
                      </div>
                      <div className="spec-kpi-note">
                        I_D/I_G = {ramanEvaluation.result.idIgRatio.toFixed(3)} · Stage-2 (&lt;
                        {STAGE1_STAGE2_CROSSOVER_LA_NM} nm):{" "}
                        {ramanEvaluation.result.stage2AmorphousLaNm.toFixed(2)} nm
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="raman-kpi-ld">
                      <div className="spec-kpi-label">Point-Defect Inter-Distance L_D</div>
                      <div className="spec-kpi-value">
                        {Number.isFinite(ramanEvaluation.result.ldNm)
                          ? `${ramanEvaluation.result.ldNm.toFixed(2)} nm`
                          : "∞"}
                      </div>
                      <div className="spec-kpi-note">
                        1σ Bounds: [
                        {Number.isFinite(ramanEvaluation.result.ldUncertaintyBoundsNm[0])
                          ? ramanEvaluation.result.ldUncertaintyBoundsNm[0].toFixed(2)
                          : "∞"}
                        ,{" "}
                        {Number.isFinite(ramanEvaluation.result.ldUncertaintyBoundsNm[1])
                          ? ramanEvaluation.result.ldUncertaintyBoundsNm[1].toFixed(2)
                          : "∞"}
                        ] nm
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="raman-kpi-nd">
                      <div className="spec-kpi-label">2D Defect Areal Density n_D</div>
                      <div className="spec-kpi-value">
                        {ramanEvaluation.result.ndCm2.toExponential(2)} cm⁻²
                      </div>
                      <div className="spec-kpi-note">
                        Atomic fraction: {ramanEvaluation.result.defectAtomicFractionPpm.toFixed(0)}{" "}
                        ppm vs graphene C lattice
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE} data-testid="raman-kpi-nature">
                      <div className="spec-kpi-label">Stacking &amp; Eckmann Defect Chemistry</div>
                      <div className="spec-kpi-value" style={{ fontSize: 16 }}>
                        {ramanEvaluation.result.defectNature}
                      </div>
                      <div className="spec-kpi-note">
                        Layers: {ramanEvaluation.result.grapheneLayerClass}
                        {ramanEvaluation.result.idIdPrimeRatio !== null
                          ? ` · I_D/I_D' = ${ramanEvaluation.result.idIdPrimeRatio.toFixed(2)}`
                          : ""}
                      </div>
                    </div>
                  </div>

                  <div className="spec-two-col">
                    {ramanEvaluation.svg && (
                      <div className="spec-svg-frame" data-testid="raman-lucchese-svg-box">
                        <img
                          alt="Lucchese-Cancado Non-Monotonic Carbon Raman Defect Activation Curve"
                          src={toSvgDataUri(ramanEvaluation.svg)}
                          style={{ display: "block", width: "100%", height: "auto" }}
                        />
                      </div>
                    )}

                    {/* Multi-Laser λ⁴ Scaling & Kohn-Anomaly Phonon Dispersion Table */}
                    <div className="spec-table-wrap">
                      <table className="spec-table" data-testid="raman-multilaser-table">
                        <thead>
                          <tr>
                            <th>Laser λ_L</th>
                            <th>C_A(λ) (nm)</th>
                            <th>Predicted I_D/I_G</th>
                            <th>ω_D (cm⁻¹)</th>
                            <th>ω_2D (cm⁻¹)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ramanEvaluation.multiLaser.map((row) => (
                            <tr
                              key={row.laserWavelengthNm}
                              data-selected={
                                Math.abs(row.laserWavelengthNm - ramanLaserNm) <= 0.4
                              }
                            >
                              <td>
                                <strong>{row.laserWavelengthNm} nm</strong> ({row.photonEnergyEv.toFixed(2)} eV)
                              </td>
                              <td>{row.cancadoCoefficientNm.toFixed(2)}</td>
                              <td>{row.predictedIdIgRatio.toFixed(3)}</td>
                              <td>{row.expectedBandCentersCm1.dBandCm1.toFixed(1)}</td>
                              <td>{row.expectedBandCentersCm1.twoDBandCm1.toFixed(1)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default SolidStateCharacterizationPanel;
