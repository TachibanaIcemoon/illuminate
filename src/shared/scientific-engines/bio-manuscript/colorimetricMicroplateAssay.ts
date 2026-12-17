/**
 * 96-Well Colorimetric & Fluorometric Microplate Assay Quantifier
 *
 * Deterministic bioanalytical microplate engine supporting:
 * - Assay presets: `Bradford` (595 nm), `BCA` (562 nm), `DNS` (540 nm),
 *   `DPPH` (517 nm), `ABTS` (734 nm), `Fluorometric` (RFU), and `Custom`.
 * - 96-well plate coordinate parsing (`A1`..`H12`) and 8x12 plate-reader matrix/CSV parsing.
 * - Replicate blank well subtraction with variance propagation.
 * - Standard-curve regression models:
 *   1. Ordinary Least-Squares Linear (`y = b0 + b1 * x` or origin-constrained `y = b1 * x`)
 *   2. Scaled-Vandermonde Quadratic (`y = c0 + c1 * x + c2 * x^2`) with cancellation-free Citardauq inversion
 *   3. Multi-start Damped Gauss-Newton / Levenberg-Marquardt 4-Parameter Logistic (`4PL`, Rodbard sigmoidal model)
 * - Automated analytical QC auditing:
 *   - Replicate precision outlier detection (`CV% > 15%` default threshold) with discordant outlier well pinpointing
 *   - Photometric Beer-Lambert saturation flagging (`OD > 2.5` default threshold) with actionable dilution recommendations
 * - Back-calculation of in-well and dilution-corrected sample concentrations + ICH Q2(R2) LOD/LOQ.
 * - `% radical inhibition` quantification and `IC50` estimation for `DPPH` / `ABTS` antioxidant assays.
 */

export const PLATE_96_ROWS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;
export const PLATE_96_COLS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;
export const PLATE_96_WELL_COUNT = 96;

/** Default maximum acceptable replicate coefficient of variation (`CV% > 15%` flags replicate outliers). */
export const DEFAULT_MAX_CV_PERCENT = 15;

/** Default maximum Beer-Lambert optical density ceiling (`OD > 2.5` flags detector saturation requiring dilution). */
export const DEFAULT_MAX_ABSORBANCE_OD = 2.5;

export type MicroplateAssayType =
  | "Bradford"
  | "BCA"
  | "DNS"
  | "DPPH"
  | "ABTS"
  | "Fluorometric"
  | "Custom";

export type DetectionModality = "colorimetric" | "fluorometric";

export type StandardCurveModel = "linear" | "quadratic" | "4pl" | "none";

export type CvCalculationBasis = "auto" | "net" | "raw";

export type SampleRangeStatus =
  | "within_range"
  | "below_blank"
  | "below_calibration_range"
  | "above_calibration_range"
  | "saturated"
  | "uncalibrated";

export type MicroplateQcFlag =
  | "HIGH_REPLICATE_CV"
  | "SATURATED_OD_REQUIRES_DILUTION"
  | "ABOVE_UPPER_STANDARD_REQUIRES_DILUTION"
  | "BELOW_LOWER_STANDARD"
  | "BELOW_BLANK_SIGNAL"
  | "NON_MONOTONIC_STANDARD_CURVE";

export interface AssayPresetMetadata {
  readonly assayType: MicroplateAssayType;
  readonly modality: DetectionModality;
  readonly canonicalWavelengthNm: number | undefined;
  readonly recommendedCurveModels: readonly Exclude<StandardCurveModel, "none">[];
  readonly isRadicalScavenging: boolean;
  readonly typicalConcentrationUnit: string;
  readonly analyteDescription: string;
}

export const ASSAY_PRESET_METADATA: Readonly<Record<MicroplateAssayType, AssayPresetMetadata>> = {
  Bradford: {
    assayType: "Bradford",
    modality: "colorimetric",
    canonicalWavelengthNm: 595,
    recommendedCurveModels: ["quadratic", "4pl", "linear"],
    isRadicalScavenging: false,
    typicalConcentrationUnit: "ug/mL",
    analyteDescription: "Total protein (Coomassie Brilliant Blue G-250 dye-binding at 595 nm)",
  },
  BCA: {
    assayType: "BCA",
    modality: "colorimetric",
    canonicalWavelengthNm: 562,
    recommendedCurveModels: ["linear", "quadratic", "4pl"],
    isRadicalScavenging: false,
    typicalConcentrationUnit: "ug/mL",
    analyteDescription: "Total protein (Bicinchoninic acid Cu+ chelation at 562 nm)",
  },
  DNS: {
    assayType: "DNS",
    modality: "colorimetric",
    canonicalWavelengthNm: 540,
    recommendedCurveModels: ["linear", "quadratic"],
    isRadicalScavenging: false,
    typicalConcentrationUnit: "mg/mL",
    analyteDescription: "Reducing sugars (3,5-dinitrosalicylic acid reduction to 3-amino-5-nitrosalicylic acid at 540 nm)",
  },
  DPPH: {
    assayType: "DPPH",
    modality: "colorimetric",
    canonicalWavelengthNm: 517,
    recommendedCurveModels: ["linear", "quadratic", "4pl"],
    isRadicalScavenging: true,
    typicalConcentrationUnit: "uM",
    analyteDescription: "Antioxidant radical scavenging (2,2-diphenyl-1-picrylhydrazyl decolorization at 517 nm)",
  },
  ABTS: {
    assayType: "ABTS",
    modality: "colorimetric",
    canonicalWavelengthNm: 734,
    recommendedCurveModels: ["linear", "quadratic", "4pl"],
    isRadicalScavenging: true,
    typicalConcentrationUnit: "uM",
    analyteDescription: "Antioxidant TEAC capacity (ABTS.+ radical cation decolorization at 734 nm)",
  },
  Fluorometric: {
    assayType: "Fluorometric",
    modality: "fluorometric",
    canonicalWavelengthNm: undefined,
    recommendedCurveModels: ["linear", "4pl", "quadratic"],
    isRadicalScavenging: false,
    typicalConcentrationUnit: "nM",
    analyteDescription: "Relative fluorescence unit (RFU) microplate emission assay",
  },
  Custom: {
    assayType: "Custom",
    modality: "colorimetric",
    canonicalWavelengthNm: undefined,
    recommendedCurveModels: ["linear", "quadratic", "4pl"],
    isRadicalScavenging: false,
    typicalConcentrationUnit: "units",
    analyteDescription: "User-defined 96-well optical microplate assay",
  },
};

export interface ParsedWellCoordinate {
  /** Canonical normalized 96-well identifier (`A1`..`H12`). */
  readonly wellId: string;
  /** Row letter (`A`..`H`). */
  readonly row: (typeof PLATE_96_ROWS)[number];
  /** Zero-based row index (`0`..`7`). */
  readonly rowIndex: number;
  /** One-based column number (`1`..`12`). */
  readonly col: (typeof PLATE_96_COLS)[number];
  /** Zero-based column index (`0`..`11`). */
  readonly colIndex: number;
}

export interface WellReading {
  /** 96-well coordinate (`A1`..`H12`, zero-padded `A01`..`H09` also accepted). */
  readonly wellId: string;
  /** Raw measured absorbance (`OD`) or fluorescence emission (`RFU`). */
  readonly signal: number;
}

export interface EvaluatedWellReading {
  readonly wellId: string;
  readonly rowIndex: number;
  readonly colIndex: number;
  readonly rawSignal: number;
  readonly netSignal: number;
  readonly isSaturated: boolean;
}

export interface ReplicateGroupStatistics {
  readonly wells: readonly EvaluatedWellReading[];
  readonly replicateCount: number;
  readonly rawMean: number;
  readonly rawSd: number;
  readonly rawCvPercent: number;
  readonly netMean: number;
  readonly netSd: number;
  readonly netPropagatedSd: number;
  readonly netCvPercent: number | undefined;
  /** Effective replicate CV% compared against `maxCvPercent` (default 15%). */
  readonly cvPercent: number;
  /** `true` when `replicateCount >= 2` and `cvPercent > maxCvPercent` (`CV% > 15%`). */
  readonly highCvFlag: boolean;
  /** Well ID(s) responsible for discordant replicate scatter when `highCvFlag` is `true`. */
  readonly outlierWellIds: readonly string[];
  /** `true` when one or more wells exceed `maxSignalSaturation` (`OD > 2.5` for colorimetric plates). */
  readonly isSaturated: boolean;
  /** Well ID(s) whose raw signal exceeded `maxSignalSaturation` (`OD > 2.5`). */
  readonly saturatedWellIds: readonly string[];
  readonly qcFlags: readonly MicroplateQcFlag[];
}

export interface StandardGroupInput {
  /** Known standard analyte concentration in the well (>= 0). */
  readonly concentration: number;
  /** Optional standard identifier (e.g. `"Std1"`, `"BSA 500 ug/mL"`). */
  readonly label?: string;
  /** Replicate wells for this standard concentration. */
  readonly wells: readonly WellReading[];
}

export interface EvaluatedStandardGroup extends ReplicateGroupStatistics {
  readonly label: string;
  readonly nominalConcentration: number;
  readonly predictedNetSignal: number | undefined;
  readonly residualNetSignal: number | undefined;
  readonly backCalculatedConcentration: number | undefined;
  /** Bioanalytical calibration accuracy `100 * backCalculated / nominalConcentration` (for `nominalConcentration > 0`). */
  readonly recoveryPercent: number | undefined;
  /** `% radical inhibition` for DPPH / ABTS standard curves when radical control is present. */
  readonly radicalInhibitionPercent: number | undefined;
}

export interface SampleGroupInput {
  /** Unique sample name or identifier. */
  readonly sampleId: string;
  /** Pre-plate sample dilution factor (>= 1 typically, must be > 0; default `1`). */
  readonly dilutionFactor?: number;
  /** Replicate sample wells on the 96-well plate. */
  readonly wells: readonly WellReading[];
  /**
   * Optional per-sample pigment/background color blank wells (sample + solvent WITHOUT chromogenic/DPPH reagent),
   * frequently required in 517 nm DPPH assays of colored botanical extracts.
   */
  readonly colorBlankWells?: readonly WellReading[];
}

