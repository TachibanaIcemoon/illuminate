import React, { useMemo, useState } from "react";
import {
  ROTAVAP_SOLVENT_CATALOG,
  calculateVacuumBoilingPoint,
  lookupBinaryAzeotrope,
  lookupSolventMiscibility,
  planDeanStarkWaterRemoval,
  recommendRotavapSettings,
  type BinaryAzeotropeLookupResult,
  type DeanStarkWaterRemovalPlan,
  type PumpVacuumTier,
  type RotavapRecommendationResult,
  type SolventMiscibilityResult,
  type VacuumBoilingPointResult,
} from "../../../shared/scientific-engines/cheminfo/rotavapVacuumAzeotrope";
import {
  EXTRACTION_SOLVENT_CATALOG,
  computePhDependentDistributionRatio,
  optimizePhSwingSeparation,
  planLiquidExtractionWorkup,
  type AqueousWashType,
  type CompleteExtractionWorkupPlan,
  type DryingGoal,
  type EmulsionRiskLevel,
  type FunctionalGroupSensitivity,
  type PhSwingSeparationResult,
  type SeparableSoluteSpec,
  type SoluteIonizationClass,
} from "../../../shared/scientific-engines/cheminfo/liquidExtractionPartitionKd";
import {
  calculateCoolingRecrystallization,
  evaluateBinaryAntiSolventSupersaturation,
  fitVantHoffSolubility,
  generateSolubilityCurve,
  optimizeAntiSolventRatio,
  type AntiSolventOptimizationResult,
  type BinaryAntiSolventEvaluation,
  type CoolingRecrystallizationResult,
  type RecrystallizationSuitabilityRating,
  type SolubilityDataPoint,
} from "../../../shared/scientific-engines/cheminfo/recrystallizationSolubility";
import {
  HANSEN_SOLVENT_DATABASE,
  areSolventsMiscible,
  computeBinaryBlend,
  computeRelativeEnergyDifference,
  computeTotalHildebrandDelta,
  findGreenBinaryBlends,
  getHansenSolvent,
  optimizeBinaryVolumeFraction,
  type GreenBinaryBlendCandidate,
  type HansenCoordinates,
  type SolventSafetyTier,
} from "../../../shared/scientific-engines/cheminfo/hansenSolubilityBlend";

export type WorkupSubTabId = "rotavap" | "extraction" | "recrystallization" | "hansen";

export interface WorkupExtractionRecrystPanelProps {
  /** Whether the collapsible Liquid Glass workbench starts expanded (default: true). */
  readonly defaultExpanded?: boolean;
  /** Initial active sub-tab (default: "rotavap"). */
  readonly initialTab?: WorkupSubTabId;
  /** Optional crude solute mass (mg) synced from parent `/separate` workspace. */
  readonly crudeMassMg?: number;
  /** Optional project/separation title for contextual header subtitle. */
  readonly projectTitle?: string;
}

// ============================================================================
// XML / SVG Escaping & Data-URI Helpers (Zero dangerouslySetInnerHTML)
// ============================================================================

function escapeXml(raw: string): string {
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

// ============================================================================
// Pure Deterministic SVG Builders for All 4 Sub-Tabs
// ============================================================================

export function buildRotavapClausiusCurveSvg(
  solventQuery: string,
  recommendation: RotavapRecommendationResult,
): string {
  const width = 520;
  const height = 220;
  const padL = 52;
  const padR = 20;
  const padT = 24;
  const padB = 36;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const pressuresMbar = [
    5, 10, 20, 35, 50, 75, 100, 150, 200, 280, 360, 450, 560, 680, 800, 900, 1013.25,
  ];
  const points = pressuresMbar.map((p) => {
    const res = calculateVacuumBoilingPoint({
      solvent: solventQuery,
      pressure: p,
      pressureUnit: "mbar",
    });
    return { p, t: res.boilingPointC };
  });

  const allTemps = [
    ...points.map((pt) => pt.t),
    recommendation.bathTempC,
    recommendation.targetVaporTempC,
    recommendation.chillerTempC,
  ];
  const minT = Math.floor(Math.min(...allTemps, -10) / 10) * 10;
  const maxT = Math.ceil(Math.max(...allTemps, 70) / 10) * 10;
  const spanT = Math.max(20, maxT - minT);

  const minLogP = Math.log10(5);
  const maxLogP = Math.log10(1050);
  const xForP = (p: number): number => {
    const clamped = Math.max(5, Math.min(1050, p));
    return padL + ((Math.log10(clamped) - minLogP) / (maxLogP - minLogP)) * plotW;
  };
  const yForT = (t: number): number => {
    const ratio = (t - minT) / spanT;
    return padT + plotH - Math.max(0, Math.min(1, ratio)) * plotH;
  };

  const polylinePts = points
    .map((pt) => `${xForP(pt.p).toFixed(1)},${yForT(pt.t).toFixed(1)}`)
    .join(" ");

  const recX = xForP(recommendation.recommendedVacuumMbar);
  const recY = yForT(recommendation.targetVaporTempC);
  const bathY = yForT(recommendation.bathTempC);
  const chillerY = yForT(recommendation.chillerTempC);

  const pTicks = [5, 10, 25, 50, 100, 250, 500, 1013];
  const tTicks: number[] = [];
  const stepT = spanT > 140 ? 40 : spanT > 80 ? 20 : 15;
  for (let t = minT; t <= maxT; t += stepT) {
    tTicks.push(t);
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="rgba(37,99,235,0.16)"/>`,
    `<text x="${padL}" y="16" font-size="11" font-weight="600" fill="#1e3a8a">${escapeXml(recommendation.solventName)} — Clausius-Clapeyron T_bp(P) &amp; Δ20 Setpoint</text>`,
    ...tTicks.map((t) => {
      const y = yForT(t).toFixed(1);
      return `<g><line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/><text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" font-size="9.5" fill="#475569" text-anchor="end">${t}°C</text></g>`;
    }),
    ...pTicks.map((p) => {
      const x = xForP(p).toFixed(1);
      return `<g><line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#eef2f7" stroke-width="1"/><text x="${x}" y="${height - 18}" font-size="9.5" fill="#475569" text-anchor="middle">${p}</text></g>`;
    }),
    `<text x="${padL + plotW / 2}" y="${height - 4}" font-size="10" fill="#334155" text-anchor="middle">Vacuum Pressure P (mbar, log scale)</text>`,
    `<line x1="${padL}" y1="${bathY.toFixed(1)}" x2="${width - padR}" y2="${bathY.toFixed(1)}" stroke="#ef4444" stroke-width="1.2" stroke-dasharray="4 3"/>`,
    `<text x="${width - padR - 4}" y="${(bathY - 4).toFixed(1)}" font-size="9" fill="#dc2626" text-anchor="end">Bath ${recommendation.bathTempC.toFixed(0)}°C</text>`,
    `<line x1="${padL}" y1="${chillerY.toFixed(1)}" x2="${width - padR}" y2="${chillerY.toFixed(1)}" stroke="#0284c7" stroke-width="1.2" stroke-dasharray="4 3"/>`,
    `<text x="${width - padR - 4}" y="${(chillerY - 4).toFixed(1)}" font-size="9" fill="#0369a1" text-anchor="end">Chiller ${recommendation.chillerTempC.toFixed(0)}°C</text>`,
    `<polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${polylinePts}"/>`,
    `<circle cx="${recX.toFixed(1)}" cy="${recY.toFixed(1)}" r="5.5" fill="#1d4ed8" stroke="#ffffff" stroke-width="2"/>`,
    `<text x="${Math.min(width - padR - 70, recX + 8).toFixed(1)}" y="${Math.max(padT + 12, recY - 7).toFixed(1)}" font-size="9.5" font-weight="600" fill="#1e40af">${recommendation.recommendedVacuumMbar.toFixed(0)} mbar / ${recommendation.targetVaporTempC.toFixed(1)}°C</text>`,
    `</svg>`,
  ].join("");
}

export function buildPhExtractionProfileSvg(
  soluteA: SeparableSoluteSpec,
  soluteB: SeparableSoluteSpec,
  aqueousVolumeMl: number,
  organicVolumePerStageMl: number,
  stages: number,
  optimalPh: number,
  operatingPh: number,
): string {
  const width = 520;
  const height = 220;
  const padL = 46;
  const padR = 20;
  const padT = 26;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xForPh = (ph: number): number => padL + ((ph - 1) / 12) * plotW;
  const yForPct = (pct: number): number =>
    padT + plotH - (Math.max(0, Math.min(100, pct)) / 100) * plotH;

  const ptsA: string[] = [];
  const ptsB: string[] = [];
  for (let ph = 1; ph <= 13.001; ph += 0.25) {
    const distA = computePhDependentDistributionRatio({
      kd: soluteA.kd,
      logP: soluteA.logP,
      ionizationClass: soluteA.ionizationClass,
      pH: ph,
      pKa: soluteA.pKa,
      pKaAcid: soluteA.pKaAcid,
      pKaBase: soluteA.pKaBase,
    });
    const distB = computePhDependentDistributionRatio({
      kd: soluteB.kd,
      logP: soluteB.logP,
      ionizationClass: soluteB.ionizationClass,
      pH: ph,
      pKa: soluteB.pKa,
      pKaAcid: soluteB.pKaAcid,
      pKaBase: soluteB.pKaBase,
    });
    const eA = (distA.distributionRatioD * organicVolumePerStageMl) / aqueousVolumeMl;
    const eB = (distB.distributionRatioD * organicVolumePerStageMl) / aqueousVolumeMl;
    const recA = (1 - Math.pow(1 / (1 + eA), stages)) * 100;
    const recB = (1 - Math.pow(1 / (1 + eB), stages)) * 100;
    ptsA.push(`${xForPh(ph).toFixed(1)},${yForPct(recA).toFixed(1)}`);
    ptsB.push(`${xForPh(ph).toFixed(1)},${yForPct(recB).toFixed(1)}`);
  }

  const optX = xForPh(Math.max(1, Math.min(13, optimalPh)));
  const opX = xForPh(Math.max(1, Math.min(13, operatingPh)));

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="rgba(37,99,235,0.16)"/>`,
    `<text x="${padL}" y="16" font-size="11" font-weight="600" fill="#1e3a8a">pH-Swing ${stages}-Stage Organic Extraction Recovery Profile</text>`,
    ...[0, 25, 50, 75, 100].map((pct) => {
      const y = yForPct(pct).toFixed(1);
      return `<g><line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/><text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" font-size="9.5" fill="#475569" text-anchor="end">${pct}%</text></g>`;
    }),
    ...[1, 3, 5, 7, 9, 11, 13].map((ph) => {
      const x = xForPh(ph).toFixed(1);
      return `<g><line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#eef2f7" stroke-width="1"/><text x="${x}" y="${height - 17}" font-size="9.5" fill="#475569" text-anchor="middle">${ph}</text></g>`;
    }),
    `<text x="${padL + plotW / 2}" y="${height - 4}" font-size="10" fill="#334155" text-anchor="middle">Aqueous Phase pH</text>`,
    `<line x1="${optX.toFixed(1)}" y1="${padT}" x2="${optX.toFixed(1)}" y2="${padT + plotH}" stroke="#059669" stroke-width="1.6" stroke-dasharray="5 3"/>`,
    `<text x="${Math.min(width - padR - 45, optX + 4).toFixed(1)}" y="${padT + 11}" font-size="9" font-weight="600" fill="#047857">pH* ${optimalPh.toFixed(2)}</text>`,
    `<line x1="${opX.toFixed(1)}" y1="${padT}" x2="${opX.toFixed(1)}" y2="${padT + plotH}" stroke="#6366f1" stroke-width="1.2" stroke-dasharray="2 2"/>`,
    `<polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${ptsA.join(" ")}"/>`,
    `<polyline fill="none" stroke="#d97706" stroke-width="2.2" points="${ptsB.join(" ")}"/>`,
    `<rect x="${width - 188}" y="5" width="168" height="16" rx="4" fill="rgba(255,255,255,0.88)"/>`,
    `<circle cx="${width - 178}" cy="13" r="3.5" fill="#2563eb"/>`,
    `<text x="${width - 171}" y="16" font-size="9" fill="#1e3a8a">${escapeXml(soluteA.name.slice(0, 12))}</text>`,
    `<circle cx="${width - 96}" cy="13" r="3.5" fill="#d97706"/>`,
    `<text x="${width - 89}" y="16" font-size="9" fill="#92400e">${escapeXml(soluteB.name.slice(0, 12))}</text>`,
    `</svg>`,
  ].join("");
}

