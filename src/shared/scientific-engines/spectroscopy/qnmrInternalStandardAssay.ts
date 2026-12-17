/**
 * Quantitative NMR (qNMR) Absolute Purity & In-Situ Molar Yield Engine.
 *
 * Implements metrological internal-standard 1H qNMR calculations (USP <761>,
 * ISO 24583, Pauli et al. J. Med. Chem. 2014):
 *   - Built-in certified reference standards (CRMs / internal calibrants):
 *       1. 1,3,5-trimethoxybenzene (TMB, C9H12O3, MW 168.19 g/mol)
 *       2. maleic acid (C4H4O4, MW 116.07 g/mol)
 *       3. dimethyl sulfone (DMSO2 / MSM, C2H6O2S, MW 94.13 g/mol)
 *       4. dibromomethane (CH2Br2, MW 173.83 g/mol, rho 2.497 g/mL)
 *       5. mesitylene (1,3,5-trimethylbenzene, C9H12, MW 120.19 g/mol, rho 0.864 g/mL)
 *   - Absolute mass purity:
 *       P_x = (I_x / I_std) * (N_std / N_x) * (MW_x / MW_std) * (m_std / m_sample) * P_std
 *   - In-situ reaction molar yield (% vs. limiting substrate / theoretical product mmol)
 *   - Multi-reporter-proton sample standard deviation, SEM, and RSD% consistency audit
 *   - Bloch / Ernst steady-state longitudinal spin-lattice relaxation (5 * T1) recycle-delay audit
 *
 * Strictly self-contained pure TypeScript module with zero external dependencies.
 */

export type QnmrStandardId =
  | "1,3,5-trimethoxybenzene"
  | "maleic acid"
  | "dimethyl sulfone"
  | "dibromomethane"
  | "mesitylene";

export type QnmrStandardPhase = "solid" | "liquid";

export interface QnmrStandardSignalSpec {
  readonly key: string;
  readonly label: string;
  readonly protonCount: number;
  readonly typicalT1Seconds: number;
  readonly shiftCdcl3Ppm?: number;
  readonly shiftDmsoD6Ppm?: number;
  readonly shiftD2oPpm?: number;
}

export interface QnmrReferenceStandardSpec {
  readonly id: QnmrStandardId;
  readonly name: string;
  readonly casNumber: string;
  readonly formula: string;
  readonly molecularWeightGPerMol: number;
  readonly defaultPurityPercent: number;
  readonly phase: QnmrStandardPhase;
  readonly densityGPerMl?: number;
  readonly defaultSignalKey: string;
  readonly signals: Readonly<Record<string, QnmrStandardSignalSpec>>;
  readonly compatibleSolvents: ReadonlyArray<string>;
  readonly aliases: ReadonlyArray<string>;
}

export const QNMR_MICRO_WEIGHING_THRESHOLD_MG = 2.0;
export const QNMR_DEFAULT_MAX_RSD_PERCENT = 2.0;
export const QNMR_CRM_GRADE_RSD_PERCENT = 1.0;
export const QNMR_OVER_100_TOLERANCE_PERCENT = 102.0;
export const QNMR_MIN_INTEGRAL_RATIO = 0.05;
export const QNMR_MAX_INTEGRAL_RATIO = 20.0;
export const QNMR_REQUIRED_T1_MULTIPLIER = 5.0;
export const QNMR_METROLOGICAL_T1_MULTIPLIER = 7.0;

export const QNMR_CERTIFIED_STANDARDS: Readonly<
  Record<QnmrStandardId, QnmrReferenceStandardSpec>
> = Object.freeze({
  "1,3,5-trimethoxybenzene": {
    id: "1,3,5-trimethoxybenzene",
    name: "1,3,5-Trimethoxybenzene",
    casNumber: "621-23-8",
    formula: "C9H12O3",
    molecularWeightGPerMol: 168.19,
    defaultPurityPercent: 99.9,
    phase: "solid",
    defaultSignalKey: "aromatic_3H",
    signals: Object.freeze({
      aromatic_3H: Object.freeze({
        key: "aromatic_3H",
        label: "Ar-H singlet (3H)",
        protonCount: 3,
        typicalT1Seconds: 3.2,
        shiftCdcl3Ppm: 6.09,
        shiftDmsoD6Ppm: 6.09,
      }),
      methoxy_9H: Object.freeze({
        key: "methoxy_9H",
        label: "OCH3 singlet (9H)",
        protonCount: 9,
        typicalT1Seconds: 2.1,
        shiftCdcl3Ppm: 3.77,
        shiftDmsoD6Ppm: 3.72,
      }),
    }),
    compatibleSolvents: Object.freeze([
      "CDCl3",
      "DMSO-d6",
      "CD3CN",
      "CD3OD",
      "acetone-d6",
      "C6D6",
    ]),
    aliases: Object.freeze([
      "1,3,5-trimethoxybenzene",
      "tmb",
      "1,3,5-tmb",
      "trimethoxybenzene",
      "621-23-8",
    ]),
  },
  "maleic acid": {
    id: "maleic acid",
    name: "Maleic acid",
    casNumber: "110-16-7",
    formula: "C4H4O4",
    molecularWeightGPerMol: 116.07,
    defaultPurityPercent: 99.9,
    phase: "solid",
    defaultSignalKey: "vinyl_2H",
    signals: Object.freeze({
      vinyl_2H: Object.freeze({
        key: "vinyl_2H",
        label: "CH=CH singlet (2H)",
        protonCount: 2,
        typicalT1Seconds: 4.2,
        shiftDmsoD6Ppm: 6.28,
        shiftD2oPpm: 6.35,
      }),
    }),
    compatibleSolvents: Object.freeze([
      "D2O",
      "DMSO-d6",
      "CD3OD",
      "acetone-d6",
    ]),
    aliases: Object.freeze([
      "maleic acid",
      "maleic_acid",
      "maleic-acid",
      "cis-butenedioic acid",
      "110-16-7",
    ]),
  },
  "dimethyl sulfone": {
    id: "dimethyl sulfone",
    name: "Dimethyl sulfone",
    casNumber: "67-71-0",
    formula: "C2H6O2S",
    molecularWeightGPerMol: 94.13,
    defaultPurityPercent: 99.9,
    phase: "solid",
    defaultSignalKey: "methyl_6H",
    signals: Object.freeze({
      methyl_6H: Object.freeze({
        key: "methyl_6H",
        label: "(CH3)2SO2 singlet (6H)",
        protonCount: 6,
        typicalT1Seconds: 2.5,
        shiftCdcl3Ppm: 3.0,
        shiftDmsoD6Ppm: 2.99,
        shiftD2oPpm: 3.15,
      }),
    }),
    compatibleSolvents: Object.freeze([
      "CDCl3",
      "DMSO-d6",
      "D2O",
      "CD3OD",
      "CD3CN",
    ]),
    aliases: Object.freeze([
      "dimethyl sulfone",
      "dimethyl_sulfone",
      "dimethyl-sulfone",
      "dimethylsulfone",
      "dmso2",
      "msm",
      "methylsulfonylmethane",
      "67-71-0",
    ]),
  },
  dibromomethane: {
    id: "dibromomethane",
    name: "Dibromomethane",
    casNumber: "74-95-3",
    formula: "CH2Br2",
    molecularWeightGPerMol: 173.83,
    defaultPurityPercent: 99.5,
    phase: "liquid",
    densityGPerMl: 2.497,
    defaultSignalKey: "methylene_2H",
    signals: Object.freeze({
      methylene_2H: Object.freeze({
        key: "methylene_2H",
        label: "CH2Br2 singlet (2H)",
        protonCount: 2,
        typicalT1Seconds: 5.2,
        shiftCdcl3Ppm: 4.93,
        shiftDmsoD6Ppm: 5.29,
      }),
    }),
    compatibleSolvents: Object.freeze([
      "CDCl3",
      "CD3CN",
      "DMSO-d6",
      "acetone-d6",
      "C6D6",
    ]),
    aliases: Object.freeze([
      "dibromomethane",
      "ch2br2",
      "methylene bromide",
      "methylene_bromide",
      "methylene dibromide",
      "74-95-3",
    ]),
  },
  mesitylene: {
    id: "mesitylene",
    name: "Mesitylene",
    casNumber: "108-67-8",
    formula: "C9H12",
    molecularWeightGPerMol: 120.19,
    defaultPurityPercent: 99.5,
    phase: "liquid",
    densityGPerMl: 0.864,
    defaultSignalKey: "aromatic_3H",
    signals: Object.freeze({
      aromatic_3H: Object.freeze({
        key: "aromatic_3H",
        label: "Ar-H singlet (3H)",
        protonCount: 3,
        typicalT1Seconds: 4.0,
        shiftCdcl3Ppm: 6.8,
        shiftDmsoD6Ppm: 6.76,
      }),
      methyl_9H: Object.freeze({
        key: "methyl_9H",
        label: "Ar-CH3 singlet (9H)",
        protonCount: 9,
        typicalT1Seconds: 2.8,
        shiftCdcl3Ppm: 2.28,
        shiftDmsoD6Ppm: 2.22,
      }),
    }),
    compatibleSolvents: Object.freeze([
      "CDCl3",
      "CD3CN",
      "DMSO-d6",
      "acetone-d6",
      "C6D6",
    ]),
    aliases: Object.freeze([
      "mesitylene",
      "1,3,5-trimethylbenzene",
      "trimethylbenzene",
      "108-67-8",
    ]),
  },
});