export interface EvaluatedSampleGroup extends ReplicateGroupStatistics {
  readonly sampleId: string;
  readonly dilutionFactor: number;
  /** Effective blank signal subtracted from this sample (`colorBlankMean ?? plateBlankMean`). */
  readonly appliedBlankSignal: number;
  /** Back-calculated analyte concentration inside the microplate well (`undefined` if saturated or uncalibrated). */
  readonly inWellConcentration: number | undefined;
  /** Dilution-corrected original sample concentration (`inWellConcentration * dilutionFactor`). */
  readonly dilutionCorrectedConcentration: number | undefined;
  /** First-order replicate-propagated SD on `dilutionCorrectedConcentration` when quantifiable and `replicateCount >= 2`. */
  readonly dilutionCorrectedSd: number | undefined;
  readonly rangeStatus: SampleRangeStatus;
  /** `true` when the sample requires re-assay at higher dilution (`OD > 2.5` saturation or above upper standard). */
  readonly requiresDilution: boolean;
  /** Recommended extra fold dilution (`2`, `4`, `5`, `10`, `20`, `50`, `100`) when `requiresDilution` is `true`. */
  readonly recommendedAdditionalDilutionFactor: number | undefined;
  /** Total cumulative dilution factor (`dilutionFactor * recommendedAdditionalDilutionFactor`) suggested for re-run. */
  readonly suggestedTotalDilutionFactor: number | undefined;
  /** `% radical inhibition` (`100 * (1 - netSample / netRadicalControl)`) for DPPH / ABTS assays. */
  readonly radicalInhibitionPercent: number | undefined;
  /** Replicate SD of `% radical inhibition` across the sample wells. */
  readonly radicalInhibitionSdPercent: number | undefined;
}

export interface LinearCurveParameters {
  readonly intercept: number;
  readonly slope: number;
  readonly interceptStdErr: number | undefined;
  readonly slopeStdErr: number | undefined;
  readonly forcedThroughOrigin: boolean;
}

export interface QuadraticCurveParameters {
  /** Constant offset `c0` in `y = c0 + c1 * x + c2 * x^2`. */
  readonly c0: number;
  /** Linear coefficient `c1` in `y = c0 + c1 * x + c2 * x^2`. */
  readonly c1: number;
  /** Quadratic curvature `c2` in `y = c0 + c1 * x + c2 * x^2`. */
  readonly c2: number;
  /** Parabola vertex `-c1 / (2 * c2)` (`undefined` when `c2 ≈ 0`). */
  readonly vertexConcentration: number | undefined;
  /** `true` when the fitted parabola remains strictly monotonic over `[minStandardConcentration, maxStandardConcentration]`. */
  readonly isMonotonicInRange: boolean;
}

export interface FourPlCurveParameters {
  /** Rodbard zero-concentration signal asymptote `A = y(0)`. */
  readonly zeroAsymptoteA: number;
  /** Positive Hill steepness exponent `B > 0`. */
  readonly hillSlopeB: number;
  /** Inflection midpoint concentration `C = EC50 > 0`. */
  readonly ec50C: number;
  /** Infinite-concentration signal asymptote `D = y(inf)`. */
  readonly infAsymptoteD: number;
  /** Lower signal asymptote `min(A, D)`. */
  readonly bottom: number;
  /** Upper signal asymptote `max(A, D)`. */
  readonly top: number;
  readonly iterations: number;
  readonly converged: boolean;
}

export interface StandardCurveFitResult {
  readonly model: Exclude<StandardCurveModel, "none">;
  readonly rSquared: number;
  readonly adjustedRSquared: number | undefined;
  readonly rmseSignal: number;
  readonly degreesOfFreedom: number;
  readonly minStandardConcentration: number;
  readonly maxStandardConcentration: number;
  readonly minPositiveStandardConcentration: number | undefined;
  readonly minPredictedSignal: number;
  readonly maxPredictedSignal: number;
  /** `true` when net signal increases with analyte concentration (Bradford/BCA/DNS), `false` for decolorization (DPPH/ABTS OD). */
  readonly isIncreasing: boolean;
  /** ICH Q2(R2) Limit of Detection `3.3 * blankSd / |slope_at_zero|` when blank SD > 0. */
  readonly lodConcentration: number | undefined;
  /** ICH Q2(R2) Limit of Quantification `10 * blankSd / |slope_at_zero|` when blank SD > 0. */
  readonly loqConcentration: number | undefined;
  readonly equationText: string;
  readonly linearParams?: LinearCurveParameters;
  readonly quadraticParams?: QuadraticCurveParameters;
  readonly fourPlParams?: FourPlCurveParameters;
}

export interface MicroplateAssayOptions {
  /** Standard-curve model (`"linear"` default when `standards` are provided, `"quadratic"`, `"4pl"`, or `"none"`). */
  readonly curveModel?: StandardCurveModel;
  /** Detection modality (inferred from `assayType` if omitted: `"fluorometric"` for `Fluorometric`, `"colorimetric"` otherwise). */
  readonly modality?: DetectionModality;
  /** Concentration unit label (e.g. `"ug/mL"`, `"mg/mL"`, `"uM"`; defaults to preset's typical unit). */
  readonly concentrationUnit?: string;
  /** Measurement wavelength in nm (defaults to preset's canonical wavelength, e.g., 595, 562, 540, 517, 734 nm). */
  readonly wavelengthNm?: number;
  /** Replicate CV% outlier threshold (default `15` for `CV% > 15%`). */
  readonly maxCvPercent?: number;
  /** Basis for CV% calculation (`"auto"` default, `"net"`, or `"raw"`). */
  readonly cvBasis?: CvCalculationBasis;
  /**
   * Maximum unsaturated detector reading.
   * Defaults to `2.5` (`OD > 2.5`) for `"colorimetric"` assays and `undefined` for `"fluorometric"` assays unless specified.
   * Pass `null` to explicitly disable saturation thresholding.
   */
  readonly maxSignalSaturation?: number | null;
  /** Whether to subtract `blankWells` mean from standards, controls, and samples (default `true`). */
  readonly subtractBlank?: boolean;
  /** Force linear regression through the origin `y = b1 * x` (`b0 = 0`, default `false`). */
  readonly forceLinearThroughOrigin?: boolean;
  /** Exclude saturated (`OD > 2.5`) standard levels from calibration fitting if enough unsaturated standards remain (default `false`). */
  readonly excludeSaturatedStandards?: boolean;
}

export interface MicroplateAssayInput {
  /** Assay preset (`"Bradford"`, `"BCA"`, `"DNS"`, `"DPPH"`, `"ABTS"`, `"Fluorometric"`, `"Custom"`). */
  readonly assayType?: MicroplateAssayType;
  /** Replicate reagent/solvent blank wells (`A_blank`) subtracted from standards, controls, and samples. */
  readonly blankWells?: readonly WellReading[];
  /**
   * Uninhibited radical negative-control wells (`A_control`: DPPH or ABTS.+ radical + solvent without antioxidant).
   * If omitted in `DPPH` / `ABTS` mode, a `concentration: 0` standard group is automatically used as `A_control`.
   */
  readonly radicalControlWells?: readonly WellReading[];
  /** Calibration standard levels (optional when `curveModel === "none"` for `% radical inhibition`-only plates). */
  readonly standards?: readonly StandardGroupInput[];
  /** Unknown sample groups to quantify. */
  readonly samples: readonly SampleGroupInput[];
  readonly options?: MicroplateAssayOptions;
}

export interface MicroplateQcSummary {
  readonly totalWellsAnalyzed: number;
  readonly maxCvThresholdPercent: number;
  readonly maxSaturationThreshold: number | undefined;
  /** Group labels / sample IDs exhibiting `CV% > maxCvPercent` (`CV% > 15%`). */
  readonly highCvGroupIds: readonly string[];
  /** Individual discordant well IDs identified across high-CV replicate groups. */
  readonly highCvOutlierWellIds: readonly string[];
  /** All well IDs across the 96-well plate exceeding `maxSignalSaturation` (`OD > 2.5`). */
  readonly saturatedWellIds: readonly string[];
  /** Sample IDs requiring additional dilution and re-assay (`OD > 2.5` or above calibration curve). */
  readonly sampleIdsRequiringDilution: readonly string[];
  readonly plateFlags: readonly MicroplateQcFlag[];
  readonly warnings: readonly string[];
}

export interface MicroplateAssayResult {
  readonly assayType: MicroplateAssayType;
  readonly modality: DetectionModality;
  readonly wavelengthNm: number | undefined;
  readonly concentrationUnit: string;
  readonly blankSummary: ReplicateGroupStatistics | undefined;
  readonly blankMeanSubtracted: number;
  readonly radicalControlSummary: ReplicateGroupStatistics | undefined;
  readonly standardCurve: StandardCurveFitResult | undefined;
  readonly standards: readonly EvaluatedStandardGroup[];
  readonly samples: readonly EvaluatedSampleGroup[];
  readonly qcSummary: MicroplateQcSummary;
}

export interface RadicalInhibitionInput {
  /** Measured raw OD(s) or mean OD of the antioxidant test sample (`A_sample`). */
  readonly sampleSignals: readonly number[] | number;
  /** Measured raw OD(s) or mean OD of the uninhibited DPPH/ABTS radical control (`A_control`). */
  readonly radicalControlSignals: readonly number[] | number;
  /** Measured raw OD(s) or mean OD of the solvent/reagent blank (`A_blank`, default `0`). */
  readonly blankSignals?: readonly number[] | number;
  /**
   * Optional raw OD(s) or mean OD of sample pigment color blank (`A_sample_blank`: sample + solvent without DPPH/ABTS).
   * Defaults to `blankSignals` when omitted.
   */
  readonly sampleColorBlankSignals?: readonly number[] | number;
}

export interface RadicalInhibitionResult {
  readonly sampleMeanRaw: number;
  readonly controlMeanRaw: number;
  readonly blankMeanRaw: number;
  readonly sampleColorBlankMeanRaw: number;
  readonly netSampleSignal: number;
  readonly netControlSignal: number;
  /** `% radical inhibition = (1 - netSampleSignal / netControlSignal) * 100`. */
  readonly inhibitionPercent: number;
  /** Sample-replicate SD of `% radical inhibition` (`undefined` if single sample value). */
  readonly replicateInhibitionSdPercent: number | undefined;
  /** First-order Gaussian error-propagated SD across sample, control, and blank replicates (`undefined` if no replicate SDs). */
  readonly propagatedInhibitionSdPercent: number | undefined;
}

export interface RadicalIc50Result {
  /** Estimated antioxidant concentration achieving `50%` radical inhibition (`IC50`). */
  readonly ic50: number;
  readonly method: "4pl" | "log_linear_interpolation";
  readonly rSquared: number | undefined;
  readonly hillSlope: number | undefined;
}

/**
 * Parses and validates a 96-well microplate coordinate (`A1`..`H12`, accepting zero-padded `A01`..`H09`).
 */
export function parse96WellId(rawWellId: string): ParsedWellCoordinate {
  if (typeof rawWellId !== "string") {
    throw new TypeError("Well ID must be a string (e.g. 'A1'..'H12').");
  }
  const trimmed = rawWellId.trim().toUpperCase();
  const match = /^([A-H])0?([1-9]|1[0-2])$/.exec(trimmed);
  if (!match) {
    throw new RangeError(
      `Invalid 96-well plate coordinate "${rawWellId}". Expected rows A-H and columns 1-12 (e.g. "A1".."H12").`,
    );
  }
  const row = match[1] as (typeof PLATE_96_ROWS)[number];
  const col = Number(match[2]) as (typeof PLATE_96_COLS)[number];
  const rowIndex = row.charCodeAt(0) - 65;
  const colIndex = col - 1;
  return {
    wellId: `${row}${col}`,
    row,
    rowIndex,
    col,
    colIndex,
  };
}

