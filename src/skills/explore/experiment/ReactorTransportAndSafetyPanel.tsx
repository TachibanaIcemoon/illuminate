import React, { useCallback, useMemo, useState } from "react";
import {
  compareFlowReactorsForConversion,
  integrateLevenspiel,
  sizeContinuousFlowReactor,
  type CompareFlowReactorsResult,
  type FlowReactorType,
  type FlowTimeUnit,
  type LevenspielIntegrationResult,
} from "../../../shared/scientific-engines/kinetics/continuousFlowReactorSizing";
import {
  analyzeFlowRtd,
  evaluateInverseGaussianRtdE,
  evaluateTanksInSeriesE,
  type DispersionBoundaryCondition,
  type FlowRtdAnalysisResult,
  type FlowRtdRegime,
  type TracerDataPoint,
  type TracerExperimentMode,
} from "../../../shared/scientific-engines/kinetics/flowRtdDispersionPeclet";
import {
  computeEffectiveDiffusivity,
  computeEffectivenessFactor,
  computeExternalFilmCoefficients,
  computeThieleAndEffectiveness,
  evaluateCatalystTransportCriteria,
  type PelletGeometry,
} from "../../../shared/scientific-engines/kinetics/transportWeiszPraterMears";
import {
  analyzeGasLiquidMassTransferRegime,
  BUILT_IN_AQUEOUS_GASES,
  type BuiltInGasSpecies,
  type ControllingRegime,
  type FilmTheoryModel,
} from "../../../shared/scientific-engines/kinetics/gasLiquidMassTransferHatta";
import {
  computeThermalInertiaPhiFactor,
  evaluateReactionRunawaySafety,
  type ReactionRunawaySafetyResult,
  type StoesselHazardClass,
} from "../../../shared/scientific-engines/kinetics/calorimetryRunawaySafety";
import {
  compareBatchVsMicroflowPhotoreactor,
  computeSpatialIntensityProfile,
  planPhotoreactorScaleUp,
  STANDARD_MICROFLOW_TUBING_IDS_MM,
  type IlluminationGeometry,
  type SpatialIrradiancePoint,
} from "../../../shared/scientific-engines/bio-manuscript/photoreactorBeerLambertFlux";
import {
  planElectrosynthesisFaraday,
  scaleElectrosynthesisPlan,
  SUPPORTING_ELECTROLYTE_CATALOG,
  type SupportingElectrolyteId,
} from "../../../shared/scientific-engines/bio-manuscript/electrosynthesisFaradayScale";

export type ReactorTransportSubTab =
  | "flow-sizing"
  | "rtd-peclet"
  | "transport-hatta"
  | "calorimetry-stoessel"
  | "photo-electro-scaleup";

export interface ReactorTransportAndSafetyPanelProps {
  /** Optional initial sub-tab for direct navigation or SSR inspection. */
  readonly initialTab?: ReactorTransportSubTab;
  /** Optional initial collapsed state of the Liquid Glass workbench card. */
  readonly defaultCollapsed?: boolean;
  /** Optional initial reaction or campaign context title from `/experiment`. */
  readonly initialReactionTitle?: string;
}

const SUB_TAB_DEFINITIONS: ReadonlyArray<{
  readonly id: ReactorTransportSubTab;
  readonly indexLabel: string;
  readonly title: string;
  readonly badge: string;
}> = [
  {
    id: "flow-sizing",
    indexLabel: "1",
    title: "Continuous-Flow Sizing & STY",
    badge: "CSTR / PFR / WHSV",
  },
  {
    id: "rtd-peclet",
    indexLabel: "2",
    title: "Flow RTD Peclet & Maldistribution",
    badge: "Pe / Dead-Zone / Bypass",
  },
  {
    id: "transport-hatta",
    indexLabel: "3",
    title: "Pellet Transport & Gas-Liquid Hatta",
    badge: "Thiele / C_WP / Mears / Ha",
  },
  {
    id: "calorimetry-stoessel",
    indexLabel: "4",
    title: "Calorimetry & Stoessel Runaway",
    badge: "ΔT_ad / MTSR / TD24 / Class 1–5",
  },
  {
    id: "photo-electro-scaleup",
    indexLabel: "5",
    title: "Microflow Photo & Faraday Electro",
    badge: "Beer-Lambert / Faraday j=const",
  },
];

// ============================================================================
// Shared Formatting, Parsing & XML-Safe SVG Data-URI Utilities
// ============================================================================

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function encodeSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

function formatNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (!Number.isFinite(val)) return val > 0 ? "∞" : "-∞";
  const abs = Math.abs(val);
  if (abs > 0 && (abs < 1e-3 || abs >= 1e5)) {
    return val.toExponential(digits);
  }
  return val.toFixed(digits);
}

export function parseTracerCsvText(raw: string): TracerDataPoint[] {
  const lines = raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter(Boolean);
  const byTime = new Map<number, number>();
  lines.forEach((line, idx) => {
    if (idx === 0 && /[a-zA-Z\u4e00-\u9fa5]/.test(line) && !/^[-+\d.]/.test(line)) {
      return;
    }
    const parts = line.split(/[,\t\s]+/).filter(Boolean);
    if (parts.length < 2) return;
    const t = Number(parts[0]);
    const c = Number(parts[1]);
    if (Number.isFinite(t) && t >= 0 && Number.isFinite(c)) {
      byTime.set(t, c);
    }
  });
  return Array.from(byTime.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([t, concentration]) => ({ t, concentration }));
}

// ============================================================================
// Pure Deterministic SVG Builders (Rendered strictly via <img src="data:image/svg+xml..." />)
// ============================================================================

export function buildLevenspielComparisonSvg(
  levenspiel: LevenspielIntegrationResult,
  comparison: CompareFlowReactorsResult,
): string {
  const width = 520;
  const height = 240;
  const padL = 56;
  const padR = 20;
  const padT = 30;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const pts = levenspiel.profile;
  const xMax = Math.max(0.1, levenspiel.targetConversion * 1.05);
  const maxOrd = Math.max(
    ...pts.map((p) => p.levenspielValue),
    1e-9,
  );
  const yMax = maxOrd * 1.15;

  const toX = (x: number) => padL + (Math.min(xMax, Math.max(0, x)) / xMax) * plotW;
  const toY = (y: number) => padT + plotH - (Math.min(yMax, Math.max(0, y)) / yMax) * plotH;

  const curvePath = pts
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${toX(pt.conversion).toFixed(2)} ${toY(pt.levenspielValue).toFixed(2)}`)
    .join(" ");

  const endPt = pts[pts.length - 1]!;
  const startPt = pts[0]!;
  const pfrAreaPath = `${curvePath} L ${toX(endPt.conversion).toFixed(2)} ${toY(0).toFixed(2)} L ${toX(startPt.conversion).toFixed(2)} ${toY(0).toFixed(2)} Z`;

  const cstrRectX = toX(startPt.conversion);
  const cstrRectW = Math.max(1, toX(endPt.conversion) - cstrRectX);
  const cstrRectY = toY(endPt.levenspielValue);
  const cstrRectH = Math.max(1, toY(0) - cstrRectY);

  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * levenspiel.targetConversion);
  const yTicks = [0, 0.5, 1].map((f) => f * yMax);

  const titleText = escapeXml(
    `Levenspiel Plot F_A0/(-r_A) vs X · V_PFR = ${formatNum(comparison.pfr.reactorVolumeL, 3)} L vs V_CSTR = ${formatNum(comparison.singleCstr.reactorVolumeL, 3)} L`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
    `<text x="${padL}" y="19" font-size="11.5" font-weight="600" fill="#0f172a" font-family="system-ui,-apple-system,sans-serif">${titleText}</text>`,
    ...yTicks.map((yt) => {
      const py = toY(yt).toFixed(2);
      return `<g><line x1="${padL}" y1="${py}" x2="${padL + plotW}" y2="${py}" stroke="#e2e8f0" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${(Number(py) + 3.5).toFixed(2)}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="monospace">${escapeXml(formatNum(yt, 2))}</text></g>`;
    }),
    ...xTicks.map((xt) => {
      const px = toX(xt).toFixed(2);
      return `<g><line x1="${px}" y1="${padT}" x2="${px}" y2="${padT + plotH}" stroke="#eef2ff"/><text x="${px}" y="${padT + plotH + 14}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="monospace">${xt.toFixed(2)}</text></g>`;
    }),
    `<rect x="${cstrRectX.toFixed(2)}" y="${cstrRectY.toFixed(2)}" width="${cstrRectW.toFixed(2)}" height="${cstrRectH.toFixed(2)}" fill="rgba(245,158,11,0.13)" stroke="#f59e0b" stroke-dasharray="4 3" stroke-width="1.3"/>`,
    `<path d="${pfrAreaPath}" fill="rgba(37,99,235,0.18)"/>`,
    `<path d="${curvePath}" fill="none" stroke="#2563eb" stroke-width="2.4"/>`,
    `<circle cx="${toX(endPt.conversion).toFixed(2)}" cy="${toY(endPt.levenspielValue).toFixed(2)}" r="4" fill="#1d4ed8" stroke="#ffffff" stroke-width="1.2"/>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1"/>`,
    `<text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif">Fractional Conversion X (Blue Shaded = PFR, Amber Box = 1-CSTR)</text>`,
    `<text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif" transform="rotate(-90 14 ${padT + plotH / 2})">F_A0 / (-r_A) [L]</text>`,
    `</svg>`,
  ].join("");
}

export function buildRtdDimensionlessSvg(rtd: FlowRtdAnalysisResult): string {
  const width = 520;
  const height = 240;
  const padL = 52;
  const padR = 22;
  const padT = 30;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxTheta = Math.max(2.2, ...rtd.points.map((p) => p.theta));
  const xMax = Math.min(4.5, maxTheta * 1.04);

  const nModel =
    Number.isFinite(rtd.equivalentTanksN) && rtd.equivalentTanksN > 0.25 && rtd.equivalentTanksN <= 120
      ? rtd.equivalentTanksN
      : null;
  const peModel =
    Number.isFinite(rtd.pecletNumber) && rtd.pecletNumber > 0.2 && rtd.pecletNumber <= 300
      ? rtd.pecletNumber
      : null;

  const sampleCount = 60;
  const tisPts: Array<{ theta: number; eTheta: number }> = [];
  const dispPts: Array<{ theta: number; eTheta: number }> = [];
  for (let i = 1; i <= sampleCount; i += 1) {
    const theta = (i / sampleCount) * xMax;
    const tVal = theta * rtd.tMean;
    if (nModel !== null) {
      const val = rtd.tMean * evaluateTanksInSeriesE(tVal, rtd.tMean, nModel);
      if (Number.isFinite(val)) tisPts.push({ theta, eTheta: val });
    }
    if (peModel !== null) {
      const val = rtd.tMean * evaluateInverseGaussianRtdE(tVal, rtd.tMean, peModel);
      if (Number.isFinite(val)) dispPts.push({ theta, eTheta: val });
    }
  }

  const maxETheta = Math.max(
    1.0,
    ...rtd.points.map((p) => p.eTheta),
    ...tisPts.map((p) => p.eTheta),
    ...dispPts.map((p) => p.eTheta),
  );
  const yMax = maxETheta * 1.14;

  const toX = (th: number) => padL + (Math.min(xMax, Math.max(0, th)) / xMax) * plotW;
  const toY = (eTh: number) => padT + plotH - (Math.min(yMax, Math.max(0, eTh)) / yMax) * plotH;

  const expPath = rtd.points
    .filter((p) => p.theta <= xMax * 1.02)
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toX(p.theta).toFixed(2)} ${toY(p.eTheta).toFixed(2)}`)
    .join(" ");

  const tisPath = tisPts
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toX(p.theta).toFixed(2)} ${toY(p.eTheta).toFixed(2)}`)
    .join(" ");

  const dispPath = dispPts
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toX(p.theta).toFixed(2)} ${toY(p.eTheta).toFixed(2)}`)
    .join(" ");

  const meanX = toX(1.0).toFixed(2);
  const header = escapeXml(
    `Dimensionless RTD E(θ) · tMean = ${formatNum(rtd.tMean, 2)}, Pe = ${formatNum(rtd.pecletNumber, 1)}, N_eq = ${formatNum(rtd.equivalentTanksN, 2)}`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
    `<text x="${padL}" y="19" font-size="11.5" font-weight="600" fill="#0f172a" font-family="system-ui,sans-serif">${header}</text>`,
    ...[0, 0.5, 1].map((f) => {
      const yt = f * yMax;
      const py = toY(yt).toFixed(2);
      return `<g><line x1="${padL}" y1="${py}" x2="${padL + plotW}" y2="${py}" stroke="#e2e8f0" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${(Number(py) + 3.5).toFixed(2)}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="monospace">${yt.toFixed(2)}</text></g>`;
    }),
    ...[0, 0.5, 1.0, 1.5, 2.0, 3.0].filter((th) => th <= xMax).map((th) => {
      const px = toX(th).toFixed(2);
      return `<g><line x1="${px}" y1="${padT}" x2="${px}" y2="${padT + plotH}" stroke="#eef2ff"/><text x="${px}" y="${padT + plotH + 14}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="monospace">${th.toFixed(1)}</text></g>`;
    }),
    `<line x1="${meanX}" y1="${padT}" x2="${meanX}" y2="${padT + plotH}" stroke="#93c5fd" stroke-dasharray="4 3" stroke-width="1.3"/>`,
    tisPath ? `<path d="${tisPath}" fill="none" stroke="#0ea5e9" stroke-dasharray="5 3" stroke-width="1.6"/>` : "",
    dispPath ? `<path d="${dispPath}" fill="none" stroke="#10b981" stroke-dasharray="2 2" stroke-width="1.6"/>` : "",
    `<path d="${expPath}" fill="none" stroke="#1d4ed8" stroke-width="2.4"/>`,
    ...rtd.points
      .filter((p) => p.theta <= xMax)
      .map(
        (p) =>
          `<circle cx="${toX(p.theta).toFixed(2)}" cy="${toY(p.eTheta).toFixed(2)}" r="3.1" fill="#2563eb" stroke="#ffffff" stroke-width="1"/>`,
      ),
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1"/>`,
    `<text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif">θ = t / t_mean (Solid Blue = Measured, Dashed Cyan = N-CSTR, Dotted Green = Axial Pe)</text>`,
    `<text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif" transform="rotate(-90 14 ${padT + plotH / 2})">E(θ)</text>`,
    `</svg>`,
  ].join("");
}

export function buildThieleEffectivenessSvg(
  phiOperating: number,
  etaOperating: number,
  geometry: PelletGeometry,
): string {
  const width = 520;
  const height = 228;
  const padL = 52;
  const padR = 20;
  const padT = 28;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  // Log10 phi axis from 0.05 (-1.3) to 50 (+1.7)
  const logMin = -1.3;
  const logMax = 1.7;
  const toX = (phi: number) => {
    const clampedLog = Math.min(logMax, Math.max(logMin, Math.log10(Math.max(1e-3, phi))));
    return padL + ((clampedLog - logMin) / (logMax - logMin)) * plotW;
  };
  const toY = (eta: number) => padT + plotH - Math.min(1, Math.max(0, eta)) * plotH;

  const buildCurve = (geom: PelletGeometry): string => {
    const steps = 60;
    const parts: string[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const lg = logMin + (i / steps) * (logMax - logMin);
      const phi = Math.pow(10, lg);
      const eta = computeEffectivenessFactor(phi, geom);
      parts.push(`${i === 0 ? "M" : "L"} ${toX(phi).toFixed(2)} ${toY(eta).toFixed(2)}`);
    }
    return parts.join(" ");
  };

  const opX = toX(Math.max(0.05, phiOperating)).toFixed(2);
  const opY = toY(etaOperating).toFixed(2);
  const header = escapeXml(
    `Catalyst Effectiveness η(φ) · Operating (${geometry}): φ = ${formatNum(phiOperating, 3)}, η = ${(etaOperating * 100).toFixed(1)}%`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
    `<text x="${padL}" y="19" font-size="11.5" font-weight="600" fill="#0f172a" font-family="system-ui,sans-serif">${header}</text>`,
    ...[0, 0.25, 0.5, 0.75, 1.0].map((etaTick) => {
      const py = toY(etaTick).toFixed(2);
      return `<g><line x1="${padL}" y1="${py}" x2="${padL + plotW}" y2="${py}" stroke="#e2e8f0" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${(Number(py) + 3.5).toFixed(2)}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="monospace">${etaTick.toFixed(2)}</text></g>`;
    }),
    ...[0.1, 0.3, 1, 3, 10, 30].map((phiTick) => {
      const px = toX(phiTick).toFixed(2);
      return `<g><line x1="${px}" y1="${padT}" x2="${px}" y2="${padT + plotH}" stroke="#eef2ff"/><text x="${px}" y="${padT + plotH + 14}" text-anchor="middle" font-size="9.5" fill="#64748b" font-family="monospace">${phiTick}</text></g>`;
    }),
    `<path d="${buildCurve("slab")}" fill="none" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1.6"/>`,
    `<path d="${buildCurve("cylinder")}" fill="none" stroke="#0ea5e9" stroke-dasharray="2 2" stroke-width="1.7"/>`,
    `<path d="${buildCurve("sphere")}" fill="none" stroke="#2563eb" stroke-width="2.3"/>`,
    `<circle cx="${opX}" cy="${opY}" r="5" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1"/>`,
    `<text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif">Thiele Modulus φ (Log Scale · Solid Blue = Sphere, Cyan = Cylinder, Slate = Slab)</text>`,
    `<text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif" transform="rotate(-90 14 ${padT + plotH / 2})">η</text>`,
    `</svg>`,
  ].join("");
}