const STANDARD_ALIAS_INDEX: ReadonlyMap<string, QnmrReferenceStandardSpec> = (() => {
  const map = new Map<string, QnmrReferenceStandardSpec>();
  for (const spec of Object.values(QNMR_CERTIFIED_STANDARDS)) {
    map.set(spec.id.toLowerCase(), spec);
    for (const alias of spec.aliases) {
      map.set(alias.trim().toLowerCase(), spec);
    }
  }
  return map;
})();

/**
 * Returns all built-in certified reference standards for qNMR.
 */
export function listQnmrReferenceStandards(): ReadonlyArray<QnmrReferenceStandardSpec> {
  return Object.values(QNMR_CERTIFIED_STANDARDS);
}

/**
 * Resolves a built-in qNMR certified reference standard by canonical ID, name,
 * common abbreviation (`TMB`, `DMSO2`, `MSM`, `CH2Br2`), or CAS number.
 */
export function getQnmrReferenceStandard(
  idOrAlias: string,
): QnmrReferenceStandardSpec {
  const key = idOrAlias.trim().toLowerCase();
  const found = STANDARD_ALIAS_INDEX.get(key);
  if (!found) {
    const validIds = Object.keys(QNMR_CERTIFIED_STANDARDS).join(", ");
    throw new RangeError(
      `Unknown qNMR reference standard "${idOrAlias}". Supported built-in standards: ${validIds}.`,
    );
  }
  return found;
}

export interface SinglePeakQnmrPurityInput {
  /** Integrated peak area I_x of the analyte reporter resonance. */
  readonly analyteIntegral: number;
  /** Integrated peak area I_std of the internal standard resonance. */
  readonly standardIntegral: number;
  /** Number of equivalent protons N_x contributing to I_x. */
  readonly analyteProtonCount: number;
  /** Number of equivalent protons N_std contributing to I_std. */
  readonly standardProtonCount: number;
  /** Molecular weight MW_x of the analyte in g/mol. */
  readonly analyteMolecularWeightGPerMol: number;
  /** Molecular weight MW_std of the internal standard in g/mol. */
  readonly standardMolecularWeightGPerMol: number;
  /** Mass m_std of weighed (or volumetrically dispensed) internal standard in mg. */
  readonly standardMassMg: number;
  /** Mass m_sample of weighed analyte sample in mg. */
  readonly sampleMassMg: number;
  /** Certified purity P_std of the internal standard in % (default 100). */
  readonly standardPurityPercent?: number;
}

/**
 * Computes exact single-peak qNMR absolute mass purity (% w/w):
 *   P_x = (I_x / I_std) * (N_std / N_x) * (MW_x / MW_std) * (m_std / m_sample) * P_std
 */
export function computeSinglePeakQnmrPurityPercent(
  input: SinglePeakQnmrPurityInput,
): number {
  assertNonNegativeFinite(
    input.analyteIntegral,
    "analyteIntegral",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.standardIntegral,
    "standardIntegral",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.analyteProtonCount,
    "analyteProtonCount",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.standardProtonCount,
    "standardProtonCount",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.analyteMolecularWeightGPerMol,
    "analyteMolecularWeightGPerMol",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.standardMolecularWeightGPerMol,
    "standardMolecularWeightGPerMol",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.standardMassMg,
    "standardMassMg",
    "SinglePeakQnmrPurity",
  );
  assertPositiveFinite(
    input.sampleMassMg,
    "sampleMassMg",
    "SinglePeakQnmrPurity",
  );

  const pStd = input.standardPurityPercent ?? 100;
  assertPercentInZeroOpenToHundred(
    pStd,
    "standardPurityPercent",
    "SinglePeakQnmrPurity",
  );

  const px =
    (input.analyteIntegral / input.standardIntegral) *
    (input.standardProtonCount / input.analyteProtonCount) *
    (input.analyteMolecularWeightGPerMol /
      input.standardMolecularWeightGPerMol) *
    (input.standardMassMg / input.sampleMassMg) *
    pStd;

  return stabilizeFloat(px);
}

export interface QnmrInternalStandardInput {
  /**
   * Built-in certified reference standard identifier or alias
   * (`"1,3,5-trimethoxybenzene"`, `"maleic acid"`, `"dimethyl sulfone"`,
   * `"dibromomethane"`, `"mesitylene"`, `"TMB"`, `"DMSO2"`, `"CH2Br2"`, etc.).
   * Omit only when supplying a custom internal standard with explicit MW and protonCount.
   */
  readonly standardId?: QnmrStandardId | string;
  /** Optional display name for custom internal standards. */
  readonly name?: string;
  /**
   * Optional signal key on a multi-peak built-in standard
   * (e.g. `"aromatic_3H"` or `"methoxy_9H"` on `1,3,5-trimethoxybenzene`;
   * `"aromatic_3H"` or `"methyl_9H"` on `mesitylene`).
   */
  readonly signalKey?: string;
  /** Integrated peak area I_std of the internal standard reporter signal. */
  readonly integral: number;
  /** Weighed mass m_std of the internal standard in mg (mutually exclusive with volumeUl). */
  readonly massMg?: number;
  /**
   * Dispensed neat liquid volume V_std in uL (mutually exclusive with massMg).
   * Converted via m_std (mg) = volumeUl (uL) * densityGPerMl (g/mL).
   */
  readonly volumeUl?: number;
  /** Override or custom liquid density in g/mL (mg/uL). */
  readonly densityGPerMl?: number;
  /** Override or custom molecular weight MW_std in g/mol. */
  readonly molecularWeightGPerMol?: number;
  /** Override or custom equivalent proton count N_std. */
  readonly protonCount?: number;
  /** Certified mass purity P_std in % (0, 100]. Defaults to CRM spec (or 100 for custom). */
  readonly purityPercent?: number;
  /** Measured longitudinal relaxation time T1 of the standard signal in seconds. */
  readonly t1Seconds?: number;
  /** Optional observed chemical shift in ppm. */
  readonly chemicalShiftPpm?: number;
}

export interface QnmrReporterSignalInput {
  /** Human-readable assignment label, e.g. `"H-2 doublet"` or `"CHO singlet"`. */
  readonly label: string;
  /** Number of equivalent protons N_x represented by this resonance. */
  readonly protonCount: number;
  /** Integrated peak area I_x of this resonance. */
  readonly integral: number;
  /** Optional observed chemical shift in ppm. */
  readonly chemicalShiftPpm?: number;
  /** Optional spin-lattice relaxation time T1 of this proton resonance in seconds. */
  readonly t1Seconds?: number;
}

