import { z } from "zod";

export const id = z.uuid();
export const timestamp = z.iso.datetime();
export const short = z.string().trim().min(1).max(180);
export const notes = z.string().trim().max(4_000);
export const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{0,39}$/);
export const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
export const positive = z.number().positive().max(1e12);
export const nonnegative = z.number().nonnegative().max(1e12);
const factorNumber = z.number().min(-1e9).max(1e9);
export const conditionValues = z.record(key, z.union([factorNumber, code])).refine(
  (values) => Object.keys(values).length > 0 && Object.keys(values).length <= 12,
  "每组条件需要 1–12 个变量。",
);
export const candidateKey = z.string().min(1).max(1_200);
export const candidate = z.strictObject({ key: candidateKey, values: conditionValues });

export const reactionInfo = z.strictObject({
  name: short,
  reactants: notes.default(""),
  product: notes.default(""),
  catalyst: notes.default(""),
  solvent: notes.default(""),
  oxidant: notes.default(""),
  temperatureC: factorNumber.min(-273.15).optional(),
  durationMin: positive.optional(),
  otherVariables: notes.default(""),
  goal: notes.default(""),
});

export const chargeBasis = z.enum(["amountMmol", "massMg", "equivalents", "stockMl", "neatMl"]);
export const charge = z.strictObject({ basis: chargeBasis, value: positive });
export const reagent = z.strictObject({
  code,
  name: short,
  category: short,
  formula: short.optional(),
  molarMass: positive.optional(),
  cas: z.string().regex(/^\d{2,7}-\d{2}-\d$/).optional(),
  inventory: z.strictObject({ value: nonnegative, unit: z.enum(["mg", "g", "mL", "mmol"]), location: short.optional() }).optional(),
  stockMolL: positive.optional(),
  densityGmL: positive.optional(),
  available: z.boolean().default(true),
  charge: charge.optional(),
  notes: notes.default(""),
});
export const factor = z.discriminatedUnion("kind", [
  z.strictObject({ key, label: short, kind: z.literal("reagent"), levels: z.array(code).min(1).max(300) }),
  z.strictObject({ key, label: short, kind: z.literal("numeric"), levels: z.array(factorNumber).min(1).max(300) }),
]);
export const exclusionRule = z.strictObject({
  type: z.enum(["safety", "feasibility"]),
  label: short,
  when: conditionValues,
});
export const chemicalSpace = z.strictObject({
  reagents: z.array(reagent).max(2_000),
  factors: z.array(factor).max(12),
  rules: z.array(exclusionRule).max(100),
});

export const designRequest = z.strictObject({
  design: z.enum(["cartesian", "oneFactor", "factorial", "orthogonal", "doe"]),
  sampleSize: z.number().int().min(1).max(384).default(12),
  repeats: z.number().int().min(1).max(12).default(1),
});
export const exclusionReasons = [
  "duplicate", "unavailable", "safety", "feasibility", "previous", "sample",
] as const;
export const screening = z.strictObject({
  id,
  createdAt: timestamp,
  request: designRequest,
  spaceRevision: z.number().int().min(0),
  theoretical: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  generated: z.number().int().nonnegative().max(20_000),
  selected: z.array(candidate).max(20_000),
  filtered: z.array(z.strictObject({
    reason: z.enum(exclusionReasons),
    candidateKey,
    detail: short,
  })).max(20_000),
});

export const batchMode = z.enum(["manual", "simulation"]);
export const batchRequest = z.strictObject({
  name: short,
  source: z.enum(["screening", "agent", "optimization"]),
  sourceId: id,
  keys: z.array(candidateKey).min(1).max(384),
  repeats: z.number().int().min(1).max(12),
  mode: batchMode,
  placement: z.enum(["wells", "tubes"]),
  fixedCodes: z.array(code).max(100),
  referenceMmol: positive,
  operator: short,
  protocol: notes,
});

export const calculatedCharge = z.strictObject({
  code,
  name: short,
  input: charge,
  molarMass: positive.optional(),
  stockMolL: positive.optional(),
  densityGmL: positive.optional(),
  massMg: z.number().positive().optional(),
  amountMmol: z.number().positive().optional(),
  volumeMl: z.number().positive().optional(),
  concentrationMolL: z.number().positive().optional(),
  equivalents: z.number().positive().optional(),
});
export const condition = candidate.extend({
  id,
  number: short,
  position: short,
  replicate: z.number().int().min(1).max(12),
  charges: z.array(calculatedCharge).max(112),
  volumeMl: z.number().nonnegative(),
  issues: z.array(short).max(113),
});
export const actualCharge = z.strictObject({ code, value: nonnegative, unit: z.enum(["mg", "mL", "mmol"]) });
export const executionInput = z.strictObject({
  operator: short,
  observations: notes,
  actualCharges: z.array(actualCharge).max(112),
  durationMin: positive.optional(),
  cost: nonnegative.optional(),
});
export const execution = executionInput.extend({ conditionId: id, createdAt: timestamp });
export const batch = z.strictObject({
  id,
  sequence: z.number().int().positive(),
  request: batchRequest,
  status: z.enum(["draft", "approved", "running", "completed", "cancelled"]),
  createdAt: timestamp,
  approval: z.strictObject({ reviewer: short, at: timestamp }).optional(),
  startedAt: timestamp.optional(),
  finishedAt: timestamp.optional(),
  conditions: z.array(condition).min(1).max(384),
  records: z.array(execution).max(384),
});

