/**
 * 96-Well / 24-Vial High-Throughput Serial Dilution & Stock Pipetting Planner
 *
 * Pure deterministic solution-chemistry & liquid-handling engine for medicinal
 * chemistry, biochemical assays, and high-throughput reaction/dose-response screening:
 *  - Labware geometries: 96-well microplates (A1..H12, 8x12) & 24-vial blocks (A1..D6, 4x6)
 *  - Dilution schemes: 'linear', '2-fold', 'half-log' (10^0.5), '10-fold', and 'custom-geometric'
 *  - Exact volume & molar mass-balance solver (C_in * V_in = C_mix * V_mix) across well-to-well
 *    serial transfer cascades and parallel working-stock dispensing
 *  - Configurable dead-volume overage %, DMSO normalization (constant % v/v vehicle backfill
 *    vs serial co-dilution), and DMSO tolerance auditing (default <= 1.0% v/v)
 *  - Solid-to-stock preparation calculator (mg weighed <-> uL DMSO required at MW & purity)
 *  - RFC-4180 2D plate matrix CSV (A1..H12 / A1..D6) and step-by-step pipetting worklist CSV
 */

export type LabwareFormat = '96-well' | '24-vial';

export type GeometricDilutionScheme = '2-fold' | 'half-log' | '10-fold' | 'custom-geometric';

export type DilutionScheme = 'linear' | GeometricDilutionScheme;

export type LayoutDirection = 'across-columns' | 'down-rows';

export type LinearTransferMode = 'cascade' | 'parallel-stock';

export type WellRole = 'top-stock' | 'serial-dilution' | 'linear-dilution' | 'vehicle-control' | 'empty';

export type WarningSeverity = 'info' | 'warning' | 'error';

export type DilutionWarningCode =
  | 'DMSO_TOLERANCE_EXCEEDED'
  | 'LOW_PIPETTE_VOLUME'
  | 'WELL_CAPACITY_EXCEEDED'
  | 'EDGE_WELL_USED';

export interface WellCoordinate {
  wellId: string;
  row: string;
  rowIndex: number;
  col: number;
  colIndex: number;
  isEdgeWell: boolean;
}

export interface MasterStockPrepInput {
  /** Molecular weight of compound (free base or salt as weighed) in g/mol. */
  molecularWeightGPerMol: number;
  /** Target master stock molarity in mM (mmol/L). */
  targetStockConcentrationMm: number;
  /** Chemical purity in % (0 < purityPercent <= 100). Defaults to 100. */
  purityPercent?: number;
  /** Either provide weighed solid mass in mg to solve required solvent volume (uL)... */
  weighedMassMg?: number;
  /** ...or provide desired stock volume in uL to solve required solid mass (mg). */
  desiredVolumeUl?: number;
}

export interface MasterStockPrepResult {
  molecularWeightGPerMol: number;
  targetStockConcentrationMm: number;
  targetStockConcentrationUm: number;
  purityPercent: number;
  requiredMassMg: number;
  solventVolumeUl: number;
  solventVolumeMl: number;
  pureCompoundMicromoles: number;
}

export interface DmsoToleranceInput {
  /** Master stock concentration in uM. */
  stockConcentrationUm: number;
  /** Desired top concentration in final assay (or plate when assayDilutionFactor = 1) in uM. */
  topAssayConcentrationUm: number;
  /** DMSO percentage (v/v) of the master stock (0..100). Defaults to 100. */
  stockDmsoPercentVv?: number;
  /** Downstream fold dilution from dilution plate into final assay well (>= 1). Defaults to 1. */
  assayDilutionFactor?: number;
  /** Maximum permissible DMSO % (v/v) in final assay well. Defaults to 1.0 (<= 1% v/v). */
  maxDmsoPercentVv?: number;
}

export interface DmsoToleranceAudit {
  passed: boolean;
  toleranceLimitPercentVv: number;
  plateTopDmsoPercentVv: number;
  assayTopDmsoPercentVv: number;
  minimumRequiredStockConcentrationUm: number;
  minimumRequiredStockConcentrationMm: number;
  maximumCompliantTopAssayConcentrationUm: number;
}

export interface CompoundSeriesInput {
  /** Identifier for the compound or test article. */
  compoundId: string;
  /** Master stock concentration in uM (e.g. 10000 for a 10 mM DMSO stock). */
  stockConcentrationUm: number;
  /** Top concentration in uM (final assay concentration, equal to plate concentration when assayDilutionFactor = 1). */
  topConcentrationUm: number;
  /** Master stock DMSO content in % v/v (0..100). Defaults to 100. */
  stockDmsoPercentVv?: number;
  /** Optional bottom concentration in uM for 'linear' scheme (defaults to topConcentrationUm / numPoints). */
  linearBottomConcentrationUm?: number;
  /** Optional molecular weight (g/mol) to compute solid mg required for master stock preparation. */
  molecularWeightGPerMol?: number;
  /** Optional compound purity (%) used when molecularWeightGPerMol is provided. Defaults to 100. */
  purityPercent?: number;
}

export interface HtsSerialDilutionInput {
  /** Labware geometry: '96-well' (A1..H12, 8x12) or '24-vial' (A1..D6, 4x6). Defaults to '96-well'. */
  labwareFormat?: LabwareFormat;
  /** Serial dilution progression scheme. */
  scheme: DilutionScheme;
  /** Custom geometric fold factor (> 1) when scheme === 'custom-geometric'. */
  customDilutionFactor?: number;
  /** Number of non-zero concentration points per series (>= 1). */
  numPoints: number;
  /** Target usable final volume per well/vial in uL (> 0). */
  targetWellVolumeUl: number;
  /** Dead-volume overage percentage (>= 0). Scales retained well & prep volumes by (1 + pct/100). Defaults to 10. */
  deadVolumeOveragePct?: number;
  /** Append a 0 uM vehicle/blank control well at the end of each series. Defaults to false. */
  includeVehicleControl?: boolean;
  /** Backfill diluent with DMSO so all wells (including vehicle control) share constant % v/v DMSO. Defaults to false. */
  normalizeDmso?: boolean;
  /** Optional explicit constant DMSO % v/v target when normalizeDmso is true (must be >= top-well DMSO %). */
  targetNormalizedDmsoPercentVv?: number;
  /** Maximum tolerated DMSO % (v/v) in final assay wells. Defaults to 1.0 (<= 1% v/v). */
  maxDmsoPercentVv?: number;
  /** Downstream fold dilution from this plate into final assay (>= 1). Defaults to 1 (direct 1x plate). */
  assayDilutionFactor?: number;
  /** Discard excess transfer volume from the final dilution well so all wells retain uniform volume. Defaults to true. */
  equalizeFinalWellVolume?: boolean;
  /** Linear dilution execution strategy: step-by-step well 'cascade' or 'parallel-stock'. Defaults to 'cascade'. */
  linearTransferMode?: LinearTransferMode;
  /** Plate traversal direction: 'across-columns' (A1->A12) or 'down-rows' (A1->H1). Defaults to 'across-columns'. */
  direction?: LayoutDirection;
  /** Starting row letter ('A'..'H' for 96-well, 'A'..'D' for 24-vial). Defaults to 'A'. */
  startRow?: string;
  /** Starting 1-based column index (1..12 for 96-well, 1..6 for 24-vial). Defaults to 1. */
  startCol?: number;
  /** Pack consecutive series tightly without starting each series on a fresh row/column. Defaults to false. */
  packSeriesContinuously?: boolean;
  /** Number of replicate series per compound (>= 1). Defaults to 1. */
  replicates?: number;
  /** Minimum reliable pipette transfer volume threshold in uL for warnings. Defaults to 1.0 uL. */
  minPipetteVolumeUl?: number;
  /** Maximum physical liquid capacity of each well/vial in uL. Defaults to 300 (96-well) or 2000 (24-vial). */
  maxContainerVolumeUl?: number;
  /** Optional fixed trough/reservoir floor dead volume in uL added to bulk buffer preparation. Defaults to 0. */
  reservoirDeadVolumeUl?: number;
  /** Emit informational notice when outer perimeter wells of a 96-well plate are used. Defaults to false. */
  warnOnEdgeWells?: boolean;

