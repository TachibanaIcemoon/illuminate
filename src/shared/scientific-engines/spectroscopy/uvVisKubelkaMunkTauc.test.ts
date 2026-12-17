import { describe, expect, it } from 'vitest';
import {
  HC_EV_NM,
  analyzeUvVisKubelkaMunkTauc,
  fitTaucBandGap,
  kubelkaMunkFromReflectance,
  photonEvToWavelengthNm,
  reflectanceFromKubelkaMunk,
  wavelengthNmToEv,
  type UvVisDrsPoint,
} from './uvVisKubelkaMunkTauc.js';

describe('uvVisKubelkaMunkTauc analytical spectroscopy engine', () => {
  it('computes exact Kubelka-Munk F(R), inverse %R round-trips, and CODATA hv <-> nm conversions', () => {
    expect(kubelkaMunkFromReflectance(100)).toBeCloseTo(0, 12);
    expect(kubelkaMunkFromReflectance(50)).toBeCloseTo(0.25, 12);
    expect(kubelkaMunkFromReflectance(20)).toBeCloseTo(1.6, 12);
    expect(kubelkaMunkFromReflectance(10)).toBeCloseTo(4.05, 12);
    expect(kubelkaMunkFromReflectance(0.5, { unit: 'fraction' })).toBeCloseTo(0.25, 12);
    expect(kubelkaMunkFromReflectance(102.4, { clampOvershoot: true })).toBe(0);

    for (const rPct of [99.5, 82.3, 50, 18.4, 3.2, 0.25]) {
      const fr = kubelkaMunkFromReflectance(rPct);
      expect(reflectanceFromKubelkaMunk(fr)).toBeCloseTo(rPct, 10);
      expect(reflectanceFromKubelkaMunk(fr, 'fraction')).toBeCloseTo(rPct / 100, 12);
    }

    expect(HC_EV_NM).toBeCloseTo(1239.841984332, 9);
    const ev400 = wavelengthNmToEv(400);
    expect(ev400).toBeCloseTo(3.09960496, 7);
    expect(photonEvToWavelengthNm(ev400)).toBeCloseTo(400, 10);
  });

  it('accurately extracts direct allowed optical band gap (gamma = 0.5, ZnO Eg = 3.26 eV)', () => {
    const trueEgEv = 3.26;
    const slopeScale = 6.5; // (F(R)*hv)^2 = 42.25 * (hv - 3.26)
    const minReflectancePct = 5.0;
    const maxFr = kubelkaMunkFromReflectance(minReflectancePct);

    const spectrum: UvVisDrsPoint[] = [];
    for (let lambdaNm = 300; lambdaNm <= 680; lambdaNm += 4) {
      const hv = wavelengthNmToEv(lambdaNm);
      const frRaw = hv > trueEgEv ? (slopeScale * Math.sqrt(hv - trueEgEv)) / hv : 0;
      const fr = Math.min(maxFr, frRaw);
      spectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const fit = fitTaucBandGap(spectrum, { transition: 'direct' });
    expect(fit.gamma).toBe(0.5);
    expect(fit.taucExponent).toBe(2);
    expect(fit.transitionType).toBe('direct');
    expect(fit.bandGapEv).toBeCloseTo(trueEgEv, 2);
    expect(Math.abs(fit.bandGapEv - trueEgEv)).toBeLessThan(0.005);
    expect(fit.absorptionEdgeNm).toBeCloseTo(HC_EV_NM / trueEgEv, 1);
    expect(fit.tangentFit.rSquared).toBeGreaterThan(0.9999);
    expect(fit.tangentFit.slope).toBeCloseTo(slopeScale * slopeScale, 1);
  });

  it('accurately extracts indirect allowed optical band gap (gamma = 2, anatase TiO2 Eg = 3.20 eV)', () => {
    const trueEgEv = 3.20;
    const sqrtCoeff = 5.2; // (F(R)*hv)^(1/2) = 5.2 * (hv - 3.20)
    const maxFr = kubelkaMunkFromReflectance(6.0);

    const spectrum: UvVisDrsPoint[] = [];
    for (let lambdaNm = 310; lambdaNm <= 700; lambdaNm += 4) {
      const hv = wavelengthNmToEv(lambdaNm);
      const taucHalf = hv > trueEgEv ? sqrtCoeff * (hv - trueEgEv) : 0;
      // Smooth high-energy saturation rollover above ~3.85 eV
      const fr = Math.min(maxFr, (taucHalf * taucHalf) / hv);
      spectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const fit = fitTaucBandGap(spectrum, { gamma: 2 });
    expect(fit.gamma).toBe(2);
    expect(fit.taucExponent).toBe(0.5);
    expect(fit.transitionType).toBe('indirect');
    expect(fit.bandGapEv).toBeCloseTo(trueEgEv, 2);
    expect(Math.abs(fit.bandGapEv - trueEgEv)).toBeLessThan(0.005);
    expect(fit.absorptionEdgeNm).toBeCloseTo(HC_EV_NM / trueEgEv, 1);
    expect(fit.tangentFit.rSquared).toBeGreaterThan(0.9999);
    expect(fit.tangentFit.slope).toBeCloseTo(sqrtCoeff, 2);
  });

  it('corrects sloping sub-bandgap absorption via Makula (2018) Tauc baseline intersection', () => {
    // Modified g-C3N4 photocatalyst (true Eg = 2.70 eV, indirect gamma = 2) with strong sub-bandgap tail
    const trueEgEv = 2.70;
    const baseIntercept = 0.35;
    const baseSlope = 0.18;
    const edgeGain = 4.5;
    const urbachWidthEv = 0.024;
    const saturationCapY = 3.85;

    const spectrum: UvVisDrsPoint[] = [];
    for (let lambdaNm = 350; lambdaNm <= 680; lambdaNm += 3) {
      const hv = wavelengthNmToEv(lambdaNm);
      const baselineY = baseIntercept + baseSlope * hv;
      const scaled = (hv - trueEgEv) / urbachWidthEv;
      const softplusEv =
        scaled > 35
          ? hv - trueEgEv
          : urbachWidthEv * Math.log(1 + Math.exp(scaled));
      const rawTaucY = baselineY + edgeGain * softplusEv;
      // Smooth saturation rollover near high photon energy
      const taucY =
        rawTaucY <= saturationCapY
          ? rawTaucY
          : saturationCapY + 0.15 * Math.tanh((rawTaucY - saturationCapY) / 0.15);
      const fr = (taucY * taucY) / hv;
      spectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const uncorrected = fitTaucBandGap(spectrum, {
      transition: 'indirect',
      baselineMode: 'none',
    });
    const makulaCorrected = fitTaucBandGap(spectrum, {
      transition: 'indirect',
      baselineMode: 'makula',
    });

    // Without baseline correction, extrapolating to y = 0 severely underestimates Eg (~2.52 eV)
    expect(uncorrected.bandGapEv).toBeLessThan(trueEgEv - 0.15);
    expect(makulaCorrected.uncorrectedBandGapEv).toBeCloseTo(uncorrected.bandGapEv, 6);

    // Makula baseline intersection recovers true Eg = 2.70 eV and ~459.2 nm absorption edge
    expect(makulaCorrected.baselineFit.applied).toBe(true);
    expect(makulaCorrected.baselineFit.slope).toBeCloseTo(baseSlope, 2);
    expect(makulaCorrected.baselineFit.intercept).toBeCloseTo(baseIntercept, 2);
    expect(Math.abs(makulaCorrected.bandGapEv - trueEgEv)).toBeLessThan(0.008);
    expect(makulaCorrected.absorptionEdgeNm).toBeCloseTo(HC_EV_NM / trueEgEv, 0);
  });

  it('subtracts additive Kubelka-Munk background remission in kubelka-munk-offset mode', () => {
    // Carbon-composited CdS/C (direct gamma = 0.5, true Eg = 2.42 eV) with dark carbon background F_bg = 0.55 (~42% R)
    const trueEgEv = 2.42;
    const frBackground = 0.55;
    const spectrum: UvVisDrsPoint[] = [];

    for (let lambdaNm = 400; lambdaNm <= 720; lambdaNm += 4) {
      const hv = wavelengthNmToEv(lambdaNm);
      const frIntrinsic = hv > trueEgEv ? (2.5 * Math.sqrt(hv - trueEgEv)) / hv : 0;
      const frTotal = Math.min(8.5, frBackground + frIntrinsic);
      spectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(frTotal),
      });
    }

    const naiveFit = fitTaucBandGap(spectrum, {
      transition: 'direct',
      baselineMode: 'none',
    });
    const kmOffsetFit = fitTaucBandGap(spectrum, {
      transition: 'direct',
      baselineMode: 'kubelka-munk-offset',
    });

    expect(naiveFit.bandGapEv).toBeLessThan(trueEgEv - 0.08);
    expect(kmOffsetFit.baselineFit.applied).toBe(true);
    expect(kmOffsetFit.baselineFit.frOffset).toBeCloseTo(frBackground, 3);
    expect(Math.abs(kmOffsetFit.bandGapEv - trueEgEv)).toBeLessThan(0.005);
    expect(kmOffsetFit.absorptionEdgeNm).toBeCloseTo(HC_EV_NM / trueEgEv, 0);
  });

  it('discriminates direct vs indirect electronic transitions via analyzeUvVisKubelkaMunkTauc', () => {
    const directEg = 2.85;
    const directSpectrum: UvVisDrsPoint[] = [];
    for (let lambdaNm = 350; lambdaNm <= 620; lambdaNm += 4) {
      const hv = wavelengthNmToEv(lambdaNm);
      const fr = hv > directEg ? Math.min(7.5, (4.2 * Math.sqrt(hv - directEg)) / hv) : 0;
      directSpectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const directAnalysis = analyzeUvVisKubelkaMunkTauc(directSpectrum);
    expect(directAnalysis.preferredTransition).toBe('direct');
    expect(directAnalysis.direct.broadEdgeRSquared).toBeGreaterThan(
      directAnalysis.indirect.broadEdgeRSquared + 0.03
    );
    expect(directAnalysis.direct.bandGapEv).toBeCloseTo(directEg, 2);

    const indirectEg = 2.95;
    const indirectSpectrum: UvVisDrsPoint[] = [];
    for (let lambdaNm = 330; lambdaNm <= 620; lambdaNm += 4) {
      const hv = wavelengthNmToEv(lambdaNm);
      const fr = hv > indirectEg ? Math.min(8.0, (22 * (hv - indirectEg) ** 2) / hv) : 0;
      indirectSpectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const indirectAnalysis = analyzeUvVisKubelkaMunkTauc(indirectSpectrum);
    expect(indirectAnalysis.preferredTransition).toBe('indirect');
    expect(indirectAnalysis.indirect.broadEdgeRSquared).toBeGreaterThan(
      indirectAnalysis.direct.broadEdgeRSquared + 0.03
    );
    expect(indirectAnalysis.indirect.bandGapEv).toBeCloseTo(indirectEg, 2);
  });

  it('rejects high-energy flat-%R saturation quadratic artifact on narrow-gap direct semiconductors', () => {
    // Narrow-gap direct absorber (Eg = 1.50 eV, e.g. CdTe/perovskite) scanned 260..1020 nm (1.22..4.77 eV)
    // Above ~2.05 eV, %R saturates at 5% (F_max = 9.025), making (F_max * hv)^2 very steep at 4..4.77 eV!
    const trueEgEv = 1.50;
    const maxFr = kubelkaMunkFromReflectance(5.0);
    const spectrum: UvVisDrsPoint[] = [];

    for (let lambdaNm = 260; lambdaNm <= 1020; lambdaNm += 8) {
      const hv = wavelengthNmToEv(lambdaNm);
      const fr = hv > trueEgEv ? Math.min(maxFr, (25 * Math.sqrt(hv - trueEgEv)) / hv) : 0;
      spectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const fit = fitTaucBandGap(spectrum, { transition: 'direct' });
    expect(Math.abs(fit.bandGapEv - trueEgEv)).toBeLessThan(0.01);
    expect(fit.absorptionEdgeNm).toBeCloseTo(HC_EV_NM / trueEgEv, 0);
    expect(fit.tangentFit.windowEndEv).toBeLessThan(2.15);
  });

  it('renders valid standalone <svg> Tauc plot with curve, baseline, tangent, and escaped title', () => {
    const spectrum: UvVisDrsPoint[] = [];
    for (let lambdaNm = 320; lambdaNm <= 560; lambdaNm += 8) {
      const hv = wavelengthNmToEv(lambdaNm);
      const taucY = 0.25 + (hv > 2.8 ? 3.5 * (hv - 2.8) : 0);
      const fr = (taucY * taucY) / hv;
      spectrum.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    const fit = fitTaucBandGap(spectrum, {
      transition: 'indirect',
      svgOptions: {
        width: 720,
        height: 460,
        title: 'Sample <TiO2 & g-C3N4> "Composite"',
      },
    });

    expect(fit.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(fit.svg.endsWith('</svg>')).toBe(true);
    expect(fit.svg).toContain('width="720" height="460"');
    expect(fit.svg).toContain('Sample &lt;TiO2 &amp; g-C3N4&gt; &quot;Composite&quot;');
    expect(fit.svg).toContain('class="tauc-curve"');
    expect(fit.svg).toContain('class="tauc-linear-window"');
    expect(fit.svg).toContain('class="tauc-baseline"');
    expect(fit.svg).toContain('class="tauc-tangent"');
    expect(fit.svg).toContain('class="tauc-eg-marker"');
    expect(fit.svg).toContain(`Eg = ${fit.bandGapEv.toFixed(3)} eV`);
  });

  it('handles unsorted/duplicate wavelengths and validates physical input boundaries', () => {
    const ordered: UvVisDrsPoint[] = [];
    for (let lambdaNm = 330; lambdaNm <= 550; lambdaNm += 10) {
      const hv = wavelengthNmToEv(lambdaNm);
      const fr = hv > 3.0 ? (4.0 * Math.sqrt(hv - 3.0)) / hv : 0;
      ordered.push({
        wavelengthNm: lambdaNm,
        reflectancePercent: reflectanceFromKubelkaMunk(fr),
      });
    }

    // Reverse order + duplicate wavelength pair whose average matches the exact reflectance
    const reversedWithDuplicate: UvVisDrsPoint[] = [...ordered].reverse();
    const anchor = ordered[5]!;
    reversedWithDuplicate.push(
      { wavelengthNm: anchor.wavelengthNm, reflectancePercent: anchor.reflectancePercent - 0.2 },
      { wavelengthNm: anchor.wavelengthNm, reflectancePercent: anchor.reflectancePercent + 0.2 }
    );

    const fitOrdered = fitTaucBandGap(ordered, { transition: 'direct' });
    const fitShuffled = fitTaucBandGap(reversedWithDuplicate, { transition: 'direct' });
    expect(fitShuffled.bandGapEv).toBeCloseTo(fitOrdered.bandGapEv, 3);
    expect(fitShuffled.taucPoints.length).toBe(ordered.length);

    expect(() => kubelkaMunkFromReflectance(0)).toThrow(RangeError);
    expect(() => kubelkaMunkFromReflectance(-5)).toThrow(RangeError);
    expect(() => kubelkaMunkFromReflectance(105)).toThrow(RangeError);
    expect(() => wavelengthNmToEv(0)).toThrow(RangeError);
    expect(() => fitTaucBandGap(ordered.slice(0, 3))).toThrow(RangeError);
    expect(() => fitTaucBandGap(ordered, { gamma: 0 })).toThrow(RangeError);

    const flatSpectrum: UvVisDrsPoint[] = [350, 400, 450, 500, 550, 600].map((w) => ({
      wavelengthNm: w,
      reflectancePercent: 95,
    }));
    expect(() => fitTaucBandGap(flatSpectrum)).toThrow(/flat|absorption edge/i);
  });
});
