/**
 * Unified Skill Architecture, Multi-Agent Communication, and Project Scientific Data Contracts.
 *
 * Shared cleanly across Electron main process (`tsconfig.main.json` NodeNext)
 * and React renderer / Unified Skill Runtime (`tsconfig.json` Bundler).
 */

export type SkillCategory = "explore" | "data" | "experiment-subskill" | "utility";

export type SkillStatus = "ready" | "beta" | "development";

export type SkillExecutionStatus =
  | "pending"
  | "running"
  | "waiting_approval"
  | "paused"
  | "completed"
  | "failed";

export interface SkillSchemaDescriptor {
  readonly type: "object";
  readonly title?: string;
  readonly description?: string;
  readonly required?: readonly string[];
  readonly properties?: Readonly<
    Record<
      string,
      {
        readonly type: string;
        readonly description?: string;
        readonly enum?: readonly string[];
      }
    >
  >;
}

export interface SkillMenuItem {
  readonly id: string;
  readonly label: string;
  readonly zhLabel?: string;
  readonly route: string;
  readonly icon?: string;
  readonly description?: string;
  /** Optional linked subskill ID (e.g. "design", "separate", "optimization" inside Experiment). */
  readonly subskillId?: string;
  readonly badge?: string;
}

export interface SkillManifest {
  readonly id: string;
  readonly name: string;
  readonly zhName?: string;
  readonly description: string;
  readonly category: SkillCategory;
  /** Canonical slash route, e.g. "/experiment", "/spectrum", "/design". */
  readonly route: string;
  /** Underlying WorkspaceID rendered by the application shell. */
  readonly workspace: string;
  /** Default Level-3 subpage ID when opening the skill directly. */
  readonly defaultSubpage?: string;
  readonly icon: string;
  readonly version: string;
  readonly status: SkillStatus;
  /** Primary slash commands (e.g. ["/experiment"]). */
  readonly commands: readonly string[];
  /** Hidden backward-compatible slash aliases or legacy routes (e.g. ["/hplc"] -> "/spectrum/hplc"). */
  readonly hiddenAliases?: ReadonlyArray<{
    readonly alias: string;
    readonly targetSubpage?: string;
    readonly note?: string;
  }>;
  /** Level-3 navigation menu items auto-rendered in the Sidebar. */
  readonly children: readonly SkillMenuItem[];
  readonly capabilities: readonly string[];
  /** Callers permitted to invoke this skill ("user", "experiment", "optimization", "*"). */
  readonly callableBy: readonly string[];
  /** Upstream skill IDs this skill reads structured outputs from or invokes. */
  readonly dependencies?: readonly string[];
  readonly quickPrompts?: readonly string[];
  readonly inputSchema?: SkillSchemaDescriptor;
  readonly outputSchema?: SkillSchemaDescriptor;
}

export interface SkillContext {
  projectId: string;
  taskId?: string;
  experimentId?: string;
  campaignId?: string;
  sampleId?: string;
  userId?: string;
  sourceIds?: string[];
  callerId?: string;
}

export interface SkillProvenance {
  sourceType:
    | "skill"
    | "instrument-file"
    | "literature-doi"
    | "experiment-record"
    | "doe-matrix"
    | "spectrum-quant"
    | "tlc-image"
    | "bo-engine"
    | "user-edit";
  sourceId: string;
  label: string;
  timestamp: string;
  engine?: string;
  version?: string;
  note?: string;
}

export interface SkillResult<T = unknown> {
  success: boolean;
  skillId: string;
  action: string;
  status: SkillExecutionStatus;
  data: T;
  summary: string;
  warnings?: string[];
  errors?: string[];
  provenance: SkillProvenance[];
  startedAt: string;
  finishedAt: string;
  durationMs: number;
}

// ============================================================================
// Level-3 Subpage Identifiers for Multi-Page Skills
// ============================================================================

