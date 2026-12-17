import { describe, expect, it } from 'vitest';
import {
  KENDRICK_BASE_UNITS,
  analyzeKendrickPolymerSeries,
  computeKendrickMassMetrics,
  computeKendrickPoint,
  parseFormulaExactMass,
  renderKendrickMassDefectSvg,
  resolveKendrickBaseUnit,
  type KmdPeakInput,
} from './kendrickMassDefectPolymer.js';

describe('kendrickMassDefectPolymer HRMS KMD engine', () => {
  it('resolves canonical presets (CH2, CF2, C2H4O, O, Si(CH3)2O), nested formulas, and custom base units', () => {
    expect(KENDRICK_BASE_UNITS.CH2.exactMass).toBeCloseTo(14.01565, 5);
    expect(KENDRICK_BASE_UNITS.CF2.exactMass).toBeCloseTo(49.99681, 5);
    expect(KENDRICK_BASE_UNITS.C2H4O.exactMass).toBeCloseTo(44.02621, 5);
    expect(KENDRICK_BASE_UNITS.O.exactMass).toBeCloseTo(15.99491, 5);
    expect(KENDRICK_BASE_UNITS['Si(CH3)2O'].exactMass).toBeCloseTo(74.01879, 5);

    const siloxaneFormula = parseFormulaExactMass('Si(CH3)2O');
    expect(siloxaneFormula.nominalMass).toBe(74);
    expect(siloxaneFormula.exactMass).toBeCloseTo(74.01879, 5);
    expect(siloxaneFormula.composition).toEqual({ Si: 1, C: 2, H: 6, O: 1 });

    const thfRepeat = resolveKendrickBaseUnit('C4H8O');
    expect(thfRepeat.nominalMass).toBe(72);
    expect(thfRepeat.exactMass).toBeCloseTo(72.05751, 5);

    const customUnit = resolveKendrickBaseUnit({
      name: 'PVDF-CH2CF2',
      exactMass: 64.01246,
    });
    expect(customUnit.nominalMass).toBe(64);
    expect(customUnit.exactMass).toBeCloseTo(64.01246, 5);

    expect(() => parseFormulaExactMass('Si(CH3)2')).not.toThrow();
    expect(() => parseFormulaExactMass('Si(CH3')).toThrow(/parenthesis/i);
    expect(() => resolveKendrickBaseUnit({ exactMass: -10 })).toThrow(RangeError);
  });

  it('computes exact KM, NKM, KMD, KMD (ppt), and Z* across CH2 homologues and sign conventions', () => {
    // Fatty acid ions [C_n H_{2n-1} O2]- (e.g. palmitate C16H31O2- = 255.23240, stearate C18H35O2- = 283.26370)
    const palmitate = computeKendrickMassMetrics(255.2324, 'CH2');
    const stearate = computeKendrickMassMetrics(283.2637, 'CH2');

    expect(palmitate.km).toBeCloseTo(255.2324 * (14 / 14.01565), 6);
    expect(palmitate.nkm).toBe(255);
    expect(stearate.nkm).toBe(283);
    expect(stearate.nkm - palmitate.nkm).toBe(28); // 2 * 14
    expect(palmitate.kmdPpt).toBeCloseTo(stearate.kmdPpt, 4);
    expect(palmitate.zStar).toBe(stearate.zStar);

    const flipped = computeKendrickMassMetrics(255.2324, 'CH2', {
      signConvention: 'KM-NKM',
    });
    expect(flipped.kmdPpt).toBeCloseTo(-palmitate.kmdPpt, 8);
  });

  it('clusters PFAS CF2 homologous series (PFCAs and even-chain PFSAs) while rejecting matrix noise', () => {
    // Series 1: PFCAs [C_n F_{2n-1} O2]- for C4..C10 (m = n * 49.99681 + 12.99196)
    const pfcaPeaks: KmdPeakInput[] = [4, 5, 6, 7, 8, 9, 10].map((n, idx) => ({
      mz: n * 49.99681 + 12.99196 + (idx % 2 === 0 ? 0.0002 : -0.0002),
      intensity: 10000 - Math.abs(n - 8) * 1200,
      label: `PFCA-C${n}`,
    }));

    // Series 2: Even-carbon PFSAs C4 (PFBS), C6 (PFHxS), C8 (PFOS) [F-(CF2)_n-SO3]-
    // Residual F + SO3- = 18.99840 + 79.95682 + 0.00055 = 98.95577 Da
    const pfsaPeaks: KmdPeakInput[] = [4, 6, 8].map((n) => ({
      mz: n * 49.99681 + 98.95577,
      intensity: 4500,
      label: `PFSA-C${n}`,
    }));

    // Random humic matrix background ions
    const noisePeaks: KmdPeakInput[] = [
      { mz: 241.0842, intensity: 900 },
      { mz: 317.1395, intensity: 1100 },
      { mz: 389.2041, intensity: 750 },
      { mz: 463.1128, intensity: 620 },
    ];

    const result = analyzeKendrickPolymerSeries([...pfcaPeaks, ...pfsaPeaks, ...noisePeaks], {
      baseUnit: 'CF2',
      kmdTolerancePpt: 3.0,
      minSeriesLength: 3,
      maxMissingSteps: 2,
    });

    expect(result.summary.totalPeaks).toBe(14);
    expect(result.summary.seriesCount).toBe(2);
    expect(result.summary.clusteredPeaks).toBe(10);
    expect(result.summary.unassignedPeaks).toBe(4);

    const pfcaSeries = result.series[0]!;
    expect(pfcaSeries.memberCount).toBe(7);
    expect(pfcaSeries.members.map((m) => m.degreeOfPolymerization)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(pfcaSeries.endGroupMass).toBeCloseTo(12.99196, 3);
    expect(pfcaSeries.kmdStdDevPpt).toBeLessThan(0.5);
    expect(pfcaSeries.stepIncrement).toBe(1);
    expect(pfcaSeries.missingDegreesOfPolymerization).toEqual([]);

    const pfsaSeries = result.series[1]!;
    expect(pfsaSeries.memberCount).toBe(3);
    expect(pfsaSeries.stepIncrement).toBe(2); // Even-only Δn = 2 lattice
    expect(pfsaSeries.missingDegreesOfPolymerization).toEqual([]);
  });

  it('separates co-existing PEG (C2H4O) end-group series and computes Mn, Mw, PDI, DPn, and DPw', () => {
    const naMass = 22.98922;
    const h2oMass = 18.01056;
    const meohMass = 32.02621; // CH3O-...-H end groups
    const eoMass = KENDRICK_BASE_UNITS.C2H4O.exactMass; // 44.02621

    // Series A: [HO-(C2H4O)_n-H + Na]+ for n = 5..10 with bell-shaped intensity
    const weights = [10, 30, 60, 60, 30, 10];
    const diolPeg: KmdPeakInput[] = [5, 6, 7, 8, 9, 10].map((n, i) => ({
      mz: n * eoMass + h2oMass + naMass,
      intensity: weights[i]! * 100,
    }));

    // Series B: [CH3O-(C2H4O)_n-H + Na]+ for n = 6..9
    const mPeg: KmdPeakInput[] = [6, 7, 8, 9].map((n) => ({
      mz: n * eoMass + meohMass + naMass,
      intensity: 800,
    }));

    const result = analyzeKendrickPolymerSeries([...diolPeg, ...mPeg], {
      baseUnit: 'C2H4O',
      adductMass: naMass,
      kmdTolerancePpt: 2.5,
    });

    expect(result.series.length).toBe(2);

    const diol = result.series[0]!;
    expect(diol.members.map((m) => m.n)).toEqual([5, 6, 7, 8, 9, 10]);
    expect(diol.endGroupMass).toBeCloseTo(h2oMass, 4);
    expect(diol.ionicResidualMass).toBeCloseTo(h2oMass + naMass, 4);
    expect(diol.meanKmdPpt).toBeCloseTo(24.63, 1);

    // Symmetric bell around n = 7.5 => exact DPn = 7.5 and neutral Mn = 7.5 * 44.02621 + 18.01056
    expect(diol.dpN).toBeCloseTo(7.5, 6);
    expect(diol.mn).toBeCloseTo(7.5 * eoMass + h2oMass, 4);
    expect(diol.mw).toBeGreaterThan(diol.mn);
    expect(diol.pdi).toBeGreaterThan(1.0);
    expect(diol.pdi).toBeLessThan(1.05);

    const methoxy = result.series[1]!;
    expect(methoxy.members.map((m) => m.n)).toEqual([6, 7, 8, 9]);
    expect(methoxy.endGroupMass).toBeCloseTo(meohMass, 4);
    expect(methoxy.meanKmdPpt).toBeCloseTo(17.32, 1);
  });

  it('handles cyclic PDMS (Si(CH3)2O) near zero end-group mass without modulo wrap and reports missing oligomers', () => {
    const nh4Mass = 18.03383;
    const dmsMass = KENDRICK_BASE_UNITS['Si(CH3)2O'].exactMass; // 74.01879

    // Cyclic siloxanes D4, D5, D6, D8 (D7 missing), with slight negative & positive sub-mDa jitter
    const jitters = [-0.0003, 0.0002, -0.00025, 0.00015];
    const cyclicSiloxanes: KmdPeakInput[] = [4, 5, 6, 8].map((n, i) => ({
      mz: n * dmsMass + nh4Mass + jitters[i]!,
      intensity: 5000,
      label: `D${n}`,
    }));

    const result = analyzeKendrickPolymerSeries(cyclicSiloxanes, {
      baseUnit: 'Si(CH3)2O',
      adductMass: nh4Mass,
      kmdTolerancePpt: 3.0,
      maxMissingSteps: 2,
    });

    expect(result.series.length).toBe(1);
    const pdms = result.series[0]!;
    expect(pdms.members.map((m) => m.degreeOfPolymerization)).toEqual([4, 5, 6, 8]);
    expect(pdms.endGroupMass).toBeCloseTo(0, 3);
    expect(pdms.stepIncrement).toBe(1);
    expect(pdms.missingDegreesOfPolymerization).toEqual([7]);
  });

  it('clusters oxidation series (O = 15.99491) and multiply-charged (z = 2+) polymer ions', () => {
    // Catechol/terpene oxidation series C10H16 + n*O + H+ (base mass 137.13248 + n * 15.99491)
    const oxPeaks: KmdPeakInput[] = [0, 1, 2, 3, 4].map((nOx) => ({
      mz: 137.13248 + nOx * 15.99491,
      intensity: 2000 - nOx * 250,
    }));

    const oxResult = analyzeKendrickPolymerSeries(oxPeaks, {
      baseUnit: 'O',
      referenceEndGroupMass: 137.13248,
      kmdTolerancePpt: 2.0,
    });
    expect(oxResult.series.length).toBe(1);
    expect(oxResult.series[0]!.members.map((m) => m.n)).toEqual([0, 1, 2, 3, 4]);
    expect(oxResult.series[0]!.endGroupMass).toBeCloseTo(137.13248, 4);

    // Doubly-charged [HO-(C2H4O)_n-H + 2Na]^(2+) for n = 10..13
    const na2 = 2 * 22.98922;
    const doublyChargedPeg: KmdPeakInput[] = [10, 11, 12, 13].map((n) => ({
      mz: (n * 44.02621 + 18.01056 + na2) / 2,
      charge: 2,
      intensity: 3000,
    }));

    const z2Result = analyzeKendrickPolymerSeries(doublyChargedPeg, {
      baseUnit: 'C2H4O',
      adductMass: na2,
    });
    expect(z2Result.series.length).toBe(1);
    expect(z2Result.series[0]!.members.map((m) => m.n)).toEqual([10, 11, 12, 13]);
    expect(z2Result.series[0]!.endGroupMass).toBeCloseTo(18.01056, 4);
  });

  it('prevents false merging of two distinct series sharing identical KMD (0 ppt) at different NKM mod R', () => {
    const rExact = 50.015; // Custom copolymer subunit with nominalMass = 50
    const factorInv = rExact / 50; // Exact mass corresponding to KM = 1.00000 (KMD = 0 ppt!)

    // Series 1 sits at NKM = 50*n + 10 (KMD = 0.00 ppt, nkmMod = 10)
    const seriesA: KmdPeakInput[] = [3, 4, 5, 6].map((n) => ({
      mz: (50 * n + 10) * factorInv,
      intensity: 4000,
    }));

    // Series 2 sits at NKM = 50*n + 27 (ALSO KMD = 0.00 ppt, but nkmMod = 27!)
    const seriesB: KmdPeakInput[] = [3, 4, 5, 6].map((n) => ({
      mz: (50 * n + 27) * factorInv,
      intensity: 2500,
    }));

    const result = analyzeKendrickPolymerSeries([...seriesA, ...seriesB], {
      baseUnit: { name: 'Custom50', exactMass: rExact, nominalMass: 50 },
      kmdTolerancePpt: 5.0,
    });

    expect(result.series.length).toBe(2);
    expect(result.series[0]!.meanKmdPpt).toBeCloseTo(0, 3);
    expect(result.series[1]!.meanKmdPpt).toBeCloseTo(0, 3);
    expect(result.series[0]!.nkmMod).toBe(10);
    expect(result.series[1]!.nkmMod).toBe(27);
  });

  it('clusters oligomers seamlessly across the +/-500 ppt half-integer KM rounding boundary', () => {
    // Construct a CH2 series whose KM values cross 200.500 (e.g. 200.499, 214.500, 228.501, 242.500)
    const ch2 = KENDRICK_BASE_UNITS.CH2;
    const targetKms = [200.499, 214.4996, 228.5005, 242.5011];
    const boundaryPeaks: KmdPeakInput[] = targetKms.map((km) => ({
      mz: km * (ch2.exactMass / ch2.nominalMass),
      intensity: 1500,
    }));

    // Confirm raw points straddle -499 ppt and +499 ppt
    const pt0 = computeKendrickPoint(boundaryPeaks[0]!, 'CH2');
    const pt3 = computeKendrickPoint(boundaryPeaks[3]!, 'CH2');
    expect(pt0.kmdPpt).toBeLessThan(-495);
    expect(pt3.kmdPpt).toBeGreaterThan(495);

    const result = analyzeKendrickPolymerSeries(boundaryPeaks, {
      baseUnit: 'CH2',
      kmdTolerancePpt: 5.0,
    });

    expect(result.series.length).toBe(1);
    expect(result.series[0]!.memberCount).toBe(4);
    expect(result.series[0]!.kmdStdDevPpt).toBeLessThan(1.5);
  });

  it('renders valid deterministic KMD <svg> plots and handles empty or single-peak spectra safely', () => {
    const peaks: KmdPeakInput[] = [4, 5, 6, 7].map((n) => ({
      mz: n * 44.02621 + 40.99978,
      intensity: n * 1000,
    }));
    peaks.push({ mz: 315.1234, intensity: 400 });

    const res = analyzeKendrickPolymerSeries(peaks, {
      baseUnit: 'C2H4O',
      svgOptions: { title: 'PEG <HRMS> & "KMD" Test' },
    });

    expect(res.svg.startsWith('<svg ')).toBe(true);
    expect(res.svg.endsWith('</svg>')).toBe(true);
    expect(res.svg).toContain('PEG &lt;HRMS&gt; &amp; &quot;KMD&quot; Test');
    expect(res.svg).toContain('Nominal Kendrick Mass (NKM)');
    expect(res.svg).toContain('KMD (ppt)');
    expect(res.svg).toContain('data-series-line="series-1"');
    expect(res.svg).toContain('data-series="unassigned"');
    expect(res.svg).not.toContain('NaN');
    expect(res.svg).not.toContain('Infinity');

    // Empty spectrum safety
    const emptyRes = analyzeKendrickPolymerSeries([], { baseUnit: 'CF2' });
    expect(emptyRes.summary.totalPeaks).toBe(0);
    expect(emptyRes.svg).toContain('No peaks to display');
    expect(emptyRes.svg).not.toContain('NaN');

    // Single-peak spectrum safety (zero span on both X and Y)
    const singleRes = analyzeKendrickPolymerSeries([{ mz: 412.9664, intensity: 1000 }], {
      baseUnit: 'CF2',
    });
    const customSvg = renderKendrickMassDefectSvg(singleRes, { width: 500, height: 320 });
    expect(customSvg).toContain('width="500"');
    expect(customSvg).not.toContain('NaN');
    expect(customSvg).not.toContain('Infinity');
  });
});
