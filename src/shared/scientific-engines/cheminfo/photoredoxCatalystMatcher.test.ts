import { describe, expect, it } from 'vitest';
import {
  PHOTOREDOX_CATALYST_ATLAS,
  computePhotocatalystRedoxWindow,
  computeRehmWellerQuenchingKinetics,
  convertPotentialFromSce,
  convertPotentialToSce,
  evaluateDirectHatCatalysts,
  getPhotocatalystById,
  matchPhotoredoxCatalysts,
  matchTripletEnergySensitizers,
} from './photoredoxCatalystMatcher.js';

describe('photoredoxCatalystMatcher', () => {
  it('curates 24 distinct photocatalysts including all canonical benchmark complexes and dyes', () => {
    expect(PHOTOREDOX_CATALYST_ATLAS).toHaveLength(24);

    const uniqueIds = new Set(PHOTOREDOX_CATALYST_ATLAS.map((c) => c.id));
    expect(uniqueIds.size).toBe(24);

    const requiredIds = [
      '[Ru(bpy)3]2+',
      'fac-Ir(ppy)3',
      '[Ir(dF(CF3)ppy)2(dtbbpy)]+',
      '4CzIPN',
      'Mes-Acr+',
      'Eosin Y',
      'Rose Bengal',
      'Ph-PTZ',
      'TBADT',
    ];
    for (const id of requiredIds) {
      const record = getPhotocatalystById(id);
      expect(record, `Expected ${id} in atlas`).toBeDefined();
      expect(record?.id).toBe(id);
    }

    // Synonym / alias lookup
    expect(getPhotocatalystById('Fukuzumi catalyst')?.id).toBe('Mes-Acr+');
    expect(getPhotocatalystById('PTH')?.id).toBe('Ph-PTZ');
    expect(getPhotocatalystById('decatungstate')?.id).toBe('TBADT');

    // Thermodynamic & photophysical sanity checks across all 24 catalysts
    for (const cat of PHOTOREDOX_CATALYST_ATLAS) {
      expect(cat.lambdaMaxNm).toBeGreaterThanOrEqual(300);
      expect(cat.lambdaMaxNm).toBeLessThanOrEqual(700);
      expect(cat.e00Ev).toBeGreaterThan(1.2);
      expect(cat.tauNs).toBeGreaterThan(0);
      expect(cat.eGroundOxV).toBeGreaterThan(cat.eGroundRedV);
      // Excited state is always BOTH a stronger oxidant and stronger reductant than ground state
      expect(cat.eExcitedRedV).toBeGreaterThan(cat.eGroundRedV);
      expect(cat.eExcitedOxV).toBeLessThan(cat.eGroundOxV);
    }
  });

  it('converts reference electrode potentials accurately to and from SCE', () => {
    // Fc+/Fc in MeCN is +0.38 V vs SCE -> +0.57 V vs Fc+/Fc equals +0.95 V vs SCE
    const oxVsSce = convertPotentialToSce(0.57, 'Fc+/Fc');
    expect(oxVsSce).toBeCloseTo(0.95, 4);
    expect(convertPotentialFromSce(oxVsSce, 'Fc+/Fc')).toBeCloseTo(0.57, 4);

    // NHE (+0.241 V offset): +1.000 V vs NHE = +0.759 V vs SCE
    expect(convertPotentialToSce(1.0, 'NHE')).toBeCloseTo(0.759, 4);
    // Ag/AgCl (-0.045 V): +1.000 V vs Ag/AgCl = +0.955 V vs SCE
    expect(convertPotentialToSce(1.0, 'Ag/AgCl')).toBeCloseTo(0.955, 4);

    // Matching in Fc+/Fc gives identical normalized DeltaG_PET to matching in SCE
    const reportFc = matchPhotoredoxCatalysts({
      substrateEOxV: 0.57,
      referenceElectrode: 'Fc+/Fc',
    });
    const reportSce = matchPhotoredoxCatalysts({
      substrateEOxV: 0.95,
      referenceElectrode: 'SCE',
    });
    expect(reportFc.queryNormalizedVsSce.substrateEOxVsSceV).toBeCloseTo(0.95, 4);
    expect(reportFc.feasibleMatches.map((m) => m.catalyst.id)).toEqual(
      reportSce.feasibleMatches.map((m) => m.catalyst.id),
    );
  });

  it('matches closed redox-neutral reductive quenching cycles (decarboxylative Giese addition)', () => {
    // Cs carboxylate donor E_ox = +0.95 V vs SCE; alpha-acyl radical turnover E_red = -1.10 V vs SCE
    const report = matchPhotoredoxCatalysts({
      substrateEOxV: 0.95,
      substrateERedV: -1.1,
      requireClosedCycle: true,
    });

    const feasibleIds = report.feasibleMatches.map((m) => m.catalyst.id);
    // [Ir(dF(CF3)ppy)2(dtbbpy)]+ (+1.21 V excited oxidant, -1.37 V Ir(II) turnover) closes cleanly
    expect(feasibleIds).toContain('[Ir(dF(CF3)ppy)2(dtbbpy)]+');
    // 4CzIPN (+1.43 V excited oxidant, -1.24 V radical-anion turnover) also closes cleanly
    expect(feasibleIds).toContain('4CzIPN');

    const irMatch = report.allEvaluated.find(
      (m) => m.catalyst.id === '[Ir(dF(CF3)ppy)2(dtbbpy)]+',
    )!;
    expect(irMatch.bestCycleMode).toBe('reductive');
    expect(irMatch.reductiveCycle?.deltaGEv).toBeCloseTo(-0.26, 3);
    expect(irMatch.reductiveCycle?.turnoverStep?.deltaGEv).toBeCloseTo(-0.27, 3);
    expect(irMatch.isFeasible).toBe(true);

    // [Ru(bpy)3]2+ (*Ru2+/Ru+ = +0.77 V) cannot oxidize +0.95 V carboxylate (DeltaG = +0.18 eV)
    const ruMatch = report.allEvaluated.find((m) => m.catalyst.id === '[Ru(bpy)3]2+')!;
    expect(ruMatch.isFeasible).toBe(false);
    expect(ruMatch.reductiveCycle?.deltaGEv).toBeCloseTo(0.18, 3);

    // Mes-Acr+ (*Acr+/Acr. = +2.06 V) oxidizes +0.95 V easily, but Acr. (-0.57 V) cannot reduce -1.10 V!
    const acrMatch = report.allEvaluated.find((m) => m.catalyst.id === 'Mes-Acr+')!;
    expect(acrMatch.reductiveCycle?.isQuenchFeasible).toBe(true);
    expect(acrMatch.reductiveCycle?.turnoverStep?.isFeasible).toBe(false);
    expect(acrMatch.isFeasible).toBe(false);
    expect(
      acrMatch.diagnostics.some((d) => d.includes('ground-state catalyst regeneration is endergonic')),
    ).toBe(true);
  });

  it('identifies acridinium and pyrylium super-photooxidants for unactivated arene oxidation (+1.95 V vs SCE)', () => {
    const report = matchPhotoredoxCatalysts({
      substrateEOxV: 1.95,
      turnoverERedV: -0.2, // e.g. Co(III)/O2 oxidant turnover
      preferredCycle: 'reductive',
    });

    const feasibleIds = report.feasibleMatches.map((m) => m.catalyst.id);
    expect(feasibleIds).toContain('Mes-Acr+');
    expect(feasibleIds).toContain('Mes-tBu2-Acr-Ph+');
    expect(feasibleIds).toContain('TPT+');

    // Standard Ir(III), Ru(II), and 4CzIPN (+1.43 V) cannot reach +1.95 V
    expect(feasibleIds).not.toContain('4CzIPN');
    expect(feasibleIds).not.toContain('[Ir(dF(CF3)ppy)2(dtbbpy)]+');
    expect(feasibleIds).not.toContain('[Ru(bpz)3]2+');
  });

  it('distinguishes oxidative quenching photoreductants across -1.55 V vs -1.95 V aryl halide thresholds', () => {
    // Unactivated aryl halide at -1.95 V vs SCE: only Ph-PTZ (-2.10 V) directly reduces from *PC
    const deepReduction = matchPhotoredoxCatalysts({
      substrateERedV: -1.95,
      preferredCycle: 'oxidative',
    });
    expect(deepReduction.feasibleMatches.map((m) => m.catalyst.id)).toEqual(['Ph-PTZ']);
    expect(deepReduction.feasibleMatches[0]?.oxidativeCycle?.deltaGEv).toBeCloseTo(-0.15, 3);

    // At -1.95 V, fac-Ir(ppy)3 (*Ir = -1.73 V) fails direct oxidative quenching,
    // but emits diagnostic noting ground-state Ir(II) (-2.19 V) could reduce it via reductive quenching!
    const facIrAt195 = deepReduction.allEvaluated.find((m) => m.catalyst.id === 'fac-Ir(ppy)3')!;
    expect(facIrAt195.isFeasible).toBe(false);
    expect(
      facIrAt195.diagnostics.some((d) => d.includes('reduced ground-state PC(n-1)')),
    ).toBe(true);

    // Moderately activated halide / sulfonyl derivative at -1.55 V vs SCE
    const moderateReduction = matchPhotoredoxCatalysts({
      substrateERedV: -1.55,
      preferredCycle: 'oxidative',
    });
    const modIds = moderateReduction.feasibleMatches.map((m) => m.catalyst.id);
    expect(modIds).toContain('fac-Ir(ppy)3'); // -1.73 V
    expect(modIds).toContain('Ph-Phenoxazine'); // -1.80 V
    expect(modIds).toContain('3DPA2FBN'); // -1.60 V (metal-free TADF)
    expect(modIds).not.toContain('[Ru(bpy)3]2+'); // -0.81 V
  });

  it('filters by green (530 nm) and deep-red (660 nm) LED irradiation windows and metal-free requirement', () => {
    // Green-light (530 nm) metal-free oxidation of arylboronic acid / amine (+0.72 V vs SCE)
    const greenMetalFree = matchPhotoredoxCatalysts({
      substrateEOxV: 0.72,
      irradiationWavelengthNm: 530,
      strictWavelengthFilter: true,
      metalFreeOnly: true,
    });
    const greenIds = greenMetalFree.feasibleMatches.map((m) => m.catalyst.id);
    expect(greenIds).toContain('Eosin Y');
    expect(greenIds).toContain('Rose Bengal');
    expect(greenIds).not.toContain('[Cu(dap)2]+'); // excluded by metalFreeOnly
    expect(greenIds).not.toContain('4CzIPN'); // excluded by 530 nm strict filter

    // Deep-red (660 nm) oxidation of substrate at +0.95 V vs SCE -> uniquely Methylene Blue (+1.14 V)
    const redLight = matchPhotoredoxCatalysts({
      substrateEOxV: 0.95,
      irradiationWavelengthNm: 660,
      strictWavelengthFilter: true,
    });
    expect(redLight.feasibleMatches.map((m) => m.catalyst.id)).toEqual(['Methylene Blue']);
  });

  it('evaluates Rehm-Weller Coulombic work and lifetime-dependent Stern-Volmer quenching kinetics', () => {
    // Neutral donor (z_D = 0) + cationic Mes-Acr+ (z_A = +1) is a charge-shift ET -> Delta_w = 0 eV!
    // Neutral donor (z_D = 0) + neutral 4CzIPN (z_A = 0) creates (+1, -1) ion pair -> attractive Delta_w < 0 eV!
    const withCoulomb = matchPhotoredoxCatalysts({
      substrateEOxV: 1.35,
      preferredCycle: 'reductive',
      includeCoulombicWork: true,
      solventDielectric: 36.64,
      encounterDistanceAngstrom: 7.0,
      donorCharge: 0,
    });

    const mesAcr = withCoulomb.allEvaluated.find((m) => m.catalyst.id === 'Mes-Acr+')!;
    const czIpn = withCoulomb.allEvaluated.find((m) => m.catalyst.id === '4CzIPN')!;
    expect(mesAcr.reductiveCycle?.coulombicWorkEv).toBe(0);
    expect(czIpn.reductiveCycle?.coulombicWorkEv).toBeCloseTo(-0.0561, 3);

    // At isoergonic DeltaG = 0.00 eV and [Q] = 0.05 M, microsecond lifetime (5100 ns) out-quenches 5 ns singlet
    const slowDecay = computeRehmWellerQuenchingKinetics({
      deltaGEv: 0,
      tauNs: 5100,
      quencherConcentrationM: 0.05,
    });
    const fastDecay = computeRehmWellerQuenchingKinetics({
      deltaGEv: 0,
      tauNs: 5,
      quencherConcentrationM: 0.05,
    });
    expect(slowDecay.kqM1S1).toBeCloseTo(fastDecay.kqM1S1, 4);
    expect(slowDecay.quenchingFraction).toBeCloseTo(0.9968, 3);
    expect(fastDecay.quenchingFraction).toBeCloseTo(0.2338, 3);
    expect(slowDecay.quenchingFraction).toBeGreaterThan(4 * fastDecay.quenchingFraction);
  });

  it('screens Dexter triplet energy sensitizers and TBADT direct C(sp3)-H HAT feasibility', () => {
    // Styrene / Ni(II) complex requiring E_T = 57.0 kcal/mol under visible 450 nm blue LEDs
    const sensitizers = matchTripletEnergySensitizers(57.0, {
      irradiationWavelengthNm: 450,
      maxEndergonicKcalMol: 0.5,
    });
    const feasibleSensitizerIds = sensitizers.filter((s) => s.isFeasible).map((s) => s.catalyst.id);
    expect(feasibleSensitizerIds).toContain('[Ir(dF(CF3)ppy)2(dtbbpy)]+'); // 60.1 kcal/mol
    expect(feasibleSensitizerIds).toContain('4CzIPN'); // 59.6 kcal/mol
    expect(feasibleSensitizerIds).toContain('fac-Ir(ppy)3'); // 57.8 kcal/mol
    expect(feasibleSensitizerIds).not.toContain('[Ru(bpy)3]2+'); // 48.9 kcal/mol
    expect(feasibleSensitizerIds).not.toContain('Eosin Y'); // 43.6 kcal/mol

    // Direct HAT with TBADT (~98 kcal/mol ceiling, electrophilic oxo state)
    const cyclohexaneHat = evaluateDirectHatCatalysts(95.5, 'neutral');
    expect(cyclohexaneHat).toHaveLength(1);
    expect(cyclohexaneHat[0]?.catalyst.id).toBe('TBADT');
    expect(cyclohexaneHat[0]?.isFeasible).toBe(true);
    expect(cyclohexaneHat[0]?.bdeMarginKcalMol).toBeCloseTo(2.5, 2);

    // Benzene C(sp2)-H (112.9 kcal/mol) exceeds TBADT ceiling
    const benzeneHat = evaluateDirectHatCatalysts(112.9, 'neutral');
    expect(benzeneHat[0]?.isFeasible).toBe(false);

    // Electron-deficient protic C-H (93 kcal/mol) fails polarity matching with electrophilic *TBADT
    const proticHat = evaluateDirectHatCatalysts(93.0, 'protic');
    expect(proticHat[0]?.polarityMatched).toBe(false);
    expect(proticHat[0]?.isFeasible).toBe(false);
  });

  it('computes redox window envelopes and rejects invalid matcher inputs cleanly', () => {
    const cz = getPhotocatalystById('4CzIPN')!;
    const win = computePhotocatalystRedoxWindow(cz);
    expect(win.reductiveCycleSpanV).toBeCloseTo(2.67, 2); // +1.43 - (-1.24)
    expect(win.oxidativeCycleSpanV).toBeCloseTo(2.67, 2); // +1.49 - (-1.18)
    expect(win.envelopeMinRedV).toBe(-1.24);
    expect(win.envelopeMaxOxV).toBe(1.49);
    expect(win.envelopeTotalSpanV).toBeCloseTo(2.73, 2);
    expect(win.wavelengthEquivalentE00Nm).toBeCloseTo(464.36, 1);

    expect(() => matchPhotoredoxCatalysts({})).toThrow(/requires at least one/);
    expect(() => convertPotentialToSce(Number.NaN)).toThrow(RangeError);
    expect(() => evaluateDirectHatCatalysts(-10)).toThrow(RangeError);
  });
});
