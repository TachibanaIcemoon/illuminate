/**
 * DNA Primer Nearest-Neighbor Thermodynamics, Salt-Corrected Tm, Secondary-Structure
 * Audit & PCR Master-Mix Calculator.
 *
 * Implements:
 * 1. SantaLucia (1998) unified DNA nearest-neighbor propagation & terminal initiation
 *    parameters (Proc. Natl. Acad. Sci. USA 95:1460-1465, Table 2) for exact
 *    DeltaH0 (kcal/mol), DeltaS0 (cal/(K*mol)), DeltaG37 (kcal/mol), and 1 M NaCl Tm.
 * 2. Owczarzy et al. (2008) mixed monovalent/divalent/dNTP salt correction
 *    (Biochemistry 47:5336-5353, Eq. 16, 18-20, 22, 24) with Mg2+-dNTP chelation
 *    equilibrium (Ka = 3.0e4 M^-1) alongside SantaLucia (1998) monovalent Na+ correction.
 * 3. Composition (%GC, anhydrous ssDNA MW), 3'-end GC clamp stability & mispriming risk,
 *    all-offset antiparallel self-dimer / palindromic motif scoring, intramolecular
 *    stem-loop hairpin folding (SantaLucia & Hicks 2004 loop penalties), and heterodimer
 *    primer-pair cross-dimer auditing.
 * 4. N-sample (+ overage %) PCR master-mix pipetting table generator.
 */

export type DnaBase = "A" | "C" | "G" | "T";

export interface NearestNeighborStepParam {
  /** Standard enthalpy change in kcal/mol (1 M NaCl, pH 7.0). */
  readonly deltaH: number;
  /** Standard entropy change in cal/(K*mol) (1 M NaCl, pH 7.0). */
  readonly deltaS: number;
}

/**
 * SantaLucia (1998) PNAS 95:1460-1465 Table 2 unified nearest-neighbor parameters
 * for all 16 oriented 5'-XY-3' / 3'-X'Y'-5' Watson-Crick dinucleotide steps (1 M NaCl).
 */
export const SANTA_LUCIA_1998_NN_TABLE: Readonly<Record<string, NearestNeighborStepParam>> = {
  AA: { deltaH: -7.9, deltaS: -22.2 },
  TT: { deltaH: -7.9, deltaS: -22.2 },
  AT: { deltaH: -7.2, deltaS: -20.4 },
  TA: { deltaH: -7.2, deltaS: -21.3 },
  CA: { deltaH: -8.5, deltaS: -22.7 },
  TG: { deltaH: -8.5, deltaS: -22.7 },
  GT: { deltaH: -8.4, deltaS: -22.4 },
  AC: { deltaH: -8.4, deltaS: -22.4 },
  CT: { deltaH: -7.8, deltaS: -21.0 },
  AG: { deltaH: -7.8, deltaS: -21.0 },
  GA: { deltaH: -8.2, deltaS: -22.2 },
  TC: { deltaH: -8.2, deltaS: -22.2 },
  CG: { deltaH: -10.6, deltaS: -27.2 },
  GC: { deltaH: -9.8, deltaS: -24.4 },
  GG: { deltaH: -8.0, deltaS: -19.9 },
  CC: { deltaH: -8.0, deltaS: -19.9 },
};

/**
 * SantaLucia (1998) Table 2 terminal base-pair initiation and self-complementary
 * duplex symmetry correction parameters.
 */
export const SANTA_LUCIA_1998_INITIATION = {
  GC: { deltaH: 0.1, deltaS: -2.8 } as NearestNeighborStepParam,
  AT: { deltaH: 2.3, deltaS: 4.1 } as NearestNeighborStepParam,
  symmetry: { deltaH: 0.0, deltaS: -1.4 } as NearestNeighborStepParam,
} as const;

const R_CAL_PER_MOL_K = 1.9872;
const KELVIN_OFFSET = 273.15;
const TEMP_37C_KELVIN = 310.15;
/** Mg2+-dNTP 1:1 association constant in M^-1 (Owczarzy et al. 2008, Eq. 24). */
const MG_DNTP_KA_PER_MOLAR = 3.0e4;

const COMPLEMENT_MAP: Readonly<Record<DnaBase, DnaBase>> = {
  A: "T",
  T: "A",
  C: "G",
  G: "C",
};

/** SantaLucia & Hicks (2004) Table 4 DNA hairpin loop DeltaG37 penalties (kcal/mol, 1 M NaCl). */
const HAIRPIN_LOOP_DG37_TABLE: Readonly<Record<number, number>> = {
  3: 3.5,
  4: 3.5,
  5: 3.3,
  6: 4.0,
  7: 4.2,
  8: 4.3,
  9: 4.5,
};

export type ConcentrationMode = "ct_over_4" | "pcr_excess";
export type SaltCorrectionMethod = "owczarzy2008" | "santalucia1998";
export type MgChelationMode = "owczarzy_equilibrium" | "stoichiometric";
export type SaltRegime = "monovalent_dominant" | "mixed_competitive" | "divalent_dominant";
export type ThreePrimeClampStatus = "none" | "optimal" | "strong_mispriming_risk";

export interface NearestNeighborThermodynamics {
  normalizedSequence: string;
  reverseComplement: string;
  length: number;
  gcCount: number;
  gcPercent: number;
  isSelfComplementary: boolean;
  /** Anhydrous unphosphorylated single-stranded DNA molecular weight in Daltons (g/mol). */
  molecularWeightDa: number;
  /** Standard duplex enthalpy DeltaH0 in kcal/mol (1 M NaCl). */
  deltaH0KcalPerMol: number;
  /** Standard duplex entropy DeltaS0 in cal/(K*mol) (1 M NaCl). */
  deltaS0CalPerMolK: number;
  /** Standard duplex Gibbs free energy at 37 C in kcal/mol (1 M NaCl). */
  deltaG37KcalPerMol: number;
}

export interface ThreePrimeClampAudit {
  /** Up to the last 5 nucleotides at the 3' terminus. */
  lastFiveBases: string;
  threePrimeBase: DnaBase;
  /** Number of G/C nucleotides in the 3'-terminal 5-base window (0..5). */
  gcCountLast5: number;
  /** Consecutive G/C run ending directly at the 3' terminus. */
  terminalConsecutiveGc: number;
  /** Local SantaLucia 1998 DeltaG37 (kcal/mol) of the 3'-terminal window (up to 5 nt). */
  threePrimeDeltaG37KcalPerMol: number;
  status: ThreePrimeClampStatus;
}