/**
 * Formats 0-based `(rowIndex, colIndex)` (`0..7`, `0..11`) into canonical 96-well ID (`"A1"`..`"H12"`).
 */
export function format96WellId(rowIndex: number, colIndex: number): string {
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= PLATE_96_ROWS.length) {
    throw new RangeError(`rowIndex (${rowIndex}) must be an integer in 0..7 (rows A..H).`);
  }
  if (!Number.isInteger(colIndex) || colIndex < 0 || colIndex >= PLATE_96_COLS.length) {
    throw new RangeError(`colIndex (${colIndex}) must be an integer in 0..11 (columns 1..12).`);
  }
  return `${PLATE_96_ROWS[rowIndex]}${PLATE_96_COLS[colIndex]}`;
}

/**
 * Parses an 8x12 numeric array or CSV/TSV plate-reader grid block (with or without `A..H` / `1..12` headers)
 * into a normalized well-coordinate map (`Record<"A1".."H12", number>`).
 */
export function parse96WellGrid(
  gridOrText: ReadonlyArray<ReadonlyArray<number>> | string,
): Record<string, number> {
  let matrix: number[][];

  if (typeof gridOrText === "string") {
    const rawLines = gridOrText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    const parsedRows: number[][] = [];
    for (const line of rawLines) {
      const tokens = line
        .split(/[\t,;]+|\s+/)
        .map((tok) => tok.trim())
        .filter((tok) => tok.length > 0);
      if (tokens.length === 0) {
        continue;
      }
      // Skip optional column-header row "1 2 3 ... 12" or "<> 1 2 ... 12"
      const maybeHeaderTokens =
        tokens.length === 13 && !/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(tokens[0]!)
          ? tokens.slice(1)
          : tokens;
      if (
        parsedRows.length === 0 &&
        maybeHeaderTokens.length === 12 &&
        maybeHeaderTokens.every((tok, idx) => Number(tok) === idx + 1)
      ) {
        continue;
      }

      const expectedRowLetter = PLATE_96_ROWS[parsedRows.length];
      const valueTokens =
        tokens.length === 13 &&
        expectedRowLetter !== undefined &&
        tokens[0]!.toUpperCase() === expectedRowLetter
          ? tokens.slice(1)
          : tokens;

      if (valueTokens.length !== 12) {
        throw new RangeError(
          `Expected 12 column values per 96-well row in plate text, but row ${parsedRows.length + 1} had ${valueTokens.length} tokens.`,
        );
      }
      const numericRow = valueTokens.map((tok, colIdx) => {
        const num = Number(tok);
        if (!Number.isFinite(num)) {
          throw new RangeError(
            `Non-numeric reading "${tok}" at row ${parsedRows.length + 1}, col ${colIdx + 1}.`,
          );
        }
        return num;
      });
      parsedRows.push(numericRow);
    }
    matrix = parsedRows;
  } else if (Array.isArray(gridOrText)) {
    matrix = gridOrText.map((row, rIdx) => {
      if (!Array.isArray(row) || row.length !== 12) {
        throw new RangeError(
          `96-well matrix row ${rIdx} must contain exactly 12 numeric readings.`,
        );
      }
      return row.map((val, cIdx) => {
        if (typeof val !== "number" || !Number.isFinite(val)) {
          throw new RangeError(
            `96-well matrix reading at (${rIdx}, ${cIdx}) must be a finite number.`,
          );
        }
        return val;
      });
    });
  } else {
    throw new TypeError("gridOrText must be an 8x12 numeric array or CSV/TSV plate text.");
  }

  if (matrix.length !== 8) {
    throw new RangeError(
      `96-well plate grid must have exactly 8 rows (A..H), received ${matrix.length}.`,
    );
  }

  const result: Record<string, number> = {};
  for (let r = 0; r < 8; r += 1) {
    const rowVals = matrix[r]!;
    for (let c = 0; c < 12; c += 1) {
      result[format96WellId(r, c)] = rowVals[c]!;
    }
  }
  return result;
}

/**
 * Extracts `WellReading[]` for a list of well IDs from a parsed 96-well grid map.
 */
export function extractWellReadingsFromGrid(
  plateMap: Readonly<Record<string, number>>,
  wellIds: readonly string[],
): WellReading[] {
  if (!Array.isArray(wellIds) || wellIds.length === 0) {
    throw new RangeError("wellIds must be a non-empty array of 96-well coordinates.");
  }
  return wellIds.map((id) => {
    const parsed = parse96WellId(id);
    const signal = plateMap[parsed.wellId];
    if (typeof signal !== "number" || !Number.isFinite(signal)) {
      throw new RangeError(`Missing or non-finite signal for well ${parsed.wellId} in plate map.`);
    }
    return { wellId: parsed.wellId, signal };
  });
}

function computeMeanAndSampleSd(values: readonly number[]): {
  readonly mean: number;
  readonly sd: number;
  readonly count: number;
} {
  const n = values.length;
  if (n === 0) {
    throw new RangeError("Cannot compute statistics on an empty signal array.");
  }
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      throw new RangeError(`Signal at index ${i} (${v}) must be a finite number.`);
    }
    sum += v;
  }
  const mean = sum / n;
  if (n < 2) {
    return { mean, sd: 0, count: 1 };
  }
  let sumSq = 0;
  for (let i = 0; i < n; i += 1) {
    const diff = values[i]! - mean;
    sumSq += diff * diff;
  }
  return { mean, sd: Math.sqrt(sumSq / (n - 1)), count: n };
}

function computeMedian(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return 0.5 * (sorted[mid - 1]! + sorted[mid]!);
}

/**
 * Computes `% radical inhibition` (`DPPH` 517 nm or `ABTS.+` 734 nm decolorization) with blank and optional
 * sample-pigment color blank subtraction plus replicate & Gaussian-propagated standard deviations:
 *
 *   `% Inhibition = (1 - (A_sample - A_sample_blank) / (A_control - A_blank)) * 100`
 */
export function computeRadicalInhibition(input: RadicalInhibitionInput): RadicalInhibitionResult {
  const toArray = (src: readonly number[] | number, name: string): readonly number[] => {
    if (typeof src === "number") {
      if (!Number.isFinite(src)) {
        throw new RangeError(`${name} must be a finite number.`);
      }
      return [src];
    }
    if (!Array.isArray(src) || src.length === 0) {
      throw new RangeError(`${name} must be a finite number or non-empty numeric array.`);
    }
    return src;
  };

  const sampleArr = toArray(input.sampleSignals, "sampleSignals");
  const controlArr = toArray(input.radicalControlSignals, "radicalControlSignals");
  const blankArr =
    input.blankSignals !== undefined ? toArray(input.blankSignals, "blankSignals") : [0];
  const colorBlankArr =
    input.sampleColorBlankSignals !== undefined
      ? toArray(input.sampleColorBlankSignals, "sampleColorBlankSignals")
      : blankArr;

  const sampleStats = computeMeanAndSampleSd(sampleArr);
  const controlStats = computeMeanAndSampleSd(controlArr);
  const blankStats = computeMeanAndSampleSd(blankArr);
  const colorBlankStats = computeMeanAndSampleSd(colorBlankArr);

  const netControlSignal = controlStats.mean - blankStats.mean;
  if (!(netControlSignal > 0)) {
    throw new RangeError(
      `Net radical control absorbance (A_control - A_blank = ${netControlSignal}) must be strictly positive (> 0).`,
    );
  }

  const netSampleSignal = sampleStats.mean - colorBlankStats.mean;
  const ratio = netSampleSignal / netControlSignal;
  const inhibitionPercent = (1 - ratio) * 100;

  const replicateInhibitionSdPercent =
    sampleStats.count >= 2 ? (sampleStats.sd / netControlSignal) * 100 : undefined;

  const hasAnyMultiReplicate =
    sampleStats.count >= 2 ||
    controlStats.count >= 2 ||
    blankStats.count >= 2 ||
    colorBlankStats.count >= 2;

  let propagatedInhibitionSdPercent: number | undefined;
  if (hasAnyMultiReplicate) {
    // Variance of sample mean, color-blank mean, control mean, blank mean:
    // Use sample SD (replicate-level spread) / 1 or SE? Standard error propagation on individual replicate SDs:
    const sigmaNum = Math.hypot(
      sampleStats.sd,
      input.sampleColorBlankSignals !== undefined ? colorBlankStats.sd : blankStats.sd,
    );
    const sigmaDen = Math.hypot(controlStats.sd, blankStats.sd);
    // R = U / V => sigma_R = sqrt((sigma_U / V)^2 + (U * sigma_V / V^2)^2)
    const termNum = sigmaNum / netControlSignal;
    const termDen = (netSampleSignal * sigmaDen) / (netControlSignal * netControlSignal);
    propagatedInhibitionSdPercent = 100 * Math.hypot(termNum, termDen);
  }

  return {
    sampleMeanRaw: sampleStats.mean,
    controlMeanRaw: controlStats.mean,
    blankMeanRaw: blankStats.mean,
    sampleColorBlankMeanRaw: colorBlankStats.mean,
    netSampleSignal,
    netControlSignal,
    inhibitionPercent,
    replicateInhibitionSdPercent,
    propagatedInhibitionSdPercent,
  };
}

/**
 * Solves an `n x n` linear system `A * x = b` via Gaussian elimination with partial pivoting.
 * Returns `undefined` when `A` is singular or numerically rank-deficient.
 */
