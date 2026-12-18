import React, { useMemo, useState } from "react";
import {
  computeChengPrusoffKi,
  computeChouTalalayCi,
  fitDoseResponse4Pl,
  medianEffectParamsFrom4Pl,
  renderDoseResponse4PlSvg,
  type ChouExclusivity,
  type DoseResponse4PlFitResult,
  type DoseResponsePoint,
  type InhibitionMechanism,
} from "../../shared/scientific-engines/bio-manuscript/doseResponse4PlSynergy";
import {
  convertRawItcInjectionsToIsotherm,
  fitItcWisemanIsotherm,
  renderWisemanIsothermSvg,
  simulateWisemanIsotherm,
  type ItcIsothermDataPoint,
  type ItcWisemanFitResult,
} from "../../shared/scientific-engines/bio-manuscript/itcWisemanBindingIsotherm";
import {
  analyzePeptideByFragmentIons,
  type CTerminalModification,
  type FragmentIonTableRow,
  type NTerminalModification,
  type PeptideAnalysisResult,
  type PkaScale,
} from "../../shared/scientific-engines/bio-manuscript/peptideByFragmentIon";
import {
  auditPrimerPair,
  calculatePcrMasterMix,
  type ConcentrationMode,
  type MgChelationMode,
  type PcrCustomAdditiveInput,
  type PcrMasterMixTable,
  type PrimerPairAuditResult,
  type SaltCorrectionMethod,
} from "../../shared/scientific-engines/bio-manuscript/oligoNearestNeighborPcr";
import {
  analyzeMsNeutralLossAdductNetwork,
  computeAdductMzFromNeutralMass,
  computeExactMonoisotopicMass,
  NEUTRAL_LOSS_BY_ID,
  type MeasuredMsPeak,
  type MsDifferenceNetworkResult,
  type MsPolarityMode,
} from "../../shared/scientific-engines/bio-manuscript/msNeutralLossAdductMatrix";
import {
  analyzeKendrickPolymerSeries,
  KENDRICK_BASE_UNITS,
  type KendrickPolymerAnalysisResult,
  type KmdPeakInput,
  type KmdSignConvention,
  type PresetKendrickBaseUnitKey,
} from "../../shared/scientific-engines/bio-manuscript/kendrickMassDefectPolymer";
import {
  ASSAY_PRESET_METADATA,
  estimateRadicalScavengingIc50,
  extractWellReadingsFromGrid,
  parse96WellGrid,
  quantifyMicroplateAssay,
  type MicroplateAssayResult,
  type MicroplateAssayType,
  type RadicalIc50Result,
  type SampleGroupInput,
  type StandardCurveModel,
  type StandardGroupInput,
  type WellReading,
} from "../../shared/scientific-engines/bio-manuscript/colorimetricMicroplateAssay";

export type BioAssaySubTab =
  | "dose-synergy"
  | "itc-wiseman"
  | "peptide-ms2"
  | "primer-pcr"
  | "hrms-kmd-plate";

export interface BioAssayAndMsPanelProps {
  /** Whether the collapsible Liquid Glass workbench starts expanded (default: true). */
  defaultOpen?: boolean;
  /** Initial active sub-tab (default: "dose-synergy"). */
  defaultTab?: BioAssaySubTab;
  /** Optional className for outer wrapper integration in /data or /spectrum. */
  className?: string;
}

export interface MatchedMs2FragmentHit {
  readonly measuredMz: number;
  readonly intensity: number;
  readonly relativeIntensity: number;
  readonly matchedIon: FragmentIonTableRow | null;
  readonly deltaDa: number | null;
  readonly ppmError: number | null;
}

export interface PeptideMs2MatchSummary {
  readonly hits: readonly MatchedMs2FragmentHit[];
  readonly matchedPeakCount: number;
  readonly unmatchedPeakCount: number;
  readonly meanAbsPpmError: number;
  readonly coveredCleavageBonds: readonly number[];
  readonly totalCleavageBonds: number;
  readonly sequenceCoveragePercent: number;
}

// ---------------------------------------------------------------------------
// Deterministic CSV / TSV & Plate Parsers + MS/MS Matcher Helpers
// ---------------------------------------------------------------------------

function splitDataLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#") && !line.startsWith("//"));
}

function splitTokens(line: string): string[] {
  if (line.includes("\t")) {
    return line.split("\t").map((t) => t.trim()).filter(Boolean);
  }
  if (line.includes(",") || line.includes(";")) {
    return line.split(/[,;]/).map((t) => t.trim()).filter(Boolean);
  }
  return line.split(/\s+/).map((t) => t.trim()).filter(Boolean);
}

/**
 * Parses multi-row CSV/TSV `concentration, response` text into `DoseResponsePoint[]`.
 */
export function parseDoseResponseCsv(raw: string): DoseResponsePoint[] {
  const lines = splitDataLines(raw);
  const points: DoseResponsePoint[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const tokens = splitTokens(lines[i]!);
    if (tokens.length < 2) continue;
    const conc = Number(tokens[0]);
    const resp = Number(tokens[1]);
    if (i === 0 && (!Number.isFinite(conc) || !Number.isFinite(resp))) {
      continue; // Skip header row
    }
    if (!Number.isFinite(conc) || conc < 0 || !Number.isFinite(resp)) {
      throw new Error(`Invalid dose-response row ${i + 1}: "${lines[i]}" (expected concentration >= 0, response).`);
    }
    points.push({ concentration: conc, response: resp });
  }
  return points;
}

/**
 * Parses multi-row CSV/TSV `molarRatio, dQdXt_kJ` text into `ItcIsothermDataPoint[]`.
 */
export function parseItcIsothermCsv(raw: string): ItcIsothermDataPoint[] {
  const lines = splitDataLines(raw);
  const points: ItcIsothermDataPoint[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const tokens = splitTokens(lines[i]!);
    if (tokens.length < 2) continue;
    const xr = Number(tokens[0]);
    const dq = Number(tokens[1]);
    if (i === 0 && (!Number.isFinite(xr) || !Number.isFinite(dq))) {
      continue;
    }
    if (!Number.isFinite(xr) || xr < 0 || !Number.isFinite(dq)) {
      throw new Error(`Invalid ITC isotherm row ${i + 1}: "${lines[i]}" (expected molarRatio >= 0, dQdXt_kJ).`);
    }
    points.push({ molarRatio: xr, dQdXt_kJ: dq });
  }
  return points;
}

/**
 * Parses multi-row CSV/TSV `volume_uL, heat_uJ[, blank_uJ]` raw calorimeter injections.
 */
export function parseRawItcInjectionsCsv(raw: string): {
  injectionVolumes_uL: number[];
  injectionHeats_uJ: number[];
  blankHeats_uJ?: number[];
} {
  const lines = splitDataLines(raw);
  const volumes: number[] = [];
  const heats: number[] = [];
  const blanks: number[] = [];
  let hasBlanks = false;

  for (let i = 0; i < lines.length; i += 1) {
    const tokens = splitTokens(lines[i]!);
    if (tokens.length < 2) continue;
    const vol = Number(tokens[0]);
    const heat = Number(tokens[1]);
    if (i === 0 && (!Number.isFinite(vol) || !Number.isFinite(heat))) {
      continue;
    }
    if (!Number.isFinite(vol) || vol <= 0 || !Number.isFinite(heat)) {
      throw new Error(`Invalid raw ITC injection row ${i + 1}: "${lines[i]}" (expected volume_uL > 0, heat_uJ).`);
    }
    volumes.push(vol);
    heats.push(heat);
    if (tokens.length >= 3 && tokens[2] !== undefined) {
      const b = Number(tokens[2]);
      if (!Number.isFinite(b)) {
        throw new Error(`Invalid blank_uJ at row ${i + 1}: "${tokens[2]}".`);
      }
      blanks.push(b);
      hasBlanks = true;
    } else {
      blanks.push(0);
    }
  }
  return {
    injectionVolumes_uL: volumes,
    injectionHeats_uJ: heats,
    ...(hasBlanks ? { blankHeats_uJ: blanks } : {}),
  };
}

/**
 * Parses multi-row CSV/TSV `mz, intensity[, charge, label]` peak list for MS/MS, HRMS network & Polymer KMD.
 */
export function parseMsPeakListCsv(raw: string): Array<MeasuredMsPeak & KmdPeakInput> {
  const lines = splitDataLines(raw);
  const peaks: Array<MeasuredMsPeak & KmdPeakInput> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const tokens = splitTokens(lines[i]!);
    if (tokens.length === 0) continue;
    const mz = Number(tokens[0]);
    const intensity = tokens.length >= 2 ? Number(tokens[1]) : 100;
    if (i === 0 && (!Number.isFinite(mz) || !Number.isFinite(intensity))) {
      continue;
    }
    if (!Number.isFinite(mz) || mz <= 0 || !Number.isFinite(intensity) || intensity < 0) {
      throw new Error(`Invalid MS peak row ${i + 1}: "${lines[i]}" (expected m/z > 0, intensity >= 0).`);
    }
    let charge: number | undefined;
    let label: string | undefined;
    if (tokens.length >= 3 && tokens[2] !== undefined) {
      const maybeCharge = Number(tokens[2]);
      if (Number.isInteger(maybeCharge) && maybeCharge !== 0) {
        charge = maybeCharge;
        if (tokens.length >= 4) {
          label = tokens.slice(3).join(" ");
        }
      } else {
        label = tokens.slice(2).join(" ");
      }
    }
    peaks.push({
      mz,
      intensity,
      ...(charge !== undefined ? { charge } : {}),
      ...(label ? { label } : {}),
    });
  }
  return peaks;
}

/**
 * Matches measured tandem MS/MS fragment peaks against theoretical 1+ / 2+ `b` and `y` peptide fragment ions.
 */
export function matchMeasuredMs2PeaksToPeptideFragments(
  peptideResult: PeptideAnalysisResult,
  peaks: ReadonlyArray<{ readonly mz: number; readonly intensity: number }>,
  tolerancePpm = 15,
  toleranceDa = 0.02,
): PeptideMs2MatchSummary {
  const maxIntensity = peaks.reduce((acc, p) => Math.max(acc, p.intensity), 0) || 1;
  const coveredBonds = new Set<number>();
  let matchedPeakCount = 0;
  let sumAbsPpm = 0;

  const hits: MatchedMs2FragmentHit[] = peaks.map((peak) => {
    const allowedDa = Math.max(
      Math.max(0, toleranceDa),
      (peak.mz * Math.max(0, tolerancePpm)) / 1e6,
    );
    let bestIon: FragmentIonTableRow | null = null;
    let bestAbsDa = Number.POSITIVE_INFINITY;

    for (const candidate of peptideResult.fragmentTable) {
      const diffDa = peak.mz - candidate.monoisotopicMz;
      const absDa = Math.abs(diffDa);
      if (absDa <= allowedDa && absDa < bestAbsDa) {
        bestAbsDa = absDa;
        bestIon = candidate;
      }
    }

    const relInt = (peak.intensity / maxIntensity) * 100;
    if (!bestIon) {
      return {
        measuredMz: peak.mz,
        intensity: peak.intensity,
        relativeIntensity: relInt,
        matchedIon: null,
        deltaDa: null,
        ppmError: null,
      };
    }

    const deltaDa = peak.mz - bestIon.monoisotopicMz;
    const ppmError = (deltaDa / bestIon.monoisotopicMz) * 1e6;
    matchedPeakCount += 1;
    sumAbsPpm += Math.abs(ppmError);
    coveredBonds.add(bestIon.cleavageBondIndex);

    return {
      measuredMz: peak.mz,
      intensity: peak.intensity,
      relativeIntensity: relInt,
      matchedIon: bestIon,
      deltaDa,
      ppmError,
    };
  });

  const totalCleavageBonds = Math.max(0, peptideResult.parsed.length - 1);
  const sortedBonds = [...coveredBonds].sort((a, b) => a - b);
  const sequenceCoveragePercent =
    totalCleavageBonds > 0 ? (sortedBonds.length / totalCleavageBonds) * 100 : 0;

  return {
    hits,
    matchedPeakCount,
    unmatchedPeakCount: peaks.length - matchedPeakCount,
    meanAbsPpmError: matchedPeakCount > 0 ? sumAbsPpm / matchedPeakCount : 0,
    coveredCleavageBonds: sortedBonds,
    totalCleavageBonds,
    sequenceCoveragePercent,
  };
}

/**
 * Parses compact well pairs like `A1:0.082 | A2:0.085` or `A1=0.082, A2=0.085` into `WellReading[]`,
 * or resolves bare well IDs `A1|A2` from an optional 8x12 `plateGridMap`.
 */