export function buildStoesselCriticalitySvg(safety: ReactionRunawaySafetyResult): string {
  const width = 520;
  const height = 210;
  const padL = 94;
  const padR = 36;
  const padT = 34;
  const plotW = width - padL - padR;

  const c = safety.criticality;
  const rows: Array<{ label: string; tempC: number; color: string }> = [
    { label: "T_p (Process)", tempC: c.processTemperatureC, color: "#2563eb" },
    { label: "MTSR (Synthesis)", tempC: c.mtsrC, color: c.triggersSecondaryDecomposition ? "#dc2626" : "#f59e0b" },
    { label: "MTT (Tech / Boil)", tempC: c.mttC, color: "#0284c7" },
    { label: "T_D24 (TMR=24h)", tempC: c.td24C, color: "#059669" },
  ];
  if (safety.td8C !== undefined) {
    rows.push({ label: "T_D8 (TMR=8h)", tempC: safety.td8C, color: "#7c3aed" });
  }

  const temps = rows.map((r) => r.tempC);
  const tMin = Math.min(0, ...temps) - 10;
  const tMax = Math.max(...temps, tMin + 40) + 25;
  const toX = (tc: number) => padL + ((tc - tMin) / (tMax - tMin)) * plotW;

  const header = escapeXml(
    `Stoessel Criticality Class ${safety.hazardClass} (${c.temperatureHierarchy})`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
    `<text x="16" y="21" font-size="11.5" font-weight="600" fill="#0f172a" font-family="system-ui,sans-serif">${header}</text>`,
    ...rows.map((row, idx) => {
      const y = padT + idx * 31;
      const barEnd = Math.max(padL + 4, toX(row.tempC));
      const zeroX = toX(Math.max(tMin, 0));
      const barX = Math.min(zeroX, barEnd);
      const barW = Math.max(4, Math.abs(barEnd - zeroX));
      return [
        `<text x="${padL - 8}" y="${y + 13}" text-anchor="end" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif">${escapeXml(row.label)}</text>`,
        `<rect x="${padL}" y="${y + 2}" width="${plotW}" height="15" rx="6" fill="#eef2ff"/>`,
        `<rect x="${barX.toFixed(2)}" y="${y + 2}" width="${barW.toFixed(2)}" height="15" rx="6" fill="${row.color}"/>`,
        `<text x="${Math.min(width - 6, barEnd + 6).toFixed(2)}" y="${y + 13}" font-size="10" font-weight="600" fill="#0f172a" font-family="monospace">${row.tempC.toFixed(1)} °C</text>`,
      ].join("");
    }),
    `</svg>`,
  ].join("");
}

export function buildBeerLambertProfileSvg(
  batchProfile: readonly SpatialIrradiancePoint[],
  microflowProfile: readonly SpatialIrradiancePoint[],
  batchL99Mm: number,
): string {
  const width = 520;
  const height = 228;
  const padL = 52;
  const padR = 20;
  const padT = 28;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxDepthMm = Math.max(
    1,
    ...batchProfile.map((p) => p.depthMm),
    ...microflowProfile.map((p) => p.depthMm),
  );

  const toX = (mm: number) => padL + (Math.min(maxDepthMm, Math.max(0, mm)) / maxDepthMm) * plotW;
  const toY = (rel: number) => padT + plotH - Math.min(1, Math.max(0, rel)) * plotH;

  const batchPath = batchProfile
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toX(p.depthMm).toFixed(2)} ${toY(p.relativeIrradiance).toFixed(2)}`)
    .join(" ");
  const microPath = microflowProfile
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${toX(p.depthMm).toFixed(2)} ${toY(p.relativeIrradiance).toFixed(2)}`)
    .join(" ");

  const l99Clamped = Math.min(maxDepthMm, Math.max(0, batchL99Mm));
  const l99X = toX(l99Clamped).toFixed(2);
  const darkW = Math.max(0, padL + plotW - Number(l99X)).toFixed(2);

  const header = escapeXml(
    `Beer-Lambert Optical Attenuation I(x)/I_0 · l_99 = ${formatNum(batchL99Mm, 2)} mm`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="#dbeafe" stroke-width="1"/>`,
    `<text x="${padL}" y="19" font-size="11.5" font-weight="600" fill="#0f172a" font-family="system-ui,sans-serif">${header}</text>`,
    Number(darkW) > 2
      ? `<rect x="${l99X}" y="${padT}" width="${darkW}" height="${plotH}" fill="rgba(15,23,42,0.08)"/>`
      : "",
    ...[0, 0.25, 0.5, 0.75, 1.0].map((yt) => {
      const py = toY(yt).toFixed(2);
      return `<g><line x1="${padL}" y1="${py}" x2="${padL + plotW}" y2="${py}" stroke="#e2e8f0" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${(Number(py) + 3.5).toFixed(2)}" text-anchor="end" font-size="9.5" fill="#64748b" font-family="monospace">${(yt * 100).toFixed(0)}%</text></g>`;
    }),
    `<line x1="${l99X}" y1="${padT}" x2="${l99X}" y2="${padT + plotH}" stroke="#dc2626" stroke-dasharray="4 3" stroke-width="1.3"/>`,
    `<path d="${batchPath}" fill="none" stroke="#2563eb" stroke-width="2.3"/>`,
    `<path d="${microPath}" fill="none" stroke="#059669" stroke-width="2.5"/>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="#cbd5e1" stroke-width="1"/>`,
    `<text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif">Optical Depth x (mm) · Blue = Batch Path, Emerald = Microflow ID, Shaded = Dark Zone (&gt; l_99)</text>`,
    `<text x="14" y="${padT + plotH / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui,sans-serif" transform="rotate(-90 14 ${padT + plotH / 2})">I(x) / I_0</text>`,
    `</svg>`,
  ].join("");
}

// ============================================================================
// Wet-Lab Realistic Presets for All 5 Sub-Tabs
// ============================================================================

interface FlowSizingPreset {
  readonly id: string;
  readonly label: string;
  readonly reactorType: FlowReactorType;
  readonly numTanks: string;
  readonly sizingMode: "design" | "rating";
  readonly targetConversion: string;
  readonly reactorVolumeL: string;
  readonly inletConcM: string;
  readonly flowRateLPerH: string;
  readonly rateConstant: string;
  readonly reactionOrder: string;
  readonly rateTimeUnit: FlowTimeUnit;
  readonly expansionFactor: string;
  readonly productMw: string;
  readonly selectivity: string;
  readonly catalystBulkDensityGPerL: string;
  readonly feedDensityGPerL: string;
  readonly enableGasStp: boolean;
  readonly gasTempK: string;
  readonly gasPressureBar: string;
}

const FLOW_SIZING_PRESETS: readonly FlowSizingPreset[] = [
  {
    id: "pfr-hmf-oxidation",
    label: "Packed-Bed PFR · HMF → DFF Oxidation (1st-Order Liquid)",
    reactorType: "PFR",
    numTanks: "1",
    sizingMode: "design",
    targetConversion: "0.92",
    reactorVolumeL: "0.045",
    inletConcM: "0.25",
    flowRateLPerH: "1.20",
    rateConstant: "0.018",
    reactionOrder: "1",
    rateTimeUnit: "s",
    expansionFactor: "0",
    productMw: "124.10",
    selectivity: "0.95",
    catalystBulkDensityGPerL: "850",
    feedDensityGPerL: "980",
    enableGasStp: false,
    gasTempK: "363.15",
    gasPressureBar: "5.0",
  },
  {
    id: "ncstr-esterification",
    label: "4-CSTR Cascade · 2nd-Order Continuous Esterification",
    reactorType: "N_CSTR",
    numTanks: "4",
    sizingMode: "design",
    targetConversion: "0.88",
    reactorVolumeL: "1.80",
    inletConcM: "1.50",
    flowRateLPerH: "2.40",
    rateConstant: "0.045",
    reactionOrder: "2",
    rateTimeUnit: "min",
    expansionFactor: "0",
    productMw: "130.18",
    selectivity: "0.98",
    catalystBulkDensityGPerL: "120",
    feedDensityGPerL: "920",
    enableGasStp: false,
    gasTempK: "353.15",
    gasPressureBar: "1.0",
  },
  {
    id: "gas-pfr-dimerization",
    label: "Gas-Phase Tubular PFR · Ethylene Dimerization (ε = -0.5, STP GHSV)",
    reactorType: "PFR",
    numTanks: "1",
    sizingMode: "design",
    targetConversion: "0.85",
    reactorVolumeL: "0.25",
    inletConcM: "0.080",
    flowRateLPerH: "18.0",
    rateConstant: "0.32",
    reactionOrder: "2",
    rateTimeUnit: "s",
    expansionFactor: "-0.5",
    productMw: "56.11",
    selectivity: "0.91",
    catalystBulkDensityGPerL: "720",
    feedDensityGPerL: "4.2",
    enableGasStp: true,
    gasTempK: "473.15",
    gasPressureBar: "5.0",
  },
];

interface RtdPreset {
  readonly id: string;
  readonly label: string;
  readonly mode: TracerExperimentMode;
  readonly boundaryCondition: DispersionBoundaryCondition;
  readonly reactorVolumeMl: string;
  readonly flowRateMlPerMin: string;
  readonly baselineConc: string;
  readonly injectedTracerMg: string;
  readonly csvText: string;
}

const RTD_PRESETS: readonly RtdPreset[] = [
  {
    id: "plug-flow-microreactor",
    label: "Packed Microreactor Pulse Tracer (Healthy Plug Flow · Pe ≈ 52)",
    mode: "pulse",
    boundaryCondition: "closed-closed",
    reactorVolumeMl: "20.0",
    flowRateMlPerMin: "2.0",
    baselineConc: "0",
    injectedTracerMg: "5.0",
    csvText: [
      "5.0, 0.00",
      "7.0, 0.03",
      "8.0, 0.21",
      "9.0, 0.72",
      "10.0, 1.15",
      "11.0, 0.78",
      "12.0, 0.28",
      "13.5, 0.04",
      "15.5, 0.00",
    ].join("\n"),
  },
  {
    id: "maldistributed-bypass-deadzone",
    label: "Channeled Fixed-Bed Maldistribution (Early Bypass + Dead Volume)",
    mode: "pulse",
    boundaryCondition: "closed-closed",
    reactorVolumeMl: "30.0",
    flowRateMlPerMin: "3.0",
    baselineConc: "0",
    injectedTracerMg: "6.0",
    csvText: [
      "0.4, 0.02",
      "1.2, 0.85",
      "2.2, 0.14",
      "3.5, 0.10",
      "5.5, 0.52",
      "7.2, 0.96",
      "9.0, 0.54",
      "11.5, 0.16",
      "14.5, 0.03",
      "18.0, 0.00",
    ].join("\n"),
  },
  {
    id: "step-3cstr-cascade",
    label: "3-CSTR Cascade Positive Step Response (0 → C₀ Step Mode)",
    mode: "step",
    boundaryCondition: "open-open",
    reactorVolumeMl: "60.0",
    flowRateMlPerMin: "5.0",
    baselineConc: "0",
    injectedTracerMg: "",
    csvText: [
      "0.0, 0.000",
      "2.0, 0.014",
      "4.0, 0.080",
      "6.0, 0.191",
      "8.0, 0.323",
      "10.0, 0.456",
      "12.0, 0.577",
      "16.0, 0.762",
      "20.0, 0.875",
      "26.0, 0.955",
      "34.0, 0.990",
      "42.0, 1.000",
    ].join("\n"),
  },
];

interface TransportHattaPreset {
  readonly id: string;
  readonly label: string;
  readonly geometry: PelletGeometry;
  readonly pelletRadiusMm: string;
  readonly observedRateMolPerKgS: string;
  readonly intrinsicKPerPelletS: string;
  readonly pelletDensityKgPerM3: string;
  readonly bedPorosity: string;
  readonly bulkDiffusivityM2PerS: string;
  readonly pelletPorosity: string;
  readonly tortuosity: string;
  readonly kcMPerS: string;
  readonly hWPerM2K: string;
  readonly bulkConcMolPerM3: string;
  readonly reactionOrder: string;
  readonly bulkTempK: string;
  readonly deltaHRxnKJPerMol: string;
  readonly activationEnergyKJPerMol: string;
  readonly lambdaEWPerMK: string;
  // Gas-liquid Hatta fields
  readonly gas: BuiltInGasSpecies;
  readonly gasTempC: string;
  readonly partialPressureBar: string;
  readonly kLMPerS: string;
  readonly interfacialAreaPerM: string;
  readonly liquidHoldup: string;
  readonly hattaKineticMode: "k1" | "k2";
  readonly k1PerS: string;
  readonly k2LPerMolS: string;
  readonly bulkConcBMolPerL: string;
  readonly filmModel: FilmTheoryModel;
}

const TRANSPORT_HATTA_PRESETS: readonly TransportHattaPreset[] = [
  {
    id: "intrinsic-kinetic-clean",
    label: "Intrinsic Kinetic Regime · 80 μm Crushed Slurry Catalyst + Sparged O₂",
    geometry: "sphere",
    pelletRadiusMm: "0.04",
    observedRateMolPerKgS: "0.012",
    intrinsicKPerPelletS: "0.06",
    pelletDensityKgPerM3: "1450",
    bedPorosity: "0.40",
    bulkDiffusivityM2PerS: "2.4e-9",
    pelletPorosity: "0.52",
    tortuosity: "2.8",
    kcMPerS: "1.8e-3",
    hWPerM2K: "420",
    bulkConcMolPerM3: "250",
    reactionOrder: "1",
    bulkTempK: "353.15",
    deltaHRxnKJPerMol: "-95",
    activationEnergyKJPerMol: "78",
    lambdaEWPerMK: "0.45",
    gas: "O2",
    gasTempC: "60",
    partialPressureBar: "5.0",
    kLMPerS: "3.5e-4",
    interfacialAreaPerM: "480",
    liquidHoldup: "0.85",
    hattaKineticMode: "k1",
    k1PerS: "0.008",
    k2LPerMolS: "12",
    bulkConcBMolPerL: "0.25",
    filmModel: "two_film",
  },
  {
    id: "pore-thermal-falsified",
    label: "Diffusion & Heat Falsified · 3.6 mm Extrudate Exothermic Hydrogenation",
    geometry: "cylinder",
    pelletRadiusMm: "1.80",
    observedRateMolPerKgS: "0.16",
    intrinsicKPerPelletS: "4.5",
    pelletDensityKgPerM3: "1650",
    bedPorosity: "0.38",
    bulkDiffusivityM2PerS: "4.2e-9",
    pelletPorosity: "0.40",
    tortuosity: "4.2",
    kcMPerS: "2.2e-4",
    hWPerM2K: "65",
    bulkConcMolPerM3: "18",
    reactionOrder: "1",
    bulkTempK: "393.15",
    deltaHRxnKJPerMol: "-195",
    activationEnergyKJPerMol: "96",
    lambdaEWPerMK: "0.24",
    gas: "H2",
    gasTempC: "80",
    partialPressureBar: "10.0",
    kLMPerS: "2.0e-4",
    interfacialAreaPerM: "180",
    liquidHoldup: "0.88",
    hattaKineticMode: "k1",
    k1PerS: "0.65",
    k2LPerMolS: "85",
    bulkConcBMolPerL: "0.50",
    filmModel: "two_film",
  },
  {
    id: "fast-hatta-co2-amine",
    label: "Fast Film-Reaction Starvation · Reactive CO₂ Absorption (Ha > 8)",
    geometry: "sphere",
    pelletRadiusMm: "0.25",
    observedRateMolPerKgS: "0.025",
    intrinsicKPerPelletS: "0.35",
    pelletDensityKgPerM3: "1300",
    bedPorosity: "0.42",
    bulkDiffusivityM2PerS: "1.9e-9",
    pelletPorosity: "0.48",
    tortuosity: "3.1",
    kcMPerS: "9.5e-4",
    hWPerM2K: "310",
    bulkConcMolPerM3: "40",
    reactionOrder: "1",
    bulkTempK: "313.15",
    deltaHRxnKJPerMol: "-82",
    activationEnergyKJPerMol: "62",
    lambdaEWPerMK: "0.42",
    gas: "CO2",
    gasTempC: "35",
    partialPressureBar: "1.5",
    kLMPerS: "1.4e-4",
    interfacialAreaPerM: "320",
    liquidHoldup: "0.90",
    hattaKineticMode: "k2",
    k1PerS: "0.05",
    k2LPerMolS: "6200",
    bulkConcBMolPerL: "1.50",
    filmModel: "danckwerts",
  },
];

