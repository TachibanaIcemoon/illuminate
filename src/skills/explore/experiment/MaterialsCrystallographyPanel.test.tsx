import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  analyzeUnitCellCrystallography,
  CU_KALPHA1_WAVELENGTH_A,
} from "../../../shared/scientific-engines/materials/unitCellMetricTensorDensity";
import { evaluatePerovskiteStability } from "../../../shared/scientific-engines/materials/perovskiteGoldschmidtBartel";
import {
  auditDftConvergenceGate,
  fitBirchMurnaghanEos,
} from "../../../shared/scientific-engines/materials/birchMurnaghanEosDft";
import {
  evaluateGpcMolarMassDistribution,
  evaluateMarkHouwinkViscosity,
} from "../../../shared/scientific-engines/materials/polymerGpcMarkHouwink";
import {
  fitMayoLewisReactivityRatios,
  predictCopolymerCompositionAndTg,
} from "../../../shared/scientific-engines/materials/copolymerMayoLewisFoxTg";
import { compareSurfaceEnergyModels } from "../../../shared/scientific-engines/materials/surfaceEnergyOwensWendt";
import {
  computeDlvoPotentialProfile,
  computeSchulzeHardyCcc,
  REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J,
} from "../../../shared/scientific-engines/materials/colloidDlvoZetaPotential";
import { fitAdsorptionIsothermSuite } from "../../../shared/scientific-engines/materials/adsorptionIsothermSuite";
import { simulatePlasmonicLsprSpectrum } from "../../../shared/scientific-engines/materials/plasmonicMieDrudeExtinction";
import { computePhotothermalRoperEfficiency } from "../../../shared/scientific-engines/materials/photothermalRoperEfficiency";
import {
  evaluateRobesonUpperBound,
  separateTimeLagDiffusivitySolubility,
} from "../../../shared/scientific-engines/materials/membranePermeabilityRobeson";
import { evaluateEngineeringThermoelectricCurve } from "../../../shared/scientific-engines/materials/thermoelectricZtWiedemannFranz";
import { analyzeStressStrainCurve } from "../../../shared/scientific-engines/materials/stressStrainMechanicalCurve";
import {
  MaterialsCrystallographyPanel,
  parseContactAngleMeasurementsText,
  parseKMeshSeriesText,
  parseMillerReflectionsText,
  parseThermoelectricCurveText,
  parseTwoColumnNumericText,
  renderDlvoBarrierSvg,
  renderStressStrainCurveSvg,
  toSvgDataUri,
} from "./MaterialsCrystallographyPanel";

