import { describe, expect, it } from "vitest";
import {
  DEFAULT_LEVICH_CONSTANT_RAD_PER_SEC,
  FARADAY_CONSTANT_C_PER_MOL,
  O2_SATURATED_ELECTROLYTE_PRESETS,
  analyzeKouteckyLevich,
  analyzeMultiPotentialKouteckyLevich,
  analyzeRrdePolarization,
  calibrateRrdeCollectionEfficiency,
  computeLevichLimitingCurrentDensity,
  computeRrdeMetrics,
  radPerSecToRpm,
  rpmToRadPerSec,
  type KouteckyLevichPoint,
  type RrdeSweepPoint,
} from "./kouteckyLevichRrde.js";

describe("kouteckyLevichRrde RDE & RRDE electrochemistry engine", () => {
  it("recovers exact 4-electron ORR n = 4.0, signed j_k, and mass activity in O2-saturated 0.1 M KOH", () => {
    const trueN = 4.0;
    const trueJkAbsMaPerCm2 = 18.5; // mA cm^-2 at 0.85 V vs RHE
    const catalystLoadingMgPerCm2 = 0.2; // 200 ug_cat cm^-2 => 92.5 mA mg^-1
    const rpms = [2025, 400, 1600, 625, 1225, 900]; // deliberately unsorted

    // Verify 1600 rpm benchmark 4e- Levich plateau ~ 5.7017 mA cm^-2 in 0.1 M KOH
    const expectedKohJl1600 =
      1000 *
      0.62 *
      4 *
      FARADAY_CONSTANT_C_PER_MOL *
      1.2e-6 *
      Math.pow(1.9e-5, 2 / 3) *
      Math.pow(0.01, -1 / 6) *
      Math.sqrt((2 * Math.PI * 1600) / 60);
    const levich1600 = computeLevichLimitingCurrentDensity({
      electronTransferNumber: trueN,
      rotationRpm: 1600,
      electrolytePreset: "0.1M_KOH",
    });
    expect(levich1600.limitingCurrentDensityMaPerCm2).toBeCloseTo(expectedKohJl1600, 12);
    expect(levich1600.limitingCurrentDensityMaPerCm2).toBeCloseTo(5.7017, 4);
    expect(radPerSecToRpm(rpmToRadPerSec(1600))).toBeCloseTo(1600, 10);

    const points: KouteckyLevichPoint[] = rpms.map((rpm) => {
      const { limitingCurrentDensityMaPerCm2: jL } = computeLevichLimitingCurrentDensity({
        electronTransferNumber: trueN,
        rotationRpm: rpm,
        electrolytePreset: "0.1M_KOH",
      });
      const absJ = 1 / (1 / trueJkAbsMaPerCm2 + 1 / jL);
      return {
        rotationRpm: rpm,
        currentDensityMaPerCm2: -absJ, // IUPAC cathodic ORR convention
      };
    });

    const result = analyzeKouteckyLevich({
      points,
      electrolytePreset: "0.1M_KOH",
      catalystLoadingMgPerCm2,
      potentialV: 0.85,
    });

    expect(result.electrolytePreset).toBe("0.1M_KOH");
    expect(result.reactionPolarity).toBe("cathodic");
    expect(result.electronTransferNumber).toBeCloseTo(4.0, 10);
    expect(result.electronTransferNumberStdError).toBeCloseTo(0, 10);
    expect(result.impliedOrrPeroxideYieldPercent).toBeCloseTo(0, 10);
    expect(result.isMassTransportLimited).toBe(false);
    expect(result.kineticCurrentDensityMaPerCm2).toBeCloseTo(18.5, 9);
    expect(result.signedKineticCurrentDensityMaPerCm2).toBeCloseTo(-18.5, 9);
    expect(result.massActivityMaPerMg).toBeCloseTo(92.5, 9);
    expect(result.rSquared).toBeCloseTo(1.0, 12);
    expect(result.transformedPoints.map((p) => p.rotationRpm)).toEqual([
      400, 625, 900, 1225, 1600, 2025,
    ]);
  });

  it("recovers 2-electron H2O2-selective ORR n = 2.0 in O2-saturated 0.1 M HClO4 from raw disk currents", () => {
    const trueN = 2.0;
    const trueJkAbsMaPerCm2 = 8.4;
    // Standard 5.0 mm diameter glassy carbon disk A = pi * (0.25 cm)^2 = 0.1963495 cm^2
    const diskAreaCm2 = Math.PI * 0.25 * 0.25;
    const rpms = [400, 625, 900, 1225, 1600, 2500];

    // Verify 1600 rpm 4e- Pt benchmark in 0.1 M HClO4 is ~6.0406 mA cm^-2 (and 2e- is ~3.0203 mA cm^-2)
    const expectedAcidJl1600 =
      1000 *
      0.62 *
      4 *
      FARADAY_CONSTANT_C_PER_MOL *
      1.26e-6 *
      Math.pow(1.93e-5, 2 / 3) *
      Math.pow(0.01009, -1 / 6) *
      Math.sqrt((2 * Math.PI * 1600) / 60);
    const levich4eAcid = computeLevichLimitingCurrentDensity({
      electronTransferNumber: 4,
      rotationRpm: 1600,
      electrolytePreset: "0.1M_HClO4",
    });
    expect(levich4eAcid.limitingCurrentDensityMaPerCm2).toBeCloseTo(expectedAcidJl1600, 12);
    expect(levich4eAcid.limitingCurrentDensityMaPerCm2).toBeCloseTo(6.0406, 4);

    const points: KouteckyLevichPoint[] = rpms.map((rpm) => {
      const { limitingCurrentDensityMaPerCm2: jL } = computeLevichLimitingCurrentDensity({
        electronTransferNumber: trueN,
        rotationRpm: rpm,
        electrolytePreset: "0.1M_HClO4",
      });
      const absJ = 1 / (1 / trueJkAbsMaPerCm2 + 1 / jL);
      return {
        rotationRpm: rpm,
        currentMa: -absJ * diskAreaCm2,
      };
    });

    const result = analyzeKouteckyLevich({
      points,
      electrolytePreset: "0.1M_HClO4",
      diskAreaCm2,
    });

    expect(result.electrolytePreset).toBe("0.1M_HClO4");
    expect(result.electronTransferNumber).toBeCloseTo(2.0, 10);
    expect(result.impliedOrrPeroxideYieldPercent).toBeCloseTo(100.0, 10);
    expect(result.kineticCurrentDensityMaPerCm2).toBeCloseTo(8.4, 9);
    expect(result.signedKineticCurrentDensityMaPerCm2).toBeCloseTo(-8.4, 9);
    expect(result.rSquared).toBeCloseTo(1.0, 12);
  });

  it("identifies pure diffusion-limited Levich plateau (1/j_k -> 0) and handles noisy custom-electrolyte regressions", () => {
    // Part A: Pure mass-transport control (j == j_L, intercept == 0) in 0.1 M KOH
    const rpms = [400, 900, 1600, 2500];
    const plateauPoints: KouteckyLevichPoint[] = rpms.map((rpm) => ({
      rotationRpm: rpm,
      currentDensityMaPerCm2: -computeLevichLimitingCurrentDensity({
        electronTransferNumber: 4.0,
        rotationRpm: rpm,
        electrolytePreset: "0.1M_KOH",
      }).limitingCurrentDensityMaPerCm2,
    }));

    const plateauFit = analyzeKouteckyLevich({ points: plateauPoints });
    expect(plateauFit.isMassTransportLimited).toBe(true);
    expect(plateauFit.kineticCurrentDensityMaPerCm2).toBeNull();
    expect(plateauFit.signedKineticCurrentDensityMaPerCm2).toBeNull();
    expect(plateauFit.electronTransferNumber).toBeCloseTo(4.0, 10);

    // Part B: Custom neutral phosphate buffer O2 parameters with deterministic experimental noise
    const customParams = {
      diffusionCoefficientCm2PerSec: 1.75e-5,
      kinematicViscosityCm2PerSec: 0.0105,
      bulkConcentrationMolPerCm3: 1.15e-6,
      levichConstant: DEFAULT_LEVICH_CONSTANT_RAD_PER_SEC,
    };
    const b1Custom =
      1000 *
      customParams.levichConstant *
      FARADAY_CONSTANT_C_PER_MOL *
      customParams.bulkConcentrationMolPerCm3 *
      Math.pow(customParams.diffusionCoefficientCm2PerSec, 2 / 3) *
      Math.pow(customParams.kinematicViscosityCm2PerSec, -1 / 6);

    const trueN = 3.72;
    const trueJk = 14.0;
    const noisyRpms = [400, 625, 900, 1225, 1600, 2025];
    const noisyPoints: KouteckyLevichPoint[] = noisyRpms.map((rpm, idx) => {
      const omega = rpmToRadPerSec(rpm);
      const exactAbsJ = 1 / (1 / trueJk + 1 / (trueN * b1Custom * Math.sqrt(omega)));
      const jitter = 0.015 * Math.sin(idx * 2.1); // ~15 uA/cm^2 realistic RDE noise
      return {
        omegaRadPerSec: omega,
        currentDensityMaPerCm2: exactAbsJ + jitter, // unsigned magnitude input
      };
    });

    const noisyFit = analyzeKouteckyLevich({
      points: noisyPoints,
      electrolyteParameters: customParams,
    });

    expect(noisyFit.electrolytePreset).toBe("custom");
    expect(noisyFit.reactionPolarity).toBe("anodic");
    expect(Math.abs(noisyFit.electronTransferNumber - trueN)).toBeLessThan(0.05);
    expect(noisyFit.electronTransferNumberStdError).not.toBeNull();
    expect(noisyFit.electronTransferNumberStdError as number).toBeGreaterThan(0);
    expect(noisyFit.electronTransferNumberStdError as number).toBeLessThan(0.06);
    expect(Math.abs((noisyFit.kineticCurrentDensityMaPerCm2 as number) - trueJk)).toBeLessThan(
      0.5,
    );
    expect(noisyFit.rSquared).toBeGreaterThan(0.999);
  });

  it("extracts multi-potential n(E) and mass-transport-free 60 mV/dec kinetic j_k(E) via analyzeMultiPotentialKouteckyLevich", () => {
    const tafelSlopeVPerDec = 0.06; // 60 mV/dec intrinsic ORR kinetic slope
    const jkAt085V = 5.0; // mA cm^-2
    const potentialsV = [0.88, 0.85, 0.82, 0.4]; // 0.40 V is pure diffusion plateau
    const rpms = [400, 900, 1600, 2500];

    const slices = potentialsV.map((potentialV) => {
      const isPlateau = potentialV <= 0.45;
      const trueJk = isPlateau
        ? Infinity
        : jkAt085V * Math.pow(10, (0.85 - potentialV) / tafelSlopeVPerDec);

      const points: KouteckyLevichPoint[] = rpms.map((rpm) => {
        const jL = computeLevichLimitingCurrentDensity({
          electronTransferNumber: 4.0,
          rotationRpm: rpm,
          electrolytePreset: "0.1M_KOH",
        }).limitingCurrentDensityMaPerCm2;
        const absJ = Number.isFinite(trueJk) ? 1 / (1 / trueJk + 1 / jL) : jL;
        return { rotationRpm: rpm, currentDensityMaPerCm2: -absJ };
      });

      return { potentialV, points };
    });

    const multi = analyzeMultiPotentialKouteckyLevich({
      slices,
      electrolytePreset: "0.1M_KOH",
      catalystLoadingMgPerCm2: 0.25,
    });

    expect(multi.sliceResults).toHaveLength(4);
    expect(multi.meanElectronTransferNumber).toBeCloseTo(4.0, 10);
    expect(multi.minElectronTransferNumber).toBeCloseTo(4.0, 10);
    expect(multi.maxElectronTransferNumber).toBeCloseTo(4.0, 10);
    expect(multi.meanRSquared).toBeCloseTo(1.0, 12);

    // 3 kinetic slices (0.88, 0.85, 0.82 V) have finite j_k; 0.40 V plateau is excluded from kinetic curve
    expect(multi.kineticPolarizationPoints).toHaveLength(3);
    const [pt088, pt085, pt082] = multi.kineticPolarizationPoints;
    expect(pt088.kineticCurrentDensityMaPerCm2).toBeCloseTo(5.0 * Math.pow(10, -0.5), 8);
    expect(pt085.kineticCurrentDensityMaPerCm2).toBeCloseTo(5.0, 8);
    expect(pt082.kineticCurrentDensityMaPerCm2).toBeCloseTo(5.0 * Math.pow(10, 0.5), 8);
    // Recover exact 60 mV/dec kinetic Tafel slope from extracted j_k(E)
    const recoveredTafelMvPerDec =
      ((pt088.potentialV - pt082.potentialV) * 1000) /
      Math.log10(pt082.kineticCurrentDensityMaPerCm2 / pt088.kineticCurrentDensityMaPerCm2);
    expect(recoveredTafelMvPerDec).toBeCloseTo(60.0, 8);
  });

  it("computes exact RRDE electron-transfer number n, molar %H2O2, and FE_H2O2% across 4e-, 2e-, and mixed pathways", () => {
    const N = 0.37; // Pine Instrument Pt-ring / GC-disk collection efficiency

    // 1. Pure 4e- ORR to H2O: I_R = 0 => n = 4.0, %H2O2 = 0%
    const pure4e = computeRrdeMetrics({
      diskCurrentMa: -1.14,
      ringCurrentMa: 0,
      collectionEfficiency: N,
      diskAreaCm2: 0.2475,
    });
    expect(pure4e.electronTransferNumber).toBeCloseTo(4.0, 12);
    expect(pure4e.peroxideYieldPercent).toBeCloseTo(0.0, 12);
    expect(pure4e.peroxideFaradaicEfficiencyPercent).toBeCloseTo(0.0, 12);
    expect(pure4e.exceedsTwoElectronPeroxideLimit).toBe(false);
    expect(pure4e.diskCurrentDensityMaPerCm2).toBeCloseTo(-1.14 / 0.2475, 10);

    // 2. Pure 2e- ORR to H2O2: I_R = N * |I_D| => n = 2.0, %H2O2 = 100%, FE_H2O2 = 100%
    const pure2e = computeRrdeMetrics({
      diskCurrentMa: -0.74,
      ringCurrentMa: 0.74 * N,
      collectionEfficiency: N,
    });
    expect(pure2e.electronTransferNumber).toBeCloseTo(2.0, 12);
    expect(pure2e.peroxideYieldPercent).toBeCloseTo(100.0, 10);
    expect(pure2e.peroxideFaradaicEfficiencyPercent).toBeCloseTo(100.0, 10);
    expect(pure2e.fourElectronPartialCurrentMa).toBeCloseTo(0, 12);
    expect(pure2e.exceedsTwoElectronPeroxideLimit).toBe(false);

    // 3. Equal 50/50 current split (I_4e = 0.5 mA, I_2e = 0.5 mA => I_D = 1.0 mA, I_R = 0.5 * N):
    //    n = 4 / 1.5 = 8/3 = 2.6667, molar %H2O2 = 200 * 0.5 / 1.5 = 66.6667%, FE_H2O2 = 50.0%
    const mixed = computeRrdeMetrics({
      diskCurrentMa: 1.0, // unsigned magnitude convention
      ringCurrentMa: 0.5 * N,
      collectionEfficiency: N,
    });
    expect(mixed.electronTransferNumber).toBeCloseTo(8 / 3, 12);
    expect(mixed.peroxideYieldPercent).toBeCloseTo(200 / 3, 10);
    expect(mixed.peroxideFaradaicEfficiencyPercent).toBeCloseTo(50.0, 10);
    // Exact stoichiometric identity: n + %H2O2 / 50 === 4
    expect(mixed.electronTransferNumber + mixed.peroxideYieldPercent / 50).toBeCloseTo(4.0, 12);
  });

  it("evaluates windowed RRDE LSV polarization curves with background subtraction and >2e- anomaly detection", () => {
    const N = 0.256;
    const diskBgMa = -0.012; // capacitive N2 background
    const ringBgMa = 0.004; // ring baseline offset

    // Construct an ORR sweep from 0.95 V down to 0.30 V vs RHE:
    // Active plateau [0.30, 0.75 V] has true %H2O2 = 8.0% => n = 4 - 8/50 = 3.84
    // Let y = %H2O2 = 8 => 200 * x / (1 + x) = 8 => 200x = 8 + 8x => x = (I_R/N)/I_D = 8 / 192 = 1 / 24
    const targetX = 8 / 192;
    const sweep: RrdeSweepPoint[] = [
      // Pre-onset capacitive point with tiny sub-zero ring jitter after background subtraction
      { potentialV: 0.95, diskCurrentMa: -0.005 + diskBgMa, ringCurrentMa: 0.0038 },
      { potentialV: 0.75, diskCurrentMa: -0.45 + diskBgMa, ringCurrentMa: 0.45 * targetX * N + ringBgMa },
      { potentialV: 0.60, diskCurrentMa: -0.96 + diskBgMa, ringCurrentMa: 0.96 * targetX * N + ringBgMa },
      { potentialV: 0.45, diskCurrentMa: -1.18 + diskBgMa, ringCurrentMa: 1.18 * targetX * N + ringBgMa },
      { potentialV: 0.30, diskCurrentMa: -1.22 + diskBgMa, ringCurrentMa: 1.22 * targetX * N + ringBgMa },
    ];

    const summary = analyzeRrdePolarization({
      points: sweep,
      collectionEfficiency: N,
      diskBackgroundCurrentMa: diskBgMa,
      ringBackgroundCurrentMa: ringBgMa,
      clampNegativeNetRingToZero: true,
      minAbsDiskCurrentMa: 0.1,
      evaluationPotentialWindowV: [0.3, 0.75],
    });

    expect(summary.points).toHaveLength(5);
    expect(summary.points[0].netRingCurrentMa).toBe(0);
    expect(summary.evaluatedWindowPoints).toHaveLength(4);
    expect(summary.meanPeroxideYieldPercent).toBeCloseTo(8.0, 9);
    expect(summary.meanElectronTransferNumber).toBeCloseTo(3.84, 9);
    expect(summary.anyExceedsTwoElectronPeroxideLimit).toBe(false);

    // Unsubtracted excess ring current (I_R / N > I_D) triggers exceedsTwoElectronPeroxideLimit
    const anomaly = computeRrdeMetrics({
      diskCurrentMa: -0.5,
      ringCurrentMa: 0.5 * N * 1.15,
      collectionEfficiency: N,
    });
    expect(anomaly.exceedsTwoElectronPeroxideLimit).toBe(true);
    expect(anomaly.electronTransferNumber).toBeLessThan(2.0);
    expect(anomaly.peroxideYieldPercent).toBeGreaterThan(100.0);
  });

  it("cross-validates RDE Koutecky-Levich n against RRDE n and %H2O2 on the same mixed-pathway catalyst", () => {
    // Mixed 4e-/2e- catalyst with true n = 3.60 => %H2O2 = 50 * (4 - 3.60) = 20.0%
    const trueN = 3.6;
    const truePeroxidePercent = 20.0;
    const trueJkMaPerCm2 = 15.0;
    const diskAreaCm2 = 0.2475; // Pine RRDE 5.61 mm GC disk
    const N = 0.37;
    const rpms = [400, 625, 900, 1225, 1600, 2025, 2500];

    // Ratio x = (I_R / N) / I_D from n = 4 / (1 + x) => x = 4 / n - 1
    const irOverNToId = 4 / trueN - 1;

    const rdePoints: KouteckyLevichPoint[] = [];
    const rrdeResults = rpms.map((rpm) => {
      const jL = computeLevichLimitingCurrentDensity({
        electronTransferNumber: trueN,
        rotationRpm: rpm,
        electrolytePreset: "0.1M_KOH",
      }).limitingCurrentDensityMaPerCm2;
      const absJ = 1 / (1 / trueJkMaPerCm2 + 1 / jL);
      const idMa = absJ * diskAreaCm2;
      const irMa = idMa * irOverNToId * N;

      rdePoints.push({ rotationRpm: rpm, currentMa: -idMa });
      return computeRrdeMetrics({
        diskCurrentMa: -idMa,
        ringCurrentMa: irMa,
        collectionEfficiency: N,
      });
    });

    const klResult = analyzeKouteckyLevich({
      points: rdePoints,
      diskAreaCm2,
      electrolytePreset: "0.1M_KOH",
    });

    expect(klResult.electronTransferNumber).toBeCloseTo(trueN, 10);
    expect(klResult.impliedOrrPeroxideYieldPercent).toBeCloseTo(truePeroxidePercent, 10);
    for (const rrde of rrdeResults) {
      expect(rrde.electronTransferNumber).toBeCloseTo(klResult.electronTransferNumber, 10);
      expect(rrde.peroxideYieldPercent).toBeCloseTo(klResult.impliedOrrPeroxideYieldPercent, 10);
    }
  });

  it("calibrates empirical RRDE collection efficiency N from multi-rpm ferro/ferricyanide limiting currents", () => {
    const trueN = 0.372;
    const calibrationPoints = [
      { rotationRpm: 400, diskCurrentMa: -0.31, ringCurrentMa: 0.31 * 0.371 },
      { rotationRpm: 900, diskCurrentMa: -0.465, ringCurrentMa: 0.465 * 0.372 },
      { rotationRpm: 1600, diskCurrentMa: -0.62, ringCurrentMa: 0.62 * 0.373 },
      { rotationRpm: 2500, diskCurrentMa: -0.775, ringCurrentMa: 0.775 * 0.372 },
    ];

    const cal = calibrateRrdeCollectionEfficiency({ points: calibrationPoints });
    expect(cal.meanCollectionEfficiency).toBeCloseTo(trueN, 4);
    expect(cal.throughOriginCollectionEfficiency).toBeCloseTo(trueN, 3);
    expect(cal.stdDevCollectionEfficiency).toBeCloseTo(Math.sqrt(2e-6 / 3), 6);
    expect(cal.rsdPercent).toBeLessThan(0.25);
    expect(cal.pointCollectionEfficiencies).toHaveLength(4);
    expect(O2_SATURATED_ELECTROLYTE_PRESETS["0.1M_KOH"].bulkConcentrationMolPerCm3).toBe(1.2e-6);
    expect(O2_SATURATED_ELECTROLYTE_PRESETS["0.1M_HClO4"].bulkConcentrationMolPerCm3).toBe(1.26e-6);
  });

  it("enforces strict physical and numerical validation guardrails across K-L and RRDE inputs", () => {
    // Fewer than 2 K-L points
    expect(() =>
      analyzeKouteckyLevich({
        points: [{ rotationRpm: 1600, currentDensityMaPerCm2: -5.2 }],
      }),
    ).toThrow(/at least 2/i);

    // Duplicate rotation rates with zero variance in omega^(-1/2)
    expect(() =>
      analyzeKouteckyLevich({
        points: [
          { rotationRpm: 1600, currentDensityMaPerCm2: -5.1 },
          { rotationRpm: 1600, currentDensityMaPerCm2: -5.2 },
        ],
      }),
    ).toThrow(/distinct rotation rates/i);

    // Unphysical inverted K-L slope (|j| decreasing as rpm increases)
    expect(() =>
      analyzeKouteckyLevich({
        points: [
          { rotationRpm: 400, currentDensityMaPerCm2: -5.5 },
          { rotationRpm: 1600, currentDensityMaPerCm2: -3.2 },
        ],
      }),
    ).toThrow(/strictly positive/i);

    // Mixed anodic/cathodic signs at a single potential
    expect(() =>
      analyzeKouteckyLevich({
        points: [
          { rotationRpm: 400, currentDensityMaPerCm2: -3.2 },
          { rotationRpm: 1600, currentDensityMaPerCm2: 5.5 },
        ],
      }),
    ).toThrow(/consistent current sign/i);

    // Contradictory rotationRpm and omegaRadPerSec
    expect(() =>
      analyzeKouteckyLevich({
        points: [
          { rotationRpm: 400, omegaRadPerSec: 100, currentDensityMaPerCm2: -3.2 },
          { rotationRpm: 1600, currentDensityMaPerCm2: -5.5 },
        ],
      }),
    ).toThrow(/inconsistent rotationRpm/i);

    // Invalid RRDE collection efficiency N outside (0, 1]
    expect(() =>
      computeRrdeMetrics({
        diskCurrentMa: -1.0,
        ringCurrentMa: 0.1,
        collectionEfficiency: 0,
      }),
    ).toThrow(/collectionEfficiency/i);

    expect(() =>
      computeRrdeMetrics({
        diskCurrentMa: -1.0,
        ringCurrentMa: 0.1,
        collectionEfficiency: 1.05,
      }),
    ).toThrow(/collectionEfficiency/i);

    // Zero disk current & negative ring current
    expect(() =>
      computeRrdeMetrics({
        diskCurrentMa: 0,
        ringCurrentMa: 0.05,
        collectionEfficiency: 0.37,
      }),
    ).toThrow(/strictly positive/i);

    expect(() =>
      computeRrdeMetrics({
        diskCurrentMa: -1.0,
        ringCurrentMa: -0.05,
        collectionEfficiency: 0.37,
      }),
    ).toThrow(/non-negative/i);
  });
});
