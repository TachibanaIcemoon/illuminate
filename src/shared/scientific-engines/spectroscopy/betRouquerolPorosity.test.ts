import { describe, expect, it } from "vitest";
import {
  AVOGADRO_CONSTANT,
  STP_VOLUME_CM3_PER_MMOL,
  analyzePhysisorptionPorosity,
  computeHalseyThicknessNm,
  computeHarkinsJuraTPlot,
  computeHarkinsJuraThicknessNm,
  computeKelvinHalseyBjh,
  computeKelvinRadiusNm,
  computeRouquerolBetSurfaceArea,
  convertMmolPerGToCm3StpPerG,
  evaluateBetWindow,
  resolveAdsorbateProperties,
  type IsothermPoint,
} from "./betRouquerolPorosity.js";

/** Solves r_K(x) + t_Halsey(x) = targetRadiusNm for relative pressure x in (0, 1) via bisection. */
function invertKelvinHalseyRadiusToPressure(targetRadiusNm: number): number {
  let lo = 0.05;
  let hi = 0.999;
  for (let iter = 0; iter < 70; iter += 1) {
    const mid = 0.5 * (lo + hi);
    const rp = computeKelvinRadiusNm(mid, "N2_77K") + computeHalseyThicknessNm(mid, 0.354);
    if (rp < targetRadiusNm) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

describe("betRouquerolPorosity analytical physisorption engine", () => {
  it("1. recovers exact BET monolayer capacity, C constant, and S_BET on an analytical N2 (77.35 K) isotherm with unit invariance", () => {
    const trueNmMmol = 3.2; // mmol/g
    const trueC = 121; // x_m = 1 / (sqrt(121) + 1) = 1/12 = 0.083333...
    const expectedSBet = trueNmMmol * AVOGADRO_CONSTANT * 0.162 * 1e-21; // ~312.1878 m^2/g

    const pressures = [0.02, 0.04, 0.06, 0.08, 0.1, 0.13, 0.16, 0.2, 0.24, 0.28, 0.3];
    const pointsMmol: IsothermPoint[] = pressures.map((x) => ({
      relativePressure: x,
      uptake: (trueNmMmol * trueC * x) / ((1 - x) * (1 + (trueC - 1) * x)),
    }));
    const pointsStp: IsothermPoint[] = pointsMmol.map((pt) => ({
      relativePressure: pt.relativePressure,
      uptake: convertMmolPerGToCm3StpPerG(pt.uptake),
    }));

    const resStp = computeRouquerolBetSurfaceArea(pointsStp, {
      adsorbate: "N2_77K",
      uptakeUnit: "cm3_STP_g",
    });
    const resMmol = computeRouquerolBetSurfaceArea(pointsMmol, {
      adsorbate: "N2",
      uptakeUnit: "mmol_g",
    });
    const resMolKg = computeRouquerolBetSurfaceArea(pointsMmol, {
      adsorbate: "N2_77K",
      uptakeUnit: "mol_kg",
    });

    expect(resStp.sBetM2PerG).toBeCloseTo(expectedSBet, 7);
    expect(resStp.betC).toBeCloseTo(trueC, 7);
    expect(resStp.monolayerCapacityMmolPerG).toBeCloseTo(trueNmMmol, 8);
    expect(resStp.monolayerCapacityCm3StpPerG).toBeCloseTo(
      trueNmMmol * STP_VOLUME_CM3_PER_MMOL,
      6,
    );
    expect(resStp.rSquared).toBeCloseTo(1, 12);
    expect(resStp.sBetStdErrM2PerG).toBeLessThan(1e-8);
    expect(resStp.criteriaAudit.allFourPassed).toBe(true);
    expect(resStp.criteriaAudit.theoreticalMonolayerPressure).toBeCloseTo(1 / 12, 8);

    // Exact invariance across volumetric and IUPAC molar uptake conventions
    expect(resMmol.sBetM2PerG).toBeCloseTo(resStp.sBetM2PerG, 9);
    expect(resMolKg.sBetM2PerG).toBeCloseTo(resStp.sBetM2PerG, 9);
  });

  it("2. scales Argon (87.30 K, sigma = 0.142 nm^2) vs Nitrogen (77.35 K, sigma = 0.162 nm^2) surface area and liquid volume accurately", () => {
    const nmMmol = 4.5;
    const betC = 85;
    const pressures = [0.03, 0.06, 0.09, 0.12, 0.16, 0.2, 0.25, 0.3];
    const pointsMmol: IsothermPoint[] = pressures.map((x) => ({
      relativePressure: x,
      uptake: (nmMmol * betC * x) / ((1 - x) * (1 + (betC - 1) * x)),
    }));

    const n2Res = computeRouquerolBetSurfaceArea(pointsMmol, {
      adsorbate: "N2_77K",
      uptakeUnit: "mmol_g",
    });
    const arRes = computeRouquerolBetSurfaceArea(pointsMmol, {
      adsorbate: "Ar_87K",
      uptakeUnit: "mmol_g",
    });

    expect(arRes.sBetM2PerG / n2Res.sBetM2PerG).toBeCloseTo(0.142 / 0.162, 10);

    const arProps = resolveAdsorbateProperties("Ar");
    expect(arProps.temperatureK).toBeCloseTo(87.3, 4);
    expect(arProps.molarLiquidVolumeCm3PerMol).toBeCloseTo(39.948 / 1.3954, 6);
    expect(arRes.normalizedPoints[0]!.liquidVolumeCm3PerG).toBeCloseTo(
      pointsMmol[0]!.uptake * 1e-3 * (39.948 / 1.3954),
      9,
    );
  });

  it("3. enforces Rouquerol criteria on a Type I microporous MOF/zeolite where classical [0.05, 0.30] yields negative C and decreasing n(1 - P/P0)", () => {
    // Microporous Type I isotherm: steep Langmuir micropore filling (K = 95) + minor external BET film
    const pressures = [
      0.005, 0.01, 0.015, 0.02, 0.03, 0.04, 0.05, 0.06, 0.075, 0.09,
      0.11, 0.14, 0.17, 0.2, 0.24, 0.27, 0.3,
    ];
    const pointsStp: IsothermPoint[] = pressures.map((x) => {
      const nMicroMmol = (11.5 * 95 * x) / (1 + 95 * x);
      const nExtMmol = (0.25 * 80 * x) / ((1 - x) * (1 + 79 * x));
      return {
        relativePressure: x,
        uptake: convertMmolPerGToCm3StpPerG(nMicroMmol + nExtMmol),
      };
    });

    // Audit naive classical [0.05, 0.30] window: violates BOTH Criterion 1 and Criterion 2 (C < 0!)
    const classicalBet = evaluateBetWindow(pointsStp, 0.05, 0.3);
    expect(classicalBet.criteriaAudit.criterion1MonotonicRouquerol).toBe(false);
    expect(classicalBet.criteriaAudit.criterion2PositiveC).toBe(false);
    expect(classicalBet.betC).toBeLessThan(0);

    // Automated Rouquerol engine shifts into the low-pressure micropore-filling regime (< 0.095)
    const rouquerolBet = computeRouquerolBetSurfaceArea(pointsStp);
    expect(rouquerolBet.windowRelativePressure[1]).toBeLessThanOrEqual(
      rouquerolBet.rouquerolMaxRelativePressure,
    );
    expect(rouquerolBet.windowRelativePressure[1]).toBeLessThan(0.1);
    expect(rouquerolBet.betC).toBeGreaterThan(0);
    expect(rouquerolBet.rSquared).toBeGreaterThan(0.999);
    expect(rouquerolBet.criteriaAudit.criterion1MonotonicRouquerol).toBe(true);
    expect(rouquerolBet.criteriaAudit.criterion2PositiveC).toBe(true);
    expect(rouquerolBet.criteriaAudit.allFourPassed).toBe(true);
    expect(rouquerolBet.sBetM2PerG).toBeGreaterThan(950);
    expect(rouquerolBet.sBetM2PerG).toBeLessThan(1250);
  });

  it("4. isolates the pre-condensation linear BET window on a Type IV mesoporous silica isotherm with sharp capillary condensation", () => {
    const nmWallMmol = 6.0; // ~585.35 m^2/g
    const cWall = 90;
    const pressures = [
      0.03, 0.05, 0.08, 0.11, 0.14, 0.17, 0.2, 0.23, 0.26, 0.3,
      0.35, 0.45, 0.55, 0.6, 0.65, 0.72, 0.85, 0.95,
    ];
    const pointsMmol: IsothermPoint[] = pressures.map((x) => {
      const betPart = (nmWallMmol * cWall * x) / ((1 - x) * (1 + (cWall - 1) * x));
      // MCM-41-like capillary condensation onset curving upward above P/P0 ~ 0.28
      const condensationStep = 18.0 / (1 + Math.exp(-(x - 0.45) / 0.032));
      return { relativePressure: x, uptake: betPart + condensationStep };
    });

    const bet = computeRouquerolBetSurfaceArea(pointsMmol, {
      uptakeUnit: "mmol_g",
      maxSearchPressure: 0.4,
    });
    const expectedWallSBet = nmWallMmol * AVOGADRO_CONSTANT * 0.162 * 1e-21;

    expect(bet.windowRelativePressure[1]).toBeLessThanOrEqual(0.28);
    expect(bet.criteriaAudit.allFourPassed).toBe(true);
    expect(bet.rSquared).toBeGreaterThan(0.9999);
    expect(Math.abs(bet.sBetM2PerG - expectedWallSBet) / expectedWallSBet).toBeLessThan(0.01);
  });

  it("5. computes Harkins-Jura t-plot thickness and separates micropore volume V_micro from external surface area S_ext", () => {
    // Direct check of Harkins-Jura thickness at P/P0 = 0.10: 0.1 * sqrt(13.99 / 1.034) nm
    expect(computeHarkinsJuraThicknessNm(0.1)).toBeCloseTo(
      0.1 * Math.sqrt(13.99 / 1.034),
      10,
    );

    const n2 = resolveAdsorbateProperties("N2_77K");
    const trueVmicro = 0.185; // cm^3(liq)/g
    const trueSext = 94.5; // m^2/g
    const totalSBet = 620.0; // m^2/g

    const pressures = [0.08, 0.12, 0.16, 0.2, 0.25, 0.3, 0.35, 0.4, 0.44];
    const microMesoPoints: IsothermPoint[] = pressures.map((x) => {
      const tNm = computeHarkinsJuraThicknessNm(x);
      const vLiq = trueVmicro + 1e-3 * trueSext * tNm;
      const vStp = vLiq / n2.liquidVolumePerCm3Stp;
      return { relativePressure: x, uptake: vStp };
    });

    const tPlot = computeHarkinsJuraTPlot(microMesoPoints, {
      adsorbate: "N2_77K",
      uptakeUnit: "cm3_STP_g",
      sBetM2PerG: totalSBet,
    });

    expect(tPlot.microporeVolumeCm3PerG).toBeCloseTo(trueVmicro, 8);
    expect(tPlot.externalSurfaceAreaM2PerG).toBeCloseTo(trueSext, 6);
    expect(tPlot.microporeSurfaceAreaM2PerG).toBeCloseTo(totalSBet - trueSext, 6);
    expect(tPlot.rSquared).toBeCloseTo(1, 12);

    // Non-porous control (V_micro = 0): intercept is ~0 and S_ext matches whole surface
    const nonPorousPoints: IsothermPoint[] = pressures.map((x) => {
      const tNm = computeHarkinsJuraThicknessNm(x);
      const vLiq = 1e-3 * 140.0 * tNm;
      return { relativePressure: x, uptake: vLiq / n2.liquidVolumePerCm3Stp };
    });
    const nonPorousTPlot = computeHarkinsJuraTPlot(nonPorousPoints, { sBetM2PerG: 140.0 });
    expect(nonPorousTPlot.microporeVolumeCm3PerG).toBeCloseTo(0, 8);
    expect(nonPorousTPlot.externalSurfaceAreaM2PerG).toBeCloseTo(140.0, 6);
  });

  it("6. satisfies exact Kelvin-Halsey BJH cylindrical pore volume & annular film-thinning mass conservation on monodisperse mesopores", () => {
    // Verify Halsey thickness and Kelvin radius analytical formulas at P/P0 = 0.50
    expect(computeHalseyThicknessNm(0.5, 0.354)).toBeCloseTo(
      0.354 * Math.cbrt(-5 / Math.log(0.5)),
      10,
    );
    const n2 = resolveAdsorbateProperties("N2_77K");
    const expectedRk05 =
      (-2 * 8.85e-3 * (n2.molarLiquidVolumeCm3PerMol * 1e-6)) /
      (8.314462618 * 77.35 * Math.log(0.5)) *
      1e9;
    expect(computeKelvinRadiusNm(0.5, "N2_77K")).toBeCloseTo(expectedRk05, 10);

    // Synthetic monodisperse cylindrical mesopores: R_p = 4.00 nm (D_p = 8.00 nm), V_true = 0.640 cm^3/g
    const trueRadiusNm = 4.0;
    const trueDiameterNm = 8.0;
    const trueVolumeCm3PerG = 0.64;
    const trueWallAreaM2PerG = (4000 * trueVolumeCm3PerG) / trueDiameterNm; // 320.0 m^2/g

    // Bracket R_p = 4.00 nm symmetrically so step midpoint radius is exact 4.00 nm
    const xUpper = invertKelvinHalseyRadiusToPressure(4.04);
    const xLower = invertKelvinHalseyRadiusToPressure(3.96);

    const desorptionPressures = [0.97, 0.92, xUpper, xLower, 0.7, 0.6, 0.5, 0.42, 0.36];
    const desorptionPoints: IsothermPoint[] = desorptionPressures.map((x) => {
      if (x >= xUpper - 1e-12) {
        // Above capillary emptying: cylindrical pores are 100% liquid-filled
        return { relativePressure: x, uptake: trueVolumeCm3PerG / n2.liquidVolumePerCm3Stp };
      }
      // Below capillary emptying: core is empty, leaving annular Halsey film of thickness t(x)
      const tNm = computeHalseyThicknessNm(x, 0.354);
      const emptyCoreFraction = Math.pow((trueRadiusNm - tNm) / trueRadiusNm, 2);
      const remainingFilmLiqVol = trueVolumeCm3PerG * (1 - emptyCoreFraction);
      return { relativePressure: x, uptake: remainingFilmLiqVol / n2.liquidVolumePerCm3Stp };
    });

    const bjh = computeKelvinHalseyBjh(desorptionPoints, { adsorbate: "N2_77K" });

    // Every step after the single emptying bin (index 2: xUpper -> xLower) must have ZERO ghost pore volume
    expect(bjh.bins[2]!.deltaPoreVolumeCm3PerG).toBeCloseTo(trueVolumeCm3PerG, 8);
    for (let idx = 3; idx < bjh.bins.length; idx += 1) {
      expect(bjh.bins[idx]!.deltaPoreVolumeCm3PerG).toBeLessThan(1e-12);
    }

    expect(bjh.cumulativePoreVolumeCm3PerG).toBeCloseTo(trueVolumeCm3PerG, 8);
    expect(bjh.mesoporeVolume2To50NmCm3PerG).toBeCloseTo(trueVolumeCm3PerG, 8);
    expect(bjh.cumulativePoreAreaM2PerG).toBeCloseTo(trueWallAreaM2PerG, 6);
    expect(bjh.averagePoreDiameterNm).toBeCloseTo(trueDiameterNm, 8);
    expect(bjh.modalPoreDiameterNm).toBeCloseTo(trueDiameterNm, 8);
    expect(bjh.modalLogPoreDiameterNm).toBeCloseTo(trueDiameterNm, 8);
  });

  it("7. resolves bimodal mesoporous BJH size distributions and recovers total mesopore volume and hydraulic diameter", () => {
    const n2 = resolveAdsorbateProperties("N2_77K");
    const mode1 = { radiusNm: 2.5, volumeCm3PerG: 0.25, sigmaNm: 0.22 }; // D1 = 5.0 nm
    const mode2 = { radiusNm: 7.5, volumeCm3PerG: 0.4, sigmaNm: 0.65 }; // D2 = 15.0 nm

    // Quadrature grid of true cylindrical pore populations
    const gridRadii: number[] = [];
    for (let r = 1.6; r <= 14.0; r += 0.05) {
      gridRadii.push(r);
    }
    const rawWeights1 = gridRadii.map((r) =>
      Math.exp(-0.5 * Math.pow((r - mode1.radiusNm) / mode1.sigmaNm, 2)),
    );
    const rawWeights2 = gridRadii.map((r) =>
      Math.exp(-0.5 * Math.pow((r - mode2.radiusNm) / mode2.sigmaNm, 2)),
    );
    const sumW1 = rawWeights1.reduce((a, b) => a + b, 0);
    const sumW2 = rawWeights2.reduce((a, b) => a + b, 0);
    const subVolumes = gridRadii.map(
      (_, i) =>
        (mode1.volumeCm3PerG * rawWeights1[i]!) / sumW1 +
        (mode2.volumeCm3PerG * rawWeights2[i]!) / sumW2,
    );

    const pressures: number[] = [];
    for (let p = 0.985; p >= 0.355; p -= 0.015) {
      pressures.push(Number(p.toFixed(4)));
    }

    const desorptionPoints: IsothermPoint[] = pressures.map((x) => {
      const rpThreshold = computeKelvinRadiusNm(x, "N2_77K") + computeHalseyThicknessNm(x, 0.354);
      const tNm = computeHalseyThicknessNm(x, 0.354);
      let vLiq = 0;
      for (let i = 0; i < gridRadii.length; i += 1) {
        const r = gridRadii[i]!;
        const vGroup = subVolumes[i]!;
        if (r <= rpThreshold) {
          vLiq += vGroup;
        } else {
          const coreFrac = Math.pow(Math.max(0, r - tNm) / r, 2);
          vLiq += vGroup * (1 - coreFrac);
        }
      }
      return { relativePressure: x, uptake: vLiq / n2.liquidVolumePerCm3Stp };
    });

    const bjh = computeKelvinHalseyBjh(desorptionPoints);
    expect(bjh.cumulativePoreVolumeCm3PerG).toBeGreaterThan(0.62);
    expect(bjh.cumulativePoreVolumeCm3PerG).toBeLessThan(0.68);

    // Verify two clear local peaks in dVdLog10D near D ~ 5 nm and D ~ 15 nm
    const localMaximaDiameters: number[] = [];
    for (let i = 1; i < bjh.bins.length - 1; i += 1) {
      const prev = bjh.bins[i - 1]!.dVdLog10D;
      const curr = bjh.bins[i]!.dVdLog10D;
      const next = bjh.bins[i + 1]!.dVdLog10D;
      if (curr > prev && curr > next && curr > 0.2) {
        localMaximaDiameters.push(bjh.bins[i]!.poreDiameterNm);
      }
    }

    expect(localMaximaDiameters.some((d) => Math.abs(d - 5.0) < 0.7)).toBe(true);
    expect(localMaximaDiameters.some((d) => Math.abs(d - 15.0) < 1.5)).toBe(true);
  });

  it("8. runs the end-to-end analyzePhysisorptionPorosity pipeline on a hierarchical micro-mesoporous catalyst with hysteresis", () => {
    const n2 = resolveAdsorbateProperties("N2_77K");
    const adsPressures = [
      0.005, 0.01, 0.02, 0.035, 0.05, 0.07, 0.09, 0.12, 0.16, 0.2, 0.25, 0.3,
      0.36, 0.42, 0.5, 0.58, 0.66, 0.74, 0.82, 0.9, 0.96, 0.985,
    ];

    const vMicroLiq = 0.14; // cm^3/g micropores
    const sExt = 110.0; // m^2/g external + mesopore walls before condensation

    const adsorptionPoints: IsothermPoint[] = adsPressures.map((x) => {
      const microFill = vMicroLiq * ((110 * x) / (1 + 110 * x));
      const filmLiq = 1e-3 * sExt * computeHarkinsJuraThicknessNm(x);
      const mesoCondAds = 0.32 / (1 + Math.exp(-(x - 0.72) / 0.03));
      return {
        relativePressure: x,
        uptake: (microFill + filmLiq + mesoCondAds) / n2.liquidVolumePerCm3Stp,
      };
    });

    // H1 hysteresis: desorption empties slightly lower around P/P0 = 0.64
    const desPressures = [0.985, 0.94, 0.88, 0.8, 0.72, 0.67, 0.64, 0.61, 0.56, 0.48, 0.4];
    const desorptionPoints: IsothermPoint[] = desPressures.map((x) => {
      const microFill = vMicroLiq * ((110 * x) / (1 + 110 * x));
      const filmLiq = 1e-3 * sExt * computeHarkinsJuraThicknessNm(x);
      const mesoCondDes = 0.32 / (1 + Math.exp(-(x - 0.64) / 0.022));
      return {
        relativePressure: x,
        uptake: (microFill + filmLiq + mesoCondDes) / n2.liquidVolumePerCm3Stp,
      };
    });

    const report = analyzePhysisorptionPorosity({
      adsorptionPoints,
      desorptionPoints,
      adsorbate: "N2_77K",
    });

    expect(report.bjhBranch).toBe("desorption");
    expect(report.porosityRegime).toBe("hierarchical-micro-mesoporous");
    expect(report.bet.criteriaAudit.criterion1MonotonicRouquerol).toBe(true);
    expect(report.bet.betC).toBeGreaterThan(0);
    expect(report.tPlot.microporeVolumeCm3PerG).toBeGreaterThan(0.11);
    expect(report.tPlot.microporeVolumeCm3PerG).toBeLessThan(0.16);
    expect(report.bjh.mesoporeVolume2To50NmCm3PerG).toBeGreaterThan(0.25);
    expect(report.totalPoreVolumeCm3PerG).toBeGreaterThan(0.5);
    expect(report.microporeVolumeFraction).toBeGreaterThan(0.15);
    expect(report.microporeVolumeFraction).toBeLessThan(0.4);
  });

  it("9. handles unsorted points, duplicate P/P0 merging, (0, 0) origin anchors, and rejects pathological non-Rouquerol datasets", () => {
    const nm = 2.0;
    const c = 60;
    const betUptake = (x: number): number =>
      convertMmolPerGToCm3StpPerG((nm * c * x) / ((1 - x) * (1 + (c - 1) * x)));

    // Unsorted with (0, 0) origin and duplicate x = 0.15 entries
    const messyPoints: IsothermPoint[] = [
      { relativePressure: 0, uptake: 0 },
      { relativePressure: 0.25, uptake: betUptake(0.25) },
      { relativePressure: 0.05, uptake: betUptake(0.05) },
      { relativePressure: 0.15, uptake: betUptake(0.15) * 0.99 },
      { relativePressure: 0.15, uptake: betUptake(0.15) * 1.01 },
      { relativePressure: 0.1, uptake: betUptake(0.1) },
      { relativePressure: 0.2, uptake: betUptake(0.2) },
    ];

    const cleanRes = computeRouquerolBetSurfaceArea(messyPoints);
    expect(cleanRes.normalizedPoints).toHaveLength(5);
    expect(cleanRes.sBetM2PerG).toBeCloseTo(nm * AVOGADRO_CONSTANT * 0.162 * 1e-21, 5);

    // Out-of-bounds relative pressure >= 1 must throw RangeError
    expect(() =>
      computeRouquerolBetSurfaceArea([
        { relativePressure: 0.1, uptake: 20 },
        { relativePressure: 1.02, uptake: 90 },
      ]),
    ).toThrow(RangeError);

    // Pathological isotherm where n * (1 - P/P0) strictly decreases everywhere must throw
    const decreasingRouquerol: IsothermPoint[] = [0.05, 0.1, 0.15, 0.2, 0.25].map((x) => ({
      relativePressure: x,
      uptake: 50, // Constant n -> n(1 - x) strictly decreases at every step
    }));
    expect(() => computeRouquerolBetSurfaceArea(decreasingRouquerol)).toThrow(
      /No Rouquerol-compliant BET pressure window/,
    );
  });
});
