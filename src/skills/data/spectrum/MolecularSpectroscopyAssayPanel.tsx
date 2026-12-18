import { useMemo, useState, type CSSProperties } from "react";
import {
  DEFAULT_EXCHANGEABLE_TOLERANCE_1H_PPM,
  DEFAULT_TOLERANCE_13C_PPM,
  DEFAULT_TOLERANCE_1H_PPM,
  SUPPORTED_FULMER_SOLVENTS,
  identifyFulmerNmrImpurities,
  lookupFulmerImpurityByPeak,
  type CarbonMultiplicityType,
  type FulmerImpurityIdentificationReport,
  type FulmerNmrSolvent,
  type MeasuredNmrPeak,
  type NmrNucleus,
} from "../../../shared/scientific-engines/spectroscopy/nmrFulmerResidualImpurity";
import {
  QNMR_CERTIFIED_STANDARDS,
  computeQnmrInternalStandardAssay,
  computeSteadyStateMagnetizationFraction,
  formatQnmrAssayMarkdown,
  listQnmrReferenceStandards,
  type QnmrAssayResult,
  type QnmrReporterSignalInput,
  type QnmrStandardId,
} from "../../../shared/scientific-engines/spectroscopy/qnmrInternalStandardAssay";
import {
  NUCLIDE_MASSES_U,
  applyIsotopicPresetToBond,
  assignVibrationalPeaks,
  auditObservedIsotopicShift,
  predictHookeIsotopicShift,
  type BandShape,
  type HookeIsotopicShiftResult,
  type IsotopicShiftAuditResult,
  type IsotopicSubstitutionPreset,
  type NuclideSymbol,
  type ObservedVibrationalPeak,
  type SpectroscopyTechnique,
  type VibrationalSpectrumAssignmentResult,
} from "../../../shared/scientific-engines/spectroscopy/ftirVibrationalHookeAssigner";
import {
  FREE_ELECTRON_G,
  analyzeAnisotropicGTensor,
  analyzeSingleLineCwEprSpectrum,
  computeEprGFactor,
  matchSpinTrapHyperfine,
  simulateFirstDerivativeEprSpectrum,
  type AnisotropicGTensorAnalysis,
  type CwEprSimulationResult,
  type EprGFactorResult,
  type HyperfineCouplingUnit,
  type MagneticFieldUnit,
  type SingleLineCwEprAnalysis,
  type SpinTrapMatchResult,
} from "../../../shared/scientific-engines/spectroscopy/eprSpinTrapGValue";
import {
  analyzeSternVolmerQuenching,
  computeBiExponentialLifetimeMetrics,
  fitMonoExponentialTcspcTail,
  type BiExponentialLifetimeInput,
  type BiExponentialLifetimeResult,
  type SternVolmerPoint,
  type SternVolmerResult,
  type TcspcTracePoint,
} from "../../../shared/scientific-engines/spectroscopy/plSternVolmerTcspcDecay";

export type MolecularSpectroscopySubTab =
  | "fulmer-nmr"
  | "qnmr-assay"
  | "ftir-hooke"
  | "epr-spintrap"
  | "pl-tcspc";

export interface MolecularSpectroscopyAssayPanelProps {
  /** Initial active sub-tab (defaults to "fulmer-nmr"). */
  readonly initialTab?: MolecularSpectroscopySubTab;
  /** Whether the collapsible Liquid Glass workbench starts collapsed (defaults to false). */
  readonly defaultCollapsed?: boolean;
  /** Optional active sample display label from `/spectrum`. */
  readonly activeSampleName?: string;
  /** Optional dismiss callback when mounted as a dockable workbench. */
  readonly onDismiss?: () => void;
}

/* ============================================================================
 * XML / SVG Safe Escaping & Data-URI Helper
 * ============================================================================ */

function escapeSvgXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function toSvgDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

/* ============================================================================
 * CSV / TSV Parsers for All 5 Sub-Tabs
 * ============================================================================ */

const VALID_CARBON_TYPES = new Set<CarbonMultiplicityType>(["CH3", "CH2", "CH", "C"]);
const VALID_BAND_SHAPES = new Set<BandShape>(["sharp", "broad", "medium", "doublet"]);

/**
 * Parses multi-row CSV/TSV 1H NMR peak list:
 *   `shiftPpm, multiplicity, integral, label`
 */
export function parseFulmer1HPeaksText(raw: string): MeasuredNmrPeak[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const peaks: MeasuredNmrPeak[] = [];

  for (const line of lines) {
    const cols = line.split(/[\t,;]+/).map((c) => c.trim());
    const shiftPpm = Number(cols[0]);
    if (!Number.isFinite(shiftPpm)) {
      continue;
    }
    const multCandidate = cols[1] && cols[1].length > 0 ? cols[1] : undefined;
    const integralNum = cols[2] !== undefined && cols[2] !== "" ? Number(cols[2]) : Number.NaN;
    const label = cols[3] && cols[3].length > 0 ? cols[3] : undefined;

    peaks.push({
      shiftPpm,
      ...(multCandidate !== undefined ? { multiplicity: multCandidate } : {}),
      ...(Number.isFinite(integralNum) && integralNum > 0 ? { integral: integralNum } : {}),
      ...(label !== undefined ? { label } : {}),
    });
  }
  return peaks;
}

/**
 * Parses multi-row CSV/TSV 13C NMR peak list:
 *   `shiftPpm, carbonType(CH3|CH2|CH|C), label`
 */
export function parseFulmer13CPeaksText(raw: string): MeasuredNmrPeak[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const peaks: MeasuredNmrPeak[] = [];

  for (const line of lines) {
    const cols = line.split(/[\t,;]+/).map((c) => c.trim());
    const shiftPpm = Number(cols[0]);
    if (!Number.isFinite(shiftPpm)) {
      continue;
    }
    const rawType = cols[1]?.toUpperCase() as CarbonMultiplicityType | undefined;
    const carbonType = rawType && VALID_CARBON_TYPES.has(rawType) ? rawType : undefined;
    const label =
      carbonType !== undefined
        ? cols[2] && cols[2].length > 0
          ? cols[2]
          : undefined
        : cols[1] && cols[1].length > 0
          ? cols[1]
          : undefined;

    peaks.push({
      shiftPpm,
      ...(carbonType !== undefined ? { carbonType } : {}),
      ...(label !== undefined ? { label } : {}),
    });
  }
  return peaks;
}

/**
 * Parses multi-row CSV/TSV qNMR analyte reporter signals:
 *   `label, protonCount, integral, shiftPpm, t1Seconds`
 */
export function parseQnmrReporterSignalsText(raw: string): QnmrReporterSignalInput[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const signals: QnmrReporterSignalInput[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const cols = lines[i]!.split(/[\t,;]+/).map((c) => c.trim());
    if (cols.length < 3) {
      continue;
    }
    const label = cols[0] || `Reporter-${i + 1}`;
    const protonCount = Number(cols[1]);
    const integral = Number(cols[2]);
    if (!Number.isFinite(protonCount) || protonCount <= 0 || !Number.isFinite(integral) || integral < 0) {
      continue;
    }
    const shiftVal = cols[3] !== undefined && cols[3] !== "" ? Number(cols[3]) : Number.NaN;
    const t1Val = cols[4] !== undefined && cols[4] !== "" ? Number(cols[4]) : Number.NaN;

    signals.push({
      label,
      protonCount,
      integral,
      ...(Number.isFinite(shiftVal) ? { chemicalShiftPpm: shiftVal } : {}),
      ...(Number.isFinite(t1Val) && t1Val > 0 ? { t1Seconds: t1Val } : {}),
    });
  }
  return signals;
}

/**
 * Parses multi-row CSV/TSV FTIR / Raman peak list:
 *   `wavenumberCm1, intensity(strong|medium|weak|0..100), shape(sharp|broad|medium|doublet), label`
 */
export function parseObservedVibrationalPeaksText(raw: string): ObservedVibrationalPeak[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const peaks: ObservedVibrationalPeak[] = [];

  for (const line of lines) {
    const cols = line.split(/[\t,;]+/).map((c) => c.trim());
    const wavenumberCm1 = Number(cols[0]);
    if (!Number.isFinite(wavenumberCm1) || wavenumberCm1 <= 0) {
      continue;
    }
    let intensity: ObservedVibrationalPeak["intensity"];
    const rawInt = cols[1]?.toLowerCase();
    if (rawInt === "strong" || rawInt === "medium" || rawInt === "weak") {
      intensity = rawInt;
    } else if (rawInt !== undefined && rawInt !== "") {
      const numInt = Number(rawInt);
      if (Number.isFinite(numInt) && numInt >= 0) {
        intensity = numInt;
      }
    }

    const rawShape = cols[2]?.toLowerCase() as BandShape | undefined;
    const shape = rawShape && VALID_BAND_SHAPES.has(rawShape) ? rawShape : undefined;
    const label = cols[3] && cols[3].length > 0 ? cols[3] : undefined;

    peaks.push({
      wavenumberCm1,
      ...(intensity !== undefined ? { intensity } : {}),
      ...(shape !== undefined ? { shape } : {}),
      ...(label !== undefined ? { label } : {}),
    });
  }
  return peaks;
}

/**
 * Parses multi-row CSV/TSV experimental CW-EPR field sweep:
 *   `fieldMt, dYdB`
 */
export function parseCwEprSweepText(raw: string): { fieldMt: number[]; dYdB: number[] } | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const fieldMt: number[] = [];
  const dYdB: number[] = [];

  for (const line of lines) {
    const cols = line.split(/[\t,;\s]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) {
      continue;
    }
    const b = Number(cols[0]);
    const y = Number(cols[1]);
    if (Number.isFinite(b) && b > 0 && Number.isFinite(y)) {
      fieldMt.push(b);
      dYdB.push(y);
    }
  }
  return fieldMt.length >= 3 ? { fieldMt, dYdB } : null;
}

/**
 * Parses multi-row CSV/TSV Stern-Volmer quenching titration data:
 *   `quencherM, intensity, lifetimeNs(optional)`
 */
export function parseSternVolmerPointsText(raw: string): SternVolmerPoint[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const points: SternVolmerPoint[] = [];

  for (const line of lines) {
    const cols = line.split(/[\t,;]+/).map((c) => c.trim());
    if (cols.length < 2) {
      continue;
    }
    const quencherM = Number(cols[0]);
    const intensity = Number(cols[1]);
    if (!Number.isFinite(quencherM) || quencherM < 0 || !Number.isFinite(intensity) || intensity <= 0) {
      continue;
    }
    const tauVal = cols[2] !== undefined && cols[2] !== "" ? Number(cols[2]) : Number.NaN;
    points.push({
      quencherM,
      intensity,
      ...(Number.isFinite(tauVal) && tauVal > 0 ? { lifetimeNs: tauVal } : {}),
    });
  }
  return points;
}

/**
 * Parses multi-row CSV/TSV TCSPC photon-counting decay histogram:
 *   `timeNs, counts`
 */
export function parseTcspcTraceText(raw: string): TcspcTracePoint[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  const trace: TcspcTracePoint[] = [];

  for (const line of lines) {
    const cols = line.split(/[\t,;]+/).map((c) => c.trim());
    if (cols.length < 2) {
      continue;
    }
    const timeNs = Number(cols[0]);
    const counts = Number(cols[1]);
    if (Number.isFinite(timeNs) && timeNs >= 0 && Number.isFinite(counts)) {
      trace.push({ timeNs, counts });
    }
  }
  return trace;
}

/* ============================================================================
 * Pure SVG Chart Builders (Rendered Strictly via <img src="data:image/svg+xml..." />)
 * ============================================================================ */

