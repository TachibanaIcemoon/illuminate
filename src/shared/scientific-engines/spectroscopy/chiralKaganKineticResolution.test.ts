import { describe, expect, it } from 'vitest';
import {
  GAS_CONSTANT_R_J_PER_MOL_K,
  JOULES_PER_THERMOCHEMICAL_CALORIE,
  analyzeChiralPeakAreas,
  computeEyringSelectivityBarrier,
  computeKaganSelectivity,
  computeSpecificRotation,
  eePercentToEnantiomericRatio,
  enantiomericRatioToEePercent,
  invertEyringBarrierToSelectivity,
  predictKaganKineticResolution,
  solveKaganConversionForTargetProductEe,
  solveKaganConversionForTargetSubstrateEe,
} from './chiralKaganKineticResolution.js';

describe('chiralKaganKineticResolution scientific engine', () => {
  it('converts bidirectionally between %ee, e.r., and chiral chromatographic peak areas', () => {
    const er90 = eePercentToEnantiomericRatio(90);
    expect(er90.eeFraction).toBeCloseTo(0.9, 12);
    expect(er90.majorPercent).toBeCloseTo(95, 12);
    expect(er90.minorPercent).toBeCloseTo(5, 12);
    expect(er90.ratioMajorToMinor).toBeCloseTo(19, 12);
    expect(er90.formattedPercentRatio).toBe('95.0:5.0');

    // Scale-invariance across 95:5, 19:1, and 0.95:0.05
    expect(enantiomericRatioToEePercent(95, 5).eePercent).toBeCloseTo(90, 12);
    expect(enantiomericRatioToEePercent(19, 1).eePercent).toBeCloseTo(90, 12);
    expect(enantiomericRatioToEePercent(0.95, 0.05).eePercent).toBeCloseTo(90, 12);

    // Enantiopure & racemic boundaries
    const pure = eePercentToEnantiomericRatio(100);
    expect(pure.ratioMajorToMinor).toBe(Number.POSITIVE_INFINITY);
    expect(pure.formattedPercentRatio).toBe('100.0:0.0');

    const racemic = analyzeChiralPeakAreas(500.0, 500.0);
    expect(racemic.eePercent).toBe(0);
    expect(racemic.majorEnantiomer).toBe('racemic');
    expect(racemic.ratioMajorToMinor).toBeCloseTo(1, 12);

    // Chiral HPLC peak area integration for (S)-enriched peak
    const hplc = analyzeChiralPeakAreas(65, 1235, ['(R)', '(S)']);
    expect(hplc.eePercent).toBeCloseTo(90, 12);
    expect(hplc.signedEePercent).toBeCloseTo(-90, 12);
    expect(hplc.majorEnantiomer).toBe('(S)');
  });

  it('computes Biot specific rotation [alpha]_D^T, ACS citation, %op, and Horeau nonlinear deviation', () => {
    const rotFromMassVol = computeSpecificRotation({
      observedRotationDeg: 1.0625,
      pathLengthCm: 10,
      sampleMassG: 0.025,
      solutionVolumeMl: 2.0,
      temperatureC: 20,
      wavelength: 'D',
      solvent: 'CHCl3',
      referencePureSpecificRotation: 100.0,
      chiralChromatographyEePercent: 78.0,
    });

    expect(rotFromMassVol.pathLengthDm).toBeCloseTo(1.0, 12);
    expect(rotFromMassVol.concentrationGPerMl).toBeCloseTo(0.0125, 12);
    expect(rotFromMassVol.concentrationGPer100Ml).toBeCloseTo(1.25, 12);
    expect(rotFromMassVol.specificRotation).toBeCloseTo(85.0, 12);
    expect(rotFromMassVol.acsFormattedCitation).toBe('[α]D^20 = +85.0 (c 1.25, CHCl3)');
    expect(rotFromMassVol.opticalPurityPercent).toBeCloseTo(85.0, 12);
    expect(rotFromMassVol.horeauDeviationPercent).toBeCloseTo(7.0, 12);
    expect(rotFromMassVol.hasSignificantHoreauEffect).toBe(true);

    // Identical result when specified via ACS c (g / 100 mL) and pathLengthDm
    const rotFromAcsC = computeSpecificRotation({
      observedRotationDeg: -0.425,
      pathLengthDm: 0.5,
      concentrationGPer100Ml: 1.0,
      temperatureC: 25,
    });
    expect(rotFromAcsC.specificRotation).toBeCloseTo(-85.0, 12);
    expect(rotFromAcsC.acsFormattedCitation).toBe('[α]D^25 = -85.0 (c 1.00)');
  });

  it('computes exact Kagan s-factor from (c, ee_substrate) and (c, ee_product)', () => {
    // Analytical benchmark: c = 0.50, ee_S = 0.80 => s = ln(0.10) / ln(0.90) = 21.854345326782834
    const expectedS = Math.log(0.1) / Math.log(0.9);

    const fromSub = computeKaganSelectivity({
      conversion: 0.5,
      eeSubstrate: 0.8,
      temperatureK: 298.15,
    });
    expect(fromSub.mode).toBe('conversion-and-substrate-ee');
    expect(fromSub.sFactor).toBeCloseTo(expectedS, 12);
    expect(fromSub.eeProduct).toBeCloseTo(0.8, 12);
    expect(fromSub.remainingFastSubstrateFraction).toBeCloseTo(0.05, 12);
    expect(fromSub.remainingSlowSubstrateFraction).toBeCloseTo(0.45, 12);
    expect(fromSub.selectivityTier).toBe('good');

    const fromProd = computeKaganSelectivity({
      conversionPercent: 50,
      eeProductPercent: 80,
      temperatureC: 25,
    });
    expect(fromProd.mode).toBe('conversion-and-product-ee');
    expect(fromProd.sFactor).toBeCloseTo(expectedS, 12);
    expect(fromProd.eeSubstratePercent).toBeCloseTo(80, 12);
    expect(fromProd.deltaDeltaGKjPerMol).toBeCloseTo(fromSub.deltaDeltaGKjPerMol, 12);
  });

  it('solves exact conversion c = ee_S / (ee_S + ee_P) from dual chiral traces and audits overdetermined data', () => {
    // Forward generate exact ee_S and ee_P for s = 85 at c = 0.52
    const forward = predictKaganKineticResolution(85, 0.52);

    const dual = computeKaganSelectivity({
      eeSubstrate: forward.eeSubstrate,
      eeProduct: forward.eeProduct,
    });
    expect(dual.mode).toBe('dual-substrate-product-ee');
    expect(dual.conversion).toBeCloseTo(
      forward.eeSubstrate / (forward.eeSubstrate + forward.eeProduct),
      13,
    );
    expect(dual.conversion).toBeCloseTo(0.52, 12);
    expect(dual.sFactor).toBeCloseTo(85, 10);
    expect(dual.selectivityTier).toBe('excellent');

    // Overdetermined mass-balance audit: biased external conversion (0.57 vs true 0.52)
    const audited = computeKaganSelectivity({
      conversion: 0.57,
      eeSubstrate: forward.eeSubstrate,
      eeProduct: forward.eeProduct,
      massBalanceTolerance: 0.02,
    });
    expect(audited.mode).toBe('overdetermined-mass-balance-audit');
    expect(audited.massBalanceAudit).toBeDefined();
    expect(audited.massBalanceAudit!.inferredConversionFromDualEe).toBeCloseTo(0.52, 12);
    expect(audited.massBalanceAudit!.conversionDiscrepancy).toBeCloseTo(0.05, 12);
    expect(audited.massBalanceAudit!.sFromProduct).toBeNull();
    expect(audited.massBalanceAudit!.isMassBalanceConsistent).toBe(false);
    expect(audited.sFactor).toBeCloseTo(85, 10);

    // Consistent external conversion within tolerance (0.522 vs true 0.52)
    const consistentAudit = computeKaganSelectivity({
      conversion: 0.522,
      eeSubstrate: forward.eeSubstrate,
      eeProduct: forward.eeProduct,
      massBalanceTolerance: 0.01,
    });
    expect(consistentAudit.massBalanceAudit!.isMassBalanceConsistent).toBe(true);
    expect(consistentAudit.massBalanceAudit!.sFromSubstrate).not.toBeNull();
    expect(consistentAudit.massBalanceAudit!.sFromProduct).not.toBeNull();
  });

  it('computes Eyring / Curtin-Hammett DeltaDeltaG‡ = R T ln(s) and inverts back to selectivity', () => {
    // At 298.15 K and s = 19 (95:5 e.r., 90% ee in direct asymmetric catalysis)
    const barrier298 = computeEyringSelectivityBarrier(19, { temperatureK: 298.15 });
    const expectedJ = GAS_CONSTANT_R_J_PER_MOL_K * 298.15 * Math.log(19);
    expect(barrier298.deltaDeltaGJPerMol).toBeCloseTo(expectedJ, 10);
    expect(barrier298.deltaDeltaGKjPerMol).toBeCloseTo(expectedJ / 1000, 12);
    expect(barrier298.deltaDeltaGKcalPerMol).toBeCloseTo(
      expectedJ / JOULES_PER_THERMOCHEMICAL_CALORIE,
      12,
    );
    expect(barrier298.equivalentDirectEePercent).toBeCloseTo(90, 12);
    expect(barrier298.equivalentDirectEr.formattedPercentRatio).toBe('95.0:5.0');

    // Cryogenic catalysis at -78 °C (195.15 K): same DeltaDeltaG‡ yields higher selectivity!
    const invertedCryo = invertEyringBarrierToSelectivity(
      barrier298.deltaDeltaGKcalPerMol,
      'kcal/mol',
      { temperatureC: -78 },
    );
    expect(invertedCryo.temperatureK).toBeCloseTo(195.15, 12);
    expect(invertedCryo.selectivityRatio).toBeCloseTo(Math.pow(19, 298.15 / 195.15), 10);

    // Exact round-trip at 298.15 K
    const roundTrip = invertEyringBarrierToSelectivity(barrier298.deltaDeltaGKjPerMol, 'kJ/mol', {
      temperatureK: 298.15,
    });
    expect(roundTrip.selectivityRatio).toBeCloseTo(19, 12);
  });

  it('solves transcendental forward Kagan profiles across wide s and conversion regimes', () => {
    const testGrid: Array<[number, number]> = [
      [3.5, 0.25],
      [15, 0.48],
      [60, 0.53],
      [250, 0.505],
    ];

    for (const [s, c] of testGrid) {
      const pred = predictKaganKineticResolution(s, c);
      expect(pred.recoveredSubstrateMaxYieldPercent).toBeCloseTo(100 * (1 - c), 12);
      expect(pred.productMaxYieldPercent).toBeCloseTo(100 * c, 12);

      // Mass balance (1 - c) * ee_S = c * ee_P
      expect((1 - c) * pred.eeSubstrate).toBeCloseTo(c * pred.eeProduct, 13);

      // Round-trip back through Kagan s-factor formulas
      const checkSub = computeKaganSelectivity({ conversion: c, eeSubstrate: pred.eeSubstrate });
      const checkProd = computeKaganSelectivity({ conversion: c, eeProduct: pred.eeProduct });
      expect(checkSub.sFactor).toBeCloseTo(s, 9);
      expect(checkProd.sFactor).toBeCloseTo(s, 9);
    }
  });

  it('solves required conversion c for target substrate ee and target product ee', () => {
    const s = 50;

    // 1. Conversion needed to recover unreacted substrate in 99.0% ee for s = 50
    const subTarget = solveKaganConversionForTargetSubstrateEe(s, 0.99);
    expect(subTarget.eeSubstratePercent).toBeCloseTo(99.0, 12);
    expect(subTarget.conversion).toBeGreaterThan(0.5);
    expect(subTarget.conversion).toBeLessThan(0.6);
    const verifySub = computeKaganSelectivity({
      conversion: subTarget.conversion,
      eeSubstrate: subTarget.eeSubstrate,
    });
    expect(verifySub.sFactor).toBeCloseTo(s, 10);

    // 2. Conversion at which formed product exhibits 90.0% ee for s = 50 (initial max is 49/51 = 96.08%)
    const prodTarget = solveKaganConversionForTargetProductEe(s, 0.9);
    expect(prodTarget.eeProductPercent).toBeCloseTo(90.0, 12);
    const verifyProd = computeKaganSelectivity({
      conversion: prodTarget.conversion,
      eeProduct: prodTarget.eeProduct,
    });
    expect(verifyProd.sFactor).toBeCloseTo(s, 10);
  });

  it('enforces physical mass-balance ceilings and handles non-selective / ideal limits', () => {
    // Non-selective catalyst (ee_S = 0 at c = 0.40 => s = 1, DeltaDeltaG‡ = 0)
    const nonSelective = computeKaganSelectivity({ conversion: 0.4, eeSubstrate: 0 });
    expect(nonSelective.sFactor).toBe(1);
    expect(nonSelective.deltaDeltaGJPerMol).toBe(0);
    expect(nonSelective.selectivityTier).toBe('non-selective');

    // Ideal selectivity limit (ee_P = 1.0 at c = 0.40 => s = Infinity)
    const ideal = computeKaganSelectivity({ conversion: 0.4, eeProduct: 1.0 });
    expect(ideal.sFactor).toBe(Number.POSITIVE_INFINITY);
    expect(ideal.eeSubstrate).toBeCloseTo(0.4 / 0.6, 12);
    expect(ideal.selectivityTier).toBe('practically-ideal');

    // Mass-balance ceiling violations for racemic starting material
    expect(() => computeKaganSelectivity({ conversion: 0.3, eeSubstrate: 0.8 })).toThrow(
      RangeError,
    );
    expect(() => computeKaganSelectivity({ conversion: 0.6, eeProduct: 0.9 })).toThrow(RangeError);

    // Indeterminate 0/0 conversion when both ee_S = 0 and ee_P = 0 without external conversion
    expect(() => computeKaganSelectivity({ eeSubstrate: 0, eeProduct: 0 })).toThrow(RangeError);

    // Unreachable product ee >= (s - 1)/(s + 1)
    expect(() => solveKaganConversionForTargetProductEe(10, 0.85)).toThrow(RangeError);
  });
});
