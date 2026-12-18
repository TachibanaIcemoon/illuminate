import React, { useMemo, useState } from "react";
import {
  integrateReactionNetwork,
  type ReactionOptimizationObjective,
  type ReactionStep,
} from "../../../shared/scientific-engines/kinetics/rk45ReactionNetworkOde";
import {
  analyzeRpkaSameExcess,
  computeRpkaGraphicalRateProfile,
  optimizeVtnaReactionOrders,
  type RpkaSameExcessDiagnosis,
  type VtnaKineticRunInput,
  type VtnaOverlayAxis,
} from "../../../shared/scientific-engines/kinetics/vtnaBurésKineticOverlay";
import {
  fitHammettCorrelation,
  fitTaftCorrelation,
  HAMMETT_SUBSTITUENT_LIST,
  predictHammettResponse,
  type HammettDataPointInput,
  type HammettSigmaScale,
  type TaftDataPointInput,
  type TaftModelMode,
} from "../../../shared/scientific-engines/kinetics/hammettLferBreakpoint";
import {
  analyzePhotoredoxMarcusEt,
  computeExcitedStateRedoxPotentials,
  computeMarcusLevichJortnerRate,
  PHOTOREDOX_SOLVENTS,
  scanMarcusParabola,
  type PhotoredoxSolventKey,
} from "../../../shared/scientific-engines/kinetics/marcusPhotoredoxEt";
import {
  ALL_SURFACE_MECHANISMS,
  DEFAULT_SURFACE_MECHANISMS,
  evaluateSurfaceCoverages,
  selectSurfaceRateLawModel,
  suggestDiscriminatingConditions,
  type RankingCriterion,
  type SurfaceRateDataPoint,
} from "../../../shared/scientific-engines/kinetics/surfaceRateLawModelSelect";
import {
  analyzeMicrokineticDegreeOfRateControl,
  buildThreeStepAbCatalyticCycle,
} from "../../../shared/scientific-engines/kinetics/microkineticDegreeRateControl";
import {
  classifyInhibitionMode,
  fitHillEquation,
  fitMichaelisMenten,
  type InhibitionDataset,
  type KineticRatePoint,
} from "../../../shared/scientific-engines/kinetics/michaelisMentenHill";
import {
  fitIntegratedRateLaws,
  fitPowerLawInitialRates,
  type InitialRateExperiment,
} from "../../../shared/scientific-engines/kinetics/reactionOrderPowerLaw";
import {
  computeEquilibriumConversion,
  fitVanTHoff,
  type ReactionSpeciesSpec,
  type VanTHoffDataPoint,
} from "../../../shared/scientific-engines/kinetics/vanTHoffEquilibrium";
import {
  compareSolidStateKineticModels,
  type ConversionTimePoint,
} from "../../../shared/scientific-engines/kinetics/solidStateAvramiAutocat";

export type AdvancedKineticsSubTab =
  | "rk45-network"
  | "vtna-rpka"
  | "hammett-vanthoff"
  | "marcus-photoredox"
  | "surface-drc";

export interface AdvancedKineticsMechanismPanelProps {
  readonly initialTab?: AdvancedKineticsSubTab;
  readonly defaultExpanded?: boolean;
  readonly defaultCollapsed?: boolean;
  readonly title?: string;
}

// ============================================================================
// XML / SVG Data-URI Helpers (Strictly <img src="data:image/svg+xml..." />)
// ============================================================================

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toSvgDataUri(svgMarkup: string): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgMarkup);
}

function fmtSci(val: number, digits = 3): string {
  if (!Number.isFinite(val)) return val > 0 ? "∞" : val < 0 ? "-∞" : "—";
  if (val === 0) return "0";
  const abs = Math.abs(val);
  if (abs >= 1e-2 && abs < 1e4) {
    return Number(val.toPrecision(digits)).toString();
  }
  return val.toExponential(Math.max(1, digits - 1));
}

const SERIES_PALETTE = [
  "#2563eb",
  "#059669",
  "#ea580c",
  "#7c3aed",
  "#db2777",
  "#0891b2",
] as const;

// ============================================================================
// Sub-Tab 1 Presets: Adaptive RK45 Reaction Network + Solid-State Topochemical
// ============================================================================

interface EditableNetworkStep {
  readonly id: string;
  readonly equation: string;
  readonly reactants: Readonly<Record<string, number>>;
  readonly products: Readonly<Record<string, number>>;
  readonly kForward: number;
  readonly kReverse: number;
}

interface Rk45NetworkPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly species: readonly string[];
  readonly initialConcentrations: Readonly<Record<string, number>>;
  readonly steps: readonly EditableNetworkStep[];
  readonly tEnd: number;
  readonly targetSpecies: string;
  readonly reactantSpecies: string;
  readonly primaryObjective: ReactionOptimizationObjective;
}

const RK45_PRESETS: readonly Rk45NetworkPreset[] = [
  {
    id: "hmf-dff-cascade",
    label: "HMF → DFF → FFCA → FDCA + Humins (CuOx/CeO₂, 90 °C)",
    description:
      "Series-parallel aerobic oxidation of 5-hydroxymethylfurfural with 1st-order over-oxidation to FFCA/FDCA and 2nd-order condensation to humins.",
    species: ["HMF", "DFF", "FFCA", "FDCA", "Humins"],
    initialConcentrations: { HMF: 0.5, DFF: 0, FFCA: 0, FDCA: 0, Humins: 0 },
    steps: [
      {
        id: "R1_HMF_to_DFF",
        equation: "HMF → DFF",
        reactants: { HMF: 1 },
        products: { DFF: 1 },
        kForward: 0.042,
        kReverse: 0,
      },
      {
        id: "R2_DFF_to_FFCA",
        equation: "DFF → FFCA",
        reactants: { DFF: 1 },
        products: { FFCA: 1 },
        kForward: 0.0085,
        kReverse: 0,
      },
      {
        id: "R3_FFCA_to_FDCA",
        equation: "FFCA → FDCA",
        reactants: { FFCA: 1 },
        products: { FDCA: 1 },
        kForward: 0.015,
        kReverse: 0,
      },
      {
        id: "R4_HMF_to_Humins",
        equation: "2 HMF → Humins",
        reactants: { HMF: 2 },
        products: { Humins: 1 },
        kForward: 0.006,
        kReverse: 0,
      },
    ],
    tEnd: 160,
    targetSpecies: "DFF",
    reactantSpecies: "HMF",
    primaryObjective: "yield",
  },
  {
    id: "suzuki-protodeboron",
    label: "Suzuki–Miyaura Coupling vs Protodeboronation",
    description:
      "Bimolecular Pd-catalyzed ArBr + Ar'B(OH)₂ cross-coupling competing against parallel base-mediated protodeboronation and minor product degradation.",
    species: ["ArBr", "Boronic", "Biaryl", "ArH_Side", "Degraded"],
    initialConcentrations: {
      ArBr: 0.2,
      Boronic: 0.26,
      Biaryl: 0,
      ArH_Side: 0,
      Degraded: 0,
    },
    steps: [
      {
        id: "R1_CrossCoupling",
        equation: "ArBr + Boronic → Biaryl",
        reactants: { ArBr: 1, Boronic: 1 },
        products: { Biaryl: 1 },
        kForward: 0.22,
        kReverse: 0,
      },
      {
        id: "R2_Protodeboronation",
        equation: "Boronic → ArH_Side",
        reactants: { Boronic: 1 },
        products: { ArH_Side: 1 },
        kForward: 0.014,
        kReverse: 0,
      },
      {
        id: "R3_OverDegradation",
        equation: "Biaryl → Degraded",
        reactants: { Biaryl: 1 },
        products: { Degraded: 1 },
        kForward: 0.0022,
        kReverse: 0,
      },
    ],
    tEnd: 120,
    targetSpecies: "Biaryl",
    reactantSpecies: "ArBr",
    primaryObjective: "yield",
  },
  {
    id: "reversible-acylation",
    label: "Reversible Acylation (A + B ⇌ Ester) + Side Rearrangement",
    description:
      "Reversible nucleophilic acylation approaching pre-equilibrium followed by irreversible Fries-like side rearrangement requiring timely quench.",
    species: ["A", "B", "Ester", "SideRearr"],
    initialConcentrations: { A: 0.8, B: 1.0, Ester: 0, SideRearr: 0 },
    steps: [
      {
        id: "R1_RevAcylation",
        equation: "A + B ⇌ Ester",
        reactants: { A: 1, B: 1 },
        products: { Ester: 1 },
        kForward: 0.075,
        kReverse: 0.014,
      },
      {
        id: "R2_Rearrangement",
        equation: "Ester → SideRearr",
        reactants: { Ester: 1 },
        products: { SideRearr: 1 },
        kForward: 0.0065,
        kReverse: 0,
      },
    ],
    tEnd: 90,
    targetSpecies: "Ester",
    reactantSpecies: "A",
    primaryObjective: "yield_selectivity_product",
  },
];

type SolidStateBenchmarkMode = "rk45_conversion" | "autocat_nucleation" | "ash_diffusion_scm";

const AUTOCAT_CONVERSION_BENCHMARK: readonly ConversionTimePoint[] = [
  { time: 0, alpha: 0.018 },
  { time: 10, alpha: 0.047 },
  { time: 20, alpha: 0.119 },
  { time: 30, alpha: 0.269 },
  { time: 40, alpha: 0.5 },
  { time: 50, alpha: 0.731 },
  { time: 60, alpha: 0.881 },
  { time: 75, alpha: 0.971 },
  { time: 90, alpha: 0.993 },
];

const ASH_DIFFUSION_BENCHMARK: readonly ConversionTimePoint[] = [
  { time: 0, alpha: 0 },
  { time: 8, alpha: 0.42 },
  { time: 18, alpha: 0.61 },
  { time: 32, alpha: 0.768 },
  { time: 50, alpha: 0.892 },
  { time: 70, alpha: 0.968 },
  { time: 90, alpha: 0.996 },
];

// ============================================================================
// Sub-Tab 2 Presets: Deterministic RK4 Simulator for VTNA & RPKA Same-Excess
// ============================================================================

interface VtnaRpkaScenarioPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly highAM: number;
  readonly highBM: number;
  readonly lowAM: number;
  readonly stdCatM: number;
  readonly halfCatM: number;
  readonly trueAlpha: number;
  readonly trueBeta: number;
  readonly trueGamma: number;
  readonly kIntrinsic: number;
  readonly productInhibitionKp: number;
  readonly catDecayKd: number;
  readonly includeSpikedRun: boolean;
  readonly tEnd: number;
}

const VTNA_RPKA_PRESETS: readonly VtnaRpkaScenarioPreset[] = [
  {
    id: "pd-monomer-robust",
    label: "Monomeric Pd Catalysis (α=1, β=1, γ=1 · Robust Same-Excess)",
    description:
      "Clean bimolecular catalytic cycle with constant active monomeric Pd species; VTNA collapses all 4 runs at (1, 1, 1) and RPKA same-excess overlays cleanly.",
    highAM: 0.2,
    highBM: 0.3,
    lowAM: 0.12,
    stdCatM: 0.005,
    halfCatM: 0.0025,
    trueAlpha: 1,
    trueBeta: 1,
    trueGamma: 1,
    kIntrinsic: 18.0,
    productInhibitionKp: 0,
    catDecayKd: 0,
    includeSpikedRun: false,
    tEnd: 90,
  },
  {
    id: "cu-dimer-half-order",
    label: "Off-Cycle Dimer Resting State (α=1, β=0, γ=0.5 in [cat])",
    description:
      "Rapid monomer–dimer pre-equilibrium (Cat₂ ⇌ 2 Cat*) yields canonical half-order catalyst dependence γ = 0.50 in Burés VTNA.",
    highAM: 0.24,
    highBM: 0.34,
    lowAM: 0.14,
    stdCatM: 0.008,
    halfCatM: 0.002,
    trueAlpha: 1,
    trueBeta: 0,
    trueGamma: 0.5,
    kIntrinsic: 0.34,
    productInhibitionKp: 0,
    catDecayKd: 0,
    includeSpikedRun: false,
    tEnd: 100,
  },
  {
    id: "product-inhibition-3run",
    label: "Product-Inhibited Amination (3-Run Same-Excess + Spiked [P]₀)",
    description:
      "Product competitive coordination slows turnover; product-spiked 3rd run overlays the aged high-[A]₀ trajectory, diagnosing product inhibition.",
    highAM: 0.2,
    highBM: 0.3,
    lowAM: 0.12,
    stdCatM: 0.005,
    halfCatM: 0.0025,
    trueAlpha: 1,
    trueBeta: 1,
    trueGamma: 1,
    kIntrinsic: 24.0,
    productInhibitionKp: 26.0,
    catDecayKd: 0,
    includeSpikedRun: true,
    tEnd: 120,
  },
  {
    id: "catalyst-deactivation-3run",
    label: "Intrinsic Catalyst Deactivation (Innocent Product-Spiked Run)",
    description:
      "Irreversible catalyst decay slows aged high-[A]₀ run while product-spiked run matches fresh low-[A]₀ run, proving intrinsic catalyst deactivation.",
    highAM: 0.2,
    highBM: 0.3,
    lowAM: 0.12,
    stdCatM: 0.005,
    halfCatM: 0.0025,
    trueAlpha: 1,
    trueBeta: 1,
    trueGamma: 1,
    kIntrinsic: 22.0,
    productInhibitionKp: 0,
    catDecayKd: 0.014,
    includeSpikedRun: true,
    tEnd: 120,
  },
];

function simulateBatchKineticProfile(params: {
  readonly runId: string;
  readonly initialAM: number;
  readonly initialBM: number;
  readonly initialCatM: number;
  readonly initialPM: number;
  readonly alpha: number;
  readonly beta: number;
  readonly gamma: number;
  readonly kIntrinsic: number;
  readonly kpInhib: number;
  readonly kdCat: number;
  readonly tEnd: number;
  readonly numSamples?: number;
}): VtnaKineticRunInput {
  const nSamples = params.numSamples ?? 15;
  const subSteps = 24;
  const dtSample = params.tEnd / (nSamples - 1);
  const dt = dtSample / subSteps;

  const times: number[] = [0];
  const subA: number[] = [params.initialAM];
  const subB: number[] = [params.initialBM];
  const prodP: number[] = [params.initialPM];

  let xi = 0;
  let tCur = 0;
  const maxXi = Math.min(params.initialAM, params.initialBM);

  const rateAt = (extent: number, timeVal: number): number => {
    const a = Math.max(0, params.initialAM - extent);
    const b = Math.max(0, params.initialBM - extent);
    if (a <= 1e-12 || b <= 1e-12) return 0;
    const p = params.initialPM + extent;
    const activeCat = params.initialCatM * Math.exp(-params.kdCat * timeVal);
    const num =
      params.kIntrinsic *
      Math.pow(a, params.alpha) *
      Math.pow(b, params.beta) *
      Math.pow(activeCat, params.gamma);
    const denom = 1 + params.kpInhib * p;
    return num / denom;
  };

  for (let i = 1; i < nSamples; i++) {
    for (let s = 0; s < subSteps; s++) {
      const k1 = rateAt(xi, tCur);
      const k2 = rateAt(Math.min(maxXi, xi + 0.5 * dt * k1), tCur + 0.5 * dt);
      const k3 = rateAt(Math.min(maxXi, xi + 0.5 * dt * k2), tCur + 0.5 * dt);
      const k4 = rateAt(Math.min(maxXi, xi + dt * k3), tCur + dt);
      xi = Math.min(maxXi, xi + (dt / 6) * (k1 + 2 * k2 + 2 * k3 + k4));
      tCur += dt;
    }
    times.push(Number((i * dtSample).toFixed(4)));
    subA.push(Math.max(0, params.initialAM - xi));
    subB.push(Math.max(0, params.initialBM - xi));
    prodP.push(params.initialPM + xi);
  }

  return {
    runId: params.runId,
    time: times,
    substrateAM: subA,
    substrateBM: subB,
    productPM: prodP,
    initialAM: params.initialAM,
    initialBM: params.initialBM,
    initialCatM: params.initialCatM,
    initialPM: params.initialPM,
  };
}

const ENZYME_INHIBITION_PRESETS: Readonly<
  Record<
    "competitive" | "uncompetitive" | "mixed",
    {
      readonly label: string;
      readonly enzymeConcM: number;
      readonly hillPoints: readonly KineticRatePoint[];
      readonly inhibitionDataset: InhibitionDataset;
    }
  >
