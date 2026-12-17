import { describe, expect, it } from "vitest";
import {
  type AdsorptionKineticPoint,
  analyzeBatchAdsorptionKinetics,
  auditLinearizedPsoSpuriousBias,
  computeBatchAdsorptionUptake,
  convertConcentrationSeriesToKineticPoints,
  fitElovichKinetics,
  fitHoMcKayPsoKinetics,
  fitLagergrenPfoKinetics,
  fitWeberMorrisIntraparticle,
  predictElovich,
  predictHoMcKayPso,
  predictLagergrenPfo,
  predictWeberMorris,
  studentTCritical95TwoTailed,
} from "./adsorptionKineticsIntraparticle.js";

describe("adsorptionKineticsIntraparticle materials & transport engine", () => {
  it("computes batch mass-balance uptake q_t, % removal, K_d, and concentration-series uncertainties", () => {
    const single = computeBatchAdsorptionUptake({
      initialConcentration: 120,
      concentrationAtTime: 30,
      solutionVolumeL: 0.05,
      adsorbentMassG: 0.025,
    });
    // q_t = (120 - 30) * 0.05 / 0.025 = 180 mg/g; %R = 75%; K_d = 180 / 30 = 6.0 L/g
    expect(single.qt).toBeCloseTo(180.0, 11);
    expect(single.removalEfficiencyPercent).toBeCloseTo(75.0, 11);
    expect(single.distributionRatioKdLPerG).toBeCloseTo(6.0, 11);

    const completeRemoval = computeBatchAdsorptionUptake({
      initialConcentration: 50,
      concentrationAtTime: 0,
      solutionVolumeL: 0.1,
      adsorbentMassG: 0.05,
    });
    expect(completeRemoval.qt).toBeCloseTo(100.0, 11);
    expect(completeRemoval.removalEfficiencyPercent).toBeCloseTo(100.0, 11);
    expect(completeRemoval.distributionRatioKdLPerG).toBeUndefined();

    const series = convertConcentrationSeriesToKineticPoints(
      [
        { time: 0, concentration: 100, sigmaConcentration: 0.5 },
        { time: 15, concentration: 60, sigmaConcentration: 0.8 },
        { time: 60, concentration: 25, sigmaConcentration: 0.4 },
      ],
      { initialConcentration: 100, solutionVolumeL: 0.1, adsorbentMassG: 0.05 },
    );
    expect(series).toHaveLength(3);
    expect(series[0]!.qt).toBeCloseTo(0, 11);
    expect(series[1]!.qt).toBeCloseTo(80, 11);
    expect(series[1]!.sigmaQt).toBeCloseTo(1.6, 11);
    expect(series[2]!.qt).toBeCloseTo(150, 11);
    expect(series[2]!.sigmaQt).toBeCloseTo(0.8, 11);

    expect(() =>
      computeBatchAdsorptionUptake({
        initialConcentration: 50,
        concentrationAtTime: 55,
        solutionVolumeL: 0.1,
        adsorbentMassG: 0.05,
      }),
    ).toThrow(RangeError);
  });

  it("recovers exact nonlinear Lagergren PFO parameters across standard and micro-molar uptake scales", () => {
    const trueQe = 145.0;
    const trueK1 = 0.042;
    // Deliberately unsorted times including t = 0
    const times = [60, 0, 15, 120, 5, 30, 90, 180];
    const points: AdsorptionKineticPoint[] = times.map((time) => ({
      time,
      qt: predictLagergrenPfo({ qe: trueQe, k1: trueK1 }, time),
    }));

    const fit = fitLagergrenPfoKinetics(points);
    expect(fit.model).toBe("lagergren_pfo");
    expect(fit.qe).toBeCloseTo(trueQe, 9);
    expect(fit.k1).toBeCloseTo(trueK1, 10);
    expect(fit.initialSorptionRateH0).toBeCloseTo(trueQe * trueK1, 9);
    expect(fit.halfLifeTime).toBeCloseTo(Math.LN2 / trueK1, 9);
    expect(fit.t95EquilibriumTime).toBeCloseTo(Math.log(20) / trueK1, 9);
    expect(fit.metrics.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.metrics.rmse).toBeCloseTo(0.0, 11);
    expect(fit.predictedPoints[0]!.time).toBe(0);
    expect(fit.predictedPoints[7]!.time).toBe(180);

    // Scale-invariance check at trace mmol/g scale (2.5e-4 mmol/g)
    const microPoints = [2, 8, 20, 45, 90, 160].map((time) => ({
      time,
      qt: predictLagergrenPfo({ qe: 2.5e-4, k1: 0.031 }, time),
    }));
    const microFit = fitLagergrenPfoKinetics(microPoints);
    expect(microFit.qe).toBeCloseTo(2.5e-4, 11);
    expect(microFit.k1).toBeCloseTo(0.031, 9);
  });

  it("recovers exact nonlinear Ho-McKay PSO parameters and supports inverse-variance sigmaQt weighting", () => {
    const trueQe = 210.0;
    const trueK2 = 3.5e-4;
    const times = [0, 4, 10, 20, 35, 60, 100, 160, 240];
    const exactPoints: AdsorptionKineticPoint[] = times.map((time) => ({
      time,
      qt: predictHoMcKayPso({ qe: trueQe, k2: trueK2 }, time),
    }));

    const fit = fitHoMcKayPsoKinetics(exactPoints);
    expect(fit.model).toBe("ho_mckay_pso");
    expect(fit.qe).toBeCloseTo(trueQe, 8);
    expect(fit.k2).toBeCloseTo(trueK2, 10);
    expect(fit.initialSorptionRateH0).toBeCloseTo(trueK2 * trueQe * trueQe, 8);
    expect(fit.halfLifeTime).toBeCloseTo(1 / (trueK2 * trueQe), 9);
    expect(fit.t95EquilibriumTime).toBeCloseTo(19 / (trueK2 * trueQe), 8);
    expect(fit.metrics.rSquared).toBeCloseTo(1.0, 12);
    expect(fit.metrics.rmse).toBeCloseTo(0.0, 10);
    expect(fit.spuriousLinearizationAudit.spuriousCorrelationDetected).toBe(false);

    // Heteroscedastic test: one heavily noisy outlier at t = 160 with large sigmaQt = 25.0
    const weightedPoints: AdsorptionKineticPoint[] = times.slice(1).map((time) => ({
      time,
      qt:
        predictHoMcKayPso({ qe: trueQe, k2: trueK2 }, time) +
        (time === 160 ? 18.0 : 0.0),
      sigmaQt: time === 160 ? 25.0 : 0.25,
    }));
    const unweightedOnOutlier = fitHoMcKayPsoKinetics(
      weightedPoints.map(({ time, qt }) => ({ time, qt })),
    );
    const weightedFit = fitHoMcKayPsoKinetics(weightedPoints);

    expect(weightedFit.metrics.isWeighted).toBe(true);
    expect(Math.abs(weightedFit.qe - trueQe)).toBeLessThan(
      0.2 * Math.abs(unweightedOnOutlier.qe - trueQe),
    );
    expect(weightedFit.qeCi95).toBeDefined();
    expect(weightedFit.qeCi95![0]).toBeLessThan(trueQe);
    expect(weightedFit.qeCi95![1]).toBeGreaterThan(trueQe);
  });

  it("detects and avoids Type-1 linearized t/q_t spurious self-correlation bias on true PFO kinetics", () => {
    // Classic Simonin (2016) / Tran et al. (2017) trap: true Lagergren PFO sampled into plateau
    const trueQe = 100.0;
    const trueK1 = 0.075;
    const jitter = [0.6, -0.5, 0.4, -0.4, 0.5, -0.3, 0.3, -0.4, 0.2, -0.2, 0.3];
    const times = [2, 5, 10, 15, 25, 40, 60, 120, 180, 240, 300];

    const pfoPlateauDataset: AdsorptionKineticPoint[] = times.map((time, idx) => ({
      time,
      qt: predictLagergrenPfo({ qe: trueQe, k1: trueK1 }, time) + jitter[idx]!,
    }));

    const psoFit = fitHoMcKayPsoKinetics(pfoPlateauDataset);
    const audit = psoFit.spuriousLinearizationAudit;

    // Linearized t/q_t vs t produces an artificially inflated R² > 0.995 due to t correlating with t!
    expect(audit.tOverQtLinearRSquared).toBeDefined();
    expect(audit.tOverQtLinearRSquared!).toBeGreaterThan(0.995);
    // Yet when back-transformed to physical q_t space, the linearized PSO fit is much worse & k_2 is heavily biased
    expect(audit.backTransformedQtRSquared!).toBeLessThan(0.975);
    expect(audit.rSquaredSpuriousInflation!).toBeGreaterThan(0.02);
    expect(audit.spuriousCorrelationDetected).toBe(true);

    // Direct audit helper matches embedded PSO audit
    const standaloneAudit = auditLinearizedPsoSpuriousBias(pfoPlateauDataset, {
      qe: psoFit.qe,
      k2: psoFit.k2,
    });
    expect(standaloneAudit.tOverQtLinearRSquared).toBeCloseTo(audit.tOverQtLinearRSquared!, 12);

    // Nonlinear q_t-space model selection is NOT fooled: selects Lagergren PFO and flags the t/q_t warning!
    const suite = analyzeBatchAdsorptionKinetics(pfoPlateauDataset);
    expect(suite.bestReactionModel).toBe("lagergren_pfo");
    expect(suite.pfo.metrics.rSquared).toBeGreaterThan(0.999);
    expect(suite.pfo.metrics.rmse).toBeLessThan(0.5);
    expect(suite.pso.metrics.rmse).toBeGreaterThan(2.0);
    expect(suite.ranking[0]!.model).toBe("lagergren_pfo");
    expect(suite.ranking[0]!.akaikeWeight).toBeGreaterThan(0.99);
    expect(suite.linearizedPsoMisleadingWarning).toBe(true);
  });

  it("fits exact nonlinear Elovich chemisorption across early-induction and high-coverage Chien-Clayton regimes", () => {
    // Early-time regime where alpha * beta * t_min = 18.5 * 0.085 * 0.5 = 0.786 < 5 (Chien-Clayton invalid)
    const trueAlpha = 18.5;
    const trueBeta = 0.085;
    const earlyTimes = [0, 0.5, 1, 2, 5, 12, 30, 60, 120];
    const earlyPoints: AdsorptionKineticPoint[] = earlyTimes.map((time) => ({
      time,
      qt: predictElovich({ alpha: trueAlpha, beta: trueBeta }, time),
    }));

    const exactFit = fitElovichKinetics(earlyPoints);
    expect(exactFit.form).toBe("exact_nonlinear");
    expect(exactFit.alpha).toBeCloseTo(trueAlpha, 8);
    expect(exactFit.beta).toBeCloseTo(trueBeta, 9);
    expect(exactFit.siteDensityFactorInvBeta).toBeCloseTo(1 / trueBeta, 9);
    expect(exactFit.characteristicTimeT0).toBeCloseTo(1 / (trueAlpha * trueBeta), 9);
    expect(exactFit.metrics.rSquared).toBeCloseTo(1.0, 12);
    expect(exactFit.chienClaytonLinear).toBeDefined();
    expect(exactFit.chienClaytonLinear!.asymptoticRegimeValid).toBe(false);

    // High-coverage rapid chemisorption regime: alpha * beta * t_min = 4000 * 0.25 * 5 = 5000 >> 5
    const fastAlpha = 4000;
    const fastBeta = 0.25;
    const fastPoints: AdsorptionKineticPoint[] = [5, 10, 20, 45, 90, 180].map((time) => ({
      time,
      qt: predictElovich({ alpha: fastAlpha, beta: fastBeta }, time),
    }));
    const nonlinearFast = fitElovichKinetics(fastPoints, { form: "exact_nonlinear" });
    const linearFast = fitElovichKinetics(fastPoints, { form: "chien_clayton_linear" });

    expect(nonlinearFast.alpha).toBeCloseTo(fastAlpha, 5);
    expect(nonlinearFast.beta).toBeCloseTo(fastBeta, 9);
    expect(nonlinearFast.chienClaytonLinear!.asymptoticRegimeValid).toBe(true);
    expect(linearFast.beta).toBeCloseTo(fastBeta, 3);
    expect(Math.abs(linearFast.alpha - fastAlpha) / fastAlpha).toBeLessThan(1e-3);
  });

  it("distinguishes sole rate-limiting intraparticle diffusion (C = 0) from boundary-layer film resistance (C > 0) and computes Crank D_eff", () => {
    // Case A: Single Weber-Morris line passing strictly through the origin (C = 0) + (t=0, qt=0) included in raw input
    const kidSole = 6.25;
    const solePoints: AdsorptionKineticPoint[] = [0, 1, 4, 9, 16, 25, 36, 49, 64].map((time) => ({
      time,
      qt: predictWeberMorris({ kid: kidSole, interceptC: 0 }, time),
    }));

    const soleFit = fitWeberMorrisIntraparticle(solePoints, {
      particleRadiusCm: 0.04,
      equilibriumQe: 50.0,
    });
    expect(soleFit.segmentCount).toBe(1);
    expect(soleFit.regime).toBe("sole_intraparticle_diffusion");
    expect(soleFit.isIntraparticleSoleRateLimiting).toBe(true);
    expect(soleFit.stages[0]!.passesThroughOrigin).toBe(true);
    expect(soleFit.stages[0]!.kid).toBeCloseTo(kidSole, 10);
    expect(soleFit.stages[0]!.interceptC).toBeCloseTo(0.0, 10);
    expect(soleFit.initialAdsorptionFactorRi).toBeCloseTo(1.0, 10);
    expect(soleFit.initialAdsorptionZone).toBe("zone_0_no_initial_boundary_effect");

    // Crank spherical short-time D_eff = (pi / 36) * (6.25 * 0.04 / 50)^2
    const expectedDeffPerMin = (Math.PI / 36) * Math.pow((6.25 * 0.04) / 50.0, 2);
    expect(soleFit.effectivePoreDiffusivityCm2PerMin).toBeCloseTo(expectedDeffPerMin, 12);
    expect(soleFit.effectivePoreDiffusivityCm2PerSec).toBeCloseTo(expectedDeffPerMin / 60, 13);

    // Case B: Single Weber-Morris line with positive film boundary-layer offset C = 30.0 (q_ref at t=64 is 4.5*8 + 30 = 66)
    const filmAssistedPoints: AdsorptionKineticPoint[] = [0, 1, 4, 9, 16, 25, 36, 49, 64].map(
      (time) => ({
        time,
        qt: time === 0 ? 0 : predictWeberMorris({ kid: 4.5, interceptC: 30.0 }, time),
      }),
    );
    // Default includeZeroTime=false excludes (0, 0) so C is not artificially pulled downward!
    const filmFit = fitWeberMorrisIntraparticle(filmAssistedPoints);
    expect(filmFit.segmentCount).toBe(1);
    expect(filmFit.regime).toBe("boundary_layer_assisted_single_stage");
    expect(filmFit.isIntraparticleSoleRateLimiting).toBe(false);
    expect(filmFit.stages[0]!.passesThroughOrigin).toBe(false);
    expect(filmFit.boundaryLayerThicknessC).toBeCloseTo(30.0, 10);
    expect(filmFit.initialAdsorptionFactorRi).toBeCloseTo(1 - 30.0 / 66.0, 10);
    expect(filmFit.initialAdsorptionZone).toBe("zone_2_intermediate_initial_adsorption");
  });

  it("identifies 2-stage and 3-stage piecewise multi-linear Weber-Morris diffusion regimes and transition times", () => {
    // 3-stage continuous piecewise Weber-Morris profile across sqrt(t) = 1..12 (t = 1..144 min):
    // Stage 1 (sqrt(t) <= 4): q_t = 15.0 * t^0.5 + 0.0        (film/macropore diffusion)
    // Stage 2 (4 < sqrt(t) <= 8): q_t = 4.5 * t^0.5 + 42.0    (elbow at sqrt(t)=4 => t=16 min, q=60)
    // Stage 3 (sqrt(t) > 8): q_t = 0.25 * t^0.5 + 76.0        (elbow at sqrt(t)=8 => t=64 min, q=78)
    const sqrtTimes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const threeStagePoints: AdsorptionKineticPoint[] = sqrtTimes.map((st) => {
      const time = st * st;
      const qt =
        st <= 4 ? 15.0 * st : st <= 8 ? 4.5 * st + 42.0 : 0.25 * st + 76.0;
      return { time, qt };
    });

    const wm3 = fitWeberMorrisIntraparticle(threeStagePoints);
    expect(wm3.segmentCount).toBe(3);
    expect(wm3.regime).toBe("three_stage_film_pore_equilibrium");
    expect(wm3.isIntraparticleSoleRateLimiting).toBe(false);
    expect(wm3.overallRSquared).toBeCloseTo(1.0, 12);
    expect(wm3.singleLineReference.rSquared).toBeLessThan(0.9);

    expect(wm3.stages[0]!.role).toBe("external_boundary_layer_or_macropore_diffusion");
    expect(wm3.stages[0]!.kid).toBeCloseTo(15.0, 10);
    expect(wm3.stages[0]!.interceptC).toBeCloseTo(0.0, 10);

    expect(wm3.stages[1]!.role).toBe("intraparticle_pore_diffusion");
    expect(wm3.stages[1]!.kid).toBeCloseTo(4.5, 10);
    expect(wm3.stages[1]!.interceptC).toBeCloseTo(42.0, 10);

    expect(wm3.stages[2]!.role).toBe("equilibrium_saturation_plateau");
    expect(wm3.stages[2]!.kid).toBeCloseTo(0.25, 10);
    expect(wm3.stages[2]!.interceptC).toBeCloseTo(76.0, 10);

    // Active pore-diffusion metrics come from Stage 2 (intraparticle_pore_diffusion)
    expect(wm3.poreDiffusionKid).toBeCloseTo(4.5, 10);
    expect(wm3.boundaryLayerThicknessC).toBeCloseTo(42.0, 10);

    expect(wm3.breakpoints).toHaveLength(2);
    expect(wm3.breakpoints[0]!.transitionSqrtTime).toBeCloseTo(4.0, 9);
    expect(wm3.breakpoints[0]!.transitionTime).toBeCloseTo(16.0, 8);
    expect(wm3.breakpoints[1]!.transitionSqrtTime).toBeCloseTo(8.0, 9);
    expect(wm3.breakpoints[1]!.transitionTime).toBeCloseTo(64.0, 8);

    // 2-stage subset (Stage 1 film -> Stage 2 pore diffusion prior to plateau)
    const twoStagePoints = threeStagePoints.slice(0, 8);
    const wm2 = fitWeberMorrisIntraparticle(twoStagePoints);
    expect(wm2.segmentCount).toBe(2);
    expect(wm2.regime).toBe("two_stage_boundary_layer_to_pore_diffusion");
    expect(wm2.breakpoints).toHaveLength(1);
    expect(wm2.breakpoints[0]!.transitionTime).toBeCloseTo(16.0, 8);
  });

  it("prevents false Weber-Morris over-segmentation on noisy single-line data and ranks true PSO/Elovich suites", () => {
    // Deterministic realistic scatter around a single straight Weber-Morris line q_t = 5.0 * t^0.5 + 12.0
    const noise = [0.35, -0.42, 0.28, -0.31, 0.44, -0.25, 0.19, -0.38, 0.29, -0.22];
    const noisySingleLine: AdsorptionKineticPoint[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(
      (st, idx) => ({
        time: st * st,
        qt: 5.0 * st + 12.0 + noise[idx]!,
      }),
    );

    const wmNoisy = fitWeberMorrisIntraparticle(noisySingleLine);
    expect(wmNoisy.segmentCount).toBe(1);
    expect(wmNoisy.regime).toBe("boundary_layer_assisted_single_stage");

    // True Ho-McKay PSO dataset ranked #1 with normalized Akaike weights summing to 1
    const psoData: AdsorptionKineticPoint[] = [2, 5, 10, 20, 40, 80, 150, 240].map((time) => ({
      time,
      qt: predictHoMcKayPso({ qe: 165, k2: 6e-4 }, time),
    }));
    const psoSuite = analyzeBatchAdsorptionKinetics(psoData);
    expect(psoSuite.bestReactionModel).toBe("ho_mckay_pso");
    expect(psoSuite.linearizedPsoMisleadingWarning).toBe(false);
    const weightSum = psoSuite.ranking.reduce((acc, r) => acc + r.akaikeWeight, 0);
    expect(weightSum).toBeCloseTo(1.0, 12);

    // True Elovich chemisorption dataset ranked #1
    const elovichData: AdsorptionKineticPoint[] = [1, 3, 8, 20, 50, 120, 300, 600].map((time) => ({
      time,
      qt: predictElovich({ alpha: 24.0, beta: 0.11 }, time),
    }));
    const elovichSuite = analyzeBatchAdsorptionKinetics(elovichData);
    expect(elovichSuite.bestReactionModel).toBe("elovich");
    expect(elovichSuite.ranking[0]!.akaikeWeight).toBeGreaterThan(0.99);
  });

  it("validates exact Student-t critical values and enforces physical domain boundaries", () => {
    expect(studentTCritical95TwoTailed(0)).toBeUndefined();
    expect(studentTCritical95TwoTailed(1)).toBeCloseTo(12.7062047364, 8);
    expect(studentTCritical95TwoTailed(2)).toBeCloseTo(4.3026527299, 8);
    expect(studentTCritical95TwoTailed(10)).toBeCloseTo(2.228138852, 8);
    expect(studentTCritical95TwoTailed(20_000)).toBeCloseTo(1.96008, 4);

    // Minimal 3-point curve including t = 0 works cleanly across the entire suite
    const minimalSuite = analyzeBatchAdsorptionKinetics([
      { time: 0, qt: 0 },
      { time: 10, qt: 45 },
      { time: 40, qt: 82 },
    ]);
    expect(minimalSuite.weberMorris.segmentCount).toBe(1);

    expect(() => fitLagergrenPfoKinetics([{ time: 5, qt: 10 }, { time: 10, qt: 18 }])).toThrow(
      RangeError,
    );
    expect(() =>
      fitHoMcKayPsoKinetics([
        { time: -1, qt: 5 },
        { time: 10, qt: 20 },
        { time: 30, qt: 35 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitElovichKinetics([
        { time: 5, qt: 0 },
        { time: 10, qt: 0 },
        { time: 20, qt: 0 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      fitWeberMorrisIntraparticle(
        [
          { time: 4, qt: 10 },
          { time: 9, qt: 15 },
          { time: 16, qt: 20 },
          { time: 25, qt: 25 },
        ],
        { fixedSegments: 2, minPointsPerSegment: 3 },
      ),
    ).toThrow(RangeError);
  });
});
