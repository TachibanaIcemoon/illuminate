import { describe, expect, it } from "vitest";
import {
  COMMON_ROTOR_PRESETS,
  K_FACTOR_COEFFICIENT,
  RCF_COEFFICIENT_CM,
  STANDARD_WATER_20C_DENSITY_G_PER_CM3,
  STANDARD_WATER_20C_VISCOSITY_MPAS,
  analyzeDifferentialCentrifugationCascade,
  computeRotorKFactor,
  computeRotorKinematics,
  computeStokesNanoparticleSedimentation,
  computeSvedbergPelleting,
  correctSvedbergForMedium,
  estimateWaterDensityGPerCm3,
  estimateWaterViscosityMPaS,
  millimetersToCentimeters,
  rcfToRpm,
  rpmToRcf,
  scaleKFactorForSpeed,
  transferCentrifugeProtocol,
  type RotorGeometry,
} from "./centrifugeRotorRcfKFactor.js";

describe("centrifugeRotorRcfKFactor scientific engine", () => {
  it("computes exact RPM <-> RCF (x g) round-trips and published Beckman ultracentrifuge rotor datasheets", () => {
    // Canonical check: r = 10 cm (100 mm), RPM = 10,000 => RCF = 1.118e-5 * 10 * 1e8 = 11,180 x g
    const rCm = millimetersToCentimeters(100);
    expect(rCm).toBeCloseTo(10.0, 12);
    const rcf = rpmToRcf(10000, rCm);
    expect(rcf).toBeCloseTo(11180.0, 10);
    expect(rcfToRpm(rcf, rCm)).toBeCloseTo(10000.0, 10);

    // Beckman SW 41 Ti at max rated 41,000 RPM (datasheet: RCF_max ≈ 288,000 x g, k ≈ 125)
    const sw41 = computeRotorKinematics({
      rotor: COMMON_ROTOR_PRESETS.beckman_sw_41_ti,
      rpm: 41000,
    });
    expect(sw41.rcfMaxXg).toBeCloseTo(
      RCF_COEFFICIENT_CM * 15.31 * 41000 * 41000,
      8,
    );
    expect(sw41.rcfMaxXg).toBeCloseTo(287729.71, 2);
    expect(sw41.kFactor).toBeCloseTo(125.2014, 3);
    expect(sw41.exceedsMaxRpm).toBe(false);

    // Beckman Type 70 Ti at max rated 70,000 RPM (datasheet: RCF_max ≈ 504,000 x g, k ≈ 44)
    const type70Ti = computeRotorKinematics({
      rotor: COMMON_ROTOR_PRESETS.beckman_type_70_ti,
      rpm: 70000,
    });
    expect(type70Ti.rcfMaxXg).toBeCloseTo(503446.58, 2);
    expect(type70Ti.kFactor).toBeCloseTo(
      (K_FACTOR_COEFFICIENT * Math.log(9.19 / 3.95)) / 4900,
      8,
    );
    expect(type70Ti.kFactor).toBeCloseTo(43.65, 2);
    expect(type70Ti.exceedsMaxRpm).toBe(false);
  });

  it("computes rotor k-factor, quadratic speed scaling, partial-fill pathlength reduction, and t_hr = k / S", () => {
    const sw32 = COMMON_ROTOR_PRESETS.beckman_sw_32_ti;
    const kAt32k = computeRotorKFactor(sw32.rMinCm, sw32.rMaxCm, 32000);
    const kAt16k = computeRotorKFactor(sw32.rMinCm, sw32.rMaxCm, 16000);

    // Halving RPM quadruples k-factor exactly
    expect(kAt16k).toBeCloseTo(4 * kAt32k, 10);
    expect(scaleKFactorForSpeed(kAt32k, 32000, 16000)).toBeCloseTo(kAt16k, 10);

    // 80S eukaryotic ribosome clearing in SW 32 Ti at 32,000 RPM
    const fullTube = computeSvedbergPelleting({
      rotor: sw32,
      rpm: 32000,
      svedbergS: 80,
      runTimeMin: 90,
    });
    const expectedK =
      (K_FACTOR_COEFFICIENT * Math.log(15.3 / 6.7)) / (32 * 32);
    expect(fullTube.kinematics.kFactor).toBeCloseTo(expectedK, 10);
    expect(fullTube.pelletingTimeHr).toBeCloseTo(expectedK / 80, 10);
    expect(fullTube.pelletingTimeMin).toBeCloseTo((expectedK / 80) * 60, 10);
    // At 90 min (< ~153.2 min required for full 80S clearing), fraction is partial in (0, 1)
    expect(fullTube.minClearedSvedbergS).toBeCloseTo(expectedK / 1.5, 10);
    expect(fullTube.pelletedFractionAtRunTime).toBeGreaterThan(0.65);
    expect(fullTube.pelletedFractionAtRunTime).toBeLessThan(0.8);

    // Half-filled tube (fillFraction = 0.5) moves effective meniscus from 6.7 cm to 11.0 cm
    const halfFill = computeSvedbergPelleting({
      rotor: sw32,
      rpm: 32000,
      svedbergS: 80,
      fillFraction: 0.5,
    });
    expect(halfFill.kinematics.rMinEffectiveCm).toBeCloseTo(11.0, 10);
    expect(halfFill.pelletingTimeMin).toBeLessThan(
      fullTube.pelletingTimeMin * 0.45,
    );
  });

  it("corrects S_20,w Svedberg coefficients for viscous sucrose cushions via viscosity and buoyancy scaling", () => {
    // 70S bacterial ribosome (v_bar = 0.61 cm^3/g) shifted from 20 °C water into 20% w/w sucrose at 4 °C
    const sApparentVbar = correctSvedbergForMedium({
      svedberg20w: 70,
      mediumDensityGPerCm3: 1.083,
      mediumViscosityMPaS: 3.18,
      partialSpecificVolumeCm3PerG: 0.61,
    });
    const sApparentRho = correctSvedbergForMedium({
      svedberg20w: 70,
      mediumDensityGPerCm3: 1.083,
      mediumViscosityMPaS: 3.18,
      particleDensityGPerCm3: 1 / 0.61,
    });

    const expectedBuoyancyRatio =
      (1 - 0.61 * 1.083) / (1 - 0.61 * STANDARD_WATER_20C_DENSITY_G_PER_CM3);
    const expectedS =
      70 *
      (STANDARD_WATER_20C_VISCOSITY_MPAS / 3.18) *
      expectedBuoyancyRatio;

    expect(sApparentVbar).toBeCloseTo(expectedS, 10);
    expect(sApparentRho).toBeCloseTo(expectedS, 10);
    // Sucrose viscosity + buoyancy drops effective sedimentation rate below 20 S
    expect(sApparentVbar).toBeCloseTo(19.1394, 4);
  });

  it("solves Stokes sedimentation for 20 nm colloidal gold nanoparticles and round-trips minClearedDiameterNm", () => {
    const microRotor = COMMON_ROTOR_PRESETS.eppendorf_fa_45_24_11;
    const au20nm = computeStokesNanoparticleSedimentation({
      rotor: microRotor,
      rpm: 15000,
      diameterNm: 20,
      particleDensityGPerCm3: 19.32,
      temperatureC: 20,
      runTimeMin: 15,
    });

    // Analytical check: S = 5 * (19.32 - 0.998204) * 20^2 / (9 * 1.002) ≈ 4063.4 S
    expect(au20nm.regime).toBe("pelleting");
    expect(au20nm.svedbergS).toBeCloseTo(4063.3835, 3);
    expect(au20nm.pelletingTimeMin).toBeCloseTo(10.3755, 3);
    // k/S clearing time and direct SI ODE analytical clearing time agree to 0.002% (2.533e5 vs 2.5e6/pi^2)
    expect(
      Math.abs(au20nm.pelletingTimeSec! - au20nm.exactAnalyticalTimeSec!) /
        au20nm.exactAnalyticalTimeSec!,
    ).toBeLessThan(2e-5);
    expect(au20nm.reynoldsNumberMax).toBeLessThan(1e-5);
    expect(au20nm.pecletNumber).toBeGreaterThan(1000);
    expect(au20nm.warnings).toHaveLength(0);
    // Since pelletingTimeMin (~10.42 min) <= runTimeMin (15 min), 100% is pelleted and d_min < 20 nm
    expect(au20nm.pelletedFractionAtRunTime).toBe(1);
    expect(au20nm.minClearedDiameterNm).not.toBeNull();
    expect(au20nm.minClearedDiameterNm!).toBeLessThan(20);

    // Feeding minClearedDiameterNm back as particle diameter yields exact 15.0 min clearing time
    const cutoffCheck = computeStokesNanoparticleSedimentation({
      rotor: microRotor,
      rpm: 15000,
      diameterNm: au20nm.minClearedDiameterNm!,
      particleDensityGPerCm3: 19.32,
      temperatureC: 20,
    });
    expect(cutoffCheck.pelletingTimeMin).toBeCloseTo(15.0, 10);
  });

  it("captures temperature-dependent water viscosity/density slowdown for 100 nm exosomes at 4 °C vs 20 °C", () => {
    expect(estimateWaterDensityGPerCm3(4)).toBeCloseTo(0.999972, 5);
    expect(estimateWaterDensityGPerCm3(20)).toBeCloseTo(0.998204, 5);
    expect(estimateWaterViscosityMPaS(20)).toBeCloseTo(1.002, 4);
    expect(estimateWaterViscosityMPaS(4)).toBeCloseTo(1.569, 2);
    expect(estimateWaterViscosityMPaS(37)).toBeCloseTo(0.6914, 3);

    const exosome20C = computeStokesNanoparticleSedimentation({
      rotor: COMMON_ROTOR_PRESETS.beckman_sw_32_ti,
      rcfMaxXg: 100000,
      diameterNm: 100,
      particleDensityGPerCm3: 1.15,
      temperatureC: 20,
    });
    const exosome4C = computeStokesNanoparticleSedimentation({
      rotor: COMMON_ROTOR_PRESETS.beckman_sw_32_ti,
      rcfMaxXg: 100000,
      diameterNm: 100,
      particleDensityGPerCm3: 1.15,
      temperatureC: 4,
    });

    // Higher water viscosity + slightly higher water density at 4 °C slows exosome clearing by ~1.58x
    expect(
      exosome4C.pelletingTimeMin! / exosome20C.pelletingTimeMin!,
    ).toBeCloseTo(1.585, 2);
  });

  it("identifies lipoprotein flotation (rho_p < rho_m), isopycnic stationarity, and Brownian diffusion limits", () => {
    // VLDL lipoprotein (rho_p = 0.98 g/cm^3) in KBr density solution (rho_m = 1.063 g/cm^3)
    const flotation = computeStokesNanoparticleSedimentation({
      rotor: COMMON_ROTOR_PRESETS.beckman_tla_100_3,
      rpm: 80000,
      diameterNm: 45,
      particleDensityGPerCm3: 0.98,
      mediumDensityGPerCm3: 1.063,
      mediumViscosityMPaS: 1.05,
    });
    expect(flotation.regime).toBe("flotation");
    expect(flotation.svedbergS).toBeLessThan(0);
    expect(flotation.pelletingTimeMin).toBeGreaterThan(0);
    expect(
      flotation.warnings.some((w) => w.includes("float centripetally")),
    ).toBe(true);

    // Isopycnic equilibrium when particle density matches sucrose band (1.15 g/cm^3)
    const isopycnic = computeStokesNanoparticleSedimentation({
      rotor: COMMON_ROTOR_PRESETS.beckman_sw_41_ti,
      rpm: 35000,
      diameterNm: 90,
      particleDensityGPerCm3: 1.15,
      mediumDensityGPerCm3: 1.15,
      mediumViscosityMPaS: 4.2,
    });
    expect(isopycnic.regime).toBe("isopycnic_stationary");
    expect(isopycnic.svedbergS).toBe(0);
    expect(isopycnic.pelletingTimeHr).toBeNull();

    // Tiny 1.5 nm peptide in benchtop low-speed spin triggers low Peclet Brownian diffusion warning
    const brownianLimited = computeStokesNanoparticleSedimentation({
      rotor: COMMON_ROTOR_PRESETS.eppendorf_fa_45_24_11,
      rcfMaxXg: 2000,
      diameterNm: 1.5,
      particleDensityGPerCm3: 1.35,
      temperatureC: 25,
    });
    expect(brownianLimited.pecletNumber).toBeLessThan(10);
    expect(
      brownianLimited.warnings.some((w) => w.includes("Peclet number")),
    ).toBe(true);
  });

  it("transfers protocols across rotors with exact k-factor equivalence, fixed-time solving, and maxRpm clamping", () => {
    const sw32 = COMMON_ROTOR_PRESETS.beckman_sw_32_ti;
    const type70 = COMMON_ROTOR_PRESETS.beckman_type_70_ti;

    // 1. Transfer 100,000 x g (max), 70 min exosome spin from SW 32 Ti to Type 70 Ti at 100,000 x g (max)
    const kTransfer = transferCentrifugeProtocol({
      sourceRotor: sw32,
      sourceSpeed: { rcfMaxXg: 100000 },
      sourceTimeMin: 70,
      targetRotor: type70,
      targetSpeed: { rcfMaxXg: 100000 },
      mode: "k_factor",
    });
    expect(kTransfer.targetCutoffSvedbergS).toBeCloseTo(
      kTransfer.sourceCutoffSvedbergS,
      10,
    );
    expect(kTransfer.transferredRcfMaxXg).toBeCloseTo(100000, 6);
    // Type 70 Ti has shorter radial ratio/smaller radius -> higher RPM at 100,000 x g -> faster clearing (43.00 min)!
    expect(kTransfer.transferredTimeMin).toBeCloseTo(42.9956, 3);

    // 2. Fixed-time solver: find exact RPM in Type 70 Ti to finish the same clearing in 25.0 min
    const fixedTimeTransfer = transferCentrifugeProtocol({
      sourceRotor: sw32,
      sourceSpeed: { rcfMaxXg: 100000 },
      sourceTimeMin: 70,
      targetRotor: type70,
      targetTimeMin: 25,
      mode: "k_factor",
    });
    expect(fixedTimeTransfer.transferredTimeMin).toBeCloseTo(25.0, 10);
    expect(fixedTimeTransfer.targetCutoffSvedbergS).toBeCloseTo(
      kTransfer.sourceCutoffSvedbergS,
      10,
    );
    expect(fixedTimeTransfer.clampedToMaxRpm).toBe(false);

    // 3. Hardware maxRpm clamp: transferring Type 70 Ti (70,000 RPM, 30 min) -> SW 32 Ti (maxRpm = 32,000)
    const clampedTransfer = transferCentrifugeProtocol({
      sourceRotor: type70,
      sourceSpeed: { rpm: 70000 },
      sourceTimeMin: 30,
      targetRotor: sw32,
      mode: "k_factor",
      clampToMaxRpm: true,
    });
    expect(clampedTransfer.clampedToMaxRpm).toBe(true);
    expect(clampedTransfer.transferredRpm).toBe(32000);
    expect(clampedTransfer.targetCutoffSvedbergS).toBeCloseTo(
      clampedTransfer.sourceCutoffSvedbergS,
      10,
    );
    expect(clampedTransfer.transferredTimeMin).toBeGreaterThan(130);

    // 4. RCF_max matching mode warns when radial geometry causes >15% k-factor clearing discrepancy
    const rcfOnlyTransfer = transferCentrifugeProtocol({
      sourceRotor: sw32,
      sourceSpeed: { rcfMaxXg: 100000 },
      sourceTimeMin: 70,
      targetRotor: COMMON_ROTOR_PRESETS.beckman_tla_100_3,
      mode: "rcf_max",
    });
    expect(rcfOnlyTransfer.transferredRcfMaxXg).toBeCloseTo(100000, 6);
    expect(rcfOnlyTransfer.transferredTimeMin).toBe(70);
    expect(
      rcfOnlyTransfer.warnings.some((w) => w.includes("exact k-factor clearing")),
    ).toBe(true);
  });

  it("maps Svedberg and Stokes diameter capture windows across a 4-step EV differential centrifugation cascade", () => {
    const benchRotor = COMMON_ROTOR_PRESETS.eppendorf_fa_45_24_11;
    const ultraRotor = COMMON_ROTOR_PRESETS.beckman_sw_32_ti;

    const cascade = analyzeDifferentialCentrifugationCascade({
      particleDensityGPerCm3: 1.15,
      temperatureC: 4,
      steps: [
        { label: "Whole cells", rotor: benchRotor, rcfMaxXg: 300, timeMin: 10 },
        { label: "Cell debris", rotor: benchRotor, rcfMaxXg: 2000, timeMin: 20 },
        {
          label: "Large EVs / microvesicles",
          rotor: benchRotor,
          rcfMaxXg: 10000,
          timeMin: 30,
        },
        {
          label: "Small EVs / exosomes",
          rotor: ultraRotor,
          rcfMaxXg: 100000,
          timeMin: 70,
        },
      ],
    });

    expect(cascade).toHaveLength(4);
    expect(cascade[0].upperBoundDiameterNm).toBeNull();

    for (let i = 1; i < cascade.length; i += 1) {
      expect(cascade[i].cutoffSvedbergS).toBeLessThan(
        cascade[i - 1].cutoffSvedbergS,
      );
      expect(cascade[i].cutoffDiameterNm!).toBeLessThan(
        cascade[i - 1].cutoffDiameterNm!,
      );
      expect(cascade[i].upperBoundDiameterNm).toBeCloseTo(
        cascade[i - 1].cutoffDiameterNm!,
        10,
      );
    }

    // Final 100,000 x g, 70 min step at 4 °C clears small EVs down to ~76.0 nm in SW 32 Ti full tubes
    expect(cascade[3].cutoffDiameterNm!).toBeCloseTo(75.988, 2);
  });

  it("enforces strict physical validation on rotor geometry, speed degrees of freedom, and liquid water bounds", () => {
    const invalidRotor: RotorGeometry = { rMinCm: 9.0, rMaxCm: 8.0 };
    expect(() =>
      computeRotorKinematics({ rotor: invalidRotor, rpm: 10000 }),
    ).toThrow(/strictly greater/);

    expect(() =>
      computeRotorKinematics({
        rotor: COMMON_ROTOR_PRESETS.eppendorf_fa_45_24_11,
        rpm: 10000,
        rcfMaxXg: 12000,
      }),
    ).toThrow(/Exactly one/);

    expect(() =>
      computeRotorKinematics({
        rotor: COMMON_ROTOR_PRESETS.eppendorf_fa_45_24_11,
        rpm: 10000,
        fillFraction: 1.2,
      }),
    ).toThrow(/fillFraction/);

    expect(() => estimateWaterViscosityMPaS(-5)).toThrow(/0 <= temperatureC <= 100/);

    expect(() =>
      transferCentrifugeProtocol({
        sourceRotor: COMMON_ROTOR_PRESETS.beckman_sw_32_ti,
        sourceSpeed: { rpm: 25000 },
        sourceTimeMin: 60,
        targetRotor: COMMON_ROTOR_PRESETS.beckman_type_70_ti,
        targetSpeed: { rpm: 35000 },
        targetTimeMin: 30,
        mode: "k_factor",
      }),
    ).toThrow(/1 degree of freedom/);
  });
});