export const EXPERIMENT_SUBPAGE_IDS = [
  "overview",
  "workflow",
  "agents",
  "design",
  "separate",
  "optimization",
  "history",
] as const;

export type ExperimentSubpageID = (typeof EXPERIMENT_SUBPAGE_IDS)[number];

export const SPECTRUM_SUBPAGE_IDS = [
  "overview",
  "hplc-analysis",
  "data-import",
  "chromatogram",
  "peak-integration",
  "calibration",
  "batch-analysis",
  "reports",
] as const;

export type SpectrumSubpageID = (typeof SPECTRUM_SUBPAGE_IDS)[number];

export const PREVIEW_SUBPAGE_IDS = [
  "reader",
  "lookup",
  "favorites",
  "knowledge-network",
] as const;

export type PreviewSubpageID = (typeof PREVIEW_SUBPAGE_IDS)[number];

// ============================================================================
// 1. Design (/design): Initial Design of Experiments (PyDOE / SciPy QMC style)
// ============================================================================

export type DoEMethod =
  | "full_factorial"
  | "fractional_factorial"
  | "plackett_burman"
  | "latin_hypercube"
  | "sobol";

export type FactorVariableKind = "continuous" | "discrete" | "categorical";

export interface DesignFactor {
  key: string;
  label: string;
  kind: FactorVariableKind;
  unit?: string;
  /** For continuous variables: [min, max]. */
  min?: number;
  max?: number;
  /** Number of discretized grid levels for factorial designs on continuous ranges (default 2 or 3). */
  numLevels?: number;
  /** Explicit discrete numbers or categorical strings (e.g. ["MeCN", "iPrOH", "DMF"]). */
  levels?: Array<number | string>;
  role?: "temperature" | "time" | "concentration" | "equivalent" | "catalyst" | "solvent" | "additive" | "wavelength" | "other";
}

export interface FixedConditionItem {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
}

export interface ReagentSpec {
  code: string;
  name: string;
  smiles?: string;
  molecularWeight?: number;
  densityGPerMl?: number;
  stockConcentrationM?: number;
  equivalents: number;
  isLimiting?: boolean;
  role: "substrate" | "reagent" | "catalyst" | "ligand" | "base" | "acid" | "solvent" | "internal_standard";
  factorKey?: string;
}

export interface DispensingCalculation {
  reagentCode: string;
  reagentName: string;
  amountMmol: number;
  massMg?: number;
  pureVolumeUl?: number;
  stockVolumeUl?: number;
}

export interface DesignMatrixRow {
  runId: string;
  sampleId: string;
  runOrder: number;
  standardOrder: number;
  isCenterPoint: boolean;
  replicateIndex: number;
  factorValues: Record<string, number | string>;
  dispensing: DispensingCalculation[];
  notes?: string;
}

export interface DesignPlanRequest {
  projectId: string;
  experimentId?: string;
  title: string;
  objectiveText?: string;
  reactionSmilesOrSummary?: string;
  method: DoEMethod;
  factors: DesignFactor[];
  fixedConditions: FixedConditionItem[];
  reagents?: ReagentSpec[];
  referenceScaleMmol?: number;
  totalVolumeUl?: number;
  /** Sample count for Latin Hypercube or Sobol (default 8 or 16). */
  sampleCount?: number;
  /** Fractional reduction p in 2^(k-p). */
  fractionPower?: number;
  centerPoints?: number;
  replicates?: number;
  randomize?: boolean;
  seed?: number;
}

export interface DesignPlanPayload {
  designId: string;
  projectId: string;
  experimentId: string;
  title: string;
  objectiveSummary: string;
  method: DoEMethod;
  resolutionNote?: string;
  factors: DesignFactor[];
  fixedConditions: FixedConditionItem[];
  reagents: ReagentSpec[];
  referenceScaleMmol: number;
  totalVolumeUl?: number;
  rows: DesignMatrixRow[];
  sopMarkdown: string;
  createdAt: string;
  updatedAt: string;
  warnings: string[];
}

