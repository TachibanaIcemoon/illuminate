import { describe, expect, it } from 'vitest';
import {
  classifyCombinationIndex,
  computeChengPrusoffKi,
  computeChouTalalayCi,
  computeCompetitiveKi,
  computeIsoeffectiveDose,
  computeUncompetitiveKi,
  evaluate4Pl,
  fitDoseResponse4Pl,
  fitMedianEffect,
  invertDoseResponse4Pl,
  medianEffectParamsFrom4Pl,
  renderDoseResponse4PlSvg,
  type DoseResponsePoint,
  type FourParameterLogisticParams,
} from './doseResponse4PlSynergy.js';

describe('doseResponse4PlSynergy scientific engine', () => {
  it('recovers exact 4PL inhibition parameters (including x=0 vehicle control and absolute IC50)', () => {
    const truth: FourParameterLogisticParams = {
      bottom: 8.5,
      top: 98.2,
      ic50: 42.0,
      hillSlope: -1.35,
    };

    const doses = [0, 0.3, 1, 3, 10, 30, 42, 100, 300, 1000, 3000];
    const points: DoseResponsePoint[] = doses.map((concentration) => ({
      concentration,
      response: evaluate4Pl(concentration, truth),
    }));

    const fit = fitDoseResponse4Pl(points);

    expect(fit.converged).toBe(true);
    expect(fit.direction).toBe('decreasing');
    expect(fit.bottom).toBeCloseTo(truth.bottom, 5);
    expect(fit.top).toBeCloseTo(truth.top, 5);
    expect(fit.ic50).toBeCloseTo(truth.ic50, 4);
    expect(fit.hillSlope).toBeCloseTo(truth.hillSlope, 5);
    expect(fit.hillCoefficient).toBeCloseTo(1.35, 5);
    expect(fit.rSquared).toBeGreaterThan(0.99999999);
    expect(fit.rmse).toBeLessThan(1e-6);

    // Verify absolute IC50 (concentration where Y = 50.0 on 8.5..98.2 range)
    expect(fit.absoluteIc50).not.toBeNull();
    expect(evaluate4Pl(fit.absoluteIc50!, fit)).toBeCloseTo(50.0, 6);
  });

  it('converges accurately on noisy triplicate agonist EC50 data and inverts target responses', () => {
    const truth: FourParameterLogisticParams = {
      bottom: 5.0,
      top: 95.0,
      ic50: 120.0,
      hillSlope: 1.8,
    };

    const doses = [1, 3, 10, 30, 100, 120, 300, 1000, 3000];
    // Deterministic zero-mean symmetric triplicate perturbations
    const offsets = [-1.1, 0.2, 0.9];
    const points: DoseResponsePoint[] = [];
    for (const d of doses) {
      const ideal = evaluate4Pl(d, truth);
      for (const delta of offsets) {
        points.push({ concentration: d, response: ideal + delta });
      }
    }

    const fit = fitDoseResponse4Pl(points);

    expect(fit.converged).toBe(true);
    expect(fit.direction).toBe('increasing');
    expect(fit.bottom).toBeCloseTo(truth.bottom, 0);
    expect(fit.top).toBeCloseTo(truth.top, 0);
    expect(fit.ec50).toBeCloseTo(truth.ic50, 0);
    expect(fit.hillSlope).toBeCloseTo(truth.hillSlope, 1);
    expect(fit.rSquared).toBeGreaterThan(0.998);
    expect(fit.standardErrors).not.toBeNull();
    expect(fit.standardErrors!.log10Ic50).toBeLessThan(0.05);

    const ec80 = invertDoseResponse4Pl(5 + 0.8 * (95 - 5), fit);
    expect(ec80).not.toBeNull();
    expect(evaluate4Pl(ec80!, fit)).toBeCloseTo(77.0, 5);
  });

  it('handles both steep cooperative (|h|=3.6) and shallow (|h|=0.55) sigmoids across picomolar scales', () => {
    const steepTruth: FourParameterLogisticParams = {
      bottom: 2.0,
      top: 100.0,
      ic50: 2.5e-9, // 2.5 nM in Molar units
      hillSlope: -3.6,
    };
    const shallowTruth: FourParameterLogisticParams = {
      bottom: 0.0,
      top: 100.0,
      ic50: 1.5e-6, // 1.5 uM in Molar units
      hillSlope: 0.55,
    };

    const steepDoses = [1e-11, 1e-10, 5e-10, 1e-9, 2e-9, 3e-9, 5e-9, 1e-8, 1e-7];
    const shallowDoses = [1e-9, 1e-8, 1e-7, 5e-7, 1.5e-6, 5e-6, 2e-5, 1e-4, 1e-3];

    const steepFit = fitDoseResponse4Pl(
      steepDoses.map((c) => ({ concentration: c, response: evaluate4Pl(c, steepTruth) }))
    );
    const shallowFit = fitDoseResponse4Pl(
      shallowDoses.map((c) => ({ concentration: c, response: evaluate4Pl(c, shallowTruth) }))
    );

    expect(steepFit.log10Ic50).toBeCloseTo(Math.log10(2.5e-9), 4);
    expect(steepFit.hillSlope).toBeCloseTo(-3.6, 3);
    expect(steepFit.rSquared).toBeGreaterThan(0.999999);

    expect(shallowFit.log10Ic50).toBeCloseTo(Math.log10(1.5e-6), 4);
    expect(shallowFit.hillSlope).toBeCloseTo(0.55, 3);
    expect(shallowFit.rSquared).toBeGreaterThan(0.999999);
  });

  it('computes exact Cheng-Prusoff Ki for competitive, uncompetitive, noncompetitive, and mixed mechanisms', () => {
    // Competitive: [S] = 3 * Km => Ki = IC50 / (1 + 3) = IC50 / 4
    const comp = computeChengPrusoffKi({
      ic50: 80,
      substrateConcentration: 150,
      km: 50,
      mechanism: 'competitive',
    });
    expect(comp.ki).toBeCloseTo(20, 8);
    expect(comp.kiPrime).toBeNull();
    expect(comp.ic50ToKiRatio).toBeCloseTo(4, 8);
    expect(comp.substrateOccupancyFraction).toBeCloseTo(0.75, 8);
    expect(computeCompetitiveKi(80, 150, 50)).toBeCloseTo(20, 8);

    // Uncompetitive: [S] = Km / 3 => Ki = IC50 / (1 + 3) = IC50 / 4
    const uncomp = computeChengPrusoffKi({
      ic50: 80,
      substrateConcentration: 25,
      km: 75,
      mechanism: 'uncompetitive',
    });
    expect(uncomp.ki).toBeCloseTo(20, 8);
    expect(uncomp.kiPrime).toBeCloseTo(20, 8);
    expect(computeUncompetitiveKi(80, 25, 75)).toBeCloseTo(20, 8);

    // At [S] === Km, competitive and uncompetitive both yield IC50 / 2
    expect(computeCompetitiveKi(100, 40, 40)).toBeCloseTo(50, 8);
    expect(computeUncompetitiveKi(100, 40, 40)).toBeCloseTo(50, 8);

    // Pure noncompetitive: Ki === IC50; Mixed with alpha = 1 reduces to noncompetitive
    const noncomp = computeChengPrusoffKi({
      ic50: 64,
      substrateConcentration: 200,
      km: 50,
      mechanism: 'noncompetitive',
    });
    const mixedAlpha1 = computeChengPrusoffKi({
      ic50: 64,
      substrateConcentration: 200,
      km: 50,
      mechanism: 'mixed',
      alpha: 1,
    });
    expect(noncomp.ki).toBeCloseTo(64, 8);
    expect(mixedAlpha1.ki).toBeCloseTo(64, 8);
  });

  it('fits Chou median-effect parameters and verifies CI = 1.0 (additive) for Loewe sham combinations', () => {
    const dmTrue = 25.0;
    const mTrue = 1.4;
    const doses = [5, 10, 25, 50, 100];
    const mePoints = doses.map((dose) => {
      const ratio = Math.pow(dose / dmTrue, mTrue);
      return {
        dose,
        fractionAffected: ratio / (1 + ratio),
      };
    });

    const fit = fitMedianEffect(mePoints);
    expect(fit.dm).toBeCloseTo(dmTrue, 6);
    expect(fit.m).toBeCloseTo(mTrue, 6);
    expect(fit.r).toBeCloseTo(1, 8);

    // Sham combination of a drug with itself at 35:65 split across multiple effect levels must give CI === 1
    for (const fa of [0.2, 0.5, 0.75, 0.9]) {
      const totalIsoDose = computeIsoeffectiveDose(fit, fa);
      const res = computeChouTalalayCi({
        drug1: fit,
        drug2: fit,
        dose1: 0.35 * totalIsoDose,
        dose2: 0.65 * totalIsoDose,
        fractionAffected: fa,
      });
      expect(res.ci).toBeCloseTo(1.0, 10);
      expect(res.interaction).toBe('additive');
      expect(1 / res.dri1 + 1 / res.dri2).toBeCloseTo(res.ci, 10);
    }
  });

  it('distinguishes Chou-Talalay synergy (CI < 1) and antagonism (CI > 1) and supports non-exclusive mode', () => {
    const drug1 = { dm: 10, m: 1.0 }; // at fa = 0.8 => Dx1 = 10 * (0.8 / 0.2)^1 = 40
    const drug2 = { dm: 20, m: 2.0 }; // at fa = 0.8 => Dx2 = 20 * (4)^0.5 = 40

    // Strong synergy: D1 = 6, D2 = 6 achieves fa = 0.8 => CI = 6/40 + 6/40 = 0.30
    const synergy = computeChouTalalayCi({
      drug1,
      drug2,
      dose1: 6,
      dose2: 6,
      fractionAffected: 0.8,
    });
    expect(synergy.dx1).toBeCloseTo(40, 8);
    expect(synergy.dx2).toBeCloseTo(40, 8);
    expect(synergy.ci).toBeCloseTo(0.3, 8);
    expect(synergy.interaction).toBe('synergy');
    expect(synergy.dri1).toBeCloseTo(40 / 6, 8);

    // Antagonism: D1 = 30, D2 = 36 achieves fa = 0.8 => CI = 30/40 + 36/40 = 1.65
    const antagonism = computeChouTalalayCi({
      drug1,
      drug2,
      dose1: 30,
      dose2: 36,
      fractionAffected: 0.8,
    });
    expect(antagonism.ci).toBeCloseTo(1.65, 8);
    expect(antagonism.interaction).toBe('antagonism');
    expect(antagonism.chouGrade).toBe('Antagonism');

    // Mutually non-exclusive adds (D1/Dx1)*(D2/Dx2) = 0.15 * 0.15 = 0.0225
    const nonExcl = computeChouTalalayCi({
      drug1,
      drug2,
      dose1: 6,
      dose2: 6,
      fractionAffected: 0.8,
      exclusivity: 'mutually-non-exclusive',
    });
    expect(nonExcl.ci).toBeCloseTo(0.3225, 8);
    expect(classifyCombinationIndex(0.05).chouGrade).toBe('Very strong synergism');
  });

  it('bridges fitted 4PL single-agent curves directly into Chou-Talalay CI analysis', () => {
    const paramsA: FourParameterLogisticParams = {
      bottom: 0,
      top: 100,
      ic50: 15,
      hillSlope: 1.2,
    };
    const paramsB: FourParameterLogisticParams = {
      bottom: 0,
      top: 100,
      ic50: 45,
      hillSlope: 1.5,
    };
    const doses = [1, 3, 10, 15, 30, 45, 100, 300];
    const fitA = fitDoseResponse4Pl(
      doses.map((c) => ({ concentration: c, response: evaluate4Pl(c, paramsA) }))
    );
    const fitB = fitDoseResponse4Pl(
      doses.map((c) => ({ concentration: c, response: evaluate4Pl(c, paramsB) }))
    );

    const ciResult = computeChouTalalayCi({
      drug1: medianEffectParamsFrom4Pl(fitA),
      drug2: medianEffectParamsFrom4Pl(fitB),
      dose1: 3, // alone IC50 = 15 => 3/15 = 0.2
      dose2: 9, // alone IC50 = 45 => 9/45 = 0.2
      fractionAffected: 0.5, // 50% combined inhibition => CI = 0.40
    });

    expect(ciResult.ci).toBeCloseTo(0.4, 4);
    expect(ciResult.interaction).toBe('synergy');
  });

  it('renders valid standalone <svg> curves with log-dose ticks, vehicle break, IC50 guides, and XML escaping', () => {
    const params: FourParameterLogisticParams = {
      bottom: 5,
      top: 98,
      ic50: 25,
      hillSlope: -1.1,
    };
    const pts: DoseResponsePoint[] = [0, 1, 5, 25, 100, 500].map((c) => ({
      concentration: c,
      response: evaluate4Pl(c, params),
    }));
    const fit = fitDoseResponse4Pl(pts);

    const svg = renderDoseResponse4PlSvg(fit, pts, {
      title: 'Kinase <Inhibitor> & Control',
      concentrationUnit: 'nM',
      yAxisLabel: '% Residual Activity',
    });

    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith('</svg>')).toBe(true);
    expect(svg).toContain('Kinase &lt;Inhibitor&gt; &amp; Control');
    expect(svg).toContain('Concentration (nM)');
    expect(svg).toContain('IC50=25 nM');
    expect(svg).toContain('<path d="M ');
    expect(svg).toContain('stroke-dasharray="4 3"');

    // Multi-series overlay mode
    const multiSvg = renderDoseResponse4PlSvg([
      { label: 'Compound A', fit, points: pts },
      { label: 'Compound B', fit: { bottom: 0, top: 100, ic50: 120, hillSlope: -1.4 } },
    ]);
    expect(multiSvg).toContain('Compound A');
    expect(multiSvg).toContain('Compound B');
  });

  it('rejects invalid inputs with clear deterministic errors', () => {
    expect(() =>
      fitDoseResponse4Pl([
        { concentration: 1, response: 90 },
        { concentration: 10, response: 50 },
        { concentration: 100, response: 10 },
      ])
    ).toThrow(/at least 4/);

    expect(() =>
      fitDoseResponse4Pl([
        { concentration: -1, response: 90 },
        { concentration: 1, response: 80 },
        { concentration: 10, response: 50 },
        { concentration: 100, response: 10 },
      ])
    ).toThrow(/concentration/i);

    expect(() =>
      computeChengPrusoffKi({
        ic50: 10,
        substrateConcentration: 0,
        km: 5,
        mechanism: 'uncompetitive',
      })
    ).toThrow(/substrateConcentration > 0/);

    expect(() =>
      computeChouTalalayCi({
        drug1: { dm: 10, m: 1 },
        drug2: { dm: 20, m: 1 },
        dose1: 5,
        dose2: 5,
        fractionAffected: 1.0,
      })
    ).toThrow(/strictly in \(0, 1\)/);
  });
});