export function buildFulmerNmrSvg(
  peaks1H: readonly MeasuredNmrPeak[],
  report: FulmerImpurityIdentificationReport,
): string {
  const width = 640;
  const height = 220;
  const padL = 48;
  const padR = 24;
  const padT = 26;
  const padB = 40;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxPpm = Math.max(10.0, ...peaks1H.map((p) => p.shiftPpm + 0.5));
  const minPpm = Math.min(0.0, ...peaks1H.map((p) => p.shiftPpm - 0.3));
  const span = Math.max(1.0, maxPpm - minPpm);

  // NMR convention: high ppm on the left, 0 ppm on the right
  const xForPpm = (ppm: number): number => padL + ((maxPpm - ppm) / span) * plotW;

  const lockIndices = new Set(
    report.residualSolventMatches.filter((m) => m.nucleus === "1H").map((m) => m.peakIndex),
  );
  const peakAssignment = new Map<number, string>();
  for (const imp of report.primaryAssignedImpurities) {
    for (const m of imp.matched1H) {
      peakAssignment.set(m.peakIndex, `${imp.impurityId} (${m.assignment})`);
    }
  }

  const maxIntegral = Math.max(
    1,
    ...peaks1H.map((p) => (p.integral !== undefined && p.integral > 0 ? p.integral : 0.6)),
  );

  const ticks: string[] = [];
  const step = span > 12 ? 2 : 1;
  for (let p = Math.ceil(minPpm); p <= Math.floor(maxPpm); p += step) {
    const x = xForPpm(p);
    ticks.push(
      `<line x1="${x.toFixed(1)}" y1="${(padT + plotH).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(padT + plotH + 5).toFixed(1)}" stroke="#64748b" stroke-width="1" />`,
      `<text x="${x.toFixed(1)}" y="${(padT + plotH + 18).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="#475569" font-family="system-ui, sans-serif">${p}</text>`,
    );
  }

  const sticks = peaks1H.map((pk, idx) => {
    const x = xForPpm(pk.shiftPpm);
    const rawH = ((pk.integral !== undefined && pk.integral > 0 ? pk.integral : 0.55 * maxIntegral) / maxIntegral) * (plotH - 24);
    const h = Math.max(18, Math.min(plotH - 18, rawH));
    const yTop = padT + plotH - h;
    const isLock = lockIndices.has(idx);
    const impTag = peakAssignment.get(idx);
    const color = isLock ? "#64748b" : impTag ? "#2563eb" : "#d97706";
    const tagText = isLock ? `${report.solvent} lock` : impTag ?? "Unexplained";

    return [
      `<line x1="${x.toFixed(1)}" y1="${(padT + plotH).toFixed(1)}" x2="${x.toFixed(1)}" y2="${yTop.toFixed(1)}" stroke="${color}" stroke-width="2.4" stroke-linecap="round" />`,
      `<circle cx="${x.toFixed(1)}" cy="${yTop.toFixed(1)}" r="3.2" fill="${color}" />`,
      `<text x="${x.toFixed(1)}" y="${Math.max(15, yTop - 6).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${color}" font-weight="600" font-family="system-ui, sans-serif">${escapeSvgXml(tagText)}</text>`,
    ].join("");
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" rx="12" fill="#f8fafc" />`,
    `<text x="${padL}" y="17" font-size="11.5" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Fulmer 1H NMR Trace Impurity Stick Map (${escapeSvgXml(report.solvent)})</text>`,
    `<text x="${width - padR}" y="17" text-anchor="end" font-size="10" fill="#475569" font-family="system-ui, sans-serif">Blue: Assigned Impurity · Slate: Lock Solvent · Amber: Analyte/Other</text>`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1.2" />`,
    ticks.join(""),
    sticks.join(""),
    `<text x="${padL + plotW / 2}" y="${height - 5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">1H Chemical Shift δ (ppm)</text>`,
    `</svg>`,
  ].join("");
}

export function buildQnmrRelaxationRecoverySvg(result: QnmrAssayResult): string {
  const width = 640;
  const height = 220;
  const padL = 52;
  const padR = 24;
  const padT = 28;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const audit = result.recycleDelayAudit;
  const maxT1 = audit.maxT1Seconds ?? 4.0;
  const flipDeg = audit.pulseFlipAngleDeg ?? 90;
  const curRecycle = audit.totalRecycleTimeSeconds ?? 5 * maxT1;
  const maxTime = Math.max(8 * maxT1, curRecycle * 1.15, 10);

  const xForT = (t: number): number => padL + (Math.min(maxTime, Math.max(0, t)) / maxTime) * plotW;
  const yForPct = (pct: number): number => padT + plotH - (Math.min(100, Math.max(0, pct)) / 100) * plotH;

  const points: string[] = [];
  const steps = 80;
  for (let i = 1; i <= steps; i += 1) {
    const t = (i / steps) * maxTime;
    const pct = computeSteadyStateMagnetizationFraction(t, maxT1, flipDeg) * 100;
    points.push(`${xForT(t).toFixed(1)},${yForPct(pct).toFixed(1)}`);
  }

  const req5 = 5 * maxT1;
  const req7 = 7 * maxT1;
  const curPct = computeSteadyStateMagnetizationFraction(Math.max(0.05, curRecycle), maxT1, flipDeg) * 100;
  const x5 = xForT(req5);
  const x7 = xForT(req7);
  const xCur = xForT(curRecycle);
  const yCur = yForPct(curPct);
  const passColor = curRecycle >= req5 - 1e-6 ? "#15803d" : "#dc2626";

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" rx="12" fill="#f8fafc" />`,
    `<text x="${padL}" y="18" font-size="11.5" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Ernst Steady-State Longitudinal Recovery (T1,max = ${maxT1.toFixed(2)} s, α = ${flipDeg.toFixed(0)}°)</text>`,
    `<line x1="${padL}" y1="${yForPct(99.33).toFixed(1)}" x2="${width - padR}" y2="${yForPct(99.33).toFixed(1)}" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1" />`,
    `<line x1="${x5.toFixed(1)}" y1="${padT}" x2="${x5.toFixed(1)}" y2="${padT + plotH}" stroke="#2563eb" stroke-dasharray="4 3" stroke-width="1.3" />`,
    `<text x="${(x5 + 4).toFixed(1)}" y="${padT + 14}" font-size="9.5" fill="#1d4ed8" font-weight="600" font-family="system-ui, sans-serif">5·T1 (${req5.toFixed(1)} s)</text>`,
    `<line x1="${x7.toFixed(1)}" y1="${padT}" x2="${x7.toFixed(1)}" y2="${padT + plotH}" stroke="#0891b2" stroke-dasharray="3 3" stroke-width="1.1" />`,
    `<text x="${(x7 + 4).toFixed(1)}" y="${padT + 27}" font-size="9.5" fill="#0e7490" font-family="system-ui, sans-serif">7·T1 (${req7.toFixed(1)} s)</text>`,
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#64748b" stroke-width="1.2" />`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#64748b" stroke-width="1.2" />`,
    `<polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${points.join(" ")}" />`,
    `<circle cx="${xCur.toFixed(1)}" cy="${yCur.toFixed(1)}" r="5" fill="${passColor}" stroke="#ffffff" stroke-width="1.5" />`,
    `<text x="${Math.min(width - padR - 80, xCur + 8).toFixed(1)}" y="${Math.min(padT + plotH - 8, yCur + 14).toFixed(1)}" font-size="10" font-weight="700" fill="${passColor}" font-family="system-ui, sans-serif">d1+aq = ${curRecycle.toFixed(1)} s (${curPct.toFixed(2)}%)</text>`,
    `<text x="${padL - 8}" y="${yForPct(100) + 4}" text-anchor="end" font-size="10" fill="#475569" font-family="system-ui, sans-serif">100%</text>`,
    `<text x="${padL - 8}" y="${yForPct(50) + 4}" text-anchor="end" font-size="10" fill="#475569" font-family="system-ui, sans-serif">50%</text>`,
    `<text x="${padL - 8}" y="${yForPct(0) + 4}" text-anchor="end" font-size="10" fill="#475569" font-family="system-ui, sans-serif">0%</text>`,
    `<text x="${padL + plotW / 2}" y="${height - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Total Recycle Time T_rec = d1 + aq (s)</text>`,
    `</svg>`,
  ].join("");
}

export function buildFtirHookeSvg(
  assignment: VibrationalSpectrumAssignmentResult,
  hooke: HookeIsotopicShiftResult | null,
): string {
  const width = 640;
  const height = 220;
  const padL = 46;
  const padR = 24;
  const padT = 30;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxWn = 4000;
  const minWn = 400;

  // Standard Mid-IR convention: 4000 cm^-1 on left, 400 cm^-1 on right
  const xForWn = (wn: number): number => {
    const clamped = Math.min(maxWn, Math.max(minWn, wn));
    return padL + ((maxWn - clamped) / (maxWn - minWn)) * plotW;
  };

  const gridTicks = [4000, 3500, 3000, 2500, 2000, 1500, 1000, 400].map((wn) => {
    const x = xForWn(wn);
    return [
      `<line x1="${x.toFixed(1)}" y1="${padT + plotH}" x2="${x.toFixed(1)}" y2="${padT + plotH + 5}" stroke="#64748b" stroke-width="1" />`,
      `<text x="${x.toFixed(1)}" y="${padT + plotH + 18}" text-anchor="middle" font-size="10" fill="#475569" font-family="system-ui, sans-serif">${wn}</text>`,
    ].join("");
  });

  const sticks = assignment.peakReports.map((rep) => {
    const x = xForWn(rep.wavenumberCm1);
    const heightScale =
      rep.normalizedIntensity === "strong" ? 0.88 : rep.normalizedIntensity === "weak" ? 0.42 : 0.66;
    const yBottom = padT + plotH * heightScale;
    const color = rep.unassigned ? "#94a3b8" : "#2563eb";
    return [
      `<line x1="${x.toFixed(1)}" y1="${padT}" x2="${x.toFixed(1)}" y2="${yBottom.toFixed(1)}" stroke="${color}" stroke-width="2.2" />`,
      `<circle cx="${x.toFixed(1)}" cy="${yBottom.toFixed(1)}" r="3" fill="${color}" />`,
      `<text x="${x.toFixed(1)}" y="${Math.min(padT + plotH - 4, yBottom + 12).toFixed(1)}" text-anchor="middle" font-size="9" fill="#1e3a8a" font-weight="600" font-family="system-ui, sans-serif">${Math.round(rep.wavenumberCm1)}</text>`,
    ].join("");
  });

  let hookeOverlay = "";
  if (hooke !== null) {
    const xRef = xForWn(hooke.referenceWavenumberCm1);
    const xIso = xForWn(hooke.predictedWavenumberCm1);
    const yIso = padT + plotH * 0.78;
    hookeOverlay = [
      `<line x1="${xRef.toFixed(1)}" y1="${padT}" x2="${xRef.toFixed(1)}" y2="${yIso.toFixed(1)}" stroke="#0284c7" stroke-width="2.2" stroke-dasharray="3 2" />`,
      `<line x1="${xIso.toFixed(1)}" y1="${padT}" x2="${xIso.toFixed(1)}" y2="${yIso.toFixed(1)}" stroke="#dc2626" stroke-width="2.5" />`,
      `<circle cx="${xIso.toFixed(1)}" cy="${yIso.toFixed(1)}" r="3.6" fill="#dc2626" />`,
      `<text x="${xIso.toFixed(1)}" y="${(yIso + 13).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#dc2626" font-family="system-ui, sans-serif">ν_iso ${hooke.predictedWavenumberCm1.toFixed(1)} (${hooke.shiftCm1 >= 0 ? "+" : ""}${hooke.shiftCm1.toFixed(1)})</text>`,
    ].join("");
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" rx="12" fill="#f8fafc" />`,
    `<text x="${padL}" y="18" font-size="11.5" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Mid-IR Vibrational Transmittance Drops &amp; Hooke Isotopic Shift (4000–400 cm⁻¹)</text>`,
    `<line x1="${padL}" y1="${padT}" x2="${width - padR}" y2="${padT}" stroke="#94a3b8" stroke-width="1.2" />`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#cbd5e1" stroke-width="1" />`,
    gridTicks.join(""),
    sticks.join(""),
    hookeOverlay,
    `<text x="${padL + plotW / 2}" y="${height - 5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Wavenumber ν (cm⁻¹)</text>`,
    `</svg>`,
  ].join("");
}

export function buildCwEprDerivativeSvg(
  sim: CwEprSimulationResult,
  adductLabel: string,
): string {
  const width = 640;
  const height = 220;
  const padL = 48;
  const padR = 24;
  const padT = 28;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const bMin = sim.fieldMt[0] ?? sim.centerFieldMt - 3;
  const bMax = sim.fieldMt[sim.fieldMt.length - 1] ?? sim.centerFieldMt + 3;
  const bSpan = Math.max(1e-6, bMax - bMin);
  const maxAbsY = Math.max(1e-6, ...sim.dYdB.map((v) => Math.abs(v)));

  const xForB = (b: number): number => padL + ((b - bMin) / bSpan) * plotW;
  const midY = padT + plotH / 2;
  const yForSig = (v: number): number => midY - (v / maxAbsY) * (plotH * 0.43);

  const polyline = sim.fieldMt
    .map((b, i) => `${xForB(b).toFixed(1)},${yForSig(sim.dYdB[i]!).toFixed(1)}`)
    .join(" ");

  const maxStickW = Math.max(1, ...sim.stickPattern.lines.map((l) => l.relativeIntensity));
  const sticks = sim.stickPattern.lines
    .map((line) => {
      const x = xForB(sim.centerFieldMt + line.offsetMt);
      const h = (line.relativeIntensity / maxStickW) * 18;
      return `<line x1="${x.toFixed(1)}" y1="${(padT + plotH).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(padT + plotH - h).toFixed(1)}" stroke="#0284c7" stroke-width="2.2" />`;
    })
    .join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" rx="12" fill="#f8fafc" />`,
    `<text x="${padL}" y="18" font-size="11.5" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">CW-EPR First-Derivative dχ&apos;&apos;/dB Simulation — ${escapeSvgXml(adductLabel)} (B₀ = ${sim.centerFieldMt.toFixed(2)} mT)</text>`,
    `<line x1="${padL}" y1="${midY.toFixed(1)}" x2="${width - padR}" y2="${midY.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="4 3" stroke-width="1" />`,
    `<line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#94a3b8" stroke-width="1.2" />`,
    sticks,
    `<polyline fill="none" stroke="#1d4ed8" stroke-width="2.1" points="${polyline}" />`,
    `<text x="${padL}" y="${padT + plotH + 16}" font-size="10" fill="#475569" font-family="system-ui, sans-serif">${bMin.toFixed(2)} mT</text>`,
    `<text x="${xForB(sim.centerFieldMt).toFixed(1)}" y="${padT + plotH + 16}" text-anchor="middle" font-size="10" fill="#1e40af" font-weight="600" font-family="system-ui, sans-serif">B₀ = ${sim.centerFieldMt.toFixed(2)} mT</text>`,
    `<text x="${width - padR}" y="${padT + plotH + 16}" text-anchor="end" font-size="10" fill="#475569" font-family="system-ui, sans-serif">${bMax.toFixed(2)} mT</text>`,
    `<text x="${padL + plotW / 2}" y="${height - 5}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Magnetic Field B (mT) · Stick Ratio ${escapeSvgXml(sim.stickPattern.intensityRatioPattern)}</text>`,
    `</svg>`,
  ].join("");
}

export function buildSternVolmerAndTcspcSvg(
  sv: SternVolmerResult,
  biExp: BiExponentialLifetimeResult,
  biInput: BiExponentialLifetimeInput,
): string {
  const width = 640;
  const height = 220;
  const topY = 30;
  const plotH = 148;

  // Left sub-plot: Stern-Volmer I0/I & tau0/tau vs [Q]
  const lLeft = 44;
  const lWidth = 250;
  const maxQ = Math.max(1e-6, ...sv.ratios.map((r) => r.quencherM));
  const maxRatio = Math.max(
    1.5,
    ...sv.ratios.map((r) => Math.max(r.i0OverI, r.tau0OverTau ?? 1)),
    sv.intercept + sv.kSvPerM * maxQ,
  );
  const xForQ = (q: number): number => lLeft + (q / maxQ) * lWidth;
  const yForR = (r: number): number =>
    topY + plotH - (Math.max(0, r - 0.85) / Math.max(0.5, maxRatio - 0.85)) * plotH;

  const svLineY0 = yForR(sv.intercept);
  const svLineY1 = yForR(sv.intercept + sv.kSvPerM * maxQ);
  const svDots = sv.ratios
    .map((r) => {
      const cx = xForQ(r.quencherM).toFixed(1);
      const cy = yForR(r.i0OverI).toFixed(1);
      const tauDot =
        r.tau0OverTau !== null
          ? `<rect x="${(xForQ(r.quencherM) - 3).toFixed(1)}" y="${(yForR(r.tau0OverTau) - 3).toFixed(1)}" width="6" height="6" rx="1" fill="#0d9488" />`
          : "";
      return `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#2563eb" />${tauDot}`;
    })
    .join("");

  // Right sub-plot: Bi-exponential TCSPC log10 I(t) decay curve
  const rLeft = 356;
  const rWidth = 256;
  const maxTau = Math.max(biInput.tau1Ns, biInput.tau2Ns);
  const maxTimeNs = Math.max(5, 4.2 * maxTau);
  const iAtZero = Math.max(1e-9, biInput.a1 + biInput.a2);
  const xForTime = (t: number): number => rLeft + (t / maxTimeNs) * rWidth;
  const yForNormLog = (normVal: number): number => {
    const logVal = Math.log10(Math.max(1e-3, Math.min(1, normVal))); // [-3, 0]
    return topY + (-logVal / 3) * plotH;
  };

  const decayPts: string[] = [];
  for (let i = 0; i <= 60; i += 1) {
    const t = (i / 60) * maxTimeNs;
    const val =
      (biInput.a1 * Math.exp(-t / biInput.tau1Ns) + biInput.a2 * Math.exp(-t / biInput.tau2Ns)) /
      iAtZero;
    decayPts.push(`${xForTime(t).toFixed(1)},${yForNormLog(val).toFixed(1)}`);
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<rect width="${width}" height="${height}" rx="12" fill="#f8fafc" />`,
    // Left Title & Axes
    `<text x="${lLeft}" y="18" font-size="11" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Stern-Volmer I₀/I (●) &amp; τ₀/τ (■) vs [Q]</text>`,
    `<line x1="${lLeft}" y1="${topY}" x2="${lLeft}" y2="${topY + plotH}" stroke="#64748b" stroke-width="1.2" />`,
    `<line x1="${lLeft}" y1="${topY + plotH}" x2="${lLeft + lWidth}" y2="${topY + plotH}" stroke="#64748b" stroke-width="1.2" />`,
    `<line x1="${lLeft}" y1="${svLineY0.toFixed(1)}" x2="${lLeft + lWidth}" y2="${svLineY1.toFixed(1)}" stroke="#2563eb" stroke-dasharray="4 3" stroke-width="1.6" />`,
    svDots,
    `<text x="${lLeft + lWidth / 2}" y="${height - 8}" text-anchor="middle" font-size="10" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">[Q] (0 → ${maxQ.toPrecision(3)} M) · K_SV = ${sv.kSvPerM.toFixed(1)} M⁻¹</text>`,
    // Right Title & Axes
    `<text x="${rLeft}" y="18" font-size="11" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Bi-Exponential TCSPC Semilog Decay I(t)/I(0)</text>`,
    `<line x1="${rLeft}" y1="${topY}" x2="${rLeft}" y2="${topY + plotH}" stroke="#64748b" stroke-width="1.2" />`,
    `<line x1="${rLeft}" y1="${topY + plotH}" x2="${rLeft + rWidth}" y2="${topY + plotH}" stroke="#64748b" stroke-width="1.2" />`,
    `<polyline fill="none" stroke="#1d4ed8" stroke-width="2.3" points="${decayPts.join(" ")}" />`,
    `<text x="${rLeft + rWidth / 2}" y="${height - 8}" text-anchor="middle" font-size="10" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Time (0 → ${maxTimeNs.toFixed(1)} ns) · ⟨τ⟩_int = ${biExp.intensityAverageTauNs.toFixed(2)} ns</text>`,
    `</svg>`,
  ].join("");
}

