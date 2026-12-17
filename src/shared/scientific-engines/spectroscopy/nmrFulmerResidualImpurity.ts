/**
 * Fulmer NMR Trace Solvent & Laboratory Impurity Identifier
 *
 * Embeds curated Organometallics 2010 (Fulmer et al., Organometallics 2010, 29, 2176-2179)
 * and Gottlieb et al. (J. Org. Chem. 1997, 62, 7512-7515) 1H and 13C NMR chemical shifts,
 * multiplicities, scalar couplings, and proton stoichiometries for 30 common laboratory
 * trace solvents, moisture, stabilizers, greases, reagents, and dissolved gases across
 * CDCl3, DMSO-d6, CD3CN, CD3OD, and D2O.
 *
 * Provides:
 *  - Deuterated lock-solvent residual reference peak matching
 *  - Single-peak 1H / 13C trace impurity candidate lookup with labile-proton shift tolerance
 *  - Optimal 1-to-1 spin-system resonance assignment
 *  - Least-squares 1H integral stoichiometry cosine verification & molar equivalent estimation
 *  - Joint 1H + 13C cross-nucleus corroboration (e.g., distinguishing polymeric grease vs n-hexane)
 *  - Parsimonious primary impurity set decomposition and gravimetric wt% estimation
 */

export type FulmerNmrSolvent =
  | "CDCl3"
  | "DMSO-d6"
  | "CD3CN"
  | "CD3OD"
  | "D2O";

export const SUPPORTED_FULMER_SOLVENTS: readonly FulmerNmrSolvent[] = [
  "CDCl3",
  "DMSO-d6",
  "CD3CN",
  "CD3OD",
  "D2O",
] as const;

export type NmrNucleus = "1H" | "13C";

export type NmrMultiplicity =
  | "s"
  | "br s"
  | "d"
  | "t"
  | "q"
  | "quint"
  | "sept"
  | "dd"
  | "m";

export type CarbonMultiplicityType = "CH3" | "CH2" | "CH" | "C";

export type FulmerImpurityCategory =
  | "moisture"
  | "solvent"
  | "grease_lubricant"
  | "stabilizer"
  | "reagent_base_acid"
  | "gas";

export const DEFAULT_TOLERANCE_1H_PPM = 0.05;
export const DEFAULT_EXCHANGEABLE_TOLERANCE_1H_PPM = 0.25;
export const DEFAULT_TOLERANCE_13C_PPM = 0.6;
export const DEFAULT_MIN_COMPOSITE_SCORE = 0.35;

export interface DeuteratedSolventResonance {
  readonly nucleus: NmrNucleus;
  readonly shiftPpm: number;
  readonly multiplicity: NmrMultiplicity;
  readonly couplingHz?: number;
  readonly assignment: string;
}

export interface DeuteratedSolventReference {
  readonly solvent: FulmerNmrSolvent;
  readonly name: string;
  readonly formula: string;
  readonly residual1H: readonly DeuteratedSolventResonance[];
  readonly residual13C: readonly DeuteratedSolventResonance[];
}

export interface Fulmer1HSignal {
  readonly assignment: string;
  readonly shiftPpm: number;
  readonly multiplicity: NmrMultiplicity;
  readonly protonCount: number;
  readonly couplingHz?: number;
  readonly isExchangeable?: boolean;
  readonly exchangeDecoupledMultiplicity?: NmrMultiplicity;
  readonly isPolymericEnvelope?: boolean;
}

export interface Fulmer13CSignal {
  readonly assignment: string;
  readonly shiftPpm: number;
  readonly carbonType?: CarbonMultiplicityType;
}

export interface FulmerSolventSpectrum {
  readonly signals1H: readonly Fulmer1HSignal[];
  readonly signals13C: readonly Fulmer13CSignal[];
}

export interface FulmerImpurityEntry {
  readonly id: string;
  readonly name: string;
  readonly formula: string;
  readonly molecularWeight: number;
  readonly category: FulmerImpurityCategory;
  readonly aliases: readonly string[];
  readonly spectra: Readonly<
    Partial<Record<FulmerNmrSolvent, FulmerSolventSpectrum>>
  >;
}

export interface MeasuredNmrPeak {
  readonly shiftPpm: number;
  readonly multiplicity?: NmrMultiplicity | string;
  readonly integral?: number;
  readonly couplingHz?: number;
  readonly carbonType?: CarbonMultiplicityType;
  readonly label?: string;
}

export interface LookupSinglePeakOptions {
  readonly solvent: FulmerNmrSolvent | string;
  readonly nucleus: NmrNucleus;
  readonly peak: MeasuredNmrPeak;
  readonly tolerance1HPpm?: number;
  readonly exchangeableTolerance1HPpm?: number;
  readonly tolerance13CPpm?: number;
  readonly strictMultiplicity?: boolean;
}

export interface SinglePeakImpurityMatch {
  readonly impurityId: string;
  readonly impurityName: string;
  readonly formula: string;
  readonly category: FulmerImpurityCategory;
  readonly nucleus: NmrNucleus;
  readonly solvent: FulmerNmrSolvent;
  readonly assignment: string;
  readonly referenceShiftPpm: number;
  readonly measuredShiftPpm: number;
  readonly deltaPpm: number;
  readonly absErrorPpm: number;
  readonly effectiveTolerancePpm: number;
  readonly referenceMultiplicity?: NmrMultiplicity;
  readonly measuredMultiplicity?: NmrMultiplicity;
  readonly multiplicityCompatibility: number;
  readonly isExchangeable: boolean;
  readonly matchScore: number;
}

export interface ResidualSolventPeakMatch {
  readonly peakIndex: number;
  readonly nucleus: NmrNucleus;
  readonly solvent: FulmerNmrSolvent;
  readonly measuredShiftPpm: number;
  readonly referenceShiftPpm: number;
  readonly deltaPpm: number;
  readonly assignment: string;
}

export interface MatchedImpurityResonance {
  readonly nucleus: NmrNucleus;
  readonly peakIndex: number;
  readonly assignment: string;
  readonly referenceShiftPpm: number;
  readonly measuredShiftPpm: number;
  readonly deltaPpm: number;
  readonly referenceMultiplicity?: NmrMultiplicity;
  readonly measuredMultiplicity?: NmrMultiplicity;
  readonly expectedProtonCount?: number;
  readonly measuredIntegral?: number;
  readonly isExchangeable: boolean;
  readonly resonanceScore: number;
}

export type ImpurityConfidenceLevel = "high" | "medium" | "low";

export interface IdentifiedFulmerImpurity {
  readonly impurityId: string;
  readonly impurityName: string;
  readonly formula: string;
  readonly molecularWeight: number;
  readonly category: FulmerImpurityCategory;
  readonly solvent: FulmerNmrSolvent;
  readonly confidence: ImpurityConfidenceLevel;
  readonly compositeScore: number;
  readonly matched1H: readonly MatchedImpurityResonance[];
  readonly missingNonExchangeable1H: readonly string[];
  readonly matched13C: readonly MatchedImpurityResonance[];
  readonly missing13C: readonly string[];
  readonly nonExchangeable1HCoverage: number;
  readonly carbon13Coverage: number;
  readonly corroboratedByBothNuclei: boolean;
  readonly meanAbsError1HPpm: number | null;
  readonly meanAbsError13CPpm: number | null;
  readonly integralStoichiometryCosine: number | null;
  readonly estimatedMolarEquivalents: number | null;
  readonly estimatedMassPerMolAnalyteG: number | null;
  readonly estimatedBinaryWeightPercent: number | null;
  readonly diagnosticNotes: readonly string[];
}

export interface IdentifyFulmerImpuritiesOptions {
  readonly solvent: FulmerNmrSolvent | string;
  readonly peaks1H?: readonly MeasuredNmrPeak[];
  readonly peaks13C?: readonly MeasuredNmrPeak[];
  readonly tolerance1HPpm?: number;
  readonly exchangeableTolerance1HPpm?: number;
  readonly tolerance13CPpm?: number;
  readonly strictMultiplicity?: boolean;
  readonly minCompositeScore?: number;
  readonly analyteMolecularWeight?: number;
  readonly analyteEquivalents?: number;
}

export interface FulmerImpurityIdentificationReport {
  readonly solvent: FulmerNmrSolvent;
  readonly solventReference: DeuteratedSolventReference;
  readonly residualSolventMatches: readonly ResidualSolventPeakMatch[];
  readonly identifiedImpurities: readonly IdentifiedFulmerImpurity[];
  readonly primaryAssignedImpurities: readonly IdentifiedFulmerImpurity[];
  readonly unexplained1HPeakIndices: readonly number[];
  readonly unexplained13CPeakIndices: readonly number[];
  readonly explained1HFraction: number;
  readonly explained13CFraction: number;
  readonly totalPrimaryImpurityWeightPercent: number | null;
  readonly estimatedAnalyteWeightPurityPercent: number | null;
}

/**
 * Residual proton and carbon-13 lock-solvent reference signals (Fulmer 2010).
 */
export const FULMER_DEUTERATED_SOLVENT_REFERENCES: Readonly<
  Record<FulmerNmrSolvent, DeuteratedSolventReference>
> = {
  CDCl3: {
    solvent: "CDCl3",
    name: "Chloroform-d",
    formula: "CDCl3",
    residual1H: [
      {
        nucleus: "1H",
        shiftPpm: 7.26,
        multiplicity: "s",
        assignment: "CHCl3 residual",
      },
    ],
    residual13C: [
      {
        nucleus: "13C",
        shiftPpm: 77.16,
        multiplicity: "t",
        couplingHz: 32.0,
        assignment: "CDCl3 (1:1:1 triplet)",
      },
    ],
  },
  "DMSO-d6": {
    solvent: "DMSO-d6",
    name: "Dimethyl sulfoxide-d6",
    formula: "C2D6OS",
    residual1H: [
      {
        nucleus: "1H",
        shiftPpm: 2.5,
        multiplicity: "quint",
        couplingHz: 1.9,
        assignment: "CHD2SOCD3 residual",
      },
    ],
    residual13C: [
      {
        nucleus: "13C",
        shiftPpm: 39.52,
        multiplicity: "sept",
        couplingHz: 21.0,
        assignment: "(CD3)2SO (1:3:6:7:6:3:1 septet)",
      },
    ],
  },
  CD3CN: {
    solvent: "CD3CN",
    name: "Acetonitrile-d3",
    formula: "C2D3N",
    residual1H: [
      {
        nucleus: "1H",
        shiftPpm: 1.94,
        multiplicity: "quint",
        couplingHz: 2.5,
        assignment: "CHD2CN residual",
      },
    ],
    residual13C: [
      {
        nucleus: "13C",
        shiftPpm: 118.26,
        multiplicity: "s",
        assignment: "CD3CN nitrile C",
      },
      {
        nucleus: "13C",
        shiftPpm: 1.32,
        multiplicity: "sept",
        couplingHz: 21.0,
        assignment: "CD3CN methyl C",
      },
    ],
  },
  CD3OD: {
    solvent: "CD3OD",
    name: "Methanol-d4",
    formula: "CD4O",
    residual1H: [
      {
        nucleus: "1H",
        shiftPpm: 3.31,
        multiplicity: "quint",
        couplingHz: 1.7,
        assignment: "CHD2OD residual",
      },
    ],
    residual13C: [
      {
        nucleus: "13C",
        shiftPpm: 49.0,
        multiplicity: "sept",
        couplingHz: 21.4,
        assignment: "CD3OD methyl C",
      },
    ],
  },
  D2O: {
    solvent: "D2O",
    name: "Deuterium oxide",
    formula: "D2O",
    residual1H: [
      {
        nucleus: "1H",
        shiftPpm: 4.79,
        multiplicity: "s",
        assignment: "HDO residual",
      },
    ],
    residual13C: [],
  },
};

