/**
 * FT-IR / Raman Functional-Group Peak Assigner & Hooke's-Law Isotopic Shift Predictor
 *
 * Pure deterministic analytical vibrational spectroscopy engine covering:
 * 1. Curated 55+ band organic & heterogeneous-catalysis vibrational library across
 *    4000..400 cm^-1 (O-H, N-H, C-H, C#N, C#C, C=O subclasses, C=C, furan ring modes,
 *    N-O, S=O, C-O, Si-O-Si, adsorbed CO, pyridine Bronsted/Lewis acid sites,
 *    peroxo/superoxo O-O, and M-O / M=O metal-oxide vibrations).
 * 2. Multi-peak contextual peak assignment combining Gaussian window proximity,
 *    IR/Raman selection-rule activity, band line-shape, and companion-band
 *    co-occurrence disambiguation (e.g. aldehyde Fermi doublet vs ketone vs
 *    carboxylic acid vs ester vs amide vs anhydride, and furan ring diagnostics).
 * 3. Exact IUPAC/NIST nuclidic reduced-mass Hooke's-law harmonic & Morse-anharmonic
 *    isotopic shift prediction (16O -> 18O, 12C -> 13C, H -> D, 14N -> 15N, etc.),
 *    bond force-constant extraction (N/m and mdyn/A), and experimental isotopic
 *    shift consistency auditing.
 */

/** Speed of light in vacuum in cm/s (exact SI definition: 299,792,458 m/s). */
export const SPEED_OF_LIGHT_CM_PER_S = 2.99792458e10;

/** Unified atomic mass unit (1 Da = 1 u) in kg (CODATA). */
export const ATOMIC_MASS_UNIT_KG = 1.6605390666e-27;

/** Standard diagnostic mid-IR / Raman wavenumber bounds (cm^-1). */
export const MID_IR_MIN_WAVENUMBER_CM1 = 400;
export const MID_IR_MAX_WAVENUMBER_CM1 = 4000;

export type NuclideSymbol =
  | '1H'
  | '2H'
  | '3H'
  | '12C'
  | '13C'
  | '14N'
  | '15N'
  | '16O'
  | '17O'
  | '18O'
  | '19F'
  | '28Si'
  | '30Si'
  | '31P'
  | '32S'
  | '34S'
  | '35Cl'
  | '37Cl'
  | '48Ti'
  | '51V'
  | '56Fe'
  | '58Ni'
  | '63Cu'
  | '79Br'
  | '81Br'
  | '90Zr'
  | '98Mo'
  | '106Pd'
  | '127I'
  | '140Ce'
  | '195Pt';

export type ElementIsotopeAlias =
  | 'H'
  | 'D'
  | 'T'
  | 'C'
  | 'N'
  | 'O'
  | 'F'
  | 'Si'
  | 'P'
  | 'S'
  | 'Cl'
  | 'Ti'
  | 'V'
  | 'Fe'
  | 'Ni'
  | 'Cu'
  | 'Br'
  | 'Zr'
  | 'Mo'
  | 'Pd'
  | 'I'
  | 'Ce'
  | 'Pt';

/** An atom mass specification: explicit nuclide, common element alias, or exact mass in u. */
export type AtomMassSpec = NuclideSymbol | ElementIsotopeAlias | number;

/**
 * Exact NIST / AME2020 nuclidic atomic masses in unified atomic mass units (u / Da).
 */
export const NUCLIDE_MASSES_U: Readonly<Record<NuclideSymbol, number>> = {
  '1H': 1.00782503223,
  '2H': 2.01410177812,
  '3H': 3.0160492779,
  '12C': 12.0,
  '13C': 13.00335483507,
  '14N': 14.00307400443,
  '15N': 15.00010889888,
  '16O': 15.99491461957,
  '17O': 16.9991317565,
  '18O': 17.99915961286,
  '19F': 18.99840316273,
  '28Si': 27.97692653465,
  '30Si': 29.973770136,
  '31P': 30.97376199842,
  '32S': 31.9720711744,
  '34S': 33.967867004,
  '35Cl': 34.968852682,
  '37Cl': 36.965902602,
  '48Ti': 47.94794198,
  '51V': 50.9415,
  '56Fe': 55.93493633,
  '58Ni': 57.93534241,
  '63Cu': 62.92959772,
  '79Br': 78.9183376,
  '81Br': 80.9162897,
  '90Zr': 89.9046977,
  '98Mo': 97.9054073,
  '106Pd': 105.9034804,
  '127I': 126.9044719,
  '140Ce': 139.9054431,
  '195Pt': 194.9647917,
};

const ELEMENT_ALIAS_TO_NUCLIDE: Readonly<Record<ElementIsotopeAlias, NuclideSymbol>> = {
  H: '1H',
  D: '2H',
  T: '3H',
  C: '12C',
  N: '14N',
  O: '16O',
  F: '19F',
  Si: '28Si',
  P: '31P',
  S: '32S',
  Cl: '35Cl',
  Ti: '48Ti',
  V: '51V',
  Fe: '56Fe',
  Ni: '58Ni',
  Cu: '63Cu',
  Br: '79Br',
  Zr: '90Zr',
  Mo: '98Mo',
  Pd: '106Pd',
  I: '127I',
  Ce: '140Ce',
  Pt: '195Pt',
};

export type IsotopicSubstitutionPreset =
  | '16O->18O'
  | '12C->13C'
  | 'H->D'
  | '14N->15N'
  | '12C16O->13C18O'
  | '32S->34S'
  | '35Cl->37Cl';

export type VibrationalFamily =
  | 'O-H'
  | 'N-H'
  | 'C-H'
  | 'C#N'
  | 'C#C'
  | 'cumulene-CO'
  | 'C=O'
  | 'C=C'
  | 'furan-ring'
  | 'aromatic-ring'
  | 'N-O'
  | 'S=O'
  | 'C-O'
  | 'Si-O'
  | 'O-O'
  | 'C-X'
  | 'catalytic-probe'
  | 'M-O';

export type VibrationModeType =
  | 'stretching'
  | 'symmetric-stretching'
  | 'asymmetric-stretching'
  | 'in-plane-bending'
  | 'out-of-plane-bending'
  | 'scissoring'
  | 'umbrella-deformation'
  | 'ring-breathing'
  | 'skeletal-stretching'
  | 'fermi-resonance'
  | 'lattice-vibration';

export type SpectralActivityLevel = 'strong' | 'medium' | 'weak' | 'variable' | 'inactive';

export type BandShape = 'sharp' | 'broad' | 'medium' | 'doublet';

export type SpectroscopyTechnique = 'ftir' | 'raman' | 'both';

export interface CompanionWindowSpec {
  readonly minCm1: number;
  readonly maxCm1: number;
  readonly description: string;
  /** Whether an uncorroborated assignment should receive a mild penalty in multi-peak spectra. */
  readonly expectedInCompleteSpectrum?: boolean;
  /** Optional sub-window excluded unless the companion peak is explicitly marked 'broad'. */
  readonly excludeUnlessBroadCm1?: readonly [number, number];
}

export interface VibrationalBandEntry {
  readonly id: string;
  readonly family: VibrationalFamily;
  readonly functionalGroup: string;
  readonly bondLabel: string;
  readonly vibrationMode: VibrationModeType;
  readonly minCm1: number;
  readonly maxCm1: number;
  readonly typicalCm1: number;
  readonly irActivity: SpectralActivityLevel;
  readonly ramanActivity: SpectralActivityLevel;
  readonly typicalShape: BandShape;
  readonly oscillatorPair: readonly [NuclideSymbol, NuclideSymbol];
  readonly companionWindows?: readonly CompanionWindowSpec[];
  readonly notes: string;
}

/**
 * Curated 56-band FT-IR & Raman reference library spanning 4000..400 cm^-1 across
 * organic functional groups and heterogeneous catalytic surface/lattice species.
 */
