import { describe, expect, it } from "vitest";
import {
  fitHammettCorrelation,
  fitTaftCorrelation,
  getSubstituentSigma,
  HAMMETT_SIGMA_SCALES,
  HAMMETT_SUBSTITUENT_LIST,
  HAMMETT_SUBSTITUENT_TABLE,
  lookupHammettSubstituent,
  lookupTaftSubstituent,
  predictHammettResponse,
  TAFT_SUBSTITUENT_LIST,
} from "./hammettLferBreakpoint.js";

describe("hammettLferBreakpoint physical-organic LFER engine", () => {
  it("provides >= 40 curated aromatic substituents with authoritative sigma_p, sigma_m, sigma_plus, sigma_minus and resolves aliases/positions", () => {
    expect(HAMMETT_SUBSTITUENT_LIST.length).toBeGreaterThanOrEqual(40);
    expect(Object.keys(HAMMETT_SUBSTITUENT_TABLE).length).toBe(HAMMETT_SUBSTITUENT_LIST.length);
    expect(HAMMETT_SIGMA_SCALES).toEqual(["sigma_p", "sigma_m", "sigma_plus", "sigma_minus"]);

    for (const entry of HAMMETT_SUBSTITUENT_LIST) {
      expect(Number.isFinite(entry.sigma_p)).toBe(true);
      expect(Number.isFinite(entry.sigma_m)).toBe(true);
      expect(Number.isFinite(entry.sigma_plus)).toBe(true);
      expect(Number.isFinite(entry.sigma_minus)).toBe(true);
    }

    // Hansch, Leo & Taft (Chem. Rev. 1991, 91, 165) canonical benchmarks
    expect(HAMMETT_SUBSTITUENT_TABLE.H).toMatchObject({
      sigma_p: 0,
      sigma_m: 0,
      sigma_plus: 0,
      sigma_minus: 0,
    });
    expect(HAMMETT_SUBSTITUENT_TABLE.OMe).toMatchObject({
      sigma_p: -0.27,
      sigma_m: 0.12,
      sigma_plus: -0.78,
      sigma_minus: -0.26,
    });
    expect(HAMMETT_SUBSTITUENT_TABLE.NO2).toMatchObject({
      sigma_p: 0.78,
      sigma_m: 0.71,
      sigma_plus: 0.79,
      sigma_minus: 1.27,
    });
    expect(HAMMETT_SUBSTITUENT_TABLE.NMe2).toMatchObject({
      sigma_p: -0.83,
      sigma_m: -0.16,
      sigma_plus: -1.70,
      sigma_minus: -0.12,
    });
    expect(HAMMETT_SUBSTITUENT_TABLE["O-"]).toMatchObject({
      sigma_p: -0.81,
      sigma_m: -0.47,
      sigma_plus: -2.30,
      sigma_minus: -0.81,
    });

    // Alias and positional prefix resolution
    const pMethoxy = lookupHammettSubstituent("p-OCH3");
    expect(pMethoxy.entry.key).toBe("OMe");
    expect(pMethoxy.position).toBe("para");

    const mChloro = lookupHammettSubstituent("3-Cl");
    expect(mChloro.entry.key).toBe("Cl");
    expect(mChloro.position).toBe("meta");
    expect(getSubstituentSigma("m-OMe", "sigma_plus")).toBeCloseTo(0.12, 10);
    expect(getSubstituentSigma("p-OMe", "sigma_plus")).toBeCloseTo(-0.78, 10);
    expect(lookupHammettSubstituent("-COOMe").entry.key).toBe("CO2Me");
    expect(lookupHammettSubstituent("t-Bu").entry.key).toBe("tBu");

    expect(() => lookupHammettSubstituent("o-Cl")).toThrow(RangeError);
    expect(() => lookupHammettSubstituent("nonexistent_group")).toThrow(RangeError);
  });

  it("recovers ρ = +1.00 and bestSigmaScale = sigma_p for benzoic acid ionization pKa across mixed meta and para substituents", () => {
    const pKa0 = 4.204;
    const substituents = [
      { sub: "p-NMe2", sigma: -0.83 },
      { sub: "p-OMe", sigma: -0.27 },
      { sub: "p-Me", sigma: -0.17 },
      { sub: "H", sigma: 0.00 },
      { sub: "p-Cl", sigma: 0.23 },
      { sub: "m-Cl", sigma: 0.37 },
      { sub: "m-CF3", sigma: 0.43 },
      { sub: "p-CN", sigma: 0.66 },
      { sub: "p-NO2", sigma: 0.78 },
    ];

    const points = substituents.map(({ sub, sigma }) => ({
      substituent: sub,
      pKa: pKa0 - 1.0 * sigma,
    }));

    const fit = fitHammettCorrelation(points);

    expect(fit.bestSigmaScale).toBe("sigma_p");
    expect(fit.selectedScale).toBe("sigma_p");
    expect(fit.rho).toBeCloseTo(1.0, 11);
    expect(fit.intercept).toBeCloseTo(-pKa0, 11);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.breakpoint.detected).toBe(false);
    expect(fit.predictedPoints[5]!.sigma).toBeCloseTo(0.37, 10); // m-Cl uses sigma_m
    expect(fit.predictedPoints[6]!.sigma).toBeCloseTo(0.43, 10); // m-CF3 uses sigma_m
  });

  it("auto-selects Brown-Okamoto sigma_plus for cumyl chloride SN1 solvolysis (ρ⁺ = -4.54) and flags resonance-explained σ_p curvature", () => {
    const trueRhoPlus = -4.54;
    const k0 = 2.4e-4; // s^-1 at 25 °C in 90% aq. acetone
    const series = ["NMe2", "OH", "OMe", "Me", "H", "F", "Cl", "CF3", "NO2"];

    const points = series.map((substituent) => {
      const sigmaPlus = HAMMETT_SUBSTITUENT_TABLE[substituent]!.sigma_plus;
      return {
        substituent,
        rateConstant: k0 * Math.pow(10, trueRhoPlus * sigmaPlus),
      };
    });

    const autoFit = fitHammettCorrelation(points);

    expect(autoFit.bestSigmaScale).toBe("sigma_plus");
    expect(autoFit.bestLinearSigmaScale).toBe("sigma_plus");
    expect(autoFit.selectedScale).toBe("sigma_plus");
    expect(autoFit.rho).toBeCloseTo(trueRhoPlus, 10);
    expect(autoFit.predictedK0).toBeCloseTo(k0, 12);
    expect(autoFit.rSquared).toBeCloseTo(1.0, 12);
    expect(autoFit.breakpoint.detected).toBe(false);
    expect(autoFit.curvatureExplainedByResonanceScale).toBe(true);

    const sigmaPComparison = autoFit.scaleComparisons.find((c) => c.scale === "sigma_p")!;
    expect(sigmaPComparison.rSquared).toBeLessThan(0.97);
    expect(autoFit.rSquared - sigmaPComparison.rSquared).toBeGreaterThan(0.035);
    expect(autoFit.scaleComparisons[0]!.scale).toBe("sigma_plus");

    // Even when user explicitly pins sigmaScale: "sigma_p", engine still reports bestSigmaScale = "sigma_plus"
    const pinnedSigmaPFit = fitHammettCorrelation(points, { sigmaScale: "sigma_p" });
    expect(pinnedSigmaPFit.selectedScale).toBe("sigma_p");
    expect(pinnedSigmaPFit.bestSigmaScale).toBe("sigma_plus");
    expect(pinnedSigmaPFit.curvatureExplainedByResonanceScale).toBe(true);
  });

  it("auto-selects nucleophilic sigma_minus for para-π-acceptor-stabilized phenol ionization / SNAr (ρ⁻ = +2.23)", () => {
    const trueRhoMinus = 2.23;
    const log10K0 = -9.99; // phenol log10(Ka) in water at 25 °C
    const series = ["OMe", "Me", "H", "F", "Cl", "CO2Me", "COMe", "CHO", "CN", "SO2Me", "NO2"];

    const points = series.map((substituent) => {
      const sigmaMinus = HAMMETT_SUBSTITUENT_TABLE[substituent]!.sigma_minus;
      return {
        substituent,
        log10K: log10K0 + trueRhoMinus * sigmaMinus,
      };
    });

    const fit = fitHammettCorrelation(points);

    expect(fit.bestSigmaScale).toBe("sigma_minus");
    expect(fit.selectedScale).toBe("sigma_minus");
    expect(fit.rho).toBeCloseTo(trueRhoMinus, 10);
    expect(fit.intercept).toBeCloseTo(log10K0, 10);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.breakpoint.detected).toBe(false);

    const sigmaPComp = fit.scaleComparisons.find((c) => c.scale === "sigma_p")!;
    expect(fit.rSquared - sigmaPComp.rSquared).toBeGreaterThan(0.04);
  });

  it("auto-selects inductive sigma_m when resonance-donating groups (OH, OMe, F) react strictly via field/inductive withdrawal", () => {
    const trueRhoM = 1.65;
    const baseLog10K = -3.1;
    // Note: OH (+0.12) and OMe (+0.12) are electron-withdrawing on sigma_m, opposite to sigma_p (-0.37, -0.27)!
    const series = ["NMe2", "Me", "H", "OMe", "OH", "F", "Cl", "CF3", "CN", "NO2"];

    const points = series.map((substituent) => ({
      substituent,
      k: Math.pow(10, baseLog10K + trueRhoM * HAMMETT_SUBSTITUENT_TABLE[substituent]!.sigma_m),
    }));

    const fit = fitHammettCorrelation(points);

    expect(fit.bestSigmaScale).toBe("sigma_m");
    expect(fit.selectedScale).toBe("sigma_m");
    expect(fit.rho).toBeCloseTo(trueRhoM, 10);
    expect(fit.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.breakpoint.detected).toBe(false);
  });

  it("detects exact Hudson 2-segment V-shaped (concave-up) mechanism-change breakpoints for competing SN1 + SN2 pathways", () => {
    // Part A: Exact interior Hudson Type-1 intersection at σ_bp = +0.06 (strictly between H=0.00 and Cl=0.23)
    const trueSigmaBp = 0.06;
    const trueApexLog10K = -3.5;
    const trueRhoLeft = -3.2; // SN1 dissociative arm (EDGs)
    const trueRhoRight = 1.8; // SN2 associative arm (EWGs)
    const series = ["NMe2", "OH", "OMe", "Me", "H", "Cl", "CO2Me", "CF3", "CN", "NO2"];

    const exactVPoints = series.map((substituent) => {
      const sigma = HAMMETT_SUBSTITUENT_TABLE[substituent]!.sigma_p;
      const diff = sigma - trueSigmaBp;
      const log10K = trueApexLog10K + (diff <= 0 ? trueRhoLeft * diff : trueRhoRight * diff);
      return { substituent, rateConstant: Math.pow(10, log10K) };
    });

    const exactFit = fitHammettCorrelation(exactVPoints);

    expect(exactFit.bestSigmaScale).toBe("sigma_p");
    expect(exactFit.rSquared).toBeLessThan(0.35); // Single straight line fails completely on V-shape
    expect(exactFit.breakpoint.detected).toBe(true);
    expect(exactFit.breakpoint.isVShaped).toBe(true);
    expect(exactFit.breakpoint.isInvertedV).toBe(false);
    expect(exactFit.breakpoint.breakpointSigma!).toBeCloseTo(trueSigmaBp, 10);
    expect(exactFit.breakpoint.apexLog10K!).toBeCloseTo(trueApexLog10K, 10);
    expect(exactFit.breakpoint.rhoLeft!).toBeCloseTo(trueRhoLeft, 10);
    expect(exactFit.breakpoint.rhoRight!).toBeCloseTo(trueRhoRight, 10);
    expect(exactFit.breakpoint.deltaRho!).toBeCloseTo(trueRhoRight - trueRhoLeft, 10);
    expect(exactFit.breakpoint.rSquared!).toBeCloseTo(1.0, 12);
    expect(exactFit.breakpoint.pValue).toBe(0);
    expect(exactFit.breakpoint.curvatureType).toBe("concave_up_v_shape");
    expect(exactFit.breakpoint.mechanisticDiagnosis).toBe("competing_parallel_mechanisms");
    expect(exactFit.breakpoint.leftPointCount + exactFit.breakpoint.rightPointCount).toBe(
      series.length,
    );

    // Verify piecewise response prediction on both arms
    const predLeft = predictHammettResponse(exactFit, "OMe");
    expect(predLeft.predictedLog10K).toBeCloseTo(
      trueApexLog10K + trueRhoLeft * (-0.27 - trueSigmaBp),
      10,
    );
    const predRight = predictHammettResponse(exactFit, "NO2");
    expect(predRight.predictedLog10K).toBeCloseTo(
      trueApexLog10K + trueRhoRight * (0.78 - trueSigmaBp),
      10,
    );

    // Part B: Smooth physical kinetic superposition k_obs(σ) = k_SN1(σ) + k_SN2(σ)
    const kSn1At0 = 1.0e-3;
    const kSn2At0 = 1.0e-3; // Equal rates at σ = 0.00
    const smoothPoints = series.map((substituent) => {
      const s = HAMMETT_SUBSTITUENT_TABLE[substituent]!.sigma_p;
      const kObs = kSn1At0 * Math.pow(10, -3.4 * s) + kSn2At0 * Math.pow(10, 1.9 * s);
      return { substituent, rateConstant: kObs };
    });

    const smoothFit = fitHammettCorrelation(smoothPoints, { sigmaScale: "sigma_p" });
    expect(smoothFit.breakpoint.detected).toBe(true);
    expect(smoothFit.breakpoint.isVShaped).toBe(true);
    expect(smoothFit.breakpoint.pValue!).toBeLessThan(1e-5);
    expect(Math.abs(smoothFit.breakpoint.breakpointSigma! - 0.0)).toBeLessThan(0.08);
    expect(smoothFit.breakpoint.rhoLeft!).toBeLessThan(-2.8);
    expect(smoothFit.breakpoint.rhoRight!).toBeGreaterThan(1.5);
  });

  it("detects concave-down inverted-V breakpoints for sequential change in rate-determining step (Jencks carbonyl addition-dehydration)", () => {
    // Sequential steady-state flux: 1 / k_eff = 1 / k_step1 + 1 / k_step2
    // Step 1 (nucleophilic addition, RDS for EDGs): ρ_1 = +2.1
    // Step 2 (acid-catalyzed dehydration net flux, RDS for EWGs): ρ_2 = -2.4
    const series = ["NMe2", "OH", "OMe", "tBu", "Me", "H", "Cl", "CO2Me", "CF3", "CN", "NO2"];
    const k10 = 1.0e-2;
    const k20 = 2.0e-2; // Crossover k_1(σ) = k_2(σ) at (2.1 - (-2.4)) σ = log10(2) => σ_cross ≈ +0.0669

    const points = series.map((substituent) => {
      const s = HAMMETT_SUBSTITUENT_TABLE[substituent]!.sigma_p;
      const k1 = k10 * Math.pow(10, 2.1 * s);
      const k2 = k20 * Math.pow(10, -2.4 * s);
      const kEff = 1 / (1 / k1 + 1 / k2);
      return { substituent, rateConstant: kEff };
    });

    const fit = fitHammettCorrelation(points, { sigmaScale: "sigma_p" });

    expect(fit.breakpoint.detected).toBe(true);
    expect(fit.breakpoint.isInvertedV).toBe(true);
    expect(fit.breakpoint.isVShaped).toBe(false);
    expect(fit.breakpoint.deltaRho!).toBeLessThan(-3.5);
    expect(fit.breakpoint.curvatureType).toBe("concave_down_inverted_v");
    expect(fit.breakpoint.mechanisticDiagnosis).toBe("change_in_rate_determining_step");
    expect(Math.abs(fit.breakpoint.breakpointSigma! - Math.log10(2) / 4.5)).toBeLessThan(0.08);
    expect(fit.breakpoint.rSquared!).toBeGreaterThan(0.985);
  });

  it("computes exact OLS/WLS Student-t 95% CIs and avoids false-positive breakpoints on scattered single-mechanism data", () => {
    // Scattered single-mechanism ester saponification data around ρ = +2.45
    const rawData = [
      { substituent: "OMe", log10K: -2.68, sigmaLog10K: 0.03 },
      { substituent: "Me", log10K: -2.39, sigmaLog10K: 0.03 },
      { substituent: "H", log10K: -2.02, sigmaLog10K: 0.03 },
      { substituent: "F", log10K: -1.84, sigmaLog10K: 0.03 },
      { substituent: "Cl", log10K: -1.42, sigmaLog10K: 0.03 },
      { substituent: "CF3", log10K: -0.69, sigmaLog10K: 0.03 },
      { substituent: "NO2", log10K: -0.08, sigmaLog10K: 0.03 },
    ];

    const olsFit = fitHammettCorrelation(
      rawData.map(({ substituent, log10K }) => ({ substituent, log10K })),
      { sigmaScale: "sigma_p" },
    );

    // Manual OLS verification
    const n = rawData.length;
    const xs = rawData.map((d) => HAMMETT_SUBSTITUENT_TABLE[d.substituent]!.sigma_p);
    const ys = rawData.map((d) => d.log10K);
    const meanX = xs.reduce((a, b) => a + b, 0) / n;
    const meanY = ys.reduce((a, b) => a + b, 0) / n;
    const sxx = xs.reduce((acc, x) => acc + (x - meanX) ** 2, 0);
    const sxy = xs.reduce((acc, x, i) => acc + (x - meanX) * (ys[i]! - meanY), 0);
    const expectedSlope = sxy / sxx;
    const expectedIntercept = meanY - expectedSlope * meanX;
    const rss = xs.reduce(
      (acc, x, i) => acc + (ys[i]! - (expectedIntercept + expectedSlope * x)) ** 2,
      0,
    );
    const expectedSe = Math.sqrt(rss / (n - 2) / sxx);
    const tCrit5 = 2.5705818356363146; // t_{0.975, df=5}

    expect(olsFit.degreesOfFreedom).toBe(5);
    expect(olsFit.rho).toBeCloseTo(expectedSlope, 11);
    expect(olsFit.rhoStdErr!).toBeCloseTo(expectedSe, 11);
    expect(olsFit.tCritical95!).toBeCloseTo(tCrit5, 10);
    expect(olsFit.rhoCi95![0]).toBeCloseTo(expectedSlope - tCrit5 * expectedSe, 10);
    expect(olsFit.rhoCi95![1]).toBeCloseTo(expectedSlope + tCrit5 * expectedSe, 10);
    expect(olsFit.breakpoint.detected).toBe(false);
    expect(olsFit.breakpoint.pValue!).toBeGreaterThan(0.05);

    // Perturb one point severely (+0.9 log unit) with correspondingly large sigmaLog10K = 0.90;
    // WLS must protect ρ compared to unweighted OLS!
    const withNoisyOutlier = rawData.map((d, idx) =>
      idx === 0
        ? { substituent: d.substituent, log10K: d.log10K + 0.9, sigmaLog10K: 0.9 }
        : d,
    );
    const wlsOutlierFit = fitHammettCorrelation(withNoisyOutlier, { sigmaScale: "sigma_p" });
    const unweightedOutlierFit = fitHammettCorrelation(
      withNoisyOutlier.map(({ substituent, log10K }) => ({ substituent, log10K })),
      { sigmaScale: "sigma_p" },
    );

    expect(wlsOutlierFit.isWeighted).toBe(true);
    expect(Math.abs(wlsOutlierFit.rho - olsFit.rho)).toBeLessThan(0.03);
    expect(Math.abs(unweightedOutlierFit.rho - olsFit.rho)).toBeGreaterThan(0.35);
  });

  it("fits dual-parameter Taft aliphatic polar + steric LFER (ρ* σ* + δ E_s) and validates invalid inputs", () => {
    expect(TAFT_SUBSTITUENT_LIST.length).toBeGreaterThanOrEqual(20);
    expect(lookupTaftSubstituent("t-Bu").e_s).toBeCloseTo(-1.54, 10);

    const trueRhoStar = 2.48;
    const trueDeltaSteric = 0.95;
    const trueIntercept = -1.8;
    const rGroups = ["H", "Me", "Et", "iPr", "tBu", "Bn", "CH2Cl", "CHCl2", "CCl3"];

    const taftPoints = rGroups.map((substituent) => {
      const entry = lookupTaftSubstituent(substituent);
      const log10K =
        trueIntercept + trueRhoStar * entry.sigma_star + trueDeltaSteric * entry.e_s;
      return { substituent, rateConstant: Math.pow(10, log10K) };
    });

    const dualFit = fitTaftCorrelation(taftPoints);
    expect(dualFit.mode).toBe("dual");
    expect(dualFit.rhoStar).toBeCloseTo(trueRhoStar, 10);
    expect(dualFit.deltaSteric).toBeCloseTo(trueDeltaSteric, 10);
    expect(dualFit.intercept).toBeCloseTo(trueIntercept, 10);
    expect(dualFit.rSquared).toBeCloseTo(1.0, 12);
    expect(dualFit.degreesOfFreedom).toBe(6);

    // Ignoring E_s via polar_only degrades fit when bulky groups (tBu, CCl3) have strong steric retardation
    const polarOnlyFit = fitTaftCorrelation(taftPoints, { mode: "polar_only" });
    expect(polarOnlyFit.deltaSteric).toBe(0);
    expect(polarOnlyFit.rSquared).toBeLessThan(0.90);
    expect(dualFit.rSquared - polarOnlyFit.rSquared).toBeGreaterThan(0.13);

    // Domain validation checks
    expect(() => fitHammettCorrelation([{ substituent: "H", k: 1 }])).toThrow(RangeError);
    expect(() =>
      fitHammettCorrelation([
        { substituent: "H", k: 1 },
        { substituent: "H", k: 2 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitHammettCorrelation([
        { substituent: "H", k: 0 },
        { substituent: "NO2", k: 2 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitHammettCorrelation(
        [
          { substituent: "H", k: 1 },
          { substituent: "NO2", k: 2 },
        ],
        { breakpointAlpha: 1.2 },
      ),
    ).toThrow(RangeError);
  });
});