export interface QnmrAnalyteInput {
  /** Optional analyte or target product name. */
  readonly name?: string;
  /**
   * Molecular weight MW_x of the analyte in g/mol.
   * Required when `sampleMassMg` is provided for `massPurityPercent` calculation;
   * optional for pure molar-yield assays (enables `analytePureMassMg` when provided).
   */
  readonly molecularWeightGPerMol?: number;
  /**
   * Weighed sample mass m_sample in mg for absolute purity determination (% w/w).
   */
  readonly sampleMassMg?: number;
  /**
   * Limiting substrate molar amount in mmol for in-situ reaction yield calculation.
   * Theoretical product mmol = limitingSubstrateMmol * stoichiometricFactor.
   */
  readonly limitingSubstrateMmol?: number;
  /**
   * Stoichiometric molar ratio (nu_product / nu_limiting_substrate), default 1.0.
   */
  readonly stoichiometricFactor?: number;
  /**
   * Explicit theoretical maximum product amount in mmol (alternative to limitingSubstrateMmol).
   */
  readonly theoreticalProductMmol?: number;
  /**
   * Fraction of total sample or crude reaction mixture present with the internal standard
   * in (0, 1]. Defaults to 1.0 (whole sample / whole-pot internal standard addition).
   * Set to `V_aliquot / V_total` when m_std is spiked into only an aliquot of the batch.
   */
  readonly aliquotFraction?: number;
  /**
   * One or more independent, non-overlapping analyte reporter proton resonances.
   */
  readonly signals: ReadonlyArray<QnmrReporterSignalInput>;
  /**
   * Optional upper-bound analyte T1 in seconds if per-signal T1 values are not itemized.
   */
  readonly maxT1Seconds?: number;
}

export interface QnmrAcquisitionParameters {
  /** Pre-scan relaxation delay d1 in seconds (>= 0). */
  readonly relaxationDelayD1Seconds: number;
  /** FID acquisition time aq in seconds (>= 0, default 0). Total recycle time = d1 + aq. */
  readonly acquisitionTimeAqSeconds?: number;
  /** Excitation pulse flip angle alpha in degrees in (0, 90] (default 90). */
  readonly pulseFlipAngleDeg?: number;
  /** Number of accumulated transients NS (>= 1, optional). */
  readonly numberOfScans?: number;
  /** Number of steady-state dummy scans DS (>= 0, default 2 when numberOfScans is set). */
  readonly dummyScans?: number;
  /** Deuterated NMR solvent name (e.g. `"CDCl3"`, `"DMSO-d6"`, `"D2O"`). */
  readonly solvent?: string;
}

export interface QnmrAssayInput {
  readonly standard: QnmrInternalStandardInput;
  readonly analyte: QnmrAnalyteInput;
  readonly acquisition?: QnmrAcquisitionParameters;
  /**
   * Maximum acceptable RSD% across multiple reporter protons before flagging
   * co-resonating impurity overlap or differential relaxation (default 2.0%).
   */
  readonly maxAcceptableRsdPercent?: number;
}

export type QnmrWarningCode =
  | "recycle_delay_below_5t1"
  | "reporter_rsd_exceeded"
  | "purity_exceeds_100_percent"
  | "yield_exceeds_100_percent"
  | "micro_weighing_uncertainty"
  | "extreme_integral_ratio";

export interface QnmrDiagnosticWarning {
  readonly code: QnmrWarningCode;
  readonly message: string;
}

export interface ResolvedQnmrStandardSummary {
  readonly standardId?: QnmrStandardId;
  readonly name: string;
  readonly signalKey?: string;
  readonly signalLabel: string;
  readonly molecularWeightGPerMol: number;
  readonly protonCount: number;
  readonly purityPercent: number;
  readonly massMg: number;
  readonly dispensedVolumeUl?: number;
  readonly densityGPerMl?: number;
  readonly pureMassMg: number;
  readonly pureMmol: number;
  readonly integral: number;
  readonly normalizedIntegralPerProton: number;
  readonly t1Seconds?: number;
  readonly chemicalShiftPpm?: number;
}

export interface QnmrEvaluatedReporterSignal {
  readonly index: number;
  readonly label: string;
  readonly chemicalShiftPpm?: number;
  readonly protonCount: number;
  readonly integral: number;
  readonly normalizedIntegralPerProton: number;
  readonly molarRatioToStandard: number;
  readonly analyteTubeMmol: number;
  readonly analyteTotalMmol: number;
  readonly analytePureMassMg?: number;
  readonly massPurityPercent?: number;
  readonly molarYieldPercent?: number;
  readonly deviationFromMeanPercent: number;
  readonly t1Seconds?: number;
  readonly magnetizationRecoveryPercent?: number;
  readonly estimatedSaturationBiasPercent?: number;
  readonly t1CorrectedMassPurityPercent?: number;
  readonly t1CorrectedMolarYieldPercent?: number;
}

export type QnmrRsdConsistencyGrade =
  | "single_signal"
  | "crm_grade"
  | "routine_grade"
  | "suspect_overlap";

export interface QnmrReporterStatistics {
  readonly signalCount: number;
  readonly meanNormalizedIntegralPerProton: number;
  readonly sdNormalizedIntegralPerProton: number;
  readonly rsdPercent: number;
  readonly maxSignalDeviationPercent: number;
  readonly mostDiscrepantSignalLabel?: string;
  readonly passesRsdThreshold: boolean;
  readonly maxAcceptableRsdPercent: number;
  readonly consistencyGrade: QnmrRsdConsistencyGrade;
  readonly meanAnalyteMmol: number;
  readonly sdAnalyteMmol: number;
  readonly semAnalyteMmol: number;
  readonly meanAnalytePureMassMg?: number;
  readonly sdAnalytePureMassMg?: number;
  readonly meanMassPurityPercent?: number;
  readonly sdMassPurityPercent?: number;
  readonly semMassPurityPercent?: number;
  readonly meanMolarYieldPercent?: number;
  readonly sdMolarYieldPercent?: number;
  readonly semMolarYieldPercent?: number;
}

export interface QnmrRecycleDelayAuditInput {
  /** Pre-scan relaxation delay d1 in seconds (>= 0). */
  readonly relaxationDelayD1Seconds?: number;
  /** FID acquisition time aq in seconds (>= 0, default 0). */
  readonly acquisitionTimeAqSeconds?: number;
  /** Excitation pulse flip angle in degrees in (0, 90] (default 90). */
  readonly pulseFlipAngleDeg?: number;
  /** Number of scans NS (optional). */
  readonly numberOfScans?: number;
  /** Dummy scans DS (optional). */
  readonly dummyScans?: number;
  /** Observed / known spin-lattice T1 entries across standard and analyte signals. */
  readonly spinT1Entries: ReadonlyArray<{
    readonly label: string;
    readonly t1Seconds: number;
  }>;
}

export interface QnmrRecycleDelayAuditResult {
  /** Slowest longitudinal relaxation time T1_max across standard and analyte in seconds. */
  readonly maxT1Seconds?: number;
  /** Source signal controlling T1_max. */
  readonly limitingT1Source?: string;
  /** Minimum 5 * T1_max total recycle time (d1 + aq) required for >= 99.33% 90-deg recovery. */
  readonly required5T1Seconds?: number;
  /** Metrological CRM-grade 7 * T1_max total recycle time (>= 99.91% 90-deg recovery). */
  readonly recommended7T1Seconds?: number;
  /** Programmed relaxation delay d1 in seconds (when acquisition parameters supplied). */
  readonly relaxationDelayD1Seconds?: number;
  /** Programmed FID acquisition time aq in seconds (when acquisition parameters supplied). */
  readonly acquisitionTimeAqSeconds?: number;
  /** Total inter-pulse recycle period T_rec = d1 + aq in seconds. */
  readonly totalRecycleTimeSeconds?: number;
  /** Excitation pulse flip angle alpha in degrees. */
  readonly pulseFlipAngleDeg: number;
  /** Minimum d1 needed to satisfy d1 + aq >= 5 * T1_max in seconds. */
  readonly minimumD1For5T1Seconds?: number;
  /** Additional delay deficit max(0, 5*T1_max - (d1 + aq)) in seconds. */
  readonly deficitTo5T1Seconds?: number;
  /** Dimensionless ratio (d1 + aq) / T1_max. */
  readonly recycleToMaxT1Ratio?: number;
  /** True when (d1 + aq) >= 5 * T1_max (undefined if either acquisition or T1 is absent). */
  readonly passes5T1Rule?: boolean;
  /** True when (d1 + aq) >= 7 * T1_max (undefined if either acquisition or T1 is absent). */
  readonly passes7T1MetrologicalRule?: boolean;
  /** Steady-state longitudinal magnetization recovery % of the slowest-relaxing spin. */
  readonly worstCaseMagnetizationRecoveryPercent?: number;
  /** Residual unrelaxed saturation loss % (100 - recovery%) of the slowest-relaxing spin. */
  readonly worstCaseSaturationLossPercent?: number;
  /** Estimated total acquisition wall-clock duration (NS + DS) * (d1 + aq) in seconds. */
  readonly estimatedExperimentTimeSeconds?: number;
}

