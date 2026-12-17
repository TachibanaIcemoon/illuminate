import { describe, expect, it } from 'vitest';
import {
  MID_IR_MAX_WAVENUMBER_CM1,
  MID_IR_MIN_WAVENUMBER_CM1,
  VIBRATIONAL_BAND_LIBRARY,
  assignVibrationalPeaks,
  auditObservedIsotopicShift,
  computeForceConstantFromWavenumber,
  computeHarmonicWavenumberFromForceConstant,
  computeReducedMassU,
  predictHookeIsotopicShift,
  predictPresetIsotopicShift,
} from './ftirVibrationalHookeAssigner.js';

describe('ftirVibrationalHookeAssigner', () => {
  it('provides 50+ curated organic and catalytic bands spanning 4000..400 cm^-1', () => {
    expect(VIBRATIONAL_BAND_LIBRARY.length).toBeGreaterThanOrEqual(50);

    const families = new Set(VIBRATIONAL_BAND_LIBRARY.map((b) => b.family));
    expect(families.has('O-H')).toBe(true);
    expect(families.has('N-H')).toBe(true);
    expect(families.has('C-H')).toBe(true);
    expect(families.has('C#N')).toBe(true);
    expect(families.has('C=O')).toBe(true);
    expect(families.has('C=C')).toBe(true);
    expect(families.has('furan-ring')).toBe(true);
    expect(families.has('S=O')).toBe(true);
    expect(families.has('M-O')).toBe(true);

    for (const band of VIBRATIONAL_BAND_LIBRARY) {
      expect(band.minCm1).toBeGreaterThanOrEqual(MID_IR_MIN_WAVENUMBER_CM1);
      expect(band.maxCm1).toBeLessThanOrEqual(MID_IR_MAX_WAVENUMBER_CM1);
      expect(band.minCm1).toBeLessThanOrEqual(band.typicalCm1);
      expect(band.typicalCm1).toBeLessThanOrEqual(band.maxCm1);
      expect(computeReducedMassU(band.oscillatorPair[0], band.oscillatorPair[1])).toBeGreaterThan(0);
    }
  });

  it('computes exact Hooke reduced-mass shifts (16O->18O, 12C->13C, 13C18O) and force constants', () => {
    const mu12C16O = computeReducedMassU('12C', '16O');
    const mu12C18O = computeReducedMassU('12C', '18O');
    const mu13C16O = computeReducedMassU('13C', '16O');
    expect(mu12C16O).toBeCloseTo(6.856209, 5);
    expect(mu12C18O).toBeCloseTo(7.199866, 5);
    expect(mu13C16O).toBeCloseTo(7.172412, 5);

    // Ketone C=O at 1715.0 cm^-1 under 16O -> 18O and 12C -> 13C
    const shift18O = predictPresetIsotopicShift(1715.0, ['12C', '16O'], '16O->18O');
    expect(shift18O.predictedWavenumberCm1).toBeCloseTo(1673.57, 2);
    expect(shift18O.shiftCm1).toBeCloseTo(-41.43, 2);
    expect(shift18O.shiftDirection).toBe('red-shift');

    const shift13C = predictPresetIsotopicShift(1715.0, ['12C', '16O'], '12C->13C');
    expect(shift13C.predictedWavenumberCm1).toBeCloseTo(1676.77, 2);
    expect(shift13C.shiftCm1).toBeCloseTo(-38.23, 2);

    // Gas-phase CO at 2143.0 cm^-1: double labeling 12C16O -> 13C18O & force constant check
    const doubleShift = predictPresetIsotopicShift(2143.0, ['C', 'O'], '12C16O->13C18O');
    expect(doubleShift.predictedWavenumberCm1).toBeCloseTo(2042.25, 2);
    expect(doubleShift.shiftCm1).toBeCloseTo(-100.75, 2);
    expect(doubleShift.forceConstantMdynPerAngstrom).toBeCloseTo(18.5516, 3);
    expect(doubleShift.forceConstantNPerM).toBeCloseTo(1855.16, 1);

    // Exact harmonic inversion round-trip
    const { forceConstantNPerM } = computeForceConstantFromWavenumber(2143.0, mu12C16O);
    const recoveredCm1 = computeHarmonicWavenumberFromForceConstant(forceConstantNPerM, mu12C16O);
    expect(recoveredCm1).toBeCloseTo(2143.0, 8);
  });

  it('predicts H -> D deuteration shifts for O-H, C-H, and N-H with harmonic and Morse anharmonic models', () => {
    // Free O-H (3600 cm^-1) -> O-D
    const ohHarmonic = predictPresetIsotopicShift(3600.0, ['16O', '1H'], 'H->D');
    expect(ohHarmonic.isotopicFactorRho).toBeCloseTo(0.728, 4);
    expect(ohHarmonic.predictedWavenumberCm1).toBeCloseTo(2620.8, 1);
    expect(ohHarmonic.shiftCm1).toBeCloseTo(-979.2, 1);

    // C-H (2955 cm^-1) -> C-D: finite 12C mass yields rho = 0.73423 > 1/sqrt(2) = 0.70711
    const chHarmonic = predictHookeIsotopicShift({
      referenceWavenumberCm1: 2955.0,
      referenceBond: ['C', 'H'],
      substitutedBond: ['C', 'D'],
    });
    expect(chHarmonic.isotopicFactorRho).toBeCloseTo(0.73423, 5);
    expect(chHarmonic.predictedWavenumberCm1).toBeCloseTo(2169.65, 2);

    // Morse anharmonicity correction (chi_e = 0.021 for O-H) reduces the red-shift magnitude slightly
    const ohAnharmonic = predictPresetIsotopicShift(3600.0, ['16O', '1H'], 'H->D', 0.021);
    expect(ohAnharmonic.harmonicPredictedCm1).toBeCloseTo(2620.8, 1);
    expect(ohAnharmonic.predictedWavenumberCm1).toBeGreaterThan(ohAnharmonic.harmonicPredictedCm1);
    expect(ohAnharmonic.predictedWavenumberCm1).toBeCloseTo(2652.09, 2);
  });

  it('disambiguates overlapping C=O subclasses (aldehyde, acid, ester, ketone, amide) via companion peaks', () => {
    // 1. Aldehyde (hexanal): C=O 1725 + Fermi resonance doublet 2820 & 2720 cm^-1
    const aldehyde = assignVibrationalPeaks([2955, 2820, 2720, 1725, 1460]);
    const aldehydeCO = aldehyde.peakReports.find((p) => p.wavenumberCm1 === 1725)?.topCandidate;
    expect(aldehydeCO?.bandId).toBe('co-aldehyde');
    expect(aldehydeCO?.corroboratedByObservedCm1).toEqual([2820, 2720]);

    // 2. Carboxylic acid: broad O-H 2980 + C=O 1710 + acyl C-O 1280 cm^-1
    const acid = assignVibrationalPeaks([
      { wavenumberCm1: 2980, shape: 'broad', intensity: 'strong' },
      { wavenumberCm1: 1710, intensity: 'strong' },
      { wavenumberCm1: 1280, intensity: 'strong' },
    ]);
    expect(acid.peakReports[0]?.topCandidate?.bandId).toBe('oh-carboxylic-acid');
    expect(acid.peakReports[1]?.topCandidate?.bandId).toBe('co-carboxylic-acid');

    // 3. Ester (ethyl acetate): C=O 1738 + acyl C-O 1242 + alkoxy C-O 1048 cm^-1
    const ester = assignVibrationalPeaks([2980, 1738, 1375, 1242, 1048]);
    expect(ester.peakReports.find((p) => p.wavenumberCm1 === 1738)?.topCandidate?.bandId).toBe(
      'co-ester',
    );

    // 4. Aliphatic ketone (2-butanone): C=O 1715 + alkyl C-H without O-H/C-O/Fermi companions
    const ketone = assignVibrationalPeaks([2965, 2875, 1715, 1460, 1375]);
    expect(ketone.peakReports.find((p) => p.wavenumberCm1 === 2965)?.topCandidate?.bandId).toBe(
      'ch-alkane-asym',
    );
    expect(ketone.peakReports.find((p) => p.wavenumberCm1 === 1715)?.topCandidate?.bandId).toBe(
      'co-ketone',
    );

    // 5. Secondary amide: N-H 3305 + Amide I 1655 + Amide II 1545 cm^-1
    const amide = assignVibrationalPeaks([3305, 2940, 1655, 1545]);
    expect(amide.peakReports.find((p) => p.wavenumberCm1 === 1655)?.topCandidate?.bandId).toBe(
      'co-amide-i',
    );
    expect(amide.peakReports.find((p) => p.wavenumberCm1 === 1545)?.topCandidate?.bandId).toBe(
      'nh-amide-ii',
    );
  });

  it('assigns furan ring diagnostic vibrations (=C-H, C=C doublet, ring breathing, OOP wag)', () => {
    const furan = assignVibrationalPeaks([3135, 1578, 1515, 1020, 775]);
    const assignedIds = furan.peakReports.map((p) => p.topCandidate?.bandId);
    expect(assignedIds).toEqual([
      'ch-furan-heteroaryl',
      'furan-ring-cc-asym',
      'furan-ring-cc-sym',
      'furan-ring-breathing',
      'furan-ch-oop-wag',
    ]);
    expect(furan.detectedFamilies).toContain('furan-ring');
  });

  it('assigns O-H, N-H, C#N, and S=O bands with embedded Hooke isotopic shift predictions', () => {
    const result = assignVibrationalPeaks([
      { wavenumberCm1: 3350, shape: 'broad', intensity: 'strong' },
      { wavenumberCm1: 2240, shape: 'sharp', intensity: 'strong' },
      { wavenumberCm1: 1330, shape: 'sharp', intensity: 'strong' },
      { wavenumberCm1: 1150, shape: 'sharp', intensity: 'strong' },
      { wavenumberCm1: 1050, shape: 'sharp', intensity: 'strong' },
    ]);

    expect(result.peakReports[0]?.topCandidate?.bandId).toBe('oh-alcohol-hbonded');
    expect(result.peakReports[1]?.topCandidate?.bandId).toBe('cn-nitrile-stretch');
    expect(result.peakReports[2]?.topCandidate?.bandId).toBe('so2-sulfone-asym');
    expect(result.peakReports[3]?.topCandidate?.bandId).toBe('so2-sulfone-sym');
    expect(result.peakReports[4]?.topCandidate?.bandId).toBe('so-sulfoxide-stretch');

    // Nitrile 2240 cm^-1 candidate carries automatic 12C->13C and 14N->15N shifts
    const cnShifts = result.peakReports[1]?.topCandidate?.predictedIsotopicShifts ?? [];
    const presets = cnShifts.map((s) => s.preset);
    expect(presets).toContain('12C->13C');
    expect(presets).toContain('14N->15N');

    // Sulfoxide 1050 cm^-1 candidate carries automatic 16O->18O and 32S->34S shifts
    const soShifts = result.peakReports[4]?.topCandidate?.predictedIsotopicShifts ?? [];
    const so18O = soShifts.find((s) => s.preset === '16O->18O');
    expect(so18O?.result.predictedWavenumberCm1).toBeCloseTo(1010.28, 2);
  });

  it('assigns heterogeneous-catalysis probes (adsorbed CO, pyridine acid sites, M=O, M-O) and 18O2 superoxo triplet', () => {
    const cat = assignVibrationalPeaks([2070, 1915, 1545, 1450, 985, 585, 465]);
    const byNu = new Map(cat.peakReports.map((r) => [r.wavenumberCm1, r.topCandidate?.bandId]));

    expect(byNu.get(2070)).toBe('co-adsorbed-linear');
    expect(byNu.get(1915)).toBe('co-adsorbed-bridged');
    expect(byNu.get(1545)).toBe('pyridine-bronsted-pyh');
    expect(byNu.get(1450)).toBe('pyridine-lewis-lpy');
    expect(byNu.get(985)).toBe('mo-terminal-oxo');
    expect(byNu.get(585)).toBe('mo-octahedral-tio-feo');
    expect(byNu.get(465)).toBe('mo-fluorite-ceo-cuo');

    // Mixed 16O2 + 18O2 co-feed superoxo O-O triplet prediction from 1140.0 cm^-1
    const mixed16O18O = predictHookeIsotopicShift({
      referenceWavenumberCm1: 1140.0,
      referenceBond: ['16O', '16O'],
      substitutedBond: ['16O', '18O'],
    });
    const full18O18O = predictHookeIsotopicShift({
      referenceWavenumberCm1: 1140.0,
      referenceBond: ['16O', '16O'],
      substitutedBond: ['18O', '18O'],
    });
    expect(mixed16O18O.predictedWavenumberCm1).toBeCloseTo(1107.81, 2);
    expect(full18O18O.predictedWavenumberCm1).toBeCloseTo(1074.66, 2);
  });

  it('enforces FT-IR vs Raman selection-rule activities (centrosymmetric CO2 & internal C#C)', () => {
    const co2Ir = assignVibrationalPeaks([{ wavenumberCm1: 2349, intensity: 'strong' }], {
      technique: 'ftir',
    });
    const co2Raman = assignVibrationalPeaks([{ wavenumberCm1: 2349, intensity: 'strong' }], {
      technique: 'raman',
    });
    expect(co2Ir.peakReports[0]?.topCandidate?.bandId).toBe('co2-asym-stretch');
    expect(co2Ir.peakReports[0]?.topCandidate?.confidence).toBeGreaterThan(0.8);
    expect(co2Raman.peakReports[0]?.topCandidate?.confidence).toBeLessThan(0.2);

    const alkyneIr = assignVibrationalPeaks([{ wavenumberCm1: 2140, intensity: 'strong' }], {
      technique: 'ftir',
    });
    const alkyneRaman = assignVibrationalPeaks([{ wavenumberCm1: 2140, intensity: 'strong' }], {
      technique: 'raman',
    });
    expect(alkyneRaman.peakReports[0]?.topCandidate?.bandId).toBe('cc-alkyne-stretch');
    expect(alkyneRaman.peakReports[0]?.topCandidate?.confidence).toBeGreaterThan(
      alkyneIr.peakReports[0]?.topCandidate?.confidence ?? 0,
    );
  });

  it('audits experimental isotopic shifts for mode coupling and flags out-of-range wavenumbers', () => {
    const localized = auditObservedIsotopicShift({
      referenceWavenumberCm1: 1715,
      observedSubstitutedWavenumberCm1: 1675,
      referenceBond: ['12C', '16O'],
      substitutedBond: ['12C', '18O'],
      toleranceCm1: 6,
    });
    expect(localized.consistentWithDiatomicHooke).toBe(true);
    expect(localized.couplingAssessment).toBe('pure-localized-mode');

    const coupled = auditObservedIsotopicShift({
      referenceWavenumberCm1: 1715,
      observedSubstitutedWavenumberCm1: 1692,
      referenceBond: ['12C', '16O'],
      substitutedBond: ['12C', '18O'],
      toleranceCm1: 6,
    });
    expect(coupled.consistentWithDiatomicHooke).toBe(false);
    expect(coupled.couplingAssessment).toBe('moderately-coupled-mode');

    const spectator = auditObservedIsotopicShift({
      referenceWavenumberCm1: 1715,
      observedSubstitutedWavenumberCm1: 1714,
      referenceBond: ['12C', '16O'],
      substitutedBond: ['12C', '18O'],
    });
    expect(spectator.couplingAssessment).toBe('weakly-participating-or-spectator');

    const outOfRange = assignVibrationalPeaks([4250, 310]);
    expect(outOfRange.warnings).toHaveLength(2);
    expect(outOfRange.unassignedWavenumbersCm1).toEqual([4250, 310]);

    expect(() => assignVibrationalPeaks([-500])).toThrow(RangeError);
  });
});