export function buildRecrystallizationDualSvg(
  cooling: CoolingRecrystallizationResult,
  antiOpt: AntiSolventOptimizationResult,
  currentEval: BinaryAntiSolventEvaluation,
  goodSolventVolumeMl: number,
  soluteMassMg: number,
  goodSolubilityMgPerMl: number,
  antiSolubilityMgPerMl: number,
  beta12: number,
): string {
  const width = 540;
  const height = 220;

  // Left sub-plot: Van 't Hoff Solubility S(T)
  const lX0 = 46;
  const lW = 196;
  const pY0 = 28;
  const pH = 156;
  const minT = Math.min(0, cooling.coldTemperatureC - 5);
  const maxT = Math.max(cooling.hotTemperatureC + 5, minT + 25);
  const curve = generateSolubilityCurve(cooling.model, minT, maxT, Math.max(1, (maxT - minT) / 36));
  const maxS = Math.max(...curve.map((c) => c.solubilityMgPerMl), cooling.hotSolubilityMgPerMl, 1);

  const lx = (t: number): number => lX0 + ((t - minT) / (maxT - minT)) * lW;
  const ly = (s: number): number => pY0 + pH - Math.max(0, Math.min(1, s / (maxS * 1.08))) * pH;
  const coolingPts = curve.map((c) => `${lx(c.temperatureC).toFixed(1)},${ly(c.solubilityMgPerMl).toFixed(1)}`).join(" ");

  // Right sub-plot: Anti-Solvent Recovery % vs V_anti / V_good ratio r
  const rX0 = 306;
  const rW = 212;
  const maxR = Math.max(6, Math.ceil(Math.max(antiOpt.optimalYieldPoint.antiSolventToSolventRatio * 1.6, currentEval.antiSolventToSolventRatio * 1.25, 8)));
  const rx = (r: number): number => rX0 + (Math.min(maxR, Math.max(0, r)) / maxR) * rW;
  const ry = (pct: number): number => pY0 + pH - (Math.max(0, Math.min(100, pct)) / 100) * pH;

  const antiPts: string[] = [];
  for (let i = 0; i <= 48; i++) {
    const r = (maxR * i) / 48;
    const ev = evaluateBinaryAntiSolventSupersaturation({
      soluteMassMg,
      goodSolventVolumeMl,
      antiSolventVolumeMl: goodSolventVolumeMl * r,
      goodSolventSolubilityMgPerMl: goodSolubilityMgPerMl,
      antiSolventSolubilityMgPerMl: antiSolubilityMgPerMl,
      interactionParameterBeta12: beta12,
    });
    antiPts.push(`${rx(r).toFixed(1)},${ry(ev.theoreticalRecoveryPct).toFixed(1)}`);
  }

  const optR = antiOpt.optimalYieldPoint.antiSolventToSolventRatio;
  const optPct = antiOpt.optimalYieldPoint.theoreticalRecoveryPct;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="rgba(37,99,235,0.16)"/>`,
    // Left chart frame
    `<text x="${lX0}" y="17" font-size="10.5" font-weight="600" fill="#1e3a8a">Van 't Hoff S(T) Cooling Curve</text>`,
    `<rect x="${lX0}" y="${pY0}" width="${lW}" height="${pH}" fill="#ffffff" stroke="#dbeafe"/>`,
    `<polyline fill="none" stroke="#2563eb" stroke-width="2.3" points="${coolingPts}"/>`,
    `<circle cx="${lx(cooling.hotTemperatureC).toFixed(1)}" cy="${ly(cooling.hotSolubilityMgPerMl).toFixed(1)}" r="4.5" fill="#dc2626" stroke="#fff" stroke-width="1.5"/>`,
    `<circle cx="${lx(cooling.coldTemperatureC).toFixed(1)}" cy="${ly(cooling.coldSolubilityMgPerMl).toFixed(1)}" r="4.5" fill="#0284c7" stroke="#fff" stroke-width="1.5"/>`,
    `<text x="${lX0}" y="${height - 18}" font-size="9" fill="#475569">${minT.toFixed(0)}°C</text>`,
    `<text x="${lX0 + lW}" y="${height - 18}" font-size="9" fill="#475569" text-anchor="end">${maxT.toFixed(0)}°C</text>`,
    `<text x="${lX0 - 4}" y="${pY0 + 8}" font-size="8.5" fill="#475569" text-anchor="end">${maxS.toFixed(0)}</text>`,
    `<text x="${lX0 - 4}" y="${pY0 + pH}" font-size="8.5" fill="#475569" text-anchor="end">0</text>`,
    `<text x="${lX0 + lW / 2}" y="${height - 5}" font-size="9.5" fill="#334155" text-anchor="middle">Temp (°C) · S (mg/mL)</text>`,
    // Right chart frame
    `<text x="${rX0}" y="17" font-size="10.5" font-weight="600" fill="#1e3a8a">Anti-Solvent Yield vs Ratio r = V_anti/V_good</text>`,
    `<rect x="${rX0}" y="${pY0}" width="${rW}" height="${pH}" fill="#ffffff" stroke="#dbeafe"/>`,
    ...[25, 50, 75, 100].map((pct) => {
      const y = ry(pct).toFixed(1);
      return `<g><line x1="${rX0}" y1="${y}" x2="${rX0 + rW}" y2="${y}" stroke="#eff6ff"/><text x="${rX0 - 5}" y="${(Number(y) + 3).toFixed(1)}" font-size="8.5" fill="#475569" text-anchor="end">${pct}%</text></g>`;
    }),
    `<polyline fill="none" stroke="#059669" stroke-width="2.3" points="${antiPts.join(" ")}"/>`,
    `<circle cx="${rx(optR).toFixed(1)}" cy="${ry(optPct).toFixed(1)}" r="5" fill="#047857" stroke="#fff" stroke-width="1.5"/>`,
    `<circle cx="${rx(currentEval.antiSolventToSolventRatio).toFixed(1)}" cy="${ry(currentEval.theoreticalRecoveryPct).toFixed(1)}" r="4.2" fill="#2563eb" stroke="#fff" stroke-width="1.5"/>`,
    `<text x="${rX0}" y="${height - 18}" font-size="9" fill="#475569">r=0</text>`,
    `<text x="${rX0 + rW}" y="${height - 18}" font-size="9" fill="#475569" text-anchor="end">r=${maxR}</text>`,
    `<text x="${rX0 + rW / 2}" y="${height - 5}" font-size="9.5" fill="#334155" text-anchor="middle">Opt r*=${optR.toFixed(2)} (${optPct.toFixed(1)}%)</text>`,
    `</svg>`,
  ].join("");
}

export function buildHansen2dProjectionSvg(
  targetCoords: HansenCoordinates,
  targetLabel: string,
  r0: number,
  blendInfo: {
    readonly solvent1Label: string;
    readonly solvent1Coords: HansenCoordinates;
    readonly solvent2Label: string;
    readonly solvent2Coords: HansenCoordinates;
    readonly deltaMix: HansenCoordinates;
    readonly blendLabel: string;
  } | null,
): string {
  const width = 520;
  const height = 224;
  const padL = 48;
  const padR = 24;
  const padT = 26;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const pValues = [targetCoords.deltaP - r0 - 2, targetCoords.deltaP + r0 + 2, 0, 22];
  const hValues = [targetCoords.deltaH - r0 - 2, targetCoords.deltaH + r0 + 2, 0, 26];
  if (blendInfo) {
    pValues.push(
      blendInfo.solvent1Coords.deltaP,
      blendInfo.solvent2Coords.deltaP,
      blendInfo.deltaMix.deltaP,
    );
    hValues.push(
      blendInfo.solvent1Coords.deltaH,
      blendInfo.solvent2Coords.deltaH,
      blendInfo.deltaMix.deltaH,
    );
  }
  const minP = Math.max(0, Math.floor(Math.min(...pValues)));
  const maxP = Math.ceil(Math.max(...pValues)) + 2;
  const minH = Math.max(0, Math.floor(Math.min(...hValues)));
  const maxH = Math.ceil(Math.max(...hValues)) + 2;

  const xForP = (p: number): number => padL + ((p - minP) / Math.max(4, maxP - minP)) * plotW;
  const yForH = (h: number): number =>
    padT + plotH - ((h - minH) / Math.max(4, maxH - minH)) * plotH;

  const rxPx = (r0 / Math.max(4, maxP - minP)) * plotW;
  const ryPx = (r0 / Math.max(4, maxH - minH)) * plotH;
  const tx = xForP(targetCoords.deltaP);
  const ty = yForH(targetCoords.deltaH);

  const pStep = maxP - minP > 20 ? 5 : 4;
  const hStep = maxH - minH > 24 ? 6 : 4;
  const pTicks: number[] = [];
  for (let p = minP; p <= maxP; p += pStep) pTicks.push(p);
  const hTicks: number[] = [];
  for (let h = minH; h <= maxH; h += hStep) hTicks.push(h);

  const blendElements: string[] = [];
  if (blendInfo) {
    const s1x = xForP(blendInfo.solvent1Coords.deltaP);
    const s1y = yForH(blendInfo.solvent1Coords.deltaH);
    const s2x = xForP(blendInfo.solvent2Coords.deltaP);
    const s2y = yForH(blendInfo.solvent2Coords.deltaH);
    const mx = xForP(blendInfo.deltaMix.deltaP);
    const my = yForH(blendInfo.deltaMix.deltaH);

    blendElements.push(
      `<line x1="${s1x.toFixed(1)}" y1="${s1y.toFixed(1)}" x2="${s2x.toFixed(1)}" y2="${s2y.toFixed(1)}" stroke="#64748b" stroke-width="1.6" stroke-dasharray="4 3"/>`,
      `<circle cx="${s1x.toFixed(1)}" cy="${s1y.toFixed(1)}" r="4.5" fill="#2563eb" stroke="#fff" stroke-width="1.5"/>`,
      `<text x="${(s1x + 6).toFixed(1)}" y="${(s1y + 3).toFixed(1)}" font-size="9" fill="#1e40af">${escapeXml(blendInfo.solvent1Label)}</text>`,
      `<circle cx="${s2x.toFixed(1)}" cy="${s2y.toFixed(1)}" r="4.5" fill="#0284c7" stroke="#fff" stroke-width="1.5"/>`,
      `<text x="${(s2x + 6).toFixed(1)}" y="${(s2y + 3).toFixed(1)}" font-size="9" fill="#0369a1">${escapeXml(blendInfo.solvent2Label)}</text>`,
      `<circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="5.5" fill="#059669" stroke="#ffffff" stroke-width="2"/>`,
      `<text x="${Math.min(width - padR - 85, mx + 7).toFixed(1)}" y="${Math.max(padT + 11, my - 6).toFixed(1)}" font-size="9.5" font-weight="600" fill="#047857">${escapeXml(blendInfo.blendLabel)}</text>`,
    );
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#f8fbff" stroke="rgba(37,99,235,0.16)"/>`,
    `<text x="${padL}" y="16" font-size="11" font-weight="600" fill="#1e3a8a">Hansen (δP, δH) Solubility Sphere Projection (R₀ = ${r0.toFixed(1)} MPa⁰·⁵)</text>`,
    ...hTicks.map((h) => {
      const y = yForH(h).toFixed(1);
      return `<g><line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#e2e8f0"/><text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" font-size="9" fill="#475569" text-anchor="end">${h}</text></g>`;
    }),
    ...pTicks.map((p) => {
      const x = xForP(p).toFixed(1);
      return `<g><line x1="${x}" y1="${padT}" x2="${x}" y2="${padT + plotH}" stroke="#eef2f7"/><text x="${x}" y="${height - 17}" font-size="9" fill="#475569" text-anchor="middle">${p}</text></g>`;
    }),
    `<text x="${padL + plotW / 2}" y="${height - 4}" font-size="10" fill="#334155" text-anchor="middle">Polar Parameter δP (MPa⁰·⁵) vs Hydrogen-Bonding δH (MPa⁰·⁵)</text>`,
    `<ellipse cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" rx="${rxPx.toFixed(1)}" ry="${ryPx.toFixed(1)}" fill="rgba(16,185,129,0.10)" stroke="#10b981" stroke-width="1.5" stroke-dasharray="5 3"/>`,
    `<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="5" fill="#dc2626" stroke="#ffffff" stroke-width="1.6"/>`,
    `<text x="${(tx + 7).toFixed(1)}" y="${(ty + 12).toFixed(1)}" font-size="9.5" font-weight="600" fill="#b91c1c">Target: ${escapeXml(targetLabel)}</text>`,
    ...blendElements,
    `</svg>`,
  ].join("");
}

// ============================================================================
// Wet-Lab Realistic Presets for Each Sub-Tab
// ============================================================================

interface RotavapPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly primarySolvent: string;
  readonly secondSolvent: string;
  readonly bathTempC: number;
  readonly deltaTempC: number;
  readonly maxOperatingPressureMbar: number;
  readonly minPumpVacuumMbar: number;
  readonly probePressureMbar: number;
  readonly entrainerSolvent: string;
  readonly reactionScaleMmol: number;
  readonly equivalentsWaterFormed: number;
  readonly trapSideArmVolumeMl: number;
}

const ROTAVAP_PRESETS: readonly RotavapPreset[] = [
  {
    id: "etoac-flash",
    label: "EtOAc/Hexane 柱层析馏分旋蒸",
    badge: "20-40-60 标准",
    primarySolvent: "ethyl_acetate",
    secondSolvent: "hexane",
    bathTempC: 60,
    deltaTempC: 20,
    maxOperatingPressureMbar: 850,
    minPumpVacuumMbar: 10,
    probePressureMbar: 240,
    entrainerSolvent: "toluene",
    reactionScaleMmol: 10,
    equivalentsWaterFormed: 1,
    trapSideArmVolumeMl: 10,
  },
  {
    id: "toluene-deanstark",
    label: "甲苯 Dean-Stark 缩合回流分水",
    badge: "20.2 wt% H₂O",
    primarySolvent: "toluene",
    secondSolvent: "acetic_acid",
    bathTempC: 60,
    deltaTempC: 20,
    maxOperatingPressureMbar: 850,
    minPumpVacuumMbar: 8,
    probePressureMbar: 77,
    entrainerSolvent: "toluene",
    reactionScaleMmol: 25,
    equivalentsWaterFormed: 1,
    trapSideArmVolumeMl: 10,
  },
  {
    id: "dmf-deep-vac",
    label: "DMF 高沸点溶剂隔膜泵深真空浓缩",
    badge: "高沸点防暴沸",
    primarySolvent: "dimethylformamide",
    secondSolvent: "water",
    bathTempC: 60,
    deltaTempC: 20,
    maxOperatingPressureMbar: 850,
    minPumpVacuumMbar: 15,
    probePressureMbar: 11,
    entrainerSolvent: "acetonitrile",
    reactionScaleMmol: 8,
    equivalentsWaterFormed: 1,
    trapSideArmVolumeMl: 10,
  },
  {
    id: "dcm-heavy-trap",
    label: "DCM 挥发防冷阱穿透 & 下回流分水",
    badge: "重于水下层回流",
    primarySolvent: "dichloromethane",
    secondSolvent: "methanol",
    bathTempC: 40,
    deltaTempC: 20,
    maxOperatingPressureMbar: 850,
    minPumpVacuumMbar: 10,
    probePressureMbar: 550,
    entrainerSolvent: "dichloromethane",
    reactionScaleMmol: 15,
    equivalentsWaterFormed: 1,
    trapSideArmVolumeMl: 10,
  },
];

interface ExtractionPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly organicSolvent: string;
  readonly aqueousVolumeMl: number;
  readonly organicVolumePerStageMl: number;
  readonly stages: number;
  readonly operatingPh: number;
  readonly initialMassMg: number;
  readonly washType: AqueousWashType;
  readonly miscibleCosolventPct: number;
  readonly hasSurfactant: boolean;
  readonly hasParticulates: boolean;
  readonly dryingGoal: DryingGoal;
  readonly ambientTempC: number;
  readonly functionalGroups: readonly FunctionalGroupSensitivity[];
  readonly soluteA: {
    readonly name: string;
    readonly logP: number;
    readonly ionizationClass: SoluteIonizationClass;
    readonly pKa: number;
  };
  readonly soluteB: {
    readonly name: string;
    readonly logP: number;
    readonly ionizationClass: SoluteIonizationClass;
    readonly pKa: number;
  };
}