export const VIBRATIONAL_BAND_LIBRARY: readonly VibrationalBandEntry[] = [
  // --- O-H vibrations ---
  {
    id: 'oh-free-surface',
    family: 'O-H',
    functionalGroup: 'Isolated / Free O-H (non-H-bonded alcohol or surface M-OH / Si-OH)',
    bondLabel: 'O-H',
    vibrationMode: 'stretching',
    minCm1: 3580,
    maxCm1: 3750,
    typicalCm1: 3650,
    irActivity: 'medium',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['16O', '1H'],
    notes: 'Sharp non-hydrogen-bonded hydroxyl or isolated terminal surface silanol/metal hydroxyl.',
  },
  {
    id: 'oh-alcohol-hbonded',
    family: 'O-H',
    functionalGroup: 'Hydrogen-Bonded Alcohol / Phenol O-H',
    bondLabel: 'O-H',
    vibrationMode: 'stretching',
    minCm1: 3200,
    maxCm1: 3550,
    typicalCm1: 3350,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'broad',
    oscillatorPair: ['16O', '1H'],
    companionWindows: [
      { minCm1: 1020, maxCm1: 1260, description: 'Alcohol/phenol C-O stretch' },
      { minCm1: 1310, maxCm1: 1420, description: 'In-plane O-H bend' },
    ],
    notes: 'Intermolecularly H-bonded O-H stretch; broadens and red-shifts with stronger H-bonding.',
  },
  {
    id: 'oh-carboxylic-acid',
    family: 'O-H',
    functionalGroup: 'Carboxylic Acid Dimer O-H',
    bondLabel: 'O-H',
    vibrationMode: 'stretching',
    minCm1: 2500,
    maxCm1: 3300,
    typicalCm1: 2950,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'broad',
    oscillatorPair: ['16O', '1H'],
    companionWindows: [
      {
        minCm1: 1680,
        maxCm1: 1730,
        description: 'Carboxylic acid C=O stretch',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1210, maxCm1: 1320, description: 'Carboxylic acid C-O stretch' },
    ],
    notes: 'Characteristic ultra-broad H-bonded carboxylic acid dimer envelope overlapping C-H stretches.',
  },
  {
    id: 'oh-inplane-bend',
    family: 'O-H',
    functionalGroup: 'Alcohol / Phenol O-H In-Plane Bend',
    bondLabel: 'O-H',
    vibrationMode: 'in-plane-bending',
    minCm1: 1310,
    maxCm1: 1420,
    typicalCm1: 1365,
    irActivity: 'medium',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['16O', '1H'],
    companionWindows: [{ minCm1: 3200, maxCm1: 3650, description: 'O-H stretch' }],
    notes: 'Coupled C-O-H in-plane bending mode sensitive to H/D exchange in D2O.',
  },

  // --- N-H vibrations ---
  {
    id: 'nh2-primary-asym',
    family: 'N-H',
    functionalGroup: 'Primary Amine / Primary Amide N-H2 (Asymmetric)',
    bondLabel: 'N-H',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 3380,
    maxCm1: 3520,
    typicalCm1: 3440,
    irActivity: 'medium',
    ramanActivity: 'medium',
    typicalShape: 'doublet',
    oscillatorPair: ['14N', '1H'],
    companionWindows: [
      {
        minCm1: 3270,
        maxCm1: 3395,
        description: 'Symmetric N-H2 stretch partner',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1580, maxCm1: 1650, description: 'NH2 scissoring bend' },
    ],
    notes: 'High-wavenumber branch of the primary -NH2 symmetric/asymmetric stretch doublet.',
  },
  {
    id: 'nh2-primary-sym',
    family: 'N-H',
    functionalGroup: 'Primary Amine / Primary Amide N-H2 (Symmetric)',
    bondLabel: 'N-H',
    vibrationMode: 'symmetric-stretching',
    minCm1: 3270,
    maxCm1: 3395,
    typicalCm1: 3340,
    irActivity: 'medium',
    ramanActivity: 'medium',
    typicalShape: 'doublet',
    oscillatorPair: ['14N', '1H'],
    companionWindows: [
      {
        minCm1: 3380,
        maxCm1: 3520,
        description: 'Asymmetric N-H2 stretch partner',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1580, maxCm1: 1650, description: 'NH2 scissoring bend' },
    ],
    notes: 'Low-wavenumber branch of the primary -NH2 stretch doublet (~70-100 cm^-1 below asym).',
  },
  {
    id: 'nh-secondary-stretch',
    family: 'N-H',
    functionalGroup: 'Secondary Amine / Secondary Amide N-H',
    bondLabel: 'N-H',
    vibrationMode: 'stretching',
    minCm1: 3250,
    maxCm1: 3370,
    typicalCm1: 3310,
    irActivity: 'medium',
    ramanActivity: 'medium',
    typicalShape: 'medium',
    oscillatorPair: ['14N', '1H'],
    companionWindows: [{ minCm1: 1510, maxCm1: 1570, description: 'Amide II / N-H bend' }],
    notes: 'Single N-H stretching band (no symmetric/asymmetric doublet).',
  },
  {
    id: 'nh-ammonium-salt',
    family: 'N-H',
    functionalGroup: 'Ammonium / Protonated Amine N-H+',
    bondLabel: 'N-H',
    vibrationMode: 'stretching',
    minCm1: 2700,
    maxCm1: 3150,
    typicalCm1: 3000,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'broad',
    oscillatorPair: ['14N', '1H'],
    notes: 'Broad multiple-band ammonium N-H+ stretching envelope.',
  },
  {
    id: 'nh2-scissoring',
    family: 'N-H',
    functionalGroup: 'Primary Amine N-H2 Scissoring',
    bondLabel: 'N-H',
    vibrationMode: 'scissoring',
    minCm1: 1580,
    maxCm1: 1650,
    typicalCm1: 1615,
    irActivity: 'medium',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['14N', '1H'],
    companionWindows: [{ minCm1: 3270, maxCm1: 3520, description: 'N-H2 stretching doublet' }],
    notes: 'In-plane NH2 scissoring deformation.',
  },

  // --- C-H vibrations ---
  {
    id: 'ch-alkyne-terminal',
    family: 'C-H',
    functionalGroup: 'Terminal Alkyne sp #C-H',
    bondLabel: 'C-H',
    vibrationMode: 'stretching',
    minCm1: 3260,
    maxCm1: 3335,
    typicalCm1: 3300,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [{ minCm1: 2100, maxCm1: 2150, description: 'Terminal C#C stretch' }],
    notes: 'Sharp sp-hybridized #C-H stretch; distinguishable from broad O-H/N-H by narrow FWHM.',
  },
  {
    id: 'ch-furan-heteroaryl',
    family: 'furan-ring',
    functionalGroup: 'Furan / Heteroaryl Ring =C-H',
    bondLabel: 'C-H',
    vibrationMode: 'stretching',
    minCm1: 3105,
    maxCm1: 3165,
    typicalCm1: 3135,
    irActivity: 'medium',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      {
        minCm1: 1495,
        maxCm1: 1595,
        description: 'Furan ring C=C stretch',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1000, maxCm1: 1035, description: 'Furan ring breathing' },
      { minCm1: 745, maxCm1: 810, description: 'Furan =C-H out-of-plane wag' },
    ],
    notes: 'Characteristic high-frequency =C-H stretch of 5-membered furan rings (furfural, HMF, FDCA).',
  },
  {
    id: 'ch-alkene-aromatic',
    family: 'C-H',
    functionalGroup: 'Alkene / Aromatic sp2 =C-H',
    bondLabel: 'C-H',
    vibrationMode: 'stretching',
    minCm1: 3000,
    maxCm1: 3105,
    typicalCm1: 3055,
    irActivity: 'medium',
    ramanActivity: 'strong',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [{ minCm1: 1450, maxCm1: 1680, description: 'C=C / aromatic ring stretch' }],
    notes: 'Unsaturated sp2 =C-H stretching immediately above the 3000 cm^-1 dividing line.',
  },
  {
    id: 'ch-alkane-asym',
    family: 'C-H',
    functionalGroup: 'Aliphatic sp3 C-H (-CH3 / -CH2- Asymmetric)',
    bondLabel: 'C-H',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 2910,
    maxCm1: 2990,
    typicalCm1: 2955,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      { minCm1: 2840, maxCm1: 2905, description: 'sp3 C-H symmetric stretch' },
      { minCm1: 1440, maxCm1: 1475, description: 'CH2 scissoring / CH3 asym bend' },
    ],
    notes: 'Saturated alkyl sp3 C-H asymmetric stretch below 3000 cm^-1.',
  },
  {
    id: 'ch-alkane-sym',
    family: 'C-H',
    functionalGroup: 'Aliphatic sp3 C-H (-CH3 / -CH2- Symmetric)',
    bondLabel: 'C-H',
    vibrationMode: 'symmetric-stretching',
    minCm1: 2840,
    maxCm1: 2905,
    typicalCm1: 2870,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      { minCm1: 2910, maxCm1: 2990, description: 'sp3 C-H asymmetric stretch' },
      { minCm1: 1365, maxCm1: 1475, description: 'Alkyl C-H bending modes' },
    ],
    notes: 'Saturated alkyl sp3 C-H symmetric stretch.',
  },
  {
    id: 'ch-aldehyde-fermi-high',
    family: 'C-H',
    functionalGroup: 'Aldehyde (O=)C-H Fermi Doublet (High Branch)',
    bondLabel: 'C-H',
    vibrationMode: 'fermi-resonance',
    minCm1: 2795,
    maxCm1: 2845,
    typicalCm1: 2820,
    irActivity: 'medium',
    ramanActivity: 'medium',
    typicalShape: 'doublet',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      {
        minCm1: 2690,
        maxCm1: 2745,
        description: 'Aldehyde Fermi doublet low branch (~2720 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      {
        minCm1: 1685,
        maxCm1: 1740,
        description: 'Aldehyde C=O stretch',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Fermi resonance between formyl C-H stretch and first overtone of in-plane C-H bend.',
  },
  {
    id: 'ch-aldehyde-fermi-low',
    family: 'C-H',
    functionalGroup: 'Aldehyde (O=)C-H Fermi Doublet (Low Branch)',
    bondLabel: 'C-H',
    vibrationMode: 'fermi-resonance',
    minCm1: 2690,
    maxCm1: 2745,
    typicalCm1: 2720,
    irActivity: 'medium',
    ramanActivity: 'medium',
    typicalShape: 'doublet',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      {
        minCm1: 2795,
        maxCm1: 2845,
        description: 'Aldehyde Fermi doublet high branch (~2820 cm^-1)',
      },
      {
        minCm1: 1685,
        maxCm1: 1740,
        description: 'Aldehyde C=O stretch',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Highly diagnostic low-frequency aldehyde formyl C-H Fermi resonance peak.',
  },
  {
    id: 'ch2-scissoring',
    family: 'C-H',
    functionalGroup: 'Alkyl -CH2- Scissoring / -CH3 Asymmetric Bend',
    bondLabel: 'C-H',
    vibrationMode: 'scissoring',
    minCm1: 1440,
    maxCm1: 1475,
    typicalCm1: 1460,
    irActivity: 'medium',
    ramanActivity: 'medium',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [{ minCm1: 2840, maxCm1: 2990, description: 'Aliphatic sp3 C-H stretch' }],
    notes: 'Methylene scissoring and asymmetric methyl deformation.',
  },
  {
    id: 'ch3-umbrella',
    family: 'C-H',
    functionalGroup: 'Methyl -CH3 Symmetric Umbrella Bend',
    bondLabel: 'C-H',
    vibrationMode: 'umbrella-deformation',
    minCm1: 1365,
    maxCm1: 1388,
    typicalCm1: 1375,
    irActivity: 'medium',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [{ minCm1: 2840, maxCm1: 2990, description: 'Aliphatic sp3 C-H stretch' }],
    notes: 'Symmetric methyl umbrella bend; splits into a doublet for isopropyl/gem-dimethyl groups.',
  },
  {
    id: 'ch-aromatic-oop',
    family: 'aromatic-ring',
    functionalGroup: 'Aromatic =C-H Out-of-Plane Bend (Substitution Pattern)',
    bondLabel: 'C-H',
    vibrationMode: 'out-of-plane-bending',
    minCm1: 675,
    maxCm1: 900,
    typicalCm1: 755,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      { minCm1: 1450, maxCm1: 1615, description: 'Aromatic ring C=C stretch' },
      { minCm1: 3000, maxCm1: 3105, description: 'Aromatic =C-H stretch' },
    ],
    notes: 'Strong out-of-plane =C-H wag diagnostic of mono/ortho/meta/para benzene substitution.',
  },

  // --- Triple bonds, cumulenes & adsorbed CO ---
  {
    id: 'co2-asym-stretch',
    family: 'cumulene-CO',
    functionalGroup: 'Carbon Dioxide O=C=O (Gas / Physisorbed)',
    bondLabel: 'C=O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 2330,
    maxCm1: 2368,
    typicalCm1: 2349,
    irActivity: 'strong',
    ramanActivity: 'inactive',
    typicalShape: 'doublet',
    oscillatorPair: ['12C', '16O'],
    notes: 'Centrosymmetric CO2 antisymmetric stretch (IR-active, Raman-inactive by mutual exclusion).',
  },
  {
    id: 'nco-isocyanate-asym',
    family: 'cumulene-CO',
    functionalGroup: 'Isocyanate -N=C=O',
    bondLabel: 'C=O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 2250,
    maxCm1: 2285,
    typicalCm1: 2270,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '16O'],
    notes: 'Very intense antisymmetric cumulene stretch of organic or surface-bound -NCO species.',
  },
  {
    id: 'cn-nitrile-stretch',
    family: 'C#N',
    functionalGroup: 'Nitrile -C#N',
    bondLabel: 'C#N',
    vibrationMode: 'stretching',
    minCm1: 2210,
    maxCm1: 2265,
    typicalCm1: 2240,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '14N'],
    notes: 'Sharp nitrile triple-bond stretch; conjugation lowers wavenumber to ~2215-2230 cm^-1.',
  },
  {
    id: 'cc-alkyne-stretch',
    family: 'C#C',
    functionalGroup: 'Alkyne -C#C-',
    bondLabel: 'C#C',
    vibrationMode: 'stretching',
    minCm1: 2100,
    maxCm1: 2260,
    typicalCm1: 2140,
    irActivity: 'weak',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '12C'],
    notes: 'Weak or absent in IR for symmetric internal alkynes, but very strong in Raman.',
  },
  {
    id: 'co-adsorbed-linear',
    family: 'cumulene-CO',
    functionalGroup: 'Catalytic Linearly Adsorbed CO (Atop M-C#O)',
    bondLabel: 'C#O',
    vibrationMode: 'stretching',
    minCm1: 2000,
    maxCm1: 2130,
    typicalCm1: 2070,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '16O'],
    notes: 'Atop CO chemisorbed on transition-metal nanoparticles/single atoms (Pt, Pd, Rh, Ru, Cu).',
  },
  {
    id: 'co-adsorbed-bridged',
    family: 'cumulene-CO',
    functionalGroup: 'Catalytic Bridged / Hollow Adsorbed CO (M2-CO / M3-CO)',
    bondLabel: 'C=O',
    vibrationMode: 'stretching',
    minCm1: 1840,
    maxCm1: 1995,
    typicalCm1: 1915,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'broad',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [{ minCm1: 2000, maxCm1: 2130, description: 'Linear atop M-CO stretch' }],
    notes: 'Multi-coordinated bridge/hollow CO red-shifted by metal d -> 2pi* back-donation.',
  },

  // --- C=O Carbonyl subclasses ---
  {
    id: 'co-anhydride-asym',
    family: 'C=O',
    functionalGroup: 'Carboxylic Anhydride C=O (High-Frequency Mode)',
    bondLabel: 'C=O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 1795,
    maxCm1: 1835,
    typicalCm1: 1815,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'doublet',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 1740,
        maxCm1: 1775,
        description: 'Anhydride low-frequency C=O partner (~1755 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1030, maxCm1: 1070, description: 'Anhydride C-O-C stretch' },
    ],
    notes: 'Coupled anhydride carbonyl doublet separated by ~60 cm^-1.',
  },
  {
    id: 'co-anhydride-sym',
    family: 'C=O',
    functionalGroup: 'Carboxylic Anhydride C=O (Low-Frequency Mode)',
    bondLabel: 'C=O',
    vibrationMode: 'symmetric-stretching',
    minCm1: 1745,
    maxCm1: 1778,
    typicalCm1: 1755,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'doublet',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 1795,
        maxCm1: 1835,
        description: 'Anhydride high-frequency C=O partner (~1815 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1030, maxCm1: 1070, description: 'Anhydride C-O-C stretch' },
    ],
    notes: 'Low-frequency branch of coupled carboxylic anhydride C=O doublet.',
  },
  {
    id: 'co-ester',
    family: 'C=O',
    functionalGroup: 'Ester C=O',
    bondLabel: 'C=O',
    vibrationMode: 'stretching',
    minCm1: 1715,
    maxCm1: 1755,
    typicalCm1: 1738,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 1160,
        maxCm1: 1300,
        description: 'Ester acyl C-O stretch',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1020, maxCm1: 1150, description: 'Ester alkoxy O-C stretch' },
    ],
    notes: 'Saturated ester C=O (~1735-1750 cm^-1); aryl/alpha,beta-unsaturated esters shift to ~1715-1730 cm^-1.',
  },
  {
    id: 'co-aldehyde',
    family: 'C=O',
    functionalGroup: 'Aldehyde C=O',
    bondLabel: 'C=O',
    vibrationMode: 'stretching',
    minCm1: 1685,
    maxCm1: 1740,
    typicalCm1: 1725,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 2795,
        maxCm1: 2845,
        description: 'Aldehyde C-H Fermi doublet (~2820 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      {
        minCm1: 2690,
        maxCm1: 2745,
        description: 'Aldehyde C-H Fermi doublet (~2720 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Saturated aldehyde ~1720-1740 cm^-1; aromatic/furfural conjugated aldehyde ~1675-1705 cm^-1.',
  },
  {
    id: 'co-ketone',
    family: 'C=O',
    functionalGroup: 'Ketone C=O',
    bondLabel: 'C=O',
    vibrationMode: 'stretching',
    minCm1: 1665,
    maxCm1: 1725,
    typicalCm1: 1715,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '16O'],
    notes: 'Aliphatic acyclic ketone ~1715 cm^-1; conjugated aryl/enone ketones ~1665-1695 cm^-1.',
  },
  {
    id: 'co-carboxylic-acid',
    family: 'C=O',
    functionalGroup: 'Carboxylic Acid C=O',
    bondLabel: 'C=O',
    vibrationMode: 'stretching',
    minCm1: 1680,
    maxCm1: 1730,
    typicalCm1: 1710,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 2500,
        maxCm1: 3300,
        description: 'Broad carboxylic acid O-H stretch',
        expectedInCompleteSpectrum: true,
        excludeUnlessBroadCm1: [2790, 3015],
      },
      {
        minCm1: 1210,
        maxCm1: 1320,
        description: 'Carboxylic acid C-O stretch',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'H-bonded carboxylic acid dimer C=O (~1705-1720 cm^-1; conjugated ~1680-1700 cm^-1).',
  },
  {
    id: 'co-amide-i',
    family: 'C=O',
    functionalGroup: 'Amide I C=O',
    bondLabel: 'C=O',
    vibrationMode: 'stretching',
    minCm1: 1630,
    maxCm1: 1690,
    typicalCm1: 1660,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 1510,
        maxCm1: 1570,
        description: 'Amide II N-H bend / C-N stretch',
      },
      {
        minCm1: 3250,
        maxCm1: 3520,
        description: 'Amide N-H stretch',
      },
    ],
    notes: 'Resonance-stabilized amide C=O stretch (80% C=O stretch + minor C-N stretch).',
  },
  {
    id: 'nh-amide-ii',
    family: 'N-H',
    functionalGroup: 'Amide II (Coupled N-H Bend + C-N Stretch)',
    bondLabel: 'N-H',
    vibrationMode: 'in-plane-bending',
    minCm1: 1510,
    maxCm1: 1570,
    typicalCm1: 1540,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['14N', '1H'],
    companionWindows: [
      {
        minCm1: 1630,
        maxCm1: 1690,
        description: 'Amide I C=O stretch',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 3250, maxCm1: 3520, description: 'Amide N-H stretch' },
    ],
    notes: 'Secondary/primary amide N-H in-plane bend coupled with C-N stretch.',
  },

  // --- C=C, Aromatic & Furan Ring vibrations ---
  {
    id: 'cc-alkene-stretch',
    family: 'C=C',
    functionalGroup: 'Alkene C=C',
    bondLabel: 'C=C',
    vibrationMode: 'stretching',
    minCm1: 1615,
    maxCm1: 1680,
    typicalCm1: 1645,
    irActivity: 'variable',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '12C'],
    companionWindows: [{ minCm1: 3000, maxCm1: 3105, description: 'Alkene =C-H stretch' }],
    notes: 'Strong in Raman even for trans/tetrasubstituted alkenes that show weak IR absorption.',
  },
  {
    id: 'cc-aromatic-skeletal',
    family: 'aromatic-ring',
    functionalGroup: 'Benzenoid Aromatic Ring C=C',
    bondLabel: 'C=C',
    vibrationMode: 'skeletal-stretching',
    minCm1: 1450,
    maxCm1: 1612,
    typicalCm1: 1600,
    irActivity: 'medium',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '12C'],
    companionWindows: [
      { minCm1: 3000, maxCm1: 3105, description: 'Aromatic =C-H stretch' },
      { minCm1: 675, maxCm1: 900, description: 'Aromatic =C-H out-of-plane bend' },
    ],
    notes: 'Aromatic quadrant/semicircle C=C ring stretches typically near 1600, 1580, and 1495 cm^-1.',
  },
  {
    id: 'furan-ring-cc-asym',
    family: 'furan-ring',
    functionalGroup: 'Furan Ring C=C Asymmetric Skeletal Stretch',
    bondLabel: 'C=C',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 1560,
    maxCm1: 1595,
    typicalCm1: 1578,
    irActivity: 'medium',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '12C'],
    companionWindows: [
      {
        minCm1: 1495,
        maxCm1: 1532,
        description: 'Furan ring symmetric C=C stretch (~1515 cm^-1)',
      },
      {
        minCm1: 1000,
        maxCm1: 1035,
        description: 'Furan ring breathing (~1020 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 3105, maxCm1: 3165, description: 'Furan =C-H stretch (~3135 cm^-1)' },
    ],
    notes: 'Diagnostic heteroarene C=C ring mode in furan, furfural, HMF, and 2,5-FDCA.',
  },
  {
    id: 'furan-ring-cc-sym',
    family: 'furan-ring',
    functionalGroup: 'Furan Ring C=C Symmetric Skeletal Stretch',
    bondLabel: 'C=C',
    vibrationMode: 'symmetric-stretching',
    minCm1: 1495,
    maxCm1: 1532,
    typicalCm1: 1515,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '12C'],
    companionWindows: [
      { minCm1: 1560, maxCm1: 1595, description: 'Furan ring asymmetric C=C stretch' },
      {
        minCm1: 1000,
        maxCm1: 1035,
        description: 'Furan ring breathing (~1020 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 745, maxCm1: 810, description: 'Furan =C-H out-of-plane wag' },
    ],
    notes: 'Intense furan heteroaromatic skeletal C=C stretching vibration near 1510-1520 cm^-1.',
  },
  {
    id: 'furan-ring-breathing',
    family: 'furan-ring',
    functionalGroup: 'Furan Ring Breathing / C-O-C Ring Mode',
    bondLabel: 'C-O',
    vibrationMode: 'ring-breathing',
    minCm1: 1000,
    maxCm1: 1035,
    typicalCm1: 1020,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 1495,
        maxCm1: 1595,
        description: 'Furan ring C=C stretches (1515 / 1578 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 745, maxCm1: 810, description: 'Furan =C-H out-of-plane wag' },
      { minCm1: 3105, maxCm1: 3165, description: 'Furan =C-H stretch' },
    ],
    notes: 'Symmetric furan ring breathing mode involving endocyclic C-O-C bond coordinates.',
  },
  {
    id: 'furan-ch-oop-wag',
    family: 'furan-ring',
    functionalGroup: 'Furan Ring =C-H Out-of-Plane Wag / Ring Deformation',
    bondLabel: 'C-H',
    vibrationMode: 'out-of-plane-bending',
    minCm1: 745,
    maxCm1: 810,
    typicalCm1: 775,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '1H'],
    companionWindows: [
      {
        minCm1: 1495,
        maxCm1: 1595,
        description: 'Furan ring C=C stretches',
        expectedInCompleteSpectrum: true,
      },
      { minCm1: 1000, maxCm1: 1035, description: 'Furan ring breathing' },
    ],
    notes: 'Out-of-plane C-H deformation characteristic of 2-substituted and 2,5-disubstituted furans.',
  },

  // --- Catalytic acid-site & surface intermediate probes ---
  {
    id: 'pyridine-bronsted-pyh',
    family: 'catalytic-probe',
    functionalGroup: 'Pyridinium Ion PyH+ (Bronsted Acid Site 19b Mode)',
    bondLabel: 'C-N',
    vibrationMode: 'skeletal-stretching',
    minCm1: 1536,
    maxCm1: 1552,
    typicalCm1: 1545,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '14N'],
    companionWindows: [{ minCm1: 1485, maxCm1: 1496, description: 'Shared Py 19a band (~1490 cm^-1)' }],
    notes: 'Standard pyridine-FTIR diagnostic band for quantifying solid Bronsted acid sites.',
  },
  {
    id: 'pyridine-lewis-lpy',
    family: 'catalytic-probe',
    functionalGroup: 'Lewis-Coordinated Pyridine L-Py (Lewis Acid Site 19b Mode)',
    bondLabel: 'C-N',
    vibrationMode: 'skeletal-stretching',
    minCm1: 1442,
    maxCm1: 1460,
    typicalCm1: 1450,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['12C', '14N'],
    companionWindows: [
      { minCm1: 1485, maxCm1: 1496, description: 'Shared Py 19a band (~1490 cm^-1)' },
      { minCm1: 1602, maxCm1: 1626, description: 'Lewis Py 8a band (~1612 cm^-1)' },
    ],
    notes: 'Standard pyridine-FTIR diagnostic band for quantifying solid Lewis acid sites.',
  },
  {
    id: 'coo-carboxylate-asym',
    family: 'C=O',
    functionalGroup: 'Carboxylate / Surface Formate OCO- (Asymmetric)',
    bondLabel: 'C=O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 1550,
    maxCm1: 1610,
    typicalCm1: 1580,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [
      {
        minCm1: 1340,
        maxCm1: 1420,
        description: 'Carboxylate symmetric OCO- stretch',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Splitting Delta(nu_asym - nu_sym) distinguishes monodentate, bidentate, and bridging carboxylates.',
  },

  // --- N-O, S=O, C-O, Si-O & Peroxo/Superoxo fingerprint vibrations ---
  {
    id: 'no2-nitro-asym',
    family: 'N-O',
    functionalGroup: 'Nitro -NO2 (Asymmetric)',
    bondLabel: 'N=O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 1505,
    maxCm1: 1565,
    typicalCm1: 1530,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['14N', '16O'],
    companionWindows: [
      {
        minCm1: 1330,
        maxCm1: 1375,
        description: 'Nitro symmetric -NO2 stretch (~1350 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Asymmetric -NO2 stretch; conjugated nitroarenes appear at 1510-1535 cm^-1.',
  },
  {
    id: 'no2-nitro-sym',
    family: 'N-O',
    functionalGroup: 'Nitro -NO2 (Symmetric)',
    bondLabel: 'N=O',
    vibrationMode: 'symmetric-stretching',
    minCm1: 1330,
    maxCm1: 1375,
    typicalCm1: 1350,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['14N', '16O'],
    companionWindows: [
      {
        minCm1: 1505,
        maxCm1: 1565,
        description: 'Nitro asymmetric -NO2 stretch (~1530 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Symmetric -NO2 stretch; exceptionally intense in Raman spectra.',
  },
  {
    id: 'so2-sulfone-asym',
    family: 'S=O',
    functionalGroup: 'Sulfone / Sulfonate O=S=O (Asymmetric)',
    bondLabel: 'S=O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 1295,
    maxCm1: 1365,
    typicalCm1: 1330,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['32S', '16O'],
    companionWindows: [
      {
        minCm1: 1120,
        maxCm1: 1175,
        description: 'Sulfone symmetric O=S=O stretch (~1150 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Asymmetric stretch of sulfones, sulfonamides, or solid-acid -SO3H groups.',
  },
  {
    id: 'so2-sulfone-sym',
    family: 'S=O',
    functionalGroup: 'Sulfone / Sulfonate O=S=O (Symmetric)',
    bondLabel: 'S=O',
    vibrationMode: 'symmetric-stretching',
    minCm1: 1120,
    maxCm1: 1175,
    typicalCm1: 1150,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['32S', '16O'],
    companionWindows: [
      {
        minCm1: 1295,
        maxCm1: 1365,
        description: 'Sulfone asymmetric O=S=O stretch (~1330 cm^-1)',
        expectedInCompleteSpectrum: true,
      },
    ],
    notes: 'Symmetric O=S=O stretch pairing with the 1300-1365 cm^-1 antisymmetric band.',
  },
  {
    id: 'so-sulfoxide-stretch',
    family: 'S=O',
    functionalGroup: 'Sulfoxide S=O',
    bondLabel: 'S=O',
    vibrationMode: 'stretching',
    minCm1: 1025,
    maxCm1: 1075,
    typicalCm1: 1050,
    irActivity: 'strong',
    ramanActivity: 'medium',
    typicalShape: 'sharp',
    oscillatorPair: ['32S', '16O'],
    notes: 'Strong S=O stretch (e.g. DMSO ~1050 cm^-1); red-shifts upon H-bonding or O-coordination.',
  },
  {
    id: 'co-acyl-ester-acid',
    family: 'C-O',
    functionalGroup: 'Ester / Carboxylic Acid / Phenol Acyl C-O',
    bondLabel: 'C-O',
    vibrationMode: 'stretching',
    minCm1: 1160,
    maxCm1: 1310,
    typicalCm1: 1240,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '16O'],
    companionWindows: [{ minCm1: 1680, maxCm1: 1755, description: 'Ester or acid C=O stretch' }],
    notes: 'sp2-C-O single-bond stretch stiffened by resonance (acetates ~1240 cm^-1).',
  },
  {
    id: 'co-alcohol-ether',
    family: 'C-O',
    functionalGroup: 'Alcohol / Aliphatic Ether C-O',
    bondLabel: 'C-O',
    vibrationMode: 'stretching',
    minCm1: 1020,
    maxCm1: 1155,
    typicalCm1: 1085,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '16O'],
    notes: 'Primary alcohol ~1050 cm^-1, secondary ~1100 cm^-1, tertiary/ether ~1120-1150 cm^-1.',
  },
  {
    id: 'siosi-framework-asym',
    family: 'Si-O',
    functionalGroup: 'Silica / Zeolite Framework Si-O-Si (Asymmetric)',
    bondLabel: 'Si-O',
    vibrationMode: 'asymmetric-stretching',
    minCm1: 1010,
    maxCm1: 1130,
    typicalCm1: 1080,
    irActivity: 'strong',
    ramanActivity: 'weak',
    typicalShape: 'broad',
    oscillatorPair: ['28Si', '16O'],
    companionWindows: [
      { minCm1: 780, maxCm1: 820, description: 'Symmetric Si-O-Si stretch (~800 cm^-1)' },
      { minCm1: 440, maxCm1: 485, description: 'Si-O-Si rocking bend (~460 cm^-1)' },
    ],
    notes: 'Dominant tetrahedral TO4 framework antisymmetric stretch in SiO2 and zeolites.',
  },
  {
    id: 'oo-superoxo-stretch',
    family: 'O-O',
    functionalGroup: 'Catalytic Surface Superoxo O2.-',
    bondLabel: 'O-O',
    vibrationMode: 'stretching',
    minCm1: 1110,
    maxCm1: 1165,
    typicalCm1: 1138,
    irActivity: 'medium',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['16O', '16O'],
    notes: 'Activated O2.- radical species on oxide defects (shifts ~65 cm^-1 under 18O2).',
  },
  {
    id: 'oo-peroxo-stretch',
    family: 'O-O',
    functionalGroup: 'Catalytic Peroxo O2(2-) / Hydroperoxo O-O',
    bondLabel: 'O-O',
    vibrationMode: 'stretching',
    minCm1: 815,
    maxCm1: 920,
    typicalCm1: 870,
    irActivity: 'weak',
    ramanActivity: 'strong',
    typicalShape: 'medium',
    oscillatorPair: ['16O', '16O'],
    notes: 'Peroxide O-O single-bond stretch on Ti-peroxo, CeO2, or organic peroxides.',
  },

  // --- M-O Metal-Oxide & C-X Low-Wavenumber Region (1025..400 cm^-1) ---
  {
    id: 'mo-terminal-oxo',
    family: 'M-O',
    functionalGroup: 'Terminal Metal-Oxo M=O (Vanadyl / Molybdenyl / Tungstyl)',
    bondLabel: 'M=O',
    vibrationMode: 'stretching',
    minCm1: 940,
    maxCm1: 1025,
    typicalCm1: 985,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'sharp',
    oscillatorPair: ['51V', '16O'],
    notes: 'Terminal M=O double-bond stretch of dispersed VOx/MoOx/WOx catalytic sites (~40-45 cm^-1 18O shift).',
  },
  {
    id: 'ccl-halide-stretch',
    family: 'C-X',
    functionalGroup: 'Alkyl / Aryl Chloride C-Cl',
    bondLabel: 'C-Cl',
    vibrationMode: 'stretching',
    minCm1: 580,
    maxCm1: 830,
    typicalCm1: 725,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'medium',
    oscillatorPair: ['12C', '35Cl'],
    notes: 'Carbon-chlorine stretch; polychlorinated solvents appear near 720-790 cm^-1.',
  },
  {
    id: 'mo-octahedral-tio-feo',
    family: 'M-O',
    functionalGroup: 'Transition-Metal Oxide M-O Lattice Stretch (Ti-O / Fe-O / Zr-O)',
    bondLabel: 'M-O',
    vibrationMode: 'lattice-vibration',
    minCm1: 505,
    maxCm1: 690,
    typicalCm1: 585,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'broad',
    oscillatorPair: ['48Ti', '16O'],
    notes: 'Metal-oxygen MO6/MO4 coordination polyhedra stretch in TiO2, Fe2O3, Fe3O4, ZrO2, and spinels.',
  },
  {
    id: 'mo-fluorite-ceo-cuo',
    family: 'M-O',
    functionalGroup: 'Fluorite / Late-Transition-Metal Oxide M-O Mode (Ce-O F2g / Cu-O / Pd-O)',
    bondLabel: 'M-O',
    vibrationMode: 'lattice-vibration',
    minCm1: 400,
    maxCm1: 520,
    typicalCm1: 465,
    irActivity: 'strong',
    ramanActivity: 'strong',
    typicalShape: 'medium',
    oscillatorPair: ['140Ce', '16O'],
    notes: 'Includes cubic fluorite CeO2 F2g oxygen-sublattice Raman mode (~465 cm^-1) and Cu-O/Ni-O stretches.',
  },
];

export type PeakIntensityInput = 'strong' | 'medium' | 'weak' | number;

export interface ObservedVibrationalPeak {
  readonly wavenumberCm1: number;
  /** Qualitative intensity or normalized relative intensity in [0, 1] (or [0, 100]). */
  readonly intensity?: PeakIntensityInput;
  readonly shape?: BandShape;
  readonly label?: string;
}

export interface VibrationalAssignmentOptions {
  readonly technique?: SpectroscopyTechnique;
  /** Soft tolerance outside [minCm1, maxCm1] to capture conjugated/strained shifts (default: 15 cm^-1). */
  readonly toleranceMarginCm1?: number;
  /** Maximum ranked candidates returned per observed peak (default: 4). */
  readonly maxCandidatesPerPeak?: number;
}

export interface HookeIsotopicShiftInput {
  readonly referenceWavenumberCm1: number;
  readonly referenceBond: readonly [AtomMassSpec, AtomMassSpec];
  readonly substitutedBond: readonly [AtomMassSpec, AtomMassSpec];
  /** Optional dimensionless Morse anharmonicity constant chi_e (0 <= chi_e < 0.25). */
  readonly anharmonicityChiE?: number;
}

export interface HookeIsotopicShiftResult {
  readonly referenceWavenumberCm1: number;
  readonly referenceBond: readonly [AtomMassSpec, AtomMassSpec];
  readonly substitutedBond: readonly [AtomMassSpec, AtomMassSpec];
  readonly reducedMassRefU: number;
  readonly reducedMassIsoU: number;
  readonly isotopicFactorRho: number;
  readonly harmonicPredictedCm1: number;
  readonly harmonicShiftCm1: number;
  readonly predictedWavenumberCm1: number;
  readonly shiftCm1: number;
  readonly shiftDirection: 'red-shift' | 'blue-shift' | 'unchanged';
  readonly forceConstantNPerM: number;
  readonly forceConstantMdynPerAngstrom: number;
  readonly anharmonicityChiE?: number;
}

export interface PresetIsotopicShiftSummary {
  readonly preset: IsotopicSubstitutionPreset;
  readonly result: HookeIsotopicShiftResult;
}

export interface BandAssignmentCandidate {
  readonly bandId: string;
  readonly family: VibrationalFamily;
  readonly functionalGroup: string;
  readonly bondLabel: string;
  readonly vibrationMode: VibrationModeType;
  readonly windowCm1: readonly [number, number];
  readonly typicalCm1: number;
  readonly inStrictWindow: boolean;
  readonly confidence: number;
  readonly irActivity: SpectralActivityLevel;
  readonly ramanActivity: SpectralActivityLevel;
  readonly corroboratedByObservedCm1: readonly number[];
  readonly predictedIsotopicShifts: readonly PresetIsotopicShiftSummary[];
  readonly notes: string;
}

export interface AssignedPeakReport {
  readonly wavenumberCm1: number;
  readonly label?: string;
  readonly normalizedIntensity?: 'strong' | 'medium' | 'weak';
  readonly withinDiagnosticMidIrRange: boolean;
  readonly unassigned: boolean;
  readonly topCandidate: BandAssignmentCandidate | null;
  readonly candidates: readonly BandAssignmentCandidate[];
}

export interface VibrationalSpectrumAssignmentResult {
  readonly technique: SpectroscopyTechnique;
  readonly peakReports: readonly AssignedPeakReport[];
  readonly detectedFamilies: readonly VibrationalFamily[];
  readonly detectedFunctionalGroups: readonly string[];
  readonly unassignedWavenumbersCm1: readonly number[];
  readonly warnings: readonly string[];
}

export interface IsotopicShiftAuditInput {
  readonly referenceWavenumberCm1: number;
  readonly observedSubstitutedWavenumberCm1: number;
  readonly referenceBond: readonly [AtomMassSpec, AtomMassSpec];
  readonly substitutedBond: readonly [AtomMassSpec, AtomMassSpec];
  readonly toleranceCm1?: number;
  readonly anharmonicityChiE?: number;
}

export type ModeCouplingAssessment =
  | 'pure-localized-mode'
  | 'moderately-coupled-mode'
  | 'weakly-participating-or-spectator'
  | 'anomalous-shift';

export interface IsotopicShiftAuditResult {
  readonly theory: HookeIsotopicShiftResult;
  readonly observedSubstitutedWavenumberCm1: number;
  readonly observedShiftCm1: number;
  readonly residualCm1: number;
  readonly shiftRatioObservedToTheory: number;
  readonly toleranceCm1: number;
  readonly consistentWithDiatomicHooke: boolean;
  readonly couplingAssessment: ModeCouplingAssessment;
}

/**
 * Resolves an atom/nuclide specification into its exact atomic mass in unified atomic mass units (u).
 */
export function resolveAtomMassU(atom: AtomMassSpec): number {
  if (typeof atom === 'number') {
    if (!Number.isFinite(atom) || atom <= 0) {
      throw new RangeError(`Numeric atomic mass must be finite and > 0 u, received: ${String(atom)}`);
    }
    return atom;
  }

  const trimmed = atom.trim();
  if (trimmed in NUCLIDE_MASSES_U) {
    return NUCLIDE_MASSES_U[trimmed as NuclideSymbol];
  }
  if (trimmed in ELEMENT_ALIAS_TO_NUCLIDE) {
    const nuclide = ELEMENT_ALIAS_TO_NUCLIDE[trimmed as ElementIsotopeAlias];
    return NUCLIDE_MASSES_U[nuclide];
  }

  throw new Error(`Unsupported nuclide or element symbol "${atom}".`);
}

/**
 * Computes the diatomic reduced mass mu = (m_A * m_B) / (m_A + m_B) in unified atomic mass units (u).
 */
export function computeReducedMassU(atomA: AtomMassSpec, atomB: AtomMassSpec): number {
  const mA = resolveAtomMassU(atomA);
  const mB = resolveAtomMassU(atomB);
  return (mA * mB) / (mA + mB);
}

/**
 * Extracts the Hooke's-law harmonic bond force constant k from wavenumber (cm^-1) and reduced mass (u).
 * Returns k in both SI N/m and spectroscopic mdyn/Angstrom (1 mdyn/A = 100 N/m).
 */
export function computeForceConstantFromWavenumber(
  wavenumberCm1: number,
  reducedMassU: number,
): { forceConstantNPerM: number; forceConstantMdynPerAngstrom: number } {
  if (!Number.isFinite(wavenumberCm1) || wavenumberCm1 <= 0) {
    throw new RangeError(`Wavenumber must be finite and > 0 cm^-1, received: ${String(wavenumberCm1)}`);
  }
  if (!Number.isFinite(reducedMassU) || reducedMassU <= 0) {
    throw new RangeError(`Reduced mass must be finite and > 0 u, received: ${String(reducedMassU)}`);
  }

  const angularFrequencyRadPerS = 2 * Math.PI * SPEED_OF_LIGHT_CM_PER_S * wavenumberCm1;
  const reducedMassKg = reducedMassU * ATOMIC_MASS_UNIT_KG;
  const forceConstantNPerM = angularFrequencyRadPerS * angularFrequencyRadPerS * reducedMassKg;
  return {
    forceConstantNPerM,
    forceConstantMdynPerAngstrom: forceConstantNPerM / 100,
  };
}

/**
 * Computes the harmonic vibrational wavenumber (cm^-1) from bond force constant k (N/m) and reduced mass (u).
 */
export function computeHarmonicWavenumberFromForceConstant(
  forceConstantNPerM: number,
  reducedMassU: number,
): number {
  if (!Number.isFinite(forceConstantNPerM) || forceConstantNPerM <= 0) {
    throw new RangeError(
      `Force constant must be finite and > 0 N/m, received: ${String(forceConstantNPerM)}`,
    );
  }
  if (!Number.isFinite(reducedMassU) || reducedMassU <= 0) {
    throw new RangeError(`Reduced mass must be finite and > 0 u, received: ${String(reducedMassU)}`);
  }

  const reducedMassKg = reducedMassU * ATOMIC_MASS_UNIT_KG;
  return (
    Math.sqrt(forceConstantNPerM / reducedMassKg) / (2 * Math.PI * SPEED_OF_LIGHT_CM_PER_S)
  );
}

/**
 * Predicts the vibrational wavenumber after isotopic substitution using Hooke's law
 * (invariant Born-Oppenheimer force constant k, nu_iso / nu_ref = sqrt(mu_ref / mu_iso)),
 * with optional first-order Morse anharmonicity (chi_e) correction.
 */
export function predictHookeIsotopicShift(
  input: HookeIsotopicShiftInput,
): HookeIsotopicShiftResult {
  const { referenceWavenumberCm1, referenceBond, substitutedBond, anharmonicityChiE } = input;
  if (!Number.isFinite(referenceWavenumberCm1) || referenceWavenumberCm1 <= 0) {
    throw new RangeError(
      `referenceWavenumberCm1 must be finite and > 0 cm^-1, received: ${String(referenceWavenumberCm1)}`,
    );
  }
  if (
    anharmonicityChiE !== undefined &&
    (!Number.isFinite(anharmonicityChiE) || anharmonicityChiE < 0 || anharmonicityChiE >= 0.25)
  ) {
    throw new RangeError(
      `anharmonicityChiE must satisfy 0 <= chi_e < 0.25, received: ${String(anharmonicityChiE)}`,
    );
  }

  const reducedMassRefU = computeReducedMassU(referenceBond[0], referenceBond[1]);
  const reducedMassIsoU = computeReducedMassU(substitutedBond[0], substitutedBond[1]);
  const isotopicFactorRho = Math.sqrt(reducedMassRefU / reducedMassIsoU);

  const harmonicPredictedCm1 = referenceWavenumberCm1 * isotopicFactorRho;
  const harmonicShiftCm1 = harmonicPredictedCm1 - referenceWavenumberCm1;

  let predictedWavenumberCm1 = harmonicPredictedCm1;
  if (anharmonicityChiE !== undefined && anharmonicityChiE > 0) {
    // Fundamental v = 0 -> 1 Morse transition: nu_01 = nu_e * (1 - 2 * chi_e), with chi_e^iso = rho * chi_e^ref.
    const anharmonicRatio =
      (1 - 2 * isotopicFactorRho * anharmonicityChiE) / (1 - 2 * anharmonicityChiE);
    predictedWavenumberCm1 = referenceWavenumberCm1 * isotopicFactorRho * anharmonicRatio;
  }

  const shiftCm1 = predictedWavenumberCm1 - referenceWavenumberCm1;
  const shiftDirection: 'red-shift' | 'blue-shift' | 'unchanged' =
    Math.abs(shiftCm1) < 1e-9 ? 'unchanged' : shiftCm1 < 0 ? 'red-shift' : 'blue-shift';

  // If anharmonicityChiE > 0, recover harmonic omega_e before computing equilibrium force constant k_e.
  const equilibriumHarmonicWavenumberCm1 =
    anharmonicityChiE !== undefined && anharmonicityChiE > 0
      ? referenceWavenumberCm1 / (1 - 2 * anharmonicityChiE)
      : referenceWavenumberCm1;
  const { forceConstantNPerM, forceConstantMdynPerAngstrom } = computeForceConstantFromWavenumber(
    equilibriumHarmonicWavenumberCm1,
    reducedMassRefU,
  );

  const baseResult: HookeIsotopicShiftResult = {
    referenceWavenumberCm1,
    referenceBond,
    substitutedBond,
    reducedMassRefU,
    reducedMassIsoU,
    isotopicFactorRho,
    harmonicPredictedCm1,
    harmonicShiftCm1,
    predictedWavenumberCm1,
    shiftCm1,
    shiftDirection,
    forceConstantNPerM,
    forceConstantMdynPerAngstrom,
  };

  if (anharmonicityChiE !== undefined) {
    return {
      ...baseResult,
      anharmonicityChiE,
    };
  }
  return baseResult;
}

function canonicalizeNuclideIfKnown(atom: AtomMassSpec): AtomMassSpec {
  if (typeof atom === 'number') {
    return atom;
  }
  const trimmed = atom.trim();
  if (trimmed in ELEMENT_ALIAS_TO_NUCLIDE) {
    return ELEMENT_ALIAS_TO_NUCLIDE[trimmed as ElementIsotopeAlias];
  }
  return trimmed as NuclideSymbol;
}

/**
 * Applies a named isotopic substitution preset ('16O->18O', '12C->13C', 'H->D', etc.)
 * to a diatomic oscillator pair if at least one atom matches the source isotope.
 */
export function applyIsotopicPresetToBond(
  bond: readonly [AtomMassSpec, AtomMassSpec],
  preset: IsotopicSubstitutionPreset,
): { applicable: boolean; substitutedBond: readonly [AtomMassSpec, AtomMassSpec] } {
  const a = canonicalizeNuclideIfKnown(bond[0]);
  const b = canonicalizeNuclideIfKnown(bond[1]);

  const mapAtom = (atom: AtomMassSpec): AtomMassSpec => {
    switch (preset) {
      case '16O->18O':
        return atom === '16O' ? '18O' : atom;
      case '12C->13C':
        return atom === '12C' ? '13C' : atom;
      case 'H->D':
        return atom === '1H' ? '2H' : atom;
      case '14N->15N':
        return atom === '14N' ? '15N' : atom;
      case '12C16O->13C18O':
        if (atom === '12C') return '13C';
        if (atom === '16O') return '18O';
        return atom;
      case '32S->34S':
        return atom === '32S' ? '34S' : atom;
      case '35Cl->37Cl':
        return atom === '35Cl' ? '37Cl' : atom;
    }
  };

  const subA = mapAtom(a);
  const subB = mapAtom(b);
  if (preset === '12C16O->13C18O') {
    const hasBothCO = (a === '12C' && b === '16O') || (a === '16O' && b === '12C');
    return {
      applicable: hasBothCO,
      substitutedBond: hasBothCO ? [subA, subB] : [a, b],
    };
  }

  const applicable = subA !== a || subB !== b;
  return {
    applicable,
    substitutedBond: [subA, subB],
  };
}

/**
 * Convenience predictor for named isotopic substitution presets ('16O->18O', '12C->13C', 'H->D', etc.).
 */
export function predictPresetIsotopicShift(
  referenceWavenumberCm1: number,
  referenceBond: readonly [AtomMassSpec, AtomMassSpec],
  preset: IsotopicSubstitutionPreset,
  anharmonicityChiE?: number,
): HookeIsotopicShiftResult {
  const { applicable, substitutedBond } = applyIsotopicPresetToBond(referenceBond, preset);
  if (!applicable) {
    throw new Error(
      `Preset "${preset}" does not substitute either atom in bond [${String(referenceBond[0])}, ${String(referenceBond[1])}].`,
    );
  }
  const shiftInput: HookeIsotopicShiftInput =
    anharmonicityChiE !== undefined
      ? { referenceWavenumberCm1, referenceBond, substitutedBond, anharmonicityChiE }
      : { referenceWavenumberCm1, referenceBond, substitutedBond };
  return predictHookeIsotopicShift(shiftInput);
}

/**
 * Audits an experimentally measured isotopically labeled wavenumber against Hooke's-law
 * diatomic reduced-mass theory, classifying normal-mode localization vs coordinate coupling.
 */
export function auditObservedIsotopicShift(
  input: IsotopicShiftAuditInput,
): IsotopicShiftAuditResult {
  const {
    referenceWavenumberCm1,
    observedSubstitutedWavenumberCm1,
    referenceBond,
    substitutedBond,
    toleranceCm1 = 8,
    anharmonicityChiE,
  } = input;

  if (!Number.isFinite(observedSubstitutedWavenumberCm1) || observedSubstitutedWavenumberCm1 <= 0) {
    throw new RangeError(
      `observedSubstitutedWavenumberCm1 must be finite and > 0 cm^-1, received: ${String(observedSubstitutedWavenumberCm1)}`,
    );
  }
  if (!Number.isFinite(toleranceCm1) || toleranceCm1 <= 0) {
    throw new RangeError(`toleranceCm1 must be finite and > 0 cm^-1, received: ${String(toleranceCm1)}`);
  }

  const shiftInput: HookeIsotopicShiftInput =
    anharmonicityChiE !== undefined
      ? { referenceWavenumberCm1, referenceBond, substitutedBond, anharmonicityChiE }
      : { referenceWavenumberCm1, referenceBond, substitutedBond };
  const theory = predictHookeIsotopicShift(shiftInput);

  const observedShiftCm1 = observedSubstitutedWavenumberCm1 - referenceWavenumberCm1;
  const residualCm1 = observedSubstitutedWavenumberCm1 - theory.predictedWavenumberCm1;
  const shiftRatioObservedToTheory =
    Math.abs(theory.shiftCm1) > 1e-9 ? observedShiftCm1 / theory.shiftCm1 : 1;
  const consistentWithDiatomicHooke = Math.abs(residualCm1) <= toleranceCm1;

  let couplingAssessment: ModeCouplingAssessment;
  if (consistentWithDiatomicHooke || (shiftRatioObservedToTheory >= 0.82 && shiftRatioObservedToTheory <= 1.18)) {
    couplingAssessment = 'pure-localized-mode';
  } else if (shiftRatioObservedToTheory >= 0.3 && shiftRatioObservedToTheory < 0.82) {
    couplingAssessment = 'moderately-coupled-mode';
  } else if (shiftRatioObservedToTheory >= -0.1 && shiftRatioObservedToTheory < 0.3) {
    couplingAssessment = 'weakly-participating-or-spectator';
  } else {
    couplingAssessment = 'anomalous-shift';
  }

  return {
    theory,
    observedSubstitutedWavenumberCm1,
    observedShiftCm1,
    residualCm1,
    shiftRatioObservedToTheory,
    toleranceCm1,
    consistentWithDiatomicHooke,
    couplingAssessment,
  };
}

function normalizeIntensity(
  intensity: PeakIntensityInput | undefined,
): 'strong' | 'medium' | 'weak' | undefined {
  if (intensity === undefined) {
    return undefined;
  }
  if (typeof intensity === 'string') {
    return intensity;
  }
  if (!Number.isFinite(intensity) || intensity < 0) {
    throw new RangeError(`Numeric peak intensity must be finite and >= 0, received: ${String(intensity)}`);
  }
  // Accept either [0..1] normalized absorbance/intensity or [0..100] % scale.
  const scaled = intensity > 1.0001 ? intensity / 100 : intensity;
  if (scaled >= 0.65) return 'strong';
  if (scaled >= 0.25) return 'medium';
  return 'weak';
}

const DEFAULT_CANDIDATE_PRESETS: readonly IsotopicSubstitutionPreset[] = [
  '16O->18O',
  '12C->13C',
  'H->D',
  '14N->15N',
  '32S->34S',
  '35Cl->37Cl',
];

function buildApplicableShiftsForPeak(
  wavenumberCm1: number,
  oscillatorPair: readonly [NuclideSymbol, NuclideSymbol],
): PresetIsotopicShiftSummary[] {
  const summaries: PresetIsotopicShiftSummary[] = [];
  for (const preset of DEFAULT_CANDIDATE_PRESETS) {
    const { applicable, substitutedBond } = applyIsotopicPresetToBond(oscillatorPair, preset);
    if (applicable) {
      summaries.push({
        preset,
        result: predictHookeIsotopicShift({
          referenceWavenumberCm1: wavenumberCm1,
          referenceBond: oscillatorPair,
          substitutedBond,
        }),
      });
    }
  }
  return summaries;
}

function computeActivityAdjustment(
  band: VibrationalBandEntry,
  technique: SpectroscopyTechnique,
  observedIntensity: 'strong' | 'medium' | 'weak' | undefined,
): { multiplier: number; additive: number } {
  const relevantActivity: SpectralActivityLevel | null =
    technique === 'ftir' ? band.irActivity : technique === 'raman' ? band.ramanActivity : null;

  if (relevantActivity === 'inactive') {
    return { multiplier: 0.12, additive: 0 };
  }

  let additive = 0;
  if (relevantActivity !== null) {
    if (relevantActivity === 'strong') {
      additive += 0.04;
    } else if (relevantActivity === 'weak') {
      additive -= 0.03;
    }

    if (observedIntensity !== undefined && relevantActivity !== 'variable') {
      if (observedIntensity === relevantActivity) {
        additive += 0.06;
      } else if (
        (observedIntensity === 'strong' && relevantActivity === 'weak') ||
        (observedIntensity === 'weak' && relevantActivity === 'strong')
      ) {
        additive -= 0.08;
      }
    }
  }

  return { multiplier: 1, additive };
}

/**
 * Assigns a full list of observed FT-IR or Raman peaks (across 4000..400 cm^-1) to
 * functional-group & catalytic vibrational bands, applying multi-peak companion-band
 * disambiguation and computing Hooke's-law isotopic shifts for each candidate.
 */
export function assignVibrationalPeaks(
  peaksInput: readonly (number | ObservedVibrationalPeak)[],
  options: VibrationalAssignmentOptions = {},
): VibrationalSpectrumAssignmentResult {
  const technique: SpectroscopyTechnique = options.technique ?? 'ftir';
  const toleranceMarginCm1 = options.toleranceMarginCm1 ?? 15;
  const maxCandidatesPerPeak = options.maxCandidatesPerPeak ?? 4;

  if (!Number.isFinite(toleranceMarginCm1) || toleranceMarginCm1 < 0) {
    throw new RangeError(
      `toleranceMarginCm1 must be finite and >= 0, received: ${String(toleranceMarginCm1)}`,
    );
  }
  if (!Number.isInteger(maxCandidatesPerPeak) || maxCandidatesPerPeak < 1) {
    throw new RangeError(
      `maxCandidatesPerPeak must be an integer >= 1, received: ${String(maxCandidatesPerPeak)}`,
    );
  }

  const normalizedPeaks: ObservedVibrationalPeak[] = peaksInput.map((entry) =>
    typeof entry === 'number' ? { wavenumberCm1: entry } : entry,
  );

  for (const peak of normalizedPeaks) {
    if (!Number.isFinite(peak.wavenumberCm1) || peak.wavenumberCm1 <= 0) {
      throw new RangeError(
        `Observed peak wavenumber must be finite and > 0 cm^-1, received: ${String(peak.wavenumberCm1)}`,
      );
    }
  }

  const allWavenumbers = normalizedPeaks.map((p) => p.wavenumberCm1);
  const minObs = allWavenumbers.length > 0 ? Math.min(...allWavenumbers) : 0;
  const maxObs = allWavenumbers.length > 0 ? Math.max(...allWavenumbers) : 0;
  // A spectrum is considered broad-coverage when >= 3 peaks span >= 900 cm^-1.
  const isBroadCoverageSpectrum = normalizedPeaks.length >= 3 && maxObs - minObs >= 900;

  const warnings: string[] = [];
  const peakReports: AssignedPeakReport[] = [];
  const familySet = new Set<VibrationalFamily>();
  const functionalGroupSet = new Set<string>();
  const unassignedWavenumbersCm1: number[] = [];

  for (const peak of normalizedPeaks) {
    const nu = peak.wavenumberCm1;
    const withinDiagnosticMidIrRange =
      nu >= MID_IR_MIN_WAVENUMBER_CM1 && nu <= MID_IR_MAX_WAVENUMBER_CM1;
    if (!withinDiagnosticMidIrRange) {
      warnings.push(
        `Peak ${nu.toFixed(1)} cm^-1 lies outside standard mid-IR diagnostic range (${MID_IR_MAX_WAVENUMBER_CM1}..${MID_IR_MIN_WAVENUMBER_CM1} cm^-1).`,
      );
    }

    const obsIntensity = normalizeIntensity(peak.intensity);
    const candidates: BandAssignmentCandidate[] = [];

    for (const band of VIBRATIONAL_BAND_LIBRARY) {
      const inStrictWindow = nu >= band.minCm1 && nu <= band.maxCm1;
      const boundaryShortfall = inStrictWindow
        ? 0
        : nu < band.minCm1
          ? band.minCm1 - nu
          : nu - band.maxCm1;

      if (!inStrictWindow && boundaryShortfall > toleranceMarginCm1) {
        continue;
      }

      const halfWidth = Math.max(10, (band.maxCm1 - band.minCm1) / 2);
      const distFromTypical = Math.abs(nu - band.typicalCm1);

      let score = inStrictWindow
        ? 0.62 + 0.16 * Math.exp(-0.5 * (distFromTypical / halfWidth) ** 2)
        : 0.44 *
          Math.exp(-((boundaryShortfall / Math.max(1, toleranceMarginCm1)) ** 2));

      // Prevent narrow/unspecified aliphatic C-H peaks (2840..2995 cm^-1) from defaulting to acid O-H
      if (band.id === 'oh-carboxylic-acid' && nu >= 2840 && nu <= 2995 && peak.shape !== 'broad') {
        score -= 0.1;
      }

      // Technique & intensity matching
      const { multiplier, additive } = computeActivityAdjustment(band, technique, obsIntensity);
      score = score * multiplier + additive;

      // Line-shape matching
      if (peak.shape !== undefined) {
        if (peak.shape === band.typicalShape) {
          score += 0.06;
        } else if (
          (peak.shape === 'broad' && band.typicalShape === 'sharp') ||
          (peak.shape === 'sharp' && band.typicalShape === 'broad')
        ) {
          score -= 0.07;
        }
      }

      // Multi-peak companion corroboration
      const corroboratedSet = new Set<number>();
      let missingExpectedCompanion = false;
      if (band.companionWindows !== undefined) {
        let bonus = 0;
        for (const comp of band.companionWindows) {
          const matches = normalizedPeaks.filter((otherPeak) => {
            const otherNu = otherPeak.wavenumberCm1;
            if (Math.abs(otherNu - nu) <= 3) {
              return false;
            }
            if (otherNu < comp.minCm1 - 10 || otherNu > comp.maxCm1 + 10) {
              return false;
            }
            if (comp.excludeUnlessBroadCm1 !== undefined && otherPeak.shape !== 'broad') {
              const [exMin, exMax] = comp.excludeUnlessBroadCm1;
              if (otherNu >= exMin && otherNu <= exMax) {
                return false;
              }
            }
            return true;
          });
          if (matches.length > 0) {
            bonus += 0.08;
            for (const m of matches) {
              corroboratedSet.add(m.wavenumberCm1);
            }
          } else if (comp.expectedInCompleteSpectrum === true && isBroadCoverageSpectrum) {
            const regionLikelyMeasured =
              comp.maxCm1 >= minObs - 250 && comp.minCm1 <= maxObs + 600;
            if (regionLikelyMeasured) {
              missingExpectedCompanion = true;
            }
          }
        }
        score += Math.min(0.16, bonus);
      }

      if (missingExpectedCompanion && corroboratedSet.size === 0) {
        score -= 0.07;
      }

      const confidence = Math.max(0.01, Math.min(0.99, Number(score.toFixed(4))));
      candidates.push({
        bandId: band.id,
        family: band.family,
        functionalGroup: band.functionalGroup,
        bondLabel: band.bondLabel,
        vibrationMode: band.vibrationMode,
        windowCm1: [band.minCm1, band.maxCm1],
        typicalCm1: band.typicalCm1,
        inStrictWindow,
        confidence,
        irActivity: band.irActivity,
        ramanActivity: band.ramanActivity,
        corroboratedByObservedCm1: [...corroboratedSet].sort((x, y) => y - x),
        predictedIsotopicShifts: buildApplicableShiftsForPeak(nu, band.oscillatorPair),
        notes: band.notes,
      });
    }

    candidates.sort((a, b) => {
      if (b.confidence !== a.confidence) {
        return b.confidence - a.confidence;
      }
      const distA = Math.abs(nu - a.typicalCm1);
      const distB = Math.abs(nu - b.typicalCm1);
      return distA - distB;
    });

    const trimmedCandidates = candidates.slice(0, maxCandidatesPerPeak);
    const topCandidate = trimmedCandidates[0] ?? null;

    if (topCandidate !== null) {
      familySet.add(topCandidate.family);
      functionalGroupSet.add(topCandidate.functionalGroup);
    } else {
      unassignedWavenumbersCm1.push(nu);
    }

    const baseReport: AssignedPeakReport = {
      wavenumberCm1: nu,
      withinDiagnosticMidIrRange,
      unassigned: topCandidate === null,
      topCandidate,
      candidates: trimmedCandidates,
    };

    peakReports.push({
      ...baseReport,
      ...(peak.label !== undefined ? { label: peak.label } : {}),
      ...(obsIntensity !== undefined ? { normalizedIntensity: obsIntensity } : {}),
    });
  }

  return {
    technique,
    peakReports,
    detectedFamilies: [...familySet],
    detectedFunctionalGroups: [...functionalGroupSet],
    unassignedWavenumbersCm1,
    warnings,
  };
}