describe("MaterialsCrystallographyPanel SSR & 13-Engine Materials Integration", () => {
  it("1. renders Sub-Tab 1 (Crystallography, Perovskite t/tau & DFT Birch-Murnaghan EOS Gate) SSR markup and supports collapsed state without <kbd>", () => {
    const html = renderToStaticMarkup(
      createElement(MaterialsCrystallographyPanel, {
        initialTab: "crystallography",
      }),
    );

    expect(html).toContain('data-testid="materials-crystallography-panel"');
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain('data-testid="materials-pane-crystallography"');
    expect(html).toContain('data-testid="cryst-kpi-volume"');
    expect(html).toContain("136.27 Å³");
    expect(html).toContain("四方晶系 (Tetragonal)");
    expect(html).toContain('data-testid="cryst-kpi-perovskite"');
    expect(html).toContain('data-testid="cryst-kpi-b0"');
    expect(html).toContain("GPa");
    expect(html).toContain('data-testid="cryst-kpi-dft-gate"');
    expect(html).toContain("PASS ✓");
    expect(html).not.toContain("<kbd");

    const collapsedHtml = renderToStaticMarkup(
      createElement(MaterialsCrystallographyPanel, {
        defaultCollapsed: true,
      }),
    );
    expect(collapsedHtml).toContain("展开材料工作台");
    expect(collapsedHtml).not.toContain('data-testid="materials-pane-crystallography"');
    expect(collapsedHtml).not.toContain("<kbd");
  });

  it("2. renders Sub-Tab 2 (Polymer GPC Mn/Mw/Đ, Mark-Houwink & Mayo-Lewis / Fox Tg) SSR markup", () => {
    const html = renderToStaticMarkup(
      createElement(MaterialsCrystallographyPanel, {
        initialTab: "polymers",
      }),
    );

    expect(html).toContain('data-testid="materials-pane-polymers"');
    expect(html).toContain('data-testid="poly-kpi-mn-mw"');
    expect(html).toContain("分散度 Đ =");
    expect(html).toContain('data-testid="poly-kpi-viscosity"');
    expect(html).toContain("mL/g");
    expect(html).toContain('data-testid="poly-kpi-mayo-lewis"');
    expect(html).toContain("alternating");
    expect(html).toContain('data-testid="poly-kpi-fox-tg"');
    expect(html).toContain("Benoit 普适校正真实分子量");
    expect(html).not.toContain("<kbd");
  });

  it("3. renders Sub-Tab 3 (Owens-Wendt Surface Free Energy, Colloid DLVO Zeta Barrier SVG & 5-Model Isotherm Suite) SSR markup", () => {
    const html = renderToStaticMarkup(
      createElement(MaterialsCrystallographyPanel, {
        initialTab: "surfaces",
      }),
    );

    expect(html).toContain('data-testid="materials-pane-surfaces"');
    expect(html).toContain('data-testid="surf-kpi-owrk"');
    expect(html).toContain("mN/m");
    expect(html).toContain('data-testid="surf-kpi-dlvo-barrier"');
    expect(html).toContain("k_B T");
    expect(html).toContain('data-testid="surf-kpi-ccc"');
    expect(html).toContain('data-testid="dlvo-potential-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("langmuir");
    expect(html).toContain("freundlich");
    expect(html).toContain("sips");
    expect(html).toContain("temkin");
    expect(html).toContain("dubinin-radushkevich");
    expect(html).not.toContain("<kbd");
  });

  it("4. renders Sub-Tab 4 (Au/Ag/Cu Plasmonic Mie LSPR Extinction SVG & Roper Photothermal Conversion SVG) via safe data:image/svg+xml <img>", () => {
    const html = renderToStaticMarkup(
      createElement(MaterialsCrystallographyPanel, {
        initialTab: "plasmonic-photothermal",
      }),
    );

    expect(html).toContain('data-testid="materials-pane-plasmonic-photothermal"');
    expect(html).toContain('data-testid="plas-kpi-lspr-nm"');
    expect(html).toContain('data-testid="plas-kpi-sensitivity"');
    expect(html).toContain("nm/RIU");
    expect(html).toContain('data-testid="plas-kpi-eta-pt"');
    expect(html).toContain('data-testid="plas-kpi-eta-solar"');
    expect(html).toContain('data-testid="plasmonic-lspr-svg-img"');
    expect(html).toContain('data-testid="photothermal-roper-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,%3Csvg');
    expect(html).not.toContain("<kbd");
  });

  it("5. renders Sub-Tab 5 (Gas Membrane Robeson Upper Bound, Thermoelectric ZT & Tensile Stress-Strain Toughness) SSR markup", () => {
    const html = renderToStaticMarkup(
      createElement(MaterialsCrystallographyPanel, {
        initialTab: "functional-transport",
      }),
    );

    expect(html).toContain('data-testid="materials-pane-functional-transport"');
    expect(html).toContain('data-testid="func-kpi-robeson"');
    expect(html).toContain("between_2008_and_2019_upper_bounds");
    expect(html).toContain('data-testid="func-kpi-zt"');
    expect(html).toContain("(ZT)_eng =");
    expect(html).toContain('data-testid="func-kpi-modulus-yield"');
    expect(html).toContain("195.0 GPa");
    expect(html).toContain('data-testid="func-kpi-toughness"');
    expect(html).toContain("MJ/m³");
    expect(html).toContain('data-testid="stress-strain-svg-img"');
    expect(html).toContain('src="data:image/svg+xml;charset=utf-8,%3Csvg');
    expect(html).not.toContain("<kbd");
  });

  it("6. executes Crystallography Metric Tensor, Perovskite Goldschmidt/Bartel, and Birch-Murnaghan EOS + DFT Convergence Gate deterministically", () => {
    const hkls = parseMillerReflectionsText("(1 0 1)\n0, 0, 4\n0 0 0\n2 0 0");
    expect(hkls).toEqual([
      [1, 0, 1],
      [0, 0, 4],
      [2, 0, 0],
    ]);

    const unitCell = analyzeUnitCellCrystallography({
      cell: { a: 3.7845, b: 3.7845, c: 9.5143, alphaDeg: 90, betaDeg: 90, gammaDeg: 90 },
      reflections: hkls,
      wavelengthA: CU_KALPHA1_WAVELENGTH_A,
      formulaMolarMassGPerMol: 79.866,
      formulaUnitsZ: 4,
      bulkOrMeasuredDensityGPerCm3: 3.62,
    });
    expect(unitCell.metrics.metricCrystalSystem).toBe("tetragonal");
    expect(unitCell.metrics.volumeA3).toBeCloseTo(136.268, 2);
    expect(unitCell.densityAndPorosity?.rhoCalcGPerCm3).toBeCloseTo(3.893, 2);
    expect(unitCell.reflections[0]?.dSpacingA).toBeCloseTo(3.5165, 3);

    const doublePerovskite = evaluatePerovskiteStability({
      siteA: "Cs+",
      siteB: "Ag+",
      siteBPrime: "Bi3+",
      siteX: "Br-",
    });
    expect(doublePerovskite.formulaType).toBe("A2BBPrimeX6");
    expect(doublePerovskite.chargeNeutrality.isChargeNeutral).toBe(true);
    expect(doublePerovskite.isBartelStable).toBe(true);
    expect(doublePerovskite.doublePerovskiteMetrics?.rockSaltOrderingTendency).toBe("strong");

    const evPoints = parseTwoColumnNumericText(
      "37.5, -10.7522\n38.6, -10.8031\n39.7, -10.8321\n40.9, -10.8420\n42.1, -10.8323\n43.3, -10.8056",
    ).map(([volumeA3, energyEv]) => ({ volumeA3, energyEv }));
    const bm3 = fitBirchMurnaghanEos(evPoints, { atomCount: 2, cellType: "primitive-fcc" });
    expect(bm3.converged).toBe(true);
    expect(bm3.v0A3).toBeCloseTo(40.88, 1);
    expect(bm3.b0GPa).toBeGreaterThan(85);
    expect(bm3.b0GPa).toBeLessThan(92);
    expect(bm3.cubicLatticeConstantA).toBeCloseTo(5.468, 2);

    const kMeshSeries = parseKMeshSeriesText("4x4x4, -10.8120\n8x8x8, -10.8412\n12x12x12, -10.8420");
    expect(kMeshSeries).toHaveLength(3);
    const gate = auditDftConvergenceGate({
      atomCount: 2,
      thresholdMeVPerAtom: 1.0,
      enmaxEv: 245.3,
      encutSeries: [
        { encutEv: 300, totalEnergyEv: -10.818 },
        { encutEv: 400, totalEnergyEv: -10.8406 },
        { encutEv: 600, totalEnergyEv: -10.842 },
      ],
      kMeshSeries,
    });
    expect(gate.gatePassed).toBe(true);
    expect(gate.encutReport?.recommendedEosEncutEv).toBe(400);
    expect(gate.kMeshReport?.recommendedKMeshLabel).toBe("8x8x8");
  });

  it("7. executes Polymer GPC/Mark-Houwink/Mayo-Lewis/Fox-Tg and Surface/DLVO/5-Model Isotherm helpers deterministically", () => {
    const gpc = evaluateGpcMolarMassDistribution(
      [
        { molarMass: 40000, signal: 0.25 },
        { molarMass: 50000, signal: 1.0 },
        { molarMass: 60000, signal: 0.25 },
      ],
      { markHouwink: { K: 0.0141, a: 0.7, unit: "mL/g" }, repeatUnitMolarMass: 104.15 },
    );
    expect(gpc.mw).toBeGreaterThan(gpc.mn);
    expect(gpc.dispersity).toBeGreaterThan(1.0);
    expect(gpc.dispersity).toBeLessThan(1.05);

    const mh = evaluateMarkHouwinkViscosity({ K: 0.0141, a: 0.7, unit: "mL/g" }, 50000);
    expect(mh.conformation).toBe("good_solvent_expanded_coil");
    expect(mh.viscometricHydrodynamicRadiusNm).toBeGreaterThan(4);

    const copoly = predictCopolymerCompositionAndTg({
      f1: 0.5,
      r1: 0.52,
      r2: 0.46,
      molarMass1: 104.15,
      molarMass2: 100.12,
      tg1C: 100,
      tg2C: 105,
    });
    expect(copoly.F1).toBeCloseTo(0.508, 2);
    expect(copoly.foxTgC).toBeGreaterThan(100);
    expect(copoly.foxTgC).toBeLessThan(105);

    const mlFit = fitMayoLewisReactivityRatios([
      { f1: 0.2, F1: 0.2846 },
      { f1: 0.5, F1: 0.5101 },
      { f1: 0.8, F1: 0.7342 },
    ]);
    expect(mlFit.r1).toBeCloseTo(0.52, 2);
    expect(mlFit.r2).toBeCloseTo(0.46, 2);

    const caList = parseContactAngleMeasurementsText(
      "water, 112.0\ndiiodomethane, 82.0\nethylene glycol, 88.5",
    );
    expect(caList).toHaveLength(3);
    const sfe = compareSurfaceEnergyModels(caList);
    expect(sfe.owensWendt.gammaTotalMnPerM).toBeGreaterThan(15);
    expect(sfe.owensWendt.polarityPercent).toBeLessThan(10);

    const dlvo = computeDlvoPotentialProfile({
      particleRadiusNm: 25,
      zetaPotentialMv: -42,
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.amorphousSilica,
      salt: { concentrationMm: 5, cationValence: 1 },
    });
    expect(dlvo.hasEnergyBarrier).toBe(true);
    expect(dlvo.barrierHeightKt).toBeGreaterThan(15);
    expect(dlvo.stabilityRegime).toBe("kinetically_stable");
    const dlvoUri = toSvgDataUri(renderDlvoBarrierSvg(dlvo));
    expect(dlvoUri.startsWith("data:image/svg+xml;charset=utf-8,%3Csvg")).toBe(true);

    const ccc = computeSchulzeHardyCcc({
      hamakerConstantJ: REFERENCE_HAMAKER_CONSTANTS_IN_WATER_J.amorphousSilica,
      counterionValence: 1,
      zetaPotentialMv: -42,
    });
    expect(ccc.valenceComparison[0]!.cccMm).toBeGreaterThan(ccc.valenceComparison[1]!.cccMm);

    const isoSuite = fitAdsorptionIsothermSuite(
      [
        { ce: 2, qe: 34.2 },
        { ce: 5, qe: 66.8 },
        { ce: 12, qe: 108.5 },
        { ce: 25, qe: 145.2 },
        { ce: 50, qe: 173.6 },
        { ce: 100, qe: 192.4 },
        { ce: 180, qe: 203.8 },
      ],
      { temperatureC: 25 },
    );
    expect(isoSuite.rankings).toHaveLength(5);
    expect(isoSuite.models.langmuir.rSquared).toBeGreaterThan(0.99);
  });

  it("8. executes Plasmonic Mie LSPR, Roper Photothermal, Robeson Membrane, Thermoelectric ZT, and Tensile Stress-Strain engines deterministically", () => {
    const lspr = simulatePlasmonicLsprSpectrum({
      metal: "Au",
      radiusNm: 10,
      mediumRefractiveIndex: 1.333,
      minWavelengthNm: 400,
      maxWavelengthNm: 700,
      stepNm: 2,
    });
    expect(lspr.lambdaLsprNm).toBeGreaterThan(510);
    expect(lspr.lambdaLsprNm).toBeLessThan(535);
    expect(lspr.svg).toContain("<svg");

    const roper = computePhotothermalRoperEfficiency({
      ambientTempC: 25.0,
      coolingCurve: [
        { timeSec: 0, tempC: 48.6 },
        { timeSec: 120, tempC: 39.01 },
        { timeSec: 240, tempC: 33.31 },
        { timeSec: 420, tempC: 28.8 },
        { timeSec: 720, tempC: 25.98 },
      ],
      solutionMassGrams: 1.0,
      containerMassGrams: 0.45,
      laserPowerWatts: 1.0,
      absorbanceAtWavelength: 0.88,
      baselineHeatMw: 18.0,
    });
    expect(roper.tauSec).toBeCloseTo(230, -1);
    expect(roper.etaPtPercent).toBeGreaterThan(20);
    expect(roper.etaPtPercent).toBeLessThan(95);
    expect(roper.svg).toContain("<svg");

    const robeson = evaluateRobesonUpperBound({
      gasPair: "CO2/N2",
      fastGasPermeabilityBarrer: 6500,
      slowGasPermeabilityBarrer: 340,
    });
    expect(robeson.idealSelectivity).toBeCloseTo(6500 / 340, 4);
    expect(robeson.bound2008.surpassesUpperBound).toBe(true);
    expect(robeson.performanceTier).toBe("between_2008_and_2019_upper_bounds");

    const timeLag = separateTimeLagDiffusivitySolubility({
      thickness: 45,
      thicknessUnit: "um",
      timeLagSeconds: 18.5,
      permeabilityBarrer: 6500,
    });
    expect(timeLag.permeanceGpu).toBeCloseTo(6500 / 45, 3);
    expect(timeLag.diffusivityCm2PerS).toBeGreaterThan(0);

    const tePts = parseThermoelectricCurveText(
      "T, S, sigma, kappa\n300, 510, 12, 0.68\n600, 430, 42, 0.45\n823, 340, 82, 0.36",
      "kim",
    );
    expect(tePts).toHaveLength(3);
    const teEng = evaluateEngineeringThermoelectricCurve({ points: tePts });
    expect(teEng.peakZt).toBeGreaterThan(2.0);
    expect(teEng.engineeringMaxEfficiencyPercent).toBeGreaterThan(8.0);

    const tensile = analyzeStressStrainCurve(
      [
        { strain: 0.0, stress: 0.0 },
        { strain: 0.04, stress: 78.0 },
        { strain: 0.08, stress: 156.0 },
        { strain: 0.12, stress: 234.0 },
        { strain: 0.2, stress: 248.0 },
        { strain: 0.33, stress: 256.0 },
        { strain: 0.4, stress: 261.0 },
        { strain: 1.0, stress: 285.0 },
        { strain: 5.0, stress: 390.0 },
        { strain: 15.0, stress: 532.0 },
        { strain: 35.0, stress: 615.0 },
        { strain: 48.0, stress: 515.0 },
      ],
      { mode: "tension", strainUnit: "percent", stressUnit: "MPa" },
    );
    expect(tensile.youngsModulusGPa).toBeCloseTo(195.0, 1);
    expect(tensile.hasYieldPoint).toBe(true);
    expect(tensile.yieldStrength02MPa).toBeGreaterThan(250);
    expect(tensile.yieldStrength02MPa).toBeLessThan(262);
    expect(tensile.utsMPa).toBe(615.0);
    expect(tensile.toughnessMJPerM3).toBeGreaterThan(200);
    expect(tensile.ductilityClassification).toBe("ductile");
    expect(renderStressStrainCurveSvg(tensile)).toContain("<svg");
  });
});
