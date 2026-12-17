import { describe, expect, it } from 'vitest';
import {
  GAS_CONSTANT_J_PER_MOL_K,
  computeDeltaG0KJPerMol,
  computeEquilibriumConversion,
  evaluateThermodynamicsAtTemperature,
  extrapolateTemperatureProfile,
  findAllCrossoverTemperatures,
  fitVanTHoff,
  kirchhoffCurvatureTerm,
  type ThermodynamicParameters,
  type VanTHoffDataPoint,
} from './vanTHoffEquilibrium.js';

describe('vanTHoffEquilibrium — Van \'t Hoff & Kirchhoff Thermodynamic Engine', () => {
  it('recovers exact standard enthalpy, entropy, deltaG0, and crossover temperature for linear N2O4 <-> 2 NO2 data', () => {
    const trueDeltaHKJ = 57.2;
    const trueDeltaSJ = 175.83;
    const temperaturesK = [273.15, 298.15, 313.15, 333.15, 353.15, 373.15];

    const points: VanTHoffDataPoint[] = temperaturesK.map((T) => ({
      temperatureK: T,
      keq: Math.exp((-trueDeltaHKJ * 1000) / (GAS_CONSTANT_J_PER_MOL_K * T) + trueDeltaSJ / GAS_CONSTANT_J_PER_MOL_K),
    }));

    const fit = fitVanTHoff(points);

    expect(fit.kirchhoffMode).toBe('none');
    expect(fit.deltaH0KJPerMol).toBeCloseTo(trueDeltaHKJ, 10);
    expect(fit.deltaS0JPerMolK).toBeCloseTo(trueDeltaSJ, 9);
    expect(fit.deltaCpJPerMolK).toBe(0);
    expect(fit.rSquared).toBeCloseTo(1, 14);
    expect(fit.deltaH0StdErrKJPerMol).toBeCloseTo(0, 12);
    expect(fit.deltaS0StdErrJPerMolK).toBeCloseTo(0, 12);
    expect(fit.thermodynamicRegime).toBe('endothermic-exoentropic');

    const expectedDeltaG298 = trueDeltaHKJ - (298.15 * trueDeltaSJ) / 1000;
    expect(fit.deltaG0AtRefKJPerMol).toBeCloseTo(expectedDeltaG298, 10);
    expect(computeDeltaG0KJPerMol(fit, 298.15)).toBeCloseTo(expectedDeltaG298, 10);

    const expectedCrossoverK = (trueDeltaHKJ * 1000) / trueDeltaSJ;
    expect(fit.crossoverTemperatureK).not.toBeNull();
    expect(fit.crossoverTemperatureK!).toBeCloseTo(expectedCrossoverK, 9);

    const atCross = evaluateThermodynamicsAtTemperature(fit, fit.crossoverTemperatureK!);
    expect(atCross.deltaG0KJPerMol).toBeCloseTo(0, 11);
    expect(atCross.keq).toBeCloseTo(1, 11);
  });

  it('weights heteroscedastic sigmaLnK / sigmaK data properly and propagates enthalpy-entropy covariance', () => {
    // Water-Gas Shift: CO + H2O(g) <-> CO2 + H2
    const trueH = -41.2;
    const trueS = -42.1;
    const exactLnK = (T: number) =>
      (-trueH * 1000) / (GAS_CONSTANT_J_PER_MOL_K * T) + trueS / GAS_CONSTANT_J_PER_MOL_K;

    const anchorTemps = [550, 600, 650, 700, 800];
    const noisyTemp = 900;
    const noisyKTrue = Math.exp(exactLnK(noisyTemp));
    const perturbedNoisyK = noisyKTrue * 2.4; // severe high-T outlier with known large uncertainty

    const weightedPoints: VanTHoffDataPoint[] = [
      ...anchorTemps.map((T, idx) => ({
        temperatureK: T,
        lnKeq: exactLnK(T) + (idx % 2 === 0 ? 0.002 : -0.002),
        sigmaLnK: 0.005,
      })),
      {
        temperatureK: noisyTemp,
        keq: perturbedNoisyK,
        sigmaK: 0.6 * perturbedNoisyK,
      },
    ];

    const unweightedPoints: VanTHoffDataPoint[] = weightedPoints.map((p) => ({
      temperatureK: p.temperatureK,
      ...(p.lnKeq !== undefined ? { lnKeq: p.lnKeq } : { keq: p.keq }),
    }));

    const wlsFit = fitVanTHoff(weightedPoints);
    const olsFit = fitVanTHoff(unweightedPoints);

    // Weighted regression tightly recovers true parameters despite the 2.4x outlier at 900 K
    expect(Math.abs(wlsFit.deltaH0KJPerMol - trueH)).toBeLessThan(0.08);
    expect(Math.abs(olsFit.deltaH0KJPerMol - trueH)).toBeGreaterThan(3.0);

    // Enthalpy and entropy estimates from 1/T > 0 regression have positive statistical covariance
    expect(wlsFit.covarianceMatrix[0][1]).toBeGreaterThan(0);
    expect(wlsFit.covarianceMatrix[0][1]).toBeCloseTo(wlsFit.covarianceMatrix[1][0], 10);

    // Extrapolation uncertainty is minimized near the experimental temperature window (~650 K) vs remote 250 K or 2500 K
    const profile = extrapolateTemperatureProfile(wlsFit, [250, 650, 2500]);
    expect(profile[1].lnKeqStdErr).toBeLessThan(profile[0].lnKeqStdErr);
    expect(profile[1].lnKeqStdErr).toBeLessThan(profile[2].lnKeqStdErr);
  });

  it('simultaneously fits 3-parameter Kirchhoff constant deltaCp curvature from elevated reactor temperatures', () => {
    const trueThermo: ThermodynamicParameters = {
      deltaH0KJPerMol: -92.22,
      deltaS0JPerMolK: -198.75,
      deltaCpJPerMolK: -38.5,
      referenceTemperatureK: 298.15,
    };

    const reactorTempsK = [500, 575, 650, 725, 800, 875, 950, 1025];
    const curvedData: VanTHoffDataPoint[] = reactorTempsK.map((T) => ({
      temperatureK: T,
      lnKeq: evaluateThermodynamicsAtTemperature(trueThermo, T).lnKeq,
    }));

    const kirchhoffFit = fitVanTHoff(curvedData, { fitDeltaCp: true, referenceTemperatureK: 298.15 });
    const linearFit = fitVanTHoff(curvedData, { fitDeltaCp: false, referenceTemperatureK: 298.15 });

    expect(kirchhoffFit.kirchhoffMode).toBe('fitted');
    expect(kirchhoffFit.deltaH0KJPerMol).toBeCloseTo(-92.22, 7);
    expect(kirchhoffFit.deltaS0JPerMolK).toBeCloseTo(-198.75, 6);
    expect(kirchhoffFit.deltaCpJPerMolK).toBeCloseTo(-38.5, 6);
    expect(kirchhoffFit.rmseLnK).toBeLessThan(1e-11);

    // Linear fit ignores Kirchhoff curvature, incurring bias when extrapolating back to 298.15 K
    expect(Math.abs(linearFit.deltaH0KJPerMol - -92.22)).toBeGreaterThan(15);
    expect(kirchhoffFit.aic).toBeLessThan(linearFit.aic - 100);
    expect(kirchhoffFit.bic).toBeLessThan(linearFit.bic - 100);
  });

  it('maintains cancellation-free Kirchhoff basis precision near T_ref and supports fixed-deltaCp regression', () => {
    const tRef = 298.15;
    const tNear = 298.16; // |z| ~ 3.35e-5
    const z = tRef / tNear - 1;
    const analyticalSeries = (z * z) / 2 - (z * z * z) / 3 + (z ** 4) / 4 - (z ** 5) / 5;
    const phi = kirchhoffCurvatureTerm(tNear, tRef);

    expect(Math.abs(phi - analyticalSeries) / analyticalSeries).toBeLessThan(1e-13);

    const thermo: ThermodynamicParameters = {
      deltaH0KJPerMol: 45.0,
      deltaS0JPerMolK: 110.0,
      deltaCpJPerMolK: 28.4,
      referenceTemperatureK: tRef,
    };

    // Verify Van 't Hoff differential identity: d(ln K_eq)/dT = deltaH°(T) / (R * T^2)
    const T0 = 420;
    const h = 1e-4;
    const plus = evaluateThermodynamicsAtTemperature(thermo, T0 + h);
    const minus = evaluateThermodynamicsAtTemperature(thermo, T0 - h);
    const mid = evaluateThermodynamicsAtTemperature(thermo, T0);
    const numericDerivative = (plus.lnKeq - minus.lnKeq) / (2 * h);
    const exactDerivative = (mid.deltaHKJPerMol * 1000) / (GAS_CONSTANT_J_PER_MOL_K * T0 * T0);
    expect(numericDerivative).toBeCloseTo(exactDerivative, 9);

    // 2-point high-T measurement with known literature deltaCp recovers exact 298.15 K state
    const twoPts: VanTHoffDataPoint[] = [600, 850].map((T) => ({
      temperatureK: T,
      lnKeq: evaluateThermodynamicsAtTemperature(thermo, T).lnKeq,
    }));
    const fixedFit = fitVanTHoff(twoPts, { fixedDeltaCpJPerMolK: 28.4, referenceTemperatureK: tRef });
    expect(fixedFit.kirchhoffMode).toBe('fixed');
    expect(fixedFit.deltaH0KJPerMol).toBeCloseTo(45.0, 9);
    expect(fixedFit.deltaS0JPerMolK).toBeCloseTo(110.0, 9);
  });

  it('locates both cold-denaturation and heat-denaturation crossover temperatures for large positive deltaCp', () => {
    // Folded <-> Unfolded protein thermodynamics with hydrophobic heat-capacity increment
    const unfoldingThermo: ThermodynamicParameters = {
      deltaH0KJPerMol: 85.0,
      deltaS0JPerMolK: 245.0,
      deltaCpJPerMolK: 6200.0,
      referenceTemperatureK: 298.15,
    };

    // Folded state is thermodynamically favored at 298.15 K (deltaG0 > 0)
    expect(computeDeltaG0KJPerMol(unfoldingThermo, 298.15)).toBeGreaterThan(10);

    const roots = findAllCrossoverTemperatures(unfoldingThermo, [150, 500]);
    expect(roots).toHaveLength(2);
    const [tCold, tHeat] = roots;

    expect(tCold).toBeLessThan(298.15);
    expect(tHeat).toBeGreaterThan(298.15);

    const coldState = evaluateThermodynamicsAtTemperature(unfoldingThermo, tCold);
    const heatState = evaluateThermodynamicsAtTemperature(unfoldingThermo, tHeat);
    expect(coldState.deltaG0KJPerMol).toBeCloseTo(0, 10);
    expect(coldState.keq).toBeCloseTo(1, 10);
    expect(heatState.deltaG0KJPerMol).toBeCloseTo(0, 10);
    expect(heatState.keq).toBeCloseTo(1, 10);
  });

  it('matches exact analytical X_eq(T, P) for gas-phase dissociation N2O4 <-> 2 NO2 and captures Le Chatelier inert shift', () => {
    const thermo: ThermodynamicParameters = {
      deltaH0KJPerMol: 57.2,
      deltaS0JPerMolK: 175.83,
    };
    const T = 320;
    const keq = evaluateThermodynamicsAtTemperature(thermo, T).keq;

    const species = [
      { symbol: 'N2O4', nu: -1, initialMoles: 1, phase: 'gas' as const },
      { symbol: 'NO2', nu: 2, initialMoles: 0, phase: 'gas' as const },
    ];

    for (const pressureBar of [0.25, 1.0, 10.0]) {
      const res = computeEquilibriumConversion({
        temperatureK: T,
        pressureBar,
        thermo,
        species,
      });
      // Exact analytical solution: K_eq = 4 X^2 (P / P0) / (1 - X^2)
      const analyticalX = Math.sqrt(keq / (keq + 4 * pressureBar));
      expect(res.converged).toBe(true);
      expect(res.deltaNuGas).toBe(1);
      expect(res.conversion).toBeCloseTo(analyticalX, 12);
      expect(res.reactionQuotientCheck).toBeCloseTo(keq, 10);
    }

    // Adding inert N2 diluent at fixed P = 1 bar lowers partial pressures and shifts dissociation forward
    const undiluted = computeEquilibriumConversion({
      temperatureK: T,
      pressureBar: 1.0,
      thermo,
      species,
      inertGasMoles: 0,
    });
    const diluted = computeEquilibriumConversion({
      temperatureK: T,
      pressureBar: 1.0,
      thermo,
      species,
      inertGasMoles: 3.0,
    });
    expect(diluted.conversion).toBeGreaterThan(undiluted.conversion);
    expect(diluted.reactionQuotientCheck).toBeCloseTo(keq, 10);
  });

  it('solves Haber-Bosch N2 + 3 H2 <-> 2 NH3 equilibrium conversion across pressures and sub-stoichiometric feeds', () => {
    const haberThermo: ThermodynamicParameters = {
      deltaH0KJPerMol: -92.22,
      deltaS0JPerMolK: -198.75,
      deltaCpJPerMolK: -32.0,
      referenceTemperatureK: 298.15,
    };

    const stoichFeed = [
      { symbol: 'N2', nu: -1, initialMoles: 1.0 },
      { symbol: 'H2', nu: -3, initialMoles: 3.0 },
      { symbol: 'NH3', nu: 2, initialMoles: 0.0 },
    ];

    const p1 = computeEquilibriumConversion({ temperatureK: 700, pressureBar: 1, thermo: haberThermo, species: stoichFeed });
    const p50 = computeEquilibriumConversion({ temperatureK: 700, pressureBar: 50, thermo: haberThermo, species: stoichFeed });
    const p200 = computeEquilibriumConversion({ temperatureK: 700, pressureBar: 200, thermo: haberThermo, species: stoichFeed });
    const p200Hot = computeEquilibriumConversion({ temperatureK: 850, pressureBar: 200, thermo: haberThermo, species: stoichFeed });

    expect(p1.deltaNuGas).toBe(-2);
    expect(p50.conversion).toBeGreaterThan(p1.conversion);
    expect(p200.conversion).toBeGreaterThan(p50.conversion);
    // Exothermic reaction loses equilibrium conversion at higher temperature
    expect(p200Hot.conversion).toBeLessThan(p200.conversion);

    expect(p200.lnReactionQuotientCheck).toBeCloseTo(p200.lnKeq, 11);
    const moleFractionSum = p200.speciesEquilibrium.reduce((acc, s) => acc + s.moleFraction, 0);
    expect(moleFractionSum).toBeCloseTo(1.0, 12);

    // H2-deficient feed: 1 mol N2 + 1.5 mol H2 limits N2 conversion ceiling X_max to 0.5
    const h2Limited = computeEquilibriumConversion({
      temperatureK: 600,
      pressureBar: 300,
      thermo: haberThermo,
      species: [
        { symbol: 'N2', nu: -1, initialMoles: 1.0 },
        { symbol: 'H2', nu: -3, initialMoles: 1.5 },
        { symbol: 'NH3', nu: 2, initialMoles: 0.0 },
      ],
    });
    expect(h2Limited.maxStoichiometricConversion).toBeCloseTo(0.5, 12);
    expect(h2Limited.conversion).toBeGreaterThan(0);
    expect(h2Limited.conversion).toBeLessThan(0.5);
    expect(h2Limited.lnReactionQuotientCheck).toBeCloseTo(h2Limited.lnKeq, 11);
  });

  it('handles liquid-phase esterification, reverse conversion from super-equilibrium product co-feed, and Poynting pressure shift', () => {
    // AcOH + EtOH <-> EtOAc + H2O with K_eq = 4.0
    const equimolar = computeEquilibriumConversion({
      temperatureK: 350,
      keq: 4.0,
      phaseMode: 'liquid',
      species: [
        { symbol: 'AcOH', nu: -1, initialMoles: 1 },
        { symbol: 'EtOH', nu: -1, initialMoles: 1 },
        { symbol: 'EtOAc', nu: 1, initialMoles: 0 },
        { symbol: 'H2O', nu: 1, initialMoles: 0 },
      ],
    });
    expect(equimolar.conversion).toBeCloseTo(2 / 3, 12);
    expect(equimolar.reactionQuotientCheck).toBeCloseTo(4.0, 11);

    // Product-rich feed (1:1:3:3 -> Q_0 = 9 > K_eq = 4) shifts backward to X_eq = -1/3
    const productRichSpecies = [
      { symbol: 'AcOH', nu: -1, initialMoles: 1 },
      { symbol: 'EtOH', nu: -1, initialMoles: 1 },
      { symbol: 'EtOAc', nu: 1, initialMoles: 3 },
      { symbol: 'H2O', nu: 1, initialMoles: 3 },
    ];
    const reverseShift = computeEquilibriumConversion({
      temperatureK: 350,
      keq: 4.0,
      phaseMode: 'liquid',
      species: productRichSpecies,
    });
    expect(reverseShift.conversion).toBeCloseTo(-1 / 3, 12);
    expect(reverseShift.reactionQuotientCheck).toBeCloseTo(4.0, 11);

    const clampedForward = computeEquilibriumConversion({
      temperatureK: 350,
      keq: 4.0,
      phaseMode: 'liquid',
      species: productRichSpecies,
      allowReverseConversion: false,
    });
    expect(clampedForward.conversion).toBe(0);

    // Negative molar volume change deltaV° = -15 cm^3/mol increases K_eq & X_eq under 1000 bar pressure
    const highPressureLiquid = computeEquilibriumConversion({
      temperatureK: 350,
      pressureBar: 1000,
      standardPressureBar: 1,
      keq: 4.0,
      phaseMode: 'liquid',
      deltaVmCm3PerMol: -15.0,
      species: [
        { symbol: 'AcOH', nu: -1, initialMoles: 1 },
        { symbol: 'EtOH', nu: -1, initialMoles: 1 },
        { symbol: 'EtOAc', nu: 1, initialMoles: 0 },
        { symbol: 'H2O', nu: 1, initialMoles: 0 },
      ],
    });
    expect(highPressureLiquid.keq).toBeGreaterThan(4.0);
    expect(highPressureLiquid.conversion).toBeGreaterThan(2 / 3);
  });

  it('handles heterogeneous solid-gas Boudouard equilibrium C(s) + CO2(g) <-> 2 CO(g) and input validation errors', () => {
    // Boudouard reaction with solid carbon (unit activity) in sub-stoichiometric 0.4 mol charge vs 1.0 mol CO2(g)
    const boudouardPartial = computeEquilibriumConversion({
      temperatureK: 1000,
      pressureBar: 1.0,
      keq: 1.9,
      species: [
        { symbol: 'CO2', nu: -1, initialMoles: 1.0, phase: 'gas' },
        { symbol: 'C', nu: -1, initialMoles: 0.4, phase: 'solid' },
        { symbol: 'CO', nu: 2, initialMoles: 0.0, phase: 'gas' },
      ],
      referenceReactantIndex: 0,
    });
    // Without solid cap, 4 X^2 / (1 - X^2) = 1.9 => X = sqrt(1.9 / 5.9) = 0.56748 > 0.4, so solid C(s) is exhausted at X = 0.4!
    expect(boudouardPartial.maxStoichiometricConversion).toBeCloseTo(0.4, 12);
    expect(boudouardPartial.conversion).toBeCloseTo(0.4, 12);
    expect(boudouardPartial.speciesEquilibrium[1].equilibriumMoles).toBeCloseTo(0, 12);

    // At lower K_eq = 0.25, equilibrium occurs prior to solid exhaustion: X = sqrt(0.25 / 4.25) = 0.2425356
    const boudouardCoexist = computeEquilibriumConversion({
      temperatureK: 850,
      pressureBar: 1.0,
      keq: 0.25,
      species: [
        { symbol: 'CO2', nu: -1, initialMoles: 1.0, phase: 'gas' },
        { symbol: 'C', nu: -1, initialMoles: 0.4, phase: 'solid' },
        { symbol: 'CO', nu: 2, initialMoles: 0.0, phase: 'gas' },
      ],
      referenceReactantIndex: 0,
    });
    expect(boudouardCoexist.conversion).toBeCloseTo(Math.sqrt(0.25 / 4.25), 12);
    expect(boudouardCoexist.reactionQuotientCheck).toBeCloseTo(0.25, 11);

    // Validation guards
    expect(() =>
      fitVanTHoff([
        { temperatureK: -10, keq: 1.2 },
        { temperatureK: 300, keq: 2.4 },
      ]),
    ).toThrow(/positive temperature/i);

    expect(() =>
      fitVanTHoff([
        { temperatureK: 300, keq: 1.2 },
        { temperatureK: 300, keq: 1.3 },
      ]),
    ).toThrow(/distinct temperatures/i);

    expect(() =>
      fitVanTHoff(
        [
          { temperatureK: 300, keq: 1.2 },
          { temperatureK: 350, keq: 2.0 },
          { temperatureK: 400, keq: 3.1 },
        ],
        { fitDeltaCp: true, fixedDeltaCpJPerMolK: 10 },
      ),
    ).toThrow(/both fitDeltaCp/i);
  });
});