export interface SelfDimerAudit {
  /** Length of the longest exact contiguous Watson-Crick palindromic substring (>= 4 nt, else 0). */
  longestPalindromeLength: number;
  longestPalindromeMotif: string;
  /** True if an exact >= 4 nt Watson-Crick palindrome extends to the 3' terminus. */
  isThreePrimePalindrome: boolean;
  /** Maximum contiguous complementary base pairs across all antiparallel self-alignments. */
  maxContiguousDimerBp: number;
  /** Maximum contiguous complementary base pairs anchored at a 3' terminus. */
  threePrimeDimerBp: number;
  /** H-bond weighted dimer score (G-C = 3, A-T = 2, x1.5 multiplier when 3'-anchored). */
  palindromicDimerScore: number;
  /** Most negative bimolecular SantaLucia 1998 DeltaG37 (kcal/mol, including initiation) among dimer stems. */
  worstDimerDeltaG37KcalPerMol: number;
  /** Most negative contiguous NN stack DeltaG37 (kcal/mol, excluding bimolecular initiation, IDT convention). */
  worstDimerStackDeltaG37KcalPerMol: number;
  hasHighDimerRisk: boolean;
}

export interface HairpinAudit {
  /** Base-pair length of the most thermodynamically stable intramolecular stem (>= 3, else 0). */
  maxStemBp: number;
  /** Loop nucleotide length of the most stable hairpin (0 if none). */
  loopLengthNt: number;
  /** Most negative unimolecular hairpin DeltaG37 (kcal/mol, 0 if no favourable/valid stem-loop). */
  worstHairpinDeltaG37KcalPerMol: number;
  /** Estimated unimolecular salt-corrected hairpin melting temperature in Celsius (null if no stem >= 3 bp). */
  estimatedHairpinTmCelsius: number | null;
  /** True if the most stable hairpin stem involves the 3'-terminal nucleotide. */
  isThreePrimeHairpin: boolean;
  hasStableHairpin: boolean;
}

export interface PrimerAnalysisOptions {
  /** Primer strand concentration in nM (default: 250 nM = 0.25 uM). */
  oligoConcNanomolar?: number;
  /** Template strand concentration in nM for 'pcr_excess' mode (default: 0). */
  templateConcNanomolar?: number;
  /**
   * Effective strand concentration convention:
   * - 'ct_over_4' (default): SantaLucia 1998 Eq. 3 / IDT OligoAnalyzer convention (CT/4 for non-self-complementary, CT for self-complementary).
   * - 'pcr_excess': Primer3 asymmetric excess-primer convention (C_primer - C_template / 2, heteroduplex target).
   */
  concentrationMode?: ConcentrationMode;
  /** Monovalent Na+ + K+ concentration in mM (default: 50 mM). */
  naMillimolar?: number;
  /** Total divalent Mg2+ concentration in mM (default: 1.5 mM). */
  mgMillimolar?: number;
  /** Total dNTP concentration (sum of all 4 dNTPs) in mM (default: 0.8 mM = 0.2 mM each). */
  dntpMillimolar?: number;
  /** Optional Tris+ buffer concentration in mM; contributes 0.5 * [Tris] to monovalent ions (default: 0). */
  trisMillimolar?: number;
  /** Primary salt-correction model for tmCelsius (default: 'owczarzy2008'). */
  saltCorrection?: SaltCorrectionMethod;
  /** Mg2+-dNTP chelation calculation mode (default: 'owczarzy_equilibrium'). */
  mgChelationMode?: MgChelationMode;
}

export interface PrimerAnalysisResult extends NearestNeighborThermodynamics {
  effectiveMonovalentMillimolar: number;
  freeMgMillimolar: number;
  /** Ratio R = sqrt([Mg2+]_free) / [Mon+] (in M^-1/2) governing Owczarzy 2008 regime selection. */
  owczarzyRatioR: number;
  saltRegime: SaltRegime;
  /** Melting temperature at standard 1.0 M NaCl reference state (Celsius). */
  tm1MNaClCelsius: number;
  /** Melting temperature using SantaLucia (1998) monovalent cation entropy correction only (Celsius). */
  tmSantaLuciaMonovalentCelsius: number;
  /** Melting temperature using Owczarzy et al. (2008) Na+/Mg2+/dNTP salt correction (Celsius). */
  tmOwczarzyCelsius: number;
  /** Primary salt-corrected melting temperature according to options.saltCorrection (Celsius). */
  tmCelsius: number;
  threePrimeClamp: ThreePrimeClampAudit;
  selfDimer: SelfDimerAudit;
  hairpin: HairpinAudit;
  warnings: string[];
}

export interface CrossDimerAudit {
  maxContiguousCrossDimerBp: number;
  threePrimeCrossDimerBp: number;
  crossDimerScore: number;
  worstCrossDimerDeltaG37KcalPerMol: number;
  worstCrossDimerStackDeltaG37KcalPerMol: number;
  hasHighCrossDimerRisk: boolean;
}

export interface PrimerPairAuditResult {
  forward: PrimerAnalysisResult;
  reverse: PrimerAnalysisResult;
  tmDifferenceCelsius: number;
  /** Recommended PCR annealing temperature Ta = min(Tm_fwd, Tm_rev) - 3.0 C (clamped <= 72 C). */
  recommendedAnnealingTempCelsius: number;
  crossDimer: CrossDimerAudit;
  pairWarnings: string[];
}

export interface PcrCustomAdditiveInput {
  name: string;
  /** Explicit per-reaction volume in uL (if omitted, computed via C1*V1 = C2*V2 from stockConc & finalConc). */
  volumePerReactionUl?: number;
  stockConc?: number;
  finalConc?: number;
  unit?: string;
  /** Default true (part of shared master mix); set false if added individually per reaction tube. */
  includeInMasterMix?: boolean;
}

export interface PcrMasterMixInput {
  /** Number of PCR samples / reaction tubes (N >= 1). */
  reactionCount: number;
  /** Single PCR reaction volume in uL (default: 25 uL). */
  reactionVolumeUl?: number;
  /** Pipetting dead-volume overage percentage (default: 10 for +10% overage). */
  overagePercent?: number;
  /** Reaction buffer stock fold concentration (default: 5 for 5X buffer). */
  bufferStockX?: number;
  /** Reaction buffer final fold concentration (default: 1 for 1X). */
  bufferFinalX?: number;
  /** Supplemental MgCl2 stock concentration in mM (default: 25 mM). */
  mgCl2StockMm?: number;
  /** Supplemental MgCl2 concentration to add in mM (default: 0 mM; set > 0 when using Mg-free buffer or supplementing). */
  mgCl2FinalAddedMm?: number;
  /** dNTP mix stock concentration per nucleotide in mM (default: 10 mM each). */
  dntpEachStockMm?: number;
  /** dNTP mix final concentration per nucleotide in mM (default: 0.2 mM each). */
  dntpEachFinalMm?: number;
  /** Forward primer stock concentration in uM (default: 10 uM). */
  forwardPrimerStockUm?: number;
  /** Forward primer final concentration in uM (default: 0.5 uM). */
  forwardPrimerFinalUm?: number;
  /** Reverse primer stock concentration in uM (default: 10 uM). */
  reversePrimerStockUm?: number;
  /** Reverse primer final concentration in uM (default: 0.5 uM). */
  reversePrimerFinalUm?: number;
  /** DNA polymerase stock concentration in U/uL (default: 2.0 U/uL). */
  polymeraseStockUnitsPerUl?: number;
  /** DNA polymerase units per reaction (default: 0.5 U per 25 uL scaled proportionally to reactionVolumeUl). */
  polymeraseUnitsPerReaction?: number;
  /** Template DNA volume per single reaction in uL (default: 1.0 uL). */
  templateVolumePerReactionUl?: number;
  /** Whether template DNA is mixed into the shared master mix (true) or added individually per tube (default: false). */
  includeTemplateInMasterMix?: boolean;
  /** Optional extra PCR additives (e.g., DMSO, Betaine, GC Enhancer, BSA). */
  additives?: PcrCustomAdditiveInput[];
}