export const analyteName = z.string().trim().min(1).max(80);
export const calibrationInput = z.strictObject({
  name: short,
  analyte: analyteName,
  method: z.enum(["external", "internal"]),
  internalStandard: analyteName.optional(),
  retentionMin: nonnegative.optional(),
  internalRetentionMin: nonnegative.optional(),
  toleranceMin: positive,
  source: short,
  points: z.array(z.strictObject({
    concentrationMm: nonnegative,
    area: nonnegative,
    internalConcentrationMm: positive.optional(),
    internalArea: positive.optional(),
  })).min(3).max(200),
});
export const calibration = calibrationInput.extend({
  id,
  createdAt: timestamp,
  slope: z.number().positive(),
  intercept: z.number(),
  r2: z.number().min(0).max(1),
  xRange: z.tuple([z.number().nonnegative(), z.number().positive()]),
  residuals: z.array(z.strictObject({ x: z.number().nonnegative(), y: z.number().nonnegative(), residual: z.number() })).min(3).max(200),
});
export const peak = z.strictObject({
  retentionMin: nonnegative,
  area: nonnegative,
  height: nonnegative.optional(),
  integrationMin: z.tuple([nonnegative, nonnegative]).optional(),
});
export const peakSource = z.strictObject({
  kind: z.enum(["manual", "peakTable", "chromatogram"]),
  name: short,
  text: z.string().min(1).max(2_000_000).optional(),
  integration: z.strictObject({
    minHeight: nonnegative,
    minProminence: nonnegative,
    minDistanceMin: positive,
  }).optional(),
});
export const measurement = z.strictObject({
  curveId: id,
  peakIndex: z.number().int().nonnegative().max(999).optional(),
  internalPeakIndex: z.number().int().nonnegative().max(999).optional(),
  internalConcentrationMm: positive.optional(),
});
export const quantitationInput = z.strictObject({
  conditionId: id,
  raw: peakSource,
  peaks: z.array(peak).min(1).max(1_000),
  product: measurement,
  substrate: measurement.optional(),
  byproducts: z.array(measurement).max(12),
  initialSubstrateMmol: positive.optional(),
  measuredSubstrate: z.strictObject({ mmol: nonnegative, evidence: short }).optional(),
  samplePreparation: notes,
  reactionVolumeMl: positive.optional(),
  dilutionFactor: z.number().min(1).max(1e9),
  productPerSubstrate: positive,
});
export const quantifiedPeaks = z.strictObject({
  calibrationId: id,
  analyte: analyteName,
  peakIndex: z.number().int().nonnegative(),
  internalPeakIndex: z.number().int().nonnegative().optional(),
  response: z.number().nonnegative(),
  calibratedInput: z.number().nonnegative(),
  sampleConcentrationMm: z.number().nonnegative(),
  reactionConcentrationMm: z.number().nonnegative(),
  amountMmol: z.number().nonnegative().optional(),
  extrapolated: z.boolean(),
});
export const analyticalResult = z.strictObject({
  id,
  createdAt: timestamp,
  input: quantitationInput,
  product: quantifiedPeaks,
  remainingSubstrateMmol: z.number().nonnegative().optional(),
  substrate: quantifiedPeaks.optional(),
  byproducts: z.array(quantifiedPeaks).max(12),
  yieldPct: z.number().nonnegative().optional(),
  conversionPct: z.number().min(0).max(100).optional(),
  selectivityPct: z.number().nonnegative().optional(),
  flags: z.array(short).max(24),
});
export type ReactionInfo = z.infer<typeof reactionInfo>;
export type Charge = z.infer<typeof charge>;
export type Reagent = z.infer<typeof reagent>;
export type Factor = z.infer<typeof factor>;
export type ChemicalSpace = z.infer<typeof chemicalSpace>;
export type Candidate = z.infer<typeof candidate>;
export type ConditionValues = z.infer<typeof conditionValues>;
export type DesignRequest = z.infer<typeof designRequest>;
export type Screening = z.infer<typeof screening>;
export type CalculatedCharge = z.infer<typeof calculatedCharge>;
export type BatchRequest = z.infer<typeof batchRequest>;
export type ExperimentBatch = z.infer<typeof batch>;
export type ExperimentCondition = z.infer<typeof condition>;
export type ExperimentRecord = z.infer<typeof execution>;
export type CalibrationInput = z.infer<typeof calibrationInput>;
export type CalibrationCurve = z.infer<typeof calibration>;
export type Peak = z.infer<typeof peak>;
export type Measurement = z.infer<typeof measurement>;
export type QuantitationInput = z.infer<typeof quantitationInput>;
export type AnalyticalResult = z.infer<typeof analyticalResult>;