/**
 * Curated 30 laboratory trace impurities from Fulmer et al. (Organometallics 2010, 29, 2176-2179)
 * and Gottlieb et al. (J. Org. Chem. 1997, 62, 7512-7515) across CDCl3, DMSO-d6, CD3CN, CD3OD, D2O.
 */
export const FULMER_TRACE_IMPURITIES: readonly FulmerImpurityEntry[] = [
  {
    id: "H2O",
    name: "Water",
    formula: "H2O",
    molecularWeight: 18.015,
    category: "moisture",
    aliases: ["water", "moisture", "HDO"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "H2O",
            shiftPpm: 1.56,
            multiplicity: "s",
            protonCount: 2,
            isExchangeable: true,
          },
        ],
        signals13C: [],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "H2O/HDO",
            shiftPpm: 3.33,
            multiplicity: "br s",
            protonCount: 2,
            isExchangeable: true,
          },
        ],
        signals13C: [],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "H2O/HDO",
            shiftPpm: 2.13,
            multiplicity: "s",
            protonCount: 2,
            isExchangeable: true,
          },
        ],
        signals13C: [],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "H2O/HDO",
            shiftPpm: 4.87,
            multiplicity: "s",
            protonCount: 2,
            isExchangeable: true,
          },
        ],
        signals13C: [],
      },
    },
  },
  {
    id: "EtOAc",
    name: "Ethyl acetate",
    formula: "C4H8O2",
    molecularWeight: 88.106,
    category: "solvent",
    aliases: ["ethyl acetate", "EA", "AcOEt"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 4.12,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.1,
          },
          {
            assignment: "COCH3",
            shiftPpm: 2.05,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "CH2CH3",
            shiftPpm: 1.26,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 171.36, carbonType: "C" },
          { assignment: "OCH2", shiftPpm: 60.49, carbonType: "CH2" },
          { assignment: "COCH3", shiftPpm: 21.04, carbonType: "CH3" },
          { assignment: "CH2CH3", shiftPpm: 14.19, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 4.03,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.1,
          },
          {
            assignment: "COCH3",
            shiftPpm: 1.99,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "CH2CH3",
            shiftPpm: 1.17,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 170.31, carbonType: "C" },
          { assignment: "OCH2", shiftPpm: 59.74, carbonType: "CH2" },
          { assignment: "COCH3", shiftPpm: 20.68, carbonType: "CH3" },
          { assignment: "CH2CH3", shiftPpm: 14.4, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 4.06,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.1,
          },
          {
            assignment: "COCH3",
            shiftPpm: 1.97,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "CH2CH3",
            shiftPpm: 1.2,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 171.68, carbonType: "C" },
          { assignment: "OCH2", shiftPpm: 60.98, carbonType: "CH2" },
          { assignment: "COCH3", shiftPpm: 20.83, carbonType: "CH3" },
          { assignment: "CH2CH3", shiftPpm: 14.54, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 4.09,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.1,
          },
          {
            assignment: "COCH3",
            shiftPpm: 2.01,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "CH2CH3",
            shiftPpm: 1.24,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 172.89, carbonType: "C" },
          { assignment: "OCH2", shiftPpm: 61.5, carbonType: "CH2" },
          { assignment: "COCH3", shiftPpm: 20.88, carbonType: "CH3" },
          { assignment: "CH2CH3", shiftPpm: 14.49, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 4.14,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.1,
          },
          {
            assignment: "COCH3",
            shiftPpm: 2.07,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "CH2CH3",
            shiftPpm: 1.24,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 175.26, carbonType: "C" },
          { assignment: "OCH2", shiftPpm: 62.32, carbonType: "CH2" },
          { assignment: "COCH3", shiftPpm: 21.15, carbonType: "CH3" },
          { assignment: "CH2CH3", shiftPpm: 13.92, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "DCM",
    name: "Dichloromethane",
    formula: "CH2Cl2",
    molecularWeight: 84.933,
    category: "solvent",
    aliases: ["dichloromethane", "methylene chloride", "CH2Cl2"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH2Cl2",
            shiftPpm: 5.3,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl2", shiftPpm: 53.52, carbonType: "CH2" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH2Cl2",
            shiftPpm: 5.76,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl2", shiftPpm: 54.95, carbonType: "CH2" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH2Cl2",
            shiftPpm: 5.44,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl2", shiftPpm: 54.84, carbonType: "CH2" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH2Cl2",
            shiftPpm: 5.49,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl2", shiftPpm: 54.78, carbonType: "CH2" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "CH2Cl2",
            shiftPpm: 5.29,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [],
      },
    },
  },
  {
    id: "THF",
    name: "Tetrahydrofuran",
    formula: "C4H8O",
    molecularWeight: 72.107,
    category: "solvent",
    aliases: ["tetrahydrofuran"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH2(2,5)",
            shiftPpm: 3.76,
            multiplicity: "m",
            protonCount: 4,
          },
          {
            assignment: "CH2(3,4)",
            shiftPpm: 1.85,
            multiplicity: "m",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "OCH2(2,5)", shiftPpm: 67.97, carbonType: "CH2" },
          { assignment: "CH2(3,4)", shiftPpm: 25.62, carbonType: "CH2" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH2(2,5)",
            shiftPpm: 3.6,
            multiplicity: "m",
            protonCount: 4,
          },
          {
            assignment: "CH2(3,4)",
            shiftPpm: 1.76,
            multiplicity: "m",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "OCH2(2,5)", shiftPpm: 67.03, carbonType: "CH2" },
          { assignment: "CH2(3,4)", shiftPpm: 25.14, carbonType: "CH2" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH2(2,5)",
            shiftPpm: 3.64,
            multiplicity: "m",
            protonCount: 4,
          },
          {
            assignment: "CH2(3,4)",
            shiftPpm: 1.8,
            multiplicity: "m",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "OCH2(2,5)", shiftPpm: 68.33, carbonType: "CH2" },
          { assignment: "CH2(3,4)", shiftPpm: 26.27, carbonType: "CH2" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH2(2,5)",
            shiftPpm: 3.71,
            multiplicity: "m",
            protonCount: 4,
          },
          {
            assignment: "CH2(3,4)",
            shiftPpm: 1.87,
            multiplicity: "m",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "OCH2(2,5)", shiftPpm: 68.83, carbonType: "CH2" },
          { assignment: "CH2(3,4)", shiftPpm: 26.48, carbonType: "CH2" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH2(2,5)",
            shiftPpm: 3.74,
            multiplicity: "m",
            protonCount: 4,
          },
          {
            assignment: "CH2(3,4)",
            shiftPpm: 1.88,
            multiplicity: "m",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "OCH2(2,5)", shiftPpm: 68.68, carbonType: "CH2" },
          { assignment: "CH2(3,4)", shiftPpm: 25.67, carbonType: "CH2" },
        ],
      },
    },
  },
  {
    id: "DMF",
    name: "N,N-Dimethylformamide",
    formula: "C3H7NO",
    molecularWeight: 73.095,
    category: "solvent",
    aliases: ["dimethylformamide", "N,N-dimethylformamide"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CHO",
            shiftPpm: 8.02,
            multiplicity: "s",
            protonCount: 1,
          },
          {
            assignment: "NCH3(a)",
            shiftPpm: 2.96,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "NCH3(b)",
            shiftPpm: 2.88,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CHO", shiftPpm: 162.62, carbonType: "CH" },
          { assignment: "NCH3(a)", shiftPpm: 36.5, carbonType: "CH3" },
          { assignment: "NCH3(b)", shiftPpm: 31.45, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CHO",
            shiftPpm: 7.95,
            multiplicity: "s",
            protonCount: 1,
          },
          {
            assignment: "NCH3(a)",
            shiftPpm: 2.89,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "NCH3(b)",
            shiftPpm: 2.73,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CHO", shiftPpm: 162.29, carbonType: "CH" },
          { assignment: "NCH3(a)", shiftPpm: 35.73, carbonType: "CH3" },
          { assignment: "NCH3(b)", shiftPpm: 30.73, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CHO",
            shiftPpm: 7.92,
            multiplicity: "s",
            protonCount: 1,
          },
          {
            assignment: "NCH3(a)",
            shiftPpm: 2.89,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "NCH3(b)",
            shiftPpm: 2.77,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CHO", shiftPpm: 163.31, carbonType: "CH" },
          { assignment: "NCH3(a)", shiftPpm: 36.57, carbonType: "CH3" },
          { assignment: "NCH3(b)", shiftPpm: 31.32, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CHO",
            shiftPpm: 7.97,
            multiplicity: "s",
            protonCount: 1,
          },
          {
            assignment: "NCH3(a)",
            shiftPpm: 2.99,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "NCH3(b)",
            shiftPpm: 2.86,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CHO", shiftPpm: 164.73, carbonType: "CH" },
          { assignment: "NCH3(a)", shiftPpm: 36.89, carbonType: "CH3" },
          { assignment: "NCH3(b)", shiftPpm: 31.61, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "CHO",
            shiftPpm: 7.92,
            multiplicity: "s",
            protonCount: 1,
          },
          {
            assignment: "NCH3(a)",
            shiftPpm: 3.01,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "NCH3(b)",
            shiftPpm: 2.85,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CHO", shiftPpm: 165.53, carbonType: "CH" },
          { assignment: "NCH3(a)", shiftPpm: 37.54, carbonType: "CH3" },
          { assignment: "NCH3(b)", shiftPpm: 32.03, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "DMSO",
    name: "Dimethyl sulfoxide",
    formula: "C2H6OS",
    molecularWeight: 78.133,
    category: "solvent",
    aliases: ["dimethyl sulfoxide"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "(CH3)2SO",
            shiftPpm: 2.62,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "(CH3)2SO", shiftPpm: 40.76, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "(CH3)2SO",
            shiftPpm: 2.54,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "(CH3)2SO", shiftPpm: 40.45, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "(CH3)2SO",
            shiftPpm: 2.5,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "(CH3)2SO", shiftPpm: 41.31, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "(CH3)2SO",
            shiftPpm: 2.65,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "(CH3)2SO", shiftPpm: 40.45, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "(CH3)2SO",
            shiftPpm: 2.71,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "(CH3)2SO", shiftPpm: 39.39, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "acetone",
    name: "Acetone",
    formula: "C3H6O",
    molecularWeight: 58.08,
    category: "solvent",
    aliases: ["propan-2-one", "2-propanone"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "(CH3)2CO",
            shiftPpm: 2.17,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 207.07, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.92, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "(CH3)2CO",
            shiftPpm: 2.09,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 206.31, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.56, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "(CH3)2CO",
            shiftPpm: 2.08,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 207.43, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.91, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "(CH3)2CO",
            shiftPpm: 2.15,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 209.67, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.67, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "(CH3)2CO",
            shiftPpm: 2.22,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "C=O", shiftPpm: 215.94, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.89, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "MeOH",
    name: "Methanol",
    formula: "CH4O",
    molecularWeight: 32.042,
    category: "solvent",
    aliases: ["methanol", "CH3OH"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 3.49,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "OH",
            shiftPpm: 1.09,
            multiplicity: "br s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [{ assignment: "CH3", shiftPpm: 50.41, carbonType: "CH3" }],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 3.16,
            multiplicity: "d",
            protonCount: 3,
            couplingHz: 5.2,
            exchangeDecoupledMultiplicity: "s",
          },
          {
            assignment: "OH",
            shiftPpm: 4.01,
            multiplicity: "q",
            protonCount: 1,
            couplingHz: 5.2,
            isExchangeable: true,
          },
        ],
        signals13C: [{ assignment: "CH3", shiftPpm: 48.59, carbonType: "CH3" }],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 3.28,
            multiplicity: "d",
            protonCount: 3,
            couplingHz: 5.3,
            exchangeDecoupledMultiplicity: "s",
          },
          {
            assignment: "OH",
            shiftPpm: 2.16,
            multiplicity: "q",
            protonCount: 1,
            couplingHz: 5.3,
            isExchangeable: true,
          },
        ],
        signals13C: [{ assignment: "CH3", shiftPpm: 49.9, carbonType: "CH3" }],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 3.34,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [{ assignment: "CH3", shiftPpm: 49.86, carbonType: "CH3" }],
      },
      D2O: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 3.34,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [{ assignment: "CH3", shiftPpm: 49.5, carbonType: "CH3" }],
      },
    },
  },
  {
    id: "EtOH",
    name: "Ethanol",
    formula: "C2H6O",
    molecularWeight: 46.069,
    category: "solvent",
    aliases: ["ethanol", "CH3CH2OH"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.72,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.25,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.0,
          },
          {
            assignment: "OH",
            shiftPpm: 1.32,
            multiplicity: "br s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 58.28, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 18.41, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.44,
            multiplicity: "m",
            protonCount: 2,
            exchangeDecoupledMultiplicity: "q",
          },
          {
            assignment: "CH3",
            shiftPpm: 1.06,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.0,
          },
          {
            assignment: "OH",
            shiftPpm: 4.35,
            multiplicity: "t",
            protonCount: 1,
            couplingHz: 5.0,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 56.07, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 18.51, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.54,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.12,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.0,
          },
          {
            assignment: "OH",
            shiftPpm: 2.47,
            multiplicity: "t",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 57.96, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 18.8, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.6,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.18,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 58.26, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 18.4, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.65,
            multiplicity: "q",
            protonCount: 2,
            couplingHz: 7.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.17,
            multiplicity: "t",
            protonCount: 3,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 58.05, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 17.47, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "toluene",
    name: "Toluene",
    formula: "C7H8",
    molecularWeight: 92.141,
    category: "solvent",
    aliases: ["methylbenzene", "PhMe"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.25,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(2,4,6)",
            shiftPpm: 7.17,
            multiplicity: "m",
            protonCount: 3,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.36,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "C(1)", shiftPpm: 137.89, carbonType: "C" },
          { assignment: "CH(2,6)", shiftPpm: 129.07, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 128.26, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 125.33, carbonType: "CH" },
          { assignment: "ArCH3", shiftPpm: 21.46, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.25,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(2,4,6)",
            shiftPpm: 7.18,
            multiplicity: "m",
            protonCount: 3,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.3,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "C(1)", shiftPpm: 137.35, carbonType: "C" },
          { assignment: "CH(2,6)", shiftPpm: 128.88, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 128.18, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 125.29, carbonType: "CH" },
          { assignment: "ArCH3", shiftPpm: 20.99, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.27,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(2,4,6)",
            shiftPpm: 7.19,
            multiplicity: "m",
            protonCount: 3,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.33,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "C(1)", shiftPpm: 138.9, carbonType: "C" },
          { assignment: "CH(2,6)", shiftPpm: 129.94, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 129.23, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 126.28, carbonType: "CH" },
          { assignment: "ArCH3", shiftPpm: 21.5, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.22,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(2,4,6)",
            shiftPpm: 7.15,
            multiplicity: "m",
            protonCount: 3,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.32,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "C(1)", shiftPpm: 138.85, carbonType: "C" },
          { assignment: "CH(2,6)", shiftPpm: 129.91, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 129.2, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 126.29, carbonType: "CH" },
          { assignment: "ArCH3", shiftPpm: 21.5, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "Et2O",
    name: "Diethyl ether",
    formula: "C4H10O",
    molecularWeight: 74.123,
    category: "solvent",
    aliases: ["diethyl ether", "ether"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.48,
            multiplicity: "q",
            protonCount: 4,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.21,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 65.91, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 15.2, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.38,
            multiplicity: "q",
            protonCount: 4,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.09,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 65.26, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 15.12, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.42,
            multiplicity: "q",
            protonCount: 4,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.12,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 66.32, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 15.63, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.49,
            multiplicity: "q",
            protonCount: 4,
            couplingHz: 7.0,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.18,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 66.88, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 15.46, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.56,
            multiplicity: "q",
            protonCount: 4,
            couplingHz: 7.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.17,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 66.42, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 14.77, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "hexane",
    name: "n-Hexane",
    formula: "C6H14",
    molecularWeight: 86.178,
    category: "solvent",
    aliases: ["n-hexane", "hexanes"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH2(2-5)",
            shiftPpm: 1.26,
            multiplicity: "m",
            protonCount: 8,
          },
          {
            assignment: "CH3(1,6)",
            shiftPpm: 0.88,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 6.8,
          },
        ],
        signals13C: [
          { assignment: "CH2(3,4)", shiftPpm: 31.64, carbonType: "CH2" },
          { assignment: "CH2(2,5)", shiftPpm: 22.7, carbonType: "CH2" },
          { assignment: "CH3(1,6)", shiftPpm: 14.14, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH2(2-5)",
            shiftPpm: 1.25,
            multiplicity: "m",
            protonCount: 8,
          },
          {
            assignment: "CH3(1,6)",
            shiftPpm: 0.86,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 6.8,
          },
        ],
        signals13C: [
          { assignment: "CH2(3,4)", shiftPpm: 31.29, carbonType: "CH2" },
          { assignment: "CH2(2,5)", shiftPpm: 22.05, carbonType: "CH2" },
          { assignment: "CH3(1,6)", shiftPpm: 13.88, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH2(2-5)",
            shiftPpm: 1.28,
            multiplicity: "m",
            protonCount: 8,
          },
          {
            assignment: "CH3(1,6)",
            shiftPpm: 0.89,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 6.8,
          },
        ],
        signals13C: [
          { assignment: "CH2(3,4)", shiftPpm: 32.36, carbonType: "CH2" },
          { assignment: "CH2(2,5)", shiftPpm: 23.4, carbonType: "CH2" },
          { assignment: "CH3(1,6)", shiftPpm: 14.43, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH2(2-5)",
            shiftPpm: 1.29,
            multiplicity: "m",
            protonCount: 8,
          },
          {
            assignment: "CH3(1,6)",
            shiftPpm: 0.9,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 6.8,
          },
        ],
        signals13C: [
          { assignment: "CH2(3,4)", shiftPpm: 32.73, carbonType: "CH2" },
          { assignment: "CH2(2,5)", shiftPpm: 23.75, carbonType: "CH2" },
          { assignment: "CH3(1,6)", shiftPpm: 14.45, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "grease",
    name: "Hydrocarbon grease",
    formula: "(CH2)n",
    molecularWeight: 420.8,
    category: "grease_lubricant",
    aliases: ["H grease", "petrolatum", "vacuum grease", "alkane grease"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "(CH2)n",
            shiftPpm: 1.26,
            multiplicity: "br s",
            protonCount: 56,
            isPolymericEnvelope: true,
          },
          {
            assignment: "terminal CH3",
            shiftPpm: 0.86,
            multiplicity: "m",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "(CH2)n", shiftPpm: 29.71, carbonType: "CH2" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "(CH2)n",
            shiftPpm: 1.24,
            multiplicity: "br s",
            protonCount: 56,
            isPolymericEnvelope: true,
          },
          {
            assignment: "terminal CH3",
            shiftPpm: 0.85,
            multiplicity: "m",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "(CH2)n", shiftPpm: 29.2, carbonType: "CH2" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "(CH2)n",
            shiftPpm: 1.27,
            multiplicity: "br s",
            protonCount: 56,
            isPolymericEnvelope: true,
          },
          {
            assignment: "terminal CH3",
            shiftPpm: 0.87,
            multiplicity: "m",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "(CH2)n", shiftPpm: 30.42, carbonType: "CH2" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "(CH2)n",
            shiftPpm: 1.29,
            multiplicity: "br s",
            protonCount: 56,
            isPolymericEnvelope: true,
          },
          {
            assignment: "terminal CH3",
            shiftPpm: 0.88,
            multiplicity: "m",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "(CH2)n", shiftPpm: 30.73, carbonType: "CH2" },
        ],
      },
    },
  },
  {
    id: "silicone",
    name: "Silicone grease (PDMS)",
    formula: "(C2H6OSi)n",
    molecularWeight: 74.154,
    category: "grease_lubricant",
    aliases: [
      "silicone grease",
      "PDMS",
      "polydimethylsiloxane",
      "Dow Corning grease",
    ],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "Si(CH3)2",
            shiftPpm: 0.07,
            multiplicity: "s",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "Si(CH3)2", shiftPpm: 1.04, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "Si(CH3)2",
            shiftPpm: -0.06,
            multiplicity: "s",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "Si(CH3)2", shiftPpm: 1.35, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "Si(CH3)2",
            shiftPpm: 0.08,
            multiplicity: "s",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "Si(CH3)2", shiftPpm: 1.4, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "Si(CH3)2",
            shiftPpm: 0.1,
            multiplicity: "s",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [
          { assignment: "Si(CH3)2", shiftPpm: 1.52, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "Si(CH3)2",
            shiftPpm: 0.1,
            multiplicity: "s",
            protonCount: 6,
            isPolymericEnvelope: true,
          },
        ],
        signals13C: [],
      },
    },
  },
  {
    id: "BHT",
    name: "Butylated hydroxytoluene (BHT)",
    formula: "C15H24O",
    molecularWeight: 220.356,
    category: "stabilizer",
    aliases: ["2,6-di-tert-butyl-4-methylphenol", "butylated hydroxytoluene"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 6.98,
            multiplicity: "s",
            protonCount: 2,
          },
          {
            assignment: "ArOH",
            shiftPpm: 5.01,
            multiplicity: "s",
            protonCount: 1,
            isExchangeable: true,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.27,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.43,
            multiplicity: "s",
            protonCount: 18,
          },
        ],
        signals13C: [
          { assignment: "ArC(OH)", shiftPpm: 151.55, carbonType: "C" },
          { assignment: "ArC(tBu)", shiftPpm: 135.87, carbonType: "C" },
          { assignment: "ArC(Me)", shiftPpm: 128.27, carbonType: "C" },
          { assignment: "ArCH", shiftPpm: 125.55, carbonType: "CH" },
          { assignment: "C(CH3)3", shiftPpm: 34.25, carbonType: "C" },
          { assignment: "C(CH3)3 methyls", shiftPpm: 30.33, carbonType: "CH3" },
          { assignment: "ArCH3", shiftPpm: 21.2, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 6.87,
            multiplicity: "s",
            protonCount: 2,
          },
          {
            assignment: "ArOH",
            shiftPpm: 6.65,
            multiplicity: "s",
            protonCount: 1,
            isExchangeable: true,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.18,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.36,
            multiplicity: "s",
            protonCount: 18,
          },
        ],
        signals13C: [
          { assignment: "ArC(OH)", shiftPpm: 151.47, carbonType: "C" },
          { assignment: "ArC(tBu)", shiftPpm: 139.12, carbonType: "C" },
          { assignment: "ArC(Me)", shiftPpm: 127.97, carbonType: "C" },
          { assignment: "ArCH", shiftPpm: 125.04, carbonType: "CH" },
          { assignment: "C(CH3)3", shiftPpm: 34.5, carbonType: "C" },
          { assignment: "C(CH3)3 methyls", shiftPpm: 30.44, carbonType: "CH3" },
          { assignment: "ArCH3", shiftPpm: 20.97, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 6.97,
            multiplicity: "s",
            protonCount: 2,
          },
          {
            assignment: "ArOH",
            shiftPpm: 5.2,
            multiplicity: "s",
            protonCount: 1,
            isExchangeable: true,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.22,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.39,
            multiplicity: "s",
            protonCount: 18,
          },
        ],
        signals13C: [
          { assignment: "ArC(OH)", shiftPpm: 152.42, carbonType: "C" },
          { assignment: "ArC(tBu)", shiftPpm: 138.13, carbonType: "C" },
          { assignment: "ArC(Me)", shiftPpm: 129.61, carbonType: "C" },
          { assignment: "ArCH", shiftPpm: 126.38, carbonType: "CH" },
          { assignment: "C(CH3)3", shiftPpm: 35.05, carbonType: "C" },
          { assignment: "C(CH3)3 methyls", shiftPpm: 30.6, carbonType: "CH3" },
          { assignment: "ArCH3", shiftPpm: 21.23, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "ArH(3,5)",
            shiftPpm: 6.92,
            multiplicity: "s",
            protonCount: 2,
          },
          {
            assignment: "ArCH3",
            shiftPpm: 2.21,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.4,
            multiplicity: "s",
            protonCount: 18,
          },
        ],
        signals13C: [
          { assignment: "ArC(OH)", shiftPpm: 152.85, carbonType: "C" },
          { assignment: "ArC(tBu)", shiftPpm: 139.09, carbonType: "C" },
          { assignment: "ArC(Me)", shiftPpm: 129.49, carbonType: "C" },
          { assignment: "ArCH", shiftPpm: 126.11, carbonType: "CH" },
          { assignment: "C(CH3)3", shiftPpm: 35.36, carbonType: "C" },
          { assignment: "C(CH3)3 methyls", shiftPpm: 30.94, carbonType: "CH3" },
          { assignment: "ArCH3", shiftPpm: 21.32, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "MeCN",
    name: "Acetonitrile",
    formula: "C2H3N",
    molecularWeight: 41.053,
    category: "solvent",
    aliases: ["acetonitrile", "CH3CN", "ACN"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH3CN",
            shiftPpm: 2.1,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CN", shiftPpm: 116.43, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 1.89, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH3CN",
            shiftPpm: 2.07,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CN", shiftPpm: 117.91, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 1.03, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH3CN",
            shiftPpm: 1.96,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CN", shiftPpm: 118.26, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 1.79, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH3CN",
            shiftPpm: 2.03,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CN", shiftPpm: 118.06, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 0.85, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "CH3CN",
            shiftPpm: 2.06,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CN", shiftPpm: 119.68, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 1.47, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "AcOH",
    name: "Acetic acid",
    formula: "C2H4O2",
    molecularWeight: 60.052,
    category: "reagent_base_acid",
    aliases: ["acetic acid", "CH3COOH", "HOAc"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 2.1,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "COOH",
            shiftPpm: 11.4,
            multiplicity: "br s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "COOH", shiftPpm: 175.99, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 20.81, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 1.91,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "COOH",
            shiftPpm: 11.96,
            multiplicity: "br s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "COOH", shiftPpm: 171.93, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 20.95, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 1.96,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "COOH", shiftPpm: 173.21, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 20.73, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 1.99,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "COOH", shiftPpm: 175.11, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 20.56, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "CH3",
            shiftPpm: 2.08,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "COOH", shiftPpm: 177.21, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 21.03, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "CHCl3",
    name: "Chloroform",
    formula: "CHCl3",
    molecularWeight: 119.378,
    category: "solvent",
    aliases: ["chloroform", "trichloromethane"],
    spectra: {
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CHCl3",
            shiftPpm: 8.32,
            multiplicity: "s",
            protonCount: 1,
          },
        ],
        signals13C: [
          { assignment: "CHCl3", shiftPpm: 79.16, carbonType: "CH" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CHCl3",
            shiftPpm: 7.58,
            multiplicity: "s",
            protonCount: 1,
          },
        ],
        signals13C: [
          { assignment: "CHCl3", shiftPpm: 79.17, carbonType: "CH" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CHCl3",
            shiftPpm: 7.9,
            multiplicity: "s",
            protonCount: 1,
          },
        ],
        signals13C: [
          { assignment: "CHCl3", shiftPpm: 79.44, carbonType: "CH" },
        ],
      },
    },
  },
  {
    id: "benzene",
    name: "Benzene",
    formula: "C6H6",
    molecularWeight: 78.114,
    category: "solvent",
    aliases: ["PhH"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "ArH",
            shiftPpm: 7.36,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "ArCH", shiftPpm: 128.37, carbonType: "CH" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "ArH",
            shiftPpm: 7.37,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [{ assignment: "ArCH", shiftPpm: 128.3, carbonType: "CH" }],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "ArH",
            shiftPpm: 7.37,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "ArCH", shiftPpm: 129.32, carbonType: "CH" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "ArH",
            shiftPpm: 7.33,
            multiplicity: "s",
            protonCount: 6,
          },
        ],
        signals13C: [
          { assignment: "ArCH", shiftPpm: 129.34, carbonType: "CH" },
        ],
      },
    },
  },
  {
    id: "cyclohexane",
    name: "Cyclohexane",
    formula: "C6H12",
    molecularWeight: 84.162,
    category: "solvent",
    aliases: ["cyH"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH2",
            shiftPpm: 1.43,
            multiplicity: "s",
            protonCount: 12,
          },
        ],
        signals13C: [{ assignment: "CH2", shiftPpm: 26.94, carbonType: "CH2" }],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH2",
            shiftPpm: 1.4,
            multiplicity: "s",
            protonCount: 12,
          },
        ],
        signals13C: [{ assignment: "CH2", shiftPpm: 26.33, carbonType: "CH2" }],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH2",
            shiftPpm: 1.44,
            multiplicity: "s",
            protonCount: 12,
          },
        ],
        signals13C: [{ assignment: "CH2", shiftPpm: 27.63, carbonType: "CH2" }],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH2",
            shiftPpm: 1.45,
            multiplicity: "s",
            protonCount: 12,
          },
        ],
        signals13C: [{ assignment: "CH2", shiftPpm: 27.96, carbonType: "CH2" }],
      },
    },
  },
  {
    id: "pentane",
    name: "n-Pentane",
    formula: "C5H12",
    molecularWeight: 72.151,
    category: "solvent",
    aliases: ["n-pentane"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH2(2-4)",
            shiftPpm: 1.27,
            multiplicity: "m",
            protonCount: 6,
          },
          {
            assignment: "CH3(1,5)",
            shiftPpm: 0.88,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "CH2(3)", shiftPpm: 34.16, carbonType: "CH2" },
          { assignment: "CH2(2,4)", shiftPpm: 22.38, carbonType: "CH2" },
          { assignment: "CH3(1,5)", shiftPpm: 14.08, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH2(2-4)",
            shiftPpm: 1.27,
            multiplicity: "m",
            protonCount: 6,
          },
          {
            assignment: "CH3(1,5)",
            shiftPpm: 0.86,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "CH2(3)", shiftPpm: 33.48, carbonType: "CH2" },
          { assignment: "CH2(2,4)", shiftPpm: 21.7, carbonType: "CH2" },
          { assignment: "CH3(1,5)", shiftPpm: 13.88, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH2(2-4)",
            shiftPpm: 1.29,
            multiplicity: "m",
            protonCount: 6,
          },
          {
            assignment: "CH3(1,5)",
            shiftPpm: 0.89,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "CH2(3)", shiftPpm: 34.83, carbonType: "CH2" },
          { assignment: "CH2(2,4)", shiftPpm: 23.08, carbonType: "CH2" },
          { assignment: "CH3(1,5)", shiftPpm: 14.37, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH2(2-4)",
            shiftPpm: 1.31,
            multiplicity: "m",
            protonCount: 6,
          },
          {
            assignment: "CH3(1,5)",
            shiftPpm: 0.9,
            multiplicity: "t",
            protonCount: 6,
            couplingHz: 7.0,
          },
        ],
        signals13C: [
          { assignment: "CH2(3)", shiftPpm: 35.15, carbonType: "CH2" },
          { assignment: "CH2(2,4)", shiftPpm: 23.38, carbonType: "CH2" },
          { assignment: "CH3(1,5)", shiftPpm: 14.39, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "dioxane",
    name: "1,4-Dioxane",
    formula: "C4H8O2",
    molecularWeight: 88.106,
    category: "solvent",
    aliases: ["1,4-dioxane", "p-dioxane"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.71,
            multiplicity: "s",
            protonCount: 8,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 67.14, carbonType: "CH2" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.57,
            multiplicity: "s",
            protonCount: 8,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 66.36, carbonType: "CH2" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.6,
            multiplicity: "s",
            protonCount: 8,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 67.72, carbonType: "CH2" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.66,
            multiplicity: "s",
            protonCount: 8,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 68.11, carbonType: "CH2" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH2",
            shiftPpm: 3.75,
            multiplicity: "s",
            protonCount: 8,
          },
        ],
        signals13C: [
          { assignment: "OCH2", shiftPpm: 67.19, carbonType: "CH2" },
        ],
      },
    },
  },
  {
    id: "iPrOH",
    name: "2-Propanol",
    formula: "C3H8O",
    molecularWeight: 60.096,
    category: "solvent",
    aliases: ["isopropanol", "2-propanol", "IPA", "i-PrOH"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH",
            shiftPpm: 4.04,
            multiplicity: "sept",
            protonCount: 1,
            couplingHz: 6.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.22,
            multiplicity: "d",
            protonCount: 6,
            couplingHz: 6.1,
          },
          {
            assignment: "OH",
            shiftPpm: 1.5,
            multiplicity: "br s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "OCH", shiftPpm: 64.5, carbonType: "CH" },
          { assignment: "CH3", shiftPpm: 25.14, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH",
            shiftPpm: 3.78,
            multiplicity: "m",
            protonCount: 1,
            exchangeDecoupledMultiplicity: "sept",
          },
          {
            assignment: "CH3",
            shiftPpm: 1.04,
            multiplicity: "d",
            protonCount: 6,
            couplingHz: 6.1,
          },
          {
            assignment: "OH",
            shiftPpm: 4.35,
            multiplicity: "d",
            protonCount: 1,
            couplingHz: 4.3,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "OCH", shiftPpm: 62.02, carbonType: "CH" },
          { assignment: "CH3", shiftPpm: 25.43, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH",
            shiftPpm: 3.87,
            multiplicity: "sept",
            protonCount: 1,
            couplingHz: 6.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.09,
            multiplicity: "d",
            protonCount: 6,
            couplingHz: 6.1,
          },
          {
            assignment: "OH",
            shiftPpm: 2.51,
            multiplicity: "d",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "OCH", shiftPpm: 64.3, carbonType: "CH" },
          { assignment: "CH3", shiftPpm: 25.55, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH",
            shiftPpm: 3.92,
            multiplicity: "sept",
            protonCount: 1,
            couplingHz: 6.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.15,
            multiplicity: "d",
            protonCount: 6,
            couplingHz: 6.1,
          },
        ],
        signals13C: [
          { assignment: "OCH", shiftPpm: 64.71, carbonType: "CH" },
          { assignment: "CH3", shiftPpm: 25.27, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH",
            shiftPpm: 4.02,
            multiplicity: "sept",
            protonCount: 1,
            couplingHz: 6.2,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.17,
            multiplicity: "d",
            protonCount: 6,
            couplingHz: 6.2,
          },
        ],
        signals13C: [
          { assignment: "OCH", shiftPpm: 64.88, carbonType: "CH" },
          { assignment: "CH3", shiftPpm: 24.38, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "tBuOH",
    name: "tert-Butyl alcohol",
    formula: "C4H10O",
    molecularWeight: 74.123,
    category: "solvent",
    aliases: ["tert-butanol", "t-BuOH", "2-methylpropan-2-ol"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.28,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "C(OH)", shiftPpm: 69.15, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 31.25, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.11,
            multiplicity: "s",
            protonCount: 9,
          },
          {
            assignment: "OH",
            shiftPpm: 4.19,
            multiplicity: "s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "C(OH)", shiftPpm: 66.88, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.38, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.16,
            multiplicity: "s",
            protonCount: 9,
          },
          {
            assignment: "OH",
            shiftPpm: 2.51,
            multiplicity: "s",
            protonCount: 1,
            isExchangeable: true,
          },
        ],
        signals13C: [
          { assignment: "C(OH)", shiftPpm: 68.74, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.68, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.21,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "C(OH)", shiftPpm: 69.4, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.91, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.24,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "C(OH)", shiftPpm: 70.36, carbonType: "C" },
          { assignment: "CH3", shiftPpm: 30.29, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "MTBE",
    name: "Methyl tert-butyl ether",
    formula: "C5H12O",
    molecularWeight: 88.15,
    category: "solvent",
    aliases: ["tert-butyl methyl ether", "TBME"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "OCH3",
            shiftPpm: 3.22,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.19,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "OC(CH3)3", shiftPpm: 72.87, carbonType: "C" },
          { assignment: "OCH3", shiftPpm: 49.45, carbonType: "CH3" },
          { assignment: "C(CH3)3", shiftPpm: 26.99, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "OCH3",
            shiftPpm: 3.08,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.11,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "OC(CH3)3", shiftPpm: 72.04, carbonType: "C" },
          { assignment: "OCH3", shiftPpm: 48.7, carbonType: "CH3" },
          { assignment: "C(CH3)3", shiftPpm: 26.79, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "OCH3",
            shiftPpm: 3.13,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.14,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "OC(CH3)3", shiftPpm: 72.81, carbonType: "C" },
          { assignment: "OCH3", shiftPpm: 49.35, carbonType: "CH3" },
          { assignment: "C(CH3)3", shiftPpm: 27.24, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "OCH3",
            shiftPpm: 3.2,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.15,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "OC(CH3)3", shiftPpm: 74.32, carbonType: "C" },
          { assignment: "OCH3", shiftPpm: 49.66, carbonType: "CH3" },
          { assignment: "C(CH3)3", shiftPpm: 27.22, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "OCH3",
            shiftPpm: 3.22,
            multiplicity: "s",
            protonCount: 3,
          },
          {
            assignment: "C(CH3)3",
            shiftPpm: 1.21,
            multiplicity: "s",
            protonCount: 9,
          },
        ],
        signals13C: [
          { assignment: "OC(CH3)3", shiftPpm: 75.62, carbonType: "C" },
          { assignment: "OCH3", shiftPpm: 49.37, carbonType: "CH3" },
          { assignment: "C(CH3)3", shiftPpm: 26.6, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "Et3N",
    name: "Triethylamine",
    formula: "C6H15N",
    molecularWeight: 101.193,
    category: "reagent_base_acid",
    aliases: ["triethylamine", "TEA", "NEt3"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "NCH2",
            shiftPpm: 2.53,
            multiplicity: "q",
            protonCount: 6,
            couplingHz: 7.2,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.03,
            multiplicity: "t",
            protonCount: 9,
            couplingHz: 7.2,
          },
        ],
        signals13C: [
          { assignment: "NCH2", shiftPpm: 46.25, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 11.61, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "NCH2",
            shiftPpm: 2.43,
            multiplicity: "q",
            protonCount: 6,
            couplingHz: 7.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 0.93,
            multiplicity: "t",
            protonCount: 9,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "NCH2", shiftPpm: 45.74, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 11.74, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "NCH2",
            shiftPpm: 2.45,
            multiplicity: "q",
            protonCount: 6,
            couplingHz: 7.1,
          },
          {
            assignment: "CH3",
            shiftPpm: 0.96,
            multiplicity: "t",
            protonCount: 9,
            couplingHz: 7.1,
          },
        ],
        signals13C: [
          { assignment: "NCH2", shiftPpm: 47.1, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 12.38, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "NCH2",
            shiftPpm: 2.58,
            multiplicity: "q",
            protonCount: 6,
            couplingHz: 7.2,
          },
          {
            assignment: "CH3",
            shiftPpm: 1.05,
            multiplicity: "t",
            protonCount: 9,
            couplingHz: 7.2,
          },
        ],
        signals13C: [
          { assignment: "NCH2", shiftPpm: 46.96, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 11.09, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "NCH2",
            shiftPpm: 2.57,
            multiplicity: "q",
            protonCount: 6,
            couplingHz: 7.3,
          },
          {
            assignment: "CH3",
            shiftPpm: 0.99,
            multiplicity: "t",
            protonCount: 9,
            couplingHz: 7.3,
          },
        ],
        signals13C: [
          { assignment: "NCH2", shiftPpm: 47.19, carbonType: "CH2" },
          { assignment: "CH3", shiftPpm: 9.07, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "pyridine",
    name: "Pyridine",
    formula: "C5H5N",
    molecularWeight: 79.102,
    category: "reagent_base_acid",
    aliases: ["py"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "ArH(2,6)",
            shiftPpm: 8.62,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(4)",
            shiftPpm: 7.68,
            multiplicity: "m",
            protonCount: 1,
          },
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.29,
            multiplicity: "m",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH(2,6)", shiftPpm: 149.9, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 135.96, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 123.75, carbonType: "CH" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "ArH(2,6)",
            shiftPpm: 8.58,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(4)",
            shiftPpm: 7.79,
            multiplicity: "m",
            protonCount: 1,
          },
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.39,
            multiplicity: "m",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH(2,6)", shiftPpm: 149.58, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 136.05, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 123.84, carbonType: "CH" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "ArH(2,6)",
            shiftPpm: 8.57,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(4)",
            shiftPpm: 7.73,
            multiplicity: "m",
            protonCount: 1,
          },
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.33,
            multiplicity: "m",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH(2,6)", shiftPpm: 150.76, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 136.89, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 124.57, carbonType: "CH" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "ArH(2,6)",
            shiftPpm: 8.53,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(4)",
            shiftPpm: 7.85,
            multiplicity: "m",
            protonCount: 1,
          },
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.44,
            multiplicity: "m",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH(2,6)", shiftPpm: 150.07, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 138.35, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 125.53, carbonType: "CH" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "ArH(2,6)",
            shiftPpm: 8.52,
            multiplicity: "m",
            protonCount: 2,
          },
          {
            assignment: "ArH(4)",
            shiftPpm: 7.87,
            multiplicity: "m",
            protonCount: 1,
          },
          {
            assignment: "ArH(3,5)",
            shiftPpm: 7.45,
            multiplicity: "m",
            protonCount: 2,
          },
        ],
        signals13C: [
          { assignment: "CH(2,6)", shiftPpm: 149.18, carbonType: "CH" },
          { assignment: "CH(4)", shiftPpm: 138.27, carbonType: "CH" },
          { assignment: "CH(3,5)", shiftPpm: 125.12, carbonType: "CH" },
        ],
      },
    },
  },
  {
    id: "DCE",
    name: "1,2-Dichloroethane",
    formula: "C2H4Cl2",
    molecularWeight: 98.959,
    category: "solvent",
    aliases: ["1,2-dichloroethane"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "ClCH2CH2Cl",
            shiftPpm: 3.73,
            multiplicity: "s",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl", shiftPpm: 43.5, carbonType: "CH2" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "ClCH2CH2Cl",
            shiftPpm: 3.9,
            multiplicity: "s",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl", shiftPpm: 45.02, carbonType: "CH2" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "ClCH2CH2Cl",
            shiftPpm: 3.81,
            multiplicity: "s",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl", shiftPpm: 45.54, carbonType: "CH2" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "ClCH2CH2Cl",
            shiftPpm: 3.78,
            multiplicity: "s",
            protonCount: 4,
          },
        ],
        signals13C: [
          { assignment: "CH2Cl", shiftPpm: 45.11, carbonType: "CH2" },
        ],
      },
    },
  },
  {
    id: "nitromethane",
    name: "Nitromethane",
    formula: "CH3NO2",
    molecularWeight: 61.04,
    category: "solvent",
    aliases: ["MeNO2"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "CH3NO2",
            shiftPpm: 4.33,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CH3NO2", shiftPpm: 62.5, carbonType: "CH3" },
        ],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "CH3NO2",
            shiftPpm: 4.42,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CH3NO2", shiftPpm: 63.28, carbonType: "CH3" },
        ],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "CH3NO2",
            shiftPpm: 4.31,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CH3NO2", shiftPpm: 63.66, carbonType: "CH3" },
        ],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "CH3NO2",
            shiftPpm: 4.34,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CH3NO2", shiftPpm: 63.08, carbonType: "CH3" },
        ],
      },
      D2O: {
        signals1H: [
          {
            assignment: "CH3NO2",
            shiftPpm: 4.4,
            multiplicity: "s",
            protonCount: 3,
          },
        ],
        signals13C: [
          { assignment: "CH3NO2", shiftPpm: 63.22, carbonType: "CH3" },
        ],
      },
    },
  },
  {
    id: "H2",
    name: "Dissolved dihydrogen",
    formula: "H2",
    molecularWeight: 2.016,
    category: "gas",
    aliases: ["hydrogen", "molecular hydrogen", "dihydrogen"],
    spectra: {
      CDCl3: {
        signals1H: [
          {
            assignment: "H2",
            shiftPpm: 4.62,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [],
      },
      "DMSO-d6": {
        signals1H: [
          {
            assignment: "H2",
            shiftPpm: 4.61,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [],
      },
      CD3CN: {
        signals1H: [
          {
            assignment: "H2",
            shiftPpm: 4.57,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [],
      },
      CD3OD: {
        signals1H: [
          {
            assignment: "H2",
            shiftPpm: 4.56,
            multiplicity: "s",
            protonCount: 2,
          },
        ],
        signals13C: [],
      },
    },
  },
] as const;

export const FULMER_IMPURITY_BY_ID: Readonly<
  Record<string, FulmerImpurityEntry>
> = Object.freeze(
  Object.fromEntries(FULMER_TRACE_IMPURITIES.map((entry) => [entry.id, entry])),
);

const SOLVENT_ALIAS_MAP: Readonly<Record<string, FulmerNmrSolvent>> = {
  cdcl3: "CDCl3",
  "chloroform-d": "CDCl3",
  "chloroform-d1": "CDCl3",
  "dmso-d6": "DMSO-d6",
  dmsod6: "DMSO-d6",
  dmso: "DMSO-d6",
  "(cd3)2so": "DMSO-d6",
  cd3cn: "CD3CN",
  "acetonitrile-d3": "CD3CN",
  "mecn-d3": "CD3CN",
  cd3od: "CD3OD",
  "methanol-d4": "CD3OD",
  "meod-d4": "CD3OD",
  meod: "CD3OD",
  d2o: "D2O",
  "deuterium oxide": "D2O",
};

/**
 * Normalizes a deuterated NMR solvent identifier or common laboratory alias.
 */
export function normalizeFulmerSolvent(solvent: string): FulmerNmrSolvent {
  const key = solvent.trim().toLowerCase();
  const normalized = SOLVENT_ALIAS_MAP[key];
  if (!normalized) {
    throw new Error(
      `Unsupported NMR deuterated solvent "${solvent}". Supported solvents: ${SUPPORTED_FULMER_SOLVENTS.join(", ")}.`,
    );
  }
  return normalized;
}

/**
 * Normalizes common NMR multiplicity shorthand strings into canonical IUPAC/ACS tags.
 */
export function normalizeNmrMultiplicity(
  raw?: string,
): NmrMultiplicity | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (trimmed === "") {
    return undefined;
  }
  switch (trimmed) {
    case "s":
    case "singlet":
      return "s";
    case "br s":
    case "brs":
    case "bs":
    case "broad":
    case "broad singlet":
      return "br s";
    case "d":
    case "doublet":
      return "d";
    case "t":
    case "triplet":
      return "t";
    case "q":
    case "quartet":
      return "q";
    case "quint":
    case "quintet":
    case "p":
    case "pentet":
      return "quint";
    case "sept":
    case "septet":
    case "hept":
    case "heptet":
      return "sept";
    case "dd":
    case "doublet of doublets":
      return "dd";
    case "m":
    case "mult":
    case "multiplet":
      return "m";
    default:
      throw new Error(`Unrecognized NMR multiplicity "${raw}".`);
  }
}

/**
 * Resolves an impurity entry by canonical ID, name, formula, or alias (case-insensitive).
 */
export function findFulmerImpurityEntry(
  idOrAlias: string,
): FulmerImpurityEntry | null {
  const query = idOrAlias.trim().toLowerCase();
  if (!query) {
    return null;
  }
  for (const entry of FULMER_TRACE_IMPURITIES) {
    if (
      entry.id.toLowerCase() === query ||
      entry.name.toLowerCase() === query ||
      entry.aliases.some((alias) => alias.toLowerCase() === query)
    ) {
      return entry;
    }
  }
  return null;
}

/**
 * Retrieves the curated 1H & 13C reference spectrum for a trace impurity in a specific deuterated solvent.
 */
export function getFulmerImpuritySpectrum(
  impurityIdOrAlias: string,
  solvent: FulmerNmrSolvent | string,
): FulmerSolventSpectrum | null {
  const canonicalSolvent = normalizeFulmerSolvent(solvent);
  const entry = findFulmerImpurityEntry(impurityIdOrAlias);
  if (!entry) {
    return null;
  }
  return entry.spectra[canonicalSolvent] ?? null;
}

/**
 * Evaluates spectroscopic multiplicity compatibility in [0, 1], accounting for:
 *  - Chemical-exchange broadening or OH-coupling collapse in wet/protic media
 *  - Broadened polymeric envelopes ("br s" <-> "s" / "m")
 *  - Experimental peak-picking of higher-order spin systems (e.g., THF AA'BB') as "m" or "t"
 */
export function evaluateMultiplicityCompatibility(
  reference: NmrMultiplicity,
  measured: NmrMultiplicity | undefined,
  options?: {
    readonly isExchangeable?: boolean;
    readonly exchangeDecoupledMultiplicity?: NmrMultiplicity;
    readonly strictMultiplicity?: boolean;
  },
): number {
  if (measured === undefined) {
    return 1.0;
  }
  if (measured === reference) {
    return 1.0;
  }
  if (
    options?.exchangeDecoupledMultiplicity !== undefined &&
    measured === options.exchangeDecoupledMultiplicity
  ) {
    return 0.95;
  }
  if (options?.isExchangeable) {
    if (
      measured === "s" ||
      measured === "br s" ||
      measured === "m" ||
      reference === "s" ||
      reference === "br s"
    ) {
      return 0.9;
    }
  }
  if (
    (reference === "s" && measured === "br s") ||
    (reference === "br s" && (measured === "s" || measured === "m"))
  ) {
    return 0.88;
  }
  if (measured === "m" && reference !== "s") {
    return 0.82;
  }
  if (
    reference === "m" &&
    (measured === "t" ||
      measured === "q" ||
      measured === "quint" ||
      measured === "dd" ||
      measured === "br s")
  ) {
    return 0.85;
  }
  return options?.strictMultiplicity ? 0.0 : 0.15;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function validatePositiveTolerance(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive finite number, got ${value}.`);
  }
}

function validatePeakShift(shiftPpm: number): void {
  if (!Number.isFinite(shiftPpm)) {
    throw new Error(`Measured NMR chemical shift must be finite, got ${shiftPpm}.`);
  }
}

function score1HSignalAgainstPeak(
  signal: Fulmer1HSignal,
  peak: MeasuredNmrPeak,
  tolerance1HPpm: number,
  exchangeableTolerance1HPpm: number,
  strictMultiplicity: boolean,
): {
  readonly matched: boolean;
  readonly score: number;
  readonly multCompat: number;
  readonly measuredMult: NmrMultiplicity | undefined;
  readonly effectiveTol: number;
  readonly deltaPpm: number;
  readonly absErrorPpm: number;
} {
  const effectiveTol = signal.isExchangeable
    ? exchangeableTolerance1HPpm
    : tolerance1HPpm;
  const deltaPpm = peak.shiftPpm - signal.shiftPpm;
  const absErrorPpm = Math.abs(deltaPpm);
  const measuredMult = normalizeNmrMultiplicity(peak.multiplicity);
  const multCompat = evaluateMultiplicityCompatibility(
    signal.multiplicity,
    measuredMult,
    {
      isExchangeable: signal.isExchangeable,
      exchangeDecoupledMultiplicity: signal.exchangeDecoupledMultiplicity,
      strictMultiplicity,
    },
  );

  if (absErrorPpm > effectiveTol || multCompat <= 0) {
    return {
      matched: false,
      score: 0,
      multCompat,
      measuredMult,
      effectiveTol,
      deltaPpm,
      absErrorPpm,
    };
  }

  const proxScore = Math.exp(-1.5 * (absErrorPpm / effectiveTol) ** 2);
  let baseScore = proxScore * multCompat;
  if (
    peak.couplingHz !== undefined &&
    Number.isFinite(peak.couplingHz) &&
    signal.couplingHz !== undefined
  ) {
    const jDiff = Math.abs(peak.couplingHz - signal.couplingHz);
    const jScore = Math.exp(-0.5 * (jDiff / 1.0) ** 2);
    baseScore = (0.85 * proxScore + 0.15 * jScore) * multCompat;
  }

  return {
    matched: true,
    score: baseScore,
    multCompat,
    measuredMult,
    effectiveTol,
    deltaPpm,
    absErrorPpm,
  };
}

function score13CSignalAgainstPeak(
  signal: Fulmer13CSignal,
  peak: MeasuredNmrPeak,
  tolerance13CPpm: number,
): {
  readonly matched: boolean;
  readonly score: number;
  readonly deltaPpm: number;
  readonly absErrorPpm: number;
} {
  const deltaPpm = peak.shiftPpm - signal.shiftPpm;
  const absErrorPpm = Math.abs(deltaPpm);
  if (absErrorPpm > tolerance13CPpm) {
    return { matched: false, score: 0, deltaPpm, absErrorPpm };
  }
  const proxScore = Math.exp(-1.5 * (absErrorPpm / tolerance13CPpm) ** 2);
  const deptCompat =
    peak.carbonType !== undefined &&
    signal.carbonType !== undefined &&
    peak.carbonType !== signal.carbonType
      ? 0.2
      : 1.0;
  return {
    matched: true,
    score: proxScore * deptCompat,
    deltaPpm,
    absErrorPpm,
  };
}

/**
 * Matches a single unexplained 1H or 13C NMR peak against all Fulmer 2010 reference signals
 * in the specified deuterated solvent, returning ranked candidate assignments.
 */
export function lookupFulmerImpurityByPeak(
  options: LookupSinglePeakOptions,
): SinglePeakImpurityMatch[] {
  const solvent = normalizeFulmerSolvent(options.solvent);
  validatePeakShift(options.peak.shiftPpm);

  const tolerance1HPpm = options.tolerance1HPpm ?? DEFAULT_TOLERANCE_1H_PPM;
  const exchangeableTolerance1HPpm =
    options.exchangeableTolerance1HPpm ?? DEFAULT_EXCHANGEABLE_TOLERANCE_1H_PPM;
  const tolerance13CPpm = options.tolerance13CPpm ?? DEFAULT_TOLERANCE_13C_PPM;
  const strictMultiplicity = options.strictMultiplicity ?? false;

  validatePositiveTolerance(tolerance1HPpm, "tolerance1HPpm");
  validatePositiveTolerance(
    exchangeableTolerance1HPpm,
    "exchangeableTolerance1HPpm",
  );
  validatePositiveTolerance(tolerance13CPpm, "tolerance13CPpm");

  const matches: SinglePeakImpurityMatch[] = [];

  for (const entry of FULMER_TRACE_IMPURITIES) {
    const spectrum = entry.spectra[solvent];
    if (!spectrum) {
      continue;
    }

    if (options.nucleus === "1H") {
      for (const sig of spectrum.signals1H) {
        const evalRes = score1HSignalAgainstPeak(
          sig,
          options.peak,
          tolerance1HPpm,
          exchangeableTolerance1HPpm,
          strictMultiplicity,
        );
        if (evalRes.matched) {
          matches.push({
            impurityId: entry.id,
            impurityName: entry.name,
            formula: entry.formula,
            category: entry.category,
            nucleus: "1H",
            solvent,
            assignment: sig.assignment,
            referenceShiftPpm: sig.shiftPpm,
            measuredShiftPpm: options.peak.shiftPpm,
            deltaPpm: roundTo(evalRes.deltaPpm, 4),
            absErrorPpm: roundTo(evalRes.absErrorPpm, 4),
            effectiveTolerancePpm: evalRes.effectiveTol,
            referenceMultiplicity: sig.multiplicity,
            measuredMultiplicity: evalRes.measuredMult,
            multiplicityCompatibility: roundTo(evalRes.multCompat, 4),
            isExchangeable: Boolean(sig.isExchangeable),
            matchScore: roundTo(evalRes.score, 6),
          });
        }
      }
    } else {
      for (const sig of spectrum.signals13C) {
        const evalRes = score13CSignalAgainstPeak(
          sig,
          options.peak,
          tolerance13CPpm,
        );
        if (evalRes.matched) {
          matches.push({
            impurityId: entry.id,
            impurityName: entry.name,
            formula: entry.formula,
            category: entry.category,
            nucleus: "13C",
            solvent,
            assignment: sig.assignment,
            referenceShiftPpm: sig.shiftPpm,
            measuredShiftPpm: options.peak.shiftPpm,
            deltaPpm: roundTo(evalRes.deltaPpm, 4),
            absErrorPpm: roundTo(evalRes.absErrorPpm, 4),
            effectiveTolerancePpm: tolerance13CPpm,
            multiplicityCompatibility: 1.0,
            isExchangeable: false,
            matchScore: roundTo(evalRes.score, 6),
          });
        }
      }
    }
  }

  matches.sort((a, b) => {
    if (b.matchScore !== a.matchScore) {
      return b.matchScore - a.matchScore;
    }
    if (a.absErrorPpm !== b.absErrorPpm) {
      return a.absErrorPpm - b.absErrorPpm;
    }
    return a.impurityId.localeCompare(b.impurityId);
  });

  return matches;
}

/**
 * Solves exact maximum-weight injective (1-to-1) matching between an impurity's
 * reference signals (R <= 7) and candidate measured peaks.
 */
function solveOptimalInjectiveAssignment(
  numSignals: number,
  candidatesPerSignal: ReadonlyArray<
    ReadonlyArray<{ readonly peakIndex: number; readonly score: number }>
  >,
): ReadonlyArray<{ readonly signalIndex: number; readonly peakIndex: number; readonly score: number }> {
  let bestScore = -1;
  let bestCount = -1;
  let bestAssignment: Array<{
    readonly signalIndex: number;
    readonly peakIndex: number;
    readonly score: number;
  }> = [];

  const usedPeaks = new Set<number>();
  const current: Array<{
    readonly signalIndex: number;
    readonly peakIndex: number;
    readonly score: number;
  }> = [];

  // Upper bound suffix sum for branch pruning
  const maxSignalScores = candidatesPerSignal.map((cands) =>
    cands.reduce((max, c) => (c.score > max ? c.score : max), 0),
  );
  const suffixUpper = new Array<number>(numSignals + 1).fill(0);
  for (let i = numSignals - 1; i >= 0; i--) {
    suffixUpper[i] = suffixUpper[i + 1]! + maxSignalScores[i]!;
  }

  function dfs(sigIdx: number, runningScore: number): void {
    if (runningScore + suffixUpper[sigIdx]! + 1e-12 < bestScore) {
      return;
    }
    if (sigIdx === numSignals) {
      if (
        runningScore > bestScore + 1e-12 ||
        (Math.abs(runningScore - bestScore) <= 1e-12 &&
          current.length > bestCount)
      ) {
        bestScore = runningScore;
        bestCount = current.length;
        bestAssignment = [...current];
      }
      return;
    }

    const cands = candidatesPerSignal[sigIdx]!;
    for (const cand of cands) {
      if (usedPeaks.has(cand.peakIndex)) {
        continue;
      }
      usedPeaks.add(cand.peakIndex);
      current.push({
        signalIndex: sigIdx,
        peakIndex: cand.peakIndex,
        score: cand.score,
      });
      dfs(sigIdx + 1, runningScore + cand.score);
      current.pop();
      usedPeaks.delete(cand.peakIndex);
    }

    // Option to leave signal unmatched
    dfs(sigIdx + 1, runningScore);
  }

  dfs(0, 0);
  return bestAssignment;
}

const SELF_ISOTOPOLOGUE_BY_SOLVENT: Readonly<
  Partial<Record<FulmerNmrSolvent, string>>
> = {
  CDCl3: "CHCl3",
  "DMSO-d6": "DMSO",
  CD3CN: "MeCN",
  CD3OD: "MeOH",
  D2O: "H2O",
};

/**
 * Identifies trace solvents, moisture, stabilizers, greases, and reagents from
 * unexplained 1H and/or 13C NMR peaks in a deuterated solvent using Fulmer 2010 tables,
 * multi-resonance spin-system completeness, 1H integral stoichiometry, and cross-nucleus corroboration.
 */
export function identifyFulmerNmrImpurities(
  options: IdentifyFulmerImpuritiesOptions,
): FulmerImpurityIdentificationReport {
  const solvent = normalizeFulmerSolvent(options.solvent);
  const peaks1H = options.peaks1H ?? [];
  const peaks13C = options.peaks13C ?? [];

  for (const p of peaks1H) {
    validatePeakShift(p.shiftPpm);
  }
  for (const p of peaks13C) {
    validatePeakShift(p.shiftPpm);
  }

  const tolerance1HPpm = options.tolerance1HPpm ?? DEFAULT_TOLERANCE_1H_PPM;
  const exchangeableTolerance1HPpm =
    options.exchangeableTolerance1HPpm ?? DEFAULT_EXCHANGEABLE_TOLERANCE_1H_PPM;
  const tolerance13CPpm = options.tolerance13CPpm ?? DEFAULT_TOLERANCE_13C_PPM;
  const strictMultiplicity = options.strictMultiplicity ?? false;
  const minCompositeScore =
    options.minCompositeScore ?? DEFAULT_MIN_COMPOSITE_SCORE;
  const analyteEquivalents = options.analyteEquivalents ?? 1.0;

  validatePositiveTolerance(tolerance1HPpm, "tolerance1HPpm");
  validatePositiveTolerance(
    exchangeableTolerance1HPpm,
    "exchangeableTolerance1HPpm",
  );
  validatePositiveTolerance(tolerance13CPpm, "tolerance13CPpm");
  if (
    options.analyteMolecularWeight !== undefined &&
    (!Number.isFinite(options.analyteMolecularWeight) ||
      options.analyteMolecularWeight <= 0)
  ) {
    throw new Error(
      `analyteMolecularWeight must be a positive finite number, got ${options.analyteMolecularWeight}.`,
    );
  }
  if (!Number.isFinite(analyteEquivalents) || analyteEquivalents <= 0) {
    throw new Error(
      `analyteEquivalents must be a positive finite number, got ${analyteEquivalents}.`,
    );
  }

  const solventReference = FULMER_DEUTERATED_SOLVENT_REFERENCES[solvent];
  const residualSolventMatches: ResidualSolventPeakMatch[] = [];
  const residual1HIndices = new Set<number>();
  const residual13CIndices = new Set<number>();

  peaks1H.forEach((peak, idx) => {
    for (const ref of solventReference.residual1H) {
      const delta = peak.shiftPpm - ref.shiftPpm;
      if (Math.abs(delta) <= tolerance1HPpm) {
        residualSolventMatches.push({
          peakIndex: idx,
          nucleus: "1H",
          solvent,
          measuredShiftPpm: peak.shiftPpm,
          referenceShiftPpm: ref.shiftPpm,
          deltaPpm: roundTo(delta, 4),
          assignment: ref.assignment,
        });
        residual1HIndices.add(idx);
        break;
      }
    }
  });

  peaks13C.forEach((peak, idx) => {
    for (const ref of solventReference.residual13C) {
      const delta = peak.shiftPpm - ref.shiftPpm;
      if (Math.abs(delta) <= tolerance13CPpm) {
        residualSolventMatches.push({
          peakIndex: idx,
          nucleus: "13C",
          solvent,
          measuredShiftPpm: peak.shiftPpm,
          referenceShiftPpm: ref.shiftPpm,
          deltaPpm: roundTo(delta, 4),
          assignment: ref.assignment,
        });
        residual13CIndices.add(idx);
        break;
      }
    }
  });

  const has1HInput = peaks1H.length > 0;
  const has13CInput = peaks13C.length > 0;
  const selfIsotopologueId = SELF_ISOTOPOLOGUE_BY_SOLVENT[solvent];

  const identifiedImpurities: IdentifiedFulmerImpurity[] = [];

  for (const entry of FULMER_TRACE_IMPURITIES) {
    const spectrum = entry.spectra[solvent];
    if (!spectrum) {
      continue;
    }

    // 1. Optimal 1-to-1 1H assignment
    const cands1H: Array<
      Array<{
        readonly peakIndex: number;
        readonly score: number;
        readonly deltaPpm: number;
        readonly measuredMult: NmrMultiplicity | undefined;
      }>
    > = spectrum.signals1H.map((sig) => {
      const list: Array<{
        readonly peakIndex: number;
        readonly score: number;
        readonly deltaPpm: number;
        readonly measuredMult: NmrMultiplicity | undefined;
      }> = [];
      peaks1H.forEach((peak, peakIndex) => {
        const res = score1HSignalAgainstPeak(
          sig,
          peak,
          tolerance1HPpm,
          exchangeableTolerance1HPpm,
          strictMultiplicity,
        );
        if (res.matched) {
          list.push({
            peakIndex,
            score: res.score,
            deltaPpm: res.deltaPpm,
            measuredMult: res.measuredMult,
          });
        }
      });
      return list;
    });

    const assigned1H = has1HInput
      ? solveOptimalInjectiveAssignment(spectrum.signals1H.length, cands1H)
      : [];

    const matchedSigIndices1H = new Set(assigned1H.map((a) => a.signalIndex));
    const matched1H: MatchedImpurityResonance[] = assigned1H.map((a) => {
      const sig = spectrum.signals1H[a.signalIndex]!;
      const peak = peaks1H[a.peakIndex]!;
      const candDetail = cands1H[a.signalIndex]!.find(
        (c) => c.peakIndex === a.peakIndex,
      )!;
      return {
        nucleus: "1H",
        peakIndex: a.peakIndex,
        assignment: sig.assignment,
        referenceShiftPpm: sig.shiftPpm,
        measuredShiftPpm: peak.shiftPpm,
        deltaPpm: roundTo(candDetail.deltaPpm, 4),
        referenceMultiplicity: sig.multiplicity,
        measuredMultiplicity: candDetail.measuredMult,
        expectedProtonCount: sig.protonCount,
        measuredIntegral: peak.integral,
        isExchangeable: Boolean(sig.isExchangeable),
        resonanceScore: roundTo(a.score, 6),
      };
    });

    // 2. Optimal 1-to-1 13C assignment
    const cands13C: Array<
      Array<{
        readonly peakIndex: number;
        readonly score: number;
        readonly deltaPpm: number;
      }>
    > = spectrum.signals13C.map((sig) => {
      const list: Array<{
        readonly peakIndex: number;
        readonly score: number;
        readonly deltaPpm: number;
      }> = [];
      peaks13C.forEach((peak, peakIndex) => {
        const res = score13CSignalAgainstPeak(sig, peak, tolerance13CPpm);
        if (res.matched) {
          list.push({
            peakIndex,
            score: res.score,
            deltaPpm: res.deltaPpm,
          });
        }
      });
      return list;
    });

    const assigned13C = has13CInput
      ? solveOptimalInjectiveAssignment(spectrum.signals13C.length, cands13C)
      : [];

    const matchedSigIndices13C = new Set(assigned13C.map((a) => a.signalIndex));
    const matched13C: MatchedImpurityResonance[] = assigned13C.map((a) => {
      const sig = spectrum.signals13C[a.signalIndex]!;
      const peak = peaks13C[a.peakIndex]!;
      const candDetail = cands13C[a.signalIndex]!.find(
        (c) => c.peakIndex === a.peakIndex,
      )!;
      return {
        nucleus: "13C",
        peakIndex: a.peakIndex,
        assignment: sig.assignment,
        referenceShiftPpm: sig.shiftPpm,
        measuredShiftPpm: peak.shiftPpm,
        deltaPpm: roundTo(candDetail.deltaPpm, 4),
        isExchangeable: false,
        resonanceScore: roundTo(a.score, 6),
      };
    });

    if (matched1H.length === 0 && matched13C.length === 0) {
      continue;
    }

    // 3. Spin-system completeness & missing non-exchangeable resonances
    const nonExSignals1H = spectrum.signals1H.filter((s) => !s.isExchangeable);
    const missingNonExchangeable1H: string[] = [];
    spectrum.signals1H.forEach((sig, idx) => {
      if (!sig.isExchangeable && !matchedSigIndices1H.has(idx)) {
        missingNonExchangeable1H.push(
          `${sig.assignment} (${sig.shiftPpm.toFixed(2)} ppm, ${sig.multiplicity})`,
        );
      }
    });

    const missing13C: string[] = [];
    spectrum.signals13C.forEach((sig, idx) => {
      if (!matchedSigIndices13C.has(idx)) {
        missing13C.push(`${sig.assignment} (${sig.shiftPpm.toFixed(2)} ppm)`);
      }
    });

    const nonExchangeable1HCoverage =
      nonExSignals1H.length > 0
        ? (nonExSignals1H.length - missingNonExchangeable1H.length) /
          nonExSignals1H.length
        : spectrum.signals1H.length > 0
          ? matched1H.length / spectrum.signals1H.length
          : 0;

    const carbon13Coverage =
      spectrum.signals13C.length > 0
        ? matched13C.length / spectrum.signals13C.length
        : 0;

    // 4. Integral stoichiometry & least-squares molar equivalents
    const diagnosticNotes: string[] = [];
    const nonExMatchedWithIntegrals = matched1H.filter(
      (m) =>
        !m.isExchangeable &&
        m.measuredIntegral !== undefined &&
        Number.isFinite(m.measuredIntegral) &&
        m.measuredIntegral > 0 &&
        m.expectedProtonCount !== undefined &&
        m.expectedProtonCount > 0,
    );

    const isPolymericSpecies = spectrum.signals1H.some(
      (s) => s.isPolymericEnvelope,
    );

    let integralStoichiometryCosine: number | null = null;
    let estimatedMolarEquivalents: number | null = null;
    let stoichFactor = 1.0;

    if (!isPolymericSpecies && nonExMatchedWithIntegrals.length >= 1) {
      let sumIN = 0;
      let sumNN = 0;
      let sumII = 0;
      for (const m of nonExMatchedWithIntegrals) {
        const I = m.measuredIntegral!;
        const N = m.expectedProtonCount!;
        sumIN += I * N;
        sumNN += N * N;
        sumII += I * I;
      }
      if (sumNN > 0) {
        estimatedMolarEquivalents = sumIN / sumNN;
      }
      if (nonExMatchedWithIntegrals.length >= 2 && sumII > 0 && sumNN > 0) {
        integralStoichiometryCosine = Math.min(
          1,
          sumIN / (Math.sqrt(sumII) * Math.sqrt(sumNN)),
        );
        stoichFactor = integralStoichiometryCosine ** 4;
        if (integralStoichiometryCosine >= 0.99) {
          diagnosticNotes.push(
            `1H integral stoichiometry closely matches theoretical proton ratio (cosine = ${integralStoichiometryCosine.toFixed(4)}).`,
          );
        } else if (integralStoichiometryCosine < 0.94) {
          diagnosticNotes.push(
            `1H integral ratio deviates from pure spin-system stoichiometry (cosine = ${integralStoichiometryCosine.toFixed(4)}); check for peak overlap.`,
          );
        }
      }
    } else if (
      !isPolymericSpecies &&
      nonExSignals1H.length === 0 &&
      matched1H.length === 1 &&
      matched1H[0]!.measuredIntegral !== undefined &&
      matched1H[0]!.measuredIntegral > 0 &&
      matched1H[0]!.expectedProtonCount
    ) {
      // Exchangeable-only species such as H2O (2H)
      estimatedMolarEquivalents =
        matched1H[0]!.measuredIntegral / matched1H[0]!.expectedProtonCount;
    } else if (isPolymericSpecies && nonExMatchedWithIntegrals.length >= 1) {
      if (entry.id === "silicone") {
        // Express equivalents in Me2SiO (6H) monomer units
        const m = nonExMatchedWithIntegrals[0]!;
        estimatedMolarEquivalents = m.measuredIntegral! / 6;
        diagnosticNotes.push(
          "Polymeric PDMS silicone grease equivalents reported per Me2SiO (6H) dimethylsiloxane repeat unit.",
        );
      } else if (entry.id === "grease") {
        const ch2Match = nonExMatchedWithIntegrals.find((m) =>
          m.assignment.includes("CH2"),
        );
        const ch3Match = nonExMatchedWithIntegrals.find((m) =>
          m.assignment.includes("CH3"),
        );
        if (ch2Match && ch3Match) {
          const ratio =
            ch2Match.measuredIntegral! / ch3Match.measuredIntegral!;
          if (ratio >= 2.5) {
            stoichFactor = 1.0;
            diagnosticNotes.push(
              `High CH2:CH3 integral ratio (${ratio.toFixed(1)}:1) is characteristic of polymeric hydrocarbon grease rather than volatile n-alkanes.`,
            );
          } else {
            stoichFactor = 0.55;
            diagnosticNotes.push(
              `Low CH2:CH3 integral ratio (${ratio.toFixed(2)}:1) favors a short-chain n-alkane (pentane/hexane) over long-chain hydrocarbon grease.`,
            );
          }
        }
        if (ch2Match) {
          estimatedMolarEquivalents =
            ch2Match.measuredIntegral! / ch2Match.expectedProtonCount!;
        }
      }
    }

    // 5. Compute per-nucleus and composite scores
    const meanScore1H =
      matched1H.length > 0
        ? matched1H.reduce((acc, m) => acc + m.resonanceScore, 0) /
          matched1H.length
        : 0;
    const score1H =
      matched1H.length > 0
        ? nonExchangeable1HCoverage ** 1.25 *
          (0.75 * meanScore1H + 0.25 * stoichFactor)
        : 0;

    const meanScore13C =
      matched13C.length > 0
        ? matched13C.reduce((acc, m) => acc + m.resonanceScore, 0) /
          matched13C.length
        : 0;
    // Quaternary carbons in trace impurities can have weak S/N in 13C NMR; use gentle exponent 0.85
    const score13C =
      matched13C.length > 0 ? carbon13Coverage ** 0.85 * meanScore13C : 0;

    const hasRef1H = spectrum.signals1H.length > 0;
    const hasRef13C = spectrum.signals13C.length > 0;
    const corroboratedByBothNuclei =
      matched1H.length > 0 && matched13C.length > 0;

    const totalMatchedSignals = matched1H.length + matched13C.length;
    const specificityFactor =
      0.92 + 0.08 * (1 - 2 ** -(Math.max(1, totalMatchedSignals) - 1));

    let rawNuclearBlend = 0;
    if (has1HInput && has13CInput && hasRef1H && hasRef13C) {
      rawNuclearBlend = 0.58 * score1H + 0.42 * score13C;
    } else if (has1HInput && hasRef1H) {
      rawNuclearBlend = score1H;
    } else if (has13CInput && hasRef13C) {
      rawNuclearBlend = score13C;
    }

    let compositeScore = specificityFactor * rawNuclearBlend;

    if (entry.id === selfIsotopologueId) {
      diagnosticNotes.push(
        `${entry.name} is the protiated isotopologue of lock solvent ${solvent}; distinguish trace contamination from residual lock signal carefully.`,
      );
      // Down-weight if every matched peak is already accounted for by the lock solvent reference
      const allMatchedAreResidual =
        matched1H.every((m) => residual1HIndices.has(m.peakIndex)) &&
        matched13C.every((m) => residual13CIndices.has(m.peakIndex));
      if (allMatchedAreResidual) {
        compositeScore *= 0.3;
      }
    }

    if (corroboratedByBothNuclei) {
      diagnosticNotes.push(
        "Cross-validated simultaneously across both 1H and 13C NMR chemical shifts.",
      );
    }

    compositeScore = Math.max(0, Math.min(1, compositeScore));
    if (compositeScore < minCompositeScore) {
      continue;
    }

    const confidence: ImpurityConfidenceLevel =
      compositeScore >= 0.78
        ? "high"
        : compositeScore >= 0.55
          ? "medium"
          : "low";

    const meanAbsError1HPpm =
      matched1H.length > 0
        ? roundTo(
            matched1H.reduce((acc, m) => acc + Math.abs(m.deltaPpm), 0) /
              matched1H.length,
            4,
          )
        : null;

    const meanAbsError13CPpm =
      matched13C.length > 0
        ? roundTo(
            matched13C.reduce((acc, m) => acc + Math.abs(m.deltaPpm), 0) /
              matched13C.length,
            4,
          )
        : null;

    const estimatedMassPerMolAnalyteG =
      estimatedMolarEquivalents !== null
        ? estimatedMolarEquivalents * entry.molecularWeight
        : null;

    const estimatedBinaryWeightPercent =
      estimatedMassPerMolAnalyteG !== null &&
      options.analyteMolecularWeight !== undefined
        ? (estimatedMassPerMolAnalyteG /
            (analyteEquivalents * options.analyteMolecularWeight +
              estimatedMassPerMolAnalyteG)) *
          100
        : null;

    identifiedImpurities.push({
      impurityId: entry.id,
      impurityName: entry.name,
      formula: entry.formula,
      molecularWeight: entry.molecularWeight,
      category: entry.category,
      solvent,
      confidence,
      compositeScore: roundTo(compositeScore, 6),
      matched1H,
      missingNonExchangeable1H,
      matched13C,
      missing13C,
      nonExchangeable1HCoverage: roundTo(nonExchangeable1HCoverage, 4),
      carbon13Coverage: roundTo(carbon13Coverage, 4),
      corroboratedByBothNuclei,
      meanAbsError1HPpm,
      meanAbsError13CPpm,
      integralStoichiometryCosine:
        integralStoichiometryCosine !== null
          ? roundTo(integralStoichiometryCosine, 6)
          : null,
      estimatedMolarEquivalents:
        estimatedMolarEquivalents !== null
          ? roundTo(estimatedMolarEquivalents, 6)
          : null,
      estimatedMassPerMolAnalyteG:
        estimatedMassPerMolAnalyteG !== null
          ? roundTo(estimatedMassPerMolAnalyteG, 4)
          : null,
      estimatedBinaryWeightPercent:
        estimatedBinaryWeightPercent !== null
          ? roundTo(estimatedBinaryWeightPercent, 4)
          : null,
      diagnosticNotes,
    });
  }

  identifiedImpurities.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) {
      return b.compositeScore - a.compositeScore;
    }
    const countA = a.matched1H.length + a.matched13C.length;
    const countB = b.matched1H.length + b.matched13C.length;
    if (countB !== countA) {
      return countB - countA;
    }
    const errA = (a.meanAbsError1HPpm ?? 0) + (a.meanAbsError13CPpm ?? 0);
    const errB = (b.meanAbsError1HPpm ?? 0) + (b.meanAbsError13CPpm ?? 0);
    if (errA !== errB) {
      return errA - errB;
    }
    return a.impurityId.localeCompare(b.impurityId);
  });

  // 6. Greedy parsimonious primary impurity assignment (eliminates redundant subset matches)
  const claimed1H = new Set<number>(residual1HIndices);
  const claimed13C = new Set<number>(residual13CIndices);
  const primaryAssignedImpurities: IdentifiedFulmerImpurity[] = [];

  for (const cand of identifiedImpurities) {
    const totalMatched = cand.matched1H.length + cand.matched13C.length;
    if (totalMatched === 0) {
      continue;
    }
    const unclaimed1H = cand.matched1H.filter(
      (m) => !claimed1H.has(m.peakIndex),
    ).length;
    const unclaimed13C = cand.matched13C.filter(
      (m) => !claimed13C.has(m.peakIndex),
    ).length;
    const totalUnclaimed = unclaimed1H + unclaimed13C;

    if (totalUnclaimed > 0 && totalUnclaimed / totalMatched >= 0.5) {
      primaryAssignedImpurities.push(cand);
      for (const m of cand.matched1H) {
        claimed1H.add(m.peakIndex);
      }
      for (const m of cand.matched13C) {
        claimed13C.add(m.peakIndex);
      }
    }
  }

  const unexplained1HPeakIndices: number[] = [];
  for (let i = 0; i < peaks1H.length; i++) {
    if (!claimed1H.has(i)) {
      unexplained1HPeakIndices.push(i);
    }
  }

  const unexplained13CPeakIndices: number[] = [];
  for (let i = 0; i < peaks13C.length; i++) {
    if (!claimed13C.has(i)) {
      unexplained13CPeakIndices.push(i);
    }
  }

  const explained1HFraction =
    peaks1H.length === 0
      ? 1
      : roundTo(
          (peaks1H.length - unexplained1HPeakIndices.length) / peaks1H.length,
          4,
        );
  const explained13CFraction =
    peaks13C.length === 0
      ? 1
      : roundTo(
          (peaks13C.length - unexplained13CPeakIndices.length) /
            peaks13C.length,
          4,
        );

  let totalPrimaryImpurityWeightPercent: number | null = null;
  let estimatedAnalyteWeightPurityPercent: number | null = null;

  if (options.analyteMolecularWeight !== undefined) {
    let totalImpurityMassG = 0;
    let hasQuantifiedImpurity = false;
    for (const imp of primaryAssignedImpurities) {
      if (imp.estimatedMassPerMolAnalyteG !== null) {
        totalImpurityMassG += imp.estimatedMassPerMolAnalyteG;
        hasQuantifiedImpurity = true;
      }
    }
    if (hasQuantifiedImpurity || primaryAssignedImpurities.length === 0) {
      const analyteMassG =
        analyteEquivalents * options.analyteMolecularWeight;
      const pct = (totalImpurityMassG / (analyteMassG + totalImpurityMassG)) * 100;
      totalPrimaryImpurityWeightPercent = roundTo(pct, 4);
      estimatedAnalyteWeightPurityPercent = roundTo(100 - pct, 4);
    }
  }

  return {
    solvent,
    solventReference,
    residualSolventMatches,
    identifiedImpurities,
    primaryAssignedImpurities,
    unexplained1HPeakIndices,
    unexplained13CPeakIndices,
    explained1HFraction,
    explained13CFraction,
    totalPrimaryImpurityWeightPercent,
    estimatedAnalyteWeightPurityPercent,
  };
}
