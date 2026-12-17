import { describe, expect, it } from "vitest";
import {
  GAS_CONSTANT_R_KJ_PER_MOL_K,
  WISEMAN_C_MAX,
  WISEMAN_C_MIN,
  auditWisemanCWindow,
  computeItcThermodynamics,
  convertRawItcInjectionsToIsotherm,
  evaluateWisemanPoint,
  fitItcWisemanIsotherm,
  renderWisemanIsothermSvg,
  simulateWisemanIsotherm,
} from "./itcWisemanBindingIsotherm.js";

describe("ITC Wiseman Single-Site Binding Isotherm Solver", () => {
  it("recovers exact K_a, K_d, n, deltaH_kJ, deltaG_kJ, and -T*deltaS_kJ for a canonical c = 50 exothermic 1:1 titration", () => {
    const macromoleculeConc_M = 50e-6; // 50 uM protein in cell
    const trueKa = 1.0e6; // K_d = 1.0 uM => c = 1 * 1e6 * 50e-6 = 50
    const trueN = 1.0;
    const trueDeltaH_kJ = -42.5;
    const trueDilution_kJ = -1.25;
    const temperature_K = 298.15;

    const simulated = simulateWisemanIsotherm({
      Ka: trueKa,
      n: trueN,
      deltaH_kJ: trueDeltaH_kJ,
      dilutionHeat_kJ: trueDilution_kJ,
      macromoleculeConc_M,
      numInjections: 24,
      maxMolarRatio: 2.6,
    });

    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M,
      temperature_K,
      points: simulated.map((p) => ({
        molarRatio: p.molarRatio,
        dQdXt_kJ: p.dQdXt_kJ,
      })),
    });

    expect(fit.converged).toBe(true);
    expect(fit.Ka).toBeCloseTo(trueKa, -1); // within < 0.001% of 1e6
    expect(Math.abs(fit.Ka - trueKa) / trueKa).toBeLessThan(1e-7);
    expect(fit.Kd).toBeCloseTo(1e-6, 12);
    expect(fit.Kd_uM).toBeCloseTo(1.0, 6);
    expect(fit.n).toBeCloseTo(trueN, 6);
    expect(fit.deltaH_kJ).toBeCloseTo(trueDeltaH_kJ, 6);
    expect(fit.dilutionHeat_kJ).toBeCloseTo(trueDilution_kJ, 6);

    const expectedDeltaG = -GAS_CONSTANT_R_KJ_PER_MOL_K * temperature_K * Math.log(trueKa);
    const expectedMinusTDeltaS = expectedDeltaG - trueDeltaH_kJ;
    expect(fit.deltaG_kJ).toBeCloseTo(expectedDeltaG, 6);
    expect(fit.minusTDeltaS_kJ).toBeCloseTo(expectedMinusTDeltaS, 6);
    expect(fit.deltaH_kJ + fit.minusTDeltaS_kJ).toBeCloseTo(fit.deltaG_kJ, 9);
    expect(fit.thermodynamics.drivingForce).toBe("enthalpy-driven");

    expect(fit.wisemanC).toBeCloseTo(50, 5);
    expect(fit.wisemanAudit.inOptimalWindow).toBe(true);
    expect(fit.wisemanAudit.regime).toBe("optimal");
    expect(fit.rSquared).toBeGreaterThan(0.999999999);
    expect(fit.rmse_kJ).toBeLessThan(1e-7);
  });

  it("solves entropy-driven endothermic divalent binding (n = 2.0, deltaH_kJ > 0) at 37 degC without sign bias", () => {
    const macromoleculeConc_M = 40e-6; // 40 uM homodimeric receptor
    const trueKa = 5.0e5; // K_d = 2.0 uM
    const trueN = 2.0; // c = 2.0 * 5e5 * 40e-6 = 40
    const trueDeltaH_kJ = 19.6; // endothermic!
    const trueDilution_kJ = 0.75;

    const simulated = simulateWisemanIsotherm({
      Ka: trueKa,
      n: trueN,
      deltaH_kJ: trueDeltaH_kJ,
      dilutionHeat_kJ: trueDilution_kJ,
      macromoleculeConc_M,
      numInjections: 25,
      maxMolarRatio: 4.5,
    });

    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M,
      temperature_C: 37, // 310.15 K
      points: simulated.map((p) => ({
        molarRatio: p.molarRatio,
        dQdXt_kJ: p.dQdXt_kJ,
      })),
    });

    expect(fit.converged).toBe(true);
    expect(fit.temperature_K).toBeCloseTo(310.15, 6);
    expect(Math.abs(fit.Ka - trueKa) / trueKa).toBeLessThan(1e-6);
    expect(fit.n).toBeCloseTo(2.0, 5);
    expect(fit.deltaH_kJ).toBeCloseTo(19.6, 5);
    expect(fit.dilutionHeat_kJ).toBeCloseTo(0.75, 5);
    expect(fit.deltaG_kJ).toBeLessThan(0);
    expect(fit.minusTDeltaS_kJ).toBeLessThan(-50); // strongly favorable entropy overcomes +19.6 kJ/mol enthalpy
    expect(fit.deltaS_JPerMolK).toBeGreaterThan(150);
    expect(fit.thermodynamics.drivingForce).toBe("entropy-driven");
  });

  it("audits Wiseman c = n * K_a * [M]_0 experimental window boundaries (5 <= c <= 500) and saturation coverage", () => {
    const Ka = 1e5; // K_d = 10 uM
    const n = 1.0;

    // Below window: c = 2.0 < 5
    const lowAudit = auditWisemanCWindow(Ka, n, 20e-6, 2.5);
    expect(lowAudit.c).toBeCloseTo(2.0, 8);
    expect(lowAudit.windowMin).toBe(WISEMAN_C_MIN);
    expect(lowAudit.windowMax).toBe(WISEMAN_C_MAX);
    expect(lowAudit.inOptimalWindow).toBe(false);
    expect(lowAudit.regime).toBe("too_low");
    expect(lowAudit.recommendedMacromoleculeConcRange_M.min_M).toBeCloseTo(50e-6, 10);
    expect(lowAudit.recommendedMacromoleculeConcRange_M.max_M).toBeCloseTo(5e-3, 10);

    // Inclusive boundaries c = 5 and c = 500
    const lowerEdgeAudit = auditWisemanCWindow(Ka, n, 50e-6, 2.5);
    expect(lowerEdgeAudit.c).toBeCloseTo(5.0, 8);
    expect(lowerEdgeAudit.inOptimalWindow).toBe(true);
    expect(lowerEdgeAudit.regime).toBe("optimal");

    const upperEdgeAudit = auditWisemanCWindow(Ka, n, 5e-3, 2.5);
    expect(upperEdgeAudit.c).toBeCloseTo(500.0, 8);
    expect(upperEdgeAudit.inOptimalWindow).toBe(true);
    expect(upperEdgeAudit.regime).toBe("optimal");

    // Above window: c = 1200 > 500 and truncated molar ratio 1.3 < 1.8 * n
    const highAudit = auditWisemanCWindow(1.2e7, 1.0, 100e-6, 1.3);
    expect(highAudit.c).toBeCloseTo(1200, 6);
    expect(highAudit.inOptimalWindow).toBe(false);
    expect(highAudit.regime).toBe("too_high");
    expect(highAudit.saturationCoverageAdequate).toBe(false);
    expect(highAudit.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it("fits low-c weak fragment binding (c = 0.8 < 5) accurately using fixed stoichiometry (Turnbull-Daranas protocol)", () => {
    const macromoleculeConc_M = 200e-6; // 200 uM target protein
    const trueKa = 4.0e3; // K_d = 250 uM fragment => c = 0.8
    const trueDeltaH_kJ = -28.0;
    const trueDilution_kJ = -0.6;

    const simulated = simulateWisemanIsotherm({
      Ka: trueKa,
      n: 1.0,
      deltaH_kJ: trueDeltaH_kJ,
      dilutionHeat_kJ: trueDilution_kJ,
      macromoleculeConc_M,
      numInjections: 20,
      maxMolarRatio: 12.0,
    });

    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M,
      fixedN: 1.0,
      points: simulated.map((p) => ({
        molarRatio: p.molarRatio,
        dQdXt_kJ: p.dQdXt_kJ,
      })),
    });

    expect(fit.converged).toBe(true);
    expect(fit.n).toBe(1.0);
    expect(fit.standardErrors.n_se).toBeNull();
    expect(fit.Kd_uM).toBeCloseTo(250, 3);
    expect(fit.deltaH_kJ).toBeCloseTo(trueDeltaH_kJ, 4);
    expect(fit.dilutionHeat_kJ).toBeCloseTo(trueDilution_kJ, 4);
    expect(fit.wisemanC).toBeCloseTo(0.8, 4);
    expect(fit.wisemanAudit.inOptimalWindow).toBe(false);
    expect(fit.wisemanAudit.regime).toBe("too_low");
  });

  it("handles noisy experimental dQ/dX_t data supplied via totalLigandConc_M and estimates finite standard errors", () => {
    const macromoleculeConc_M = 30e-6;
    const trueKa = 2.0e6; // K_d = 500 nM, c = 60
    const trueN = 1.0;
    const trueDeltaH_kJ = -50.0;
    const trueDilution_kJ = -1.5;

    const cleanPoints = simulateWisemanIsotherm({
      Ka: trueKa,
      n: trueN,
      deltaH_kJ: trueDeltaH_kJ,
      dilutionHeat_kJ: trueDilution_kJ,
      macromoleculeConc_M,
      numInjections: 22,
      maxMolarRatio: 2.4,
    });

    // Deterministic zero-mean experimental microcalorimeter jitter (~0.25 kJ/mol)
    const noisyPoints = cleanPoints.map((pt, idx) => {
      const jitter = 0.25 * Math.sin((idx + 1) * 2.399963229728653);
      return {
        totalLigandConc_M: pt.totalLigandConc_M,
        dQdXt_kJ: pt.dQdXt_kJ + jitter,
      };
    });

    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M,
      points: noisyPoints,
    });

    expect(fit.converged).toBe(true);
    expect(fit.n).toBeCloseTo(1.0, 2);
    expect(Math.abs(fit.Ka - trueKa) / trueKa).toBeLessThan(0.06);
    expect(Math.abs(fit.deltaH_kJ - trueDeltaH_kJ)).toBeLessThan(0.6);
    expect(Math.abs(fit.dilutionHeat_kJ - trueDilution_kJ)).toBeLessThan(0.35);
    expect(fit.rSquared).toBeGreaterThan(0.999);
    expect(fit.degreesOfFreedom).toBe(22 - 4);
    expect(fit.standardErrors.Ka_se).not.toBeNull();
    expect(fit.standardErrors.Ka_se!).toBeGreaterThan(0);
    expect(fit.standardErrors.n_se!).toBeGreaterThan(0);
    expect(fit.standardErrors.deltaH_kJ_se!).toBeGreaterThan(0);
    expect(fit.standardErrors.dilutionHeat_kJ_se!).toBeGreaterThan(0);
  });

  it("satisfies exact single-site mass-action equilibrium and Wiseman analytical limits at X_r = 0 and X_r >> n", () => {
    const params = {
      Ka: 2.5e5,
      n: 1.5,
      deltaH_kJ: -36.0,
      dilutionHeat_kJ: -0.9,
      macromoleculeConc_M: 80e-6, // c = 1.5 * 2.5e5 * 80e-6 = 30
    };
    const c = params.n * params.Ka * params.macromoleculeConc_M;

    // Limit as X_r -> 0: dQ/dX_t(0) = DeltaH * c / (c + 1) + Q_dil
    const atZero = evaluateWisemanPoint(0, params);
    expect(atZero.siteOccupancyTheta).toBe(0);
    expect(atZero.dQdXt_kJ).toBeCloseTo(params.deltaH_kJ * (c / (c + 1)) + params.dilutionHeat_kJ, 10);

    // Interior equilibrium points obey Ka = Theta / ((1 - Theta) * [X]_free) and mass conservation
    for (const xr of [0.2, 0.75, 1.5, 2.2, 4.0]) {
      const pt = evaluateWisemanPoint(xr, params);
      expect(pt.boundSiteConc_M + pt.freeLigandConc_M).toBeCloseTo(pt.totalLigandConc_M, 12);
      const massActionKa =
        pt.siteOccupancyTheta / ((1 - pt.siteOccupancyTheta) * pt.freeLigandConc_M);
      expect(Math.abs(massActionKa - params.Ka) / params.Ka).toBeLessThan(1e-10);
    }

    // Post-saturation limit X_r >> n: dQ/dX_t -> Q_dil and Theta -> 1
    const atHighSaturation = evaluateWisemanPoint(1000, params);
    expect(atHighSaturation.siteOccupancyTheta).toBeGreaterThan(0.9999);
    expect(atHighSaturation.siteOccupancyTheta).toBeCloseTo(
      atHighSaturation.freeLigandConc_M / (atHighSaturation.freeLigandConc_M + 1 / params.Ka),
      12
    );
    expect(atHighSaturation.dQdXt_kJ).toBeCloseTo(params.dilutionHeat_kJ, 4);
  });

  it("converts raw overfill-cell injection trains (uL & uJ) with first-injection discard and blank subtraction", () => {
    const cellVolume_uL = 200;
    const macromoleculeConc_M = 50e-6;
    const syringeLigandConc_M = 500e-6;
    const trueKa = 8.0e5; // c = 40
    const trueN = 1.0;
    const trueDeltaH_kJ = -45.0;
    const residualDilution_kJ = -0.4;

    // Shot 0 is a 0.4 uL purge injection, followed by nineteen 2.0 uL injections
    const injectionVolumes_uL = [0.4, ...Array.from({ length: 19 }, () => 2.0)];
    const blankHeats_uJ = injectionVolumes_uL.map((v) => -0.8 * v); // -0.8 uJ/uL buffer blank

    let cumV = 0;
    const injectionHeats_uJ = injectionVolumes_uL.map((v, idx) => {
      const vPrev = cumV;
      const vAfter = cumV + v;
      cumV = vAfter;
      const scale = syringeLigandConc_M / macromoleculeConc_M;
      const xrMid =
        0.5 * scale * (Math.exp(vPrev / cellVolume_uL) + Math.exp(vAfter / cellVolume_uL) - 2);
      const evalMid = evaluateWisemanPoint(xrMid, {
        Ka: trueKa,
        n: trueN,
        deltaH_kJ: trueDeltaH_kJ,
        dilutionHeat_kJ: residualDilution_kJ,
        macromoleculeConc_M,
      });
      const moles = v * 1e-6 * syringeLigandConc_M;
      // Add perturbed error to purge shot #0 to ensure discardFirstInjection filters it out
      const purgeArtifact_uJ = idx === 0 ? 15.0 : 0;
      const net_uJ = (evalMid.dQdXt_kJ * moles) / 1e-9 + purgeArtifact_uJ;
      return net_uJ + blankHeats_uJ[idx];
    });

    const converted = convertRawItcInjectionsToIsotherm({
      cellVolume_uL,
      macromoleculeConc_M,
      syringeLigandConc_M,
      injectionVolumes_uL,
      injectionHeats_uJ,
      blankHeats_uJ,
      discardFirstInjection: true,
    });

    expect(converted).toHaveLength(19);
    expect(converted[0].injectionIndex).toBe(1);
    // Shot #0 (0.4 uL) must still advance starting molar ratio of shot #1
    expect(converted[0].molarRatioStart).toBeGreaterThan(0);

    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M,
      points: converted,
    });

    expect(fit.converged).toBe(true);
    expect(Math.abs(fit.Ka - trueKa) / trueKa).toBeLessThan(1e-6);
    expect(fit.n).toBeCloseTo(trueN, 5);
    expect(fit.deltaH_kJ).toBeCloseTo(trueDeltaH_kJ, 5);
    expect(fit.dilutionHeat_kJ).toBeCloseTo(residualDilution_kJ, 5);
  });

  it("renders a valid self-contained SVG Wiseman isotherm plot with XML-safe title and curve elements", () => {
    const macromoleculeConc_M = 25e-6;
    const points = simulateWisemanIsotherm({
      Ka: 1.5e6,
      n: 1.0,
      deltaH_kJ: -32.0,
      dilutionHeat_kJ: -1.0,
      macromoleculeConc_M,
      numInjections: 16,
      maxMolarRatio: 2.2,
    });

    const fit = fitItcWisemanIsotherm({
      macromoleculeConc_M,
      points: points.map((p) => ({ molarRatio: p.molarRatio, dQdXt_kJ: p.dQdXt_kJ })),
    });

    const svg = renderWisemanIsothermSvg(fit, {
      width: 700,
      height: 420,
      title: "RNase A & 2'CMP <ITC>",
    });

    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain('width="700"');
    expect(svg).toContain("RNase A &amp; 2'CMP &lt;ITC&gt;");
    expect(svg).toContain("<polyline ");
    expect(svg.match(/<circle /g)?.length).toBe(16);
  });

  it("rejects invalid concentrations, temperatures, and underdetermined point counts with RangeError", () => {
    const validPoints = [
      { molarRatio: 0.2, dQdXt_kJ: -38 },
      { molarRatio: 0.8, dQdXt_kJ: -32 },
      { molarRatio: 1.2, dQdXt_kJ: -12 },
      { molarRatio: 2.0, dQdXt_kJ: -1.5 },
    ];

    expect(() =>
      fitItcWisemanIsotherm({ macromoleculeConc_M: 0, points: validPoints })
    ).toThrow(RangeError);

    expect(() =>
      fitItcWisemanIsotherm({ macromoleculeConc_M: 50e-6, temperature_K: -10, points: validPoints })
    ).toThrow(RangeError);

    expect(() =>
      fitItcWisemanIsotherm({ macromoleculeConc_M: 50e-6, points: validPoints.slice(0, 3) })
    ).toThrow(RangeError);

    expect(() =>
      fitItcWisemanIsotherm({
        macromoleculeConc_M: 50e-6,
        points: [{ dQdXt_kJ: -10 }, ...validPoints],
      })
    ).toThrow(RangeError);

    expect(() => computeItcThermodynamics(-1e5, -30, 298.15)).toThrow(RangeError);
  });
});