const EXTRACTION_PRESETS: readonly ExtractionPreset[] = [
  {
    id: "acid-amine-swing",
    label: "苯甲酸 vs 苯胺 pH 摆动正交萃取",
    badge: "EtOAc · MgSO4",
    organicSolvent: "etoac",
    aqueousVolumeMl: 100,
    organicVolumePerStageMl: 40,
    stages: 3,
    operatingPh: 8.3,
    initialMassMg: 500,
    washType: "sat_nahco3",
    miscibleCosolventPct: 0,
    hasSurfactant: false,
    hasParticulates: false,
    dryingGoal: "routine_workup",
    ambientTempC: 22,
    functionalGroups: ["amine"],
    soluteA: { name: "Aniline (Base)", logP: 0.9, ionizationClass: "base", pKa: 4.6 },
    soluteB: { name: "Benzoic Acid", logP: 1.87, ionizationClass: "acid", pKa: 4.2 },
  },
  {
    id: "epoxide-labile",
    label: "酸敏感环氧化物温和萃取与干燥",
    badge: "MTBE · Na2SO4",
    organicSolvent: "mtbe",
    aqueousVolumeMl: 80,
    organicVolumePerStageMl: 35,
    stages: 3,
    operatingPh: 7.0,
    initialMassMg: 420,
    washType: "water",
    miscibleCosolventPct: 0,
    hasSurfactant: false,
    hasParticulates: false,
    dryingGoal: "routine_workup",
    ambientTempC: 22,
    functionalGroups: ["epoxide", "acetal_ketal"],
    soluteA: { name: "Chiral Epoxide", logP: 1.65, ionizationClass: "neutral", pKa: 7.0 },
    soluteB: { name: "Acidic Byproduct", logP: 1.1, ionizationClass: "acid", pKa: 4.5 },
  },
  {
    id: "dcm-alkaline-amine",
    label: "叔胺 DCM 碱性萃取与乳化/干燥诊断",
    badge: "DCM · K2CO3",
    organicSolvent: "dcm",
    aqueousVolumeMl: 100,
    organicVolumePerStageMl: 35,
    stages: 3,
    operatingPh: 11.4,
    initialMassMg: 600,
    washType: "sat_na2co3",
    miscibleCosolventPct: 8,
    hasSurfactant: true,
    hasParticulates: false,
    dryingGoal: "routine_workup",
    ambientTempC: 22,
    functionalGroups: ["amine", "pyridine_heterocycle"],
    soluteA: { name: "Pyridyl Amine", logP: 1.45, ionizationClass: "base", pKa: 9.2 },
    soluteB: { name: "Phenol Impurity", logP: 1.46, ionizationClass: "acid", pKa: 9.95 },
  },
  {
    id: "mecn-3a-sieve",
    label: "乙腈超干精制 (3A MS 孔径排阻)",
    badge: "MeCN · 3A MS",
    organicSolvent: "mecn",
    aqueousVolumeMl: 60,
    organicVolumePerStageMl: 30,
    stages: 3,
    operatingPh: 7.0,
    initialMassMg: 300,
    washType: "sat_brine",
    miscibleCosolventPct: 0,
    hasSurfactant: false,
    hasParticulates: false,
    dryingGoal: "ultra_dry_polishing",
    ambientTempC: 22,
    functionalGroups: ["nitrile", "aldehyde"],
    soluteA: { name: "DFF Aldehyde", logP: 0.75, ionizationClass: "neutral", pKa: 7.0 },
    soluteB: { name: "FDCA Diacid", logP: 0.4, ionizationClass: "acid", pKa: 3.1 },
  },
];

interface RecrystPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly soluteMassMg: number;
  readonly hotTempC: number;
  readonly coldTempC: number;
  readonly hotExcessPct: number;
  readonly coldWashMl: number;
  readonly wetCakeHoldupMlPerG: number;
  readonly points: readonly SolubilityDataPoint[];
  readonly goodSolventMl: number;
  readonly antiSolventMl: number;
  readonly goodSolubilityMgPerMl: number;
  readonly antiSolubilityMgPerMl: number;
  readonly beta12: number;
  readonly targetAntiRecoveryPct: number;
}

const RECRYST_PRESETS: readonly RecrystPreset[] = [
  {
    id: "dff-etoh-heptane",
    label: "2,5-DFF 乙醇降温重结晶 + EtOAc/正庚烷反溶剂",
    badge: "高收率晶型可控",
    soluteMassMg: 1000,
    hotTempC: 75,
    coldTempC: 0,
    hotExcessPct: 5,
    coldWashMl: 1.5,
    wetCakeHoldupMlPerG: 0.3,
    points: [
      { temperatureC: 0, solubilityMgPerMl: 8.5 },
      { temperatureC: 25, solubilityMgPerMl: 24.0 },
      { temperatureC: 50, solubilityMgPerMl: 62.0 },
      { temperatureC: 75, solubilityMgPerMl: 145.0 },
    ],
    goodSolventMl: 6.0,
    antiSolventMl: 18.0,
    goodSolubilityMgPerMl: 180.0,
    antiSolubilityMgPerMl: 2.2,
    beta12: 0,
    targetAntiRecoveryPct: 92,
  },
  {
    id: "benzoic-water",
    label: "苯甲酸水相热溶冷析经典重结晶",
    badge: "95 °C → 4 °C",
    soluteMassMg: 1500,
    hotTempC: 95,
    coldTempC: 4,
    hotExcessPct: 8,
    coldWashMl: 5.0,
    wetCakeHoldupMlPerG: 0.4,
    points: [
      { temperatureC: 4, solubilityMgPerMl: 1.8 },
      { temperatureC: 25, solubilityMgPerMl: 3.4 },
      { temperatureC: 60, solubilityMgPerMl: 11.6 },
      { temperatureC: 95, solubilityMgPerMl: 68.0 },
    ],
    goodSolventMl: 8.0,
    antiSolventMl: 24.0,
    goodSolubilityMgPerMl: 220.0,
    antiSolubilityMgPerMl: 3.4,
    beta12: -0.2,
    targetAntiRecoveryPct: 90,
  },
  {
    id: "crash-oiling-risk",
    label: "高过饱和度反溶剂倾倒暴析出油预警",
    badge: "S_R > 8 暴析风险",
    soluteMassMg: 1200,
    hotTempC: 65,
    coldTempC: 5,
    hotExcessPct: 5,
    coldWashMl: 1.0,
    wetCakeHoldupMlPerG: 0.35,
    points: [
      { temperatureC: 5, solubilityMgPerMl: 14.0 },
      { temperatureC: 35, solubilityMgPerMl: 42.0 },
      { temperatureC: 65, solubilityMgPerMl: 110.0 },
    ],
    goodSolventMl: 4.0,
    antiSolventMl: 14.0,
    goodSolubilityMgPerMl: 320.0,
    antiSolubilityMgPerMl: 0.8,
    beta12: 0,
    targetAntiRecoveryPct: 95,
  },
];

interface HansenPreset {
  readonly id: string;
  readonly label: string;
  readonly badge: string;
  readonly mode: "catalog" | "custom";
  readonly targetSolventId: string;
  readonly customD: number;
  readonly customP: number;
  readonly customH: number;
  readonly r0: number;
  readonly includeProblematic: boolean;
  readonly aproticOnly: boolean;
  readonly maxBpC: string;
  readonly manualSolvent1: string;
  readonly manualSolvent2: string;
  readonly manualPhi1Pct: number;
}

const HANSEN_PRESETS: readonly HansenPreset[] = [
  {
    id: "replace-dcm",
    label: "替代二氯甲烷 DCM (萃取/层析洗脱)",
    badge: "δ(18.2, 6.3, 6.1)",
    mode: "catalog",
    targetSolventId: "dcm",
    customD: 18.2,
    customP: 6.3,
    customH: 6.1,
    r0: 4.0,
    includeProblematic: false,
    aproticOnly: true,
    maxBpC: "160",
    manualSolvent1: "anisole",
    manualSolvent2: "mek",
    manualPhi1Pct: 63,
  },
  {
    id: "replace-dmf",
    label: "替代 DMF (极性非质子偶联/缩合)",
    badge: "δ(17.4, 13.7, 11.3)",
    mode: "catalog",
    targetSolventId: "dmf",
    customD: 17.4,
    customP: 13.7,
    customH: 11.3,
    r0: 4.0,
    includeProblematic: false,
    aproticOnly: false,
    maxBpC: "",
    manualSolvent1: "cyrene",
    manualSolvent2: "ethanol",
    manualPhi1Pct: 68,
  },
  {
    id: "replace-nmp",
    label: "替代 NMP (高沸点极性浆料/膜溶解)",
    badge: "δ(18.0, 12.3, 7.2)",
    mode: "catalog",
    targetSolventId: "nmp",
    customD: 18.0,
    customP: 12.3,
    customH: 7.2,
    r0: 4.0,
    includeProblematic: false,
    aproticOnly: true,
    maxBpC: "",
    manualSolvent1: "gamma_valerolactone",
    manualSolvent2: "cyrene",
    manualPhi1Pct: 75,
  },
  {
    id: "custom-furan",
    label: "自定义呋喃醛类产物溶质球匹配",
    badge: "R₀ = 4.5 MPa⁰·⁵",
    mode: "custom",
    targetSolventId: "dcm",
    customD: 16.4,
    customP: 8.8,
    customH: 9.6,
    r0: 4.5,
    includeProblematic: false,
    aproticOnly: false,
    maxBpC: "120",
    manualSolvent1: "ethyl_acetate",
    manualSolvent2: "ethanol",
    manualPhi1Pct: 72,
  },
];

const FUNCTIONAL_GROUP_OPTIONS: ReadonlyArray<{
  readonly id: FunctionalGroupSensitivity;
  readonly label: string;
}> = [
  { id: "epoxide", label: "环氧化物 (Epoxide)" },
  { id: "acetal_ketal", label: "缩醛/缩酮 (Acetal)" },
  { id: "silyl_enol_ether", label: "硅烯醇醚 (Silyl Enol)" },
  { id: "amine", label: "脂肪胺/芳香胺 (Amine)" },
  { id: "chelating_polyamine", label: "多胺螯合体 (Polyamine)" },
  { id: "pyridine_heterocycle", label: "吡啶杂环 (Pyridine)" },
  { id: "carboxylic_acid", label: "羧酸 (Carboxylic Acid)" },
  { id: "aldehyde", label: "醛基 (Aldehyde)" },
  { id: "base_sensitive_ester", label: "碱敏酯 (Ester)" },
  { id: "alcohol", label: "醇羟基 (Alcohol)" },
  { id: "nitrile", label: "氰基 (Nitrile)" },
];

// ============================================================================
// Liquid Glass UI Style Tokens (macOS 26 Blue & White)
// ============================================================================

const CARD_SHELL_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  background: "linear-gradient(180deg, rgba(255,255,255,0.97) 0%, rgba(243,248,255,0.94) 100%)",
  boxShadow: "0 10px 28px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255,255,255,0.9)",
  padding: "14px 16px",
  display: "flex",
  flexDirection: "column",
  gap: 12,
  color: "#0f172a",
};

const SUBCARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  background: "rgba(255,255,255,0.92)",
  padding: "11px 13px",
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

const KPI_TILE_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 10,
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  padding: "8px 11px",
  display: "flex",
  flexDirection: "column",
  gap: 2,
};

const INPUT_STYLE: React.CSSProperties = {
  height: 28,
  padding: "2px 8px",
  border: "1px solid rgba(37,99,235,0.24)",
  borderRadius: 7,
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12,
  fontVariantNumeric: "tabular-nums",
};

const LABEL_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 3,
  fontSize: 11.5,
  fontWeight: 560,
  color: "#334155",
};

function formatPumpTier(tier: PumpVacuumTier): string {
  switch (tier) {
    case "gentle_diaphragm_gt_100mbar":
      return "温和隔膜泵 (> 100 mbar)";
    case "standard_diaphragm_10_to_100mbar":
      return "标准双级 PTFE 隔膜泵 (10–100 mbar)";
    case "deep_vacuum_lt_10mbar":
      return "深真空化学杂交泵/油泵 (< 10 mbar)";
  }
}

function formatRiskBadge(level: EmulsionRiskLevel): { label: string; color: string; bg: string } {
  switch (level) {
    case "low":
      return { label: "低风险 (Low)", color: "#15803d", bg: "rgba(22,163,74,0.12)" };
    case "moderate":
      return { label: "中等乳化倾向 (Moderate)", color: "#b45309", bg: "rgba(217,119,6,0.14)" };
    case "high":
      return { label: "高乳化预警 (High)", color: "#c2410c", bg: "rgba(234,88,12,0.15)" };
    case "critical":
      return { label: "严重互溶/相倒置 (Critical)", color: "#b91c1c", bg: "rgba(220,38,38,0.15)" };
  }
}

function formatSuitabilityBadge(rating: RecrystallizationSuitabilityRating): {
  label: string;
  color: string;
  bg: string;
} {
  switch (rating) {
    case "excellent":
      return { label: "Excellent · 极佳重结晶体系", color: "#15803d", bg: "rgba(22,163,74,0.12)" };
    case "good":
      return { label: "Good · 良好结晶回收", color: "#0369a1", bg: "rgba(2,132,199,0.12)" };
    case "moderate":
      return { label: "Moderate · 中等收率需浓缩母液", color: "#b45309", bg: "rgba(217,119,6,0.14)" };
    case "poor":
      return { label: "Poor · 回收偏低", color: "#c2410c", bg: "rgba(234,88,12,0.15)" };
    case "unsuitable":
      return { label: "Unsuitable · 不适用降温结晶", color: "#b91c1c", bg: "rgba(220,38,38,0.15)" };
  }
}

function formatSafetyTierBadge(tier: SolventSafetyTier): {
  label: string;
  color: string;
  bg: string;
} {
  switch (tier) {
    case "recommended":
      return { label: "CHEM21 Recommended", color: "#15803d", bg: "rgba(22,163,74,0.13)" };
    case "problematic":
      return { label: "CHEM21 Problematic", color: "#b45309", bg: "rgba(217,119,6,0.14)" };
    case "hazardous":
      return { label: "CHEM21 Hazardous", color: "#b91c1c", bg: "rgba(220,38,38,0.15)" };
  }
}

// ============================================================================
// Main Component: WorkupExtractionRecrystPanel
// ============================================================================

