/**
 * Multi-Pathway Reaction Coordinate Gibbs Free Energy Profile Engine
 *
 * Implements deterministic physical-chemistry calculations based on:
 * - Kozuch & Shaik Energetic Span Model (Acc. Chem. Res. 2011, 44, 101–110)
 *   for identifying the Turnover-Frequency Determining Intermediate (TDI),
 *   Turnover-Frequency Determining Transition State (TDTS), energetic span (δE),
 *   degree of TOF control (X_TOF), and apparent activation barrier (ΔG‡_eff).
 * - Eyring Transition-State Theory turnover frequency estimation at arbitrary T (K).
 * - Publication-grade standalone SVG diagram renderer & RFC 4180 CSV step exporter.
 */

export const GAS_CONSTANT_J_PER_MOL_K = 8.314462618;
export const GAS_CONSTANT_KJ_PER_MOL_K = GAS_CONSTANT_J_PER_MOL_K / 1000;
export const BOLTZMANN_CONSTANT_J_PER_K = 1.380649e-23;
export const PLANCK_CONSTANT_J_S = 6.62607015e-34;
export const STANDARD_TEMPERATURE_K = 298.15;

export type GibbsStateKind = "intermediate" | "ts" | "reactant" | "product";

export interface GibbsStateInput {
  label: string;
  kind: GibbsStateKind;
  deltaGKJPerMol: number;
  /** Optional 0-based reaction coordinate index for aligning branched pathways. */
  coordinateIndex?: number;
  /** Optional mechanistic note for tooltips or CSV export. */
  note?: string;
}

export interface GibbsPathwayInput {
  id: string;
  name: string;
  color: string;
  states: ReadonlyArray<{
    label: string;
    kind: GibbsStateKind;
    deltaGKJPerMol: number;
    coordinateIndex?: number;
    note?: string;
  }>;
}

export interface GibbsSpanStateSummary {
  stateIndex: number;
  label: string;
  kind: GibbsStateKind;
  deltaGKJPerMol: number;
  /** Kozuch–Shaik degree of TOF control X_TOF in [0, 1]. */
  degreeOfTofControl: number;
}

export interface GibbsElementaryStepSummary {
  fromIndex: number;
  toIndex: number;
  fromLabel: string;
  toLabel: string;
  fromKind: GibbsStateKind;
  toKind: GibbsStateKind;
  stepDeltaGKJPerMol: number;
}

export interface GibbsPathwayAnalysis {
  pathwayId: string;
  pathwayName: string;
  color: string;
  temperatureK: number;
  stateCount: number;
  /** Overall thermodynamic driving force ΔG_rxn = G_product - G_reactant (kJ/mol). */
  deltaGRxnKJPerMol: number;
  /** Thermodynamic equilibrium constant K_eq = exp(-ΔG_rxn / RT) (clamped against overflow). */
  equilibriumConstantKeq: number;
  /** Turnover-Frequency Determining Intermediate (TDI). */
  tdi: GibbsSpanStateSummary | null;
  /** Turnover-Frequency Determining Transition State (TDTS). */
  tdts: GibbsSpanStateSummary | null;
  /**
   * True when TDTS occurs after TDI within the same turnover (j > i);
   * false when TDTS precedes TDI and couples across turnovers via +ΔG_rxn (j < i).
   */
  tdtsAppearsAfterTdi: boolean;
  /** Dominant Kozuch–Shaik energetic span δE (kJ/mol) between TDI and TDTS. */
  energeticSpanKJPerMol: number;
  /** Apparent activation free energy barrier ΔG‡_eff (kJ/mol) from full state partition sum. */
  apparentBarrierKJPerMol: number;
  /** Estimated Eyring turnover frequency TOF (s⁻¹) = (k_B T / h) * exp(-ΔG‡_eff / RT). */
  tofPerSec: number;
  /** Single-span Eyring turnover frequency (s⁻¹) = (k_B T / h) * exp(-δE / RT). */
  singleSpanTofPerSec: number;
  /** Estimated turnover frequency in h⁻¹ (3600 * TOF). */
  tofPerHour: number;
  /** Base-10 logarithm of TOF (s⁻¹). */
  log10TofPerSec: number;
  /** Elementary step-by-step ΔG increments along the reaction coordinate. */
  elementarySteps: ReadonlyArray<GibbsElementaryStepSummary>;
  /** True when at least one explicit `kind === "ts"` state was provided. */
  hasExplicitTransitionStates: boolean;
}

export interface GibbsMultiPathwayAnalysisResult {
  temperatureK: number;
  thermalEnergyRTKJPerMol: number;
  eyringPrefactorPerSec: number;
  pathways: ReadonlyArray<GibbsPathwayAnalysis>;
  fastestPathwayId: string | null;
  mostExergonicPathwayId: string | null;
  /** Apparent barrier advantage ΔΔG‡_eff (kJ/mol) of fastest vs second-fastest pathway. */
  barrierAdvantageTopTwoKJPerMol: number | null;
  /** Kinetic selectivity ratio TOF_fastest / TOF_second at temperatureK. */
  selectivityRatioTopTwo: number | null;
}

export interface GibbsSvgRenderOptions {
  width?: number;
  height?: number;
  title?: string;
  subtitle?: string;
  temperatureK?: number;
  yAxisLabel?: string;
  xAxisLabel?: string;
  showEnergeticSpanInLegend?: boolean;
  highlightDominantSpan?: boolean;
}

export interface GibbsCsvExportOptions {
  temperatureK?: number;
  includeBom?: boolean;
}

/**
 * Realistic preloaded catalytic free-energy profile comparison for
 * aerobic selective oxidation of 5-hydroxymethylfurfural (HMF) to
 * 2,5-diformylfuran (DFF): HMF + 1/2 O2 -> DFF + H2O (ΔG_rxn = -136.8 kJ/mol).
 *
 * Compares cooperative interfacial CuOx/CeO2 against unpromoted CuOx.
 */