export interface QnmrAssayResult {
  readonly analyteName?: string;
  readonly solvent?: string;
  readonly aliquotFraction: number;
  readonly sampleMassMg?: number;
  readonly analyteMolecularWeightGPerMol?: number;
  readonly theoreticalProductMmol?: number;
  readonly standard: ResolvedQnmrStandardSummary;
  readonly signals: ReadonlyArray<QnmrEvaluatedReporterSignal>;
  readonly reporterStatistics: QnmrReporterStatistics;
  /** Mean quantified analyte molar amount in the total batch/sample in mmol. */
  readonly analyteMmol: number;
  /** Mean quantified pure analyte mass in the total batch/sample in mg (if MW_x provided). */
  readonly analytePureMassMg?: number;
  /** Mean absolute analyte mass purity P_x in % w/w (if sampleMassMg & MW_x provided). */
  readonly massPurityPercent?: number;
  /** Mean in-situ reaction molar yield in % (if limitingSubstrateMmol or theoreticalProductMmol provided). */
  readonly molarYieldPercent?: number;
  /** Mean T1-saturation-corrected mass purity in % w/w (when acquisition + both T1s available). */
  readonly t1CorrectedMassPurityPercent?: number;
  /** Mean T1-saturation-corrected molar yield in % (when acquisition + both T1s available). */
  readonly t1CorrectedMolarYieldPercent?: number;
  /** Relative standard deviation (%) across all evaluated analyte reporter proton signals. */
  readonly rsdPercent: number;
  /** Spin-lattice 5*T1 recycle-delay audit details. */
  readonly recycleDelayAudit: QnmrRecycleDelayAuditResult;
  readonly warnings: ReadonlyArray<string>;
  readonly warningDetails: ReadonlyArray<QnmrDiagnosticWarning>;
}

/**
 * Eliminates IEEE-754 binary floating-point dust on terminating decimals
 * while preserving full precision on general floating-point divisions.
 */
function stabilizeFloat(value: number): number {
  if (!Number.isFinite(value) || value === 0) {
    return value;
  }
  const candidate = Number(value.toPrecision(12));
  const text = candidate.toString();
  if (!text.includes("e") && !text.includes("E")) {
    const dotIndex = text.indexOf(".");
    const decimals = dotIndex === -1 ? 0 : text.length - dotIndex - 1;
    if (decimals <= 8) {
      return candidate;
    }
  }
  return value;
}

function assertPositiveFinite(
  value: number | undefined,
  fieldName: string,
  context: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(
      `${context}: "${fieldName}" must be a finite number > 0 (received ${String(value)}).`,
    );
  }
}

function assertNonNegativeFinite(
  value: number | undefined,
  fieldName: string,
  context: string,
): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(
      `${context}: "${fieldName}" must be a finite number >= 0 (received ${String(value)}).`,
    );
  }
}

function assertPercentInZeroOpenToHundred(
  value: number | undefined,
  fieldName: string,
  context: string,
): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0 ||
    value > 100
  ) {
    throw new RangeError(
      `${context}: "${fieldName}" must be in (0, 100] (received ${String(value)}).`,
    );
  }
}

/**
 * Computes exact Ernst steady-state longitudinal magnetization fraction M_z,ss / M_0
 * for pulse-acquire FT-NMR with total recycle time T_rec = d1 + aq, spin-lattice
 * relaxation time T1, and pulse flip angle alpha in degrees:
 *
 *   f_ss(T1) = (1 - exp(-T_rec / T1)) / (1 - cos(alpha) * exp(-T_rec / T1))
 */
export function computeSteadyStateMagnetizationFraction(
  totalRecycleTimeSeconds: number,
  t1Seconds: number,
  pulseFlipAngleDeg = 90,
): number {
  assertPositiveFinite(
    totalRecycleTimeSeconds,
    "totalRecycleTimeSeconds",
    "SteadyStateMagnetization",
  );
  assertPositiveFinite(t1Seconds, "t1Seconds", "SteadyStateMagnetization");
  if (
    typeof pulseFlipAngleDeg !== "number" ||
    !Number.isFinite(pulseFlipAngleDeg) ||
    pulseFlipAngleDeg <= 0 ||
    pulseFlipAngleDeg > 90
  ) {
    throw new RangeError(
      `SteadyStateMagnetization: "pulseFlipAngleDeg" must be in (0, 90] degrees (received ${String(pulseFlipAngleDeg)}).`,
    );
  }

  const expDecay = Math.exp(-totalRecycleTimeSeconds / t1Seconds);
  const cosAlpha =
    pulseFlipAngleDeg === 90
      ? 0
      : Math.cos((pulseFlipAngleDeg * Math.PI) / 180);
  return (1 - expDecay) / (1 - cosAlpha * expDecay);
}

/**
 * Audits programmed qNMR recycle delay (d1 + aq) against the 5 * T1_max rule
 * and optional 7 * T1_max metrological CRM benchmark.
 */
export function auditQnmrRecycleDelay(
  input: QnmrRecycleDelayAuditInput,
): QnmrRecycleDelayAuditResult {
  const pulseFlipAngleDeg = input.pulseFlipAngleDeg ?? 90;
  if (
    typeof pulseFlipAngleDeg !== "number" ||
    !Number.isFinite(pulseFlipAngleDeg) ||
    pulseFlipAngleDeg <= 0 ||
    pulseFlipAngleDeg > 90
  ) {
    throw new RangeError(
      `RecycleDelayAudit: "pulseFlipAngleDeg" must be in (0, 90] degrees (received ${String(pulseFlipAngleDeg)}).`,
    );
  }

  let maxT1Seconds: number | undefined;
  let limitingT1Source: string | undefined;
  for (const entry of input.spinT1Entries) {
    assertPositiveFinite(
      entry.t1Seconds,
      `t1Seconds (${entry.label})`,
      "RecycleDelayAudit",
    );
    if (maxT1Seconds === undefined || entry.t1Seconds > maxT1Seconds) {
      maxT1Seconds = entry.t1Seconds;
      limitingT1Source = entry.label;
    }
  }

  const required5T1Seconds =
    maxT1Seconds !== undefined
      ? stabilizeFloat(QNMR_REQUIRED_T1_MULTIPLIER * maxT1Seconds)
      : undefined;
  const recommended7T1Seconds =
    maxT1Seconds !== undefined
      ? stabilizeFloat(QNMR_METROLOGICAL_T1_MULTIPLIER * maxT1Seconds)
      : undefined;

  if (input.relaxationDelayD1Seconds === undefined) {
    return {
      maxT1Seconds,
      limitingT1Source,
      required5T1Seconds,
      recommended7T1Seconds,
      pulseFlipAngleDeg,
    };
  }

  assertNonNegativeFinite(
    input.relaxationDelayD1Seconds,
    "relaxationDelayD1Seconds",
    "RecycleDelayAudit",
  );
  const acquisitionTimeAqSeconds = input.acquisitionTimeAqSeconds ?? 0;
  assertNonNegativeFinite(
    acquisitionTimeAqSeconds,
    "acquisitionTimeAqSeconds",
    "RecycleDelayAudit",
  );

  const totalRecycleTimeSeconds = stabilizeFloat(
    input.relaxationDelayD1Seconds + acquisitionTimeAqSeconds,
  );
  if (totalRecycleTimeSeconds <= 0) {
    throw new RangeError(
      `RecycleDelayAudit: total recycle time (d1 + aq) must be > 0 s (received d1=${input.relaxationDelayD1Seconds}, aq=${acquisitionTimeAqSeconds}).`,
    );
  }

  let estimatedExperimentTimeSeconds: number | undefined;
  if (input.numberOfScans !== undefined) {
    if (
      !Number.isInteger(input.numberOfScans) ||
      input.numberOfScans < 1
    ) {
      throw new RangeError(
        `RecycleDelayAudit: "numberOfScans" must be a positive integer >= 1 (received ${String(input.numberOfScans)}).`,
      );
    }
    const dummyScans = input.dummyScans ?? 2;
    if (!Number.isInteger(dummyScans) || dummyScans < 0) {
      throw new RangeError(
        `RecycleDelayAudit: "dummyScans" must be a non-negative integer >= 0 (received ${String(dummyScans)}).`,
      );
    }
    estimatedExperimentTimeSeconds = stabilizeFloat(
      (input.numberOfScans + dummyScans) * totalRecycleTimeSeconds,
    );
  }

  if (
    maxT1Seconds === undefined ||
    required5T1Seconds === undefined ||
    recommended7T1Seconds === undefined
  ) {
    return {
      relaxationDelayD1Seconds: input.relaxationDelayD1Seconds,
      acquisitionTimeAqSeconds,
      totalRecycleTimeSeconds,
      pulseFlipAngleDeg,
      estimatedExperimentTimeSeconds,
    };
  }

  const minimumD1For5T1Seconds = stabilizeFloat(
    Math.max(0, required5T1Seconds - acquisitionTimeAqSeconds),
  );
  const deficitTo5T1Seconds = stabilizeFloat(
    Math.max(0, required5T1Seconds - totalRecycleTimeSeconds),
  );
  const recycleToMaxT1Ratio = stabilizeFloat(
    totalRecycleTimeSeconds / maxT1Seconds,
  );
  const passes5T1Rule = totalRecycleTimeSeconds >= required5T1Seconds - 1e-9;
  const passes7T1MetrologicalRule =
    totalRecycleTimeSeconds >= recommended7T1Seconds - 1e-9;

  const recoveryFraction = computeSteadyStateMagnetizationFraction(
    totalRecycleTimeSeconds,
    maxT1Seconds,
    pulseFlipAngleDeg,
  );
  const worstCaseMagnetizationRecoveryPercent = stabilizeFloat(
    recoveryFraction * 100,
  );
  const worstCaseSaturationLossPercent = stabilizeFloat(
    (1 - recoveryFraction) * 100,
  );

  return {
    maxT1Seconds,
    limitingT1Source,
    required5T1Seconds,
    recommended7T1Seconds,
    relaxationDelayD1Seconds: input.relaxationDelayD1Seconds,
    acquisitionTimeAqSeconds,
    totalRecycleTimeSeconds,
    pulseFlipAngleDeg,
    minimumD1For5T1Seconds,
    deficitTo5T1Seconds,
    recycleToMaxT1Ratio,
    passes5T1Rule,
    passes7T1MetrologicalRule,
    worstCaseMagnetizationRecoveryPercent,
    worstCaseSaturationLossPercent,
    estimatedExperimentTimeSeconds,
  };
}

