/**
 * Laboratory Buffer Recipe & Multi-Protic Speciation (`alpha_i(pH)`) Engine
 *
 * Pure deterministic solution-chemistry engine providing:
 * 1. Curated 25-buffer thermodynamic `pKa(25 °C)` + `dpKa/dT` catalog with species charges
 *    and bench-ready conjugate acid / conjugate salt molecular weights & stock molarities.
 * 2. Water dielectric/density Debye-Huckel `A(T)`, `B(T)`, `pKw(T)` and Davies / Extended
 *    Debye-Huckel / Limiting Debye-Huckel ionic-strength `pKa'` & `pKa^c` corrections.
 * 3. Log-sum-exp stabilized polyprotic `alpha_0..alpha_n(pH)` fractional speciation,
 *    average deprotonation `nu_bar`, net charge `z_bar`, exact coupled Van Slyke buffer
 *    capacity `beta(pH)`, pH speciation curves, and amphoteric isoelectric point `pI`.
 * 4. Self-consistent ionic-strength bench recipe calculator yielding dry solid masses (`g`),
 *    neat liquid volumes (`mL`), stock-solution volumes (`mL`), and strong-titrant volumes (`mL`).
 */

const LN10 = Math.LN10;

export type IonicStrengthModel =
  | 'davies'
  | 'debye-huckel'
  | 'debye-huckel-limiting'
  | 'none';

export interface BufferReagentSpec {
  /** Human-readable bench reagent name, e.g. "NaH2PO4·H2O" or "Tris-HCl". */
  readonly name: string;
  /** Chemical formula string. */
  readonly formula: string;
  /** Molar mass in g/mol. */
  readonly molarMassGPerMol: number;
  /**
   * Deprotonation state index `s` in `0..n` corresponding to `speciesLabels[s]`.
   * E.g., for H3PO4 -> H2PO4- -> HPO4(2-) -> PO4(3-), NaH2PO4 has `s = 1` and Na2HPO4 has `s = 2`.
   */
  readonly deprotonationIndex: number;
  /**
   * Moles of monovalent spectator counterions (Na+, K+, or Cl-) introduced per mole of reagent.
   * E.g., Tris-HCl -> 1 (Cl-), Tris base -> 0, NaH2PO4 -> 1 (Na+), Na2HPO4 -> 2 (Na+), Na3Cit -> 3 (Na+).
   */
  readonly monovalentCounterionsPerMol: number;
  /** Default aqueous stock concentration in mol/L (M) for volumetric bench mixing. */
  readonly defaultStockConcentrationM: number;
  /** Optional neat liquid density in g/mL if the pure reagent is a liquid at 25 °C (e.g. acetic/formic acid). */
  readonly neatLiquidDensityGPerMl?: number;
}

export interface BufferReagentPair {
  readonly acidReagent: BufferReagentSpec;
  readonly baseReagent: BufferReagentSpec;
}

export interface BufferCatalogEntry {
  /** Canonical lowercase kebab-case identifier. */
  readonly id: string;
  /** Display name of the laboratory buffer system. */
  readonly name: string;
  /** Full chemical or systematic name. */
  readonly chemicalName: string;
  /** Case-insensitive lookup aliases. */
  readonly aliases: readonly string[];
  /** Chemical family classification. */
  readonly category: 'inorganic' | 'goods-zwitterionic' | 'amine-cationic' | 'carboxylic' | 'amino-acid';
  /** Thermodynamic pKa° values at 25.0 °C (I = 0 M), sorted ascending `pKa_1 < pKa_2 < ... < pKa_n`. */
  readonly pKa25: readonly number[];
  /** Temperature derivatives `dpKa/dT` in K^-1 (°C^-1) around 25 °C for each pKa step. */
  readonly dpKadT: readonly number[];
  /** Ionic charges `[z_0, z_1, ..., z_n]` of `[H_nA, H_{n-1}A, ..., A]`, where `z_{k+1} = z_k - 1`. */
  readonly speciesCharges: readonly number[];
  /** Labels `[H_nA, H_{n-1}A, ..., A]` matching `alpha_0 .. alpha_n`. */
  readonly speciesLabels: readonly string[];
  /** 0-based index into `pKa25` representing the primary laboratory buffering transition. */
  readonly primaryStepIndex: number;
  /** Recommended practical buffering pH window `[minPh, maxPh]` at 25 °C. */
  readonly usefulPhRange: readonly [number, number];
  /** Default bench conjugate-acid / conjugate-base reagent pair. */
  readonly defaultReagents: BufferReagentPair;
  /**
   * Optional step-specific reagent pairs keyed by 0-based `pKa` step index for polyprotic
   * buffers whose default shelf salts target a single step (e.g. Phosphate, Carbonate, Glycine, Histidine).
   */
  readonly stepReagents?: Readonly<Record<number, BufferReagentPair>>;
  /** True if buffer contains a nucleophilic primary amine (e.g. Tris, Glycine) incompatible with NHS-ester crosslinking. */
  readonly hasPrimaryAmine: boolean;
  /** Practical biochemical / analytical laboratory notes. */
  readonly notes: string;
}

export interface WaterDebyeHuckelParams {
  readonly temperatureC: number;
  readonly temperatureK: number;
  /** Relative static permittivity (dielectric constant) of liquid water. */
  readonly dielectricConstant: number;
  /** Density of liquid water in g/cm^3. */
  readonly waterDensityGPerCm3: number;
  /** Debye-Huckel limiting slope `A(T)` in M^(-1/2) (base-10 logarithm, molarity scale). */
  readonly debyeHuckelA: number;
  /** Debye-Huckel parameter `B(T)` in Angstrom^(-1) * M^(-1/2). */
  readonly debyeHuckelB: number;
  /** Thermodynamic water autoionization `pKw°(T)` (`-log10 Kw`). */
  readonly pKw: number;
}

export interface ActivityModelOptions {
  /** Davies linear term coefficient `c` in `sqrt(I)/(1+sqrt(I)) - c*I` (default `0.3`, Davies 1962). */
  readonly daviesC?: number;
  /** Effective hydrated ion diameter `a0` in Angstroms for Extended Debye-Huckel (default `4.56` A -> `B*a0 ≈ 1.5`). */
  readonly ionSizeAngstrom?: number;
}

export interface PkaCorrectionInput {
  /** Thermodynamic pKa° at 25 °C (single value or ascending polyprotic array). */
  readonly pKa25: readonly number[];
  /** Temperature coefficients `dpKa/dT` in K^-1 matching `pKa25` (defaults to zeros if omitted). */
  readonly dpKadT?: readonly number[];
  /** Species charges `[z_0, z_1, ..., z_n]` of length `pKa25.length + 1` (defaults to `[0, -1, ..., -n]`). */
  readonly speciesCharges?: readonly number[];
  /** Solution temperature in °C (default `25`). */
  readonly temperatureC?: number;
  /** Solution molar ionic strength `I` in mol/L (default `0`). */
  readonly ionicStrengthM?: number;
  /** Ionic-strength activity coefficient model (default `'davies'`). */
  readonly model?: IonicStrengthModel;
  /** Optional model parameters (`daviesC`, `ionSizeAngstrom`). */
  readonly modelOptions?: ActivityModelOptions;
}

export interface PkaCorrectionStepDetail {
  readonly stepIndex: number;
  readonly acidCharge: number;
  readonly baseCharge: number;
  readonly pKa25: number;
  readonly pKaAtTemp: number;
  /**
   * Practical/mixed apparent `pKa'` relating pH-meter `pH = -log10(a_H+)` to molar `[base]/[acid]`:
   * `pKa' = pKa(T) + (2*z_acid - 1) * A(T) * f(I)`.
   */
  readonly pKaApparent: number;
  /**
   * Stoichiometric concentration `pKa^c` relating `-log10[H+]` to molar `[base]/[acid]`:
   * `pKa^c = pKa(T) + 2*z_base * A(T) * f(I) = pKa' - A(T)*f(I)`.
   */
  readonly pKaConcentration: number;
  readonly log10GammaAcid: number;
  readonly log10GammaBase: number;
  readonly deltaPkaTemp: number;
  readonly deltaPkaIonicStrength: number;
}

export interface PkaCorrectionResult {
  readonly temperatureC: number;
  readonly ionicStrengthM: number;
  readonly model: IonicStrengthModel;
  readonly activityFactorF: number;
  readonly waterParams: WaterDebyeHuckelParams;
  readonly log10GammaProton: number;
  readonly pKaAtTemp: readonly number[];
  readonly pKaApparent: readonly number[];
  readonly pKaConcentration: readonly number[];
  readonly steps: readonly PkaCorrectionStepDetail[];
}

export interface SpeciationOptions {
  /** Optional species charges `[z_0, ..., z_n]` of length `pKas.length + 1` (defaults to `[0, -1, ..., -n]`). */
  readonly speciesCharges?: readonly number[];
  /** Optional species labels `[H_nA, ..., A]` of length `pKas.length + 1`. */
  readonly speciesLabels?: readonly string[];
  /** Total analytical buffer concentration `C_tot` in mol/L for computing species molarities & Van Slyke capacity (default `0.1`). */
  readonly totalConcentrationM?: number;
  /** Water `pKw` for computing `[OH-]` and total water+buffer Van Slyke capacity (default `13.997`). */
  readonly pKw?: number;
}

export interface PolyproticSpeciationResult {
  readonly pH: number;
  /** Fractional distributions `[alpha_0, alpha_1, ..., alpha_n]` summing strictly to `1`. */
  readonly alphas: readonly number[];
  /** Molar concentrations `[C_0, C_1, ..., C_n]` in mol/L (`C_tot * alpha_i`). */
  readonly concentrationsM: readonly number[];
  readonly speciesLabels: readonly string[];
  readonly speciesCharges: readonly number[];
  /** Dominant species index `argmax_i alpha_i`. */
  readonly dominantSpeciesIndex: number;
  readonly dominantSpeciesLabel: string;
  /** Mean protons dissociated per molecule: `sum_{i=0}^n i * alpha_i` in `[0, n]`. */
  readonly averageDeprotonation: number;
  /** Mean protons bound per molecule: `sum_{i=0}^n (n - i) * alpha_i = n - averageDeprotonation`. */
  readonly averageProtonsBound: number;
  /** Mean net ionic charge per buffer molecule: `sum_{i=0}^n z_i * alpha_i`. */
  readonly averageCharge: number;
  /** Buffer-only coupled Van Slyke buffer capacity `beta_buf = ln(10) * C_tot * Var_alpha(i)` in M / pH. */
  readonly bufferCapacityM: number;
  /** Total solution Van Slyke buffer capacity `beta_tot = beta_buf + ln(10)*([H+] + [OH-])` in M / pH. */
  readonly totalBufferCapacityM: number;
}

