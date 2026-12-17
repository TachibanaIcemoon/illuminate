/**
 * XPS Charge Referencing & Spin-Orbit Doublet Constraint Auditor
 *
 * Pure deterministic analytical spectroscopy engine for X-ray Photoelectron Spectroscopy (XPS):
 * 1. Binding-energy charge referencing against adventitious carbon (C 1s = 284.80 eV) or custom
 *    internal standards, with surface-charging regime diagnosis and BE <-> KE conversion.
 * 2. Quantum-mechanical spin-orbit doublet auditing for p / d / f core levels against exact
 *    (2J + 1) degeneracy branching ratios (2p = 2:1, 3d = 3:2, 4f = 4:3), curated NIST/Moulder/Biesinger
 *    spin-orbit splittings (Cu 2p, Fe 2p, Pd 3d, Pt 4f, Ti 2p, Ce 3d, and common catalytic elements),
 *    instrumental/lifetime FWHM physical bounds, and Coster-Kronig intra-doublet width asymmetry limits.
 */

export const DEFAULT_ADVENTITIOUS_C1S_EV = 284.80;

export const XPS_ANODE_ENERGIES_EV = {
  Al_Ka_mono: 1486.6,
  Al_Ka_nonmono: 1486.6,
  Mg_Ka_nonmono: 1253.6,
  Ag_La_mono: 2984.3,
  Cr_Ka_mono: 5414.7,
} as const;

export type XpsAnodeSource = keyof typeof XPS_ANODE_ENERGIES_EV;

export const XPS_INSTRUMENTAL_MIN_FWHM_EV: Readonly<Record<XpsAnodeSource, number>> = {
  Al_Ka_mono: 0.45,
  Al_Ka_nonmono: 0.90,
  Mg_Ka_nonmono: 0.75,
  Ag_La_mono: 0.65,
  Cr_Ka_mono: 0.60,
};

export type SpinOrbitOrbitalLetter = 'p' | 'd' | 'f';

export interface QuantumBranchingSpec {
  orbitalLetter: SpinOrbitOrbitalLetter;
  angularMomentumL: 1 | 2 | 3;
  /** Higher-J spin-orbit level (lower binding energy): '3/2' | '5/2' | '7/2' */
  jHigh: '3/2' | '5/2' | '7/2';
  /** Lower-J spin-orbit level (higher binding energy): '1/2' | '3/2' | '5/2' */
  jLow: '1/2' | '3/2' | '5/2';
  /** Quantum degeneracy 2*J_high + 1 */
  degeneracyHigh: 4 | 6 | 8;
  /** Quantum degeneracy 2*J_low + 1 */
  degeneracyLow: 2 | 4 | 6;
  /** Canonical reduced integer ratio A(j_high):A(j_low) */
  ratioLabel: '2:1' | '3:2' | '4:3';
  /** Theoretical area ratio A(j_high) / A(j_low) = (l + 1) / l */
  theoreticalAreaRatioHighToLow: number;
  /** Theoretical inverse area ratio A(j_low) / A(j_high) = l / (l + 1) */
  theoreticalAreaRatioLowToHigh: number;
}

export interface XpsSpinOrbitReferenceEntry {
  coreLevel: string;
  element: string;
  orbital: string;
  orbitalLetter: SpinOrbitOrbitalLetter;
  /** Standard reference spin-orbit splitting BE(j_low) - BE(j_high) in eV */
  nominalSplittingEv: number;
  /** Lower physical envelope across common oxidation states (eV) */
  minSplittingEv: number;
  /** Upper physical envelope across common oxidation states (eV) */
  maxSplittingEv: number;
  /** Optional oxidation/chemical-state-specific splittings (normalized lowercase keys supported via lookup) */
  stateSplittingsEv: Readonly<Record<string, number>>;
  /** True when super-Coster-Kronig decay broadens the higher-BE (low-J) component (e.g. 3d transition-metal 2p1/2) */
  costerKronigBroadeningAllowed: boolean;
  /** Maximum physically plausible FWHM (eV) for a single component in this core level */
  typicalMaxFwhmEv: number;
  /** Plausible calibrated BE window (eV) for the primary high-J component across chemical states */
  typicalPrimaryBeRangeEv: readonly [number, number];
  notes: string;
}

