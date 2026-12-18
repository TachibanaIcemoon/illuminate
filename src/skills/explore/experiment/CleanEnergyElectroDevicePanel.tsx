import React, { useCallback, useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import {
  calibrateReferenceAgainstRhe,
  convertReferencePotential,
  REFERENCE_ELECTRODE_SPECS,
  type FcSolvent,
  type ReferenceConversionResult,
  type ReferenceElectrodeId,
  type RheCalibrationResult,
} from "../../../shared/scientific-engines/electro-energy/referenceElectrodeConverter";
import {
  calculatePourbaixDiagram,
  classifyWaterRegion,
  computeWaterStabilityAtPh,
  evaluatePourbaixPoint,
  type PourbaixDiagramResult,
  type PourbaixGridCell,
  type PourbaixSpeciesDefinition,
  type WaterRegionClassification,
  type WaterStabilityPoint,
} from "../../../shared/scientific-engines/electro-energy/pourbaixStabilityWindow";
import {
  fitButlerVolmer,
  type ButlerVolmerDataPoint,
  type ButlerVolmerFitMode,
  type ButlerVolmerFitResult,
} from "../../../shared/scientific-engines/electro-energy/butlerVolmerFitter";
import {
  analyzeKouteckyLevich,
  computeRrdeMetrics,
  type KouteckyLevichPoint,
  type KouteckyLevichResult,
  type O2ElectrolytePresetId,
  type RrdePointResult,
} from "../../../shared/scientific-engines/electro-energy/kouteckyLevichRrde";
import {
  computeCvRedoxMetrics,
  fitLavironSurfaceKinetics,
  fitRandlesSevcikDiffusivity,
  separateDunnCurrentAtPotential,
  type CvRedoxMetricsResult,
  type DunnSinglePotentialResult,
  type LavironScanPoint,
  type LavironTrumpetFitResult,
  type RandlesSevcikFitResult,
  type RandlesSevcikMechanism,
  type RandlesSevcikScanPoint,
} from "../../../shared/scientific-engines/electro-energy/cvRandlesSevcikLaviron";
import {
  analyzeCheReaction,
  BENCHMARK_CO2RR_CATALYSTS,
  BENCHMARK_HER_CATALYSTS,
  BENCHMARK_OER_CATALYSTS,
  BENCHMARK_ORR_CATALYSTS,
  buildSabatierVolcano,
  computeCheStepFreeEnergy,
  renderCheSabatierVolcanoSvg,
  type ChePotentialScale,
  type CheReactionAnalysisResult,
  type CheReactionKind,
  type CheStepFreeEnergyResult,
  type Co2rrTwoElectronProduct,
  type SabatierVolcanoResult,
  type VolcanoCatalystCandidate,
  type VolcanoYAxisMetric,
} from "../../../shared/scientific-engines/electro-energy/cheSabatierVolcanoSvg";
import {
  analyzeMottSchottkyBandDiagram,
  type MottSchottkyBandDiagramResult,
  type MottSchottkyPointInput,
  type RedoxPresetName,
  type ReferenceElectrodeScale,
} from "../../../shared/scientific-engines/electro-energy/mottSchottkyBandDiagram";
import {
  analyzeAbpeCurve,
  computeTheoreticalAm15gBandgapLimit,
  computeUnbiasedSth,
  integrateIpceOverAm15g,
  type AbpeCurveAnalysisResult,
  type AbpeCurvePointInput,
  type Am15gIpceIntegrationResult,
  type PecElectrodeConfiguration,
  type PrecomputedIpceSpectrumPoint,
  type TheoreticalBandgapLimitResult,
  type UnbiasedSthResult,
} from "../../../shared/scientific-engines/electro-energy/pecIpceSolarToHydrogen";
import {
  evaluateCo2rrMultiProductClosure,
  type Co2rrMultiProductClosureResult,
  type GasFlowReferenceStandard,
  type GasProductMeasurementInput,
  type LiquidProductMeasurementInput,
} from "../../../shared/scientific-engines/electro-energy/co2rrMultiProductClosure";
import {
  computeElectrolyzerVoltageBreakdown,
  type ElectrolyzerMode,
  type ElectrolyzerVoltageBreakdownResult,
  type GasHumidityMode,
} from "../../../shared/scientific-engines/electro-energy/electrolyzerVoltageBreakdown";
import {
  analyzeGcdCycle,
  type GcdCycleAnalysisResult,
  type GcdSamplePoint,
} from "../../../shared/scientific-engines/electro-energy/batteryGcdDifferentialDqDv";
import {
  analyzeMultiPulseGittTitration,
  type GittPulseInput,
  type MultiPulseGittTitrationResult,
} from "../../../shared/scientific-engines/electro-energy/gittChemicalDiffusivity";
import {
  computeBrugEffectiveCapacitance,
  fitEisCpeWarburgCircuit,
  type BrugCapacitanceResult,
  type EisCpeWarburgFitResult,
  type MeasuredEisNyquistPoint,
} from "../../../shared/scientific-engines/electro-energy/eisCpeWarburgBrug";
import {
  analyzeSupercapacitorRagone,
  type RagoneGcdRunInput,
  type SupercapacitorCellConfiguration,
  type SupercapacitorRagoneResult,
} from "../../../shared/scientific-engines/electro-energy/supercapacitorRagone";

export type CleanEnergyElectroTabId =
  | "ref-kinetics"
  | "che-volcano"
  | "semiconductor-pec"
  | "co2rr-electrolyzer"
  | "battery-storage";

export interface CleanEnergyElectroDevicePanelProps {
  readonly defaultExpanded?: boolean;
  readonly defaultTab?: CleanEnergyElectroTabId;
  readonly title?: string;
}

// ============================================================================
// Deterministic Text-to-Numeric Table Parsers & Domain Evaluation Helpers
// ============================================================================

function splitDataLines(raw: string): string[] {
  return raw
    .split(/\r?\n|;/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

function isHeaderLine(line: string): boolean {
  return /[a-zA-Z\u4e00-\u9fa5]/.test(line) && !/^[-+.\d]/.test(line);
}

export function parseButlerVolmerRows(raw: string): ButlerVolmerDataPoint[] {
  const rows: ButlerVolmerDataPoint[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 2) return;
    const etaV = Number(cols[0]);
    const currentDensity = Number(cols[1]);
    if (Number.isFinite(etaV) && Number.isFinite(currentDensity)) {
      rows.push({ etaV, currentDensity });
    }
  });
  return rows;
}

export function parseKouteckyLevichRows(raw: string): KouteckyLevichPoint[] {
  const rows: KouteckyLevichPoint[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 2) return;
    const rotationRpm = Number(cols[0]);
    const currentDensityMaPerCm2 = Number(cols[1]);
    if (Number.isFinite(rotationRpm) && Number.isFinite(currentDensityMaPerCm2)) {
      rows.push({ rotationRpm, currentDensityMaPerCm2 });
    }
  });
  return rows;
}

export interface ParsedCvMultiScanEntry {
  readonly scanRateVs: number;
  readonly ipaMa: number;
  readonly epaV: number;
  readonly epcV: number;
}

export function parseCvScanRows(raw: string): ParsedCvMultiScanEntry[] {
  const rows: ParsedCvMultiScanEntry[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 4) return;
    const scanRateVs = Number(cols[0]);
    const ipaMa = Number(cols[1]);
    const epaV = Number(cols[2]);
    const epcV = Number(cols[3]);
    if (
      Number.isFinite(scanRateVs) &&
      Number.isFinite(ipaMa) &&
      Number.isFinite(epaV) &&
      Number.isFinite(epcV)
    ) {
      rows.push({ scanRateVs, ipaMa, epaV, epcV });
    }
  });
  return rows;
}

export function parseMottSchottkyRows(raw: string): MottSchottkyPointInput[] {
  const rows: MottSchottkyPointInput[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 2) return;
    const potentialV = Number(cols[0]);
    const capacitanceUfPerCm2 = Number(cols[1]);
    if (Number.isFinite(potentialV) && Number.isFinite(capacitanceUfPerCm2)) {
      rows.push({ potentialV, capacitanceUfPerCm2 });
    }
  });
  return rows;
}

export function parseIpceSpectrumRows(raw: string): PrecomputedIpceSpectrumPoint[] {
  const rows: PrecomputedIpceSpectrumPoint[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 2) return;
    const wavelengthNm = Number(cols[0]);
    const ipcePercent = Number(cols[1]);
    const absorbance = cols.length >= 3 ? Number(cols[2]) : undefined;
    if (Number.isFinite(wavelengthNm) && Number.isFinite(ipcePercent)) {
      rows.push({
        wavelengthNm,
        ipcePercent,
        ...(absorbance !== undefined && Number.isFinite(absorbance) ? { absorbance } : {}),
      });
    }
  });
  return rows;
}

export function parseAbpeCurveRows(raw: string): AbpeCurvePointInput[] {
  const rows: AbpeCurvePointInput[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 2) return;
    const appliedBiasV = Number(cols[0]);
    const photocurrentDensityMaPerCm2 = Number(cols[1]);
    if (Number.isFinite(appliedBiasV) && Number.isFinite(photocurrentDensityMaPerCm2)) {
      rows.push({ appliedBiasV, photocurrentDensityMaPerCm2 });
    }
  });
  return rows;
}

export function parseCo2rrGasRows(raw: string): GasProductMeasurementInput[] {
  const rows: GasProductMeasurementInput[] = [];
  splitDataLines(raw).forEach((line) => {
    const cols = line.split(/[,\t]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) return;
    const product = cols[0]!;
    const concentrationPpm = Number(cols[1]);
    if (product && Number.isFinite(concentrationPpm)) {
      rows.push({ product, concentrationPpm });
    }
  });
  return rows;
}

export function parseCo2rrLiquidRows(raw: string): LiquidProductMeasurementInput[] {
  const rows: LiquidProductMeasurementInput[] = [];
  splitDataLines(raw).forEach((line) => {
    const cols = line.split(/[,\t]+/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) return;
    const product = cols[0]!;
    const concentrationMm = Number(cols[1]);
    const anolyteConcentrationMm = cols.length >= 3 ? Number(cols[2]) : undefined;
    if (product && Number.isFinite(concentrationMm)) {
      rows.push({
        product,
        concentrationMm,
        ...(anolyteConcentrationMm !== undefined &&
        Number.isFinite(anolyteConcentrationMm) &&
        anolyteConcentrationMm > 0
          ? { anolyteConcentrationMm }
          : {}),
      });
    }
  });
  return rows;
}

export function parseGcdCapacityVoltageRows(raw: string): GcdSamplePoint[] {
  const rows: GcdSamplePoint[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 2) return;
    const specificCapacityMahPerG = Number(cols[0]);
    const voltageV = Number(cols[1]);
    if (Number.isFinite(specificCapacityMahPerG) && Number.isFinite(voltageV)) {
      rows.push({ specificCapacityMahPerG, voltageV });
    }
  });
  return rows;
}

export function parseGittPulseRows(raw: string): GittPulseInput[] {
  const rows: GittPulseInput[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 6) return;
    const pulseDurationSec = Number(cols[0]);
    const currentMa = Number(cols[1]);
    const steadyStateStartV = Number(cols[2]);
    const pulseStartPostIrV = Number(cols[3]);
    const pulseEndV = Number(cols[4]);
    const steadyStateEndV = Number(cols[5]);
    if (
      Number.isFinite(pulseDurationSec) &&
      Number.isFinite(currentMa) &&
      Number.isFinite(steadyStateStartV) &&
      Number.isFinite(pulseStartPostIrV) &&
      Number.isFinite(pulseEndV) &&
      Number.isFinite(steadyStateEndV)
    ) {
      rows.push({
        stepIndex: rows.length + 1,
        pulseDurationSec,
        currentA: currentMa * 1e-3,
        steadyStateStartV,
        pulseStartPostIrV,
        pulseEndV,
        steadyStateEndV,
      });
    }
  });
  return rows;
}

export function parseEisNyquistRows(raw: string): MeasuredEisNyquistPoint[] {
  const rows: MeasuredEisNyquistPoint[] = [];
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 3) return;
    const frequencyHz = Number(cols[0]);
    const zRealOhm = Number(cols[1]);
    const zImagNegOhm = Number(cols[2]);
    if (
      Number.isFinite(frequencyHz) &&
      Number.isFinite(zRealOhm) &&
      Number.isFinite(zImagNegOhm)
    ) {
      rows.push({ frequencyHz, zRealOhm, zImagNegOhm });
    }
  });
  return rows;
}

/**
 * Synthesizes realistic multi-rate symmetric/asymmetric supercapacitor GCD runs
 * (rate_A_per_g, dischargeTime_s, irDrop_V) into full time-potential traces for
 * IUPAC energy-integral capacitance, ESR regression, and Ragone plot generation.
 */
export function parseSupercapRateSummaryToGcdRuns(
  raw: string,
  peakVoltageV: number,
  activeMassMg: number,
): RagoneGcdRunInput[] {
  const runs: RagoneGcdRunInput[] = [];
  const safePeakV = Number.isFinite(peakVoltageV) && peakVoltageV > 0.1 ? peakVoltageV : 1.0;
  splitDataLines(raw).forEach((line, idx) => {
    if (idx === 0 && isHeaderLine(line)) return;
    const cols = line.split(/[,\t\s]+/).filter(Boolean);
    if (cols.length < 3) return;
    const currentDensityAPerG = Number(cols[0]);
    const dischargeTimeSec = Number(cols[1]);
    const irDropV = Number(cols[2]);
    const curvature = cols.length >= 4 ? Number(cols[3]) : 0;
    if (
      !Number.isFinite(currentDensityAPerG) ||
      currentDensityAPerG <= 0 ||
      !Number.isFinite(dischargeTimeSec) ||
      dischargeTimeSec <= 0 ||
      !Number.isFinite(irDropV) ||
      irDropV < 0 ||
      irDropV >= safePeakV * 0.92
    ) {
      return;
    }
    const chargeTime = dischargeTimeSec * 1.02;
    const postDropV = safePeakV - irDropV;
    const nl = Number.isFinite(curvature) ? Math.max(-0.25, Math.min(0.25, curvature)) : 0;
    const points = [
      { timeSec: 0, potentialV: 0, phase: "charge" as const },
      { timeSec: chargeTime * 0.5, potentialV: safePeakV * 0.52, phase: "charge" as const },
      { timeSec: chargeTime, potentialV: safePeakV, phase: "charge" as const },
      { timeSec: chargeTime + 1e-4, potentialV: postDropV, phase: "discharge" as const },
      {
        timeSec: chargeTime + dischargeTimeSec * 0.25,
        potentialV: postDropV * (0.75 + nl * 0.18),
        phase: "discharge" as const,
      },
      {
        timeSec: chargeTime + dischargeTimeSec * 0.5,
        potentialV: postDropV * (0.5 + nl * 0.24),
        phase: "discharge" as const,
      },
      {
        timeSec: chargeTime + dischargeTimeSec * 0.75,
        potentialV: postDropV * (0.25 + nl * 0.18),
        phase: "discharge" as const,
      },
      {
        timeSec: chargeTime + dischargeTimeSec,
        potentialV: 0,
        phase: "discharge" as const,
      },
    ];
    runs.push({
      label: `${currentDensityAPerG} A/g`,
      activeMassMg,
      currentDensityAPerG,
      irDropVolts: irDropV,
      irTransitionMode: "charge_to_discharge",
      points,
    });
  });
  return runs;
}

