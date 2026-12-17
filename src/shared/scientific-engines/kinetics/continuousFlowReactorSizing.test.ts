import { describe, expect, it } from "vitest";
import {
  compareFlowReactorsForConversion,
  computeDamkohlerNumber,
  computeSpaceTimeYield,
  computeSpaceVelocities,
  conversionFromDamkohler,
  damkohlerFromConversion,
  integrateLevenspiel,
  integrateLevenspielTable,
  sizeContinuousFlowReactor,
} from "./continuousFlowReactorSizing.js";

describe("continuousFlowReactorSizing", () => {
  it("computes exact PFR and CSTR conversion vs Damkohler number across 0th, 1st, 2nd, and fractional orders", () => {
    const daCalc = computeDamkohlerNumber({
      rateConstant: 0.05,
      reactionOrder: 2,
      inletConcentrationMolPerL: 2.0,
      reactorVolumeL: 40,
      volumetricFlow: 1.0,
    });
    expect(daCalc).toBeCloseTo(4.0, 12);

    // 1st-order PFR vs CSTR at X = 0.90
    const daPfr1 = damkohlerFromConversion({ reactorType: "PFR", conversion: 0.9, reactionOrder: 1 });
    expect(daPfr1).toBeCloseTo(Math.LN10, 12);
    expect(conversionFromDamkohler({ reactorType: "PFR", da: daPfr1, reactionOrder: 1 }).conversion).toBeCloseTo(
      0.9,
      12
    );

    const daCstr1 = damkohlerFromConversion({ reactorType: "CSTR", conversion: 0.9, reactionOrder: 1 });
    expect(daCstr1).toBeCloseTo(9.0, 12);
    expect(conversionFromDamkohler({ reactorType: "CSTR", da: 9.0, reactionOrder: 1 }).conversion).toBeCloseTo(
      0.9,
      12
    );

    // 2nd-order PFR (Da = 4 -> X = 0.8) vs CSTR (X = 0.8 -> Da = 20, 5x larger!)
    expect(conversionFromDamkohler({ reactorType: "PFR", da: 4.0, reactionOrder: 2 }).conversion).toBeCloseTo(
      0.8,
      12
    );
    const daCstr2 = damkohlerFromConversion({ reactorType: "CSTR", conversion: 0.8, reactionOrder: 2 });
    expect(daCstr2).toBeCloseTo(20.0, 12);
    expect(conversionFromDamkohler({ reactorType: "CSTR", da: 20.0, reactionOrder: 2 }).conversion).toBeCloseTo(
      0.8,
      12
    );

    // Half-order (n = 0.5) PFR reaches finite complete conversion X = 1 at Da = 1 / (1 - 0.5) = 2.0
    expect(damkohlerFromConversion({ reactorType: "PFR", conversion: 1.0, reactionOrder: 0.5 })).toBeCloseTo(2.0, 12);
    expect(conversionFromDamkohler({ reactorType: "PFR", da: 1.0, reactionOrder: 0.5 }).conversion).toBeCloseTo(
      0.75,
      12
    );
    expect(conversionFromDamkohler({ reactorType: "PFR", da: 2.5, reactionOrder: 0.5 }).conversion).toBe(1);

    // Fractional order n = 1.5 round-trip across PFR, CSTR, and 4-CSTRs-in-series
    for (const reactorType of ["PFR", "CSTR", "N_CSTR"] as const) {
      const daReq = damkohlerFromConversion({
        reactorType,
        numTanks: reactorType === "N_CSTR" ? 4 : undefined,
        conversion: 0.82,
        reactionOrder: 1.5,
      });
      const back = conversionFromDamkohler({
        reactorType,
        numTanks: reactorType === "N_CSTR" ? 4 : undefined,
        da: daReq,
        reactionOrder: 1.5,
      });
      expect(back.conversion).toBeCloseTo(0.82, 11);
    }
  });

  it("verifies N-tanks-in-series exact per-stage molar balance and monotonic convergence to the PFR limit", () => {
    const totalDa = 3.0;
    const tankCounts = [1, 2, 4, 10, 50, 200];
    const pfrX = conversionFromDamkohler({ reactorType: "PFR", da: totalDa, reactionOrder: 1 }).conversion;
    expect(pfrX).toBeCloseTo(1 - Math.exp(-3), 12);

    let prevX = 0;
    for (const nTanks of tankCounts) {
      const res = conversionFromDamkohler({
        reactorType: "N_CSTR",
        numTanks: nTanks,
        da: totalDa,
        reactionOrder: 1,
      });
      const expectedAnalytical = 1 - Math.pow(1 + totalDa / nTanks, -nTanks);
      expect(res.conversion).toBeCloseTo(expectedAnalytical, 12);
      expect(res.conversion).toBeGreaterThan(prevX);
      expect(res.conversion).toBeLessThan(pfrX);
      prevX = res.conversion;
    }
    expect(Math.abs(prevX - pfrX)).toBeLessThan(2.5e-3);

    // Check stage-by-stage molar conservation in a 5-tank 2nd-order cascade: X_i - X_{i-1} = (Da/5)*(1 - X_i)^2
    const cascade2 = conversionFromDamkohler({
      reactorType: "N_CSTR",
      numTanks: 5,
      da: 5.0,
      reactionOrder: 2,
    });
    expect(cascade2.stageConversions).toHaveLength(5);
    let xPrev = 0;
    for (const xStage of cascade2.stageConversions!) {
      const lhs = xStage - xPrev;
      const rhs = (5.0 / 5) * Math.pow(1 - xStage, 2);
      expect(lhs).toBeCloseTo(rhs, 12);
      xPrev = xStage;
    }
  });

  it("models variable-volume gas-phase expansion and contraction (epsilon != 0) against Fogler analytical laws", () => {
    // Pure A gas cracking A -> 3B (epsilon = +2.0) at X = 0.80
    const eps = 2.0;
    const xTarget = 0.8;

    // First-order PFR: Da = -(1 + eps)*ln(1 - X) - eps*X = 3*ln(5) - 1.6
    const daGasPfr1 = damkohlerFromConversion({
      reactorType: "PFR",
      conversion: xTarget,
      reactionOrder: 1,
      expansionFactor: eps,
    });
    expect(daGasPfr1).toBeCloseTo(3 * Math.log(5) - 1.6, 12);
    const invGasPfr1 = conversionFromDamkohler({
      reactorType: "PFR",
      da: daGasPfr1,
      reactionOrder: 1,
      expansionFactor: eps,
    });
    expect(invGasPfr1.conversion).toBeCloseTo(xTarget, 11);
    expect(invGasPfr1.exitDimensionlessConcentration).toBeCloseTo(0.2 / 2.6, 12);
    // Gas expansion accelerates flow, reducing true mean residence time below space time (t_bar / tau < 1)
    expect(invGasPfr1.dimensionlessResidenceTimeRatio).toBeLessThan(1);

    // Second-order PFR: Da = (1+eps)^2 * X/(1-X) + 2*eps*(1+eps)*ln(1-X) + eps^2 * X
    const daGasPfr2 = damkohlerFromConversion({
      reactorType: "PFR",
      conversion: xTarget,
      reactionOrder: 2,
      expansionFactor: eps,
    });
    const expectedDa2 = 9 * 4 - 12 * Math.log(5) + 4 * 0.8;
    expect(daGasPfr2).toBeCloseTo(expectedDa2, 12);

    // Second-order CSTR with gas expansion: Da = X * ((1 + eps*X)/(1 - X))^2 = 0.8 * 13^2 = 135.2
    const daGasCstr2 = damkohlerFromConversion({
      reactorType: "CSTR",
      conversion: xTarget,
      reactionOrder: 2,
      expansionFactor: eps,
    });
    expect(daGasCstr2).toBeCloseTo(135.2, 11);
    const invGasCstr2 = conversionFromDamkohler({
      reactorType: "CSTR",
      da: daGasCstr2,
      reactionOrder: 2,
      expansionFactor: eps,
    });
    expect(invGasCstr2.conversion).toBeCloseTo(xTarget, 12);
    expect(invGasCstr2.dimensionlessResidenceTimeRatio).toBeCloseTo(1 / 2.6, 12);

    // Gas contraction 2A -> B (epsilon = -0.5) increases true mean residence time above space time (t_bar / tau > 1)
    const contractPfr = conversionFromDamkohler({
      reactorType: "PFR",
      da: 1.5,
      reactionOrder: 1,
      expansionFactor: -0.5,
    });
    expect(contractPfr.dimensionlessResidenceTimeRatio).toBeGreaterThan(1);
  });

  it("sizes continuous flow reactor with residence time tau, volume V, WHSV, STP GHSV, and STY (g L-1 h-1)", () => {
    const sized = sizeContinuousFlowReactor({
      reactorType: "PFR",
      inletConcentrationMolPerL: 0.5,
      volumetricFlowLPerH: 120,
      rateConstant: 0.02,
      reactionOrder: 1,
      rateTimeUnit: "s",
      targetConversion: 0.9,
      productMolarMassGPerMol: 126.11,
      selectivity: 0.92,
      stoichiometricRatioProductToA: 1.0,
      catalystBulkDensityGPerL: 650,
      feedMassFlowGPerH: 4987.5,
      gasOperatingTempK: 546.3, // 2 * 273.15 K
      gasOperatingPressureBar: 5.0,
      gasStandardTempK: 273.15,
      gasStandardPressureBar: 1.0,
    });

    const expectedTauS = Math.LN10 / 0.02;
    const expectedVolL = expectedTauS * (120 / 3600);
    expect(sized.damkohlerNumber).toBeCloseTo(Math.LN10, 12);
    expect(sized.spaceTimeS).toBeCloseTo(expectedTauS, 10);
    expect(sized.reactorVolumeL).toBeCloseTo(expectedVolL, 10);
    expect(sized.meanResidenceTimeS).toBeCloseTo(expectedTauS, 10);

    // Product flow = (0.5 * 120 = 60 mol/h) * 0.90 * 0.92 = 49.68 mol/h -> 6265.1448 g/h
    const expectedProductMassGPerH = 60 * 0.9 * 0.92 * 126.11;
    expect(sized.productMolarFlowMolPerH).toBeCloseTo(49.68, 10);
    expect(sized.spaceTimeYieldGPerLPerH).toBeCloseTo(expectedProductMassGPerH / expectedVolL, 8);

    // STP gas flow = 120 * (5.0 / 1.0) * (273.15 / 546.30) = 300 L_STP/h
    expect(sized.spaceVelocityOperatingPerH).toBeCloseTo(120 / expectedVolL, 10);
    expect(sized.ghsvPerH).toBeCloseTo(300 / expectedVolL, 10);

    // Catalyst mass = 650 * V g -> WHSV = 4987.5 / (650 * V) h^-1
    expect(sized.catalystMassG).toBeCloseTo(650 * expectedVolL, 10);
    expect(sized.whsvPerH).toBeCloseTo(4987.5 / (650 * expectedVolL), 10);

    // Rating mode with solved volume recovers target conversion X = 0.90 identically
    const rated = sizeContinuousFlowReactor({
      reactorType: "PFR",
      inletConcentrationMolPerL: 0.5,
      volumetricFlowLPerH: 120,
      rateConstant: 0.02,
      reactionOrder: 1,
      rateTimeUnit: "s",
      reactorVolumeL: sized.reactorVolumeL,
      productMolarMassGPerMol: 126.11,
      selectivity: 0.92,
    });
    expect(rated.conversion).toBeCloseTo(0.9, 12);
    expect(rated.spaceTimeYieldGPerLPerH).toBeCloseTo(sized.spaceTimeYieldGPerLPerH!, 8);
  });

  it("integrates nonlinear Langmuir-Hinshelwood Levenspiel curve and locates optimal CSTR-then-PFR locus", () => {
    // -r_A(X) = 2*(1 - X) / (1 + 4*(1 - X))^2, F_A0 = 2.0 mol/s -> L(X) = (1 + 4*(1 - X))^2 / (1 - X)
    const lev = integrateLevenspiel({
      molarFlowA0: 2.0,
      rateAtConversion: (x) => (2 * (1 - x)) / Math.pow(1 + 4 * (1 - x), 2),
      targetConversion: 0.9,
      numIntervals: 64,
      numCstrStages: 4,
    });

    // Exact integral_{0.1}^{1} ((1 + 4u)^2 / u) du = 15.12 + ln(10)
    const exactPfrVol = 15.12 + Math.LN10;
    expect(lev.pfrVolume).toBeCloseTo(exactPfrVol, 11);
    expect(lev.quadratureErrorEstimate).toBeLessThan(1e-10);

    // Single CSTR at X = 0.9: 0.9 * (1 + 0.4)^2 / 0.1 = 9 * 1.96 = 17.64 L
    expect(lev.cstrVolume).toBeCloseTo(17.64, 11);

    // Interior minimum of L(X) occurs at 4*(1 - X_min) = 1 -> X_min = 0.75, L_min = 16.0 L
    expect(lev.minimumLevenspielPoint.conversion).toBeCloseTo(0.75, 6);
    expect(lev.minimumLevenspielPoint.levenspielValue).toBeCloseTo(16.0, 10);

    // Optimal CSTR (0 -> 0.75: 12.0 L) + PFR (0.75 -> 0.90: 1.62 + ln(2.5) L) beats standalone PFR!
    const exactOptimalCombo = 12.0 + 1.62 + Math.log(2.5);
    expect(lev.optimalCstrThenPfrVolume).toBeCloseTo(exactOptimalCombo, 9);
    expect(lev.optimalCstrThenPfrVolume).toBeLessThan(lev.pfrVolume);
  });

  it("captures autocatalytic reaction (A + R -> 2R) CSTR volume advantage over PFR below peak-rate conversion", () => {
    const thetaR = 0.05;
    const xOut = 0.45; // below peak rate conversion (1 - 0.05)/2 = 0.475
    const lev = integrateLevenspiel({
      molarFlowA0: 1.0,
      rateAtConversion: (x) => (1 - x) * (thetaR + x),
      targetConversion: xOut,
    });

    const exactPfr = Math.log((thetaR + xOut) / (thetaR * (1 - xOut))) / (1 + thetaR);
    const exactCstr = xOut / ((1 - xOut) * (thetaR + xOut));

    expect(lev.pfrVolume).toBeCloseTo(exactPfr, 11);
    expect(lev.cstrVolume).toBeCloseTo(exactCstr, 12);
    expect(lev.volumeRatioCstrToPfr).toBeLessThan(0.6);
  });

  it("integrates discrete Levenspiel tables via uniform Simpson (1/3 & 3/8) and non-uniform quadratic/PCHIP rules", () => {
    const fA0 = 2.5;
    // Cubic polynomial L(X) = 10 + 5*X + 12*X^2 + 20*X^3 over [0, 0.8] -> exact integral = 13.696 L
    const cubicL = (x: number): number => 10 + 5 * x + 12 * x * x + 20 * x * x * x;

    // 5 uniform points (4 intervals -> Composite Simpson 1/3)
    const uniform5 = [0, 0.2, 0.4, 0.6, 0.8].map((conversion) => ({
      conversion,
      rate: fA0 / cubicL(conversion),
    }));
    const res5 = integrateLevenspielTable({ molarFlowA0: fA0, points: uniform5, method: "simpson" });
    expect(res5.isUniformGrid).toBe(true);
    expect(res5.pfrVolume).toBeCloseTo(13.696, 12);
    expect(res5.cstrVolume).toBeCloseTo(0.8 * cubicL(0.8), 12);

    // 6 uniform points (5 odd intervals -> Simpson 1/3 + Simpson 3/8, still exact for cubics!)
    const uniform6 = [0, 0.16, 0.32, 0.48, 0.64, 0.8].map((conversion) => ({
      conversion,
      rate: fA0 / cubicL(conversion),
    }));
    const res6 = integrateLevenspielTable({ molarFlowA0: fA0, points: uniform6, method: "simpson" });
    expect(res6.isUniformGrid).toBe(true);
    expect(res6.pfrVolume).toBeCloseTo(13.696, 12);

    // Non-uniform Fogler conversion grid on quadratic L(X) = 10 + 5*X + 15*X^2 -> exact integral = 12.16 L
    const quadL = (x: number): number => 10 + 5 * x + 15 * x * x;
    const nonUniformPts = [0.4, 0, 0.8, 0.1, 0.7, 0.2, 0.6].map((conversion) => ({
      conversion,
      rate: fA0 / quadL(conversion),
    }));
    const resNonUniform = integrateLevenspielTable({
      molarFlowA0: fA0,
      points: nonUniformPts,
      method: "simpson",
    });
    expect(resNonUniform.isUniformGrid).toBe(false);
    expect(resNonUniform.pfrVolume).toBeCloseTo(12.16, 12);
    expect(resNonUniform.pchipPfrVolume).toBeCloseTo(12.16, 2);
  });

  it("compares PFR, single CSTR, and N-CSTR cascades side-by-side with consistent STY and space velocities", () => {
    const comp = compareFlowReactorsForConversion({
      targetConversion: 0.85,
      inletConcentrationMolPerL: 1.2,
      volumetricFlowLPerH: 60,
      rateConstant: 0.04,
      reactionOrder: 2,
      rateTimeUnit: "s",
      cstrSeriesCounts: [1, 2, 4, 8, 16],
      productMolarMassGPerMol: 100,
      selectivity: 0.95,
    });

    expect(comp.cstrSeries[0].reactorVolumeL).toBeCloseTo(comp.singleCstr.reactorVolumeL, 10);
    const expectedMassOutGPerH = 1.2 * 60 * 0.85 * 0.95 * 100;

    let prevRatio = Number.POSITIVE_INFINITY;
    let prevSty = 0;
    for (const entry of comp.cstrSeries) {
      expect(entry.volumeRatioToPfr).toBeLessThan(prevRatio);
      expect(entry.volumeRatioToPfr).toBeGreaterThan(1);
      expect(entry.spaceTimeYieldGPerLPerH!).toBeGreaterThan(prevSty);
      expect(entry.spaceTimeYieldGPerLPerH!).toBeLessThan(comp.pfr.spaceTimeYieldGPerLPerH!);
      expect(entry.reactorVolumeL * entry.spaceTimeYieldGPerLPerH!).toBeCloseTo(expectedMassOutGPerH, 8);
      prevRatio = entry.volumeRatioToPfr;
      prevSty = entry.spaceTimeYieldGPerLPerH!;
    }

    const styStandalone = computeSpaceTimeYield({
      reactorVolumeL: 5.0,
      molarFlowA0MolPerH: 20,
      conversion: 0.8,
      productMolarMassGPerMol: 150,
      selectivity: 0.9,
      stoichiometricRatioProductToA: 2,
      catalystMassG: 250,
    });
    // F_P = 20 * 0.8 * 0.9 * 2 = 28.8 mol/h -> 4320 g/h -> STY = 864 g L^-1 h^-1
    expect(styStandalone.spaceTimeYieldGPerLPerH).toBeCloseTo(864, 12);
    expect(styStandalone.catalystProductivityGPerGPerH).toBeCloseTo(4320 / 250, 12);

    const svStandalone = computeSpaceVelocities({
      reactorVolumeL: 2.0,
      volumetricFlowLPerH: 40,
      catalystBulkDensityGPerL: 500,
      feedDensityGPerL: 800,
    });
    expect(svStandalone.spaceTimeMin).toBeCloseTo(3.0, 12);
    expect(svStandalone.ghsvPerH).toBeCloseTo(20, 12);
    // Feed mass = 40 * 800 = 32000 g/h, W_cat = 1000 g -> WHSV = 32 h^-1
    expect(svStandalone.whsvPerH).toBeCloseTo(32, 12);
  });

  it("enforces physical domain and input validation guardrails", () => {
    expect(() => conversionFromDamkohler({ reactorType: "PFR", da: -0.1 })).toThrow(RangeError);
    expect(() => damkohlerFromConversion({ reactorType: "PFR", conversion: 1.0, reactionOrder: 1 })).toThrow(
      RangeError
    );
    expect(() => damkohlerFromConversion({ reactorType: "CSTR", conversion: 1.0, reactionOrder: 0.5 })).toThrow(
      RangeError
    );
    expect(() =>
      conversionFromDamkohler({ reactorType: "PFR", da: 1.0, expansionFactor: -1.0 })
    ).toThrow(RangeError);
    expect(() =>
      conversionFromDamkohler({ reactorType: "N_CSTR", numTanks: 0, da: 1.0 })
    ).toThrow(RangeError);
    expect(() =>
      integrateLevenspielTable({
        molarFlowA0: 1.0,
        points: [
          { conversion: 0.2, rate: 0.5 },
          { conversion: 0.2, rate: 0.4 },
        ],
      })
    ).toThrow(RangeError);
    expect(() =>
      sizeContinuousFlowReactor({
        reactorType: "PFR",
        inletConcentrationMolPerL: 1.0,
        volumetricFlowLPerH: 10,
        rateConstant: 0.1,
        targetConversion: 0.5,
        reactorVolumeL: 2.0,
      })
    ).toThrow(RangeError);
  });
});
