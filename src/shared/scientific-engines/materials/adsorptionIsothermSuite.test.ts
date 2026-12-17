import { describe, expect, it } from "vitest";
import {
  classifyDubininRadushkevichEnergy,
  computeLangmuirSeparationFactor,
  fitAdsorptionIsothermSuite,
  fitDubininRadushkevichIsotherm,
  fitFreundlichIsotherm,
  fitLangmuirIsotherm,
  fitSipsIsotherm,
  fitTemkinIsotherm,
  GAS_CONSTANT_R_J_PER_MOL_K,
  predictDubininRadushkevichIsotherm,
  predictFreundlichIsotherm,
  predictLangmuirIsotherm,
  predictSipsIsotherm,
  predictTemkinIsotherm,
} from "./adsorptionIsothermSuite.js";

describe("adsorptionIsothermSuite nonlinear equilibrium adsorption engine", () => {
  it("recovers exact Langmuir q_max, K_L, and R_L and ranks Langmuir #1 over 3-parameter Sips via AICc parsimony", () => {
    const trueQMax = 240.0; // mg/g
    const trueKL = 0.045; // L/mg
    const c0 = 250.0; // mg/L
    const ceGrid = [2, 5, 12, 25, 50, 90, 140, 200];

    const points = ceGrid.map((ce) => ({
      ce,
      qe: predictLangmuirIsotherm({ qMax: trueQMax, kL: trueKL }, ce),
    }));

    const suite = fitAdsorptionIsothermSuite(points, { initialConcentrationC0: c0 });
    const langmuir = suite.models.langmuir;

    expect(langmuir.qMax).toBeCloseTo(trueQMax, 8);
    expect(langmuir.kL).toBeCloseTo(trueKL, 9);
    expect(langmuir.referenceC0).toBe(c0);
    expect(langmuir.rL).toBeCloseTo(1 / (1 + trueKL * c0), 11);
    expect(langmuir.separationRegime).toBe("favorable");
    expect(langmuir.rSquared).toBeCloseTo(1.0, 12);
    expect(langmuir.rmse).toBeCloseTo(0.0, 10);

    // Sips reduces to Langmuir at n_S = 1, so both reach machine-zero error,
    // and AICc parsimony must prefer 2-parameter Langmuir (K=3) over 3-parameter Sips (K=4).
    expect(suite.models.sips.nS).toBeCloseTo(1.0, 5);
    expect(suite.bestModelByAicc).toBe("langmuir");
    expect(langmuir.aicc).toBeLessThan(suite.models.sips.aicc);

    // Check separation factor helper edge regimes
    expect(computeLangmuirSeparationFactor(0, 100).regime).toBe("linear");
    expect(computeLangmuirSeparationFactor(1e9, 100).regime).toBe("irreversible");
  });

  it("outperforms classical Lineweaver-Burk 1/q_e linearization under low-concentration additive measurement noise", () => {
    const trueQMax = 150.0;
    const trueKL = 0.06;
    const ceGrid = [1.0, 3.0, 8.0, 20.0, 45.0, 90.0, 160.0, 240.0];
    const noise = [-1.4, 0.5, -0.6, 0.8, -0.7, 0.9, -0.5, 0.6];

    const points = ceGrid.map((ce, idx) => ({
      ce,
      qe: predictLangmuirIsotherm({ qMax: trueQMax, kL: trueKL }, ce) + noise[idx]!,
    }));

    const nlFit = fitLangmuirIsotherm(points);

    // Compare against unweighted Lineweaver-Burk 1/qe = 1/qMax + (1/(qMax*kL)) * (1/Ce)
    const invCe = points.map((p) => 1 / p.ce);
    const invQe = points.map((p) => 1 / p.qe);
    const meanX = invCe.reduce((a, b) => a + b, 0) / points.length;
    const meanY = invQe.reduce((a, b) => a + b, 0) / points.length;
    const sxx = invCe.reduce((acc, x) => acc + (x - meanX) ** 2, 0);
    const sxy = invCe.reduce((acc, x, i) => acc + (x - meanX) * (invQe[i]! - meanY), 0);
    const lbSlope = sxy / sxx;
    const lbIntercept = meanY - lbSlope * meanX;
    const lbQMax = 1 / lbIntercept;

    const nlQMaxError = Math.abs(nlFit.qMax - trueQMax);
    const lbQMaxError = Math.abs(lbQMax - trueQMax);

    expect(nlQMaxError).toBeLessThan(2.5);
    expect(nlQMaxError).toBeLessThan(lbQMaxError / 4);
    expect(nlFit.qMaxStdErr).toBeDefined();
    expect(nlFit.qMaxStdErr!).toBeGreaterThan(0);
    expect(nlFit.kLStdErr!).toBeGreaterThan(0);
  });

  it("recovers Freundlich K_F and 1/n accurately and classifies favorable, linear, and cooperative regimes", () => {
    const trueKF = 18.5;
    const trueInvN = 0.42;
    const ceGrid = [1, 3, 7, 15, 30, 60, 110, 180];

    const points = ceGrid.map((ce) => ({
      ce,
      qe: predictFreundlichIsotherm({ kF: trueKF, invN: trueInvN }, ce),
    }));

    const suite = fitAdsorptionIsothermSuite(points);
    const fr = suite.models.freundlich;

    expect(fr.kF).toBeCloseTo(trueKF, 8);
    expect(fr.invN).toBeCloseTo(trueInvN, 9);
    expect(fr.n).toBeCloseTo(1 / trueInvN, 8);
    expect(fr.favorabilityRegime).toBe("favorable");
    expect(suite.bestModelByAicc).toBe("freundlich");
    expect(suite.bestModelByRSquared).toBe("freundlich");
    expect(suite.bestModelByRmse).toBe("freundlich");

    // Cooperative S-type regime (1/n > 1)
    const coopFit = fitFreundlichIsotherm(
      [1, 2, 4, 8, 16].map((ce) => ({
        ce,
        qe: predictFreundlichIsotherm({ kF: 2.1, invN: 1.45 }, ce),
      })),
    );
    expect(coopFit.invN).toBeCloseTo(1.45, 8);
    expect(coopFit.favorabilityRegime).toBe("cooperative");

    // Linear C-type partitioning regime (1/n = 1)
    const linearFit = fitFreundlichIsotherm(
      [1, 5, 10, 20, 40].map((ce) => ({
        ce,
        qe: predictFreundlichIsotherm({ kF: 3.5, invN: 1.0 }, ce),
      })),
    );
    expect(linearFit.invN).toBeCloseTo(1.0, 8);
    expect(linearFit.favorabilityRegime).toBe("linear");
  });

  it("recovers 3-parameter Sips (q_max, K_S, n_S) on heterogeneous saturating isotherms and ranks Sips #1", () => {
    const trueQMax = 185.0;
    const trueKS = 0.08; // half-saturation Ce = 12.5 mg/L
    const trueNS = 0.58; // strong heterogeneity + monolayer plateau
    const ceGrid = [0.5, 1.5, 4, 10, 20, 45, 90, 160, 240, 350];

    const points = ceGrid.map((ce) => ({
      ce,
      qe: predictSipsIsotherm({ qMax: trueQMax, kS: trueKS, nS: trueNS }, ce),
    }));

    const suite = fitAdsorptionIsothermSuite(points);
    const sips = suite.models.sips;

    expect(sips.qMax).toBeCloseTo(trueQMax, 6);
    expect(sips.kS).toBeCloseTo(trueKS, 7);
    expect(sips.nS).toBeCloseTo(trueNS, 7);
    expect(sips.kLF).toBeCloseTo(Math.pow(trueKS, trueNS), 7);
    expect(sips.halfSaturationCe).toBeCloseTo(1 / trueKS, 6);
    expect(sips.rSquared).toBeCloseTo(1.0, 12);

    expect(suite.bestModelByAicc).toBe("sips");
    expect(suite.bestModelByRSquared).toBe("sips");
    expect(suite.bestModelByRmse).toBe("sips");
    expect(suite.rankedByAicc[0]!.akaikeWeight!).toBeGreaterThan(0.999);
    // Neither pure Langmuir (n_S=1) nor unsaturated Freundlich can match Sips here
    expect(suite.models.langmuir.rSquared).toBeLessThan(0.995);
    expect(suite.models.freundlich.rSquared).toBeLessThan(0.985);
  });

  it("recovers Temkin A_T, B_T, and heat constant b_T (J/mol & kJ/mol) across Kelvin and Celsius inputs", () => {
    const temperatureC = 35; // 308.15 K
    const temperatureK = 308.15;
    const trueAT = 2.4; // L/mg
    const trueBTJPerMol = 165.0; // J/mol
    const trueBFactor = (GAS_CONSTANT_R_J_PER_MOL_K * temperatureK) / trueBTJPerMol;
    const ceGrid = [1.5, 3, 6, 12, 25, 50, 100, 200];

    const points = ceGrid.map((ce) => ({
      ce,
      qe: predictTemkinIsotherm({ aT: trueAT, bTemkinFactor: trueBFactor }, ce),
    }));

    const fitC = fitTemkinIsotherm(points, { temperatureC });
    const suiteK = fitAdsorptionIsothermSuite(points, { temperatureK });
    const fitK = suiteK.models.temkin;

    expect(fitC.temperatureK).toBeCloseTo(308.15, 10);
    expect(fitC.aT).toBeCloseTo(trueAT, 9);
    expect(fitC.bTemkinFactor).toBeCloseTo(trueBFactor, 9);
    expect(fitC.bTJPerMol).toBeCloseTo(trueBTJPerMol, 8);
    expect(fitC.bTKJPerMol).toBeCloseTo(trueBTJPerMol / 1000, 11);
    expect(fitC.hasLowCoverageExtrapolationWarning).toBe(false);

    expect(fitK.aT).toBeCloseTo(fitC.aT, 12);
    expect(fitK.bTJPerMol).toBeCloseTo(fitC.bTJPerMol, 12);
    expect(suiteK.bestModelByAicc).toBe("temkin");
  });

  it("classifies Dubinin-Radushkevich mean free energy E = 1/sqrt(2*beta) into physisorption (<8), ion-exchange (8..16), and chemisorption (>16 kJ/mol)", () => {
    const temperatureK = 298.15;

    // 1. Physisorption: E = 5.2 kJ/mol (< 8 kJ/mol)
    const ePhys = 5.2;
    const betaPhysKJ = 1 / (2 * ePhys * ePhys);
    const physCe = [0.02, 0.05, 0.12, 0.25, 0.6, 1.5, 4.0, 12.0];
    const physPoints = physCe.map((ce) => ({
      ce,
      qe: predictDubininRadushkevichIsotherm(
        { qMax: 95.0, betaMol2PerKJ2: betaPhysKJ, temperatureK },
        ce,
      ),
    }));

    const physSuite = fitAdsorptionIsothermSuite(physPoints, { temperatureK });
    const drPhys = physSuite.models.dubininRadushkevich;
    expect(drPhys.qMax).toBeCloseTo(95.0, 7);
    expect(drPhys.betaMol2PerKJ2).toBeCloseTo(betaPhysKJ, 9);
    expect(drPhys.betaMol2PerJ2).toBeCloseTo(betaPhysKJ * 1e-6, 15);
    expect(drPhys.meanFreeEnergyKJPerMol).toBeCloseTo(ePhys, 7);
    expect(drPhys.mechanism).toBe("physisorption");
    expect(physSuite.bestModelByAicc).toBe("dubinin-radushkevich");

    // 2. Ion-exchange: E = 11.5 kJ/mol (8..16 kJ/mol)
    const eIon = 11.5;
    const betaIonKJ = 1 / (2 * eIon * eIon);
    const ionCe = [1e-4, 5e-4, 2e-3, 8e-3, 3e-2, 0.15, 0.8];
    const ionPoints = ionCe.map((ce) => ({
      ce,
      qe: predictDubininRadushkevichIsotherm(
        { qMax: 4.2, betaMol2PerKJ2: betaIonKJ, temperatureK },
        ce,
      ),
    }));
    const drIon = fitDubininRadushkevichIsotherm(ionPoints, { temperatureK });
    expect(drIon.meanFreeEnergyKJPerMol).toBeCloseTo(eIon, 6);
    expect(drIon.mechanism).toBe("ion_exchange");

    // 3. Chemisorption: E = 21.0 kJ/mol (> 16 kJ/mol) with thermodynamic saturation Cs = 50 mg/L
    const eChem = 21.0;
    const betaChemKJ = 1 / (2 * eChem * eChem);
    const cs = 50.0;
    const chemCe = [1e-4, 5e-4, 2.5e-3, 1.5e-2, 0.1, 0.6, 4.0];
    const chemPoints = chemCe.map((ce) => ({
      ce,
      qe: predictDubininRadushkevichIsotherm(
        { qMax: 62.0, betaMol2PerKJ2: betaChemKJ, temperatureK, referenceConcentration: cs },
        ce,
      ),
    }));
    const drChem = fitDubininRadushkevichIsotherm(chemPoints, {
      temperatureK,
      saturationConcentrationCs: cs,
    });
    expect(drChem.referenceConcentration).toBe(cs);
    expect(drChem.meanFreeEnergyKJPerMol).toBeCloseTo(eChem, 6);
    expect(drChem.mechanism).toBe("chemisorption");

    // Exact boundary checks at 8.0 and 16.0 kJ/mol
    expect(classifyDubininRadushkevichEnergy(7.99).mechanism).toBe("physisorption");
    expect(classifyDubininRadushkevichEnergy(8.0).mechanism).toBe("ion_exchange");
    expect(classifyDubininRadushkevichEnergy(16.0).mechanism).toBe("ion_exchange");
    expect(classifyDubininRadushkevichEnergy(16.01).mechanism).toBe("chemisorption");
  });

  it("verifies exact R², RMSE, AIC, AICc, deltaAICc, Akaike weights, and multi-criteria rankings on experimental data", () => {
    // Experimental methylene blue onto mesoporous carbon batch equilibrium data (N = 8)
    const expPoints = [
      { ce: 1.8, qe: 34.2 },
      { ce: 5.4, qe: 71.5 },
      { ce: 12.1, qe: 112.8 },
      { ce: 24.6, qe: 149.4 },
      { ce: 48.0, qe: 179.1 },
      { ce: 85.5, qe: 198.6 },
      { ce: 136.0, qe: 210.2 },
      { ce: 195.0, qe: 217.5 },
    ];

    const suite = fitAdsorptionIsothermSuite(expPoints, {
      temperatureC: 25,
      initialConcentrationC0: 250,
    });

    expect(suite.sampleSize).toBe(8);
    expect(suite.rankings).toHaveLength(5);

    // Manually audit R², RMSE, AIC, and AICc formulas on Langmuir fit
    const n = expPoints.length;
    const meanQe = expPoints.reduce((acc, p) => acc + p.qe, 0) / n;
    const tss = expPoints.reduce((acc, p) => acc + (p.qe - meanQe) ** 2, 0);
    const lang = suite.models.langmuir;
    const manualRss = lang.predictedPoints.reduce(
      (acc, p) => acc + (p.observedQe - p.predictedQe) ** 2,
      0,
    );
    const manualR2 = 1 - manualRss / tss;
    const manualRmse = Math.sqrt(manualRss / n);
    const kLang = 3; // p = 2 + 1 variance parameter
    const manualAic = n * Math.log(manualRss / n) + 2 * kLang;
    const manualAicc = manualAic + (2 * kLang * (kLang + 1)) / (n - kLang - 1);

    expect(lang.rss).toBeCloseTo(manualRss, 10);
    expect(lang.rSquared).toBeCloseTo(manualR2, 12);
    expect(lang.rmse).toBeCloseTo(manualRmse, 12);
    expect(lang.aic).toBeCloseTo(manualAic, 10);
    expect(lang.aicc).toBeCloseTo(manualAicc, 10);

    // Sips is a superset of Langmuir, so its raw RSS must never exceed Langmuir's RSS
    expect(suite.models.sips.rss).toBeLessThanOrEqual(lang.rss + 1e-9);

    // Check monotonic ordering of all three ranking tables
    for (let i = 1; i < suite.rankedByAicc.length; i += 1) {
      expect(suite.rankedByAicc[i]!.aicc).toBeGreaterThanOrEqual(
        suite.rankedByAicc[i - 1]!.aicc,
      );
      expect(suite.rankedByRSquared[i]!.rSquared).toBeLessThanOrEqual(
        suite.rankedByRSquared[i - 1]!.rSquared,
      );
      expect(suite.rankedByRmse[i]!.rmse).toBeGreaterThanOrEqual(
        suite.rankedByRmse[i - 1]!.rmse,
      );
    }

    // Best AICc entry has deltaAicc = 0 and all Akaike weights sum to 1.0
    expect(suite.rankedByAicc[0]!.deltaAicc).toBeCloseTo(0, 12);
    const weightSum = suite.rankedByAicc.reduce((acc, r) => acc + (r.akaikeWeight ?? 0), 0);
    expect(weightSum).toBeCloseTo(1.0, 12);
  });

  it("handles small-sample AICc singularity at N = 5 where 3-parameter Sips (K = 4) has N - K - 1 = 0", () => {
    const fivePoints = [2, 8, 25, 75, 180].map((ce) => ({
      ce,
      qe: predictLangmuirIsotherm({ qMax: 120, kL: 0.05 }, ce),
    }));

    const suite = fitAdsorptionIsothermSuite(fivePoints);

    // For N = 5: 2-parameter models have K = 3 -> N - K - 1 = 1 > 0 (finite AICc),
    // whereas 3-parameter Sips has K = 4 -> N - K - 1 = 0 -> AICc = +Infinity.
    expect(Number.isFinite(suite.models.langmuir.aicc)).toBe(true);
    expect(suite.models.sips.aicc).toBe(Number.POSITIVE_INFINITY);
    expect(Number.isFinite(suite.models.sips.aic)).toBe(true);
    expect(suite.bestModelByAicc).toBe("langmuir");

    const sipsRanking = suite.rankedByAicc.find((r) => r.model === "sips")!;
    expect(sipsRanking.rankByAicc).toBe(5);
    expect(sipsRanking.akaikeWeight).toBe(0);

    const totalWeight = suite.rankedByAicc.reduce((acc, r) => acc + (r.akaikeWeight ?? 0), 0);
    expect(totalWeight).toBeCloseTo(1.0, 12);
  });

  it("enforces strict domain validation against non-physical concentrations, uptakes, and temperatures", () => {
    const valid = [
      { ce: 1, qe: 10 },
      { ce: 5, qe: 30 },
      { ce: 20, qe: 60 },
    ];

    // Insufficient points for suite / 3-parameter Sips
    expect(() => fitAdsorptionIsothermSuite(valid.slice(0, 2))).toThrow(RangeError);
    expect(() => fitSipsIsotherm(valid.slice(0, 2))).toThrow(RangeError);

    // Duplicate Ce values leaving fewer than 3 distinct concentrations
    expect(() =>
      fitAdsorptionIsothermSuite([
        { ce: 5, qe: 28 },
        { ce: 5, qe: 31 },
        { ce: 20, qe: 60 },
      ]),
    ).toThrow(RangeError);

    // Non-positive Ce or negative qe
    expect(() =>
      fitLangmuirIsotherm([
        { ce: 0, qe: 0 },
        { ce: 5, qe: 30 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitFreundlichIsotherm([
        { ce: 1, qe: -2 },
        { ce: 5, qe: 30 },
      ]),
    ).toThrow(RangeError);

    // All-zero qe
    expect(() =>
      fitLangmuirIsotherm([
        { ce: 1, qe: 0 },
        { ce: 5, qe: 0 },
      ]),
    ).toThrow(RangeError);

    // Invalid temperatures or reference concentrations
    expect(() => fitTemkinIsotherm(valid, { temperatureK: 0 })).toThrow(RangeError);
    expect(() => fitTemkinIsotherm(valid, { temperatureC: -273.15 })).toThrow(RangeError);
    expect(() => fitLangmuirIsotherm(valid, { initialConcentrationC0: -10 })).toThrow(RangeError);
    expect(() =>
      fitDubininRadushkevichIsotherm(valid, { saturationConcentrationCs: 0 }),
    ).toThrow(RangeError);
  });
});