> = {
  competitive: {
    label: "Competitive Active-Site Inhibitor (Ki = 15 μM) + Cooperative Hill Curve",
    enzymeConcM: 0.05,
    hillPoints: [5, 10, 20, 40, 80, 160, 320].map((s) => ({
      substrateConcentration: s,
      velocity: (120 * Math.pow(s, 1.85)) / (Math.pow(42, 1.85) + Math.pow(s, 1.85)),
    })),
    inhibitionDataset: {
      control: [10, 25, 50, 100, 200, 400].map((s) => ({
        substrateConcentration: s,
        velocity: (100 * s) / (40 + s),
      })),
      inhibited: [
        {
          inhibitorConcentration: 15,
          points: [10, 25, 50, 100, 200, 400].map((s) => ({
            substrateConcentration: s,
            velocity: (100 * s) / (40 * (1 + 15 / 15) + s),
          })),
        },
        {
          inhibitorConcentration: 45,
          points: [10, 25, 50, 100, 200, 400].map((s) => ({
            substrateConcentration: s,
            velocity: (100 * s) / (40 * (1 + 45 / 15) + s),
          })),
        },
      ],
    },
  },
  uncompetitive: {
    label: "Uncompetitive ES-Adduct Inhibitor (Ki' = 20 μM)",
    enzymeConcM: 0.05,
    hillPoints: [5, 10, 20, 40, 80, 160, 320].map((s) => ({
      substrateConcentration: s,
      velocity: (120 * Math.pow(s, 1.0)) / (42 + s),
    })),
    inhibitionDataset: {
      control: [10, 25, 50, 100, 200, 400].map((s) => ({
        substrateConcentration: s,
        velocity: (100 * s) / (40 + s),
      })),
      inhibited: [
        {
          inhibitorConcentration: 20,
          points: [10, 25, 50, 100, 200, 400].map((s) => ({
            substrateConcentration: s,
            velocity: (100 * s) / (40 + s * (1 + 20 / 20)),
          })),
        },
        {
          inhibitorConcentration: 60,
          points: [10, 25, 50, 100, 200, 400].map((s) => ({
            substrateConcentration: s,
            velocity: (100 * s) / (40 + s * (1 + 60 / 20)),
          })),
        },
      ],
    },
  },
  mixed: {
    label: "Allosteric Mixed Inhibitor (Ki = 18 μM, Ki' = 54 μM, α = 3.0)",
    enzymeConcM: 0.05,
    hillPoints: [5, 10, 20, 40, 80, 160, 320].map((s) => ({
      substrateConcentration: s,
      velocity: (120 * Math.pow(s, 0.65)) / (Math.pow(42, 0.65) + Math.pow(s, 0.65)),
    })),
    inhibitionDataset: {
      control: [10, 25, 50, 100, 200, 400].map((s) => ({
        substrateConcentration: s,
        velocity: (100 * s) / (40 + s),
      })),
      inhibited: [
        {
          inhibitorConcentration: 18,
          points: [10, 25, 50, 100, 200, 400].map((s) => ({
            substrateConcentration: s,
            velocity: (100 * s) / (40 * (1 + 18 / 18) + s * (1 + 18 / 54)),
          })),
        },
        {
          inhibitorConcentration: 54,
          points: [10, 25, 50, 100, 200, 400].map((s) => ({
            substrateConcentration: s,
            velocity: (100 * s) / (40 * (1 + 54 / 18) + s * (1 + 54 / 54)),
          })),
        },
      ],
    },
  },
};

// ============================================================================
// Sub-Tab 3 Presets: Hammett / Taft LFER & van 't Hoff Equilibrium X_eq(T, P)
// ============================================================================

interface HammettPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly defaultScale: HammettSigmaScale | "auto";
  readonly points: readonly { readonly substituent: string; readonly log10K: number }[];
}

const HAMMETT_PRESETS: readonly HammettPreset[] = [
  {
    id: "benzyl-v-break",
    label: "Benzyl Halide Solvolysis/Substitution (V-Shaped SN1 → SN2 Breakpoint)",
    description:
      "Electron-donating groups accelerate carbocationic SN1 (ρ_left < 0), while electron-withdrawing groups accelerate bimolecular SN2 attack (ρ_right > 0).",
    defaultScale: "sigma_p",
    points: [
      { substituent: "NMe2", log10K: -1.18 },
      { substituent: "NH2", log10K: -1.62 },
      { substituent: "OMe", log10K: -2.56 },
      { substituent: "Me", log10K: -2.81 },
      { substituent: "H", log10K: -3.19 },
      { substituent: "Cl", log10K: -2.87 },
      { substituent: "CF3", log10K: -2.43 },
      { substituent: "CN", log10K: -2.26 },
      { substituent: "NO2", log10K: -2.09 },
    ],
  },
  {
    id: "cumyl-sigma-plus",
    label: "Brown–Okamoto Cumyl Chloride Solvolysis (σ⁺ Resonance Linearization)",
    description:
      "Direct carbocationic through-resonance curves strongly against σ_p but collapses onto a single straight line (ρ⁺ ≈ -4.54) on Brown–Okamoto σ⁺.",
    defaultScale: "auto",
    points: [
      { substituent: "OMe", log10K: 2.34 },
      { substituent: "tBu", log10K: -0.02 },
      { substituent: "Me", log10K: 0.21 },
      { substituent: "H", log10K: -1.2 },
      { substituent: "F", log10K: -0.88 },
      { substituent: "Cl", log10K: -1.7 },
      { substituent: "CF3", log10K: -3.97 },
      { substituent: "NO2", log10K: -4.79 },
    ],
  },
  {
    id: "imine-inverted-v",
    label: "Aromatic Imine Condensation (Inverted-V RDS Change at Mildly EWG)",
    description:
      "Concave-down inverted-V Hammett plot reflecting a change in rate-determining step from dehydration (ρ_left > 0) to nucleophilic amine attack (ρ_right < 0).",
    defaultScale: "sigma_p",
    points: [
      { substituent: "NMe2", log10K: -2.65 },
      { substituent: "NH2", log10K: -2.35 },
      { substituent: "OMe", log10K: -1.69 },
      { substituent: "Me", log10K: -1.52 },
      { substituent: "H", log10K: -1.22 },
      { substituent: "Cl", log10K: -1.58 },
      { substituent: "COMe", log10K: -2.04 },
      { substituent: "CN", log10K: -2.31 },
      { substituent: "NO2", log10K: -2.51 },
    ],
  },
];

const DEFAULT_TAFT_POINTS: readonly TaftDataPointInput[] = [
  { substituent: "H", log10K: 1.56 },
  { substituent: "Me", log10K: 0.0 },
  { substituent: "Et", log10K: -0.32 },
  { substituent: "iPr", log10K: -0.94 },
  { substituent: "tBu", log10K: -2.31 },
  { substituent: "CH2Cl", log10K: 2.18 },
  { substituent: "CHCl2", log10K: 2.95 },
];

interface VanTHoffPreset {
  readonly id: string;
  readonly label: string;
  readonly phaseMode: "gas" | "liquid";
  readonly defaultTempK: number;
  readonly defaultPressureBar: number;
  readonly defaultInertMoles: number;
  readonly points: readonly VanTHoffDataPoint[];
  readonly species: readonly ReactionSpeciesSpec[];
}

const VAN_T_HOFF_PRESETS: readonly VanTHoffPreset[] = [
  {
    id: "ammonia-synthesis-gas",
    label: "Exothermic Gas Synthesis: N₂ + 3 H₂ ⇌ 2 NH₃ (Δν_gas = -2)",
    phaseMode: "gas",
    defaultTempK: 673.15,
    defaultPressureBar: 150,
    defaultInertMoles: 0.2,
    points: [
      { temperatureK: 573.15, keq: 4.34e-3 },
      { temperatureK: 623.15, keq: 8.85e-4 },
      { temperatureK: 673.15, keq: 2.26e-4 },
      { temperatureK: 723.15, keq: 6.91e-5 },
      { temperatureK: 773.15, keq: 2.45e-5 },
    ],
    species: [
      { symbol: "N2", nu: -1, initialMoles: 1.0, phase: "gas" },
      { symbol: "H2", nu: -3, initialMoles: 3.0, phase: "gas" },
      { symbol: "NH3", nu: 2, initialMoles: 0.0, phase: "gas" },
    ],
  },
  {
    id: "endothermic-dehydrogenation",
    label: "Endothermic Dehydrogenation: MCH(g) ⇌ Toluene(g) + 3 H₂(g) (Δν_gas = +3)",
    phaseMode: "gas",
    defaultTempK: 623.15,
    defaultPressureBar: 2.0,
    defaultInertMoles: 0.5,
    points: [
      { temperatureK: 523.15, keq: 0.018 },
      { temperatureK: 573.15, keq: 1.18 },
      { temperatureK: 623.15, keq: 39.5 },
      { temperatureK: 673.15, keq: 785.0 },
    ],
    species: [
      { symbol: "MCH", nu: -1, initialMoles: 1.0, phase: "gas" },
      { symbol: "Toluene", nu: 1, initialMoles: 0.0, phase: "gas" },
      { symbol: "H2", nu: 3, initialMoles: 0.0, phase: "gas" },
    ],
  },
];

// ============================================================================
// Sub-Tab 4 Presets: Marcus Photoredox Electron Transfer & Inverted Region
// ============================================================================

interface MarcusPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly solvent: PhotoredoxSolventKey;
  readonly donorOxV: number;
  readonly acceptorRedV: number;
  readonly e00Ev: number;
  readonly pcGroundOxV: number;
  readonly pcGroundRedV: number;
  readonly rDonorA: number;
  readonly rAcceptorA: number;
  readonly rSepA: number;
  readonly lambdaInnerEv: number;
  readonly couplingEv: number;
  readonly vibQuantumEv: number;
  readonly temperatureK: number;
  readonly lifetimeNs: number;
  readonly quencherM: number;
}

const MARCUS_PRESETS: readonly MarcusPreset[] = [
  {
    id: "ru-bpy3-normal",
    label: "[Ru(bpy)₃]²⁺* Reductive Quenching by iPr₂NEt in MeCN (Normal Regime)",
    description:
      "Moderately exergonic PET (-ΔG_PET < λ) in polar acetonitrile; rate increases with driving force and approaches Smoluchowski diffusion control.",
    solvent: "MeCN",
    donorOxV: 0.78,
    acceptorRedV: -1.33,
    e00Ev: 2.12,
    pcGroundOxV: 1.29,
    pcGroundRedV: -1.33,
    rDonorA: 3.6,
    rAcceptorA: 6.5,
    rSepA: 10.1,
    lambdaInnerEv: 0.22,
    couplingEv: 0.015,
    vibQuantumEv: 0.18,
    temperatureK: 298.15,
    lifetimeNs: 850,
    quencherM: 0.05,
  },
  {
    id: "ir-ppy3-activationless",
    label: "fac-Ir(ppy)₃* Oxidative SET to Aryl Sulfonyl Chloride in DMF (-ΔG° ≈ λ)",
    description:
      "Driving force matches total reorganization energy (-ΔG_PET ≈ λ), minimizing ΔG‡ ≈ 0 eV at the top of the Marcus bell curve.",
    solvent: "DMF",
    donorOxV: 0.77,
    acceptorRedV: -0.64,
    e00Ev: 2.5,
    pcGroundOxV: 0.77,
    pcGroundRedV: -2.19,
    rDonorA: 6.2,
    rAcceptorA: 3.8,
    rSepA: 10.0,
    lambdaInnerEv: 0.25,
    couplingEv: 0.02,
    vibQuantumEv: 0.18,
    temperatureK: 298.15,
    lifetimeNs: 1900,
    quencherM: 0.02,
  },
  {
    id: "closs-miller-inverted",
    label: "Closs–Miller Deep Exergonic PET in THF (Marcus Inverted Region -ΔG° > λ)",
    description:
      "Strongly exergonic electron transfer in lower-dielectric THF lies deep inside the Marcus inverted region (-ΔG_PET > λ), where high-frequency C=C vibronic channels (MLJ) accelerate tunneling.",
    solvent: "THF",
    donorOxV: 0.35,
    acceptorRedV: -0.25,
    e00Ev: 2.35,
    pcGroundOxV: 1.15,
    pcGroundRedV: -1.2,
    rDonorA: 4.2,
    rAcceptorA: 4.2,
    rSepA: 8.6,
    lambdaInnerEv: 0.28,
    couplingEv: 0.008,
    vibQuantumEv: 0.18,
    temperatureK: 298.15,
    lifetimeNs: 24,
    quencherM: 0.1,
  },
];

// ============================================================================
// Sub-Tab 5 Presets: Surface Rate Law AICc & Campbell Microkinetic DRC (X_RC)
// ============================================================================

interface SurfaceDatasetPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly data: readonly SurfaceRateDataPoint[];
}

function generateNoiselessPlusJitterSurfaceGrid(
  evalRate: (pA: number, pB: number) => number,
): SurfaceRateDataPoint[] {
  const pAs = [0.15, 0.5, 1.4, 3.5];
  const pBs = [0.2, 0.9, 2.8];
  const pts: SurfaceRateDataPoint[] = [];
  let idx = 0;
  for (const pA of pAs) {
    for (const pB of pBs) {
      const exact = evalRate(pA, pB);
      const jitter = 1 + 0.012 * Math.sin(idx * 2.17 + 0.4);
      pts.push({
        pA,
        pB,
        rate: Number(Math.max(1e-6, exact * jitter).toPrecision(5)),
      });
      idx += 1;
    }
  }
  return pts;
}

const SURFACE_PRESETS: readonly SurfaceDatasetPreset[] = [
  {
    id: "pt-co-lh-dual",
    label: "CO Oxidation on Pt(111) (Dual-Site Competitive Langmuir–Hinshelwood)",
    description:
      "Strong CO adsorption self-inhibits turnover at high P_A via (1 + K_A P_A + K_B P_B)² denominator.",
    data: generateNoiselessPlusJitterSurfaceGrid((pA, pB) => {
      const k = 14.0;
      const KA = 2.4;
      const KB = 0.85;
      const d = 1 + KA * pA + KB * pB;
      return (k * KA * KB * pA * pB) / (d * d);
    }),
  },
  {
    id: "v2o5-hmf-mvk",
    label: "Aerobic Selective Oxidation on V₂O₅/CeO₂ (Mars–van Krevelen Lattice-O)",
    description:
      "Substrate reduces lattice V⁵⁺=O (k_red = 2.8) while gas-phase O₂ re-oxidizes oxygen vacancies (k_ox = 4.2).",
    data: generateNoiselessPlusJitterSurfaceGrid((pA, pB) => {
      const kRed = 2.8;
      const kOx = 4.2;
      return (kRed * kOx * pA * pB) / (kOx * pB + kRed * pA);
    }),
  },
  {
    id: "au-eley-rideal",
    label: "Adsorbed-A Impingement Catalysis (Eley–Rideal r = k K_A P_A P_B / (1 + K_A P_A))",
    description:
      "Reactant A saturates active sites while reactant B reacts directly from the fluid phase with strictly linear P_B order.",
    data: generateNoiselessPlusJitterSurfaceGrid((pA, pB) => {
      const k = 3.2;
      const KA = 1.9;
      return (k * KA * pA * pB) / (1 + KA * pA);
    }),
  },
];

interface MicrokineticDrcPreset {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly k1F: number;
  readonly k1R: number;
  readonly k2F: number;
  readonly k2R: number;
  readonly k3F: number;
  readonly k3R: number;
  readonly pA: number;
  readonly pB: number;
  readonly ea1F: number;
  readonly ea1R: number;
  readonly ea2F: number;
  readonly ea2R: number;
  readonly ea3F: number;
  readonly ea3R: number;
}

const DRC_PRESETS: readonly MicrokineticDrcPreset[] = [
  {
    id: "surface-rxn-sole-rds",
    label: "Quasi-Equilibrated Adsorption + Sole Surface RDS (X_RC,2 ≈ 0.99)",
    description:
      "Fast reversible A + * ⇌ A* and fast B* desorption leave surface conversion A* → B* as the sole rate-determining step.",
    k1F: 50,
    k1R: 25,
    k2F: 0.45,
    k2R: 0.02,
    k3F: 80,
    k3R: 5,
    pA: 1.2,
    pB: 0.05,
    ea1F: 18,
    ea1R: 48,
    ea2F: 78,
    ea2R: 92,
    ea3F: 35,
    ea3R: 20,
  },
  {
    id: "co-controlling-desorption",
    label: "Co-Controlling Surface Reaction & Product Desorption Bottleneck",
    description:
      "Comparable barriers for A* → B* and B* → B + * split rate control across Steps 2 and 3 (0 < X_RC,2, X_RC,3 < 1, Σ X_RC = 1).",
    k1F: 40,
    k1R: 12,
    k2F: 2.4,
    k2R: 0.4,
    k3F: 1.8,
    k3R: 0.2,
    pA: 1.0,
    pB: 0.1,
    ea1F: 15,
    ea1R: 45,
    ea2F: 64,
    ea2R: 72,
    ea3F: 68,
    ea3R: 28,
  },
  {
    id: "high-coverage-poisoned",
    label: "Strong Product Re-Adsorption & Site Blocking (Negative Apparent B Order)",
    description:
      "Elevated P_B and fast B + * → B* re-adsorption poison vacant sites (*), inducing negative apparent order α_B < 0 and high X_TRC(B*).",
    k1F: 12,
    k1R: 8,
    k2F: 1.5,
    k2R: 0.15,
    k3F: 2.2,
    k3R: 9.0,
    pA: 0.8,
    pB: 0.6,
    ea1F: 22,
    ea1R: 46,
    ea2F: 70,
    ea2R: 84,
    ea3F: 62,
    ea3R: 20,
  },
];