export interface SpeciationCurveOptions extends SpeciationOptions {
  /** Starting pH (default `0`). */
  readonly minPh?: number;
  /** Ending pH (default `14`). */
  readonly maxPh?: number;
  /** pH step increment (default `0.25`). */
  readonly stepPh?: number;
}

export interface BufferRecipeRequest {
  /** Buffer ID, name, or alias from `BUFFER_CATALOG` (e.g. `"Phosphate PBS"`, `"Tris"`, `"HEPES"`, `"Citrate"`). */
  readonly bufferId: string;
  /** Target bench pH-meter reading (`-log10 a_H+`). */
  readonly targetPh: number;
  /** Total molar buffer concentration `C_tot` in mol/L (e.g. `0.05` for 50 mM). */
  readonly totalConcentrationM: number;
  /** Final prepared solution volume in mL (e.g. `1000` for 1.0 L). */
  readonly finalVolumeMl: number;
  /** Preparation/working temperature in °C (default `25`). */
  readonly temperatureC?: number;
  /** Ionic-strength activity correction model (default `'davies'`). */
  readonly ionicStrengthModel?: IonicStrengthModel;
  /** Activity model tuning options. */
  readonly activityModelOptions?: ActivityModelOptions;
  /**
   * Optional explicit total ionic strength `I` in mol/L. If omitted, `I` is solved
   * self-consistently from the exact buffer species, counterions, and background salts.
   */
  readonly fixedIonicStrengthM?: number;
  /** Additional inert background ionic strength in mol/L (default `0`). */
  readonly backgroundIonicStrengthM?: number;
  /**
   * For `"phosphate-pbs"`, include standard 1x PBS isotonic background salts
   * (`137 mM NaCl` + `2.7 mM KCl`, adding `+0.1397 M` ionic strength and exact NaCl/KCl grams).
   */
  readonly includePbsSalts?: boolean;
  /**
   * Optional target total ionic strength in mol/L achieved by adding neutral `NaCl`
   * (`58.44 g/mol`) when `target > intrinsicBufferIonicStrength`.
   */
  readonly neutralSaltToTargetIonicStrengthM?: number;
  /** Override conjugate-acid stock molarity (M) for volumetric stock recipe. */
  readonly acidStockConcentrationM?: number;
  /** Override conjugate-base stock molarity (M) for volumetric stock recipe. */
  readonly baseStockConcentrationM?: number;
  /** Strong NaOH / HCl titrant molarity (M) for single-reagent titration recipe (default `1.0` M). */
  readonly strongTitrantConcentrationM?: number;
}

export interface DrySolidBenchRecipe {
  readonly acidReagentName: string;
  readonly acidFormula: string;
  readonly acidMolarMassGPerMol: number;
  readonly acidConcentrationM: number;
  readonly acidMoles: number;
  readonly acidMassGrams: number;
  /** Neat liquid volume in mL if the pure conjugate acid is liquid at room temperature (e.g. glacial acetic acid). */
  readonly acidNeatLiquidVolumeMl: number | null;
  readonly baseReagentName: string;
  readonly baseFormula: string;
  readonly baseMolarMassGPerMol: number;
  readonly baseConcentrationM: number;
  readonly baseMoles: number;
  readonly baseMassGrams: number;
  /** Added NaCl mass in grams (from `includePbsSalts` or `neutralSaltToTargetIonicStrengthM`). */
  readonly naclMassGrams: number;
  /** Added KCl mass in grams (from `includePbsSalts`). */
  readonly kclMassGrams: number;
  /** Recommended initial dissolution water volume (`0.8 * finalVolumeMl`). */
  readonly initialDissolveWaterMl: number;
  /** Final volumetric makeup volume in mL (`q.s.`). */
  readonly finalVolumeMl: number;
}

export interface StockSolutionBenchRecipe {
  readonly acidReagentName: string;
  readonly acidStockConcentrationM: number;
  readonly acidStockVolumeMl: number;
  readonly baseReagentName: string;
  readonly baseStockConcentrationM: number;
  readonly baseStockVolumeMl: number;
  readonly naclMassGrams: number;
  readonly kclMassGrams: number;
  readonly diluentWaterVolumeMl: number;
  readonly finalVolumeMl: number;
  readonly feasibleWithinFinalVolume: boolean;
}

export interface TitrationBenchRecipe {
  readonly startingAcidReagentName: string;
  readonly startingAcidMassGrams: number;
  readonly naohConcentrationM: number;
  readonly naohVolumeMl: number;
  readonly startingBaseReagentName: string;
  readonly startingBaseMassGrams: number;
  readonly hclConcentrationM: number;
  readonly hclVolumeMl: number;
}

export interface BufferBenchRecipe {
  readonly buffer: BufferCatalogEntry;
  readonly targetPh: number;
  readonly temperatureC: number;
  readonly totalConcentrationM: number;
  readonly finalVolumeMl: number;
  readonly ionicStrengthModel: IonicStrengthModel;
  /** Converged total solution ionic strength `I` in mol/L. */
  readonly ionicStrengthM: number;
  /** Intrinsic ionic strength from buffer ions + reagent counterions alone (excluding background salts). */
  readonly intrinsicBufferIonicStrengthM: number;
  readonly pKa25: readonly number[];
  readonly pKaAtTemp: readonly number[];
  readonly pKaApparent: readonly number[];
  readonly pKaConcentration: readonly number[];
  /** Index of the `pKa'` transition closest to `targetPh`. */
  readonly activeStepIndex: number;
  readonly activePkaApparent: number;
  /** Molar ratio `C_base / C_acid` of the prepared conjugate reagent pair (`Infinity` if pure base). */
  readonly baseToAcidRatio: number;
  readonly acidMoleFraction: number;
  readonly baseMoleFraction: number;
  readonly bufferCapacityVanSlykeM: number;
  readonly withinEffectiveBufferingRange: boolean;
  readonly pkaCorrection: PkaCorrectionResult;
  readonly speciation: PolyproticSpeciationResult;
  readonly drySolidRecipe: DrySolidBenchRecipe;
  readonly stockSolutionRecipe: StockSolutionBenchRecipe;
  readonly titrationRecipe: TitrationBenchRecipe;
  readonly warnings: readonly string[];
  readonly instructions: readonly string[];
}

export interface BufferRecommendationOptions {
  readonly temperatureC?: number;
  readonly ionicStrengthM?: number;
  readonly totalConcentrationM?: number;
  readonly ionicStrengthModel?: IonicStrengthModel;
  /** Exclude buffers containing reactive primary amines (e.g. Tris, Glycine). */
  readonly excludePrimaryAmines?: boolean;
  /** Maximum `|targetPh - activePkaApparent|` window (default `1.0`). */
  readonly maxDeltaPhFromPka?: number;
}

export interface BufferRecommendation {
  readonly buffer: BufferCatalogEntry;
  readonly activeStepIndex: number;
  readonly activePkaApparent: number;
  readonly absDeltaPh: number;
  readonly bufferCapacityVanSlykeM: number;
}

const NACL_MOLAR_MASS = 58.44;
const KCL_MOLAR_MASS = 74.55;
const PBS_NACL_CONCENTRATION_M = 0.137;
const PBS_KCL_CONCENTRATION_M = 0.0027;

/**
 * Curated 25-buffer thermodynamic `pKa(25 °C)` + `dpKa/dT` catalog covering pH 1.5 – 11.5.
 * Thermodynamic constants sourced from Goldberg et al. (NIST J. Phys. Chem. Ref. Data 2002),
 * Bates (Determination of pH, 1973), Good et al. (Biochemistry 1966), and Beynon & Easterby.
 */