export const XPS_SPIN_ORBIT_REFERENCE_DB: Readonly<Record<string, XpsSpinOrbitReferenceEntry>> = {
  'Cu 2p': {
    coreLevel: 'Cu 2p',
    element: 'Cu',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 19.80,
    minSplittingEv: 19.55,
    maxSplittingEv: 20.15,
    stateSplittingsEv: {
      metal: 19.80,
      cu0: 19.80,
      'cu1+': 19.80,
      cu2o: 19.80,
      'cu2+': 19.95,
      cuo: 19.95,
      oxide: 19.90,
    },
    costerKronigBroadeningAllowed: true,
    typicalMaxFwhmEv: 4.00,
    typicalPrimaryBeRangeEv: [929.0, 938.5],
    notes: 'Cu 2p3/2 (~932.6 eV Cu0/Cu+, ~933.6 eV Cu2+) and Cu 2p1/2 (~952.4 eV); Cu2+ exhibits strong 3d9 shake-up satellites.',
  },
  'Fe 2p': {
    coreLevel: 'Fe 2p',
    element: 'Fe',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 13.10,
    minSplittingEv: 12.90,
    maxSplittingEv: 13.75,
    stateSplittingsEv: {
      metal: 13.10,
      fe0: 13.10,
      'fe2+': 13.45,
      feo: 13.45,
      'fe3+': 13.60,
      fe2o3: 13.60,
      oxide: 13.55,
    },
    costerKronigBroadeningAllowed: true,
    typicalMaxFwhmEv: 4.20,
    typicalPrimaryBeRangeEv: [704.0, 716.0],
    notes: 'Fe0 splitting is 13.10 eV (706.75 / 719.85 eV); high-spin Fe2+/Fe3+ multiplet envelopes increase apparent centroid separation to ~13.4-13.6 eV.',
  },
  'Pd 3d': {
    coreLevel: 'Pd 3d',
    element: 'Pd',
    orbital: '3d',
    orbitalLetter: 'd',
    nominalSplittingEv: 5.26,
    minSplittingEv: 5.06,
    maxSplittingEv: 5.46,
    stateSplittingsEv: {
      metal: 5.26,
      pd0: 5.26,
      'pd2+': 5.26,
      pdo: 5.26,
      'pd4+': 5.28,
      oxide: 5.26,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 3.20,
    typicalPrimaryBeRangeEv: [332.5, 341.0],
    notes: 'Pd 3d5/2 (335.10 eV Pd0, 336.8 eV PdO) and Pd 3d3/2 separated by 5.26 eV.',
  },
  'Pt 4f': {
    coreLevel: 'Pt 4f',
    element: 'Pt',
    orbital: '4f',
    orbitalLetter: 'f',
    nominalSplittingEv: 3.33,
    minSplittingEv: 3.15,
    maxSplittingEv: 3.53,
    stateSplittingsEv: {
      metal: 3.33,
      pt0: 3.33,
      'pt2+': 3.33,
      pto: 3.33,
      'pt4+': 3.35,
      pto2: 3.35,
      oxide: 3.34,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 3.20,
    typicalPrimaryBeRangeEv: [68.5, 78.0],
    notes: 'Pt 4f7/2 (71.10 eV Pt0, ~72.4 eV Pt2+, ~74.6 eV Pt4+) and Pt 4f5/2 separated by 3.33-3.35 eV; overlaps Al 2p / Cu 3p on Al2O3/Cu supports.',
  },
  'Ti 2p': {
    coreLevel: 'Ti 2p',
    element: 'Ti',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 5.72,
    minSplittingEv: 5.50,
    maxSplittingEv: 6.25,
    stateSplittingsEv: {
      oxide: 5.72,
      tio2: 5.72,
      'ti4+': 5.72,
      'ti3+': 5.60,
      'ti2+': 5.60,
      metal: 6.10,
      ti0: 6.10,
    },
    costerKronigBroadeningAllowed: true,
    typicalMaxFwhmEv: 3.80,
    typicalPrimaryBeRangeEv: [451.5, 462.0],
    notes: 'TiO2 (Ti4+) exhibits 5.72 eV splitting (458.7 / 464.4 eV) with Coster-Kronig broadening of Ti 2p1/2; metallic Ti0 exhibits 6.10 eV splitting (453.9 / 460.0 eV).',
  },
  'Ce 3d': {
    coreLevel: 'Ce 3d',
    element: 'Ce',
    orbital: '3d',
    orbitalLetter: 'd',
    nominalSplittingEv: 18.50,
    minSplittingEv: 18.20,
    maxSplittingEv: 18.80,
    stateSplittingsEv: {
      oxide: 18.50,
      ceo2: 18.50,
      'ce4+': 18.50,
      'ce3+': 18.50,
      ce2o3: 18.50,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 4.00,
    typicalPrimaryBeRangeEv: [877.5, 902.0],
    notes: 'Burroughs/Romeo v-u multiplet pairs across Ce3+ (v0/u0, v\'/u\') and Ce4+ (v/u, v\'\'/u\'\', v\'\'\'/u\'\'\') each maintain ~18.5 eV spin-orbit splitting and 3:2 v:u area ratio.',
  },
  'Ag 3d': {
    coreLevel: 'Ag 3d',
    element: 'Ag',
    orbital: '3d',
    orbitalLetter: 'd',
    nominalSplittingEv: 6.00,
    minSplittingEv: 5.85,
    maxSplittingEv: 6.15,
    stateSplittingsEv: {
      metal: 6.00,
      ag0: 6.00,
      'ag1+': 6.00,
      oxide: 6.00,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 2.80,
    typicalPrimaryBeRangeEv: [365.5, 371.0],
    notes: 'Ag 3d5/2 (368.27 eV Ag0) and Ag 3d3/2 (374.27 eV) separated by 6.00 eV.',
  },
  'Au 4f': {
    coreLevel: 'Au 4f',
    element: 'Au',
    orbital: '4f',
    orbitalLetter: 'f',
    nominalSplittingEv: 3.67,
    minSplittingEv: 3.52,
    maxSplittingEv: 3.82,
    stateSplittingsEv: {
      metal: 3.67,
      au0: 3.67,
      'au1+': 3.67,
      'au3+': 3.67,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 2.80,
    typicalPrimaryBeRangeEv: [81.5, 88.0],
    notes: 'Au 4f7/2 (84.00 eV calibration standard) and Au 4f5/2 (87.67 eV) separated by 3.67 eV.',
  },
  'Si 2p': {
    coreLevel: 'Si 2p',
    element: 'Si',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 0.61,
    minSplittingEv: 0.52,
    maxSplittingEv: 0.72,
    stateSplittingsEv: {
      elemental: 0.61,
      si0: 0.61,
      sio2: 0.61,
      oxide: 0.61,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 2.80,
    typicalPrimaryBeRangeEv: [97.5, 106.0],
    notes: 'Si 2p3/2 (99.4 eV Si0, ~103.3 eV SiO2) and Si 2p1/2 separated by 0.61 eV.',
  },
  'S 2p': {
    coreLevel: 'S 2p',
    element: 'S',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 1.18,
    minSplittingEv: 1.08,
    maxSplittingEv: 1.28,
    stateSplittingsEv: {
      sulfide: 1.18,
      thiol: 1.18,
      sulfate: 1.18,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 2.80,
    typicalPrimaryBeRangeEv: [159.5, 172.0],
    notes: 'S 2p3/2 and S 2p1/2 separated by 1.18 eV across sulfide (~161.5 eV), thiol (~163.5 eV), and sulfate (~168.8 eV).',
  },
  'Co 2p': {
    coreLevel: 'Co 2p',
    element: 'Co',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 15.05,
    minSplittingEv: 14.80,
    maxSplittingEv: 16.10,
    stateSplittingsEv: {
      metal: 14.97,
      co0: 14.97,
      'co3+': 15.05,
      'co2+': 15.75,
      coo: 15.75,
      co3o4: 15.15,
    },
    costerKronigBroadeningAllowed: true,
    typicalMaxFwhmEv: 4.20,
    typicalPrimaryBeRangeEv: [776.0, 784.5],
    notes: 'Co 2p splitting distinguishes diamagnetic low-spin Co3+ (~15.0 eV) from paramagnetic high-spin Co2+ (~15.7-16.0 eV).',
  },
  'Ni 2p': {
    coreLevel: 'Ni 2p',
    element: 'Ni',
    orbital: '2p',
    orbitalLetter: 'p',
    nominalSplittingEv: 17.30,
    minSplittingEv: 17.10,
    maxSplittingEv: 17.90,
    stateSplittingsEv: {
      metal: 17.27,
      ni0: 17.27,
      'ni2+': 17.60,
      nio: 17.50,
    },
    costerKronigBroadeningAllowed: true,
    typicalMaxFwhmEv: 4.20,
    typicalPrimaryBeRangeEv: [850.5, 859.0],
    notes: 'Ni 2p3/2 (852.6 eV Ni0) and Ni 2p1/2 (869.9 eV) separated by 17.27 eV (metal) to ~17.6 eV (Ni2+).',
  },
  'Mo 3d': {
    coreLevel: 'Mo 3d',
    element: 'Mo',
    orbital: '3d',
    orbitalLetter: 'd',
    nominalSplittingEv: 3.15,
    minSplittingEv: 3.02,
    maxSplittingEv: 3.30,
    stateSplittingsEv: {
      metal: 3.15,
      mo0: 3.15,
      'mo4+': 3.15,
      'mo6+': 3.15,
      moo3: 3.15,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 3.20,
    typicalPrimaryBeRangeEv: [226.0, 235.5],
    notes: 'Mo 3d5/2 (228.0 eV Mo0, 232.6 eV MoO3) and Mo 3d3/2 separated by 3.15 eV; check S 2s (~226 eV) overlap in MoS2.',
  },
  'Ru 3d': {
    coreLevel: 'Ru 3d',
    element: 'Ru',
    orbital: '3d',
    orbitalLetter: 'd',
    nominalSplittingEv: 4.17,
    minSplittingEv: 4.02,
    maxSplittingEv: 4.32,
    stateSplittingsEv: {
      metal: 4.17,
      ru0: 4.17,
      ruo2: 4.17,
      'ru4+': 4.17,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 3.20,
    typicalPrimaryBeRangeEv: [278.0, 284.0],
    notes: 'Ru 3d5/2 (~280.0 eV) and Ru 3d3/2 (~284.17 eV) separated by 4.17 eV; Ru 3d3/2 directly overlaps adventitious C 1s (~284.8 eV)!',
  },
  'W 4f': {
    coreLevel: 'W 4f',
    element: 'W',
    orbital: '4f',
    orbitalLetter: 'f',
    nominalSplittingEv: 2.18,
    minSplittingEv: 2.05,
    maxSplittingEv: 2.30,
    stateSplittingsEv: {
      metal: 2.18,
      w0: 2.18,
      'w6+': 2.18,
      wo3: 2.18,
    },
    costerKronigBroadeningAllowed: false,
    typicalMaxFwhmEv: 3.00,
    typicalPrimaryBeRangeEv: [29.5, 38.5],
    notes: 'W 4f7/2 (31.4 eV W0, 35.8 eV WO3) and W 4f5/2 separated by 2.18 eV.',
  },
};

export interface XpsPeakMeasurement {
  id: string;
  label?: string;
  measuredBindingEnergyEv: number;
  fwhmEv?: number;
  area?: number;
}

export interface XpsChargeReferenceInput {
  /** Measured binding energy (eV) of the reference peak (typically adventitious C 1s C-C/C-H) */
  measuredC1sEv: number;
  /** Target reference binding energy (eV); defaults to 284.80 eV */
  targetReferenceEv?: number;
  /** Descriptive name of reference line; defaults to 'Adventitious C 1s (C-C/C-H)' */
  referenceLabel?: string;
  /** Optional FWHM (eV) of the reference peak to diagnose differential charging or unresolved C-O overlap */
  measuredC1sFwhmEv?: number;
  /** Optional list of raw measured peaks to shift onto the calibrated binding-energy scale */
  peaks?: readonly XpsPeakMeasurement[];
  /** Optional X-ray photon energy h*nu (eV) to compute calibrated kinetic energy */
  photonEnergyEv?: number;
  /** Optional standard X-ray anode source if photonEnergyEv is not directly supplied */
  anodeSource?: XpsAnodeSource;
  /** Optional spectrometer work function phi_spec (eV); defaults to 0 (Fermi-level referenced analyzer KE) */
  spectrometerWorkFunctionEv?: number;
}

export type XpsChargingRegime =
  | 'conductive_or_neutralized'
  | 'moderate_positive_charging'
  | 'flood_gun_overcompensation'
  | 'severe_charging_differential_risk';

export interface CalibratedXpsPeak extends XpsPeakMeasurement {
  calibratedBindingEnergyEv: number;
  calibratedKineticEnergyEv?: number;
}

export interface XpsChargeReferenceResult {
  referenceLabel: string;
  measuredReferenceEv: number;
  targetReferenceEv: number;
  /** Additive correction applied to raw measured binding energies: BE_cal = BE_meas + calibrationShiftEv */
  calibrationShiftEv: number;
  /** Apparent surface charging offset: BE_meas - BE_target = -calibrationShiftEv (>0 indicates positive sample charging) */
  apparentSurfaceChargingEv: number;
  chargingRegime: XpsChargingRegime;
  calibratedPeaks: CalibratedXpsPeak[];
  warnings: string[];
}

export interface XpsDoubletComponent {
  /** Binding energy (eV) of this spin-orbit component */
  bindingEnergyEv: number;
  /** Integrated peak area (> 0, consistent CPS*eV or arbitrary area units) */
  area: number;
  /** Full width at half maximum in eV (> 0) */
  fwhmEv: number;
}

export interface XpsFittedDoubletInput {
  /** Optional identifier for reporting (defaults to coreLevel) */
  id?: string;
  /** Element + subshell (e.g. 'Cu 2p', 'Fe 2p', 'Pd 3d', 'Pt 4f', 'Ti 2p', 'Ce 3d') or bare subshell ('2p', '3d', '4f') */
  coreLevel: string;
  /** Optional chemical/oxidation state hint (e.g. 'metal', 'oxide', 'Ti4+', 'Ti0', 'Fe3+', 'Cu2+') */
  chemicalState?: string;
  /** Lower-BE, higher-J component (2p3/2, 3d5/2, or 4f7/2) */
  highJComponent: XpsDoubletComponent;
  /** Higher-BE, lower-J component (2p1/2, 3d3/2, or 4f5/2) */
  lowJComponent: XpsDoubletComponent;
  /** Optional explicit expected spin-orbit splitting (eV) overriding database lookup */
  expectedSplittingEv?: number;
}

export interface XpsDoubletAuditOptions {
  /** Allowed relative error on A(j_high)/A(j_low) vs theoretical (2J_high+1)/(2J_low+1). Default: 0.06 (±6%) */
  areaRatioRelativeTolerance?: number;
  /** Explicit symmetric tolerance ±tol (eV) around nominal/state spin-orbit splitting */
  splittingToleranceEv?: number;
  /** Anode source used to select default minimum physical FWHM when minFwhmEv is omitted. Default: 'Al_Ka_mono' */
  anodeSource?: XpsAnodeSource;
  /** Minimum physically plausible single-component FWHM (eV) */
  minFwhmEv?: number;
  /** Maximum physically plausible single-component FWHM (eV) */
  maxFwhmEv?: number;
  /** Minimum allowed FWHM(j_low) / FWHM(j_high) ratio. Default: 0.85 */
  minFwhmLowToHighRatio?: number;
  /** Maximum allowed FWHM(j_low) / FWHM(j_high) ratio when Coster-Kronig broadening is absent. Default: 1.25 */
  maxFwhmLowToHighRatioNonCk?: number;
  /** Maximum allowed FWHM(j_low) / FWHM(j_high) ratio when Coster-Kronig broadening is active. Default: 2.20 */
  maxFwhmLowToHighRatioCk?: number;
}

export type XpsViolationCode =
  | 'inverted_spin_orbit_order'
  | 'area_branching_ratio_mismatch'
  | 'spin_orbit_splitting_mismatch'
  | 'fwhm_below_instrument_limit'
  | 'fwhm_above_single_state_limit'
  | 'fwhm_doublet_asymmetry_violation'
  | 'binding_energy_outside_element_window';

export interface XpsConstraintViolation {
  code: XpsViolationCode;
  severity: 'error' | 'warning';
  message: string;
  measuredValue: number;
  expectedRange: readonly [number, number];
}

export interface XpsDoubletAuditResult {
  id: string;
  coreLevel: string;
  calibratedHighJBeEv: number;
  calibratedLowJBeEv: number;
  branchingSpec: QuantumBranchingSpec;
  measuredAreaRatioHighToLow: number;
  theoreticalAreaRatioHighToLow: number;
  areaRatioRelativeError: number;
  areaRatioCompliant: boolean;
  measuredSplittingEv: number;
  referenceEntry?: XpsSpinOrbitReferenceEntry;
  expectedSplittingRangeEv?: readonly [number, number];
  nominalSplittingEv?: number;
  splittingDeviationEv?: number;
  splittingCompliant: boolean;
  highJFwhmEv: number;
  lowJFwhmEv: number;
  fwhmLowToHighRatio: number;
  appliedFwhmBoundsEv: readonly [number, number];
  appliedFwhmRatioBounds: readonly [number, number];
  fwhmCompliant: boolean;
  /** True when all error-level quantum-mechanical and physical doublet constraints pass */
  passed: boolean;
  /** Recommended quantum-mechanically locked parameters for the low-J peak anchored to the high-J peak */
  recommendedConstrainedLowJ: {
    bindingEnergyEv: number;
    area: number;
    fwhmEv: number;
  };
  violations: XpsConstraintViolation[];
}

export interface XpsSpectrumAuditInput {
  /** Raw measured adventitious C 1s BE (eV); omit if spectrum is already charge-referenced */
  measuredC1sEv?: number;
  /** Target reference BE (eV); defaults to 284.80 eV */
  targetReferenceEv?: number;
  /** Optional measured FWHM (eV) of the C 1s reference peak */
  measuredC1sFwhmEv?: number;
  /** Optional singlet peaks (1s, Auger, etc.) to calibrate alongside doublets */
  singlets?: readonly XpsPeakMeasurement[];
  /** Fitted 2p / 3d / 4f spin-orbit doublets to calibrate and audit */
  doublets: readonly XpsFittedDoubletInput[];
  /** Optional audit tolerances and instrumental settings */
  options?: XpsDoubletAuditOptions;
}

export interface XpsSpectrumAuditReport {
  chargeCalibration: XpsChargeReferenceResult;
  calibratedSinglets: CalibratedXpsPeak[];
  doubletAudits: XpsDoubletAuditResult[];
  totalDoublets: number;
  passedDoublets: number;
  failedDoublets: number;
  allCompliant: boolean;
  summaryWarnings: string[];
}

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be a finite number (received ${String(value)}).`);
  }
}

function assertPositiveNumber(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a finite positive number > 0 (received ${String(value)}).`);
  }
}

function roundTo(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

interface ParsedCoreLevel {
  element?: string;
  orbital: string;
  orbitalLetter: SpinOrbitOrbitalLetter;
  canonicalCoreLevel: string;
}

/**
 * Parses a core-level label such as 'Cu 2p', 'pt4f', 'Ti 2p3/2', or bare subshell '3d'
 * into canonical element, subshell, and orbital angular momentum letter.
 */
export function parseXpsCoreLevel(rawCoreLevel: string): ParsedCoreLevel {
  const trimmed = rawCoreLevel.trim();
  if (!trimmed) {
    throw new Error('Core-level label cannot be empty.');
  }

  // Strip optional j-fraction suffix such as 3/2, 1/2, 5/2, 7/2 (e.g. "Cu 2p3/2" -> "Cu 2p")
  const withoutJ = trimmed.replace(/[_\s-]*[1357]\/2$/i, '').trim();

  // Match optional element symbol + optional principal quantum number + orbital letter (s, p, d, f)
  const match = /^([A-Za-z]{1,2})?\s*([1-7])?([spdfSPDF])$/.exec(withoutJ);
  if (!match) {
    throw new Error(
      `Unrecognized XPS core-level or orbital "${rawCoreLevel}". Expected formats like "Cu 2p", "Pd 3d", "Pt 4f", or "2p".`,
    );
  }

  const rawElement = match[1];
  const principalN = match[2] ?? '';
  const letterLower = match[3].toLowerCase();

  if (letterLower === 's') {
    throw new Error(
      `Core level "${rawCoreLevel}" is an s-orbital singlet (l = 0, J = 1/2) and has no spin-orbit doublet splitting.`,
    );
  }

  const orbitalLetter = letterLower as SpinOrbitOrbitalLetter;
  const orbital = `${principalN}${orbitalLetter}`;
  const element = rawElement
    ? rawElement.charAt(0).toUpperCase() + rawElement.slice(1).toLowerCase()
    : undefined;
  const canonicalCoreLevel = element ? `${element} ${orbital}` : orbital;

  return {
    element,
    orbital,
    orbitalLetter,
    canonicalCoreLevel,
  };
}

/**
 * Returns the exact quantum-mechanical (2J + 1) degeneracy branching specification
 * for p (2:1), d (3:2), and f (4:3) spin-orbit doublets.
 */
export function getSpinOrbitBranchingSpec(orbitalOrCoreLevel: string): QuantumBranchingSpec {
  const { orbitalLetter } = parseXpsCoreLevel(orbitalOrCoreLevel);

  switch (orbitalLetter) {
    case 'p':
      return {
        orbitalLetter: 'p',
        angularMomentumL: 1,
        jHigh: '3/2',
        jLow: '1/2',
        degeneracyHigh: 4,
        degeneracyLow: 2,
        ratioLabel: '2:1',
        theoreticalAreaRatioHighToLow: 2.0,
        theoreticalAreaRatioLowToHigh: 0.5,
      };
    case 'd':
      return {
        orbitalLetter: 'd',
        angularMomentumL: 2,
        jHigh: '5/2',
        jLow: '3/2',
        degeneracyHigh: 6,
        degeneracyLow: 4,
        ratioLabel: '3:2',
        theoreticalAreaRatioHighToLow: 1.5,
        theoreticalAreaRatioLowToHigh: 2 / 3,
      };
    case 'f':
      return {
        orbitalLetter: 'f',
        angularMomentumL: 3,
        jHigh: '7/2',
        jLow: '5/2',
        degeneracyHigh: 8,
        degeneracyLow: 6,
        ratioLabel: '4:3',
        theoreticalAreaRatioHighToLow: 4 / 3,
        theoreticalAreaRatioLowToHigh: 0.75,
      };
  }
}

/**
 * Looks up a curated spin-orbit reference entry by core-level label (e.g. 'Cu 2p', 'pt4f')
 * or element + orbital pair (e.g. ('Ti', '2p')).
 */
export function getSpinOrbitReference(
  elementOrCoreLevel: string,
  orbital?: string,
): XpsSpinOrbitReferenceEntry | undefined {
  const query = orbital ? `${elementOrCoreLevel.trim()} ${orbital.trim()}` : elementOrCoreLevel;
  const parsed = parseXpsCoreLevel(query);
  return XPS_SPIN_ORBIT_REFERENCE_DB[parsed.canonicalCoreLevel];
}

/**
 * Converts binding energy (eV) to photoelectron kinetic energy (eV):
 *   KE = h*nu - BE - phi_spec
 */
export function bindingToKineticEnergy(
  bindingEnergyEv: number,
  photonEnergyEv: number = XPS_ANODE_ENERGIES_EV.Al_Ka_mono,
  spectrometerWorkFunctionEv = 0,
): number {
  assertFiniteNumber(bindingEnergyEv, 'bindingEnergyEv');
  assertPositiveNumber(photonEnergyEv, 'photonEnergyEv');
  assertFiniteNumber(spectrometerWorkFunctionEv, 'spectrometerWorkFunctionEv');
  return roundTo(photonEnergyEv - bindingEnergyEv - spectrometerWorkFunctionEv, 6);
}

/**
 * Applies an additive charge-referencing shift to a raw measured binding energy.
 */
export function applyChargeShiftToBindingEnergy(
  measuredBindingEnergyEv: number,
  calibrationShiftEv: number,
): number {
  assertFiniteNumber(measuredBindingEnergyEv, 'measuredBindingEnergyEv');
  assertFiniteNumber(calibrationShiftEv, 'calibrationShiftEv');
  return roundTo(measuredBindingEnergyEv + calibrationShiftEv, 6);
}

/**
 * Calibrates an XPS binding-energy scale to adventitious C 1s = 284.80 eV (or custom target),
 * classifies surface charging severity, and shifts any supplied raw peaks.
 */
export function calibrateXpsChargeReference(
  input: XpsChargeReferenceInput,
): XpsChargeReferenceResult {
  assertFiniteNumber(input.measuredC1sEv, 'measuredC1sEv');
  const targetReferenceEv = input.targetReferenceEv ?? DEFAULT_ADVENTITIOUS_C1S_EV;
  assertPositiveNumber(targetReferenceEv, 'targetReferenceEv');

  const referenceLabel = input.referenceLabel ?? 'Adventitious C 1s (C-C/C-H)';
  const calibrationShiftEv = roundTo(targetReferenceEv - input.measuredC1sEv, 6);
  const apparentSurfaceChargingEv = roundTo(input.measuredC1sEv - targetReferenceEv, 6);
  const absCharging = Math.abs(apparentSurfaceChargingEv);

  const warnings: string[] = [];
  let chargingRegime: XpsChargingRegime;

  if (absCharging <= 0.10) {
    chargingRegime = 'conductive_or_neutralized';
  } else if (absCharging > 3.0) {
    chargingRegime = 'severe_charging_differential_risk';
    warnings.push(
      `Large charge shift (${calibrationShiftEv.toFixed(2)} eV; apparent charging ${apparentSurfaceChargingEv.toFixed(2)} eV) exceeds 3.0 eV: verify neutralizer settings and inspect peaks for differential-charging broadening.`,
    );
  } else if (apparentSurfaceChargingEv < -0.10) {
    chargingRegime = 'flood_gun_overcompensation';
    if (apparentSurfaceChargingEv < -1.5) {
      warnings.push(
        `Apparent negative surface potential (${apparentSurfaceChargingEv.toFixed(2)} eV) indicates electron flood-gun overcompensation.`,
      );
    }
  } else {
    chargingRegime = 'moderate_positive_charging';
  }

  if (input.measuredC1sFwhmEv !== undefined) {
    assertPositiveNumber(input.measuredC1sFwhmEv, 'measuredC1sFwhmEv');
    if (input.measuredC1sFwhmEv > 2.2) {
      warnings.push(
        `Adventitious C 1s reference FWHM (${input.measuredC1sFwhmEv.toFixed(2)} eV) exceeds 2.20 eV, suggesting differential charging or unresolved C-O / O-C=O components skewing the C-C centroid.`,
      );
    } else if (input.measuredC1sFwhmEv < 0.45) {
      warnings.push(
        `Adventitious C 1s reference FWHM (${input.measuredC1sFwhmEv.toFixed(2)} eV) is narrower than typical instrumental resolution (< 0.45 eV).`,
      );
    }
  }

  const resolvedPhotonEnergyEv =
    input.photonEnergyEv ??
    (input.anodeSource ? XPS_ANODE_ENERGIES_EV[input.anodeSource] : undefined);
  const workFunctionEv = input.spectrometerWorkFunctionEv ?? 0;

  const calibratedPeaks: CalibratedXpsPeak[] = (input.peaks ?? []).map((peak) => {
    assertFiniteNumber(peak.measuredBindingEnergyEv, `Peak "${peak.id}" measuredBindingEnergyEv`);
    const calibratedBindingEnergyEv = applyChargeShiftToBindingEnergy(
      peak.measuredBindingEnergyEv,
      calibrationShiftEv,
    );
    const calibratedKineticEnergyEv =
      resolvedPhotonEnergyEv !== undefined
        ? bindingToKineticEnergy(calibratedBindingEnergyEv, resolvedPhotonEnergyEv, workFunctionEv)
        : undefined;

    return {
      ...peak,
      calibratedBindingEnergyEv,
      ...(calibratedKineticEnergyEv !== undefined ? { calibratedKineticEnergyEv } : {}),
    };
  });

  return {
    referenceLabel,
    measuredReferenceEv: input.measuredC1sEv,
    targetReferenceEv,
    calibrationShiftEv,
    apparentSurfaceChargingEv,
    chargingRegime,
    calibratedPeaks,
    warnings,
  };
}

/**
 * Audits a single fitted spin-orbit doublet (2p, 3d, 4f, etc.) against quantum-mechanical
 * (2J + 1) area branching ratios, reference spin-orbit splitting, and FWHM physical bounds.
 */
export function auditSpinOrbitDoublet(
  doublet: XpsFittedDoubletInput,
  options: XpsDoubletAuditOptions = {},
  calibrationShiftEv = 0,
): XpsDoubletAuditResult {
  assertFiniteNumber(calibrationShiftEv, 'calibrationShiftEv');
  assertFiniteNumber(doublet.highJComponent.bindingEnergyEv, 'highJComponent.bindingEnergyEv');
  assertPositiveNumber(doublet.highJComponent.area, 'highJComponent.area');
  assertPositiveNumber(doublet.highJComponent.fwhmEv, 'highJComponent.fwhmEv');

  assertFiniteNumber(doublet.lowJComponent.bindingEnergyEv, 'lowJComponent.bindingEnergyEv');
  assertPositiveNumber(doublet.lowJComponent.area, 'lowJComponent.area');
  assertPositiveNumber(doublet.lowJComponent.fwhmEv, 'lowJComponent.fwhmEv');

  const parsed = parseXpsCoreLevel(doublet.coreLevel);
  const branchingSpec = getSpinOrbitBranchingSpec(doublet.coreLevel);
  const referenceEntry = XPS_SPIN_ORBIT_REFERENCE_DB[parsed.canonicalCoreLevel];

  const calibratedHighJBeEv = applyChargeShiftToBindingEnergy(
    doublet.highJComponent.bindingEnergyEv,
    calibrationShiftEv,
  );
  const calibratedLowJBeEv = applyChargeShiftToBindingEnergy(
    doublet.lowJComponent.bindingEnergyEv,
    calibrationShiftEv,
  );

  const violations: XpsConstraintViolation[] = [];

  // 1. Spin-orbit energy ordering: BE(j_low) must exceed BE(j_high)
  const measuredSplittingEv = roundTo(calibratedLowJBeEv - calibratedHighJBeEv, 6);
  const validSpinOrbitOrder = measuredSplittingEv > 0;
  if (!validSpinOrbitOrder) {
    violations.push({
      code: 'inverted_spin_orbit_order',
      severity: 'error',
      message: `${parsed.canonicalCoreLevel} spin-orbit order is inverted: low-J (${parsed.orbital}${branchingSpec.jLow} = ${calibratedLowJBeEv.toFixed(2)} eV) must lie at higher binding energy than high-J (${parsed.orbital}${branchingSpec.jHigh} = ${calibratedHighJBeEv.toFixed(2)} eV).`,
      measuredValue: measuredSplittingEv,
      expectedRange: [0.05, Number.POSITIVE_INFINITY],
    });
  }

  // 2. Quantum-mechanical (2J + 1) area branching ratio audit
  const areaRatioRelativeTolerance = options.areaRatioRelativeTolerance ?? 0.06;
  assertPositiveNumber(areaRatioRelativeTolerance, 'areaRatioRelativeTolerance');

  const theoreticalRatio = branchingSpec.theoreticalAreaRatioHighToLow;
  const measuredAreaRatioHighToLow = roundTo(
    doublet.highJComponent.area / doublet.lowJComponent.area,
    6,
  );
  const areaRatioRelativeError = roundTo(
    Math.abs(measuredAreaRatioHighToLow - theoreticalRatio) / theoreticalRatio,
    6,
  );
  const minAllowedAreaRatio = roundTo(theoreticalRatio * (1 - areaRatioRelativeTolerance), 6);
  const maxAllowedAreaRatio = roundTo(theoreticalRatio * (1 + areaRatioRelativeTolerance), 6);
  const areaRatioCompliant = areaRatioRelativeError <= areaRatioRelativeTolerance + 1e-12;

  if (!areaRatioCompliant) {
    violations.push({
      code: 'area_branching_ratio_mismatch',
      severity: 'error',
      message: `${parsed.canonicalCoreLevel} area ratio A(${branchingSpec.jHigh})/A(${branchingSpec.jLow}) = ${measuredAreaRatioHighToLow.toFixed(3)} deviates by ${(areaRatioRelativeError * 100).toFixed(1)}% from theoretical 2J+1 branching ratio ${branchingSpec.ratioLabel} (${theoreticalRatio.toFixed(4)}).`,
      measuredValue: measuredAreaRatioHighToLow,
      expectedRange: [minAllowedAreaRatio, maxAllowedAreaRatio],
    });
  }

  // 3. Spin-orbit splitting audit against explicit override or curated reference database
  let nominalSplittingEv: number | undefined;
  let expectedSplittingRangeEv: readonly [number, number] | undefined;
  let splittingDeviationEv: number | undefined;
  let splittingCompliant = validSpinOrbitOrder;

  if (doublet.expectedSplittingEv !== undefined) {
    assertPositiveNumber(doublet.expectedSplittingEv, 'expectedSplittingEv');
    const tol = options.splittingToleranceEv ?? 0.25;
    assertPositiveNumber(tol, 'splittingToleranceEv');
    nominalSplittingEv = doublet.expectedSplittingEv;
    expectedSplittingRangeEv = [
      roundTo(nominalSplittingEv - tol, 6),
      roundTo(nominalSplittingEv + tol, 6),
    ];
  } else if (referenceEntry) {
    const normalizedState = doublet.chemicalState?.trim().toLowerCase();
    const matchedStateSplitting =
      normalizedState !== undefined
        ? referenceEntry.stateSplittingsEv[normalizedState]
        : undefined;

    if (matchedStateSplitting !== undefined) {
      const tol = options.splittingToleranceEv ?? 0.25;
      assertPositiveNumber(tol, 'splittingToleranceEv');
      nominalSplittingEv = matchedStateSplitting;
      expectedSplittingRangeEv = [
        roundTo(matchedStateSplitting - tol, 6),
        roundTo(matchedStateSplitting + tol, 6),
      ];
    } else if (options.splittingToleranceEv !== undefined) {
      assertPositiveNumber(options.splittingToleranceEv, 'splittingToleranceEv');
      nominalSplittingEv = referenceEntry.nominalSplittingEv;
      expectedSplittingRangeEv = [
        roundTo(nominalSplittingEv - options.splittingToleranceEv, 6),
        roundTo(nominalSplittingEv + options.splittingToleranceEv, 6),
      ];
    } else {
      nominalSplittingEv = referenceEntry.nominalSplittingEv;
      expectedSplittingRangeEv = [referenceEntry.minSplittingEv, referenceEntry.maxSplittingEv];
    }
  }

  if (nominalSplittingEv !== undefined && expectedSplittingRangeEv !== undefined) {
    splittingDeviationEv = roundTo(measuredSplittingEv - nominalSplittingEv, 6);
    const inWindow =
      measuredSplittingEv >= expectedSplittingRangeEv[0] - 1e-9 &&
      measuredSplittingEv <= expectedSplittingRangeEv[1] + 1e-9;
    splittingCompliant = validSpinOrbitOrder && inWindow;

    if (validSpinOrbitOrder && !inWindow) {
      violations.push({
        code: 'spin_orbit_splitting_mismatch',
        severity: 'error',
        message: `${parsed.canonicalCoreLevel} measured spin-orbit splitting (${measuredSplittingEv.toFixed(2)} eV) falls outside expected physical range [${expectedSplittingRangeEv[0].toFixed(2)}, ${expectedSplittingRangeEv[1].toFixed(2)}] eV (nominal ${nominalSplittingEv.toFixed(2)} eV).`,
        measuredValue: measuredSplittingEv,
        expectedRange: expectedSplittingRangeEv,
      });
    }
  }

  // 4. FWHM physical bounds & Coster-Kronig intra-doublet ratio audit
  const anodeSource = options.anodeSource ?? 'Al_Ka_mono';
  const minFwhmEv = options.minFwhmEv ?? XPS_INSTRUMENTAL_MIN_FWHM_EV[anodeSource];
  const maxFwhmEv = options.maxFwhmEv ?? referenceEntry?.typicalMaxFwhmEv ?? 3.50;
  assertPositiveNumber(minFwhmEv, 'minFwhmEv');
  assertPositiveNumber(maxFwhmEv, 'maxFwhmEv');
  if (minFwhmEv >= maxFwhmEv) {
    throw new Error(
      `minFwhmEv (${minFwhmEv}) must be strictly less than maxFwhmEv (${maxFwhmEv}).`,
    );
  }

  const highJFwhmEv = doublet.highJComponent.fwhmEv;
  const lowJFwhmEv = doublet.lowJComponent.fwhmEv;
  const appliedFwhmBoundsEv: readonly [number, number] = [minFwhmEv, maxFwhmEv];

  let fwhmCompliant = true;

  for (const [compLabel, compFwhm] of [
    [`${parsed.orbital}${branchingSpec.jHigh}`, highJFwhmEv],
    [`${parsed.orbital}${branchingSpec.jLow}`, lowJFwhmEv],
  ] as const) {
    if (compFwhm < minFwhmEv - 1e-9) {
      fwhmCompliant = false;
      violations.push({
        code: 'fwhm_below_instrument_limit',
        severity: 'error',
        message: `${parsed.canonicalCoreLevel} (${compLabel}) FWHM (${compFwhm.toFixed(2)} eV) is below physical instrumental/lifetime limit (${minFwhmEv.toFixed(2)} eV), indicating noise overfitting.`,
        measuredValue: compFwhm,
        expectedRange: appliedFwhmBoundsEv,
      });
    } else if (compFwhm > maxFwhmEv + 1e-9) {
      fwhmCompliant = false;
      violations.push({
        code: 'fwhm_above_single_state_limit',
        severity: 'error',
        message: `${parsed.canonicalCoreLevel} (${compLabel}) FWHM (${compFwhm.toFixed(2)} eV) exceeds single-component physical ceiling (${maxFwhmEv.toFixed(2)} eV), indicating unresolved chemical states or background misplacement.`,
        measuredValue: compFwhm,
        expectedRange: appliedFwhmBoundsEv,
      });
    }
  }

  const costerKronigAllowed = referenceEntry?.costerKronigBroadeningAllowed ?? false;
  const minFwhmRatio = options.minFwhmLowToHighRatio ?? 0.85;
  const maxFwhmRatio = costerKronigAllowed
    ? (options.maxFwhmLowToHighRatioCk ?? 2.20)
    : (options.maxFwhmLowToHighRatioNonCk ?? 1.25);
  const appliedFwhmRatioBounds: readonly [number, number] = [minFwhmRatio, maxFwhmRatio];
  const fwhmLowToHighRatio = roundTo(lowJFwhmEv / highJFwhmEv, 6);

  if (fwhmLowToHighRatio < minFwhmRatio - 1e-9 || fwhmLowToHighRatio > maxFwhmRatio + 1e-9) {
    fwhmCompliant = false;
    violations.push({
      code: 'fwhm_doublet_asymmetry_violation',
      severity: 'error',
      message: `${parsed.canonicalCoreLevel} intra-doublet width ratio FWHM(${branchingSpec.jLow})/FWHM(${branchingSpec.jHigh}) = ${fwhmLowToHighRatio.toFixed(2)} lies outside physical bounds [${minFwhmRatio.toFixed(2)}, ${maxFwhmRatio.toFixed(2)}]${costerKronigAllowed ? ' (Coster-Kronig enabled)' : ''}.`,
      measuredValue: fwhmLowToHighRatio,
      expectedRange: appliedFwhmRatioBounds,
    });
  }

  // 5. Advisory chemical binding-energy window check (warning only)
  if (referenceEntry) {
    const [minBe, maxBe] = referenceEntry.typicalPrimaryBeRangeEv;
    if (calibratedHighJBeEv < minBe || calibratedHighJBeEv > maxBe) {
      violations.push({
        code: 'binding_energy_outside_element_window',
        severity: 'warning',
        message: `${parsed.canonicalCoreLevel} calibrated primary peak (${calibratedHighJBeEv.toFixed(2)} eV) falls outside typical chemical-state window [${minBe.toFixed(1)}, ${maxBe.toFixed(1)}] eV.`,
        measuredValue: calibratedHighJBeEv,
        expectedRange: referenceEntry.typicalPrimaryBeRangeEv,
      });
    }
  }

  const clampedHighJFwhm = Math.min(Math.max(highJFwhmEv, minFwhmEv), maxFwhmEv);
  const recommendedConstrainedLowJ = {
    bindingEnergyEv: roundTo(
      nominalSplittingEv !== undefined
        ? calibratedHighJBeEv + nominalSplittingEv
        : Math.max(calibratedLowJBeEv, calibratedHighJBeEv + 0.5),
      6,
    ),
    area: roundTo(doublet.highJComponent.area * branchingSpec.theoreticalAreaRatioLowToHigh, 6),
    fwhmEv: roundTo(clampedHighJFwhm, 6),
  };

  const passed = !violations.some((v) => v.severity === 'error');

  return {
    id: doublet.id ?? parsed.canonicalCoreLevel,
    coreLevel: parsed.canonicalCoreLevel,
    calibratedHighJBeEv,
    calibratedLowJBeEv,
    branchingSpec,
    measuredAreaRatioHighToLow,
    theoreticalAreaRatioHighToLow: roundTo(theoreticalRatio, 6),
    areaRatioRelativeError,
    areaRatioCompliant,
    measuredSplittingEv,
    ...(referenceEntry !== undefined ? { referenceEntry } : {}),
    ...(expectedSplittingRangeEv !== undefined ? { expectedSplittingRangeEv } : {}),
    ...(nominalSplittingEv !== undefined ? { nominalSplittingEv } : {}),
    ...(splittingDeviationEv !== undefined ? { splittingDeviationEv } : {}),
    splittingCompliant,
    highJFwhmEv,
    lowJFwhmEv,
    fwhmLowToHighRatio,
    appliedFwhmBoundsEv,
    appliedFwhmRatioBounds,
    fwhmCompliant,
    passed,
    recommendedConstrainedLowJ,
    violations,
  };
}

/**
 * Full-spectrum XPS calibration & spin-orbit constraint audit workflow:
 * 1. Calibrates binding energy scale to adventitious C 1s = 284.80 eV (if measuredC1sEv is provided).
 * 2. Shifts all singlets and fitted 2p/3d/4f doublets onto the calibrated scale.
 * 3. Audits every doublet against 2J+1 branching ratios, known spin-orbit splittings, and FWHM bounds.
 */
export function auditXpsSpectrumFit(input: XpsSpectrumAuditInput): XpsSpectrumAuditReport {
  const targetReferenceEv = input.targetReferenceEv ?? DEFAULT_ADVENTITIOUS_C1S_EV;
  const chargeCalibration = calibrateXpsChargeReference({
    measuredC1sEv: input.measuredC1sEv ?? targetReferenceEv,
    targetReferenceEv,
    measuredC1sFwhmEv: input.measuredC1sFwhmEv,
    peaks: input.singlets,
    anodeSource: input.options?.anodeSource,
  });

  const doubletAudits = input.doublets.map((doublet) =>
    auditSpinOrbitDoublet(doublet, input.options, chargeCalibration.calibrationShiftEv),
  );

  const passedDoublets = doubletAudits.filter((audit) => audit.passed).length;
  const failedDoublets = doubletAudits.length - passedDoublets;

  const summaryWarnings: string[] = [...chargeCalibration.warnings];
  for (const audit of doubletAudits) {
    for (const violation of audit.violations) {
      if (violation.severity === 'warning') {
        summaryWarnings.push(violation.message);
      }
    }
  }

  return {
    chargeCalibration,
    calibratedSinglets: chargeCalibration.calibratedPeaks,
    doubletAudits,
    totalDoublets: doubletAudits.length,
    passedDoublets,
    failedDoublets,
    allCompliant: failedDoublets === 0,
    summaryWarnings,
  };
}