function solveLinearSystem(matrixA: readonly (readonly number[])[], rhsB: readonly number[]): number[] | undefined {
  const n = rhsB.length;
  const aug: number[][] = matrixA.map((row, idx) => [...row, rhsB[idx]!]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(aug[col]![col]!);
    for (let row = col + 1; row < n; row += 1) {
      const candidate = Math.abs(aug[row]![col]!);
      if (candidate > maxAbs) {
        maxAbs = candidate;
        pivotRow = row;
      }
    }
    if (!(maxAbs > 1e-18) || !Number.isFinite(maxAbs)) {
      return undefined;
    }
    if (pivotRow !== col) {
      const tmp = aug[col]!;
      aug[col] = aug[pivotRow]!;
      aug[pivotRow] = tmp;
    }

    const pivotVal = aug[col]![col]!;
    for (let row = col + 1; row < n; row += 1) {
      const factor = aug[row]![col]! / pivotVal;
      aug[row]![col] = 0;
      for (let k = col + 1; k <= n; k += 1) {
        aug[row]![k]! -= factor * aug[col]![k]!;
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = aug[row]![n]!;
    for (let col = row + 1; col < n; col += 1) {
      sum -= aug[row]![col]! * x[col]!;
    }
    const diag = aug[row]![row]!;
    if (!(Math.abs(diag) > 1e-18)) {
      return undefined;
    }
    x[row] = sum / diag;
    if (!Number.isFinite(x[row]!)) {
      return undefined;
    }
  }
  return x;
}

interface InternalCurveEvaluator {
  readonly fit: StandardCurveFitResult;
  readonly predict: (concentration: number) => number;
  readonly invert: (netSignal: number) => number | undefined;
  readonly derivativeAt: (concentration: number) => number;
}

function computeRSquared(ys: readonly number[], yPreds: readonly number[]): {
  readonly rSquared: number;
  readonly ssr: number;
} {
  const n = ys.length;
  const meanY = ys.reduce((acc, v) => acc + v, 0) / n;
  let sst = 0;
  let ssr = 0;
  for (let i = 0; i < n; i += 1) {
    const dy = ys[i]! - meanY;
    const res = ys[i]! - yPreds[i]!;
    sst += dy * dy;
    ssr += res * res;
  }
  const rSquared =
    sst <= 1e-30 ? (ssr <= 1e-24 ? 1 : 0) : Math.min(1, Math.max(0, 1 - ssr / sst));
  return { rSquared, ssr };
}

function fitLinearCalibration(
  xs: readonly number[],
  ys: readonly number[],
  forceThroughOrigin: boolean,
  blankSd: number,
): InternalCurveEvaluator {
  const n = xs.length;
  if (n < 2) {
    throw new RangeError(`Linear standard curve requires at least 2 standard levels (received ${n}).`);
  }

  let intercept: number;
  let slope: number;
  let interceptStdErr: number | undefined;
  let slopeStdErr: number | undefined;
  let df: number;

  if (forceThroughOrigin) {
    let sumXX = 0;
    let sumXY = 0;
    for (let i = 0; i < n; i += 1) {
      sumXX += xs[i]! * xs[i]!;
      sumXY += xs[i]! * ys[i]!;
    }
    if (!(sumXX > 1e-30)) {
      throw new RangeError("Linear standard curve through origin requires at least one positive concentration.");
    }
    intercept = 0;
    slope = sumXY / sumXX;
    df = n - 1;
    if (df >= 1) {
      let ssr = 0;
      for (let i = 0; i < n; i += 1) {
        const r = ys[i]! - slope * xs[i]!;
        ssr += r * r;
      }
      slopeStdErr = Math.sqrt(ssr / df / sumXX);
      interceptStdErr = 0;
    }
  } else {
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i += 1) {
      const dx = xs[i]! - meanX;
      const dy = ys[i]! - meanY;
      sxx += dx * dx;
      sxy += dx * dy;
    }
    if (!(sxx > 1e-30)) {
      throw new RangeError("Standard curve requires at least 2 distinct standard concentrations.");
    }
    slope = sxy / sxx;
    intercept = meanY - slope * meanX;
    df = n - 2;
    if (df >= 1) {
      let ssr = 0;
      for (let i = 0; i < n; i += 1) {
        const r = ys[i]! - (intercept + slope * xs[i]!);
        ssr += r * r;
      }
      const mse = ssr / df;
      slopeStdErr = Math.sqrt(mse / sxx);
      interceptStdErr = Math.sqrt(mse * (1 / n + (meanX * meanX) / sxx));
    }
  }

  if (!(Math.abs(slope) > 1e-15)) {
    throw new RangeError(
      "Fitted linear standard curve has zero slope (flat optical response); cannot back-calculate concentrations.",
    );
  }

  const predict = (x: number): number => intercept + slope * x;
  const invert = (y: number): number => (y - intercept) / slope;
  const derivativeAt = (): number => slope;

  const yPreds = xs.map(predict);
  const { rSquared, ssr } = computeRSquared(ys, yPreds);
  const paramCount = forceThroughOrigin ? 1 : 2;
  const adjustedRSquared =
    df >= 1 && n > paramCount ? 1 - ((1 - rSquared) * (n - 1)) / df : undefined;
  const rmseSignal = Math.sqrt(ssr / Math.max(1, df));

  const minConc = Math.min(...xs);
  const maxConc = Math.max(...xs);
  const positiveXs = xs.filter((x) => x > 0);
  const minPosConc = positiveXs.length > 0 ? Math.min(...positiveXs) : undefined;
  const yAtMin = predict(minConc);
  const yAtMax = predict(maxConc);

  const lodConcentration = blankSd > 0 ? (3.3 * blankSd) / Math.abs(slope) : undefined;
  const loqConcentration = blankSd > 0 ? (10 * blankSd) / Math.abs(slope) : undefined;

  const signChar = intercept >= 0 ? "+" : "-";
  const equationText = `y = ${slope.toExponential(4)} * x ${signChar} ${Math.abs(intercept).toExponential(4)} (R² = ${rSquared.toFixed(4)})`;

  return {
    fit: {
      model: "linear",
      rSquared,
      adjustedRSquared,
      rmseSignal,
      degreesOfFreedom: df,
      minStandardConcentration: minConc,
      maxStandardConcentration: maxConc,
      minPositiveStandardConcentration: minPosConc,
      minPredictedSignal: Math.min(yAtMin, yAtMax),
      maxPredictedSignal: Math.max(yAtMin, yAtMax),
      isIncreasing: slope > 0,
      lodConcentration,
      loqConcentration,
      equationText,
      linearParams: {
        intercept,
        slope,
        interceptStdErr,
        slopeStdErr,
        forcedThroughOrigin: forceThroughOrigin,
      },
    },
    predict,
    invert,
    derivativeAt,
  };
}

function fitQuadraticCalibration(
  xs: readonly number[],
  ys: readonly number[],
  blankSd: number,
): InternalCurveEvaluator {
  const n = xs.length;
  if (n < 3) {
    throw new RangeError(`Quadratic standard curve requires at least 3 standard levels (received ${n}).`);
  }

  const maxAbsX = Math.max(...xs.map((x) => Math.abs(x)));
  if (!(maxAbsX > 0)) {
    throw new RangeError("Quadratic standard curve requires positive standard concentrations.");
  }

  // Scale x -> u = x / maxAbsX so Vandermonde normal equations are well-conditioned across [0, 1].
  const us = xs.map((x) => x / maxAbsX);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let t0 = 0;
  let t1 = 0;
  let t2 = 0;

  for (let i = 0; i < n; i += 1) {
    const u = us[i]!;
    const u2 = u * u;
    const y = ys[i]!;
    s0 += 1;
    s1 += u;
    s2 += u2;
    s3 += u2 * u;
    s4 += u2 * u2;
    t0 += y;
    t1 += u * y;
    t2 += u2 * y;
  }

  const scaledCoeffs = solveLinearSystem(
    [
      [s0, s1, s2],
      [s1, s2, s3],
      [s2, s3, s4],
    ],
    [t0, t1, t2],
  );
  if (!scaledCoeffs) {
    throw new RangeError(
      "Quadratic standard curve normal matrix is singular; ensure at least 3 distinct standard concentrations.",
    );
  }

  const c0 = scaledCoeffs[0]!;
  const c1 = scaledCoeffs[1]! / maxAbsX;
  const c2 = scaledCoeffs[2]! / (maxAbsX * maxAbsX);

  const minConc = Math.min(...xs);
  const maxConc = Math.max(...xs);
  const midConc = 0.5 * (minConc + maxConc);
  const midSlope = c1 + 2 * c2 * midConc;
  if (!(Math.abs(midSlope) > 1e-15)) {
    throw new RangeError(
      "Fitted quadratic standard curve has zero slope at calibration midpoint; cannot back-calculate concentrations.",
    );
  }
  const isIncreasing = midSlope > 0;

  const isLinearDegenerate = Math.abs(c2) <= 1e-15 * Math.max(1, Math.abs(c1) / maxAbsX);
  const vertexConcentration = isLinearDegenerate ? undefined : -c1 / (2 * c2);
  const spanX = maxConc - minConc;
  const isMonotonicInRange =
    vertexConcentration === undefined ||
    vertexConcentration <= minConc + 1e-7 * spanX ||
    vertexConcentration >= maxConc - 1e-7 * spanX;

  const predict = (x: number): number => c0 + x * (c1 + c2 * x);
  const derivativeAt = (x: number): number => c1 + 2 * c2 * x;

  const invert = (y: number): number | undefined => {
    if (isLinearDegenerate) {
      return (y - c0) / c1;
    }
    const disc = c1 * c1 - 4 * c2 * (c0 - y);
    const scaleTol = 1e-12 * (c1 * c1 + Math.abs(4 * c2));
    if (disc < -scaleTol) {
      return undefined;
    }
    const sqrtDisc = Math.sqrt(Math.max(0, disc));
    if (isIncreasing) {
      // Positive-derivative branch: c1 + 2*c2*r = +sqrtDisc
      if (c1 > 0) {
        return (2 * (y - c0)) / (c1 + sqrtDisc);
      }
      return (-c1 + sqrtDisc) / (2 * c2);
    }
    // Negative-derivative branch: c1 + 2*c2*r = -sqrtDisc
    if (c1 < 0) {
      return (2 * (y - c0)) / (c1 - sqrtDisc);
    }
    return (-c1 - sqrtDisc) / (2 * c2);
  };

  const yPreds = xs.map(predict);
  const { rSquared, ssr } = computeRSquared(ys, yPreds);
  const df = n - 3;
  const adjustedRSquared = df >= 1 ? 1 - ((1 - rSquared) * (n - 1)) / df : undefined;
  const rmseSignal = Math.sqrt(ssr / Math.max(1, df));

  const positiveXs = xs.filter((x) => x > 0);
  const minPosConc = positiveXs.length > 0 ? Math.min(...positiveXs) : undefined;
  const candidateSignals = [predict(minConc), predict(maxConc)];
  if (!isMonotonicInRange && vertexConcentration !== undefined) {
    candidateSignals.push(predict(vertexConcentration));
  }

  const initialSlope = Math.abs(derivativeAt(minConc));
  const lodConcentration =
    blankSd > 0 && initialSlope > 1e-15 ? (3.3 * blankSd) / initialSlope : undefined;
  const loqConcentration =
    blankSd > 0 && initialSlope > 1e-15 ? (10 * blankSd) / initialSlope : undefined;

  const equationText = `y = ${c2.toExponential(4)} * x^2 + ${c1.toExponential(4)} * x + ${c0.toExponential(4)} (R² = ${rSquared.toFixed(4)})`;

  return {
    fit: {
      model: "quadratic",
      rSquared,
      adjustedRSquared,
      rmseSignal,
      degreesOfFreedom: df,
      minStandardConcentration: minConc,
      maxStandardConcentration: maxConc,
      minPositiveStandardConcentration: minPosConc,
      minPredictedSignal: Math.min(...candidateSignals),
      maxPredictedSignal: Math.max(...candidateSignals),
      isIncreasing,
      lodConcentration,
      loqConcentration,
      equationText,
      quadraticParams: {
        c0,
        c1,
        c2,
        vertexConcentration,
        isMonotonicInRange,
      },
    },
    predict,
    invert,
    derivativeAt,
  };
}

function logisticSigmoid(z: number): number {
  if (z >= 0) {
    if (z > 500) {
      return 1;
    }
    return 1 / (1 + Math.exp(-z));
  }
  if (z < -500) {
    return 0;
  }
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

function evaluate4PlPoint(x: number, a: number, b: number, c: number, d: number): number {
  if (x <= 0) {
    return a;
  }
  const z = b * Math.log(x / c);
  const p = logisticSigmoid(-z); // 1 / (1 + (x/c)^b)
  return d + (a - d) * p;
}

interface FourPlSeed {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly ssr: number;
}

function fitFourPlCalibration(
  xs: readonly number[],
  ys: readonly number[],
  blankSd: number,
): InternalCurveEvaluator {
  const n = xs.length;
  if (n < 4) {
    throw new RangeError(`4PL standard curve requires at least 4 standard levels (received ${n}).`);
  }

  const pairs = xs.map((x, idx) => ({ x, y: ys[idx]! })).sort((p, q) => p.x - q.x);
  const positivePairs = pairs.filter((p) => p.x > 0);
  if (positivePairs.length < 3) {
    throw new RangeError("4PL standard curve requires at least 3 strictly positive standard concentrations.");
  }

  const yMinObs = Math.min(...ys);
  const yMaxObs = Math.max(...ys);
  const ySpan = yMaxObs - yMinObs;
  if (!(ySpan > 1e-12)) {
    throw new RangeError(
      "Standard curve readings have zero dynamic range; cannot fit 4-parameter logistic curve.",
    );
  }

  // Determine overall trend direction from end-points / rank order
  const lowHalfMean =
    pairs.slice(0, Math.ceil(n / 2)).reduce((acc, p) => acc + p.y, 0) / Math.ceil(n / 2);
  const highHalfMean =
    pairs.slice(Math.floor(n / 2)).reduce((acc, p) => acc + p.y, 0) / (n - Math.floor(n / 2));
  const increasingHint = highHalfMean >= lowHalfMean;

  const minPosX = positivePairs[0]!.x;
  const maxPosX = positivePairs[positivePairs.length - 1]!.x;
  const geomMidX = Math.sqrt(minPosX * maxPosX);
  const minLogC = Math.log(minPosX * 1e-4);
  const maxLogC = Math.log(maxPosX * 1e4);
  const minLogB = Math.log(0.05);
  const maxLogB = Math.log(25);

  const calcSsr = (a: number, b: number, c: number, d: number): number => {
    let s = 0;
    for (let i = 0; i < n; i += 1) {
      const r = ys[i]! - evaluate4PlPoint(xs[i]!, a, b, c, d);
      s += r * r;
    }
    return s;
  };

  const candidates: FourPlSeed[] = [];
  for (const margin of [0.005, 0.02, 0.08, 0.2, 0.4]) {
    const a0 = increasingHint ? yMinObs - margin * ySpan : yMaxObs + margin * ySpan;
    const d0 = increasingHint ? yMaxObs + margin * ySpan : yMinObs - margin * ySpan;

    // Linearize logit: ln((a0 - y) / (y - d0)) = b * ln(x) - b * ln(c)
    const us: number[] = [];
    const vs: number[] = [];
    for (const pt of positivePairs) {
      const ratio = (a0 - pt.y) / (pt.y - d0);
      if (ratio > 0 && Number.isFinite(ratio)) {
        us.push(Math.log(pt.x));
        vs.push(Math.log(ratio));
      }
    }
    if (us.length >= 2) {
      const m = us.length;
      const meanU = us.reduce((acc, v) => acc + v, 0) / m;
      const meanV = vs.reduce((acc, v) => acc + v, 0) / m;
      let suu = 0;
      let suv = 0;
      for (let k = 0; k < m; k += 1) {
        const du = us[k]! - meanU;
        suu += du * du;
        suv += du * (vs[k]! - meanV);
      }
      if (suu > 1e-20) {
        const rawSlope = suv / suu;
        const b0 = Math.min(20, Math.max(0.1, Math.abs(rawSlope) > 0.05 ? Math.abs(rawSlope) : 1));
        const intercept = meanV - rawSlope * meanU;
        const rawLogC = rawSlope > 0.05 ? -intercept / rawSlope : Math.log(geomMidX);
        const c0 = Math.exp(Math.min(maxLogC, Math.max(minLogC, rawLogC)));
        candidates.push({ a: a0, b: b0, c: c0, d: d0, ssr: calcSsr(a0, b0, c0, d0) });
      }
    }
  }

  for (const b0 of [0.7, 1.0, 1.5, 2.5]) {
    for (const c0 of [geomMidX, 0.5 * maxPosX]) {
      const a0 = increasingHint ? yMinObs - 0.02 * ySpan : yMaxObs + 0.02 * ySpan;
      const d0 = increasingHint ? yMaxObs + 0.02 * ySpan : yMinObs - 0.02 * ySpan;
      candidates.push({ a: a0, b: b0, c: c0, d: d0, ssr: calcSsr(a0, b0, c0, d0) });
    }
  }

  candidates.sort((p, q) => p.ssr - q.ssr);
  const topSeeds = candidates.slice(0, 4);

  let bestA = topSeeds[0]!.a;
  let bestB = topSeeds[0]!.b;
  let bestC = topSeeds[0]!.c;
  let bestD = topSeeds[0]!.d;
  let bestSsr = topSeeds[0]!.ssr;
  let bestIter = 0;
  let bestConverged = false;

  for (const seed of topSeeds) {
    let a = seed.a;
    let beta = Math.log(seed.b);
    let gamma = Math.log(seed.c);
    let d = seed.d;
    let currentSsr = seed.ssr;
    let lambda = 1e-3;
    let converged = false;
    let iterCount = 0;

    for (let iter = 1; iter <= 250; iter += 1) {
      iterCount = iter;
      const b = Math.exp(beta);
      const jtj = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ];
      const jtr = [0, 0, 0, 0];

      for (let i = 0; i < n; i += 1) {
        const x = xs[i]!;
        let ja: number;
        let jBeta: number;
        let jGamma: number;
        let jd: number;
        let fVal: number;

        if (x <= 0) {
          fVal = a;
          ja = 1;
          jBeta = 0;
          jGamma = 0;
          jd = 0;
        } else {
          const lnRatio = Math.log(x) - gamma;
          const z = b * lnRatio;
          const p = logisticSigmoid(-z);
          const q = logisticSigmoid(z);
          const pqb = p * q * b;
          fVal = d + (a - d) * p;
          ja = p;
          jd = q;
          jBeta = -(a - d) * pqb * lnRatio;
          jGamma = (a - d) * pqb;
        }

        const r = ys[i]! - fVal;
        const rowJ = [ja, jBeta, jGamma, jd];
        for (let u = 0; u < 4; u += 1) {
          jtr[u]! += rowJ[u]! * r;
          for (let v = u; v < 4; v += 1) {
            jtj[u]![v]! += rowJ[u]! * rowJ[v]!;
          }
        }
      }
      for (let u = 0; u < 4; u += 1) {
        for (let v = 0; v < u; v += 1) {
          jtj[u]![v] = jtj[v]![u]!;
        }
      }

      let stepAccepted = false;
      for (let subTry = 0; subTry < 12; subTry += 1) {
        const damped = jtj.map((row, idx) =>
          row.map((val, colIdx) =>
            idx === colIdx ? val + lambda * Math.max(1e-6, val) : val,
          ),
        );
        const delta = solveLinearSystem(damped, jtr);
        if (!delta) {
          lambda *= 10;
          continue;
        }

        const candA = a + delta[0]!;
        const candBeta = Math.min(maxLogB, Math.max(minLogB, beta + delta[1]!));
        const candGamma = Math.min(maxLogC, Math.max(minLogC, gamma + delta[2]!));
        const candD = d + delta[3]!;
        const candSsr = calcSsr(candA, Math.exp(candBeta), Math.exp(candGamma), candD);

        if (candSsr <= currentSsr + 1e-18 * currentSsr) {
          const maxStep = Math.max(
            Math.abs(candA - a) / Math.max(1, ySpan),
            Math.abs(candBeta - beta),
            Math.abs(candGamma - gamma),
            Math.abs(candD - d) / Math.max(1, ySpan),
          );
          const relImprovement =
            currentSsr > 0 ? Math.abs(currentSsr - candSsr) / currentSsr : 0;

          a = candA;
          beta = candBeta;
          gamma = candGamma;
          d = candD;
          currentSsr = candSsr;
          lambda = Math.max(1e-12, lambda * 0.3);
          stepAccepted = true;

          if (maxStep < 1e-11 || currentSsr < 1e-28 || (iter > 5 && relImprovement < 1e-14 && maxStep < 1e-7)) {
            converged = true;
          }
          break;
        }
        lambda *= 10;
        if (lambda > 1e12) {
          break;
        }
      }

      if (converged || !stepAccepted || lambda > 1e12) {
        if (!stepAccepted && Math.max(...jtr.map((g) => Math.abs(g))) < 1e-9 * ySpan) {
          converged = true;
        }
        break;
      }
    }

    if (currentSsr < bestSsr || (currentSsr === bestSsr && converged && !bestConverged)) {
      bestA = a;
      bestB = Math.exp(beta);
      bestC = Math.exp(gamma);
      bestD = d;
      bestSsr = currentSsr;
      bestIter = iterCount;
      bestConverged = converged || bestSsr < 1e-20;
    }
  }

  if (!(Math.abs(bestD - bestA) > 1e-12)) {
    throw new RangeError("Fitted 4PL asymptotes collapsed (A == D); curve cannot invert signals.");
  }

  const isIncreasing = bestD > bestA;
  const predict = (x: number): number => evaluate4PlPoint(x, bestA, bestB, bestC, bestD);
  const derivativeAt = (x: number): number => {
    if (x <= 0) {
      return 0;
    }
    const z = bestB * Math.log(x / bestC);
    const p = logisticSigmoid(-z);
    const q = logisticSigmoid(z);
    // df/dx = -(a - d) * p * q * (b / x)
    return (-(bestA - bestD) * p * q * bestB) / x;
  };
  const invert = (y: number): number | undefined => {
    if (Math.abs(y - bestA) <= 1e-15) {
      return 0;
    }
    // Check strict open interval between A and D
    if (isIncreasing) {
      if (y < bestA) {
        // Below zero-concentration asymptote
        return -1e-12;
      }
      if (y >= bestD) {
        return undefined;
      }
    } else {
      if (y > bestA) {
        return -1e-12;
      }
      if (y <= bestD) {
        return undefined;
      }
    }
    const ratio = (bestA - y) / (y - bestD);
    if (!(ratio > 0)) {
      return undefined;
    }
    return bestC * Math.pow(ratio, 1 / bestB);
  };

  const yPreds = xs.map(predict);
  const { rSquared, ssr } = computeRSquared(ys, yPreds);
  const df = n - 4;
  const adjustedRSquared = df >= 1 ? 1 - ((1 - rSquared) * (n - 1)) / df : undefined;
  const rmseSignal = Math.sqrt(ssr / Math.max(1, df));

  const minConc = Math.min(...xs);
  const maxConc = Math.max(...xs);
  const yAtMin = predict(minConc);
  const yAtMax = predict(maxConc);

  // For 4PL, invert(A ± 3.3*blankSd) directly gives exact nonlinear signal-threshold LOD/LOQ!
  const signDir = isIncreasing ? 1 : -1;
  const rawLod = blankSd > 0 ? invert(bestA + signDir * 3.3 * blankSd) : undefined;
  const rawLoq = blankSd > 0 ? invert(bestA + signDir * 10 * blankSd) : undefined;
  const lodConcentration = rawLod !== undefined && rawLod > 0 ? rawLod : undefined;
  const loqConcentration = rawLoq !== undefined && rawLoq > 0 ? rawLoq : undefined;

  const equationText = `y = ${bestD.toFixed(4)} + (${bestA.toFixed(4)} - ${bestD.toFixed(4)}) / (1 + (x / ${bestC.toExponential(4)})^${bestB.toFixed(4)}) (R² = ${rSquared.toFixed(4)})`;

  return {
    fit: {
      model: "4pl",
      rSquared,
      adjustedRSquared,
      rmseSignal,
      degreesOfFreedom: df,
      minStandardConcentration: minConc,
      maxStandardConcentration: maxConc,
      minPositiveStandardConcentration: minPosX,
      minPredictedSignal: Math.min(yAtMin, yAtMax),
      maxPredictedSignal: Math.max(yAtMin, yAtMax),
      isIncreasing,
      lodConcentration,
      loqConcentration,
      equationText,
      fourPlParams: {
        zeroAsymptoteA: bestA,
        hillSlopeB: bestB,
        ec50C: bestC,
        infAsymptoteD: bestD,
        bottom: Math.min(bestA, bestD),
        top: Math.max(bestA, bestD),
        iterations: bestIter,
        converged: bestConverged,
      },
    },
    predict,
    invert,
    derivativeAt,
  };
}

/**
 * Estimates antioxidant radical-scavenging `IC50` (concentration yielding `50%` DPPH or ABTS.+ inhibition)
 * from a dose-response series `{ concentration, inhibitionPercent }[]`.
 * Uses 4PL nonlinear fitting when >= 4 positive levels bracket 50%, or log-concentration linear interpolation.
 */
export function estimateRadicalScavengingIc50(
  dosePoints: ReadonlyArray<{ readonly concentration: number; readonly inhibitionPercent: number }>,
): RadicalIc50Result {
  if (!Array.isArray(dosePoints) || dosePoints.length < 2) {
    throw new RangeError("At least 2 dose-response points are required to estimate radical-scavenging IC50.");
  }

  const cleaned = dosePoints
    .map((pt, idx) => {
      if (
        !pt ||
        !Number.isFinite(pt.concentration) ||
        pt.concentration < 0 ||
        !Number.isFinite(pt.inhibitionPercent)
      ) {
        throw new RangeError(`Invalid dose-response point at index ${idx}.`);
      }
      return pt;
    })
    .sort((a, b) => a.concentration - b.concentration);

  const minInh = Math.min(...cleaned.map((p) => p.inhibitionPercent));
  const maxInh = Math.max(...cleaned.map((p) => p.inhibitionPercent));
  if (!(minInh <= 50 && maxInh >= 50)) {
    throw new RangeError(
      `Observed radical inhibition range [${minInh.toFixed(2)}%, ${maxInh.toFixed(2)}%] does not bracket 50% inhibition.`,
    );
  }

  const positivePoints = cleaned.filter((p) => p.concentration > 0);
  if (cleaned.length >= 4 && positivePoints.length >= 3) {
    const curve = fitFourPlCalibration(
      cleaned.map((p) => p.concentration),
      cleaned.map((p) => p.inhibitionPercent),
      0,
    );
    const ic50From4Pl = curve.invert(50);
    if (ic50From4Pl !== undefined && ic50From4Pl > 0) {
      return {
        ic50: ic50From4Pl,
        method: "4pl",
        rSquared: curve.fit.rSquared,
        hillSlope: curve.fit.fourPlParams?.hillSlopeB,
      };
    }
  }

  // Fallback: bracket 50% inhibition and interpolate in log(concentration) (or linear if lower point is 0)
  for (let i = 0; i < cleaned.length - 1; i += 1) {
    const p1 = cleaned[i]!;
    const p2 = cleaned[i + 1]!;
    if (
      (p1.inhibitionPercent <= 50 && p2.inhibitionPercent >= 50) ||
      (p1.inhibitionPercent >= 50 && p2.inhibitionPercent <= 50)
    ) {
      const span = p2.inhibitionPercent - p1.inhibitionPercent;
      if (Math.abs(span) <= 1e-12) {
        return {
          ic50: 0.5 * (p1.concentration + p2.concentration),
          method: "log_linear_interpolation",
          rSquared: undefined,
          hillSlope: undefined,
        };
      }
      const frac = (50 - p1.inhibitionPercent) / span;
      const ic50 =
        p1.concentration > 0 && p2.concentration > 0
          ? Math.exp(
              Math.log(p1.concentration) +
                frac * (Math.log(p2.concentration) - Math.log(p1.concentration)),
            )
          : p1.concentration + frac * (p2.concentration - p1.concentration);
      return {
        ic50,
        method: "log_linear_interpolation",
        rSquared: undefined,
        hillSlope: undefined,
      };
    }
  }

  throw new RangeError("Unable to bracket 50% radical inhibition across dose-response points.");
}

function choosePracticalDilutionFold(rawMinFold: number): number {
  const standardFolds = [2, 4, 5, 10, 20, 25, 50, 100, 200, 500, 1000];
  for (const fold of standardFolds) {
    if (fold >= rawMinFold - 1e-9) {
      return fold;
    }
  }
  return Math.ceil(rawMinFold);
}

interface EvaluateGroupParams {
  readonly rawWells: readonly WellReading[];
  readonly groupLabel: string;
  readonly role: "blank" | "control" | "standard" | "sample" | "color_blank";
  readonly isZeroConcentrationStandard: boolean;
  readonly blankMeanToSubtract: number;
  readonly blankSd: number;
  readonly blankCount: number;
  readonly maxCvPercent: number;
  readonly cvBasis: CvCalculationBasis;
  readonly modality: DetectionModality;
  readonly maxSignalSaturation: number | undefined;
  readonly claimedWells: Map<string, string>;
}

function evaluateReplicateGroup(params: EvaluateGroupParams): ReplicateGroupStatistics {
  const {
    rawWells,
    groupLabel,
    role,
    isZeroConcentrationStandard,
    blankMeanToSubtract,
    blankSd,
    blankCount,
    maxCvPercent,
    cvBasis,
    modality,
    maxSignalSaturation,
    claimedWells,
  } = params;

  if (!Array.isArray(rawWells) || rawWells.length === 0) {
    throw new RangeError(`Group "${groupLabel}" must provide at least 1 well reading.`);
  }

  const evaluatedWells: EvaluatedWellReading[] = [];
  const saturatedWellIds: string[] = [];
  const rawSignals: number[] = [];

  for (let i = 0; i < rawWells.length; i += 1) {
    const item = rawWells[i];
    if (!item || typeof item !== "object") {
      throw new TypeError(`Well entry ${i} in "${groupLabel}" must be a { wellId, signal } object.`);
    }
    const coord = parse96WellId(item.wellId);
    const existingOwner = claimedWells.get(coord.wellId);
    if (existingOwner !== undefined) {
      throw new RangeError(
        `Duplicate 96-well assignment: well ${coord.wellId} is claimed by both "${existingOwner}" and "${groupLabel}".`,
      );
    }
    claimedWells.set(coord.wellId, groupLabel);

    if (typeof item.signal !== "number" || !Number.isFinite(item.signal)) {
      throw new RangeError(
        `Signal for well ${coord.wellId} in "${groupLabel}" (${item.signal}) must be a finite number.`,
      );
    }
    if (item.signal < -0.5) {
      throw new RangeError(
        `Unphysical negative optical signal (${item.signal}) at well ${coord.wellId} in "${groupLabel}".`,
      );
    }

    const isSaturated =
      maxSignalSaturation !== undefined && item.signal > maxSignalSaturation;
    if (isSaturated) {
      saturatedWellIds.push(coord.wellId);
    }

    rawSignals.push(item.signal);
    evaluatedWells.push({
      wellId: coord.wellId,
      rowIndex: coord.rowIndex,
      colIndex: coord.colIndex,
      rawSignal: item.signal,
      netSignal: item.signal - blankMeanToSubtract,
      isSaturated,
    });
  }

  const { mean: rawMean, sd: rawSd, count: replicateCount } = computeMeanAndSampleSd(rawSignals);
  const rawCvPercent =
    replicateCount >= 2 && Math.abs(rawMean) > 1e-12 ? (rawSd / Math.abs(rawMean)) * 100 : 0;

  const netMean = rawMean - blankMeanToSubtract;
  const netSd = rawSd;
  const blankSe = blankCount >= 2 ? blankSd / Math.sqrt(blankCount) : 0;
  const netPropagatedSd = Math.hypot(netSd, role === "blank" ? 0 : blankSe);
  const netCvPercent =
    replicateCount >= 2 && Math.abs(netMean) > 1e-12 ? (netSd / Math.abs(netMean)) * 100 : undefined;

  let cvPercent: number;
  if (cvBasis === "raw") {
    cvPercent = rawCvPercent;
  } else if (cvBasis === "net") {
    cvPercent =
      role === "blank" || isZeroConcentrationStandard
        ? rawCvPercent
        : (netCvPercent ?? rawCvPercent);
  } else {
    // "auto": evaluate precision on blank-subtracted net signal when clearly above blank background floor,
    // and fall back to raw signal CV% for blanks, zero-concentration standards, and zero-analyte samples near blank.
    const noiseFloor =
      modality === "colorimetric"
        ? Math.max(3 * blankSd, 0.01)
        : Math.max(3 * blankSd, 0.05 * Math.abs(blankMeanToSubtract), 1e-6);
    if (
      role === "blank" ||
      role === "color_blank" ||
      isZeroConcentrationStandard ||
      Math.abs(netMean) <= noiseFloor ||
      netCvPercent === undefined
    ) {
      cvPercent = rawCvPercent;
    } else {
      cvPercent = netCvPercent;
    }
  }

  const highCvFlag = replicateCount >= 2 && cvPercent > maxCvPercent;
  const outlierWellIds: string[] = [];

  if (highCvFlag) {
    if (replicateCount === 2) {
      outlierWellIds.push(evaluatedWells[0]!.wellId, evaluatedWells[1]!.wellId);
    } else {
      const medianSignal = computeMedian(rawSignals);
      const deviations = evaluatedWells.map((w) => Math.abs(w.rawSignal - medianSignal));
      const maxDev = Math.max(...deviations);
      for (let i = 0; i < evaluatedWells.length; i += 1) {
        if (maxDev > 0 && deviations[i]! >= maxDev - 1e-12) {
          outlierWellIds.push(evaluatedWells[i]!.wellId);
        }
      }
    }
  }

  const isSaturated = saturatedWellIds.length > 0;
  const qcFlags: MicroplateQcFlag[] = [];
  if (highCvFlag) {
    qcFlags.push("HIGH_REPLICATE_CV");
  }
  if (isSaturated) {
    qcFlags.push("SATURATED_OD_REQUIRES_DILUTION");
  }

  return {
    wells: evaluatedWells,
    replicateCount,
    rawMean,
    rawSd,
    rawCvPercent,
    netMean,
    netSd,
    netPropagatedSd,
    netCvPercent,
    cvPercent,
    highCvFlag,
    outlierWellIds,
    isSaturated,
    saturatedWellIds,
    qcFlags,
  };
}

/**
 * Quantifies a 96-well colorimetric or fluorometric microplate assay (`Bradford`, `BCA`, `DNS`, `DPPH`, `ABTS`,
 * `Fluorometric`, `Custom`):
 * 1. Subtracts replicate blank wells (`blankWells`).
 * 2. Audits every replicate group for `CV% > 15%` precision outliers and `OD > 2.5` photometric saturation.
 * 3. Fits `linear`, `quadratic`, or `4pl` calibration standard curves.
 * 4. Back-calculates in-well and dilution-corrected unknown sample concentrations + dilution recommendations.
 * 5. Computes `% radical inhibition` for `DPPH` / `ABTS` radical-scavenging plates.
 */
export function quantifyMicroplateAssay(input: MicroplateAssayInput): MicroplateAssayResult {
  if (!input || typeof input !== "object") {
    throw new TypeError("MicroplateAssayInput must be an object.");
  }
  if (!Array.isArray(input.samples) || input.samples.length === 0) {
    throw new RangeError("At least 1 sample group is required in `samples`.");
  }

  const assayType: MicroplateAssayType = input.assayType ?? "Custom";
  if (!(assayType in ASSAY_PRESET_METADATA)) {
    throw new RangeError(`Unsupported assayType "${assayType}".`);
  }
  const preset = ASSAY_PRESET_METADATA[assayType];

  const options = input.options ?? {};
  const modality: DetectionModality = options.modality ?? preset.modality;
  const wavelengthNm = options.wavelengthNm ?? preset.canonicalWavelengthNm;
  const concentrationUnit = options.concentrationUnit ?? preset.typicalConcentrationUnit;
  const maxCvPercent = options.maxCvPercent ?? DEFAULT_MAX_CV_PERCENT;
  if (!Number.isFinite(maxCvPercent) || !(maxCvPercent > 0)) {
    throw new RangeError(`maxCvPercent (${maxCvPercent}) must be a finite positive percentage (> 0).`);
  }

  const cvBasis: CvCalculationBasis = options.cvBasis ?? "auto";
  const subtractBlank = options.subtractBlank ?? true;

  let maxSignalSaturation: number | undefined;
  if (options.maxSignalSaturation === null) {
    maxSignalSaturation = undefined;
  } else if (options.maxSignalSaturation !== undefined) {
    if (!Number.isFinite(options.maxSignalSaturation) || !(options.maxSignalSaturation > 0)) {
      throw new RangeError(
        `maxSignalSaturation (${options.maxSignalSaturation}) must be a finite positive threshold (> 0) or null.`,
      );
    }
    maxSignalSaturation = options.maxSignalSaturation;
  } else {
    maxSignalSaturation = modality === "colorimetric" ? DEFAULT_MAX_ABSORBANCE_OD : undefined;
  }

  const hasStandards = Array.isArray(input.standards) && input.standards.length > 0;
  const requestedModel: StandardCurveModel =
    options.curveModel ?? (hasStandards ? "linear" : "none");

  if (requestedModel !== "none" && !hasStandards) {
    throw new RangeError(
      `Standard curve model "${requestedModel}" requires non-empty calibration \`standards\`.`,
    );
  }

  const claimedWells = new Map<string, string>();
  const highCvGroupIds: string[] = [];
  const highCvOutlierWellIds: string[] = [];
  const allSaturatedWellIds: string[] = [];
  const plateFlagSet = new Set<MicroplateQcFlag>();
  const warnings: string[] = [];

  const recordGroupQc = (groupId: string, stats: ReplicateGroupStatistics): void => {
    if (stats.highCvFlag) {
      highCvGroupIds.push(groupId);
      plateFlagSet.add("HIGH_REPLICATE_CV");
      for (const wId of stats.outlierWellIds) {
        highCvOutlierWellIds.push(wId);
      }
      warnings.push(
        `Replicate outlier scatter in "${groupId}": CV = ${stats.cvPercent.toFixed(2)}% > ${maxCvPercent}% (discordant well(s): ${stats.outlierWellIds.join(", ")}).`,
      );
    }
    if (stats.isSaturated) {
      plateFlagSet.add("SATURATED_OD_REQUIRES_DILUTION");
      for (const wId of stats.saturatedWellIds) {
        allSaturatedWellIds.push(wId);
      }
      warnings.push(
        `Detector saturation in "${groupId}": well(s) ${stats.saturatedWellIds.join(", ")} exceeded ceiling ${maxSignalSaturation}.`,
      );
    }
  };

  // 1. Evaluate Blank Wells
  let blankSummary: ReplicateGroupStatistics | undefined;
  if (input.blankWells !== undefined && input.blankWells.length > 0) {
    blankSummary = evaluateReplicateGroup({
      rawWells: input.blankWells,
      groupLabel: "Blank",
      role: "blank",
      isZeroConcentrationStandard: false,
      blankMeanToSubtract: 0,
      blankSd: 0,
      blankCount: 0,
      maxCvPercent,
      cvBasis,
      modality,
      maxSignalSaturation,
      claimedWells,
    });
    recordGroupQc("Blank", blankSummary);
  }

  const blankMeanSubtracted = subtractBlank && blankSummary !== undefined ? blankSummary.rawMean : 0;
  const blankSd = blankSummary !== undefined ? blankSummary.rawSd : 0;
  const blankCount = blankSummary !== undefined ? blankSummary.replicateCount : 0;

  // 2. Evaluate Radical Negative-Control Wells (explicit)
  let explicitRadicalControl: ReplicateGroupStatistics | undefined;
  if (input.radicalControlWells !== undefined && input.radicalControlWells.length > 0) {
    explicitRadicalControl = evaluateReplicateGroup({
      rawWells: input.radicalControlWells,
      groupLabel: "RadicalControl",
      role: "control",
      isZeroConcentrationStandard: false,
      blankMeanToSubtract: blankMeanSubtracted,
      blankSd,
      blankCount,
      maxCvPercent,
      cvBasis,
      modality,
      maxSignalSaturation,
      claimedWells,
    });
    recordGroupQc("RadicalControl", explicitRadicalControl);
  }

  // 3. Evaluate Calibration Standards
  const rawStandardStats: Array<{
    readonly label: string;
    readonly concentration: number;
    readonly stats: ReplicateGroupStatistics;
  }> = [];
  const seenStandardConcentrations = new Set<number>();

  if (hasStandards) {
    for (let i = 0; i < input.standards!.length; i += 1) {
      const std = input.standards![i]!;
      if (typeof std.concentration !== "number" || !Number.isFinite(std.concentration) || std.concentration < 0) {
        throw new RangeError(
          `Standard at index ${i} has invalid concentration (${std.concentration}); must be finite and >= 0.`,
        );
      }
      if (seenStandardConcentrations.has(std.concentration)) {
        throw new RangeError(
          `Duplicate standard concentration (${std.concentration} ${concentrationUnit}); group all replicate wells for a concentration into one standard entry.`,
        );
      }
      seenStandardConcentrations.add(std.concentration);

      const label = std.label ?? `Std_${std.concentration}`;
      const stats = evaluateReplicateGroup({
        rawWells: std.wells,
        groupLabel: label,
        role: "standard",
        isZeroConcentrationStandard: std.concentration === 0,
        blankMeanToSubtract: blankMeanSubtracted,
        blankSd,
        blankCount,
        maxCvPercent,
        cvBasis,
        modality,
        maxSignalSaturation,
        claimedWells,
      });
      recordGroupQc(label, stats);
      rawStandardStats.push({ label, concentration: std.concentration, stats });
    }
  }

  // Resolve Radical Control for DPPH / ABTS (or when explicit radicalControlWells are supplied)
  const isRadicalScavenging =
    preset.isRadicalScavenging || explicitRadicalControl !== undefined;
  let radicalControlSummary = explicitRadicalControl;
  if (isRadicalScavenging && radicalControlSummary === undefined) {
    const zeroStd = rawStandardStats.find((s) => s.concentration === 0);
    if (zeroStd !== undefined) {
      radicalControlSummary = zeroStd.stats;
    } else {
      throw new RangeError(
        `${assayType} radical-scavenging assay requires \`radicalControlWells\` or a \`concentration: 0\` uninhibited radical standard to compute % radical inhibition.`,
      );
    }
  }

  if (radicalControlSummary !== undefined && !(radicalControlSummary.netMean > 0)) {
    throw new RangeError(
      `Uninhibited radical control net absorbance (${radicalControlSummary.netMean}) must be > 0 above blank.`,
    );
  }

  // 4. Fit Standard Curve
  let curveEvaluator: InternalCurveEvaluator | undefined;
  if (requestedModel !== "none") {
    const excludeSat = options.excludeSaturatedStandards ?? false;
    const fitStandards = excludeSat
      ? rawStandardStats.filter((s) => !s.stats.isSaturated)
      : rawStandardStats;

    const xs = fitStandards.map((s) => s.concentration);
    const ys = fitStandards.map((s) => s.stats.netMean);

    if (requestedModel === "linear") {
      curveEvaluator = fitLinearCalibration(
        xs,
        ys,
        options.forceLinearThroughOrigin ?? false,
        blankSd,
      );
    } else if (requestedModel === "quadratic") {
      curveEvaluator = fitQuadraticCalibration(xs, ys, blankSd);
      if (curveEvaluator.fit.quadraticParams && !curveEvaluator.fit.quadraticParams.isMonotonicInRange) {
        plateFlagSet.add("NON_MONOTONIC_STANDARD_CURVE");
        warnings.push(
          "Fitted quadratic standard curve exhibits non-monotonic vertex turnover inside the standard concentration range.",
        );
      }
    } else {
      curveEvaluator = fitFourPlCalibration(xs, ys, blankSd);
    }
  }

  const evaluatedStandards: EvaluatedStandardGroup[] = rawStandardStats.map((std) => {
    const predictedNetSignal =
      curveEvaluator !== undefined ? curveEvaluator.predict(std.concentration) : undefined;
    const residualNetSignal =
      predictedNetSignal !== undefined ? std.stats.netMean - predictedNetSignal : undefined;
    const rawBackCalc =
      curveEvaluator !== undefined ? curveEvaluator.invert(std.stats.netMean) : undefined;
    const backCalculatedConcentration =
      rawBackCalc !== undefined ? Math.max(0, rawBackCalc) : undefined;
    const recoveryPercent =
      backCalculatedConcentration !== undefined && std.concentration > 0
        ? (backCalculatedConcentration / std.concentration) * 100
        : undefined;
    const radicalInhibitionPercent =
      radicalControlSummary !== undefined
        ? (1 - std.stats.netMean / radicalControlSummary.netMean) * 100
        : undefined;

    return {
      ...std.stats,
      label: std.label,
      nominalConcentration: std.concentration,
      predictedNetSignal,
      residualNetSignal,
      backCalculatedConcentration,
      recoveryPercent,
      radicalInhibitionPercent,
    };
  });

  // 5. Quantify Unknown Sample Groups
  const seenSampleIds = new Set<string>();
  const sampleIdsRequiringDilution: string[] = [];
  const evaluatedSamples: EvaluatedSampleGroup[] = [];

  for (let i = 0; i < input.samples.length; i += 1) {
    const sample = input.samples[i]!;
    if (typeof sample.sampleId !== "string" || sample.sampleId.trim().length === 0) {
      throw new RangeError(`Sample at index ${i} must have a non-empty string sampleId.`);
    }
    if (seenSampleIds.has(sample.sampleId)) {
      throw new RangeError(`Duplicate sampleId "${sample.sampleId}" in samples.`);
    }
    seenSampleIds.add(sample.sampleId);

    const dilutionFactor = sample.dilutionFactor ?? 1;
    if (typeof dilutionFactor !== "number" || !Number.isFinite(dilutionFactor) || !(dilutionFactor > 0)) {
      throw new RangeError(
        `Sample "${sample.sampleId}" has invalid dilutionFactor (${dilutionFactor}); must be a finite positive number (> 0).`,
      );
    }

    let colorBlankStats: ReplicateGroupStatistics | undefined;
    if (sample.colorBlankWells !== undefined && sample.colorBlankWells.length > 0) {
      colorBlankStats = evaluateReplicateGroup({
        rawWells: sample.colorBlankWells,
        groupLabel: `${sample.sampleId}_ColorBlank`,
        role: "color_blank",
        isZeroConcentrationStandard: false,
        blankMeanToSubtract: 0,
        blankSd: 0,
        blankCount: 0,
        maxCvPercent,
        cvBasis,
        modality,
        maxSignalSaturation,
        claimedWells,
      });
      recordGroupQc(`${sample.sampleId}_ColorBlank`, colorBlankStats);
    }

    const appliedBlankSignal =
      colorBlankStats !== undefined ? colorBlankStats.rawMean : blankMeanSubtracted;
    const appliedBlankSd = colorBlankStats !== undefined ? colorBlankStats.rawSd : blankSd;
    const appliedBlankCount =
      colorBlankStats !== undefined ? colorBlankStats.replicateCount : blankCount;

    const stats = evaluateReplicateGroup({
      rawWells: sample.wells,
      groupLabel: sample.sampleId,
      role: "sample",
      isZeroConcentrationStandard: false,
      blankMeanToSubtract: appliedBlankSignal,
      blankSd: appliedBlankSd,
      blankCount: appliedBlankCount,
      maxCvPercent,
      cvBasis,
      modality,
      maxSignalSaturation,
      claimedWells,
    });
    recordGroupQc(sample.sampleId, stats);

    const sampleFlags: MicroplateQcFlag[] = [...stats.qcFlags];
    let inWellConcentration: number | undefined;
    let dilutionCorrectedConcentration: number | undefined;
    let dilutionCorrectedSd: number | undefined;
    let rangeStatus: SampleRangeStatus;
    let requiresDilution = stats.isSaturated;
    let recommendedAdditionalDilutionFactor: number | undefined;

    if (curveEvaluator === undefined) {
      rangeStatus = stats.isSaturated ? "saturated" : "uncalibrated";
      if (stats.isSaturated) {
        recommendedAdditionalDilutionFactor = 5;
      }
    } else {
      const { fit } = curveEvaluator;
      const yNet = stats.netMean;
      const yAtMaxConc = curveEvaluator.predict(fit.maxStandardConcentration);
      const yAtMinPosConc =
        fit.minPositiveStandardConcentration !== undefined
          ? curveEvaluator.predict(fit.minPositiveStandardConcentration)
          : curveEvaluator.predict(fit.minStandardConcentration);

      if (stats.isSaturated) {
        // Photometric Beer-Lambert saturation (OD > 2.5): detector reading compressed by stray light
        rangeStatus = "saturated";
        requiresDilution = true;
        inWellConcentration = undefined;
        dilutionCorrectedConcentration = undefined;

        const maxRawWell = Math.max(...stats.wells.map((w) => w.rawSignal));
        const targetMidNet = Math.max(
          0.1,
          0.5 * Math.abs(yAtMaxConc) + appliedBlankSignal,
        );
        const rawFold = Math.max(5, maxRawWell / targetMidNet);
        recommendedAdditionalDilutionFactor = choosePracticalDilutionFold(rawFold);
      } else {
        const exceedsUpperStd = fit.isIncreasing
          ? yNet > yAtMaxConc + 1e-12
          : yNet < yAtMaxConc - 1e-12;
        const belowBlank = fit.isIncreasing ? yNet < -1e-12 : false;

        if (belowBlank) {
          rangeStatus = "below_blank";
          sampleFlags.push("BELOW_BLANK_SIGNAL");
          plateFlagSet.add("BELOW_BLANK_SIGNAL");
          inWellConcentration = 0;
          dilutionCorrectedConcentration = 0;
        } else {
          const inverted = curveEvaluator.invert(yNet);

          if (exceedsUpperStd || inverted === undefined) {
            rangeStatus = "above_calibration_range";
            requiresDilution = true;
            sampleFlags.push("ABOVE_UPPER_STANDARD_REQUIRES_DILUTION");
            plateFlagSet.add("ABOVE_UPPER_STANDARD_REQUIRES_DILUTION");

            if (inverted !== undefined && inverted > 0) {
              inWellConcentration = inverted;
              dilutionCorrectedConcentration = inverted * dilutionFactor;
              const targetConc = 0.6 * fit.maxStandardConcentration;
              const rawFold = targetConc > 0 ? inverted / targetConc : 2;
              recommendedAdditionalDilutionFactor = choosePracticalDilutionFold(
                Math.max(2, rawFold),
              );
            } else {
              // Exceeded 4PL asymptote or quadratic parabola vertex
              inWellConcentration = undefined;
              dilutionCorrectedConcentration = undefined;
              const signalFold =
                Math.abs(yAtMaxConc) > 1e-9
                  ? Math.abs(yNet) / (0.5 * Math.abs(yAtMaxConc))
                  : 5;
              recommendedAdditionalDilutionFactor = choosePracticalDilutionFold(
                Math.max(4, signalFold),
              );
            }
          } else if (inverted <= 0) {
            rangeStatus = "below_calibration_range";
            sampleFlags.push("BELOW_LOWER_STANDARD");
            plateFlagSet.add("BELOW_LOWER_STANDARD");
            inWellConcentration = 0;
            dilutionCorrectedConcentration = 0;
          } else {
            const belowMinPos =
              fit.minPositiveStandardConcentration !== undefined &&
              (fit.isIncreasing ? yNet < yAtMinPosConc - 1e-12 : yNet > yAtMinPosConc + 1e-12);
            if (belowMinPos) {
              rangeStatus = "below_calibration_range";
              sampleFlags.push("BELOW_LOWER_STANDARD");
              plateFlagSet.add("BELOW_LOWER_STANDARD");
            } else {
              rangeStatus = "within_range";
            }
            inWellConcentration = inverted;
            dilutionCorrectedConcentration = inverted * dilutionFactor;
          }
        }

        if (
          inWellConcentration !== undefined &&
          inWellConcentration > 0 &&
          stats.replicateCount >= 2
        ) {
          const localSlope = Math.abs(curveEvaluator.derivativeAt(inWellConcentration));
          if (localSlope > 1e-15) {
            dilutionCorrectedSd = (stats.netSd / localSlope) * dilutionFactor;
          }
        }
      }
    }

    if (requiresDilution) {
      sampleIdsRequiringDilution.push(sample.sampleId);
    }

    const suggestedTotalDilutionFactor =
      recommendedAdditionalDilutionFactor !== undefined
        ? dilutionFactor * recommendedAdditionalDilutionFactor
        : undefined;

    let radicalInhibitionPercent: number | undefined;
    let radicalInhibitionSdPercent: number | undefined;
    if (radicalControlSummary !== undefined) {
      radicalInhibitionPercent = (1 - stats.netMean / radicalControlSummary.netMean) * 100;
      radicalInhibitionSdPercent =
        stats.replicateCount >= 2
          ? (stats.netSd / radicalControlSummary.netMean) * 100
          : undefined;
    }

    evaluatedSamples.push({
      ...stats,
      qcFlags: sampleFlags,
      sampleId: sample.sampleId,
      dilutionFactor,
      appliedBlankSignal,
      inWellConcentration,
      dilutionCorrectedConcentration,
      dilutionCorrectedSd,
      rangeStatus,
      requiresDilution,
      recommendedAdditionalDilutionFactor,
      suggestedTotalDilutionFactor,
      radicalInhibitionPercent,
      radicalInhibitionSdPercent,
    });
  }

  return {
    assayType,
    modality,
    wavelengthNm,
    concentrationUnit,
    blankSummary,
    blankMeanSubtracted,
    radicalControlSummary,
    standardCurve: curveEvaluator?.fit,
    standards: evaluatedStandards,
    samples: evaluatedSamples,
    qcSummary: {
      totalWellsAnalyzed: claimedWells.size,
      maxCvThresholdPercent: maxCvPercent,
      maxSaturationThreshold: maxSignalSaturation,
      highCvGroupIds,
      highCvOutlierWellIds,
      saturatedWellIds: allSaturatedWellIds,
      sampleIdsRequiringDilution,
      plateFlags: [...plateFlagSet],
      warnings,
    },
  };
}
