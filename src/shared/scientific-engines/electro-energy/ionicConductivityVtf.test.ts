import { describe, it, expect } from 'vitest';
import {
  ELECTROLYTE_CONSTANTS,
  computeIonicConductivity,
  computeBruceVincentTransference,
  evaluateArrheniusConductivity,
  fitArrheniusConductivity,
  evaluateVtfConductivity,
  computeVtfApparentActivationEnergy,
  fitVtfConductivity,
  compareArrheniusAndVtf,
  buildConductivitySweepFromEis,
  type ConductivityTemperaturePoint,
} from './ionicConductivityVtf.js';

describe('ionicConductivityVtf — Solid/Polymer Electrolyte Conductivity, Bruce-Vincent t+ & VTF Fitter', () => {
  it('computes bulk ionic conductivity sigma = L / (R_b * A) accurately across cm, mm, um and circular coin-cell geometries', () => {
    // 1. Direct cm / cm^2 ceramic pellet: L = 0.12 cm, A = 1.5 cm^2, R_b = 160 Ohm
    // sigma = 0.12 / (160 * 1.5) = 5.0e-4 S/cm = 0.50 mS/cm = 0.05 S/m
    const pellet = computeIonicConductivity({
      thicknessCm: 0.12,
      areaCm2: 1.5,
      bulkResistanceOhm: 160,
    });

    expect(pellet.sigmaSPerCm).toBeCloseTo(5.0e-4, 12);
    expect(pellet.sigmaMsPerCm).toBeCloseTo(0.5, 10);
    expect(pellet.sigmaSPerM).toBeCloseTo(0.05, 11);
    expect(pellet.log10SigmaSPerCm).toBeCloseTo(Math.log10(5.0e-4), 12);
    expect(pellet.cellConstantPerCm).toBeCloseTo(0.08, 12);
    expect(pellet.areaSpecificResistanceOhmCm2).toBeCloseTo(240, 10);
    expect(pellet.conductanceSiemens).toBeCloseTo(1 / 160, 12);

    // 2. Polymer electrolyte membrane in coin cell: L = 100 um (0.01 cm), diameter = 16 mm (1.6 cm)
    const expectedAreaCm2 = Math.PI * 0.8 * 0.8;
    const targetSigmaMsPerCm = 0.25; // 2.5e-4 S/cm
    const rbOhm = 0.01 / (2.5e-4 * expectedAreaCm2);

    const fromUmAndMm = computeIonicConductivity({
      thicknessUm: 100,
      diameterMm: 16,
      bulkResistanceOhm: rbOhm,
    });
    const fromMmAndCm = computeIonicConductivity({
      thicknessMm: 0.1,
      diameterCm: 1.6,
      bulkResistanceOhm: rbOhm,
    });

    expect(fromUmAndMm.areaCm2).toBeCloseTo(expectedAreaCm2, 12);
    expect(fromUmAndMm.thicknessCm).toBeCloseTo(0.01, 12);
    expect(fromUmAndMm.sigmaMsPerCm).toBeCloseTo(targetSigmaMsPerCm, 10);
    expect(fromMmAndCm.sigmaMsPerCm).toBeCloseTo(fromUmAndMm.sigmaMsPerCm, 12);
  });

  it('computes Bruce-Vincent Li+ transference number t_+ with exact interfacial IR-drop correction and unit conversions', () => {
    // Symmetric Li | PEO-LiTFSI | Li polarization:
    // DeltaV = 10 mV = 0.010 V, I_0 = 40 uA = 4.0e-5 A, I_ss = 12 uA = 1.2e-5 A,
    // R_0 = 100 Ohm, R_ss = 125 Ohm
    // Exact: t_+ = [1.2e-5 * (0.010 - 0.004)] / [4.0e-5 * (0.010 - 0.0015)] = 0.0018 / 0.0085 = 18 / 85
    const expectedTPlus = 18 / 85;

    const siResult = computeBruceVincentTransference({
      deltaV: 0.01,
      i0: 4.0e-5,
      iss: 1.2e-5,
      r0: 100,
      rss: 125,
      totalConductivityMsPerCm: 0.85,
    });

    const labUnitsResult = computeBruceVincentTransference({
      deltaV: 10,
      voltageUnit: 'mV',
      i0: 40,
      iss: 12,
      currentUnit: 'uA',
      r0: 100,
      rss: 125,
      totalConductivityMsPerCm: 0.85,
    });

    expect(siResult.tPlus).toBeCloseTo(expectedTPlus, 12);
    expect(siResult.tMinus).toBeCloseTo(67 / 85, 12);
    expect(siResult.uncorrectedCurrentRatio).toBeCloseTo(0.3, 12);
    expect(siResult.effectiveInitialBulkVoltageV).toBeCloseTo(0.006, 12);
    expect(siResult.effectiveSteadyStateBulkVoltageV).toBeCloseTo(0.0085, 12);
    expect(siResult.interfacialResistanceDriftRatio).toBeCloseTo(0.25, 12);
    expect(siResult.cationConductivityMsPerCm).toBeCloseTo((18 / 85) * 0.85, 12); // exact 0.18 mS/cm
    expect(siResult.anionConductivityMsPerCm).toBeCloseTo((67 / 85) * 0.85, 12); // exact 0.67 mS/cm
    expect(siResult.isPhysicallyValid).toBe(true);
    expect(siResult.warnings).toHaveLength(0);

    expect(labUnitsResult.tPlus).toBeCloseTo(siResult.tPlus, 14);
  });

  it('handles Bruce-Vincent zero-interfacial-resistance limit, single-ion conductor regime, and Ohmic I_0 correction', () => {
    // Zero interfacial resistance R_0 = R_ss = 0 reduces to I_ss / I_0
    const idealInterface = computeBruceVincentTransference({
      deltaV: 0.01,
      i0: 0.5,
      iss: 0.22,
      currentUnit: 'mA',
      r0: 0,
      rss: 0,
    });
    expect(idealInterface.tPlus).toBeCloseTo(0.44, 12);
    expect(idealInterface.tPlus).toBeCloseTo(idealInterface.uncorrectedCurrentRatio, 14);

    // Single-ion conducting polymer electrolyte (t_+ ~ 0.94) + Ohmic initial current check
    // Suppose R_{b,0} = 250 Ohm, R_0 = 150 Ohm, DeltaV = 10 mV => I_{0,ohmic} = 0.010 / 400 = 25 uA
    // Potentiostat sampling lag measures I_0 = 24.2 uA, I_ss = 23.8 uA, R_ss = 152 Ohm
    const singleIon = computeBruceVincentTransference({
      deltaV: 10,
      voltageUnit: 'mV',
      i0: 24.2,
      iss: 23.8,
      currentUnit: 'uA',
      r0: 150,
      rss: 152,
      initialBulkResistanceOhm: 250,
    });

    expect(singleIon.tPlus).toBeGreaterThan(0.95);
    expect(singleIon.tPlus).toBeLessThanOrEqual(1);
    expect(singleIon.isPhysicallyValid).toBe(true);
    expect(singleIon.ohmicInitialCurrentAmps).toBeCloseTo(2.5e-5, 12);
    expect(singleIon.ohmicCorrectedTPlus).toBeDefined();
    expect(singleIon.ohmicCorrectedTPlus!).toBeLessThan(singleIon.tPlus);
  });

  it('recovers exact Arrhenius activation energy E_a (kJ/mol and eV) and pre-factor for crystalline LLZO data', () => {
    const trueEaEv = 0.32;
    const trueEaJPerMol = trueEaEv * ELECTROLYTE_CONSTANTS.FARADAY_CONSTANT_F;
    const trueA = 125.0; // S/cm

    const tempsC = [-10, 5, 20, 35, 50, 65, 80, 95];
    const points: ConductivityTemperaturePoint[] = tempsC.map((tC) => {
      const tK = tC + ELECTROLYTE_CONSTANTS.ZERO_CELSIUS_KELVIN;
      return {
        temperatureC: tC,
        sigma: evaluateArrheniusConductivity(
          { preExponentialA: trueA, activationEnergyJPerMol: trueEaJPerMol },
          tK
        ),
      };
    });

    const fit = fitArrheniusConductivity(points, { conductivityUnit: 'S/cm' });
    expect(fit.preExponentialA).toBeCloseTo(trueA, 8);
    expect(fit.activationEnergyEv).toBeCloseTo(trueEaEv, 10);
    expect(fit.activationEnergyJPerMol).toBeCloseTo(trueEaJPerMol, 6);
    expect(fit.activationEnergyKjPerMol).toBeCloseTo(trueEaJPerMol / 1000, 9);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseLog10Sigma).toBeLessThan(1e-13);

    // Also verify Nernst-Einstein ceramic form sigma(T) * T = A_NE * exp(-E_a / (R * T)) (m = -1)
    const trueANe = 4.2e4; // S*K/cm
    const nePoints: ConductivityTemperaturePoint[] = tempsC.map((tC) => {
      const tK = tC + ELECTROLYTE_CONSTANTS.ZERO_CELSIUS_KELVIN;
      return {
        temperatureK: tK,
        sigma: evaluateArrheniusConductivity(
          {
            preExponentialA: trueANe,
            activationEnergyJPerMol: trueEaJPerMol,
            temperatureExponent: -1,
          },
          tK
        ),
      };
    });

    const neFit = fitArrheniusConductivity(nePoints, { temperatureExponent: -1 });
    expect(neFit.preExponentialA).toBeCloseTo(trueANe, 6);
    expect(neFit.activationEnergyEv).toBeCloseTo(trueEaEv, 10);
    expect(neFit.rSquared).toBeCloseTo(1.0, 12);
  });

  it('recovers exact glassy VTF parameters (A, B, T_0) on amorphous PEO polymer electrolyte data', () => {
    // True VTF model: sigma(T) = A * T^(-1/2) * exp(-B / (R * (T - T_0)))
    const trueA = 8.4; // S*cm^-1*K^(1/2)
    const trueBJPerMol = 9850; // 9.85 kJ/mol
    const trueT0Kelvin = 205.0; // -68.15 C (typical PEO Kauzmann temperature ~ T_g - 40 K)

    const tempsK = [293.15, 303.15, 313.15, 323.15, 333.15, 343.15, 353.15, 363.15, 373.15];
    const vtfPoints: ConductivityTemperaturePoint[] = tempsK.map((tK) => ({
      temperatureK: tK,
      sigma: evaluateVtfConductivity(
        {
          preExponentialA: trueA,
          pseudoActivationEnergyJPerMol: trueBJPerMol,
          t0Kelvin: trueT0Kelvin,
        },
        tK
      ),
    }));

    const fit = fitVtfConductivity(vtfPoints, { conductivityUnit: 'S/cm' });

    expect(fit.t0Kelvin).toBeCloseTo(trueT0Kelvin, 5);
    expect(fit.t0Celsius).toBeCloseTo(trueT0Kelvin - 273.15, 5);
    expect(fit.pseudoActivationEnergyJPerMol).toBeCloseTo(trueBJPerMol, 3);
    expect(fit.pseudoActivationEnergyKjPerMol).toBeCloseTo(9.85, 6);
    expect(fit.preExponentialA).toBeCloseTo(trueA, 5);
    expect(fit.fragilityStrengthIndexD).not.toBeNull();
    expect(fit.fragilityStrengthIndexD!).toBeCloseTo(
      trueBJPerMol / (ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R * trueT0Kelvin),
      5
    );
    expect(fit.hitT0LowerBound).toBe(false);
    expect(fit.hitT0UpperBound).toBe(false);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.rmseLog10Sigma).toBeLessThan(1e-11);
  });

  it('preserves B, T_0, and R^2 invariance under S/cm <-> mS/cm scaling and unsorted Celsius inputs', () => {
    const trueAInSPerCm = 5.2;
    const trueBJPerMol = 8600;
    const trueT0K = 192.5;

    const unsortedCelsius = [80, 30, 100, 40, 20, 70, 50, 90, 60];
    const pointsSPerCm: ConductivityTemperaturePoint[] = unsortedCelsius.map((tC) => ({
      temperatureC: tC,
      sigma: evaluateVtfConductivity(
        {
          preExponentialA: trueAInSPerCm,
          pseudoActivationEnergyJPerMol: trueBJPerMol,
          t0Kelvin: trueT0K,
        },
        tC + 273.15
      ),
    }));
    const pointsMsPerCm: ConductivityTemperaturePoint[] = pointsSPerCm.map((p) => ({
      temperatureC: p.temperatureC,
      sigma: p.sigma * 1000,
    }));

    const fitS = fitVtfConductivity(pointsSPerCm, { conductivityUnit: 'S/cm' });
    const fitMs = fitVtfConductivity(pointsMsPerCm, { conductivityUnit: 'mS/cm' });

    expect(fitMs.t0Kelvin).toBeCloseTo(fitS.t0Kelvin, 6);
    expect(fitMs.pseudoActivationEnergyJPerMol).toBeCloseTo(fitS.pseudoActivationEnergyJPerMol, 4);
    expect(fitMs.rSquared).toBeCloseTo(fitS.rSquared, 12);
    expect(fitMs.preExponentialA).toBeCloseTo(fitS.preExponentialA * 1000, 3);

    // Output points must be sorted strictly ascending in temperature
    for (let i = 1; i < fitMs.points.length; i++) {
      expect(fitMs.points[i].temperatureK).toBeGreaterThan(fitMs.points[i - 1].temperatureK);
    }
  });

  it('matches VTF apparent activation energy E_{a,app}(T) against central finite-difference derivative -R d(ln sigma)/d(1/T)', () => {
    const params = {
      preExponentialA: 7.5,
      pseudoActivationEnergyJPerMol: 10200,
      t0Kelvin: 210.0,
    };

    for (const tempK of [298.15, 333.15, 373.15]) {
      const analytic = computeVtfApparentActivationEnergy(params, tempK);
      const h = 1e-4;
      const lnPlus = Math.log(evaluateVtfConductivity(params, tempK + h));
      const lnMinus = Math.log(evaluateVtfConductivity(params, tempK - h));
      const invTPlus = 1 / (tempK + h);
      const invTMinus = 1 / (tempK - h);
      const numericalEaJPerMol =
        -ELECTROLYTE_CONSTANTS.GAS_CONSTANT_R * ((lnPlus - lnMinus) / (invTPlus - invTMinus));

      expect(analytic.apparentEaJPerMol).toBeCloseTo(numericalEaJPerMol, 4);
      expect(analytic.apparentEaKjPerMol).toBeCloseTo(numericalEaJPerMol / 1000, 7);
    }

    // Apparent barrier diverges upward as T cools toward T_0
    const eaLowT = computeVtfApparentActivationEnergy(params, 260).apparentEaKjPerMol;
    const eaHighT = computeVtfApparentActivationEnergy(params, 360).apparentEaKjPerMol;
    expect(eaLowT).toBeGreaterThan(eaHighT * 2);
  });

  it('discriminates glassy VTF from crystalline Arrhenius transport via BIC and integrates with EIS resistance sweeps', () => {
    // 1. End-to-end EIS sweep of a glassy polymer membrane (L = 150 um, d = 14 mm)
    const geometry = { thicknessUm: 150, diameterMm: 14 };
    const areaCm2 = Math.PI * 0.7 * 0.7;
    const thicknessCm = 0.015;

    const eisSweep = [15, 25, 35, 45, 55, 65, 75, 85, 95].map((tC) => {
      const tK = tC + 273.15;
      const sigmaSPerCm = evaluateVtfConductivity(
        { preExponentialA: 9.0, pseudoActivationEnergyJPerMol: 10500, t0Kelvin: 215 },
        tK
      );
      const bulkResistanceOhm = thicknessCm / (sigmaSPerCm * areaCm2);
      return { temperatureC: tC, bulkResistanceOhm };
    });

    const polymerPointsMs = buildConductivitySweepFromEis(eisSweep, geometry, 'mS/cm');
    const polymerComparison = compareArrheniusAndVtf(polymerPointsMs, {
      conductivityUnit: 'mS/cm',
    });

    expect(polymerComparison.preferredModel).toBe('vtf');
    expect(polymerComparison.deltaBicArrheniusMinusVtf).toBeGreaterThan(40);
    expect(polymerComparison.vtf.rmseLog10Sigma).toBeLessThan(
      polymerComparison.arrhenius.rmseLog10Sigma * 0.01
    );
    expect(polymerComparison.vtf.t0Kelvin).toBeCloseTo(215, 4);

    // 2. Crystalline sulfide electrolyte following pure Arrhenius lattice hopping
    const ceramicPoints: ConductivityTemperaturePoint[] = [0, 15, 30, 45, 60, 75, 90].map(
      (tC) => ({
        temperatureC: tC,
        sigma: evaluateArrheniusConductivity(
          { preExponentialA: 45000, activationEnergyJPerMol: 24000 },
          tC + 273.15
        ),
      })
    );

    const ceramicComparison = compareArrheniusAndVtf(ceramicPoints, {
      conductivityUnit: 'mS/cm',
    });
    expect(ceramicComparison.preferredModel).toBe('arrhenius');
    expect(ceramicComparison.vtf.hitT0LowerBound).toBe(true);
    expect(ceramicComparison.arrhenius.activationEnergyKjPerMol).toBeCloseTo(24.0, 8);
  });

  it('enforces strict input validation and physical boundary guards', () => {
    // Ambiguous or missing geometry
    expect(() =>
      computeIonicConductivity({ bulkResistanceOhm: 50, areaCm2: 1.0 })
    ).toThrow(/thickness/i);
    expect(() =>
      computeIonicConductivity({
        bulkResistanceOhm: 50,
        thicknessCm: 0.1,
        thicknessMm: 1.0,
        areaCm2: 1.0,
      })
    ).toThrow(/only one/i);
    expect(() =>
      computeIonicConductivity({ bulkResistanceOhm: -10, thicknessCm: 0.1, areaCm2: 1.0 })
    ).toThrow(/positive/i);

    // Unphysical Bruce-Vincent IR drop exceeding applied DeltaV (e.g. forgetting currentUnit: 'uA')
    expect(() =>
      computeBruceVincentTransference({
        deltaV: 0.01,
        i0: 40, // 40 A instead of 40 uA -> I_0 * R_0 = 4000 V >> 0.01 V
        iss: 12,
        r0: 100,
        rss: 120,
      })
    ).toThrow(/exceeds applied DeltaV/i);

    // Warning emitted when polarization DeltaV > 50 mV
    const highBias = computeBruceVincentTransference({
      deltaV: 100,
      voltageUnit: 'mV',
      i0: 100,
      iss: 40,
      currentUnit: 'uA',
      r0: 80,
      rss: 85,
    });
    expect(highBias.warnings.some((w) => w.includes('50 mV'))).toBe(true);

    // Insufficient points and evaluating VTF at T <= T_0
    expect(() =>
      fitVtfConductivity([
        { temperatureK: 300, sigma: 1e-4 },
        { temperatureK: 320, sigma: 3e-4 },
      ])
    ).toThrow(/at least 3/i);
    expect(() =>
      evaluateVtfConductivity(
        { preExponentialA: 5, pseudoActivationEnergyJPerMol: 8000, t0Kelvin: 220 },
        215
      )
    ).toThrow(/must exceed/i);
  });
});