export const BUFFER_CATALOG: readonly BufferCatalogEntry[] = [
  {
    id: 'phosphate-pbs',
    name: 'Phosphate PBS',
    chemicalName: 'Sodium Phosphate / Phosphate-Buffered Saline',
    aliases: ['pbs', 'phosphate', 'sodium phosphate', 'potassium phosphate', 'phosphate buffer', 'na-phosphate'],
    category: 'inorganic',
    pKa25: [2.148, 7.198, 12.35],
    dpKadT: [0.0044, -0.0028, -0.026],
    speciesCharges: [0, -1, -2, -3],
    speciesLabels: ['H3PO4', 'H2PO4-', 'HPO4(2-)', 'PO4(3-)'],
    primaryStepIndex: 1,
    usefulPhRange: [5.8, 8.0],
    defaultReagents: {
      acidReagent: {
        name: 'Sodium dihydrogen phosphate monohydrate',
        formula: 'NaH2PO4·H2O',
        molarMassGPerMol: 137.99,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'Disodium hydrogen phosphate anhydrous',
        formula: 'Na2HPO4',
        molarMassGPerMol: 141.96,
        deprotonationIndex: 2,
        monovalentCounterionsPerMol: 2,
        defaultStockConcentrationM: 0.5,
      },
    },
    stepReagents: {
      0: {
        acidReagent: {
          name: 'Orthophosphoric acid',
          formula: 'H3PO4',
          molarMassGPerMol: 98.0,
          deprotonationIndex: 0,
          monovalentCounterionsPerMol: 0,
          defaultStockConcentrationM: 1.0,
        },
        baseReagent: {
          name: 'Sodium dihydrogen phosphate monohydrate',
          formula: 'NaH2PO4·H2O',
          molarMassGPerMol: 137.99,
          deprotonationIndex: 1,
          monovalentCounterionsPerMol: 1,
          defaultStockConcentrationM: 0.5,
        },
      },
      2: {
        acidReagent: {
          name: 'Disodium hydrogen phosphate anhydrous',
          formula: 'Na2HPO4',
          molarMassGPerMol: 141.96,
          deprotonationIndex: 2,
          monovalentCounterionsPerMol: 2,
          defaultStockConcentrationM: 0.5,
        },
        baseReagent: {
          name: 'Trisodium phosphate dodecahydrate',
          formula: 'Na3PO4·12H2O',
          molarMassGPerMol: 380.12,
          deprotonationIndex: 3,
          monovalentCounterionsPerMol: 3,
          defaultStockConcentrationM: 0.25,
        },
      },
    },
    hasPrimaryAmine: false,
    notes: 'Low temperature drift; precipitates with Ca2+/Mg2+ and inhibits phosphatases/kinases. Pass includePbsSalts=true for 137 mM NaCl + 2.7 mM KCl.',
  },
  {
    id: 'tris',
    name: 'Tris',
    chemicalName: 'Tris(hydroxymethyl)aminomethane',
    aliases: ['tris-hcl', 'tham', 'trizma', 'tris buffer', 'tris(hydroxymethyl)aminomethane'],
    category: 'amine-cationic',
    pKa25: [8.072],
    dpKadT: [-0.028],
    speciesCharges: [1, 0],
    speciesLabels: ['TrisH+', 'Tris'],
    primaryStepIndex: 0,
    usefulPhRange: [7.0, 9.0],
    defaultReagents: {
      acidReagent: {
        name: 'Tris hydrochloride',
        formula: 'C4H11NO3·HCl',
        molarMassGPerMol: 157.6,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'Tris base',
        formula: 'C4H11NO3',
        molarMassGPerMol: 121.14,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: true,
    notes: 'Large negative dpKa/dT (-0.028/K): pH drops ~0.34 from 25 °C to 37 °C and rises ~0.59 at 4 °C. Primary amine quenches NHS-esters/aldehydes.',
  },
  {
    id: 'hepes',
    name: 'HEPES',
    chemicalName: '4-(2-Hydroxyethyl)-1-piperazineethanesulfonic acid',
    aliases: ['hepes-na', 'hepes-naoh'],
    category: 'goods-zwitterionic',
    pKa25: [7.564],
    dpKadT: [-0.014],
    speciesCharges: [0, -1],
    speciesLabels: ['HEPES(+-)', 'HEPES-'],
    primaryStepIndex: 0,
    usefulPhRange: [6.8, 8.2],
    defaultReagents: {
      acidReagent: {
        name: 'HEPES free acid',
        formula: 'C8H18N2O4S',
        molarMassGPerMol: 238.3,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'HEPES sodium salt',
        formula: 'C8H17N2NaO4S',
        molarMassGPerMol: 260.29,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Negligible metal-ion binding; ideal for cell culture and NHS-ester conjugation. Protect from intense riboflavin/visible light.',
  },
  {
    id: 'mes',
    name: 'MES',
    chemicalName: '2-(N-Morpholino)ethanesulfonic acid',
    aliases: ['mes-na', 'mes-naoh'],
    category: 'goods-zwitterionic',
    pKa25: [6.15],
    dpKadT: [-0.011],
    speciesCharges: [0, -1],
    speciesLabels: ['MES(+-)', 'MES-'],
    primaryStepIndex: 0,
    usefulPhRange: [5.5, 6.7],
    defaultReagents: {
      acidReagent: {
        name: 'MES free acid anhydrous',
        formula: 'C6H13NO4S',
        molarMassGPerMol: 195.24,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'MES sodium salt',
        formula: 'C6H12NNaO4S',
        molarMassGPerMol: 217.22,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Non-coordinating Good buffer; standard medium for EDC/NHS carbodiimide crosslinking at pH 5.5–6.5.',
  },
  {
    id: 'mops',
    name: 'MOPS',
    chemicalName: '3-(N-Morpholino)propanesulfonic acid',
    aliases: ['mops-na', 'mops-naoh'],
    category: 'goods-zwitterionic',
    pKa25: [7.2],
    dpKadT: [-0.015],
    speciesCharges: [0, -1],
    speciesLabels: ['MOPS(+-)', 'MOPS-'],
    primaryStepIndex: 0,
    usefulPhRange: [6.5, 7.9],
    defaultReagents: {
      acidReagent: {
        name: 'MOPS free acid',
        formula: 'C7H15NO4S',
        molarMassGPerMol: 209.26,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'MOPS sodium salt',
        formula: 'C7H14NNaO4S',
        molarMassGPerMol: 231.25,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Minimal divalent metal chelation; widely used in RNA formaldehyde electrophoresis and metalloprotein assays.',
  },
  {
    id: 'pipes',
    name: 'PIPES',
    chemicalName: '1,4-Piperazinediethanesulfonic acid',
    aliases: ['pipes-na', 'pipes-na2'],
    category: 'goods-zwitterionic',
    pKa25: [2.67, 6.76],
    dpKadT: [-0.004, -0.0085],
    speciesCharges: [0, -1, -2],
    speciesLabels: ['H2PIPES(+-)', 'HPIPES-', 'PIPES(2-)'],
    primaryStepIndex: 1,
    usefulPhRange: [6.1, 7.5],
    defaultReagents: {
      acidReagent: {
        name: 'PIPES monosodium salt',
        formula: 'C8H17N2NaO6S2',
        molarMassGPerMol: 324.35,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'PIPES disodium salt',
        formula: 'C8H16N2Na2O6S2',
        molarMassGPerMol: 346.33,
        deprotonationIndex: 2,
        monovalentCounterionsPerMol: 2,
        defaultStockConcentrationM: 0.5,
      },
    },
    stepReagents: {
      0: {
        acidReagent: {
          name: 'PIPES free acid',
          formula: 'C8H18N2O6S2',
          molarMassGPerMol: 302.37,
          deprotonationIndex: 0,
          monovalentCounterionsPerMol: 0,
          defaultStockConcentrationM: 0.1,
        },
        baseReagent: {
          name: 'PIPES monosodium salt',
          formula: 'C8H17N2NaO6S2',
          molarMassGPerMol: 324.35,
          deprotonationIndex: 1,
          monovalentCounterionsPerMol: 1,
          defaultStockConcentrationM: 0.5,
        },
      },
    },
    hasPrimaryAmine: false,
    notes: 'Bis-sulfonate piperazine buffer (working transition z = -1 -> -2); non-chelating and preferred for tubulin/microtubule assembly.',
  },
  {
    id: 'acetate',
    name: 'Acetate',
    chemicalName: 'Acetic Acid / Sodium Acetate',
    aliases: ['sodium acetate', 'acetic acid', 'naac', 'naoac', 'hoac'],
    category: 'carboxylic',
    pKa25: [4.756],
    dpKadT: [0.0002],
    speciesCharges: [0, -1],
    speciesLabels: ['CH3COOH', 'CH3COO-'],
    primaryStepIndex: 0,
    usefulPhRange: [3.6, 5.6],
    defaultReagents: {
      acidReagent: {
        name: 'Glacial acetic acid',
        formula: 'CH3COOH',
        molarMassGPerMol: 60.05,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
        neatLiquidDensityGPerMl: 1.049,
      },
      baseReagent: {
        name: 'Sodium acetate anhydrous',
        formula: 'CH3COONa',
        molarMassGPerMol: 82.03,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Virtually zero temperature coefficient (+0.0002/K); volatile acid component so avoid lyophilization.',
  },
  {
    id: 'citrate',
    name: 'Citrate',
    chemicalName: 'Citric Acid / Trisodium Citrate',
    aliases: ['sodium citrate', 'citric acid'],
    category: 'carboxylic',
    pKa25: [3.128, 4.761, 6.396],
    dpKadT: [-0.0024, -0.0016, 0.0003],
    speciesCharges: [0, -1, -2, -3],
    speciesLabels: ['H3Cit', 'H2Cit-', 'HCit(2-)', 'Cit(3-)'],
    primaryStepIndex: 1,
    usefulPhRange: [2.2, 7.2],
    defaultReagents: {
      acidReagent: {
        name: 'Citric acid anhydrous',
        formula: 'C6H8O7',
        molarMassGPerMol: 192.12,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'Trisodium citrate dihydrate',
        formula: 'Na3C6H5O7·2H2O',
        molarMassGPerMol: 294.1,
        deprotonationIndex: 3,
        monovalentCounterionsPerMol: 3,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Overlapping triprotic pKa triad provides broad continuous buffering across pH 2.2–7.2; strong Ca2+/Mg2+/Fe3+ chelator.',
  },
  {
    id: 'borate',
    name: 'Borate',
    chemicalName: 'Boric Acid / Sodium Metaborate',
    aliases: ['boric acid', 'sodium borate', 'borax'],
    category: 'inorganic',
    pKa25: [9.236],
    dpKadT: [-0.008],
    speciesCharges: [0, -1],
    speciesLabels: ['B(OH)3', 'B(OH)4-'],
    primaryStepIndex: 0,
    usefulPhRange: [8.2, 10.2],
    defaultReagents: {
      acidReagent: {
        name: 'Boric acid',
        formula: 'H3BO3',
        molarMassGPerMol: 61.83,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'Sodium metaborate tetrahydrate',
        formula: 'NaBO2·4H2O',
        molarMassGPerMol: 137.86,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Forms covalent cyclic esters with cis-1,2-diols (ribose, catechol, glycoproteins); useful in DNA electrophoresis.',
  },
  {
    id: 'carbonate',
    name: 'Carbonate',
    chemicalName: 'Sodium Bicarbonate / Sodium Carbonate',
    aliases: ['bicarbonate', 'sodium carbonate', 'sodium bicarbonate', 'carbonate-bicarbonate'],
    category: 'inorganic',
    pKa25: [6.352, 10.329],
    dpKadT: [-0.0055, -0.009],
    speciesCharges: [0, -1, -2],
    speciesLabels: ['H2CO3*', 'HCO3-', 'CO3(2-)'],
    primaryStepIndex: 1,
    usefulPhRange: [9.2, 10.8],
    defaultReagents: {
      acidReagent: {
        name: 'Sodium bicarbonate',
        formula: 'NaHCO3',
        molarMassGPerMol: 84.01,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'Sodium carbonate anhydrous',
        formula: 'Na2CO3',
        molarMassGPerMol: 105.99,
        deprotonationIndex: 2,
        monovalentCounterionsPerMol: 2,
        defaultStockConcentrationM: 0.5,
      },
    },
    stepReagents: {
      0: {
        acidReagent: {
          name: 'Carbonic acid (dissolved CO2)',
          formula: 'H2CO3',
          molarMassGPerMol: 62.02,
          deprotonationIndex: 0,
          monovalentCounterionsPerMol: 0,
          defaultStockConcentrationM: 0.03,
        },
        baseReagent: {
          name: 'Sodium bicarbonate',
          formula: 'NaHCO3',
          molarMassGPerMol: 84.01,
          deprotonationIndex: 1,
          monovalentCounterionsPerMol: 1,
          defaultStockConcentrationM: 0.5,
        },
      },
    },
    hasPrimaryAmine: false,
    notes: 'Standard alkaline ELISA coating & FITC conjugation buffer (pH 9.2–10.6); keep tightly capped to prevent atmospheric CO2 drift.',
  },
  {
    id: 'glycine',
    name: 'Glycine',
    chemicalName: 'Glycine (Glycine-HCl / Glycine-NaOH)',
    aliases: ['glycine-naoh', 'glycine-hcl'],
    category: 'amino-acid',
    pKa25: [2.35, 9.778],
    dpKadT: [-0.002, -0.025],
    speciesCharges: [1, 0, -1],
    speciesLabels: ['H2Gly+', 'HGly(+-)', 'Gly-'],
    primaryStepIndex: 1,
    usefulPhRange: [8.6, 10.6],
    defaultReagents: {
      acidReagent: {
        name: 'Glycine free zwitterion',
        formula: 'C2H5NO2',
        molarMassGPerMol: 75.07,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'Sodium glycinate',
        formula: 'C2H4NNaO2',
        molarMassGPerMol: 97.05,
        deprotonationIndex: 2,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    stepReagents: {
      0: {
        acidReagent: {
          name: 'Glycine hydrochloride',
          formula: 'C2H5NO2·HCl',
          molarMassGPerMol: 111.53,
          deprotonationIndex: 0,
          monovalentCounterionsPerMol: 1,
          defaultStockConcentrationM: 1.0,
        },
        baseReagent: {
          name: 'Glycine free zwitterion',
          formula: 'C2H5NO2',
          molarMassGPerMol: 75.07,
          deprotonationIndex: 1,
          monovalentCounterionsPerMol: 0,
          defaultStockConcentrationM: 1.0,
        },
      },
    },
    hasPrimaryAmine: true,
    notes: 'Amphoteric buffer covering both acidic affinity-elution (pH 2.2–3.4) and alkaline western-transfer (pH 8.6–10.6) regimes.',
  },
  {
    id: 'formate',
    name: 'Formate',
    chemicalName: 'Formic Acid / Sodium Formate',
    aliases: ['formic acid', 'sodium formate'],
    category: 'carboxylic',
    pKa25: [3.751],
    dpKadT: [0.0001],
    speciesCharges: [0, -1],
    speciesLabels: ['HCOOH', 'HCOO-'],
    primaryStepIndex: 0,
    usefulPhRange: [2.8, 4.6],
    defaultReagents: {
      acidReagent: {
        name: 'Formic acid',
        formula: 'HCOOH',
        molarMassGPerMol: 46.03,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
        neatLiquidDensityGPerMl: 1.22,
      },
      baseReagent: {
        name: 'Sodium formate',
        formula: 'HCOONa',
        molarMassGPerMol: 68.01,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Low-pH carboxylic buffer; ammonium/formic acid variant is LC-MS volatile.',
  },
  {
    id: 'succinate',
    name: 'Succinate',
    chemicalName: 'Succinic Acid / Disodium Succinate',
    aliases: ['succinic acid', 'sodium succinate'],
    category: 'carboxylic',
    pKa25: [4.207, 5.635],
    dpKadT: [-0.0018, 0.0002],
    speciesCharges: [0, -1, -2],
    speciesLabels: ['H2Succ', 'HSucc-', 'Succ(2-)'],
    primaryStepIndex: 1,
    usefulPhRange: [3.2, 6.6],
    defaultReagents: {
      acidReagent: {
        name: 'Succinic acid',
        formula: 'C4H6O4',
        molarMassGPerMol: 118.09,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'Disodium succinate anhydrous',
        formula: 'Na2C4H4O4',
        molarMassGPerMol: 162.05,
        deprotonationIndex: 2,
        monovalentCounterionsPerMol: 2,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Diprotic dicarboxylate buffer spanning pH 3.2–6.6 with negligible temperature sensitivity.',
  },
  {
    id: 'imidazole',
    name: 'Imidazole',
    chemicalName: 'Imidazole / Imidazole Hydrochloride',
    aliases: ['imidazole-hcl'],
    category: 'amine-cationic',
    pKa25: [6.993],
    dpKadT: [-0.02],
    speciesCharges: [1, 0],
    speciesLabels: ['ImH+', 'Im'],
    primaryStepIndex: 0,
    usefulPhRange: [6.2, 7.8],
    defaultReagents: {
      acidReagent: {
        name: 'Imidazole hydrochloride',
        formula: 'C3H4N2·HCl',
        molarMassGPerMol: 104.54,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'Imidazole free base',
        formula: 'C3H4N2',
        molarMassGPerMol: 68.08,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Coordinates Ni2+/Co2+/Cu2+/Zn2+; standard competitive ligand in IMAC His-tag protein elution.',
  },
  {
    id: 'histidine',
    name: 'Histidine',
    chemicalName: 'L-Histidine / L-Histidine Monohydrochloride',
    aliases: ['l-histidine', 'his-hcl'],
    category: 'amino-acid',
    pKa25: [1.82, 6.04, 9.17],
    dpKadT: [-0.001, -0.022, -0.024],
    speciesCharges: [2, 1, 0, -1],
    speciesLabels: ['H3His(2+)', 'H2His+', 'HHis(+-)', 'His-'],
    primaryStepIndex: 1,
    usefulPhRange: [5.2, 6.8],
    defaultReagents: {
      acidReagent: {
        name: 'L-Histidine monohydrochloride monohydrate',
        formula: 'C6H9N3O2·HCl·H2O',
        molarMassGPerMol: 209.63,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.25,
      },
      baseReagent: {
        name: 'L-Histidine free base',
        formula: 'C6H9N3O2',
        molarMassGPerMol: 155.15,
        deprotonationIndex: 2,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.25,
      },
    },
    stepReagents: {
      0: {
        acidReagent: {
          name: 'L-Histidine dihydrochloride',
          formula: 'C6H9N3O2·2HCl',
          molarMassGPerMol: 228.08,
          deprotonationIndex: 0,
          monovalentCounterionsPerMol: 2,
          defaultStockConcentrationM: 0.25,
        },
        baseReagent: {
          name: 'L-Histidine monohydrochloride monohydrate',
          formula: 'C6H9N3O2·HCl·H2O',
          molarMassGPerMol: 209.63,
          deprotonationIndex: 1,
          monovalentCounterionsPerMol: 1,
          defaultStockConcentrationM: 0.25,
        },
      },
      2: {
        acidReagent: {
          name: 'L-Histidine free base',
          formula: 'C6H9N3O2',
          molarMassGPerMol: 155.15,
          deprotonationIndex: 2,
          monovalentCounterionsPerMol: 0,
          defaultStockConcentrationM: 0.25,
        },
        baseReagent: {
          name: 'Sodium L-histidinate',
          formula: 'C6H8N3NaO2',
          molarMassGPerMol: 177.14,
          deprotonationIndex: 3,
          monovalentCounterionsPerMol: 1,
          defaultStockConcentrationM: 0.25,
        },
      },
    },
    hasPrimaryAmine: true,
    notes: 'Gold-standard therapeutic monoclonal antibody (mAb) formulation buffer around pH 5.5–6.5.',
  },
  {
    id: 'bis-tris',
    name: 'Bis-Tris',
    chemicalName: '2,2-Bis(hydroxymethyl)-2,2′,2″-nitrilotriethanol',
    aliases: ['bistris', 'bis-tris-hcl'],
    category: 'amine-cationic',
    pKa25: [6.48],
    dpKadT: [-0.017],
    speciesCharges: [1, 0],
    speciesLabels: ['BisTrisH+', 'BisTris'],
    primaryStepIndex: 0,
    usefulPhRange: [5.8, 7.2],
    defaultReagents: {
      acidReagent: {
        name: 'Bis-Tris hydrochloride',
        formula: 'C8H19NO5·HCl',
        molarMassGPerMol: 245.7,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'Bis-Tris free base',
        formula: 'C8H19NO5',
        molarMassGPerMol: 209.24,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Tertiary amine buffer ideal for neutral-pH SDS-PAGE gels (preventing acrylamide hydrolysis) and anion-exchange FPLC.',
  },
  {
    id: 'ada',
    name: 'ADA',
    chemicalName: 'N-(2-Acetamido)iminodiacetic acid',
    aliases: ['ada-na'],
    category: 'goods-zwitterionic',
    pKa25: [6.62],
    dpKadT: [-0.011],
    speciesCharges: [-1, -2],
    speciesLabels: ['HADA-', 'ADA(2-)'],
    primaryStepIndex: 0,
    usefulPhRange: [6.0, 7.2],
    defaultReagents: {
      acidReagent: {
        name: 'ADA monosodium salt',
        formula: 'C6H9N2NaO5',
        molarMassGPerMol: 212.14,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'ADA disodium salt',
        formula: 'C6H8N2Na2O5',
        molarMassGPerMol: 234.12,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 2,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Iminodiacetate Good buffer; binds divalent cations (Cu2+, Mg2+, Ca2+) moderately and absorbs below 260 nm.',
  },
  {
    id: 'aces',
    name: 'ACES',
    chemicalName: 'N-(2-Acetamido)-2-aminoethanesulfonic acid',
    aliases: ['aces-na'],
    category: 'goods-zwitterionic',
    pKa25: [6.84],
    dpKadT: [-0.02],
    speciesCharges: [0, -1],
    speciesLabels: ['ACES(+-)', 'ACES-'],
    primaryStepIndex: 0,
    usefulPhRange: [6.1, 7.5],
    defaultReagents: {
      acidReagent: {
        name: 'ACES free acid',
        formula: 'C4H10N2O4S',
        molarMassGPerMol: 182.2,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'ACES sodium salt',
        formula: 'C4H9N2NaO4S',
        molarMassGPerMol: 204.18,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Zwitterionic Good buffer used in Legionella Charcoal-Yeast-Extract media and isoelectric focusing.',
  },
  {
    id: 'bes',
    name: 'BES',
    chemicalName: 'N,N-Bis(2-hydroxyethyl)-2-aminoethanesulfonic acid',
    aliases: ['bes-na'],
    category: 'goods-zwitterionic',
    pKa25: [7.15],
    dpKadT: [-0.016],
    speciesCharges: [0, -1],
    speciesLabels: ['BES(+-)', 'BES-'],
    primaryStepIndex: 0,
    usefulPhRange: [6.4, 7.8],
    defaultReagents: {
      acidReagent: {
        name: 'BES free acid',
        formula: 'C6H15NO5S',
        molarMassGPerMol: 213.25,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'BES sodium salt',
        formula: 'C6H14NNaO5S',
        molarMassGPerMol: 235.23,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'High water solubility and low UV absorbance; classic buffer for calcium-phosphate mammalian cell transfection.',
  },
  {
    id: 'tes',
    name: 'TES',
    chemicalName: '2-[[1,3-Dihydroxy-2-(hydroxymethyl)propan-2-yl]amino]ethanesulfonic acid',
    aliases: ['tes-na'],
    category: 'goods-zwitterionic',
    pKa25: [7.5],
    dpKadT: [-0.02],
    speciesCharges: [0, -1],
    speciesLabels: ['TES(+-)', 'TES-'],
    primaryStepIndex: 0,
    usefulPhRange: [6.8, 8.2],
    defaultReagents: {
      acidReagent: {
        name: 'TES free acid',
        formula: 'C6H15NO6S',
        molarMassGPerMol: 229.25,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'TES sodium salt',
        formula: 'C6H14NNaO6S',
        molarMassGPerMol: 251.23,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Tris-analog aminosulfonate without primary amine reactivity; negligible binding to Mg2+/Ca2+/Mn2+.',
  },
  {
    id: 'tricine',
    name: 'Tricine',
    chemicalName: 'N-[Tris(hydroxymethyl)methyl]glycine',
    aliases: ['tricine-na'],
    category: 'goods-zwitterionic',
    pKa25: [8.15],
    dpKadT: [-0.021],
    speciesCharges: [0, -1],
    speciesLabels: ['Tricine(+-)', 'Tricine-'],
    primaryStepIndex: 0,
    usefulPhRange: [7.4, 8.8],
    defaultReagents: {
      acidReagent: {
        name: 'Tricine free acid',
        formula: 'C6H13NO5',
        molarMassGPerMol: 179.17,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'Tricine sodium salt',
        formula: 'C6H12NNaO5',
        molarMassGPerMol: 201.15,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Preferred trailing-ion buffer in Schägger Tricine-SDS-PAGE for resolving low-MW (<10 kDa) peptides.',
  },
  {
    id: 'bicine',
    name: 'Bicine',
    chemicalName: 'N,N-Bis(2-hydroxyethyl)glycine',
    aliases: ['bicine-na'],
    category: 'goods-zwitterionic',
    pKa25: [8.35],
    dpKadT: [-0.018],
    speciesCharges: [0, -1],
    speciesLabels: ['Bicine(+-)', 'Bicine-'],
    primaryStepIndex: 0,
    usefulPhRange: [7.6, 9.0],
    defaultReagents: {
      acidReagent: {
        name: 'Bicine free acid',
        formula: 'C6H13NO4',
        molarMassGPerMol: 163.17,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 1.0,
      },
      baseReagent: {
        name: 'Bicine sodium salt',
        formula: 'C6H12NNaO4',
        molarMassGPerMol: 185.15,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 1.0,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Zwitterionic glycine derivative for protein crystallization and slightly alkaline enzyme assays; binds Cu2+ weakly.',
  },
  {
    id: 'taps',
    name: 'TAPS',
    chemicalName: '3-[[1,3-Dihydroxy-2-(hydroxymethyl)propan-2-yl]amino]propane-1-sulfonic acid',
    aliases: ['taps-na'],
    category: 'goods-zwitterionic',
    pKa25: [8.44],
    dpKadT: [-0.018],
    speciesCharges: [0, -1],
    speciesLabels: ['TAPS(+-)', 'TAPS-'],
    primaryStepIndex: 0,
    usefulPhRange: [7.7, 9.1],
    defaultReagents: {
      acidReagent: {
        name: 'TAPS free acid',
        formula: 'C7H17NO6S',
        molarMassGPerMol: 243.28,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'TAPS sodium salt',
        formula: 'C7H16NNaO6S',
        molarMassGPerMol: 265.26,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Alkaline Good buffer suitable for capillary electrophoresis, DNA sequencing, and planar chromatography.',
  },
  {
    id: 'ches',
    name: 'CHES',
    chemicalName: '2-(Cyclohexylamino)ethanesulfonic acid',
    aliases: ['ches-na'],
    category: 'goods-zwitterionic',
    pKa25: [9.3],
    dpKadT: [-0.029],
    speciesCharges: [0, -1],
    speciesLabels: ['CHES(+-)', 'CHES-'],
    primaryStepIndex: 0,
    usefulPhRange: [8.6, 10.0],
    defaultReagents: {
      acidReagent: {
        name: 'CHES free acid',
        formula: 'C8H17NO3S',
        molarMassGPerMol: 207.29,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'CHES sodium salt',
        formula: 'C8H16NNaO3S',
        molarMassGPerMol: 229.27,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'High-pH Good buffer (pH 8.6–10.0) for alkaline phosphatase kinetics and protein crystallization.',
  },
  {
    id: 'caps',
    name: 'CAPS',
    chemicalName: '3-(Cyclohexylamino)-1-propanesulfonic acid',
    aliases: ['caps-na'],
    category: 'goods-zwitterionic',
    pKa25: [10.4],
    dpKadT: [-0.032],
    speciesCharges: [0, -1],
    speciesLabels: ['CAPS(+-)', 'CAPS-'],
    primaryStepIndex: 0,
    usefulPhRange: [9.7, 11.1],
    defaultReagents: {
      acidReagent: {
        name: 'CAPS free acid',
        formula: 'C9H19NO3S',
        molarMassGPerMol: 221.32,
        deprotonationIndex: 0,
        monovalentCounterionsPerMol: 0,
        defaultStockConcentrationM: 0.5,
      },
      baseReagent: {
        name: 'CAPS sodium salt',
        formula: 'C9H18NNaO3S',
        molarMassGPerMol: 243.3,
        deprotonationIndex: 1,
        monovalentCounterionsPerMol: 1,
        defaultStockConcentrationM: 0.5,
      },
    },
    hasPrimaryAmine: false,
    notes: 'Strongly alkaline Good buffer (pH 9.7–11.1) for high-pI protein electroblotting to PVDF for Edman sequencing.',
  },
];

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_\s/]+/g, '-')
    .replace(/[^a-z0-9+-]/g, '');
}

/**
 * Look up a buffer entry in `BUFFER_CATALOG` by canonical `id`, `name`, or any alias.
 */
export function getBufferById(idOrName: string): BufferCatalogEntry | undefined {
  const key = normalizeKey(idOrName);
  if (!key) return undefined;
  return BUFFER_CATALOG.find((entry) => {
    if (normalizeKey(entry.id) === key || normalizeKey(entry.name) === key) {
      return true;
    }
    return entry.aliases.some((alias) => normalizeKey(alias) === key);
  });
}

/**
 * Return the full curated 25-buffer catalog.
 */
export function listBuffers(): readonly BufferCatalogEntry[] {
  return BUFFER_CATALOG;
}

/**
 * Compute liquid water dielectric constant (Malmberg & Maryott NBS 1956), density (Kell 1975),
 * Debye-Huckel constants `A(T)` and `B(T)` on the molarity scale, and `pKw(T)` (Harned & Robinson).
 */
export function computeWaterDebyeHuckelParams(temperatureC = 25): WaterDebyeHuckelParams {
  if (!Number.isFinite(temperatureC) || temperatureC < -10 || temperatureC > 110) {
    throw new RangeError(`temperatureC must be finite within [-10, 110] °C (received ${temperatureC}).`);
  }
  const t = temperatureC;
  const temperatureK = t + 273.15;

  // Malmberg & Maryott (1956) NBS relative static permittivity of liquid water (0..100 °C)
  const dielectricConstant =
    87.74 - 0.40008 * t + 9.398e-4 * t * t - 1.41e-6 * t * t * t;

  // Kell (1975) liquid water density rational approximation in g/cm^3
  const waterDensityGPerCm3 =
    (0.99983952 +
      1.6945176e-2 * t -
      7.9870401e-6 * t * t -
      4.6170461e-8 * t * t * t +
      1.0556302e-10 * t * t * t * t -
      2.8054253e-13 * t * t * t * t * t) /
    (1 + 1.687985e-2 * t);

  const epsT = dielectricConstant * temperatureK;
  const sqrtRho = Math.sqrt(waterDensityGPerCm3);

  // Exact theoretical Debye-Huckel limiting constants (base-10 log, molarity scale)
  const debyeHuckelA = (1.82483e6 / Math.pow(epsT, 1.5)) * sqrtRho;
  const debyeHuckelB = (50.2916 / Math.sqrt(epsT)) * sqrtRho;

  // Harned & Robinson (1940) water autoionization pKw°(T)
  const pKw = 4471.33 / temperatureK - 6.0846 + 0.017053 * temperatureK;

  return {
    temperatureC,
    temperatureK,
    dielectricConstant,
    waterDensityGPerCm3,
    debyeHuckelA,
    debyeHuckelB,
    pKw,
  };
}

/**
 * Evaluate the ionic-strength factor `f(I)` entering `log10(gamma_z) = -A(T) * z^2 * f(I)`.
 */
export function computeIonicStrengthActivityFactor(
  ionicStrengthM: number,
  model: IonicStrengthModel = 'davies',
  debyeHuckelB = 0.32865,
  options: ActivityModelOptions = {},
): number {
  if (!Number.isFinite(ionicStrengthM) || ionicStrengthM < 0) {
    throw new RangeError(`ionicStrengthM must be a non-negative finite number (received ${ionicStrengthM}).`);
  }
  if (model === 'none' || ionicStrengthM === 0) {
    return 0;
  }
  const sqrtI = Math.sqrt(ionicStrengthM);
  switch (model) {
    case 'debye-huckel-limiting':
      return sqrtI;
    case 'debye-huckel': {
      const a0 = options.ionSizeAngstrom ?? 4.56;
      if (!Number.isFinite(a0) || a0 <= 0) {
        throw new RangeError(`ionSizeAngstrom must be positive (received ${a0}).`);
      }
      return sqrtI / (1 + debyeHuckelB * a0 * sqrtI);
    }
    case 'davies': {
      const c = options.daviesC ?? 0.3;
      if (!Number.isFinite(c)) {
        throw new RangeError(`daviesC must be finite (received ${c}).`);
      }
      return sqrtI / (1 + sqrtI) - c * ionicStrengthM;
    }
  }
}

function resolveDefaultCharges(nSteps: number, provided?: readonly number[]): readonly number[] {
  if (provided) {
    if (provided.length !== nSteps + 1) {
      throw new RangeError(
        `speciesCharges length (${provided.length}) must equal pKa count + 1 (${nSteps + 1}).`,
      );
    }
    for (let i = 0; i < nSteps; i++) {
      if (provided[i + 1] !== provided[i] - 1) {
        throw new RangeError(
          `speciesCharges must decrease by 1 per deprotonation step: step ${i} has ${provided[i]} -> ${provided[i + 1]}.`,
        );
      }
    }
    return provided;
  }
  const charges: number[] = [];
  for (let i = 0; i <= nSteps; i++) {
    charges.push(-i);
  }
  return charges;
}

/**
 * Correct thermodynamic `pKa(25 °C)` values for temperature `T` (via `dpKa/dT`) and solution
 * ionic strength `I` (via Davies, Extended Debye-Huckel, or Limiting Debye-Huckel models).
 *
 * Returns both:
 * - `pKaApparent` (`pKa'`): mixed practical constant for pH-meter `pH = -log10(a_H+)` + molar `[base]/[acid]`
 * - `pKaConcentration` (`pKa^c`): purely molar constant for `-log10([H+])` + molar `[base]/[acid]`
 */
export function correctPkaForTemperatureAndIonicStrength(
  input: PkaCorrectionInput,
): PkaCorrectionResult {
  const { pKa25 } = input;
  if (pKa25.length === 0) {
    throw new RangeError('pKa25 must contain at least one dissociation step.');
  }
  const n = pKa25.length;
  const dpKadT = input.dpKadT ?? new Array<number>(n).fill(0);
  if (dpKadT.length !== n) {
    throw new RangeError(`dpKadT length (${dpKadT.length}) must match pKa25 length (${n}).`);
  }
  const charges = resolveDefaultCharges(n, input.speciesCharges);
  const temperatureC = input.temperatureC ?? 25;
  const ionicStrengthM = input.ionicStrengthM ?? 0;
  const model = input.model ?? 'davies';

  const waterParams = computeWaterDebyeHuckelParams(temperatureC);
  const f = computeIonicStrengthActivityFactor(
    ionicStrengthM,
    model,
    waterParams.debyeHuckelB,
    input.modelOptions,
  );
  const A = waterParams.debyeHuckelA;
  const log10GammaProton = -A * f;
  const deltaT = temperatureC - 25;

  const pKaAtTemp: number[] = [];
  const pKaApparent: number[] = [];
  const pKaConcentration: number[] = [];
  const steps: PkaCorrectionStepDetail[] = [];

  for (let k = 0; k < n; k++) {
    const zAcid = charges[k];
    const zBase = charges[k + 1];
    const deltaPkaTemp = dpKadT[k] * deltaT;
    const pKaT = pKa25[k] + deltaPkaTemp;

    const log10GammaAcid = -A * zAcid * zAcid * f;
    const log10GammaBase = -A * zBase * zBase * f;

    // pKa' = pKa(T) + log10(gamma_base / gamma_acid) = pKa(T) + (2*z_acid - 1)*A*f
    const deltaPkaIonicStrength = log10GammaBase - log10GammaAcid;
    const pKaPrime = pKaT + deltaPkaIonicStrength;
    const pKaConc = pKaPrime + log10GammaProton;

    pKaAtTemp.push(pKaT);
    pKaApparent.push(pKaPrime);
    pKaConcentration.push(pKaConc);
    steps.push({
      stepIndex: k,
      acidCharge: zAcid,
      baseCharge: zBase,
      pKa25: pKa25[k],
      pKaAtTemp: pKaT,
      pKaApparent: pKaPrime,
      pKaConcentration: pKaConc,
      log10GammaAcid,
      log10GammaBase,
      deltaPkaTemp,
      deltaPkaIonicStrength,
    });
  }

  return {
    temperatureC,
    ionicStrengthM,
    model,
    activityFactorF: f,
    waterParams,
    log10GammaProton,
    pKaAtTemp,
    pKaApparent,
    pKaConcentration,
    steps,
  };
}

function defaultSpeciesLabels(nSteps: number): string[] {
  const labels: string[] = [];
  for (let i = 0; i <= nSteps; i++) {
    const protons = nSteps - i;
    const charge = -i;
    const hPart = protons === 0 ? '' : protons === 1 ? 'H' : `H${protons}`;
    const cPart =
      charge === 0 ? '' : charge === -1 ? '-' : `(${Math.abs(charge)}-)`;
    labels.push(`${hPart}A${cPart}`);
  }
  return labels;
}

/**
 * Compute exact polyprotic fractional distribution `alpha_0..alpha_n(pH)` via
 * overflow-immune log10-sum-exp normalization, along with mean deprotonation,
 * mean net charge, and exact coupled Van Slyke buffer capacity `beta(pH)`.
 */
export function computePolyproticSpeciation(
  pKas: readonly number[],
  pH: number,
  options: SpeciationOptions = {},
): PolyproticSpeciationResult {
  if (pKas.length === 0) {
    throw new RangeError('pKas must contain at least one dissociation constant.');
  }
  if (!Number.isFinite(pH)) {
    throw new RangeError(`pH must be a finite number (received ${pH}).`);
  }
  const n = pKas.length;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(pKas[i])) {
      throw new RangeError(`pKas[${i}] must be finite (received ${pKas[i]}).`);
    }
  }

  const totalConcentrationM = options.totalConcentrationM ?? 0.1;
  if (!Number.isFinite(totalConcentrationM) || totalConcentrationM < 0) {
    throw new RangeError(
      `totalConcentrationM must be a non-negative finite number (received ${totalConcentrationM}).`,
    );
  }
  const pKw = options.pKw ?? 13.997;
  const speciesCharges = resolveDefaultCharges(n, options.speciesCharges);
  const speciesLabels = options.speciesLabels ?? defaultSpeciesLabels(n);
  if (speciesLabels.length !== n + 1) {
    throw new RangeError(
      `speciesLabels length (${speciesLabels.length}) must equal pKas.length + 1 (${n + 1}).`,
    );
  }

  // log10(alpha_i / alpha_0) = i * pH - sum_{j=1}^i pKa_j
  const logTerms = new Array<number>(n + 1);
  logTerms[0] = 0;
  let cumulativePka = 0;
  let maxLog = 0;
  for (let i = 1; i <= n; i++) {
    cumulativePka += pKas[i - 1];
    const val = i * pH - cumulativePka;
    logTerms[i] = val;
    if (val > maxLog) {
      maxLog = val;
    }
  }

  const weights = new Array<number>(n + 1);
  let weightSum = 0;
  for (let i = 0; i <= n; i++) {
    const w = Math.pow(10, logTerms[i] - maxLog);
    weights[i] = w;
    weightSum += w;
  }

  const alphas = new Array<number>(n + 1);
  const concentrationsM = new Array<number>(n + 1);
  let dominantSpeciesIndex = 0;
  let maxAlpha = -1;
  let meanI = 0;
  let meanI2 = 0;
  let averageCharge = 0;

  for (let i = 0; i <= n; i++) {
    const alpha = weights[i] / weightSum;
    alphas[i] = alpha;
    concentrationsM[i] = totalConcentrationM * alpha;
    if (alpha > maxAlpha) {
      maxAlpha = alpha;
      dominantSpeciesIndex = i;
    }
    meanI += i * alpha;
    meanI2 += i * i * alpha;
    averageCharge += speciesCharges[i] * alpha;
  }

  // Exact statistical-mechanics variance identity for coupled polyprotic Van Slyke buffer index:
  // beta_buffer = ln(10) * C_tot * Var_alpha(i)
  const varianceI = Math.max(0, meanI2 - meanI * meanI);
  const bufferCapacityM = LN10 * totalConcentrationM * varianceI;

  const hPlus = Math.pow(10, -pH);
  const ohMinus = Math.pow(10, pH - pKw);
  const waterCapacityM = LN10 * (hPlus + ohMinus);
  const totalBufferCapacityM = bufferCapacityM + waterCapacityM;

  return {
    pH,
    alphas,
    concentrationsM,
    speciesLabels,
    speciesCharges,
    dominantSpeciesIndex,
    dominantSpeciesLabel: speciesLabels[dominantSpeciesIndex],
    averageDeprotonation: meanI,
    averageProtonsBound: n - meanI,
    averageCharge,
    bufferCapacityM,
    totalBufferCapacityM,
  };
}

/**
 * Evaluate polyprotic speciation `alpha_0..alpha_n(pH)` across an evenly spaced pH grid.
 */
export function computeSpeciationCurve(
  pKas: readonly number[],
  options: SpeciationCurveOptions = {},
): readonly PolyproticSpeciationResult[] {
  const minPh = options.minPh ?? 0;
  const maxPh = options.maxPh ?? 14;
  const stepPh = options.stepPh ?? 0.25;
  if (!Number.isFinite(minPh) || !Number.isFinite(maxPh) || maxPh < minPh) {
    throw new RangeError(`Invalid pH range [${minPh}, ${maxPh}].`);
  }
  if (!Number.isFinite(stepPh) || stepPh <= 0) {
    throw new RangeError(`stepPh must be positive (received ${stepPh}).`);
  }
  const steps = Math.round((maxPh - minPh) / stepPh);
  const results: PolyproticSpeciationResult[] = [];
  for (let k = 0; k <= steps; k++) {
    const pH = Math.min(maxPh, Number((minPh + k * stepPh).toFixed(10)));
    results.push(computePolyproticSpeciation(pKas, pH, options));
  }
  if (results[results.length - 1].pH < maxPh - 1e-9) {
    results.push(computePolyproticSpeciation(pKas, maxPh, options));
  }
  return results;
}

/**
 * Solve the exact multi-protic isoelectric point `pI` where mean species charge
 * `z_bar(pI) = sum_{i=0}^n z_i * alpha_i(pI) = 0`. Returns `null` if the species
 * charges do not straddle zero (e.g. purely anionic acids like H3PO4 `[0, -1, -2, -3]`).
 */
export function solveIsoelectricPh(
  pKas: readonly number[],
  speciesCharges: readonly number[],
): number | null {
  const charges = resolveDefaultCharges(pKas.length, speciesCharges);
  if (charges[0] <= 0 || charges[charges.length - 1] >= 0) {
    return null;
  }
  let lo = -4;
  let hi = 18;
  for (let iter = 0; iter < 64; iter++) {
    const mid = 0.5 * (lo + hi);
    const zBar = computePolyproticSpeciation(pKas, mid, { speciesCharges: charges }).averageCharge;
    if (zBar > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

function selectReagentPairForNu(
  buffer: BufferCatalogEntry,
  nuBar: number,
  closestStepIndex: number,
): BufferReagentPair {
  const def = buffer.defaultReagents;
  const sAcidDef = def.acidReagent.deprotonationIndex;
  const sBaseDef = def.baseReagent.deprotonationIndex;
  if (nuBar >= sAcidDef - 1e-6 && nuBar <= sBaseDef + 1e-6) {
    return def;
  }
  if (buffer.stepReagents) {
    if (buffer.stepReagents[closestStepIndex]) {
      const candidate = buffer.stepReagents[closestStepIndex];
      if (
        nuBar >= candidate.acidReagent.deprotonationIndex - 1e-6 &&
        nuBar <= candidate.baseReagent.deprotonationIndex + 1e-6
      ) {
        return candidate;
      }
    }
    for (const pair of Object.values(buffer.stepReagents)) {
      if (
        nuBar >= pair.acidReagent.deprotonationIndex &&
        nuBar <= pair.baseReagent.deprotonationIndex
      ) {
        return pair;
      }
    }
    if (buffer.stepReagents[closestStepIndex]) {
      return buffer.stepReagents[closestStepIndex];
    }
  }
  return def;
}

/**
 * Prepare a complete laboratory buffer recipe (`g` dry solids, `mL` stock solutions,
 * and `mL` strong-titrant alternative) at target pH, molarity, volume, and temperature,
 * solving self-consistent Davies / Debye-Huckel ionic-strength `pKa'` corrections and
 * exact polyprotic `alpha_0..alpha_n(pH)` speciation.
 */
export function prepareBufferRecipe(request: BufferRecipeRequest): BufferBenchRecipe {
  const buffer = getBufferById(request.bufferId);
  if (!buffer) {
    throw new Error(
      `Unknown buffer "${request.bufferId}". Available buffers: ${BUFFER_CATALOG.map((b) => b.name).join(', ')}.`,
    );
  }
  const { targetPh, totalConcentrationM, finalVolumeMl } = request;
  if (!Number.isFinite(targetPh) || targetPh < -2 || targetPh > 16) {
    throw new RangeError(`targetPh must be within [-2, 16] (received ${targetPh}).`);
  }
  if (!Number.isFinite(totalConcentrationM) || totalConcentrationM <= 0) {
    throw new RangeError(
      `totalConcentrationM must be positive (received ${totalConcentrationM}).`,
    );
  }
  if (!Number.isFinite(finalVolumeMl) || finalVolumeMl <= 0) {
    throw new RangeError(`finalVolumeMl must be positive (received ${finalVolumeMl}).`);
  }

  const temperatureC = request.temperatureC ?? 25;
  const model = request.ionicStrengthModel ?? 'davies';
  const includePbsSalts = Boolean(request.includePbsSalts && buffer.id === 'phosphate-pbs');
  const pbsIonicStrengthM = includePbsSalts
    ? PBS_NACL_CONCENTRATION_M + PBS_KCL_CONCENTRATION_M
    : 0;
  const userBackgroundI = request.backgroundIonicStrengthM ?? 0;
  if (!Number.isFinite(userBackgroundI) || userBackgroundI < 0) {
    throw new RangeError(
      `backgroundIonicStrengthM must be non-negative (received ${userBackgroundI}).`,
    );
  }
  const baseBackgroundI = userBackgroundI + pbsIonicStrengthM;

  const targetTotalI = request.neutralSaltToTargetIonicStrengthM;
  if (targetTotalI !== undefined && (!Number.isFinite(targetTotalI) || targetTotalI < 0)) {
    throw new RangeError(
      `neutralSaltToTargetIonicStrengthM must be non-negative (received ${targetTotalI}).`,
    );
  }

  let currentI =
    request.fixedIonicStrengthM !== undefined
      ? request.fixedIonicStrengthM
      : Math.max(baseBackgroundI + totalConcentrationM, targetTotalI ?? 0);

  if (!Number.isFinite(currentI) || currentI < 0) {
    throw new RangeError(`Ionic strength must be non-negative (received ${currentI}).`);
  }

  let pkaCorrection!: PkaCorrectionResult;
  let speciation!: PolyproticSpeciationResult;
  let selectedPair: BufferReagentPair = buffer.defaultReagents;
  let fBase = 0.5;
  let fBaseUnclamped = 0.5;
  let intrinsicBufferI = 0;
  let extraNaclConcentrationM = 0;
  let activeStepIndex = buffer.primaryStepIndex;

  const maxIter = request.fixedIonicStrengthM !== undefined || model === 'none' ? 1 : 40;
  for (let iter = 0; iter < maxIter; iter++) {
    pkaCorrection = correctPkaForTemperatureAndIonicStrength({
      pKa25: buffer.pKa25,
      dpKadT: buffer.dpKadT,
      speciesCharges: buffer.speciesCharges,
      temperatureC,
      ionicStrengthM: currentI,
      model,
      modelOptions: request.activityModelOptions,
    });

    speciation = computePolyproticSpeciation(pkaCorrection.pKaApparent, targetPh, {
      speciesCharges: buffer.speciesCharges,
      speciesLabels: buffer.speciesLabels,
      totalConcentrationM,
      pKw: pkaCorrection.waterParams.pKw,
    });

    // Identify closest apparent pKa step
    let bestDist = Infinity;
    for (let k = 0; k < pkaCorrection.pKaApparent.length; k++) {
      const dist = Math.abs(targetPh - pkaCorrection.pKaApparent[k]);
      if (dist < bestDist) {
        bestDist = dist;
        activeStepIndex = k;
      }
    }

    const nuBar = speciation.averageDeprotonation;
    selectedPair = selectReagentPairForNu(buffer, nuBar, activeStepIndex);
    const sAcid = selectedPair.acidReagent.deprotonationIndex;
    const sBase = selectedPair.baseReagent.deprotonationIndex;
    const deltaS = sBase - sAcid;
    fBaseUnclamped = (nuBar - sAcid) / deltaS;
    fBase = Math.min(1, Math.max(0, fBaseUnclamped));
    const fAcid = 1 - fBase;

    const cAcid = totalConcentrationM * fAcid;
    const cBase = totalConcentrationM * fBase;
    const cCounterions =
      selectedPair.acidReagent.monovalentCounterionsPerMol * cAcid +
      selectedPair.baseReagent.monovalentCounterionsPerMol * cBase;

    let bufferIonSqSum = 0;
    for (let i = 0; i < speciation.alphas.length; i++) {
      const z = buffer.speciesCharges[i];
      bufferIonSqSum += totalConcentrationM * speciation.alphas[i] * z * z;
    }
    intrinsicBufferI = 0.5 * (bufferIonSqSum + cCounterions);

    const unadjustedTotalI = baseBackgroundI + intrinsicBufferI;
    extraNaclConcentrationM =
      targetTotalI !== undefined && targetTotalI > unadjustedTotalI
        ? targetTotalI - unadjustedTotalI
        : 0;

    if (request.fixedIonicStrengthM !== undefined) {
      break;
    }

    const nextI = unadjustedTotalI + extraNaclConcentrationM;
    if (Math.abs(nextI - currentI) < 1e-11) {
      currentI = nextI;
      break;
    }
    currentI = 0.7 * nextI + 0.3 * currentI;
  }

  // Final consistent evaluation at converged currentI
  pkaCorrection = correctPkaForTemperatureAndIonicStrength({
    pKa25: buffer.pKa25,
    dpKadT: buffer.dpKadT,
    speciesCharges: buffer.speciesCharges,
    temperatureC,
    ionicStrengthM: currentI,
    model,
    modelOptions: request.activityModelOptions,
  });
  speciation = computePolyproticSpeciation(pkaCorrection.pKaApparent, targetPh, {
    speciesCharges: buffer.speciesCharges,
    speciesLabels: buffer.speciesLabels,
    totalConcentrationM,
    pKw: pkaCorrection.waterParams.pKw,
  });

  const fAcid = 1 - fBase;
  const volumeL = finalVolumeMl / 1000;
  const acidConcentrationM = totalConcentrationM * fAcid;
  const baseConcentrationM = totalConcentrationM * fBase;
  const acidMoles = acidConcentrationM * volumeL;
  const baseMoles = baseConcentrationM * volumeL;

  const { acidReagent, baseReagent } = selectedPair;
  const acidMassGrams = acidMoles * acidReagent.molarMassGPerMol;
  const baseMassGrams = baseMoles * baseReagent.molarMassGPerMol;
  const acidNeatLiquidVolumeMl =
    acidReagent.neatLiquidDensityGPerMl !== undefined
      ? acidMassGrams / acidReagent.neatLiquidDensityGPerMl
      : null;

  const totalNaclM =
    (includePbsSalts ? PBS_NACL_CONCENTRATION_M : 0) + extraNaclConcentrationM;
  const totalKclM = includePbsSalts ? PBS_KCL_CONCENTRATION_M : 0;
  const naclMassGrams = totalNaclM * volumeL * NACL_MOLAR_MASS;
  const kclMassGrams = totalKclM * volumeL * KCL_MOLAR_MASS;
  const initialDissolveWaterMl = 0.8 * finalVolumeMl;

  const drySolidRecipe: DrySolidBenchRecipe = {
    acidReagentName: acidReagent.name,
    acidFormula: acidReagent.formula,
    acidMolarMassGPerMol: acidReagent.molarMassGPerMol,
    acidConcentrationM,
    acidMoles,
    acidMassGrams,
    acidNeatLiquidVolumeMl,
    baseReagentName: baseReagent.name,
    baseFormula: baseReagent.formula,
    baseMolarMassGPerMol: baseReagent.molarMassGPerMol,
    baseConcentrationM,
    baseMoles,
    baseMassGrams,
    naclMassGrams,
    kclMassGrams,
    initialDissolveWaterMl,
    finalVolumeMl,
  };

  // Stock solution recipe (mL + mL + diluent water mL)
  const acidStockM = request.acidStockConcentrationM ?? acidReagent.defaultStockConcentrationM;
  const baseStockM = request.baseStockConcentrationM ?? baseReagent.defaultStockConcentrationM;
  if (!Number.isFinite(acidStockM) || acidStockM <= 0) {
    throw new RangeError(`acidStockConcentrationM must be positive (received ${acidStockM}).`);
  }
  if (!Number.isFinite(baseStockM) || baseStockM <= 0) {
    throw new RangeError(`baseStockConcentrationM must be positive (received ${baseStockM}).`);
  }
  const acidStockVolumeMl = (acidConcentrationM * finalVolumeMl) / acidStockM;
  const baseStockVolumeMl = (baseConcentrationM * finalVolumeMl) / baseStockM;
  const combinedStockMl = acidStockVolumeMl + baseStockVolumeMl;
  const feasibleWithinFinalVolume = combinedStockMl <= finalVolumeMl + 1e-9;
  const diluentWaterVolumeMl = Math.max(0, finalVolumeMl - combinedStockMl);

  const stockSolutionRecipe: StockSolutionBenchRecipe = {
    acidReagentName: acidReagent.name,
    acidStockConcentrationM: acidStockM,
    acidStockVolumeMl,
    baseReagentName: baseReagent.name,
    baseStockConcentrationM: baseStockM,
    baseStockVolumeMl,
    naclMassGrams,
    kclMassGrams,
    diluentWaterVolumeMl,
    finalVolumeMl,
    feasibleWithinFinalVolume,
  };

  // Single-component + strong titrant recipe
  const titrantM = request.strongTitrantConcentrationM ?? 1.0;
  if (!Number.isFinite(titrantM) || titrantM <= 0) {
    throw new RangeError(`strongTitrantConcentrationM must be positive (received ${titrantM}).`);
  }
  const deltaProtons = baseReagent.deprotonationIndex - acidReagent.deprotonationIndex;
  const totalMoles = totalConcentrationM * volumeL;
  const startingAcidMassGrams = totalMoles * acidReagent.molarMassGPerMol;
  const naohMoles = baseMoles * deltaProtons;
  const naohVolumeMl = (naohMoles / titrantM) * 1000;

  const startingBaseMassGrams = totalMoles * baseReagent.molarMassGPerMol;
  const hclMoles = acidMoles * deltaProtons;
  const hclVolumeMl = (hclMoles / titrantM) * 1000;

  const titrationRecipe: TitrationBenchRecipe = {
    startingAcidReagentName: acidReagent.name,
    startingAcidMassGrams,
    naohConcentrationM: titrantM,
    naohVolumeMl,
    startingBaseReagentName: baseReagent.name,
    startingBaseMassGrams,
    hclConcentrationM: titrantM,
    hclVolumeMl,
  };

  const activePkaApparent = pkaCorrection.pKaApparent[activeStepIndex];
  const minDeltaPh = Math.min(
    ...pkaCorrection.pKaApparent.map((pka) => Math.abs(targetPh - pka)),
  );
  const withinEffectiveBufferingRange = minDeltaPh <= 1.0;

  const warnings: string[] = [];
  if (!withinEffectiveBufferingRange) {
    warnings.push(
      `Target pH ${targetPh.toFixed(2)} is ${minDeltaPh.toFixed(2)} units from the nearest apparent pKa' (${activePkaApparent.toFixed(2)}); buffering capacity will be weak.`,
    );
  }
  if (fBaseUnclamped < -1e-4 || fBaseUnclamped > 1 + 1e-4) {
    warnings.push(
      `Target pH ${targetPh.toFixed(2)} lies outside the stoichiometric span of ${acidReagent.formula} / ${baseReagent.formula}; strong acid/base adjustment is required.`,
    );
  }
  if (model === 'davies' && currentI > 0.5) {
    warnings.push(
      `Ionic strength I = ${currentI.toFixed(3)} M exceeds the standard Davies equation accuracy range (I <= 0.5 M).`,
    );
  }
  if (!feasibleWithinFinalVolume) {
    warnings.push(
      `Combined stock solution volume (${combinedStockMl.toFixed(2)} mL) exceeds final volume (${finalVolumeMl.toFixed(2)} mL); use higher-molarity stocks or dry solids.`,
    );
  }
  if (targetTotalI !== undefined && targetTotalI < baseBackgroundI + intrinsicBufferI - 1e-9) {
    warnings.push(
      `Requested neutralSaltToTargetIonicStrengthM (${targetTotalI.toFixed(3)} M) is lower than intrinsic buffer + background ionic strength (${(baseBackgroundI + intrinsicBufferI).toFixed(3)} M).`,
    );
  }

  const acidDispenseDesc =
    acidNeatLiquidVolumeMl !== null
      ? `${acidMassGrams.toFixed(4)} g (${acidNeatLiquidVolumeMl.toFixed(3)} mL neat liquid) of ${acidReagent.name} (${acidReagent.formula})`
      : `${acidMassGrams.toFixed(4)} g of ${acidReagent.name} (${acidReagent.formula})`;
  const saltAdditionDesc =
    naclMassGrams > 0 || kclMassGrams > 0
      ? ` Add ${naclMassGrams.toFixed(4)} g NaCl${kclMassGrams > 0 ? ` and ${kclMassGrams.toFixed(4)} g KCl` : ''}.`
      : '';

  const instructions: string[] = [
    `Add ${initialDissolveWaterMl.toFixed(1)} mL of ultrapure deionized water to a beaker or volumetric vessel.`,
    `Weigh and dissolve ${acidDispenseDesc} and ${baseMassGrams.toFixed(4)} g of ${baseReagent.name} (${baseReagent.formula}).${saltAdditionDesc}`,
    `Equilibrate to ${temperatureC.toFixed(1)} °C and verify pH ${targetPh.toFixed(2)} (apparent pKa' = ${activePkaApparent.toFixed(3)} at I = ${currentI.toFixed(4)} M).`,
    `Transfer quantitatively and bring to a final volume of ${finalVolumeMl.toFixed(1)} mL with ultrapure water (stock-mix alternative: ${acidStockVolumeMl.toFixed(2)} mL of ${acidStockM} M acid + ${baseStockVolumeMl.toFixed(2)} mL of ${baseStockM} M base + ${diluentWaterVolumeMl.toFixed(2)} mL water).`,
  ];

  const baseToAcidRatio = fAcid === 0 ? Number.POSITIVE_INFINITY : fBase / fAcid;

  return {
    buffer,
    targetPh,
    temperatureC,
    totalConcentrationM,
    finalVolumeMl,
    ionicStrengthModel: model,
    ionicStrengthM: currentI,
    intrinsicBufferIonicStrengthM: intrinsicBufferI,
    pKa25: buffer.pKa25,
    pKaAtTemp: pkaCorrection.pKaAtTemp,
    pKaApparent: pkaCorrection.pKaApparent,
    pKaConcentration: pkaCorrection.pKaConcentration,
    activeStepIndex,
    activePkaApparent,
    baseToAcidRatio,
    acidMoleFraction: fAcid,
    baseMoleFraction: fBase,
    bufferCapacityVanSlykeM: speciation.bufferCapacityM,
    withinEffectiveBufferingRange,
    pkaCorrection,
    speciation,
    drySolidRecipe,
    stockSolutionRecipe,
    titrationRecipe,
    warnings,
    instructions,
  };
}

/**
 * Rank curated buffers from `BUFFER_CATALOG` suitable for a target pH, temperature, and ionic strength
 * by highest coupled Van Slyke buffer capacity `beta(pH)`.
 */
export function recommendBuffersForPh(
  targetPh: number,
  options: BufferRecommendationOptions = {},
): readonly BufferRecommendation[] {
  if (!Number.isFinite(targetPh)) {
    throw new RangeError(`targetPh must be finite (received ${targetPh}).`);
  }
  const temperatureC = options.temperatureC ?? 25;
  const ionicStrengthM = options.ionicStrengthM ?? 0.1;
  const totalConcentrationM = options.totalConcentrationM ?? 0.05;
  const model = options.ionicStrengthModel ?? 'davies';
  const maxDeltaPh = options.maxDeltaPhFromPka ?? 1.0;

  const matches: BufferRecommendation[] = [];

  for (const buffer of BUFFER_CATALOG) {
    if (options.excludePrimaryAmines && buffer.hasPrimaryAmine) {
      continue;
    }
    const corr = correctPkaForTemperatureAndIonicStrength({
      pKa25: buffer.pKa25,
      dpKadT: buffer.dpKadT,
      speciesCharges: buffer.speciesCharges,
      temperatureC,
      ionicStrengthM,
      model,
    });

    let activeStepIndex = 0;
    let absDeltaPh = Infinity;
    for (let k = 0; k < corr.pKaApparent.length; k++) {
      const d = Math.abs(targetPh - corr.pKaApparent[k]);
      if (d < absDeltaPh) {
        absDeltaPh = d;
        activeStepIndex = k;
      }
    }

    if (absDeltaPh <= maxDeltaPh) {
      const spec = computePolyproticSpeciation(corr.pKaApparent, targetPh, {
        speciesCharges: buffer.speciesCharges,
        speciesLabels: buffer.speciesLabels,
        totalConcentrationM,
        pKw: corr.waterParams.pKw,
      });
      matches.push({
        buffer,
        activeStepIndex,
        activePkaApparent: corr.pKaApparent[activeStepIndex],
        absDeltaPh,
        bufferCapacityVanSlykeM: spec.bufferCapacityM,
      });
    }
  }

  matches.sort((a, b) => {
    if (Math.abs(b.bufferCapacityVanSlykeM - a.bufferCapacityVanSlykeM) > 1e-9) {
      return b.bufferCapacityVanSlykeM - a.bufferCapacityVanSlykeM;
    }
    return a.absDeltaPh - b.absDeltaPh;
  });

  return matches;
}