export function buildSvgDataUri(svgString: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`;
}

// ============================================================================
// Pourbaix Reference Species Library (NIST-JANAF 298.15 K)
// ============================================================================

const POURBAIX_CATALYST_SYSTEMS: Readonly<
  Record<
    "Fe_H2O" | "Mn_H2O" | "Ni_H2O",
    { readonly label: string; readonly species: readonly PourbaixSpeciesDefinition[] }
  >
> = {
  Fe_H2O: {
    label: "Fe–H₂O (10⁻⁶ M aq · 铁基集流体/催化剂腐蚀与钝化)",
    species: [
      { id: "Fe(s)", deltaG0fJPerMol: 0, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "Fe2+", deltaG0fJPerMol: -91500, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 2, phase: "aqueous", activity: 1e-6 },
      { id: "Fe3+", deltaG0fJPerMol: -17200, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 3, phase: "aqueous", activity: 1e-6 },
      { id: "Fe3O4(s)", deltaG0fJPerMol: -1015400, metalCount: 3, oxygenCount: 4, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "Fe2O3(s)", deltaG0fJPerMol: -742200, metalCount: 2, oxygenCount: 3, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "HFeO2-", deltaG0fJPerMol: -377700, metalCount: 1, oxygenCount: 2, hydrogenCount: 1, charge: -1, phase: "aqueous", activity: 1e-6 },
    ],
  },
  Mn_H2O: {
    label: "Mn–H₂O (10⁻⁶ M aq · 酸性/中性 MnO₂ OER 溶解边界)",
    species: [
      { id: "Mn(s)", deltaG0fJPerMol: 0, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "Mn2+", deltaG0fJPerMol: -228100, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 2, phase: "aqueous", activity: 1e-6 },
      { id: "Mn3O4(s)", deltaG0fJPerMol: -1283200, metalCount: 3, oxygenCount: 4, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "Mn2O3(s)", deltaG0fJPerMol: -881100, metalCount: 2, oxygenCount: 3, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "MnO2(s)", deltaG0fJPerMol: -465100, metalCount: 1, oxygenCount: 2, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "MnO4-", deltaG0fJPerMol: -447200, metalCount: 1, oxygenCount: 4, hydrogenCount: 0, charge: -1, phase: "aqueous", activity: 1e-6 },
    ],
  },
  Ni_H2O: {
    label: "Ni–H₂O (10⁻⁶ M aq · 泡沫镍/NiOOH 碱性析氧钝化区)",
    species: [
      { id: "Ni(s)", deltaG0fJPerMol: 0, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 0, phase: "solid" },
      { id: "Ni2+", deltaG0fJPerMol: -45600, metalCount: 1, oxygenCount: 0, hydrogenCount: 0, charge: 2, phase: "aqueous", activity: 1e-6 },
      { id: "Ni(OH)2(s)", deltaG0fJPerMol: -447200, metalCount: 1, oxygenCount: 2, hydrogenCount: 2, charge: 0, phase: "solid" },
      { id: "NiOOH(s)", deltaG0fJPerMol: -322000, metalCount: 1, oxygenCount: 2, hydrogenCount: 1, charge: 0, phase: "solid" },
      { id: "HNiO2-", deltaG0fJPerMol: -349200, metalCount: 1, oxygenCount: 2, hydrogenCount: 1, charge: -1, phase: "aqueous", activity: 1e-6 },
    ],
  },
};

export type PourbaixSystemId = keyof typeof POURBAIX_CATALYST_SYSTEMS;

// ============================================================================
// Wet-Lab Presets Across All 5 Sub-Tabs
// ============================================================================

export interface RefKineticsPreset {
  readonly id: string;
  readonly label: string;
  readonly potentialV: string;
  readonly fromRef: ReferenceElectrodeId;
  readonly toRef: ReferenceElectrodeId;
  readonly pH: string;
  readonly temperatureC: string;
  readonly fcSolvent: FcSolvent;
  readonly calibProbe: ReferenceElectrodeId;
  readonly calibZeroV: string;
  readonly pourbaixSystem: PourbaixSystemId;
  readonly bvElectrons: string;
  readonly bvMode: ButlerVolmerFitMode;
  readonly bvRowsText: string;
  readonly klElectrolyte: O2ElectrolytePresetId;
  readonly klLoadingMgCm2: string;
  readonly klRowsText: string;
  readonly rrdeDiskMa: string;
  readonly rrdeRingMa: string;
  readonly rrdeCollectionN: string;
  readonly cvElectrons: string;
  readonly cvAreaCm2: string;
  readonly cvConcMolar: string;
  readonly cvMechanism: RandlesSevcikMechanism;
  readonly cvRowsText: string;
}

export const REF_KINETICS_PRESETS: readonly RefKineticsPreset[] = [
  {
    id: "ptc-alkaline-orr",
    label: "碱性 ORR · 20 wt% Pt/C (Hg/HgO 1M KOH → RHE, pH 13.8, RDE/RRDE)",
    potentialV: "-0.045",
    fromRef: "Hg/HgO_1.0M",
    toRef: "RHE",
    pH: "13.8",
    temperatureC: "25.0",
    fcSolvent: "MeCN",
    calibProbe: "Hg/HgO_1.0M",
    calibZeroV: "-0.918",
    pourbaixSystem: "Ni_H2O",
    bvElectrons: "1",
    bvMode: "unconstrained",
    bvRowsText: [
      "-0.120, -11.65",
      "-0.080, -5.32",
      "-0.040, -2.08",
      "-0.012, -0.584",
      "-0.006, -0.292",
      "0.006, 0.293",
      "0.012, 0.589",
      "0.040, 2.22",
      "0.080, 6.03",
      "0.120, 14.05",
    ].join("\n"),
    klElectrolyte: "0.1M_KOH",
    klLoadingMgCm2: "0.10",
    klRowsText: [
      "400, -2.440",
      "900, -3.428",
      "1600, -4.300",
      "2025, -4.694",
      "2500, -5.070",
    ].join("\n"),
    rrdeDiskMa: "-1.060",
    rrdeRingMa: "0.0082",
    rrdeCollectionN: "0.37",
    cvElectrons: "1",
    cvAreaCm2: "0.196",
    cvConcMolar: "0.002",
    cvMechanism: "reversible",
    cvRowsText: [
      "0.02, 0.0400, 0.254, 0.186",
      "0.05, 0.0632, 0.264, 0.176",
      "0.15, 0.1095, 0.326, 0.114",
      "0.40, 0.1787, 0.358, 0.082",
    ].join("\n"),
  },
  {
    id: "acidic-oer-iro2",
    label: "酸性 OER · IrO₂/Ti (Ag/AgCl sat. → RHE, pH 1.0, 0.1 M HClO₄)",
    potentialV: "1.285",
    fromRef: "Ag/AgCl_sat",
    toRef: "RHE",
    pH: "1.0",
    temperatureC: "25.0",
    fcSolvent: "H2O",
    calibProbe: "Ag/AgCl_sat",
    calibZeroV: "-0.259",
    pourbaixSystem: "Mn_H2O",
    bvElectrons: "1",
    bvMode: "unconstrained",
    bvRowsText: [
      "-0.100, -4.85",
      "-0.060, -2.21",
      "-0.012, -0.398",
      "-0.005, -0.165",
      "0.005, 0.167",
      "0.012, 0.405",
      "0.060, 2.74",
      "0.100, 7.12",
      "0.140, 17.80",
    ].join("\n"),
    klElectrolyte: "0.1M_HClO4",
    klLoadingMgCm2: "0.15",
    klRowsText: [
      "400, -2.580",
      "900, -3.615",
      "1600, -4.520",
      "2500, -5.318",
    ].join("\n"),
    rrdeDiskMa: "-1.180",
    rrdeRingMa: "0.0065",
    rrdeCollectionN: "0.37",
    cvElectrons: "1",
    cvAreaCm2: "0.196",
    cvConcMolar: "0.005",
    cvMechanism: "reversible",
    cvRowsText: [
      "0.02, 0.104, 0.482, 0.418",
      "0.05, 0.165, 0.495, 0.405",
      "0.15, 0.286, 0.558, 0.342",
      "0.40, 0.467, 0.590, 0.310",
    ].join("\n"),
  },
  {
    id: "nonaqueous-fc-mecn",
    label: "非水有机电催化 · Fc/Fc⁺ 内标换算 (MeCN → SHE & Li/Li⁺, 1e⁻ CV)",
    potentialV: "-1.420",
    fromRef: "Fc/Fc+",
    toRef: "SHE",
    pH: "7.0",
    temperatureC: "25.0",
    fcSolvent: "MeCN",
    calibProbe: "SCE",
    calibZeroV: "-0.668",
    pourbaixSystem: "Fe_H2O",
    bvElectrons: "1",
    bvMode: "symmetric",
    bvRowsText: [
      "-0.090, -14.10",
      "-0.050, -6.12",
      "-0.010, -0.96",
      "0.010, 0.96",
      "0.050, 6.12",
      "0.090, 14.10",
    ].join("\n"),
    klElectrolyte: "0.1M_KOH",
    klLoadingMgCm2: "0.08",
    klRowsText: [
      "400, -1.320",
      "900, -1.890",
      "1600, -2.410",
      "2500, -2.880",
    ].join("\n"),
    rrdeDiskMa: "-0.640",
    rrdeRingMa: "0.195",
    rrdeCollectionN: "0.37",
    cvElectrons: "1",
    cvAreaCm2: "0.0707",
    cvConcMolar: "0.001",
    cvMechanism: "reversible",
    cvRowsText: [
      "0.05, 0.0256, 0.032, -0.032",
      "0.10, 0.0362, 0.045, -0.045",
      "0.25, 0.0572, 0.106, -0.106",
      "0.50, 0.0809, 0.132, -0.132",
    ].join("\n"),
  },
];

export interface CheVolcanoPreset {
  readonly id: string;
  readonly label: string;
  readonly reaction: CheReactionKind;
  readonly catalystName: string;
  readonly pH: string;
  readonly temperatureK: string;
  readonly potentialV: string;
  readonly potentialScale: ChePotentialScale;
  readonly useScaling: boolean;
  readonly deltaGH: string;
  readonly deltaGOh: string;
  readonly deltaGO: string;
  readonly deltaGOoh: string;
  readonly co2rrProduct: Co2rrTwoElectronProduct;
  readonly deltaGCo: string;
  readonly deltaGCooh: string;
  readonly stepEDft: string;
  readonly stepZpe: string;
  readonly stepTS: string;
  readonly stepNu: string;
  readonly yAxisMetric: VolcanoYAxisMetric;
}

export const CHE_VOLCANO_PRESETS: readonly CheVolcanoPreset[] = [
  {
    id: "oer-ruo2-scaling",
    label: "4e⁻ OER 氧化物标度墙火山图 (RuO₂ / Co₃O₄ / IrO₂ · η_min ≈ 0.37 V)",
    reaction: "OER",
    catalystName: "NiFe-OOH (Custom Site)",
    pH: "14.0",
    temperatureK: "298.15",
    potentialV: "1.23",
    potentialScale: "RHE",
    useScaling: false,
    deltaGH: "-0.09",
    deltaGOh: "1.16",
    deltaGO: "2.71",
    deltaGOoh: "4.32",
    co2rrProduct: "CO",
    deltaGCo: "-0.43",
    deltaGCooh: "0.56",
    stepEDft: "1.32",
    stepZpe: "0.35",
    stepTS: "0.06",
    stepNu: "1",
    yAxisMetric: "neg_overpotential",
  },
  {
    id: "her-pt-mos2",
    label: "2e⁻ HER 析氢 Sabatier 火山图 (Pt(111) vs MoS₂ 边缘位点 · ΔG_H* → 0)",
    reaction: "HER",
    catalystName: "CoP(101) Candidate",
    pH: "0.0",
    temperatureK: "298.15",
    potentialV: "0.00",
    potentialScale: "RHE",
    useScaling: true,
    deltaGH: "-0.05",
    deltaGOh: "0.85",
    deltaGO: "1.98",
    deltaGOoh: "4.05",
    co2rrProduct: "CO",
    deltaGCo: "-0.43",
    deltaGCooh: "0.56",
    stepEDft: "-0.29",
    stepZpe: "0.04",
    stepTS: "-0.20",
    stepNu: "-1",
    yAxisMetric: "neg_overpotential",
  },
  {
    id: "orr-pt3ni-alloy",
    label: "4e⁻ ORR 燃料电池阴极火山图 (Pt₃Ni(111) vs Pt(111) · U = 0.90 V RHE)",
    reaction: "ORR",
    catalystName: "Fe-N₄-C Single-Atom",
    pH: "1.0",
    temperatureK: "298.15",
    potentialV: "0.90",
    potentialScale: "RHE",
    useScaling: true,
    deltaGH: "-0.09",
    deltaGOh: "0.83",
    deltaGO: "1.94",
    deltaGOoh: "4.03",
    co2rrProduct: "CO",
    deltaGCo: "-0.43",
    deltaGCooh: "0.56",
    stepEDft: "-0.98",
    stepZpe: "0.11",
    stepTS: "-0.04",
    stepNu: "-1",
    yAxisMetric: "limiting_potential",
  },
  {
    id: "co2rr-stepped-co",
    label: "2e⁻ CO₂RR → CO 台阶金属火山图 (Au(211) / Ag(211) / Cu(211))",
    reaction: "CO2RR",
    catalystName: "Zn-Ag(211) Alloy",
    pH: "6.8",
    temperatureK: "298.15",
    potentialV: "-0.45",
    potentialScale: "RHE",
    useScaling: true,
    deltaGH: "0.35",
    deltaGOh: "1.10",
    deltaGO: "2.48",
    deltaGOoh: "4.30",
    co2rrProduct: "CO",
    deltaGCo: "-0.26",
    deltaGCooh: "0.68",
    stepEDft: "0.42",
    stepZpe: "0.18",
    stepTS: "-0.08",
    stepNu: "-1",
    yAxisMetric: "neg_overpotential",
  },
];

export interface SemiconductorPecPreset {
  readonly id: string;
  readonly label: string;
  readonly materialName: string;
  readonly dielectricConstant: string;
  readonly bandGapEv: string;
  readonly pH: string;
  readonly referenceElectrode: ReferenceElectrodeScale;
  readonly redoxPreset: RedoxPresetName;
  readonly junctionMode: "auto" | "single" | "pn_heterojunction";
  readonly msRowsText: string;
  readonly ipceRowsText: string;
  readonly measuredSolarJMaCm2: string;
  readonly abpeConfig: PecElectrodeConfiguration;
  readonly abpeRowsText: string;
  readonly sthJscMaCm2: string;
  readonly sthH2UmolPerH: string;
  readonly sthO2UmolPerH: string;
  readonly sthAreaCm2: string;
  readonly sthAppliedBiasV: string;
  readonly sthSacrificial: boolean;
  readonly sthDeltaPh: string;
}

export const SEMICONDUCTOR_PEC_PRESETS: readonly SemiconductorPecPreset[] = [
  {
    id: "bivo4-photoanode",
    label: "n-Mo:BiVO₄ / FeOOH 光阳极 (εr = 68, Eg = 2.40 eV, AM1.5G IPCE 核验)",
    materialName: "Mo:BiVO₄ Photoanode",
    dielectricConstant: "68",
    bandGapEv: "2.40",
    pH: "7.0",
    referenceElectrode: "Ag/AgCl_sat",
    redoxPreset: "water_splitting",
    junctionMode: "single",
    msRowsText: [
      "-0.35, 20.37",
      "-0.20, 14.94",
      "-0.05, 12.35",
      "0.10, 10.76",
      "0.25, 9.67",
      "0.40, 8.84",
    ].join("\n"),
    ipceRowsText: [
      "320, 68, 1.40",
      "360, 74, 1.32",
      "400, 77, 1.18",
      "440, 71, 0.94",
      "470, 54, 0.66",
      "500, 22, 0.28",
      "520, 3, 0.06",
      "540, 0, 0.01",
    ].join("\n"),
    measuredSolarJMaCm2: "4.35",
    abpeConfig: "two-electrode",
    abpeRowsText: [
      "0.00, 1.65",
      "0.20, 2.55",
      "0.40, 3.45",
      "0.60, 4.10",
      "0.80, 4.40",
      "1.00, 4.55",
      "1.23, 4.65",
    ].join("\n"),
    sthJscMaCm2: "1.65",
    sthH2UmolPerH: "30.2",
    sthO2UmolPerH: "15.0",
    sthAreaCm2: "1.0",
    sthAppliedBiasV: "0.0",
    sthSacrificial: false,
    sthDeltaPh: "0.0",
  },
  {
    id: "srtio3-al-sheet",
    label: "SrTiO₃:Al 无偏压全解水光催化片 (Eg = 3.20 eV, H₂:O₂ = 2:1 真 STH%)",
    materialName: "SrTiO₃:Al / RhCrOₓ-CoOOH",
    dielectricConstant: "300",
    bandGapEv: "3.20",
    pH: "6.8",
    referenceElectrode: "RHE",
    redoxPreset: "water_splitting",
    junctionMode: "single",
    msRowsText: [
      "-0.05, 42.0",
      "0.10, 28.5",
      "0.25, 22.8",
      "0.40, 19.4",
      "0.55, 17.1",
      "0.70, 15.4",
    ].join("\n"),
    ipceRowsText: [
      "300, 82, 1.65",
      "320, 88, 1.55",
      "340, 91, 1.42",
      "360, 86, 1.15",
      "375, 48, 0.58",
      "390, 4, 0.08",
      "410, 0, 0.01",
    ].join("\n"),
    measuredSolarJMaCm2: "0.86",
    abpeConfig: "two-electrode",
    abpeRowsText: [
      "0.00, 0.86",
      "0.30, 0.94",
      "0.60, 0.98",
      "0.90, 1.01",
    ].join("\n"),
    sthJscMaCm2: "0.86",
    sthH2UmolPerH: "15.9",
    sthO2UmolPerH: "7.92",
    sthAreaCm2: "1.0",
    sthAppliedBiasV: "0.0",
    sthSacrificial: false,
    sthDeltaPh: "0.0",
  },
  {
    id: "cu2o-photocathode-mismatch",
    label: "p-Cu₂O 光阴极 & 太阳光模拟器虚标/牺牲剂 STH 违规审计演示",
    materialName: "p-Cu₂O / Ga₂O₃ / TiO₂ Photocathode",
    dielectricConstant: "7.6",
    bandGapEv: "2.00",
    pH: "5.0",
    referenceElectrode: "RHE",
    redoxPreset: "co2rr",
    junctionMode: "single",
    msRowsText: [
      "0.10, 3.85",
      "0.20, 4.32",
      "0.30, 5.01",
      "0.40, 6.12",
      "0.50, 8.24",
      "0.60, 13.80",
    ].join("\n"),
    ipceRowsText: [
      "350, 72, 1.50",
      "400, 76, 1.40",
      "450, 69, 1.22",
      "500, 58, 0.95",
      "550, 41, 0.62",
      "600, 14, 0.24",
      "630, 0, 0.02",
    ].join("\n"),
    measuredSolarJMaCm2: "9.80",
    abpeConfig: "three-electrode-photocathode-rhe",
    abpeRowsText: [
      "0.00, -7.20",
      "0.20, -6.50",
      "0.40, -5.10",
      "0.60, -2.60",
      "0.75, -0.20",
    ].join("\n"),
    sthJscMaCm2: "4.80",
    sthH2UmolPerH: "88.0",
    sthO2UmolPerH: "12.0",
    sthAreaCm2: "1.0",
    sthAppliedBiasV: "0.40",
    sthSacrificial: true,
    sthDeltaPh: "2.0",
  },
];

export interface Co2rrElectrolyzerPreset {
  readonly id: string;
  readonly label: string;
  readonly totalCurrentMa: string;
  readonly electrodeAreaCm2: string;
  readonly durationS: string;
  readonly catholyteVolMl: string;
  readonly anolyteVolMl: string;
  readonly outletSccm: string;
  readonly inletCo2Sccm: string;
  readonly outletCo2Pct: string;
  readonly gasRefStandard: GasFlowReferenceStandard;
  readonly cathodePotVRhe: string;
  readonly ruOhm: string;
  readonly fullCellV: string;
  readonly rCellOhm: string;
  readonly gasRowsText: string;
  readonly liquidRowsText: string;
  readonly elMode: ElectrolyzerMode;
  readonly elCurrentACm2: string;
  readonly elTempC: string;
  readonly elPressureBar: string;
  readonly elHumidity: GasHumidityMode;
  readonly elAnodeJ0: string;
  readonly elAnodeTafelMv: string;
  readonly elCathodeJ0: string;
  readonly elCathodeTafelMv: string;
  readonly elMemThicknessUm: string;
  readonly elMemCondMsCm: string;
  readonly elContactOhmCm2: string;
  readonly elMassTransV: string;
  readonly elFaradaicEff: string;
}

export const CO2RR_ELECTROLYZER_PRESETS: readonly Co2rrElectrolyzerPreset[] = [
  {
    id: "cu-gde-c2plus-pemwe",
    label: "Cu-GDE 碱性流动池 C₂⁺ 闭合 (200 mA/cm², FE = 99.3%) + PEMWE 2.0 A/cm²",
    totalCurrentMa: "200",
    electrodeAreaCm2: "1.0",
    durationS: "1800",
    catholyteVolMl: "15.0",
    anolyteVolMl: "15.0",
    outletSccm: "20.0",
    inletCo2Sccm: "21.5",
    outletCo2Pct: "89.2",
    gasRefStandard: "AMBIENT_298K_1ATM",
    cathodePotVRhe: "-0.78",
    ruOhm: "0.65",
    fullCellV: "2.85",
    rCellOhm: "1.10",
    gasRowsText: [
      "H2, 8744",
      "CO, 4714",
      "CH4, 646",
      "C2H4, 6146",
    ].join("\n"),
    liquidRowsText: [
      "EtOH, 3.77, 0",
      "formate, 3.82, 1.90",
      "acetate, 0.62, 0.25",
      "n-PrOH, 0.57, 0",
    ].join("\n"),
    elMode: "water",
    elCurrentACm2: "2.0",
    elTempC: "80",
    elPressureBar: "30",
    elHumidity: "saturated",
    elAnodeJ0: "1e-7",
    elAnodeTafelMv: "45",
    elCathodeJ0: "1e-3",
    elCathodeTafelMv: "30",
    elMemThicknessUm: "127",
    elMemCondMsCm: "140",
    elContactOhmCm2: "0.025",
    elMassTransV: "0.035",
    elFaradaicEff: "0.99",
  },
  {
    id: "ag-mea-co-aemwe",
    label: "Ag-MEA 零极距 CO₂→CO 电解器 (150 mA/cm², FE_CO ≈ 93%) + AEMWE 1.0 A/cm²",
    totalCurrentMa: "150",
    electrodeAreaCm2: "1.0",
    durationS: "1800",
    catholyteVolMl: "15.0",
    anolyteVolMl: "15.0",
    outletSccm: "25.0",
    inletCo2Sccm: "26.2",
    outletCo2Pct: "91.0",
    gasRefStandard: "AMBIENT_298K_1ATM",
    cathodePotVRhe: "-0.62",
    ruOhm: "0.40",
    fullCellV: "2.48",
    rCellOhm: "0.85",
    gasRowsText: [
      "H2, 3180",
      "CO, 42400",
    ].join("\n"),
    liquidRowsText: [
      "formate, 0.45, 0.30",
    ].join("\n"),
    elMode: "water",
    elCurrentACm2: "1.0",
    elTempC: "65",
    elPressureBar: "15",
    elHumidity: "saturated",
    elAnodeJ0: "5e-7",
    elAnodeTafelMv: "52",
    elCathodeJ0: "4e-4",
    elCathodeTafelMv: "38",
    elMemThicknessUm: "50",
    elMemCondMsCm: "85",
    elContactOhmCm2: "0.035",
    elMassTransV: "0.022",
    elFaradaicEff: "0.995",
  },
  {
    id: "bi-formate-underclosed",
    label: "Bi 纳米片产甲酸未闭合诊断 (遗漏 AEM 阳极液穿透甲酸 · FE < 95% 告警)",
    totalCurrentMa: "120",
    electrodeAreaCm2: "1.0",
    durationS: "1800",
    catholyteVolMl: "20.0",
    anolyteVolMl: "20.0",
    outletSccm: "20.0",
    inletCo2Sccm: "20.8",
    outletCo2Pct: "94.5",
    gasRefStandard: "AMBIENT_298K_1ATM",
    cathodePotVRhe: "-0.85",
    ruOhm: "0.90",
    fullCellV: "2.95",
    rCellOhm: "1.30",
    gasRowsText: [
      "H2, 3420",
      "CO, 1368",
    ].join("\n"),
    liquidRowsText: [
      "formate, 32.5, 0",
    ].join("\n"),
    elMode: "water",
    elCurrentACm2: "1.5",
    elTempC: "75",
    elPressureBar: "20",
    elHumidity: "dry",
    elAnodeJ0: "2e-7",
    elAnodeTafelMv: "48",
    elCathodeJ0: "8e-4",
    elCathodeTafelMv: "33",
    elMemThicknessUm: "100",
    elMemCondMsCm: "110",
    elContactOhmCm2: "0.030",
    elMassTransV: "0.040",
    elFaradaicEff: "0.985",
  },
];

export interface BatteryStoragePreset {
  readonly id: string;
  readonly label: string;
  readonly batteryName: string;
  readonly activeMassMg: string;
  readonly theoCapMahG: string;
  readonly binWidthV: string;
  readonly chargeRowsText: string;
  readonly dischargeRowsText: string;
  readonly gittRadiusCm: string;
  readonly gittMassG: string;
  readonly gittMolarMass: string;
  readonly gittAreaCm2: string;
  readonly gittInitDelta: string;
  readonly gittPulsesText: string;
  readonly eisRsOhm: string;
  readonly eisRctOhm: string;
  readonly eisCpeQ: string;
  readonly eisCpeN: string;
  readonly eisAreaCm2: string;
  readonly eisNyquistText: string;
  readonly scName: string;
  readonly scMassMg: string;
  readonly scPeakV: string;
  readonly scCellConfig: SupercapacitorCellConfiguration;
  readonly scMetricMode: "gravimetric" | "volumetric";
  readonly scThicknessUm: string;
  readonly scAreaCm2: string;
  readonly scRatesText: string;
}

export const BATTERY_STORAGE_PRESETS: readonly BatteryStoragePreset[] = [
  {
    id: "lfp-halfcell-mxene",
    label: "LiFePO₄ ‖ Li 扣电 3.43 V 相变平台 dQ/dV + GITT + EIS Brug + MXene Ragone",
    batteryName: "LiFePO₄ / C Cathode (0.2C)",
    activeMassMg: "8.5",
    theoCapMahG: "170",
    binWidthV: "0.010",
    chargeRowsText: [
      "0, 2.85",
      "6, 3.36",
      "18, 3.43",
      "55, 3.448",
      "105, 3.455",
      "144, 3.470",
      "156, 3.62",
      "162, 4.00",
    ].join("\n"),
    dischargeRowsText: [
      "0, 3.98",
      "6, 3.46",
      "20, 3.412",
      "65, 3.402",
      "115, 3.395",
      "148, 3.372",
      "156, 3.12",
      "159.5, 2.60",
    ].join("\n"),
    gittRadiusCm: "5.0e-5",
    gittMassG: "0.0085",
    gittMolarMass: "157.76",
    gittAreaCm2: "1.13",
    gittInitDelta: "0.95",
    gittPulsesText: [
      "600, 0.25, 3.380, 3.392, 3.436, 3.398",
      "600, 0.25, 3.398, 3.411, 3.468, 3.412",
      "600, 0.25, 3.412, 3.425, 3.489, 3.423",
      "600, 0.25, 3.423, 3.436, 3.484, 3.445",
    ].join("\n"),
    eisRsOhm: "3.20",
    eisRctOhm: "28.50",
    eisCpeQ: "0.000145",
    eisCpeN: "0.84",
    eisAreaCm2: "1.13",
    eisNyquistText: [
      "10000, 3.28, 0.42",
      "2000, 3.65, 1.85",
      "400, 5.95, 6.45",
      "100, 13.80, 11.10",
      "25, 24.90, 9.55",
      "5, 31.40, 5.20",
      "1, 35.80, 7.45",
      "0.2, 43.20, 14.60",
    ].join("\n"),
    scName: "Ti₃C₂Tₓ MXene Symmetric Cell",
    scMassMg: "4.0",
    scPeakV: "1.0",
    scCellConfig: "two_electrode_symmetric",
    scMetricMode: "gravimetric",
    scThicknessUm: "40",
    scAreaCm2: "1.0",
    scRatesText: [
      "1, 68.0, 0.012, 0.04",
      "2, 33.2, 0.024, 0.03",
      "5, 12.6, 0.058, 0.02",
      "10, 5.95, 0.115, 0.01",
      "20, 2.72, 0.228, 0.00",
    ].join("\n"),
  },
  {
    id: "ncm811-cathode-ac",
    label: "NCM811 高镍正极多相变峰 (3.65–4.18 V dQ/dV) + GITT + YP-50F 活性炭 EDLC",
    batteryName: "LiNi₀.₈Co₀.₁Mn₀.₁O₂ (NCM811)",
    activeMassMg: "10.2",
    theoCapMahG: "275",
    binWidthV: "0.015",
    chargeRowsText: [
      "0, 3.00",
      "10, 3.62",
      "55, 3.70",
      "95, 3.82",
      "145, 3.98",
      "172, 4.14",
      "202, 4.19",
      "212, 4.30",
    ].join("\n"),
    dischargeRowsText: [
      "0, 4.28",
      "10, 4.18",
      "42, 4.13",
      "72, 3.95",
      "122, 3.78",
      "168, 3.66",
      "196, 3.52",
      "204, 3.00",
    ].join("\n"),
    gittRadiusCm: "4.5e-4",
    gittMassG: "0.0102",
    gittMolarMass: "97.28",
    gittAreaCm2: "1.13",
    gittInitDelta: "0.96",
    gittPulsesText: [
      "600, 0.40, 3.620, 3.635, 3.715, 3.658",
      "600, 0.40, 3.658, 3.672, 3.742, 3.694",
      "600, 0.40, 3.920, 3.934, 4.008, 3.962",
      "600, 0.40, 4.140, 4.158, 4.252, 4.172",
    ].join("\n"),
    eisRsOhm: "2.60",
    eisRctOhm: "18.40",
    eisCpeQ: "0.000092",
    eisCpeN: "0.88",
    eisAreaCm2: "1.13",
    eisNyquistText: [
      "10000, 2.66, 0.35",
      "2000, 3.05, 1.65",
      "400, 5.60, 5.20",
      "100, 12.40, 7.60",
      "25, 18.80, 4.90",
      "5, 22.10, 3.50",
      "1, 25.90, 6.20",
      "0.2, 32.40, 12.50",
    ].join("\n"),
    scName: "YP-50F Organic 2.7 V EDLC",
    scMassMg: "6.0",
    scPeakV: "2.7",
    scCellConfig: "two_electrode_symmetric",
    scMetricMode: "gravimetric",
    scThicknessUm: "75",
    scAreaCm2: "1.13",
    scRatesText: [
      "1, 86.0, 0.035, 0.00",
      "2, 42.4, 0.070, 0.00",
      "5, 16.5, 0.175, 0.00",
      "10, 7.90, 0.348, 0.00",
      "20, 3.60, 0.695, 0.00",
    ].join("\n"),
  },
];

// ============================================================================
// Pure Evaluation Runners (Exported for Deterministic Vitest Verification)
// ============================================================================

export interface Tab1RefKineticsEvaluation {
  readonly refConversion: ReferenceConversionResult;
  readonly rheCalibration: RheCalibrationResult;
  readonly waterPoint: WaterStabilityPoint;
  readonly waterRegion: WaterRegionClassification;
  readonly pourbaixCell: PourbaixGridCell;
  readonly pourbaixDiagram: PourbaixDiagramResult;
  readonly butlerVolmer: ButlerVolmerFitResult;
  readonly kouteckyLevich: KouteckyLevichResult;
  readonly rrdePoint: RrdePointResult;
  readonly cvRedox: CvRedoxMetricsResult;
  readonly randlesSevcik: RandlesSevcikFitResult;
  readonly dunnResult: DunnSinglePotentialResult;
  readonly lavironResult: LavironTrumpetFitResult;
}

export function evaluateTab1RefKinetics(preset: RefKineticsPreset): Tab1RefKineticsEvaluation {
  const pH = Number(preset.pH);
  const tempC = Number(preset.temperatureC);
  const tempK = tempC + 273.15;

  const refConversion = convertReferencePotential({
    potentialV: Number(preset.potentialV),
    from: preset.fromRef,
    to: preset.toRef,
    pH,
    temperatureC: tempC,
    fcSolvent: preset.fcSolvent,
  });

  const calibElectrode: ReferenceElectrodeId =
    preset.calibProbe === "RHE" ? "Ag/AgCl_sat" : preset.calibProbe;
  const rheCalibration = calibrateReferenceAgainstRhe({
    electrode: calibElectrode,
    measuredRheZeroCurrentVsRefV: Number(preset.calibZeroV),
    pH,
    temperatureC: tempC,
  });

  const waterOpts = {
    temperatureK: tempK,
    herOverpotentialV: 0.05,
    oerOverpotentialV: 0.25,
  };
  const waterPoint = computeWaterStabilityAtPh(pH, waterOpts);
  const waterRegion = classifyWaterRegion(pH, refConversion.potentialVsSheV, waterOpts, false);

  const pbSpecies = POURBAIX_CATALYST_SYSTEMS[preset.pourbaixSystem].species;
  const pourbaixDiagram = calculatePourbaixDiagram({
    species: pbSpecies,
    temperatureK: tempK,
    pHMin: 0,
    pHMax: 14,
    pHPoints: 15,
    potentialMinV: -1.2,
    potentialMaxV: 1.6,
    potentialPoints: 15,
  });
  const pourbaixCell = evaluatePourbaixPoint(
    { species: pbSpecies, temperatureK: tempK },
    pH,
    refConversion.potentialVsSheV,
  );

  const bvPts = parseButlerVolmerRows(preset.bvRowsText);
  const butlerVolmer = fitButlerVolmer(bvPts, {
    temperatureK: tempK,
    electronsTransferred: Number(preset.bvElectrons),
    currentDensityUnit: "mA/cm2",
    mode: preset.bvMode,
  });

  const klPts = parseKouteckyLevichRows(preset.klRowsText);
  const kouteckyLevich = analyzeKouteckyLevich({
    points: klPts,
    electrolytePreset: preset.klElectrolyte,
    catalystLoadingMgPerCm2: Number(preset.klLoadingMgCm2),
    potentialV: refConversion.potentialVsRheV ?? refConversion.convertedPotentialV,
  });

  const rrdePoint = computeRrdeMetrics({
    diskCurrentMa: Number(preset.rrdeDiskMa),
    ringCurrentMa: Number(preset.rrdeRingMa),
    collectionEfficiency: Number(preset.rrdeCollectionN),
    clampNegativeNetRingToZero: true,
  });

  const cvRows = parseCvScanRows(preset.cvRowsText);
  const firstScan = cvRows[0]!;
  const cvElectrons = Number(preset.cvElectrons);
  const cvAreaCm2 = Number(preset.cvAreaCm2);
  const cvConcMolar = Number(preset.cvConcMolar);

  const cvRedox = computeCvRedoxMetrics({
    epaV: firstScan.epaV,
    epcV: firstScan.epcV,
    ipaA: firstScan.ipaMa * 1e-3,
    ipcA: -firstScan.ipaMa * 1e-3,
    electrons: cvElectrons,
    temperatureK: tempK,
  });

  const rsScans: RandlesSevcikScanPoint[] = cvRows.map((r) => ({
    scanRateVs: r.scanRateVs,
    peakCurrentA: r.ipaMa * 1e-3,
    epaV: r.epaV,
    epcV: r.epcV,
  }));
  const randlesSevcik = fitRandlesSevcikDiffusivity({
    scans: rsScans,
    electrons: cvElectrons,
    areaCm2: cvAreaCm2,
    concentrationMolar: cvConcMolar,
    temperatureK: tempK,
    mechanism: preset.cvMechanism,
  });

  const dunnResult = separateDunnCurrentAtPotential({
    points: cvRows.map((r) => ({
      scanRateVs: r.scanRateVs,
      currentA: r.ipaMa * 1e-3,
    })),
    potentialV: firstScan.epaV,
    clampFractionsToUnitInterval: true,
  });

  const lavironScans: LavironScanPoint[] = cvRows.map((r) => ({
    scanRateVs: r.scanRateVs,
    epaV: r.epaV,
    epcV: r.epcV,
    peakCurrentA: r.ipaMa * 1e-3,
  }));
  const lavironResult = fitLavironSurfaceKinetics({
    scans: lavironScans,
    electrons: cvElectrons,
    temperatureK: tempK,
    areaCm2: cvAreaCm2,
  });

  return {
    refConversion,
    rheCalibration,
    waterPoint,
    waterRegion,
    pourbaixCell,
    pourbaixDiagram,
    butlerVolmer,
    kouteckyLevich,
    rrdePoint,
    cvRedox,
    randlesSevcik,
    dunnResult,
    lavironResult,
  };
}

export interface Tab2CheVolcanoEvaluation {
  readonly stepEnergy: CheStepFreeEnergyResult;
  readonly pathway: CheReactionAnalysisResult;
  readonly volcano: SabatierVolcanoResult;
  readonly volcanoSvg: string;
}

export function evaluateTab2CheVolcano(preset: CheVolcanoPreset): Tab2CheVolcanoEvaluation {
  const temperatureK = Number(preset.temperatureK);
  const pH = Number(preset.pH);
  const potentialV = Number(preset.potentialV);
  const potentialScale = preset.potentialScale;

  const stepEnergy = computeCheStepFreeEnergy({
    deltaEDftEv: Number(preset.stepEDft),
    deltaZpeEv: Number(preset.stepZpe),
    tDeltaSEv: Number(preset.stepTS),
    temperatureK,
    pH,
    potentialV,
    potentialScale,
    protonElectronTransfer: Number(preset.stepNu),
  });

  let pathway: CheReactionAnalysisResult;
  let customCandidate: VolcanoCatalystCandidate;
  let benchmarks: readonly VolcanoCatalystCandidate[];

  if (preset.reaction === "HER") {
    const dGH = Number(preset.deltaGH);
    pathway = analyzeCheReaction({
      reaction: "HER",
      deltaGH: dGH,
      temperatureK,
      pH,
      potentialV,
      potentialScale,
    });
    customCandidate = {
      id: "custom-user-site",
      name: preset.catalystName || "Custom Catalyst",
      deltaGH: dGH,
      color: "#dc2626",
    };
    benchmarks = BENCHMARK_HER_CATALYSTS;
  } else if (preset.reaction === "OER" || preset.reaction === "ORR") {
    const dGOh = Number(preset.deltaGOh);
    const dGO = preset.useScaling ? undefined : Number(preset.deltaGO);
    const dGOoh = preset.useScaling ? undefined : Number(preset.deltaGOoh);
    pathway = analyzeCheReaction({
      reaction: preset.reaction,
      deltaGOh: dGOh,
      ...(dGO !== undefined ? { deltaGO: dGO } : {}),
      ...(dGOoh !== undefined ? { deltaGOoh: dGOoh } : {}),
      temperatureK,
      pH,
      potentialV,
      potentialScale,
    });
    customCandidate = {
      id: "custom-user-site",
      name: preset.catalystName || "Custom Catalyst",
      deltaGOh: dGOh,
      ...(dGO !== undefined ? { deltaGO: dGO } : {}),
      ...(dGOoh !== undefined ? { deltaGOoh: dGOoh } : {}),
      color: "#dc2626",
    };
    benchmarks = preset.reaction === "OER" ? BENCHMARK_OER_CATALYSTS : BENCHMARK_ORR_CATALYSTS;
  } else {
    const dGCo = Number(preset.deltaGCo);
    const dGCooh = preset.useScaling ? undefined : Number(preset.deltaGCooh);
    pathway = analyzeCheReaction({
      reaction: "CO2RR",
      product: preset.co2rrProduct,
      pathwayMode: preset.co2rrProduct === "CO" ? "3step_co" : "2step_pcet",
      deltaGCo: preset.co2rrProduct === "CO" ? dGCo : undefined,
      deltaGCooh: preset.co2rrProduct === "CO" ? dGCooh : Number(preset.deltaGCooh),
      temperatureK,
      pH,
      potentialV,
      potentialScale,
    });
    customCandidate =
      preset.co2rrProduct === "CO"
        ? {
            id: "custom-user-site",
            name: preset.catalystName || "Custom Catalyst",
            deltaGCo: dGCo,
            ...(dGCooh !== undefined ? { deltaGCooh: dGCooh } : {}),
            color: "#dc2626",
          }
        : {
            id: "custom-user-site",
            name: preset.catalystName || "Custom Catalyst",
            deltaGHcoo: Number(preset.deltaGCooh),
            color: "#dc2626",
          };
    benchmarks = preset.co2rrProduct === "CO" ? BENCHMARK_CO2RR_CATALYSTS : [];
  }

  const volcano = buildSabatierVolcano({
    reaction: preset.reaction,
    co2rrProduct: preset.co2rrProduct,
    temperatureK,
    pH,
    potentialV,
    potentialScale,
    numPoints: 101,
    catalysts: [customCandidate, ...benchmarks],
  });

  const volcanoSvg = renderCheSabatierVolcanoSvg(volcano, {
    yAxisMetric: preset.yAxisMetric,
  });

  return {
    stepEnergy,
    pathway,
    volcano,
    volcanoSvg,
  };
}

export interface Tab3SemiconductorPecEvaluation {
  readonly mottSchottky: MottSchottkyBandDiagramResult;
  readonly ipceAm15g: Am15gIpceIntegrationResult;
  readonly theoreticalLimit: TheoreticalBandgapLimitResult;
  readonly abpeCurve: AbpeCurveAnalysisResult;
  readonly sthAudit: UnbiasedSthResult;
}

export function evaluateTab3SemiconductorPec(
  preset: SemiconductorPecPreset,
): Tab3SemiconductorPecEvaluation {
  const bandGapEv = Number(preset.bandGapEv);
  const pH = Number(preset.pH);
  const msPts = parseMottSchottkyRows(preset.msRowsText);

  const mottSchottky = analyzeMottSchottkyBandDiagram({
    points: msPts,
    dielectricConstant: Number(preset.dielectricConstant),
    bandGapEv,
    pH,
    referenceElectrode: preset.referenceElectrode,
    redoxPreset: preset.redoxPreset,
    junctionMode: preset.junctionMode,
    materialName: preset.materialName,
  });

  const ipcePts = parseIpceSpectrumRows(preset.ipceRowsText);
  const measuredSolar = preset.measuredSolarJMaCm2.trim()
    ? Number(preset.measuredSolarJMaCm2)
    : undefined;
  const ipceAm15g = integrateIpceOverAm15g({
    spectrum: ipcePts,
    ...(measuredSolar !== undefined && Number.isFinite(measuredSolar)
      ? { measuredSolarPhotocurrentMaPerCm2: measuredSolar }
      : {}),
  });

  const theoreticalLimit = computeTheoreticalAm15gBandgapLimit({
    bandGapEv,
  });

  const abpePts = parseAbpeCurveRows(preset.abpeRowsText);
  const abpeCurve = analyzeAbpeCurve({
    points: abpePts,
    electrodeConfiguration: preset.abpeConfig,
  });

  const o2Rate = preset.sthO2UmolPerH.trim() ? Number(preset.sthO2UmolPerH) : undefined;
  const sthAudit = computeUnbiasedSth({
    shortCircuitPhotocurrentMaPerCm2: Number(preset.sthJscMaCm2),
    h2EvolutionRateUmolPerHour: Number(preset.sthH2UmolPerH),
    ...(o2Rate !== undefined && Number.isFinite(o2Rate)
      ? { o2EvolutionRateUmolPerHour: o2Rate }
      : {}),
    illuminatedAreaCm2: Number(preset.sthAreaCm2),
    appliedBiasV: Number(preset.sthAppliedBiasV),
    hasSacrificialReagent: preset.sthSacrificial,
    compartmentDeltaPh: Number(preset.sthDeltaPh),
  });

  return {
    mottSchottky,
    ipceAm15g,
    theoreticalLimit,
    abpeCurve,
    sthAudit,
  };
}

export interface Tab4Co2rrElectrolyzerEvaluation {
  readonly co2rrClosure: Co2rrMultiProductClosureResult;
  readonly electrolyzer: ElectrolyzerVoltageBreakdownResult;
}

export function evaluateTab4Co2rrElectrolyzer(
  preset: Co2rrElectrolyzerPreset,
): Tab4Co2rrElectrolyzerEvaluation {
  const gasProducts = parseCo2rrGasRows(preset.gasRowsText);
  const liquidProducts = parseCo2rrLiquidRows(preset.liquidRowsText);
  const inletSccm = preset.inletCo2Sccm.trim() ? Number(preset.inletCo2Sccm) : undefined;
  const outletCo2Pct = preset.outletCo2Pct.trim() ? Number(preset.outletCo2Pct) : undefined;

  const co2rrClosure = evaluateCo2rrMultiProductClosure({
    totalCurrentMa: Number(preset.totalCurrentMa),
    electrodeAreaCm2: Number(preset.electrodeAreaCm2),
    electrolysisDurationS: Number(preset.durationS),
    catholyteVolumeMl: Number(preset.catholyteVolMl),
    anolyteVolumeMl: Number(preset.anolyteVolMl),
    gasFlow: {
      sccm: Number(preset.outletSccm),
      referenceStandard: preset.gasRefStandard,
      ...(inletSccm !== undefined && Number.isFinite(inletSccm)
        ? { inletCo2FlowMlPerMin: inletSccm }
        : {}),
      ...(outletCo2Pct !== undefined && Number.isFinite(outletCo2Pct)
        ? { outletCo2ConcentrationPercent: outletCo2Pct }
        : {}),
    },
    gasProducts,
    liquidProducts,
    cathodePotentialV_RHE: Number(preset.cathodePotVRhe),
    uncompensatedResistanceOhm: Number(preset.ruOhm),
    fullCellVoltageV: Number(preset.fullCellV),
    fullCellResistanceOhm: Number(preset.rCellOhm),
    targetProducts: ["C2H4", "EtOH", "n-PrOH"],
  });

  const tempK = Number(preset.elTempC) + 273.15;
  const electrolyzer = computeElectrolyzerVoltageBreakdown({
    mode: preset.elMode,
    currentDensityACm2: Number(preset.elCurrentACm2),
    ...(preset.elMode === "water"
      ? {
          waterConditions: {
            temperatureK: tempK,
            pressureBar: Number(preset.elPressureBar),
            gasHumidityMode: preset.elHumidity,
          },
        }
      : {
          pairedOrganicConditions: {
            temperatureK: tempK,
            anodeEquilibriumPotentialV: 0.30,
            cathodeEquilibriumPotentialV: 0.00,
            cellElectronNumber: 2,
          },
        }),
    anodeKinetics: {
      kind: "tafel",
      exchangeCurrentDensityACm2: Number(preset.elAnodeJ0),
      tafelSlopeMvPerDec: Number(preset.elAnodeTafelMv),
    },
    cathodeKinetics: {
      kind: "tafel",
      exchangeCurrentDensityACm2: Number(preset.elCathodeJ0),
      tafelSlopeMvPerDec: Number(preset.elCathodeTafelMv),
    },
    asrSpec: {
      membraneThicknessUm: Number(preset.elMemThicknessUm),
      membraneConductivityMsPerCm: Number(preset.elMemCondMsCm),
      contactResistanceOhmCm2: Number(preset.elContactOhmCm2),
    },
    massTransportOverpotentialV: Number(preset.elMassTransV),
    faradaicEfficiency: Number(preset.elFaradaicEff),
  });

  return {
    co2rrClosure,
    electrolyzer,
  };
}

export interface Tab5BatteryStorageEvaluation {
  readonly gcdCycle: GcdCycleAnalysisResult;
  readonly gittTitration: MultiPulseGittTitrationResult;
  readonly brugManual: BrugCapacitanceResult;
  readonly eisFit: EisCpeWarburgFitResult;
  readonly ragone: SupercapacitorRagoneResult;
}

export function evaluateTab5BatteryStorage(
  preset: BatteryStoragePreset,
): Tab5BatteryStorageEvaluation {
  const chargePoints = parseGcdCapacityVoltageRows(preset.chargeRowsText);
  const dischargePoints = parseGcdCapacityVoltageRows(preset.dischargeRowsText);
  const gcdCycle = analyzeGcdCycle({
    chargePoints,
    dischargePoints,
    activeMassMg: Number(preset.activeMassMg),
    theoreticalCapacityMahPerG: Number(preset.theoCapMahG),
    dqDvOptions: {
      voltageBinWidthV: Number(preset.binWidthV),
    },
  });

  const gittPulses = parseGittPulseRows(preset.gittPulsesText);
  const gittTitration = analyzeMultiPulseGittTitration({
    geometry: {
      mode: "spherical_particle",
      particleRadiusCm: Number(preset.gittRadiusCm),
      activeMassG: Number(preset.gittMassG),
      molarMassGPerMol: Number(preset.gittMolarMass),
      electrodeAreaCm2: Number(preset.gittAreaCm2),
    },
    initialStoichiometryDelta: Number(preset.gittInitDelta),
    pulses: gittPulses,
  });

  const brugManual = computeBrugEffectiveCapacitance({
    rsOhm: Number(preset.eisRsOhm),
    rctOhm: Number(preset.eisRctOhm),
    cpeQ: Number(preset.eisCpeQ),
    cpeExponentN: Number(preset.eisCpeN),
    electrodeAreaCm2: Number(preset.eisAreaCm2),
  });

  const nyquistPts = parseEisNyquistRows(preset.eisNyquistText);
  const eisFit = fitEisCpeWarburgCircuit({
    points: nyquistPts,
    includeWarburg: true,
    electrodeAreaCm2: Number(preset.eisAreaCm2),
    maxIterations: 45,
  });

  const scMassMg = Number(preset.scMassMg);
  const scPeakV = Number(preset.scPeakV);
  const gcdRuns = parseSupercapRateSummaryToGcdRuns(preset.scRatesText, scPeakV, scMassMg);
  const ragone = analyzeSupercapacitorRagone({
    series: [
      {
        id: "primary-supercap",
        name: preset.scName || "Experimental Supercapacitor",
        color: "#2563eb",
        activeMassMg: scMassMg,
        electrodeAreaCm2: Number(preset.scAreaCm2),
        electrodeThicknessUm: Number(preset.scThicknessUm),
        cellConfiguration: preset.scCellConfig,
        gcdRuns,
      },
      {
        id: "hybrid-benchmark",
        name: "Li-Ion Hybrid Capacitor Benchmark",
        color: "#059669",
        directPoints: [
          { label: "0.5 A/g", specificPowerWPerKg: 350, specificEnergyWhPerKg: 42, volumetricPowerWPerL: 520, volumetricEnergyWhPerL: 62 },
          { label: "2 A/g", specificPowerWPerKg: 1450, specificEnergyWhPerKg: 34, volumetricPowerWPerL: 2150, volumetricEnergyWhPerL: 50 },
          { label: "10 A/g", specificPowerWPerKg: 6800, specificEnergyWhPerKg: 21, volumetricPowerWPerL: 9800, volumetricEnergyWhPerL: 31 },
        ],
      },
    ],
    svgOptions: {
      metricMode: preset.scMetricMode,
      showTimeIsochrones: true,
      showPointLabels: true,
    },
  });

  return {
    gcdCycle,
    gittTitration,
    brugManual,
    eisFit,
    ragone,
  };
}

// ============================================================================
// UI Metadata & Liquid Glass Styling Constants
// ============================================================================

const SUB_TAB_ITEMS: ReadonlyArray<{
  readonly id: CleanEnergyElectroTabId;
  readonly shortBadge: string;
  readonly labelZh: string;
}> = [
  {
    id: "ref-kinetics",
    shortBadge: "1 · Ref / Pourbaix / BV-RDE-CV",
    labelZh: "多溶剂参比换算 · Pourbaix 水窗口 · BV/RDE/CV 动力学",
  },
  {
    id: "che-volcano",
    shortBadge: "2 · CHE & Sabatier Volcano",
    labelZh: "计算氢电极 CHE 台阶自由能 · Sabatier 催化火山图 SVG",
  },
  {
    id: "semiconductor-pec",
    shortBadge: "3 · Mott-Schottky & PEC STH%",
    labelZh: "半导体 Mott-Schottky 能带对齐 SVG · AM1.5G IPCE / STH%",
  },
  {
    id: "co2rr-electrolyzer",
    shortBadge: "4 · CO2RR FE & Electrolyzer",
    labelZh: "CO₂RR 气液法拉第闭合 · 电解槽压降拆解 (kWh/kg H₂)",
  },
  {
    id: "battery-storage",
    shortBadge: "5 · Battery dQ/dV · GITT · EIS · Ragone",
    labelZh: "电池 GCD dQ/dV · GITT 扩散 · EIS Brug 电容 · Ragone 图",
  },
];

const REFERENCE_ELECTRODE_OPTIONS: readonly ReferenceElectrodeId[] = [
  "SHE",
  "RHE",
  "Ag/AgCl_sat",
  "Ag/AgCl_3.0M",
  "Ag/AgCl_1.0M",
  "SCE",
  "Hg/HgO_1.0M",
  "Hg/HgO_0.1M",
  "Hg/Hg2SO4",
  "Li/Li+",
  "Fc/Fc+",
];

const FC_SOLVENT_OPTIONS: readonly FcSolvent[] = [
  "MeCN",
  "DMF",
  "DMSO",
  "Acetone",
  "DCM",
  "THF",
  "H2O",
];

const MS_REF_OPTIONS: readonly ReferenceElectrodeScale[] = [
  "Ag/AgCl_sat",
  "RHE",
  "NHE",
  "SCE",
  "Hg/HgO_1M",
  "Hg/Hg2SO4_sat",
];

const cardSubBoxStyle: React.CSSProperties = {
  padding: "13px 15px",
  borderRadius: 12,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "rgba(255, 255, 255, 0.86)",
  display: "flex",
  flexDirection: "column",
  gap: 10,
};

const kpiTileStyle: React.CSSProperties = {
  padding: "10px 12px",
  borderRadius: 11,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const inputFieldStyle: React.CSSProperties = {
  padding: "5px 9px",
  borderRadius: 8,
  border: "1px solid rgba(148, 163, 184, 0.42)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12,
};

const textareaStyle: React.CSSProperties = {
  padding: "7px 9px",
  borderRadius: 9,
  border: "1px solid rgba(148, 163, 184, 0.42)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 11.5,
  fontFamily: "Cascadia Mono, Consolas, ui-monospace, monospace",
  resize: "vertical",
};

const warningBoxStyle: React.CSSProperties = {
  padding: "8px 11px",
  borderRadius: 9,
  border: "1px solid rgba(217, 119, 6, 0.32)",
  background: "rgba(254, 243, 199, 0.65)",
  color: "#92400e",
  fontSize: 11.5,
  lineHeight: 1.45,
};

const errorBoxStyle: React.CSSProperties = {
  padding: "8px 11px",
  borderRadius: 9,
  border: "1px solid rgba(239, 68, 68, 0.3)",
  background: "rgba(254, 226, 226, 0.65)",
  color: "#b91c1c",
  fontSize: 12,
};

function KpiCard({
  label,
  value,
  meta,
}: {
  readonly label: string;
  readonly value: string;
  readonly meta?: string;
}) {
  return (
    <div style={kpiTileStyle}>
      <span style={{ fontSize: 11, color: "#475569", fontWeight: 550 }}>{label}</span>
      <strong style={{ fontSize: 16.5, color: "#1d4ed8", letterSpacing: "-0.01em" }}>
        {value}
      </strong>
      {meta && <span style={{ fontSize: 11, color: "#64748b" }}>{meta}</span>}
    </div>
  );
}

// ============================================================================
// Main Interactive Collapsible Workbench Component
// ============================================================================

export function CleanEnergyElectroDevicePanel({
  defaultExpanded = false,
  defaultTab = "ref-kinetics",
  title = "电化学、电池储能、太阳燃料与 Sabatier 火山图工作台",
}: CleanEnergyElectroDevicePanelProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  const [activeTab, setActiveTab] = useState<CleanEnergyElectroTabId>(defaultTab);

  // Sub-Tab 1 State
  const [tab1State, setTab1State] = useState<RefKineticsPreset>(REF_KINETICS_PRESETS[0]!);
  const updateTab1 = useCallback(<K extends keyof RefKineticsPreset>(key: K, val: RefKineticsPreset[K]) => {
    setTab1State((prev) => ({ ...prev, [key]: val }));
  }, []);

  // Sub-Tab 2 State
  const [tab2State, setTab2State] = useState<CheVolcanoPreset>(CHE_VOLCANO_PRESETS[0]!);
  const updateTab2 = useCallback(<K extends keyof CheVolcanoPreset>(key: K, val: CheVolcanoPreset[K]) => {
    setTab2State((prev) => ({ ...prev, [key]: val }));
  }, []);

  // Sub-Tab 3 State
  const [tab3State, setTab3State] = useState<SemiconductorPecPreset>(SEMICONDUCTOR_PEC_PRESETS[0]!);
  const updateTab3 = useCallback(
    <K extends keyof SemiconductorPecPreset>(key: K, val: SemiconductorPecPreset[K]) => {
      setTab3State((prev) => ({ ...prev, [key]: val }));
    },
    [],
  );

  // Sub-Tab 4 State
  const [tab4State, setTab4State] = useState<Co2rrElectrolyzerPreset>(CO2RR_ELECTROLYZER_PRESETS[0]!);
  const updateTab4 = useCallback(
    <K extends keyof Co2rrElectrolyzerPreset>(key: K, val: Co2rrElectrolyzerPreset[K]) => {
      setTab4State((prev) => ({ ...prev, [key]: val }));
    },
    [],
  );

  // Sub-Tab 5 State
  const [tab5State, setTab5State] = useState<BatteryStoragePreset>(BATTERY_STORAGE_PRESETS[0]!);
  const updateTab5 = useCallback(
    <K extends keyof BatteryStoragePreset>(key: K, val: BatteryStoragePreset[K]) => {
      setTab5State((prev) => ({ ...prev, [key]: val }));
    },
    [],
  );

  // Lazy Per-Tab Deterministic Evaluations
  const tab1Eval = useMemo(() => {
    if (!expanded || activeTab !== "ref-kinetics") return null;
    try {
      return { ok: true as const, data: evaluateTab1RefKinetics(tab1State) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [expanded, activeTab, tab1State]);

  const tab2Eval = useMemo(() => {
    if (!expanded || activeTab !== "che-volcano") return null;
    try {
      return { ok: true as const, data: evaluateTab2CheVolcano(tab2State) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [expanded, activeTab, tab2State]);

  const tab3Eval = useMemo(() => {
    if (!expanded || activeTab !== "semiconductor-pec") return null;
    try {
      return { ok: true as const, data: evaluateTab3SemiconductorPec(tab3State) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [expanded, activeTab, tab3State]);

  const tab4Eval = useMemo(() => {
    if (!expanded || activeTab !== "co2rr-electrolyzer") return null;
    try {
      return { ok: true as const, data: evaluateTab4Co2rrElectrolyzer(tab4State) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [expanded, activeTab, tab4State]);

  const tab5Eval = useMemo(() => {
    if (!expanded || activeTab !== "battery-storage") return null;
    try {
      return { ok: true as const, data: evaluateTab5BatteryStorage(tab5State) };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    }
  }, [expanded, activeTab, tab5State]);

  return (
    <section
      aria-label={title}
      data-testid="clean-energy-electro-device-panel"
      style={{
        borderRadius: 16,
        border: "1px solid rgba(37,99,235,0.16)",
        background: "linear-gradient(180deg, rgba(255,255,255,0.95), rgba(246,250,255,0.90))",
        boxShadow: "0 10px 28px rgba(15, 23, 42, 0.06)",
        backdropFilter: "blur(18px) saturate(165%)",
        WebkitBackdropFilter: "blur(18px) saturate(165%)",
        padding: "14px 16px",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      {/* Collapsible Liquid Glass Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 11 }}>
          <span
            style={{
              width: 32,
              height: 32,
              borderRadius: 10,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              background: "linear-gradient(135deg, #2563eb, #0284c7)",
              color: "#ffffff",
              boxShadow: "0 6px 14px -4px rgba(37, 99, 235, 0.45)",
              flexShrink: 0,
            }}
          >
            <Icon name="flask" size={16} />
          </span>
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(37, 99, 235, 0.10)",
                  color: "#1d4ed8",
                  border: "1px solid rgba(37, 99, 235, 0.24)",
                }}
              >
                Electrochemistry · Battery · Solar Fuels · Volcano
              </span>
              <span style={{ fontSize: 14.5, fontWeight: 650, color: "#0f172a" }}>{title}</span>
            </div>
            <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>
              集成 14 项精确物理电化学引擎：多溶剂参比/Pourbaix 水窗口、CHE Sabatier 火山图、Mott-Schottky/PEC STH%、CO₂RR 法拉第闭合与电解制氢电耗、锂电 dQ/dV/GITT/Brug 阻抗与超电 Ragone 图
            </div>
          </div>
        </div>

        <button
          type="button"
          data-testid="toggle-clean-energy-electro-panel"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          style={{
            padding: "6px 13px",
            borderRadius: 10,
            border: "1px solid rgba(37, 99, 235, 0.26)",
            background: expanded ? "rgba(241, 245, 249, 0.92)" : "#2563eb",
            color: expanded ? "#1e293b" : "#ffffff",
            fontSize: 12.5,
            fontWeight: 600,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
          }}
        >
          <Icon name={expanded ? "chevron" : "spark"} size={13} />
          <span>{expanded ? "收起电化学能源工作台" : "展开电化学与清洁能源工作台"}</span>
        </button>
      </div>

      {expanded && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* 5 Sub-Tab Navigation Pills */}
          <div
            role="tablist"
            aria-label="电化学与清洁能源工作台子模块"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              padding: "6px",
              borderRadius: 12,
              background: "rgba(241, 245, 249, 0.78)",
              border: "1px solid rgba(37, 99, 235, 0.12)",
            }}
          >
            {SUB_TAB_ITEMS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`electro-subtab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "6px 11px",
                    borderRadius: 9,
                    border: isActive
                      ? "1px solid #2563eb"
                      : "1px solid rgba(148, 163, 184, 0.28)",
                    background: isActive ? "#2563eb" : "#ffffff",
                    color: isActive ? "#ffffff" : "#334155",
                    fontSize: 12,
                    fontWeight: isActive ? 650 : 550,
                    cursor: "pointer",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "flex-start",
                    gap: 1,
                  }}
                >
                  <span>{tab.shortBadge}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      opacity: isActive ? 0.92 : 0.78,
                      fontWeight: 500,
                    }}
                  >
                    {tab.labelZh}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================ */}
          {/* SUB-TAB 1: Reference Converter, Pourbaix & BV / RDE / CV         */}
          {/* ================================================================ */}
          {activeTab === "ref-kinetics" && (
            <div data-testid="panel-ref-kinetics" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 1-Click Presets */}
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>一键湿实验预设：</span>
                {REF_KINETICS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-ref-${preset.id}`}
                    onClick={() => setTab1State(preset)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        tab1State.id === preset.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37, 99, 235, 0.22)",
                      background: tab1State.id === preset.id ? "rgba(37, 99, 235, 0.11)" : "#ffffff",
                      color: "#1e3a8a",
                      fontSize: 11.5,
                      fontWeight: tab1State.id === preset.id ? 640 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {/* Input Controls Grid */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Reference Electrode & Pourbaix Box */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    A. 多溶剂参比电极双向换算、Pt/H₂ 校准与 Pourbaix 水窗口
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>测得工作电位 E (V)</span>
                      <input
                        type="number"
                        step="0.005"
                        style={inputFieldStyle}
                        value={tab1State.potentialV}
                        onChange={(e) => updateTab1("potentialV", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>电解液 pH &amp; 温度 (°C)</span>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                        <input
                          type="number"
                          step="0.1"
                          aria-label="电解液 pH"
                          style={inputFieldStyle}
                          value={tab1State.pH}
                          onChange={(e) => updateTab1("pH", e.target.value)}
                        />
                        <input
                          type="number"
                          step="1"
                          aria-label="温度 °C"
                          style={inputFieldStyle}
                          value={tab1State.temperatureC}
                          onChange={(e) => updateTab1("temperatureC", e.target.value)}
                        />
                      </div>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>源参比电极 (From)</span>
                      <select
                        style={inputFieldStyle}
                        value={tab1State.fromRef}
                        onChange={(e) => updateTab1("fromRef", e.target.value as ReferenceElectrodeId)}
                      >
                        {REFERENCE_ELECTRODE_OPTIONS.map((id) => (
                          <option key={id} value={id}>
                            {REFERENCE_ELECTRODE_SPECS[id].label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>目标参比标尺 (To)</span>
                      <select
                        style={inputFieldStyle}
                        value={tab1State.toRef}
                        onChange={(e) => updateTab1("toRef", e.target.value as ReferenceElectrodeId)}
                      >
                        {REFERENCE_ELECTRODE_OPTIONS.map((id) => (
                          <option key={id} value={id}>
                            {REFERENCE_ELECTRODE_SPECS[id].label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>Fc/Fc⁺ 溶剂介质</span>
                      <select
                        style={inputFieldStyle}
                        value={tab1State.fcSolvent}
                        onChange={(e) => updateTab1("fcSolvent", e.target.value as FcSolvent)}
                      >
                        {FC_SOLVENT_OPTIONS.map((sol) => (
                          <option key={sol} value={sol}>
                            {sol}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>Pt/H₂ 零电流交叉电位 (V vs 参比)</span>
                      <input
                        type="number"
                        step="0.002"
                        style={inputFieldStyle}
                        value={tab1State.calibZeroV}
                        onChange={(e) => updateTab1("calibZeroV", e.target.value)}
                      />
                    </label>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    <span>Pourbaix 电极/集流体腐蚀稳定相体系</span>
                    <select
                      style={inputFieldStyle}
                      value={tab1State.pourbaixSystem}
                      onChange={(e) => updateTab1("pourbaixSystem", e.target.value as PourbaixSystemId)}
                    >
                      {(Object.keys(POURBAIX_CATALYST_SYSTEMS) as PourbaixSystemId[]).map((sysId) => (
                        <option key={sysId} value={sysId}>
                          {POURBAIX_CATALYST_SYSTEMS[sysId].label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                {/* Butler-Volmer + RDE/RRDE Box */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    B. 非线性 Butler-Volmer 极化 &amp; RDE Koutecky-Levich / RRDE
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>BV 拟合模式</span>
                      <select
                        style={inputFieldStyle}
                        value={tab1State.bvMode}
                        onChange={(e) => updateTab1("bvMode", e.target.value as ButlerVolmerFitMode)}
                      >
                        <option value="unconstrained">独立拟合 (j₀, αₐ, αc)</option>
                        <option value="constrained-sum">约束 αₐ + αc = n</option>
                        <option value="symmetric">对称 αₐ = αc</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>O₂ 饱和电解液 &amp; 载量 (mg/cm²)</span>
                      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.8fr", gap: 4 }}>
                        <select
                          style={inputFieldStyle}
                          value={tab1State.klElectrolyte}
                          onChange={(e) =>
                            updateTab1("klElectrolyte", e.target.value as O2ElectrolytePresetId)
                          }
                        >
                          <option value="0.1M_KOH">0.1 M KOH</option>
                          <option value="0.1M_HClO4">0.1 M HClO₄</option>
                        </select>
                        <input
                          type="number"
                          step="0.02"
                          style={inputFieldStyle}
                          value={tab1State.klLoadingMgCm2}
                          onChange={(e) => updateTab1("klLoadingMgCm2", e.target.value)}
                        />
                      </div>
                    </label>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>BV 极化点 (η_V, j_mA/cm²)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab1State.bvRowsText}
                        onChange={(e) => updateTab1("bvRowsText", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>RDE 多转速点 (rpm, j_mA/cm²)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab1State.klRowsText}
                        onChange={(e) => updateTab1("klRowsText", e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>RRDE 盘电流 I_D (mA)</span>
                      <input
                        type="number"
                        step="0.05"
                        style={inputFieldStyle}
                        value={tab1State.rrdeDiskMa}
                        onChange={(e) => updateTab1("rrdeDiskMa", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>环电流 I_R (mA)</span>
                      <input
                        type="number"
                        step="0.002"
                        style={inputFieldStyle}
                        value={tab1State.rrdeRingMa}
                        onChange={(e) => updateTab1("rrdeRingMa", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>收集效率 N</span>
                      <input
                        type="number"
                        step="0.01"
                        style={inputFieldStyle}
                        value={tab1State.rrdeCollectionN}
                        onChange={(e) => updateTab1("rrdeCollectionN", e.target.value)}
                      />
                    </label>
                  </div>
                </div>

                {/* CV Randles-Sevcik / Dunn / Laviron Box */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    C. 循环伏安 Randles-Sevcik 扩散 D · Dunn b 值 · Laviron kₛ
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>电子数 n</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab1State.cvElectrons}
                        onChange={(e) => updateTab1("cvElectrons", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>面积 A (cm²)</span>
                      <input
                        type="number"
                        step="0.01"
                        style={inputFieldStyle}
                        value={tab1State.cvAreaCm2}
                        onChange={(e) => updateTab1("cvAreaCm2", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>体相浓度 C* (M)</span>
                      <input
                        type="number"
                        step="0.001"
                        style={inputFieldStyle}
                        value={tab1State.cvConcMolar}
                        onChange={(e) => updateTab1("cvConcMolar", e.target.value)}
                      />
                    </label>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    <span>多扫速 CV 峰表 (v_V/s, i_pa_mA, E_pa_V, E_pc_V)</span>
                    <textarea
                      rows={5}
                      style={textareaStyle}
                      value={tab1State.cvRowsText}
                      onChange={(e) => updateTab1("cvRowsText", e.target.value)}
                    />
                  </label>
                </div>
              </div>

              {/* Tab 1 Results & KPI Summary */}
              {tab1Eval && !tab1Eval.ok && <div style={errorBoxStyle}>计算异常：{tab1Eval.error}</div>}
              {tab1Eval && tab1Eval.ok && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiCard
                      label={`换算电位 (vs ${tab1Eval.data.refConversion.to})`}
                      value={`${tab1Eval.data.refConversion.convertedPotentialV.toFixed(4)} V`}
                      meta={`vs SHE: ${tab1Eval.data.refConversion.potentialVsSheV.toFixed(3)} V | E_vac: ${tab1Eval.data.refConversion.vacuumEnergyEv.toFixed(2)} eV`}
                    />
                    <KpiCard
                      label="参比 Pt/H₂ 校准漂移"
                      value={`${tab1Eval.data.rheCalibration.driftFromNominalMv.toFixed(1)} mV`}
                      meta={`状态: ${tab1Eval.data.rheCalibration.healthStatus} | ΔE→RHE: +${tab1Eval.data.rheCalibration.directShiftToRheV.toFixed(3)} V`}
                    />
                    <KpiCard
                      label="Pourbaix 优势相 & 水窗口"
                      value={tab1Eval.data.pourbaixCell.predominantSpecies}
                      meta={`${tab1Eval.data.pourbaixCell.corrosionDomain} · ${tab1Eval.data.waterRegion} (窗口 ${tab1Eval.data.waterPoint.thermodynamicWindowV.toFixed(3)} V)`}
                    />
                    <KpiCard
                      label="Butler-Volmer j₀ & R_p"
                      value={`${tab1Eval.data.butlerVolmer.j0.toFixed(3)} mA/cm²`}
                      meta={`αₐ=${tab1Eval.data.butlerVolmer.alphaA.toFixed(2)}, αc=${tab1Eval.data.butlerVolmer.alphaC.toFixed(2)} | R_p=${tab1Eval.data.butlerVolmer.micropolarization.rpTheoreticalGeneralOhmCm2.toFixed(1)} Ω·cm²`}
                    />
                    <KpiCard
                      label="Koutecky-Levich & RRDE n"
                      value={`n_KL = ${tab1Eval.data.kouteckyLevich.electronTransferNumber.toFixed(2)}`}
                      meta={`|j_k| = ${tab1Eval.data.kouteckyLevich.kineticCurrentDensityMaPerCm2?.toFixed(2) ?? "∞"} mA/cm² | RRDE H₂O₂ = ${tab1Eval.data.rrdePoint.peroxideYieldPercent.toFixed(1)}%`}
                    />
                    <KpiCard
                      label="CV 扩散 D · Dunn b · Laviron kₛ"
                      value={`${tab1Eval.data.randlesSevcik.diffusivityCm2PerS.toExponential(2)} cm²/s`}
                      meta={`b = ${tab1Eval.data.dunnResult.bValue.toFixed(2)} (${tab1Eval.data.dunnResult.storageRegime}) | kₛ = ${tab1Eval.data.lavironResult.ksPerS.toFixed(2)} s⁻¹`}
                    />
                  </div>

                  <div
                    style={{
                      padding: "8px 11px",
                      borderRadius: 9,
                      background: "rgba(37, 99, 235, 0.05)",
                      border: "1px solid rgba(37, 99, 235, 0.14)",
                      fontSize: 11.5,
                      color: "#1e293b",
                    }}
                  >
                    <div>
                      <strong>热力学换算公式链：</strong>
                      {tab1Eval.data.refConversion.formulaSummary}
                    </div>
                    <div style={{ marginTop: 3, color: "#475569" }}>
                      Pourbaix 2D 相图已解析 {tab1Eval.data.pourbaixDiagram.activeBoundaries.length} 条平衡相界线与{" "}
                      {tab1Eval.data.pourbaixDiagram.triplePoints.length} 个三相共存点；水稳定区物种：
                      {tab1Eval.data.pourbaixDiagram.waterStableSpecies.join(", ")}。
                    </div>
                  </div>

                  {(tab1Eval.data.refConversion.warnings.length > 0 ||
                    tab1Eval.data.butlerVolmer.warnings.length > 0) && (
                    <div style={warningBoxStyle}>
                      {[
                        ...tab1Eval.data.refConversion.warnings,
                        ...tab1Eval.data.butlerVolmer.warnings,
                      ].map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 2: CHE Step Free Energy & Sabatier Volcano SVG           */}
          {/* ================================================================ */}
          {activeTab === "che-volcano" && (
            <div data-testid="panel-che-volcano" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>一键 DFT 催化火山预设：</span>
                {CHE_VOLCANO_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-che-${preset.id}`}
                    onClick={() => setTab2State(preset)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        tab2State.id === preset.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37, 99, 235, 0.22)",
                      background: tab2State.id === preset.id ? "rgba(37, 99, 235, 0.11)" : "#ffffff",
                      color: "#1e3a8a",
                      fontSize: 11.5,
                      fontWeight: tab2State.id === preset.id ? 640 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 12,
                }}
              >
                {/* CHE Reaction & Adsorbate Free Energies */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    A. 多步电催化反应路径与吸附中间体自由能 (eV)
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>催化反应类型</span>
                      <select
                        style={inputFieldStyle}
                        value={tab2State.reaction}
                        onChange={(e) => updateTab2("reaction", e.target.value as CheReactionKind)}
                      >
                        <option value="OER">4e⁻ OER 析氧反应</option>
                        <option value="HER">2e⁻ HER 析氢反应</option>
                        <option value="ORR">4e⁻ ORR 氧还原反应</option>
                        <option value="CO2RR">2e⁻ CO₂RR 还原</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>候选活性位点名称</span>
                      <input
                        type="text"
                        style={inputFieldStyle}
                        value={tab2State.catalystName}
                        onChange={(e) => updateTab2("catalystName", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>外加电位 U (V) &amp; 标尺</span>
                      <div style={{ display: "grid", gridTemplateColumns: "1.1fr 0.9fr", gap: 4 }}>
                        <input
                          type="number"
                          step="0.05"
                          style={inputFieldStyle}
                          value={tab2State.potentialV}
                          onChange={(e) => updateTab2("potentialV", e.target.value)}
                        />
                        <select
                          style={inputFieldStyle}
                          value={tab2State.potentialScale}
                          onChange={(e) =>
                            updateTab2("potentialScale", e.target.value as ChePotentialScale)
                          }
                        >
                          <option value="RHE">vs RHE</option>
                          <option value="SHE">vs SHE</option>
                        </select>
                      </div>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>电解液 pH &amp; 火山纵轴</span>
                      <div style={{ display: "grid", gridTemplateColumns: "0.7fr 1.3fr", gap: 4 }}>
                        <input
                          type="number"
                          step="0.5"
                          style={inputFieldStyle}
                          value={tab2State.pH}
                          onChange={(e) => updateTab2("pH", e.target.value)}
                        />
                        <select
                          style={inputFieldStyle}
                          value={tab2State.yAxisMetric}
                          onChange={(e) =>
                            updateTab2("yAxisMetric", e.target.value as VolcanoYAxisMetric)
                          }
                        >
                          <option value="neg_overpotential">−η_THEO (V)</option>
                          <option value="limiting_potential">U_L (V vs RHE)</option>
                        </select>
                      </div>
                    </label>
                  </div>

                  {tab2State.reaction === "HER" && (
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      <span>氢吸附自由能 ΔG_H* (eV)</span>
                      <input
                        type="number"
                        step="0.02"
                        style={inputFieldStyle}
                        value={tab2State.deltaGH}
                        onChange={(e) => updateTab2("deltaGH", e.target.value)}
                      />
                    </label>
                  )}

                  {(tab2State.reaction === "OER" || tab2State.reaction === "ORR") && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5 }}>
                        <input
                          type="checkbox"
                          checked={tab2State.useScaling}
                          onChange={(e) => updateTab2("useScaling", e.target.checked)}
                        />
                        <span>自动采用 Man–Nørskov 线性标度关系 (ΔG_OOH* = ΔG_OH* + 3.20 eV)</span>
                      </label>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                        <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                          <span>ΔG_OH* (eV)</span>
                          <input
                            type="number"
                            step="0.02"
                            style={inputFieldStyle}
                            value={tab2State.deltaGOh}
                            onChange={(e) => updateTab2("deltaGOh", e.target.value)}
                          />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                          <span>ΔG_O* (eV)</span>
                          <input
                            type="number"
                            step="0.02"
                            disabled={tab2State.useScaling}
                            style={inputFieldStyle}
                            value={tab2State.deltaGO}
                            onChange={(e) => updateTab2("deltaGO", e.target.value)}
                          />
                        </label>
                        <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                          <span>ΔG_OOH* (eV)</span>
                          <input
                            type="number"
                            step="0.02"
                            disabled={tab2State.useScaling}
                            style={inputFieldStyle}
                            value={tab2State.deltaGOoh}
                            onChange={(e) => updateTab2("deltaGOoh", e.target.value)}
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {tab2State.reaction === "CO2RR" && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                      <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                        <span>2e⁻ 产物</span>
                        <select
                          style={inputFieldStyle}
                          value={tab2State.co2rrProduct}
                          onChange={(e) =>
                            updateTab2("co2rrProduct", e.target.value as Co2rrTwoElectronProduct)
                          }
                        >
                          <option value="CO">CO(g)</option>
                          <option value="HCOOH">HCOOH</option>
                        </select>
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                        <span>ΔG_CO* (eV)</span>
                        <input
                          type="number"
                          step="0.02"
                          style={inputFieldStyle}
                          value={tab2State.deltaGCo}
                          onChange={(e) => updateTab2("deltaGCo", e.target.value)}
                        />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                        <span>ΔG_COOH* / HCOO*</span>
                        <input
                          type="number"
                          step="0.02"
                          style={inputFieldStyle}
                          value={tab2State.deltaGCooh}
                          onChange={(e) => updateTab2("deltaGCooh", e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* Single Elementary CHE Step Audit */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    B. 单步 DFT → CHE 自由能项审计 (ΔG = ΔE_DFT + ΔZPE − TΔS − ν·eU_RHE)
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>电子能量差 ΔE_DFT (eV)</span>
                      <input
                        type="number"
                        step="0.02"
                        style={inputFieldStyle}
                        value={tab2State.stepEDft}
                        onChange={(e) => updateTab2("stepEDft", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>零点振动能差 ΔZPE (eV)</span>
                      <input
                        type="number"
                        step="0.01"
                        style={inputFieldStyle}
                        value={tab2State.stepZpe}
                        onChange={(e) => updateTab2("stepZpe", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>熵变项 T·ΔS (eV)</span>
                      <input
                        type="number"
                        step="0.01"
                        style={inputFieldStyle}
                        value={tab2State.stepTS}
                        onChange={(e) => updateTab2("stepTS", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>释放 (H⁺+e⁻) 计量数 ν (+1/-1/0)</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab2State.stepNu}
                        onChange={(e) => updateTab2("stepNu", e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {tab2Eval && !tab2Eval.ok && <div style={errorBoxStyle}>CHE 计算异常：{tab2Eval.error}</div>}
              {tab2Eval && tab2Eval.ok && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiCard
                      label="电位决定步 (PDS)"
                      value={tab2Eval.data.pathway.pds.equation}
                      meta={`ΔG(U_eq) = +${tab2Eval.data.pathway.pds.deltaGAtEquilibriumEv.toFixed(3)} eV`}
                    />
                    <KpiCard
                      label="极限电位 U_L (vs RHE)"
                      value={`${tab2Eval.data.pathway.limitingPotentialVvsRhe.toFixed(3)} V`}
                      meta={`理论过电位 η_THEO = ${tab2Eval.data.pathway.theoreticalOverpotentialMv.toFixed(0)} mV`}
                    />
                    <KpiCard
                      label="Sabatier 火山顶点"
                      value={`${tab2Eval.data.volcano.apex.descriptorEv.toFixed(3)} eV`}
                      meta={`标度墙 η_min = ${tab2Eval.data.volcano.apex.scalingWallOverpotentialV.toFixed(3)} V`}
                    />
                    <KpiCard
                      label="单步 DFT→CHE 自由能"
                      value={`${tab2Eval.data.stepEnergy.deltaGEv.toFixed(3)} eV`}
                      meta={`ΔG° = ${tab2Eval.data.stepEnergy.deltaGZeroEv.toFixed(3)} eV | Shift = ${tab2Eval.data.stepEnergy.totalCheShiftEv.toFixed(3)} eV`}
                    />
                  </div>

                  {/* Elementary Step Table + Sabatier Volcano SVG Preview */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
                      gap: 12,
                      alignItems: "start",
                    }}
                  >
                    <div style={cardSubBoxStyle}>
                      <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
                        CHE 基元步骤自由能阶梯明细 ({tab2Eval.data.pathway.allStepsDownhillAtAppliedPotential ? "当前电位全步骤自发下行 ✓" : "仍存在吸能能垒 ⚠"})
                      </strong>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left", color: "#475569" }}>
                            <th style={{ padding: "4px 6px" }}>Step</th>
                            <th style={{ padding: "4px 6px" }}>基元反应</th>
                            <th style={{ padding: "4px 6px" }}>ΔG° (0V)</th>
                            <th style={{ padding: "4px 6px" }}>ΔG(U_app)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tab2Eval.data.pathway.steps.map((st) => (
                            <tr
                              key={st.id}
                              style={{
                                borderBottom: "1px solid #f1f5f9",
                                background: st.isPotentialDetermining ? "rgba(37, 99, 235, 0.08)" : undefined,
                                fontWeight: st.isPotentialDetermining ? 640 : 400,
                              }}
                            >
                              <td style={{ padding: "4px 6px" }}>
                                #{st.stepIndex} {st.isPotentialDetermining ? "★PDS" : ""}
                              </td>
                              <td style={{ padding: "4px 6px" }}>{st.equation}</td>
                              <td style={{ padding: "4px 6px" }}>{st.deltaGZeroEv.toFixed(3)} eV</td>
                              <td style={{ padding: "4px 6px" }}>{st.deltaGAtAppliedEv.toFixed(3)} eV</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div style={cardSubBoxStyle}>
                      <img
                        data-testid="che-sabatier-volcano-img"
                        alt={`${tab2Eval.data.volcano.reaction} CHE Sabatier 催化活性火山图`}
                        src={buildSvgDataUri(tab2Eval.data.volcanoSvg)}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 3: Mott-Schottky Band Diagram SVG & PEC IPCE / STH%      */}
          {/* ================================================================ */}
          {activeTab === "semiconductor-pec" && (
            <div data-testid="panel-semiconductor-pec" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>一键光电催化预设：</span>
                {SEMICONDUCTOR_PEC_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-pec-${preset.id}`}
                    onClick={() => setTab3State(preset)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        tab3State.id === preset.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37, 99, 235, 0.22)",
                      background: tab3State.id === preset.id ? "rgba(37, 99, 235, 0.11)" : "#ffffff",
                      color: "#1e3a8a",
                      fontSize: 11.5,
                      fontWeight: tab3State.id === preset.id ? 640 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Mott-Schottky Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    A. 半导体 Mott-Schottky 空间电荷电容与光学带隙
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1.2fr 0.8fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>半导体光电极名称</span>
                      <input
                        type="text"
                        style={inputFieldStyle}
                        value={tab3State.materialName}
                        onChange={(e) => updateTab3("materialName", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>氧化还原靶标</span>
                      <select
                        style={inputFieldStyle}
                        value={tab3State.redoxPreset}
                        onChange={(e) => updateTab3("redoxPreset", e.target.value as RedoxPresetName)}
                      >
                        <option value="water_splitting">Water Splitting (HER/OER)</option>
                        <option value="co2rr">CO₂RR 多产物能级</option>
                        <option value="ros_photocatalysis">ROS 自由基光催化</option>
                      </select>
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>介电常数 εr</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab3State.dielectricConstant}
                        onChange={(e) => updateTab3("dielectricConstant", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>带隙 Eg (eV)</span>
                      <input
                        type="number"
                        step="0.05"
                        style={inputFieldStyle}
                        value={tab3State.bandGapEv}
                        onChange={(e) => updateTab3("bandGapEv", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>测试 pH</span>
                      <input
                        type="number"
                        step="0.2"
                        style={inputFieldStyle}
                        value={tab3State.pH}
                        onChange={(e) => updateTab3("pH", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>参比电极</span>
                      <select
                        style={inputFieldStyle}
                        value={tab3State.referenceElectrode}
                        onChange={(e) =>
                          updateTab3("referenceElectrode", e.target.value as ReferenceElectrodeScale)
                        }
                      >
                        {MS_REF_OPTIONS.map((ref) => (
                          <option key={ref} value={ref}>
                            {ref}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    <span>Mott-Schottky 数据点 (E_V, C_µF/cm²)</span>
                    <textarea
                      rows={4}
                      style={textareaStyle}
                      value={tab3State.msRowsText}
                      onChange={(e) => updateTab3("msRowsText", e.target.value)}
                    />
                  </label>
                </div>

                {/* IPCE AM1.5G & STH% Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    B. IPCE(λ) AM1.5G 积分校验、ABPE 曲线与无偏压 STH% 资格审计
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>IPCE 谱 (λ_nm, IPCE_%, A_opt)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab3State.ipceRowsText}
                        onChange={(e) => updateTab3("ipceRowsText", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>J-V 偏压曲线 (V_app, J_mA/cm²)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab3State.abpeRowsText}
                        onChange={(e) => updateTab3("abpeRowsText", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>1-Sun 实测 J_ph</span>
                      <input
                        type="number"
                        step="0.1"
                        style={inputFieldStyle}
                        value={tab3State.measuredSolarJMaCm2}
                        onChange={(e) => updateTab3("measuredSolarJMaCm2", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>产 H₂ (μmol/h)</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab3State.sthH2UmolPerH}
                        onChange={(e) => updateTab3("sthH2UmolPerH", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>产 O₂ (μmol/h)</span>
                      <input
                        type="number"
                        step="0.5"
                        style={inputFieldStyle}
                        value={tab3State.sthO2UmolPerH}
                        onChange={(e) => updateTab3("sthO2UmolPerH", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>外加偏压 V_app</span>
                      <input
                        type="number"
                        step="0.05"
                        style={inputFieldStyle}
                        value={tab3State.sthAppliedBiasV}
                        onChange={(e) => updateTab3("sthAppliedBiasV", e.target.value)}
                      />
                    </label>
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5 }}>
                    <input
                      type="checkbox"
                      checked={tab3State.sthSacrificial}
                      onChange={(e) => updateTab3("sthSacrificial", e.target.checked)}
                    />
                    <span>体系含牺牲空穴/电子捕获剂 (如 Na₂SO₃ / TEOA / MeOH)</span>
                  </label>
                </div>
              </div>

              {tab3Eval && !tab3Eval.ok && <div style={errorBoxStyle}>光电催化计算异常：{tab3Eval.error}</div>}
              {tab3Eval && tab3Eval.ok && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiCard
                      label={`导电类型 & 平带 E_fb`}
                      value={`${tab3Eval.data.mottSchottky.primaryBranch.flatBandPotentialVvsRHE.toFixed(3)} V RHE`}
                      meta={`${tab3Eval.data.mottSchottky.conductivityType} | N = ${tab3Eval.data.mottSchottky.primaryBranch.carrierDensityCm3.toExponential(2)} cm⁻³`}
                    />
                    <KpiCard
                      label="导带 / 价带边 (vs RHE)"
                      value={
                        tab3Eval.data.mottSchottky.bandEdges
                          ? `${tab3Eval.data.mottSchottky.bandEdges.conductionBandVvsRHE.toFixed(2)} / ${tab3Eval.data.mottSchottky.bandEdges.valenceBandVvsRHE.toFixed(2)} V`
                          : "—"
                      }
                      meta={`全解水跨立: ${tab3Eval.data.mottSchottky.straddlesOverallWaterSplitting ? "满足 ✓" : "需偏压辅助"}`}
                    />
                    <KpiCard
                      label="AM1.5G 积分光电流 J_sc"
                      value={`${tab3Eval.data.ipceAm15g.integratedPhotocurrentMaPerCm2.toFixed(2)} mA/cm²`}
                      meta={`理论上限 ${tab3Eval.data.theoreticalLimit.maxPhotocurrentDensityMaPerCm2.toFixed(2)} mA/cm² | 失配: ${tab3Eval.data.ipceAm15g.mismatchCheck?.status ?? "N/A"}`}
                    />
                    <KpiCard
                      label="峰值 ABPE & 最优偏压"
                      value={`${tab3Eval.data.abpeCurve.maxAbpePercent.toFixed(2)} %`}
                      meta={`V_opt = ${tab3Eval.data.abpeCurve.optimalAppliedBiasV.toFixed(2)} V (${tab3Eval.data.abpeCurve.optimalPhotocurrentMaPerCm2.toFixed(2)} mA/cm²)`}
                    />
                    <KpiCard
                      label="太阳能制氢效率 STH%"
                      value={`${tab3Eval.data.sthAudit.sthPercent.toFixed(2)} %`}
                      meta={`${tab3Eval.data.sthAudit.isTrueUnbiasedSth ? "✓ IUPAC 认证无偏压 STH" : "⚠ 非真无偏压 STH"} | H₂:O₂ = ${tab3Eval.data.sthAudit.h2ToO2MolarRatio?.toFixed(2) ?? "—"}`}
                    />
                  </div>

                  {tab3Eval.data.ipceAm15g.mismatchCheck && (
                    <div
                      style={
                        tab3Eval.data.ipceAm15g.mismatchCheck.withinTolerance
                          ? {
                              ...warningBoxStyle,
                              borderColor: "rgba(5, 150, 105, 0.3)",
                              background: "rgba(209, 250, 229, 0.55)",
                              color: "#065f46",
                            }
                          : warningBoxStyle
                      }
                    >
                      {tab3Eval.data.ipceAm15g.mismatchCheck.diagnosticNote}
                    </div>
                  )}

                  {tab3Eval.data.sthAudit.validityWarnings.length > 0 && (
                    <div style={warningBoxStyle}>
                      {tab3Eval.data.sthAudit.validityWarnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
                      gap: 12,
                    }}
                  >
                    <div style={cardSubBoxStyle}>
                      <img
                        data-testid="mott-schottky-band-svg-img"
                        alt={`${tab3State.materialName} Mott-Schottky 与半导体能带对齐矢量图`}
                        src={buildSvgDataUri(tab3Eval.data.mottSchottky.svg)}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>
                    <div style={cardSubBoxStyle}>
                      <img
                        data-testid="pec-ipce-am15g-svg-img"
                        alt="PEC IPCE/APCE 与 AM1.5G 累积光电流积分矢量图"
                        src={buildSvgDataUri(tab3Eval.data.ipceAm15g.svg)}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 4: CO2RR FE Closure & Electrolyzer Voltage Breakdown     */}
          {/* ================================================================ */}
          {activeTab === "co2rr-electrolyzer" && (
            <div data-testid="panel-co2rr-electrolyzer" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>一键电解合成与制氢预设：</span>
                {CO2RR_ELECTROLYZER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-co2rr-${preset.id}`}
                    onClick={() => setTab4State(preset)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        tab4State.id === preset.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37, 99, 235, 0.22)",
                      background: tab4State.id === preset.id ? "rgba(37, 99, 235, 0.11)" : "#ffffff",
                      color: "#1e3a8a",
                      fontSize: 11.5,
                      fontWeight: tab4State.id === preset.id ? 640 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                  gap: 12,
                }}
              >
                {/* CO2RR Gas + Liquid Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    A. CO₂RR 在线 GC 气相 + NMR/HPLC 液相多产物法拉第闭合审计
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>总电流 (mA)</span>
                      <input
                        type="number"
                        step="5"
                        style={inputFieldStyle}
                        value={tab4State.totalCurrentMa}
                        onChange={(e) => updateTab4("totalCurrentMa", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>面积 (cm²)</span>
                      <input
                        type="number"
                        step="0.1"
                        style={inputFieldStyle}
                        value={tab4State.electrodeAreaCm2}
                        onChange={(e) => updateTab4("electrodeAreaCm2", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>电解时长 (s)</span>
                      <input
                        type="number"
                        step="60"
                        style={inputFieldStyle}
                        value={tab4State.durationS}
                        onChange={(e) => updateTab4("durationS", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>尾气流速 (sccm)</span>
                      <input
                        type="number"
                        step="0.5"
                        style={inputFieldStyle}
                        value={tab4State.outletSccm}
                        onChange={(e) => updateTab4("outletSccm", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>阴极电位 (V RHE)</span>
                      <input
                        type="number"
                        step="0.02"
                        style={inputFieldStyle}
                        value={tab4State.cathodePotVRhe}
                        onChange={(e) => updateTab4("cathodePotVRhe", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>全槽电压 (V)</span>
                      <input
                        type="number"
                        step="0.05"
                        style={inputFieldStyle}
                        value={tab4State.fullCellV}
                        onChange={(e) => updateTab4("fullCellV", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>阴极液 (mL)</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab4State.catholyteVolMl}
                        onChange={(e) => updateTab4("catholyteVolMl", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>阳极液 (mL)</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab4State.anolyteVolMl}
                        onChange={(e) => updateTab4("anolyteVolMl", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>气相 GC 产物 (名称, ppm)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab4State.gasRowsText}
                        onChange={(e) => updateTab4("gasRowsText", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5 }}>
                      <span>液相产物 (名称, 阴极_mM, 阳极穿透_mM)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab4State.liquidRowsText}
                        onChange={(e) => updateTab4("liquidRowsText", e.target.value)}
                      />
                    </label>
                  </div>
                </div>

                {/* Electrolyzer Voltage Loss Breakdown Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    B. 水电解槽 (PEMWE / AEMWE) 槽压损失分解与单位制氢电耗 (kWh/kg H₂)
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>电流密度 (A/cm²)</span>
                      <input
                        type="number"
                        step="0.1"
                        style={inputFieldStyle}
                        value={tab4State.elCurrentACm2}
                        onChange={(e) => updateTab4("elCurrentACm2", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>槽温 (°C)</span>
                      <input
                        type="number"
                        step="5"
                        style={inputFieldStyle}
                        value={tab4State.elTempC}
                        onChange={(e) => updateTab4("elTempC", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>压力 (bar)</span>
                      <input
                        type="number"
                        step="1"
                        style={inputFieldStyle}
                        value={tab4State.elPressureBar}
                        onChange={(e) => updateTab4("elPressureBar", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>膜厚 (μm)</span>
                      <input
                        type="number"
                        step="5"
                        style={inputFieldStyle}
                        value={tab4State.elMemThicknessUm}
                        onChange={(e) => updateTab4("elMemThicknessUm", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>膜电导 (mS/cm)</span>
                      <input
                        type="number"
                        step="5"
                        style={inputFieldStyle}
                        value={tab4State.elMemCondMsCm}
                        onChange={(e) => updateTab4("elMemCondMsCm", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>阳极 Tafel (mV/dec)</span>
                      <input
                        type="number"
                        step="2"
                        style={inputFieldStyle}
                        value={tab4State.elAnodeTafelMv}
                        onChange={(e) => updateTab4("elAnodeTafelMv", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>阴极 Tafel (mV/dec)</span>
                      <input
                        type="number"
                        step="2"
                        style={inputFieldStyle}
                        value={tab4State.elCathodeTafelMv}
                        onChange={(e) => updateTab4("elCathodeTafelMv", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>传质极化 η_mt (V)</span>
                      <input
                        type="number"
                        step="0.005"
                        style={inputFieldStyle}
                        value={tab4State.elMassTransV}
                        onChange={(e) => updateTab4("elMassTransV", e.target.value)}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {tab4Eval && !tab4Eval.ok && <div style={errorBoxStyle}>电解计算异常：{tab4Eval.error}</div>}
              {tab4Eval && tab4Eval.ok && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiCard
                      label="CO₂RR 总法拉第效率闭合"
                      value={`${tab4Eval.data.co2rrClosure.faradaicClosure.totalFaradaicEfficiencyPercent.toFixed(1)} %`}
                      meta={`状态: ${tab4Eval.data.co2rrClosure.faradaicClosure.status} | 气相 ${tab4Eval.data.co2rrClosure.faradaicClosure.gasFaradaicEfficiencyPercent.toFixed(1)}% + 液相 ${tab4Eval.data.co2rrClosure.faradaicClosure.liquidFaradaicEfficiencyPercent.toFixed(1)}%`}
                    />
                    <KpiCard
                      label="C₂⁺ 选择性 & 全槽能效"
                      value={`${tab4Eval.data.co2rrClosure.faradaicClosure.c2PlusFaradaicEfficiencyPercent.toFixed(1)} %`}
                      meta={`C₂⁺/C₁ = ${tab4Eval.data.co2rrClosure.faradaicClosure.c2PlusToC1FaradaicRatio?.toFixed(2) ?? "—"} | 全槽 EE = ${tab4Eval.data.co2rrClosure.energyEfficiency.fullCellTotalEePercent?.toFixed(1) ?? "—"}%`}
                    />
                    <KpiCard
                      label="单程碳转化率 SPCE%"
                      value={`${tab4Eval.data.co2rrClosure.massBalance.singlePassCarbonConversionPercent?.toFixed(2) ?? "—"} %`}
                      meta={`碳平衡闭合: ${tab4Eval.data.co2rrClosure.massBalance.carbonMassBalanceClosurePercent?.toFixed(1) ?? "—"}%`}
                    />
                    <KpiCard
                      label="水电解工作槽压 V_cell"
                      value={`${tab4Eval.data.electrolyzer.cellVoltageV.toFixed(3)} V`}
                      meta={`E_rev=${tab4Eval.data.electrolyzer.reversiblePotentialV.toFixed(3)}V + η_kin=${tab4Eval.data.electrolyzer.totalKineticOverpotentialV.toFixed(3)}V + η_ohm=${tab4Eval.data.electrolyzer.ohmicOverpotentialV.toFixed(3)}V`}
                    />
                    <KpiCard
                      label="单位制氢电耗"
                      value={`${tab4Eval.data.electrolyzer.specificEnergyKwhPerKg.toFixed(2)} kWh/kg H₂`}
                      meta={`${tab4Eval.data.electrolyzer.specificEnergyKwhPerNm3Gas?.toFixed(2) ?? "—"} kWh/Nm³ | HHV 电压效率 ${tab4Eval.data.electrolyzer.hhvVoltageEfficiencyPercent.toFixed(1)}%`}
                    />
                  </div>

                  {tab4Eval.data.co2rrClosure.faradaicClosure.warnings.length > 0 && (
                    <div style={warningBoxStyle}>
                      {tab4Eval.data.co2rrClosure.faradaicClosure.warnings.map((w, idx) => (
                        <div key={idx}>• {w}</div>
                      ))}
                    </div>
                  )}

                  {/* CO2RR Product Breakdown Table */}
                  <div style={cardSubBoxStyle}>
                    <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
                      CO₂RR 气液产物分电流密度与比能耗明细
                    </strong>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                      <thead>
                        <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left", color: "#475569" }}>
                          <th style={{ padding: "4px 6px" }}>产物</th>
                          <th style={{ padding: "4px 6px" }}>相态 / 类别</th>
                          <th style={{ padding: "4px 6px" }}>FE (%)</th>
                          <th style={{ padding: "4px 6px" }}>j_i (mA/cm²)</th>
                          <th style={{ padding: "4px 6px" }}>产率 (μmol·cm⁻²·h⁻¹)</th>
                          <th style={{ padding: "4px 6px" }}>比电耗 (kWh/kg)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tab4Eval.data.co2rrClosure.products.map((p) => (
                          <tr key={`${p.phase}-${p.productId}`} style={{ borderBottom: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "4px 6px", fontWeight: 600 }}>{p.formula}</td>
                            <td style={{ padding: "4px 6px" }}>
                              {p.phase} · {p.category}
                            </td>
                            <td style={{ padding: "4px 6px" }}>{p.faradaicEfficiencyPercent.toFixed(2)}%</td>
                            <td style={{ padding: "4px 6px" }}>{p.partialCurrentDensityMaPerCm2.toFixed(2)}</td>
                            <td style={{ padding: "4px 6px" }}>{p.arealProductionRateUmolPerCm2PerH.toFixed(1)}</td>
                            <td style={{ padding: "4px 6px" }}>
                              {p.specificEnergyKwhPerKg !== undefined
                                ? p.specificEnergyKwhPerKg.toFixed(1)
                                : "—"}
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

          {/* ================================================================ */}
          {/* SUB-TAB 5: Battery GCD dQ/dV, GITT, EIS Brug & Ragone SVG        */}
          {/* ================================================================ */}
          {activeTab === "battery-storage" && (
            <div data-testid="panel-battery-storage" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "#475569" }}>一键电池与超级电容器预设：</span>
                {BATTERY_STORAGE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-bat-${preset.id}`}
                    onClick={() => setTab5State(preset)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border:
                        tab5State.id === preset.id
                          ? "1px solid #2563eb"
                          : "1px solid rgba(37, 99, 235, 0.22)",
                      background: tab5State.id === preset.id ? "rgba(37, 99, 235, 0.11)" : "#ffffff",
                      color: "#1e3a8a",
                      fontSize: 11.5,
                      fontWeight: tab5State.id === preset.id ? 640 : 500,
                      cursor: "pointer",
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 12,
                }}
              >
                {/* Battery GCD dQ/dV Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    A. 电池恒流充放电 GCD 与微分容量 dQ/dV 相变峰提取
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>活性质量 (mg)</span>
                      <input
                        type="number"
                        step="0.5"
                        style={inputFieldStyle}
                        value={tab5State.activeMassMg}
                        onChange={(e) => updateTab5("activeMassMg", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>理论比容量 (mAh/g)</span>
                      <input
                        type="number"
                        step="5"
                        style={inputFieldStyle}
                        value={tab5State.theoCapMahG}
                        onChange={(e) => updateTab5("theoCapMahG", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>dQ/dV 步长 (V)</span>
                      <input
                        type="number"
                        step="0.005"
                        style={inputFieldStyle}
                        value={tab5State.binWidthV}
                        onChange={(e) => updateTab5("binWidthV", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>充电曲线 (q_mAh/g, V)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab5State.chargeRowsText}
                        onChange={(e) => updateTab5("chargeRowsText", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>放电曲线 (q_mAh/g, V)</span>
                      <textarea
                        rows={4}
                        style={textareaStyle}
                        value={tab5State.dischargeRowsText}
                        onChange={(e) => updateTab5("dischargeRowsText", e.target.value)}
                      />
                    </label>
                  </div>
                </div>

                {/* GITT & EIS Brug Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    B. GITT 固相扩散 D_ion &amp; EIS CPE-Warburg Brug 有效电容
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>粒径半径 R_p (cm)</span>
                      <input
                        type="text"
                        style={inputFieldStyle}
                        value={tab5State.gittRadiusCm}
                        onChange={(e) => updateTab5("gittRadiusCm", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>CPE Q (S·sⁿ)</span>
                      <input
                        type="text"
                        style={inputFieldStyle}
                        value={tab5State.eisCpeQ}
                        onChange={(e) => updateTab5("eisCpeQ", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>CPE 指数 n (0..1]</span>
                      <input
                        type="number"
                        step="0.02"
                        style={inputFieldStyle}
                        value={tab5State.eisCpeN}
                        onChange={(e) => updateTab5("eisCpeN", e.target.value)}
                      />
                    </label>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                    <span>GITT 脉冲序列 (τ_s, I_mA, E_s0, E_0+, E_τ, E_s1)</span>
                    <textarea
                      rows={3}
                      style={textareaStyle}
                      value={tab5State.gittPulsesText}
                      onChange={(e) => updateTab5("gittPulsesText", e.target.value)}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                    <span>EIS Nyquist 阻抗谱 (f_Hz, Z&apos;_Ω, −Z&apos;&apos;_Ω)</span>
                    <textarea
                      rows={3}
                      style={textareaStyle}
                      value={tab5State.eisNyquistText}
                      onChange={(e) => updateTab5("eisNyquistText", e.target.value)}
                    />
                  </label>
                </div>

                {/* Supercapacitor Ragone Inputs */}
                <div style={cardSubBoxStyle}>
                  <strong style={{ fontSize: 13, color: "#0f172a" }}>
                    C. 超级电容器多倍率能量积分比电容、ESR 与双对数 Ragone 图
                  </strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>两极总质量 (mg)</span>
                      <input
                        type="number"
                        step="0.5"
                        style={inputFieldStyle}
                        value={tab5State.scMassMg}
                        onChange={(e) => updateTab5("scMassMg", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>上限电压 V_max</span>
                      <input
                        type="number"
                        step="0.1"
                        style={inputFieldStyle}
                        value={tab5State.scPeakV}
                        onChange={(e) => updateTab5("scPeakV", e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>Ragone 模式</span>
                      <select
                        style={inputFieldStyle}
                        value={tab5State.scMetricMode}
                        onChange={(e) =>
                          updateTab5("scMetricMode", e.target.value as "gravimetric" | "volumetric")
                        }
                      >
                        <option value="gravimetric">质量 (Wh/kg vs W/kg)</option>
                        <option value="volumetric">体积 (Wh/L vs W/L)</option>
                      </select>
                    </label>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                    <span>多倍率放电表 (I_A/g, Δt_s, ΔV_IR_V, 非线性曲率)</span>
                    <textarea
                      rows={4}
                      style={textareaStyle}
                      value={tab5State.scRatesText}
                      onChange={(e) => updateTab5("scRatesText", e.target.value)}
                    />
                  </label>
                </div>
              </div>

              {tab5Eval && !tab5Eval.ok && <div style={errorBoxStyle}>储能器件计算异常：{tab5Eval.error}</div>}
              {tab5Eval && tab5Eval.ok && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiCard
                      label="GCD 放电比容量 & CE%"
                      value={`${tab5Eval.data.gcdCycle.dischargeSpecificCapacityMahPerG.toFixed(1)} mAh/g`}
                      meta={`CE = ${tab5Eval.data.gcdCycle.coulombicEfficiencyPct.toFixed(2)}% | EE = ${tab5Eval.data.gcdCycle.energyEfficiencyPct.toFixed(1)}% (${tab5Eval.data.gcdCycle.dischargeSpecificEnergyWhPerKg.toFixed(0)} Wh/kg)`}
                    />
                    <KpiCard
                      label="dQ/dV 氧化还原平台对"
                      value={
                        tab5Eval.data.gcdCycle.redoxCouples[0]
                          ? `E₁/₂ = ${tab5Eval.data.gcdCycle.redoxCouples[0].formalPotentialV.toFixed(3)} V`
                          : `${tab5Eval.data.gcdCycle.charge.peaks.length}/${tab5Eval.data.gcdCycle.discharge.peaks.length} 峰`
                      }
                      meta={`平均电压迟滞 ΔV = ${(tab5Eval.data.gcdCycle.voltageHysteresisV * 1000).toFixed(1)} mV`}
                    />
                    <KpiCard
                      label="GITT 几何平均 D_ion"
                      value={`${(tab5Eval.data.gittTitration.geometricMeanDiffusivityCm2PerSec ?? tab5Eval.data.gittTitration.arithmeticMeanDiffusivityCm2PerSec).toExponential(2)} cm²/s`}
                      meta={`半无限判据 Fo≤0.3 通过: ${tab5Eval.data.gittTitration.validSemiInfiniteStepCount}/${tab5Eval.data.gittTitration.stepCount} 步`}
                    />
                    <KpiCard
                      label="EIS Brug 有效电容 C_eff"
                      value={`${tab5Eval.data.brugManual.cEffBrugMicrofarad.toFixed(1)} μF`}
                      meta={`直用 Q 误差: +${tab5Eval.data.brugManual.rawQApparentErrorPercent.toFixed(0)}% | CNLS R_ct=${tab5Eval.data.eisFit.rctOhm.toFixed(1)} Ω`}
                    />
                    <KpiCard
                      label="超电峰值能量 & 倍率保持"
                      value={`${tab5Eval.data.ragone.series[0]?.maxSpecificEnergyWhPerKg?.toFixed(2) ?? "—"} Wh/kg`}
                      meta={`P_max=${tab5Eval.data.ragone.series[0]?.maxSpecificPowerWPerKg?.toFixed(0) ?? "—"} W/kg | 保持率 ${tab5Eval.data.ragone.series[0]?.capacitanceRetentionPercent?.toFixed(1) ?? "—"}%`}
                    />
                  </div>

                  {tab5Eval.data.brugManual.hasSignificantCpeDispersion && (
                    <div style={warningBoxStyle}>
                      • CPE 弥散审计：当前指数 n = {tab5State.eisCpeN} &lt; 0.98（弥散压低角{" "}
                      {tab5Eval.data.brugManual.depressionAngleDeg.toFixed(1)}°），若误将原始 Q (S·sⁿ) 直接当作电容 F 报告将导致{" "}
                      {tab5Eval.data.brugManual.rawQApparentErrorPercent.toFixed(1)}% 量纲偏差，已按 Brug 界面公式完成严格校正。
                    </div>
                  )}

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
                      gap: 12,
                      alignItems: "start",
                    }}
                  >
                    <div style={cardSubBoxStyle}>
                      <strong style={{ fontSize: 12.5, color: "#0f172a" }}>
                        GITT 分步扩散系数与热力学增强因子 W + CNLS 复阻抗拟合摘要
                      </strong>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
                        <thead>
                          <tr style={{ borderBottom: "1px solid #cbd5e1", textAlign: "left", color: "#475569" }}>
                            <th style={{ padding: "4px 6px" }}>脉冲</th>
                            <th style={{ padding: "4px 6px" }}>E_mid (V)</th>
                            <th style={{ padding: "4px 6px" }}>D_ion (cm²/s)</th>
                            <th style={{ padding: "4px 6px" }}>Fo 数</th>
                            <th style={{ padding: "4px 6px" }}>Darken W</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tab5Eval.data.gittTitration.steps.map((st) => (
                            <tr key={st.stepIndex} style={{ borderBottom: "1px solid #f1f5f9" }}>
                              <td style={{ padding: "4px 6px" }}>#{st.stepIndex}</td>
                              <td style={{ padding: "4px 6px" }}>{st.steadyStateMidV?.toFixed(3) ?? "—"}</td>
                              <td style={{ padding: "4px 6px" }}>{st.diffusivityCm2PerSec.toExponential(2)}</td>
                              <td style={{ padding: "4px 6px" }}>{st.fourierNumber.toFixed(3)}</td>
                              <td style={{ padding: "4px 6px" }}>
                                {st.thermodynamicFactorW !== null ? st.thermodynamicFactorW.toFixed(1) : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <div style={{ fontSize: 11.5, color: "#334155", marginTop: 4 }}>
                        <strong>CNLS 等效电路拟合 (R² = {tab5Eval.data.eisFit.rSquaredComplex.toFixed(4)})：</strong>{" "}
                        Rₛ = {tab5Eval.data.eisFit.rsOhm.toFixed(2)} Ω, R_ct = {tab5Eval.data.eisFit.rctOhm.toFixed(2)} Ω,
                        σ_W = {tab5Eval.data.eisFit.sigmaWarburgOhmPerSqrtSec.toFixed(2)} Ω·s⁻¹/², ECSA ={" "}
                        {tab5Eval.data.brugManual.ecsaCm2.toFixed(2)} cm²。
                      </div>
                    </div>

                    <div style={cardSubBoxStyle}>
                      <img
                        data-testid="supercapacitor-ragone-svg-img"
                        alt="超级电容器双对数 Ragone 能量-功率密度与恒定放电等时线矢量图"
                        src={buildSvgDataUri(tab5Eval.data.ragone.svg)}
                        style={{ width: "100%", height: "auto", display: "block", borderRadius: 8 }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