  /** Multi-compound batch specification; omit when specifying single-compound fields directly below. */
  compounds?: CompoundSeriesInput[];

  /** Single-compound convenience fields (used when `compounds` is omitted). */
  compoundId?: string;
  stockConcentrationUm?: number;
  topConcentrationUm?: number;
  stockDmsoPercentVv?: number;
  linearBottomConcentrationUm?: number;
  molecularWeightGPerMol?: number;
  purityPercent?: number;
}

export interface DilutionTransferStep {
  wellId: string;
  row: string;
  col: number;
  seriesIndex: number;
  compoundId: string;
  replicate: number;
  stepIndex: number;
  role: Exclude<WellRole, 'empty'>;
  sourceLabel: string;
  stepDilutionFactor: number;
  cumulativeDilutionFromStock: number;
  targetAssayConcentrationUm: number;
  targetPlateConcentrationUm: number;
  achievedPlateConcentrationUm: number;
  achievedAssayConcentrationUm: number;
  transferInVolumeUl: number;
  preFillBufferVolumeUl: number;
  preFillDmsoBackfillVolumeUl: number;
  preFillTotalDiluentVolumeUl: number;
  mixedVolumeBeforeTransferOutUl: number;
  transferOutVolumeUl: number;
  discardVolumeUl: number;
  retainedWellVolumeUl: number;
  plateDmsoPercentVv: number;
  assayDmsoPercentVv: number;
  dmsoCompliant: boolean;
}

export interface WorkingStockRecipe {
  label: string;
  compoundId: string;
  concentrationUm: number;
  dmsoPercentVv: number;
  netDispensedVolumeUl: number;
  totalPreparedVolumeUl: number;
  masterStockVolumeUl: number;
  bufferVolumeUl: number;
  dmsoBackfillVolumeUl: number;
}

export interface CompoundStockSummary {
  compoundId: string;
  replicates: number;
  stockConcentrationUm: number;
  stockDmsoPercentVv: number;
  totalMasterStockDispensedUl: number;
  recommendedMasterStockVialVolumeUl: number;
  requiredSolidMassMg: number | null;
  dmsoAudit: DmsoToleranceAudit;
  workingStockRecipe: WorkingStockRecipe | null;
}

export interface PlateWellCell {
  wellId: string;
  row: string;
  rowIndex: number;
  col: number;
  colIndex: number;
  occupied: boolean;
  role: WellRole;
  compoundId: string | null;
  replicate: number | null;
  stepIndex: number | null;
  plateConcentrationUm: number;
  assayConcentrationUm: number;
  plateDmsoPercentVv: number;
  assayDmsoPercentVv: number;
  retainedVolumeUl: number;
}

export interface HtsDilutionWarning {
  code: DilutionWarningCode;
  severity: WarningSeverity;
  message: string;
  compoundId?: string;
  wellId?: string;
}

export interface BulkReagentTotals {
  targetWellVolumeUl: number;
  retainedWellVolumePerWellUl: number;
  deadVolumeOveragePct: number;
  overageMultiplier: number;
  totalBaseBufferDispensedUl: number;
  recommendedBaseBufferPrepUl: number;
  totalDmsoBackfillDispensedUl: number;
  recommendedDmsoBackfillPrepUl: number;
  totalMasterStockDispensedUl: number;
  totalDiscardedVolumeUl: number;
}

export interface HtsDmsoComplianceSummary {
  passed: boolean;
  toleranceLimitPercentVv: number;
  maxObservedPlateDmsoPercentVv: number;
  maxObservedAssayDmsoPercentVv: number;
  violatingWells: string[];
}

export interface HtsSerialDilutionPlan {
  labwareFormat: LabwareFormat;
  numRows: number;
  numCols: number;
  totalCapacity: number;
  occupiedWellCount: number;
  emptyWellCount: number;
  scheme: DilutionScheme;
  nominalDilutionFactor: number | null;
  direction: LayoutDirection;
  normalizeDmso: boolean;
  assayDilutionFactor: number;
  steps: DilutionTransferStep[];
  compoundSummaries: CompoundStockSummary[];
  reagentTotals: BulkReagentTotals;
  dmsoCompliance: HtsDmsoComplianceSummary;
  warnings: HtsDilutionWarning[];
  plateGrid: PlateWellCell[][];
  wellMap: Record<string, PlateWellCell>;
  plateLayoutCsv: string;
  pipettingWorklistCsv: string;
}

const LABWARE_DIMENSIONS: Record<
  LabwareFormat,
  { rows: readonly string[]; numRows: number; numCols: number; defaultMaxVolumeUl: number }
> = {
  '96-well': {
    rows: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'],
    numRows: 8,
    numCols: 12,
    defaultMaxVolumeUl: 300,
  },
  '24-vial': {
    rows: ['A', 'B', 'C', 'D'],
    numRows: 4,
    numCols: 6,
    defaultMaxVolumeUl: 2000,
  },
};

const FLOAT_TOL = 1e-9;

function assertFinitePositive(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite number > 0 (received ${value}).`);
  }
}

function assertFiniteNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0 (received ${value}).`);
  }
}

function clampTinyZero(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value;
}

function formatConcLabel(concUm: number): string {
  if (concUm === 0) return '0 uM';
  const abs = Math.abs(concUm);
  if (abs >= 100) return `${Number(concUm.toFixed(2))} uM`;
  if (abs >= 1) return `${Number(concUm.toFixed(4))} uM`;
  if (abs >= 1e-3) return `${Number(concUm.toPrecision(4))} uM`;
  return `${concUm.toExponential(3)} uM`;
}

function formatCsvNum(value: number, decimals = 4): string {
  const cleaned = clampTinyZero(value);
  if (cleaned === 0) return '0';
  return Number(cleaned.toFixed(decimals)).toString();
}