export interface PcrPipettingRow {
  component: string;
  stockConcentrationLabel: string;
  finalConcentrationLabel: string;
  volumePerReactionUl: number;
  includeInMasterMix: boolean;
  /** Volume to pipette into the shared master mix tube (0 if added individually per reaction tube). */
  masterMixVolumeUl: number;
  /** Total reagent volume consumed across master mix (with overage) or N individual additions. */
  totalConsumedVolumeUl: number;
}

export interface PcrMasterMixTable {
  reactionCount: number;
  overagePercent: number;
  /** Effective reaction multiplier M = reactionCount * (1 + overagePercent / 100). */
  scaleFactor: number;
  reactionVolumeUl: number;
  waterPerReactionUl: number;
  /** Volume of prepared master mix dispensed into each reaction tube before individual template addition. */
  masterMixAliquotPerTubeUl: number;
  /** Total volume of shared master mix prepared (including overage). */
  totalMasterMixVolumeUl: number;
  /** Volume of per-sample reagents (e.g., template DNA) added separately to each tube. */
  individualAdditionPerTubeUl: number;
  rows: PcrPipettingRow[];
}

/**
 * Normalizes a raw DNA primer string into an uppercase 5'->3' A/C/G/T sequence.
 * Strips whitespace, hyphens, and optional 5'/3' directionality prefixes/suffixes.
 */