interface CalorimetryPreset {
  readonly id: string;
  readonly label: string;
  readonly processTempC: string;
  readonly mttC: string;
  readonly reactionEnthalpyKJPerMol: string;
  readonly concentrationMolPerL: string;
  readonly densityKgPerL: string;
  readonly cpJPerKgK: string;
  readonly accumulationFraction: string;
  readonly phiFactor: string;
  readonly decompEaKJPerMol: string;
  readonly refPowerWPerKg: string;
  readonly refTempC: string;
}

const CALORIMETRY_PRESETS: readonly CalorimetryPreset[] = [
  {
    id: "class1-semibatch-amidation",
    label: "Stoessel Class 1 · Controlled Semi-Batch Amidation (Low Risk)",
    processTempC: "40",
    mttC: "110",
    reactionEnthalpyKJPerMol: "-85",
    concentrationMolPerL: "1.05",
    densityKgPerL: "0.94",
    cpJPerKgK: "1920",
    accumulationFraction: "0.18",
    phiFactor: "1.05",
    decompEaKJPerMol: "142",
    refPowerWPerKg: "3.2",
    refTempC: "215",
  },
  {
    id: "class4-grignard-thf",
    label: "Stoessel Class 4 · THF Reflux-Protected Grignard Initiation",
    processTempC: "35",
    mttC: "66",
    reactionEnthalpyKJPerMol: "-215",
    concentrationMolPerL: "1.65",
    densityKgPerL: "0.92",
    cpJPerKgK: "1840",
    accumulationFraction: "0.52",
    phiFactor: "1.04",
    decompEaKJPerMol: "128",
    refPowerWPerKg: "4.5",
    refTempC: "155",
  },
  {
    id: "class5-aromatic-nitration",
    label: "Stoessel Class 5 · High-Accumulation Aromatic Nitration (Critical Runaway)",
    processTempC: "65",
    mttC: "145",
    reactionEnthalpyKJPerMol: "-165",
    concentrationMolPerL: "2.40",
    densityKgPerL: "1.28",
    cpJPerKgK: "1680",
    accumulationFraction: "0.85",
    phiFactor: "1.02",
    decompEaKJPerMol: "120",
    refPowerWPerKg: "14.0",
    refTempC: "155",
  },
];

interface PhotoElectroPreset {
  readonly id: string;
  readonly label: string;
  // Photoreactor fields
  readonly wavelengthNm: string;
  readonly epsilonMolarCm: string;
  readonly chromophoreConcMm: string;
  readonly substrateConcM: string;
  readonly campaignVolumeMl: string;
  readonly targetPhotonEq: string;
  readonly batchDiameterCm: string;
  readonly batchPowerW: string;
  readonly microflowIdMm: string;
  readonly microflowCoilMl: string;
  readonly microflowPowerW: string;
  readonly microflowGeometry: IlluminationGeometry;
  readonly competitorEpsilon: string;
  readonly competitorConcM: string;
  readonly photoProductMw: string;
  // Electrosynthesis fields
  readonly electroSubMmol: string;
  readonly electronsZ: string;
  readonly chargeEqFPerMol: string;
  readonly currentMa: string;
  readonly electrodeAreaCm2: string;
  readonly electroVolMl: string;
  readonly electrolyteId: SupportingElectrolyteId;
  readonly electrolyteConcM: string;
  readonly cellVoltageV: string;
  readonly isolatedYieldPct: string;
  readonly electroProductMw: string;
  readonly targetScaleMmol: string;
  readonly scaleStrategy:
    | "proportional_area_numbering_up"
    | "fixed_target_electrode_area"
    | "duration_constrained_electrode_sizing";
  readonly fixedScaleAreaCm2: string;
  readonly maxScaleDurationMin: string;
}

const PHOTO_ELECTRO_PRESETS: readonly PhotoElectroPreset[] = [
  {
    id: "ir-ni-shono",
    label: "Ir/Ni Metallaphotoredox (455 nm) + Shono Anodic Oxidation (Et4NOTs)",
    wavelengthNm: "455",
    epsilonMolarCm: "6300",
    chromophoreConcMm: "2.0",
    substrateConcM: "0.10",
    campaignVolumeMl: "250",
    targetPhotonEq: "2.5",
    batchDiameterCm: "5.0",
    batchPowerW: "18",
    microflowIdMm: "1.6",
    microflowCoilMl: "10",
    microflowPowerW: "24",
    microflowGeometry: "radial-symmetric",
    competitorEpsilon: "0",
    competitorConcM: "0",
    photoProductMw: "212.25",
    electroSubMmol: "0.50",
    electronsZ: "2",
    chargeEqFPerMol: "2.2",
    currentMa: "12",
    electrodeAreaCm2: "2.0",
    electroVolMl: "5.0",
    electrolyteId: "Et4NOTs",
    electrolyteConcM: "0.10",
    cellVoltageV: "3.2",
    isolatedYieldPct: "84",
    electroProductMw: "182.22",
    targetScaleMmol: "25.0",
    scaleStrategy: "proportional_area_numbering_up",
    fixedScaleAreaCm2: "40",
    maxScaleDurationMin: "180",
  },
  {
    id: "ru-innerfilter-halide",
    label: "[Ru(bpy)3]²⁺ Inner-Filter Screening (450 nm) + Bu4NBr Redox Mediator",
    wavelengthNm: "450",
    epsilonMolarCm: "14200",
    chromophoreConcMm: "1.5",
    substrateConcM: "0.15",
    campaignVolumeMl: "400",
    targetPhotonEq: "3.0",
    batchDiameterCm: "6.0",
    batchPowerW: "20",
    microflowIdMm: "0.8",
    microflowCoilMl: "12",
    microflowPowerW: "32",
    microflowGeometry: "radial-symmetric",
    competitorEpsilon: "185",
    competitorConcM: "0.08",
    photoProductMw: "248.30",
    electroSubMmol: "1.00",
    electronsZ: "2",
    chargeEqFPerMol: "2.4",
    currentMa: "25",
    electrodeAreaCm2: "2.5",
    electroVolMl: "10.0",
    electrolyteId: "Bu4NBr",
    electrolyteConcM: "0.12",
    cellVoltageV: "2.9",
    isolatedYieldPct: "79",
    electroProductMw: "226.10",
    targetScaleMmol: "50.0",
    scaleStrategy: "duration_constrained_electrode_sizing",
    fixedScaleAreaCm2: "60",
    maxScaleDurationMin: "240",
  },
  {
    id: "uva-hat-liclo4-audit",
    label: "UV-A Benzophenone HAT (365 nm) + LiClO4 Cyclization (Perchlorate Audit)",
    wavelengthNm: "365",
    epsilonMolarCm: "180",
    chromophoreConcMm: "25.0",
    substrateConcM: "0.20",
    campaignVolumeMl: "150",
    targetPhotonEq: "1.8",
    batchDiameterCm: "4.2",
    batchPowerW: "15",
    microflowIdMm: "2.4",
    microflowCoilMl: "15",
    microflowPowerW: "25",
    microflowGeometry: "radial-symmetric",
    competitorEpsilon: "0",
    competitorConcM: "0",
    photoProductMw: "196.24",
    electroSubMmol: "0.80",
    electronsZ: "2",
    chargeEqFPerMol: "2.1",
    currentMa: "18",
    electrodeAreaCm2: "1.8",
    electroVolMl: "8.0",
    electrolyteId: "LiClO4",
    electrolyteConcM: "0.10",
    cellVoltageV: "3.6",
    isolatedYieldPct: "88",
    electroProductMw: "194.23",
    targetScaleMmol: "20.0",
    scaleStrategy: "fixed_target_electrode_area",
    fixedScaleAreaCm2: "24",
    maxScaleDurationMin: "180",
  },
];

// ============================================================================
// Status & Styling Helpers (macOS 26 Blue-and-White Liquid Glass)
// ============================================================================

const STOESSEL_CLASS_THEME: Readonly<
  Record<
    StoesselHazardClass,
    { readonly badgeBg: string; readonly badgeBorder: string; readonly badgeColor: string; readonly title: string }
  >
> = {
  1: {
    badgeBg: "rgba(16,185,129,0.13)",
    badgeBorder: "rgba(16,185,129,0.34)",
    badgeColor: "#047857",
    title: "Class 1 · Inherently Low Runaway Hazard",
  },
  2: {
    badgeBg: "rgba(14,165,233,0.14)",
    badgeBorder: "rgba(14,165,233,0.35)",
    badgeColor: "#0369a1",
    title: "Class 2 · Low Hazard (< 24 h Adiabatic Hold)",
  },
  3: {
    badgeBg: "rgba(245,158,11,0.15)",
    badgeBorder: "rgba(245,158,11,0.38)",
    badgeColor: "#b45309",
    title: "Class 3 · Technical Boil-Off Reached (MTSR < TD24)",
  },
  4: {
    badgeBg: "rgba(249,115,22,0.16)",
    badgeBorder: "rgba(249,115,22,0.40)",
    badgeColor: "#c2410c",
    title: "Class 4 · High — Evaporative Barrier Protected",
  },
  5: {
    badgeBg: "rgba(239,68,68,0.16)",
    badgeBorder: "rgba(239,68,68,0.42)",
    badgeColor: "#b91c1c",
    title: "Class 5 · CRITICAL Thermal Runaway Hazard",
  },
};

const RTD_REGIME_LABELS: Readonly<Record<FlowRtdRegime, string>> = {
  near_plug_flow: "Near-Ideal Plug Flow (Pe ≥ 50)",
  axial_dispersed_flow: "Axial Dispersed Tubular Flow",
  intermediate_mixed_flow: "Intermediate Backmixed Flow",
  near_ideal_cstr: "Near-Ideal Single CSTR Macromixing",
  maldistributed_bypass_or_dead_zone: "Maldistributed (Bypass / Dead-Zone Flagged)",
};

const CONTROLLING_REGIME_LABELS: Readonly<Record<ControllingRegime, string>> = {
  kinetic_controlled: "Intrinsic Kinetic Controlled (Ha < 0.3, Da_GL ≤ 0.1)",
  mixed_kinetic_mass_transfer: "Mixed Kinetic / Mass-Transfer Transition",
  mass_transfer_starved: "Slow Bulk Mass-Transfer Starved (k_L·a Ceiling)",
  fast_film_reaction: "Fast Liquid-Film Reaction (Ha ≥ 3, Bulk Depleted)",
  instantaneous_diffusion_controlled: "Instantaneous Diffusion-Plane Controlled",
};

const CARD_SHELL_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  padding: "16px 18px",
  background: "linear-gradient(180deg, rgba(255,255,255,0.94) 0%, rgba(244,248,255,0.90) 100%)",
  backdropFilter: "blur(20px) saturate(170%)",
  WebkitBackdropFilter: "blur(20px) saturate(170%)",
  boxShadow: "0 12px 32px -14px rgba(37,99,235,0.14), 0 2px 6px rgba(15,23,42,0.04)",
  display: "flex",
  flexDirection: "column",
  gap: 14,
  color: "#0f172a",
};

const SUB_PANEL_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  padding: "14px 15px",
  background: "rgba(255,255,255,0.82)",
  display: "flex",
  flexDirection: "column",
  gap: 12,
};

const KPI_TILE_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.15)",
  borderRadius: 11,
  padding: "10px 12px",
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const LABEL_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11.5,
  fontWeight: 540,
  color: "#334155",
};

const INPUT_STYLE: React.CSSProperties = {
  height: 32,
  padding: "0 9px",
  borderRadius: 8,
  border: "1px solid rgba(37,99,235,0.22)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
};

// ============================================================================
// Main Component: ReactorTransportAndSafetyPanel
// ============================================================================