export function WorkupExtractionRecrystPanel({
  defaultExpanded = true,
  initialTab = "rotavap",
  crudeMassMg,
  projectTitle,
}: WorkupExtractionRecrystPanelProps): React.ReactElement {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<WorkupSubTabId>(initialTab);

  // ---------------- SUB-TAB 1: Rotavap Δ20, Azeotrope & Dean-Stark ----------------
  const defaultRotavap = ROTAVAP_PRESETS[0]!;
  const [rotavapPresetId, setRotavapPresetId] = useState<string>(defaultRotavap.id);
  const [primarySolvent, setPrimarySolvent] = useState<string>(defaultRotavap.primarySolvent);
  const [secondSolvent, setSecondSolvent] = useState<string>(defaultRotavap.secondSolvent);
  const [bathTempC, setBathTempC] = useState<number>(defaultRotavap.bathTempC);
  const [deltaTempC, setDeltaTempC] = useState<number>(defaultRotavap.deltaTempC);
  const [maxOpPressureMbar, setMaxOpPressureMbar] = useState<number>(
    defaultRotavap.maxOperatingPressureMbar,
  );
  const [minPumpMbar, setMinPumpMbar] = useState<number>(defaultRotavap.minPumpVacuumMbar);
  const [probePressureMbar, setProbePressureMbar] = useState<number>(
    defaultRotavap.probePressureMbar,
  );
  const [entrainerSolvent, setEntrainerSolvent] = useState<string>(defaultRotavap.entrainerSolvent);
  const [reactionScaleMmol, setReactionScaleMmol] = useState<number>(
    defaultRotavap.reactionScaleMmol,
  );
  const [equivalentsWater, setEquivalentsWater] = useState<number>(
    defaultRotavap.equivalentsWaterFormed,
  );
  const [trapSideArmMl, setTrapSideArmMl] = useState<number>(defaultRotavap.trapSideArmVolumeMl);

  const loadRotavapPreset = (preset: RotavapPreset): void => {
    setRotavapPresetId(preset.id);
    setPrimarySolvent(preset.primarySolvent);
    setSecondSolvent(preset.secondSolvent);
    setBathTempC(preset.bathTempC);
    setDeltaTempC(preset.deltaTempC);
    setMaxOpPressureMbar(preset.maxOperatingPressureMbar);
    setMinPumpMbar(preset.minPumpVacuumMbar);
    setProbePressureMbar(preset.probePressureMbar);
    setEntrainerSolvent(preset.entrainerSolvent);
    setReactionScaleMmol(preset.reactionScaleMmol);
    setEquivalentsWater(preset.equivalentsWaterFormed);
    setTrapSideArmMl(preset.trapSideArmVolumeMl);
  };

  const rotavapEval = useMemo((): {
    rec: RotavapRecommendationResult;
    probeBp: VacuumBoilingPointResult;
    azeotrope: BinaryAzeotropeLookupResult;
    miscibility: SolventMiscibilityResult;
    deanStark: DeanStarkWaterRemovalPlan;
    svgUri: string;
    error: string | null;
  } | null => {
    try {
      const safeBath = Number.isFinite(bathTempC) ? bathTempC : 60;
      const safeDelta = Number.isFinite(deltaTempC) && deltaTempC > 0 ? deltaTempC : 20;
      const safeMaxP = Number.isFinite(maxOpPressureMbar) && maxOpPressureMbar > 10 ? maxOpPressureMbar : 850;
      const safeMinP = Number.isFinite(minPumpMbar) && minPumpMbar > 0 ? minPumpMbar : 8;
      const safeProbeP = Number.isFinite(probePressureMbar) && probePressureMbar > 0 ? probePressureMbar : 100;
      const safeEntrainer = entrainerSolvent === "water" ? "toluene" : entrainerSolvent;

      const rec = recommendRotavapSettings({
        solvent: primarySolvent,
        bathTempC: safeBath,
        deltaTempC: safeDelta,
        maxOperatingPressureMbar: safeMaxP,
        minPumpVacuumMbar: safeMinP,
      });
      const probeBp = calculateVacuumBoilingPoint({
        solvent: primarySolvent,
        pressure: safeProbeP,
        pressureUnit: "mbar",
      });
      const azeotrope = lookupBinaryAzeotrope(primarySolvent, secondSolvent);
      const miscibility = lookupSolventMiscibility(primarySolvent, secondSolvent);
      const deanStark = planDeanStarkWaterRemoval({
        entrainerSolvent: safeEntrainer,
        reactionScaleMmol: Math.max(0.1, Number.isFinite(reactionScaleMmol) ? reactionScaleMmol : 10),
        equivalentsWaterFormed: Math.max(0.1, Number.isFinite(equivalentsWater) ? equivalentsWater : 1),
        trapSideArmVolumeMl: Math.max(1, Number.isFinite(trapSideArmMl) ? trapSideArmMl : 10),
      });
      const svgUri = toSvgDataUri(buildRotavapClausiusCurveSvg(primarySolvent, rec));
      return { rec, probeBp, azeotrope, miscibility, deanStark, svgUri, error: null };
    } catch {
      return null;
    }
  }, [
    primarySolvent,
    secondSolvent,
    bathTempC,
    deltaTempC,
    maxOpPressureMbar,
    minPumpMbar,
    probePressureMbar,
    entrainerSolvent,
    reactionScaleMmol,
    equivalentsWater,
    trapSideArmMl,
  ]);

  // ---------------- SUB-TAB 2: pH-Swing LLE, Emulsion & Desiccant ----------------
  const defaultExt = EXTRACTION_PRESETS[0]!;
  const [extPresetId, setExtPresetId] = useState<string>(defaultExt.id);
  const [extSolvent, setExtSolvent] = useState<string>(defaultExt.organicSolvent);
  const [aqVolMl, setAqVolMl] = useState<number>(defaultExt.aqueousVolumeMl);
  const [orgStageVolMl, setOrgStageVolMl] = useState<number>(defaultExt.organicVolumePerStageMl);
  const [extStages, setExtStages] = useState<number>(defaultExt.stages);
  const [operatingPh, setOperatingPh] = useState<number>(defaultExt.operatingPh);
  const [extMassMg, setExtMassMg] = useState<number>(crudeMassMg ?? defaultExt.initialMassMg);
  const [washType, setWashType] = useState<AqueousWashType>(defaultExt.washType);
  const [cosolventPct, setCosolventPct] = useState<number>(defaultExt.miscibleCosolventPct);
  const [hasSurfactant, setHasSurfactant] = useState<boolean>(defaultExt.hasSurfactant);
  const [hasParticulates, setHasParticulates] = useState<boolean>(defaultExt.hasParticulates);
  const [dryingGoal, setDryingGoal] = useState<DryingGoal>(defaultExt.dryingGoal);
  const [ambientTempC, setAmbientTempC] = useState<number>(defaultExt.ambientTempC);
  const [funcGroups, setFuncGroups] = useState<readonly FunctionalGroupSensitivity[]>(
    defaultExt.functionalGroups,
  );
  const [solAName, setSolAName] = useState<string>(defaultExt.soluteA.name);
  const [solALogP, setSolALogP] = useState<number>(defaultExt.soluteA.logP);
  const [solAClass, setSolAClass] = useState<SoluteIonizationClass>(
    defaultExt.soluteA.ionizationClass,
  );
  const [solAPka, setSolAPka] = useState<number>(defaultExt.soluteA.pKa);
  const [solBName, setSolBName] = useState<string>(defaultExt.soluteB.name);
  const [solBLogP, setSolBLogP] = useState<number>(defaultExt.soluteB.logP);
  const [solBClass, setSolBClass] = useState<SoluteIonizationClass>(
    defaultExt.soluteB.ionizationClass,
  );
  const [solBPka, setSolBPka] = useState<number>(defaultExt.soluteB.pKa);

  const loadExtractionPreset = (preset: ExtractionPreset): void => {
    setExtPresetId(preset.id);
    setExtSolvent(preset.organicSolvent);
    setAqVolMl(preset.aqueousVolumeMl);
    setOrgStageVolMl(preset.organicVolumePerStageMl);
    setExtStages(preset.stages);
    setOperatingPh(preset.operatingPh);
    setExtMassMg(preset.initialMassMg);
    setWashType(preset.washType);
    setCosolventPct(preset.miscibleCosolventPct);
    setHasSurfactant(preset.hasSurfactant);
    setHasParticulates(preset.hasParticulates);
    setDryingGoal(preset.dryingGoal);
    setAmbientTempC(preset.ambientTempC);
    setFuncGroups(preset.functionalGroups);
    setSolAName(preset.soluteA.name);
    setSolALogP(preset.soluteA.logP);
    setSolAClass(preset.soluteA.ionizationClass);
    setSolAPka(preset.soluteA.pKa);
    setSolBName(preset.soluteB.name);
    setSolBLogP(preset.soluteB.logP);
    setSolBClass(preset.soluteB.ionizationClass);
    setSolBPka(preset.soluteB.pKa);
  };

  const toggleFunctionalGroup = (fg: FunctionalGroupSensitivity): void => {
    setFuncGroups((prev) =>
      prev.includes(fg) ? prev.filter((item) => item !== fg) : [...prev, fg],
    );
  };

  const extractionEval = useMemo((): {
    workupPlan: CompleteExtractionWorkupPlan;
    phSwing: PhSwingSeparationResult;
    svgUri: string;
  } | null => {
    try {
      const safeAq = Math.max(1, Number.isFinite(aqVolMl) ? aqVolMl : 100);
      const safeOrg = Math.max(1, Number.isFinite(orgStageVolMl) ? orgStageVolMl : 40);
      const safeStages = Math.max(1, Math.min(20, Math.round(Number.isFinite(extStages) ? extStages : 3)));
      const safePh = Math.max(0, Math.min(14, Number.isFinite(operatingPh) ? operatingPh : 7));
      const safePkaA = Number.isFinite(solAPka) ? solAPka : 7.0;
      const safePkaB = Number.isFinite(solBPka) ? solBPka : 4.2;
      const safeLogPA = Number.isFinite(solALogP) ? solALogP : 1.2;
      const safeLogPB = Number.isFinite(solBLogP) ? solBLogP : 1.5;

      const soluteASpec: SeparableSoluteSpec = {
        name: solAName.trim() || "Target Solute A",
        logP: safeLogPA,
        ionizationClass: solAClass,
        pKa: safePkaA,
        pKaAcid: safePkaA + 2,
        pKaBase: safePkaA - 2,
      };
      const soluteBSpec: SeparableSoluteSpec = {
        name: solBName.trim() || "Impurity Solute B",
        logP: safeLogPB,
        ionizationClass: solBClass,
        pKa: safePkaB,
        pKaAcid: safePkaB + 2,
        pKaBase: safePkaB - 2,
      };

      const workupPlan = planLiquidExtractionWorkup({
        organicSolvent: extSolvent,
        aqueousVolumeMl: safeAq,
        organicVolumePerStageMl: safeOrg,
        stages: safeStages,
        logP: safeLogPA,
        ionizationClass: solAClass,
        pH: safePh,
        pKa: safePkaA,
        pKaAcid: safePkaA + 2,
        pKaBase: safePkaA - 2,
        initialSoluteMassMg: Math.max(1, Number.isFinite(extMassMg) ? extMassMg : 500),
        targetRecoveryPct: 99,
        aqueousWashType: washType,
        miscibleCosolventFractionPct: Math.max(0, Number.isFinite(cosolventPct) ? cosolventPct : 0),
        hasAmphiphilicOrSurfactantSolute: hasSurfactant,
        hasMetalSaltsOrParticulates: hasParticulates,
        functionalGroups: funcGroups,
        dryingGoal,
        ambientTempC: Number.isFinite(ambientTempC) ? ambientTempC : 22,
      });

      const phSwing = optimizePhSwingSeparation({
        soluteA: soluteASpec,
        soluteB: soluteBSpec,
        aqueousVolumeMl: safeAq,
        organicVolumePerStageMl: safeOrg,
        stages: safeStages,
      });

      const svgUri = toSvgDataUri(
        buildPhExtractionProfileSvg(
          soluteASpec,
          soluteBSpec,
          safeAq,
          safeOrg,
          safeStages,
          phSwing.optimalPh,
          safePh,
        ),
      );
      return { workupPlan, phSwing, svgUri };
    } catch {
      return null;
    }
  }, [
    extSolvent,
    aqVolMl,
    orgStageVolMl,
    extStages,
    operatingPh,
    extMassMg,
    washType,
    cosolventPct,
    hasSurfactant,
    hasParticulates,
    dryingGoal,
    ambientTempC,
    funcGroups,
    solAName,
    solALogP,
    solAClass,
    solAPka,
    solBName,
    solBLogP,
    solBClass,
    solBPka,
  ]);

  // ---------------- SUB-TAB 3: Cooling & Binary Anti-Solvent Recrystallization ----------------
  const defaultRecryst = RECRYST_PRESETS[0]!;
  const [recrystPresetId, setRecrystPresetId] = useState<string>(defaultRecryst.id);
  const [recrystMassMg, setRecrystMassMg] = useState<number>(
    crudeMassMg ?? defaultRecryst.soluteMassMg,
  );
  const [hotTempC, setHotTempC] = useState<number>(defaultRecryst.hotTempC);
  const [coldTempC, setColdTempC] = useState<number>(defaultRecryst.coldTempC);
  const [hotExcessPct, setHotExcessPct] = useState<number>(defaultRecryst.hotExcessPct);
  const [coldWashMl, setColdWashMl] = useState<number>(defaultRecryst.coldWashMl);
  const [wetCakeHoldup, setWetCakeHoldup] = useState<number>(defaultRecryst.wetCakeHoldupMlPerG);
  const [solPoints, setSolPoints] = useState<SolubilityDataPoint[]>(() => [
    ...defaultRecryst.points,
  ]);
  const [goodVolMl, setGoodVolMl] = useState<number>(defaultRecryst.goodSolventMl);
  const [antiVolMl, setAntiVolMl] = useState<number>(defaultRecryst.antiSolventMl);
  const [goodSolMgMl, setGoodSolMgMl] = useState<number>(defaultRecryst.goodSolubilityMgPerMl);
  const [antiSolMgMl, setAntiSolMgMl] = useState<number>(defaultRecryst.antiSolubilityMgPerMl);
  const [beta12, setBeta12] = useState<number>(defaultRecryst.beta12);
  const [targetAntiPct, setTargetAntiPct] = useState<number>(defaultRecryst.targetAntiRecoveryPct);

  const loadRecrystPreset = (preset: RecrystPreset): void => {
    setRecrystPresetId(preset.id);
    setRecrystMassMg(preset.soluteMassMg);
    setHotTempC(preset.hotTempC);
    setColdTempC(preset.coldTempC);
    setHotExcessPct(preset.hotExcessPct);
    setColdWashMl(preset.coldWashMl);
    setWetCakeHoldup(preset.wetCakeHoldupMlPerG);
    setSolPoints([...preset.points]);
    setGoodVolMl(preset.goodSolventMl);
    setAntiVolMl(preset.antiSolventMl);
    setGoodSolMgMl(preset.goodSolubilityMgPerMl);
    setAntiSolMgMl(preset.antiSolubilityMgPerMl);
    setBeta12(preset.beta12);
    setTargetAntiPct(preset.targetAntiRecoveryPct);
  };

  const updateSolubilityPoint = (
    idx: number,
    patch: Partial<SolubilityDataPoint>,
  ): void => {
    setSolPoints((prev) =>
      prev.map((pt, i) => (i === idx ? { ...pt, ...patch } : pt)),
    );
  };

  const recrystEval = useMemo((): {
    cooling: CoolingRecrystallizationResult;
    antiEval: BinaryAntiSolventEvaluation;
    antiOpt: AntiSolventOptimizationResult;
    svgUri: string;
  } | null => {
    try {
      const safeMass = Math.max(1, Number.isFinite(recrystMassMg) ? recrystMassMg : 1000);
      const safeHot = Number.isFinite(hotTempC) ? hotTempC : 75;
      const safeCold = Number.isFinite(coldTempC)
        ? Math.min(coldTempC, safeHot - 2)
        : Math.min(0, safeHot - 10);
      const validPts = solPoints.filter(
        (p) =>
          Number.isFinite(p.temperatureC) &&
          p.temperatureC > -250 &&
          Number.isFinite(p.solubilityMgPerMl) &&
          p.solubilityMgPerMl > 0,
      );
      if (validPts.length < 2) return null;

      const model = fitVantHoffSolubility(validPts, { molarMassGPerMol: 124.09 });
      const cooling = calculateCoolingRecrystallization({
        soluteMassMg: safeMass,
        hotTemperatureC: safeHot,
        coldTemperatureC: safeCold,
        model,
        hotSolventExcessFraction: Math.max(0, (Number.isFinite(hotExcessPct) ? hotExcessPct : 5) / 100),
        coldWashVolumeMl: Math.max(0, Number.isFinite(coldWashMl) ? coldWashMl : 0),
        wetCakeHoldupMlPerGram: Math.max(0, Number.isFinite(wetCakeHoldup) ? wetCakeHoldup : 0),
      });

      const safeGoodVol = Math.max(0.1, Number.isFinite(goodVolMl) ? goodVolMl : 5);
      const safeAntiVol = Math.max(0, Number.isFinite(antiVolMl) ? antiVolMl : 15);
      const safeGoodS = Math.max(0.01, Number.isFinite(goodSolMgMl) ? goodSolMgMl : 150);
      const safeAntiS = Math.max(0.001, Number.isFinite(antiSolMgMl) ? antiSolMgMl : 2);
      const safeBeta = Number.isFinite(beta12) ? beta12 : 0;
      const safeTarget = Math.min(99.5, Math.max(5, Number.isFinite(targetAntiPct) ? targetAntiPct : 90));

      const antiEval = evaluateBinaryAntiSolventSupersaturation({
        soluteMassMg: safeMass,
        goodSolventVolumeMl: safeGoodVol,
        antiSolventVolumeMl: safeAntiVol,
        goodSolventSolubilityMgPerMl: safeGoodS,
        antiSolventSolubilityMgPerMl: safeAntiS,
        interactionParameterBeta12: safeBeta,
      });

      const antiOpt = optimizeAntiSolventRatio({
        soluteMassMg: safeMass,
        goodSolventVolumeMl: safeGoodVol,
        goodSolventSolubilityMgPerMl: safeGoodS,
        antiSolventSolubilityMgPerMl: safeAntiS,
        interactionParameterBeta12: safeBeta,
        maxAntiSolventRatio: 20,
        targetRecoveryPct: safeTarget,
      });

      const svgUri = toSvgDataUri(
        buildRecrystallizationDualSvg(
          cooling,
          antiOpt,
          antiEval,
          safeGoodVol,
          safeMass,
          safeGoodS,
          safeAntiS,
          safeBeta,
        ),
      );

      return { cooling, antiEval, antiOpt, svgUri };
    } catch {
      return null;
    }
  }, [
    recrystMassMg,
    hotTempC,
    coldTempC,
    hotExcessPct,
    coldWashMl,
    wetCakeHoldup,
    solPoints,
    goodVolMl,
    antiVolMl,
    goodSolMgMl,
    antiSolMgMl,
    beta12,
    targetAntiPct,
  ]);

  // ---------------- SUB-TAB 4: Hansen 3D Green Binary Co-Solvent Replacer ----------------
  const defaultHansen = HANSEN_PRESETS[0]!;
  const [hansenPresetId, setHansenPresetId] = useState<string>(defaultHansen.id);
  const [hansenMode, setHansenMode] = useState<"catalog" | "custom">(defaultHansen.mode);
  const [targetSolventId, setTargetSolventId] = useState<string>(defaultHansen.targetSolventId);
  const [customD, setCustomD] = useState<number>(defaultHansen.customD);
  const [customP, setCustomP] = useState<number>(defaultHansen.customP);
  const [customH, setCustomH] = useState<number>(defaultHansen.customH);
  const [sphereR0, setSphereR0] = useState<number>(defaultHansen.r0);
  const [includeProblematic, setIncludeProblematic] = useState<boolean>(
    defaultHansen.includeProblematic,
  );
  const [aproticOnly, setAproticOnly] = useState<boolean>(defaultHansen.aproticOnly);
  const [maxBpInput, setMaxBpInput] = useState<string>(defaultHansen.maxBpC);
  const [manualSol1, setManualSol1] = useState<string>(defaultHansen.manualSolvent1);
  const [manualSol2, setManualSol2] = useState<string>(defaultHansen.manualSolvent2);
  const [manualPhi1Pct, setManualPhi1Pct] = useState<number>(defaultHansen.manualPhi1Pct);

  const loadHansenPreset = (preset: HansenPreset): void => {
    setHansenPresetId(preset.id);
    setHansenMode(preset.mode);
    setTargetSolventId(preset.targetSolventId);
    setCustomD(preset.customD);
    setCustomP(preset.customP);
    setCustomH(preset.customH);
    setSphereR0(preset.r0);
    setIncludeProblematic(preset.includeProblematic);
    setAproticOnly(preset.aproticOnly);
    setMaxBpInput(preset.maxBpC);
    setManualSol1(preset.manualSolvent1);
    setManualSol2(preset.manualSolvent2);
    setManualPhi1Pct(preset.manualPhi1Pct);
  };

  const hansenEval = useMemo(() => {
    try {
      const safeR0 = Math.max(0.5, Number.isFinite(sphereR0) ? sphereR0 : 4.0);
      const catalogSolvent = getHansenSolvent(targetSolventId);
      const targetCoords: HansenCoordinates =
        hansenMode === "catalog" && catalogSolvent
          ? {
              deltaD: catalogSolvent.deltaD,
              deltaP: catalogSolvent.deltaP,
              deltaH: catalogSolvent.deltaH,
            }
          : {
              deltaD: Math.max(0, Number.isFinite(customD) ? customD : 18.0),
              deltaP: Math.max(0, Number.isFinite(customP) ? customP : 6.3),
              deltaH: Math.max(0, Number.isFinite(customH) ? customH : 6.1),
            };
      const targetLabel =
        hansenMode === "catalog" && catalogSolvent
          ? `${catalogSolvent.abbreviation} (${catalogSolvent.name})`
          : `Custom (${targetCoords.deltaD.toFixed(1)}, ${targetCoords.deltaP.toFixed(1)}, ${targetCoords.deltaH.toFixed(1)})`;

      const parsedMaxBp = maxBpInput.trim() !== "" ? Number(maxBpInput) : undefined;
      const validMaxBp =
        parsedMaxBp !== undefined && Number.isFinite(parsedMaxBp) && parsedMaxBp > 30
          ? parsedMaxBp
          : undefined;

      const allowedTiers: readonly SolventSafetyTier[] = includeProblematic
        ? ["recommended", "problematic"]
        : ["recommended"];

      const candidates: readonly GreenBinaryBlendCandidate[] = findGreenBinaryBlends(
        hansenMode === "catalog" && catalogSolvent ? catalogSolvent.id : targetCoords,
        {
          r0: safeR0,
          allowedSafetyTiers: allowedTiers,
          requireMiscible: true,
          aproticOnly,
          maxBoilingPointC: validMaxBp,
          minMinorVolumeFraction: 0.05,
          volumeFractionStep: 0.01,
          topK: 6,
        },
      );

      const phi1 = Math.max(0, Math.min(1, (Number.isFinite(manualPhi1Pct) ? manualPhi1Pct : 50) / 100));
      const manualBlend = computeBinaryBlend(manualSol1, phi1, manualSol2);
      const manualRed = computeRelativeEnergyDifference(manualBlend.deltaMix, {
        ...targetCoords,
        r0: safeR0,
      });
      const manualMiscible = areSolventsMiscible(manualSol1, manualSol2);
      const s1Obj = getHansenSolvent(manualSol1);
      const s2Obj = getHansenSolvent(manualSol2);

      const topCandidate = candidates[0] ?? null;
      const plotSource = topCandidate
        ? {
            solvent1Label: topCandidate.solvent1.abbreviation,
            solvent1Coords: topCandidate.solvent1,
            solvent2Label: topCandidate.solvent2.abbreviation,
            solvent2Coords: topCandidate.solvent2,
            deltaMix: topCandidate.deltaMix,
            blendLabel: `${topCandidate.volumePercent1.toFixed(0)}% ${topCandidate.solvent1.abbreviation} + ${topCandidate.volumePercent2.toFixed(0)}% ${topCandidate.solvent2.abbreviation}`,
          }
        : s1Obj && s2Obj
          ? {
              solvent1Label: s1Obj.abbreviation,
              solvent1Coords: s1Obj,
              solvent2Label: s2Obj.abbreviation,
              solvent2Coords: s2Obj,
              deltaMix: manualBlend.deltaMix,
              blendLabel: `${(phi1 * 100).toFixed(0)}% ${s1Obj.abbreviation} + ${((1 - phi1) * 100).toFixed(0)}% ${s2Obj.abbreviation}`,
            }
          : null;

      const svgUri = toSvgDataUri(
        buildHansen2dProjectionSvg(targetCoords, targetLabel, safeR0, plotSource),
      );

      return {
        targetCoords,
        targetTotalDelta: computeTotalHildebrandDelta(targetCoords),
        targetLabel,
        targetSafetyTier: hansenMode === "catalog" && catalogSolvent ? catalogSolvent.safetyTier : null,
        candidates,
        manualBlend,
        manualRed,
        manualMiscible,
        s1Obj,
        s2Obj,
        svgUri,
      };
    } catch {
      return null;
    }
  }, [
    hansenMode,
    targetSolventId,
    customD,
    customP,
    customH,
    sphereR0,
    includeProblematic,
    aproticOnly,
    maxBpInput,
    manualSol1,
    manualSol2,
    manualPhi1Pct,
  ]);

  const handleOptimizeManualHansenPair = (): void => {
    if (!hansenEval) return;
    const opt = optimizeBinaryVolumeFraction(
      manualSol1,
      manualSol2,
      hansenEval.targetCoords,
      { step: 0.01 },
    );
    setManualPhi1Pct(Math.round(opt.phi1 * 100));
  };

  const SUB_TABS: ReadonlyArray<{
    readonly id: WorkupSubTabId;
    readonly shortTitle: string;
    readonly badge: string;
  }> = [
    { id: "rotavap", shortTitle: "1. 旋蒸 Δ20 / 共沸与 Dean-Stark 分水", badge: "Clausius-Clapeyron" },
    { id: "extraction", shortTitle: "2. pH 摆动多级萃取 / 乳化与干燥剂", badge: "D(pH) · Desiccant" },
    { id: "recrystallization", shortTitle: "3. 降温与二元反溶剂重结晶收率优化", badge: "Van 't Hoff" },
    { id: "hansen", shortTitle: "4. Hansen 3D 溶解度参数绿色混合溶剂替代", badge: "δD · δP · δH" },
  ];

  return (
    <section
      style={CARD_SHELL_STYLE}
      data-testid="workup-extraction-recryst-panel"
      aria-label="Post-Reaction Workup, Rotavap & Crystallization Workbench"
    >
      {/* Collapsible Liquid Glass Header */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                padding: "2px 9px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 650,
                color: "#1d4ed8",
                background: "rgba(37,99,235,0.10)",
                border: "1px solid rgba(37,99,235,0.22)",
              }}
            >
              /separate · 后处理与结晶工程台
            </span>
            <h3 style={{ margin: 0, fontSize: 14.5, fontWeight: 680, color: "#0f172a" }}>
              反应后处理、旋蒸真空共沸、多级萃取干燥与重结晶工作台
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 11.8, color: "#475569" }}>
            {projectTitle ? `${projectTitle} — ` : ""}
            集成 Δ20 旋蒸真空设定与 Dean-Stark 带水、pH 摆动分液与干燥剂相容性、Van &apos;t Hoff 重结晶收率及 Hansen 3D 绿色共溶剂替代
          </p>
        </div>

        <button
          type="button"
          data-testid="workup-panel-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          style={{
            height: 30,
            padding: "0 13px",
            borderRadius: 999,
            border: "1px solid rgba(37,99,235,0.26)",
            background: expanded ? "rgba(37,99,235,0.10)" : "#ffffff",
            color: "#1e40af",
            fontSize: 12,
            fontWeight: 620,
            cursor: "pointer",
          }}
        >
          {expanded ? "收起工作台 ▲" : "展开后处理工作台 ▼"}
        </button>
      </div>

      {expanded && (
        <>
          {/* 4 Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="Workup workbench sub-tabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 7,
              padding: 5,
              borderRadius: 12,
              background: "rgba(37,99,235,0.06)",
              border: "1px solid rgba(37,99,235,0.12)",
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
                  data-testid={`workup-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 12px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid rgba(37,99,235,0.42)"
                      : "1px solid transparent",
                    background: isActive
                      ? "linear-gradient(180deg, #2563eb 0%, #1d4ed8 100%)"
                      : "rgba(255,255,255,0.75)",
                    color: isActive ? "#ffffff" : "#1e293b",
                    fontSize: 12,
                    fontWeight: isActive ? 640 : 560,
                    cursor: "pointer",
                    boxShadow: isActive ? "0 2px 8px rgba(37,99,235,0.24)" : "none",
                  }}
                >
                  <span>{tab.shortTitle}</span>
                  <span
                    style={{
                      fontSize: 10,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: isActive ? "rgba(255,255,255,0.2)" : "rgba(37,99,235,0.09)",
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
              SUB-TAB 1: Rotavap Δ20, Binary Azeotrope & Dean-Stark Planner
              ================================================================ */}
          {activeTab === "rotavap" && (
            <div data-testid="workup-subpanel-rotavap" style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#334155" }}>湿实验快捷预设：</span>
                {ROTAVAP_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`rotavap-preset-${p.id}`}
                    onClick={() => loadRotavapPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        rotavapPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.2)",
                      background:
                        rotavapPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: rotavapPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: 580,
                      cursor: "pointer",
                    }}
                  >
                    {p.label} ({p.badge})
                  </button>
                ))}
              </div>

              {/* Inputs Grid */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                  gap: 9,
                }}
              >
                <label style={LABEL_STYLE}>
                  主旋蒸溶剂 (Solvent A)
                  <select
                    style={INPUT_STYLE}
                    value={primarySolvent}
                    onChange={(e) => setPrimarySolvent(e.target.value)}
                  >
                    {ROTAVAP_SOLVENT_CATALOG.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.formula}, bp {s.normalBoilingPointC}°C)
                      </option>
                    ))}
                  </select>
                </label>

                <label style={LABEL_STYLE}>
                  水浴温度 T_bath (°C)
                  <input
                    type="number"
                    min={15}
                    max={95}
                    step={5}
                    style={INPUT_STYLE}
                    value={bathTempC}
                    onChange={(e) => setBathTempC(Number(e.target.value))}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  ΔT 梯度规则 (°C, 标准 20)
                  <input
                    type="number"
                    min={10}
                    max={35}
                    step={2}
                    style={INPUT_STYLE}
                    value={deltaTempC}
                    onChange={(e) => setDeltaTempC(Number(e.target.value))}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  真空泵极限下限 (mbar)
                  <input
                    type="number"
                    min={1}
                    max={200}
                    step={1}
                    style={INPUT_STYLE}
                    value={minPumpMbar}
                    onChange={(e) => setMinPumpMbar(Number(e.target.value))}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  实测真空度沸点反查 (mbar)
                  <input
                    type="number"
                    min={1}
                    max={1013}
                    step={10}
                    style={INPUT_STYLE}
                    value={probePressureMbar}
                    onChange={(e) => setProbePressureMbar(Number(e.target.value))}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  共溶剂 / 第二组分 (Solvent B)
                  <select
                    style={INPUT_STYLE}
                    value={secondSolvent}
                    onChange={(e) => setSecondSolvent(e.target.value)}
                  >
                    {ROTAVAP_SOLVENT_CATALOG.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} (bp {s.normalBoilingPointC}°C)
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {rotavapEval && (
                <>
                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <div style={KPI_TILE_STYLE} data-testid="rotavap-kpi-vacuum">
                      <span style={{ fontSize: 11, color: "#475569" }}>推荐旋蒸真空设定</span>
                      <strong style={{ fontSize: 16, color: "#1d4ed8" }}>
                        {rotavapEval.rec.recommendedVacuumMbar.toFixed(0)} mbar
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        {rotavapEval.rec.recommendedVacuumTorr.toFixed(0)} Torr ·{" "}
                        {formatPumpTier(rotavapEval.rec.pumpRequirement)}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569" }}>Δ20 温度链 (浴 / 蒸汽 / 冷阱)</span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        {rotavapEval.rec.bathTempC.toFixed(0)} /{" "}
                        {rotavapEval.rec.targetVaporTempC.toFixed(1)} /{" "}
                        {rotavapEval.rec.chillerTempC.toFixed(0)} °C
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        20-40-60 基准真空:{" "}
                        {rotavapEval.rec.unconstrained204060.pressureMbar.toFixed(0)} mbar
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {probePressureMbar} mbar 下实测沸点
                      </span>
                      <strong style={{ fontSize: 15, color: "#0369a1" }}>
                        {rotavapEval.probeBp.boilingPointC.toFixed(1)} °C
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        沸点降低 ΔT = {rotavapEval.probeBp.boilingPointDepressionC.toFixed(1)} °C (ΔH_vap{" "}
                        {rotavapEval.probeBp.deltaHVapKjPerMol.toFixed(1)} kJ/mol)
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="rotavap-kpi-azeotrope">
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        二元共沸 ({rotavapEval.azeotrope.solventA.name} +{" "}
                        {rotavapEval.azeotrope.solventB.name})
                      </span>
                      <strong style={{ fontSize: 14.5, color: "#047857" }}>
                        {rotavapEval.azeotrope.formsAzeotrope &&
                        rotavapEval.azeotrope.azeotropeBoilingPointC !== null
                          ? `共沸点 ${rotavapEval.azeotrope.azeotropeBoilingPointC.toFixed(1)} °C`
                          : "非共沸 (Zeotropic)"}
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        {rotavapEval.azeotrope.formsAzeotrope &&
                        rotavapEval.azeotrope.componentA &&
                        rotavapEval.azeotrope.componentB
                          ? `${rotavapEval.azeotrope.componentA.weightPercent.toFixed(1)} : ${rotavapEval.azeotrope.componentB.weightPercent.toFixed(1)} wt% (${rotavapEval.azeotrope.heterogeneous ? "非均相分层" : "均相"})`
                          : `20 °C 相行为: ${rotavapEval.miscibility.classification}`}
                      </span>
                    </div>
                  </div>

                  {/* Chart + Dean-Stark Planner Split */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 10,
                      alignItems: "start",
                    }}
                  >
                    <div style={SUBCARD_STYLE}>
                      <img
                        alt={`${rotavapEval.rec.solventName} Clausius-Clapeyron vacuum boiling curve`}
                        src={rotavapEval.svgUri}
                        data-testid="rotavap-clausius-img"
                        style={{ width: "100%", height: "auto", borderRadius: 8, display: "block" }}
                      />
                      <div style={{ fontSize: 11.3, color: "#475569", lineHeight: 1.45 }}>
                        <strong>二元互溶与共沸说明：</strong> {rotavapEval.azeotrope.notes}{" "}
                        {rotavapEval.miscibility.formsTwoPhases
                          ? `（双液相：上层 ${rotavapEval.miscibility.upperLayerSolventId}，下层 ${rotavapEval.miscibility.lowerLayerSolventId}，|Δρ| = ${rotavapEval.miscibility.densityDifferenceGPerMl.toFixed(3)} g/mL）`
                          : ""}
                      </div>
                    </div>

                    {/* Dean-Stark Water Removal Sub-Card */}
                    <div style={SUBCARD_STYLE} data-testid="dean-stark-planner-card">
                      <div style={{ fontWeight: 650, fontSize: 12.5, color: "#1e3a8a" }}>
                        Dean-Stark 分水器回流 / 旋蒸共沸带水干燥计算器
                      </div>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))",
                          gap: 8,
                        }}
                      >
                        <label style={LABEL_STYLE}>
                          带水剂 (Entrainer)
                          <select
                            style={INPUT_STYLE}
                            value={entrainerSolvent}
                            onChange={(e) => setEntrainerSolvent(e.target.value)}
                          >
                            {ROTAVAP_SOLVENT_CATALOG.filter((s) => s.id !== "water").map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} (ρ={s.densityGPerMlAt20C})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label style={LABEL_STYLE}>
                          反应规模 (mmol)
                          <input
                            type="number"
                            min={0.5}
                            step={5}
                            style={INPUT_STYLE}
                            value={reactionScaleMmol}
                            onChange={(e) => setReactionScaleMmol(Number(e.target.value))}
                          />
                        </label>
                        <label style={LABEL_STYLE}>
                          生成水当量 (eq H₂O)
                          <input
                            type="number"
                            min={0.5}
                            step={0.5}
                            style={INPUT_STYLE}
                            value={equivalentsWater}
                            onChange={(e) => setEquivalentsWater(Number(e.target.value))}
                          />
                        </label>
                        <label style={LABEL_STYLE}>
                          分水支管容积 (mL)
                          <input
                            type="number"
                            min={2}
                            step={5}
                            style={INPUT_STYLE}
                            value={trapSideArmMl}
                            onChange={(e) => setTrapSideArmMl(Number(e.target.value))}
                          />
                        </label>
                      </div>

                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: 9,
                          background: "rgba(37,99,235,0.06)",
                          fontSize: 11.8,
                          lineHeight: 1.5,
                        }}
                      >
                        <div>
                          <strong>理论生成水量：</strong>{" "}
                          {rotavapEval.deanStark.waterMassGrams.toFixed(3)} g (
                          {rotavapEval.deanStark.waterVolumeMl.toFixed(2)} mL,{" "}
                          {(rotavapEval.deanStark.waterMoles * 1000).toFixed(1)} mmol)
                        </div>
                        <div>
                          <strong>分水器构型：</strong>{" "}
                          {rotavapEval.deanStark.trapType === "standard_top_return"
                            ? "标准上回流分水器 (轻于水有机相溢流回瓶)"
                            : rotavapEval.deanStark.trapType === "heavy_solvent_bottom_return"
                              ? "重溶剂下回流分水器 (ρ > 1.0，严禁用普通上回流管!)"
                              : "均相共沸/非共沸 (宜用旋蒸追溶剂带水或分子筛索氏提取)"}
                        </div>
                        {rotavapEval.deanStark.singlePassEntrainerCoDistilledMl !== null && (
                          <div>
                            <strong>单程旋蒸带水最低追溶剂体积：</strong>{" "}
                            {rotavapEval.deanStark.singlePassEntrainerCoDistilledMl.toFixed(1)} mL{" "}
                            {rotavapEval.deanStark.entrainer.name} (含水率{" "}
                            {rotavapEval.deanStark.waterWeightPercentInAzeotrope?.toFixed(1)} wt%)
                          </div>
                        )}
                        <div style={{ marginTop: 4, color: "#1e40af", fontWeight: 560 }}>
                          {rotavapEval.deanStark.recommendation}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Safety & Condenser Warnings */}
                  {(rotavapEval.rec.warnings.length > 0 ||
                    rotavapEval.deanStark.warnings.length > 0) && (
                    <div
                      data-testid="rotavap-warnings"
                      style={{
                        padding: "8px 11px",
                        borderRadius: 10,
                        border: "1px solid rgba(217,119,6,0.38)",
                        background: "rgba(254,243,199,0.55)",
                        color: "#92400e",
                        fontSize: 11.5,
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                      }}
                    >
                      {[...rotavapEval.rec.warnings, ...rotavapEval.deanStark.warnings].map(
                        (w, i) => (
                          <div key={i}>• {w}</div>
                        ),
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: pH-Swing Multi-Stage LLE, Emulsion & Desiccant Advisor
              ================================================================ */}
          {activeTab === "extraction" && (
            <div data-testid="workup-subpanel-extraction" style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#334155" }}>分液干燥典型场景：</span>
                {EXTRACTION_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`extraction-preset-${p.id}`}
                    onClick={() => loadExtractionPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        extPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.2)",
                      background: extPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: extPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: 580,
                      cursor: "pointer",
                    }}
                  >
                    {p.label} ({p.badge})
                  </button>
                ))}
              </div>

              {/* Extraction & Solutes Controls */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 8,
                }}
              >
                <label style={LABEL_STYLE}>
                  萃取有机溶剂
                  <select
                    style={INPUT_STYLE}
                    value={extSolvent}
                    onChange={(e) => setExtSolvent(e.target.value)}
                  >
                    {EXTRACTION_SOLVENT_CATALOG.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.canonicalName} (ρ={s.densityGPerMl})
                      </option>
                    ))}
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  水相体积 V_aq (mL)
                  <input
                    type="number"
                    min={5}
                    step={10}
                    style={INPUT_STYLE}
                    value={aqVolMl}
                    onChange={(e) => setAqVolMl(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  单次有机相 V_org (mL)
                  <input
                    type="number"
                    min={5}
                    step={5}
                    style={INPUT_STYLE}
                    value={orgStageVolMl}
                    onChange={(e) => setOrgStageVolMl(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  萃取级数 n
                  <input
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    style={INPUT_STYLE}
                    value={extStages}
                    onChange={(e) => setExtStages(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  当前水相 pH
                  <input
                    type="number"
                    min={0}
                    max={14}
                    step={0.2}
                    style={INPUT_STYLE}
                    value={operatingPh}
                    onChange={(e) => setOperatingPh(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  洗涤水相类型
                  <select
                    style={INPUT_STYLE}
                    value={washType}
                    onChange={(e) => setWashType(e.target.value as AqueousWashType)}
                  >
                    <option value="water">纯水 (pH 7.0)</option>
                    <option value="dilute_hcl">1 M HCl (pH 1.0)</option>
                    <option value="citric_acid">10% 柠檬酸 (pH 2.3)</option>
                    <option value="sat_nahco3">饱和 NaHCO₃ (pH 8.3)</option>
                    <option value="sat_na2co3">饱和 Na₂CO₃ (pH 11.4)</option>
                    <option value="dilute_naoh">1 M NaOH (pH 13.0)</option>
                    <option value="sat_brine">饱和食盐水 Brine</option>
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  残留互溶助溶剂 (% v/v)
                  <input
                    type="number"
                    min={0}
                    max={60}
                    step={2}
                    style={INPUT_STYLE}
                    value={cosolventPct}
                    onChange={(e) => setCosolventPct(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  干燥目标等级
                  <select
                    style={INPUT_STYLE}
                    value={dryingGoal}
                    onChange={(e) => setDryingGoal(e.target.value as DryingGoal)}
                  >
                    <option value="routine_workup">常规萃取干燥 (Routine Workup)</option>
                    <option value="ultra_dry_polishing">超干分子筛精制 (&lt; 15 ppm)</option>
                    <option value="anhydrous_distillation">无水蒸馏预处理</option>
                  </select>
                </label>
              </div>

              {/* Binary pH-Swing Solute Inputs */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
                  gap: 9,
                }}
              >
                <div style={SUBCARD_STYLE}>
                  <div style={{ fontSize: 12, fontWeight: 650, color: "#1d4ed8" }}>
                    目标溶质 A (用于计算多级萃取回收率与 pH 摆动)
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1.3fr 0.8fr 1fr 0.8fr", gap: 6 }}>
                    <input
                      style={INPUT_STYLE}
                      value={solAName}
                      onChange={(e) => setSolAName(e.target.value)}
                      aria-label="Solute A Name"
                    />
                    <input
                      type="number"
                      step={0.1}
                      style={INPUT_STYLE}
                      value={solALogP}
                      onChange={(e) => setSolALogP(Number(e.target.value))}
                      title="logP"
                    />
                    <select
                      style={INPUT_STYLE}
                      value={solAClass}
                      onChange={(e) => setSolAClass(e.target.value as SoluteIonizationClass)}
                    >
                      <option value="neutral">中性 Neutral</option>
                      <option value="acid">酸 Acid</option>
                      <option value="base">碱 Base</option>
                      <option value="amphoteric">两性 Ampho</option>
                    </select>
                    <input
                      type="number"
                      step={0.2}
                      style={INPUT_STYLE}
                      value={solAPka}
                      onChange={(e) => setSolAPka(Number(e.target.value))}
                      title="pKa / pKaH"
                    />
                  </div>
                </div>

                <div style={SUBCARD_STYLE}>
                  <div style={{ fontSize: 12, fontWeight: 650, color: "#b45309" }}>
                    竞争杂质 B (用于自动寻优正交分离最佳 pH*)
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1.3fr 0.8fr 1fr 0.8fr", gap: 6 }}>
                    <input
                      style={INPUT_STYLE}
                      value={solBName}
                      onChange={(e) => setSolBName(e.target.value)}
                      aria-label="Solute B Name"
                    />
                    <input
                      type="number"
                      step={0.1}
                      style={INPUT_STYLE}
                      value={solBLogP}
                      onChange={(e) => setSolBLogP(Number(e.target.value))}
                      title="logP"
                    />
                    <select
                      style={INPUT_STYLE}
                      value={solBClass}
                      onChange={(e) => setSolBClass(e.target.value as SoluteIonizationClass)}
                    >
                      <option value="neutral">中性 Neutral</option>
                      <option value="acid">酸 Acid</option>
                      <option value="base">碱 Base</option>
                      <option value="amphoteric">两性 Ampho</option>
                    </select>
                    <input
                      type="number"
                      step={0.2}
                      style={INPUT_STYLE}
                      value={solBPka}
                      onChange={(e) => setSolBPka(Number(e.target.value))}
                      title="pKa / pKaH"
                    />
                  </div>
                </div>
              </div>

              {/* Functional Groups & Emulsion Checkboxes */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#334155" }}>敏感官能团：</span>
                {FUNCTIONAL_GROUP_OPTIONS.map((fg) => {
                  const active = funcGroups.includes(fg.id);
                  return (
                    <button
                      key={fg.id}
                      type="button"
                      onClick={() => toggleFunctionalGroup(fg.id)}
                      style={{
                        padding: "2px 9px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 560,
                        border: active
                          ? "1px solid #2563eb"
                          : "1px solid rgba(100,116,139,0.28)",
                        background: active ? "rgba(37,99,235,0.12)" : "#ffffff",
                        color: active ? "#1d4ed8" : "#475569",
                        cursor: "pointer",
                      }}
                    >
                      {fg.label}
                    </button>
                  );
                })}
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5, marginLeft: 6 }}>
                  <input
                    type="checkbox"
                    checked={hasSurfactant}
                    onChange={(e) => setHasSurfactant(e.target.checked)}
                  />
                  表面活性/皂化溶质
                </label>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11.5 }}>
                  <input
                    type="checkbox"
                    checked={hasParticulates}
                    onChange={(e) => setHasParticulates(e.target.checked)}
                  />
                  含金属氢氧化物微粒
                </label>
              </div>

              {extractionEval && (
                <>
                  {/* KPI Summary Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <div style={KPI_TILE_STYLE} data-testid="extraction-kpi-recovery">
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {extractionEval.workupPlan.extraction.stages} 级错流总回收率
                      </span>
                      <strong style={{ fontSize: 16, color: "#1d4ed8" }}>
                        {extractionEval.workupPlan.extraction.multiStageRecoveryPct.toFixed(2)}%
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        较单次全量洗涤提升 +
                        {extractionEval.workupPlan.extraction.multiStageGainOverSingleBudgetPct.toFixed(
                          2,
                        )}
                        % (D={extractionEval.workupPlan.extraction.effectiveDistributionRatioD.toFixed(2)})
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="extraction-kpi-phswing">
                      <span style={{ fontSize: 11, color: "#475569" }}>pH 摆动最优分离 pH*</span>
                      <strong style={{ fontSize: 15.5, color: "#047857" }}>
                        pH {extractionEval.phSwing.optimalPh.toFixed(2)} (纯度{" "}
                        {extractionEval.phSwing.equimolarOrganicPurityPct.toFixed(1)}%)
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        {extractionEval.phSwing.recommendedAqueousReagent}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="extraction-kpi-emulsion">
                      <span style={{ fontSize: 11, color: "#475569" }}>乳化与相层位置诊断</span>
                      {(() => {
                        const badge = formatRiskBadge(
                          extractionEval.workupPlan.emulsionAudit.riskLevel,
                        );
                        return (
                          <strong style={{ fontSize: 14, color: badge.color }}>
                            {badge.label} ({extractionEval.workupPlan.emulsionAudit.riskScore100}/100)
                          </strong>
                        );
                      })()}
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        有机相位置:{" "}
                        {extractionEval.workupPlan.emulsionAudit.organicLayerPosition === "top"
                          ? "上层 (Top)"
                          : extractionEval.workupPlan.emulsionAudit.organicLayerPosition === "bottom"
                            ? "下层 (Bottom)"
                            : "密度接近易相倒置"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="extraction-kpi-desiccant">
                      <span style={{ fontSize: 11, color: "#475569" }}>首选干燥剂与推荐投料</span>
                      <strong style={{ fontSize: 15.5, color: "#1e40af" }}>
                        {extractionEval.workupPlan.desiccantPlan.optimalDesiccant} ·{" "}
                        {extractionEval.workupPlan.desiccantPlan.recommendedDesiccantMassG.toFixed(1)} g
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        静置 {extractionEval.workupPlan.desiccantPlan.recommendedContactTimeMin} min · 残水 ~
                        {extractionEval.workupPlan.desiccantPlan.expectedResidualWaterPpm} ppm
                      </span>
                    </div>
                  </div>

                  {/* SVG Profile + Stage Breakdown + Ranked Desiccants */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={SUBCARD_STYLE}>
                      <img
                        alt="pH-swing multi-stage extraction recovery profile"
                        src={extractionEval.svgUri}
                        data-testid="extraction-ph-svg-img"
                        style={{ width: "100%", height: "auto", borderRadius: 8, display: "block" }}
                      />
                      <div style={{ fontSize: 11.3, color: "#334155", lineHeight: 1.45 }}>
                        <strong>正交萃取流程建议：</strong> 在 pH{" "}
                        {extractionEval.phSwing.optimalPh.toFixed(2)} 下，{" "}
                        <strong>{extractionEval.phSwing.organicPhaseSolute}</strong> 进入有机相 (
                        {extractionEval.phSwing.organicSoluteRecoveryPct.toFixed(1)}%)，而{" "}
                        <strong>{extractionEval.phSwing.aqueousPhaseSolute}</strong> 保留于水相 (
                        {extractionEval.phSwing.aqueousSoluteRetentionPct.toFixed(1)}%)。
                        {extractionEval.phSwing.backExtractionPh !== undefined && (
                          <span>
                            {" "}
                            随后用 {extractionEval.phSwing.backExtractionReagent} 调至 pH{" "}
                            {extractionEval.phSwing.backExtractionPh} 反萃可回收{" "}
                            {extractionEval.phSwing.backExtractionRecoveryPct?.toFixed(1)}%。
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setOperatingPh(extractionEval.phSwing.optimalPh)}
                        style={{
                          alignSelf: "flex-start",
                          padding: "4px 10px",
                          borderRadius: 7,
                          border: "1px solid rgba(5,150,105,0.35)",
                          background: "rgba(16,185,129,0.10)",
                          color: "#047857",
                          fontSize: 11.5,
                          fontWeight: 620,
                          cursor: "pointer",
                        }}
                      >
                        一键采用最优 pH* ({extractionEval.phSwing.optimalPh.toFixed(2)})
                      </button>
                    </div>

                    <div style={SUBCARD_STYLE}>
                      <div style={{ fontWeight: 650, fontSize: 12.2, color: "#1e3a8a" }}>
                        干燥剂相容性对比排序 (MgSO4 / Na2SO4 / K2CO3 / 3A MS / 4A MS)
                      </div>
                      <div style={{ fontSize: 11.3, color: "#047857", fontWeight: 560 }}>
                        {extractionEval.workupPlan.desiccantPlan.protocolSummary}
                      </div>
                      <div style={{ overflowX: "auto" }}>
                        <table
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11.2,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          <thead>
                            <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left" }}>
                              <th style={{ padding: "4px 6px" }}>干燥剂</th>
                              <th style={{ padding: "4px 6px" }}>相容性</th>
                              <th style={{ padding: "4px 6px" }}>用量</th>
                              <th style={{ padding: "4px 6px" }}>残水</th>
                              <th style={{ padding: "4px 6px" }}>化学诊断</th>
                            </tr>
                          </thead>
                          <tbody>
                            {extractionEval.workupPlan.desiccantPlan.rankedCandidates.map((c) => (
                              <tr key={c.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                                <td style={{ padding: "4px 6px", fontWeight: 640 }}>{c.id}</td>
                                <td
                                  style={{
                                    padding: "4px 6px",
                                    color: c.compatible ? "#15803d" : "#b91c1c",
                                    fontWeight: 600,
                                  }}
                                >
                                  {c.compatible ? `推荐 (${c.suitabilityScore})` : "禁忌"}
                                </td>
                                <td style={{ padding: "4px 6px" }}>{c.recommendedMassG.toFixed(1)} g</td>
                                <td style={{ padding: "4px 6px" }}>{c.expectedResidualWaterPpm} ppm</td>
                                <td style={{ padding: "4px 6px", color: "#475569", maxWidth: 200 }}>
                                  {c.incompatibilities[0] ?? c.advantages[0] ?? "-"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>

                  {/* Emulsion Warnings & Mitigations */}
                  {extractionEval.workupPlan.emulsionAudit.warnings.length > 0 && (
                    <div
                      style={{
                        padding: "8px 11px",
                        borderRadius: 10,
                        border: "1px solid rgba(217,119,6,0.38)",
                        background: "rgba(254,243,199,0.55)",
                        color: "#92400e",
                        fontSize: 11.5,
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                      }}
                    >
                      {extractionEval.workupPlan.emulsionAudit.warnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                      <div style={{ color: "#1e40af", fontWeight: 580, marginTop: 2 }}>
                        破乳对策：{extractionEval.workupPlan.emulsionAudit.mitigationActions.join(" ")}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: Cooling & Binary Anti-Solvent Recrystallization
              ================================================================ */}
          {activeTab === "recrystallization" && (
            <div
              data-testid="workup-subpanel-recrystallization"
              style={{ display: "flex", flexDirection: "column", gap: 11 }}
            >
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#334155" }}>重结晶工艺预设：</span>
                {RECRYST_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`recryst-preset-${p.id}`}
                    onClick={() => loadRecrystPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        recrystPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.2)",
                      background: recrystPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: recrystPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: 580,
                      cursor: "pointer",
                    }}
                  >
                    {p.label} ({p.badge})
                  </button>
                ))}
              </div>

              {/* Cooling & Anti-Solvent Input Grid */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 8,
                }}
              >
                <label style={LABEL_STYLE}>
                  待结晶粗品质量 (mg)
                  <input
                    type="number"
                    min={10}
                    step={100}
                    style={INPUT_STYLE}
                    value={recrystMassMg}
                    onChange={(e) => setRecrystMassMg(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  热溶温度 T_hot (°C)
                  <input
                    type="number"
                    step={5}
                    style={INPUT_STYLE}
                    value={hotTempC}
                    onChange={(e) => setHotTempC(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  冷析温度 T_cold (°C)
                  <input
                    type="number"
                    step={2}
                    style={INPUT_STYLE}
                    value={coldTempC}
                    onChange={(e) => setColdTempC(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  热溶剂过量比例 (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={2}
                    style={INPUT_STYLE}
                    value={hotExcessPct}
                    onChange={(e) => setHotExcessPct(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  冰冷纯溶剂洗涤量 (mL)
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    style={INPUT_STYLE}
                    value={coldWashMl}
                    onChange={(e) => setColdWashMl(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  良溶剂体积 V_good (mL)
                  <input
                    type="number"
                    min={0.5}
                    step={1}
                    style={INPUT_STYLE}
                    value={goodVolMl}
                    onChange={(e) => setGoodVolMl(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  反溶剂添加量 V_anti (mL)
                  <input
                    type="number"
                    min={0}
                    step={2}
                    style={INPUT_STYLE}
                    value={antiVolMl}
                    onChange={(e) => setAntiVolMl(Number(e.target.value))}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  良/反溶剂溶解度 S_good / S_anti
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                    <input
                      type="number"
                      min={0.1}
                      step={10}
                      style={INPUT_STYLE}
                      value={goodSolMgMl}
                      onChange={(e) => setGoodSolMgMl(Number(e.target.value))}
                      title="S_good (mg/mL)"
                    />
                    <input
                      type="number"
                      min={0.01}
                      step={0.5}
                      style={INPUT_STYLE}
                      value={antiSolMgMl}
                      onChange={(e) => setAntiSolMgMl(Number(e.target.value))}
                      title="S_anti (mg/mL)"
                    />
                  </div>
                </label>
              </div>

              {/* Editable Solubility Points */}
              <div style={SUBCARD_STYLE}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 12, fontWeight: 640, color: "#1e3a8a" }}>
                    Van &apos;t Hoff 溶解度标定数据点 (T °C, S mg/mL)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSolPoints((prev) => [
                        ...prev,
                        { temperatureC: 40, solubilityMgPerMl: 35 },
                      ])
                    }
                    style={{
                      padding: "2px 9px",
                      borderRadius: 6,
                      border: "1px solid rgba(37,99,235,0.28)",
                      background: "#ffffff",
                      color: "#1d4ed8",
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    + 新增温度点
                  </button>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {solPoints.map((pt, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        padding: "4px 7px",
                        borderRadius: 8,
                        background: "#f8fbff",
                        border: "1px solid #dbeafe",
                      }}
                    >
                      <input
                        type="number"
                        style={{ ...INPUT_STYLE, width: 58 }}
                        value={pt.temperatureC}
                        onChange={(e) =>
                          updateSolubilityPoint(idx, { temperatureC: Number(e.target.value) })
                        }
                        aria-label={`Point ${idx + 1} Temp`}
                      />
                      <span style={{ fontSize: 11, color: "#64748b" }}>°C →</span>
                      <input
                        type="number"
                        min={0.1}
                        step={1}
                        style={{ ...INPUT_STYLE, width: 66 }}
                        value={pt.solubilityMgPerMl}
                        onChange={(e) =>
                          updateSolubilityPoint(idx, { solubilityMgPerMl: Number(e.target.value) })
                        }
                        aria-label={`Point ${idx + 1} Solubility`}
                      />
                      <span style={{ fontSize: 11, color: "#64748b" }}>mg/mL</span>
                      {solPoints.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSolPoints((prev) => prev.filter((_, i) => i !== idx))
                          }
                          style={{
                            border: "none",
                            background: "transparent",
                            color: "#dc2626",
                            cursor: "pointer",
                            fontWeight: 700,
                          }}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {recrystEval && (
                <>
                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <div style={KPI_TILE_STYLE} data-testid="recryst-kpi-cooling-yield">
                      <span style={{ fontSize: 11, color: "#475569" }}>降温重结晶净分离收率</span>
                      <strong style={{ fontSize: 16, color: "#1d4ed8" }}>
                        {recrystEval.cooling.netIsolatedRecoveryPct.toFixed(1)}% (
                        {recrystEval.cooling.netIsolatedCrystalMassMg.toFixed(0)} mg)
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        最低沸腾溶剂 V_min = {recrystEval.cooling.minimumBoilingSolventMl.toFixed(2)} mL
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Van &apos;t Hoff 溶解焓 ΔH_sol
                      </span>
                      <strong style={{ fontSize: 15, color: "#0f172a" }}>
                        {recrystEval.cooling.model.apparentDissolutionEnthalpyKjPerMol.toFixed(2)} kJ/mol
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        R² = {recrystEval.cooling.model.rSquared.toFixed(4)} · 浊点{" "}
                        {recrystEval.cooling.saturationOnsetTemperatureC !== null
                          ? `${recrystEval.cooling.saturationOnsetTemperatureC.toFixed(1)} °C`
                          : "-"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="recryst-kpi-antisolvent">
                      <span style={{ fontSize: 11, color: "#475569" }}>二元反溶剂最优配比 r*</span>
                      <strong style={{ fontSize: 15.5, color: "#047857" }}>
                        V_anti/V_good ={" "}
                        {recrystEval.antiOpt.optimalYieldPoint.antiSolventToSolventRatio.toFixed(2)} (
                        {recrystEval.antiOpt.optimalYieldPoint.theoreticalRecoveryPct.toFixed(1)}%)
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        浊点起点:{" "}
                        {recrystEval.antiOpt.cloudPointAntiSolventMl !== null
                          ? `${recrystEval.antiOpt.cloudPointAntiSolventMl.toFixed(2)} mL 反溶剂`
                          : "未达饱和"}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE}>
                      <span style={{ fontSize: 11, color: "#475569" }}>过饱和度与工艺评级</span>
                      {(() => {
                        const badge = formatSuitabilityBadge(recrystEval.cooling.suitabilityRating);
                        return (
                          <strong style={{ fontSize: 13.5, color: badge.color }}>
                            {badge.label}
                          </strong>
                        );
                      })()}
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        当前反溶剂 S_R = {recrystEval.antiEval.supersaturationRatio.toFixed(2)} (
                        {recrystEval.antiEval.regime})
                      </span>
                    </div>
                  </div>

                  {/* Dual SVG Chart + Mass Balance Summary */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={SUBCARD_STYLE}>
                      <img
                        alt="Van 't Hoff cooling curve and binary anti-solvent yield optimum"
                        src={recrystEval.svgUri}
                        data-testid="recryst-dual-svg-img"
                        style={{ width: "100%", height: "auto", borderRadius: 8, display: "block" }}
                      />
                    </div>

                    <div style={SUBCARD_STYLE}>
                      <div style={{ fontWeight: 650, fontSize: 12.2, color: "#1e3a8a" }}>
                        母液残留、洗涤损耗与反溶剂防过稀释指导
                      </div>
                      <div style={{ fontSize: 11.5, color: "#334155", lineHeight: 1.55 }}>
                        <div>
                          • <strong>热溶/冷析溶解度比：</strong>{" "}
                          {recrystEval.cooling.temperatureSolubilityRatio.toFixed(1)}× (
                          {recrystEval.cooling.hotSolubilityMgPerMl.toFixed(1)} →{" "}
                          {recrystEval.cooling.coldSolubilityMgPerMl.toFixed(1)} mg/mL)
                        </div>
                        <div>
                          • <strong>冷母液溶解损失：</strong>{" "}
                          {recrystEval.cooling.motherLiquorRetentionLossMg.toFixed(1)} mg (
                          {recrystEval.cooling.motherLiquorRetentionLossPct.toFixed(1)}%)；
                          <strong>冷洗溶解损失：</strong>{" "}
                          {recrystEval.cooling.coldWashDissolutionLossMg.toFixed(1)} mg
                        </div>
                        <div>
                          • <strong>当前反溶剂回收率：</strong>{" "}
                          {recrystEval.antiEval.theoreticalRecoveryPct.toFixed(1)}% (
                          {recrystEval.antiEval.theoreticalCrystalMassMg.toFixed(0)} mg, 混合溶解度{" "}
                          {recrystEval.antiEval.mixtureSolubilityMgPerMl.toFixed(2)} mg/mL)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setAntiVolMl(
                            Number(
                              (
                                goodVolMl *
                                recrystEval.antiOpt.optimalYieldPoint.antiSolventToSolventRatio
                              ).toFixed(2),
                            ),
                          )
                        }
                        style={{
                          alignSelf: "flex-start",
                          padding: "4px 11px",
                          borderRadius: 7,
                          border: "1px solid rgba(5,150,105,0.35)",
                          background: "rgba(16,185,129,0.10)",
                          color: "#047857",
                          fontSize: 11.5,
                          fontWeight: 620,
                          cursor: "pointer",
                        }}
                      >
                        一键采用峰值反溶剂体积 V_anti* (
                        {(
                          goodVolMl * recrystEval.antiOpt.optimalYieldPoint.antiSolventToSolventRatio
                        ).toFixed(1)}{" "}
                        mL)
                      </button>

                      {[...recrystEval.cooling.warnings, ...recrystEval.antiOpt.recommendations].map(
                        (msg, i) => (
                          <div key={i} style={{ fontSize: 11.2, color: "#92400e" }}>
                            • {msg}
                          </div>
                        ),
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 4: Hansen 3D Solubility Parameter Green Binary Replacer
              ================================================================ */}
          {activeTab === "hansen" && (
            <div data-testid="workup-subpanel-hansen" style={{ display: "flex", flexDirection: "column", gap: 11 }}>
              {/* Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 620, color: "#334155" }}>高危溶剂替代预设：</span>
                {HANSEN_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`hansen-preset-${p.id}`}
                    onClick={() => loadHansenPreset(p)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        hansenPresetId === p.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37,99,235,0.2)",
                      background: hansenPresetId === p.id ? "rgba(37,99,235,0.12)" : "#ffffff",
                      color: hansenPresetId === p.id ? "#1d4ed8" : "#334155",
                      fontSize: 11.5,
                      fontWeight: 580,
                      cursor: "pointer",
                    }}
                  >
                    {p.label} ({p.badge})
                  </button>
                ))}
              </div>

              {/* Target & Filter Controls */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 8,
                }}
              >
                <label style={LABEL_STYLE}>
                  目标设定模式
                  <select
                    style={INPUT_STYLE}
                    value={hansenMode}
                    onChange={(e) => setHansenMode(e.target.value as "catalog" | "custom")}
                  >
                    <option value="catalog">内置溶剂库目标 (40 种)</option>
                    <option value="custom">自定义 (δD, δP, δH) 坐标</option>
                  </select>
                </label>

                {hansenMode === "catalog" ? (
                  <label style={LABEL_STYLE}>
                    待替代目标溶剂
                    <select
                      style={INPUT_STYLE}
                      value={targetSolventId}
                      onChange={(e) => setTargetSolventId(e.target.value)}
                    >
                      {HANSEN_SOLVENT_DATABASE.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.abbreviation} · {s.name} ({s.safetyTier})
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <label style={LABEL_STYLE}>
                      色散参数 δD (MPa⁰·⁵)
                      <input
                        type="number"
                        min={0}
                        step={0.2}
                        style={INPUT_STYLE}
                        value={customD}
                        onChange={(e) => setCustomD(Number(e.target.value))}
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      极性参数 δP (MPa⁰·⁵)
                      <input
                        type="number"
                        min={0}
                        step={0.2}
                        style={INPUT_STYLE}
                        value={customP}
                        onChange={(e) => setCustomP(Number(e.target.value))}
                      />
                    </label>
                    <label style={LABEL_STYLE}>
                      氢键参数 δH (MPa⁰·⁵)
                      <input
                        type="number"
                        min={0}
                        step={0.2}
                        style={INPUT_STYLE}
                        value={customH}
                        onChange={(e) => setCustomH(Number(e.target.value))}
                      />
                    </label>
                  </>
                )}

                <label style={LABEL_STYLE}>
                  溶质球半径 R₀ (MPa⁰·⁵)
                  <input
                    type="number"
                    min={1}
                    max={15}
                    step={0.5}
                    style={INPUT_STYLE}
                    value={sphereR0}
                    onChange={(e) => setSphereR0(Number(e.target.value))}
                  />
                </label>

                <label style={LABEL_STYLE}>
                  沸点上限过滤 (°C, 可选)
                  <input
                    type="number"
                    placeholder="不限 (如 160)"
                    style={INPUT_STYLE}
                    value={maxBpInput}
                    onChange={(e) => setMaxBpInput(e.target.value)}
                  />
                </label>

                <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 4 }}>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5 }}>
                    <input
                      type="checkbox"
                      checked={aproticOnly}
                      onChange={(e) => setAproticOnly(e.target.checked)}
                    />
                    仅限非质子溶剂 (Aprotic)
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5 }}>
                    <input
                      type="checkbox"
                      checked={includeProblematic}
                      onChange={(e) => setIncludeProblematic(e.target.checked)}
                    />
                    允许 CHEM21 Problematic
                  </label>
                </div>
              </div>

              {hansenEval && (
                <>
                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                      gap: 8,
                    }}
                  >
                    <div style={KPI_TILE_STYLE} data-testid="hansen-kpi-target">
                      <span style={{ fontSize: 11, color: "#475569" }}>目标三维 Hansen 参数</span>
                      <strong style={{ fontSize: 14.5, color: "#0f172a" }}>
                        ({hansenEval.targetCoords.deltaD.toFixed(1)},{" "}
                        {hansenEval.targetCoords.deltaP.toFixed(1)},{" "}
                        {hansenEval.targetCoords.deltaH.toFixed(1)})
                      </strong>
                      <span style={{ fontSize: 10.5, color: "#64748b" }}>
                        总 Hildebrand δ_t = {hansenEval.targetTotalDelta.toFixed(2)} MPa⁰·⁵
                        {hansenEval.targetSafetyTier
                          ? ` · ${formatSafetyTierBadge(hansenEval.targetSafetyTier).label}`
                          : ""}
                      </span>
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="hansen-kpi-top-blend">
                      <span style={{ fontSize: 11, color: "#475569" }}>最优绿色二元共溶剂配方</span>
                      {hansenEval.candidates[0] ? (
                        <>
                          <strong style={{ fontSize: 14.5, color: "#047857" }}>
                            {hansenEval.candidates[0].volumePercent1.toFixed(0)}%{" "}
                            {hansenEval.candidates[0].solvent1.abbreviation} +{" "}
                            {hansenEval.candidates[0].volumePercent2.toFixed(0)}%{" "}
                            {hansenEval.candidates[0].solvent2.abbreviation}
                          </strong>
                          <span style={{ fontSize: 10.5, color: "#64748b" }}>
                            最高沸点 {hansenEval.candidates[0].maxBoilingPointC.toFixed(1)} °C · 25 °C 完全互溶
                          </span>
                        </>
                      ) : (
                        <strong style={{ fontSize: 13.5, color: "#b45309" }}>
                          当前沸点/非质子约束过严，请放宽过滤
                        </strong>
                      )}
                    </div>

                    <div style={KPI_TILE_STYLE} data-testid="hansen-kpi-red">
                      <span style={{ fontSize: 11, color: "#475569" }}>加权距离 R_a 与 RED 判据</span>
                      {hansenEval.candidates[0] ? (
                        <>
                          <strong
                            style={{
                              fontSize: 15,
                              color: hansenEval.candidates[0].isInsideSphere ? "#15803d" : "#b45309",
                            }}
                          >
                            R_a = {hansenEval.candidates[0].ra.toFixed(2)} · RED ={" "}
                            {hansenEval.candidates[0].red.toFixed(2)}
                          </strong>
                          <span style={{ fontSize: 10.5, color: "#64748b" }}>
                            {hansenEval.candidates[0].isInsideSphere
                              ? "RED ≤ 1.00 (位于溶解球内 · 优良替代)"
                              : "RED > 1.00 (位于溶解球边缘)"}
                          </span>
                        </>
                      ) : (
                        <strong style={{ fontSize: 13.5, color: "#64748b" }}>-</strong>
                      )}
                    </div>
                  </div>

                  {/* SVG Projection + Ranked Green Candidates Table */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={SUBCARD_STYLE}>
                      <img
                        alt="Hansen 2D deltaP vs deltaH solubility sphere projection"
                        src={hansenEval.svgUri}
                        data-testid="hansen-2d-svg-img"
                        style={{ width: "100%", height: "auto", borderRadius: 8, display: "block" }}
                      />

                      {/* Manual Binary Explorer */}
                      <div
                        style={{
                          paddingTop: 6,
                          borderTop: "1px solid #e2e8f0",
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                          <span style={{ fontSize: 11.5, fontWeight: 640, color: "#1e3a8a" }}>
                            自定义二元配比验算器 (φ₁ % v/v)
                          </span>
                          <button
                            type="button"
                            onClick={handleOptimizeManualHansenPair}
                            style={{
                              padding: "2px 8px",
                              borderRadius: 6,
                              border: "1px solid rgba(37,99,235,0.3)",
                              background: "rgba(37,99,235,0.08)",
                              color: "#1d4ed8",
                              fontSize: 11,
                              fontWeight: 600,
                              cursor: "pointer",
                            }}
                          >
                            求解最小 R_a 体积比
                          </button>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 78px", gap: 6 }}>
                          <select
                            style={INPUT_STYLE}
                            value={manualSol1}
                            onChange={(e) => setManualSol1(e.target.value)}
                          >
                            {HANSEN_SOLVENT_DATABASE.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.abbreviation} ({s.name})
                              </option>
                            ))}
                          </select>
                          <select
                            style={INPUT_STYLE}
                            value={manualSol2}
                            onChange={(e) => setManualSol2(e.target.value)}
                          >
                            {HANSEN_SOLVENT_DATABASE.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.abbreviation} ({s.name})
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={1}
                            style={INPUT_STYLE}
                            value={manualPhi1Pct}
                            onChange={(e) => setManualPhi1Pct(Number(e.target.value))}
                          />
                        </div>
                        <div style={{ fontSize: 11.2, color: "#334155" }}>
                          δ_mix = ({hansenEval.manualBlend.deltaMix.deltaD.toFixed(1)},{" "}
                          {hansenEval.manualBlend.deltaMix.deltaP.toFixed(1)},{" "}
                          {hansenEval.manualBlend.deltaMix.deltaH.toFixed(1)}) · R_a ={" "}
                          <strong>{hansenEval.manualRed.ra.toFixed(2)}</strong> · RED ={" "}
                          <strong>{hansenEval.manualRed.red.toFixed(2)}</strong> ·{" "}
                          {hansenEval.manualMiscible ? "常温互溶" : "⚠️ 双相分层风险"}
                        </div>
                      </div>
                    </div>

                    <div style={SUBCARD_STYLE}>
                      <div style={{ fontWeight: 650, fontSize: 12.2, color: "#1e3a8a" }}>
                        Top 绿色二元共溶剂替代排行 (点击行可载入左侧配比验算器)
                      </div>
                      <div style={{ overflowX: "auto" }}>
                        <table
                          data-testid="hansen-candidates-table"
                          style={{
                            width: "100%",
                            borderCollapse: "collapse",
                            fontSize: 11.3,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          <thead>
                            <tr style={{ borderBottom: "1px solid #dbeafe", textAlign: "left" }}>
                              <th style={{ padding: "5px 6px" }}>二元共溶剂配方 (v/v)</th>
                              <th style={{ padding: "5px 6px" }}>δ_mix (D, P, H)</th>
                              <th style={{ padding: "5px 6px" }}>R_a</th>
                              <th style={{ padding: "5px 6px" }}>RED</th>
                              <th style={{ padding: "5px 6px" }}>最高 bp</th>
                            </tr>
                          </thead>
                          <tbody>
                            {hansenEval.candidates.map((cand, idx) => (
                              <tr
                                key={`${cand.solvent1.id}-${cand.solvent2.id}-${idx}`}
                                onClick={() => {
                                  setManualSol1(cand.solvent1.id);
                                  setManualSol2(cand.solvent2.id);
                                  setManualPhi1Pct(Math.round(cand.volumePercent1));
                                }}
                                style={{
                                  borderBottom: "1px solid #f1f5f9",
                                  cursor: "pointer",
                                  background: idx === 0 ? "rgba(16,185,129,0.07)" : "transparent",
                                }}
                              >
                                <td style={{ padding: "5px 6px", fontWeight: 630, color: "#1e3a8a" }}>
                                  {cand.volumePercent1.toFixed(0)}% {cand.solvent1.abbreviation} +{" "}
                                  {cand.volumePercent2.toFixed(0)}% {cand.solvent2.abbreviation}
                                </td>
                                <td style={{ padding: "5px 6px", color: "#334155" }}>
                                  ({cand.deltaMix.deltaD.toFixed(1)}, {cand.deltaMix.deltaP.toFixed(1)},{" "}
                                  {cand.deltaMix.deltaH.toFixed(1)})
                                </td>
                                <td style={{ padding: "5px 6px", fontWeight: 600 }}>
                                  {cand.ra.toFixed(2)}
                                </td>
                                <td
                                  style={{
                                    padding: "5px 6px",
                                    fontWeight: 640,
                                    color: cand.isInsideSphere ? "#15803d" : "#b45309",
                                  }}
                                >
                                  {cand.red.toFixed(2)}
                                </td>
                                <td style={{ padding: "5px 6px", color: "#475569" }}>
                                  {cand.maxBoilingPointC.toFixed(0)}°C
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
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

export default WorkupExtractionRecrystPanel;