function computeMeanAndSampleSd(values: ReadonlyArray<number>): {
  readonly mean: number;
  readonly sd: number;
  readonly sem: number;
} {
  const n = values.length;
  if (n === 0) {
    return { mean: 0, sd: 0, sem: 0 };
  }
  let sum = 0;
  for (const v of values) {
    sum += v;
  }
  const mean = sum / n;
  if (n === 1) {
    return { mean: stabilizeFloat(mean), sd: 0, sem: 0 };
  }
  let sqDiffSum = 0;
  for (const v of values) {
    const diff = v - mean;
    sqDiffSum += diff * diff;
  }
  const sd = Math.sqrt(sqDiffSum / (n - 1));
  const sem = sd / Math.sqrt(n);
  return {
    mean: stabilizeFloat(mean),
    sd: stabilizeFloat(sd),
    sem: stabilizeFloat(sem),
  };
}

function resolveInternalStandard(
  stdInput: QnmrInternalStandardInput,
  solvent?: string,
): ResolvedQnmrStandardSummary {
  assertPositiveFinite(stdInput.integral, "integral", "InternalStandard");

  const builtIn =
    stdInput.standardId !== undefined
      ? getQnmrReferenceStandard(stdInput.standardId)
      : undefined;

  let selectedBuiltInSignal: QnmrStandardSignalSpec | undefined;
  if (builtIn) {
    if (stdInput.signalKey !== undefined) {
      const sig = builtIn.signals[stdInput.signalKey];
      if (!sig) {
        const available = Object.keys(builtIn.signals).join(", ");
        throw new RangeError(
          `InternalStandard: signalKey "${stdInput.signalKey}" is not valid for "${builtIn.id}" (available: ${available}).`,
        );
      }
      selectedBuiltInSignal = sig;
    } else if (stdInput.protonCount !== undefined) {
      selectedBuiltInSignal = Object.values(builtIn.signals).find(
        (sig) => sig.protonCount === stdInput.protonCount,
      );
    } else {
      selectedBuiltInSignal = builtIn.signals[builtIn.defaultSignalKey];
    }
  }

  const molecularWeightGPerMol =
    stdInput.molecularWeightGPerMol ?? builtIn?.molecularWeightGPerMol;
  assertPositiveFinite(
    molecularWeightGPerMol,
    "molecularWeightGPerMol",
    "InternalStandard",
  );

  const protonCount =
    stdInput.protonCount ?? selectedBuiltInSignal?.protonCount;
  assertPositiveFinite(protonCount, "protonCount", "InternalStandard");

  const purityPercent =
    stdInput.purityPercent ?? builtIn?.defaultPurityPercent ?? 100;
  assertPercentInZeroOpenToHundred(
    purityPercent,
    "purityPercent",
    "InternalStandard",
  );

  if (stdInput.massMg !== undefined && stdInput.volumeUl !== undefined) {
    throw new RangeError(
      `InternalStandard: specify either "massMg" or "volumeUl", not both simultaneously.`,
    );
  }
  if (stdInput.massMg === undefined && stdInput.volumeUl === undefined) {
    throw new RangeError(
      `InternalStandard: either weighed "massMg" or liquid "volumeUl" must be provided.`,
    );
  }

  let massMg: number;
  let dispensedVolumeUl: number | undefined;
  let densityGPerMl: number | undefined =
    stdInput.densityGPerMl ?? builtIn?.densityGPerMl;

  if (stdInput.massMg !== undefined) {
    assertPositiveFinite(stdInput.massMg, "massMg", "InternalStandard");
    massMg = stdInput.massMg;
  } else {
    assertPositiveFinite(stdInput.volumeUl, "volumeUl", "InternalStandard");
    assertPositiveFinite(
      densityGPerMl,
      "densityGPerMl",
      "InternalStandard (volumetric liquid addition)",
    );
    dispensedVolumeUl = stdInput.volumeUl;
    // 1 g/mL = 1 mg/uL
    massMg = stabilizeFloat(stdInput.volumeUl * densityGPerMl);
  }

  const t1Seconds =
    stdInput.t1Seconds ?? selectedBuiltInSignal?.typicalT1Seconds;
  if (t1Seconds !== undefined) {
    assertPositiveFinite(t1Seconds, "t1Seconds", "InternalStandard");
  }

  let chemicalShiftPpm = stdInput.chemicalShiftPpm;
  if (chemicalShiftPpm === undefined && selectedBuiltInSignal) {
    const normSolvent = solvent?.trim().toLowerCase() ?? "";
    if (normSolvent.includes("dmso") && selectedBuiltInSignal.shiftDmsoD6Ppm !== undefined) {
      chemicalShiftPpm = selectedBuiltInSignal.shiftDmsoD6Ppm;
    } else if (normSolvent.includes("d2o") && selectedBuiltInSignal.shiftD2oPpm !== undefined) {
      chemicalShiftPpm = selectedBuiltInSignal.shiftD2oPpm;
    } else {
      chemicalShiftPpm =
        selectedBuiltInSignal.shiftCdcl3Ppm ??
        selectedBuiltInSignal.shiftDmsoD6Ppm ??
        selectedBuiltInSignal.shiftD2oPpm;
    }
  }

  const pureMassMg = stabilizeFloat(massMg * (purityPercent / 100));
  const pureMmol = stabilizeFloat(pureMassMg / molecularWeightGPerMol);
  const normalizedIntegralPerProton = stabilizeFloat(
    stdInput.integral / protonCount,
  );

  const name = stdInput.name?.trim() || builtIn?.name || "Custom Internal Standard";
  const signalLabel =
    selectedBuiltInSignal?.label ?? `${protonCount}H reference signal`;

  return {
    standardId: builtIn?.id,
    name,
    signalKey: selectedBuiltInSignal?.key ?? stdInput.signalKey,
    signalLabel,
    molecularWeightGPerMol,
    protonCount,
    purityPercent,
    massMg,
    dispensedVolumeUl,
    densityGPerMl,
    pureMassMg,
    pureMmol,
    integral: stdInput.integral,
    normalizedIntegralPerProton,
    t1Seconds,
    chemicalShiftPpm,
  };
}