/* ============================================================================
 * Scientific Wet-Lab Benchmark Presets for All 5 Sub-Tabs
 * ============================================================================ */

interface FulmerPreset {
  readonly id: string;
  readonly label: string;
  readonly solvent: FulmerNmrSolvent;
  readonly analyteMw: string;
  readonly analyteEq: string;
  readonly peaks1HText: string;
  readonly peaks13CText: string;
}

const FULMER_PRESETS: readonly FulmerPreset[] = [
  {
    id: "cdcl3-etoac-dcm-water",
    label: "CDCl3 Column Workup (EtOAc + DCM + H2O)",
    solvent: "CDCl3",
    analyteMw: "124.09",
    analyteEq: "1.0",
    peaks1HText: [
      "7.26, s, 0.14, CHCl3 lock",
      "5.30, s, 0.12, Residual DCM",
      "4.12, q, 0.16, EtOAc OCH2",
      "2.05, s, 0.24, EtOAc COCH3",
      "1.56, s, 0.30, Trace moisture",
      "1.26, t, 0.24, EtOAc CH3",
    ].join("\n"),
    peaks13CText: [
      "171.36, C, EtOAc carbonyl",
      "77.16, CH, CDCl3 lock",
      "60.49, CH2, EtOAc OCH2",
      "53.52, CH2, DCM",
      "21.04, CH3, EtOAc acetyl",
      "14.19, CH3, EtOAc methyl",
    ].join("\n"),
  },
  {
    id: "dmso-dmf-moisture",
    label: "DMSO-d6 Coupling Crude (DMF + H2O)",
    solvent: "DMSO-d6",
    analyteMw: "242.28",
    analyteEq: "1.0",
    peaks1HText: [
      "7.95, s, 0.10, DMF formyl",
      "3.33, br s, 0.90, H2O/HDO",
      "2.89, s, 0.30, DMF NCH3(a)",
      "2.73, s, 0.30, DMF NCH3(b)",
      "2.50, quint, 0.18, DMSO-d5 lock",
    ].join("\n"),
    peaks13CText: [
      "162.29, CH, DMF CHO",
      "39.52, CH3, DMSO-d6 lock",
      "35.75, CH3, DMF NCH3(a)",
      "30.76, CH3, DMF NCH3(b)",
    ].join("\n"),
  },
  {
    id: "cd3cn-thf-trace",
    label: "CD3CN Electrocatalysis Extract (THF + H2O)",
    solvent: "CD3CN",
    analyteMw: "180.16",
    analyteEq: "1.0",
    peaks1HText: [
      "3.64, m, 0.32, THF OCH2",
      "2.13, s, 0.40, H2O/HDO",
      "1.94, quint, 0.12, CHD2CN lock",
      "1.80, m, 0.32, THF CH2",
    ].join("\n"),
    peaks13CText: [
      "118.26, C, CD3CN nitrile",
      "68.33, CH2, THF OCH2",
      "26.27, CH2, THF CH2",
      "1.32, CH3, CD3CN methyl",
    ].join("\n"),
  },
  {
    id: "d2o-aqueous-etoac",
    label: "D2O Aqueous Biorefinery Raffinate (EtOAc + HDO)",
    solvent: "D2O",
    analyteMw: "156.09",
    analyteEq: "1.0",
    peaks1HText: [
      "4.79, s, 1.20, HDO lock",
      "4.14, q, 0.14, EtOAc OCH2",
      "2.07, s, 0.21, EtOAc COCH3",
      "1.24, t, 0.21, EtOAc CH3",
    ].join("\n"),
    peaks13CText: [
      "175.26, C, EtOAc C=O",
      "62.32, CH2, EtOAc OCH2",
      "21.15, CH3, EtOAc COCH3",
      "13.92, CH3, EtOAc CH3",
    ].join("\n"),
  },
];

interface QnmrPreset {
  readonly id: string;
  readonly label: string;
  readonly standardId: QnmrStandardId;
  readonly signalKey: string;
  readonly dispenseMode: "mass" | "volume";
  readonly stdAmount: string;
  readonly stdIntegral: string;
  readonly stdPurity: string;
  readonly stdT1: string;
  readonly analyteName: string;
  readonly analyteMw: string;
  readonly sampleMassMg: string;
  readonly limitingMmol: string;
  readonly aliquotFraction: string;
  readonly d1Seconds: string;
  readonly aqSeconds: string;
  readonly flipAngleDeg: string;
  readonly scans: string;
  readonly solvent: string;
  readonly signalsText: string;
}

const QNMR_PRESETS: readonly QnmrPreset[] = [
  {
    id: "tmb-dff-crm-purity",
    label: "TMB Certified Purity Assay (DFF in CDCl3, Passes 5·T1)",
    standardId: "1,3,5-trimethoxybenzene",
    signalKey: "aromatic_3H",
    dispenseMode: "mass",
    stdAmount: "8.40",
    stdIntegral: "3.000",
    stdPurity: "99.9",
    stdT1: "3.2",
    analyteName: "2,5-Diformylfuran (DFF)",
    analyteMw: "124.09",
    sampleMassMg: "14.80",
    limitingMmol: "",
    aliquotFraction: "1.0",
    d1Seconds: "20.0",
    aqSeconds: "4.0",
    flipAngleDeg: "90",
    scans: "32",
    solvent: "CDCl3",
    signalsText: [
      "CHO singlet, 2, 4.618, 9.86, 3.8",
      "Furan H-3/H-4, 2, 4.602, 7.33, 2.9",
    ].join("\n"),
  },
  {
    id: "ch2br2-insitu-yield-fast-scan",
    label: "CH2Br2 In-Situ Yield & Fast-Scan 5·T1 Saturation Bias",
    standardId: "dibromomethane",
    signalKey: "methylene_2H",
    dispenseMode: "volume",
    stdAmount: "7.0",
    stdIntegral: "2.000",
    stdPurity: "99.5",
    stdT1: "5.2",
    analyteName: "FDCA Dimethyl Ester Crude",
    analyteMw: "184.15",
    sampleMassMg: "",
    limitingMmol: "0.500",
    aliquotFraction: "0.20",
    d1Seconds: "2.0",
    aqSeconds: "3.0",
    flipAngleDeg: "90",
    scans: "16",
    solvent: "CDCl3",
    signalsText: [
      "Furan Ar-H, 2, 1.720, 7.22, 2.4",
      "COOCH3 singlet, 6, 5.190, 3.93, 1.9",
    ].join("\n"),
  },
  {
    id: "maleic-acid-d2o-assay",
    label: "Maleic Acid D2O Aqueous Purity & Yield",
    standardId: "maleic acid",
    signalKey: "vinyl_2H",
    dispenseMode: "mass",
    stdAmount: "6.20",
    stdIntegral: "2.000",
    stdPurity: "99.9",
    stdT1: "4.2",
    analyteName: "HMF Oxidation Intermediate",
    analyteMw: "142.11",
    sampleMassMg: "12.50",
    limitingMmol: "0.100",
    aliquotFraction: "1.0",
    d1Seconds: "24.0",
    aqSeconds: "3.5",
    flipAngleDeg: "90",
    scans: "64",
    solvent: "D2O",
    signalsText: [
      "Formyl H, 1, 1.515, 9.58, 3.9",
      "CH2OH methylene, 2, 3.018, 4.68, 2.1",
    ].join("\n"),
  },
];

interface FtirHookePreset {
  readonly id: string;
  readonly label: string;
  readonly technique: SpectroscopyTechnique;
  readonly peaksText: string;
  readonly isoPreset: IsotopicSubstitutionPreset;
  readonly refBondA: NuclideSymbol;
  readonly refBondB: NuclideSymbol;
  readonly refWavenumber: string;
  readonly chiE: string;
  readonly observedIsoWavenumber: string;
}

const FTIR_PRESETS: readonly FtirHookePreset[] = [
  {
    id: "dff-aldehyde-18o-labeling",
    label: "DFF Furan Aldehyde + 16O->18O Carbonyl Labeling",
    technique: "ftir",
    peaksText: [
      "3132, medium, sharp, Furan =C-H",
      "2822, medium, doublet, Fermi C-H high",
      "2724, medium, doublet, Fermi C-H low",
      "1688, strong, sharp, Aldehyde C=O",
      "1518, medium, sharp, Furan ring C=C",
      "1020, medium, sharp, Furan breathing",
      "785, strong, sharp, Furan OOP wag",
    ].join("\n"),
    isoPreset: "16O->18O",
    refBondA: "12C",
    refBondB: "16O",
    refWavenumber: "1688",
    chiE: "0.006",
    observedIsoWavenumber: "1647.5",
  },
  {
    id: "pt-ceo2-adsorbed-13co",
    label: "In-Situ Pt/CeO2 Adsorbed CO + 12C->13C Shift",
    technique: "ftir",
    peaksText: [
      "3650, medium, sharp, Isolated surface M-OH",
      "2072, strong, sharp, Linear atop Pt-CO",
      "1912, medium, broad, Bridged Pt2-CO",
      "1136, medium, sharp, Surface superoxo O2.-",
      "465, strong, medium, CeO2 fluorite F2g",
    ].join("\n"),
    isoPreset: "12C->13C",
    refBondA: "12C",
    refBondB: "16O",
    refWavenumber: "2072",
    chiE: "0.0062",
    observedIsoWavenumber: "2025.8",
  },
  {
    id: "alcohol-od-deuteration",
    label: "Alcohol O-H -> O-D Deuteration Exchange (H->D)",
    technique: "ftir",
    peaksText: [
      "3355, strong, broad, H-bonded O-H stretch",
      "2956, strong, medium, Alkyl CH3 asym",
      "2872, strong, medium, Alkyl CH3 sym",
      "1460, medium, medium, CH2 scissoring",
      "1368, medium, medium, In-plane O-H bend",
      "1055, strong, sharp, Primary alcohol C-O",
    ].join("\n"),
    isoPreset: "H->D",
    refBondA: "16O",
    refBondB: "1H",
    refWavenumber: "3355",
    chiE: "0.022",
    observedIsoWavenumber: "2452.0",
  },
];

interface EprPreset {
  readonly id: string;
  readonly label: string;
  readonly frequencyGHz: string;
  readonly field: string;
  readonly fieldUnit: MagneticFieldUnit;
  readonly gx: string;
  readonly gy: string;
  readonly gz: string;
  readonly aN: string;
  readonly aH: string;
  readonly aHGamma: string;
  readonly couplingUnit: HyperfineCouplingUnit;
  readonly linewidthMt: string;
}

const EPR_PRESETS: readonly EprPreset[] = [
  {
    id: "dmpo-oh-ovacancy",
    label: "DMPO-•OH Quartet (1:2:2:1) & O-Vacancy (g ≈ 2.003)",
    frequencyGHz: "9.85",
    field: "351.24",
    fieldUnit: "mT",
    gx: "2.0027",
    gy: "2.0030",
    gz: "2.0034",
    aN: "14.9",
    aH: "14.9",
    aHGamma: "0",
    couplingUnit: "G",
    linewidthMt: "0.12",
  },
  {
    id: "dmpo-ooh-superoxide-tio2",
    label: "DMPO-O2•-/•OOH (MeOH) & TiO2 Surface O2•- Tensor",
    frequencyGHz: "9.45",
    field: "335.40",
    fieldUnit: "mT",
    gx: "2.003",
    gy: "2.009",
    gz: "2.026",
    aN: "14.2",
    aH: "11.4",
    aHGamma: "1.25",
    couplingUnit: "G",
    linewidthMt: "0.10",
  },
  {
    id: "temp-1o2-cu2-jahnteller",
    label: "TEMP-1O2 Triplet (1:1:1) & Cu2+ Jahn-Teller Tensor",
    frequencyGHz: "9.80",
    field: "324.10",
    fieldUnit: "mT",
    gx: "2.062",
    gy: "2.065",
    gz: "2.285",
    aN: "17.0",
    aH: "0",
    aHGamma: "0",
    couplingUnit: "G",
    linewidthMt: "0.14",
  },
  {
    id: "dmpo-ch3-ti3-lattice",
    label: "DMPO-•CH3 Sextet (1:1:1:1:1:1) & Reduced Ti3+ (g = 1.968)",
    frequencyGHz: "9.42",
    field: "342.19",
    fieldUnit: "mT",
    gx: "1.956",
    gy: "1.962",
    gz: "1.986",
    aN: "16.4",
    aH: "23.4",
    aHGamma: "0",
    couplingUnit: "G",
    linewidthMt: "0.12",
  },
];