// ============================================================================
// 2. Spectrum (/spectrum): Unified Spectroscopy + HPLC + OpenReadout + MOCCA2
// ============================================================================

export type SpectrumPipelineStage =
  | "import"
  | "format_recognition"
  | "preprocessing"
  | "baseline_correction"
  | "peak_detection"
  | "peak_integration"
  | "peak_identification"
  | "calibration"
  | "quantification"
  | "batch_analysis"
  | "report";

export type InstrumentVendorFormat =
  | "agilent_chemstation_pdf"
  | "agilent_ch_csv"
  | "waters_empower_ascii"
  | "shimadzu_ascii"
  | "thermo_chromeleon_txt"
  | "jcamp_dx"
  | "andi_netcdf_ascii"
  | "generic_xy_csv"
  | "dad_2d_csv"
  | "excel_workbook";

export type BaselineMethod = "asls" | "snip" | "rolling_minimum" | "linear" | "none";

export interface DeconvolvedSubPeak {
  componentIndex: number;
  center: number;
  amplitude: number;
  sigma: number;
  tau?: number;
  area: number;
  relativeSharePct: number;
}

export interface UnifiedChromatogramPeak {
  peakId: string;
  retentionTimeMin: number;
  startMin: number;
  endMin: number;
  apexIntensity: number;
  heightAboveBaseline: number;
  area: number;
  areaPct: number;
  fwhmMin: number;
  asymmetryFactor: number;
  theoreticalPlatesN: number;
  resolutionRs?: number;
  /** MOCCA2-style DAD cosine spectral similarity across peak profile (0..1; >= 0.99 indicates pure peak). */
  peakPurityIndex?: number;
  peakPurityPure?: boolean;
  /** Optional Gaussian/EMG deconvolution components when peak is a shoulder/co-eluting multiplet. */
  deconvolvedComponents?: DeconvolvedSubPeak[];
  manualIntegration?: boolean;
  compoundName?: string;
  compoundRole?: "substrate" | "product" | "byproduct" | "internal_standard" | "impurity" | "unknown";
  calibratedConcentrationMgMl?: number;
  calibratedConcentrationMmolL?: number;
  yieldPct?: number;
  conversionPct?: number;
  selectivityPct?: number;
}

export interface CalibrationModelRecord {
  analyteName: string;
  mode: "external_standard" | "internal_standard";
  internalStandardName?: string;
  retentionTimeTargetMin: number;
  toleranceMin: number;
  slope: number;
  intercept: number;
  rSquared: number;
  lodMgMl?: number;
  loqMgMl?: number;
  unit: "mg/mL" | "mmol/L";
  molecularWeight?: number;
  stoichiometricCoeff?: number;
  points: Array<{ concentration: number; response: number; label?: string }>;
}

export interface SpectrumSampleQuantRecord {
  sampleId: string;
  sampleName: string;
  sourceFileName: string;
  vendorFormat: InstrumentVendorFormat;
  replicateGroup?: string;
  conditionValues?: Record<string, number | string>;
  peaks: UnifiedChromatogramPeak[];
  metrics: {
    yieldPct?: number;
    selectivityPct?: number;
    conversionPct?: number;
    massBalancePct?: number;
    durationMin?: number;
    purityPct?: number;
  };
  outlierZScore?: number;
  isOutlier?: boolean;
  qcWarnings: string[];
}

export interface SpectrumQuantPayload {
  spectrumResultId: string;
  projectId: string;
  experimentId?: string;
  linkedHplcBatchId?: string;
  title: string;
  modality: "hplc" | "hplc-dad" | "uv-vis" | "ir" | "raman" | "nmr" | "ms";
  baselineMethod: BaselineMethod;
  pipelineCompletedStages: SpectrumPipelineStage[];
  calibrations: CalibrationModelRecord[];
  samples: SpectrumSampleQuantRecord[];
  batchSummary: {
    sampleCount: number;
    quantifiedCount: number;
    outlierCount: number;
    bestSampleId?: string;
    bestYieldPct?: number;
    bestSelectivityPct?: number;
    meanMassBalancePct?: number;
  };
  createdAt: string;
  warnings: string[];
}