/**
 * Primary Quantitative NMR (qNMR) Absolute Purity & In-Situ Molar Yield Engine.
 *
 * Evaluates all analyte reporter proton signals against a built-in certified reference
 * standard or custom internal standard, computes multi-proton RSD% consistency, and
 * audits spin-lattice 5*T1 recycle-delay compliance + Bloch saturation bias.
 */
export function computeQnmrInternalStandardAssay(
  input: QnmrAssayInput,
): QnmrAssayResult {
  const maxAcceptableRsdPercent =
    input.maxAcceptableRsdPercent ?? QNMR_DEFAULT_MAX_RSD_PERCENT;
  assertPositiveFinite(
    maxAcceptableRsdPercent,
    "maxAcceptableRsdPercent",
    "QnmrAssay",
  );

  const solvent = input.acquisition?.solvent?.trim() || undefined;
  const standard = resolveInternalStandard(input.standard, solvent);

  const { analyte } = input;
  if (!Array.isArray(analyte.signals) || analyte.signals.length === 0) {
    throw new RangeError(
      `QnmrAssay: "analyte.signals" must contain at least 1 reporter proton signal.`,
    );
  }

  const aliquotFraction = analyte.aliquotFraction ?? 1;
  if (
    typeof aliquotFraction !== "number" ||
    !Number.isFinite(aliquotFraction) ||
    aliquotFraction <= 0 ||
    aliquotFraction > 1
  ) {
    throw new RangeError(
      `QnmrAssay: "analyte.aliquotFraction" must be in (0, 1] (received ${String(aliquotFraction)}).`,
    );
  }

  if (analyte.molecularWeightGPerMol !== undefined) {
    assertPositiveFinite(
      analyte.molecularWeightGPerMol,
      "molecularWeightGPerMol",
      "Analyte",
    );
  }

  if (analyte.sampleMassMg !== undefined) {
    assertPositiveFinite(analyte.sampleMassMg, "sampleMassMg", "Analyte");
    if (analyte.molecularWeightGPerMol === undefined) {
      throw new RangeError(
        `QnmrAssay: "analyte.molecularWeightGPerMol" is required when "analyte.sampleMassMg" is provided for massPurityPercent calculation.`,
      );
    }
  }

  if (
    analyte.limitingSubstrateMmol !== undefined &&
    analyte.theoreticalProductMmol !== undefined
  ) {
    throw new RangeError(
      `QnmrAssay: specify either "limitingSubstrateMmol" or "theoreticalProductMmol", not both simultaneously.`,
    );
  }

  let theoreticalProductMmol: number | undefined;
  if (analyte.theoreticalProductMmol !== undefined) {
    assertPositiveFinite(
      analyte.theoreticalProductMmol,
      "theoreticalProductMmol",
      "Analyte",
    );
    theoreticalProductMmol = analyte.theoreticalProductMmol;
  } else if (analyte.limitingSubstrateMmol !== undefined) {
    assertPositiveFinite(
      analyte.limitingSubstrateMmol,
      "limitingSubstrateMmol",
      "Analyte",
    );
    const stoichiometricFactor = analyte.stoichiometricFactor ?? 1;
    assertPositiveFinite(
      stoichiometricFactor,
      "stoichiometricFactor",
      "Analyte",
    );
    theoreticalProductMmol = stabilizeFloat(
      analyte.limitingSubstrateMmol * stoichiometricFactor,
    );
  }

  if (analyte.maxT1Seconds !== undefined) {
    assertPositiveFinite(analyte.maxT1Seconds, "maxT1Seconds", "Analyte");
  }

  // Collect all T1 values across standard and analyte signals for the 5*T1 audit
  const spinT1Entries: Array<{ label: string; t1Seconds: number }> = [];
  if (standard.t1Seconds !== undefined) {
    spinT1Entries.push({
      label: `${standard.name} (${standard.signalLabel})`,
      t1Seconds: standard.t1Seconds,
    });
  }

  for (let idx = 0; idx < analyte.signals.length; idx++) {
    const sig = analyte.signals[idx]!;
    if (!sig.label || sig.label.trim().length === 0) {
      throw new RangeError(
        `Analyte signal [${idx}]: "label" must be a non-empty string.`,
      );
    }
    assertPositiveFinite(
      sig.protonCount,
      "protonCount",
      `Analyte signal "${sig.label}"`,
    );
    assertNonNegativeFinite(
      sig.integral,
      "integral",
      `Analyte signal "${sig.label}"`,
    );
    if (sig.chemicalShiftPpm !== undefined && !Number.isFinite(sig.chemicalShiftPpm)) {
      throw new RangeError(
        `Analyte signal "${sig.label}": "chemicalShiftPpm" must be finite.`,
      );
    }
    if (sig.t1Seconds !== undefined) {
      assertPositiveFinite(
        sig.t1Seconds,
        "t1Seconds",
        `Analyte signal "${sig.label}"`,
      );
      spinT1Entries.push({
        label: `Analyte ${sig.label}`,
        t1Seconds: sig.t1Seconds,
      });
    }
  }

  if (analyte.maxT1Seconds !== undefined) {
    spinT1Entries.push({
      label: `${analyte.name?.trim() || "Analyte"} (maxT1Seconds)`,
      t1Seconds: analyte.maxT1Seconds,
    });
  }

  const recycleDelayAudit = auditQnmrRecycleDelay({
    relaxationDelayD1Seconds: input.acquisition?.relaxationDelayD1Seconds,
    acquisitionTimeAqSeconds: input.acquisition?.acquisitionTimeAqSeconds,
    pulseFlipAngleDeg: input.acquisition?.pulseFlipAngleDeg,
    numberOfScans: input.acquisition?.numberOfScans,
    dummyScans: input.acquisition?.dummyScans,
    spinT1Entries,
  });

  const totalRecycleSec = recycleDelayAudit.totalRecycleTimeSeconds;
  const flipAngleDeg = recycleDelayAudit.pulseFlipAngleDeg;
  const stdSteadyStateFactor =
    totalRecycleSec !== undefined && standard.t1Seconds !== undefined
      ? computeSteadyStateMagnetizationFraction(
          totalRecycleSec,
          standard.t1Seconds,
          flipAngleDeg,
        )
      : undefined;

  const normalizedIntegrals = analyte.signals.map(
    (sig) => sig.integral / sig.protonCount,
  );
  const normStats = computeMeanAndSampleSd(normalizedIntegrals);
  const meanNormIntegral = normStats.mean;

  const evaluatedSignals: QnmrEvaluatedReporterSignal[] = [];
  const analyteMmolList: number[] = [];
  const analyteMassList: number[] = [];
  const purityList: number[] = [];
  const yieldList: number[] = [];
  const t1CorrectedPurityList: number[] = [];
  const t1CorrectedYieldList: number[] = [];

  for (let idx = 0; idx < analyte.signals.length; idx++) {
    const sig = analyte.signals[idx]!;
    const rawNormIntegral = sig.integral / sig.protonCount;
    const normalizedIntegralPerProton = stabilizeFloat(rawNormIntegral);
    const molarRatioToStandard = stabilizeFloat(
      (sig.integral / standard.integral) *
        (standard.protonCount / sig.protonCount),
    );
    const rawTubeMmol =
      standard.pureMmol *
      (sig.integral / standard.integral) *
      (standard.protonCount / sig.protonCount);
    const rawTotalMmol = rawTubeMmol / aliquotFraction;

    const analyteTubeMmol = stabilizeFloat(rawTubeMmol);
    const analyteTotalMmol = stabilizeFloat(rawTotalMmol);
    analyteMmolList.push(rawTotalMmol);

    let analytePureMassMg: number | undefined;
    if (analyte.molecularWeightGPerMol !== undefined) {
      const rawPureMassMg = rawTotalMmol * analyte.molecularWeightGPerMol;
      analytePureMassMg = stabilizeFloat(rawPureMassMg);
      analyteMassList.push(rawPureMassMg);
    }

    let sigMassPurityPercent: number | undefined;
    if (
      analyte.sampleMassMg !== undefined &&
      analyte.molecularWeightGPerMol !== undefined
    ) {
      // Exact qNMR master equation:
      // P_x = (I_x / I_std) * (N_std / N_x) * (MW_x / MW_std) * (m_std / (m_sample * aliquotFraction)) * P_std
      const rawPurity =
        (sig.integral / standard.integral) *
        (standard.protonCount / sig.protonCount) *
        (analyte.molecularWeightGPerMol / standard.molecularWeightGPerMol) *
        (standard.massMg / (analyte.sampleMassMg * aliquotFraction)) *
        standard.purityPercent;
      sigMassPurityPercent = stabilizeFloat(rawPurity);
      purityList.push(rawPurity);
    }

    let sigMolarYieldPercent: number | undefined;
    if (theoreticalProductMmol !== undefined) {
      const rawYield = (rawTotalMmol / theoreticalProductMmol) * 100;
      sigMolarYieldPercent = stabilizeFloat(rawYield);
      yieldList.push(rawYield);
    }

    const deviationFromMeanPercent =
      meanNormIntegral > 0
        ? stabilizeFloat(
            (Math.abs(rawNormIntegral - meanNormIntegral) / meanNormIntegral) *
              100,
          )
        : 0;

    const effectiveSigT1 = sig.t1Seconds ?? analyte.maxT1Seconds;
    let magnetizationRecoveryPercent: number | undefined;
    let estimatedSaturationBiasPercent: number | undefined;
    let t1CorrectedMassPurityPercent: number | undefined;
    let t1CorrectedMolarYieldPercent: number | undefined;

    if (totalRecycleSec !== undefined && effectiveSigT1 !== undefined) {
      const sigSteadyState = computeSteadyStateMagnetizationFraction(
        totalRecycleSec,
        effectiveSigT1,
        flipAngleDeg,
      );
      magnetizationRecoveryPercent = stabilizeFloat(sigSteadyState * 100);

      if (stdSteadyStateFactor !== undefined) {
        const saturationRatio = sigSteadyState / stdSteadyStateFactor;
        estimatedSaturationBiasPercent = stabilizeFloat(
          (saturationRatio - 1) * 100,
        );
        const correctionMultiplier = stdSteadyStateFactor / sigSteadyState;
        if (sigMassPurityPercent !== undefined) {
          const rawCorrPurity = purityList[purityList.length - 1]! * correctionMultiplier;
          t1CorrectedMassPurityPercent = stabilizeFloat(rawCorrPurity);
          t1CorrectedPurityList.push(rawCorrPurity);
        }
        if (sigMolarYieldPercent !== undefined) {
          const rawCorrYield = yieldList[yieldList.length - 1]! * correctionMultiplier;
          t1CorrectedMolarYieldPercent = stabilizeFloat(rawCorrYield);
          t1CorrectedYieldList.push(rawCorrYield);
        }
      }
    }

    evaluatedSignals.push({
      index: idx + 1,
      label: sig.label.trim(),
      chemicalShiftPpm: sig.chemicalShiftPpm,
      protonCount: sig.protonCount,
      integral: sig.integral,
      normalizedIntegralPerProton,
      molarRatioToStandard,
      analyteTubeMmol,
      analyteTotalMmol,
      analytePureMassMg,
      massPurityPercent: sigMassPurityPercent,
      molarYieldPercent: sigMolarYieldPercent,
      deviationFromMeanPercent,
      t1Seconds: effectiveSigT1,
      magnetizationRecoveryPercent,
      estimatedSaturationBiasPercent,
      t1CorrectedMassPurityPercent,
      t1CorrectedMolarYieldPercent,
    });
  }

  const rsdPercent =
    analyte.signals.length >= 2 && normStats.mean > 0
      ? stabilizeFloat((normStats.sd / normStats.mean) * 100)
      : 0;

  let maxSignalDeviationPercent = 0;
  let mostDiscrepantSignalLabel: string | undefined;
  if (evaluatedSignals.length >= 2) {
    for (const evSig of evaluatedSignals) {
      if (
        mostDiscrepantSignalLabel === undefined ||
        evSig.deviationFromMeanPercent > maxSignalDeviationPercent
      ) {
        maxSignalDeviationPercent = evSig.deviationFromMeanPercent;
        mostDiscrepantSignalLabel = evSig.label;
      }
    }
  }

  const passesRsdThreshold = rsdPercent <= maxAcceptableRsdPercent + 1e-9;
  let consistencyGrade: QnmrRsdConsistencyGrade;
  if (evaluatedSignals.length === 1) {
    consistencyGrade = "single_signal";
  } else if (rsdPercent <= QNMR_CRM_GRADE_RSD_PERCENT + 1e-9) {
    consistencyGrade = "crm_grade";
  } else if (passesRsdThreshold) {
    consistencyGrade = "routine_grade";
  } else {
    consistencyGrade = "suspect_overlap";
  }

  const mmolStats = computeMeanAndSampleSd(analyteMmolList);
  const massStats =
    analyteMassList.length > 0
      ? computeMeanAndSampleSd(analyteMassList)
      : undefined;
  const purityStats =
    purityList.length > 0 ? computeMeanAndSampleSd(purityList) : undefined;
  const yieldStats =
    yieldList.length > 0 ? computeMeanAndSampleSd(yieldList) : undefined;

  const reporterStatistics: QnmrReporterStatistics = {
    signalCount: evaluatedSignals.length,
    meanNormalizedIntegralPerProton: normStats.mean,
    sdNormalizedIntegralPerProton: normStats.sd,
    rsdPercent,
    maxSignalDeviationPercent,
    mostDiscrepantSignalLabel,
    passesRsdThreshold,
    maxAcceptableRsdPercent,
    consistencyGrade,
    meanAnalyteMmol: mmolStats.mean,
    sdAnalyteMmol: mmolStats.sd,
    semAnalyteMmol: mmolStats.sem,
    meanAnalytePureMassMg: massStats?.mean,
    sdAnalytePureMassMg: massStats?.sd,
    meanMassPurityPercent: purityStats?.mean,
    sdMassPurityPercent: purityStats?.sd,
    semMassPurityPercent: purityStats?.sem,
    meanMolarYieldPercent: yieldStats?.mean,
    sdMolarYieldPercent: yieldStats?.sd,
    semMolarYieldPercent: yieldStats?.sem,
  };

  const t1CorrectedMassPurityPercent =
    t1CorrectedPurityList.length === evaluatedSignals.length &&
    t1CorrectedPurityList.length > 0
      ? computeMeanAndSampleSd(t1CorrectedPurityList).mean
      : undefined;

  const t1CorrectedMolarYieldPercent =
    t1CorrectedYieldList.length === evaluatedSignals.length &&
    t1CorrectedYieldList.length > 0
      ? computeMeanAndSampleSd(t1CorrectedYieldList).mean
      : undefined;

  // Diagnostic warnings audit
  const warningDetails: QnmrDiagnosticWarning[] = [];
  const addWarning = (code: QnmrWarningCode, message: string): void => {
    warningDetails.push({ code, message });
  };

  if (recycleDelayAudit.passes5T1Rule === false) {
    addWarning(
      "recycle_delay_below_5t1",
      `Incomplete spin-lattice relaxation: total recycle time (d1 + aq = ${recycleDelayAudit.totalRecycleTimeSeconds?.toFixed(2)} s) is below 5*T1 (${recycleDelayAudit.required5T1Seconds?.toFixed(2)} s for ${recycleDelayAudit.limitingT1Source}; recovery = ${recycleDelayAudit.worstCaseMagnetizationRecoveryPercent?.toFixed(2)}%). Increase d1 to >= ${recycleDelayAudit.minimumD1For5T1Seconds?.toFixed(2)} s.`,
    );
  }

  if (evaluatedSignals.length >= 2 && !passesRsdThreshold) {
    addWarning(
      "reporter_rsd_exceeded",
      `Reporter proton RSD (${rsdPercent.toFixed(2)}%) exceeds acceptable threshold (${maxAcceptableRsdPercent.toFixed(2)}%); signal "${mostDiscrepantSignalLabel}" deviates by ${maxSignalDeviationPercent.toFixed(2)}% from the mean, indicating possible co-resonating impurity overlap, baseline distortion, or differential T1 saturation.`,
    );
  }

  if (
    purityStats !== undefined &&
    purityStats.mean > QNMR_OVER_100_TOLERANCE_PERCENT
  ) {
    addWarning(
      "purity_exceeds_100_percent",
      `Calculated mass purity (${purityStats.mean.toFixed(2)}%) exceeds 100% beyond normal integration uncertainty, suggesting co-resonating impurity overlap under analyte peaks, volatile internal standard loss, unrelaxed internal standard (T1_std > T1_x), or misassigned proton count N_x.`,
    );
  }

  if (
    yieldStats !== undefined &&
    yieldStats.mean > QNMR_OVER_100_TOLERANCE_PERCENT
  ) {
    addWarning(
      "yield_exceeds_100_percent",
      `Calculated in-situ molar yield (${yieldStats.mean.toFixed(2)}%) exceeds 100% beyond normal integration uncertainty, suggesting overlapping byproduct peaks, evaporative loss of volatile internal standard, or stoichiometry/proton-count misassignment.`,
    );
  }

  const stdWasWeighed = input.standard.massMg !== undefined;
  if (
    (stdWasWeighed && standard.massMg < QNMR_MICRO_WEIGHING_THRESHOLD_MG) ||
    (analyte.sampleMassMg !== undefined &&
      analyte.sampleMassMg < QNMR_MICRO_WEIGHING_THRESHOLD_MG)
  ) {
    addWarning(
      "micro_weighing_uncertainty",
      `Micro-weighing below ${QNMR_MICRO_WEIGHING_THRESHOLD_MG.toFixed(1)} mg detected (m_std = ${standard.massMg.toFixed(3)} mg${analyte.sampleMassMg !== undefined ? `, m_sample = ${analyte.sampleMassMg.toFixed(3)} mg` : ""}); use a 6-place ultra-microbalance or volumetric internal standard stock solution to keep weighing error < 0.5%.`,
    );
  }

  if (normStats.mean > 0) {
    const meanPerProtonRatio =
      normStats.mean / standard.normalizedIntegralPerProton;
    if (
      meanPerProtonRatio < QNMR_MIN_INTEGRAL_RATIO ||
      meanPerProtonRatio > QNMR_MAX_INTEGRAL_RATIO
    ) {
      addWarning(
        "extreme_integral_ratio",
        `Per-proton integral ratio (I_x/N_x)/(I_std/N_std) = ${meanPerProtonRatio.toFixed(3)} lies outside the optimal qNMR dynamic window [${QNMR_MIN_INTEGRAL_RATIO}, ${QNMR_MAX_INTEGRAL_RATIO}]; adjust internal standard loading closer to equimolar reporter intensity.`,
      );
    }
  }

  return {
    analyteName: analyte.name?.trim() || undefined,
    solvent,
    aliquotFraction,
    sampleMassMg: analyte.sampleMassMg,
    analyteMolecularWeightGPerMol: analyte.molecularWeightGPerMol,
    theoreticalProductMmol,
    standard,
    signals: evaluatedSignals,
    reporterStatistics,
    analyteMmol: mmolStats.mean,
    analytePureMassMg: massStats?.mean,
    massPurityPercent: purityStats?.mean,
    molarYieldPercent: yieldStats?.mean,
    t1CorrectedMassPurityPercent,
    t1CorrectedMolarYieldPercent,
    rsdPercent,
    recycleDelayAudit,
    warnings: warningDetails.map((w) => w.message),
    warningDetails,
  };
}