interface PlTcspcPreset {
  readonly id: string;
  readonly label: string;
  readonly tau0Ns: string;
  readonly diffLimit: string;
  readonly svText: string;
  readonly a1: string;
  readonly tau1Ns: string;
  readonly a2: string;
  readonly tau2Ns: string;
  readonly quantumYield: string;
  readonly tcspcBg: string;
  readonly tcspcTraceText: string;
}

const PL_TCSPC_PRESETS: readonly PlTcspcPreset[] = [
  {
    id: "rubpy3-dynamic-photoredox",
    label: "[Ru(bpy)3]2+ Dynamic Collisional Photoredox Quenching",
    tau0Ns: "620",
    diffLimit: "1.0e10",
    svText: [
      "0.000, 1000.0, 620.0",
      "0.002, 526.3, 326.3",
      "0.004, 357.1, 221.4",
      "0.006, 270.3, 167.6",
      "0.008, 217.4, 134.8",
    ].join("\n"),
    a1: "0.72",
    tau1Ns: "18.5",
    a2: "0.28",
    tau2Ns: "84.0",
    quantumYield: "0.42",
    tcspcBg: "12",
    tcspcTraceText: [
      "0, 4012",
      "15, 2246",
      "30, 1265",
      "45, 718",
      "60, 412",
      "75, 240",
    ].join("\n"),
  },
  {
    id: "static-ground-state-complex",
    label: "H-Bonded Catalyst-Substrate Static Ground-State Complex",
    tau0Ns: "4.2",
    diffLimit: "1.0e10",
    svText: [
      "0.000, 950.0, 4.20",
      "0.001, 610.0, 4.18",
      "0.002, 448.0, 4.17",
      "0.004, 286.0, 4.15",
      "0.006, 210.0, 4.14",
    ].join("\n"),
    a1: "0.85",
    tau1Ns: "4.15",
    a2: "0.15",
    tau2Ns: "1.20",
    quantumYield: "0.64",
    tcspcBg: "5",
    tcspcTraceText: [
      "0, 2505",
      "2, 1550",
      "4, 960",
      "6, 595",
      "8, 370",
    ].join("\n"),
  },
  {
    id: "gc3n4-heterojunction-tcspc",
    label: "g-C3N4 Z-Scheme Heterojunction Bi-Exponential TCSPC",
    tau0Ns: "7.8",
    diffLimit: "1.0e10",
    svText: [
      "0.000, 1200.0, 7.80",
      "0.005, 840.0, 6.45",
      "0.010, 560.0, 5.48",
      "0.015, 365.0, 4.76",
      "0.020, 232.0, 4.20",
    ].join("\n"),
    a1: "1850",
    tau1Ns: "1.45",
    a2: "420",
    tau2Ns: "9.80",
    quantumYield: "0.085",
    tcspcBg: "10",
    tcspcTraceText: [
      "0, 2280",
      "3, 945",
      "6, 515",
      "9, 342",
      "12, 245",
      "16, 165",
    ].join("\n"),
  },
];

/* ============================================================================
 * Liquid Glass macOS 26 Style Tokens
 * ============================================================================ */

const GLASS_CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  padding: "14px 16px",
  background:
    "linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(239,246,255,0.88) 100%)",
  backdropFilter: "blur(18px) saturate(145%)",
  boxShadow:
    "inset 0 1px 0 rgba(255,255,255,0.9), 0 8px 24px rgba(15,23,42,0.06)",
  color: "#0f172a",
};

const SUB_CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  padding: "11px 13px",
  background: "rgba(255,255,255,0.88)",
};

const KPI_CARD_STYLE: CSSProperties = {
  border: "1px solid rgba(37,99,235,0.15)",
  borderRadius: 12,
  padding: "11px 13px",
  background: "rgba(255,255,255,0.92)",
  boxShadow: "0 1px 3px rgba(37,99,235,0.05)",
};

const SUBTAB_DEFINITIONS: ReadonlyArray<{
  readonly id: MolecularSpectroscopySubTab;
  readonly shortNum: string;
  readonly label: string;
}> = [
  { id: "fulmer-nmr", shortNum: "1", label: "Fulmer NMR Trace Impurity" },
  { id: "qnmr-assay", shortNum: "2", label: "qNMR Purity & 5·T1 Audit" },
  { id: "ftir-hooke", shortNum: "3", label: "FTIR Band & Hooke Isotope" },
  { id: "epr-spintrap", shortNum: "4", label: "CW-EPR g-Factor & Spin-Trap" },
  { id: "pl-tcspc", shortNum: "5", label: "PL Stern-Volmer & TCSPC" },
];

const NUCLIDE_OPTIONS = Object.keys(NUCLIDE_MASSES_U) as NuclideSymbol[];
const ISOTOPIC_PRESET_OPTIONS: readonly IsotopicSubstitutionPreset[] = [
  "16O->18O",
  "12C->13C",
  "H->D",
  "14N->15N",
  "12C16O->13C18O",
  "32S->34S",
  "35Cl->37Cl",
];
const BUILTIN_QNMR_STANDARDS = listQnmrReferenceStandards();

/* ============================================================================
 * Main Component: MolecularSpectroscopyAssayPanel
 * ============================================================================ */