export function parseInlineWellReadings(
  spec: string,
  plateGridMap?: Readonly<Record<string, number>> | null,
): WellReading[] {
  const parts = spec
    .split(/[|;,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const readings: WellReading[] = [];
  for (const part of parts) {
    if (part.includes(":") || part.includes("=")) {
      const [wellRaw, sigRaw] = part.split(/[:=]/);
      const sig = Number(sigRaw);
      if (!wellRaw || !Number.isFinite(sig)) {
        throw new Error(`Invalid well reading token "${part}" (expected WellID:Signal, e.g. A1:0.082).`);
      }
      readings.push({ wellId: wellRaw.trim().toUpperCase(), signal: sig });
    } else if (plateGridMap) {
      const extracted = extractWellReadingsFromGrid(plateGridMap, [part]);
      readings.push(...extracted);
    } else {
      throw new Error(
        `Well coordinate "${part}" has no signal value; use WellID:Signal (e.g. A1:0.082) or paste an 8x12 plate grid.`,
      );
    }
  }
  return readings;
}

export function parseMicroplateStandardsCsv(
  raw: string,
  plateGridMap?: Readonly<Record<string, number>> | null,
): StandardGroupInput[] {
  const lines = splitDataLines(raw);
  const standards: StandardGroupInput[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cols = lines[i]!.split(/[,\t]/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 2) continue;
    const conc = Number(cols[0]);
    if (i === 0 && !Number.isFinite(conc)) continue;
    if (!Number.isFinite(conc) || conc < 0) {
      throw new Error(`Invalid standard concentration on row ${i + 1}: "${lines[i]}".`);
    }
    const hasExplicitLabel = cols.length >= 3 && !cols[1]!.includes(":") && !/^[A-Ha-h]0?\d{1,2}$/.test(cols[1]!);
    const label = hasExplicitLabel ? cols[1]! : `Std_${conc}`;
    const wellSpec = hasExplicitLabel ? cols.slice(2).join(" ") : cols.slice(1).join(" ");
    const wells = parseInlineWellReadings(wellSpec, plateGridMap);
    standards.push({ concentration: conc, label, wells });
  }
  return standards;
}

export function parseMicroplateSamplesCsv(
  raw: string,
  plateGridMap?: Readonly<Record<string, number>> | null,
): SampleGroupInput[] {
  const lines = splitDataLines(raw);
  const samples: SampleGroupInput[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cols = lines[i]!.split(/[,\t]/).map((c) => c.trim()).filter(Boolean);
    if (cols.length < 3) continue;
    const df = Number(cols[1]);
    if (i === 0 && !Number.isFinite(df)) continue;
    if (!Number.isFinite(df) || df <= 0) {
      throw new Error(`Invalid sample dilution factor on row ${i + 1}: "${lines[i]}".`);
    }
    const sampleId = cols[0]!;
    const wells = parseInlineWellReadings(cols.slice(2).join(" "), plateGridMap);
    samples.push({ sampleId, dilutionFactor: df, wells });
  }
  return samples;
}

// ---------------------------------------------------------------------------
// Authentic Scientific Presets Across All 5 Sub-Tabs
// ---------------------------------------------------------------------------

const DOSE_PRESETS = {
  gefitinib: {
    name: "Gefitinib EGFR Kinase Inhibition + Cisplatin Synergy",
    unit: "nM",
    yLabel: "% Kinase Activity",
    csv: [
      "concentration, response",
      "0, 99.6",
      "0.3, 97.9",
      "1, 93.4",
      "3, 81.1",
      "10, 53.4",
      "30, 23.5",
      "100, 8.2",
      "300, 3.7",
      "1000, 2.3",
    ].join("\n"),
    substrateConc: 25,
    km: 12.5,
    mechanism: "competitive" as InhibitionMechanism,
    alpha: 2.0,
    dm1: 11.4,
    m1: 1.08,
    dm2: 450,
    m2: 1.24,
    dose1: 3.0,
    dose2: 90,
    fa: 0.5,
    exclusivity: "mutually-exclusive" as ChouExclusivity,
  },
  gpcrAgonist: {
    name: "Beta-2 GPCR Agonist cAMP Activation (EC50)",
    unit: "nM",
    yLabel: "% Max cAMP Response",
    csv: [
      "concentration, response",
      "0, 4.1",
      "0.1, 6.2",
      "0.3, 11.5",
      "1, 26.9",
      "3, 54.6",
      "10, 79.4",
      "30, 91.7",
      "100, 95.9",
      "300, 97.2",
    ].join("\n"),
    substrateConc: 10,
    km: 10,
    mechanism: "noncompetitive" as InhibitionMechanism,
    alpha: 1.0,
    dm1: 2.6,
    m1: 1.15,
    dm2: 18.0,
    m2: 1.05,
    dose1: 1.3,
    dose2: 9.0,
    fa: 0.5,
    exclusivity: "mutually-exclusive" as ChouExclusivity,
  },
  allostericMixed: {
    name: "Allosteric Cooperative Inhibitor (Mixed Ki & Antagonism)",
    unit: "uM",
    yLabel: "% Cell Viability",
    csv: [
      "concentration, response",
      "0, 100.0",
      "0.25, 99.1",
      "0.5, 95.4",
      "1, 80.6",
      "2, 46.8",
      "4, 15.9",
      "8, 5.4",
      "16, 3.1",
    ].join("\n"),
    substrateConc: 40,
    km: 20,
    mechanism: "mixed" as InhibitionMechanism,
    alpha: 3.0,
    dm1: 1.9,
    m1: 2.05,
    dm2: 12.0,
    m2: 1.4,
    dose1: 1.6,
    dose2: 9.5,
    fa: 0.5,
    exclusivity: "mutually-non-exclusive" as ChouExclusivity,
  },
} as const;

function buildItcCsvFromSim(params: {
  Ka: number;
  n: number;
  deltaH_kJ: number;
  dilutionHeat_kJ: number;
  macromoleculeConc_M: number;
  maxMolarRatio: number;
  numInjections: number;
}): string {
  const sim = simulateWisemanIsotherm(params);
  const offsets = [0.12, -0.09, 0.07, -0.11, 0.08, -0.06, 0.1, -0.08];
  const rows = sim.map((pt, idx) => {
    const jitter = offsets[idx % offsets.length] ?? 0;
    return `${pt.molarRatio.toFixed(4)}, ${(pt.dQdXt_kJ + jitter).toFixed(3)}`;
  });
  return ["molarRatio, dQdXt_kJ", ...rows].join("\n");
}

const ITC_PRESETS = {
  ca2Sulfonamide: {
    name: "CBS-II -> Carbonic Anhydrase II (Optimal Wiseman c ~ 40)",
    macromoleculeConcUm: 20,
    temperatureC: 25,
    useFixedN: false,
    fixedN: 1.0,
    csv: buildItcCsvFromSim({
      Ka: 2.0e6,
      n: 1.0,
      deltaH_kJ: -42.5,
      dilutionHeat_kJ: -1.2,
      macromoleculeConc_M: 20e-6,
      maxMolarRatio: 2.4,
      numInjections: 18,
    }),
  },
  lowCFragment: {
    name: "Low-Affinity Fragment Hit (c = 2.0 < 5, Fixed n = 1)",
    macromoleculeConcUm: 50,
    temperatureC: 25,
    useFixedN: true,
    fixedN: 1.0,
    csv: buildItcCsvFromSim({
      Ka: 4.0e4,
      n: 1.0,
      deltaH_kJ: -24.0,
      dilutionHeat_kJ: -0.6,
      macromoleculeConc_M: 50e-6,
      maxMolarRatio: 8.0,
      numInjections: 16,
    }),
  },
  entropyDrivenSh2: {
    name: "Endothermic Entropy-Driven Hydrophobic Peptide (ΔH > 0)",
    macromoleculeConcUm: 30,
    temperatureC: 25,
    useFixedN: false,
    fixedN: 1.0,
    csv: buildItcCsvFromSim({
      Ka: 1.5e6,
      n: 1.0,
      deltaH_kJ: 14.8,
      dilutionHeat_kJ: 0.5,
      macromoleculeConc_M: 30e-6,
      maxMolarRatio: 2.5,
      numInjections: 18,
    }),
  },
} as const;

function buildPeptidePresetMs2Csv(sequence: string): string {
  const res = analyzePeptideByFragmentIons(sequence);
  const picked = res.fragmentTable.filter(
    (row) => row.charge === 1 && (row.index >= 2 && row.index <= res.parsed.length - 2),
  );
  const lines = ["mz, intensity"];
  picked.slice(0, 8).forEach((ion, idx) => {
    const realisticMz = ion.monoisotopicMz + (idx % 2 === 0 ? 0.0007 : -0.0006);
    const intensity = Math.round(10000 - idx * 950);
    lines.push(`${realisticMz.toFixed(4)}, ${intensity}`);
  });
  return lines.join("\n");
}

const PEPTIDE_PRESETS = {
  phosphoKinase: {
    name: "Phospho-Kinase Loop (Ac-RDVApSYHWC(Cam)K-NH2)",
    sequence: "Ac-RDVApSYHWC(Cam)K-NH2",
    pKaScale: "emboss" as PkaScale,
    referencePh: 7.4,
    assumeDisulfides: false,
    ms2Csv: buildPeptidePresetMs2Csv("Ac-RDVApSYHWC(Cam)K-NH2"),
  },
  bsaTryptic: {
    name: "BSA Tryptic QC Standard (HLVDEPQNLIK)",
    sequence: "HLVDEPQNLIK",
    pKaScale: "bjellqvist" as PkaScale,
    referencePh: 7.4,
    assumeDisulfides: false,
    ms2Csv: buildPeptidePresetMs2Csv("HLVDEPQNLIK"),
  },
  disulfideOxytocin: {
    name: "Disulfide Peptide Hormone (CYIQNCPLG-NH2)",
    sequence: "CYIQNCPLG-NH2",
    pKaScale: "lehninger" as PkaScale,
    referencePh: 7.0,
    assumeDisulfides: true,
    ms2Csv: buildPeptidePresetMs2Csv("CYIQNCPLG-NH2"),
  },
} as const;

const PRIMER_PRESETS = {
  gapdhOptimal: {
    name: "GAPDH qPCR Amplicon Pair (Optimal GC Clamp)",
    forward: "5'-GAAGGTGAAGGTCGGAGTC-3'",
    reverse: "5'-GAAGATGGTGATGGGATTTC-3'",
    oligoConcNm: 250,
    naMm: 50,
    mgMm: 1.5,
    dntpMm: 0.8,
    saltCorrection: "owczarzy2008" as SaltCorrectionMethod,
    reactionCount: 12,
    reactionVolumeUl: 25,
    overagePercent: 10,
    dmsoPercentVolumeUl: 0,
  },
  dimerHairpinRisk: {
    name: "3'-Palindrome & Stem-Loop Hairpin Audit Stress Test",
    forward: "GCGTACGCGTACGCGAATTC",
    reverse: "CGCCGGAAACCGGCGATATC",
    oligoConcNm: 500,
    naMm: 50,
    mgMm: 2.0,
    dntpMm: 0.8,
    saltCorrection: "owczarzy2008" as SaltCorrectionMethod,
    reactionCount: 8,
    reactionVolumeUl: 25,
    overagePercent: 10,
    dmsoPercentVolumeUl: 0,
  },
  gcRichDmsoPcr: {
    name: "GC-Rich Promoter PCR + 5% DMSO Master-Mix (24 Rxns)",
    forward: "CGCGTACGGCATCGATCGGCG",
    reverse: "GCTAGCGATCGCCGTACGCGC",
    oligoConcNm: 400,
    naMm: 50,
    mgMm: 2.0,
    dntpMm: 0.8,
    saltCorrection: "owczarzy2008" as SaltCorrectionMethod,
    reactionCount: 24,
    reactionVolumeUl: 50,
    overagePercent: 12,
    dmsoPercentVolumeUl: 2.5,
  },
} as const;

function buildBocGlycosideHrmsCsv(): string {
  const neutralM = computeExactMonoisotopicMass("C15H27NO9"); // 365.16858 Da
  const mh = computeAdductMzFromNeutralMass(neutralM, "[M+H]+");
  const mNh4 = computeAdductMzFromNeutralMass(neutralM, "[M+NH4]+");
  const mNa = computeAdductMzFromNeutralMass(neutralM, "[M+Na]+");
  const mK = computeAdductMzFromNeutralMass(neutralM, "[M+K]+");
  const twoMNa = computeAdductMzFromNeutralMass(neutralM, "[2M+Na]+");
  const lossC4H8 = mh - NEUTRAL_LOSS_BY_ID.C4H8!.exactMassDa;
  const lossBoc = mh - NEUTRAL_LOSS_BY_ID.Boc!.exactMassDa;
  const lossBocHexose = lossBoc - NEUTRAL_LOSS_BY_ID.hexose!.exactMassDa;

  return [
    "mz, intensity, label",
    `${lossBocHexose.toFixed(5)}, 34000, Aglycone-Boc`,
    `${lossBoc.toFixed(5)}, 68000, [M+H-Boc]+`,
    `${lossC4H8.toFixed(5)}, 41000, [M+H-C4H8]+`,
    `${(mh + 0.0002).toFixed(5)}, 100000, [M+H]+`,
    `${(mNh4 - 0.0002).toFixed(5)}, 52000, [M+NH4]+`,
    `${(mNa + 0.0003).toFixed(5)}, 89000, [M+Na]+`,
    `${(mK - 0.0003).toFixed(5)}, 27000, [M+K]+`,
    `${(twoMNa + 0.0005).toFixed(5)}, 31000, [2M+Na]+`,
  ].join("\n");
}

function buildSulfatedFlavonoidNegativeCsv(): string {
  const neutralM = computeExactMonoisotopicMass("C15H10O10S"); // Quercetin sulfate 381.99947 Da
  const mMinusH = computeAdductMzFromNeutralMass(neutralM, "[M-H]-");
  const mCl = computeAdductMzFromNeutralMass(neutralM, "[M+Cl]-");
  const mHcoo = computeAdductMzFromNeutralMass(neutralM, "[M+HCOO]-");
  const twoMMinusH = computeAdductMzFromNeutralMass(neutralM, "[2M-H]-");
  const lossSo3 = mMinusH - NEUTRAL_LOSS_BY_ID.SO3!.exactMassDa;
  const lossSo3Co = lossSo3 - NEUTRAL_LOSS_BY_ID.CO!.exactMassDa;

  return [
    "mz, intensity, label",
    `${lossSo3Co.toFixed(5)}, 28000, [M-H-SO3-CO]-`,
    `${lossSo3.toFixed(5)}, 86000, [M-H-SO3]-`,
    `${(mMinusH + 0.0002).toFixed(5)}, 100000, [M-H]-`,
    `${(mCl - 0.0002).toFixed(5)}, 37000, [M+Cl]-`,
    `${(mHcoo + 0.0003).toFixed(5)}, 61000, [M+HCOO]-`,
    `${(twoMMinusH + 0.0004).toFixed(5)}, 24000, [2M-H]-`,
  ].join("\n");
}

function buildPegDualSeriesKmdCsv(): string {
  const rEo = KENDRICK_BASE_UNITS.C2H4O.exactMass;
  const naMass = 22.98922;
  const h2oEnd = 18.01056;
  const meohEnd = 32.02621;
  const lines = ["mz, intensity"];
  const weights1 = [24000, 56000, 92000, 100000, 78000, 46000, 21000];
  for (let i = 0; i < weights1.length; i += 1) {
    const n = 5 + i;
    const mz = n * rEo + h2oEnd + naMass;
    lines.push(`${mz.toFixed(5)}, ${weights1[i]}`);
  }
  const weights2 = [18000, 41000, 63000, 58000, 33000];
  for (let i = 0; i < weights2.length; i += 1) {
    const n = 6 + i;
    const mz = n * rEo + meohEnd + naMass;
    lines.push(`${mz.toFixed(5)}, ${weights2[i]}`);
  }
  lines.push("315.11240, 9500");
  lines.push("489.20410, 7200");
  return lines.join("\n");
}

function buildPfasKmdCsv(): string {
  const rCf2 = KENDRICK_BASE_UNITS.CF2.exactMass;
  const lines = ["mz, intensity"];
  // Perfluorocarboxylate [CF3-(CF2)_k-COO]- series starting at PFBA m/z 212.97920
  const intensities = [31000, 62000, 95000, 100000, 74000, 43000];
  for (let k = 0; k < intensities.length; k += 1) {
    const mz = 212.9792 + k * rCf2;
    lines.push(`${mz.toFixed(5)}, ${intensities[k]}`);
  }
  lines.push("298.94300, 12000");
  return lines.join("\n");
}

const MICROPLATE_PRESETS = {
  bcaProteinQc: {
    name: "BCA Protein 562 nm Plate (Includes High-CV & OD>2.5 QC Flags)",
    assayType: "BCA" as MicroplateAssayType,
    curveModel: "linear" as StandardCurveModel,
    blankWellsText: "A1:0.082 | A2:0.085 | A3:0.083",
    radicalControlText: "",
    standardsCsv: [
      "conc, label, wells",
      "0, BSA_0, B1:0.084 | B2:0.086",
      "125, BSA_125, B3:0.214 | B4:0.218",
      "250, BSA_250, B5:0.348 | B6:0.354",
      "500, BSA_500, B7:0.612 | B8:0.620",
      "1000, BSA_1000, B9:1.138 | B10:1.149",
      "2000, BSA_2000, B11:2.185 | B12:2.205",
    ].join("\n"),
    samplesCsv: [
      "sampleId, dilutionFactor, wells",
      "Lysate-WT, 5, C1:0.542 | C2:0.556 | C3:0.549",
      "Lysate-KO, 5, C4:0.388 | C5:0.395 | C6:0.391",
      "Eluate-Peak1, 2, C7:2.740 | C8:2.690",
      "Crude-Extract, 10, C9:0.710 | C10:0.725 | C11:1.180",
    ].join("\n"),
  },
  dpphAntioxidant: {
    name: "DPPH 517 nm Radical Scavenging + Antioxidant IC50",
    assayType: "DPPH" as MicroplateAssayType,
    curveModel: "quadratic" as StandardCurveModel,
    blankWellsText: "A1:0.048 | A2:0.050",
    radicalControlText: "A3:0.948 | A4:0.954",
    standardsCsv: [
      "conc, label, wells",
      "0, Trolox_0, B1:0.949 | B2:0.953",
      "10, Trolox_10, B3:0.812 | B4:0.818",
      "25, Trolox_25, B5:0.635 | B6:0.643",
      "50, Trolox_50, B7:0.422 | B8:0.430",
      "100, Trolox_100, B9:0.188 | B10:0.194",
      "200, Trolox_200, B11:0.092 | B12:0.096",
    ].join("\n"),
    samplesCsv: [
      "sampleId, dilutionFactor, wells",
      "GreenTea-Polyphenol, 4, D1:0.362 | D2:0.370 | D3:0.366",
      "Rosemary-Extract, 2, D4:0.558 | D5:0.564 | D6:0.561",
    ].join("\n"),
  },
} as const;

// ---------------------------------------------------------------------------
// macOS 26 Blue-and-White Liquid Glass Styling Tokens
// ---------------------------------------------------------------------------

const GLASS_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  background: "linear-gradient(180deg, rgba(255,255,255,0.95) 0%, rgba(243,248,255,0.90) 100%)",
  boxShadow: "0 12px 32px rgba(37,99,235,0.08), inset 0 1px 0 rgba(255,255,255,0.9)",
  padding: "16px 18px",
  color: "#0f172a",
  fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', sans-serif",
  marginBottom: 16,
};

const SECTION_BOX_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  background: "rgba(255,255,255,0.82)",
  padding: "14px",
};