// ============================================================================
// Pure SVG String Builders (Rendered via <img src="data:image/svg+xml..." />)
// ============================================================================

function buildRk45TrajectorySvg(params: {
  readonly times: readonly number[];
  readonly species: readonly string[];
  readonly series: Readonly<Record<string, readonly number[]>>;
  readonly tOpt?: number;
  readonly targetSpecies?: string;
}): string {
  const W = 620;
  const H = 240;
  const padL = 52;
  const padR = 20;
  const padT = 28;
  const padB = 38;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  const tMax = Math.max(1e-6, params.times[params.times.length - 1] ?? 1);
  let cMax = 0.01;
  for (const sp of params.species) {
    for (const v of params.series[sp] ?? []) {
      if (v > cMax) cMax = v;
    }
  }
  const yTop = cMax * 1.12;
  const toX = (t: number) => padL + (t / tMax) * pw;
  const toY = (c: number) => padT + ph - (Math.max(0, c) / yTop) * ph;

  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const yVal = (i / 4) * yTop;
    const py = toY(yVal);
    gridLines.push(
      `<line x1="${padL}" y1="${py.toFixed(1)}" x2="${padL + pw}" y2="${py.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" stroke-width="1"/>`,
      `<text x="${padL - 6}" y="${(py + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b" font-family="monospace">${yVal.toFixed(2)}</text>`,
    );
    const xVal = (i / 4) * tMax;
    const px = toX(xVal);
    gridLines.push(
      `<text x="${px.toFixed(1)}" y="${padT + ph + 15}" text-anchor="middle" font-size="10" fill="#64748b" font-family="monospace">${xVal.toFixed(0)}</text>`,
    );
  }

  const paths = params.species.map((sp, idx) => {
    const color = SERIES_PALETTE[idx % SERIES_PALETTE.length]!;
    const vals = params.series[sp] ?? [];
    const pts = params.times
      .map((t, k) => `${toX(t).toFixed(1)},${toY(vals[k] ?? 0).toFixed(1)}`)
      .join(" ");
    const lx = padL + 8 + idx * 105;
    return [
      `<polyline fill="none" stroke="${color}" stroke-width="${sp === params.targetSpecies ? 2.6 : 1.8}" points="${pts}"/>`,
      `<circle cx="${lx}" cy="14" r="4" fill="${color}"/>`,
      `<text x="${lx + 8}" y="17.5" font-size="10.5" font-weight="600" fill="#1e293b" font-family="system-ui, sans-serif">${escapeXml(sp)}</text>`,
    ].join("");
  });

  let tOptMarker = "";
  if (params.tOpt !== undefined && Number.isFinite(params.tOpt) && params.tOpt >= 0 && params.tOpt <= tMax) {
    const ox = toX(params.tOpt);
    tOptMarker = [
      `<line x1="${ox.toFixed(1)}" y1="${padT}" x2="${ox.toFixed(1)}" y2="${padT + ph}" stroke="#2563eb" stroke-width="1.8" stroke-dasharray="5 3"/>`,
      `<rect x="${Math.min(W - 118, Math.max(padL + 2, ox - 48)).toFixed(1)}" y="${padT + 4}" width="98" height="18" rx="5" fill="#eff6ff" stroke="#93c5fd"/>`,
      `<text x="${Math.min(W - 69, Math.max(padL + 51, ox + 1)).toFixed(1)}" y="${padT + 16}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1d4ed8" font-family="monospace">t_opt = ${params.tOpt.toFixed(1)} min</text>`,
    ].join("");
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="#ffffff"/>
    ${gridLines.join("")}
    <rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="none" stroke="#cbd5e1" stroke-width="1.1"/>
    ${paths.join("")}
    ${tOptMarker}
    <text x="${padL + pw / 2}" y="${H - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Batch Reaction Time t (min)</text>
    <text x="14" y="${padT + ph / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif" transform="rotate(-90 14 ${padT + ph / 2})">[C_i](t) (M)</text>
  </svg>`;
}

function buildVtnaCollapseSvg(params: {
  readonly runs: readonly {
    readonly runId: string;
    readonly points: readonly { readonly tau: number; readonly y: number }[];
  }[];
  readonly kObs: number;
  readonly overlayAxis: VtnaOverlayAxis;
}): string {
  const W = 620;
  const H = 240;
  const padL = 54;
  const padR = 20;
  const padT = 28;
  const padB = 38;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  let tauMax = 1e-6;
  let yMax = 1e-6;
  for (const r of params.runs) {
    for (const pt of r.points) {
      if (pt.tau > tauMax) tauMax = pt.tau;
      if (pt.y > yMax) yMax = pt.y;
    }
  }
  const xTop = tauMax * 1.06;
  const yTop = yMax * 1.12;
  const toX = (x: number) => padL + (x / xTop) * pw;
  const toY = (y: number) => padT + ph - (Math.max(0, y) / yTop) * ph;

  const masterLine =
    params.overlayAxis === "extent" || params.overlayAxis === "deltaProduct"
      ? `<line x1="${toX(0).toFixed(1)}" y1="${toY(0).toFixed(1)}" x2="${toX(tauMax).toFixed(1)}" y2="${toY(Math.min(yTop, params.kObs * tauMax)).toFixed(1)}" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1.6"/>`
      : "";

  const seriesMarkup = params.runs.map((run, idx) => {
    const color = SERIES_PALETTE[idx % SERIES_PALETTE.length]!;
    const poly = run.points
      .map((pt) => `${toX(pt.tau).toFixed(1)},${toY(pt.y).toFixed(1)}`)
      .join(" ");
    const circles = run.points
      .filter((_, k) => k % 2 === 0)
      .map(
        (pt) =>
          `<circle cx="${toX(pt.tau).toFixed(1)}" cy="${toY(pt.y).toFixed(1)}" r="3.2" fill="${color}" stroke="#ffffff" stroke-width="1"/>`,
      )
      .join("");
    const lx = padL + 6 + idx * 140;
    return [
      `<polyline fill="none" stroke="${color}" stroke-width="1.9" points="${poly}"/>`,
      circles,
      `<circle cx="${lx}" cy="14" r="4" fill="${color}"/>`,
      `<text x="${lx + 7}" y="17.5" font-size="10" font-weight="600" fill="#1e293b" font-family="system-ui, sans-serif">${escapeXml(run.runId)}</text>`,
    ].join("");
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="#ffffff"/>
    <rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="none" stroke="#cbd5e1" stroke-width="1.1"/>
    ${masterLine}
    ${seriesMarkup.join("")}
    <text x="${padL + pw / 2}" y="${H - 7}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Burés Normalized Time Scale τ = Σ [A]^α [B]^β [cat]^γ Δt</text>
    <text x="15" y="${padT + ph / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif" transform="rotate(-90 15 ${padT + ph / 2})">${escapeXml(params.overlayAxis)} (M)</text>
  </svg>`;
}

function buildHammettSvg(fit: ReturnType<typeof fitHammettCorrelation>): string {
  const W = 620;
  const H = 240;
  const padL = 54;
  const padR = 22;
  const padT = 28;
  const padB = 38;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  const sigmas = fit.predictedPoints.map((p) => p.sigma);
  const ys = fit.predictedPoints.flatMap((p) => [
    p.observedLog10K,
    p.predictedLinearLog10K,
    p.predictedActiveLog10K,
  ]);
  const sMinRaw = Math.min(...sigmas, -0.4);
  const sMaxRaw = Math.max(...sigmas, 0.5);
  const sSpan = Math.max(0.4, sMaxRaw - sMinRaw);
  const xMin = sMinRaw - 0.1 * sSpan;
  const xMax = sMaxRaw + 0.1 * sSpan;

  const yMinRaw = Math.min(...ys);
  const yMaxRaw = Math.max(...ys);
  const ySpan = Math.max(0.5, yMaxRaw - yMinRaw);
  const yMin = yMinRaw - 0.16 * ySpan;
  const yMax = yMaxRaw + 0.18 * ySpan;

  const toX = (s: number) => padL + ((s - xMin) / (xMax - xMin)) * pw;
  const toY = (y: number) => padT + ph - ((y - yMin) / (yMax - yMin)) * ph;

  const linY0 = fit.intercept + fit.rho * xMin;
  const linY1 = fit.intercept + fit.rho * xMax;
  const linearLine = `<line x1="${toX(xMin).toFixed(1)}" y1="${toY(linY0).toFixed(1)}" x2="${toX(xMax).toFixed(1)}" y2="${toY(linY1).toFixed(1)}" stroke="${fit.breakpoint.detected ? "#94a3b8" : "#2563eb"}" stroke-width="${fit.breakpoint.detected ? "1.5" : "2.2"}" ${fit.breakpoint.detected ? 'stroke-dasharray="4 3"' : ""}/>`;

  let piecewiseMarkup = "";
  if (
    fit.breakpoint.detected &&
    fit.breakpoint.breakpointSigma !== undefined &&
    fit.breakpoint.apexLog10K !== undefined &&
    fit.breakpoint.rhoLeft !== undefined &&
    fit.breakpoint.rhoRight !== undefined
  ) {
    const sb = fit.breakpoint.breakpointSigma;
    const yb = fit.breakpoint.apexLog10K;
    const yLeft = yb + fit.breakpoint.rhoLeft * (xMin - sb);
    const yRight = yb + fit.breakpoint.rhoRight * (xMax - sb);
    piecewiseMarkup = [
      `<polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${toX(xMin).toFixed(1)},${toY(yLeft).toFixed(1)} ${toX(sb).toFixed(1)},${toY(yb).toFixed(1)} ${toX(xMax).toFixed(1)},${toY(yRight).toFixed(1)}"/>`,
      `<line x1="${toX(sb).toFixed(1)}" y1="${padT}" x2="${toX(sb).toFixed(1)}" y2="${padT + ph}" stroke="#ea580c" stroke-dasharray="3 3" stroke-width="1.3"/>`,
      `<circle cx="${toX(sb).toFixed(1)}" cy="${toY(yb).toFixed(1)}" r="5" fill="#ea580c" stroke="#ffffff" stroke-width="1.5"/>`,
    ].join("");
  }

  const ptsMarkup = fit.predictedPoints
    .map((pt) => {
      const cx = toX(pt.sigma);
      const cy = toY(pt.observedLog10K);
      const label = pt.substituent ?? pt.sigma.toFixed(2);
      return `<g>
        <circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.2" fill="#059669" stroke="#ffffff" stroke-width="1.4"/>
        <text x="${cx.toFixed(1)}" y="${(cy - 7).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#1e293b" font-family="system-ui, sans-serif">${escapeXml(label)}</text>
      </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="#ffffff"/>
    <text x="${padL}" y="18" font-size="11" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Hammett LFER (${escapeXml(fit.selectedScale)}) · Linear ρ = ${fit.rho.toFixed(2)} (R² = ${fit.rSquared.toFixed(3)})${fit.breakpoint.detected && fit.breakpoint.breakpointSigma !== undefined ? ` · Break σ* = ${fit.breakpoint.breakpointSigma.toFixed(2)}` : ""}</text>
    <rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="none" stroke="#cbd5e1" stroke-width="1.1"/>
    ${linearLine}
    ${piecewiseMarkup}
    ${ptsMarkup}
    <text x="${padL + pw / 2}" y="${H - 7}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Substituent Constant (${escapeXml(fit.selectedScale)})</text>
    <text x="15" y="${padT + ph / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif" transform="rotate(-90 15 ${padT + ph / 2})">log₁₀(k_X)</text>
  </svg>`;
}

function buildMarcusParabolaSvg(params: {
  readonly scan: ReturnType<typeof scanMarcusParabola>;
  readonly currentDrivingForceEv: number;
  readonly currentKEt: number;
  readonly currentKMlj: number;
  readonly lambdaEv: number;
}): string {
  const W = 620;
  const H = 240;
  const padL = 54;
  const padR = 20;
  const padT = 28;
  const padB = 38;
  const pw = W - padL - padR;
  const ph = H - padT - padB;

  const xs = params.scan.points.map((p) => p.drivingForceMinusDeltaGEv);
  const ys = params.scan.points.map((p) => p.log10KEt);
  const curLogEt = Math.log10(Math.max(1e-20, params.currentKEt));
  const curLogMlj = Math.log10(Math.max(1e-20, params.currentKMlj));

  const xMin = Math.min(...xs, params.currentDrivingForceEv - 0.1);
  const xMax = Math.max(...xs, params.currentDrivingForceEv + 0.1);
  const yMax = Math.max(...ys, curLogEt, curLogMlj) + 0.8;
  const yMin = Math.max(yMax - 14, Math.min(...ys, curLogEt) - 0.8);

  const toX = (x: number) => padL + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * pw;
  const toY = (y: number) =>
    padT + ph - ((Math.min(yMax, Math.max(yMin, y)) - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const invX = toX(params.lambdaEv);
  const poly = params.scan.points
    .map((p) => `${toX(p.drivingForceMinusDeltaGEv).toFixed(1)},${toY(p.log10KEt).toFixed(1)}`)
    .join(" ");

  const cx = toX(params.currentDrivingForceEv);
  const cyEt = toY(curLogEt);
  const cyMlj = toY(curLogMlj);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="#ffffff"/>
    <rect x="${Math.max(padL, invX).toFixed(1)}" y="${padT}" width="${Math.max(0, padL + pw - Math.max(padL, invX)).toFixed(1)}" height="${ph}" fill="rgba(234,88,12,0.07)"/>
    <text x="${padL + 6}" y="18" font-size="11" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Marcus Bell Curve · Peak at -ΔG° = λ = ${params.lambdaEv.toFixed(2)} eV (Shaded = Inverted Region)</text>
    <rect x="${padL}" y="${padT}" width="${pw}" height="${ph}" fill="none" stroke="#cbd5e1" stroke-width="1.1"/>
    <line x1="${invX.toFixed(1)}" y1="${padT}" x2="${invX.toFixed(1)}" y2="${padT + ph}" stroke="#2563eb" stroke-dasharray="4 3" stroke-width="1.4"/>
    <polyline fill="none" stroke="#2563eb" stroke-width="2.3" points="${poly}"/>
    <line x1="${cx.toFixed(1)}" y1="${cyEt.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cyMlj.toFixed(1)}" stroke="#7c3aed" stroke-dasharray="2 2" stroke-width="1.5"/>
    <circle cx="${cx.toFixed(1)}" cy="${cyEt.toFixed(1)}" r="5" fill="#ea580c" stroke="#ffffff" stroke-width="1.5"/>
    <circle cx="${cx.toFixed(1)}" cy="${cyMlj.toFixed(1)}" r="4.5" fill="#7c3aed" stroke="#ffffff" stroke-width="1.4"/>
    <text x="${Math.min(W - 85, cx + 8).toFixed(1)}" y="${(cyEt + 4).toFixed(1)}" font-size="9.5" font-weight="700" fill="#c2410c" font-family="monospace">Classical k_ET</text>
    <text x="${Math.min(W - 85, cx + 8).toFixed(1)}" y="${(cyMlj - 5).toFixed(1)}" font-size="9.5" font-weight="700" fill="#6d28d9" font-family="monospace">Vibronic k_MLJ</text>
    <text x="${padL + pw / 2}" y="${H - 7}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif">Driving Force -ΔG°_PET (eV)</text>
    <text x="15" y="${padT + ph / 2}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#334155" font-family="system-ui, sans-serif" transform="rotate(-90 15 ${padT + ph / 2})">log₁₀(k / s⁻¹)</text>
  </svg>`;
}

function buildDrcAndCoverageSvg(
  drc: ReturnType<typeof analyzeMicrokineticDegreeOfRateControl>,
): string {
  const W = 620;
  const H = 215;
  const barLeft = 170;
  const barWidth = 220;

  const stepRows = drc.steps
    .map((st, idx) => {
      const y = 38 + idx * 36;
      const clamped = Math.max(-1, Math.min(1, st.xRc));
      const zeroX = barLeft + 40;
      const posScale = barWidth - 50;
      const w = Math.abs(clamped) * (clamped >= 0 ? posScale : 40);
      const x = clamped >= 0 ? zeroX : zeroX - w;
      const fill = clamped >= 0.5 ? "#2563eb" : clamped >= 0 ? "#0ea5e9" : "#ea580c";
      return `<g>
        <text x="${barLeft - 10}" y="${y + 13}" text-anchor="end" font-size="10.5" font-weight="600" fill="#1e293b" font-family="system-ui, sans-serif">${escapeXml(st.label)}</text>
        <rect x="${barLeft}" y="${y}" width="${barWidth}" height="18" rx="4" fill="#f1f5f9"/>
        <line x1="${zeroX}" y1="${y - 2}" x2="${zeroX}" y2="${y + 20}" stroke="#94a3b8" stroke-width="1"/>
        <rect x="${x.toFixed(1)}" y="${y + 2}" width="${Math.max(2, w).toFixed(1)}" height="14" rx="3" fill="${fill}"/>
        <text x="${barLeft + barWidth + 8}" y="${y + 13}" font-size="10.5" font-weight="700" fill="#0f172a" font-family="monospace">X_RC = ${st.xRc.toFixed(3)}</text>
      </g>`;
    })
    .join("");

  const covEntries = Object.entries(drc.steadyState.siteFractions);
  const covBarY = 166;
  let cursorX = barLeft;
  const totalCovW = 330;
  const covSegments = covEntries
    .map(([sp, frac], idx) => {
      const segW = Math.max(0, frac) * totalCovW;
      const x = cursorX;
      cursorX += segW;
      const col = SERIES_PALETTE[idx % SERIES_PALETTE.length]!;
      return `<g>
        <rect x="${x.toFixed(1)}" y="${covBarY}" width="${segW.toFixed(1)}" height="18" fill="${col}"/>
        <text x="${barLeft + idx * 115}" y="${covBarY + 34}" font-size="10" font-weight="600" fill="${col}" font-family="monospace">${escapeXml(sp)}: ${(frac * 100).toFixed(1)}%</text>
      </g>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="#ffffff"/>
    <text x="16" y="20" font-size="11" font-weight="700" fill="#0f172a" font-family="system-ui, sans-serif">Campbell Kinetic Degree of Rate Control (Σ X_RC = ${drc.sumXRc.toFixed(4)}) &amp; Steady-State Site Fractions</text>
    ${stepRows}
    <text x="${barLeft - 10}" y="${covBarY + 13}" text-anchor="end" font-size="10.5" font-weight="600" fill="#1e293b" font-family="system-ui, sans-serif">Site Fractions θ_i</text>
    ${covSegments}
  </svg>`;
}

// ============================================================================
// Shared Inline Liquid Glass Styling Constants
// ============================================================================

const CARD_SHELL_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 16,
  background:
    "linear-gradient(180deg, rgba(255,255,255,0.95) 0%, rgba(245,249,255,0.90) 100%)",
  backdropFilter: "blur(20px) saturate(170%)",
  WebkitBackdropFilter: "blur(20px) saturate(170%)",
  boxShadow:
    "0 14px 34px -16px rgba(37, 99, 235, 0.16), 0 2px 8px rgba(15, 23, 42, 0.04)",
  padding: "16px 18px",
  color: "#0f172a",
};

const SUB_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.14)",
  borderRadius: 12,
  background: "rgba(255, 255, 255, 0.86)",
  padding: "12px 14px",
};

const KPI_CARD_STYLE: React.CSSProperties = {
  border: "1px solid rgba(37,99,235,0.16)",
  borderRadius: 12,
  background: "linear-gradient(180deg, #ffffff 0%, #f8fbff 100%)",
  padding: "10px 12px",
  display: "flex",
  flexDirection: "column",
  gap: 3,
};

const INPUT_STYLE: React.CSSProperties = {
  height: 30,
  padding: "0 8px",
  borderRadius: 8,
  border: "1px solid rgba(37,99,235,0.22)",
  background: "#ffffff",
  color: "#0f172a",
  fontSize: 12.5,
  width: "100%",
  boxSizing: "border-box",
};

const LABEL_STYLE: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11.5,
  fontWeight: 600,
  color: "#334155",
};

function pillButtonStyle(active: boolean): React.CSSProperties {
  return {
    padding: "6px 12px",
    borderRadius: 999,
    border: active
      ? "1px solid rgba(37,99,235,0.45)"
      : "1px solid rgba(37,99,235,0.16)",
    background: active
      ? "linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)"
      : "rgba(255,255,255,0.88)",
    color: active ? "#ffffff" : "#1e3a8a",
    fontSize: 12,
    fontWeight: active ? 650 : 550,
    cursor: "pointer",
  };
}

function presetChipStyle(active: boolean): React.CSSProperties {
  return {
    padding: "5px 10px",
    borderRadius: 9,
    border: active
      ? "1px solid rgba(37,99,235,0.42)"
      : "1px solid rgba(148,163,184,0.32)",
    background: active ? "rgba(37,99,235,0.10)" : "#ffffff",
    color: active ? "#1d4ed8" : "#334155",
    fontSize: 11.5,
    fontWeight: active ? 650 : 520,
    cursor: "pointer",
  };
}

const RPKA_DIAGNOSIS_BADGES: Readonly<
  Record<RpkaSameExcessDiagnosis, { readonly label: string; readonly color: string; readonly bg: string }>
> = {
  catalyst_robust_no_product_effect: {
    label: "✓ Catalyst Robust · No Product Effect",
    color: "#047857",
    bg: "rgba(16,185,129,0.13)",
  },
  product_inhibition: {
    label: "⚠ Product Inhibition Confirmed (Spiked Match)",
    color: "#b45309",
    bg: "rgba(245,158,11,0.15)",
  },
  catalyst_deactivation: {
    label: "⚠ Intrinsic Catalyst Deactivation Confirmed",
    color: "#b91c1c",
    bg: "rgba(239,68,68,0.13)",
  },
  catalyst_deactivation_or_product_inhibition: {
    label: "⚠ Rate Decay: Deactivation or Product Inhibition",
    color: "#b45309",
    bg: "rgba(245,158,11,0.15)",
  },
  catalyst_activation_or_autocatalysis: {
    label: "⚡ Catalyst Induction / Autocatalysis Detected",
    color: "#1d4ed8",
    bg: "rgba(37,99,235,0.13)",
  },
};

// ============================================================================
// Main Workbench Component
// ============================================================================

export function AdvancedKineticsMechanismPanel({
  initialTab = "rk45-network",
  defaultExpanded = true,
  defaultCollapsed,
  title = "Mechanistic Kinetics, VTNA, LFER & Microkinetic DRC Workbench",
}: AdvancedKineticsMechanismPanelProps) {
  const [expanded, setExpanded] = useState<boolean>(() =>
    defaultCollapsed !== undefined ? !defaultCollapsed : defaultExpanded,
  );
  const [activeTab, setActiveTab] = useState<AdvancedKineticsSubTab>(initialTab);

  // --------------------------------------------------------------------------
  // Sub-Tab 1 State: RK45 Network + Integrated Order & Solid-State Topochemical
  // --------------------------------------------------------------------------
  const [rkPresetId, setRkPresetId] = useState<string>(RK45_PRESETS[0]!.id);
  const [rkSpecies, setRkSpecies] = useState<readonly string[]>(RK45_PRESETS[0]!.species);
  const [rkInitialConc, setRkInitialConc] = useState<Record<string, number>>({
    ...RK45_PRESETS[0]!.initialConcentrations,
  });
  const [rkSteps, setRkSteps] = useState<EditableNetworkStep[]>([...RK45_PRESETS[0]!.steps]);
  const [rkTEnd, setRkTEnd] = useState<number>(RK45_PRESETS[0]!.tEnd);
  const [rkTargetSpecies, setRkTargetSpecies] = useState<string>(RK45_PRESETS[0]!.targetSpecies);
  const [rkReactantSpecies, setRkReactantSpecies] = useState<string>(
    RK45_PRESETS[0]!.reactantSpecies,
  );
  const [rkObjective, setRkObjective] = useState<ReactionOptimizationObjective>(
    RK45_PRESETS[0]!.primaryObjective,
  );
  const [rkMinConvSelectivity, setRkMinConvSelectivity] = useState<number>(0.05);
  const [solidStateMode, setSolidStateMode] =
    useState<SolidStateBenchmarkMode>("autocat_nucleation");

  const loadRkPreset = (preset: Rk45NetworkPreset) => {
    setRkPresetId(preset.id);
    setRkSpecies(preset.species);
    setRkInitialConc({ ...preset.initialConcentrations });
    setRkSteps([...preset.steps]);
    setRkTEnd(preset.tEnd);
    setRkTargetSpecies(preset.targetSpecies);
    setRkReactantSpecies(preset.reactantSpecies);
    setRkObjective(preset.primaryObjective);
  };

  const rk45Bundle = useMemo(() => {
    try {
      const safeTEnd = Math.max(1, Number.isFinite(rkTEnd) ? rkTEnd : 60);
      const sampleCount = 65;
      const sampleTimes = Array.from(
        { length: sampleCount },
        (_, i) => (i / (sampleCount - 1)) * safeTEnd,
      );
      const reactions: ReactionStep[] = rkSteps.map((st) => ({
        id: st.id,
        reactants: st.reactants,
        products: st.products,
        kForward: Math.max(0, st.kForward),
        kReverse: Math.max(0, st.kReverse),
      }));

      const solution = integrateReactionNetwork({
        species: rkSpecies,
        initialConcentrations: rkInitialConc,
        reactions,
        tStart: 0,
        tEnd: safeTEnd,
        solver: { sampleTimes },
        optimization: {
          targetSpecies: rkTargetSpecies,
          reactantSpecies: rkReactantSpecies,
          primaryObjective: rkObjective,
          minConversionForSelectivity: Math.min(0.95, Math.max(0, rkMinConvSelectivity)),
        },
      });

      const reactantTrace = solution.profile
        .filter((_, idx) => idx % 4 === 0)
        .map((pt) => ({
          time: pt.t,
          concentration: Math.max(0, pt.concentrations[rkReactantSpecies] ?? 0),
        }));
      const integratedOrder = fitIntegratedRateLaws(reactantTrace, {
        concentrationUnit: "M",
        timeUnit: "min",
      });

      let solidPts: readonly ConversionTimePoint[];
      if (solidStateMode === "autocat_nucleation") {
        solidPts = AUTOCAT_CONVERSION_BENCHMARK;
      } else if (solidStateMode === "ash_diffusion_scm") {
        solidPts = ASH_DIFFUSION_BENCHMARK;
      } else {
        solidPts = solution.profile
          .filter((_, idx) => idx % 6 === 0)
          .map((pt) => ({
            time: pt.t,
            alpha: Math.min(1, Math.max(0, pt.conversion ?? 0)),
          }));
      }
      const solidState = compareSolidStateKineticModels(solidPts);

      const svg = buildRk45TrajectorySvg({
        times: solution.times,
        species: solution.species,
        series: solution.concentrationSeries,
        tOpt: solution.optimization?.tOpt,
        targetSpecies: rkTargetSpecies,
      });

      return { ok: true as const, solution, integratedOrder, solidState, svg };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    rkSpecies,
    rkInitialConc,
    rkSteps,
    rkTEnd,
    rkTargetSpecies,
    rkReactantSpecies,
    rkObjective,
    rkMinConvSelectivity,
    solidStateMode,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 2 State: Burés VTNA + Blackmond RPKA + Power-Law & Enzyme Hill/MM
  // --------------------------------------------------------------------------
  const [vtnaPresetId, setVtnaPresetId] = useState<string>(VTNA_RPKA_PRESETS[0]!.id);
  const [vtnaHighAM, setVtnaHighAM] = useState<number>(VTNA_RPKA_PRESETS[0]!.highAM);
  const [vtnaHighBM, setVtnaHighBM] = useState<number>(VTNA_RPKA_PRESETS[0]!.highBM);
  const [vtnaLowAM, setVtnaLowAM] = useState<number>(VTNA_RPKA_PRESETS[0]!.lowAM);
  const [vtnaStdCatM, setVtnaStdCatM] = useState<number>(VTNA_RPKA_PRESETS[0]!.stdCatM);
  const [vtnaHalfCatM, setVtnaHalfCatM] = useState<number>(VTNA_RPKA_PRESETS[0]!.halfCatM);
  const [vtnaOverlayAxis, setVtnaOverlayAxis] = useState<VtnaOverlayAxis>("extent");
  const [vtnaIncludeSpiked, setVtnaIncludeSpiked] = useState<boolean>(
    VTNA_RPKA_PRESETS[0]!.includeSpikedRun,
  );
  const [enzymeModeKey, setEnzymeModeKey] = useState<
    "competitive" | "uncompetitive" | "mixed"
  >("competitive");

  const activeVtnaPreset =
    VTNA_RPKA_PRESETS.find((p) => p.id === vtnaPresetId) ?? VTNA_RPKA_PRESETS[0]!;

  const loadVtnaPreset = (preset: VtnaRpkaScenarioPreset) => {
    setVtnaPresetId(preset.id);
    setVtnaHighAM(preset.highAM);
    setVtnaHighBM(preset.highBM);
    setVtnaLowAM(preset.lowAM);
    setVtnaStdCatM(preset.stdCatM);
    setVtnaHalfCatM(preset.halfCatM);
    setVtnaIncludeSpiked(preset.includeSpikedRun);
  };

  const vtnaRpkaBundle = useMemo(() => {
    try {
      const highA = Math.max(0.04, vtnaHighAM);
      const lowA = Math.min(highA - 0.02, Math.max(0.02, vtnaLowAM));
      const excessE = Math.max(0.02, vtnaHighBM - highA);
      const highB = highA + excessE;
      const lowB = lowA + excessE;
      const stdCat = Math.max(1e-4, vtnaStdCatM);
      const altCat = Math.max(1e-4, vtnaHalfCatM);

      const commonSim = {
        alpha: activeVtnaPreset.trueAlpha,
        beta: activeVtnaPreset.trueBeta,
        gamma: activeVtnaPreset.trueGamma,
        kIntrinsic: activeVtnaPreset.kIntrinsic,
        kpInhib: activeVtnaPreset.productInhibitionKp,
        kdCat: activeVtnaPreset.catDecayKd,
        tEnd: activeVtnaPreset.tEnd,
      };

      const run1High = simulateBatchKineticProfile({
        ...commonSim,
        runId: "Run 1 (Std High [A]₀)",
        initialAM: highA,
        initialBM: highB,
        initialCatM: stdCat,
        initialPM: 0,
      });
      const run2SameExcess = simulateBatchKineticProfile({
        ...commonSim,
        runId: "Run 2 (Same-Excess Low [A]₀)",
        initialAM: lowA,
        initialBM: lowB,
        initialCatM: stdCat,
        initialPM: 0,
      });
      const run3DiffExcess = simulateBatchKineticProfile({
        ...commonSim,
        runId: "Run 3 (High [B]₀ Excess)",
        initialAM: highA,
        initialBM: highB + 0.16,
        initialCatM: stdCat,
        initialPM: 0,
      });
      const run4HalfCat = simulateBatchKineticProfile({
        ...commonSim,
        runId: "Run 4 (Varied [cat]₀)",
        initialAM: highA,
        initialBM: highB,
        initialCatM: altCat,
        initialPM: 0,
      });

      const spikedRun = vtnaIncludeSpiked
        ? simulateBatchKineticProfile({
            ...commonSim,
            runId: "Run 5 (Product-Spiked [P]₀)",
            initialAM: lowA,
            initialBM: lowB,
            initialCatM: stdCat,
            initialPM: highA - lowA,
          })
        : undefined;

      const vtnaRuns = [run1High, run2SameExcess, run3DiffExcess, run4HalfCat];
      const vtnaResult = optimizeVtnaReactionOrders(vtnaRuns, {
        overlayAxis: vtnaOverlayAxis,
        orderBounds: { min: -0.5, max: 2.0 },
        quadraturePoints: 33,
      });

      const rpkaSameExcess = analyzeRpkaSameExcess({
        run1: run1High,
        run2: run2SameExcess,
        ...(spikedRun ? { productSpikedRun: spikedRun } : {}),
        catalystOrderGamma: vtnaResult.canonicalOrders.gamma || 1,
      });

      const graphicalRate = computeRpkaGraphicalRateProfile(run1High, {
        windowSize: 5,
        catalystOrderGamma: vtnaResult.canonicalOrders.gamma || 1,
      });

      const initialRateExps: InitialRateExperiment[] = vtnaRuns.map((r) => {
        const dt = r.time[1]! - r.time[0]!;
        const r0 = Math.max(1e-8, (r.substrateAM![0]! - r.substrateAM![1]!) / dt);
        return {
          experimentId: r.runId,
          concentrations: {
            A: r.initialAM!,
            B: r.initialBM!,
            cat: r.initialCatM!,
          },
          initialRate: r0,
        };
      });
      const powerLaw = fitPowerLawInitialRates(initialRateExps, {
        concentrationUnit: "M",
        timeUnit: "min",
      });

      const enzPreset = ENZYME_INHIBITION_PRESETS[enzymeModeKey];
      const mmFit = fitMichaelisMenten(enzPreset.inhibitionDataset.control, {
        enzymeConcentration: enzPreset.enzymeConcM,
      });
      const hillFit = fitHillEquation(enzPreset.hillPoints, {
        enzymeConcentration: enzPreset.enzymeConcM,
      });
      const inhibitionFit = classifyInhibitionMode(enzPreset.inhibitionDataset);

      const svgRuns = vtnaResult.optimalEvaluation.normalizedRuns.map((nr) => ({
        runId: nr.runId ?? "Run",
        points: nr.points.map((pt) => ({
          tau: pt.normalizedTimeTau,
          y:
            vtnaOverlayAxis === "conversion"
              ? pt.conversionA
              : vtnaOverlayAxis === "substrateA"
                ? pt.substrateAM
                : vtnaOverlayAxis === "product"
                  ? pt.productPM
                  : vtnaOverlayAxis === "deltaProduct"
                    ? pt.deltaProductPM
                    : pt.extentM,
        })),
      }));

      const svg = buildVtnaCollapseSvg({
        runs: svgRuns,
        kObs: vtnaResult.observedRateConstant,
        overlayAxis: vtnaOverlayAxis,
      });

      return {
        ok: true as const,
        vtnaResult,
        rpkaSameExcess,
        graphicalRate,
        powerLaw,
        mmFit,
        hillFit,
        inhibitionFit,
        svg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    activeVtnaPreset,
    vtnaHighAM,
    vtnaHighBM,
    vtnaLowAM,
    vtnaStdCatM,
    vtnaHalfCatM,
    vtnaOverlayAxis,
    vtnaIncludeSpiked,
    enzymeModeKey,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 3 State: Hammett / Taft LFER + van 't Hoff Equilibrium X_eq(T, P)
  // --------------------------------------------------------------------------
  const [hammettPresetId, setHammettPresetId] = useState<string>(HAMMETT_PRESETS[0]!.id);
  const [hammettRows, setHammettRows] = useState<
    { substituent: string; log10K: number }[]
  >(() => HAMMETT_PRESETS[0]!.points.map((p) => ({ ...p })));
  const [hammettScale, setHammettScale] = useState<HammettSigmaScale | "auto">(
    HAMMETT_PRESETS[0]!.defaultScale,
  );
  const [hammettAlpha, setHammettAlpha] = useState<number>(0.05);
  const [hammettQuerySub, setHammettQuerySub] = useState<string>("SCF3");
  const [taftMode, setTaftMode] = useState<TaftModelMode>("dual");

  const [vanPresetId, setVanPresetId] = useState<string>(VAN_T_HOFF_PRESETS[0]!.id);
  const [vanOpTempK, setVanOpTempK] = useState<number>(
    VAN_T_HOFF_PRESETS[0]!.defaultTempK,
  );
  const [vanOpPressureBar, setVanOpPressureBar] = useState<number>(
    VAN_T_HOFF_PRESETS[0]!.defaultPressureBar,
  );
  const [vanInertMoles, setVanInertMoles] = useState<number>(
    VAN_T_HOFF_PRESETS[0]!.defaultInertMoles,
  );
  const [vanFitDeltaCp, setVanFitDeltaCp] = useState<boolean>(false);

  const loadHammettPreset = (preset: HammettPreset) => {
    setHammettPresetId(preset.id);
    setHammettRows(preset.points.map((p) => ({ ...p })));
    setHammettScale(preset.defaultScale);
  };

  const loadVanPreset = (preset: VanTHoffPreset) => {
    setVanPresetId(preset.id);
    setVanOpTempK(preset.defaultTempK);
    setVanOpPressureBar(preset.defaultPressureBar);
    setVanInertMoles(preset.defaultInertMoles);
  };

  const lferVanTHoffBundle = useMemo(() => {
    try {
      const hammettInput: HammettDataPointInput[] = hammettRows.map((r) => ({
        substituent: r.substituent,
        log10K: r.log10K,
      }));
      const hammettFit = fitHammettCorrelation(hammettInput, {
        sigmaScale: hammettScale,
        breakpointAlpha: Math.min(0.25, Math.max(0.001, hammettAlpha)),
      });
      const hammettPred = predictHammettResponse(hammettFit, hammettQuerySub);
      const taftFit = fitTaftCorrelation(DEFAULT_TAFT_POINTS, { mode: taftMode });

      const activeVanPreset =
        VAN_T_HOFF_PRESETS.find((p) => p.id === vanPresetId) ?? VAN_T_HOFF_PRESETS[0]!;
      const vanFit = fitVanTHoff(activeVanPreset.points, {
        fitDeltaCp: vanFitDeltaCp,
      });
      const eqConv = computeEquilibriumConversion({
        temperatureK: Math.max(150, vanOpTempK),
        pressureBar: Math.max(0.05, vanOpPressureBar),
        thermo: vanFit,
        species: activeVanPreset.species,
        inertGasMoles: Math.max(0, vanInertMoles),
        phaseMode: activeVanPreset.phaseMode,
      });

      const svg = buildHammettSvg(hammettFit);
      return {
        ok: true as const,
        hammettFit,
        hammettPred,
        taftFit,
        vanFit,
        eqConv,
        activeVanPreset,
        svg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    hammettRows,
    hammettScale,
    hammettAlpha,
    hammettQuerySub,
    taftMode,
    vanPresetId,
    vanOpTempK,
    vanOpPressureBar,
    vanInertMoles,
    vanFitDeltaCp,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 4 State: Marcus Photoredox Electron Transfer & Inverted Region
  // --------------------------------------------------------------------------
  const [marcusPresetId, setMarcusPresetId] = useState<string>(MARCUS_PRESETS[0]!.id);
  const [marcusSolvent, setMarcusSolvent] = useState<PhotoredoxSolventKey>(
    MARCUS_PRESETS[0]!.solvent,
  );
  const [marcusDonorOxV, setMarcusDonorOxV] = useState<number>(
    MARCUS_PRESETS[0]!.donorOxV,
  );
  const [marcusAcceptorRedV, setMarcusAcceptorRedV] = useState<number>(
    MARCUS_PRESETS[0]!.acceptorRedV,
  );
  const [marcusE00Ev, setMarcusE00Ev] = useState<number>(MARCUS_PRESETS[0]!.e00Ev);
  const [marcusPcOxV, setMarcusPcOxV] = useState<number>(MARCUS_PRESETS[0]!.pcGroundOxV);
  const [marcusPcRedV, setMarcusPcRedV] = useState<number>(
    MARCUS_PRESETS[0]!.pcGroundRedV,
  );
  const [marcusRDonorA, setMarcusRDonorA] = useState<number>(MARCUS_PRESETS[0]!.rDonorA);
  const [marcusRAcceptorA, setMarcusRAcceptorA] = useState<number>(
    MARCUS_PRESETS[0]!.rAcceptorA,
  );
  const [marcusRSepA, setMarcusRSepA] = useState<number>(MARCUS_PRESETS[0]!.rSepA);
  const [marcusLambdaInnerEv, setMarcusLambdaInnerEv] = useState<number>(
    MARCUS_PRESETS[0]!.lambdaInnerEv,
  );
  const [marcusCouplingEv, setMarcusCouplingEv] = useState<number>(
    MARCUS_PRESETS[0]!.couplingEv,
  );
  const [marcusVibEv, setMarcusVibEv] = useState<number>(
    MARCUS_PRESETS[0]!.vibQuantumEv,
  );
  const [marcusTempK, setMarcusTempK] = useState<number>(
    MARCUS_PRESETS[0]!.temperatureK,
  );
  const [marcusLifetimeNs, setMarcusLifetimeNs] = useState<number>(
    MARCUS_PRESETS[0]!.lifetimeNs,
  );
  const [marcusQuencherM, setMarcusQuencherM] = useState<number>(
    MARCUS_PRESETS[0]!.quencherM,
  );

  const loadMarcusPreset = (preset: MarcusPreset) => {
    setMarcusPresetId(preset.id);
    setMarcusSolvent(preset.solvent);
    setMarcusDonorOxV(preset.donorOxV);
    setMarcusAcceptorRedV(preset.acceptorRedV);
    setMarcusE00Ev(preset.e00Ev);
    setMarcusPcOxV(preset.pcGroundOxV);
    setMarcusPcRedV(preset.pcGroundRedV);
    setMarcusRDonorA(preset.rDonorA);
    setMarcusRAcceptorA(preset.rAcceptorA);
    setMarcusRSepA(preset.rSepA);
    setMarcusLambdaInnerEv(preset.lambdaInnerEv);
    setMarcusCouplingEv(preset.couplingEv);
    setMarcusVibEv(preset.vibQuantumEv);
    setMarcusTempK(preset.temperatureK);
    setMarcusLifetimeNs(preset.lifetimeNs);
    setMarcusQuencherM(preset.quencherM);
  };

  const marcusBundle = useMemo(() => {
    try {
      const rD = Math.max(1.0, marcusRDonorA);
      const rA = Math.max(1.0, marcusRAcceptorA);
      const rSep = Math.max(0.6 * (rD + rA), marcusRSepA);
      const coupling = Math.max(1e-5, marcusCouplingEv);
      const tempK = Math.max(100, marcusTempK);

      const analysis = analyzePhotoredoxMarcusEt({
        donorOxidationPotentialV: marcusDonorOxV,
        acceptorReductionPotentialV: marcusAcceptorRedV,
        excitationEnergyEv: Math.max(0.2, marcusE00Ev),
        donorRadiusAngstrom: rD,
        acceptorRadiusAngstrom: rA,
        separationAngstrom: rSep,
        solvent: marcusSolvent,
        lambdaInnerEv: Math.max(0, marcusLambdaInnerEv),
        electronicCouplingEv: coupling,
        temperatureK: tempK,
        excitedLifetimeNs: Math.max(0.1, marcusLifetimeNs),
        quencherConcentrationM: Math.max(0, marcusQuencherM),
      });

      const mlj = computeMarcusLevichJortnerRate({
        deltaGEv: analysis.rehmWeller.deltaGPetEv,
        lambdaOuterEv: Math.max(0.02, analysis.reorganization.lambdaOuterEv),
        lambdaInnerEv: Math.max(0, analysis.reorganization.lambdaInnerEv),
        vibrationalQuantumEv: Math.max(0.04, marcusVibEv),
        electronicCouplingEv: coupling,
        temperatureK: tempK,
      });

      const excitedPc = computeExcitedStateRedoxPotentials({
        groundOxidationPotentialV: marcusPcOxV,
        groundReductionPotentialV: marcusPcRedV,
        excitationEnergyEv: Math.max(0.2, marcusE00Ev),
      });

      const lambda = analysis.reorganization.lambdaEv;
      const minDg = Math.min(-2.4 * lambda, analysis.rehmWeller.deltaGPetEv - 0.35);
      const maxDg = Math.max(0.35, analysis.rehmWeller.deltaGPetEv + 0.35);
      const parabola = scanMarcusParabola({
        lambdaEv: lambda,
        electronicCouplingEv: coupling,
        minDeltaGEv: minDg,
        maxDeltaGEv: maxDg,
        numPoints: 51,
        temperatureK: tempK,
      });

      const svg = buildMarcusParabolaSvg({
        scan: parabola,
        currentDrivingForceEv: analysis.marcusEt.drivingForceMinusDeltaGEv,
        currentKEt: analysis.marcusEt.kEtPerSec,
        currentKMlj: mlj.kMljPerSec,
        lambdaEv: lambda,
      });

      return { ok: true as const, analysis, mlj, excitedPc, parabola, svg };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    marcusSolvent,
    marcusDonorOxV,
    marcusAcceptorRedV,
    marcusE00Ev,
    marcusPcOxV,
    marcusPcRedV,
    marcusRDonorA,
    marcusRAcceptorA,
    marcusRSepA,
    marcusLambdaInnerEv,
    marcusCouplingEv,
    marcusVibEv,
    marcusTempK,
    marcusLifetimeNs,
    marcusQuencherM,
  ]);

  // --------------------------------------------------------------------------
  // Sub-Tab 5 State: Surface Rate Law AICc & Campbell Microkinetic DRC (X_RC)
  // --------------------------------------------------------------------------
  const [surfacePresetId, setSurfacePresetId] = useState<string>(SURFACE_PRESETS[0]!.id);
  const [surfaceCriterion, setSurfaceCriterion] = useState<RankingCriterion>("aicc");
  const [surfaceExtended, setSurfaceExtended] = useState<boolean>(true);
  const [surfaceProbePA, setSurfaceProbePA] = useState<number>(1.2);
  const [surfaceProbePB, setSurfaceProbePB] = useState<number>(1.0);

  const [drcPresetId, setDrcPresetId] = useState<string>(DRC_PRESETS[0]!.id);
  const [drcK1F, setDrcK1F] = useState<number>(DRC_PRESETS[0]!.k1F);
  const [drcK1R, setDrcK1R] = useState<number>(DRC_PRESETS[0]!.k1R);
  const [drcK2F, setDrcK2F] = useState<number>(DRC_PRESETS[0]!.k2F);
  const [drcK2R, setDrcK2R] = useState<number>(DRC_PRESETS[0]!.k2R);
  const [drcK3F, setDrcK3F] = useState<number>(DRC_PRESETS[0]!.k3F);
  const [drcK3R, setDrcK3R] = useState<number>(DRC_PRESETS[0]!.k3R);
  const [drcPA, setDrcPA] = useState<number>(DRC_PRESETS[0]!.pA);
  const [drcPB, setDrcPB] = useState<number>(DRC_PRESETS[0]!.pB);
  const [drcEa2F, setDrcEa2F] = useState<number>(DRC_PRESETS[0]!.ea2F);

  const loadDrcPreset = (preset: MicrokineticDrcPreset) => {
    setDrcPresetId(preset.id);
    setDrcK1F(preset.k1F);
    setDrcK1R(preset.k1R);
    setDrcK2F(preset.k2F);
    setDrcK2R(preset.k2R);
    setDrcK3F(preset.k3F);
    setDrcK3R(preset.k3R);
    setDrcPA(preset.pA);
    setDrcPB(preset.pB);
    setDrcEa2F(preset.ea2F);
  };

  const surfaceDrcBundle = useMemo(() => {
    try {
      const surfPreset =
        SURFACE_PRESETS.find((p) => p.id === surfacePresetId) ?? SURFACE_PRESETS[0]!;
      const selection = selectSurfaceRateLawModel(surfPreset.data, {
        mechanisms: surfaceExtended ? ALL_SURFACE_MECHANISMS : DEFAULT_SURFACE_MECHANISMS,
        primaryCriterion: surfaceCriterion,
      });
      const nextCondition = suggestDiscriminatingConditions(selection, {
        pAMin: 0.1,
        pAMax: 4.5,
        pBMin: 0.1,
        pBMax: 3.5,
        gridSteps: 19,
      });
      const probeCoverages = evaluateSurfaceCoverages(
        selection.bestModel.mechanism,
        Math.max(0, surfaceProbePA),
        Math.max(0, surfaceProbePB),
        selection.bestModel.parameters,
      );

      const baseDrcPreset =
        DRC_PRESETS.find((p) => p.id === drcPresetId) ?? DRC_PRESETS[0]!;
      const cycleInput = buildThreeStepAbCatalyticCycle({
        k1Forward: Math.max(1e-6, drcK1F),
        k1Reverse: Math.max(0, drcK1R),
        k2Forward: Math.max(1e-6, drcK2F),
        k2Reverse: Math.max(0, drcK2R),
        k3Forward: Math.max(1e-6, drcK3F),
        k3Reverse: Math.max(0, drcK3R),
        pressureA: Math.max(1e-4, drcPA),
        pressureB: Math.max(0, drcPB),
        ea1ForwardKjPerMol: baseDrcPreset.ea1F,
        ea1ReverseKjPerMol: baseDrcPreset.ea1R,
        ea2ForwardKjPerMol: drcEa2F,
        ea2ReverseKjPerMol: baseDrcPreset.ea2R,
        ea3ForwardKjPerMol: baseDrcPreset.ea3F,
        ea3ReverseKjPerMol: baseDrcPreset.ea3R,
      });
      const drcResult = analyzeMicrokineticDegreeOfRateControl(cycleInput);
      const svg = buildDrcAndCoverageSvg(drcResult);

      return {
        ok: true as const,
        surfPreset,
        selection,
        nextCondition,
        probeCoverages,
        drcResult,
        svg,
      };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    surfacePresetId,
    surfaceCriterion,
    surfaceExtended,
    surfaceProbePA,
    surfaceProbePB,
    drcPresetId,
    drcK1F,
    drcK1R,
    drcK2F,
    drcK2R,
    drcK3F,
    drcK3R,
    drcPA,
    drcPB,
    drcEa2F,
  ]);

  const SUB_TABS: readonly { readonly id: AdvancedKineticsSubTab; readonly label: string }[] = [
    { id: "rk45-network", label: "1 · RK45 Network & t_opt" },
    { id: "vtna-rpka", label: "2 · Burés VTNA & RPKA Same-Excess" },
    { id: "hammett-vanthoff", label: "3 · Hammett/Taft LFER & van 't Hoff X_eq" },
    { id: "marcus-photoredox", label: "4 · Marcus Photoredox & Inverted Region" },
    { id: "surface-drc", label: "5 · LH/ER/MvK AICc & Campbell DRC (X_RC)" },
  ];

  return (
    <section
      style={CARD_SHELL_STYLE}
      data-testid="advanced-kinetics-mechanism-panel"
      aria-label={title}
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
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "2px 8px",
                borderRadius: 999,
                background: "rgba(37,99,235,0.11)",
                border: "1px solid rgba(37,99,235,0.25)",
                color: "#1d4ed8",
                fontSize: 11,
                fontWeight: 700,
              }}
            >
              10-Engine Kinetics Suite
            </span>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#0f172a" }}>
              {title}
            </h3>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: "#475569" }}>
            Dormand–Prince RK45 optimal quench t_opt · Burés VTNA &amp; Blackmond RPKA ·
            Hammett/Taft breakpoint F-test &amp; van &apos;t Hoff X_eq(T,P) · Marcus–Levich–Jortner
            PET · LH/ER/MvK AICc &amp; Campbell X_RC
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          data-testid="advanced-kinetics-collapse-toggle"
          style={{
            padding: "6px 12px",
            borderRadius: 10,
            border: "1px solid rgba(37,99,235,0.24)",
            background: "#ffffff",
            color: "#1d4ed8",
            fontSize: 12,
            fontWeight: 650,
            cursor: "pointer",
          }}
        >
          {expanded ? "▾ Collapse Workbench" : "▸ Expand Workbench"}
        </button>
      </div>

      {expanded && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 14 }}>
          {/* 5 Sub-Tab Pills */}
          <div
            role="tablist"
            aria-label="Mechanistic Kinetics Sub-Tabs"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 6,
              padding: "6px",
              borderRadius: 12,
              background: "rgba(37,99,235,0.05)",
              border: "1px solid rgba(37,99,235,0.12)",
            }}
          >
            {SUB_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`kinetics-tab-${tab.id}`}
                  onClick={() => setActiveTab(tab.id)}
                  style={pillButtonStyle(isActive)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* ================================================================ */}
          {/* SUB-TAB 1: RK45 Reaction Network & Optimal Quench Time t_opt     */}
          {/* ================================================================ */}
          {activeTab === "rk45-network" && (
            <div
              data-testid="panel-rk45-network"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 650,
                    color: "#1e3a8a",
                    marginBottom: 7,
                  }}
                >
                  1-Click Series–Parallel Wet-Lab Presets
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  {RK45_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => loadRkPreset(preset)}
                      style={presetChipStyle(rkPresetId === preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 10,
                  ...SUB_CARD_STYLE,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Batch Horizon t_end (min)</span>
                  <input
                    type="number"
                    min={5}
                    step={5}
                    value={rkTEnd}
                    onChange={(e) => setRkTEnd(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Target Intermediate / Product</span>
                  <select
                    value={rkTargetSpecies}
                    onChange={(e) => setRkTargetSpecies(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {rkSpecies
                      .filter((s) => s !== rkReactantSpecies)
                      .map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  <span>Limiting Reactant Basis</span>
                  <select
                    value={rkReactantSpecies}
                    onChange={(e) => setRkReactantSpecies(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {rkSpecies.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  <span>Quench Optimization Objective</span>
                  <select
                    value={rkObjective}
                    onChange={(e) =>
                      setRkObjective(e.target.value as ReactionOptimizationObjective)
                    }
                    style={INPUT_STYLE}
                  >
                    <option value="yield">Max Target Yield Y_P(t)</option>
                    <option value="selectivity">Max Integral Selectivity S_P(t)</option>
                    <option value="yield_selectivity_product">
                      Max Yield × Selectivity (Y_P · S_P)
                    </option>
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  <span>Initial [{rkReactantSpecies}]₀ (M)</span>
                  <input
                    type="number"
                    min={0.01}
                    step={0.05}
                    value={rkInitialConc[rkReactantSpecies] ?? 0.5}
                    onChange={(e) =>
                      setRkInitialConc((prev) => ({
                        ...prev,
                        [rkReactantSpecies]: Math.max(0.005, Number(e.target.value)),
                      }))
                    }
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Min Conversion X_min (for S_P)</span>
                  <input
                    type="number"
                    min={0}
                    max={0.9}
                    step={0.02}
                    value={rkMinConvSelectivity}
                    onChange={(e) => setRkMinConvSelectivity(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>

              {/* Editable Elementary / Power-Law Step Rate Constants */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 650,
                    color: "#0f172a",
                    marginBottom: 8,
                  }}
                >
                  Elementary Network Rate Constants (k_f &amp; k_r)
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                    gap: 8,
                  }}
                >
                  {rkSteps.map((st, idx) => (
                    <div
                      key={st.id}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 9,
                        background: "#f8fafc",
                        border: "1px solid rgba(148,163,184,0.28)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "#1d4ed8" }}>
                        {st.equation}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                        <label style={LABEL_STYLE}>
                          <span>k_f</span>
                          <input
                            type="number"
                            min={0}
                            step={0.002}
                            value={st.kForward}
                            onChange={(e) => {
                              const nextVal = Math.max(0, Number(e.target.value));
                              setRkSteps((prev) =>
                                prev.map((item, j) =>
                                  j === idx ? { ...item, kForward: nextVal } : item,
                                ),
                              );
                            }}
                            style={INPUT_STYLE}
                          />
                        </label>
                        <label style={LABEL_STYLE}>
                          <span>k_r</span>
                          <input
                            type="number"
                            min={0}
                            step={0.002}
                            value={st.kReverse}
                            onChange={(e) => {
                              const nextVal = Math.max(0, Number(e.target.value));
                              setRkSteps((prev) =>
                                prev.map((item, j) =>
                                  j === idx ? { ...item, kReverse: nextVal } : item,
                                ),
                              );
                            }}
                            style={INPUT_STYLE}
                          />
                        </label>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {rk45Bundle.ok ? (
                <>
                  {/* KPI Summary Row */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Optimal Quench Time t_opt
                      </span>
                      <span
                        data-testid="rk45-topt-value"
                        style={{ fontSize: 19, fontWeight: 750, color: "#1d4ed8" }}
                      >
                        {rk45Bundle.solution.optimization
                          ? `${rk45Bundle.solution.optimization.tOpt.toFixed(2)} min`
                          : "—"}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Target [{rkTargetSpecies}] ={" "}
                        {rk45Bundle.solution.optimization
                          ? `${rk45Bundle.solution.optimization.primaryOptimum.targetConcentration.toFixed(3)} M`
                          : "—"}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Yield &amp; Selectivity at t_opt
                      </span>
                      <span style={{ fontSize: 19, fontWeight: 750, color: "#059669" }}>
                        {rk45Bundle.solution.optimization
                          ? `${(rk45Bundle.solution.optimization.primaryOptimum.yield * 100).toFixed(1)}%`
                          : "—"}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        S_int ={" "}
                        {rk45Bundle.solution.optimization
                          ? `${(rk45Bundle.solution.optimization.primaryOptimum.selectivity * 100).toFixed(1)}% · X = ${(rk45Bundle.solution.optimization.primaryOptimum.conversion * 100).toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Integrated Decay Order ({rkReactantSpecies})
                      </span>
                      <span style={{ fontSize: 19, fontWeight: 750, color: "#0f172a" }}>
                        {rk45Bundle.integratedOrder.recommendedModel.modelId} (n ={" "}
                        {rk45Bundle.integratedOrder.recommendedModel.order.toFixed(2)})
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        t₁/₂ ={" "}
                        {fmtSci(rk45Bundle.integratedOrder.recommendedModel.halfLife, 3)} min ·
                        R² = {rk45Bundle.integratedOrder.recommendedModel.rSquared.toFixed(4)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        DOPRI5 Adaptive Diagnostics
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 750, color: "#334155" }}>
                        {rk45Bundle.solution.diagnostics.acceptedSteps} steps
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {rk45Bundle.solution.diagnostics.functionEvaluations} RHS evals (rejected:{" "}
                        {rk45Bundle.solution.diagnostics.rejectedSteps})
                      </span>
                    </div>
                  </div>

                  {/* SVG Trajectory Image (Strictly <img src="data:image/svg+xml..." />) */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      alt="Adaptive RK45 multi-species concentration trajectory and optimal quench time t_opt"
                      data-testid="rk45-trajectory-svg-img"
                      src={toSvgDataUri(rk45Bundle.svg)}
                      style={{
                        width: "100%",
                        height: "auto",
                        display: "block",
                        borderRadius: 10,
                      }}
                    />
                  </div>

                  {/* Over-Oxidation Quench Warning & Solid-State Topochemical Companion */}
                  {rk45Bundle.solution.optimization &&
                    rk45Bundle.solution.optimization.yieldOptimum.tOpt < rkTEnd * 0.96 && (
                      <div
                        style={{
                          padding: "9px 12px",
                          borderRadius: 10,
                          background: "rgba(245,158,11,0.12)",
                          border: "1px solid rgba(245,158,11,0.34)",
                          fontSize: 12,
                          color: "#92400e",
                        }}
                      >
                        ⚠ Over-reaction alert: Peak {rkTargetSpecies} yield (
                        {(rk45Bundle.solution.optimization.yieldOptimum.yield * 100).toFixed(1)}
                        %) occurs at t_opt ={" "}
                        {rk45Bundle.solution.optimization.yieldOptimum.tOpt.toFixed(1)} min;
                        extending to {rkTEnd} min degrades [{rkTargetSpecies}] to{" "}
                        {(rk45Bundle.solution.finalConcentrations[rkTargetSpecies] ?? 0).toFixed(3)}{" "}
                        M via consecutive consumption.
                      </div>
                    )}

                  <div style={SUB_CARD_STYLE}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                        marginBottom: 8,
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                        Topochemical &amp; Autocatalytic Solid-State Discriminator (Avrami–Erofeev
                        / Prout–Tompkins / 3D Shrinking-Core)
                      </span>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => setSolidStateMode("autocat_nucleation")}
                          style={presetChipStyle(solidStateMode === "autocat_nucleation")}
                        >
                          Sigmoidal Autocatalysis Benchmark
                        </button>
                        <button
                          type="button"
                          onClick={() => setSolidStateMode("ash_diffusion_scm")}
                          style={presetChipStyle(solidStateMode === "ash_diffusion_scm")}
                        >
                          3D Spherical Ash-Diffusion Benchmark
                        </button>
                        <button
                          type="button"
                          onClick={() => setSolidStateMode("rk45_conversion")}
                          style={presetChipStyle(solidStateMode === "rk45_conversion")}
                        >
                          Active RK45 Conversion X(t)
                        </button>
                      </div>
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          AICc Winning Solid-State Model
                        </span>
                        <strong style={{ color: "#1d4ed8" }}>
                          {rk45Bundle.solidState.bestModel} (w ={" "}
                          {(
                            (rk45Bundle.solidState.rankings[0]?.akaikeWeight ?? 0) * 100
                          ).toFixed(1)}
                          %)
                        </strong>
                      </div>
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Avrami–Erofeev Exponent n &amp; t₁/₂
                        </span>
                        <strong>
                          n = {rk45Bundle.solidState.avramiErofeev.n.toFixed(2)} · t₁/₂ ={" "}
                          {rk45Bundle.solidState.avramiErofeev.tHalf.toFixed(1)} min
                        </strong>
                      </div>
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Prout–Tompkins Induction t_ind
                        </span>
                        <strong>
                          t_ind = {rk45Bundle.solidState.proutTompkins.tInd.toFixed(1)} min (t_max
                          = {rk45Bundle.solidState.proutTompkins.tMax.toFixed(1)} min)
                        </strong>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ color: "#b91c1c", fontSize: 12.5 }}>{rk45Bundle.error}</div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 2: Burés VTNA & Blackmond RPKA Same-Excess Diagnosis     */}
          {/* ================================================================ */}
          {activeTab === "vtna-rpka" && (
            <div
              data-testid="panel-vtna-rpka"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 650,
                    color: "#1e3a8a",
                    marginBottom: 7,
                  }}
                >
                  1-Click Multi-Profile VTNA &amp; Blackmond RPKA Wet-Lab Presets
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  {VTNA_RPKA_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => loadVtnaPreset(preset)}
                      style={presetChipStyle(vtnaPresetId === preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 10,
                  ...SUB_CARD_STYLE,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>High-Run [A]₀ (M)</span>
                  <input
                    type="number"
                    min={0.06}
                    step={0.02}
                    value={vtnaHighAM}
                    onChange={(e) => setVtnaHighAM(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>High-Run [B]₀ (M)</span>
                  <input
                    type="number"
                    min={0.08}
                    step={0.02}
                    value={vtnaHighBM}
                    onChange={(e) => setVtnaHighBM(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Same-Excess Low [A]₀ (M)</span>
                  <input
                    type="number"
                    min={0.03}
                    step={0.02}
                    value={vtnaLowAM}
                    onChange={(e) => setVtnaLowAM(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Standard [cat]₀ (M)</span>
                  <input
                    type="number"
                    min={0.0005}
                    step={0.0005}
                    value={vtnaStdCatM}
                    onChange={(e) => setVtnaStdCatM(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Varied-Cat Run [cat]₀ (M)</span>
                  <input
                    type="number"
                    min={0.0005}
                    step={0.0005}
                    value={vtnaHalfCatM}
                    onChange={(e) => setVtnaHalfCatM(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>VTNA Vertical Collapse Axis</span>
                  <select
                    value={vtnaOverlayAxis}
                    onChange={(e) => setVtnaOverlayAxis(e.target.value as VtnaOverlayAxis)}
                    style={INPUT_STYLE}
                  >
                    <option value="extent">Reaction Extent ξ(t) (M)</option>
                    <option value="deltaProduct">Product Formed Δ[P](t) (M)</option>
                    <option value="conversion">Fractional Conversion X_A(t)</option>
                  </select>
                </label>
              </div>

              {vtnaRpkaBundle.ok ? (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        VTNA Continuous Orders (α, β, γ)
                      </span>
                      <span
                        data-testid="vtna-optimal-orders"
                        style={{ fontSize: 17, fontWeight: 750, color: "#1d4ed8" }}
                      >
                        ({vtnaRpkaBundle.vtnaResult.optimalOrders.alpha.toFixed(2)},{" "}
                        {vtnaRpkaBundle.vtnaResult.optimalOrders.beta.toFixed(2)},{" "}
                        {vtnaRpkaBundle.vtnaResult.optimalOrders.gamma.toFixed(2)})
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Collapse R² = {vtnaRpkaBundle.vtnaResult.collapseRSquared.toFixed(4)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Canonical Half-Integer Mechanism
                      </span>
                      <span style={{ fontSize: 17, fontWeight: 750, color: "#059669" }}>
                        [A]^{vtnaRpkaBundle.vtnaResult.canonicalOrders.alpha} [B]^
                        {vtnaRpkaBundle.vtnaResult.canonicalOrders.beta} [cat]^
                        {vtnaRpkaBundle.vtnaResult.canonicalOrders.gamma}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        k_obs = {fmtSci(vtnaRpkaBundle.vtnaResult.observedRateConstant, 3)} ±{" "}
                        {fmtSci(vtnaRpkaBundle.vtnaResult.observedRateConstantStdErr, 2)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        RPKA Same-Excess Overlay R²
                      </span>
                      <span
                        data-testid="rpka-overlay-r2"
                        style={{ fontSize: 18, fontWeight: 750, color: "#0f172a" }}
                      >
                        {vtnaRpkaBundle.rpkaSameExcess.overlayRSquared.toFixed(4)}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Excess e = {vtnaRpkaBundle.rpkaSameExcess.excessHighRunM.toFixed(3)} M ·{" "}
                        {vtnaRpkaBundle.rpkaSameExcess.preMatchTurnovers?.toFixed(1) ?? "—"} TON
                        aged
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Initial-Rate Power-Law &amp; Peak TOF
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 750, color: "#334155" }}>
                        n_tot = {vtnaRpkaBundle.powerLaw.overallOrder.toFixed(2)}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        TOF₀ ={" "}
                        {fmtSci(
                          vtnaRpkaBundle.graphicalRate.points[0]?.normalizedRateOverCat ?? 0,
                          3,
                        )}{" "}
                        min⁻¹
                      </span>
                    </div>
                  </div>

                  {/* Blackmond RPKA Diagnosis Callout */}
                  {(() => {
                    const badge =
                      RPKA_DIAGNOSIS_BADGES[vtnaRpkaBundle.rpkaSameExcess.diagnosis];
                    return (
                      <div
                        data-testid="rpka-diagnosis-banner"
                        style={{
                          padding: "10px 13px",
                          borderRadius: 11,
                          background: badge.bg,
                          border: `1px solid ${badge.color}40`,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          flexWrap: "wrap",
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                          <strong style={{ fontSize: 12.5, color: badge.color }}>
                            Blackmond Same-Excess Diagnosis: {badge.label}
                          </strong>
                          <span style={{ fontSize: 11.5, color: "#334155" }}>
                            {vtnaRpkaBundle.rpkaSameExcess.summary}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setVtnaIncludeSpiked((prev) => !prev)}
                          style={presetChipStyle(vtnaIncludeSpiked)}
                        >
                          {vtnaIncludeSpiked
                            ? "✓ 3rd Product-Spiked Run Active"
                            : "+ Enable 3rd Product-Spiked Run"}
                        </button>
                      </div>
                    );
                  })()}

                  {/* VTNA Collapse SVG via <img> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      alt="Burés VTNA time-normalized master-curve overlay across catalytic runs"
                      data-testid="vtna-overlay-svg-img"
                      src={toSvgDataUri(vtnaRpkaBundle.svg)}
                      style={{
                        width: "100%",
                        height: "auto",
                        display: "block",
                        borderRadius: 10,
                      }}
                    />
                  </div>

                  {/* Michaelis-Menten / Hill Cooperativity & Reversible Inhibition Companion */}
                  <div style={SUB_CARD_STYLE}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                        marginBottom: 8,
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                        Saturation &amp; Biocatalytic Inhibition Discriminator (Michaelis–Menten ·
                        Hill n_H · AICc Inhibition Mode)
                      </span>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {(["competitive", "uncompetitive", "mixed"] as const).map((k) => (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setEnzymeModeKey(k)}
                            style={presetChipStyle(enzymeModeKey === k)}
                          >
                            {k.charAt(0).toUpperCase() + k.slice(1)} Benchmark
                          </button>
                        ))}
                      </div>
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Michaelis–Menten V_max &amp; K_m
                        </span>
                        <strong>
                          V_max = {vtnaRpkaBundle.mmFit.vmax.toFixed(1)} · K_m ={" "}
                          {vtnaRpkaBundle.mmFit.km.toFixed(1)} μM (k_cat ={" "}
                          {vtnaRpkaBundle.mmFit.kcat?.toFixed(0) ?? "—"})
                        </strong>
                      </div>
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Hill Cooperativity Fit
                        </span>
                        <strong>
                          n_H = {vtnaRpkaBundle.hillFit.nHill.toFixed(2)} (
                          {vtnaRpkaBundle.hillFit.cooperativity}) · K_0.5 ={" "}
                          {vtnaRpkaBundle.hillFit.kHalf.toFixed(1)} μM
                        </strong>
                      </div>
                      <div style={KPI_CARD_STYLE}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          AICc Winning Inhibition Mechanism
                        </span>
                        <strong style={{ color: "#1d4ed8" }}>
                          {vtnaRpkaBundle.inhibitionFit.mode} (K_i ={" "}
                          {vtnaRpkaBundle.inhibitionFit.ki?.toFixed(1) ?? "—"}, K_i&apos; ={" "}
                          {vtnaRpkaBundle.inhibitionFit.kiPrime?.toFixed(1) ?? "—"} μM)
                        </strong>
                      </div>
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ color: "#b91c1c", fontSize: 12.5 }}>{vtnaRpkaBundle.error}</div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 3: Hammett / Taft LFER & van 't Hoff Equilibrium X_eq    */}
          {/* ================================================================ */}
          {activeTab === "hammett-vanthoff" && (
            <div
              data-testid="panel-hammett-vanthoff"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 650,
                    color: "#1e3a8a",
                    marginBottom: 7,
                  }}
                >
                  1-Click Hammett LFER &amp; Mechanism-Change Breakpoint Presets
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  {HAMMETT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => loadHammettPreset(preset)}
                      style={presetChipStyle(hammettPresetId === preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(155px, 1fr))",
                  gap: 10,
                  ...SUB_CARD_STYLE,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Hammett σ Scale Selector</span>
                  <select
                    value={hammettScale}
                    onChange={(e) =>
                      setHammettScale(e.target.value as HammettSigmaScale | "auto")
                    }
                    style={INPUT_STYLE}
                  >
                    <option value="auto">Auto (Schwarz BIC 4-Scale Selector)</option>
                    <option value="sigma_p">σ_p (Standard Para)</option>
                    <option value="sigma_m">σ_m (Inductive Meta)</option>
                    <option value="sigma_plus">σ⁺ (Brown–Okamoto Electrophilic)</option>
                    <option value="sigma_minus">σ⁻ (Nucleophilic / SNAr)</option>
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  <span>Breakpoint F-Test α Level</span>
                  <input
                    type="number"
                    min={0.005}
                    max={0.2}
                    step={0.01}
                    value={hammettAlpha}
                    onChange={(e) => setHammettAlpha(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Predict Untested Substituent (51 Groups)</span>
                  <select
                    value={hammettQuerySub}
                    onChange={(e) => setHammettQuerySub(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {HAMMETT_SUBSTITUENT_LIST.map((entry) => (
                      <option key={entry.key} value={entry.key}>
                        {entry.key} · {entry.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  <span>Taft Aliphatic LFER Mode</span>
                  <select
                    value={taftMode}
                    onChange={(e) => setTaftMode(e.target.value as TaftModelMode)}
                    style={INPUT_STYLE}
                  >
                    <option value="dual">Dual Polar + Steric (ρ*σ* + δE_s)</option>
                    <option value="polar_only">Polar Inductive Only (ρ*σ*)</option>
                    <option value="steric_only">Steric Only (δE_s)</option>
                  </select>
                </label>
              </div>

              {/* Editable Substituent log10(k_X) Row Grid */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 650,
                    color: "#334155",
                    marginBottom: 6,
                  }}
                >
                  Substituent Series log₁₀(k_X) Measurements
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(105px, 1fr))",
                    gap: 8,
                  }}
                >
                  {hammettRows.map((row, idx) => (
                    <label key={`${row.substituent}-${idx}`} style={LABEL_STYLE}>
                      <span>{row.substituent}</span>
                      <input
                        type="number"
                        step={0.05}
                        value={row.log10K}
                        onChange={(e) => {
                          const nextVal = Number(e.target.value);
                          setHammettRows((prev) =>
                            prev.map((item, j) =>
                              j === idx ? { ...item, log10K: nextVal } : item,
                            ),
                          );
                        }}
                        style={INPUT_STYLE}
                      />
                    </label>
                  ))}
                </div>
              </div>

              {lferVanTHoffBundle.ok ? (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Selected Scale &amp; Linear ρ
                      </span>
                      <span
                        data-testid="hammett-rho-value"
                        style={{ fontSize: 18, fontWeight: 750, color: "#1d4ed8" }}
                      >
                        ρ = {lferVanTHoffBundle.hammettFit.rho.toFixed(2)} (
                        {lferVanTHoffBundle.hammettFit.selectedScale})
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Linear R² = {lferVanTHoffBundle.hammettFit.rSquared.toFixed(4)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        2-Segment Breakpoint F-Test
                      </span>
                      <span
                        data-testid="hammett-breakpoint-status"
                        style={{
                          fontSize: 16,
                          fontWeight: 750,
                          color: lferVanTHoffBundle.hammettFit.breakpoint.detected
                            ? "#ea580c"
                            : "#059669",
                        }}
                      >
                        {lferVanTHoffBundle.hammettFit.breakpoint.detected
                          ? `Break at σ = ${lferVanTHoffBundle.hammettFit.breakpoint.breakpointSigma?.toFixed(2)}`
                          : "Single Linear Regime"}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        {lferVanTHoffBundle.hammettFit.breakpoint.fStatistic !== undefined
                          ? `F = ${lferVanTHoffBundle.hammettFit.breakpoint.fStatistic.toFixed(1)}, p = ${fmtSci(lferVanTHoffBundle.hammettFit.breakpoint.pValue ?? 1, 2)}`
                          : "—"}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Predicted k({hammettQuerySub}) &amp; Taft (ρ*, δ)
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 750, color: "#0f172a" }}>
                        log₁₀k = {lferVanTHoffBundle.hammettPred.predictedLog10K.toFixed(2)}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Taft ρ* = {lferVanTHoffBundle.taftFit.rhoStar.toFixed(2)}, δ ={" "}
                        {lferVanTHoffBundle.taftFit.deltaSteric.toFixed(2)} (R² ={" "}
                        {lferVanTHoffBundle.taftFit.rSquared.toFixed(3)})
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        van &apos;t Hoff X_eq({vanOpTempK} K, {vanOpPressureBar} bar)
                      </span>
                      <span
                        data-testid="vanthoff-xeq-value"
                        style={{ fontSize: 18, fontWeight: 750, color: "#059669" }}
                      >
                        {(lferVanTHoffBundle.eqConv.conversion * 100).toFixed(1)}%
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        ΔH° = {lferVanTHoffBundle.vanFit.deltaH0KJPerMol.toFixed(1)} kJ/mol ·
                        ΔS° = {lferVanTHoffBundle.vanFit.deltaS0JPerMolK.toFixed(1)} J/mol·K
                      </span>
                    </div>
                  </div>

                  {/* Mechanistic Interpretation Banner */}
                  <div
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      background: "rgba(37,99,235,0.08)",
                      border: "1px solid rgba(37,99,235,0.22)",
                      fontSize: 12,
                      color: "#1e3a8a",
                    }}
                  >
                    <strong>LFER Mechanistic Diagnosis:</strong>{" "}
                    {lferVanTHoffBundle.hammettFit.mechanisticInterpretation}
                  </div>

                  {/* Hammett SVG via <img> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      alt="Hammett linear free-energy relationship and piecewise breakpoint regression plot"
                      data-testid="hammett-lfer-svg-img"
                      src={toSvgDataUri(lferVanTHoffBundle.svg)}
                      style={{
                        width: "100%",
                        height: "auto",
                        display: "block",
                        borderRadius: 10,
                      }}
                    />
                  </div>

                  {/* van 't Hoff Equilibrium X_eq(T, P) Sub-Workbench */}
                  <div style={SUB_CARD_STYLE}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        flexWrap: "wrap",
                        marginBottom: 8,
                      }}
                    >
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#0f172a" }}>
                        van &apos;t Hoff – Kirchhoff Thermodynamics &amp; Equilibrium Conversion
                        X_eq(T, P)
                      </span>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {VAN_T_HOFF_PRESETS.map((vp) => (
                          <button
                            key={vp.id}
                            type="button"
                            onClick={() => loadVanPreset(vp)}
                            style={presetChipStyle(vanPresetId === vp.id)}
                          >
                            {vp.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                        gap: 10,
                      }}
                    >
                      <label style={LABEL_STYLE}>
                        <span>Operating T (K)</span>
                        <input
                          type="number"
                          min={200}
                          step={10}
                          value={vanOpTempK}
                          onChange={(e) => setVanOpTempK(Number(e.target.value))}
                          style={INPUT_STYLE}
                        />
                      </label>
                      <label style={LABEL_STYLE}>
                        <span>System Pressure P (bar)</span>
                        <input
                          type="number"
                          min={0.1}
                          step={5}
                          value={vanOpPressureBar}
                          onChange={(e) => setVanOpPressureBar(Number(e.target.value))}
                          style={INPUT_STYLE}
                        />
                      </label>
                      <label style={LABEL_STYLE}>
                        <span>Inert Diluent Moles</span>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={vanInertMoles}
                          onChange={(e) => setVanInertMoles(Number(e.target.value))}
                          style={INPUT_STYLE}
                        />
                      </label>
                      <label style={LABEL_STYLE}>
                        <span>Kirchhoff ΔCp° Curvature</span>
                        <select
                          value={vanFitDeltaCp ? "fitted" : "none"}
                          onChange={(e) => setVanFitDeltaCp(e.target.value === "fitted")}
                          style={INPUT_STYLE}
                        >
                          <option value="none">Linear van &apos;t Hoff (ΔCp° = 0)</option>
                          <option value="fitted">Fit Kirchhoff ΔCp° (3-Param QR)</option>
                        </select>
                      </label>
                    </div>
                    <div style={{ marginTop: 8, fontSize: 11.5, color: "#475569" }}>
                      Regime: <strong>{lferVanTHoffBundle.vanFit.thermodynamicRegime}</strong> ·
                      K_eq({vanOpTempK} K) = {fmtSci(lferVanTHoffBundle.eqConv.keq, 3)} · ΔG°(T) ={" "}
                      {lferVanTHoffBundle.eqConv.deltaG0KJPerMol.toFixed(2)} kJ/mol · Crossover
                      T_cross (K_eq = 1):{" "}
                      <strong>
                        {lferVanTHoffBundle.vanFit.crossoverTemperatureK
                          ? `${lferVanTHoffBundle.vanFit.crossoverTemperatureK.toFixed(1)} K`
                          : "None"}
                      </strong>
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ color: "#b91c1c", fontSize: 12.5 }}>
                  {lferVanTHoffBundle.error}
                </div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 4: Marcus Photoredox Electron Transfer & Inverted Region */}
          {/* ================================================================ */}
          {activeTab === "marcus-photoredox" && (
            <div
              data-testid="panel-marcus-photoredox"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    fontSize: 11.5,
                    fontWeight: 650,
                    color: "#1e3a8a",
                    marginBottom: 7,
                  }}
                >
                  1-Click Photoredox PET &amp; Marcus Regime Presets
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                  {MARCUS_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => loadMarcusPreset(preset)}
                      style={presetChipStyle(marcusPresetId === preset.id)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                  gap: 10,
                  ...SUB_CARD_STYLE,
                }}
              >
                <label style={LABEL_STYLE}>
                  <span>Solvent Dielectric Preset</span>
                  <select
                    value={marcusSolvent}
                    onChange={(e) => setMarcusSolvent(e.target.value as PhotoredoxSolventKey)}
                    style={INPUT_STYLE}
                  >
                    {(Object.keys(PHOTOREDOX_SOLVENTS) as PhotoredoxSolventKey[]).map((key) => (
                      <option key={key} value={key}>
                        {key} ({PHOTOREDOX_SOLVENTS[key].name}, ε_s=
                        {PHOTOREDOX_SOLVENTS[key].staticDielectric})
                      </option>
                    ))}
                  </select>
                </label>
                <label style={LABEL_STYLE}>
                  <span>E₁/₂(D⁺ / D) (V)</span>
                  <input
                    type="number"
                    step={0.05}
                    value={marcusDonorOxV}
                    onChange={(e) => setMarcusDonorOxV(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>E₁/₂(A / A⁻) (V)</span>
                  <input
                    type="number"
                    step={0.05}
                    value={marcusAcceptorRedV}
                    onChange={(e) => setMarcusAcceptorRedV(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Excited E_0,0 (eV)</span>
                  <input
                    type="number"
                    min={0.5}
                    step={0.05}
                    value={marcusE00Ev}
                    onChange={(e) => setMarcusE00Ev(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Inner λ_i (eV)</span>
                  <input
                    type="number"
                    min={0}
                    step={0.02}
                    value={marcusLambdaInnerEv}
                    onChange={(e) => setMarcusLambdaInnerEv(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Coupling |H_AB| (eV)</span>
                  <input
                    type="number"
                    min={0.0005}
                    step={0.002}
                    value={marcusCouplingEv}
                    onChange={(e) => setMarcusCouplingEv(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Encounter r_DA (Å)</span>
                  <input
                    type="number"
                    min={4}
                    step={0.5}
                    value={marcusRSepA}
                    onChange={(e) => setMarcusRSepA(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Quencher [Q] (M)</span>
                  <input
                    type="number"
                    min={0.001}
                    step={0.01}
                    value={marcusQuencherM}
                    onChange={(e) => setMarcusQuencherM(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Vibronic ħω_v (eV)</span>
                  <input
                    type="number"
                    min={0.05}
                    step={0.01}
                    value={marcusVibEv}
                    onChange={(e) => setMarcusVibEv(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Lifetime τ₀ (ns)</span>
                  <input
                    type="number"
                    min={0.5}
                    step={10}
                    value={marcusLifetimeNs}
                    onChange={(e) => setMarcusLifetimeNs(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Temperature T (K)</span>
                  <input
                    type="number"
                    min={150}
                    step={5}
                    value={marcusTempK}
                    onChange={(e) => setMarcusTempK(Number(e.target.value))}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={LABEL_STYLE}>
                  <span>Radii r_D / r_A (Å)</span>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                    <input
                      type="number"
                      min={1}
                      step={0.2}
                      aria-label="Donor radius r_D (Å)"
                      value={marcusRDonorA}
                      onChange={(e) => setMarcusRDonorA(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                    <input
                      type="number"
                      min={1}
                      step={0.2}
                      aria-label="Acceptor radius r_A (Å)"
                      value={marcusRAcceptorA}
                      onChange={(e) => setMarcusRAcceptorA(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </div>
                </label>
              </div>

              {marcusBundle.ok ? (
                <>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Rehm–Weller ΔG°_PET &amp; λ_tot
                      </span>
                      <span
                        data-testid="marcus-dgp-value"
                        style={{ fontSize: 18, fontWeight: 750, color: "#1d4ed8" }}
                      >
                        {marcusBundle.analysis.rehmWeller.deltaGPetEv.toFixed(3)} eV
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        λ = {marcusBundle.analysis.reorganization.lambdaEv.toFixed(3)} eV (λ_o ={" "}
                        {marcusBundle.analysis.reorganization.lambdaOuterEv.toFixed(2)} eV)
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Classical Marcus k_ET &amp; ΔG‡
                      </span>
                      <span style={{ fontSize: 18, fontWeight: 750, color: "#0f172a" }}>
                        {fmtSci(marcusBundle.analysis.marcusEt.kEtPerSec, 3)} s⁻¹
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        ΔG‡ = {marcusBundle.analysis.marcusEt.deltaGDaggerEv.toFixed(3)} eV (
                        {marcusBundle.analysis.marcusEt.deltaGDaggerKjPerMol.toFixed(1)} kJ/mol)
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Marcus Regime &amp; MLJ Quantum k_MLJ
                      </span>
                      <span
                        data-testid="marcus-regime-badge"
                        style={{
                          fontSize: 16,
                          fontWeight: 750,
                          color: marcusBundle.analysis.marcusEt.isInvertedRegion
                            ? "#ea580c"
                            : "#059669",
                        }}
                      >
                        {marcusBundle.analysis.marcusEt.marcusRegime.toUpperCase()}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        k_MLJ = {fmtSci(marcusBundle.mlj.kMljPerSec, 3)} s⁻¹ (×
                        {fmtSci(marcusBundle.mlj.quantumEnhancementRatio, 2)}, n* ={" "}
                        {marcusBundle.mlj.dominantVibrationalQuantumN})
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Smoluchowski Quenching k_q &amp; Φ_q
                      </span>
                      <span style={{ fontSize: 17, fontWeight: 750, color: "#059669" }}>
                        {marcusBundle.analysis.bimolecularQuenching
                          ? `${fmtSci(marcusBundle.analysis.bimolecularQuenching.kQuenchPerMPerSec, 3)} M⁻¹s⁻¹`
                          : "—"}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Stern–Volmer Φ_q ={" "}
                        {marcusBundle.analysis.bimolecularQuenching?.sternVolmerQuenchingYield !=
                        null
                          ? `${(marcusBundle.analysis.bimolecularQuenching.sternVolmerQuenchingYield * 100).toFixed(1)}%`
                          : "—"}
                        {" · "}E(*PC/PC⁻) ={" "}
                        {marcusBundle.excitedPc.excitedReductionPotentialV?.toFixed(2) ?? "—"} V
                      </span>
                    </div>
                  </div>

                  {marcusBundle.analysis.marcusEt.isInvertedRegion && (
                    <div
                      style={{
                        padding: "9px 12px",
                        borderRadius: 10,
                        background: "rgba(234,88,12,0.11)",
                        border: "1px solid rgba(234,88,12,0.32)",
                        fontSize: 12,
                        color: "#9a3412",
                      }}
                    >
                      ⚡ Marcus Inverted Region Active (-ΔG°_PET ={" "}
                      {marcusBundle.analysis.marcusEt.drivingForceMinusDeltaGEv.toFixed(2)} eV &gt;
                      λ = {marcusBundle.analysis.reorganization.lambdaEv.toFixed(2)} eV): Classical
                      parabola predicts turnover slowdown, whereas high-frequency vibronic
                      Frank–Condon channels (S = {marcusBundle.mlj.huangRhysFactorS.toFixed(2)})
                      enhance tunneling by ×{fmtSci(marcusBundle.mlj.quantumEnhancementRatio, 3)}.
                    </div>
                  )}

                  {/* Marcus Parabola SVG via <img> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      alt="Marcus electron-transfer free-energy parabola and inverted region turnover"
                      data-testid="marcus-parabola-svg-img"
                      src={toSvgDataUri(marcusBundle.svg)}
                      style={{
                        width: "100%",
                        height: "auto",
                        display: "block",
                        borderRadius: 10,
                      }}
                    />
                  </div>
                </>
              ) : (
                <div style={{ color: "#b91c1c", fontSize: 12.5 }}>{marcusBundle.error}</div>
              )}
            </div>
          )}

          {/* ================================================================ */}
          {/* SUB-TAB 5: LH / ER / MvK AICc Selector & Campbell DRC (X_RC)     */}
          {/* ================================================================ */}
          {activeTab === "surface-drc" && (
            <div
              data-testid="panel-surface-drc"
              style={{ display: "flex", flexDirection: "column", gap: 12 }}
            >
              {/* Part A: Surface Rate Law AICc Discriminator */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    marginBottom: 8,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e3a8a" }}>
                    A · Heterogeneous Surface Rate-Law AICc Discriminator (LH · Eley–Rideal ·
                    Mars–van Krevelen)
                  </span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {SURFACE_PRESETS.map((sp) => (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => setSurfacePresetId(sp.id)}
                        style={presetChipStyle(surfacePresetId === sp.id)}
                      >
                        {sp.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                    gap: 10,
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>Model Ranking Criterion</span>
                    <select
                      value={surfaceCriterion}
                      onChange={(e) => setSurfaceCriterion(e.target.value as RankingCriterion)}
                      style={INPUT_STYLE}
                    >
                      <option value="aicc">Small-Sample AICc (Hurvich–Tsai)</option>
                      <option value="bic">Schwarz BIC</option>
                      <option value="aic">Akaike AIC</option>
                      <option value="rss">Raw Residual Sum of Squares</option>
                    </select>
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>Candidate Mechanism Pool</span>
                    <select
                      value={surfaceExtended ? "all6" : "core4"}
                      onChange={(e) => setSurfaceExtended(e.target.value === "all6")}
                      style={INPUT_STYLE}
                    >
                      <option value="all6">All 6 Mechanisms (incl. Non-Comp LH &amp; ER-B)</option>
                      <option value="core4">Canonical 4 (LH-1, LH-2, ER-A, MvK)</option>
                    </select>
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>Coverage Probe P_A (bar)</span>
                    <input
                      type="number"
                      min={0.05}
                      step={0.2}
                      value={surfaceProbePA}
                      onChange={(e) => setSurfaceProbePA(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>Coverage Probe P_B (bar)</span>
                    <input
                      type="number"
                      min={0.05}
                      step={0.2}
                      value={surfaceProbePB}
                      onChange={(e) => setSurfaceProbePB(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                </div>
              </div>

              {/* Part B: Campbell Microkinetic Degree of Rate Control */}
              <div style={SUB_CARD_STYLE}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    marginBottom: 8,
                  }}
                >
                  <span style={{ fontSize: 12.5, fontWeight: 700, color: "#1e3a8a" }}>
                    B · Campbell Microkinetic Degree of Rate Control (X_RC &amp; X_TRC · A + * ⇌
                    A* ⇌ B* ⇌ B + *)
                  </span>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {DRC_PRESETS.map((dp) => (
                      <button
                        key={dp.id}
                        type="button"
                        onClick={() => loadDrcPreset(dp)}
                        style={presetChipStyle(drcPresetId === dp.id)}
                      >
                        {dp.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(125px, 1fr))",
                    gap: 8,
                  }}
                >
                  <label style={LABEL_STYLE}>
                    <span>k₁⁺ (Ads A)</span>
                    <input
                      type="number"
                      min={0.01}
                      step={1}
                      value={drcK1F}
                      onChange={(e) => setDrcK1F(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>k₁⁻ (Des A)</span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      value={drcK1R}
                      onChange={(e) => setDrcK1R(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>k₂⁺ (A* → B*)</span>
                    <input
                      type="number"
                      min={0.01}
                      step={0.2}
                      value={drcK2F}
                      onChange={(e) => setDrcK2F(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>k₂⁻ (B* → A*)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.05}
                      value={drcK2R}
                      onChange={(e) => setDrcK2R(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>k₃⁺ (Des B)</span>
                    <input
                      type="number"
                      min={0.01}
                      step={0.5}
                      value={drcK3F}
                      onChange={(e) => setDrcK3F(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>k₃⁻ (Re-Ads B)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={drcK3R}
                      onChange={(e) => setDrcK3R(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>Activity P_A (bar)</span>
                    <input
                      type="number"
                      min={0.05}
                      step={0.1}
                      value={drcPA}
                      onChange={(e) => setDrcPA(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>Activity P_B (bar)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.05}
                      value={drcPB}
                      onChange={(e) => setDrcPB(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={LABEL_STYLE}>
                    <span>E_a,2⁺ (kJ/mol)</span>
                    <input
                      type="number"
                      min={5}
                      step={2}
                      value={drcEa2F}
                      onChange={(e) => setDrcEa2F(Number(e.target.value))}
                      style={INPUT_STYLE}
                    />
                  </label>
                </div>
              </div>

              {surfaceDrcBundle.ok ? (
                <>
                  {/* KPI Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
                      gap: 10,
                    }}
                  >
                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Winning Surface Rate Law
                      </span>
                      <span
                        data-testid="surface-best-model"
                        style={{ fontSize: 14.5, fontWeight: 750, color: "#1d4ed8" }}
                      >
                        {surfaceDrcBundle.selection.bestModel.label}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        w_AICc ={" "}
                        {(surfaceDrcBundle.selection.bestModel.akaikeWeight * 100).toFixed(1)}% (
                        {surfaceDrcBundle.selection.discriminationStrength}) · R² ={" "}
                        {surfaceDrcBundle.selection.bestModel.rSquared.toFixed(4)}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Box–Hill Next Discriminating Run
                      </span>
                      <span style={{ fontSize: 16, fontWeight: 750, color: "#0f172a" }}>
                        P_A* = {surfaceDrcBundle.nextCondition.pA.toFixed(2)}, P_B* ={" "}
                        {surfaceDrcBundle.nextCondition.pB.toFixed(2)} bar
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        Probe Coverage:{" "}
                        {surfaceDrcBundle.probeCoverages.thetaOx !== undefined
                          ? `θ_ox=${(surfaceDrcBundle.probeCoverages.thetaOx * 100).toFixed(0)}%, θ_red=${((surfaceDrcBundle.probeCoverages.thetaRed ?? 0) * 100).toFixed(0)}%`
                          : `θ_A=${((surfaceDrcBundle.probeCoverages.thetaA ?? 0) * 100).toFixed(0)}%, θ_B=${((surfaceDrcBundle.probeCoverages.thetaB ?? 0) * 100).toFixed(0)}%`}
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Steady-State TOF &amp; MARI
                      </span>
                      <span
                        data-testid="drc-tof-value"
                        style={{ fontSize: 17, fontWeight: 750, color: "#059669" }}
                      >
                        {fmtSci(surfaceDrcBundle.drcResult.tof, 3)} s⁻¹ site⁻¹
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        MARI: {surfaceDrcBundle.drcResult.steadyState.mariSpeciesId} · E_app ={" "}
                        {surfaceDrcBundle.drcResult.apparentActivationEnergyKjPerMol?.toFixed(1) ??
                          "—"}{" "}
                        kJ/mol
                      </span>
                    </div>

                    <div style={KPI_CARD_STYLE}>
                      <span style={{ fontSize: 11, color: "#64748b", fontWeight: 600 }}>
                        Campbell Sum Rule &amp; Orders
                      </span>
                      <span
                        data-testid="drc-sum-xrc"
                        style={{
                          fontSize: 17,
                          fontWeight: 750,
                          color: surfaceDrcBundle.drcResult.sumRuleSatisfied
                            ? "#047857"
                            : "#b45309",
                        }}
                      >
                        Σ X_RC = {surfaceDrcBundle.drcResult.sumXRc.toFixed(4)}
                      </span>
                      <span style={{ fontSize: 11, color: "#475569" }}>
                        α_A ={" "}
                        {(surfaceDrcBundle.drcResult.apparentReactionOrders.A ?? 0).toFixed(2)},
                        α_B ={" "}
                        {(surfaceDrcBundle.drcResult.apparentReactionOrders.B ?? 0).toFixed(2)} ·
                        X_TRC(A*) ={" "}
                        {(surfaceDrcBundle.drcResult.thermodynamicRateControl["A*"] ?? 0).toFixed(
                          2,
                        )}
                      </span>
                    </div>
                  </div>

                  {/* AICc Ranked Surface Table */}
                  <div style={{ ...SUB_CARD_STYLE, overflowX: "auto" }}>
                    <table
                      style={{
                        width: "100%",
                        borderCollapse: "collapse",
                        fontSize: 11.5,
                      }}
                    >
                      <thead>
                        <tr
                          style={{
                            borderBottom: "1px solid rgba(37,99,235,0.18)",
                            textAlign: "left",
                            color: "#475569",
                          }}
                        >
                          <th style={{ padding: "5px 8px" }}>Mechanism</th>
                          <th style={{ padding: "5px 8px" }}>ΔAICc</th>
                          <th style={{ padding: "5px 8px" }}>Akaike w_i</th>
                          <th style={{ padding: "5px 8px" }}>R²</th>
                          <th style={{ padding: "5px 8px" }}>Rate Expression</th>
                        </tr>
                      </thead>
                      <tbody>
                        {surfaceDrcBundle.selection.rankedModels.map((m, idx) => (
                          <tr
                            key={m.mechanism}
                            style={{
                              borderBottom: "1px solid rgba(226,232,240,0.8)",
                              background: idx === 0 ? "rgba(37,99,235,0.06)" : "transparent",
                              fontWeight: idx === 0 ? 650 : 450,
                            }}
                          >
                            <td style={{ padding: "5px 8px" }}>{m.label}</td>
                            <td style={{ padding: "5px 8px", fontFamily: "monospace" }}>
                              {m.deltaAicc.toFixed(2)}
                            </td>
                            <td style={{ padding: "5px 8px", fontFamily: "monospace" }}>
                              {(m.akaikeWeight * 100).toFixed(1)}%
                            </td>
                            <td style={{ padding: "5px 8px", fontFamily: "monospace" }}>
                              {m.rSquared.toFixed(4)}
                            </td>
                            <td style={{ padding: "5px 8px", fontFamily: "monospace" }}>
                              {m.equation}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Campbell DRC & Site Fractions SVG via <img> */}
                  <div style={SUB_CARD_STYLE}>
                    <img
                      alt="Campbell kinetic degree of rate control X_RC bar chart and steady-state site coverages"
                      data-testid="drc-coverage-svg-img"
                      src={toSvgDataUri(surfaceDrcBundle.svg)}
                      style={{
                        width: "100%",
                        height: "auto",
                        display: "block",
                        borderRadius: 10,
                      }}
                    />
                  </div>
                </>
              ) : (
                <div style={{ color: "#b91c1c", fontSize: 12.5 }}>{surfaceDrcBundle.error}</div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default AdvancedKineticsMechanismPanel;