// ============================================================================
// 3. Separate (/separate): TLC Analysis, Eluent & Column Chromatography Guide
// ============================================================================

export interface SeparationCompoundInput {
  id: string;
  name: string;
  role: "product" | "substrate" | "byproduct" | "impurity";
  smiles?: string;
  formula?: string;
  molecularWeight?: number;
  estimatedLogP?: number;
  tpsa?: number;
  hbd?: number;
  hba?: number;
  /** Normalized polarity index in [0, 1] (0 = non-polar hydrocarbon, 1 = highly polar). */
  polarityIndex?: number;
}

export interface TlcSpotMeasurement {
  spotId: string;
  laneIndex: number;
  laneLabel: string;
  /** Normalized horizontal coordinate [0, 1] on the TLC plate image. */
  xNorm: number;
  /** Normalized vertical coordinate [0, 1] from top of plate image. */
  yNorm: number;
  radiusNorm: number;
  intensityScore: number;
  rf: number;
  assignedCompoundId?: string;
  assignedCompoundName?: string;
  manuallyAdjusted?: boolean;
}

export interface TlcPlateAnalysis {
  plateId: string;
  imageName?: string;
  imageWidthPx: number;
  imageHeightPx: number;
  /** Normalized vertical coordinate [0, 1] of spotting baseline (near bottom, e.g. 0.86). */
  baselineYNorm: number;
  /** Normalized vertical coordinate [0, 1] of solvent front (near top, e.g. 0.14). */
  solventFrontYNorm: number;
  eluentSystem: string;
  eluentRatio: string;
  manuallyCalibrated: boolean;
  spots: TlcSpotMeasurement[];
  targetSpotId?: string;
  nearestImpurityDeltaRf?: number;
  chromatographicSelectivityAlpha?: number;
  separationDifficulty: "easy" | "moderate" | "challenging" | "co_eluting";
}

export interface EluentRecommendation {
  systemName: string;
  weakSolvent: string;
  strongSolvent: string;
  modifier?: string;
  recommendedStrongPct: number;
  ratioLabel: string;
  predictedTargetRf: number;
  uncertaintyPlusMinusRf: number;
  predictedDeltaRf: number;
  applicabilityDomain: string;
  confidenceLevel: "high" | "medium" | "exploratory";
  rationale: string;
}

export interface ColumnGradientStep {
  stepNumber: number;
  strongSolventPct: number;
  ratioLabel: string;
  columnVolumesCv: number;
  volumeMl: number;
  expectedEvent: string;
}

export interface ColumnChromatographyPlan {
  stationaryPhase: string;
  crudeMassMg: number;
  silicaToSampleRatio: number;
  silicaMassG: number;
  columnDiameterMm: number;
  bedHeightCm: number;
  columnVolumeMl: number;
  flowRateMlMin: number;
  fractionSizeMl: number;
  equilibrationVolumeMl: number;
  gradientTable: ColumnGradientStep[];
  targetFractionWindow: string;
  tlcCheckGuidance: string;
  safetyAndPracticalNotes: string[];
}

export interface SeparationOutcomeFeedback {
  recordedAt: string;
  isolatedMassMg?: number;
  isolatedYieldPct?: number;
  isolatedPurityPct?: number;
  observedTargetFractionRange?: string;
  issueEncountered?: "none" | "tailing" | "streaking" | "co_elution" | "low_recovery" | "late_elution";
  adjustmentSuggestion?: string;
  notes?: string;
}

export interface SeparationPlanPayload {
  separationId: string;
  projectId: string;
  experimentId?: string;
  title: string;
  crudeMassMg: number;
  compounds: SeparationCompoundInput[];
  tlc?: TlcPlateAnalysis;
  eluentRecommendations: EluentRecommendation[];
  selectedEluentIndex: number;
  columnPlan: ColumnChromatographyPlan;
  feedback?: SeparationOutcomeFeedback;
  createdAt: string;
  updatedAt: string;
  warnings: string[];
}