export const DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS: ReadonlyArray<GibbsPathwayInput> = [
  {
    id: "cuox-ceo2",
    name: "CuOx/CeO2 (Cu-Ov-Ce Interfacial Site)",
    color: "#2563eb",
    states: [
      { label: "HMF + ½O₂ + *", kind: "reactant", deltaGKJPerMol: 0.0 },
      { label: "HMF* + O*", kind: "intermediate", deltaGKJPerMol: -18.5 },
      { label: "TS1 (O-H)", kind: "ts", deltaGKJPerMol: 24.6 },
      { label: "Alkoxide* + OH*", kind: "intermediate", deltaGKJPerMol: -26.4 },
      { label: "TS2 (β-C-H)", kind: "ts", deltaGKJPerMol: 59.2 },
      { label: "DFF* + H₂O*", kind: "intermediate", deltaGKJPerMol: -118.4 },
      { label: "TS3 (Desorp)", kind: "ts", deltaGKJPerMol: -92.0 },
      { label: "DFF + H₂O + *", kind: "product", deltaGKJPerMol: -136.8 },
    ],
  },
  {
    id: "unpromoted-cuox",
    name: "Unpromoted CuOx",
    color: "#ea580c",
    states: [
      { label: "HMF + ½O₂ + *", kind: "reactant", deltaGKJPerMol: 0.0 },
      { label: "HMF* + O*", kind: "intermediate", deltaGKJPerMol: -6.2 },
      { label: "TS1 (O-H)", kind: "ts", deltaGKJPerMol: 44.8 },
      { label: "Alkoxide* + OH*", kind: "intermediate", deltaGKJPerMol: -11.0 },
      { label: "TS2 (β-C-H)", kind: "ts", deltaGKJPerMol: 91.5 },
      { label: "DFF* + H₂O*", kind: "intermediate", deltaGKJPerMol: -108.0 },
      { label: "TS3 (Desorp)", kind: "ts", deltaGKJPerMol: -74.5 },
      { label: "DFF + H₂O + *", kind: "product", deltaGKJPerMol: -136.8 },
    ],
  },
];

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function sanitizeSvgColor(raw: string, fallback = "#2563eb"): string {
  const trimmed = raw.trim();
  if (/^(#[0-9a-fA-F]{3,8}|rgba?\([^()<>"']+\)|hsla?\([^()<>"']+\)|[a-zA-Z]{3,24})$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

/**
 * Formats an individual state's free-energy value for diagram annotation:
 * - Zero energy: `0.0` (or `0.0‡` for TS, `0.0 kJ/mol` for terminal state)
 * - Transition states: signed with double-dagger, e.g. `+18.4‡` or `-12.0‡`
 * - Terminal state: includes `kJ/mol` unit, e.g. `-12.6 kJ/mol`
 * - Intermediate states: signed compact value, e.g. `-18.5`, `+14.2`
 */
export function formatGibbsEnergyLabel(
  deltaGKJPerMol: number,
  kind: GibbsStateKind,
  isTerminalState = false,
): string {
  if (!Number.isFinite(deltaGKJPerMol)) {
    return "0.0";
  }
  const rounded = Math.abs(deltaGKJPerMol) < 0.05 ? 0 : Number(deltaGKJPerMol.toFixed(1));
  const numericText =
    rounded === 0
      ? "0.0"
      : rounded > 0
        ? `+${rounded.toFixed(1)}`
        : rounded.toFixed(1);

  if (kind === "ts") {
    return `${numericText}‡`;
  }
  if (isTerminalState) {
    return `${numericText} kJ/mol`;
  }
  return numericText;
}

function safeExp(exponent: number): number {
  if (exponent > 700) return Number.POSITIVE_INFINITY;
  if (exponent < -745) return 0;
  return Math.exp(exponent);
}

interface IndexedState {
  index: number;
  label: string;
  kind: GibbsStateKind;
  deltaGKJPerMol: number;
}

function analyzeSingleGibbsPathway(
  pathway: GibbsPathwayInput,
  temperatureK: number,
  rtKJPerMol: number,
  eyringPrefactorPerSec: number,
): GibbsPathwayAnalysis {
  const validStates: IndexedState[] = pathway.states
    .map((s, index) => ({
      index,
      label: s.label,
      kind: s.kind,
      deltaGKJPerMol: s.deltaGKJPerMol,
    }))
    .filter((s) => Number.isFinite(s.deltaGKJPerMol));

  const elementarySteps: GibbsElementaryStepSummary[] = [];
  for (let k = 0; k + 1 < validStates.length; k += 1) {
    const prev = validStates[k]!;
    const next = validStates[k + 1]!;
    elementarySteps.push({
      fromIndex: prev.index,
      toIndex: next.index,
      fromLabel: prev.label,
      toLabel: next.label,
      fromKind: prev.kind,
      toKind: next.kind,
      stepDeltaGKJPerMol: next.deltaGKJPerMol - prev.deltaGKJPerMol,
    });
  }

  if (validStates.length === 0) {
    return {
      pathwayId: pathway.id,
      pathwayName: pathway.name,
      color: pathway.color,
      temperatureK,
      stateCount: 0,
      deltaGRxnKJPerMol: 0,
      equilibriumConstantKeq: 1,
      tdi: null,
      tdts: null,
      tdtsAppearsAfterTdi: true,
      energeticSpanKJPerMol: 0,
      apparentBarrierKJPerMol: 0,
      tofPerSec: eyringPrefactorPerSec,
      singleSpanTofPerSec: eyringPrefactorPerSec,
      tofPerHour: eyringPrefactorPerSec * 3600,
      log10TofPerSec: Math.log10(eyringPrefactorPerSec),
      elementarySteps,
      hasExplicitTransitionStates: false,
    };
  }

  // Overall thermodynamic driving force ΔG_rxn = G(product) - G(reactant)
  const firstReactant =
    validStates.find((s) => s.kind === "reactant") ??
    validStates.find((s) => s.kind !== "ts") ??
    validStates[0]!;

  let lastProduct: IndexedState | undefined;
  for (let k = validStates.length - 1; k >= 0; k -= 1) {
    if (validStates[k]!.kind === "product") {
      lastProduct = validStates[k]!;
      break;
    }
  }
  if (!lastProduct) {
    for (let k = validStates.length - 1; k >= 0; k -= 1) {
      if (validStates[k]!.kind !== "ts") {
        lastProduct = validStates[k]!;
        break;
      }
    }
  }
  const terminalState = lastProduct ?? validStates[validStates.length - 1]!;

  const deltaGRxnKJPerMol = terminalState.deltaGKJPerMol - firstReactant.deltaGKJPerMol;
  const equilibriumConstantKeq = safeExp(-deltaGRxnKJPerMol / rtKJPerMol);

  const tsStates = validStates.filter((s) => s.kind === "ts");
  // In a closed catalytic cycle, `product` represents regenerated catalyst + released product
  // (G_0 + ΔG_rxn), while `reactant` and `intermediate` states represent in-cycle resting minima.
  let candidateIntermediates = validStates.filter(
    (s) => s.kind === "reactant" || s.kind === "intermediate",
  );
  if (candidateIntermediates.length === 0) {
    candidateIntermediates = validStates.filter((s) => s.kind !== "ts");
  }
  // If every state is somehow a single kind or no explicit TS exists, handle gracefully
  if (tsStates.length === 0 || candidateIntermediates.length === 0) {
    // Fallback without explicit TS: find greatest uphill climb (min prior state -> max subsequent state)
    let bestMin = validStates[0]!;
    let bestMax = validStates[0]!;
    let bestClimb = 0;
    let runningMin = validStates[0]!;

    for (const st of validStates) {
      if (st.deltaGKJPerMol < runningMin.deltaGKJPerMol) {
        runningMin = st;
      }
      const climb = st.deltaGKJPerMol - runningMin.deltaGKJPerMol;
      if (climb > bestClimb) {
        bestClimb = climb;
        bestMin = runningMin;
        bestMax = st;
      }
    }

    const span = Math.max(0, bestClimb);
    const tof = eyringPrefactorPerSec * safeExp(-span / rtKJPerMol);
    const log10Tof =
      Math.log10(eyringPrefactorPerSec) - span / (rtKJPerMol * Math.LN10);

    return {
      pathwayId: pathway.id,
      pathwayName: pathway.name,
      color: pathway.color,
      temperatureK,
      stateCount: validStates.length,
      deltaGRxnKJPerMol,
      equilibriumConstantKeq,
      tdi: {
        stateIndex: bestMin.index,
        label: bestMin.label,
        kind: bestMin.kind,
        deltaGKJPerMol: bestMin.deltaGKJPerMol,
        degreeOfTofControl: 1,
      },
      tdts: {
        stateIndex: bestMax.index,
        label: bestMax.label,
        kind: bestMax.kind,
        deltaGKJPerMol: bestMax.deltaGKJPerMol,
        degreeOfTofControl: 1,
      },
      tdtsAppearsAfterTdi: bestMax.index >= bestMin.index,
      energeticSpanKJPerMol: span,
      apparentBarrierKJPerMol: span,
      tofPerSec: tof,
      singleSpanTofPerSec: tof,
      tofPerHour: tof * 3600,
      log10TofPerSec: log10Tof,
      elementarySteps,
      hasExplicitTransitionStates: false,
    };
  }

  // Kozuch–Shaik Energetic Span Matrix δE_{i,j}:
  // For exergonic / thermoneutral catalytic cycles (ΔG_rxn <= 0):
  //   δE(I_i, T_j) = G(T_j) - G(I_i)               if j > i  (TDTS after TDI)
  //   δE(I_i, T_j) = G(T_j) - G(I_i) + ΔG_rxn      if j < i  (TDTS before TDI, next turnover)
  // For endergonic pathways (ΔG_rxn > 0), spontaneous multi-turnover wrap-around does not occur,
  // so forward spans (j > i) govern single-pass barrier height.
  interface SpanPair {
    iIdx: number;
    jIdx: number;
    inter: IndexedState;
    ts: IndexedState;
    afterTdi: boolean;
    spanKJPerMol: number;
  }

  const pairs: SpanPair[] = [];
  for (let iIdx = 0; iIdx < candidateIntermediates.length; iIdx += 1) {
    const inter = candidateIntermediates[iIdx]!;
    for (let jIdx = 0; jIdx < tsStates.length; jIdx += 1) {
      const ts = tsStates[jIdx]!;
      const afterTdi = ts.index > inter.index;
      if (!afterTdi && deltaGRxnKJPerMol > 0) {
        continue;
      }
      const spanKJPerMol = afterTdi
        ? ts.deltaGKJPerMol - inter.deltaGKJPerMol
        : ts.deltaGKJPerMol - inter.deltaGKJPerMol + deltaGRxnKJPerMol;
      pairs.push({ iIdx, jIdx, inter, ts, afterTdi, spanKJPerMol });
    }
  }

  // Edge fallback if ΔG_rxn > 0 and every TS happened to precede every intermediate
  if (pairs.length === 0) {
    for (let iIdx = 0; iIdx < candidateIntermediates.length; iIdx += 1) {
      const inter = candidateIntermediates[iIdx]!;
      for (let jIdx = 0; jIdx < tsStates.length; jIdx += 1) {
        const ts = tsStates[jIdx]!;
        pairs.push({
          iIdx,
          jIdx,
          inter,
          ts,
          afterTdi: ts.index > inter.index,
          spanKJPerMol: ts.deltaGKJPerMol - inter.deltaGKJPerMol,
        });
      }
    }
  }

  // Find dominant (TDI, TDTS) pair maximizing δE (preferring forward in-turn pair on exact tie)
  let dominant = pairs[0]!;
  for (let p = 1; p < pairs.length; p += 1) {
    const candidate = pairs[p]!;
    if (
      candidate.spanKJPerMol > dominant.spanKJPerMol + 1e-12 ||
      (Math.abs(candidate.spanKJPerMol - dominant.spanKJPerMol) <= 1e-12 &&
        candidate.afterTdi &&
        !dominant.afterTdi)
    ) {
      dominant = candidate;
    }
  }

  const maxRawSpan = dominant.spanKJPerMol;
  const energeticSpanKJPerMol = Math.max(0, maxRawSpan);

  // Numerically stable log-sum-exp partition sum for apparent barrier ΔG‡_eff and X_TOF:
  // sum_{i,j} exp(δE_{i,j} / RT) = exp(maxRawSpan / RT) * sum_{i,j} exp((δE_{i,j} - maxRawSpan) / RT)
  const interWeights = new Array<number>(candidateIntermediates.length).fill(0);
  const tsWeights = new Array<number>(tsStates.length).fill(0);
  let totalScaledWeight = 0;

  for (const pair of pairs) {
    const w = Math.exp((pair.spanKJPerMol - maxRawSpan) / rtKJPerMol);
    interWeights[pair.iIdx]! += w;
    tsWeights[pair.jIdx]! += w;
    totalScaledWeight += w;
  }

  const safeTotalWeight = totalScaledWeight > 0 ? totalScaledWeight : 1;
  const rawApparentBarrier = maxRawSpan + rtKJPerMol * Math.log(safeTotalWeight);
  const apparentBarrierKJPerMol = Math.max(0, rawApparentBarrier);

  const tofPerSec =
    eyringPrefactorPerSec * safeExp(-apparentBarrierKJPerMol / rtKJPerMol);
  const singleSpanTofPerSec =
    eyringPrefactorPerSec * safeExp(-energeticSpanKJPerMol / rtKJPerMol);
  const log10TofPerSec =
    Math.log10(eyringPrefactorPerSec) -
    apparentBarrierKJPerMol / (rtKJPerMol * Math.LN10);

  const tdiDegree = interWeights[dominant.iIdx]! / safeTotalWeight;
  const tdtsDegree = tsWeights[dominant.jIdx]! / safeTotalWeight;

  return {
    pathwayId: pathway.id,
    pathwayName: pathway.name,
    color: pathway.color,
    temperatureK,
    stateCount: validStates.length,
    deltaGRxnKJPerMol,
    equilibriumConstantKeq,
    tdi: {
      stateIndex: dominant.inter.index,
      label: dominant.inter.label,
      kind: dominant.inter.kind,
      deltaGKJPerMol: dominant.inter.deltaGKJPerMol,
      degreeOfTofControl: Number(tdiDegree.toFixed(6)),
    },
    tdts: {
      stateIndex: dominant.ts.index,
      label: dominant.ts.label,
      kind: dominant.ts.kind,
      deltaGKJPerMol: dominant.ts.deltaGKJPerMol,
      degreeOfTofControl: Number(tdtsDegree.toFixed(6)),
    },
    tdtsAppearsAfterTdi: dominant.afterTdi,
    energeticSpanKJPerMol,
    apparentBarrierKJPerMol,
    tofPerSec,
    singleSpanTofPerSec,
    tofPerHour: tofPerSec * 3600,
    log10TofPerSec,
    elementarySteps,
    hasExplicitTransitionStates: true,
  };
}

/**
 * Analyzes one or more reaction pathways using the Kozuch–Shaik energetic span model
 * and Eyring transition-state theory at `temperatureK` (default 298.15 K).
 */
export function analyzeGibbsPathways(
  pathways: ReadonlyArray<GibbsPathwayInput>,
  temperatureK: number = STANDARD_TEMPERATURE_K,
): GibbsMultiPathwayAnalysisResult {
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    throw new RangeError("temperatureK must be a finite positive temperature in Kelvin.");
  }

  const thermalEnergyRTKJPerMol = GAS_CONSTANT_KJ_PER_MOL_K * temperatureK;
  const eyringPrefactorPerSec =
    (BOLTZMANN_CONSTANT_J_PER_K * temperatureK) / PLANCK_CONSTANT_J_S;

  const analyzed = pathways.map((pathway) =>
    analyzeSingleGibbsPathway(
      pathway,
      temperatureK,
      thermalEnergyRTKJPerMol,
      eyringPrefactorPerSec,
    ),
  );

  const nonEmpty = analyzed.filter((p) => p.stateCount > 0);

  let fastestPathwayId: string | null = null;
  let mostExergonicPathwayId: string | null = null;
  let barrierAdvantageTopTwoKJPerMol: number | null = null;
  let selectivityRatioTopTwo: number | null = null;

  if (nonEmpty.length > 0) {
    const sortedByBarrier = [...nonEmpty].sort(
      (a, b) => a.apparentBarrierKJPerMol - b.apparentBarrierKJPerMol,
    );
    fastestPathwayId = sortedByBarrier[0]!.pathwayId;

    if (sortedByBarrier.length >= 2) {
      const best = sortedByBarrier[0]!;
      const second = sortedByBarrier[1]!;
      barrierAdvantageTopTwoKJPerMol =
        second.apparentBarrierKJPerMol - best.apparentBarrierKJPerMol;
      selectivityRatioTopTwo = safeExp(
        barrierAdvantageTopTwoKJPerMol / thermalEnergyRTKJPerMol,
      );
    }

    const sortedByDrivingForce = [...nonEmpty].sort(
      (a, b) => a.deltaGRxnKJPerMol - b.deltaGRxnKJPerMol,
    );
    mostExergonicPathwayId = sortedByDrivingForce[0]!.pathwayId;
  }

  return {
    temperatureK,
    thermalEnergyRTKJPerMol,
    eyringPrefactorPerSec,
    pathways: analyzed,
    fastestPathwayId,
    mostExergonicPathwayId,
    barrierAdvantageTopTwoKJPerMol,
    selectivityRatioTopTwo,
  };
}

function chooseNiceTickStep(rawRange: number, targetTicks = 6): number {
  const safeRange = Math.max(rawRange, 10);
  const rough = safeRange / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  if (norm <= 1.2) return 1 * mag;
  if (norm <= 2.2) return 2 * mag;
  if (norm <= 2.8) return 2.5 * mag;
  if (norm <= 6.0) return 5 * mag;
  return 10 * mag;
}

/**
 * Renders a publication-grade standalone `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 400">`
 * free-energy profile diagram with horizontal energy step bars, C¹-smooth cubic-bezier
 * transition-state connectors peaking cleanly at `kind === "ts"` states, collision-aware
 * energy labels (`0.0`, `+18.4‡`, `-12.6 kJ/mol`), zero-energy dashed reference line,
 * Y-axis ticks, X-axis stage labels, and pathway legend.
 */
export function renderGibbsFreeEnergyProfileSvg(
  pathways: ReadonlyArray<GibbsPathwayInput>,
  opts: GibbsSvgRenderOptions = {},
): string {
  const width = opts.width && opts.width >= 320 ? Math.round(opts.width) : 760;
  const height = opts.height && opts.height >= 240 ? Math.round(opts.height) : 400;
  const temperatureK =
    opts.temperatureK && Number.isFinite(opts.temperatureK) && opts.temperatureK > 0
      ? opts.temperatureK
      : STANDARD_TEMPERATURE_K;

  const title = opts.title ?? "Gibbs Free Energy Profile";
  const yAxisLabel = opts.yAxisLabel ?? "Relative Gibbs Free Energy ΔG (kJ/mol)";
  const xAxisLabel = opts.xAxisLabel ?? "Reaction Coordinate";
  const showSpanInLegend = opts.showEnergeticSpanInLegend !== false;
  const highlightSpan = opts.highlightDominantSpan !== false;

  const analysis = analyzeGibbsPathways(pathways, temperatureK);
  const analysisById = new Map(analysis.pathways.map((a) => [a.pathwayId, a]));

  const plotLeft = 76;
  const plotRight = width - 28;
  const plotTop = 64;
  const plotBottom = height - 66;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  // Gather energy range (always including 0.0 kJ/mol reference)
  const allEnergies: number[] = [0];
  let maxCoordinateIndex = 0;
  const stageLabelsByCoord = new Map<number, { label: string; kind: GibbsStateKind }>();

  for (const pw of pathways) {
    pw.states.forEach((st, idx) => {
      if (Number.isFinite(st.deltaGKJPerMol)) {
        allEnergies.push(st.deltaGKJPerMol);
      }
      const coord =
        typeof st.coordinateIndex === "number" &&
        Number.isFinite(st.coordinateIndex) &&
        st.coordinateIndex >= 0
          ? Math.round(st.coordinateIndex)
          : idx;
      if (coord > maxCoordinateIndex) {
        maxCoordinateIndex = coord;
      }
      if (!stageLabelsByCoord.has(coord)) {
        stageLabelsByCoord.set(coord, { label: st.label, kind: st.kind });
      }
    });
  }

  const rawMinG = Math.min(...allEnergies);
  const rawMaxG = Math.max(...allEnergies);
  const rawSpan = Math.max(20, rawMaxG - rawMinG);
  const padG = rawSpan * 0.16;

  const tickStep = chooseNiceTickStep(rawMaxG - rawMinG + 2 * padG, 6);
  const yMin = Math.floor((rawMinG - padG) / tickStep) * tickStep;
  const yMax = Math.ceil((rawMaxG + padG) / tickStep) * tickStep;
  const safeYRange = Math.max(tickStep, yMax - yMin);

  const yToPx = (g: number): number =>
    Number((plotBottom - ((g - yMin) / safeYRange) * plotHeight).toFixed(2));

  const totalSteps = Math.max(1, maxCoordinateIndex + 1);
  const innerMarginX = Math.min(44, Math.max(24, plotWidth / (totalSteps * 2 + 1)));
  const usableWidth = Math.max(40, plotWidth - 2 * innerMarginX);
  const stepSpacing = totalSteps > 1 ? usableWidth / (totalSteps - 1) : 0;

  const xToPx = (coordIdx: number): number =>
    Number(
      (
        totalSteps === 1
          ? plotLeft + plotWidth / 2
          : plotLeft + innerMarginX + coordIdx * stepSpacing
      ).toFixed(2),
    );

  const halfBar = Number(
    Math.min(20, Math.max(9, totalSteps > 1 ? stepSpacing * 0.24 : 22)).toFixed(2),
  );

  // Build Y-axis ticks & grid lines
  const yTicks: number[] = [];
  for (let v = yMin; v <= yMax + tickStep * 1e-6; v += tickStep) {
    const cleanV = Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(4));
    yTicks.push(cleanV);
  }

  const gridAndTicksSvg: string[] = [];
  for (const tickVal of yTicks) {
    const py = yToPx(tickVal);
    const isZero = Math.abs(tickVal) < 1e-9;
    if (!isZero) {
      gridAndTicksSvg.push(
        `    <line x1="${plotLeft}" y1="${py}" x2="${plotRight}" y2="${py}" stroke="#e2e8f0" stroke-width="1" />`,
      );
    }
    gridAndTicksSvg.push(
      `    <line class="gibbs-y-tick" x1="${plotLeft - 5}" y1="${py}" x2="${plotLeft}" y2="${py}" stroke="#475569" stroke-width="1.2" />`,
      `    <text x="${plotLeft - 9}" y="${(py + 3.8).toFixed(2)}" text-anchor="end" font-size="10.5" fill="#475569" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(String(tickVal))}</text>`,
    );
  }

  // Zero-energy dashed reference line
  const zeroY = yToPx(0);
  const zeroLineSvg = `  <line class="gibbs-zero-reference" data-role="zero-energy-reference" x1="${plotLeft}" y1="${zeroY}" x2="${plotRight}" y2="${zeroY}" stroke="#64748b" stroke-width="1.35" stroke-dasharray="6 4" />`;

  // Track placed energy label positions per coordinate column to avoid multi-pathway overlap
  const placedLabelsByCoord = new Map<number, number[]>();

  const pathwayCurvesSvg: string[] = [];
  const pathwayBarsSvg: string[] = [];
  const pathwayLabelsSvg: string[] = [];
  const spanHighlightSvg: string[] = [];

  pathways.forEach((pw, pwIdx) => {
    const color = sanitizeSvgColor(pw.color, pwIdx === 0 ? "#2563eb" : "#ea580c");
    const pwAnalysis = analysisById.get(pw.id);

    const points = pw.states
      .map((st, idx) => {
        const coord =
          typeof st.coordinateIndex === "number" &&
          Number.isFinite(st.coordinateIndex) &&
          st.coordinateIndex >= 0
            ? Math.round(st.coordinateIndex)
            : idx;
        return {
          stateIndex: idx,
          coord,
          label: st.label,
          kind: st.kind,
          g: st.deltaGKJPerMol,
          cx: xToPx(coord),
          cy: yToPx(st.deltaGKJPerMol),
        };
      })
      .filter((pt) => Number.isFinite(pt.g));

    if (points.length === 0) return;

    // 1. Connectors between consecutive states along pathway
    //    - Segments entering or leaving a `ts` state use C¹-smooth cubic Beziers with horizontal
    //      tangents at both the energy step plateau edge and the TS apex (peaking cleanly at TS!).
    //    - Direct intermediate-to-intermediate barrierless transitions use dashed S-curve Beziers.
    for (let k = 0; k + 1 < points.length; k += 1) {
      const a = points[k]!;
      const b = points[k + 1]!;
      const startX = a.kind === "ts" ? a.cx : Number((a.cx + halfBar).toFixed(2));
      const endX = b.kind === "ts" ? b.cx : Number((b.cx - halfBar).toFixed(2));
      const dx = Math.max(4, endX - startX);

      if (a.kind !== "ts" && b.kind === "ts") {
        // Ascending / approaching TS apex with zero slope at both ends
        const c1x = Number((startX + dx * 0.46).toFixed(2));
        const c2x = Number((endX - dx * 0.36).toFixed(2));
        pathwayCurvesSvg.push(
          `    <path class="gibbs-ts-connector" data-pathway="${escapeXml(pw.id)}" d="M ${startX} ${a.cy} C ${c1x} ${a.cy}, ${c2x} ${b.cy}, ${endX} ${b.cy}" fill="none" stroke="${color}" stroke-width="2.2" />`,
        );
      } else if (a.kind === "ts" && b.kind !== "ts") {
        // Descending from TS apex to next step plateau with zero slope at both ends
        const c1x = Number((startX + dx * 0.36).toFixed(2));
        const c2x = Number((endX - dx * 0.46).toFixed(2));
        pathwayCurvesSvg.push(
          `    <path class="gibbs-ts-connector" data-pathway="${escapeXml(pw.id)}" d="M ${startX} ${a.cy} C ${c1x} ${a.cy}, ${c2x} ${b.cy}, ${endX} ${b.cy}" fill="none" stroke="${color}" stroke-width="2.2" />`,
        );
      } else if (a.kind === "ts" && b.kind === "ts") {
        const midX = Number(((startX + endX) / 2).toFixed(2));
        pathwayCurvesSvg.push(
          `    <path class="gibbs-ts-connector" data-pathway="${escapeXml(pw.id)}" d="M ${startX} ${a.cy} C ${midX} ${a.cy}, ${midX} ${b.cy}, ${endX} ${b.cy}" fill="none" stroke="${color}" stroke-width="2.2" />`,
        );
      } else {
        // Barrierless step between two non-TS plateaus: dashed cubic Bezier connector
        const c1x = Number((startX + dx * 0.45).toFixed(2));
        const c2x = Number((endX - dx * 0.45).toFixed(2));
        pathwayCurvesSvg.push(
          `    <path class="gibbs-step-connector" data-pathway="${escapeXml(pw.id)}" d="M ${startX} ${a.cy} C ${c1x} ${a.cy}, ${c2x} ${b.cy}, ${endX} ${b.cy}" fill="none" stroke="${color}" stroke-width="1.65" stroke-dasharray="4 3" opacity="0.88" />`,
        );
      }
    }

    // 2. Horizontal energy step bars & TS peak markers + energy labels
    points.forEach((pt, idx) => {
      const isTerminal = idx === points.length - 1;
      const isTdi = pwAnalysis?.tdi?.stateIndex === pt.stateIndex;
      const isTdts = pwAnalysis?.tdts?.stateIndex === pt.stateIndex;

      if (pt.kind === "ts") {
        const tsCapHalf = Number(Math.min(7, halfBar * 0.42).toFixed(2));
        pathwayBarsSvg.push(
          `    <line class="gibbs-ts-cap" data-pathway="${escapeXml(pw.id)}" data-kind="ts" x1="${(pt.cx - tsCapHalf).toFixed(2)}" y1="${pt.cy}" x2="${(pt.cx + tsCapHalf).toFixed(2)}" y2="${pt.cy}" stroke="${color}" stroke-width="2.6" stroke-linecap="round" />`,
          `    <circle class="gibbs-ts-apex" data-pathway="${escapeXml(pw.id)}" cx="${pt.cx}" cy="${pt.cy}" r="3.3" fill="#ffffff" stroke="${color}" stroke-width="2.1" />`,
        );
      } else {
        const x1 = (pt.cx - halfBar).toFixed(2);
        const x2 = (pt.cx + halfBar).toFixed(2);
        pathwayBarsSvg.push(
          `    <line class="gibbs-step-bar" data-pathway="${escapeXml(pw.id)}" data-kind="${pt.kind}" x1="${x1}" y1="${pt.cy}" x2="${x2}" y2="${pt.cy}" stroke="${color}" stroke-width="3.6" stroke-linecap="round" />`,
        );
      }

      if (highlightSpan && pw.id === analysis.fastestPathwayId && (isTdi || isTdts)) {
        const tag = isTdts ? "TDTS" : "TDI";
        spanHighlightSvg.push(
          `    <circle class="gibbs-span-marker" data-span-role="${tag}" cx="${pt.cx}" cy="${pt.cy}" r="6.2" fill="none" stroke="${color}" stroke-width="1.4" stroke-dasharray="2.5 2" />`,
        );
      }

      // Format energy label (`0.0`, `+18.4‡`, `-12.6 kJ/mol`)
      const energyText = formatGibbsEnergyLabel(pt.g, pt.kind, isTerminal);
      const existingYs = placedLabelsByCoord.get(pt.coord) ?? [];

      // Default placement: TS peaks place label above; deep minima place below if crowded
      let labelY = pt.kind === "ts" ? pt.cy - 10 : pt.cy - 8;
      for (const prevY of existingYs) {
        if (Math.abs(labelY - prevY) < 12) {
          // Offset below bar if above slot is already occupied (e.g. shared 0.0 reactant or -136.8 product)
          const candidateBelow = pt.cy + 15;
          if (existingYs.every((y) => Math.abs(candidateBelow - y) >= 11)) {
            labelY = candidateBelow;
          } else {
            labelY = prevY - 13;
          }
        }
      }
      labelY = Math.max(plotTop + 10, Math.min(plotBottom - 4, labelY));
      existingYs.push(labelY);
      placedLabelsByCoord.set(pt.coord, existingYs);

      const anchor = isTerminal && pt.cx > plotRight - 64 ? "end" : "middle";
      const labelX =
        anchor === "end" ? Number((pt.cx + halfBar).toFixed(2)) : pt.cx;

      pathwayLabelsSvg.push(
        `    <text class="gibbs-energy-label" data-pathway="${escapeXml(pw.id)}" data-kind="${pt.kind}" x="${labelX}" y="${labelY.toFixed(2)}" text-anchor="${anchor}" font-size="10" font-weight="${pt.kind === "ts" ? "650" : "550"}" fill="${color}" stroke="#ffffff" stroke-width="2.8" paint-order="stroke" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(energyText)}</text>`,
      );
    });
  });

  // Build X-axis stage labels
  const xStageLabelsSvg: string[] = [];
  const sortedCoords = [...stageLabelsByCoord.keys()].sort((a, b) => a - b);
  for (const coord of sortedCoords) {
    const meta = stageLabelsByCoord.get(coord)!;
    const cx = xToPx(coord);
    const shortLabel =
      meta.label.length > 16 ? `${meta.label.slice(0, 15)}…` : meta.label;
    xStageLabelsSvg.push(
      `    <line x1="${cx}" y1="${plotBottom}" x2="${cx}" y2="${plotBottom + 4}" stroke="#475569" stroke-width="1.2" />`,
      `    <text x="${cx}" y="${plotBottom + 17}" text-anchor="middle" font-size="9.5" font-weight="${meta.kind === "ts" ? "600" : "500"}" fill="${meta.kind === "ts" ? "#334155" : "#475569"}" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(shortLabel)}</text>`,
    );
  }

  // Build pathway legend in top header bar
  const legendItemsSvg: string[] = [];
  let legendCursorX = plotRight;
  for (let idx = pathways.length - 1; idx >= 0; idx -= 1) {
    const pw = pathways[idx]!;
    const color = sanitizeSvgColor(pw.color, idx === 0 ? "#2563eb" : "#ea580c");
    const pwAnalysis = analysisById.get(pw.id);
    const spanSuffix =
      showSpanInLegend && pwAnalysis && pwAnalysis.stateCount > 0
        ? ` (δE = ${pwAnalysis.energeticSpanKJPerMol.toFixed(1)} kJ/mol)`
        : "";
    const legendLabel = `${pw.name}${spanSuffix}`;
    const estTextWidth = Math.min(270, legendLabel.length * 5.7 + 26);
    const itemStartX = Math.max(plotLeft + 180, legendCursorX - estTextWidth);

    legendItemsSvg.push(
      `    <g class="gibbs-legend-item" data-pathway="${escapeXml(pw.id)}">`,
      `      <line x1="${itemStartX.toFixed(1)}" y1="24" x2="${(itemStartX + 18).toFixed(1)}" y2="24" stroke="${color}" stroke-width="3.4" stroke-linecap="round" />`,
      `      <circle cx="${(itemStartX + 9).toFixed(1)}" cy="24" r="2.6" fill="#ffffff" stroke="${color}" stroke-width="1.8" />`,
      `      <text x="${(itemStartX + 24).toFixed(1)}" y="27.5" font-size="10.5" font-weight="600" fill="#1e293b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(legendLabel)}</text>`,
      `    </g>`,
    );
    legendCursorX = itemStartX - 14;
  }
  legendItemsSvg.reverse();

  const subtitleText =
    opts.subtitle ??
    `Kozuch–Shaik Energetic Span Analysis · T = ${temperatureK.toFixed(2)} K`;

  const yTitleCenterY = Number(((plotTop + plotBottom) / 2).toFixed(2));
  const xTitleCenterX = Number(((plotLeft + plotRight) / 2).toFixed(2));

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">`,
    `  <rect x="0" y="0" width="${width}" height="${height}" rx="10" fill="#ffffff" />`,
    `  <text x="${plotLeft}" y="24" font-size="13.5" font-weight="700" fill="#0f172a" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(title)}</text>`,
    `  <text x="${plotLeft}" y="41" font-size="10.2" fill="#64748b" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(subtitleText)}</text>`,
    `  <g class="gibbs-legend" data-role="pathway-legend">`,
    ...legendItemsSvg,
    `  </g>`,
    `  <g class="gibbs-grid-and-y-ticks" data-role="y-axis-ticks">`,
    ...gridAndTicksSvg,
    `  </g>`,
    zeroLineSvg,
    `  <line x1="${plotLeft}" y1="${plotTop}" x2="${plotLeft}" y2="${plotBottom}" stroke="#334155" stroke-width="1.4" />`,
    `  <line x1="${plotLeft}" y1="${plotBottom}" x2="${plotRight}" y2="${plotBottom}" stroke="#334155" stroke-width="1.4" />`,
    `  <g class="gibbs-x-stages" data-role="x-axis-stages">`,
    ...xStageLabelsSvg,
    `  </g>`,
    `  <text x="18" y="${yTitleCenterY}" transform="rotate(-90 18 ${yTitleCenterY})" text-anchor="middle" font-size="11" font-weight="600" fill="#334155" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(yAxisLabel)}</text>`,
    `  <text x="${xTitleCenterX}" y="${height - 14}" text-anchor="middle" font-size="11" font-weight="600" fill="#334155" font-family="system-ui, -apple-system, Segoe UI, sans-serif">${escapeXml(xAxisLabel)}</text>`,
    `  <g class="gibbs-connectors">`,
    ...pathwayCurvesSvg,
    `  </g>`,
    `  <g class="gibbs-bars">`,
    ...pathwayBarsSvg,
    `  </g>`,
    `  <g class="gibbs-span-highlights">`,
    ...spanHighlightSvg,
    `  </g>`,
    `  <g class="gibbs-labels">`,
    ...pathwayLabelsSvg,
    `  </g>`,
    `</svg>`,
  ].join("\n");
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports all pathway free-energy steps and Kozuch–Shaik energetic span diagnostics
 * (`TDI`, `TDTS`, `δE`, `ΔG‡_eff`, Eyring `TOF`) as an RFC 4180 CSV table.
 */
export function exportGibbsProfileCsv(
  pathways: ReadonlyArray<GibbsPathwayInput>,
  opts: GibbsCsvExportOptions = {},
): string {
  const temperatureK =
    opts.temperatureK && Number.isFinite(opts.temperatureK) && opts.temperatureK > 0
      ? opts.temperatureK
      : STANDARD_TEMPERATURE_K;

  const analysis = analyzeGibbsPathways(pathways, temperatureK);
  const analysisById = new Map(analysis.pathways.map((a) => [a.pathwayId, a]));

  const headers = [
    "pathway_id",
    "pathway_name",
    "step_index",
    "state_label",
    "state_kind",
    "delta_g_kj_per_mol",
    "step_delta_g_kj_per_mol",
    "is_tdi",
    "is_tdts",
    "temperature_k",
    "pathway_delta_g_rxn_kj_per_mol",
    "pathway_energetic_span_kj_per_mol",
    "pathway_apparent_barrier_kj_per_mol",
    "pathway_tof_per_s",
  ];

  const rows: string[] = [headers.map(escapeCsvCell).join(",")];

  for (const pw of pathways) {
    const pwAnalysis = analysisById.get(pw.id);
    pw.states.forEach((st, idx) => {
      const prev = idx > 0 ? pw.states[idx - 1] : undefined;
      const stepDelta =
        prev && Number.isFinite(prev.deltaGKJPerMol) && Number.isFinite(st.deltaGKJPerMol)
          ? (st.deltaGKJPerMol - prev.deltaGKJPerMol).toFixed(2)
          : "0.00";
      const isTdi = pwAnalysis?.tdi?.stateIndex === idx;
      const isTdts = pwAnalysis?.tdts?.stateIndex === idx;

      const cells: Array<string | number | boolean> = [
        pw.id,
        pw.name,
        idx,
        st.label,
        st.kind,
        Number.isFinite(st.deltaGKJPerMol) ? st.deltaGKJPerMol.toFixed(2) : "0.00",
        stepDelta,
        Boolean(isTdi),
        Boolean(isTdts),
        temperatureK.toFixed(2),
        pwAnalysis ? pwAnalysis.deltaGRxnKJPerMol.toFixed(2) : "0.00",
        pwAnalysis ? pwAnalysis.energeticSpanKJPerMol.toFixed(2) : "0.00",
        pwAnalysis ? pwAnalysis.apparentBarrierKJPerMol.toFixed(2) : "0.00",
        pwAnalysis ? pwAnalysis.tofPerSec.toExponential(4) : "0.0000e+0",
      ];
      rows.push(cells.map(escapeCsvCell).join(","));
    });
  }

  const csvBody = rows.join("\n");
  return opts.includeBom ? `\uFEFF${csvBody}` : csvBody;
}