const KPI_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.15)",
  borderRadius: 10,
  background: "linear-gradient(180deg, #ffffff 0%, #f5f9ff 100%)",
  padding: "10px 12px",
  minWidth: 0,
};

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "6px 9px",
  fontSize: 12.5,
  borderRadius: 8,
  border: "1px solid rgba(37,99,235,0.22)",
  background: "#ffffff",
  color: "#0f172a",
};

const TEXTAREA_STYLE: React.CSSProperties = {
  ...INPUT_STYLE,
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: 12,
  lineHeight: 1.45,
  resize: "vertical",
};

const PRESET_BTN_STYLE: React.CSSProperties = {
  padding: "5px 10px",
  fontSize: 11.5,
  fontWeight: 600,
  borderRadius: 999,
  border: "1px solid rgba(37,99,235,0.24)",
  background: "rgba(239,246,255,0.9)",
  color: "#1d4ed8",
  cursor: "pointer",
};

const TABLE_STYLE: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: 12,
};

const TH_STYLE: React.CSSProperties = {
  textAlign: "left",
  padding: "6px 8px",
  borderBottom: "1px solid rgba(37,99,235,0.18)",
  color: "#1e3a8a",
  fontWeight: 600,
  background: "rgba(239,246,255,0.65)",
};

const TD_STYLE: React.CSSProperties = {
  padding: "5px 8px",
  borderBottom: "1px solid rgba(226,232,240,0.8)",
  color: "#1e293b",
};

function svgToDataUri(svgString: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
}

function formatSci(val: number, digits = 3): string {
  if (!Number.isFinite(val)) return "∞";
  if (val === 0) return "0";
  const abs = Math.abs(val);
  if (abs >= 0.01 && abs < 1e5) {
    return Number(val.toPrecision(digits + 1)).toString();
  }
  return val.toExponential(digits - 1);
}