export const ReactorTransportAndSafetyPanel: React.FC<ReactorTransportAndSafetyPanelProps> = ({
  initialTab = "flow-sizing",
  defaultCollapsed = false,
  initialReactionTitle,
}) => {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<ReactorTransportSubTab>(initialTab);

  // --------------------------------------------------------------------------
  // Sub-Tab 1 State: Continuous-Flow CSTR/PFR/Cascade Sizing
  // --------------------------------------------------------------------------
  const defaultFlow = FLOW_SIZING_PRESETS[0]!;
  const [flowPresetId, setFlowPresetId] = useState<string>(defaultFlow.id);
  const [reactorType, setReactorType] = useState<FlowReactorType>(defaultFlow.reactorType);
  const [numTanks, setNumTanks] = useState<string>(defaultFlow.numTanks);
  const [sizingMode, setSizingMode] = useState<"design" | "rating">(defaultFlow.sizingMode);
  const [targetConversion, setTargetConversion] = useState<string>(defaultFlow.targetConversion);
  const [fixedVolumeL, setFixedVolumeL] = useState<string>(defaultFlow.reactorVolumeL);
  const [inletConcM, setInletConcM] = useState<string>(defaultFlow.inletConcM);
  const [flowRateLPerH, setFlowRateLPerH] = useState<string>(defaultFlow.flowRateLPerH);
  const [rateConstant, setRateConstant] = useState<string>(defaultFlow.rateConstant);
  const [reactionOrder, setReactionOrder] = useState<string>(defaultFlow.reactionOrder);
  const [rateTimeUnit, setRateTimeUnit] = useState<FlowTimeUnit>(defaultFlow.rateTimeUnit);
  const [expansionFactor, setExpansionFactor] = useState<string>(defaultFlow.expansionFactor);
  const [productMw, setProductMw] = useState<string>(defaultFlow.productMw);
  const [selectivity, setSelectivity] = useState<string>(defaultFlow.selectivity);
  const [catBulkDensity, setCatBulkDensity] = useState<string>(defaultFlow.catalystBulkDensityGPerL);
  const [feedDensity, setFeedDensity] = useState<string>(defaultFlow.feedDensityGPerL);
  const [enableGasStp, setEnableGasStp] = useState<boolean>(defaultFlow.enableGasStp);
  const [gasTempK, setGasTempK] = useState<string>(defaultFlow.gasTempK);
  const [gasPressureBar, setGasPressureBar] = useState<string>(defaultFlow.gasPressureBar);

  const loadFlowPreset = useCallback((p: FlowSizingPreset) => {
    setFlowPresetId(p.id);
    setReactorType(p.reactorType);
    setNumTanks(p.numTanks);
    setSizingMode(p.sizingMode);
    setTargetConversion(p.targetConversion);
    setFixedVolumeL(p.reactorVolumeL);
    setInletConcM(p.inletConcM);
    setFlowRateLPerH(p.flowRateLPerH);
    setRateConstant(p.rateConstant);
    setReactionOrder(p.reactionOrder);
    setRateTimeUnit(p.rateTimeUnit);
    setExpansionFactor(p.expansionFactor);
    setProductMw(p.productMw);
    setSelectivity(p.selectivity);
    setCatBulkDensity(p.catalystBulkDensityGPerL);
    setFeedDensity(p.feedDensityGPerL);
    setEnableGasStp(p.enableGasStp);
    setGasTempK(p.gasTempK);
    setGasPressureBar(p.gasPressureBar);
  }, []);

  const flowEvaluation = useMemo(() => {
    try {
      const cA0 = Number(inletConcM);
      const v0 = Number(flowRateLPerH);
      const k = Number(rateConstant);
      const n = Number(reactionOrder);
      const eps = Number(expansionFactor);
      const mw = Number(productMw);
      const sel = Number(selectivity);
      const rhoCat = Number(catBulkDensity);
      const rhoFeed = Number(feedDensity);
      const parsedTanks = Math.max(1, Math.round(Number(numTanks) || 1));

      const sized = sizeContinuousFlowReactor({
        reactorType,
        ...(reactorType === "N_CSTR" ? { numTanks: parsedTanks } : {}),
        inletConcentrationMolPerL: cA0,
        volumetricFlowLPerH: v0,
        rateConstant: k,
        reactionOrder: n,
        rateTimeUnit,
        expansionFactor: eps,
        ...(sizingMode === "design"
          ? { targetConversion: Number(targetConversion) }
          : { reactorVolumeL: Number(fixedVolumeL) }),
        ...(Number.isFinite(mw) && mw > 0 ? { productMolarMassGPerMol: mw } : {}),
        selectivity: sel,
        ...(Number.isFinite(rhoCat) && rhoCat > 0 ? { catalystBulkDensityGPerL: rhoCat } : {}),
        ...(Number.isFinite(rhoFeed) && rhoFeed > 0 ? { feedDensityGPerL: rhoFeed } : {}),
        ...(enableGasStp
          ? {
              gasOperatingTempK: Number(gasTempK),
              gasOperatingPressureBar: Number(gasPressureBar),
            }
          : {}),
      });

      const compTargetX = Math.min(0.999, Math.max(0.001, sized.conversion));
      const comparison = compareFlowReactorsForConversion({
        targetConversion: compTargetX,
        inletConcentrationMolPerL: cA0,
        volumetricFlowLPerH: v0,
        rateConstant: k,
        reactionOrder: n,
        rateTimeUnit,
        expansionFactor: eps,
        ...(Number.isFinite(mw) && mw > 0 ? { productMolarMassGPerMol: mw } : {}),
        selectivity: sel,
        cstrSeriesCounts: [1, 2, 4, 8],
      });

      const unitFactor = rateTimeUnit === "s" ? 1 : rateTimeUnit === "min" ? 60 : 3600;
      const kPerS = k / unitFactor;
      const fA0PerS = (cA0 * v0) / 3600;
      const levenspiel = integrateLevenspiel({
        molarFlowA0: fA0PerS,
        targetConversion: compTargetX,
        numIntervals: 40,
        rateAtConversion: (conv) => {
          const cA = (cA0 * (1 - conv)) / (1 + eps * conv);
          return kPerS * Math.pow(Math.max(1e-15, cA), n);
        },
      });

      const svg = buildLevenspielComparisonSvg(levenspiel, comparison);
      return { ok: true as const, sized, comparison, levenspiel, svg };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    reactorType,
    numTanks,
    sizingMode,
    targetConversion,
    fixedVolumeL,
    inletConcM,
    flowRateLPerH,
    rateConstant,
    reactionOrder,
    rateTimeUnit,
    expansionFactor,
    productMw,
    selectivity,
    catBulkDensity,
    feedDensity,
    enableGasStp,
    gasTempK,
    gasPressureBar,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 2 State: Flow RTD Residence-Time Peclet & Maldistribution
  // --------------------------------------------------------------------------
  const defaultRtd = RTD_PRESETS[0]!;
  const [rtdPresetId, setRtdPresetId] = useState<string>(defaultRtd.id);
  const [rtdMode, setRtdMode] = useState<TracerExperimentMode>(defaultRtd.mode);
  const [rtdBoundary, setRtdBoundary] = useState<DispersionBoundaryCondition>(
    defaultRtd.boundaryCondition,
  );
  const [rtdVolumeMl, setRtdVolumeMl] = useState<string>(defaultRtd.reactorVolumeMl);
  const [rtdFlowMlPerMin, setRtdFlowMlPerMin] = useState<string>(defaultRtd.flowRateMlPerMin);
  const [rtdBaseline, setRtdBaseline] = useState<string>(defaultRtd.baselineConc);
  const [rtdInjectedMg, setRtdInjectedMg] = useState<string>(defaultRtd.injectedTracerMg);
  const [rtdCsvText, setRtdCsvText] = useState<string>(defaultRtd.csvText);

  const loadRtdPreset = useCallback((p: RtdPreset) => {
    setRtdPresetId(p.id);
    setRtdMode(p.mode);
    setRtdBoundary(p.boundaryCondition);
    setRtdVolumeMl(p.reactorVolumeMl);
    setRtdFlowMlPerMin(p.flowRateMlPerMin);
    setRtdBaseline(p.baselineConc);
    setRtdInjectedMg(p.injectedTracerMg);
    setRtdCsvText(p.csvText);
  }, []);

  const rtdEvaluation = useMemo(() => {
    try {
      const pts = parseTracerCsvText(rtdCsvText);
      const vol = Number(rtdVolumeMl);
      const flow = Number(rtdFlowMlPerMin);
      const base = Number(rtdBaseline);
      const inj = rtdInjectedMg.trim() ? Number(rtdInjectedMg) : undefined;

      const result = analyzeFlowRtd(pts, {
        mode: rtdMode,
        boundaryCondition: rtdBoundary,
        baselineConcentration: Number.isFinite(base) && base >= 0 ? base : 0,
        ...(Number.isFinite(vol) && vol > 0 ? { reactorVolume: vol } : {}),
        ...(Number.isFinite(flow) && flow > 0 ? { volumetricFlowRate: flow } : {}),
        ...(inj !== undefined && Number.isFinite(inj) && inj > 0
          ? { injectedTracerAmount: inj }
          : {}),
      });
      const svg = buildRtdDimensionlessSvg(result);
      return { ok: true as const, result, svg };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [rtdCsvText, rtdMode, rtdBoundary, rtdVolumeMl, rtdFlowMlPerMin, rtdBaseline, rtdInjectedMg]);

  // --------------------------------------------------------------------------
  // Sub-Tab 3 State: Catalyst Pellet Transport Criteria + Gas-Liquid Hatta
  // --------------------------------------------------------------------------
  const defaultTrans = TRANSPORT_HATTA_PRESETS[0]!;
  const [transPresetId, setTransPresetId] = useState<string>(defaultTrans.id);
  const [pelletGeometry, setPelletGeometry] = useState<PelletGeometry>(defaultTrans.geometry);
  const [pelletRadiusMm, setPelletRadiusMm] = useState<string>(defaultTrans.pelletRadiusMm);
  const [obsRateMolKgS, setObsRateMolKgS] = useState<string>(defaultTrans.observedRateMolPerKgS);
  const [intrinsicKPerS, setIntrinsicKPerS] = useState<string>(defaultTrans.intrinsicKPerPelletS);
  const [pelletDensity, setPelletDensity] = useState<string>(defaultTrans.pelletDensityKgPerM3);
  const [bedPorosity, setBedPorosity] = useState<string>(defaultTrans.bedPorosity);
  const [bulkDiffusivity, setBulkDiffusivity] = useState<string>(defaultTrans.bulkDiffusivityM2PerS);
  const [pelletPorosity, setPelletPorosity] = useState<string>(defaultTrans.pelletPorosity);
  const [tortuosity, setTortuosity] = useState<string>(defaultTrans.tortuosity);
  const [kcMPerS, setKcMPerS] = useState<string>(defaultTrans.kcMPerS);
  const [hWPerM2K, setHWPerM2K] = useState<string>(defaultTrans.hWPerM2K);
  const [bulkConcMolM3, setBulkConcMolM3] = useState<string>(defaultTrans.bulkConcMolPerM3);
  const [catOrder, setCatOrder] = useState<string>(defaultTrans.reactionOrder);
  const [bulkTempK, setBulkTempK] = useState<string>(defaultTrans.bulkTempK);
  const [deltaHRxnKJ, setDeltaHRxnKJ] = useState<string>(defaultTrans.deltaHRxnKJPerMol);
  const [catEaKJ, setCatEaKJ] = useState<string>(defaultTrans.activationEnergyKJPerMol);
  const [lambdaEWPerMK, setLambdaEWPerMK] = useState<string>(defaultTrans.lambdaEWPerMK);

  const [gasSpecies, setGasSpecies] = useState<BuiltInGasSpecies>(defaultTrans.gas);
  const [gasTempC, setGasTempC] = useState<string>(defaultTrans.gasTempC);
  const [partialPressureBar, setPartialPressureBar] = useState<string>(
    defaultTrans.partialPressureBar,
  );
  const [kLMPerS, setKLMPerS] = useState<string>(defaultTrans.kLMPerS);
  const [interfacialArea, setInterfacialArea] = useState<string>(defaultTrans.interfacialAreaPerM);
  const [liquidHoldup, setLiquidHoldup] = useState<string>(defaultTrans.liquidHoldup);
  const [hattaKineticMode, setHattaKineticMode] = useState<"k1" | "k2">(
    defaultTrans.hattaKineticMode,
  );
  const [hattaK1, setHattaK1] = useState<string>(defaultTrans.k1PerS);
  const [hattaK2, setHattaK2] = useState<string>(defaultTrans.k2LPerMolS);
  const [hattaConcB, setHattaConcB] = useState<string>(defaultTrans.bulkConcBMolPerL);
  const [filmModel, setFilmModel] = useState<FilmTheoryModel>(defaultTrans.filmModel);

  const loadTransportPreset = useCallback((p: TransportHattaPreset) => {
    setTransPresetId(p.id);
    setPelletGeometry(p.geometry);
    setPelletRadiusMm(p.pelletRadiusMm);
    setObsRateMolKgS(p.observedRateMolPerKgS);
    setIntrinsicKPerS(p.intrinsicKPerPelletS);
    setPelletDensity(p.pelletDensityKgPerM3);
    setBedPorosity(p.bedPorosity);
    setBulkDiffusivity(p.bulkDiffusivityM2PerS);
    setPelletPorosity(p.pelletPorosity);
    setTortuosity(p.tortuosity);
    setKcMPerS(p.kcMPerS);
    setHWPerM2K(p.hWPerM2K);
    setBulkConcMolM3(p.bulkConcMolPerM3);
    setCatOrder(p.reactionOrder);
    setBulkTempK(p.bulkTempK);
    setDeltaHRxnKJ(p.deltaHRxnKJPerMol);
    setCatEaKJ(p.activationEnergyKJPerMol);
    setLambdaEWPerMK(p.lambdaEWPerMK);
    setGasSpecies(p.gas);
    setGasTempC(p.gasTempC);
    setPartialPressureBar(p.partialPressureBar);
    setKLMPerS(p.kLMPerS);
    setInterfacialArea(p.interfacialAreaPerM);
    setLiquidHoldup(p.liquidHoldup);
    setHattaKineticMode(p.hattaKineticMode);
    setHattaK1(p.k1PerS);
    setHattaK2(p.k2LPerMolS);
    setHattaConcB(p.bulkConcBMolPerL);
    setFilmModel(p.filmModel);
  }, []);

  const transportEvaluation = useMemo(() => {
    try {
      const rMeters = Number(pelletRadiusMm) * 1e-3;
      const effDiff = computeEffectiveDiffusivity({
        bulkDiffusivityM2PerS: Number(bulkDiffusivity),
        porosity: Number(pelletPorosity),
        tortuosity: Number(tortuosity),
      });

      // Reference Wakao-Kaguei packed-bed film check at u = 0.05 m/s
      const filmCheck = computeExternalFilmCoefficients({
        superficialVelocityMPerS: 0.05,
        particleDiameterM: 2 * rMeters,
        kinematicViscosityM2PerS: 1.0e-6,
        bulkDiffusivityM2PerS: Number(bulkDiffusivity),
        correlation: "wakao-kaguei",
      });

      const audit = evaluateCatalystTransportCriteria({
        observedRateMolPerKgCatS: Number(obsRateMolKgS),
        pelletDensityKgPerM3: Number(pelletDensity),
        bedPorosity: Number(bedPorosity),
        pelletRadiusM: rMeters,
        geometry: pelletGeometry,
        effectiveDiffusivityM2PerS: effDiff.effectiveDiffusivityM2PerS,
        massTransferCoeffMPerS: Number(kcMPerS),
        bulkConcentrationMolPerM3: Number(bulkConcMolM3),
        reactionOrder: Number(catOrder),
        heatTransferCoeffWPerM2K: Number(hWPerM2K),
        bulkTemperatureK: Number(bulkTempK),
        deltaHRxnKJPerMol: Number(deltaHRxnKJ),
        activationEnergyKJPerMol: Number(catEaKJ),
        effectiveThermalConductivityWPerMK: Number(lambdaEWPerMK),
      });

      const thiele = computeThieleAndEffectiveness({
        pelletRadiusM: rMeters,
        rateConstantPerPelletVol: Number(intrinsicKPerS),
        effectiveDiffusivityM2PerS: effDiff.effectiveDiffusivityM2PerS,
        geometry: pelletGeometry,
        reactionOrder: Number(catOrder),
        surfaceConcentrationMolPerM3: Number(bulkConcMolM3),
        trueActivationEnergyKJPerMol: Number(catEaKJ),
      });

      const gasLiquid = analyzeGasLiquidMassTransferRegime({
        solubility: {
          gas: gasSpecies,
          temperatureC: Number(gasTempC),
          partialPressureBar: Number(partialPressureBar),
        },
        kLMPerS: Number(kLMPerS),
        interfacialAreaPerM: Number(interfacialArea),
        liquidHoldup: Number(liquidHoldup),
        filmModel,
        ...(hattaKineticMode === "k1"
          ? { k1PerS: Number(hattaK1) }
          : {
              k2LPerMolS: Number(hattaK2),
              bulkConcentrationBMolPerL: Number(hattaConcB),
            }),
      });

      const svg = buildThieleEffectivenessSvg(
        thiele.thieleModulus,
        thiele.effectivenessFactor,
        pelletGeometry,
      );

      return { ok: true as const, effDiff, filmCheck, audit, thiele, gasLiquid, svg };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    pelletGeometry,
    pelletRadiusMm,
    obsRateMolKgS,
    intrinsicKPerS,
    pelletDensity,
    bedPorosity,
    bulkDiffusivity,
    pelletPorosity,
    tortuosity,
    kcMPerS,
    hWPerM2K,
    bulkConcMolM3,
    catOrder,
    bulkTempK,
    deltaHRxnKJ,
    catEaKJ,
    lambdaEWPerMK,
    gasSpecies,
    gasTempC,
    partialPressureBar,
    kLMPerS,
    interfacialArea,
    liquidHoldup,
    hattaKineticMode,
    hattaK1,
    hattaK2,
    hattaConcB,
    filmModel,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 4 State: Adiabatic Calorimetry & Stoessel Hazard Class 1..5
  // --------------------------------------------------------------------------
  const defaultCal = CALORIMETRY_PRESETS[0]!;
  const [calPresetId, setCalPresetId] = useState<string>(defaultCal.id);
  const [processTempC, setProcessTempC] = useState<string>(defaultCal.processTempC);
  const [mttC, setMttC] = useState<string>(defaultCal.mttC);
  const [rxnEnthalpyKJ, setRxnEnthalpyKJ] = useState<string>(defaultCal.reactionEnthalpyKJPerMol);
  const [calConcM, setCalConcM] = useState<string>(defaultCal.concentrationMolPerL);
  const [calDensityKgL, setCalDensityKgL] = useState<string>(defaultCal.densityKgPerL);
  const [calCpJPerKgK, setCalCpJPerKgK] = useState<string>(defaultCal.cpJPerKgK);
  const [accumulationFrac, setAccumulationFrac] = useState<string>(defaultCal.accumulationFraction);
  const [phiFactorStr, setPhiFactorStr] = useState<string>(defaultCal.phiFactor);
  const [decompEaKJ, setDecompEaKJ] = useState<string>(defaultCal.decompEaKJPerMol);
  const [refPowerWKg, setRefPowerWKg] = useState<string>(defaultCal.refPowerWPerKg);
  const [refTempC, setRefTempC] = useState<string>(defaultCal.refTempC);

  const loadCalPreset = useCallback((p: CalorimetryPreset) => {
    setCalPresetId(p.id);
    setProcessTempC(p.processTempC);
    setMttC(p.mttC);
    setRxnEnthalpyKJ(p.reactionEnthalpyKJPerMol);
    setCalConcM(p.concentrationMolPerL);
    setCalDensityKgL(p.densityKgPerL);
    setCalCpJPerKgK(p.cpJPerKgK);
    setAccumulationFrac(p.accumulationFraction);
    setPhiFactorStr(p.phiFactor);
    setDecompEaKJ(p.decompEaKJPerMol);
    setRefPowerWKg(p.refPowerWPerKg);
    setRefTempC(p.refTempC);
  }, []);

  const calorimetryEvaluation = useMemo(() => {
    try {
      const cp = Number(calCpJPerKgK);
      const phi = Number(phiFactorStr);
      const arcCellReference = computeThermalInertiaPhiFactor({
        sampleMassKg: 0.005,
        sampleSpecificHeatJPerKgK: cp,
        vesselMassKg: 0.012,
        vesselSpecificHeatJPerKgK: 500,
      });

      const safety = evaluateReactionRunawaySafety({
        processTemperatureC: Number(processTempC),
        mttC: Number(mttC),
        thermalAccumulationFraction: Number(accumulationFrac),
        synthesisCalorimetry: {
          specificHeatCapacityJPerKgK: cp,
          phiFactor: phi,
          reactionEnthalpyKJPerMol: Number(rxnEnthalpyKJ),
          concentrationMolPerL: Number(calConcM),
          densityKgPerL: Number(calDensityKgL),
        },
        decompositionKinetics: {
          activationEnergyKJPerMol: Number(decompEaKJ),
          specificHeatCapacityJPerKgK: cp,
          phiFactor: phi,
          refSpecificPowerWPerKg: Number(refPowerWKg),
          refTemperatureC: Number(refTempC),
        },
      });

      const svg = buildStoesselCriticalitySvg(safety);
      return { ok: true as const, safety, arcCellReference, svg };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    processTempC,
    mttC,
    rxnEnthalpyKJ,
    calConcM,
    calDensityKgL,
    calCpJPerKgK,
    accumulationFrac,
    phiFactorStr,
    decompEaKJ,
    refPowerWKg,
    refTempC,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 5 State: Microflow Photoreactor & Faraday Electrosynthesis
  // --------------------------------------------------------------------------
  const defaultPe = PHOTO_ELECTRO_PRESETS[0]!;
  const [pePresetId, setPePresetId] = useState<string>(defaultPe.id);
  const [wavelengthNm, setWavelengthNm] = useState<string>(defaultPe.wavelengthNm);
  const [epsilonMolarCm, setEpsilonMolarCm] = useState<string>(defaultPe.epsilonMolarCm);
  const [chromophoreConcMm, setChromophoreConcMm] = useState<string>(defaultPe.chromophoreConcMm);
  const [photoSubConcM, setPhotoSubConcM] = useState<string>(defaultPe.substrateConcM);
  const [campaignVolMl, setCampaignVolMl] = useState<string>(defaultPe.campaignVolumeMl);
  const [targetPhotonEq, setTargetPhotonEq] = useState<string>(defaultPe.targetPhotonEq);
  const [batchDiamCm, setBatchDiamCm] = useState<string>(defaultPe.batchDiameterCm);
  const [batchPowerW, setBatchPowerW] = useState<string>(defaultPe.batchPowerW);
  const [microflowIdMm, setMicroflowIdMm] = useState<string>(defaultPe.microflowIdMm);
  const [microflowCoilMl, setMicroflowCoilMl] = useState<string>(defaultPe.microflowCoilMl);
  const [microflowPowerW, setMicroflowPowerW] = useState<string>(defaultPe.microflowPowerW);
  const [microflowGeom, setMicroflowGeom] = useState<IlluminationGeometry>(
    defaultPe.microflowGeometry,
  );
  const [competitorEps, setCompetitorEps] = useState<string>(defaultPe.competitorEpsilon);
  const [competitorConc, setCompetitorConc] = useState<string>(defaultPe.competitorConcM);
  const [photoProdMw, setPhotoProdMw] = useState<string>(defaultPe.photoProductMw);

  const [electroSubMmol, setElectroSubMmol] = useState<string>(defaultPe.electroSubMmol);
  const [electronsZ, setElectronsZ] = useState<string>(defaultPe.electronsZ);
  const [chargeEqF, setChargeEqF] = useState<string>(defaultPe.chargeEqFPerMol);
  const [currentMa, setCurrentMa] = useState<string>(defaultPe.currentMa);
  const [electrodeArea, setElectrodeArea] = useState<string>(defaultPe.electrodeAreaCm2);
  const [electroVolMl, setElectroVolMl] = useState<string>(defaultPe.electroVolMl);
  const [electrolyteId, setElectrolyteId] = useState<SupportingElectrolyteId>(
    defaultPe.electrolyteId,
  );
  const [electrolyteConcM, setElectrolyteConcM] = useState<string>(defaultPe.electrolyteConcM);
  const [cellVoltageV, setCellVoltageV] = useState<string>(defaultPe.cellVoltageV);
  const [isolatedYieldPct, setIsolatedYieldPct] = useState<string>(defaultPe.isolatedYieldPct);
  const [electroProdMw, setElectroProdMw] = useState<string>(defaultPe.electroProductMw);
  const [targetScaleMmol, setTargetScaleMmol] = useState<string>(defaultPe.targetScaleMmol);
  const [scaleStrategy, setScaleStrategy] = useState<PhotoElectroPreset["scaleStrategy"]>(
    defaultPe.scaleStrategy,
  );
  const [fixedScaleArea, setFixedScaleArea] = useState<string>(defaultPe.fixedScaleAreaCm2);
  const [maxScaleDuration, setMaxScaleDuration] = useState<string>(defaultPe.maxScaleDurationMin);

  const loadPePreset = useCallback((p: PhotoElectroPreset) => {
    setPePresetId(p.id);
    setWavelengthNm(p.wavelengthNm);
    setEpsilonMolarCm(p.epsilonMolarCm);
    setChromophoreConcMm(p.chromophoreConcMm);
    setPhotoSubConcM(p.substrateConcM);
    setCampaignVolMl(p.campaignVolumeMl);
    setTargetPhotonEq(p.targetPhotonEq);
    setBatchDiamCm(p.batchDiameterCm);
    setBatchPowerW(p.batchPowerW);
    setMicroflowIdMm(p.microflowIdMm);
    setMicroflowCoilMl(p.microflowCoilMl);
    setMicroflowPowerW(p.microflowPowerW);
    setMicroflowGeom(p.microflowGeometry);
    setCompetitorEps(p.competitorEpsilon);
    setCompetitorConc(p.competitorConcM);
    setPhotoProdMw(p.photoProductMw);
    setElectroSubMmol(p.electroSubMmol);
    setElectronsZ(p.electronsZ);
    setChargeEqF(p.chargeEqFPerMol);
    setCurrentMa(p.currentMa);
    setElectrodeArea(p.electrodeAreaCm2);
    setElectroVolMl(p.electroVolMl);
    setElectrolyteId(p.electrolyteId);
    setElectrolyteConcM(p.electrolyteConcM);
    setCellVoltageV(p.cellVoltageV);
    setIsolatedYieldPct(p.isolatedYieldPct);
    setElectroProdMw(p.electroProductMw);
    setTargetScaleMmol(p.targetScaleMmol);
    setScaleStrategy(p.scaleStrategy);
    setFixedScaleArea(p.fixedScaleAreaCm2);
    setMaxScaleDuration(p.maxScaleDurationMin);
  }, []);

  const photoEvaluation = useMemo(() => {
    try {
      const chromConcM = Number(chromophoreConcMm) * 1e-3;
      const compEpsVal = Number(competitorEps);
      const compConcVal = Number(competitorConc);
      const competitors =
        Number.isFinite(compEpsVal) && compEpsVal > 0 && Number.isFinite(compConcVal) && compConcVal > 0
          ? [{ name: "Inner-Filter Absorber", epsilonMolarCm: compEpsVal, concentrationM: compConcVal }]
          : undefined;

      const comparison = compareBatchVsMicroflowPhotoreactor({
        wavelengthNm: Number(wavelengthNm),
        epsilonMolarCm: Number(epsilonMolarCm),
        chromophoreConcentrationM: chromConcM,
        substrateConcentrationM: Number(photoSubConcM),
        campaignVolumeMl: Number(campaignVolMl),
        targetPhotonEquivalents: Number(targetPhotonEq),
        batchDiameterCm: Number(batchDiamCm),
        batchOpticalPowerW: Number(batchPowerW),
        microflowTubingIdMm: Number(microflowIdMm),
        microflowCoilVolumeMl: Number(microflowCoilMl),
        microflowOpticalPowerW: Number(microflowPowerW),
        microflowIlluminationGeometry: microflowGeom,
        ...(competitors ? { competingAbsorbers: competitors } : {}),
      });

      const mw = Number(photoProdMw);
      const microflowDetailed = planPhotoreactorScaleUp({
        wavelengthNm: Number(wavelengthNm),
        epsilonMolarCm: Number(epsilonMolarCm),
        chromophoreConcentrationM: chromConcM,
        pathLengthCm: Number(microflowIdMm) / 10,
        reactionVolumeMl: Number(campaignVolMl),
        substrateConcentrationM: Number(photoSubConcM),
        targetPhotonEquivalents: Number(targetPhotonEq),
        opticalPowerW: Number(microflowPowerW),
        reactorType: "microflow-tubing",
        illuminationGeometry: microflowGeom,
        irradiatedFlowVolumeMl: Number(microflowCoilMl),
        ...(competitors ? { competingAbsorbers: competitors } : {}),
        ...(Number.isFinite(mw) && mw > 0 ? { productMolarMassGPerMol: mw } : {}),
      });

      const batchProfile = computeSpatialIntensityProfile(
        {
          epsilonMolarCm: Number(epsilonMolarCm),
          concentrationM: chromConcM,
          pathLengthCm: Number(batchDiamCm),
          ...(competitors ? { competingAbsorbers: competitors } : {}),
        },
        25,
      );
      const microProfile = computeSpatialIntensityProfile(
        {
          epsilonMolarCm: Number(epsilonMolarCm),
          concentrationM: chromConcM,
          pathLengthCm: Number(microflowIdMm) / 10,
          illuminationGeometry: microflowGeom,
          ...(competitors ? { competingAbsorbers: competitors } : {}),
        },
        25,
      );

      const svg = buildBeerLambertProfileSvg(
        batchProfile,
        microProfile,
        comparison.batch.optics.l99Mm,
      );
      return { ok: true as const, comparison, microflowDetailed, svg };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    wavelengthNm,
    epsilonMolarCm,
    chromophoreConcMm,
    photoSubConcM,
    campaignVolMl,
    targetPhotonEq,
    batchDiamCm,
    batchPowerW,
    microflowIdMm,
    microflowCoilMl,
    microflowPowerW,
    microflowGeom,
    competitorEps,
    competitorConc,
    photoProdMw,
  ]);

  const electroEvaluation = useMemo(() => {
    try {
      const mw = Number(electroProdMw);
      const yieldPct = Number(isolatedYieldPct);
      const discoveryPlan = planElectrosynthesisFaraday({
        substrateMmol: Number(electroSubMmol),
        electronsPerMolecule: Number(electronsZ),
        chargeEquivalentsFPerMol: Number(chargeEqF),
        appliedCurrentMa: Number(currentMa),
        electrodeAreaCm2: Number(electrodeArea),
        reactionVolumeMl: Number(electroVolMl),
        supportingElectrolyte: {
          electrolyte: electrolyteId,
          concentrationM: Number(electrolyteConcM),
        },
        averageCellVoltageV: Number(cellVoltageV),
        ...(Number.isFinite(mw) && mw > 0 ? { productMolarMassGPerMol: mw } : {}),
        ...(Number.isFinite(yieldPct) && yieldPct >= 0 ? { isolatedYieldPercent: yieldPct } : {}),
      });

      const scaled = scaleElectrosynthesisPlan({
        reference: discoveryPlan,
        targetSubstrateMmol: Number(targetScaleMmol),
        ...(scaleStrategy === "fixed_target_electrode_area"
          ? { targetElectrodeAreaCm2: Number(fixedScaleArea) }
          : scaleStrategy === "duration_constrained_electrode_sizing"
            ? { maxDurationMin: Number(maxScaleDuration) }
            : {}),
      });

      return { ok: true as const, discoveryPlan, scaled };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [
    electroSubMmol,
    electronsZ,
    chargeEqF,
    currentMa,
    electrodeArea,
    electroVolMl,
    electrolyteId,
    electrolyteConcM,
    cellVoltageV,
    isolatedYieldPct,
    electroProdMw,
    targetScaleMmol,
    scaleStrategy,
    fixedScaleArea,
    maxScaleDuration,
  ]);

  return (
    <section
      style={CARD_SHELL_STYLE}
      data-testid="reactor-transport-safety-panel"
      aria-label="Reactor Scale-Up, Mass-Transfer & Thermal Runaway Safety Workbench"
    >
      {/* Collapsible Liquid Glass Header */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 650,
                padding: "2px 9px",
                borderRadius: 999,
                background: "rgba(37,99,235,0.11)",
                color: "#1d4ed8",
                border: "1px solid rgba(37,99,235,0.26)",
                fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              }}
            >
              Reaction Engineering · Scale-Up &amp; Thermal Safety
            </span>
            <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 680, color: "#0f172a" }}>
              Reactor Scale-Up, Mass-Transfer &amp; Thermal Runaway Safety Workbench
            </h3>
            {initialReactionTitle?.trim() ? (
              <span
                style={{
                  fontSize: 11,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(15,23,42,0.05)",
                  color: "#334155",
                }}
              >
                {initialReactionTitle.trim()}
              </span>
            ) : null}
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#475569", lineHeight: 1.45 }}>
            Deterministic chemical-reaction-engineering diagnostics across CSTR/PFR sizing, tracer RTD
            Peclet maldistribution, Thiele/Weisz-Prater/Mears/Hatta transport regimes, Stoessel adiabatic
            runaway criticality (Classes 1–5), and microflow photoreactor / Faraday electrosynthesis scale-up.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          aria-expanded={!collapsed}
          data-testid="reactor-workbench-collapse-btn"
          style={{
            height: 32,
            padding: "0 12px",
            borderRadius: 999,
            border: "1px solid rgba(37,99,235,0.25)",
            background: collapsed ? "rgba(37,99,235,0.10)" : "#ffffff",
            color: "#1d4ed8",
            fontSize: 12,
            fontWeight: 620,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {collapsed ? "Expand Workbench ▾" : "Collapse Workbench ▴"}
        </button>
      </div>

      {!collapsed && (
        <>
          {/* 5 Clean Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="Reactor engineering workbench sub-tabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 7,
              padding: "6px 8px",
              borderRadius: 12,
              background: "rgba(239,246,255,0.75)",
              border: "1px solid rgba(37,99,235,0.14)",
            }}
          >
            {SUB_TAB_DEFINITIONS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`reactor-subtab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 11px",
                    borderRadius: 999,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.38)"
                      : "1px solid rgba(148,163,184,0.22)",
                    background: isActive ? "#2563eb" : "#ffffff",
                    color: isActive ? "#ffffff" : "#1e293b",
                    fontSize: 12,
                    fontWeight: isActive ? 640 : 540,
                    cursor: "pointer",
                  }}
                >
                  <span
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: "50%",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 10.5,
                      fontWeight: 700,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.11)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                    }}
                  >
                    {tab.indexLabel}
                  </span>
                  <span>{tab.title}</span>
                  <span
                    style={{
                      fontSize: 10,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: isActive ? "rgba(255,255,255,0.18)" : "rgba(241,245,249,0.9)",
                      color: isActive ? "#eff6ff" : "#475569",
                    }}
                  >
                    {tab.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================ */}
          {/* SUB-TAB 1: Continuous-Flow CSTR/PFR/Cascade Sizing & STY         */}
          {/* ================================================================ */}
          {activeTab === "flow-sizing" && (
            <div style={SUB_PANEL_STYLE} data-testid="subpanel-flow-sizing">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#1e40af" }}>
                  Wet-Lab Presets:
                </span>
                {FLOW_SIZING_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`flow-preset-${p.id}`}
                    onClick={() => loadFlowPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        flowPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.20)",
                      background: flowPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: flowPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: flowPresetId === p.id ? 630 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                  gap: 10,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Reactor Configuration</span>
                  <select
                    style={INPUT_STYLE}
                    value={reactorType}
                    onChange={(e) => setReactorType(e.target.value as FlowReactorType)}
                  >
                    <option value="PFR">Tubular / Packed PFR</option>
                    <option value="CSTR">Single CSTR</option>
                    <option value="N_CSTR">N-CSTRs in Series</option>
                  </select>
                </label>

                {reactorType === "N_CSTR" && (
                  <label style={LABEL_STYLE}>
                    <span>Cascade Tanks N</span>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      step={1}
                      style={INPUT_STYLE}
                      value={numTanks}
                      onChange={(e) => setNumTanks(e.target.value)}
                    />
                  </label>
                )}

                <label style={LABEL_STYLE}>
                  <span>Calculation Mode</span>
                  <select
                    style={INPUT_STYLE}
                    value={sizingMode}
                    onChange={(e) => setSizingMode(e.target.value as "design" | "rating")}
                  >
                    <option value="design">Design Volume from Target X</option>
                    <option value="rating">Rate Conversion from Fixed V</option>
                  </select>
                </label>

                {sizingMode === "design" ? (
                  <label style={LABEL_STYLE}>
                    <span>Target Conversion X (0–1)</span>
                    <input
                      type="number"
                      min={0.01}
                      max={0.999}
                      step="0.01"
                      style={INPUT_STYLE}
                      value={targetConversion}
                      onChange={(e) => setTargetConversion(e.target.value)}
                    />
                  </label>
                ) : (
                  <label style={LABEL_STYLE}>
                    <span>Reactor Volume V (L)</span>
                    <input
                      type="number"
                      min={0.0001}
                      step="0.01"
                      style={INPUT_STYLE}
                      value={fixedVolumeL}
                      onChange={(e) => setFixedVolumeL(e.target.value)}
                    />
                  </label>
                )}

                <label style={LABEL_STYLE}>
                  <span>Inlet C_A0 (mol/L)</span>
                  <input
                    type="number"
                    min={0.0001}
                    step="0.05"
                    style={INPUT_STYLE}
                    value={inletConcM}
                    onChange={(e) => setInletConcM(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Volumetric Flow v_0 (L/h)</span>
                  <input
                    type="number"
                    min={0.0001}
                    step="0.1"
                    style={INPUT_STYLE}
                    value={flowRateLPerH}
                    onChange={(e) => setFlowRateLPerH(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Rate Constant k</span>
                  <input
                    type="number"
                    min={0.000001}
                    step="0.005"
                    style={INPUT_STYLE}
                    value={rateConstant}
                    onChange={(e) => setRateConstant(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Rate Time Unit</span>
                  <select
                    style={INPUT_STYLE}
                    value={rateTimeUnit}
                    onChange={(e) => setRateTimeUnit(e.target.value as FlowTimeUnit)}
                  >
                    <option value="s">per second (s⁻¹)</option>
                    <option value="min">per minute (min⁻¹)</option>
                    <option value="h">per hour (h⁻¹)</option>
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Reaction Order n</span>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    style={INPUT_STYLE}
                    value={reactionOrder}
                    onChange={(e) => setReactionOrder(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Gas Expansion ε (&gt; -1)</span>
                  <input
                    type="number"
                    min={-0.95}
                    step="0.1"
                    style={INPUT_STYLE}
                    value={expansionFactor}
                    onChange={(e) => setExpansionFactor(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Product MW (g/mol)</span>
                  <input
                    type="number"
                    min={1}
                    step="1"
                    style={INPUT_STYLE}
                    value={productMw}
                    onChange={(e) => setProductMw(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Molar Selectivity S_P (0–1)</span>
                  <input
                    type="number"
                    min={0.01}
                    max={1}
                    step="0.01"
                    style={INPUT_STYLE}
                    value={selectivity}
                    onChange={(e) => setSelectivity(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Catalyst ρ_bulk (g/L)</span>
                  <input
                    type="number"
                    min={0}
                    step="10"
                    style={INPUT_STYLE}
                    value={catBulkDensity}
                    onChange={(e) => setCatBulkDensity(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Feed Density ρ_f (g/L)</span>
                  <input
                    type="number"
                    min={0}
                    step="10"
                    style={INPUT_STYLE}
                    value={feedDensity}
                    onChange={(e) => setFeedDensity(e.target.value)}
                  />
                </label>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={enableGasStp}
                    onChange={(e) => setEnableGasStp(e.target.checked)}
                  />
                  <span>Normalize Ideal-Gas STP GHSV (273.15 K, 1.0 bar)</span>
                </label>
                {enableGasStp && (
                  <>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                      <span>T_gas (K):</span>
                      <input
                        type="number"
                        style={{ ...INPUT_STYLE, width: 88 }}
                        value={gasTempK}
                        onChange={(e) => setGasTempK(e.target.value)}
                      />
                    </label>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                      <span>P_gas (bar):</span>
                      <input
                        type="number"
                        style={{ ...INPUT_STYLE, width: 82 }}
                        value={gasPressureBar}
                        onChange={(e) => setGasPressureBar(e.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>

              {!flowEvaluation.ok ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.30)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  Flow sizing validation notice: {flowEvaluation.error}
                </div>
              ) : (
                <>
                  {/* KPI Summary Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Reactor Volume V</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {formatNum(flowEvaluation.sized.reactorVolumeL, 3)} L
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {(flowEvaluation.sized.reactorVolumeL * 1000).toFixed(1)} mL · V/V_PFR ={" "}
                        {flowEvaluation.sized.levenspielSummary.volumeRatioActualToPfr.toFixed(2)}×
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Conversion &amp; Damköhler</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {(flowEvaluation.sized.conversion * 100).toFixed(2)}%
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Da = {formatNum(flowEvaluation.sized.damkohlerNumber, 3)} · C_A,exit ={" "}
                        {formatNum(flowEvaluation.sized.exitConcentrationAMolPerL, 3)} M
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Space Time τ &amp; Mean t̄</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {formatNum(flowEvaluation.sized.spaceTimeMin, 2)} min
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        τ = {formatNum(flowEvaluation.sized.spaceTimeS, 1)} s · t̄ ={" "}
                        {formatNum(flowEvaluation.sized.meanResidenceTimeS, 1)} s
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>WHSV &amp; GHSV</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {flowEvaluation.sized.whsvPerH !== null
                          ? `${formatNum(flowEvaluation.sized.whsvPerH, 2)} h⁻¹`
                          : "—"}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        GHSV = {formatNum(flowEvaluation.sized.ghsvPerH, 1)} h⁻¹ · SV_op ={" "}
                        {formatNum(flowEvaluation.sized.spaceVelocityOperatingPerH, 1)} h⁻¹
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Space-Time Yield (STY)</span>
                      <strong style={{ fontSize: 18, color: "#047857" }}>
                        {flowEvaluation.sized.spaceTimeYieldGPerLPerH !== null
                          ? `${formatNum(flowEvaluation.sized.spaceTimeYieldGPerLPerH, 1)} g/(L·h)`
                          : `${formatNum(flowEvaluation.sized.molarSpaceTimeYieldMolPerLPerH, 2)} mol/(L·h)`}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Cat. Prod:{" "}
                        {flowEvaluation.sized.catalystProductivityGPerGPerH !== null
                          ? `${formatNum(flowEvaluation.sized.catalystProductivityGPerGPerH, 3)} g/(g_cat·h)`
                          : "—"}
                      </span>
                    </div>
                  </div>

                  {flowEvaluation.sized.stageConversions &&
                    flowEvaluation.sized.stageConversions.length > 1 && (
                      <div style={{ fontSize: 12, color: "#1e3a8a" }}>
                        <strong>Cascade Per-Stage Conversions: </strong>
                        {flowEvaluation.sized.stageConversions
                          .map((x, idx) => `Stage ${idx + 1}: ${(x * 100).toFixed(1)}%`)
                          .join(" → ")}
                      </div>
                    )}

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                      gap: 12,
                      alignItems: "start",
                    }}
                  >
                    <img
                      alt="Levenspiel F_A0 over minus r_A reactor sizing plot"
                      data-testid="flow-levenspiel-svg-img"
                      src={encodeSvgDataUri(flowEvaluation.svg)}
                      style={{ width: "100%", height: "auto", borderRadius: 10, display: "block" }}
                    />

                    <div style={{ overflowX: "auto" }}>
                      <table
                        style={{
                          width: "100%",
                          borderCollapse: "collapse",
                          fontSize: 11.5,
                        }}
                      >
                        <thead>
                          <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left" }}>
                            <th style={{ padding: "5px 6px" }}>Reactor</th>
                            <th style={{ padding: "5px 6px" }}>Da</th>
                            <th style={{ padding: "5px 6px" }}>V (L)</th>
                            <th style={{ padding: "5px 6px" }}>V / V_PFR</th>
                            <th style={{ padding: "5px 6px" }}>STY (g/L·h)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[
                            flowEvaluation.comparison.pfr,
                            ...flowEvaluation.comparison.cstrSeries,
                          ].map((entry) => (
                            <tr
                              key={entry.label}
                              style={{ borderBottom: "1px solid #f1f5f9" }}
                            >
                              <td style={{ padding: "5px 6px", fontWeight: 600 }}>{entry.label}</td>
                              <td style={{ padding: "5px 6px" }}>
                                {formatNum(entry.damkohlerNumber, 3)}
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {formatNum(entry.reactorVolumeL, 3)}
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {entry.volumeRatioToPfr.toFixed(2)}×
                              </td>
                              <td style={{ padding: "5px 6px" }}>
                                {formatNum(entry.spaceTimeYieldGPerLPerH, 1)}
                              </td>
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

          {/* ================================================================ */}
          {/* SUB-TAB 2: Flow RTD Residence-Time Peclet & Maldistribution      */}
          {/* ================================================================ */}
          {activeTab === "rtd-peclet" && (
            <div style={SUB_PANEL_STYLE} data-testid="subpanel-rtd-peclet">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#1e40af" }}>
                  Tracer RTD Presets:
                </span>
                {RTD_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`rtd-preset-${p.id}`}
                    onClick={() => loadRtdPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        rtdPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.20)",
                      background: rtdPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: rtdPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: rtdPresetId === p.id ? 630 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                  gap: 10,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Tracer Injection Mode</span>
                  <select
                    style={INPUT_STYLE}
                    value={rtdMode}
                    onChange={(e) => setRtdMode(e.target.value as TracerExperimentMode)}
                  >
                    <option value="pulse">Pulse Injection E(t)</option>
                    <option value="step">Positive Step F(t)</option>
                    <option value="washout">Negative Step Washout W(t)</option>
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Dispersion Boundary</span>
                  <select
                    style={INPUT_STYLE}
                    value={rtdBoundary}
                    onChange={(e) =>
                      setRtdBoundary(e.target.value as DispersionBoundaryCondition)
                    }
                  >
                    <option value="closed-closed">Closed-Closed (Danckwerts)</option>
                    <option value="open-open">Open-Open (Levenspiel)</option>
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Geometric Volume V (mL)</span>
                  <input
                    type="number"
                    min={0.1}
                    step="1"
                    style={INPUT_STYLE}
                    value={rtdVolumeMl}
                    onChange={(e) => setRtdVolumeMl(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Flow Rate Q (mL/min)</span>
                  <input
                    type="number"
                    min={0.01}
                    step="0.2"
                    style={INPUT_STYLE}
                    value={rtdFlowMlPerMin}
                    onChange={(e) => setRtdFlowMlPerMin(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Baseline Offset C_base</span>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    style={INPUT_STYLE}
                    value={rtdBaseline}
                    onChange={(e) => setRtdBaseline(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Pulse Injected Mass (mg)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    style={INPUT_STYLE}
                    placeholder="Optional audit"
                    value={rtdInjectedMg}
                    onChange={(e) => setRtdInjectedMg(e.target.value)}
                  />
                </label>
              </div>

              <label style={LABEL_STYLE}>
                <span>Tracer Time-Concentration Series (t, C(t) per line · ≥ 3 distinct times)</span>
                <textarea
                  rows={4}
                  value={rtdCsvText}
                  onChange={(e) => setRtdCsvText(e.target.value)}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "1px solid rgba(37,99,235,0.22)",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    fontSize: 12,
                    background: "#ffffff",
                    color: "#0f172a",
                  }}
                />
              </label>

              {!rtdEvaluation.ok ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.30)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  RTD analysis notice: {rtdEvaluation.error}
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Mean t̄ vs Nominal τ</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {formatNum(rtdEvaluation.result.tMean, 2)} min
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        τ = {formatNum(rtdEvaluation.result.diagnostics.nominalSpaceTimeTau, 2)} min ·
                        t̄/τ ={" "}
                        {rtdEvaluation.result.diagnostics.effectiveVolumeRatio !== undefined
                          ? `${(rtdEvaluation.result.diagnostics.effectiveVolumeRatio * 100).toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Axial Peclet Pe</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {formatNum(rtdEvaluation.result.pecletNumber, 2)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        D_a/(uL) = {formatNum(rtdEvaluation.result.dispersionNumber, 4)} · Pe_open ={" "}
                        {formatNum(rtdEvaluation.result.pecletOpen, 1)}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Equivalent CSTRs N_eq</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {formatNum(rtdEvaluation.result.equivalentTanksN, 2)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        σ_θ² = {formatNum(rtdEvaluation.result.sigmaTheta2, 4)} · Skew ={" "}
                        {formatNum(rtdEvaluation.result.skewness, 2)}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Dead-Zone Fraction</span>
                      <strong
                        style={{
                          fontSize: 18,
                          color: rtdEvaluation.result.diagnostics.hasDeadVolume
                            ? "#dc2626"
                            : "#047857",
                        }}
                      >
                        {rtdEvaluation.result.diagnostics.deadVolumeFraction !== undefined
                          ? `${(rtdEvaluation.result.diagnostics.deadVolumeFraction * 100).toFixed(1)}%`
                          : "—"}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Active V:{" "}
                        {rtdEvaluation.result.diagnostics.activeVolume !== undefined
                          ? `${rtdEvaluation.result.diagnostics.activeVolume.toFixed(1)} mL`
                          : "—"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Early Bypass &amp; Tail</span>
                      <strong
                        style={{
                          fontSize: 18,
                          color: rtdEvaluation.result.diagnostics.hasBypass ? "#dc2626" : "#047857",
                        }}
                      >
                        {(rtdEvaluation.result.diagnostics.bypassFraction * 100).toFixed(1)}%
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Tail &gt;2t̄:{" "}
                        {(rtdEvaluation.result.diagnostics.tailFractionBeyond2Mean * 100).toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background:
                        rtdEvaluation.result.diagnostics.anomalies.length > 0
                          ? "rgba(245,158,11,0.12)"
                          : "rgba(16,185,129,0.10)",
                      border:
                        rtdEvaluation.result.diagnostics.anomalies.length > 0
                          ? "1px solid rgba(245,158,11,0.38)"
                          : "1px solid rgba(16,185,129,0.28)",
                      fontSize: 12,
                      color: "#0f172a",
                    }}
                  >
                    <strong>
                      Regime: {RTD_REGIME_LABELS[rtdEvaluation.result.diagnostics.flowRegime]}
                    </strong>
                    <div style={{ marginTop: 3, color: "#334155" }}>
                      {rtdEvaluation.result.diagnostics.summary}
                    </div>
                  </div>

                  <img
                    alt="Dimensionless residence time distribution E of theta curve"
                    data-testid="rtd-dimensionless-svg-img"
                    src={encodeSvgDataUri(rtdEvaluation.svg)}
                    style={{ width: "100%", height: "auto", borderRadius: 10, display: "block" }}
                  />
                </>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 3: Catalyst Thiele/Weisz-Prater/Mears + Gas-Liquid Hatta */}
          {/* ================================================================ */}
          {activeTab === "transport-hatta" && (
            <div style={SUB_PANEL_STYLE} data-testid="subpanel-transport-hatta">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#1e40af" }}>
                  Transport &amp; Hatta Presets:
                </span>
                {TRANSPORT_HATTA_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`transport-preset-${p.id}`}
                    onClick={() => loadTransportPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        transPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.20)",
                      background: transPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: transPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: transPresetId === p.id ? 630 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <strong style={{ fontSize: 12.5, color: "#1e3a8a" }}>
                A. Heterogeneous Catalyst Pellet Internal &amp; External Mass/Heat Criteria
              </strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 9,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Pellet Geometry</span>
                  <select
                    style={INPUT_STYLE}
                    value={pelletGeometry}
                    onChange={(e) => setPelletGeometry(e.target.value as PelletGeometry)}
                  >
                    <option value="sphere">Sphere (Radius R)</option>
                    <option value="cylinder">Extrudate Cylinder (R)</option>
                    <option value="slab">Flat Slab (Half-L)</option>
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Pellet Radius R (mm)</span>
                  <input
                    type="number"
                    min={0.005}
                    step="0.05"
                    style={INPUT_STYLE}
                    value={pelletRadiusMm}
                    onChange={(e) => setPelletRadiusMm(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Obs. Rate (-r&apos;_A) [mol/(kg·s)]</span>
                  <input
                    type="number"
                    min={0}
                    step="0.005"
                    style={INPUT_STYLE}
                    value={obsRateMolKgS}
                    onChange={(e) => setObsRateMolKgS(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Intrinsic k_pellet (s⁻¹)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.05"
                    style={INPUT_STYLE}
                    value={intrinsicKPerS}
                    onChange={(e) => setIntrinsicKPerS(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Pellet ρ_p (kg/m³)</span>
                  <input
                    type="number"
                    min={10}
                    step="50"
                    style={INPUT_STYLE}
                    value={pelletDensity}
                    onChange={(e) => setPelletDensity(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Bulk D_AB (m²/s)</span>
                  <input
                    type="text"
                    style={INPUT_STYLE}
                    value={bulkDiffusivity}
                    onChange={(e) => setBulkDiffusivity(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Pellet ε_p / Tortuosity τ</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0.05}
                      max={0.95}
                      step="0.02"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={pelletPorosity}
                      onChange={(e) => setPelletPorosity(e.target.value)}
                    />
                    <input
                      type="number"
                      min={1}
                      step="0.2"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={tortuosity}
                      onChange={(e) => setTortuosity(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Film k_c (m/s)</span>
                  <input
                    type="text"
                    style={INPUT_STYLE}
                    value={kcMPerS}
                    onChange={(e) => setKcMPerS(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Bulk C_Ab (mol/m³)</span>
                  <input
                    type="number"
                    min={0.01}
                    step="1"
                    style={INPUT_STYLE}
                    value={bulkConcMolM3}
                    onChange={(e) => setBulkConcMolM3(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Film h [W/(m²·K)]</span>
                  <input
                    type="number"
                    min={1}
                    step="10"
                    style={INPUT_STYLE}
                    value={hWPerM2K}
                    onChange={(e) => setHWPerM2K(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>ΔH_rxn (kJ/mol)</span>
                  <input
                    type="number"
                    step="5"
                    style={INPUT_STYLE}
                    value={deltaHRxnKJ}
                    onChange={(e) => setDeltaHRxnKJ(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>True E_a (kJ/mol)</span>
                  <input
                    type="number"
                    min={1}
                    step="2"
                    style={INPUT_STYLE}
                    value={catEaKJ}
                    onChange={(e) => setCatEaKJ(e.target.value)}
                  />
                </label>
              </div>

              <strong style={{ fontSize: 12.5, color: "#1e3a8a", marginTop: 4 }}>
                B. Gas-Liquid Henry Solubility &amp; Hatta Film Enhancement Regime
              </strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 9,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Dissolved Gas Species</span>
                  <select
                    style={INPUT_STYLE}
                    value={gasSpecies}
                    onChange={(e) => setGasSpecies(e.target.value as BuiltInGasSpecies)}
                  >
                    {(Object.keys(BUILT_IN_AQUEOUS_GASES) as BuiltInGasSpecies[]).map((g) => (
                      <option key={g} value={g}>
                        {g} (H° = {BUILT_IN_AQUEOUS_GASES[g].henryRefMolPerLBar.toExponential(2)}{" "}
                        M/bar)
                      </option>
                    ))}
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Temperature (°C)</span>
                  <input
                    type="number"
                    step="5"
                    style={INPUT_STYLE}
                    value={gasTempC}
                    onChange={(e) => setGasTempC(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Gas Partial P_A (bar)</span>
                  <input
                    type="number"
                    min={0.01}
                    step="0.5"
                    style={INPUT_STYLE}
                    value={partialPressureBar}
                    onChange={(e) => setPartialPressureBar(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Liquid Film k_L (m/s)</span>
                  <input
                    type="text"
                    style={INPUT_STYLE}
                    value={kLMPerS}
                    onChange={(e) => setKLMPerS(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Interfacial Area a (m⁻¹)</span>
                  <input
                    type="number"
                    min={1}
                    step="20"
                    style={INPUT_STYLE}
                    value={interfacialArea}
                    onChange={(e) => setInterfacialArea(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Kinetic Rate Basis</span>
                  <select
                    style={INPUT_STYLE}
                    value={hattaKineticMode}
                    onChange={(e) => setHattaKineticMode(e.target.value as "k1" | "k2")}
                  >
                    <option value="k1">Pseudo-1st-Order k₁ (s⁻¹)</option>
                    <option value="k2">Bimolecular k₂·C_B [L/(mol·s)]</option>
                  </select>
                </label>

                {hattaKineticMode === "k1" ? (
                  <label style={LABEL_STYLE}>
                    <span>Rate Constant k₁ (s⁻¹)</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      style={INPUT_STYLE}
                      value={hattaK1}
                      onChange={(e) => setHattaK1(e.target.value)}
                    />
                  </label>
                ) : (
                  <>
                    <label style={LABEL_STYLE}>
                      <span>Bimolecular k₂ [L/(mol·s)]</span>
                      <input
                        type="number"
                        min={0}
                        step="50"
                        style={INPUT_STYLE}
                        value={hattaK2}
                        onChange={(e) => setHattaK2(e.target.value)}
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      <span>Coreactant C_B,bulk (M)</span>
                      <input
                        type="number"
                        min={0}
                        step="0.1"
                        style={INPUT_STYLE}
                        value={hattaConcB}
                        onChange={(e) => setHattaConcB(e.target.value)}
                      />
                    </label>
                  </>
                )}

                <label style={LABEL_STYLE}>
                  <span>Film Renewal Model</span>
                  <select
                    style={INPUT_STYLE}
                    value={filmModel}
                    onChange={(e) => setFilmModel(e.target.value as FilmTheoryModel)}
                  >
                    <option value="two_film">Van Krevelen Two-Film</option>
                    <option value="danckwerts">Danckwerts Surface Renewal</option>
                  </select>
                </label>
              </div>

              {!transportEvaluation.ok ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.30)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  Transport &amp; Hatta validation notice: {transportEvaluation.error}
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Thiele φ &amp; Effectiveness η</span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        η = {(transportEvaluation.thiele.effectivenessFactor * 100).toFixed(1)}%
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        φ = {formatNum(transportEvaluation.thiele.thieleModulus, 3)} · E_a,app ={" "}
                        {formatNum(transportEvaluation.thiele.apparentActivationEnergyKJPerMol, 1)}{" "}
                        kJ/mol
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Weisz-Prater C_WP (≤ 1)</span>
                      <strong
                        style={{
                          fontSize: 18,
                          color: transportEvaluation.audit.weiszPrater.passesCriterion
                            ? "#047857"
                            : "#dc2626",
                        }}
                      >
                        {formatNum(transportEvaluation.audit.weiszPrater.cWp, 3)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {transportEvaluation.audit.weiszPrater.passesCriterion
                          ? "✓ No severe pore limit"
                          : "⚠ Pore diffusion limited"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Mears Mass C_M (&lt; 0.15)</span>
                      <strong
                        style={{
                          fontSize: 18,
                          color: transportEvaluation.audit.mearsMass.passesCriterion
                            ? "#047857"
                            : "#dc2626",
                        }}
                      >
                        {formatNum(transportEvaluation.audit.mearsMass.mearsMassNumber, 4)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Carberry Ca ={" "}
                        {formatNum(transportEvaluation.audit.mearsMass.carberryNumber, 4)}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Mears &amp; Anderson Heat</span>
                      <strong
                        style={{
                          fontSize: 18,
                          color:
                            transportEvaluation.audit.mearsThermal.passesCriterion &&
                            transportEvaluation.audit.mearsThermal
                              .isInternalThermalGradientAbsent !== false
                              ? "#047857"
                              : "#dc2626",
                        }}
                      >
                        {formatNum(transportEvaluation.audit.mearsThermal.mearsThermalNumber, 3)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        ΔT_film ={" "}
                        {formatNum(transportEvaluation.audit.mearsThermal.estimatedFilmDeltaTK, 2)}{" "}
                        K · Prater ΔT_max ={" "}
                        {formatNum(transportEvaluation.audit.mearsThermal.praterMaxDeltaTK, 2)} K
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>Hatta Ha &amp; Enhancement E</span>
                      <strong
                        style={{
                          fontSize: 18,
                          color: transportEvaluation.gasLiquid.isMassTransferStarved
                            ? "#d97706"
                            : "#047857",
                        }}
                      >
                        Ha = {formatNum(transportEvaluation.gasLiquid.hattaNumber, 3)}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        E = {formatNum(transportEvaluation.gasLiquid.enhancementFactorE, 2)} · C_A* ={" "}
                        {(
                          transportEvaluation.gasLiquid.equilibriumConcentrationAMolPerL * 1000
                        ).toFixed(2)}{" "}
                        mM
                      </span>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      background:
                        transportEvaluation.audit.isIntrinsicKineticsValid &&
                        !transportEvaluation.gasLiquid.isMassTransferStarved
                          ? "rgba(16,185,129,0.10)"
                          : "rgba(245,158,11,0.12)",
                      border:
                        transportEvaluation.audit.isIntrinsicKineticsValid &&
                        !transportEvaluation.gasLiquid.isMassTransferStarved
                          ? "1px solid rgba(16,185,129,0.28)"
                          : "1px solid rgba(245,158,11,0.38)",
                      fontSize: 12,
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                    }}
                  >
                    <strong>
                      Pellet Audit:{" "}
                      {transportEvaluation.audit.isIntrinsicKineticsValid
                        ? "✓ All 4 Weisz-Prater / Mears / Anderson Criteria Pass (Intrinsic Kinetics Valid)"
                        : `⚠ Transport Falsification Active: ${transportEvaluation.audit.limitingMechanisms.join(", ")}`}
                    </strong>
                    <div>
                      <strong>
                        Gas-Liquid Regime:{" "}
                        {CONTROLLING_REGIME_LABELS[transportEvaluation.gasLiquid.controllingRegime]}
                      </strong>{" "}
                      — {transportEvaluation.gasLiquid.diagnosticSummary}
                    </div>
                  </div>

                  <img
                    alt="Thiele modulus versus catalyst effectiveness factor curve"
                    data-testid="transport-thiele-svg-img"
                    src={encodeSvgDataUri(transportEvaluation.svg)}
                    style={{ width: "100%", height: "auto", borderRadius: 10, display: "block" }}
                  />
                </>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 4: Adiabatic Calorimetry ΔT_ad, MTSR, TD24 & Stoessel    */}
          {/* ================================================================ */}
          {activeTab === "calorimetry-stoessel" && (
            <div style={SUB_PANEL_STYLE} data-testid="subpanel-calorimetry-stoessel">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#1e40af" }}>
                  Calorimetry &amp; Runaway Presets:
                </span>
                {CALORIMETRY_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`calorimetry-preset-${p.id}`}
                    onClick={() => loadCalPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        calPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.20)",
                      background: calPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: calPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: calPresetId === p.id ? 630 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                  gap: 10,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Process Temp T_p (°C)</span>
                  <input
                    type="number"
                    step="5"
                    style={INPUT_STYLE}
                    value={processTempC}
                    onChange={(e) => setProcessTempC(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Technical Limit MTT (°C)</span>
                  <input
                    type="number"
                    step="5"
                    style={INPUT_STYLE}
                    value={mttC}
                    onChange={(e) => setMttC(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Synthesis ΔH_rxn (kJ/mol ≤ 0)</span>
                  <input
                    type="number"
                    max={0}
                    step="5"
                    style={INPUT_STYLE}
                    value={rxnEnthalpyKJ}
                    onChange={(e) => setRxnEnthalpyKJ(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Limiting C_0 (mol/L)</span>
                  <input
                    type="number"
                    min={0}
                    step="0.1"
                    style={INPUT_STYLE}
                    value={calConcM}
                    onChange={(e) => setCalConcM(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Mixture Density ρ (kg/L)</span>
                  <input
                    type="number"
                    min={0.2}
                    step="0.05"
                    style={INPUT_STYLE}
                    value={calDensityKgL}
                    onChange={(e) => setCalDensityKgL(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Specific Heat c_p [J/(kg·K)]</span>
                  <input
                    type="number"
                    min={200}
                    step="50"
                    style={INPUT_STYLE}
                    value={calCpJPerKgK}
                    onChange={(e) => setCalCpJPerKgK(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Thermal Accumulation X_ac (0–1)</span>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step="0.05"
                    style={INPUT_STYLE}
                    value={accumulationFrac}
                    onChange={(e) => setAccumulationFrac(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Thermal Inertia Φ (≥ 1)</span>
                  <input
                    type="number"
                    min={1}
                    step="0.02"
                    style={INPUT_STYLE}
                    value={phiFactorStr}
                    onChange={(e) => setPhiFactorStr(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Decomp. E_a (kJ/mol)</span>
                  <input
                    type="number"
                    min={20}
                    step="5"
                    style={INPUT_STYLE}
                    value={decompEaKJ}
                    onChange={(e) => setDecompEaKJ(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Decomp. q_ref (W/kg)</span>
                  <input
                    type="number"
                    min={0.01}
                    step="0.5"
                    style={INPUT_STYLE}
                    value={refPowerWKg}
                    onChange={(e) => setRefPowerWKg(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Decomp. T_ref (°C)</span>
                  <input
                    type="number"
                    step="5"
                    style={INPUT_STYLE}
                    value={refTempC}
                    onChange={(e) => setRefTempC(e.target.value)}
                  />
                </label>
              </div>

              {!calorimetryEvaluation.ok ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.30)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  Calorimetry &amp; Stoessel validation notice: {calorimetryEvaluation.error}
                </div>
              ) : (
                <>
                  {(() => {
                    const s = calorimetryEvaluation.safety;
                    const theme = STOESSEL_CLASS_THEME[s.hazardClass];
                    return (
                      <>
                        <div
                          data-testid="stoessel-hazard-banner"
                          style={{
                            padding: "11px 14px",
                            borderRadius: 11,
                            background: theme.badgeBg,
                            border: `1px solid ${theme.badgeBorder}`,
                            color: theme.badgeColor,
                            display: "flex",
                            flexDirection: "column",
                            gap: 5,
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              flexWrap: "wrap",
                              gap: 8,
                            }}
                          >
                            <strong style={{ fontSize: 13.5 }}>{theme.title}</strong>
                            <span
                              style={{
                                fontFamily: "ui-monospace, SFMono-Regular, monospace",
                                fontSize: 12,
                                fontWeight: 700,
                              }}
                            >
                              Hierarchy: {s.criticality.temperatureHierarchy}
                            </span>
                          </div>
                          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: "#1e293b" }}>
                            {s.criticality.recommendedSafetyMeasures.map((rec, i) => (
                              <li key={i}>{rec}</li>
                            ))}
                          </ul>
                        </div>

                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                            gap: 10,
                          }}
                        >
                          <div style={KPI_TILE_STYLE}>
                            <span style={{ fontSize: 11, color: "#64748b" }}>
                              Adiabatic Rise ΔT_ad
                            </span>
                            <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                              {s.deltaTAdK.toFixed(1)} K
                            </strong>
                            <span style={{ fontSize: 11, color: "#475569" }}>
                              Severity: {s.deltaTAdSeverity.toUpperCase()} · ARC Φ_ref ={" "}
                              {calorimetryEvaluation.arcCellReference.phiFactor.toFixed(2)}
                            </span>
                          </div>

                          <div style={KPI_TILE_STYLE}>
                            <span style={{ fontSize: 11, color: "#64748b" }}>
                              Synthesis Peak MTSR
                            </span>
                            <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                              {s.mtsr.mtsrC.toFixed(1)} °C
                            </strong>
                            <span style={{ fontSize: 11, color: "#475569" }}>
                              Accum. Rise X_ac·ΔT_ad = {s.mtsr.accumulatedDeltaTAdK.toFixed(1)} K
                            </span>
                          </div>

                          <div style={KPI_TILE_STYLE}>
                            <span style={{ fontSize: 11, color: "#64748b" }}>
                              Decomp. T_D24 &amp; T_D8
                            </span>
                            <strong style={{ fontSize: 18, color: "#047857" }}>
                              {s.td24C.toFixed(1)} °C
                            </strong>
                            <span style={{ fontSize: 11, color: "#475569" }}>
                              T_D8 = {s.td8C !== undefined ? `${s.td8C.toFixed(1)} °C` : "—"} ·
                              Margin: {s.criticality.marginsK.mtsrToTd24K.toFixed(1)} K
                            </span>
                          </div>

                          <div style={KPI_TILE_STYLE}>
                            <span style={{ fontSize: 11, color: "#64748b" }}>
                              TMR_ad at MTSR
                            </span>
                            <strong
                              style={{
                                fontSize: 18,
                                color:
                                  s.tmrAdAtMtsr && s.tmrAdAtMtsr.tmrAdHours < 24
                                    ? "#dc2626"
                                    : "#047857",
                              }}
                            >
                              {s.tmrAdAtMtsr ? `${formatNum(s.tmrAdAtMtsr.tmrAdHours, 2)} h` : "—"}
                            </strong>
                            <span style={{ fontSize: 11, color: "#475569" }}>
                              Max Safe X_ac ≤{" "}
                              {s.criticality.maxSafeAccumulationFractionForTd24 !== undefined
                                ? `${(
                                    s.criticality.maxSafeAccumulationFractionForTd24 * 100
                                  ).toFixed(1)}%`
                                : "—"}
                            </span>
                          </div>
                        </div>

                        <img
                          alt="Stoessel thermal runaway temperature hierarchy bar ladder"
                          data-testid="stoessel-ladder-svg-img"
                          src={encodeSvgDataUri(calorimetryEvaluation.svg)}
                          style={{
                            width: "100%",
                            height: "auto",
                            borderRadius: 10,
                            display: "block",
                          }}
                        />
                      </>
                    );
                  })()}
                </>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 5: Microflow Photoreactor & Faraday Electrosynthesis     */}
          {/* ================================================================ */}
          {activeTab === "photo-electro-scaleup" && (
            <div style={SUB_PANEL_STYLE} data-testid="subpanel-photo-electro-scaleup">
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#1e40af" }}>
                  Photo &amp; Electro Scale-Up Presets:
                </span>
                {PHOTO_ELECTRO_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`photo-electro-preset-${p.id}`}
                    onClick={() => loadPePreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        pePresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.20)",
                      background: pePresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: pePresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: pePresetId === p.id ? 630 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* Part 5A: Microflow Photoreactor Beer-Lambert Penetration */}
              <strong style={{ fontSize: 12.5, color: "#1e3a8a" }}>
                A. Microflow vs Batch Photoreactor Beer-Lambert Penetration &amp; Photon Flux Scale-Up
              </strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 9,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Wavelength λ (nm)</span>
                  <input
                    type="number"
                    min={200}
                    max={1100}
                    step="5"
                    style={INPUT_STYLE}
                    value={wavelengthNm}
                    onChange={(e) => setWavelengthNm(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Catalyst ε [M⁻¹·cm⁻¹]</span>
                  <input
                    type="number"
                    min={1}
                    step="100"
                    style={INPUT_STYLE}
                    value={epsilonMolarCm}
                    onChange={(e) => setEpsilonMolarCm(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Catalyst Conc. (mM)</span>
                  <input
                    type="number"
                    min={0.01}
                    step="0.2"
                    style={INPUT_STYLE}
                    value={chromophoreConcMm}
                    onChange={(e) => setChromophoreConcMm(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Substrate Conc. (M)</span>
                  <input
                    type="number"
                    min={0.001}
                    step="0.02"
                    style={INPUT_STYLE}
                    value={photoSubConcM}
                    onChange={(e) => setPhotoSubConcM(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Campaign Vol. (mL)</span>
                  <input
                    type="number"
                    min={1}
                    step="25"
                    style={INPUT_STYLE}
                    value={campaignVolMl}
                    onChange={(e) => setCampaignVolMl(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Photon Eq. (einstein/mol)</span>
                  <input
                    type="number"
                    min={0.1}
                    step="0.2"
                    style={INPUT_STYLE}
                    value={targetPhotonEq}
                    onChange={(e) => setTargetPhotonEq(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Batch Flask ID (cm) / P (W)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0.5}
                      step="0.5"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={batchDiamCm}
                      onChange={(e) => setBatchDiamCm(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0.5}
                      step="2"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={batchPowerW}
                      onChange={(e) => setBatchPowerW(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>PFA/FEP Tubing ID (mm)</span>
                  <select
                    style={INPUT_STYLE}
                    value={microflowIdMm}
                    onChange={(e) => setMicroflowIdMm(e.target.value)}
                  >
                    {STANDARD_MICROFLOW_TUBING_IDS_MM.map((idMm) => (
                      <option key={idMm} value={String(idMm)}>
                        {idMm.toFixed(2)} mm ID
                      </option>
                    ))}
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Flow Coil (mL) / LED (W)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0.5}
                      step="1"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={microflowCoilMl}
                      onChange={(e) => setMicroflowCoilMl(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0.5}
                      step="2"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={microflowPowerW}
                      onChange={(e) => setMicroflowPowerW(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Inner-Filter ε / Conc (M)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0}
                      step="20"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={competitorEps}
                      onChange={(e) => setCompetitorEps(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.02"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={competitorConc}
                      onChange={(e) => setCompetitorConc(e.target.value)}
                    />
                  </div>
                </label>
              </div>

              {!photoEvaluation.ok ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.30)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  Photoreactor validation notice: {photoEvaluation.error}
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Optical Depths l_90 / l_99
                      </span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {photoEvaluation.comparison.batch.optics.l99Mm.toFixed(2)} mm
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        l_90 = {photoEvaluation.comparison.batch.optics.l90Mm.toFixed(2)} mm · Max
                        No-Dark ID ≤{" "}
                        {photoEvaluation.comparison.microflow.optics.recommendedMicroflowIdMm.toFixed(
                          2,
                        )}{" "}
                        mm
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Dark-Zone Volume (Batch → Flow)
                      </span>
                      <strong style={{ fontSize: 18, color: "#047857" }}>
                        {(
                          photoEvaluation.comparison.batch.optics.volumetricDarkZoneFraction * 100
                        ).toFixed(1)}
                        % →{" "}
                        {(
                          photoEvaluation.comparison.microflow.optics.volumetricDarkZoneFraction *
                          100
                        ).toFixed(1)}
                        %
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Productive capture:{" "}
                        {(
                          photoEvaluation.comparison.microflow.optics.productiveAbsorbedFraction *
                          100
                        ).toFixed(1)}
                        %
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Flow Residence τ &amp; Pump Q
                      </span>
                      <strong style={{ fontSize: 18, color: "#1d4ed8" }}>
                        {photoEvaluation.microflowDetailed.flowResidenceTimeMin.toFixed(2)} min
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Q = {photoEvaluation.microflowDetailed.recommendedFlowRateMlPerMin.toFixed(2)}{" "}
                        mL/min
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Microflow Productivity
                      </span>
                      <strong style={{ fontSize: 18, color: "#047857" }}>
                        {photoEvaluation.microflowDetailed.massProductivityGPerDay !== null
                          ? `${photoEvaluation.microflowDetailed.massProductivityGPerDay.toFixed(1)} g/day`
                          : `${photoEvaluation.microflowDetailed.molarProductivityMmolPerHour.toFixed(1)} mmol/h`}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {photoEvaluation.comparison.productivityGainFactor.toFixed(2)}× vs batch
                        flask
                      </span>
                    </div>
                  </div>

                  <div
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      background: "rgba(37,99,235,0.08)",
                      border: "1px solid rgba(37,99,235,0.22)",
                      fontSize: 12,
                    }}
                  >
                    <strong>Scale-Up Diagnosis:</strong> {photoEvaluation.comparison.recommendation}
                  </div>

                  <img
                    alt="Beer-Lambert spatial irradiance decay profile batch versus microflow"
                    data-testid="photo-beer-lambert-svg-img"
                    src={encodeSvgDataUri(photoEvaluation.svg)}
                    style={{ width: "100%", height: "auto", borderRadius: 10, display: "block" }}
                  />
                </>
              )}

              {/* Part 5B: Preparative Electrosynthesis Constant-Current & Faraday Scale-Up */}
              <strong style={{ fontSize: 12.5, color: "#1e3a8a", marginTop: 6 }}>
                B. Preparative Electrosynthesis Faraday Planner &amp; Constant-Current-Density (j = const) Scale-Up
              </strong>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 9,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Discovery Sub. (mmol)</span>
                  <input
                    type="number"
                    min={0.01}
                    step="0.1"
                    style={INPUT_STYLE}
                    value={electroSubMmol}
                    onChange={(e) => setElectroSubMmol(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>Electrons z / Charge (F/mol)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={1}
                      step="1"
                      style={{ ...INPUT_STYLE, width: "45%" }}
                      value={electronsZ}
                      onChange={(e) => setElectronsZ(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0.1}
                      step="0.1"
                      style={{ ...INPUT_STYLE, width: "55%" }}
                      value={chargeEqF}
                      onChange={(e) => setChargeEqF(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Current I (mA) / Area (cm²)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0.1}
                      step="1"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={currentMa}
                      onChange={(e) => setCurrentMa(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0.1}
                      step="0.2"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={electrodeArea}
                      onChange={(e) => setElectrodeArea(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Supporting Electrolyte</span>
                  <select
                    style={INPUT_STYLE}
                    value={electrolyteId}
                    onChange={(e) => setElectrolyteId(e.target.value as SupportingElectrolyteId)}
                  >
                    {(Object.keys(SUPPORTING_ELECTROLYTE_CATALOG) as SupportingElectrolyteId[]).map(
                      (id) => (
                        <option key={id} value={id}>
                          {id} ({SUPPORTING_ELECTROLYTE_CATALOG[id].molarMassGPerMol.toFixed(1)}{" "}
                          g/mol)
                        </option>
                      ),
                    )}
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Salt Conc (M) / Vol (mL)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0.005}
                      step="0.02"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={electrolyteConcM}
                      onChange={(e) => setElectrolyteConcM(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0.5}
                      step="1"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={electroVolMl}
                      onChange={(e) => setElectroVolMl(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Isolated Yield (%) / U (V)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="2"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={isolatedYieldPct}
                      onChange={(e) => setIsolatedYieldPct(e.target.value)}
                    />
                    <input
                      type="number"
                      min={0.5}
                      step="0.2"
                      style={{ ...INPUT_STYLE, width: "50%" }}
                      value={cellVoltageV}
                      onChange={(e) => setCellVoltageV(e.target.value)}
                    />
                  </div>
                </label>

                <label style={LABEL_STYLE}>
                  <span>Target Scale-Up (mmol)</span>
                  <input
                    type="number"
                    min={0.1}
                    step="5"
                    style={INPUT_STYLE}
                    value={targetScaleMmol}
                    onChange={(e) => setTargetScaleMmol(e.target.value)}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  <span>j = const Scale Strategy</span>
                  <select
                    style={INPUT_STYLE}
                    value={scaleStrategy}
                    onChange={(e) =>
                      setScaleStrategy(e.target.value as PhotoElectroPreset["scaleStrategy"])
                    }
                  >
                    <option value="proportional_area_numbering_up">
                      Numbering-Up (A ∝ Scale, Fixed Time)
                    </option>
                    <option value="fixed_target_electrode_area">
                      Fixed Target Electrode Area (cm²)
                    </option>
                    <option value="duration_constrained_electrode_sizing">
                      Max Duration Constraint (min)
                    </option>
                  </select>
                </label>

                {scaleStrategy === "fixed_target_electrode_area" && (
                  <label style={LABEL_STYLE}>
                    <span>Scaled Area A (cm²)</span>
                    <input
                      type="number"
                      min={0.5}
                      step="2"
                      style={INPUT_STYLE}
                      value={fixedScaleArea}
                      onChange={(e) => setFixedScaleArea(e.target.value)}
                    />
                  </label>
                )}

                {scaleStrategy === "duration_constrained_electrode_sizing" && (
                  <label style={LABEL_STYLE}>
                    <span>Max Time t_max (min)</span>
                    <input
                      type="number"
                      min={5}
                      step="15"
                      style={INPUT_STYLE}
                      value={maxScaleDuration}
                      onChange={(e) => setMaxScaleDuration(e.target.value)}
                    />
                  </label>
                )}
              </div>

              {!electroEvaluation.ok ? (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    background: "rgba(239,68,68,0.10)",
                    border: "1px solid rgba(239,68,68,0.30)",
                    color: "#b91c1c",
                    fontSize: 12,
                  }}
                >
                  Electrosynthesis validation notice: {electroEvaluation.error}
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Discovery Charge &amp; Time
                      </span>
                      <strong style={{ fontSize: 17, color: "#1d4ed8" }}>
                        {electroEvaluation.discoveryPlan.formattedDuration}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Q = {electroEvaluation.discoveryPlan.appliedChargeCoulombs.toFixed(1)} C (
                        {electroEvaluation.discoveryPlan.appliedChargeMah.toFixed(1)} mAh)
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Preserved Current Density j
                      </span>
                      <strong style={{ fontSize: 17, color: "#1d4ed8" }}>
                        {electroEvaluation.scaled.preservedCurrentDensityMaPerCm2.toFixed(2)} mA/cm²
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Regime: {electroEvaluation.discoveryPlan.currentDensityRegime ?? "—"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Faradaic Efficiency (FE%)
                      </span>
                      <strong style={{ fontSize: 17, color: "#047857" }}>
                        {electroEvaluation.discoveryPlan.postRunEfficiency
                          ? `${electroEvaluation.discoveryPlan.postRunEfficiency.faradaicEfficiencyPercent.toFixed(1)}%`
                          : "—"}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Energy:{" "}
                        {electroEvaluation.discoveryPlan.energetics
                          ?.specificEnergyKwhPerKgProduct !== null &&
                        electroEvaluation.discoveryPlan.energetics
                          ?.specificEnergyKwhPerKgProduct !== undefined
                          ? `${electroEvaluation.discoveryPlan.energetics.specificEnergyKwhPerKgProduct.toFixed(2)} kWh/kg`
                          : "—"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Scaled Run ({electroEvaluation.scaled.scaleFactor.toFixed(0)}× Scale)
                      </span>
                      <strong style={{ fontSize: 17, color: "#1d4ed8" }}>
                        {(electroEvaluation.scaled.scaledPlan.appliedCurrentMa / 1000).toFixed(3)} A
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Area:{" "}
                        {formatNum(electroEvaluation.scaled.scaledPlan.electrodeAreaCm2, 1)} cm² ·{" "}
                        {electroEvaluation.scaled.scaledPlan.formattedDuration}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b" }}>
                        Scaled Electrolyte Mass
                      </span>
                      <strong style={{ fontSize: 17, color: "#0f172a" }}>
                        {electroEvaluation.scaled.scaledPlan.supportingElectrolyte
                          ? `${electroEvaluation.scaled.scaledPlan.supportingElectrolyte.weighMassG.toFixed(2)} g`
                          : "—"}
                      </strong>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {electroEvaluation.scaled.scaledPlan.supportingElectrolyte?.electrolyte.id ??
                          "—"}{" "}
                        in {formatNum(electroEvaluation.scaled.scaledPlan.reactionVolumeMl, 0)} mL
                      </span>
                    </div>
                  </div>

                  {electroEvaluation.scaled.scaledPlan.warnings.length > 0 && (
                    <div
                      data-testid="electrosynthesis-warnings-box"
                      style={{
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "rgba(245,158,11,0.13)",
                        border: "1px solid rgba(245,158,11,0.38)",
                        fontSize: 12,
                        color: "#78350f",
                      }}
                    >
                      <strong>Electrosynthesis Safety &amp; Process Warnings:</strong>
                      <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                        {electroEvaluation.scaled.scaledPlan.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
};

export default ReactorTransportAndSafetyPanel;