export function normalizeDnaSequence(rawSequence: string): string {
  const trimmed = rawSequence
    .trim()
    .replace(/^5['’′]?\s*-?\s*/i, "")
    .replace(/\s*-?\s*3['’′]?$/i, "")
    .replace(/[\s-]+/g, "")
    .toUpperCase();

  if (trimmed.length < 2) {
    throw new Error(
      `DNA oligonucleotide sequence must contain at least 2 nucleotides (received length ${trimmed.length}).`
    );
  }

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch !== "A" && ch !== "C" && ch !== "G" && ch !== "T") {
      throw new Error(
        `Invalid DNA nucleotide '${ch}' at position ${i + 1}; only standard A, C, G, T bases are supported.`
      );
    }
  }

  return trimmed;
}

/**
 * Returns the 5'->3' Watson-Crick reverse complement of a DNA sequence.
 */
export function reverseComplementDna(sequence: string): string {
  const seq = normalizeDnaSequence(sequence);
  const chars = new Array<string>(seq.length);
  for (let i = 0; i < seq.length; i++) {
    const base = seq[seq.length - 1 - i] as DnaBase;
    chars[i] = COMPLEMENT_MAP[base];
  }
  return chars.join("");
}

function isGcBase(base: string): boolean {
  return base === "G" || base === "C";
}

function terminalInitiationForBase(base: string): NearestNeighborStepParam {
  return isGcBase(base) ? SANTA_LUCIA_1998_INITIATION.GC : SANTA_LUCIA_1998_INITIATION.AT;
}

function computeAnhydrousSsDnaMw(seq: string): number {
  let countA = 0;
  let countC = 0;
  let countG = 0;
  let countT = 0;
  for (let i = 0; i < seq.length; i++) {
    const b = seq[i];
    if (b === "A") countA++;
    else if (b === "C") countC++;
    else if (b === "G") countG++;
    else countT++;
  }
  return countA * 313.21 + countT * 304.2 + countC * 289.18 + countG * 329.21 - 61.96;
}

/**
 * Computes free [Mg2+] in mM after chelation by dNTPs.
 * Default 'owczarzy_equilibrium' solves Owczarzy et al. (2008) Eq. 24 with Ka = 3.0e4 M^-1.
 */
export function computeFreeMgMillimolar(
  totalMgMm: number,
  totalDntpMm: number,
  mode: MgChelationMode = "owczarzy_equilibrium"
): number {
  if (totalMgMm < 0 || !Number.isFinite(totalMgMm)) {
    throw new Error(`Total Mg2+ concentration must be finite and >= 0 mM (received ${totalMgMm}).`);
  }
  if (totalDntpMm < 0 || !Number.isFinite(totalDntpMm)) {
    throw new Error(`Total dNTP concentration must be finite and >= 0 mM (received ${totalDntpMm}).`);
  }
  if (totalMgMm === 0) {
    return 0;
  }
  if (totalDntpMm === 0) {
    return totalMgMm;
  }
  if (mode === "stoichiometric") {
    return Math.max(0, totalMgMm - totalDntpMm);
  }

  const mgM = totalMgMm * 1e-3;
  const dntpM = totalDntpMm * 1e-3;
  const ka = MG_DNTP_KA_PER_MOLAR;
  const term = ka * (dntpM - mgM) + 1;
  const discriminant = term * term + 4 * ka * mgM;
  const freeMgM = (-term + Math.sqrt(discriminant)) / (2 * ka);
  return Math.max(0, freeMgM * 1e3);
}

/**
 * Computes exact SantaLucia (1998) unified nearest-neighbor DeltaH0, DeltaS0, and DeltaG37
 * in 1.0 M NaCl along with %GC, reverse complement, self-complementarity, and ssDNA molecular weight.
 */
export function computeNearestNeighborThermodynamics(
  rawSequence: string,
  options?: { applySymmetryIfSelfComplementary?: boolean }
): NearestNeighborThermodynamics {
  const seq = normalizeDnaSequence(rawSequence);
  const revComp = reverseComplementDna(seq);
  const isSelfComp = seq === revComp;
  const applySymmetry = options?.applySymmetryIfSelfComplementary ?? true;

  let deltaH = 0;
  let deltaS = 0;
  let gcCount = 0;

  for (let i = 0; i < seq.length; i++) {
    if (isGcBase(seq[i])) {
      gcCount++;
    }
    if (i < seq.length - 1) {
      const dinuc = seq.slice(i, i + 2);
      const step = SANTA_LUCIA_1998_NN_TABLE[dinuc];
      deltaH += step.deltaH;
      deltaS += step.deltaS;
    }
  }

  const init5 = terminalInitiationForBase(seq[0]);
  const init3 = terminalInitiationForBase(seq[seq.length - 1]);
  deltaH += init5.deltaH + init3.deltaH;
  deltaS += init5.deltaS + init3.deltaS;

  if (isSelfComp && applySymmetry) {
    deltaH += SANTA_LUCIA_1998_INITIATION.symmetry.deltaH;
    deltaS += SANTA_LUCIA_1998_INITIATION.symmetry.deltaS;
  }

  const deltaG37 = deltaH - (TEMP_37C_KELVIN / 1000) * deltaS;
  const gcPercent = (gcCount / seq.length) * 100;

  return {
    normalizedSequence: seq,
    reverseComplement: revComp,
    length: seq.length,
    gcCount,
    gcPercent,
    isSelfComplementary: isSelfComp,
    molecularWeightDa: roundTo(computeAnhydrousSsDnaMw(seq), 2),
    deltaH0KcalPerMol: roundTo(deltaH, 4),
    deltaS0CalPerMolK: roundTo(deltaS, 4),
    deltaG37KcalPerMol: roundTo(deltaG37, 4),
  };
}

function auditThreePrimeClamp(seq: string): ThreePrimeClampAudit {
  const windowLen = Math.min(5, seq.length);
  const lastFive = seq.slice(seq.length - windowLen);
  const threePrimeBase = seq[seq.length - 1] as DnaBase;

  let gcCountLast5 = 0;
  for (let i = 0; i < lastFive.length; i++) {
    if (isGcBase(lastFive[i])) {
      gcCountLast5++;
    }
  }

  let terminalConsecutiveGc = 0;
  for (let i = seq.length - 1; i >= 0; i--) {
    if (isGcBase(seq[i])) {
      terminalConsecutiveGc++;
    } else {
      break;
    }
  }

  let localDH = 0;
  let localDS = 0;
  for (let i = 0; i < lastFive.length - 1; i++) {
    const step = SANTA_LUCIA_1998_NN_TABLE[lastFive.slice(i, i + 2)];
    localDH += step.deltaH;
    localDS += step.deltaS;
  }
  const init3 = terminalInitiationForBase(threePrimeBase);
  localDH += init3.deltaH;
  localDS += init3.deltaS;
  const threePrimeDeltaG37 = localDH - (TEMP_37C_KELVIN / 1000) * localDS;

  let status: ThreePrimeClampStatus;
  if (gcCountLast5 === 0) {
    status = "none";
  } else if (gcCountLast5 >= 4 || terminalConsecutiveGc >= 3) {
    status = "strong_mispriming_risk";
  } else {
    status = "optimal";
  }

  return {
    lastFiveBases: lastFive,
    threePrimeBase,
    gcCountLast5,
    terminalConsecutiveGc,
    threePrimeDeltaG37KcalPerMol: roundTo(threePrimeDeltaG37, 3),
    status,
  };
}

interface AlignmentDimerMetrics {
  maxContiguousBp: number;
  threePrimeBp: number;
  dimerScore: number;
  worstBimolecularDG37: number;
  worstStackDG37: number;
}

/**
 * Scans all antiparallel alignments between topStrand (5'->3') and bottomStrand (5'->3', read 3'->5')
 * to quantify contiguous Watson-Crick dimer stems, 3'-end extensible stems, H-bond dimer score,
 * and SantaLucia 1998 DeltaG37.
 */
function scanAntiparallelDimers(
  topStrand: string,
  bottomStrand: string,
  isHomoDimer: boolean
): AlignmentDimerMetrics {
  const lenA = topStrand.length;
  const lenB = bottomStrand.length;

  let maxContiguousBp = 0;
  let threePrimeBp = 0;
  let bestScore = 0;
  let worstBimolecularDG37 = 0;
  let worstStackDG37 = 0;

  for (let shift = -(lenB - 1); shift <= lenA - 1; shift++) {
    const startI = Math.max(0, shift);
    const endI = Math.min(lenA - 1, lenB - 1 + shift);

    let runStart = -1;
    for (let i = startI; i <= endI + 1; i++) {
      let isMatch = false;
      if (i <= endI) {
        const k = i - shift; // index on bottomStrand read 3'->5' (k = 0 is bottomStrand's 3' terminus)
        const baseA = topStrand[i] as DnaBase;
        const baseB = bottomStrand[lenB - 1 - k] as DnaBase;
        isMatch = COMPLEMENT_MAP[baseA] === baseB;
      }

      if (isMatch) {
        if (runStart === -1) {
          runStart = i;
        }
      } else if (runStart !== -1) {
        const runEnd = i - 1;
        const stemLen = runEnd - runStart + 1;
        const startK = runStart - shift;
        const touchesTop3Prime = runEnd === lenA - 1;
        const touchesBottom3Prime = startK === 0;
        const is3PrimeAnchored = touchesTop3Prime || touchesBottom3Prime;

        if (stemLen > maxContiguousBp) {
          maxContiguousBp = stemLen;
        }
        if (is3PrimeAnchored && stemLen > threePrimeBp) {
          threePrimeBp = stemLen;
        }

        if (stemLen >= 2) {
          const stemSubseq = topStrand.slice(runStart, runEnd + 1);
          let hBondSum = 0;
          let stackDH = 0;
          let stackDS = 0;

          for (let p = 0; p < stemSubseq.length; p++) {
            hBondSum += isGcBase(stemSubseq[p]) ? 3 : 2;
            if (p < stemSubseq.length - 1) {
              const step = SANTA_LUCIA_1998_NN_TABLE[stemSubseq.slice(p, p + 2)];
              stackDH += step.deltaH;
              stackDS += step.deltaS;
            }
          }

          const weightedScore = is3PrimeAnchored ? hBondSum * 1.5 : hBondSum;
          if (weightedScore > bestScore) {
            bestScore = weightedScore;
          }

          const stackDG37 = stackDH - (TEMP_37C_KELVIN / 1000) * stackDS;
          if (stackDG37 < worstStackDG37) {
            worstStackDG37 = stackDG37;
          }

          const init5 = terminalInitiationForBase(stemSubseq[0]);
          const init3 = terminalInitiationForBase(stemSubseq[stemSubseq.length - 1]);
          let bimolDH = stackDH + init5.deltaH + init3.deltaH;
          let bimolDS = stackDS + init5.deltaS + init3.deltaS;
          if (isHomoDimer && stemSubseq === reverseComplementDna(stemSubseq)) {
            bimolDS += SANTA_LUCIA_1998_INITIATION.symmetry.deltaS;
          }
          const bimolDG37 = bimolDH - (TEMP_37C_KELVIN / 1000) * bimolDS;
          if (bimolDG37 < worstBimolecularDG37) {
            worstBimolecularDG37 = bimolDG37;
          }
        }

        runStart = -1;
      }
    }
  }

  return {
    maxContiguousBp,
    threePrimeBp,
    dimerScore: roundTo(bestScore, 2),
    worstBimolecularDG37: roundTo(worstBimolecularDG37, 3),
    worstStackDG37: roundTo(worstStackDG37, 3),
  };
}

function auditSelfDimer(seq: string): SelfDimerAudit {
  let longestPalindromeLength = 0;
  let longestPalindromeMotif = "";
  let isThreePrimePalindrome = false;

  for (let start = 0; start < seq.length; start++) {
    for (let len = 4; start + len <= seq.length; len += 2) {
      const sub = seq.slice(start, start + len);
      if (sub === reverseComplementDna(sub)) {
        const touches3Prime = start + len === seq.length;
        if (
          len > longestPalindromeLength ||
          (len === longestPalindromeLength && touches3Prime)
        ) {
          longestPalindromeLength = len;
          longestPalindromeMotif = sub;
        }
        if (touches3Prime) {
          isThreePrimePalindrome = true;
        }
      }
    }
  }

  const metrics = scanAntiparallelDimers(seq, seq, true);
  const hasHighDimerRisk =
    metrics.threePrimeBp >= 4 ||
    metrics.maxContiguousBp >= 6 ||
    metrics.worstBimolecularDG37 <= -5.0 ||
    metrics.worstStackDG37 <= -9.0;

  return {
    longestPalindromeLength,
    longestPalindromeMotif,
    isThreePrimePalindrome,
    maxContiguousDimerBp: metrics.maxContiguousBp,
    threePrimeDimerBp: metrics.threePrimeBp,
    palindromicDimerScore: metrics.dimerScore,
    worstDimerDeltaG37KcalPerMol: metrics.worstBimolecularDG37,
    worstDimerStackDeltaG37KcalPerMol: metrics.worstStackDG37,
    hasHighDimerRisk,
  };
}

function hairpinLoopPenaltyDG37(loopLen: number, closingBase: DnaBase): number {
  let basePenalty: number;
  if (loopLen <= 9) {
    basePenalty = HAIRPIN_LOOP_DG37_TABLE[loopLen] ?? 4.5;
  } else {
    basePenalty =
      4.5 + (1.75 * R_CAL_PER_MOL_K * TEMP_37C_KELVIN * Math.log(loopLen / 9)) / 1000;
  }
  // SantaLucia & Hicks (2004): +0.5 kcal/mol loop-closing A-T penalty
  if (!isGcBase(closingBase)) {
    basePenalty += 0.5;
  }
  return basePenalty;
}

function auditHairpin(
  seq: string,
  effectiveMonovalentMm: number,
  freeMgMm: number
): HairpinAudit {
  const n = seq.length;
  // von Ahsen (2001) monovalent-equivalent ionic strength for secondary structure salt shift
  const eqMonovalentM = Math.max(
    1e-4,
    (effectiveMonovalentMm + 120 * Math.sqrt(Math.max(0, freeMgMm))) * 1e-3
  );

  let bestDG37 = Infinity;
  let bestStemBp = 0;
  let bestLoopLen = 0;
  let bestTmCelsius: number | null = null;
  let bestTouches3Prime = false;

  for (let leftEnd = 2; leftEnd < n - 5; leftEnd++) {
    for (let rightStart = leftEnd + 4; rightStart < n - 2; rightStart++) {
      const loopLen = rightStart - leftEnd - 1;
      if (loopLen < 3) continue;

      let stemBp = 0;
      while (
        leftEnd - stemBp >= 0 &&
        rightStart + stemBp < n &&
        COMPLEMENT_MAP[seq[leftEnd - stemBp] as DnaBase] === (seq[rightStart + stemBp] as DnaBase)
      ) {
        stemBp++;
      }

      if (stemBp < 3) continue;

      const leftStart = leftEnd - stemBp + 1;
      const stem5to3 = seq.slice(leftStart, leftEnd + 1);

      let stemDH = 0;
      let stemDS = 0;
      for (let p = 0; p < stem5to3.length - 1; p++) {
        const step = SANTA_LUCIA_1998_NN_TABLE[stem5to3.slice(p, p + 2)];
        stemDH += step.deltaH;
        stemDS += step.deltaS;
      }

      const stemDG37 = stemDH - (TEMP_37C_KELVIN / 1000) * stemDS;
      const loopDG37 = hairpinLoopPenaltyDG37(loopLen, seq[leftEnd] as DnaBase);
      const netDG37_1M = stemDG37 + loopDG37;

      // Salt entropy shift on (stemBp - 1) intramolecular base-pair phosphate steps
      const deltaSSalt = 0.368 * (stemBp - 1) * Math.log(eqMonovalentM);
      const totalDS = stemDS - (loopDG37 * 1000) / TEMP_37C_KELVIN + deltaSSalt;
      const netDG37Salt = stemDH - (TEMP_37C_KELVIN / 1000) * totalDS;

      if (netDG37Salt < bestDG37) {
        bestDG37 = netDG37Salt;
        bestStemBp = stemBp;
        bestLoopLen = loopLen;
        bestTouches3Prime = rightStart + stemBp - 1 === n - 1;
        if (stemDH < 0 && totalDS < 0) {
          bestTmCelsius = (stemDH * 1000) / totalDS - KELVIN_OFFSET;
        } else {
          bestTmCelsius = null;
        }
      } else if (netDG37_1M < bestDG37 && bestStemBp === 0) {
        bestDG37 = netDG37Salt;
      }
    }
  }

  if (bestStemBp === 0) {
    return {
      maxStemBp: 0,
      loopLengthNt: 0,
      worstHairpinDeltaG37KcalPerMol: 0,
      estimatedHairpinTmCelsius: null,
      isThreePrimeHairpin: false,
      hasStableHairpin: false,
    };
  }

  const clampedDG37 = roundTo(bestDG37, 3);
  const roundedTm = bestTmCelsius !== null ? roundTo(bestTmCelsius, 2) : null;
  const hasStableHairpin =
    clampedDG37 <= -2.5 || (bestTouches3Prime && clampedDG37 <= -1.0);

  return {
    maxStemBp: bestStemBp,
    loopLengthNt: bestLoopLen,
    worstHairpinDeltaG37KcalPerMol: clampedDG37,
    estimatedHairpinTmCelsius: roundedTm,
    isThreePrimeHairpin: bestTouches3Prime,
    hasStableHairpin,
  };
}

/**
 * Computes SantaLucia (1998) nearest-neighbor thermodynamics, Owczarzy (2008) & SantaLucia (1998)
 * Na+/Mg2+/dNTP salt-corrected Tm, 3'-end GC clamp status, self-dimer/palindromic score,
 * and intramolecular hairpin audit for a DNA primer.
 */
export function calculatePrimerTmAndAudit(
  rawSequence: string,
  options: PrimerAnalysisOptions = {}
): PrimerAnalysisResult {
  const oligoConcNm = options.oligoConcNanomolar ?? 250;
  const templateConcNm = options.templateConcNanomolar ?? 0;
  const concMode = options.concentrationMode ?? "ct_over_4";
  const naMm = options.naMillimolar ?? 50;
  const mgMm = options.mgMillimolar ?? 1.5;
  const dntpMm = options.dntpMillimolar ?? 0.8;
  const trisMm = options.trisMillimolar ?? 0;
  const saltMethod = options.saltCorrection ?? "owczarzy2008";
  const chelationMode = options.mgChelationMode ?? "owczarzy_equilibrium";

  if (oligoConcNm <= 0 || !Number.isFinite(oligoConcNm)) {
    throw new Error(`oligoConcNanomolar must be finite and > 0 (received ${oligoConcNm}).`);
  }
  if (templateConcNm < 0 || !Number.isFinite(templateConcNm)) {
    throw new Error(`templateConcNanomolar must be finite and >= 0 (received ${templateConcNm}).`);
  }
  if (naMm < 0 || trisMm < 0 || !Number.isFinite(naMm) || !Number.isFinite(trisMm)) {
    throw new Error("Monovalent Na+ and Tris concentrations must be finite and >= 0 mM.");
  }

  const effectiveMonovalentMm = naMm + 0.5 * trisMm;
  const freeMgMm = computeFreeMgMillimolar(mgMm, dntpMm, chelationMode);
  if (effectiveMonovalentMm <= 0 && freeMgMm <= 0) {
    throw new Error(
      "At least one cation source (naMillimolar, trisMillimolar, or unchelated mgMillimolar) must be > 0 mM."
    );
  }

  // In PCR excess mode, primer hybridizes to a heteroduplex template strand (no homoduplex symmetry penalty)
  const applySymmetry = concMode === "ct_over_4";
  const thermo = computeNearestNeighborThermodynamics(rawSequence, {
    applySymmetryIfSelfComplementary: applySymmetry,
  });

  const oligoConcM = oligoConcNm * 1e-9;
  const templateConcM = templateConcNm * 1e-9;

  let cEffM: number;
  if (concMode === "pcr_excess") {
    const high = Math.max(oligoConcM, templateConcM);
    const low = Math.min(oligoConcM, templateConcM);
    cEffM = Math.max(high - low / 2, high / 4);
  } else {
    cEffM = thermo.isSelfComplementary ? oligoConcM : oligoConcM / 4;
  }

  const deltaHCal = thermo.deltaH0KcalPerMol * 1000;
  const denom1M = thermo.deltaS0CalPerMolK + R_CAL_PER_MOL_K * Math.log(cEffM);
  const tm1MKelvin = deltaHCal / denom1M;
  const tm1MCelsius = tm1MKelvin - KELVIN_OFFSET;

  // SantaLucia (1998) Eq. 6 monovalent Na+ correction (falls back to monovalent-equivalent if Mon+ == 0)
  const monoForSlM =
    effectiveMonovalentMm > 0
      ? effectiveMonovalentMm * 1e-3
      : 120 * Math.sqrt(freeMgMm) * 1e-3;
  const deltaSSantaLucia =
    thermo.deltaS0CalPerMolK + 0.368 * (thermo.length - 1) * Math.log(monoForSlM);
  const tmSlKelvin = deltaHCal / (deltaSSantaLucia + R_CAL_PER_MOL_K * Math.log(cEffM));
  const tmSlCelsius = tmSlKelvin - KELVIN_OFFSET;

  // Owczarzy et al. (2008) Biochemistry 47:5336-5353 mixed monovalent + Mg2+ correction
  const monM = effectiveMonovalentMm * 1e-3;
  const mgM = freeMgMm * 1e-3;
  const fGc = thermo.gcCount / thermo.length;
  const nBp = thermo.length;

  let owczarzyRatioR: number;
  let saltRegime: SaltRegime;
  let invTmOwczarzy: number;

  if (mgM === 0) {
    owczarzyRatioR = 0;
    saltRegime = "monovalent_dominant";
    const lnMon = Math.log(monM);
    invTmOwczarzy =
      1 / tm1MKelvin +
      (4.29 * fGc - 3.95) * 1e-5 * lnMon +
      9.4e-6 * lnMon * lnMon;
  } else if (monM === 0) {
    owczarzyRatioR = Number.POSITIVE_INFINITY;
    saltRegime = "divalent_dominant";
    invTmOwczarzy = computeOwczarzyDivalentInvTm(tm1MKelvin, mgM, 0, fGc, nBp, false);
  } else {
    owczarzyRatioR = Math.sqrt(mgM) / monM;
    if (owczarzyRatioR < 0.22) {
      saltRegime = "monovalent_dominant";
      const lnMon = Math.log(monM);
      invTmOwczarzy =
        1 / tm1MKelvin +
        (4.29 * fGc - 3.95) * 1e-5 * lnMon +
        9.4e-6 * lnMon * lnMon;
    } else if (owczarzyRatioR < 6.0) {
      saltRegime = "mixed_competitive";
      invTmOwczarzy = computeOwczarzyDivalentInvTm(tm1MKelvin, mgM, monM, fGc, nBp, true);
    } else {
      saltRegime = "divalent_dominant";
      invTmOwczarzy = computeOwczarzyDivalentInvTm(tm1MKelvin, mgM, monM, fGc, nBp, false);
    }
  }

  const tmOwczarzyCelsius = 1 / invTmOwczarzy - KELVIN_OFFSET;
  const primaryTmCelsius =
    saltMethod === "owczarzy2008" ? tmOwczarzyCelsius : tmSlCelsius;

  const threePrimeClamp = auditThreePrimeClamp(thermo.normalizedSequence);
  const selfDimer = auditSelfDimer(thermo.normalizedSequence);
  const hairpin = auditHairpin(thermo.normalizedSequence, effectiveMonovalentMm, freeMgMm);

  const warnings: string[] = [];
  if (thermo.length < 18 || thermo.length > 30) {
    warnings.push(
      `Primer length (${thermo.length} nt) is outside the standard 18-30 nt PCR optimal window.`
    );
  }
  if (thermo.gcPercent < 40 || thermo.gcPercent > 60) {
    warnings.push(`GC content (${roundTo(thermo.gcPercent, 1)}%) is outside the recommended 40-60% range.`);
  }
  if (threePrimeClamp.status === "none") {
    warnings.push("Weak 3'-end binding: 0 G/C bases found in the last 5 nucleotides (no GC clamp).");
  } else if (threePrimeClamp.status === "strong_mispriming_risk") {
    warnings.push(
      `Excessive 3'-end GC clamp (${threePrimeClamp.gcCountLast5}/5 G/C, ${threePrimeClamp.terminalConsecutiveGc} terminal G/C) increases non-specific mispriming risk.`
    );
  }
  if (selfDimer.hasHighDimerRisk) {
    warnings.push(
      `High self-dimer risk (${selfDimer.maxContiguousDimerBp} contiguous bp, 3'-dimer ${selfDimer.threePrimeDimerBp} bp, DeltaG37 = ${selfDimer.worstDimerDeltaG37KcalPerMol} kcal/mol).`
    );
  }
  if (hairpin.hasStableHairpin) {
    warnings.push(
      `Stable hairpin detected (${hairpin.maxStemBp} bp stem, ${hairpin.loopLengthNt} nt loop, DeltaG37 = ${hairpin.worstHairpinDeltaG37KcalPerMol} kcal/mol).`
    );
  }

  return {
    ...thermo,
    gcPercent: roundTo(thermo.gcPercent, 2),
    effectiveMonovalentMillimolar: roundTo(effectiveMonovalentMm, 4),
    freeMgMillimolar: roundTo(freeMgMm, 4),
    owczarzyRatioR: Number.isFinite(owczarzyRatioR) ? roundTo(owczarzyRatioR, 4) : owczarzyRatioR,
    saltRegime,
    tm1MNaClCelsius: roundTo(tm1MCelsius, 2),
    tmSantaLuciaMonovalentCelsius: roundTo(tmSlCelsius, 2),
    tmOwczarzyCelsius: roundTo(tmOwczarzyCelsius, 2),
    tmCelsius: roundTo(primaryTmCelsius, 2),
    threePrimeClamp,
    selfDimer,
    hairpin,
    warnings,
  };
}

function computeOwczarzyDivalentInvTm(
  tm1MKelvin: number,
  mgM: number,
  monM: number,
  fGc: number,
  nBp: number,
  isMixedCompetitive: boolean
): number {
  let a = 3.92e-5;
  const b = -9.11e-6;
  const c = 6.26e-5;
  let d = 1.42e-5;
  const e = -4.82e-4;
  const f = 5.25e-4;
  let g = 8.31e-5;

  if (isMixedCompetitive && monM > 0) {
    const lnMon = Math.log(monM);
    a = 3.92e-5 * (0.843 - 0.352 * Math.sqrt(monM) * lnMon);
    d = 1.42e-5 * (1.279 - 4.03e-3 * lnMon - 8.03e-3 * lnMon * lnMon);
    g = 8.31e-5 * (0.486 - 0.258 * lnMon + 5.25e-3 * lnMon * lnMon * lnMon);
  }

  const lnMg = Math.log(mgM);
  return (
    1 / tm1MKelvin +
    a +
    b * lnMg +
    fGc * (c + d * lnMg) +
    (1 / (2 * (nBp - 1))) * (e + f * lnMg + g * lnMg * lnMg)
  );
}

/**
 * Evaluates a Forward + Reverse PCR primer pair: individual salt-corrected Tm & secondary-structure
 * audits, Tm mismatch audit, antiparallel heterodimer (cross-dimer) scoring, and recommended PCR Ta.
 */
export function auditPrimerPair(
  forwardSequence: string,
  reverseSequence: string,
  options: PrimerAnalysisOptions = {}
): PrimerPairAuditResult {
  const forward = calculatePrimerTmAndAudit(forwardSequence, options);
  const reverse = calculatePrimerTmAndAudit(reverseSequence, options);

  const tmDiff = Math.abs(forward.tmCelsius - reverse.tmCelsius);
  const minTm = Math.min(forward.tmCelsius, reverse.tmCelsius);
  const recommendedTa = Math.min(72.0, roundTo(minTm - 3.0, 2));

  const crossMetrics = scanAntiparallelDimers(
    forward.normalizedSequence,
    reverse.normalizedSequence,
    false
  );
  const hasHighCrossDimerRisk =
    crossMetrics.threePrimeBp >= 4 ||
    crossMetrics.maxContiguousBp >= 6 ||
    crossMetrics.worstBimolecularDG37 <= -5.0 ||
    crossMetrics.worstStackDG37 <= -9.0;

  const pairWarnings: string[] = [];
  if (tmDiff > 5.0) {
    pairWarnings.push(
      `Forward and reverse primer Tm values differ by ${roundTo(tmDiff, 2)} C (> 5.0 C recommended limit).`
    );
  }
  if (hasHighCrossDimerRisk) {
    pairWarnings.push(
      `High heterodimer risk between forward and reverse primers (${crossMetrics.maxContiguousBp} contiguous bp, 3'-dimer ${crossMetrics.threePrimeBp} bp).`
    );
  }

  return {
    forward,
    reverse,
    tmDifferenceCelsius: roundTo(tmDiff, 2),
    recommendedAnnealingTempCelsius: recommendedTa,
    crossDimer: {
      maxContiguousCrossDimerBp: crossMetrics.maxContiguousBp,
      threePrimeCrossDimerBp: crossMetrics.threePrimeBp,
      crossDimerScore: crossMetrics.dimerScore,
      worstCrossDimerDeltaG37KcalPerMol: crossMetrics.worstBimolecularDG37,
      worstCrossDimerStackDeltaG37KcalPerMol: crossMetrics.worstStackDG37,
      hasHighCrossDimerRisk,
    },
    pairWarnings,
  };
}

/**
 * Generates an exact N-sample (+ overage %) PCR master-mix pipetting table with automatic
 * nuclease-free water volume balancing and separation of shared master-mix vs per-tube reagents.
 */
export function calculatePcrMasterMix(input: PcrMasterMixInput): PcrMasterMixTable {
  const { reactionCount } = input;
  if (!Number.isInteger(reactionCount) || reactionCount < 1) {
    throw new Error(`reactionCount must be an integer >= 1 (received ${reactionCount}).`);
  }

  const reactionVolumeUl = input.reactionVolumeUl ?? 25;
  const overagePercent = input.overagePercent ?? 10;

  if (reactionVolumeUl <= 0 || !Number.isFinite(reactionVolumeUl)) {
    throw new Error(`reactionVolumeUl must be finite and > 0 uL (received ${reactionVolumeUl}).`);
  }
  if (overagePercent < 0 || !Number.isFinite(overagePercent)) {
    throw new Error(`overagePercent must be finite and >= 0% (received ${overagePercent}).`);
  }

  const scaleFactor = reactionCount * (1 + overagePercent / 100);

  const bufferStockX = input.bufferStockX ?? 5;
  const bufferFinalX = input.bufferFinalX ?? 1;
  const mgStockMm = input.mgCl2StockMm ?? 25;
  const mgFinalAddedMm = input.mgCl2FinalAddedMm ?? 0;
  const dntpStockMm = input.dntpEachStockMm ?? 10;
  const dntpFinalMm = input.dntpEachFinalMm ?? 0.2;
  const fwdStockUm = input.forwardPrimerStockUm ?? 10;
  const fwdFinalUm = input.forwardPrimerFinalUm ?? 0.5;
  const revStockUm = input.reversePrimerStockUm ?? 10;
  const revFinalUm = input.reversePrimerFinalUm ?? 0.5;
  const polStockUPerUl = input.polymeraseStockUnitsPerUl ?? 2.0;
  const polUnitsPerRxn = input.polymeraseUnitsPerReaction ?? (0.5 * reactionVolumeUl) / 25;
  const templateVolUl = input.templateVolumePerReactionUl ?? 1.0;
  const includeTemplateInMm = input.includeTemplateInMasterMix ?? false;

  const nonWaterRows: PcrPipettingRow[] = [];

  const pushDilutionRow = (
    component: string,
    stock: number,
    final: number,
    unitSuffix: string,
    includeInMasterMix: boolean
  ): void => {
    if (final < 0 || !Number.isFinite(final)) {
      throw new Error(`${component}: final concentration must be finite and >= 0.`);
    }
    if (final === 0) return;
    if (stock <= 0 || !Number.isFinite(stock) || final > stock) {
      throw new Error(
        `${component}: stock concentration (${stock} ${unitSuffix}) must be > 0 and >= final concentration (${final} ${unitSuffix}).`
      );
    }
    const volPerRxn = (final / stock) * reactionVolumeUl;
    nonWaterRows.push(
      buildRow(
        component,
        `${trimNum(stock)}${unitSuffix}`,
        `${trimNum(final)}${unitSuffix}`,
        volPerRxn,
        includeInMasterMix,
        scaleFactor,
        reactionCount
      )
    );
  };

  pushDilutionRow(`${trimNum(bufferStockX)}X Reaction Buffer`, bufferStockX, bufferFinalX, "X", true);
  pushDilutionRow("MgCl2", mgStockMm, mgFinalAddedMm, " mM", true);
  pushDilutionRow("dNTP Mix", dntpStockMm, dntpFinalMm, " mM each", true);
  pushDilutionRow("Forward Primer", fwdStockUm, fwdFinalUm, " uM", true);
  pushDilutionRow("Reverse Primer", revStockUm, revFinalUm, " uM", true);

  if (input.additives) {
    for (const additive of input.additives) {
      const includeInMm = additive.includeInMasterMix ?? true;
      if (additive.volumePerReactionUl !== undefined) {
        if (additive.volumePerReactionUl < 0 || !Number.isFinite(additive.volumePerReactionUl)) {
          throw new Error(`Additive '${additive.name}' volumePerReactionUl must be >= 0.`);
        }
        if (additive.volumePerReactionUl > 0) {
          nonWaterRows.push(
            buildRow(
              additive.name,
              "Stock",
              `${trimNum(additive.volumePerReactionUl)} uL/rxn`,
              additive.volumePerReactionUl,
              includeInMm,
              scaleFactor,
              reactionCount
            )
          );
        }
      } else if (additive.stockConc !== undefined && additive.finalConc !== undefined) {
        const unitLabel = additive.unit ? ` ${additive.unit}` : "";
        pushDilutionRow(
          additive.name,
          additive.stockConc,
          additive.finalConc,
          unitLabel,
          includeInMm
        );
      } else {
        throw new Error(
          `Additive '${additive.name}' requires either volumePerReactionUl or both stockConc and finalConc.`
        );
      }
    }
  }

  if (polUnitsPerRxn < 0 || !Number.isFinite(polUnitsPerRxn)) {
    throw new Error("polymeraseUnitsPerReaction must be finite and >= 0.");
  }
  if (polUnitsPerRxn > 0) {
    if (polStockUPerUl <= 0 || !Number.isFinite(polStockUPerUl)) {
      throw new Error("polymeraseStockUnitsPerUl must be finite and > 0 U/uL.");
    }
    const polVolPerRxn = polUnitsPerRxn / polStockUPerUl;
    nonWaterRows.push(
      buildRow(
        "DNA Polymerase",
        `${trimNum(polStockUPerUl)} U/uL`,
        `${trimNum(polUnitsPerRxn)} U/rxn`,
        polVolPerRxn,
        true,
        scaleFactor,
        reactionCount
      )
    );
  }

  if (templateVolUl < 0 || !Number.isFinite(templateVolUl)) {
    throw new Error("templateVolumePerReactionUl must be finite and >= 0 uL.");
  }
  if (templateVolUl > 0) {
    nonWaterRows.push(
      buildRow(
        "Template DNA",
        "Sample",
        `${trimNum(templateVolUl)} uL/rxn`,
        templateVolUl,
        includeTemplateInMm,
        scaleFactor,
        reactionCount
      )
    );
  }

  let soluteVolSum = 0;
  for (const r of nonWaterRows) {
    soluteVolSum += r.volumePerReactionUl;
  }

  if (soluteVolSum - reactionVolumeUl > 1e-9) {
    throw new Error(
      `Total non-water reagent volume (${roundTo(soluteVolSum, 4)} uL) exceeds single reaction volume (${reactionVolumeUl} uL).`
    );
  }

  const waterPerRxn = Math.max(0, reactionVolumeUl - soluteVolSum);
  const waterRow = buildRow(
    "Nuclease-Free Water",
    "Pure",
    "To volume",
    waterPerRxn,
    true,
    scaleFactor,
    reactionCount
  );

  const rows: PcrPipettingRow[] = [waterRow, ...nonWaterRows];

  let masterMixAliquotPerTubeUl = 0;
  let individualAdditionPerTubeUl = 0;
  for (const r of rows) {
    if (r.includeInMasterMix) {
      masterMixAliquotPerTubeUl += r.volumePerReactionUl;
    } else {
      individualAdditionPerTubeUl += r.volumePerReactionUl;
    }
  }

  return {
    reactionCount,
    overagePercent: roundTo(overagePercent, 4),
    scaleFactor: roundTo(scaleFactor, 4),
    reactionVolumeUl: roundTo(reactionVolumeUl, 4),
    waterPerReactionUl: roundTo(waterPerRxn, 4),
    masterMixAliquotPerTubeUl: roundTo(masterMixAliquotPerTubeUl, 4),
    totalMasterMixVolumeUl: roundTo(masterMixAliquotPerTubeUl * scaleFactor, 4),
    individualAdditionPerTubeUl: roundTo(individualAdditionPerTubeUl, 4),
    rows,
  };
}

function buildRow(
  component: string,
  stockLabel: string,
  finalLabel: string,
  volPerRxn: number,
  includeInMasterMix: boolean,
  scaleFactor: number,
  reactionCount: number
): PcrPipettingRow {
  const mmVol = includeInMasterMix ? volPerRxn * scaleFactor : 0;
  const totalVol = includeInMasterMix ? mmVol : volPerRxn * reactionCount;
  return {
    component,
    stockConcentrationLabel: stockLabel,
    finalConcentrationLabel: finalLabel,
    volumePerReactionUl: roundTo(volPerRxn, 4),
    includeInMasterMix,
    masterMixVolumeUl: roundTo(mmVol, 4),
    totalConsumedVolumeUl: roundTo(totalVol, 4),
  };
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function trimNum(value: number): string {
  return Number(roundTo(value, 4)).toString();
}