// ============================================================================
// 4. Optimization (/optimization): Bayesian Optimization + EDBO+ & Atlas
// ============================================================================

export type OptimizationEngineID = "builtin-gp" | "edboplus" | "atlas";

export type AcquisitionFunctionID = "ei" | "ts" | "qehvi" | "ucb" | "active_learning";

export type KernelKind = "matern52" | "matern32" | "rbf";

export interface OptimizationVariable {
  key: string;
  label: string;
  kind: FactorVariableKind;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  categories?: string[];
  /** Optional physicochemical descriptors per category (Doyle Group EDBO+ style: e.g. [LogP, TPSA, MW, pKa]). */
  categoryDescriptors?: Record<string, Record<string, number>>;
}

export interface OptimizationObjective {
  metric: string;
  label: string;
  direction: "maximize" | "minimize";
  weight: number;
  unit?: string;
  /** Minimum acceptable threshold (for q-EHVI reference point & constraint filtering). */
  referenceThreshold?: number;
}

export interface OptimizationConstraint {
  id: string;
  label: string;
  kind: "bound_sum" | "forbidden_combination" | "output_threshold" | "unknown_feasibility";
  expression: string;
  whenEquals?: Record<string, number | string>;
  metric?: string;
  operator?: ">=" | "<=";
  threshold?: number;
}

export interface OptimizationObservation {
  observationId: string;
  sampleId?: string;
  roundNumber: number;
  inputs: Record<string, number | string>;
  outputs: Record<string, number>;
  feasible: boolean;
  infeasibilityReason?: string;
  source: "design" | "spectrum" | "manual" | "literature";
  sourceRecordId?: string;
  recordedAt: string;
}

export interface OptimizationRecommendation {
  rank: number;
  candidateId: string;
  inputs: Record<string, number | string>;
  predictedMeans: Record<string, number>;
  predictedStds: Record<string, number>;
  feasibilityProbability: number;
  acquisitionValue: number;
  expectedImprovement: number;
  paretoImprovementScore?: number;
  explorationRatio: number;
  rationale: string;
}

export interface InteractionSurface2D {
  factorX: string;
  factorY: string;
  objectiveMetric: string;
  xGrid: Array<number | string>;
  yGrid: Array<number | string>;
  meanMatrix: number[][];
  stdMatrix: number[][];
}

export interface OptimizationEngineRuntimeStatus {
  engine: OptimizationEngineID;
  available: boolean;
  executionMode: "isolated-python-package" | "isolated-python-scipy-torch" | "typescript-gp";
  pythonPath?: string;
  packageVersion?: string;
  license: string;
  detail: string;
}

export interface OptimizationHumanReview {
  status: "pending" | "approved" | "rejected";
  selectedRanks?: number[];
  reviewer?: string;
  note?: string;
  reviewedAt?: string;
}

export interface OptimizationCampaignPayload {
  campaignId: string;
  projectId: string;
  experimentId?: string;
  title: string;
  engine: OptimizationEngineID;
  kernel: KernelKind;
  acquisition: AcquisitionFunctionID;
  batchSize: number;
  seed?: number;
  variables: OptimizationVariable[];
  objectives: OptimizationObjective[];
  constraints: OptimizationConstraint[];
  observations: OptimizationObservation[];
  paretoObservationIds: string[];
  hypervolume: number;
  modelDiagnostics: {
    trainedObservationCount: number;
    effectiveLengthscales: Record<string, number>;
    leaveOneOutR2: Record<string, number>;
    noiseVariance: number;
    engineExecutionMode: OptimizationEngineRuntimeStatus["executionMode"];
    engineNote: string;
  };
  interactionSurface?: InteractionSurface2D;
  recommendations: OptimizationRecommendation[];
  humanReview: OptimizationHumanReview;
  createdAt: string;
  updatedAt: string;
  warnings: string[];
}

