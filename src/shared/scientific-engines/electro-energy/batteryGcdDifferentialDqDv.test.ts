import { describe, expect, it } from "vitest";
import {
  analyzeGcdBranch,
  analyzeGcdCycle,
  analyzeMultiCycleGcd,
  extractSmoothedDqDv,
  type GcdSamplePoint,
} from "./batteryGcdDifferentialDqDv.js";

/**
 * Helper: numerically integrates an analytical dQ/dV profile f(V) across [vStart, vEnd]
 * to produce a ground-truth synthetic GCD trajectory (specificCapacityMahPerG, voltageV).
 */
function synthesizeGcdFromAnalyticalDqDv(
  vStart: number,
  vEnd: number,
  steps: number,
  dqDvFn: (v: number) => number,
): GcdSamplePoint[] {
  const points: GcdSamplePoint[] = [{ voltageV: vStart, specificCapacityMahPerG: 0 }];
  let cumQ = 0;
  const dv = (vEnd - vStart) / steps;
  for (let i = 1; i <= steps; i++) {
    const vPrev = vStart + (i - 1) * dv;
    const vCurr = vStart + i * dv;
    const vMid = 0.5 * (vPrev + vCurr);
    // 3-point Simpson sub-step quadrature for near-exact ground-truth Q(V)
    const f0 = dqDvFn(vPrev);
    const fM = dqDvFn(vMid);
    const f1 = dqDvFn(vCurr);
    cumQ += ((f0 + 4 * fM + f1) / 6) * Math.abs(dv);
    points.push({ voltageV: vCurr, specificCapacityMahPerG: cumQ });
  }
  return points;
}