function escapeCsvCell(value: string | number | boolean): string {
  const text = String(value);
  if (text.includes(',') || text.includes('"') || text.includes('\n') || text.includes('\r')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Returns the exact single-step dilution factor for geometric serial dilution schemes.
 */
export function getSchemeDilutionFactor(
  scheme: GeometricDilutionScheme,
  customDilutionFactor?: number,
): number {
  switch (scheme) {
    case '2-fold':
      return 2;
    case 'half-log':
      return Math.sqrt(10); // 10^0.5 = 3.1622776601683795
    case '10-fold':
      return 10;
    case 'custom-geometric': {
      if (
        customDilutionFactor === undefined ||
        !Number.isFinite(customDilutionFactor) ||
        customDilutionFactor <= 1
      ) {
        throw new RangeError(
          `customDilutionFactor must be a finite number > 1 when scheme is 'custom-geometric' (received ${customDilutionFactor}).`,
        );
      }
      return customDilutionFactor;
    }
  }
}

/**
 * Formats 0-based (rowIndex, colIndex) into standard alphanumeric plate coordinate ('A1'..'H12').
 */
export function formatWellCoordinate(
  rowIndex: number,
  colIndex: number,
  format: LabwareFormat = '96-well',
): string {
  const spec = LABWARE_DIMENSIONS[format];
  if (
    !Number.isInteger(rowIndex) ||
    rowIndex < 0 ||
    rowIndex >= spec.numRows ||
    !Number.isInteger(colIndex) ||
    colIndex < 0 ||
    colIndex >= spec.numCols
  ) {
    throw new RangeError(
      `Coordinate indices (${rowIndex}, ${colIndex}) out of bounds for ${format} (${spec.numRows}x${spec.numCols}).`,
    );
  }
  return `${spec.rows[rowIndex]}${colIndex + 1}`;
}

/**
 * Parses an alphanumeric well/vial coordinate (e.g. 'A1', 'H12', 'D6') and validates bounds.
 */
export function parseWellCoordinate(
  wellId: string,
  format: LabwareFormat = '96-well',
): WellCoordinate {
  const spec = LABWARE_DIMENSIONS[format];
  const trimmed = wellId.trim().toUpperCase();
  const match = /^([A-Z])(\d{1,2})$/.exec(trimmed);
  if (!match) {
    throw new RangeError(`Invalid well coordinate '${wellId}'. Expected format like 'A1'..'H12'.`);
  }
  const row = match[1];
  const col = Number(match[2]);
  const rowIndex = spec.rows.indexOf(row);
  const colIndex = col - 1;
  if (rowIndex === -1 || colIndex < 0 || colIndex >= spec.numCols) {
    const maxCoord = `${spec.rows[spec.numRows - 1]}${spec.numCols}`;
    throw new RangeError(
      `Well coordinate '${wellId}' is outside ${format} bounds (A1..${maxCoord}).`,
    );
  }
  const isEdgeWell =
    rowIndex === 0 ||
    rowIndex === spec.numRows - 1 ||
    colIndex === 0 ||
    colIndex === spec.numCols - 1;

  return {
    wellId: `${row}${col}`,
    row,
    rowIndex,
    col,
    colIndex,
    isEdgeWell,
  };
}

/**
 * Lists all labware coordinates in row-major order ('A1'..'H12' for 96-well, 'A1'..'D6' for 24-vial).
 */
export function listLabwareCoordinates(format: LabwareFormat = '96-well'): string[] {
  const spec = LABWARE_DIMENSIONS[format];
  const coords: string[] = [];
  for (let r = 0; r < spec.numRows; r++) {
    for (let c = 0; c < spec.numCols; c++) {
      coords.push(`${spec.rows[r]}${c + 1}`);
    }
  }
  return coords;
}

/**
 * Bench solid-to-DMSO master stock preparation solver:
 *  - Given weighedMassMg -> computes exact solventVolumeUl to hit targetStockConcentrationMm
 *  - Given desiredVolumeUl -> computes exact requiredMassMg to weigh
 */
export function planMasterStockPreparation(input: MasterStockPrepInput): MasterStockPrepResult {
  assertFinitePositive(input.molecularWeightGPerMol, 'molecularWeightGPerMol');
  assertFinitePositive(input.targetStockConcentrationMm, 'targetStockConcentrationMm');
  const purityPercent = input.purityPercent ?? 100;
  if (!Number.isFinite(purityPercent) || purityPercent <= 0 || purityPercent > 100) {
    throw new RangeError(`purityPercent must be in (0, 100] (received ${purityPercent}).`);
  }
  const hasMass = input.weighedMassMg !== undefined;
  const hasVolume = input.desiredVolumeUl !== undefined;
  if (hasMass === hasVolume) {
    throw new Error(
      'Provide exactly one of weighedMassMg or desiredVolumeUl in planMasterStockPreparation.',
    );
  }

  const purityFraction = purityPercent / 100;
  let requiredMassMg: number;
  let solventVolumeUl: number;

  if (input.weighedMassMg !== undefined) {
    assertFinitePositive(input.weighedMassMg, 'weighedMassMg');
    requiredMassMg = input.weighedMassMg;
    // n (umol) = (mass_mg * 1e-3 g/mg * purity / MW) * 1e6 umol/mol = mass_mg * purity * 1e3 / MW
    // C (mM) = umol / mL = (umol * 1e3) / uL  =>  V (uL) = (mass_mg * purity * 1e6) / (MW * C_mM)
    solventVolumeUl =
      (requiredMassMg * purityFraction * 1e6) /
      (input.molecularWeightGPerMol * input.targetStockConcentrationMm);
  } else {
    assertFinitePositive(input.desiredVolumeUl!, 'desiredVolumeUl');
    solventVolumeUl = input.desiredVolumeUl!;
    requiredMassMg =
      (input.targetStockConcentrationMm * solventVolumeUl * input.molecularWeightGPerMol) /
      (1e6 * purityFraction);
  }

  const pureCompoundMicromoles =
    (requiredMassMg * purityFraction * 1e3) / input.molecularWeightGPerMol;

  return {
    molecularWeightGPerMol: input.molecularWeightGPerMol,
    targetStockConcentrationMm: input.targetStockConcentrationMm,
    targetStockConcentrationUm: input.targetStockConcentrationMm * 1000,
    purityPercent,
    requiredMassMg,
    solventVolumeUl,
    solventVolumeMl: solventVolumeUl / 1000,
    pureCompoundMicromoles,
  };
}

/**
 * Audits final-assay DMSO v/v percentage against tolerance threshold (default <= 1.0% v/v).
 */
export function evaluateDmsoTolerance(input: DmsoToleranceInput): DmsoToleranceAudit {
  assertFinitePositive(input.stockConcentrationUm, 'stockConcentrationUm');
  assertFinitePositive(input.topAssayConcentrationUm, 'topAssayConcentrationUm');
  const stockDmsoPercentVv = input.stockDmsoPercentVv ?? 100;
  if (!Number.isFinite(stockDmsoPercentVv) || stockDmsoPercentVv < 0 || stockDmsoPercentVv > 100) {
    throw new RangeError(
      `stockDmsoPercentVv must be in [0, 100] (received ${stockDmsoPercentVv}).`,
    );
  }
  const assayDilutionFactor = input.assayDilutionFactor ?? 1;
  if (!Number.isFinite(assayDilutionFactor) || assayDilutionFactor < 1) {
    throw new RangeError(`assayDilutionFactor must be >= 1 (received ${assayDilutionFactor}).`);
  }
  const maxDmsoPercentVv = input.maxDmsoPercentVv ?? 1.0;
  assertFiniteNonNegative(maxDmsoPercentVv, 'maxDmsoPercentVv');

  const plateTopConcUm = input.topAssayConcentrationUm * assayDilutionFactor;
  if (plateTopConcUm > input.stockConcentrationUm + FLOAT_TOL) {
    throw new RangeError(
      `Required plate top concentration (${plateTopConcUm} uM) exceeds stockConcentrationUm (${input.stockConcentrationUm} uM).`,
    );
  }

  const plateTopDmsoPercentVv = stockDmsoPercentVv * (plateTopConcUm / input.stockConcentrationUm);
  const assayTopDmsoPercentVv = plateTopDmsoPercentVv / assayDilutionFactor;
  const passed = assayTopDmsoPercentVv <= maxDmsoPercentVv + FLOAT_TOL;

  const minimumRequiredStockConcentrationUm =
    stockDmsoPercentVv === 0
      ? plateTopConcUm
      : maxDmsoPercentVv === 0
        ? Number.POSITIVE_INFINITY
        : Math.max(
            plateTopConcUm,
            (input.topAssayConcentrationUm * stockDmsoPercentVv) / maxDmsoPercentVv,
          );

  const maximumCompliantTopAssayConcentrationUm =
    stockDmsoPercentVv === 0
      ? input.stockConcentrationUm / assayDilutionFactor
      : Math.min(
          input.stockConcentrationUm / assayDilutionFactor,
          (input.stockConcentrationUm * maxDmsoPercentVv) / stockDmsoPercentVv,
        );

  return {
    passed,
    toleranceLimitPercentVv: maxDmsoPercentVv,
    plateTopDmsoPercentVv,
    assayTopDmsoPercentVv,
    minimumRequiredStockConcentrationUm,
    minimumRequiredStockConcentrationMm: minimumRequiredStockConcentrationUm / 1000,
    maximumCompliantTopAssayConcentrationUm,
  };
}

function buildTargetAssayConcentrations(
  scheme: DilutionScheme,
  topConcUm: number,
  numPoints: number,
  linearBottomConcUm?: number,
  customDilutionFactor?: number,
): number[] {
  if (numPoints === 1) {
    if (
      scheme === 'linear' &&
      linearBottomConcUm !== undefined &&
      Math.abs(linearBottomConcUm - topConcUm) > FLOAT_TOL
    ) {
      throw new RangeError(
        `When numPoints === 1, linearBottomConcentrationUm (${linearBottomConcUm}) must equal topConcentrationUm (${topConcUm}) if provided.`,
      );
    }
    return [topConcUm];
  }

  const concs: number[] = [];
  if (scheme === 'linear') {
    const bottom = linearBottomConcUm ?? topConcUm / numPoints;
    if (!Number.isFinite(bottom) || bottom <= 0 || bottom >= topConcUm) {
      throw new RangeError(
        `linearBottomConcentrationUm must satisfy 0 < bottom < topConcentrationUm (${topConcUm} uM); received ${bottom}. Use includeVehicleControl: true for a 0 uM blank well.`,
      );
    }
    const step = (topConcUm - bottom) / (numPoints - 1);
    for (let k = 0; k < numPoints; k++) {
      concs.push(k === numPoints - 1 ? bottom : topConcUm - k * step);
    }
    return concs;
  }

  if (scheme === '2-fold') {
    for (let k = 0; k < numPoints; k++) {
      concs.push(topConcUm / Math.pow(2, k));
    }
    return concs;
  }

  if (scheme === 'half-log') {
    // Exact powers 10^(0.5 * k) ensure even steps land cleanly on exact decades (10^1, 10^2, ...)
    for (let k = 0; k < numPoints; k++) {
      concs.push(topConcUm / Math.pow(10, 0.5 * k));
    }
    return concs;
  }

  if (scheme === '10-fold') {
    for (let k = 0; k < numPoints; k++) {
      concs.push(topConcUm / Math.pow(10, k));
    }
    return concs;
  }

  const df = getSchemeDilutionFactor('custom-geometric', customDilutionFactor);
  for (let k = 0; k < numPoints; k++) {
    concs.push(topConcUm / Math.pow(df, k));
  }
  return concs;
}

function assignSeriesCoordinates(
  format: LabwareFormat,
  direction: LayoutDirection,
  startRow: string,
  startCol: number,
  totalSeriesCount: number,
  pointsPerSeries: number,
  packSeriesContinuously: boolean,
): WellCoordinate[][] {
  const spec = LABWARE_DIMENSIONS[format];
  const startCoord = parseWellCoordinate(`${startRow}${startCol}`, format);
  const startRowIdx = startCoord.rowIndex;
  const startColIdx = startCoord.colIndex;

  const assignments: WellCoordinate[][] = [];

  if (direction === 'across-columns') {
    const availColsInFirstSpan = spec.numCols - startColIdx;
    if (!packSeriesContinuously && pointsPerSeries <= availColsInFirstSpan) {
      if (startRowIdx + totalSeriesCount > spec.numRows) {
        throw new RangeError(
          `Requested ${totalSeriesCount} series of ${pointsPerSeries} wells starting at ${startCoord.wellId}, exceeding ${format} row capacity (${spec.numRows} rows).`,
        );
      }
      for (let s = 0; s < totalSeriesCount; s++) {
        const r = startRowIdx + s;
        const seriesCoords: WellCoordinate[] = [];
        for (let j = 0; j < pointsPerSeries; j++) {
          const c = startColIdx + j;
          seriesCoords.push(parseWellCoordinate(formatWellCoordinate(r, c, format), format));
        }
        assignments.push(seriesCoords);
      }
      return assignments;
    }

    // Wrap across rows starting from startCoord; unless packSeriesContinuously is set, start each new series on a fresh row
    let curRow = startRowIdx;
    let curCol = startColIdx;
    for (let s = 0; s < totalSeriesCount; s++) {
      if (s > 0 && !packSeriesContinuously && curCol !== startColIdx) {
        curRow += 1;
        curCol = startColIdx;
      }
      const seriesCoords: WellCoordinate[] = [];
      for (let j = 0; j < pointsPerSeries; j++) {
        if (curRow >= spec.numRows) {
          throw new RangeError(
            `Requested layout (${totalSeriesCount} series x ${pointsPerSeries} wells) exceeds ${format} capacity (${spec.numRows * spec.numCols} positions) starting at ${startCoord.wellId}.`,
          );
        }
        seriesCoords.push(parseWellCoordinate(formatWellCoordinate(curRow, curCol, format), format));
        curCol += 1;
        if (curCol >= spec.numCols) {
          curRow += 1;
          curCol = 0;
        }
      }
      assignments.push(seriesCoords);
    }
    return assignments;
  }

  // direction === 'down-rows'
  const availRowsInFirstSpan = spec.numRows - startRowIdx;
  if (!packSeriesContinuously && pointsPerSeries <= availRowsInFirstSpan) {
    if (startColIdx + totalSeriesCount > spec.numCols) {
      throw new RangeError(
        `Requested ${totalSeriesCount} series of ${pointsPerSeries} wells starting at ${startCoord.wellId}, exceeding ${format} column capacity (${spec.numCols} columns).`,
      );
    }
    for (let s = 0; s < totalSeriesCount; s++) {
      const c = startColIdx + s;
      const seriesCoords: WellCoordinate[] = [];
      for (let j = 0; j < pointsPerSeries; j++) {
        const r = startRowIdx + j;
        seriesCoords.push(parseWellCoordinate(formatWellCoordinate(r, c, format), format));
      }
      assignments.push(seriesCoords);
    }
    return assignments;
  }

  let curCol = startColIdx;
  let curRow = startRowIdx;
  for (let s = 0; s < totalSeriesCount; s++) {
    if (s > 0 && !packSeriesContinuously && curRow !== startRowIdx) {
      curCol += 1;
      curRow = startRowIdx;
    }
    const seriesCoords: WellCoordinate[] = [];
    for (let j = 0; j < pointsPerSeries; j++) {
      if (curCol >= spec.numCols) {
        throw new RangeError(
          `Requested layout (${totalSeriesCount} series x ${pointsPerSeries} wells) exceeds ${format} capacity (${spec.numRows * spec.numCols} positions) starting at ${startCoord.wellId}.`,
        );
      }
      seriesCoords.push(parseWellCoordinate(formatWellCoordinate(curRow, curCol, format), format));
      curRow += 1;
      if (curRow >= spec.numRows) {
        curCol += 1;
        curRow = 0;
      }
    }
    assignments.push(seriesCoords);
  }
  return assignments;
}

/**
 * Generates a complete, mass-balanced 96-well or 24-vial serial dilution & stock pipetting plan,
 * including DMSO tolerance verification and RFC-4180 plate layout & pipetting worklist CSVs.
 */
export function planHtsSerialDilution(input: HtsSerialDilutionInput): HtsSerialDilutionPlan {
  const labwareFormat: LabwareFormat = input.labwareFormat ?? '96-well';
  const spec = LABWARE_DIMENSIONS[labwareFormat];

  if (!Number.isInteger(input.numPoints) || input.numPoints < 1) {
    throw new RangeError(`numPoints must be an integer >= 1 (received ${input.numPoints}).`);
  }
  assertFinitePositive(input.targetWellVolumeUl, 'targetWellVolumeUl');

  const deadVolumeOveragePct = input.deadVolumeOveragePct ?? 10;
  assertFiniteNonNegative(deadVolumeOveragePct, 'deadVolumeOveragePct');
  const overageMultiplier = 1 + deadVolumeOveragePct / 100;
  const retainedWellVolumeUl = input.targetWellVolumeUl * overageMultiplier;

  const includeVehicleControl = input.includeVehicleControl ?? false;
  const normalizeDmso = input.normalizeDmso ?? false;
  const maxDmsoPercentVv = input.maxDmsoPercentVv ?? 1.0;
  assertFiniteNonNegative(maxDmsoPercentVv, 'maxDmsoPercentVv');

  const assayDilutionFactor = input.assayDilutionFactor ?? 1;
  if (!Number.isFinite(assayDilutionFactor) || assayDilutionFactor < 1) {
    throw new RangeError(`assayDilutionFactor must be >= 1 (received ${assayDilutionFactor}).`);
  }

  const equalizeFinalWellVolume = input.equalizeFinalWellVolume ?? true;
  const linearTransferMode: LinearTransferMode = input.linearTransferMode ?? 'cascade';
  const direction: LayoutDirection = input.direction ?? 'across-columns';
  const startRow = (input.startRow ?? 'A').trim().toUpperCase();
  const startCol = input.startCol ?? 1;
  const packSeriesContinuously = input.packSeriesContinuously ?? false;
  const replicates = input.replicates ?? 1;
  if (!Number.isInteger(replicates) || replicates < 1) {
    throw new RangeError(`replicates must be an integer >= 1 (received ${replicates}).`);
  }

  const minPipetteVolumeUl = input.minPipetteVolumeUl ?? 1.0;
  assertFiniteNonNegative(minPipetteVolumeUl, 'minPipetteVolumeUl');

  const maxContainerVolumeUl = input.maxContainerVolumeUl ?? spec.defaultMaxVolumeUl;
  assertFinitePositive(maxContainerVolumeUl, 'maxContainerVolumeUl');

  const reservoirDeadVolumeUl = input.reservoirDeadVolumeUl ?? 0;
  assertFiniteNonNegative(reservoirDeadVolumeUl, 'reservoirDeadVolumeUl');
  const warnOnEdgeWells = input.warnOnEdgeWells ?? false;

  const compounds: CompoundSeriesInput[] =
    input.compounds && input.compounds.length > 0
      ? input.compounds
      : (() => {
          if (
            input.stockConcentrationUm === undefined ||
            input.topConcentrationUm === undefined
          ) {
            throw new Error(
              'Provide either compounds: [...] or top-level stockConcentrationUm and topConcentrationUm.',
            );
          }
          return [
            {
              compoundId: input.compoundId ?? 'CMPD-1',
              stockConcentrationUm: input.stockConcentrationUm,
              topConcentrationUm: input.topConcentrationUm,
              stockDmsoPercentVv: input.stockDmsoPercentVv,
              linearBottomConcentrationUm: input.linearBottomConcentrationUm,
              molecularWeightGPerMol: input.molecularWeightGPerMol,
              purityPercent: input.purityPercent,
            },
          ];
        })();

  const nominalDilutionFactor: number | null =
    input.scheme === 'linear'
      ? null
      : getSchemeDilutionFactor(input.scheme, input.customDilutionFactor);

  const pointsPerSeries = input.numPoints + (includeVehicleControl ? 1 : 0);
  const totalSeriesCount = compounds.length * replicates;
  const coordinateTable = assignSeriesCoordinates(
    labwareFormat,
    direction,
    startRow,
    startCol,
    totalSeriesCount,
    pointsPerSeries,
    packSeriesContinuously,
  );

  const steps: DilutionTransferStep[] = [];
  const compoundSummaries: CompoundStockSummary[] = [];
  const warnings: HtsDilutionWarning[] = [];

  let totalBaseBufferDispensedUl = 0;
  let totalDmsoBackfillDispensedUl = 0;
  let totalMasterStockDispensedUl = 0;
  let totalDiscardedVolumeUl = 0;

  let globalSeriesIdx = 0;

  for (const compound of compounds) {
    const compoundId = compound.compoundId.trim() || 'CMPD';
    assertFinitePositive(
      compound.stockConcentrationUm,
      `stockConcentrationUm (${compoundId})`,
    );
    assertFinitePositive(compound.topConcentrationUm, `topConcentrationUm (${compoundId})`);
    const stockDmsoPct = compound.stockDmsoPercentVv ?? 100;
    if (!Number.isFinite(stockDmsoPct) || stockDmsoPct < 0 || stockDmsoPct > 100) {
      throw new RangeError(
        `stockDmsoPercentVv for ${compoundId} must be in [0, 100] (received ${stockDmsoPct}).`,
      );
    }

    const dmsoAudit = evaluateDmsoTolerance({
      stockConcentrationUm: compound.stockConcentrationUm,
      topAssayConcentrationUm: compound.topConcentrationUm,
      stockDmsoPercentVv: stockDmsoPct,
      assayDilutionFactor,
      maxDmsoPercentVv,
    });

    const targetAssayConcs = buildTargetAssayConcentrations(
      input.scheme,
      compound.topConcentrationUm,
      input.numPoints,
      compound.linearBottomConcentrationUm,
      input.customDilutionFactor,
    );
    const targetPlateConcs = targetAssayConcs.map((c) => c * assayDilutionFactor);
    const topPlateConcUm = targetPlateConcs[0];
    const intrinsicTopPlateDmsoPct =
      stockDmsoPct * (topPlateConcUm / compound.stockConcentrationUm);

    let normalizedPlateDmsoPct = intrinsicTopPlateDmsoPct;
    if (normalizeDmso && input.targetNormalizedDmsoPercentVv !== undefined) {
      const requestedPlateDmsoPct = input.targetNormalizedDmsoPercentVv * assayDilutionFactor;
      if (requestedPlateDmsoPct + FLOAT_TOL < intrinsicTopPlateDmsoPct) {
        throw new RangeError(
          `targetNormalizedDmsoPercentVv (${input.targetNormalizedDmsoPercentVv}% assay / ${requestedPlateDmsoPct}% plate) cannot be lower than intrinsic top-well DMSO (${intrinsicTopPlateDmsoPct / assayDilutionFactor}% assay) for ${compoundId}.`,
        );
      }
      if (requestedPlateDmsoPct > 100 + FLOAT_TOL) {
        throw new RangeError(
          `Normalized plate DMSO percentage (${requestedPlateDmsoPct}%) cannot exceed 100%.`,
        );
      }
      normalizedPlateDmsoPct = requestedPlateDmsoPct;
    }

    let compoundMasterStockDispensedUl = 0;
    let workingStockRecipe: WorkingStockRecipe | null = null;
    const useParallelWorkingStock =
      input.scheme === 'linear' && linearTransferMode === 'parallel-stock';
    const workingStockLabel = `WORKING_STOCK:${compoundId}`;

    if (useParallelWorkingStock) {
      // Sum working stock dispensed across all points & replicates, then prepare tube with overageMultiplier
      const perRepDispensedWorkingUl = targetPlateConcs.reduce(
        (acc, cPlate) => acc + retainedWellVolumeUl * (cPlate / topPlateConcUm),
        0,
      );
      const netDispensedVolumeUl = perRepDispensedWorkingUl * replicates;
      const totalPreparedVolumeUl = netDispensedVolumeUl * overageMultiplier;
      const masterStockVolumeUl =
        totalPreparedVolumeUl * (topPlateConcUm / compound.stockConcentrationUm);
      const dmsoFromStockUl = masterStockVolumeUl * (stockDmsoPct / 100);
      const desiredDmsoUl = normalizeDmso
        ? totalPreparedVolumeUl * (normalizedPlateDmsoPct / 100)
        : dmsoFromStockUl;
      const dmsoBackfillVolumeUl = clampTinyZero(desiredDmsoUl - dmsoFromStockUl);
      const bufferVolumeUl = clampTinyZero(
        totalPreparedVolumeUl - masterStockVolumeUl - dmsoBackfillVolumeUl,
      );
      const workingDmsoPct = normalizeDmso ? normalizedPlateDmsoPct : intrinsicTopPlateDmsoPct;

      workingStockRecipe = {
        label: workingStockLabel,
        compoundId,
        concentrationUm: topPlateConcUm,
        dmsoPercentVv: workingDmsoPct,
        netDispensedVolumeUl,
        totalPreparedVolumeUl,
        masterStockVolumeUl,
        bufferVolumeUl,
        dmsoBackfillVolumeUl,
      };

      compoundMasterStockDispensedUl += masterStockVolumeUl;
      totalMasterStockDispensedUl += masterStockVolumeUl;
      totalBaseBufferDispensedUl += bufferVolumeUl;
      totalDmsoBackfillDispensedUl += dmsoBackfillVolumeUl;

      if (masterStockVolumeUl > 0 && masterStockVolumeUl < minPipetteVolumeUl - FLOAT_TOL) {
        warnings.push({
          code: 'LOW_PIPETTE_VOLUME',
          severity: 'warning',
          compoundId,
          message: `Working stock '${workingStockLabel}' requires ${masterStockVolumeUl.toFixed(3)} uL of master stock (< ${minPipetteVolumeUl} uL threshold). Consider an intermediate pre-dilution.`,
        });
      }
    }

    for (let rep = 1; rep <= replicates; rep++) {
      const seriesCoords = coordinateTable[globalSeriesIdx];
      const N = input.numPoints;

      if (useParallelWorkingStock && workingStockRecipe !== null) {
        for (let k = 0; k < N; k++) {
          const coord = seriesCoords[k];
          const cPlate = targetPlateConcs[k];
          const cAssay = targetAssayConcs[k];
          const transferInUl = clampTinyZero(retainedWellVolumeUl * (cPlate / topPlateConcUm));
          const diluentTotalUl = clampTinyZero(retainedWellVolumeUl - transferInUl);

          const preFillDmsoBackfillUl = normalizeDmso
            ? clampTinyZero(diluentTotalUl * (normalizedPlateDmsoPct / 100))
            : 0;
          const preFillBufferUl = clampTinyZero(diluentTotalUl - preFillDmsoBackfillUl);

          const mixedVolUl = transferInUl + diluentTotalUl;
          const achievedPlateConcUm =
            workingStockRecipe.concentrationUm * (transferInUl / mixedVolUl);
          const achievedAssayConcUm = achievedPlateConcUm / assayDilutionFactor;

          const dmsoVolumeInWellUl =
            transferInUl * (workingStockRecipe.dmsoPercentVv / 100) + preFillDmsoBackfillUl;
          const plateDmsoPct = (dmsoVolumeInWellUl / mixedVolUl) * 100;
          const assayDmsoPct = plateDmsoPct / assayDilutionFactor;
          const dmsoCompliant = assayDmsoPct <= maxDmsoPercentVv + FLOAT_TOL;

          totalBaseBufferDispensedUl += preFillBufferUl;
          totalDmsoBackfillDispensedUl += preFillDmsoBackfillUl;

          const step: DilutionTransferStep = {
            wellId: coord.wellId,
            row: coord.row,
            col: coord.col,
            seriesIndex: globalSeriesIdx,
            compoundId,
            replicate: rep,
            stepIndex: k,
            role: 'linear-dilution',
            sourceLabel: workingStockLabel,
            stepDilutionFactor: k === 0 ? 1 : targetPlateConcs[k - 1] / cPlate,
            cumulativeDilutionFromStock: compound.stockConcentrationUm / achievedPlateConcUm,
            targetAssayConcentrationUm: cAssay,
            targetPlateConcentrationUm: cPlate,
            achievedPlateConcentrationUm: achievedPlateConcUm,
            achievedAssayConcentrationUm: achievedAssayConcUm,
            transferInVolumeUl: transferInUl,
            preFillBufferVolumeUl: preFillBufferUl,
            preFillDmsoBackfillVolumeUl: preFillDmsoBackfillUl,
            preFillTotalDiluentVolumeUl: diluentTotalUl,
            mixedVolumeBeforeTransferOutUl: mixedVolUl,
            transferOutVolumeUl: 0,
            discardVolumeUl: 0,
            retainedWellVolumeUl,
            plateDmsoPercentVv: plateDmsoPct,
            assayDmsoPercentVv: assayDmsoPct,
            dmsoCompliant,
          };
          steps.push(step);
          collectStepWarnings(
            step,
            coord.isEdgeWell,
            maxDmsoPercentVv,
            minPipetteVolumeUl,
            maxContainerVolumeUl,
            warnOnEdgeWells,
            warnings,
          );
        }
      } else {
        // Exact backward recurrence solving well-to-well serial transfer cascade (handles BOTH geometric & linear!)
        const mixedVols = new Array<number>(N).fill(0);
        const transferInFromPrev = new Array<number>(N).fill(0);
        const transferOutToNext = new Array<number>(N).fill(0);
        const discardVols = new Array<number>(N).fill(0);

        if (N === 1) {
          mixedVols[0] = retainedWellVolumeUl;
        } else {
          // For geometric schemes when equalizeFinalWellVolume is true, discard V_retain / (DF - 1) from last well
          const lastStepDiscardUl =
            nominalDilutionFactor !== null && equalizeFinalWellVolume
              ? retainedWellVolumeUl / (nominalDilutionFactor - 1)
              : 0;
          discardVols[N - 1] = lastStepDiscardUl;
          mixedVols[N - 1] = retainedWellVolumeUl + lastStepDiscardUl;

          for (let k = N - 1; k >= 1; k--) {
            const ratio = targetPlateConcs[k] / targetPlateConcs[k - 1];
            transferInFromPrev[k] = mixedVols[k] * ratio;
            transferOutToNext[k - 1] = transferInFromPrev[k];
            if (k - 1 >= 1) {
              mixedVols[k - 1] = retainedWellVolumeUl + transferOutToNext[k - 1];
            }
          }
          mixedVols[0] = retainedWellVolumeUl + transferOutToNext[0];
        }

        // Forward mass-balance simulation from MASTER_STOCK -> Well 0 -> Well 1 -> ... -> Well N-1
        let prevWellId = '';
        let prevPlateConcUm = 0;
        let prevPlateDmsoPct = 0;

        for (let k = 0; k < N; k++) {
          const coord = seriesCoords[k];
          const cPlate = targetPlateConcs[k];
          const cAssay = targetAssayConcs[k];
          const mixedVolUl = mixedVols[k];
          const transferOutUl = transferOutToNext[k];
          const discardUl = discardVols[k];
          const actualRetainedUl = clampTinyZero(mixedVolUl - transferOutUl - discardUl);

          if (k === 0) {
            const masterStockInUl = clampTinyZero(
              mixedVolUl * (cPlate / compound.stockConcentrationUm),
            );
            const dmsoFromStockUl = masterStockInUl * (stockDmsoPct / 100);
            const desiredTopDmsoUl = normalizeDmso
              ? mixedVolUl * (normalizedPlateDmsoPct / 100)
              : dmsoFromStockUl;
            const preFillDmsoBackfillUl = clampTinyZero(desiredTopDmsoUl - dmsoFromStockUl);
            const preFillBufferUl = clampTinyZero(
              mixedVolUl - masterStockInUl - preFillDmsoBackfillUl,
            );
            const diluentTotalUl = preFillBufferUl + preFillDmsoBackfillUl;

            const achievedPlateConcUm =
              compound.stockConcentrationUm * (masterStockInUl / mixedVolUl);
            const achievedAssayConcUm = achievedPlateConcUm / assayDilutionFactor;
            const plateDmsoPct = ((dmsoFromStockUl + preFillDmsoBackfillUl) / mixedVolUl) * 100;
            const assayDmsoPct = plateDmsoPct / assayDilutionFactor;
            const dmsoCompliant = assayDmsoPct <= maxDmsoPercentVv + FLOAT_TOL;

            compoundMasterStockDispensedUl += masterStockInUl;
            totalMasterStockDispensedUl += masterStockInUl;
            totalBaseBufferDispensedUl += preFillBufferUl;
            totalDmsoBackfillDispensedUl += preFillDmsoBackfillUl;
            totalDiscardedVolumeUl += discardUl;

            const step: DilutionTransferStep = {
              wellId: coord.wellId,
              row: coord.row,
              col: coord.col,
              seriesIndex: globalSeriesIdx,
              compoundId,
              replicate: rep,
              stepIndex: 0,
              role: 'top-stock',
              sourceLabel: `MASTER_STOCK:${compoundId}`,
              stepDilutionFactor: 1,
              cumulativeDilutionFromStock: compound.stockConcentrationUm / achievedPlateConcUm,
              targetAssayConcentrationUm: cAssay,
              targetPlateConcentrationUm: cPlate,
              achievedPlateConcentrationUm: achievedPlateConcUm,
              achievedAssayConcentrationUm: achievedAssayConcUm,
              transferInVolumeUl: masterStockInUl,
              preFillBufferVolumeUl: preFillBufferUl,
              preFillDmsoBackfillVolumeUl: preFillDmsoBackfillUl,
              preFillTotalDiluentVolumeUl: diluentTotalUl,
              mixedVolumeBeforeTransferOutUl: mixedVolUl,
              transferOutVolumeUl: transferOutUl,
              discardVolumeUl: discardUl,
              retainedWellVolumeUl: actualRetainedUl,
              plateDmsoPercentVv: plateDmsoPct,
              assayDmsoPercentVv: assayDmsoPct,
              dmsoCompliant,
            };
            steps.push(step);
            collectStepWarnings(
              step,
              coord.isEdgeWell,
              maxDmsoPercentVv,
              minPipetteVolumeUl,
              maxContainerVolumeUl,
              warnOnEdgeWells,
              warnings,
            );

            prevWellId = coord.wellId;
            prevPlateConcUm = achievedPlateConcUm;
            prevPlateDmsoPct = plateDmsoPct;
          } else {
            const transferInUl = clampTinyZero(transferInFromPrev[k]);
            const diluentTotalUl = clampTinyZero(mixedVolUl - transferInUl);
            const preFillDmsoBackfillUl = normalizeDmso
              ? clampTinyZero(diluentTotalUl * (normalizedPlateDmsoPct / 100))
              : 0;
            const preFillBufferUl = clampTinyZero(diluentTotalUl - preFillDmsoBackfillUl);

            const achievedPlateConcUm = prevPlateConcUm * (transferInUl / mixedVolUl);
            const achievedAssayConcUm = achievedPlateConcUm / assayDilutionFactor;
            const dmsoVolInWellUl =
              transferInUl * (prevPlateDmsoPct / 100) + preFillDmsoBackfillUl;
            const plateDmsoPct = (dmsoVolInWellUl / mixedVolUl) * 100;
            const assayDmsoPct = plateDmsoPct / assayDilutionFactor;
            const dmsoCompliant = assayDmsoPct <= maxDmsoPercentVv + FLOAT_TOL;

            totalBaseBufferDispensedUl += preFillBufferUl;
            totalDmsoBackfillDispensedUl += preFillDmsoBackfillUl;
            totalDiscardedVolumeUl += discardUl;

            const step: DilutionTransferStep = {
              wellId: coord.wellId,
              row: coord.row,
              col: coord.col,
              seriesIndex: globalSeriesIdx,
              compoundId,
              replicate: rep,
              stepIndex: k,
              role: input.scheme === 'linear' ? 'linear-dilution' : 'serial-dilution',
              sourceLabel: prevWellId,
              stepDilutionFactor: prevPlateConcUm / achievedPlateConcUm,
              cumulativeDilutionFromStock: compound.stockConcentrationUm / achievedPlateConcUm,
              targetAssayConcentrationUm: cAssay,
              targetPlateConcentrationUm: cPlate,
              achievedPlateConcentrationUm: achievedPlateConcUm,
              achievedAssayConcentrationUm: achievedAssayConcUm,
              transferInVolumeUl: transferInUl,
              preFillBufferVolumeUl: preFillBufferUl,
              preFillDmsoBackfillVolumeUl: preFillDmsoBackfillUl,
              preFillTotalDiluentVolumeUl: diluentTotalUl,
              mixedVolumeBeforeTransferOutUl: mixedVolUl,
              transferOutVolumeUl: transferOutUl,
              discardVolumeUl: discardUl,
              retainedWellVolumeUl: actualRetainedUl,
              plateDmsoPercentVv: plateDmsoPct,
              assayDmsoPercentVv: assayDmsoPct,
              dmsoCompliant,
            };
            steps.push(step);
            collectStepWarnings(
              step,
              coord.isEdgeWell,
              maxDmsoPercentVv,
              minPipetteVolumeUl,
              maxContainerVolumeUl,
              warnOnEdgeWells,
              warnings,
            );

            prevWellId = coord.wellId;
            prevPlateConcUm = achievedPlateConcUm;
            prevPlateDmsoPct = plateDmsoPct;
          }
        }
      }

      if (includeVehicleControl) {
        const vehicleCoord = seriesCoords[N];
        // Vehicle control matches top-well DMSO % when normalizeDmso is enabled, or intrinsic top-well DMSO vehicle
        const vehiclePlateDmsoPct = normalizeDmso ? normalizedPlateDmsoPct : intrinsicTopPlateDmsoPct;
        const preFillDmsoBackfillUl = clampTinyZero(
          retainedWellVolumeUl * (vehiclePlateDmsoPct / 100),
        );
        const preFillBufferUl = clampTinyZero(retainedWellVolumeUl - preFillDmsoBackfillUl);
        const assayDmsoPct = vehiclePlateDmsoPct / assayDilutionFactor;
        const dmsoCompliant = assayDmsoPct <= maxDmsoPercentVv + FLOAT_TOL;

        totalBaseBufferDispensedUl += preFillBufferUl;
        totalDmsoBackfillDispensedUl += preFillDmsoBackfillUl;

        const vehicleStep: DilutionTransferStep = {
          wellId: vehicleCoord.wellId,
          row: vehicleCoord.row,
          col: vehicleCoord.col,
          seriesIndex: globalSeriesIdx,
          compoundId,
          replicate: rep,
          stepIndex: N,
          role: 'vehicle-control',
          sourceLabel: 'VEHICLE_DILUENT',
          stepDilutionFactor: Number.POSITIVE_INFINITY,
          cumulativeDilutionFromStock: Number.POSITIVE_INFINITY,
          targetAssayConcentrationUm: 0,
          targetPlateConcentrationUm: 0,
          achievedPlateConcentrationUm: 0,
          achievedAssayConcentrationUm: 0,
          transferInVolumeUl: 0,
          preFillBufferVolumeUl: preFillBufferUl,
          preFillDmsoBackfillVolumeUl: preFillDmsoBackfillUl,
          preFillTotalDiluentVolumeUl: retainedWellVolumeUl,
          mixedVolumeBeforeTransferOutUl: retainedWellVolumeUl,
          transferOutVolumeUl: 0,
          discardVolumeUl: 0,
          retainedWellVolumeUl,
          plateDmsoPercentVv: vehiclePlateDmsoPct,
          assayDmsoPercentVv: assayDmsoPct,
          dmsoCompliant,
        };
        steps.push(vehicleStep);
        collectStepWarnings(
          vehicleStep,
          vehicleCoord.isEdgeWell,
          maxDmsoPercentVv,
          minPipetteVolumeUl,
          maxContainerVolumeUl,
          warnOnEdgeWells,
          warnings,
        );
      }

      globalSeriesIdx += 1;
    }

    const recommendedMasterStockVialVolumeUl =
      compoundMasterStockDispensedUl * overageMultiplier;
    const requiredSolidMassMg =
      compound.molecularWeightGPerMol !== undefined
        ? planMasterStockPreparation({
            molecularWeightGPerMol: compound.molecularWeightGPerMol,
            targetStockConcentrationMm: compound.stockConcentrationUm / 1000,
            purityPercent: compound.purityPercent ?? 100,
            desiredVolumeUl: recommendedMasterStockVialVolumeUl,
          }).requiredMassMg
        : null;

    compoundSummaries.push({
      compoundId,
      replicates,
      stockConcentrationUm: compound.stockConcentrationUm,
      stockDmsoPercentVv: stockDmsoPct,
      totalMasterStockDispensedUl: compoundMasterStockDispensedUl,
      recommendedMasterStockVialVolumeUl,
      requiredSolidMassMg,
      dmsoAudit,
      workingStockRecipe,
    });
  }

  // Build full 2D plate grid & wellMap (A1..H12 or A1..D6)
  const plateGrid: PlateWellCell[][] = [];
  const wellMap: Record<string, PlateWellCell> = {};

  for (let r = 0; r < spec.numRows; r++) {
    const rowCells: PlateWellCell[] = [];
    for (let c = 0; c < spec.numCols; c++) {
      const wellId = `${spec.rows[r]}${c + 1}`;
      const emptyCell: PlateWellCell = {
        wellId,
        row: spec.rows[r],
        rowIndex: r,
        col: c + 1,
        colIndex: c,
        occupied: false,
        role: 'empty',
        compoundId: null,
        replicate: null,
        stepIndex: null,
        plateConcentrationUm: 0,
        assayConcentrationUm: 0,
        plateDmsoPercentVv: 0,
        assayDmsoPercentVv: 0,
        retainedVolumeUl: 0,
      };
      rowCells.push(emptyCell);
      wellMap[wellId] = emptyCell;
    }
    plateGrid.push(rowCells);
  }

  for (const step of steps) {
    const coord = parseWellCoordinate(step.wellId, labwareFormat);
    const cell: PlateWellCell = {
      wellId: step.wellId,
      row: coord.row,
      rowIndex: coord.rowIndex,
      col: coord.col,
      colIndex: coord.colIndex,
      occupied: true,
      role: step.role,
      compoundId: step.compoundId,
      replicate: step.replicate,
      stepIndex: step.stepIndex,
      plateConcentrationUm: step.achievedPlateConcentrationUm,
      assayConcentrationUm: step.achievedAssayConcentrationUm,
      plateDmsoPercentVv: step.plateDmsoPercentVv,
      assayDmsoPercentVv: step.assayDmsoPercentVv,
      retainedVolumeUl: step.retainedWellVolumeUl,
    };
    plateGrid[coord.rowIndex][coord.colIndex] = cell;
    wellMap[step.wellId] = cell;
  }

  const violatingWells = steps.filter((s) => !s.dmsoCompliant).map((s) => s.wellId);
  const maxObservedPlateDmsoPercentVv = steps.reduce(
    (max, s) => Math.max(max, s.plateDmsoPercentVv),
    0,
  );
  const maxObservedAssayDmsoPercentVv = steps.reduce(
    (max, s) => Math.max(max, s.assayDmsoPercentVv),
    0,
  );

  const dmsoCompliance: HtsDmsoComplianceSummary = {
    passed: violatingWells.length === 0,
    toleranceLimitPercentVv: maxDmsoPercentVv,
    maxObservedPlateDmsoPercentVv,
    maxObservedAssayDmsoPercentVv,
    violatingWells,
  };

  const reagentTotals: BulkReagentTotals = {
    targetWellVolumeUl: input.targetWellVolumeUl,
    retainedWellVolumePerWellUl: retainedWellVolumeUl,
    deadVolumeOveragePct,
    overageMultiplier,
    totalBaseBufferDispensedUl,
    recommendedBaseBufferPrepUl:
      totalBaseBufferDispensedUl * overageMultiplier + reservoirDeadVolumeUl,
    totalDmsoBackfillDispensedUl,
    recommendedDmsoBackfillPrepUl: totalDmsoBackfillDispensedUl * overageMultiplier,
    totalMasterStockDispensedUl,
    totalDiscardedVolumeUl,
  };

  const plateLayoutCsv = buildPlateLayoutCsv(plateGrid, spec.rows, spec.numCols, replicates > 1);
  const pipettingWorklistCsv = buildPipettingWorklistCsv(steps);

  const totalCapacity = spec.numRows * spec.numCols;
  const occupiedWellCount = steps.length;

  return {
    labwareFormat,
    numRows: spec.numRows,
    numCols: spec.numCols,
    totalCapacity,
    occupiedWellCount,
    emptyWellCount: totalCapacity - occupiedWellCount,
    scheme: input.scheme,
    nominalDilutionFactor,
    direction,
    normalizeDmso,
    assayDilutionFactor,
    steps,
    compoundSummaries,
    reagentTotals,
    dmsoCompliance,
    warnings,
    plateGrid,
    wellMap,
    plateLayoutCsv,
    pipettingWorklistCsv,
  };
}

function collectStepWarnings(
  step: DilutionTransferStep,
  isEdgeWell: boolean,
  maxDmsoPercentVv: number,
  minPipetteVolumeUl: number,
  maxContainerVolumeUl: number,
  warnOnEdgeWells: boolean,
  warnings: HtsDilutionWarning[],
): void {
  if (!step.dmsoCompliant) {
    warnings.push({
      code: 'DMSO_TOLERANCE_EXCEEDED',
      severity: 'error',
      compoundId: step.compoundId,
      wellId: step.wellId,
      message: `Well ${step.wellId} (${step.compoundId}) has ${step.assayDmsoPercentVv.toFixed(3)}% v/v assay DMSO, exceeding tolerance <= ${maxDmsoPercentVv}% v/v.`,
    });
  }

  if (step.mixedVolumeBeforeTransferOutUl > maxContainerVolumeUl + FLOAT_TOL) {
    warnings.push({
      code: 'WELL_CAPACITY_EXCEEDED',
      severity: 'error',
      compoundId: step.compoundId,
      wellId: step.wellId,
      message: `Well ${step.wellId} requires ${step.mixedVolumeBeforeTransferOutUl.toFixed(2)} uL transient mixing volume, exceeding container capacity (${maxContainerVolumeUl} uL).`,
    });
  }

  const positiveTransfers: Array<{ label: string; vol: number }> = [
    { label: 'transfer-in', vol: step.transferInVolumeUl },
    { label: 'buffer pre-fill', vol: step.preFillBufferVolumeUl },
    { label: 'DMSO backfill', vol: step.preFillDmsoBackfillVolumeUl },
  ];
  for (const item of positiveTransfers) {
    if (item.vol > FLOAT_TOL && item.vol < minPipetteVolumeUl - FLOAT_TOL) {
      warnings.push({
        code: 'LOW_PIPETTE_VOLUME',
        severity: 'warning',
        compoundId: step.compoundId,
        wellId: step.wellId,
        message: `Well ${step.wellId} ${item.label} volume (${item.vol.toFixed(3)} uL) is below minPipetteVolumeUl (${minPipetteVolumeUl} uL).`,
      });
    }
  }

  if (warnOnEdgeWells && isEdgeWell) {
    warnings.push({
      code: 'EDGE_WELL_USED',
      severity: 'info',
      compoundId: step.compoundId,
      wellId: step.wellId,
      message: `Well ${step.wellId} lies on the outer plate perimeter (potential evaporation edge effect).`,
    });
  }
}

function buildPlateLayoutCsv(
  plateGrid: PlateWellCell[][],
  rows: readonly string[],
  numCols: number,
  showReplicateTag: boolean,
): string {
  const headerCols = ['Row'];
  for (let c = 1; c <= numCols; c++) {
    headerCols.push(String(c));
  }
  const lines: string[] = [headerCols.join(',')];

  for (let r = 0; r < rows.length; r++) {
    const rowValues: string[] = [rows[r]];
    for (let c = 0; c < numCols; c++) {
      const cell = plateGrid[r][c];
      if (!cell.occupied) {
        rowValues.push(escapeCsvCell(`${cell.wellId} | EMPTY`));
      } else {
        const repSuffix = showReplicateTag && cell.replicate !== null ? ` (Rep ${cell.replicate})` : '';
        const concTag =
          cell.role === 'vehicle-control'
            ? 'VEHICLE 0 uM'
            : formatConcLabel(cell.assayConcentrationUm);
        const dmsoTag = `${Number(cell.assayDmsoPercentVv.toFixed(3))}% DMSO`;
        rowValues.push(
          escapeCsvCell(`${cell.wellId} | ${cell.compoundId}${repSuffix} | ${concTag} | ${dmsoTag}`),
        );
      }
    }
    lines.push(rowValues.join(','));
  }

  return lines.join('\n');
}

function buildPipettingWorklistCsv(steps: readonly DilutionTransferStep[]): string {
  const headers = [
    'Well',
    'Row',
    'Column',
    'CompoundId',
    'Replicate',
    'StepIndex',
    'Role',
    'Source',
    'TransferIn_uL',
    'BufferPreFill_uL',
    'DmsoBackfill_uL',
    'MixedVol_uL',
    'TransferOut_uL',
    'Discard_uL',
    'RetainedVol_uL',
    'PlateConc_uM',
    'AssayConc_uM',
    'PlateDmso_Pct',
    'AssayDmso_Pct',
    'DmsoCompliant',
  ];
  const lines: string[] = [headers.join(',')];

  for (const s of steps) {
    const row = [
      escapeCsvCell(s.wellId),
      escapeCsvCell(s.row),
      escapeCsvCell(s.col),
      escapeCsvCell(s.compoundId),
      escapeCsvCell(s.replicate),
      escapeCsvCell(s.stepIndex),
      escapeCsvCell(s.role),
      escapeCsvCell(s.sourceLabel),
      formatCsvNum(s.transferInVolumeUl),
      formatCsvNum(s.preFillBufferVolumeUl),
      formatCsvNum(s.preFillDmsoBackfillVolumeUl),
      formatCsvNum(s.mixedVolumeBeforeTransferOutUl),
      formatCsvNum(s.transferOutVolumeUl),
      formatCsvNum(s.discardVolumeUl),
      formatCsvNum(s.retainedWellVolumeUl),
      formatCsvNum(s.achievedPlateConcentrationUm, 6),
      formatCsvNum(s.achievedAssayConcentrationUm, 6),
      formatCsvNum(s.plateDmsoPercentVv, 4),
      formatCsvNum(s.assayDmsoPercentVv, 4),
      escapeCsvCell(s.dmsoCompliant),
    ];
    lines.push(row.join(','));
  }

  return lines.join('\n');
}