// ============================================================================
// 5. Experiment (/experiment): Master Multi-Agent Orchestrator & Unified Store
// ============================================================================

export type SpecialistAgentID =
  | "literature"
  | "design"
  | "spectrum"
  | "optimization"
  | "separate"
  | "result_synthesis";

export interface ExperimentWorkflowStep {
  stepId: string;
  order: number;
  agentId: SpecialistAgentID;
  skillId: string;
  title: string;
  rationale: string;
  status: SkillExecutionStatus;
  requiresApproval: boolean;
  approvedAt?: string;
  approvalNote?: string;
  inputPayload: Record<string, unknown>;
  outputPayload?: Record<string, unknown>;
  outputSummary?: string;
  provenance: SkillProvenance[];
  error?: string;
  retryCount: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface UnifiedSampleRecord {
  sampleId: string;
  projectId: string;
  experimentId: string;
  label: string;
  roundNumber: number;
  conditionValues: Record<string, number | string>;
  instrumentFileRefs: string[];
  spectrumResultId?: string;
  measuredMetrics?: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedExperimentRecord {
  experimentId: string;
  projectId: string;
  taskId?: string;
  title: string;
  reactionSummary: string;
  status: SkillExecutionStatus;
  literatureRecordIds: string[];
  literatureDois: string[];
  designIds: string[];
  spectrumResultIds: string[];
  separationIds: string[];
  campaignIds: string[];
  samples: UnifiedSampleRecord[];
  fileRefs: Array<{
    fileId: string;
    label: string;
    pathOrNamespace: string;
    kind: "instrument" | "pdf" | "tlc-image" | "sop" | "export";
    addedAt: string;
  }>;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ResearchWorkflowTaskRecord {
  taskId: string;
  projectId: string;
  experimentId: string;
  goal: string;
  status: SkillExecutionStatus;
  selectedAgents: SpecialistAgentID[];
  currentStepIndex: number;
  steps: ExperimentWorkflowStep[];
  finalConclusionMarkdown?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface UnifiedProjectScientificSnapshot {
  schemaVersion: 2;
  migratedFromV1At?: string;
  projectId: string;
  tasks: ResearchWorkflowTaskRecord[];
  experiments: UnifiedExperimentRecord[];
  designs: DesignPlanPayload[];
  spectrumResults: SpectrumQuantPayload[];
  separations: SeparationPlanPayload[];
  campaigns: OptimizationCampaignPayload[];
  updatedAt: string;
}

export interface UnifiedSkillsIPC {
  loadProjectSnapshot(projectId: string): Promise<UnifiedProjectScientificSnapshot>;
  saveDesign(projectId: string, design: DesignPlanPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveSpectrumResult(projectId: string, result: SpectrumQuantPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveSeparation(projectId: string, separation: SeparationPlanPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveCampaign(projectId: string, campaign: OptimizationCampaignPayload): Promise<UnifiedProjectScientificSnapshot>;
  saveTask(projectId: string, task: ResearchWorkflowTaskRecord): Promise<UnifiedProjectScientificSnapshot>;
  saveExperiment(projectId: string, experiment: UnifiedExperimentRecord): Promise<UnifiedProjectScientificSnapshot>;
  probeOptimizationEngines(): Promise<OptimizationEngineRuntimeStatus[]>;
  runOptimizationCalculation(request: {
    campaign: Omit<
      OptimizationCampaignPayload,
      "paretoObservationIds" | "hypervolume" | "modelDiagnostics" | "recommendations" | "interactionSurface"
    >;
  }): Promise<OptimizationCampaignPayload>;
  migrateLegacyProjectData(projectId: string): Promise<{
    migratedExperiments: number;
    migratedSpectrumBatches: number;
    migratedCampaigns: number;
    snapshot: UnifiedProjectScientificSnapshot;
  }>;
}
