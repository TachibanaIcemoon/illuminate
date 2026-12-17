import { describe, it, expect } from 'vitest';
import {
  MOVING_RANGE_D2,
  MOVING_RANGE_D4,
  computeC4Factor,
  computeShewhartControlLimits,
  computeEwmaSeries,
  computeTabularCusum,
  evaluateWesternElectricRules,
  analyzeShewhartEwmaQcChart,
} from './shewhartEwmaQcChart.js';

describe('shewhartEwmaQcChart — Analytical Instrument QC (Shewhart, EWMA, CUSUM & Western Electric)', () => {
  it('computes exact Shewhart limits, c4 unbiasing factors, moving-range d2 estimates, and Phase I baseline locks', () => {
    expect(computeC4Factor(2)).toBeCloseTo(Math.sqrt(2 / Math.PI), 12);
    expect(computeC4Factor(3)).toBeCloseTo(Math.sqrt(Math.PI) / 2, 12);
    expect(computeC4Factor(4)).toBeCloseTo(Math.sqrt(8 / (3 * Math.PI)), 12);
    expect(computeC4Factor(25)).toBeCloseTo(0.9896403756, 9);

    const calibration = [98, 99, 100, 101, 102];
    const expectedSampleSd = Math.sqrt(2.5);

    const sampleLimits = computeShewhartControlLimits(calibration);
    expect(sampleLimits.centerLine).toBeCloseTo(100, 12);
    expect(sampleLimits.sigma).toBeCloseTo(expectedSampleSd, 12);
    expect(sampleLimits.upperWarningLimit).toBeCloseTo(100 + 2 * expectedSampleSd, 12);
    expect(sampleLimits.lowerWarningLimit).toBeCloseTo(100 - 2 * expectedSampleSd, 12);
    expect(sampleLimits.upperActionLimit).toBeCloseTo(100 + 3 * expectedSampleSd, 12);
    expect(sampleLimits.lowerActionLimit).toBeCloseTo(100 - 3 * expectedSampleSd, 12);
    expect(sampleLimits.movingRangeCenterLine).toBeCloseTo(1.0, 12);
    expect(sampleLimits.movingRangeUcl).toBeCloseTo(MOVING_RANGE_D4 * 1.0, 12);

    const mrLimits = computeShewhartControlLimits(calibration, { sdEstimator: 'moving-range' });
    expect(mrLimits.sigma).toBeCloseTo(1.0 / MOVING_RANGE_D2, 12);

    const unbiasedLimits = computeShewhartControlLimits(calibration, { sdEstimator: 'unbiased-sample' });
    expect(unbiasedLimits.sigma).toBeCloseTo(expectedSampleSd / computeC4Factor(5), 12);

    // Phase I baselineCount locks limits to leading 5 runs even when run 6 spikes
    const withOutlier = [...calibration, 125];
    const lockedLimits = computeShewhartControlLimits(withOutlier, { baselineCount: 5 });
    expect(lockedLimits.centerLine).toBeCloseTo(100, 12);
    expect(lockedLimits.sigma).toBeCloseTo(expectedSampleSd, 12);
  });

  it('matches Montgomery Ch. 9.2 exact time-varying and asymptotic EWMA recurrence and lambda=1 Shewhart identity', () => {
    const { config, points } = computeEwmaSeries([9.45, 7.99, 9.29, 11.66], 10.0, 1.0, {
      lambda: 0.2,
      L: 2.7,
    });

    // Asymptotic sigma = 1 * sqrt(0.2 / 1.8) = 1/3
    expect(config.asymptoticSigma).toBeCloseTo(1 / 3, 12);
    expect(config.asymptoticUcl).toBeCloseTo(10.9, 12);
    expect(config.asymptoticLcl).toBeCloseTo(9.1, 12);

    // t = 1: Z_1 = 0.2 * 9.45 + 0.8 * 10 = 9.89, sigma_Z1 = sqrt((1/9) * (1 - 0.64)) = 0.2
    expect(points[0]!.ewma).toBeCloseTo(9.89, 12);
    expect(points[0]!.sigmaEwma).toBeCloseTo(0.2, 12);
    expect(points[0]!.ucl).toBeCloseTo(10.54, 12);
    expect(points[0]!.lcl).toBeCloseTo(9.46, 12);
    expect(points[0]!.outOfControl).toBe(false);

    // t = 2: Z_2 = 0.2 * 7.99 + 0.8 * 9.89 = 9.51, sigma_Z2 = sqrt((1/9) * (1 - 0.8^4)) = sqrt(0.0656)
    expect(points[1]!.ewma).toBeCloseTo(9.51, 12);
    expect(points[1]!.sigmaEwma).toBeCloseTo(Math.sqrt(0.0656), 12);

    // Identity: when lambda = 1 and L = 3, EWMA equals Shewhart Individuals chart
    const raw = [100.5, 97.2, 103.4];
    const identity = computeEwmaSeries(raw, 100, 1.0, { lambda: 1.0, L: 3.0 });
    for (let i = 0; i < raw.length; i++) {
      expect(identity.points[i]!.ewma).toBeCloseTo(raw[i]!, 12);
      expect(identity.points[i]!.ucl).toBeCloseTo(103.0, 12);
      expect(identity.points[i]!.lcl).toBeCloseTo(97.0, 12);
    }
    expect(identity.points[2]!.outOfControl).toBe(true);
    expect(identity.points[2]!.side).toBe('upper');
  });

  it('detects subtle +1.0s sustained calibration drift via EWMA before any Shewhart 1_3s, 2_2s, R_4s, or 4_1s rule fires', () => {
    // 7 runs right at +1.0s (z = 1.0 does not exceed +1s, < 8 runs so 8_x has not fired yet)
    // With lambda = 0.25, L = 2.5: Z_t = 100 + (1 - 0.75^t), asymptotic UCL = 100 + 2.5 * sqrt(0.25 / 1.75) = 100.944911
    const drifted = Array.from({ length: 7 }, () => 101.0);
    const result = analyzeShewhartEwmaQcChart(drifted, {
      targetMean: 100.0,
      targetSd: 1.0,
      ewmaLambda: 0.25,
      ewmaL: 2.3,
      cusumH: 10.0, // disable CUSUM trigger in this window to isolate EWMA detection
    });

    expect(result.violations).toHaveLength(0);
    expect(result.summary.shewhartOutOfControlIndices).toEqual([]);
    expect(result.summary.cusumOutOfControlIndices).toEqual([]);

    // At t = 7 (index 6): Z_7 = 100 + (1 - 0.75^7) = 100.866516, exact UCL_7 = 100 + 2.3 * sqrt((1/7)*(1 - 0.75^14)) = 100.861536
    expect(result.ewma[6]!.ewma).toBeCloseTo(100 + (1 - Math.pow(0.75, 7)), 10);
    expect(result.ewma[6]!.outOfControl).toBe(true);
    expect(result.ewma[6]!.side).toBe('upper');
    expect(result.summary.ewmaOutOfControlIndices).toContain(6);
    expect(result.summary.overallStatus).toBe('out-of-control');
  });

  it('computes Tabular CUSUM upper/lower drift alarms, exact shift-onset index, shifted-mean estimate, and FIR headstart', () => {
    // CL = 100, sigma = 2.0, k = 0.5 (K = 1.0), h = 4.0 (H = 8.0)
    // Runs 0..2 in control; Runs 3..6 shifted upward to 104.0 (+2s)
    const series = [100.0, 99.6, 100.4, 104.0, 104.0, 104.0, 104.0];
    const { points } = computeTabularCusum(series, 100.0, 2.0, { k: 0.5, h: 4.0 });

    expect(points[2]!.cPlus).toBe(0);
    expect(points[3]!.cPlus).toBeCloseTo(3.0, 12);
    expect(points[3]!.nPlus).toBe(1);
    expect(points[4]!.cPlus).toBeCloseTo(6.0, 12);
    expect(points[4]!.nPlus).toBe(2);
    expect(points[4]!.upperAlert).toBe(false);

    // At index 5 (Run 6): C+ = 9.0 > H = 8.0, nPlus = 3 => onset = 5 - 3 + 1 = 3, shiftedMean = 100 + 1 + 9/3 = 104.0
    expect(points[5]!.cPlus).toBeCloseTo(9.0, 12);
    expect(points[5]!.sPlus).toBeCloseTo(4.5, 12);
    expect(points[5]!.upperAlert).toBe(true);
    expect(points[5]!.estimatedShiftOnsetIndex).toBe(3);
    expect(points[5]!.estimatedShiftedMean).toBeCloseTo(104.0, 12);

    // Downward shift with Fast Initial Response (FIR) headstart = 2.0 sigma (C0- = 4.0)
    const downward = [96.0, 96.0];
    const fir = computeTabularCusum(downward, 100.0, 2.0, { k: 0.5, h: 4.0, headstart: 2.0 });
    expect(fir.points[0]!.cMinus).toBeCloseTo(7.0, 12);
    expect(fir.points[0]!.lowerAlert).toBe(false);
    expect(fir.points[1]!.cMinus).toBeCloseTo(10.0, 12);
    expect(fir.points[1]!.lowerAlert).toBe(true);
  });

  it('flags 1_3s accurately while protecting exact IEEE-754 ±3s boundary values and classifying ±2s warnings', () => {
    // Note: in IEEE-754, 0.1 + 3 * 0.2 === 0.7000000000000001 -> naive (x - 0.1) / 0.2 > 3 would falsely fire!
    const cl = 0.1;
    const sd = 0.2;
    const exactPlus3s = cl + 3 * sd;
    const exactMinus3s = cl - 3 * sd;
    const warning24s = cl + 2.4 * sd;
    const beyondPlus3s = cl + 3.05 * sd;
    const beyondMinus3s = cl - 3.1 * sd;

    const result = analyzeShewhartEwmaQcChart(
      [cl, exactPlus3s, cl, exactMinus3s, cl, warning24s, cl, beyondPlus3s, cl, beyondMinus3s],
      {
        targetMean: cl,
        targetSd: sd,
        ewmaLambda: 0.05, // keep EWMA calm on isolated alternating spikes
        cusumH: 10.0,
      },
    );

    expect(result.points[1]!.violatedRules).toEqual([]);
    expect(result.points[1]!.status).toBe('warning'); // |z| = 3 > 2s warning, not > 3s action
    expect(result.points[3]!.violatedRules).toEqual([]);

    expect(result.points[5]!.zone).toBe('A');
    expect(result.points[5]!.warning2s).toBe(true);
    expect(result.points[5]!.action3s).toBe(false);
    expect(result.points[5]!.status).toBe('warning');

    expect(result.points[7]!.violatedRules).toEqual(['1_3s']);
    expect(result.points[7]!.zone).toBe('beyond-3s');
    expect(result.points[9]!.violatedRules).toEqual(['1_3s']);
    expect(result.summary.ruleViolationCounts['1_3s']).toBe(2);
  });

  it('distinguishes same-side 2_2s systematic bias from opposite-side R_4s random precision swings', () => {
    // z-scores: [0, 2.2, 2.3, 0, 2.2, -2.1, 0, 2.5, -1.7]
    const zScores = [0, 2.2, 2.3, 0, 2.2, -2.1, 0, 2.5, -1.7];
    const violations = evaluateWesternElectricRules(zScores);

    const v22s = violations.filter((v) => v.rule === '2_2s');
    expect(v22s).toHaveLength(1);
    expect(v22s[0]!.triggerIndex).toBe(2);
    expect(v22s[0]!.side).toBe('upper');
    expect(v22s[0]!.involvedIndices).toEqual([1, 2]);

    // Indices (4 -> 5) have |Δz| = 4.3 > 4 (opposite ±2s), and (7 -> 8) have |Δz| = 4.2 > 4
    const vR4s = violations.filter((v) => v.rule === 'R_4s');
    expect(vR4s.map((v) => v.triggerIndex)).toEqual([5, 8]);

    // With strict opposite-2s gating, (7 -> 8) where z_8 = -1.7 is excluded, leaving only index 5
    const strictViolations = evaluateWesternElectricRules(zScores, ['2_2s', 'R_4s'], {
      r4sRequireOpposite2s: true,
    });
    expect(strictViolations.filter((v) => v.rule === 'R_4s').map((v) => v.triggerIndex)).toEqual([5]);
  });

  it('flags 4_1s and 8_x multi-point drift rules as well as extended Nelson 6_trend and 2of3_2s rules', () => {
    // 4 consecutive runs below -1s triggers 4_1s at index 3
    const z41s = [0.1, -1.2, -1.15, -1.3, -1.1, 0.2];
    const v41s = evaluateWesternElectricRules(z41s);
    expect(v41s).toHaveLength(1);
    expect(v41s[0]!.rule).toBe('4_1s');
    expect(v41s[0]!.triggerIndex).toBe(4);
    expect(v41s[0]!.side).toBe('lower');
    expect(v41s[0]!.involvedIndices).toEqual([1, 2, 3, 4]);

    // 8 consecutive runs slightly above CL (+0.3s, inside Zone C) triggers 8_x at index 7;
    // whereas an exact 0 on the center line breaks the streak
    const z8xBroken = [0.3, 0.4, 0.25, 0.0, 0.3, 0.35, 0.2, 0.4];
    expect(evaluateWesternElectricRules(z8xBroken)).toHaveLength(0);

    const z8xHit = [0.3, 0.4, 0.25, 0.15, 0.3, 0.35, 0.2, 0.4];
    const v8x = evaluateWesternElectricRules(z8xHit);
    expect(v8x).toHaveLength(1);
    expect(v8x[0]!.rule).toBe('8_x');
    expect(v8x[0]!.triggerIndex).toBe(7);
    expect(v8x[0]!.side).toBe('upper');

    // Extended Nelson 6_trend & Western Electric 2of3_2s
    const zExtended = [-0.5, -0.3, -0.1, 0.2, 0.5, 0.9, 2.3, 0.4, 2.4];
    const vExt = evaluateWesternElectricRules(zExtended, ['6_trend', '2of3_2s']);
    expect(vExt.find((v) => v.rule === '6_trend')?.triggerIndex).toBe(5);
    expect(vExt.find((v) => v.rule === '2of3_2s')?.triggerIndex).toBe(8);
  });

  it('computes CRM analytical bias%, %RSD, and preserves structured instrument QC run metadata', () => {
    const runs = [
      { id: 'HPLC-01', label: 'Std-1', batchId: 'B1', timestamp: '2026-03-01T08:00:00Z', value: 50.2 },
      { id: 'HPLC-02', label: 'Std-2', batchId: 'B1', timestamp: '2026-03-01T09:00:00Z', value: 50.4 },
      { id: 'HPLC-03', label: 'Std-3', batchId: 'B2', timestamp: '2026-03-01T10:00:00Z', value: 50.6 },
      { id: 'HPLC-04', label: 'Std-4', batchId: 'B2', timestamp: '2026-03-01T11:00:00Z', value: 50.8 },
    ];

    const res = analyzeShewhartEwmaQcChart(runs, {
      targetMean: 50.0,
      targetSd: 0.5,
      certifiedValue: 50.0,
    });

    expect(res.points[2]!.id).toBe('HPLC-03');
    expect(res.points[2]!.batchId).toBe('B2');
    expect(res.summary.sampleMean).toBeCloseTo(50.5, 12);
    expect(res.summary.bias).toBeCloseTo(0.5, 12);
    expect(res.summary.biasPercent).toBeCloseTo(1.0, 12);
    expect(res.summary.rsdPercent).toBeCloseTo((Math.sqrt(0.2 / 3) / 50.5) * 100, 10);
    expect(res.summary.overallStatus).toBe('in-control');
  });

  it('renders valid XML-escaped QC <svg> charts (including n=1 edge case) and validates invalid inputs', () => {
    const res = analyzeShewhartEwmaQcChart([100.1, 99.8, 102.3, 103.6], {
      targetMean: 100.0,
      targetSd: 1.0,
      svgOptions: {
        title: 'ICP-MS <Pb> & "CRM" QC',
        unit: 'ug/L',
      },
    });

    expect(res.svg.startsWith('<svg ')).toBe(true);
    expect(res.svg.endsWith('</svg>')).toBe(true);
    expect(res.svg).toContain('ICP-MS &lt;Pb&gt; &amp; &quot;CRM&quot; QC');
    expect(res.svg).toContain('Response (ug/L)');
    expect(res.svg).toContain('CUSUM (C+ / -C-)');
    expect(res.svg).toContain('OUT OF CONTROL');
    expect(res.svg).toContain('data-rules="1_3s,2_2s"');
    expect(res.svg).toContain('1_3s+2_2s');
    expect(res.svg).not.toContain('NaN');
    expect(res.svg).not.toContain('Infinity');

    // Single-point Phase II chart (n = 1) must render valid finite coordinates without 0/0 NaN
    const single = analyzeShewhartEwmaQcChart([100.2], {
      targetMean: 100.0,
      targetSd: 0.5,
      svgOptions: { showCusumPanel: false },
    });
    expect(single.svg).not.toContain('NaN');
    expect(single.svg).not.toContain('CUSUM (C+ / -C-)');

    // Defensive validation checks
    expect(() => analyzeShewhartEwmaQcChart([])).toThrow(RangeError);
    expect(() => analyzeShewhartEwmaQcChart([100, Number.NaN])).toThrow(RangeError);
    expect(() => analyzeShewhartEwmaQcChart([100, 100, 100])).toThrow(RangeError);
    expect(() => analyzeShewhartEwmaQcChart([100, 101], { targetSd: -1 })).toThrow(RangeError);
    expect(() => analyzeShewhartEwmaQcChart([100, 101], { ewmaLambda: 0 })).toThrow(RangeError);
    expect(() => analyzeShewhartEwmaQcChart([100, 101], { cusumH: 0 })).toThrow(RangeError);
  });
});