describe("batteryGcdDifferentialDqDv", () => {
  it("computes exact specific capacity, gravimetric energy, CE%, EE%, VE%, DeltaV, areal capacity, and C-rate from (t, I, V)", () => {
    // 5.0 mg active mass (0.005 g), 12 mm coin-cell electrode (1.0 cm^2 for clean arithmetic), Q_theo = 170 mAh/g
    const activeMassMg = 5.0;
    const electrodeAreaCm2 = 1.0;
    const theoreticalCapacityMahPerG = 170;

    // 1C = 170 mA/g * 0.005 g = 0.85 mA
    // Charge for 3600 s at +0.85 mA => 0.85 mAh => 170.0 mAh/g, linear voltage 3.30 V -> 3.60 V (V_avg,chg = 3.45 V)
    const chargePoints: GcdSamplePoint[] = [
      { timeSec: 0, voltageV: 3.30 },
      { timeSec: 1800, voltageV: 3.45 },
      { timeSec: 3600, voltageV: 3.60 },
    ];

    // Discharge for 3420 s at -0.85 mA => 0.8075 mAh => 161.5 mAh/g (CE = 95.0%), linear voltage 3.50 V -> 3.20 V (V_avg,dis = 3.35 V)
    const dischargePoints: GcdSamplePoint[] = [
      { timeSec: 3600, voltageV: 3.50 },
      { timeSec: 5310, voltageV: 3.35 },
      { timeSec: 7020, voltageV: 3.20 },
    ];

    const res = analyzeGcdCycle({
      cycleNumber: 1,
      activeMassMg,
      electrodeAreaCm2,
      theoreticalCapacityMahPerG,
      chargeCurrentMa: 0.85,
      dischargeCurrentMa: -0.85,
      chargePoints,
      dischargePoints,
    });

    expect(res.activeMassG).toBeCloseTo(0.005, 10);
    expect(res.chargeSpecificCapacityMahPerG).toBeCloseTo(170.0, 9);
    expect(res.dischargeSpecificCapacityMahPerG).toBeCloseTo(161.5, 9);
    expect(res.irreversibleCapacityLossMahPerG).toBeCloseTo(8.5, 9);

    // Specific energy: 170 mAh/g * 3.45 V = 586.5 Wh/kg; 161.5 mAh/g * 3.35 V = 541.025 Wh/kg
    expect(res.chargeSpecificEnergyWhPerKg).toBeCloseTo(586.5, 9);
    expect(res.dischargeSpecificEnergyWhPerKg).toBeCloseTo(541.025, 9);

    // Absolute & areal metrics
    expect(res.charge.capacityMah).toBeCloseTo(0.85, 9);
    expect(res.discharge.capacityMah).toBeCloseTo(0.8075, 9);
    expect(res.discharge.arealCapacityMahPerCm2).toBeCloseTo(0.8075, 9);
    expect(res.discharge.energyMwh).toBeCloseTo(541.025 * 0.005, 9);

    // Efficiencies & thermodynamic identity EE% === CE% * VE% / 100
    expect(res.coulombicEfficiencyPct).toBeCloseTo(95.0, 9);
    expect(res.averageChargeVoltageV).toBeCloseTo(3.45, 9);
    expect(res.averageDischargeVoltageV).toBeCloseTo(3.35, 9);
    expect(res.voltageHysteresisV).toBeCloseTo(0.10, 9);
    expect(res.voltageEfficiencyPct).toBeCloseTo((3.35 / 3.45) * 100, 9);
    expect(res.energyEfficiencyPct).toBeCloseTo((541.025 / 586.5) * 100, 9);
    expect(res.energyEfficiencyPct).toBeCloseTo(
      (res.coulombicEfficiencyPct * res.voltageEfficiencyPct) / 100,
      9,
    );

    // C-rate & utilization
    expect(res.effectiveChargeCRate).toBeCloseTo(1.0, 9);
    expect(res.effectiveDischargeCRate).toBeCloseTo(1.0, 9);
    expect(res.dischargeUtilizationPct).toBeCloseTo(95.0, 9);
    expect(res.capacityRetentionPct).toBeCloseTo(100.0, 9);
  });

  it("extracts LiFePO4-like anodic and cathodic dQ/dV plateau peaks and pairs formal potential E_1/2", () => {
    const sigma = 0.030; // 30 mV plateau width
    const plateauQ = 150; // mAh/g
    const bgCap = 4.0; // mAh/(g*V)
    const norm = plateauQ / (Math.sqrt(2 * Math.PI) * sigma);

    const chargePoints = synthesizeGcdFromAnalyticalDqDv(
      2.60,
      4.10,
      600,
      (v) => bgCap + norm * Math.exp(-((v - 3.460) ** 2) / (2 * sigma * sigma)),
    );
    const dischargePoints = synthesizeGcdFromAnalyticalDqDv(
      4.10,
      2.60,
      600,
      (v) => bgCap + norm * Math.exp(-((v - 3.390) ** 2) / (2 * sigma * sigma)),
    );

    const res = analyzeGcdCycle({
      chargePoints,
      dischargePoints,
      dqDvOptions: {
        voltageBinWidthV: 0.005,
        smoothingHalfWindowBins: 3,
      },
    });

    expect(res.charge.peaks).toHaveLength(1);
    expect(res.discharge.peaks).toHaveLength(1);

    const chgPeak = res.charge.peaks[0];
    const disPeak = res.discharge.peaks[0];

    expect(chgPeak.voltageV).toBeCloseTo(3.460, 2);
    expect(chgPeak.signedDqDvMahPerGV).toBeGreaterThan(1500);

    expect(disPeak.voltageV).toBeCloseTo(3.390, 2);
    expect(disPeak.signedDqDvMahPerGV).toBeLessThan(-1500);
    expect(disPeak.dqDvMagnitudeMahPerGV).toBeCloseTo(-disPeak.signedDqDvMahPerGV, 10);

    expect(res.redoxCouples).toHaveLength(1);
    expect(res.redoxCouples[0].formalPotentialV).toBeCloseTo(3.425, 2);
    expect(res.redoxCouples[0].peakSeparationV).toBeCloseTo(0.070, 2);
  });

  it("resolves two-plateau spinel LiMn2O4 (~4.00 V & ~4.15 V) double peaks and partitions plateau capacities", () => {
    const s = 0.020;
    const g = (v: number, mu: number, area: number) =>
      (area / (Math.sqrt(2 * Math.PI) * s)) * Math.exp(-((v - mu) ** 2) / (2 * s * s));

    // Charge plateaus: 58 mAh/g at 4.000 V + 62 mAh/g at 4.150 V (total 120 mAh/g)
    const chargePoints = synthesizeGcdFromAnalyticalDqDv(
      3.60,
      4.35,
      750,
      (v) => g(v, 4.000, 58) + g(v, 4.150, 62),
    );
    // Discharge plateaus: 57 mAh/g at 3.965 V + 60 mAh/g at 4.115 V
    const dischargePoints = synthesizeGcdFromAnalyticalDqDv(
      4.35,
      3.60,
      750,
      (v) => g(v, 3.965, 57) + g(v, 4.115, 60),
    );

    const res = analyzeGcdCycle({
      chargePoints,
      dischargePoints,
      dqDvOptions: {
        voltageBinWidthV: 0.004,
        smoothingHalfWindowBins: 2,
      },
    });

    expect(res.charge.peaks).toHaveLength(2);
    expect(res.charge.peaks[0].voltageV).toBeCloseTo(4.000, 2);
    expect(res.charge.peaks[1].voltageV).toBeCloseTo(4.150, 2);

    // Partitioned plateau capacities reflect 58 mAh/g and 62 mAh/g and sum exactly to total Q_chg
    expect(res.charge.peaks[0].integratedCapacityMahPerG).toBeCloseTo(58, 0);
    expect(res.charge.peaks[1].integratedCapacityMahPerG).toBeCloseTo(62, 0);
    const sumPartitioned =
      res.charge.peaks[0].integratedCapacityMahPerG +
      res.charge.peaks[1].integratedCapacityMahPerG;
    expect(sumPartitioned).toBeCloseTo(res.chargeSpecificCapacityMahPerG, 8);

    // Paired 2 redox couples
    expect(res.redoxCouples).toHaveLength(2);
    expect(res.redoxCouples[0].formalPotentialV).toBeCloseTo(0.5 * (4.000 + 3.965), 2);
    expect(res.redoxCouples[1].formalPotentialV).toBeCloseTo(0.5 * (4.150 + 4.115), 2);
  });

  it("conserves 100% of integrated charge and preserves constant capacitor slope without edge artifacts or NaN blowup", () => {
    // Part A: Irregularly sampled ideal linear-slope capacitor (2.0 V -> 4.0 V, Q = 100 mAh/g => dQ/dV === 50 mAh/(g*V))
    const irregularVoltages = [2.0, 2.003, 2.04, 2.19, 2.55, 3.12, 3.125, 3.77, 4.0];
    const capPoints: GcdSamplePoint[] = irregularVoltages.map((v) => ({
      voltageV: v,
      specificCapacityMahPerG: (v - 2.0) * 50,
    }));

    const capDqDv = extractSmoothedDqDv(capPoints, "charge", {
      dqDvOptions: { voltageBinWidthV: 0.01, smoothingHalfWindowBins: 4 },
    });

    expect(capDqDv.integratedCapacityMahPerG).toBeCloseTo(100.0, 10);
    expect(capDqDv.peaks).toHaveLength(0);
    for (const pt of capDqDv.curve) {
      expect(pt.dqDvMagnitudeMahPerGV).toBeCloseTo(50.0, 9);
    }

    // Part B: Quantized zero-DeltaV flat plateau segments + non-monotonic ADC voltage jitter
    const noisyPlateau: GcdSamplePoint[] = [
      { voltageV: 3.20, specificCapacityMahPerG: 0 },
      { voltageV: 3.42, specificCapacityMahPerG: 10 },
      { voltageV: 3.42, specificCapacityMahPerG: 45 }, // exact DeltaV === 0 flat plateau!
      { voltageV: 3.4193, specificCapacityMahPerG: 80 }, // slight negative ADC jitter!
      { voltageV: 3.4205, specificCapacityMahPerG: 125 },
      { voltageV: 3.4205, specificCapacityMahPerG: 150 }, // exact DeltaV === 0 again!
      { voltageV: 3.80, specificCapacityMahPerG: 160 },
    ];

    const noisyBranch = analyzeGcdBranch(noisyPlateau, "charge", {
      dqDvOptions: { voltageBinWidthV: 0.005, smoothingHalfWindowBins: 3 },
    });

    expect(noisyBranch.integratedDqDvCapacityMahPerG).toBeCloseTo(160.0, 10);
    expect(noisyBranch.peaks.length).toBeGreaterThanOrEqual(1);
    expect(noisyBranch.peaks[0].voltageV).toBeCloseTo(3.42, 2);
    expect(noisyBranch.dqDvCurve.every((p) => Number.isFinite(p.dqDvMagnitudeMahPerGV))).toBe(true);
  });

  it("measures accurate Gaussian FWHM above a large nonzero capacitive baseline", () => {
    const sigma = 0.040; // Theoretical FWHM = 2 * sqrt(2 * ln(2)) * 0.040 = 0.0941928 V
    const expectedFwhm = 2 * Math.sqrt(2 * Math.LN2) * sigma;
    const baseline = 90; // Larger than half of peak amplitude (60), where naive half-max would fail!
    const amplitude = 60;

    const points = synthesizeGcdFromAnalyticalDqDv(
      3.00,
      4.00,
      1000,
      (v) => baseline + amplitude * Math.exp(-((v - 3.50) ** 2) / (2 * sigma * sigma)),
    );

    const dqDv = extractSmoothedDqDv(points, "charge", {
      dqDvOptions: {
        voltageBinWidthV: 0.002,
        smoothingHalfWindowBins: 0, // unsmoothed to test exact intrinsic Gaussian FWHM
      },
    });

    expect(dqDv.peaks).toHaveLength(1);
    expect(dqDv.peaks[0].voltageV).toBeCloseTo(3.50, 3);
    expect(dqDv.peaks[0].prominenceMahPerGV).toBeCloseTo(amplitude, 1);
    expect(dqDv.peaks[0].fwhmV).toBeCloseTo(expectedFwhm, 2);
  });

  it("tracks multi-cycle capacity retention %, post-formation reference cycle, fade rate, and polarization growth", () => {
    const makeLinearCycle = (
      cycleNumber: number,
      qChgMah: number,
      qDisMah: number,
      vChgAvg: number,
      vDisAvg: number,
    ) => ({
      cycleNumber,
      chargePoints: [
        { capacityMah: 0, voltageV: vChgAvg - 0.15 },
        { capacityMah: qChgMah, voltageV: vChgAvg + 0.15 },
      ],
      dischargePoints: [
        { capacityMah: 0, voltageV: vDisAvg + 0.15 },
        { capacityMah: qDisMah, voltageV: vDisAvg - 0.15 },
      ],
    });

    // Active mass = 10 mg (0.01 g):
    // Cycle 1 (formation): Q_chg = 210 mAh/g, Q_dis = 180.6 mAh/g (CE = 86%)
    // Cycle 2 (post-formation baseline): Q_chg = 181.8 mAh/g, Q_dis = 180.0 mAh/g, DeltaV = 3.80 - 3.72 = 0.08 V
    // Cycle 50: Q_chg = 167.5 mAh/g, Q_dis = 166.5 mAh/g, DeltaV = 3.83 - 3.70 = 0.13 V
    // Cycle 100: Q_chg = 153.8 mAh/g, Q_dis = 153.0 mAh/g, DeltaV = 3.86 - 3.67 = 0.19 V
    const multi = analyzeMultiCycleGcd({
      activeMassMg: 10.0,
      referenceCycleIndex: 1, // Reference post-formation Cycle 2
      cycles: [
        makeLinearCycle(1, 2.10, 1.806, 3.82, 3.72),
        makeLinearCycle(2, 1.818, 1.800, 3.80, 3.72),
        makeLinearCycle(50, 1.675, 1.665, 3.83, 3.70),
        makeLinearCycle(100, 1.538, 1.530, 3.86, 3.67),
      ],
    });

    expect(multi.referenceCycleNumber).toBe(2);
    expect(multi.initialDischargeCapacityMahPerG).toBeCloseTo(180.0, 9);
    expect(multi.finalDischargeCapacityMahPerG).toBeCloseTo(153.0, 9);
    expect(multi.capacityRetentionPct).toBeCloseTo((153.0 / 180.0) * 100, 9); // 85.0%
    expect(multi.cycles[1].capacityRetentionPct).toBeCloseTo(100.0, 9);
    expect(multi.cycles[2].capacityRetentionPct).toBeCloseTo((166.5 / 180.0) * 100, 9); // 92.5%

    // Elapsed cycles from Cycle 2 to Cycle 100 = 98 cycles; fade = 27.0 mAh/g
    expect(multi.capacityFadePerCycleMahPerG).toBeCloseTo(27.0 / 98, 9);
    expect(multi.capacityFadeRatePctPerCycle).toBeCloseTo(15.0 / 98, 9);
    expect(multi.voltageHysteresisGrowthV).toBeCloseTo(0.19 - 0.08, 9); // +0.11 V
  });

  it("supports anode half-cell CE convention (Q_chg / Q_dis) and captures instantaneous initial IR drop", () => {
    // Graphite vs Li/Li+ formation cycle:
    // Lithiation ("discharge" down to 0.01 V) inserts 400 mAh/g
    const dischargePoints: GcdSamplePoint[] = [
      { specificCapacityMahPerG: 0, voltageV: 1.20 },
      { specificCapacityMahPerG: 0, voltageV: 1.16 }, // 40 mV initial IR drop at q = 0
      { specificCapacityMahPerG: 200, voltageV: 0.12 },
      { specificCapacityMahPerG: 400, voltageV: 0.01 },
    ];
    // Delithiation ("charge" up to 1.50 V) extracts 360 mAh/g => CE_anode = 90.0%
    const chargePoints: GcdSamplePoint[] = [
      { specificCapacityMahPerG: 0, voltageV: 0.01 },
      { specificCapacityMahPerG: 0, voltageV: 0.035 }, // 25 mV initial IR jump at q = 0
      { specificCapacityMahPerG: 180, voltageV: 0.16 },
      { specificCapacityMahPerG: 360, voltageV: 1.50 },
    ];

    const res = analyzeGcdCycle({
      chargePoints,
      dischargePoints,
      coulombicEfficiencyConvention: "charge-over-discharge",
    });

    expect(res.coulombicEfficiencyPct).toBeCloseTo(90.0, 9);
    expect(res.charge.irDropV).toBeCloseTo(0.025, 9);
    expect(res.discharge.irDropV).toBeCloseTo(0.040, 9);
  });

  it("integrates CC-CV tapering current accurately and validates physically invalid inputs", () => {
    // Active mass = 2.0 mg (0.002 g)
    // CC phase: 0..1800 s at 1.0 mA => 0.50 mAh (250 mAh/g), V: 3.5 -> 4.2 V
    // CV phase: 1800..2520 s (720 s = 0.2 h) current tapers linearly 1.0 mA -> 0.2 mA (avg 0.6 mA) => 0.12 mAh (60 mAh/g), V: 4.2 V
    // Total charge = 310 mAh/g
    const ccCvCharge = analyzeGcdBranch(
      [
        { timeSec: 0, currentMa: 1.0, voltageV: 3.50 },
        { timeSec: 1800, currentMa: 1.0, voltageV: 4.20 },
        { timeSec: 2520, currentMa: 0.2, voltageV: 4.20 },
      ],
      "charge",
      { activeMassMg: 2.0 },
    );

    expect(ccCvCharge.specificCapacityMahPerG).toBeCloseTo(310.0, 9);
    expect(ccCvCharge.integratedDqDvCapacityMahPerG).toBeCloseTo(310.0, 9);

    // Input validation checks
    expect(() =>
      analyzeGcdBranch([{ voltageV: 3.0, specificCapacityMahPerG: 0 }], "charge"),
    ).toThrow(/At least 2/);

    expect(() =>
      analyzeGcdBranch(
        [
          { voltageV: 3.0, capacityMah: 0 },
          { voltageV: 4.0, capacityMah: 1.0 },
        ],
        "charge",
      ),
    ).toThrow(/activeMassMg or activeMassG is required/);

    expect(() =>
      analyzeGcdBranch(
        [
          { voltageV: 3.0, timeSec: 100, currentMa: 1 },
          { voltageV: 3.5, timeSec: 50, currentMa: 1 },
        ],
        "charge",
        { activeMassMg: 5 },
      ),
    ).toThrow(/monotonically non-decreasing/);

    expect(() =>
      analyzeMultiCycleGcd({
        cycles: [],
      }),
    ).toThrow(/At least 1 cycle/);
  });
});