export function MolecularSpectroscopyAssayPanel({
  initialTab = "fulmer-nmr",
  defaultCollapsed = false,
  activeSampleName,
  onDismiss,
}: MolecularSpectroscopyAssayPanelProps) {
  const [collapsed, setCollapsed] = useState<boolean>(defaultCollapsed);
  const [activeTab, setActiveTab] = useState<MolecularSpectroscopySubTab>(initialTab);

  // ---------------- Sub-tab 1 State: Fulmer 2010 NMR ----------------
  const defaultFulmer = FULMER_PRESETS[0]!;
  const [fulmerSolvent, setFulmerSolvent] = useState<FulmerNmrSolvent>(defaultFulmer.solvent);
  const [fulmerTol1H, setFulmerTol1H] = useState<string>(String(DEFAULT_TOLERANCE_1H_PPM));
  const [fulmerExTol1H, setFulmerExTol1H] = useState<string>(
    String(DEFAULT_EXCHANGEABLE_TOLERANCE_1H_PPM),
  );
  const [fulmerTol13C, setFulmerTol13C] = useState<string>(String(DEFAULT_TOLERANCE_13C_PPM));
  const [fulmerAnalyteMw, setFulmerAnalyteMw] = useState<string>(defaultFulmer.analyteMw);
  const [fulmerAnalyteEq, setFulmerAnalyteEq] = useState<string>(defaultFulmer.analyteEq);
  const [fulmer1HText, setFulmer1HText] = useState<string>(defaultFulmer.peaks1HText);
  const [fulmer13CText, setFulmer13CText] = useState<string>(defaultFulmer.peaks13CText);
  const [quickPeakNucleus, setQuickPeakNucleus] = useState<NmrNucleus>("1H");
  const [quickPeakPpm, setQuickPeakPpm] = useState<string>("4.12");

  const applyFulmerPreset = (preset: FulmerPreset) => {
    setFulmerSolvent(preset.solvent);
    setFulmerAnalyteMw(preset.analyteMw);
    setFulmerAnalyteEq(preset.analyteEq);
    setFulmer1HText(preset.peaks1HText);
    setFulmer13CText(preset.peaks13CText);
  };

  const fulmerEval = useMemo(() => {
    try {
      const peaks1H = parseFulmer1HPeaksText(fulmer1HText);
      const peaks13C = parseFulmer13CPeaksText(fulmer13CText);
      const tol1H = Number(fulmerTol1H);
      const exTol1H = Number(fulmerExTol1H);
      const tol13C = Number(fulmerTol13C);
      const mwVal = fulmerAnalyteMw.trim() !== "" ? Number(fulmerAnalyteMw) : undefined;
      const eqVal = fulmerAnalyteEq.trim() !== "" ? Number(fulmerAnalyteEq) : 1.0;

      const report = identifyFulmerNmrImpurities({
        solvent: fulmerSolvent,
        peaks1H,
        peaks13C,
        tolerance1HPpm: Number.isFinite(tol1H) && tol1H > 0 ? tol1H : DEFAULT_TOLERANCE_1H_PPM,
        exchangeableTolerance1HPpm:
          Number.isFinite(exTol1H) && exTol1H > 0
            ? exTol1H
            : DEFAULT_EXCHANGEABLE_TOLERANCE_1H_PPM,
        tolerance13CPpm:
          Number.isFinite(tol13C) && tol13C > 0 ? tol13C : DEFAULT_TOLERANCE_13C_PPM,
        ...(mwVal !== undefined && Number.isFinite(mwVal) && mwVal > 0
          ? { analyteMolecularWeight: mwVal }
          : {}),
        ...(Number.isFinite(eqVal) && eqVal > 0 ? { analyteEquivalents: eqVal } : {}),
      });

      const qpVal = Number(quickPeakPpm);
      const singleMatches = Number.isFinite(qpVal)
        ? lookupFulmerImpurityByPeak({
            solvent: fulmerSolvent,
            nucleus: quickPeakNucleus,
            peak: { shiftPpm: qpVal },
          }).slice(0, 4)
        : [];

      const svg = buildFulmerNmrSvg(peaks1H, report);
      return { ok: true as const, peaks1H, peaks13C, report, singleMatches, svg };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    fulmerSolvent,
    fulmerTol1H,
    fulmerExTol1H,
    fulmerTol13C,
    fulmerAnalyteMw,
    fulmerAnalyteEq,
    fulmer1HText,
    fulmer13CText,
    quickPeakNucleus,
    quickPeakPpm,
  ]);

  // ---------------- Sub-tab 2 State: qNMR & 5·T1 ----------------
  const defaultQnmr = QNMR_PRESETS[0]!;
  const [qnmrStdId, setQnmrStdId] = useState<QnmrStandardId>(defaultQnmr.standardId);
  const [qnmrSignalKey, setQnmrSignalKey] = useState<string>(defaultQnmr.signalKey);
  const [qnmrDispenseMode, setQnmrDispenseMode] = useState<"mass" | "volume">(
    defaultQnmr.dispenseMode,
  );
  const [qnmrStdAmount, setQnmrStdAmount] = useState<string>(defaultQnmr.stdAmount);
  const [qnmrStdIntegral, setQnmrStdIntegral] = useState<string>(defaultQnmr.stdIntegral);
  const [qnmrStdPurity, setQnmrStdPurity] = useState<string>(defaultQnmr.stdPurity);
  const [qnmrStdT1, setQnmrStdT1] = useState<string>(defaultQnmr.stdT1);
  const [qnmrAnalyteName, setQnmrAnalyteName] = useState<string>(defaultQnmr.analyteName);
  const [qnmrAnalyteMw, setQnmrAnalyteMw] = useState<string>(defaultQnmr.analyteMw);
  const [qnmrSampleMass, setQnmrSampleMass] = useState<string>(defaultQnmr.sampleMassMg);
  const [qnmrLimitingMmol, setQnmrLimitingMmol] = useState<string>(defaultQnmr.limitingMmol);
  const [qnmrAliquot, setQnmrAliquot] = useState<string>(defaultQnmr.aliquotFraction);
  const [qnmrD1, setQnmrD1] = useState<string>(defaultQnmr.d1Seconds);
  const [qnmrAq, setQnmrAq] = useState<string>(defaultQnmr.aqSeconds);
  const [qnmrFlipDeg, setQnmrFlipDeg] = useState<string>(defaultQnmr.flipAngleDeg);
  const [qnmrScans, setQnmrScans] = useState<string>(defaultQnmr.scans);
  const [qnmrSolvent, setQnmrSolvent] = useState<string>(defaultQnmr.solvent);
  const [qnmrSignalsText, setQnmrSignalsText] = useState<string>(defaultQnmr.signalsText);

  const applyQnmrPreset = (preset: QnmrPreset) => {
    setQnmrStdId(preset.standardId);
    setQnmrSignalKey(preset.signalKey);
    setQnmrDispenseMode(preset.dispenseMode);
    setQnmrStdAmount(preset.stdAmount);
    setQnmrStdIntegral(preset.stdIntegral);
    setQnmrStdPurity(preset.stdPurity);
    setQnmrStdT1(preset.stdT1);
    setQnmrAnalyteName(preset.analyteName);
    setQnmrAnalyteMw(preset.analyteMw);
    setQnmrSampleMass(preset.sampleMassMg);
    setQnmrLimitingMmol(preset.limitingMmol);
    setQnmrAliquot(preset.aliquotFraction);
    setQnmrD1(preset.d1Seconds);
    setQnmrAq(preset.aqSeconds);
    setQnmrFlipDeg(preset.flipAngleDeg);
    setQnmrScans(preset.scans);
    setQnmrSolvent(preset.solvent);
    setQnmrSignalsText(preset.signalsText);
  };

  const selectedStdSpec = QNMR_CERTIFIED_STANDARDS[qnmrStdId];
  const stdSignalOptions = Object.values(selectedStdSpec.signals);

  const qnmrEval = useMemo(() => {
    try {
      const signals = parseQnmrReporterSignalsText(qnmrSignalsText);
      const amt = Number(qnmrStdAmount);
      const stdIntegral = Number(qnmrStdIntegral);
      const stdPurity = Number(qnmrStdPurity);
      const stdT1 = qnmrStdT1.trim() !== "" ? Number(qnmrStdT1) : undefined;
      const mwVal = qnmrAnalyteMw.trim() !== "" ? Number(qnmrAnalyteMw) : undefined;
      const sampleMass = qnmrSampleMass.trim() !== "" ? Number(qnmrSampleMass) : undefined;
      const limitingMmol = qnmrLimitingMmol.trim() !== "" ? Number(qnmrLimitingMmol) : undefined;
      const aliquot = qnmrAliquot.trim() !== "" ? Number(qnmrAliquot) : 1.0;
      const d1 = Number(qnmrD1);
      const aq = Number(qnmrAq);
      const flip = Number(qnmrFlipDeg);
      const scans = Math.round(Number(qnmrScans));

      const validKey =
        qnmrSignalKey in selectedStdSpec.signals ? qnmrSignalKey : selectedStdSpec.defaultSignalKey;

      const result = computeQnmrInternalStandardAssay({
        standard: {
          standardId: qnmrStdId,
          signalKey: validKey,
          integral: stdIntegral,
          ...(qnmrDispenseMode === "volume" ? { volumeUl: amt } : { massMg: amt }),
          ...(Number.isFinite(stdPurity) ? { purityPercent: stdPurity } : {}),
          ...(stdT1 !== undefined && Number.isFinite(stdT1) && stdT1 > 0
            ? { t1Seconds: stdT1 }
            : {}),
        },
        analyte: {
          name: qnmrAnalyteName,
          ...(mwVal !== undefined ? { molecularWeightGPerMol: mwVal } : {}),
          ...(sampleMass !== undefined ? { sampleMassMg: sampleMass } : {}),
          ...(limitingMmol !== undefined ? { limitingSubstrateMmol: limitingMmol } : {}),
          aliquotFraction: aliquot,
          signals,
        },
        acquisition: {
          relaxationDelayD1Seconds: d1,
          acquisitionTimeAqSeconds: aq,
          pulseFlipAngleDeg: flip,
          ...(Number.isInteger(scans) && scans >= 1 ? { numberOfScans: scans } : {}),
          solvent: qnmrSolvent,
        },
      });

      const svg = buildQnmrRelaxationRecoverySvg(result);
      const markdown = formatQnmrAssayMarkdown(result);
      return { ok: true as const, result, svg, markdown };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    qnmrStdId,
    qnmrSignalKey,
    selectedStdSpec,
    qnmrDispenseMode,
    qnmrStdAmount,
    qnmrStdIntegral,
    qnmrStdPurity,
    qnmrStdT1,
    qnmrAnalyteName,
    qnmrAnalyteMw,
    qnmrSampleMass,
    qnmrLimitingMmol,
    qnmrAliquot,
    qnmrD1,
    qnmrAq,
    qnmrFlipDeg,
    qnmrScans,
    qnmrSolvent,
    qnmrSignalsText,
  ]);

  // ---------------- Sub-tab 3 State: FTIR & Hooke Isotope Shift ----------------
  const defaultFtir = FTIR_PRESETS[0]!;
  const [ftirTechnique, setFtirTechnique] = useState<SpectroscopyTechnique>(defaultFtir.technique);
  const [ftirPeaksText, setFtirPeaksText] = useState<string>(defaultFtir.peaksText);
  const [hookePreset, setHookePreset] = useState<IsotopicSubstitutionPreset>(defaultFtir.isoPreset);
  const [hookeAtomA, setHookeAtomA] = useState<NuclideSymbol>(defaultFtir.refBondA);
  const [hookeAtomB, setHookeAtomB] = useState<NuclideSymbol>(defaultFtir.refBondB);
  const [hookeRefWn, setHookeRefWn] = useState<string>(defaultFtir.refWavenumber);
  const [hookeChiE, setHookeChiE] = useState<string>(defaultFtir.chiE);
  const [hookeObsIsoWn, setHookeObsIsoWn] = useState<string>(defaultFtir.observedIsoWavenumber);

  const applyFtirPreset = (preset: FtirHookePreset) => {
    setFtirTechnique(preset.technique);
    setFtirPeaksText(preset.peaksText);
    setHookePreset(preset.isoPreset);
    setHookeAtomA(preset.refBondA);
    setHookeAtomB(preset.refBondB);
    setHookeRefWn(preset.refWavenumber);
    setHookeChiE(preset.chiE);
    setHookeObsIsoWn(preset.observedIsoWavenumber);
  };

  const handleIsoPresetSelect = (nextPreset: IsotopicSubstitutionPreset) => {
    setHookePreset(nextPreset);
    const curCheck = applyIsotopicPresetToBond([hookeAtomA, hookeAtomB], nextPreset);
    if (!curCheck.applicable) {
      if (nextPreset === "16O->18O" || nextPreset === "12C->13C" || nextPreset === "12C16O->13C18O") {
        setHookeAtomA("12C");
        setHookeAtomB("16O");
      } else if (nextPreset === "H->D") {
        setHookeAtomA("16O");
        setHookeAtomB("1H");
      } else if (nextPreset === "14N->15N") {
        setHookeAtomA("12C");
        setHookeAtomB("14N");
      } else if (nextPreset === "32S->34S") {
        setHookeAtomA("32S");
        setHookeAtomB("16O");
      } else if (nextPreset === "35Cl->37Cl") {
        setHookeAtomA("12C");
        setHookeAtomB("35Cl");
      }
    }
  };

  const ftirEval = useMemo(() => {
    try {
      const peaks = parseObservedVibrationalPeaksText(ftirPeaksText);
      const assignment = assignVibrationalPeaks(peaks, {
        technique: ftirTechnique,
        toleranceMarginCm1: 15,
        maxCandidatesPerPeak: 3,
      });

      const refWn = Number(hookeRefWn);
      const chiVal = hookeChiE.trim() !== "" ? Number(hookeChiE) : undefined;
      const obsVal = hookeObsIsoWn.trim() !== "" ? Number(hookeObsIsoWn) : undefined;
      const refBond: readonly [NuclideSymbol, NuclideSymbol] = [hookeAtomA, hookeAtomB];
      const { substitutedBond } = applyIsotopicPresetToBond(refBond, hookePreset);

      let hookeResult: HookeIsotopicShiftResult | null = null;
      let auditResult: IsotopicShiftAuditResult | null = null;

      if (Number.isFinite(refWn) && refWn > 0) {
        hookeResult = predictHookeIsotopicShift({
          referenceWavenumberCm1: refWn,
          referenceBond: refBond,
          substitutedBond,
          ...(chiVal !== undefined && Number.isFinite(chiVal) && chiVal >= 0 && chiVal < 0.25
            ? { anharmonicityChiE: chiVal }
            : {}),
        });

        if (obsVal !== undefined && Number.isFinite(obsVal) && obsVal > 0) {
          auditResult = auditObservedIsotopicShift({
            referenceWavenumberCm1: refWn,
            observedSubstitutedWavenumberCm1: obsVal,
            referenceBond: refBond,
            substitutedBond,
            ...(chiVal !== undefined && Number.isFinite(chiVal) && chiVal >= 0 && chiVal < 0.25
              ? { anharmonicityChiE: chiVal }
              : {}),
          });
        }
      }

      const svg = buildFtirHookeSvg(assignment, hookeResult);
      return {
        ok: true as const,
        assignment,
        substitutedBond,
        hookeResult,
        auditResult,
        svg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    ftirTechnique,
    ftirPeaksText,
    hookePreset,
    hookeAtomA,
    hookeAtomB,
    hookeRefWn,
    hookeChiE,
    hookeObsIsoWn,
  ]);

  // ---------------- Sub-tab 4 State: CW-EPR g-Factor & Spin-Trap ----------------
  const defaultEpr = EPR_PRESETS[0]!;
  const [eprFreqGHz, setEprFreqGHz] = useState<string>(defaultEpr.frequencyGHz);
  const [eprField, setEprField] = useState<string>(defaultEpr.field);
  const [eprFieldUnit, setEprFieldUnit] = useState<MagneticFieldUnit>(defaultEpr.fieldUnit);
  const [eprGx, setEprGx] = useState<string>(defaultEpr.gx);
  const [eprGy, setEprGy] = useState<string>(defaultEpr.gy);
  const [eprGz, setEprGz] = useState<string>(defaultEpr.gz);
  const [eprAN, setEprAN] = useState<string>(defaultEpr.aN);
  const [eprAH, setEprAH] = useState<string>(defaultEpr.aH);
  const [eprAHGamma, setEprAHGamma] = useState<string>(defaultEpr.aHGamma);
  const [eprCouplingUnit, setEprCouplingUnit] = useState<HyperfineCouplingUnit>(
    defaultEpr.couplingUnit,
  );
  const [eprLinewidthMt, setEprLinewidthMt] = useState<string>(defaultEpr.linewidthMt);
  const [eprCustomSweepText, setEprCustomSweepText] = useState<string>("");

  const applyEprPreset = (preset: EprPreset) => {
    setEprFreqGHz(preset.frequencyGHz);
    setEprField(preset.field);
    setEprFieldUnit(preset.fieldUnit);
    setEprGx(preset.gx);
    setEprGy(preset.gy);
    setEprGz(preset.gz);
    setEprAN(preset.aN);
    setEprAH(preset.aH);
    setEprAHGamma(preset.aHGamma);
    setEprCouplingUnit(preset.couplingUnit);
    setEprLinewidthMt(preset.linewidthMt);
  };

  const eprEval = useMemo(() => {
    try {
      const freq = Number(eprFreqGHz);
      const fld = Number(eprField);
      const gFactorResult: EprGFactorResult = computeEprGFactor({
        frequencyGHz: freq,
        field: fld,
        fieldUnit: eprFieldUnit,
      });

      const tensorResult: AnisotropicGTensorAnalysis = analyzeAnisotropicGTensor({
        gx: Number(eprGx),
        gy: Number(eprGy),
        gz: Number(eprGz),
      });

      const spinTrapResult: SpinTrapMatchResult = matchSpinTrapHyperfine({
        aN: Number(eprAN),
        aH: Number(eprAH),
        aHGamma: eprAHGamma.trim() !== "" ? Number(eprAHGamma) : 0,
        unit: eprCouplingUnit,
      });

      const lw = Number(eprLinewidthMt);
      const simResult: CwEprSimulationResult = simulateFirstDerivativeEprSpectrum({
        g: 2.0056,
        frequencyGHz: freq,
        linewidthMt: Number.isFinite(lw) && lw > 0 ? lw : 0.12,
        aNMt: spinTrapResult.aNMt,
        aHMt: spinTrapResult.aHMt,
        aHGammaMt: spinTrapResult.aHGammaMt,
        numPoints: 361,
      });

      const parsedSweep = parseCwEprSweepText(eprCustomSweepText);
      const sweepAnalysis: SingleLineCwEprAnalysis | null = parsedSweep
        ? analyzeSingleLineCwEprSpectrum(parsedSweep.fieldMt, parsedSweep.dYdB, freq)
        : null;

      const adductLabel = spinTrapResult.matchedAdduct ?? spinTrapResult.bestCandidate.adductId;
      const svg = buildCwEprDerivativeSvg(simResult, adductLabel);

      return {
        ok: true as const,
        gFactorResult,
        tensorResult,
        spinTrapResult,
        simResult,
        sweepAnalysis,
        svg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    eprFreqGHz,
    eprField,
    eprFieldUnit,
    eprGx,
    eprGy,
    eprGz,
    eprAN,
    eprAH,
    eprAHGamma,
    eprCouplingUnit,
    eprLinewidthMt,
    eprCustomSweepText,
  ]);

  // ---------------- Sub-tab 5 State: PL Stern-Volmer & TCSPC ----------------
  const defaultPl = PL_TCSPC_PRESETS[0]!;
  const [plTau0Ns, setPlTau0Ns] = useState<string>(defaultPl.tau0Ns);
  const [plDiffLimit, setPlDiffLimit] = useState<string>(defaultPl.diffLimit);
  const [plSvText, setPlSvText] = useState<string>(defaultPl.svText);
  const [plA1, setPlA1] = useState<string>(defaultPl.a1);
  const [plTau1, setPlTau1] = useState<string>(defaultPl.tau1Ns);
  const [plA2, setPlA2] = useState<string>(defaultPl.a2);
  const [plTau2, setPlTau2] = useState<string>(defaultPl.tau2Ns);
  const [plQuantumYield, setPlQuantumYield] = useState<string>(defaultPl.quantumYield);
  const [plTcspcBg, setPlTcspcBg] = useState<string>(defaultPl.tcspcBg);
  const [plTcspcTraceText, setPlTcspcTraceText] = useState<string>(defaultPl.tcspcTraceText);

  const applyPlPreset = (preset: PlTcspcPreset) => {
    setPlTau0Ns(preset.tau0Ns);
    setPlDiffLimit(preset.diffLimit);
    setPlSvText(preset.svText);
    setPlA1(preset.a1);
    setPlTau1(preset.tau1Ns);
    setPlA2(preset.a2);
    setPlTau2(preset.tau2Ns);
    setPlQuantumYield(preset.quantumYield);
    setPlTcspcBg(preset.tcspcBg);
    setPlTcspcTraceText(preset.tcspcTraceText);
  };

  const plEval = useMemo(() => {
    try {
      const points = parseSternVolmerPointsText(plSvText);
      const tau0 = plTau0Ns.trim() !== "" ? Number(plTau0Ns) : undefined;
      const diffLim = plDiffLimit.trim() !== "" ? Number(plDiffLimit) : undefined;

      const svResult: SternVolmerResult = analyzeSternVolmerQuenching({
        points,
        ...(tau0 !== undefined && Number.isFinite(tau0) && tau0 > 0 ? { tau0Ns: tau0 } : {}),
        ...(diffLim !== undefined && Number.isFinite(diffLim) && diffLim > 0
          ? { diffusionLimitPerMPerSec: diffLim }
          : {}),
      });

      const qy = plQuantumYield.trim() !== "" ? Number(plQuantumYield) : undefined;
      const biInput: BiExponentialLifetimeInput = {
        a1: Number(plA1),
        tau1Ns: Number(plTau1),
        a2: Number(plA2),
        tau2Ns: Number(plTau2),
        ...(qy !== undefined && Number.isFinite(qy) ? { quantumYield: qy } : {}),
      };
      const biResult: BiExponentialLifetimeResult = computeBiExponentialLifetimeMetrics(biInput);

      const trace = parseTcspcTraceText(plTcspcTraceText);
      const bg = plTcspcBg.trim() !== "" ? Number(plTcspcBg) : 0;
      const tailFit =
        trace.length >= 3
          ? fitMonoExponentialTcspcTail(trace, Number.isFinite(bg) ? bg : 0)
          : null;

      const svg = buildSternVolmerAndTcspcSvg(svResult, biResult, biInput);
      return { ok: true as const, svResult, biInput, biResult, tailFit, svg };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    plTau0Ns,
    plDiffLimit,
    plSvText,
    plA1,
    plTau1,
    plA2,
    plTau2,
    plQuantumYield,
    plTcspcBg,
    plTcspcTraceText,
  ]);

  return (
    <section
      className="spec-card"
      style={GLASS_CARD_STYLE}
      data-testid="molecular-spectroscopy-assay-panel"
    >
      {/* Collapsible macOS 26 Liquid Glass Header */}
      <div
        className="spec-card-header"
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px 12px",
          marginBottom: collapsed ? 0 : 12,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "2px 8px",
                borderRadius: 999,
                background: "rgba(37,99,235,0.12)",
                color: "#1d4ed8",
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              NMR · qNMR · FTIR · EPR · TCSPC
            </span>
            <h3
              className="spec-card-title"
              style={{ margin: 0, fontSize: 14.5, fontWeight: 700, color: "#0f172a" }}
            >
              Molecular Spectroscopy &amp; Quantitative Assay Workbench
            </h3>
            {activeSampleName && (
              <span className="spec-badge spec-badge-blue">Sample: {activeSampleName}</span>
            )}
          </div>
          <p
            className="spec-card-subtitle"
            style={{ margin: 0, fontSize: 12, color: "#475569" }}
          >
            Fulmer 2010 NMR Residual Impurity Matcher · USP &lt;761&gt; qNMR &amp; 5·T1 Audit ·
            FTIR Hooke Isotopic Shift · CW-EPR Spin-Trap · PL Stern-Volmer &amp; TCSPC
          </p>
        </div>

        <div className="spec-btn-row" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            className="spec-btn spec-btn-soft"
            data-testid="mol-spec-collapse-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            {collapsed ? "Expand Workbench ▾" : "Collapse Workbench ▴"}
          </button>
          {onDismiss && (
            <button
              type="button"
              className="spec-btn"
              data-testid="mol-spec-dismiss-btn"
              onClick={onDismiss}
            >
              Close
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* 5 Sub-Tab Liquid Glass Pills */}
          <div
            role="tablist"
            aria-label="Molecular Spectroscopy Sub-Tabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              padding: 5,
              borderRadius: 12,
              border: "1px solid rgba(37,99,235,0.14)",
              background: "rgba(255,255,255,0.75)",
            }}
          >
            {SUBTAB_DEFINITIONS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`mol-spec-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 12px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.38)"
                      : "1px solid transparent",
                    background: isActive
                      ? "linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%)"
                      : "transparent",
                    color: isActive ? "#ffffff" : "#334155",
                    fontSize: 12.2,
                    fontWeight: isActive ? 660 : 560,
                    cursor: "pointer",
                  }}
                >
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: 18,
                      height: 18,
                      borderRadius: 999,
                      background: isActive ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.10)",
                      color: isActive ? "#ffffff" : "#1d4ed8",
                      fontSize: 10.5,
                      fontWeight: 700,
                    }}
                  >
                    {tab.shortNum}
                  </span>
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
           * SUB-TAB 1: Fulmer 2010 NMR Trace Residual Solvent & Impurity Matcher
           * ================================================================ */}
          {activeTab === "fulmer-nmr" && (
            <div
              data-testid="subtab-fulmer-nmr"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* 1-Click Presets */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 11.8, color: "#1e3a8a", marginRight: 4 }}>
                  1-Click NMR Presets:
                </strong>
                {FULMER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="spec-btn spec-btn-soft"
                    data-testid={`fulmer-preset-${preset.id}`}
                    onClick={() => applyFulmerPreset(preset)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {/* Structured Form Inputs */}
              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Deuterated Lock Solvent</span>
                  <select
                    className="spec-select"
                    data-testid="fulmer-solvent-select"
                    value={fulmerSolvent}
                    onChange={(e) => setFulmerSolvent(e.target.value as FulmerNmrSolvent)}
                  >
                    {SUPPORTED_FULMER_SOLVENTS.map((solv) => (
                      <option key={solv} value={solv}>
                        {solv}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="spec-field">
                  <span>1H Shift Tolerance (ppm)</span>
                  <input
                    type="number"
                    step="0.01"
                    className="spec-input"
                    value={fulmerTol1H}
                    onChange={(e) => setFulmerTol1H(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Labile OH/NH/H2O Tol (ppm)</span>
                  <input
                    type="number"
                    step="0.05"
                    className="spec-input"
                    value={fulmerExTol1H}
                    onChange={(e) => setFulmerExTol1H(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>13C Shift Tolerance (ppm)</span>
                  <input
                    type="number"
                    step="0.1"
                    className="spec-input"
                    value={fulmerTol13C}
                    onChange={(e) => setFulmerTol13C(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Analyte MW (g/mol, for wt%)</span>
                  <input
                    type="number"
                    step="0.01"
                    className="spec-input"
                    value={fulmerAnalyteMw}
                    onChange={(e) => setFulmerAnalyteMw(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Single-Peak Lookup ({quickPeakNucleus} δ ppm)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <select
                      className="spec-select"
                      style={{ width: 68 }}
                      value={quickPeakNucleus}
                      onChange={(e) => setQuickPeakNucleus(e.target.value as NmrNucleus)}
                    >
                      <option value="1H">1H</option>
                      <option value="13C">13C</option>
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      className="spec-input"
                      style={{ flex: 1 }}
                      value={quickPeakPpm}
                      onChange={(e) => setQuickPeakPpm(e.target.value)}
                    />
                  </div>
                </label>
              </div>

              {/* Multi-Row CSV / TSV Paste Textareas */}
              <div className="spec-two-col">
                <label className="spec-field" style={SUB_CARD_STYLE}>
                  <span>1H NMR Peak List (CSV/TSV: shiftPpm, multiplicity, integral, label)</span>
                  <textarea
                    className="spec-textarea"
                    data-testid="fulmer-1h-textarea"
                    value={fulmer1HText}
                    onChange={(e) => setFulmer1HText(e.target.value)}
                  />
                </label>

                <label className="spec-field" style={SUB_CARD_STYLE}>
                  <span>13C NMR Peak List (CSV/TSV: shiftPpm, CH3|CH2|CH|C, label)</span>
                  <textarea
                    className="spec-textarea"
                    data-testid="fulmer-13c-textarea"
                    value={fulmer13CText}
                    onChange={(e) => setFulmer13CText(e.target.value)}
                  />
                </label>
              </div>

              {!fulmerEval.ok ? (
                <div className="spec-notice-bar" data-error="true">
                  {fulmerEval.error}
                </div>
              ) : (
                <>
                  {/* KPI Summary Cards */}
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Primary Assigned Trace Impurities</div>
                      <div className="spec-kpi-value" data-testid="fulmer-kpi-primary-count">
                        {fulmerEval.report.primaryAssignedImpurities.length} Identified
                      </div>
                      <div className="spec-kpi-note">
                        Lock matches: {fulmerEval.report.residualSolventMatches.length} (
                        {fulmerEval.report.solventReference.name})
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">1H / 13C Peak Explanation Rate</div>
                      <div className="spec-kpi-value">
                        {(fulmerEval.report.explained1HFraction * 100).toFixed(0)}% /{" "}
                        {(fulmerEval.report.explained13CFraction * 100).toFixed(0)}%
                      </div>
                      <div className="spec-kpi-note">
                        Unexplained: {fulmerEval.report.unexplained1HPeakIndices.length} (1H) ·{" "}
                        {fulmerEval.report.unexplained13CPeakIndices.length} (13C)
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Total Trace Impurity Burden (wt%)</div>
                      <div className="spec-kpi-value" data-testid="fulmer-kpi-wt-pct">
                        {fulmerEval.report.totalPrimaryImpurityWeightPercent !== null
                          ? `${fulmerEval.report.totalPrimaryImpurityWeightPercent.toFixed(2)} wt%`
                          : "N/A"}
                      </div>
                      <div className="spec-kpi-note">
                        Est. Analyte Gravimetric Purity:{" "}
                        {fulmerEval.report.estimatedAnalyteWeightPurityPercent !== null
                          ? `${fulmerEval.report.estimatedAnalyteWeightPurityPercent.toFixed(2)} wt%`
                          : "Supply MW"}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">
                        Quick Single-Peak Match ({quickPeakNucleus} {quickPeakPpm} ppm)
                      </div>
                      <div className="spec-kpi-value" style={{ fontSize: 15 }}>
                        {fulmerEval.singleMatches[0]
                          ? `${fulmerEval.singleMatches[0].impurityName} (${fulmerEval.singleMatches[0].assignment})`
                          : "No Fulmer Hit"}
                      </div>
                      <div className="spec-kpi-note">
                        {fulmerEval.singleMatches[0]
                          ? `Ref ${fulmerEval.singleMatches[0].referenceShiftPpm.toFixed(2)} ppm (Δ = ${fulmerEval.singleMatches[0].deltaPpm >= 0 ? "+" : ""}${fulmerEval.singleMatches[0].deltaPpm.toFixed(3)} ppm)`
                          : `Within ${fulmerEval.report.solvent} tolerance`}
                      </div>
                    </div>
                  </div>

                  {/* SVG Chart via <img src="data:image/svg+xml..." /> + Assignment Table */}
                  <div className="spec-two-col">
                    <div className="spec-svg-frame" style={SUB_CARD_STYLE}>
                      <img
                        alt={`Fulmer 1H NMR impurity stick map in ${fulmerEval.report.solvent}`}
                        data-testid="fulmer-svg-img"
                        src={toSvgDataUri(fulmerEval.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>

                    <div className="spec-table-wrap" style={{ background: "#ffffff" }}>
                      <table className="spec-table" data-testid="fulmer-impurities-table">
                        <thead>
                          <tr>
                            <th>Impurity</th>
                            <th>Category</th>
                            <th>Score</th>
                            <th>1H / 13C Hits</th>
                            <th>Molar Eq</th>
                            <th>Est. wt%</th>
                          </tr>
                        </thead>
                        <tbody>
                          {fulmerEval.report.primaryAssignedImpurities.map((imp) => (
                            <tr key={imp.impurityId}>
                              <td>
                                <strong>{imp.impurityName}</strong> ({imp.formula})
                              </td>
                              <td>{imp.category}</td>
                              <td>
                                <span
                                  className={`spec-badge ${
                                    imp.confidence === "high"
                                      ? "spec-badge-green"
                                      : imp.confidence === "medium"
                                        ? "spec-badge-blue"
                                        : "spec-badge-warn"
                                  }`}
                                >
                                  {(imp.compositeScore * 100).toFixed(1)}% · {imp.confidence}
                                </span>
                              </td>
                              <td>
                                {imp.matched1H.length} 1H / {imp.matched13C.length} 13C
                                {imp.corroboratedByBothNuclei ? " ✓" : ""}
                              </td>
                              <td>
                                {imp.estimatedMolarEquivalents !== null
                                  ? `${imp.estimatedMolarEquivalents.toFixed(3)} eq`
                                  : "—"}
                              </td>
                              <td>
                                {imp.estimatedBinaryWeightPercent !== null
                                  ? `${imp.estimatedBinaryWeightPercent.toFixed(2)}%`
                                  : "—"}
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

          {/* ================================================================
           * SUB-TAB 2: Quantitative Internal-Standard qNMR & 5·T1 Relaxation Bias
           * ================================================================ */}
          {activeTab === "qnmr-assay" && (
            <div
              data-testid="subtab-qnmr-assay"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 11.8, color: "#1e3a8a", marginRight: 4 }}>
                  1-Click qNMR Presets:
                </strong>
                {QNMR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="spec-btn spec-btn-soft"
                    data-testid={`qnmr-preset-${preset.id}`}
                    onClick={() => applyQnmrPreset(preset)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Certified Reference Standard (CRM)</span>
                  <select
                    className="spec-select"
                    data-testid="qnmr-standard-select"
                    value={qnmrStdId}
                    onChange={(e) => {
                      const nextId = e.target.value as QnmrStandardId;
                      setQnmrStdId(nextId);
                      const spec = QNMR_CERTIFIED_STANDARDS[nextId];
                      setQnmrSignalKey(spec.defaultSignalKey);
                      setQnmrDispenseMode(spec.phase === "liquid" ? "volume" : "mass");
                    }}
                  >
                    {BUILTIN_QNMR_STANDARDS.map((std) => (
                      <option key={std.id} value={std.id}>
                        {std.name} (MW {std.molecularWeightGPerMol.toFixed(2)})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="spec-field">
                  <span>Standard Reporter Resonance</span>
                  <select
                    className="spec-select"
                    value={qnmrSignalKey}
                    onChange={(e) => setQnmrSignalKey(e.target.value)}
                  >
                    {stdSignalOptions.map((sig) => (
                      <option key={sig.key} value={sig.key}>
                        {sig.label} (T1 ≈ {sig.typicalT1Seconds} s)
                      </option>
                    ))}
                  </select>
                </label>

                <label className="spec-field">
                  <span>
                    Standard {qnmrDispenseMode === "volume" ? "Volume (µL)" : "Mass (mg)"}
                  </span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <select
                      className="spec-select"
                      style={{ width: 78 }}
                      value={qnmrDispenseMode}
                      onChange={(e) => setQnmrDispenseMode(e.target.value as "mass" | "volume")}
                    >
                      <option value="mass">mg</option>
                      {selectedStdSpec.densityGPerMl !== undefined && (
                        <option value="volume">µL</option>
                      )}
                    </select>
                    <input
                      type="number"
                      step="0.01"
                      className="spec-input"
                      style={{ flex: 1 }}
                      value={qnmrStdAmount}
                      onChange={(e) => setQnmrStdAmount(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Standard Integral I_std &amp; Purity %</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.001"
                      className="spec-input"
                      style={{ width: "55%" }}
                      value={qnmrStdIntegral}
                      onChange={(e) => setQnmrStdIntegral(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.1"
                      className="spec-input"
                      style={{ width: "45%" }}
                      value={qnmrStdPurity}
                      onChange={(e) => setQnmrStdPurity(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Standard T1 (s)</span>
                  <input
                    type="number"
                    step="0.1"
                    className="spec-input"
                    value={qnmrStdT1}
                    onChange={(e) => setQnmrStdT1(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Analyte Name &amp; MW (g/mol)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="text"
                      className="spec-input"
                      style={{ width: "58%" }}
                      value={qnmrAnalyteName}
                      onChange={(e) => setQnmrAnalyteName(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.01"
                      className="spec-input"
                      style={{ width: "42%" }}
                      value={qnmrAnalyteMw}
                      onChange={(e) => setQnmrAnalyteMw(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Weighed Sample Mass m_sample (mg)</span>
                  <input
                    type="number"
                    step="0.01"
                    className="spec-input"
                    placeholder="For % w/w purity"
                    value={qnmrSampleMass}
                    onChange={(e) => setQnmrSampleMass(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Limiting Substrate (mmol) &amp; Aliquot</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.01"
                      className="spec-input"
                      style={{ width: "56%" }}
                      placeholder="mmol (yield)"
                      value={qnmrLimitingMmol}
                      onChange={(e) => setQnmrLimitingMmol(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.05"
                      className="spec-input"
                      style={{ width: "44%" }}
                      value={qnmrAliquot}
                      onChange={(e) => setQnmrAliquot(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Relaxation Delay d1 &amp; Aq Time aq (s)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.5"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={qnmrD1}
                      onChange={(e) => setQnmrD1(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.5"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={qnmrAq}
                      onChange={(e) => setQnmrAq(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Pulse Flip Angle α (°) &amp; Scans NS</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="5"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={qnmrFlipDeg}
                      onChange={(e) => setQnmrFlipDeg(e.target.value)}
                    />
                    <input
                      type="number"
                      step="1"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={qnmrScans}
                      onChange={(e) => setQnmrScans(e.target.value)}
                    />
                  </div>
                </label>
              </div>

              <label className="spec-field" style={SUB_CARD_STYLE}>
                <span>
                  Analyte Reporter Proton Resonances (CSV/TSV: label, protonCount, integral,
                  shiftPpm, t1Seconds)
                </span>
                <textarea
                  className="spec-textarea"
                  data-testid="qnmr-signals-textarea"
                  value={qnmrSignalsText}
                  onChange={(e) => setQnmrSignalsText(e.target.value)}
                />
              </label>

              {!qnmrEval.ok ? (
                <div className="spec-notice-bar" data-error="true">
                  {qnmrEval.error}
                </div>
              ) : (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Absolute Mass Purity P_x (% w/w)</div>
                      <div className="spec-kpi-value" data-testid="qnmr-kpi-purity">
                        {qnmrEval.result.massPurityPercent !== undefined
                          ? `${qnmrEval.result.massPurityPercent.toFixed(2)}%`
                          : "Yield-Only Mode"}
                      </div>
                      <div className="spec-kpi-note">
                        {qnmrEval.result.t1CorrectedMassPurityPercent !== undefined
                          ? `T1-Saturation Corrected: ${qnmrEval.result.t1CorrectedMassPurityPercent.toFixed(2)}%`
                          : `Pure mass: ${qnmrEval.result.analytePureMassMg?.toFixed(2) ?? "—"} mg`}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">In-Situ Reaction Molar Yield &amp; Amount</div>
                      <div className="spec-kpi-value" data-testid="qnmr-kpi-yield">
                        {qnmrEval.result.molarYieldPercent !== undefined
                          ? `${qnmrEval.result.molarYieldPercent.toFixed(2)}%`
                          : `${qnmrEval.result.analyteMmol.toFixed(4)} mmol`}
                      </div>
                      <div className="spec-kpi-note">
                        {qnmrEval.result.t1CorrectedMolarYieldPercent !== undefined
                          ? `T1-Corrected Yield: ${qnmrEval.result.t1CorrectedMolarYieldPercent.toFixed(2)}%`
                          : `Total Batch Amount: ${qnmrEval.result.analyteMmol.toFixed(4)} mmol`}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Multi-Reporter RSD% Consistency</div>
                      <div className="spec-kpi-value">
                        {qnmrEval.result.rsdPercent.toFixed(2)}% RSD
                      </div>
                      <div className="spec-kpi-note">
                        Grade: {qnmrEval.result.reporterStatistics.consistencyGrade} (n ={" "}
                        {qnmrEval.result.reporterStatistics.signalCount} signals)
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">5·T1 Spin-Lattice Relaxation Audit</div>
                      <div className="spec-kpi-value" data-testid="qnmr-kpi-5t1-status">
                        {qnmrEval.result.recycleDelayAudit.passes5T1Rule === true
                          ? "PASS (≥ 5·T1)"
                          : qnmrEval.result.recycleDelayAudit.passes5T1Rule === false
                            ? "FAIL (< 5·T1)"
                            : "No T1"}
                      </div>
                      <div className="spec-kpi-note">
                        Recovery:{" "}
                        {qnmrEval.result.recycleDelayAudit.worstCaseMagnetizationRecoveryPercent?.toFixed(
                          2,
                        ) ?? "—"}
                        % · Req 5·T1 ={" "}
                        {qnmrEval.result.recycleDelayAudit.required5T1Seconds?.toFixed(1) ?? "—"} s
                      </div>
                    </div>
                  </div>

                  {qnmrEval.result.warnings.length > 0 && (
                    <div
                      style={{
                        ...SUB_CARD_STYLE,
                        borderColor: "rgba(217,119,6,0.35)",
                        background: "rgba(254,243,199,0.55)",
                        fontSize: 12,
                        color: "#92400e",
                      }}
                      data-testid="qnmr-warnings-box"
                    >
                      {qnmrEval.result.warnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}

                  <div className="spec-two-col">
                    <div className="spec-svg-frame" style={SUB_CARD_STYLE}>
                      <img
                        alt="Ernst longitudinal spin-lattice magnetization recovery curve"
                        data-testid="qnmr-svg-img"
                        src={toSvgDataUri(qnmrEval.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>

                    <div className="spec-table-wrap" style={{ background: "#ffffff" }}>
                      <table className="spec-table" data-testid="qnmr-signals-table">
                        <thead>
                          <tr>
                            <th>Reporter Signal</th>
                            <th>N_x</th>
                            <th>I_x / N_x</th>
                            <th>Batch mmol</th>
                            <th>Purity / Yield</th>
                            <th>T1 Bias</th>
                          </tr>
                        </thead>
                        <tbody>
                          {qnmrEval.result.signals.map((sig) => (
                            <tr key={sig.index}>
                              <td>
                                <strong>{sig.label}</strong>
                                {sig.chemicalShiftPpm !== undefined
                                  ? ` (${sig.chemicalShiftPpm.toFixed(2)} ppm)`
                                  : ""}
                              </td>
                              <td>{sig.protonCount}H</td>
                              <td>{sig.normalizedIntegralPerProton.toFixed(4)}</td>
                              <td>{sig.analyteTotalMmol.toFixed(4)}</td>
                              <td>
                                {sig.massPurityPercent !== undefined
                                  ? `${sig.massPurityPercent.toFixed(2)}% w/w`
                                  : sig.molarYieldPercent !== undefined
                                    ? `${sig.molarYieldPercent.toFixed(2)}% yield`
                                    : "—"}
                              </td>
                              <td>
                                {sig.estimatedSaturationBiasPercent !== undefined
                                  ? `${sig.estimatedSaturationBiasPercent >= 0 ? "+" : ""}${sig.estimatedSaturationBiasPercent.toFixed(2)}%`
                                  : "—"}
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

          {/* ================================================================
           * SUB-TAB 3: FTIR Vibrational Band Assigner & Hooke Isotopic Shift
           * ================================================================ */}
          {activeTab === "ftir-hooke" && (
            <div
              data-testid="subtab-ftir-hooke"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 11.8, color: "#1e3a8a", marginRight: 4 }}>
                  1-Click Vibrational &amp; Isotope Presets:
                </strong>
                {FTIR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="spec-btn spec-btn-soft"
                    data-testid={`ftir-preset-${preset.id}`}
                    onClick={() => applyFtirPreset(preset)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Spectroscopy Selection Rules</span>
                  <select
                    className="spec-select"
                    value={ftirTechnique}
                    onChange={(e) => setFtirTechnique(e.target.value as SpectroscopyTechnique)}
                  >
                    <option value="ftir">FT-IR (Dipole Active)</option>
                    <option value="raman">Raman (Polarizability Active)</option>
                    <option value="both">Joint FT-IR + Raman</option>
                  </select>
                </label>

                <label className="spec-field">
                  <span>Hooke Isotopic Labeling Preset</span>
                  <select
                    className="spec-select"
                    data-testid="ftir-iso-preset-select"
                    value={hookePreset}
                    onChange={(e) =>
                      handleIsoPresetSelect(e.target.value as IsotopicSubstitutionPreset)
                    }
                  >
                    {ISOTOPIC_PRESET_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="spec-field">
                  <span>Oscillator Pair [Atom A, Atom B]</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <select
                      className="spec-select"
                      style={{ width: "50%" }}
                      value={hookeAtomA}
                      onChange={(e) => setHookeAtomA(e.target.value as NuclideSymbol)}
                    >
                      {NUCLIDE_OPTIONS.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <select
                      className="spec-select"
                      style={{ width: "50%" }}
                      value={hookeAtomB}
                      onChange={(e) => setHookeAtomB(e.target.value as NuclideSymbol)}
                    >
                      {NUCLIDE_OPTIONS.map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                </label>

                <label className="spec-field">
                  <span>Unlabeled Wavenumber ν_ref (cm⁻¹)</span>
                  <input
                    type="number"
                    step="0.5"
                    className="spec-input"
                    value={hookeRefWn}
                    onChange={(e) => setHookeRefWn(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Morse Anharmonicity χ_e (0..0.24)</span>
                  <input
                    type="number"
                    step="0.002"
                    className="spec-input"
                    value={hookeChiE}
                    onChange={(e) => setHookeChiE(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Observed Labeled ν_obs (cm⁻¹)</span>
                  <input
                    type="number"
                    step="0.5"
                    className="spec-input"
                    value={hookeObsIsoWn}
                    onChange={(e) => setHookeObsIsoWn(e.target.value)}
                  />
                </label>
              </div>

              <label className="spec-field" style={SUB_CARD_STYLE}>
                <span>
                  Observed FT-IR / Raman Peak Table (CSV/TSV: wavenumberCm1,
                  strong|medium|weak, sharp|broad|doublet, label)
                </span>
                <textarea
                  className="spec-textarea"
                  data-testid="ftir-peaks-textarea"
                  value={ftirPeaksText}
                  onChange={(e) => setFtirPeaksText(e.target.value)}
                />
              </label>

              {!ftirEval.ok ? (
                <div className="spec-notice-bar" data-error="true">
                  {ftirEval.error}
                </div>
              ) : (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Assigned Vibrational Bands</div>
                      <div className="spec-kpi-value" data-testid="ftir-kpi-assigned">
                        {ftirEval.assignment.peakReports.length -
                          ftirEval.assignment.unassignedWavenumbersCm1.length}{" "}
                        / {ftirEval.assignment.peakReports.length}
                      </div>
                      <div className="spec-kpi-note">
                        Families: {ftirEval.assignment.detectedFamilies.join(", ") || "None"}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">
                        Hooke Isotopic Prediction ({hookePreset})
                      </div>
                      <div className="spec-kpi-value" data-testid="ftir-kpi-iso-wn">
                        {ftirEval.hookeResult
                          ? `${ftirEval.hookeResult.predictedWavenumberCm1.toFixed(1)} cm⁻¹`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {ftirEval.hookeResult
                          ? `Δν = ${ftirEval.hookeResult.shiftCm1.toFixed(1)} cm⁻¹ (ρ = ${ftirEval.hookeResult.isotopicFactorRho.toFixed(5)})`
                          : "Enter ν_ref"}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Bond Force Constant k &amp; Reduced Mass</div>
                      <div className="spec-kpi-value">
                        {ftirEval.hookeResult
                          ? `${ftirEval.hookeResult.forceConstantMdynPerAngstrom.toFixed(2)} mdyn/Å`
                          : "—"}
                      </div>
                      <div className="spec-kpi-note">
                        {ftirEval.hookeResult
                          ? `${ftirEval.hookeResult.forceConstantNPerM.toFixed(0)} N/m · μ: ${ftirEval.hookeResult.reducedMassRefU.toFixed(3)} → ${ftirEval.hookeResult.reducedMassIsoU.toFixed(3)} u`
                          : "—"}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Experimental Labeling Mode Localization</div>
                      <div
                        className="spec-kpi-value"
                        style={{ fontSize: 15.5 }}
                        data-testid="ftir-kpi-coupling"
                      >
                        {ftirEval.auditResult ? ftirEval.auditResult.couplingAssessment : "Theory Only"}
                      </div>
                      <div className="spec-kpi-note">
                        {ftirEval.auditResult
                          ? `Residual = ${ftirEval.auditResult.residualCm1 >= 0 ? "+" : ""}${ftirEval.auditResult.residualCm1.toFixed(1)} cm⁻¹ (Obs/Theory = ${(ftirEval.auditResult.shiftRatioObservedToTheory * 100).toFixed(0)}%)`
                          : "Enter observed ν_obs to audit"}
                      </div>
                    </div>
                  </div>

                  <div className="spec-two-col">
                    <div className="spec-svg-frame" style={SUB_CARD_STYLE}>
                      <img
                        alt="Mid-IR vibrational band assignment and Hooke isotopic shift diagram"
                        data-testid="ftir-svg-img"
                        src={toSvgDataUri(ftirEval.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>

                    <div className="spec-table-wrap" style={{ background: "#ffffff" }}>
                      <table className="spec-table" data-testid="ftir-bands-table">
                        <thead>
                          <tr>
                            <th>ν (cm⁻¹)</th>
                            <th>Functional Group Assignment</th>
                            <th>Mode</th>
                            <th>Conf.</th>
                            <th>Isotopic Shifts</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ftirEval.assignment.peakReports.map((rep, idx) => {
                            const top = rep.topCandidate;
                            return (
                              <tr key={`${rep.wavenumberCm1}-${idx}`}>
                                <td>
                                  <strong>{rep.wavenumberCm1.toFixed(0)}</strong>
                                </td>
                                <td>{top ? top.functionalGroup : "Unassigned"}</td>
                                <td>{top ? top.vibrationMode : "—"}</td>
                                <td>
                                  {top ? (
                                    <span className="spec-badge spec-badge-blue">
                                      {(top.confidence * 100).toFixed(0)}%
                                    </span>
                                  ) : (
                                    "—"
                                  )}
                                </td>
                                <td>
                                  {top && top.predictedIsotopicShifts.length > 0
                                    ? top.predictedIsotopicShifts
                                        .slice(0, 2)
                                        .map(
                                          (s) =>
                                            `${s.preset}: ${s.result.shiftCm1.toFixed(1)} cm⁻¹`,
                                        )
                                        .join(" · ")
                                    : "—"}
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
          )}

          {/* ================================================================
           * SUB-TAB 4: CW-EPR g-Factor & DMPO / TEMP Radical Spin-Trap Matcher
           * ================================================================ */}
          {activeTab === "epr-spintrap" && (
            <div
              data-testid="subtab-epr-spintrap"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 11.8, color: "#1e3a8a", marginRight: 4 }}>
                  1-Click CW-EPR &amp; Spin-Trap Presets:
                </strong>
                {EPR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="spec-btn spec-btn-soft"
                    data-testid={`epr-preset-${preset.id}`}
                    onClick={() => applyEprPreset(preset)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Microwave Frequency ν (GHz)</span>
                  <input
                    type="number"
                    step="0.01"
                    className="spec-input"
                    value={eprFreqGHz}
                    onChange={(e) => setEprFreqGHz(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Resonant Field B₀</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.05"
                      className="spec-input"
                      style={{ flex: 1 }}
                      value={eprField}
                      onChange={(e) => setEprField(e.target.value)}
                    />
                    <select
                      className="spec-select"
                      style={{ width: 68 }}
                      value={eprFieldUnit}
                      onChange={(e) => setEprFieldUnit(e.target.value as MagneticFieldUnit)}
                    >
                      <option value="mT">mT</option>
                      <option value="G">G</option>
                      <option value="T">T</option>
                    </select>
                  </div>
                </label>

                <label className="spec-field">
                  <span>Principal g-Tensor (gx, gy, gz)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.001"
                      className="spec-input"
                      style={{ width: "33.3%" }}
                      value={eprGx}
                      onChange={(e) => setEprGx(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.001"
                      className="spec-input"
                      style={{ width: "33.3%" }}
                      value={eprGy}
                      onChange={(e) => setEprGy(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.001"
                      className="spec-input"
                      style={{ width: "33.3%" }}
                      value={eprGz}
                      onChange={(e) => setEprGz(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Spin-Trap a_N &amp; a_H^β</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.1"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={eprAN}
                      onChange={(e) => setEprAN(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.1"
                      className="spec-input"
                      style={{ width: "50%" }}
                      value={eprAH}
                      onChange={(e) => setEprAH(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Secondary a_H^γ &amp; Unit</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.05"
                      className="spec-input"
                      style={{ flex: 1 }}
                      value={eprAHGamma}
                      onChange={(e) => setEprAHGamma(e.target.value)}
                    />
                    <select
                      className="spec-select"
                      style={{ width: 72 }}
                      value={eprCouplingUnit}
                      onChange={(e) =>
                        setEprCouplingUnit(e.target.value as HyperfineCouplingUnit)
                      }
                    >
                      <option value="G">G</option>
                      <option value="mT">mT</option>
                      <option value="auto">auto</option>
                    </select>
                  </div>
                </label>

                <label className="spec-field">
                  <span>Derivative Linewidth ΔB_pp (mT)</span>
                  <input
                    type="number"
                    step="0.01"
                    className="spec-input"
                    value={eprLinewidthMt}
                    onChange={(e) => setEprLinewidthMt(e.target.value)}
                  />
                </label>
              </div>

              <label className="spec-field" style={SUB_CARD_STYLE}>
                <span>
                  Optional Experimental Single-Line CW-EPR Sweep Paste (CSV/TSV: field_mT, dYdB —
                  auto-extracts zero-crossing B₀, ΔB_pp, Dyson A/B &amp; double-integral spin area)
                </span>
                <textarea
                  className="spec-textarea"
                  style={{ minHeight: 64 }}
                  data-testid="epr-sweep-textarea"
                  placeholder={"350.80, 0.42\n351.18, 1.00\n351.24, 0.00\n351.30, -1.00\n351.68, -0.42"}
                  value={eprCustomSweepText}
                  onChange={(e) => setEprCustomSweepText(e.target.value)}
                />
              </label>

              {!eprEval.ok ? (
                <div className="spec-notice-bar" data-error="true">
                  {eprEval.error}
                </div>
              ) : (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">
                        Zeeman Landé g-Factor ({eprEval.gFactorResult.microwaveBand})
                      </div>
                      <div className="spec-kpi-value" data-testid="epr-kpi-gvalue">
                        g = {eprEval.gFactorResult.g.toFixed(5)}
                      </div>
                      <div className="spec-kpi-note">
                        Defect: <strong>{eprEval.gFactorResult.classification.species}</strong> (Δg ={" "}
                        {eprEval.gFactorResult.deltaGPpm.toFixed(0)} ppm vs g_e{" "}
                        {FREE_ELECTRON_G.toFixed(4)})
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Matched Spin-Trap Radical Adduct</div>
                      <div className="spec-kpi-value" data-testid="epr-kpi-adduct">
                        {eprEval.spinTrapResult.matchedAdduct ?? "Outside Window"}
                      </div>
                      <div className="spec-kpi-note">
                        Multiplet {eprEval.spinTrapResult.stickPattern.intensityRatioPattern} (
                        {eprEval.spinTrapResult.stickPattern.lineCount} lines) · a_H/a_N ={" "}
                        {eprEval.spinTrapResult.aHToANRatio.toFixed(2)}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Anisotropic Powder g-Tensor Diagnostics</div>
                      <div className="spec-kpi-value" style={{ fontSize: 16 }}>
                        {eprEval.tensorResult.symmetry} · {eprEval.tensorResult.species}
                      </div>
                      <div className="spec-kpi-note">
                        {eprEval.tensorResult.superoxideKanzigCohen
                          ? `Känzig-Cohen Δ = ${eprEval.tensorResult.superoxideKanzigCohen.crystalFieldSplittingEv.toFixed(2)} eV (${eprEval.tensorResult.superoxideKanzigCohen.inferredSurfaceCationSite})`
                          : eprEval.tensorResult.cu2JahnTeller
                            ? `Hathaway G = ${eprEval.tensorResult.cu2JahnTeller.hathawayGParameter.toFixed(2)} (${eprEval.tensorResult.cu2JahnTeller.groundStateOrbital})`
                            : `g_iso = ${eprEval.tensorResult.gIso.toFixed(4)}, Δg_aniso = ${eprEval.tensorResult.anisotropySpan.toFixed(4)}`}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">
                        {eprEval.sweepAnalysis
                          ? "Experimental Sweep Zero-Crossing B₀"
                          : "Hyperfine Couplings (G / MHz)"}
                      </div>
                      <div className="spec-kpi-value" style={{ fontSize: 16 }}>
                        {eprEval.sweepAnalysis
                          ? `${eprEval.sweepAnalysis.zeroCrossingFieldMt.toFixed(3)} mT (g=${eprEval.sweepAnalysis.gFactorResult.g.toFixed(4)})`
                          : `aN ${eprEval.spinTrapResult.aNGauss.toFixed(1)} G / aH ${eprEval.spinTrapResult.aHGauss.toFixed(1)} G`}
                      </div>
                      <div className="spec-kpi-note">
                        {eprEval.sweepAnalysis
                          ? `ΔB_pp = ${eprEval.sweepAnalysis.peakToPeakLinewidthMt.toFixed(3)} mT · Dyson A/B = ${eprEval.sweepAnalysis.dysonAsymmetryRatio.toFixed(2)}`
                          : `${eprEval.spinTrapResult.aNMhz.toFixed(1)} MHz (14N) · ${eprEval.spinTrapResult.aHMhz.toFixed(1)} MHz (1H)`}
                      </div>
                    </div>
                  </div>

                  <div className="spec-two-col">
                    <div className="spec-svg-frame" style={SUB_CARD_STYLE}>
                      <img
                        alt="Simulated CW-EPR first-derivative radical spin-trap spectrum"
                        data-testid="epr-svg-img"
                        src={toSvgDataUri(eprEval.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>

                    <div className="spec-table-wrap" style={{ background: "#ffffff" }}>
                      <table className="spec-table" data-testid="epr-candidates-table">
                        <thead>
                          <tr>
                            <th>Spin Adduct</th>
                            <th>Radical</th>
                            <th>Matrix</th>
                            <th>Ref (aN, aH G)</th>
                            <th>Error (G)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {eprEval.spinTrapResult.rankedCandidates.slice(0, 5).map((cand) => (
                            <tr key={cand.variantId}>
                              <td>
                                <strong>{cand.adductId}</strong>
                              </td>
                              <td>{cand.trappedSpecies}</td>
                              <td>{cand.solventMatrix}</td>
                              <td>
                                ({cand.referenceANGauss.toFixed(1)}, {cand.referenceAHGauss.toFixed(1)})
                              </td>
                              <td>
                                <span
                                  className={`spec-badge ${
                                    cand.distanceGauss <= 1.2
                                      ? "spec-badge-green"
                                      : cand.distanceGauss <= 2.5
                                        ? "spec-badge-blue"
                                        : "spec-badge-warn"
                                  }`}
                                >
                                  {cand.distanceGauss.toFixed(2)} G
                                </span>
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

          {/* ================================================================
           * SUB-TAB 5: Photoluminescence Stern-Volmer Quenching & Bi-Exponential TCSPC
           * ================================================================ */}
          {activeTab === "pl-tcspc" && (
            <div
              data-testid="subtab-pl-tcspc"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <strong style={{ fontSize: 11.8, color: "#1e3a8a", marginRight: 4 }}>
                  1-Click Photoluminescence &amp; TCSPC Presets:
                </strong>
                {PL_TCSPC_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="spec-btn spec-btn-soft"
                    data-testid={`pl-preset-${preset.id}`}
                    onClick={() => applyPlPreset(preset)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="spec-form-grid">
                <label className="spec-field">
                  <span>Unquenched Lifetime τ₀ (ns)</span>
                  <input
                    type="number"
                    step="0.1"
                    className="spec-input"
                    value={plTau0Ns}
                    onChange={(e) => setPlTau0Ns(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Diffusional Limit k_diff (M⁻¹ s⁻¹)</span>
                  <input
                    type="text"
                    className="spec-input"
                    value={plDiffLimit}
                    onChange={(e) => setPlDiffLimit(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>Bi-Exp Fast Component A₁ &amp; τ₁ (ns)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.05"
                      className="spec-input"
                      style={{ width: "48%" }}
                      value={plA1}
                      onChange={(e) => setPlA1(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.1"
                      className="spec-input"
                      style={{ width: "52%" }}
                      value={plTau1}
                      onChange={(e) => setPlTau1(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>Bi-Exp Slow Component A₂ &amp; τ₂ (ns)</span>
                  <div style={{ display: "flex", gap: 4 }}>
                    <input
                      type="number"
                      step="0.05"
                      className="spec-input"
                      style={{ width: "48%" }}
                      value={plA2}
                      onChange={(e) => setPlA2(e.target.value)}
                    />
                    <input
                      type="number"
                      step="0.1"
                      className="spec-input"
                      style={{ width: "52%" }}
                      value={plTau2}
                      onChange={(e) => setPlTau2(e.target.value)}
                    />
                  </div>
                </label>

                <label className="spec-field">
                  <span>PL Quantum Yield Φ_PL (0..1)</span>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max="1"
                    className="spec-input"
                    value={plQuantumYield}
                    onChange={(e) => setPlQuantumYield(e.target.value)}
                  />
                </label>

                <label className="spec-field">
                  <span>TCSPC Dark Background Counts</span>
                  <input
                    type="number"
                    step="1"
                    className="spec-input"
                    value={plTcspcBg}
                    onChange={(e) => setPlTcspcBg(e.target.value)}
                  />
                </label>
              </div>

              <div className="spec-two-col">
                <label className="spec-field" style={SUB_CARD_STYLE}>
                  <span>
                    Stern-Volmer Quenching Titration (CSV/TSV: quencherM, intensity,
                    lifetimeNs; ≥ 3 rows)
                  </span>
                  <textarea
                    className="spec-textarea"
                    data-testid="pl-sv-textarea"
                    value={plSvText}
                    onChange={(e) => setPlSvText(e.target.value)}
                  />
                </label>

                <label className="spec-field" style={SUB_CARD_STYLE}>
                  <span>
                    TCSPC Tail Photon-Counting Histogram (CSV/TSV: timeNs, counts; ≥ 3 rows)
                  </span>
                  <textarea
                    className="spec-textarea"
                    data-testid="pl-tcspc-textarea"
                    value={plTcspcTraceText}
                    onChange={(e) => setPlTcspcTraceText(e.target.value)}
                  />
                </label>
              </div>

              {!plEval.ok ? (
                <div className="spec-notice-bar" data-error="true">
                  {plEval.error}
                </div>
              ) : (
                <>
                  <div className="spec-kpi-grid">
                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Stern-Volmer Constant K_SV &amp; Mechanism</div>
                      <div className="spec-kpi-value" data-testid="pl-kpi-ksv">
                        {plEval.svResult.kSvPerM.toFixed(1)} M⁻¹
                      </div>
                      <div className="spec-kpi-note">
                        <strong>{plEval.svResult.mechanism}</strong> · R² ={" "}
                        {plEval.svResult.rSquared.toFixed(4)}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Bimolecular Quenching Rate k_q</div>
                      <div className="spec-kpi-value" data-testid="pl-kpi-kq">
                        {plEval.svResult.kqPerMPerSec !== null
                          ? `${plEval.svResult.kqPerMPerSec.toExponential(2)} M⁻¹s⁻¹`
                          : "Supply τ₀"}
                      </div>
                      <div className="spec-kpi-note">
                        {plEval.svResult.lifetimeSlopeKDPerM !== null
                          ? `K_D = ${plEval.svResult.lifetimeSlopeKDPerM.toFixed(1)} M⁻¹ · K_S = ${(plEval.svResult.staticKSPerM ?? 0).toFixed(1)} M⁻¹`
                          : `I₀ = ${plEval.svResult.i0.toFixed(1)}`}
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">
                        Bi-Exponential Lifetimes ⟨τ⟩_amp / ⟨τ⟩_int
                      </div>
                      <div className="spec-kpi-value" data-testid="pl-kpi-tau-avg">
                        {plEval.biResult.amplitudeAverageTauNs.toFixed(2)} /{" "}
                        {plEval.biResult.intensityAverageTauNs.toFixed(2)} ns
                      </div>
                      <div className="spec-kpi-note">
                        Intensity weights: f₁ = {(plEval.biResult.fractionalIntensity1 * 100).toFixed(1)}
                        %, f₂ = {(plEval.biResult.fractionalIntensity2 * 100).toFixed(1)}%
                      </div>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <div className="spec-kpi-label">Radiative k_r / Non-Radiative k_nr</div>
                      <div className="spec-kpi-value" style={{ fontSize: 15.5 }}>
                        {plEval.biResult.radiativeRatePerSec !== null &&
                        plEval.biResult.nonRadiativeRatePerSec !== null
                          ? `${plEval.biResult.radiativeRatePerSec.toExponential(2)} / ${plEval.biResult.nonRadiativeRatePerSec.toExponential(2)} s⁻¹`
                          : "Supply Φ_PL"}
                      </div>
                      <div className="spec-kpi-note">
                        {plEval.tailFit
                          ? `TCSPC Tail Fit: τ = ${plEval.tailFit.tauNs.toFixed(2)} ns (R² = ${plEval.tailFit.rSquared.toFixed(4)})`
                          : "Paste TCSPC histogram for tail fit"}
                      </div>
                    </div>
                  </div>

                  {plEval.svResult.warnings.length > 0 && (
                    <div
                      style={{
                        ...SUB_CARD_STYLE,
                        borderColor: "rgba(217,119,6,0.35)",
                        background: "rgba(254,243,199,0.55)",
                        fontSize: 12,
                        color: "#92400e",
                      }}
                    >
                      {plEval.svResult.warnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}

                  <div className="spec-two-col">
                    <div className="spec-svg-frame" style={SUB_CARD_STYLE}>
                      <img
                        alt="Stern-Volmer quenching regression and bi-exponential TCSPC semilog decay plot"
                        data-testid="pl-svg-img"
                        src={toSvgDataUri(plEval.svg)}
                        style={{ display: "block", width: "100%", height: "auto" }}
                      />
                    </div>

                    <div className="spec-table-wrap" style={{ background: "#ffffff" }}>
                      <table className="spec-table" data-testid="pl-sv-table">
                        <thead>
                          <tr>
                            <th>[Q] (mol/L)</th>
                            <th>I₀ / I</th>
                            <th>τ₀ / τ</th>
                            <th>(I₀/I) / (τ₀/τ)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plEval.svResult.ratios.map((row, idx) => (
                            <tr key={`${row.quencherM}-${idx}`}>
                              <td>
                                <strong>{row.quencherM.toFixed(4)}</strong>
                              </td>
                              <td>{row.i0OverI.toFixed(3)}</td>
                              <td>
                                {row.tau0OverTau !== null ? row.tau0OverTau.toFixed(3) : "—"}
                              </td>
                              <td>
                                {row.tau0OverTau !== null && row.tau0OverTau > 0
                                  ? (row.i0OverI / row.tau0OverTau).toFixed(3)
                                  : "—"}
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
        </div>
      )}
    </section>
  );
}

export default MolecularSpectroscopyAssayPanel;