/**
 * Formats a qNMR assay result into a structured GFM Markdown report suitable for ELN cards.
 */
export function formatQnmrAssayMarkdown(result: QnmrAssayResult): string {
  const lines: string[] = [];
  const title = result.analyteName
    ? `### qNMR Internal-Standard Assay: ${result.analyteName}`
    : "### qNMR Internal-Standard Assay";
  lines.push(title);
  lines.push("");

  const stdDispenseNote =
    result.standard.dispensedVolumeUl !== undefined
      ? ` (${result.standard.dispensedVolumeUl.toFixed(2)} uL @ ${result.standard.densityGPerMl?.toFixed(3)} g/mL)`
      : "";
  lines.push(
    `- **Internal Standard**: ${result.standard.name} — ${result.standard.signalLabel}, MW = ${result.standard.molecularWeightGPerMol.toFixed(2)} g/mol, $P_{\\text{std}}$ = ${result.standard.purityPercent.toFixed(2)}%, $m_{\\text{std}}$ = ${result.standard.massMg.toFixed(3)} mg${stdDispenseNote} (${result.standard.pureMmol.toFixed(4)} mmol), $I_{\\text{std}}$ = ${result.standard.integral.toFixed(4)}`,
  );

  if (result.massPurityPercent !== undefined) {
    const sdText =
      result.reporterStatistics.signalCount >= 2 &&
      result.reporterStatistics.sdMassPurityPercent !== undefined
        ? ` ± ${result.reporterStatistics.sdMassPurityPercent.toFixed(2)}%`
        : "";
    lines.push(
      `- **Absolute Mass Purity ($P_x$)**: **${result.massPurityPercent.toFixed(2)}%${sdText}** ($m_{\\text{sample}}$ = ${result.sampleMassMg?.toFixed(3)} mg, $\\mathrm{MW}_x$ = ${result.analyteMolecularWeightGPerMol?.toFixed(2)} g/mol)`,
    );
  }

  if (result.molarYieldPercent !== undefined) {
    const sdText =
      result.reporterStatistics.signalCount >= 2 &&
      result.reporterStatistics.sdMolarYieldPercent !== undefined
        ? ` ± ${result.reporterStatistics.sdMolarYieldPercent.toFixed(2)}%`
        : "";
    lines.push(
      `- **In-Situ Molar Yield**: **${result.molarYieldPercent.toFixed(2)}%${sdText}** (${result.analyteMmol.toFixed(4)} / ${result.theoreticalProductMmol?.toFixed(4)} mmol)`,
    );
  }

  lines.push(
    `- **Multi-Proton Consistency**: $n$ = ${result.reporterStatistics.signalCount}, RSD = ${result.rsdPercent.toFixed(2)}% (${result.reporterStatistics.consistencyGrade})`,
  );

  const audit = result.recycleDelayAudit;
  if (
    audit.totalRecycleTimeSeconds !== undefined &&
    audit.required5T1Seconds !== undefined
  ) {
    const statusText = audit.passes5T1Rule ? "PASS" : "FAIL";
    lines.push(
      `- **$5 \\times T_1$ Recycle-Delay Audit**: **${statusText}** ($d_1 + t_{\\text{aq}}$ = ${audit.totalRecycleTimeSeconds.toFixed(2)} s vs. $5 T_{1,\\max}$ = ${audit.required5T1Seconds.toFixed(2)} s; recovery = ${audit.worstCaseMagnetizationRecoveryPercent?.toFixed(2)}%)`,
    );
  }

  lines.push("");
  lines.push(
    "| # | Reporter Signal | Shift (ppm) | $N_x$ | $I_x$ | $I_x / N_x$ | $n_x$ (mmol) | Purity (%) | Yield (%) |",
  );
  lines.push(
    "| - | --------------- | ----------- | ----- | ----- | ----------- | ------------ | ---------- | --------- |",
  );
  for (const sig of result.signals) {
    const shiftCol =
      sig.chemicalShiftPpm !== undefined
        ? sig.chemicalShiftPpm.toFixed(2)
        : "—";
    const purityCol =
      sig.massPurityPercent !== undefined
        ? sig.massPurityPercent.toFixed(2)
        : "—";
    const yieldCol =
      sig.molarYieldPercent !== undefined
        ? sig.molarYieldPercent.toFixed(2)
        : "—";
    lines.push(
      `| ${sig.index} | ${sig.label} | ${shiftCol} | ${sig.protonCount} | ${sig.integral.toFixed(4)} | ${sig.normalizedIntegralPerProton.toFixed(4)} | ${sig.analyteTotalMmol.toFixed(4)} | ${purityCol} | ${yieldCol} |`,
    );
  }

  if (result.warnings.length > 0) {
    lines.push("");
    lines.push("**Diagnostic Warnings:**");
    for (const warning of result.warnings) {
      lines.push(`- ${warning}`);
    }
  }

  return lines.join("\n");
}