function KpiMetric({
  label,
  value,
  sub,
  tone = "default",
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "default" | "good" | "warn";
}) {
  const valueColor =
    tone === "good" ? "#047857" : tone === "warn" ? "#b45309" : "#1e3a8a";
  return (
    <div style={KPI_CARD_STYLE}>
      <div style={{ fontSize: 11, color: "#475569", fontWeight: 600, marginBottom: 3 }}>
        {label}
      </div>
      <div style={{ fontSize: 16, fontWeight: 700, color: valueColor, wordBreak: "break-word" }}>
        {value}
      </div>
      {sub && (
        <div style={{ fontSize: 11, color: "#64748b", marginTop: 3 }}>
          {sub}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Workbench Component
// ---------------------------------------------------------------------------

export function BioAssayAndMsPanel({
  defaultOpen = true,
  defaultTab = "dose-synergy",
  className = "",
}: BioAssayAndMsPanelProps) {
  const [isOpen, setIsOpen] = useState<boolean>(defaultOpen);
  const [activeTab, setActiveTab] = useState<BioAssaySubTab>(defaultTab);

  // ---- Sub-Tab 1 State: 4PL Dose-Response, Cheng-Prusoff Ki & Chou-Talalay CI ----
  const [doseCsv, setDoseCsv] = useState<string>(DOSE_PRESETS.gefitinib.csv);
  const [doseUnit, setDoseUnit] = useState<string>(DOSE_PRESETS.gefitinib.unit);
  const [doseYLabel, setDoseYLabel] = useState<string>(DOSE_PRESETS.gefitinib.yLabel);
  const [targetResp, setTargetResp] = useState<number>(50);
  const [useFittedIc50ForKi, setUseFittedIc50ForKi] = useState<boolean>(true);
  const [manualIc50ForKi, setManualIc50ForKi] = useState<number>(11.4);
  const [substrateConc, setSubstrateConc] = useState<number>(DOSE_PRESETS.gefitinib.substrateConc);
  const [michaelisKm, setMichaelisKm] = useState<number>(DOSE_PRESETS.gefitinib.km);
  const [kiMechanism, setKiMechanism] = useState<InhibitionMechanism>(DOSE_PRESETS.gefitinib.mechanism);
  const [kiAlpha, setKiAlpha] = useState<number>(DOSE_PRESETS.gefitinib.alpha);
  const [dm1, setDm1] = useState<number>(DOSE_PRESETS.gefitinib.dm1);
  const [m1, setM1] = useState<number>(DOSE_PRESETS.gefitinib.m1);
  const [dm2, setDm2] = useState<number>(DOSE_PRESETS.gefitinib.dm2);
  const [m2, setM2] = useState<number>(DOSE_PRESETS.gefitinib.m2);
  const [comboDose1, setComboDose1] = useState<number>(DOSE_PRESETS.gefitinib.dose1);
  const [comboDose2, setComboDose2] = useState<number>(DOSE_PRESETS.gefitinib.dose2);
  const [comboFa, setComboFa] = useState<number>(DOSE_PRESETS.gefitinib.fa);
  const [chouExclusivity, setChouExclusivity] = useState<ChouExclusivity>(
    DOSE_PRESETS.gefitinib.exclusivity,
  );

  // ---- Sub-Tab 2 State: ITC Wiseman Binding Isotherm ----
  const [itcInputMode, setItcInputMode] = useState<"isotherm" | "raw-injections">("isotherm");
  const [itcCsv, setItcCsv] = useState<string>(ITC_PRESETS.ca2Sulfonamide.csv);
  const [itcRawCsv, setItcRawCsv] = useState<string>(
    [
      "volume_uL, heat_uJ, blank_uJ",
      "2.0, -33.2, -1.0",
      "2.0, -32.8, -1.0",
      "2.0, -31.9, -1.0",
      "2.0, -30.1, -1.0",
      "2.0, -26.8, -1.0",
      "2.0, -21.2, -1.0",
      "2.0, -14.1, -1.0",
      "2.0, -8.3, -1.0",
      "2.0, -4.6, -1.0",
      "2.0, -2.6, -1.0",
      "2.0, -1.7, -1.0",
      "2.0, -1.3, -1.0",
    ].join("\n"),
  );
  const [itcCellVolumeUl, setItcCellVolumeUl] = useState<number>(200);
  const [itcSyringeConcUm, setItcSyringeConcUm] = useState<number>(400);
  const [itcDiscardFirst, setItcDiscardFirst] = useState<boolean>(false);
  const [itcMacromoleculeUm, setItcMacromoleculeUm] = useState<number>(
    ITC_PRESETS.ca2Sulfonamide.macromoleculeConcUm,
  );
  const [itcTempC, setItcTempC] = useState<number>(ITC_PRESETS.ca2Sulfonamide.temperatureC);
  const [itcUseFixedN, setItcUseFixedN] = useState<boolean>(ITC_PRESETS.ca2Sulfonamide.useFixedN);
  const [itcFixedN, setItcFixedN] = useState<number>(ITC_PRESETS.ca2Sulfonamide.fixedN);

  // ---- Sub-Tab 3 State: Peptide pI / ε280 & Tandem MS/MS b/y Fragment Matcher ----
  const [peptideSeq, setPeptideSeq] = useState<string>(PEPTIDE_PRESETS.phosphoKinase.sequence);
  const [nTermOverride, setNTermOverride] = useState<"auto" | NTerminalModification>("auto");
  const [cTermOverride, setCTermOverride] = useState<"auto" | CTerminalModification>("auto");
  const [pkaScale, setPkaScale] = useState<PkaScale>(PEPTIDE_PRESETS.phosphoKinase.pKaScale);
  const [referencePh, setReferencePh] = useState<number>(PEPTIDE_PRESETS.phosphoKinase.referencePh);
  const [assumeDisulfides, setAssumeDisulfides] = useState<boolean>(
    PEPTIDE_PRESETS.phosphoKinase.assumeDisulfides,
  );
  const [ms2PeaksCsv, setMs2PeaksCsv] = useState<string>(PEPTIDE_PRESETS.phosphoKinase.ms2Csv);
  const [ms2TolPpm, setMs2TolPpm] = useState<number>(15);
  const [ms2TolDa, setMs2TolDa] = useState<number>(0.02);

  // ---- Sub-Tab 4 State: DNA Primer SantaLucia Tm, Hairpin/Dimer & PCR Master-Mix ----
  const [fwdPrimer, setFwdPrimer] = useState<string>(PRIMER_PRESETS.gapdhOptimal.forward);
  const [revPrimer, setRevPrimer] = useState<string>(PRIMER_PRESETS.gapdhOptimal.reverse);
  const [oligoConcNm, setOligoConcNm] = useState<number>(PRIMER_PRESETS.gapdhOptimal.oligoConcNm);
  const [naMm, setNaMm] = useState<number>(PRIMER_PRESETS.gapdhOptimal.naMm);
  const [mgMm, setMgMm] = useState<number>(PRIMER_PRESETS.gapdhOptimal.mgMm);
  const [dntpMm, setDntpMm] = useState<number>(PRIMER_PRESETS.gapdhOptimal.dntpMm);
  const [saltCorrection, setSaltCorrection] = useState<SaltCorrectionMethod>(
    PRIMER_PRESETS.gapdhOptimal.saltCorrection,
  );
  const [concMode, setConcMode] = useState<ConcentrationMode>("ct_over_4");
  const [mgChelationMode, setMgChelationMode] = useState<MgChelationMode>("owczarzy_equilibrium");
  const [pcrRxnCount, setPcrRxnCount] = useState<number>(PRIMER_PRESETS.gapdhOptimal.reactionCount);
  const [pcrRxnVolUl, setPcrRxnVolUl] = useState<number>(
    PRIMER_PRESETS.gapdhOptimal.reactionVolumeUl,
  );
  const [pcrOveragePct, setPcrOveragePct] = useState<number>(
    PRIMER_PRESETS.gapdhOptimal.overagePercent,
  );
  const [pcrBufferStockX, setPcrBufferStockX] = useState<number>(5);
  const [pcrPrimerStockUm, setPcrPrimerStockUm] = useState<number>(10);
  const [pcrPrimerFinalUm, setPcrPrimerFinalUm] = useState<number>(0.5);
  const [pcrTemplateUl, setPcrTemplateUl] = useState<number>(1.0);
  const [pcrDmsoUl, setPcrDmsoUl] = useState<number>(PRIMER_PRESETS.gapdhOptimal.dmsoPercentVolumeUl);

  // ---- Sub-Tab 5 State: HRMS Adduct/Loss Network, Polymer KMD & 96-Well Microplate ----
  const [hrmsPeaksCsv, setHrmsPeaksCsv] = useState<string>(() => buildBocGlycosideHrmsCsv());
  const [hrmsPolarity, setHrmsPolarity] = useState<MsPolarityMode>("positive");
  const [hrmsTolPpm, setHrmsTolPpm] = useState<number>(10);
  const [hrmsTolDa, setHrmsTolDa] = useState<number>(0.005);
  const [hrmsExtendedAdducts, setHrmsExtendedAdducts] = useState<boolean>(false);

  const [kmdPeaksCsv, setKmdPeaksCsv] = useState<string>(() => buildPegDualSeriesKmdCsv());
  const [kmdBaseUnit, setKmdBaseUnit] = useState<PresetKendrickBaseUnitKey>("C2H4O");
  const [kmdTolPpt, setKmdTolPpt] = useState<number>(5.0);
  const [kmdMinSeriesLen, setKmdMinSeriesLen] = useState<number>(3);
  const [kmdAdductMass, setKmdAdductMass] = useState<number>(22.98922);
  const [kmdSignConvention, setKmdSignConvention] = useState<KmdSignConvention>("NKM-KM");

  const [plateAssayType, setPlateAssayType] = useState<MicroplateAssayType>(
    MICROPLATE_PRESETS.bcaProteinQc.assayType,
  );
  const [plateCurveModel, setPlateCurveModel] = useState<StandardCurveModel>(
    MICROPLATE_PRESETS.bcaProteinQc.curveModel,
  );
  const [plateBlankText, setPlateBlankText] = useState<string>(
    MICROPLATE_PRESETS.bcaProteinQc.blankWellsText,
  );
  const [plateRadicalCtrlText, setPlateRadicalCtrlText] = useState<string>(
    MICROPLATE_PRESETS.bcaProteinQc.radicalControlText,
  );
  const [plateStandardsCsv, setPlateStandardsCsv] = useState<string>(
    MICROPLATE_PRESETS.bcaProteinQc.standardsCsv,
  );
  const [plateSamplesCsv, setPlateSamplesCsv] = useState<string>(
    MICROPLATE_PRESETS.bcaProteinQc.samplesCsv,
  );
  const [plateGridRawText, setPlateGridRawText] = useState<string>("");
  const [plateMaxCvPct, setPlateMaxCvPct] = useState<number>(15);
  const [plateMaxOd, setPlateMaxOd] = useState<number>(2.5);

  // ---------------------------------------------------------------------------
  // Memoized Deterministic Engine Calculations
  // ---------------------------------------------------------------------------

  const doseEvaluation = useMemo(() => {
    try {
      const points = parseDoseResponseCsv(doseCsv);
      const fit: DoseResponse4PlFitResult = fitDoseResponse4Pl(points, {
        absoluteTargetResponse: targetResp,
      });
      const svg = renderDoseResponse4PlSvg(fit, points, {
        title: `4PL Dose-Response Fit (${fit.direction === "decreasing" ? "IC50" : "EC50"} = ${formatSci(fit.ic50)} ${doseUnit})`,
        concentrationUnit: doseUnit,
        yAxisLabel: doseYLabel,
        showIc50DropLine: true,
      });
      const effectiveIc50 = useFittedIc50ForKi ? fit.ic50 : manualIc50ForKi;
      const kiResult = computeChengPrusoffKi({
        ic50: effectiveIc50,
        substrateConcentration: substrateConc,
        km: michaelisKm,
        mechanism: kiMechanism,
        alpha: kiMechanism === "mixed" ? kiAlpha : undefined,
      });
      const ciResult = computeChouTalalayCi({
        drug1: { dm: dm1, m: m1 },
        drug2: { dm: dm2, m: m2 },
        dose1: comboDose1,
        dose2: comboDose2,
        fractionAffected: comboFa,
        exclusivity: chouExclusivity,
      });
      return { points, fit, svg, kiResult, ciResult, error: null as string | null };
    } catch (err) {
      return {
        points: [] as DoseResponsePoint[],
        fit: null,
        svg: "",
        kiResult: null,
        ciResult: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    doseCsv,
    doseUnit,
    doseYLabel,
    targetResp,
    useFittedIc50ForKi,
    manualIc50ForKi,
    substrateConc,
    michaelisKm,
    kiMechanism,
    kiAlpha,
    dm1,
    m1,
    dm2,
    m2,
    comboDose1,
    comboDose2,
    comboFa,
    chouExclusivity,
  ]);

  const itcEvaluation = useMemo(() => {
    try {
      const macromoleculeConc_M = itcMacromoleculeUm * 1e-6;
      let points: ItcIsothermDataPoint[];
      if (itcInputMode === "raw-injections") {
        const parsedRaw = parseRawItcInjectionsCsv(itcRawCsv);
        points = convertRawItcInjectionsToIsotherm({
          cellVolume_uL: itcCellVolumeUl,
          macromoleculeConc_M,
          syringeLigandConc_M: itcSyringeConcUm * 1e-6,
          injectionVolumes_uL: parsedRaw.injectionVolumes_uL,
          injectionHeats_uJ: parsedRaw.injectionHeats_uJ,
          blankHeats_uJ: parsedRaw.blankHeats_uJ,
          discardFirstInjection: itcDiscardFirst,
        });
      } else {
        points = parseItcIsothermCsv(itcCsv);
      }

      const fit: ItcWisemanFitResult = fitItcWisemanIsotherm({
        macromoleculeConc_M,
        points,
        temperature_C: itcTempC,
        ...(itcUseFixedN ? { fixedN: itcFixedN } : {}),
      });
      const svg = renderWisemanIsothermSvg(fit);
      return { fit, svg, error: null as string | null };
    } catch (err) {
      return {
        fit: null,
        svg: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    itcInputMode,
    itcCsv,
    itcRawCsv,
    itcCellVolumeUl,
    itcSyringeConcUm,
    itcDiscardFirst,
    itcMacromoleculeUm,
    itcTempC,
    itcUseFixedN,
    itcFixedN,
  ]);

  const peptideEvaluation = useMemo(() => {
    try {
      const trimmed = peptideSeq.trim();
      const hasInlineNTerm = /^(?:Ac|Acetyl|\[Acetyl\]|H)-/i.test(trimmed);
      const hasInlineCTerm = /-(?:NH2|Amide|\[Amidated\]|OH)$/i.test(trimmed);
      const result = analyzePeptideByFragmentIons(trimmed, {
        ...(nTermOverride !== "auto" && !hasInlineNTerm ? { nTerminal: nTermOverride } : {}),
        ...(cTermOverride !== "auto" && !hasInlineCTerm ? { cTerminal: cTermOverride } : {}),
        pKaScale: pkaScale,
        referencePh,
        assumeDisulfidesForExtinction: assumeDisulfides,
      });
      const peaks = ms2PeaksCsv.trim() ? parseMsPeakListCsv(ms2PeaksCsv) : [];
      const matchSummary = matchMeasuredMs2PeaksToPeptideFragments(
        result,
        peaks,
        ms2TolPpm,
        ms2TolDa,
      );
      return { result, matchSummary, error: null as string | null };
    } catch (err) {
      return {
        result: null,
        matchSummary: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    peptideSeq,
    nTermOverride,
    cTermOverride,
    pkaScale,
    referencePh,
    assumeDisulfides,
    ms2PeaksCsv,
    ms2TolPpm,
    ms2TolDa,
  ]);

  const primerPcrEvaluation = useMemo(() => {
    try {
      const pairAudit: PrimerPairAuditResult = auditPrimerPair(fwdPrimer, revPrimer, {
        oligoConcNanomolar: oligoConcNm,
        naMillimolar: naMm,
        mgMillimolar: mgMm,
        dntpMillimolar: dntpMm,
        saltCorrection,
        concentrationMode: concMode,
        mgChelationMode,
      });
      const additives: PcrCustomAdditiveInput[] =
        pcrDmsoUl > 0
          ? [{ name: "DMSO Enhancer", volumePerReactionUl: pcrDmsoUl, includeInMasterMix: true }]
          : [];
      const masterMix: PcrMasterMixTable = calculatePcrMasterMix({
        reactionCount: Math.max(1, Math.round(pcrRxnCount)),
        reactionVolumeUl: pcrRxnVolUl,
        overagePercent: pcrOveragePct,
        bufferStockX: pcrBufferStockX,
        forwardPrimerStockUm: pcrPrimerStockUm,
        forwardPrimerFinalUm: pcrPrimerFinalUm,
        reversePrimerStockUm: pcrPrimerStockUm,
        reversePrimerFinalUm: pcrPrimerFinalUm,
        templateVolumePerReactionUl: pcrTemplateUl,
        additives,
      });
      return { pairAudit, masterMix, error: null as string | null };
    } catch (err) {
      return {
        pairAudit: null,
        masterMix: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    fwdPrimer,
    revPrimer,
    oligoConcNm,
    naMm,
    mgMm,
    dntpMm,
    saltCorrection,
    concMode,
    mgChelationMode,
    pcrRxnCount,
    pcrRxnVolUl,
    pcrOveragePct,
    pcrBufferStockX,
    pcrPrimerStockUm,
    pcrPrimerFinalUm,
    pcrTemplateUl,
    pcrDmsoUl,
  ]);

  const hrmsEvaluation = useMemo(() => {
    try {
      const peaks = parseMsPeakListCsv(hrmsPeaksCsv);
      const network: MsDifferenceNetworkResult = analyzeMsNeutralLossAdductNetwork({
        peaks,
        polarity: hrmsPolarity,
        tolerancePpm: hrmsTolPpm,
        toleranceDa: hrmsTolDa,
        includeExtendedAdducts: hrmsExtendedAdducts,
      });
      return { network, error: null as string | null };
    } catch (err) {
      return {
        network: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [hrmsPeaksCsv, hrmsPolarity, hrmsTolPpm, hrmsTolDa, hrmsExtendedAdducts]);

  const kmdEvaluation = useMemo(() => {
    try {
      const peaks = parseMsPeakListCsv(kmdPeaksCsv);
      const analysis: KendrickPolymerAnalysisResult = analyzeKendrickPolymerSeries(peaks, {
        baseUnit: kmdBaseUnit,
        kmdTolerancePpt: kmdTolPpt,
        minSeriesLength: Math.max(2, Math.round(kmdMinSeriesLen)),
        adductMass: kmdAdductMass,
        signConvention: kmdSignConvention,
      });
      return { analysis, error: null as string | null };
    } catch (err) {
      return {
        analysis: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [kmdPeaksCsv, kmdBaseUnit, kmdTolPpt, kmdMinSeriesLen, kmdAdductMass, kmdSignConvention]);

  const microplateEvaluation = useMemo(() => {
    try {
      const plateGridMap = plateGridRawText.trim()
        ? parse96WellGrid(plateGridRawText)
        : null;
      const blankWells = plateBlankText.trim()
        ? parseInlineWellReadings(plateBlankText, plateGridMap)
        : undefined;
      const radicalControlWells = plateRadicalCtrlText.trim()
        ? parseInlineWellReadings(plateRadicalCtrlText, plateGridMap)
        : undefined;
      const standards = plateStandardsCsv.trim()
        ? parseMicroplateStandardsCsv(plateStandardsCsv, plateGridMap)
        : undefined;
      const samples = parseMicroplateSamplesCsv(plateSamplesCsv, plateGridMap);

      const result: MicroplateAssayResult = quantifyMicroplateAssay({
        assayType: plateAssayType,
        blankWells,
        radicalControlWells,
        standards,
        samples,
        options: {
          curveModel: plateCurveModel,
          maxCvPercent: plateMaxCvPct,
          maxSignalSaturation:
            ASSAY_PRESET_METADATA[plateAssayType].modality === "colorimetric"
              ? plateMaxOd
              : null,
        },
      });

      let radicalIc50: RadicalIc50Result | null = null;
      const stdInhPoints = result.standards
        .filter((s) => s.radicalInhibitionPercent !== undefined)
        .map((s) => ({
          concentration: s.nominalConcentration,
          inhibitionPercent: s.radicalInhibitionPercent!,
        }));
      if (stdInhPoints.length >= 2) {
        const minI = Math.min(...stdInhPoints.map((p) => p.inhibitionPercent));
        const maxI = Math.max(...stdInhPoints.map((p) => p.inhibitionPercent));
        if (minI <= 50 && maxI >= 50) {
          radicalIc50 = estimateRadicalScavengingIc50(stdInhPoints);
        }
      }

      return { result, radicalIc50, error: null as string | null };
    } catch (err) {
      return {
        result: null,
        radicalIc50: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    plateAssayType,
    plateCurveModel,
    plateBlankText,
    plateRadicalCtrlText,
    plateStandardsCsv,
    plateSamplesCsv,
    plateGridRawText,
    plateMaxCvPct,
    plateMaxOd,
  ]);

  // ---------------------------------------------------------------------------
  // Preset Loaders
  // ---------------------------------------------------------------------------

  const loadDosePreset = (key: keyof typeof DOSE_PRESETS) => {
    const p = DOSE_PRESETS[key];
    setDoseCsv(p.csv);
    setDoseUnit(p.unit);
    setDoseYLabel(p.yLabel);
    setSubstrateConc(p.substrateConc);
    setMichaelisKm(p.km);
    setKiMechanism(p.mechanism);
    setKiAlpha(p.alpha);
    setDm1(p.dm1);
    setM1(p.m1);
    setDm2(p.dm2);
    setM2(p.m2);
    setComboDose1(p.dose1);
    setComboDose2(p.dose2);
    setComboFa(p.fa);
    setChouExclusivity(p.exclusivity);
  };

  const loadItcPreset = (key: keyof typeof ITC_PRESETS) => {
    const p = ITC_PRESETS[key];
    setItcInputMode("isotherm");
    setItcMacromoleculeUm(p.macromoleculeConcUm);
    setItcTempC(p.temperatureC);
    setItcUseFixedN(p.useFixedN);
    setItcFixedN(p.fixedN);
    setItcCsv(p.csv);
  };

  const loadPeptidePreset = (key: keyof typeof PEPTIDE_PRESETS) => {
    const p = PEPTIDE_PRESETS[key];
    setPeptideSeq(p.sequence);
    setNTermOverride("auto");
    setCTermOverride("auto");
    setPkaScale(p.pKaScale);
    setReferencePh(p.referencePh);
    setAssumeDisulfides(p.assumeDisulfides);
    setMs2PeaksCsv(p.ms2Csv);
  };

  const loadPrimerPreset = (key: keyof typeof PRIMER_PRESETS) => {
    const p = PRIMER_PRESETS[key];
    setFwdPrimer(p.forward);
    setRevPrimer(p.reverse);
    setOligoConcNm(p.oligoConcNm);
    setNaMm(p.naMm);
    setMgMm(p.mgMm);
    setDntpMm(p.dntpMm);
    setSaltCorrection(p.saltCorrection);
    setPcrRxnCount(p.reactionCount);
    setPcrRxnVolUl(p.reactionVolumeUl);
    setPcrOveragePct(p.overagePercent);
    setPcrDmsoUl(p.dmsoPercentVolumeUl);
  };

  const loadMicroplatePreset = (key: keyof typeof MICROPLATE_PRESETS) => {
    const p = MICROPLATE_PRESETS[key];
    setPlateAssayType(p.assayType);
    setPlateCurveModel(p.curveModel);
    setPlateBlankText(p.blankWellsText);
    setPlateRadicalCtrlText(p.radicalControlText);
    setPlateStandardsCsv(p.standardsCsv);
    setPlateSamplesCsv(p.samplesCsv);
    setPlateGridRawText("");
  };

  const SUB_TABS: ReadonlyArray<{ id: BioAssaySubTab; label: string; badge: string }> = [
    { id: "dose-synergy", label: "4PL IC50/EC50, Ki & Synergy CI", badge: "Pharmacology" },
    { id: "itc-wiseman", label: "ITC Wiseman Binding Isotherm", badge: "Calorimetry" },
    { id: "peptide-ms2", label: "Peptide pI / ε280 & MS/MS b/y", badge: "Proteomics" },
    { id: "primer-pcr", label: "Primer SantaLucia Tm & PCR Mix", badge: "MolBio" },
    { id: "hrms-kmd-plate", label: "HRMS Network, KMD & 96-Well Plate", badge: "HRMS & Plate" },
  ];

  return (
    <section
      className={`bio-assay-ms-workbench ${className}`.trim()}
      style={GLASS_CARD_STYLE}
      aria-label="Chemical Biology, Bioassay & Mass Spectrometry Network Workbench"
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
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 30,
              height: 30,
              borderRadius: 9,
              background: "linear-gradient(135deg, #2563eb 0%, #3b82f6 100%)",
              color: "#ffffff",
              fontWeight: 700,
              fontSize: 13,
              boxShadow: "0 4px 10px rgba(37,99,235,0.25)",
            }}
          >
            CB
          </span>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              Chemical Biology, Bioassay &amp; Mass Spectrometry Network Workbench
            </div>
            <div style={{ fontSize: 12, color: "#475569" }}>
              4PL Dose-Response &amp; Chou-Talalay CI · ITC Wiseman Thermodynamics · Peptide MS/MS b/y · SantaLucia PCR · HRMS Adduct/KMD &amp; 96-Well QC
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          style={{
            padding: "6px 14px",
            borderRadius: 999,
            border: "1px solid rgba(37,99,235,0.24)",
            background: isOpen ? "rgba(37,99,235,0.10)" : "#2563eb",
            color: isOpen ? "#1d4ed8" : "#ffffff",
            fontWeight: 600,
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          {isOpen ? "Collapse Workbench" : "Expand Workbench"}
        </button>
      </div>

      {isOpen && (
        <div style={{ marginTop: 14 }}>
          {/* Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="Bioassay and Mass Spectrometry Sub-tabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
              paddingBottom: 12,
              borderBottom: "1px solid rgba(37,99,235,0.12)",
              marginBottom: 14,
            }}
          >
            {SUB_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  style={{
                    padding: "7px 13px",
                    borderRadius: 999,
                    border: active
                      ? "1px solid #2563eb"
                      : "1px solid rgba(37,99,235,0.18)",
                    background: active
                      ? "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)"
                      : "rgba(255,255,255,0.85)",
                    color: active ? "#ffffff" : "#1e3a8a",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    boxShadow: active ? "0 4px 12px rgba(37,99,235,0.22)" : "none",
                  }}
                >
                  <span>{tab.label}</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: "1px 6px",
                      borderRadius: 999,
                      background: active ? "rgba(255,255,255,0.22)" : "rgba(37,99,235,0.09)",
                      color: active ? "#ffffff" : "#2563eb",
                    }}
                  >
                    {tab.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ================================================================
              SUB-TAB 1: 4PL IC50/EC50, Cheng-Prusoff Ki & Chou-Talalay CI
             ================================================================ */}
          {activeTab === "dose-synergy" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  1-Click Bioassay Presets:
                </span>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadDosePreset("gefitinib")}
                >
                  Gefitinib EGFR Kinase + Synergy
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadDosePreset("gpcrAgonist")}
                >
                  GPCR Agonist cAMP (EC50)
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadDosePreset("allostericMixed")}
                >
                  Cooperative Mixed Inhibitor
                </button>
              </div>

              {doseEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220,38,38,0.3)",
                    background: "rgba(254,242,242,0.92)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  {doseEvaluation.error}
                </div>
              )}

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 14,
                }}
              >
                {/* 4PL CSV Input & Options */}
                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    1. 4PL Dose-Response Curve Data (CSV / TSV)
                  </div>
                  <textarea
                    aria-label="Dose-Response CSV Data"
                    rows={9}
                    style={TEXTAREA_STYLE}
                    value={doseCsv}
                    onChange={(e) => setDoseCsv(e.target.value)}
                  />
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr 1fr",
                      gap: 8,
                      marginTop: 8,
                    }}
                  >
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Conc. Unit
                      <input
                        type="text"
                        style={INPUT_STYLE}
                        value={doseUnit}
                        onChange={(e) => setDoseUnit(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Response Axis
                      <input
                        type="text"
                        style={INPUT_STYLE}
                        value={doseYLabel}
                        onChange={(e) => setDoseYLabel(e.target.value)}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Abs. Target Y
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={targetResp}
                        onChange={(e) => setTargetResp(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </div>

                {/* Cheng-Prusoff Ki & Chou-Talalay CI Form */}
                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    2. Cheng-Prusoff Ki &amp; Chou-Talalay Synergy CI
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 8,
                      marginBottom: 10,
                    }}
                  >
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Mechanism
                      <select
                        style={INPUT_STYLE}
                        value={kiMechanism}
                        onChange={(e) => setKiMechanism(e.target.value as InhibitionMechanism)}
                      >
                        <option value="competitive">Competitive</option>
                        <option value="uncompetitive">Uncompetitive</option>
                        <option value="noncompetitive">Noncompetitive</option>
                        <option value="mixed">Mixed (α = Ki&apos;/Ki)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Substrate [S] / Km
                      <div style={{ display: "flex", gap: 4 }}>
                        <input
                          type="number"
                          aria-label="Substrate concentration"
                          style={INPUT_STYLE}
                          value={substrateConc}
                          onChange={(e) => setSubstrateConc(Number(e.target.value))}
                        />
                        <input
                          type="number"
                          aria-label="Michaelis Km"
                          style={INPUT_STYLE}
                          value={michaelisKm}
                          onChange={(e) => setMichaelisKm(Number(e.target.value))}
                        />
                      </div>
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569", display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={useFittedIc50ForKi}
                        onChange={(e) => setUseFittedIc50ForKi(e.target.checked)}
                      />
                      Use Fitted 4PL IC50
                    </label>
                    {!useFittedIc50ForKi ? (
                      <label style={{ fontSize: 11.5, color: "#475569" }}>
                        Manual IC50 ({doseUnit})
                        <input
                          type="number"
                          style={INPUT_STYLE}
                          value={manualIc50ForKi}
                          onChange={(e) => setManualIc50ForKi(Number(e.target.value))}
                        />
                      </label>
                    ) : kiMechanism === "mixed" ? (
                      <label style={{ fontSize: 11.5, color: "#475569" }}>
                        Mixed Factor α
                        <input
                          type="number"
                          step="0.1"
                          style={INPUT_STYLE}
                          value={kiAlpha}
                          onChange={(e) => setKiAlpha(Number(e.target.value))}
                        />
                      </label>
                    ) : (
                      <div />
                    )}
                  </div>

                  <div
                    style={{
                      borderTop: "1px solid rgba(37,99,235,0.12)",
                      paddingTop: 8,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 600, color: "#1e3a8a" }}>
                        Chou-Talalay Two-Drug Combination
                      </span>
                      {doseEvaluation.fit && (
                        <button
                          type="button"
                          style={{ ...PRESET_BTN_STYLE, padding: "2px 8px", fontSize: 11 }}
                          onClick={() => {
                            if (!doseEvaluation.fit) return;
                            const me = medianEffectParamsFrom4Pl(doseEvaluation.fit);
                            setDm1(Number(me.dm.toPrecision(4)));
                            setM1(Number(me.m.toPrecision(4)));
                          }}
                        >
                          Sync Drug 1 from 4PL
                        </button>
                      )}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Dm1
                        <input
                          type="number"
                          style={INPUT_STYLE}
                          value={dm1}
                          onChange={(e) => setDm1(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        m1
                        <input
                          type="number"
                          step="0.05"
                          style={INPUT_STYLE}
                          value={m1}
                          onChange={(e) => setM1(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Dm2
                        <input
                          type="number"
                          style={INPUT_STYLE}
                          value={dm2}
                          onChange={(e) => setDm2(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        m2
                        <input
                          type="number"
                          step="0.05"
                          style={INPUT_STYLE}
                          value={m2}
                          onChange={(e) => setM2(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Dose D1
                        <input
                          type="number"
                          style={INPUT_STYLE}
                          value={comboDose1}
                          onChange={(e) => setComboDose1(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Dose D2
                        <input
                          type="number"
                          style={INPUT_STYLE}
                          value={comboDose2}
                          onChange={(e) => setComboDose2(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Effect fa (0..1)
                        <input
                          type="number"
                          step="0.05"
                          style={INPUT_STYLE}
                          value={comboFa}
                          onChange={(e) => setComboFa(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Exclusivity
                        <select
                          style={INPUT_STYLE}
                          value={chouExclusivity}
                          onChange={(e) => setChouExclusivity(e.target.value as ChouExclusivity)}
                        >
                          <option value="mutually-exclusive">Exclusive</option>
                          <option value="mutually-non-exclusive">Non-Exclusive</option>
                        </select>
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* KPI Summary Cards & Dose-Response SVG */}
              {doseEvaluation.fit && doseEvaluation.kiResult && doseEvaluation.ciResult && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiMetric
                      label={doseEvaluation.fit.direction === "decreasing" ? "Relative IC50" : "Relative EC50"}
                      value={`${formatSci(doseEvaluation.fit.ic50)} ${doseUnit}`}
                      sub={`log10 = ${doseEvaluation.fit.log10Ic50.toFixed(3)} · Abs(${targetResp}) = ${
                        doseEvaluation.fit.absoluteIc50 !== null
                          ? `${formatSci(doseEvaluation.fit.absoluteIc50)} ${doseUnit}`
                          : "N/A"
                      }`}
                    />
                    <KpiMetric
                      label="Hill Slope & Asymptotes"
                      value={`h = ${doseEvaluation.fit.hillSlope.toFixed(3)}`}
                      sub={`Bottom ${doseEvaluation.fit.bottom.toFixed(1)} · Top ${doseEvaluation.fit.top.toFixed(1)}`}
                    />
                    <KpiMetric
                      label="4PL Goodness-of-Fit"
                      value={`R² = ${doseEvaluation.fit.rSquared.toFixed(4)}`}
                      sub={`RMSE = ${doseEvaluation.fit.rmse.toFixed(3)} (${doseEvaluation.fit.iterations} iter)`}
                      tone={doseEvaluation.fit.rSquared >= 0.98 ? "good" : "default"}
                    />
                    <KpiMetric
                      label={`Cheng-Prusoff Ki (${doseEvaluation.kiResult.mechanism})`}
                      value={`${formatSci(doseEvaluation.kiResult.ki)} ${doseUnit}`}
                      sub={`IC50/Ki = ${doseEvaluation.kiResult.ic50ToKiRatio.toFixed(2)}× · Occ = ${(
                        doseEvaluation.kiResult.substrateOccupancyFraction * 100
                      ).toFixed(1)}%`}
                    />
                    <KpiMetric
                      label="Chou-Talalay Combination Index"
                      value={`CI = ${doseEvaluation.ciResult.ci.toFixed(3)}`}
                      sub={`${doseEvaluation.ciResult.chouGrade} (${doseEvaluation.ciResult.interaction})`}
                      tone={
                        doseEvaluation.ciResult.interaction === "synergy"
                          ? "good"
                          : doseEvaluation.ciResult.interaction === "antagonism"
                            ? "warn"
                            : "default"
                      }
                    />
                    <KpiMetric
                      label="Dose-Reduction Index (DRI)"
                      value={`${formatSci(doseEvaluation.ciResult.dri1)}× / ${formatSci(doseEvaluation.ciResult.dri2)}×`}
                      sub={`Dx1=${formatSci(doseEvaluation.ciResult.dx1)}, Dx2=${formatSci(doseEvaluation.ciResult.dx2)}`}
                    />
                  </div>

                  <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                    <img
                      alt="4PL Semi-Log Dose-Response Curve"
                      src={svgToDataUri(doseEvaluation.svg)}
                      style={{ maxWidth: "100%", height: "auto", borderRadius: 8 }}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 2: ITC Wiseman Binding Isotherm (Ka, Kd, n, ΔH, ΔG, -TΔS)
             ================================================================ */}
          {activeTab === "itc-wiseman" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  1-Click ITC Calorimetry Presets:
                </span>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadItcPreset("ca2Sulfonamide")}
                >
                  CBS-II / CA-II (Optimal c ~ 40)
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadItcPreset("lowCFragment")}
                >
                  Weak Fragment (c = 2.0, Fixed n=1)
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadItcPreset("entropyDrivenSh2")}
                >
                  Entropy-Driven Endothermic (ΔH &gt; 0)
                </button>
              </div>

              {itcEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220,38,38,0.3)",
                    background: "rgba(254,242,242,0.92)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  {itcEvaluation.error}
                </div>
              )}

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 14,
                }}
              >
                <div style={SECTION_BOX_STYLE}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 8,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a" }}>
                      ITC Titration Data ({itcInputMode === "isotherm" ? "molarRatio, dQdXt_kJ" : "volume_uL, heat_uJ, blank_uJ"})
                    </span>
                    <select
                      aria-label="ITC Data Input Mode"
                      style={{ ...INPUT_STYLE, width: "auto" }}
                      value={itcInputMode}
                      onChange={(e) =>
                        setItcInputMode(e.target.value as "isotherm" | "raw-injections")
                      }
                    >
                      <option value="isotherm">Normalized Isotherm (Xr, kJ/mol)</option>
                      <option value="raw-injections">Raw Injection Train (uL, uJ)</option>
                    </select>
                  </div>

                  {itcInputMode === "isotherm" ? (
                    <textarea
                      aria-label="ITC Isotherm CSV"
                      rows={9}
                      style={TEXTAREA_STYLE}
                      value={itcCsv}
                      onChange={(e) => setItcCsv(e.target.value)}
                    />
                  ) : (
                    <>
                      <textarea
                        aria-label="Raw ITC Injections CSV"
                        rows={7}
                        style={TEXTAREA_STYLE}
                        value={itcRawCsv}
                        onChange={(e) => setItcRawCsv(e.target.value)}
                      />
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr auto",
                          gap: 8,
                          marginTop: 8,
                          alignItems: "end",
                        }}
                      >
                        <label style={{ fontSize: 11.5, color: "#475569" }}>
                          Cell V0 (uL)
                          <input
                            type="number"
                            style={INPUT_STYLE}
                            value={itcCellVolumeUl}
                            onChange={(e) => setItcCellVolumeUl(Number(e.target.value))}
                          />
                        </label>
                        <label style={{ fontSize: 11.5, color: "#475569" }}>
                          Syringe [X] (uM)
                          <input
                            type="number"
                            style={INPUT_STYLE}
                            value={itcSyringeConcUm}
                            onChange={(e) => setItcSyringeConcUm(Number(e.target.value))}
                          />
                        </label>
                        <label
                          style={{
                            fontSize: 11.5,
                            color: "#475569",
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                            paddingBottom: 6,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={itcDiscardFirst}
                            onChange={(e) => setItcDiscardFirst(e.target.checked)}
                          />
                          Drop Inj #1
                        </label>
                      </div>
                    </>
                  )}
                </div>

                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    Calorimeter Cell Parameters &amp; Wiseman c-Window Audit
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Cell Macromolecule [M]0 (uM)
                      <input
                        type="number"
                        step="1"
                        style={INPUT_STYLE}
                        value={itcMacromoleculeUm}
                        onChange={(e) => setItcMacromoleculeUm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Temperature (°C)
                      <input
                        type="number"
                        step="0.5"
                        style={INPUT_STYLE}
                        value={itcTempC}
                        onChange={(e) => setItcTempC(Number(e.target.value))}
                      />
                    </label>
                    <label
                      style={{
                        fontSize: 11.5,
                        color: "#475569",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={itcUseFixedN}
                        onChange={(e) => setItcUseFixedN(e.target.checked)}
                      />
                      Lock Stoichiometry n (Turnbull c&lt;5)
                    </label>
                    {itcUseFixedN && (
                      <label style={{ fontSize: 11.5, color: "#475569" }}>
                        Fixed n
                        <input
                          type="number"
                          step="0.1"
                          style={INPUT_STYLE}
                          value={itcFixedN}
                          onChange={(e) => setItcFixedN(Number(e.target.value))}
                        />
                      </label>
                    )}
                  </div>

                  {itcEvaluation.fit && (
                    <div
                      style={{
                        marginTop: 12,
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: itcEvaluation.fit.wisemanAudit.inOptimalWindow
                          ? "1px solid rgba(16,185,129,0.35)"
                          : "1px solid rgba(245,158,11,0.4)",
                        background: itcEvaluation.fit.wisemanAudit.inOptimalWindow
                          ? "rgba(236,253,245,0.85)"
                          : "rgba(255,251,235,0.9)",
                        fontSize: 12,
                        color: "#1e293b",
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>
                        Wiseman c = {itcEvaluation.fit.wisemanC.toFixed(2)} ({itcEvaluation.fit.wisemanAudit.regime}) ·{" "}
                        {itcEvaluation.fit.thermodynamics.drivingForce}
                      </div>
                      <div>{itcEvaluation.fit.wisemanAudit.recommendation}</div>
                      {itcEvaluation.fit.wisemanAudit.warnings.map((w, idx) => (
                        <div key={idx} style={{ color: "#b45309", marginTop: 4 }}>
                          • {w}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {itcEvaluation.fit && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiMetric
                      label="Affinity Ka / Kd"
                      value={
                        itcEvaluation.fit.Kd_uM >= 1
                          ? `Kd = ${itcEvaluation.fit.Kd_uM.toFixed(2)} uM`
                          : `Kd = ${itcEvaluation.fit.Kd_nM.toFixed(1)} nM`
                      }
                      sub={`Ka = ${itcEvaluation.fit.Ka.toExponential(2)} M⁻¹`}
                      tone="good"
                    />
                    <KpiMetric
                      label="Stoichiometry n & Wiseman c"
                      value={`n = ${itcEvaluation.fit.n.toFixed(3)}`}
                      sub={`c = ${itcEvaluation.fit.wisemanC.toFixed(1)} (target 5..500)`}
                      tone={itcEvaluation.fit.wisemanAudit.inOptimalWindow ? "good" : "warn"}
                    />
                    <KpiMetric
                      label="Binding Enthalpy ΔH°"
                      value={`${itcEvaluation.fit.deltaH_kJ.toFixed(2)} kJ/mol`}
                      sub={`Q_dil = ${itcEvaluation.fit.dilutionHeat_kJ.toFixed(2)} kJ/mol`}
                    />
                    <KpiMetric
                      label="Gibbs Free Energy ΔG°"
                      value={`${itcEvaluation.fit.deltaG_kJ.toFixed(2)} kJ/mol`}
                      sub={`T = ${itcEvaluation.fit.temperature_K.toFixed(2)} K`}
                    />
                    <KpiMetric
                      label="Entropic Term -TΔS°"
                      value={`${itcEvaluation.fit.minusTDeltaS_kJ.toFixed(2)} kJ/mol`}
                      sub={`ΔS° = ${itcEvaluation.fit.deltaS_JPerMolK.toFixed(1)} J/(mol·K)`}
                    />
                    <KpiMetric
                      label="Isotherm Fit Quality"
                      value={`R² = ${itcEvaluation.fit.rSquared.toFixed(4)}`}
                      sub={`RMSE = ${itcEvaluation.fit.rmse_kJ.toFixed(3)} kJ/mol`}
                    />
                  </div>

                  <div style={{ ...SECTION_BOX_STYLE, textAlign: "center" }}>
                    <img
                      alt="ITC Wiseman Binding Isotherm SVG"
                      src={svgToDataUri(itcEvaluation.svg)}
                      style={{ maxWidth: "100%", height: "auto", borderRadius: 8 }}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================================================================
              SUB-TAB 3: Peptide pI / ε280 & Tandem MS/MS b/y Fragment Matcher
             ================================================================ */}
          {activeTab === "peptide-ms2" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  1-Click Peptide &amp; MS/MS Presets:
                </span>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadPeptidePreset("phosphoKinase")}
                >
                  Phospho-Kinase Loop (Ac-…pS…C(Cam)…-NH2)
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadPeptidePreset("bsaTryptic")}
                >
                  BSA Tryptic QC (HLVDEPQNLIK)
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadPeptidePreset("disulfideOxytocin")}
                >
                  Disulfide Peptide (CYIQNCPLG-NH2)
                </button>
              </div>

              {peptideEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220,38,38,0.3)",
                    background: "rgba(254,242,242,0.92)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  {peptideEvaluation.error}
                </div>
              )}

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 14,
                }}
              >
                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    Peptide Sequence &amp; PTM / pKa Configuration
                  </div>
                  <label style={{ fontSize: 11.5, color: "#475569", display: "block", marginBottom: 8 }}>
                    1-Letter Sequence (supports Ac-, -NH2, pS/pT/pY, oxM, C(Cam))
                    <input
                      type="text"
                      aria-label="Peptide Sequence"
                      style={{ ...INPUT_STYLE, fontFamily: "ui-monospace, monospace" }}
                      value={peptideSeq}
                      onChange={(e) => setPeptideSeq(e.target.value)}
                    />
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      pKa Scale
                      <select
                        style={INPUT_STYLE}
                        value={pkaScale}
                        onChange={(e) => setPkaScale(e.target.value as PkaScale)}
                      >
                        <option value="emboss">EMBOSS</option>
                        <option value="bjellqvist">Bjellqvist (ExPASy)</option>
                        <option value="lehninger">Lehninger</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Buffer Reference pH
                      <input
                        type="number"
                        step="0.1"
                        style={INPUT_STYLE}
                        value={referencePh}
                        onChange={(e) => setReferencePh(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      N-Terminus Override
                      <select
                        style={INPUT_STYLE}
                        value={nTermOverride}
                        onChange={(e) =>
                          setNTermOverride(e.target.value as "auto" | NTerminalModification)
                        }
                      >
                        <option value="auto">Auto from Sequence</option>
                        <option value="H">Free Amine (H-)</option>
                        <option value="Ac">Acetylated (Ac-)</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      C-Terminus Override
                      <select
                        style={INPUT_STYLE}
                        value={cTermOverride}
                        onChange={(e) =>
                          setCTermOverride(e.target.value as "auto" | CTerminalModification)
                        }
                      >
                        <option value="auto">Auto from Sequence</option>
                        <option value="OH">Free Acid (-OH)</option>
                        <option value="NH2">Amidated (-NH2)</option>
                      </select>
                    </label>
                  </div>
                  <label
                    style={{
                      fontSize: 11.5,
                      color: "#475569",
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      marginTop: 8,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={assumeDisulfides}
                      onChange={(e) => setAssumeDisulfides(e.target.checked)}
                    />
                    Include Cystine Disulfide (+125 M⁻¹cm⁻¹ per Cys pair) in ε280
                  </label>
                </div>

                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    Experimental Tandem MS/MS Peak List (m/z, intensity)
                  </div>
                  <textarea
                    aria-label="Measured MS/MS Fragment Peaks CSV"
                    rows={6}
                    style={TEXTAREA_STYLE}
                    value={ms2PeaksCsv}
                    onChange={(e) => setMs2PeaksCsv(e.target.value)}
                  />
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 8 }}>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Match Tolerance (ppm)
                      <input
                        type="number"
                        step="1"
                        style={INPUT_STYLE}
                        value={ms2TolPpm}
                        onChange={(e) => setMs2TolPpm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Min Window (Da)
                      <input
                        type="number"
                        step="0.005"
                        style={INPUT_STYLE}
                        value={ms2TolDa}
                        onChange={(e) => setMs2TolDa(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {peptideEvaluation.result && peptideEvaluation.matchSummary && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiMetric
                      label="Monoisotopic / Avg Mass"
                      value={`${peptideEvaluation.result.monoisotopicMass.toFixed(4)} Da`}
                      sub={`Avg ${peptideEvaluation.result.averageMass.toFixed(2)} Da · ${peptideEvaluation.result.formulaString}`}
                    />
                    <KpiMetric
                      label="Precursor [M+H]+ / [M+2H]2+"
                      value={`${peptideEvaluation.result.precursorIons[0]?.monoisotopicMz.toFixed(4) ?? "-"}`}
                      sub={`2+: ${peptideEvaluation.result.precursorIons[1]?.monoisotopicMz.toFixed(4) ?? "-"} · 3+: ${
                        peptideEvaluation.result.precursorIons[2]?.monoisotopicMz.toFixed(4) ?? "-"
                      }`}
                    />
                    <KpiMetric
                      label={`Isoelectric Point (${peptideEvaluation.result.pKaScale})`}
                      value={`pI = ${peptideEvaluation.result.isoelectricPoint.toFixed(2)}`}
                      sub={`Z(pH ${peptideEvaluation.result.referencePh}) = ${peptideEvaluation.result.netChargeAtReferencePh >= 0 ? "+" : ""}${peptideEvaluation.result.netChargeAtReferencePh.toFixed(2)}`}
                    />
                    <KpiMetric
                      label="Pace Extinction ε280"
                      value={`${peptideEvaluation.result.extinction280.epsilon280} M⁻¹cm⁻¹`}
                      sub={`A280(1 mg/mL) = ${peptideEvaluation.result.extinction280.a280PerMgMl.toFixed(3)} (${peptideEvaluation.result.extinction280.trpCount}W, ${peptideEvaluation.result.extinction280.tyrCount}Y)`}
                    />
                    <KpiMetric
                      label="GRAVY & Aliphatic Index"
                      value={`GRAVY ${peptideEvaluation.result.gravy.toFixed(2)}`}
                      sub={`Aliphatic = ${peptideEvaluation.result.aliphaticIndex.toFixed(1)} · ${peptideEvaluation.result.parsed.length} aa`}
                    />
                    <KpiMetric
                      label="MS/MS b/y Bond Coverage"
                      value={`${peptideEvaluation.matchSummary.sequenceCoveragePercent.toFixed(1)}%`}
                      sub={`${peptideEvaluation.matchSummary.matchedPeakCount}/${peptideEvaluation.matchSummary.hits.length} peaks · mean |ppm| = ${peptideEvaluation.matchSummary.meanAbsPpmError.toFixed(2)}`}
                      tone={peptideEvaluation.matchSummary.matchedPeakCount > 0 ? "good" : "default"}
                    />
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
                      gap: 14,
                    }}
                  >
                    {/* Theoretical b/y Cleavage Ladder */}
                    <div style={{ ...SECTION_BOX_STYLE, overflowX: "auto" }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                        Theoretical b/y Amide Bond Cleavage Ladder ({peptideEvaluation.result.parsed.annotatedSequence})
                      </div>
                      <table style={TABLE_STYLE}>
                        <thead>
                          <tr>
                            <th style={TH_STYLE}>Bond</th>
                            <th style={TH_STYLE}>b+ (mono)</th>
                            <th style={TH_STYLE}>b2+</th>
                            <th style={TH_STYLE}>Cleavage</th>
                            <th style={TH_STYLE}>y+ (mono)</th>
                            <th style={TH_STYLE}>y2+</th>
                          </tr>
                        </thead>
                        <tbody>
                          {peptideEvaluation.result.cleavageLadder.map((row) => {
                            const covered = peptideEvaluation.matchSummary!.coveredCleavageBonds.includes(
                              row.cleavageBondIndex,
                            );
                            return (
                              <tr
                                key={row.cleavageBondIndex}
                                style={{
                                  background: covered ? "rgba(220,252,231,0.45)" : undefined,
                                }}
                              >
                                <td style={TD_STYLE}>
                                  b{row.bIndex} / y{row.yIndex}
                                </td>
                                <td style={TD_STYLE}>{row.b1PlusMz.toFixed(4)}</td>
                                <td style={TD_STYLE}>{row.b2PlusMz.toFixed(4)}</td>
                                <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                                  {row.nTerminalResidue} | {row.cTerminalResidue}
                                </td>
                                <td style={TD_STYLE}>{row.y1PlusMz.toFixed(4)}</td>
                                <td style={TD_STYLE}>{row.y2PlusMz.toFixed(4)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Matched Experimental MS/MS Peaks */}
                    <div style={{ ...SECTION_BOX_STYLE, overflowX: "auto" }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                        Experimental MS/MS b/y Peak Assignments
                      </div>
                      <table style={TABLE_STYLE}>
                        <thead>
                          <tr>
                            <th style={TH_STYLE}>Obs m/z</th>
                            <th style={TH_STYLE}>Rel %</th>
                            <th style={TH_STYLE}>Ion</th>
                            <th style={TH_STYLE}>Calc m/z</th>
                            <th style={TH_STYLE}>ppm</th>
                            <th style={TH_STYLE}>Fragment</th>
                          </tr>
                        </thead>
                        <tbody>
                          {peptideEvaluation.matchSummary.hits.map((hit, idx) => (
                            <tr key={idx}>
                              <td style={TD_STYLE}>{hit.measuredMz.toFixed(4)}</td>
                              <td style={TD_STYLE}>{hit.relativeIntensity.toFixed(1)}%</td>
                              <td
                                style={{
                                  ...TD_STYLE,
                                  fontWeight: 700,
                                  color: hit.matchedIon
                                    ? hit.matchedIon.series === "b"
                                      ? "#1d4ed8"
                                      : "#047857"
                                    : "#94a3b8",
                                }}
                              >
                                {hit.matchedIon ? hit.matchedIon.label : "Unassigned"}
                              </td>
                              <td style={TD_STYLE}>
                                {hit.matchedIon ? hit.matchedIon.monoisotopicMz.toFixed(4) : "—"}
                              </td>
                              <td style={TD_STYLE}>
                                {hit.ppmError !== null
                                  ? `${hit.ppmError >= 0 ? "+" : ""}${hit.ppmError.toFixed(2)}`
                                  : "—"}
                              </td>
                              <td style={{ ...TD_STYLE, fontFamily: "ui-monospace, monospace" }}>
                                {hit.matchedIon ? hit.matchedIon.sequence : "—"}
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
              SUB-TAB 4: DNA Primer SantaLucia Tm, Hairpin/Dimer & PCR Mix
             ================================================================ */}
          {activeTab === "primer-pcr" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>
                  1-Click Primer &amp; PCR Presets:
                </span>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadPrimerPreset("gapdhOptimal")}
                >
                  GAPDH qPCR Pair (Optimal)
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadPrimerPreset("dimerHairpinRisk")}
                >
                  Dimer &amp; Hairpin Risk Pair
                </button>
                <button
                  type="button"
                  style={PRESET_BTN_STYLE}
                  onClick={() => loadPrimerPreset("gcRichDmsoPcr")}
                >
                  GC-Rich PCR + 5% DMSO (24 Rxns)
                </button>
              </div>

              {primerPcrEvaluation.error && (
                <div
                  role="alert"
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(220,38,38,0.3)",
                    background: "rgba(254,242,242,0.92)",
                    color: "#991b1b",
                    fontSize: 12.5,
                  }}
                >
                  {primerPcrEvaluation.error}
                </div>
              )}

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))",
                  gap: 14,
                }}
              >
                {/* Primer Pair & Ionic Conditions */}
                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    SantaLucia (1998) / Owczarzy (2008) Primer Pair Input
                  </div>
                  <label style={{ fontSize: 11.5, color: "#475569", display: "block", marginBottom: 8 }}>
                    Forward Primer (5&apos; → 3&apos;)
                    <input
                      type="text"
                      aria-label="Forward Primer Sequence"
                      style={{ ...INPUT_STYLE, fontFamily: "ui-monospace, monospace" }}
                      value={fwdPrimer}
                      onChange={(e) => setFwdPrimer(e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569", display: "block", marginBottom: 8 }}>
                    Reverse Primer (5&apos; → 3&apos;)
                    <input
                      type="text"
                      aria-label="Reverse Primer Sequence"
                      style={{ ...INPUT_STYLE, fontFamily: "ui-monospace, monospace" }}
                      value={revPrimer}
                      onChange={(e) => setRevPrimer(e.target.value)}
                    />
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      Primer (nM)
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={oligoConcNm}
                        onChange={(e) => setOligoConcNm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      Na+/K+ (mM)
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={naMm}
                        onChange={(e) => setNaMm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      Mg2+ (mM)
                      <input
                        type="number"
                        step="0.1"
                        style={INPUT_STYLE}
                        value={mgMm}
                        onChange={(e) => setMgMm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      dNTPs (mM)
                      <input
                        type="number"
                        step="0.1"
                        style={INPUT_STYLE}
                        value={dntpMm}
                        onChange={(e) => setDntpMm(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, marginTop: 8 }}>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      Salt Model
                      <select
                        style={INPUT_STYLE}
                        value={saltCorrection}
                        onChange={(e) => setSaltCorrection(e.target.value as SaltCorrectionMethod)}
                      >
                        <option value="owczarzy2008">Owczarzy 2008</option>
                        <option value="santalucia1998">SantaLucia 1998</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      Strand Mode
                      <select
                        style={INPUT_STYLE}
                        value={concMode}
                        onChange={(e) => setConcMode(e.target.value as ConcentrationMode)}
                      >
                        <option value="ct_over_4">CT / 4 (IDT)</option>
                        <option value="pcr_excess">PCR Excess</option>
                      </select>
                    </label>
                    <label style={{ fontSize: 11, color: "#475569" }}>
                      Mg Chelation
                      <select
                        style={INPUT_STYLE}
                        value={mgChelationMode}
                        onChange={(e) => setMgChelationMode(e.target.value as MgChelationMode)}
                      >
                        <option value="owczarzy_equilibrium">Ka=3e4 Equilibrium</option>
                        <option value="stoichiometric">Stoichiometric</option>
                      </select>
                    </label>
                  </div>
                </div>

                {/* PCR Master-Mix Form */}
                <div style={SECTION_BOX_STYLE}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                    PCR Master-Mix Recipe Parameters
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Reactions (N)
                      <input
                        type="number"
                        min={1}
                        style={INPUT_STYLE}
                        value={pcrRxnCount}
                        onChange={(e) => setPcrRxnCount(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Rxn Vol (uL)
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={pcrRxnVolUl}
                        onChange={(e) => setPcrRxnVolUl(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Overage (%)
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={pcrOveragePct}
                        onChange={(e) => setPcrOveragePct(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Buffer Stock (X)
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={pcrBufferStockX}
                        onChange={(e) => setPcrBufferStockX(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Primer Stock (uM)
                      <input
                        type="number"
                        style={INPUT_STYLE}
                        value={pcrPrimerStockUm}
                        onChange={(e) => setPcrPrimerStockUm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Primer Final (uM)
                      <input
                        type="number"
                        step="0.05"
                        style={INPUT_STYLE}
                        value={pcrPrimerFinalUm}
                        onChange={(e) => setPcrPrimerFinalUm(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      Template (uL/rxn)
                      <input
                        type="number"
                        step="0.5"
                        style={INPUT_STYLE}
                        value={pcrTemplateUl}
                        onChange={(e) => setPcrTemplateUl(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ fontSize: 11.5, color: "#475569" }}>
                      DMSO Add. (uL/rxn)
                      <input
                        type="number"
                        step="0.25"
                        style={INPUT_STYLE}
                        value={pcrDmsoUl}
                        onChange={(e) => setPcrDmsoUl(Number(e.target.value))}
                      />
                    </label>
                  </div>
                </div>
              </div>

              {primerPcrEvaluation.pairAudit && primerPcrEvaluation.masterMix && (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <KpiMetric
                      label="Forward Primer Tm"
                      value={`${primerPcrEvaluation.pairAudit.forward.tmCelsius.toFixed(2)} °C`}
                      sub={`${primerPcrEvaluation.pairAudit.forward.length} nt · ${primerPcrEvaluation.pairAudit.forward.gcPercent.toFixed(1)}% GC · ΔG37 ${primerPcrEvaluation.pairAudit.forward.deltaG37KcalPerMol.toFixed(1)}`}
                    />
                    <KpiMetric
                      label="Reverse Primer Tm"
                      value={`${primerPcrEvaluation.pairAudit.reverse.tmCelsius.toFixed(2)} °C`}
                      sub={`${primerPcrEvaluation.pairAudit.reverse.length} nt · ${primerPcrEvaluation.pairAudit.reverse.gcPercent.toFixed(1)}% GC · ΔG37 ${primerPcrEvaluation.pairAudit.reverse.deltaG37KcalPerMol.toFixed(1)}`}
                    />
                    <KpiMetric
                      label="Recommended Annealing Ta"
                      value={`${primerPcrEvaluation.pairAudit.recommendedAnnealingTempCelsius.toFixed(1)} °C`}
                      sub={`ΔTm = ${primerPcrEvaluation.pairAudit.tmDifferenceCelsius.toFixed(2)} °C · Free Mg²⁺ = ${primerPcrEvaluation.pairAudit.forward.freeMgMillimolar.toFixed(2)} mM`}
                      tone={primerPcrEvaluation.pairAudit.tmDifferenceCelsius <= 5 ? "good" : "warn"}
                    />
                    <KpiMetric
                      label="Cross-Dimer Audit"
                      value={`${primerPcrEvaluation.pairAudit.crossDimer.maxContiguousCrossDimerBp} bp (${primerPcrEvaluation.pairAudit.crossDimer.worstCrossDimerDeltaG37KcalPerMol} kcal/mol)`}
                      sub={`3'-Cross-Dimer: ${primerPcrEvaluation.pairAudit.crossDimer.threePrimeCrossDimerBp} bp`}
                      tone={primerPcrEvaluation.pairAudit.crossDimer.hasHighCrossDimerRisk ? "warn" : "good"}
                    />
                    <KpiMetric
                      label="Self-Dimer & Hairpin"
                      value={`Fwd ${primerPcrEvaluation.pairAudit.forward.selfDimer.maxContiguousDimerBp}bp / Rev ${primerPcrEvaluation.pairAudit.reverse.hairpin.maxStemBp}bp stem`}
                      sub={`3'-Clamp: Fwd ${primerPcrEvaluation.pairAudit.forward.threePrimeClamp.status}, Rev ${primerPcrEvaluation.pairAudit.reverse.threePrimeClamp.status}`}
                      tone={
                        primerPcrEvaluation.pairAudit.forward.selfDimer.hasHighDimerRisk ||
                        primerPcrEvaluation.pairAudit.reverse.hairpin.hasStableHairpin
                          ? "warn"
                          : "good"
                      }
                    />
                    <KpiMetric
                      label="Master-Mix Aliquot"
                      value={`${primerPcrEvaluation.masterMix.masterMixAliquotPerTubeUl.toFixed(2)} uL / tube`}
                      sub={`Total MM: ${primerPcrEvaluation.masterMix.totalMasterMixVolumeUl.toFixed(1)} uL (${primerPcrEvaluation.masterMix.scaleFactor.toFixed(2)}×)`}
                    />
                  </div>

                  {/* Warnings Banner if any */}
                  {(primerPcrEvaluation.pairAudit.pairWarnings.length > 0 ||
                    primerPcrEvaluation.pairAudit.forward.warnings.length > 0 ||
                    primerPcrEvaluation.pairAudit.reverse.warnings.length > 0) && (
                    <div
                      style={{
                        padding: "10px 12px",
                        borderRadius: 10,
                        border: "1px solid rgba(245,158,11,0.38)",
                        background: "rgba(255,251,235,0.9)",
                        fontSize: 12,
                        color: "#92400e",
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>
                        Secondary Structure &amp; Primer Design Audit Findings:
                      </div>
                      {[
                        ...primerPcrEvaluation.pairAudit.pairWarnings,
                        ...primerPcrEvaluation.pairAudit.forward.warnings.map((w) => `[Forward] ${w}`),
                        ...primerPcrEvaluation.pairAudit.reverse.warnings.map((w) => `[Reverse] ${w}`),
                      ].map((msg, idx) => (
                        <div key={idx}>• {msg}</div>
                      ))}
                    </div>
                  )}

                  {/* PCR Master-Mix Table */}
                  <div style={{ ...SECTION_BOX_STYLE, overflowX: "auto" }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: "#1e3a8a", marginBottom: 8 }}>
                      PCR Master-Mix Pipetting Schedule ({primerPcrEvaluation.masterMix.reactionCount} tubes ×{" "}
                      {primerPcrEvaluation.masterMix.reactionVolumeUl} uL, +{primerPcrEvaluation.masterMix.overagePercent}% overage)
                    </div>
                    <table style={TABLE_STYLE}>
                      <thead>
                        <tr>
                          <th style={TH_STYLE}>Reagent Component</th>
                          <th style={TH_STYLE}>Stock</th>
                          <th style={TH_STYLE}>Final</th>
                          <th style={TH_STYLE}>1× Rxn (uL)</th>
                          <th style={TH_STYLE}>Master Mix (uL)</th>
                          <th style={TH_STYLE}>Dispense Mode</th>
                        </tr>
                      </thead>
                      <tbody>
                        {primerPcrEvaluation.masterMix.rows.map((row) => (
                          <tr key={row.component}>
                            <td style={{ ...TD_STYLE, fontWeight: 600 }}>{row.component}</td>
                            <td style={TD_STYLE}>{row.stockConcentrationLabel}</td>
                            <td style={TD_STYLE}>{row.finalConcentrationLabel}</td>
                            <td style={TD_STYLE}>{row.volumePerReactionUl.toFixed(2)}</td>
                            <td style={{ ...TD_STYLE, fontWeight: 700, color: "#1d4ed8" }}>
                              {row.includeInMasterMix
                                ? row.masterMixVolumeUl.toFixed(2)
                                : `${row.volumePerReactionUl.toFixed(2)} × ${primerPcrEvaluation.masterMix!.reactionCount}`}
                            </td>
                            <td style={TD_STYLE}>
                              {row.includeInMasterMix ? "Shared Master Mix" : "Per-Tube Addition"}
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
              SUB-TAB 5: HRMS Adduct/Loss Network, Polymer KMD & 96-Well Plate
             ================================================================ */}
          {activeTab === "hrms-kmd-plate" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              {/* ---- Part 5A: HRMS Adduct & Neutral-Loss Difference Network ---- */}
              <div style={SECTION_BOX_STYLE}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "#1e3a8a" }}>
                    5A. HRMS Pairwise Adduct &amp; Neutral-Loss Difference Network
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      style={PRESET_BTN_STYLE}
                      onClick={() => {
                        setHrmsPolarity("positive");
                        setHrmsPeaksCsv(buildBocGlycosideHrmsCsv());
                      }}
                    >
                      Boc-Glycoside ESI+ Network
                    </button>
                    <button
                      type="button"
                      style={PRESET_BTN_STYLE}
                      onClick={() => {
                        setHrmsPolarity("negative");
                        setHrmsPeaksCsv(buildSulfatedFlavonoidNegativeCsv());
                      }}
                    >
                      Sulfated Flavonoid ESI- (-SO3)
                    </button>
                  </div>
                </div>

                {hrmsEvaluation.error && (
                  <div role="alert" style={{ color: "#991b1b", fontSize: 12, marginBottom: 8 }}>
                    {hrmsEvaluation.error}
                  </div>
                )}

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: 12,
                  }}
                >
                  <div>
                    <textarea
                      aria-label="HRMS Peak List CSV"
                      rows={7}
                      style={TEXTAREA_STYLE}
                      value={hrmsPeaksCsv}
                      onChange={(e) => setHrmsPeaksCsv(e.target.value)}
                    />
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr 1fr auto",
                        gap: 6,
                        marginTop: 8,
                        alignItems: "end",
                      }}
                    >
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Polarity
                        <select
                          style={INPUT_STYLE}
                          value={hrmsPolarity}
                          onChange={(e) => setHrmsPolarity(e.target.value as MsPolarityMode)}
                        >
                          <option value="positive">ESI+</option>
                          <option value="negative">ESI-</option>
                          <option value="ei">EI (70 eV)</option>
                          <option value="both">Both</option>
                        </select>
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Tol (ppm)
                        <input
                          type="number"
                          style={INPUT_STYLE}
                          value={hrmsTolPpm}
                          onChange={(e) => setHrmsTolPpm(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Tol (Da)
                        <input
                          type="number"
                          step="0.001"
                          style={INPUT_STYLE}
                          value={hrmsTolDa}
                          onChange={(e) => setHrmsTolDa(Number(e.target.value))}
                        />
                      </label>
                      <label
                        style={{
                          fontSize: 11,
                          color: "#475569",
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                          paddingBottom: 6,
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={hrmsExtendedAdducts}
                          onChange={(e) => setHrmsExtendedAdducts(e.target.checked)}
                        />
                        Ext. Adducts
                      </label>
                    </div>
                  </div>

                  {hrmsEvaluation.network && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                          gap: 8,
                        }}
                      >
                        <KpiMetric
                          label="Consensus Neutral M"
                          value={
                            hrmsEvaluation.network.bestNeutralCandidate
                              ? `${hrmsEvaluation.network.bestNeutralCandidate.neutralMassDa.toFixed(4)} Da`
                              : "None"
                          }
                          sub={
                            hrmsEvaluation.network.bestNeutralCandidate
                              ? `${hrmsEvaluation.network.bestNeutralCandidate.adductLabels.join(", ")} (conf ${(
                                  hrmsEvaluation.network.bestNeutralCandidate.confidenceScore * 100
                                ).toFixed(1)}%)`
                              : "No multi-adduct cluster"
                          }
                          tone={hrmsEvaluation.network.bestNeutralCandidate ? "good" : "default"}
                        />
                        <KpiMetric
                          label="Adduct Pairs & Losses"
                          value={`${hrmsEvaluation.network.adductPairMatches.length} pairs · ${hrmsEvaluation.network.neutralLossMatches.length} losses`}
                          sub={`${hrmsEvaluation.network.neutralLossChains.length} multi-step fragmentation chains`}
                        />
                      </div>

                      <div style={{ overflowX: "auto", maxHeight: 195 }}>
                        <table style={TABLE_STYLE}>
                          <thead>
                            <tr>
                              <th style={TH_STYLE}>Transition</th>
                              <th style={TH_STYLE}>Neutral Loss</th>
                              <th style={TH_STYLE}>Δm/z</th>
                              <th style={TH_STYLE}>ppm</th>
                            </tr>
                          </thead>
                          <tbody>
                            {hrmsEvaluation.network.neutralLossMatches.slice(0, 8).map((nl, idx) => (
                              <tr key={idx}>
                                <td style={TD_STYLE}>
                                  {nl.precursorMz.toFixed(4)} → {nl.fragmentMz.toFixed(4)}
                                </td>
                                <td style={{ ...TD_STYLE, fontWeight: 600 }}>
                                  -{nl.lossId} ({nl.formula})
                                </td>
                                <td style={TD_STYLE}>{nl.observedLossDa.toFixed(4)} Da</td>
                                <td
                                  style={{
                                    ...TD_STYLE,
                                    color: nl.passesJournal5PpmRule ? "#047857" : "#b45309",
                                  }}
                                >
                                  {nl.ppmError >= 0 ? "+" : ""}
                                  {nl.ppmError.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* ---- Part 5B: Polymer Kendrick Mass Defect (KMD) & SVG ---- */}
              <div style={SECTION_BOX_STYLE}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "#1e3a8a" }}>
                    5B. Polymer &amp; PFAS Kendrick Mass Defect (KMD) Homologous Series Clustering
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      style={PRESET_BTN_STYLE}
                      onClick={() => {
                        setKmdBaseUnit("C2H4O");
                        setKmdAdductMass(22.98922);
                        setKmdPeaksCsv(buildPegDualSeriesKmdCsv());
                      }}
                    >
                      PEG + MeO-PEG [M+Na]+ (C2H4O)
                    </button>
                    <button
                      type="button"
                      style={PRESET_BTN_STYLE}
                      onClick={() => {
                        setKmdBaseUnit("CF2");
                        setKmdAdductMass(-1.00728);
                        setKmdPeaksCsv(buildPfasKmdCsv());
                      }}
                    >
                      PFAS Carboxylates [M-H]- (CF2)
                    </button>
                  </div>
                </div>

                {kmdEvaluation.error && (
                  <div role="alert" style={{ color: "#991b1b", fontSize: 12, marginBottom: 8 }}>
                    {kmdEvaluation.error}
                  </div>
                )}

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: 12,
                  }}
                >
                  <div>
                    <textarea
                      aria-label="Polymer KMD Peak List CSV"
                      rows={7}
                      style={TEXTAREA_STYLE}
                      value={kmdPeaksCsv}
                      onChange={(e) => setKmdPeaksCsv(e.target.value)}
                    />
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1.3fr 1fr 1fr 1fr",
                        gap: 6,
                        marginTop: 8,
                      }}
                    >
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Repeat Unit
                        <select
                          style={INPUT_STYLE}
                          value={kmdBaseUnit}
                          onChange={(e) =>
                            setKmdBaseUnit(e.target.value as PresetKendrickBaseUnitKey)
                          }
                        >
                          {(Object.keys(KENDRICK_BASE_UNITS) as PresetKendrickBaseUnitKey[]).map(
                            (unitKey) => (
                              <option key={unitKey} value={unitKey}>
                                {unitKey} ({KENDRICK_BASE_UNITS[unitKey].nominalMass})
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Tol (ppt)
                        <input
                          type="number"
                          step="0.5"
                          style={INPUT_STYLE}
                          value={kmdTolPpt}
                          onChange={(e) => setKmdTolPpt(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        Adduct (Da)
                        <input
                          type="number"
                          step="0.001"
                          style={INPUT_STYLE}
                          value={kmdAdductMass}
                          onChange={(e) => setKmdAdductMass(Number(e.target.value))}
                        />
                      </label>
                      <label style={{ fontSize: 11, color: "#475569" }}>
                        KMD Sign
                        <select
                          style={INPUT_STYLE}
                          value={kmdSignConvention}
                          onChange={(e) =>
                            setKmdSignConvention(e.target.value as KmdSignConvention)
                          }
                        >
                          <option value="NKM-KM">NKM - KM</option>
                          <option value="KM-NKM">KM - NKM</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  {kmdEvaluation.analysis && (
                    <div style={{ overflowX: "auto" }}>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
                          gap: 8,
                          marginBottom: 8,
                        }}
                      >
                        <KpiMetric
                          label="Homologous Series"
                          value={`${kmdEvaluation.analysis.summary.seriesCount} series`}
                          sub={`${kmdEvaluation.analysis.summary.clusteredPeaks}/${kmdEvaluation.analysis.summary.totalPeaks} peaks (${(
                            kmdEvaluation.analysis.summary.clusteredIntensityFraction * 100
                          ).toFixed(1)}% int.)`}
                          tone={kmdEvaluation.analysis.summary.seriesCount > 0 ? "good" : "default"}
                        />
                        {kmdEvaluation.analysis.series[0] && (
                          <KpiMetric
                            label="Dominant Series Mn / Mw / Đ"
                            value={`Mn ${kmdEvaluation.analysis.series[0].mn.toFixed(1)} Da`}
                            sub={`Mw ${kmdEvaluation.analysis.series[0].mw.toFixed(1)} · PDI = ${kmdEvaluation.analysis.series[0].pdi.toFixed(3)}`}
                          />
                        )}
                      </div>

                      <table style={TABLE_STYLE}>
                        <thead>
                          <tr>
                            <th style={TH_STYLE}>Series</th>
                            <th style={TH_STYLE}>DP n</th>
                            <th style={TH_STYLE}>End-Group</th>
                            <th style={TH_STYLE}>KMD (ppt)</th>
                            <th style={TH_STYLE}>Mn / Mw</th>
                            <th style={TH_STYLE}>PDI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {kmdEvaluation.analysis.series.map((ser) => (
                            <tr key={ser.seriesId}>
                              <td style={{ ...TD_STYLE, fontWeight: 700 }}>{ser.seriesId}</td>
                              <td style={TD_STYLE}>
                                {ser.minDegreeOfPolymerization}..{ser.maxDegreeOfPolymerization} ({ser.memberCount})
                              </td>
                              <td style={TD_STYLE}>{ser.endGroupMass.toFixed(3)} Da</td>
                              <td style={TD_STYLE}>{ser.meanKmdPpt.toFixed(1)}</td>
                              <td style={TD_STYLE}>
                                {ser.mn.toFixed(0)} / {ser.mw.toFixed(0)}
                              </td>
                              <td style={TD_STYLE}>{ser.pdi.toFixed(3)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {kmdEvaluation.analysis && (
                  <div style={{ marginTop: 12, textAlign: "center" }}>
                    <img
                      alt="Kendrick Mass Defect Polymer Bubble Plot"
                      src={svgToDataUri(kmdEvaluation.analysis.svg)}
                      style={{ maxWidth: "100%", height: "auto", borderRadius: 8 }}
                    />
                  </div>
                )}
              </div>

              {/* ---- Part 5C: 96-Well Colorimetric / Fluorometric Microplate Quantifier ---- */}
              <div style={SECTION_BOX_STYLE}>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: "#1e3a8a" }}>
                    5C. 96-Well Colorimetric &amp; Fluorometric Microplate Quantifier &amp; QC Auditor
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      style={PRESET_BTN_STYLE}
                      onClick={() => loadMicroplatePreset("bcaProteinQc")}
                    >
                      BCA Protein 562 nm + QC Flags
                    </button>
                    <button
                      type="button"
                      style={PRESET_BTN_STYLE}
                      onClick={() => loadMicroplatePreset("dpphAntioxidant")}
                    >
                      DPPH 517 nm Radical Scavenging + IC50
                    </button>
                  </div>
                </div>

                {microplateEvaluation.error && (
                  <div role="alert" style={{ color: "#991b1b", fontSize: 12, marginBottom: 8 }}>
                    {microplateEvaluation.error}
                  </div>
                )}

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Assay Preset
                    <select
                      style={INPUT_STYLE}
                      value={plateAssayType}
                      onChange={(e) => setPlateAssayType(e.target.value as MicroplateAssayType)}
                    >
                      <option value="Bradford">Bradford (595 nm)</option>
                      <option value="BCA">BCA (562 nm)</option>
                      <option value="DNS">DNS Sugar (540 nm)</option>
                      <option value="DPPH">DPPH Radical (517 nm)</option>
                      <option value="ABTS">ABTS Radical (734 nm)</option>
                      <option value="Fluorometric">Fluorometric (RFU)</option>
                      <option value="Custom">Custom</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Calibration Model
                    <select
                      style={INPUT_STYLE}
                      value={plateCurveModel}
                      onChange={(e) => setPlateCurveModel(e.target.value as StandardCurveModel)}
                    >
                      <option value="linear">Linear OLS</option>
                      <option value="quadratic">Quadratic Vandermonde</option>
                      <option value="4pl">4-Parameter Logistic (4PL)</option>
                      <option value="none">None (% Inhibition Only)</option>
                    </select>
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Blank Wells
                    <input
                      type="text"
                      aria-label="Microplate Blank Wells"
                      style={INPUT_STYLE}
                      value={plateBlankText}
                      onChange={(e) => setPlateBlankText(e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Radical Control Wells
                    <input
                      type="text"
                      aria-label="Radical Control Wells"
                      placeholder="Optional (e.g. A3:0.95|A4:0.96)"
                      style={INPUT_STYLE}
                      value={plateRadicalCtrlText}
                      onChange={(e) => setPlateRadicalCtrlText(e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Max Replicate CV (%)
                    <input
                      type="number"
                      style={INPUT_STYLE}
                      value={plateMaxCvPct}
                      onChange={(e) => setPlateMaxCvPct(Number(e.target.value))}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    OD Saturation Ceiling
                    <input
                      type="number"
                      step="0.1"
                      style={INPUT_STYLE}
                      value={plateMaxOd}
                      onChange={(e) => setPlateMaxOd(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
                    gap: 10,
                    marginBottom: 10,
                  }}
                >
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Calibration Standards (conc, label, Well:OD | Well:OD)
                    <textarea
                      aria-label="Microplate Standards CSV"
                      rows={5}
                      style={TEXTAREA_STYLE}
                      value={plateStandardsCsv}
                      onChange={(e) => setPlateStandardsCsv(e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Unknown Samples (sampleId, dilutionFactor, Well:OD | Well:OD)
                    <textarea
                      aria-label="Microplate Samples CSV"
                      rows={5}
                      style={TEXTAREA_STYLE}
                      value={plateSamplesCsv}
                      onChange={(e) => setPlateSamplesCsv(e.target.value)}
                    />
                  </label>
                  <label style={{ fontSize: 11.5, color: "#475569" }}>
                    Optional 8×12 Plate-Reader CSV/TSV Matrix (A..H × 1..12)
                    <textarea
                      aria-label="Optional 8x12 Plate Grid"
                      rows={5}
                      placeholder="Paste 8×12 plate reader block to reference bare well IDs like B1|B2..."
                      style={TEXTAREA_STYLE}
                      value={plateGridRawText}
                      onChange={(e) => setPlateGridRawText(e.target.value)}
                    />
                  </label>
                </div>

                {microplateEvaluation.result && (
                  <>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                        gap: 10,
                        marginBottom: 10,
                      }}
                    >
                      <KpiMetric
                        label="Standard Curve Fit"
                        value={
                          microplateEvaluation.result.standardCurve
                            ? `R² = ${microplateEvaluation.result.standardCurve.rSquared.toFixed(4)}`
                            : "Uncalibrated"
                        }
                        sub={
                          microplateEvaluation.result.standardCurve
                            ? microplateEvaluation.result.standardCurve.equationText
                            : `${microplateEvaluation.result.assayType} mode`
                        }
                        tone="good"
                      />
                      <KpiMetric
                        label="ICH Q2(R2) LOD / LOQ"
                        value={
                          microplateEvaluation.result.standardCurve?.lodConcentration !== undefined
                            ? `LOD ${formatSci(microplateEvaluation.result.standardCurve.lodConcentration)} ${microplateEvaluation.result.concentrationUnit}`
                            : "N/A"
                        }
                        sub={
                          microplateEvaluation.result.standardCurve?.loqConcentration !== undefined
                            ? `LOQ ${formatSci(microplateEvaluation.result.standardCurve.loqConcentration)} ${microplateEvaluation.result.concentrationUnit}`
                            : `Blank Mean = ${microplateEvaluation.result.blankMeanSubtracted.toFixed(3)}`
                        }
                      />
                      <KpiMetric
                        label="96-Well QC Audit"
                        value={`${microplateEvaluation.result.qcSummary.totalWellsAnalyzed} wells analyzed`}
                        sub={`High-CV: ${microplateEvaluation.result.qcSummary.highCvOutlierWellIds.join(", ") || "None"} · Sat: ${
                          microplateEvaluation.result.qcSummary.saturatedWellIds.join(", ") || "None"
                        }`}
                        tone={
                          microplateEvaluation.result.qcSummary.warnings.length > 0 ? "warn" : "good"
                        }
                      />
                      {microplateEvaluation.radicalIc50 && (
                        <KpiMetric
                          label="Antioxidant Scavenging IC50"
                          value={`${formatSci(microplateEvaluation.radicalIc50.ic50)} ${microplateEvaluation.result.concentrationUnit}`}
                          sub={`Method: ${microplateEvaluation.radicalIc50.method}`}
                          tone="good"
                        />
                      )}
                    </div>

                    <div style={{ overflowX: "auto" }}>
                      <table style={TABLE_STYLE}>
                        <thead>
                          <tr>
                            <th style={TH_STYLE}>Sample ID</th>
                            <th style={TH_STYLE}>Net Mean</th>
                            <th style={TH_STYLE}>CV %</th>
                            <th style={TH_STYLE}>DF</th>
                            <th style={TH_STYLE}>
                              Corrected Conc ({microplateEvaluation.result.concentrationUnit})
                            </th>
                            <th style={TH_STYLE}>% Radical Inh.</th>
                            <th style={TH_STYLE}>Range &amp; QC Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {microplateEvaluation.result.samples.map((s) => (
                            <tr key={s.sampleId}>
                              <td style={{ ...TD_STYLE, fontWeight: 700 }}>{s.sampleId}</td>
                              <td style={TD_STYLE}>{s.netMean.toFixed(3)}</td>
                              <td
                                style={{
                                  ...TD_STYLE,
                                  color: s.highCvFlag ? "#b45309" : "#1e293b",
                                  fontWeight: s.highCvFlag ? 700 : 400,
                                }}
                              >
                                {s.cvPercent.toFixed(1)}%
                                {s.outlierWellIds.length > 0
                                  ? ` (${s.outlierWellIds.join(",")})`
                                  : ""}
                              </td>
                              <td style={TD_STYLE}>{s.dilutionFactor}×</td>
                              <td style={{ ...TD_STYLE, fontWeight: 700 }}>
                                {s.dilutionCorrectedConcentration !== undefined
                                  ? `${formatSci(s.dilutionCorrectedConcentration)}${
                                      s.dilutionCorrectedSd !== undefined
                                        ? ` ± ${formatSci(s.dilutionCorrectedSd)}`
                                        : ""
                                    }`
                                  : "Saturated / Out"}
                              </td>
                              <td style={TD_STYLE}>
                                {s.radicalInhibitionPercent !== undefined
                                  ? `${s.radicalInhibitionPercent.toFixed(1)}%`
                                  : "—"}
                              </td>
                              <td
                                style={{
                                  ...TD_STYLE,
                                  color: s.requiresDilution || s.highCvFlag ? "#b45309" : "#047857",
                                  fontWeight: 600,
                                }}
                              >
                                {s.rangeStatus}
                                {s.recommendedAdditionalDilutionFactor !== undefined
                                  ? ` → Dilute +${s.recommendedAdditionalDilutionFactor}× (total ${s.suggestedTotalDilutionFactor}×)`
                                  : ""}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default BioAssayAndMsPanel;
