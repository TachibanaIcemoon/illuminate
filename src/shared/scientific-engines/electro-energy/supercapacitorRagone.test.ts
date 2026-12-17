import { describe, expect, it } from "vitest";
import {
  analyzeCvSupercapacitor,
  analyzeGcdSupercapacitor,
  analyzeSupercapacitorRagone,
  renderSupercapacitorRagoneSvg,
  type CvPotentialCurrentPoint,
  type GcdTimePotentialPoint,
  type RagoneGcdRunInput,
} from "./supercapacitorRagone.js";

describe("supercapacitorRagone electrochemical & Ragone plot engine", () => {
  it("extracts exact IR_drop, ESR, gravimetric/areal/volumetric capacitance, efficiencies, and Ragone coordinates from a symmetric 2-electrode EDLC GCD cycle", () => {
    const trueCellCapF = 0.5;
    const trueEsrOhm = 2.0;
    const currentAmp = 0.025; // 25 mA symmetric charge/discharge
    const activeMassGrams = 0.01; // 10 mg total active mass (5 mg per electrode)
    const electrodeAreaCm2 = 2.0;
    const electrodeThicknessUm = 50.0; // V = 2.0 * 50e-4 = 0.010 cm^3

    // Charge (0 -> 19 s): V_cap climbs 0 -> 0.95 V at 0.05 V/s; terminal V = 0.05 + 0.05*t -> 1.00 V
    // Reversal at 19 s: ΔV_IR = 2 * 0.025 * 2.0 = 0.10 V => V(19^+) = 0.90 V
    // Discharge (19 -> 37 s, Δt_d = 18 s): terminal V falls 0.90 -> 0.00 V linearly
    const points: GcdTimePotentialPoint[] = [
      { timeSec: 0, potentialV: 0.05 },
      { timeSec: 9.5, potentialV: 0.525 },
      { timeSec: 19.0, potentialV: 1.0 },
      { timeSec: 19.0, potentialV: 0.9 },
      { timeSec: 28.0, potentialV: 0.45 },
      { timeSec: 37.0, potentialV: 0.0 },
    ];

    const res = analyzeGcdSupercapacitor({
      points,
      currentAmp,
      activeMassGrams,
      electrodeAreaCm2,
      electrodeThicknessUm,
      cellConfiguration: "two_electrode_symmetric",
    });

    expect(res.irTransitionMode).toBe("charge_to_discharge");
    expect(res.currentStepDeltaIAmp).toBeCloseTo(0.05, 10);
    expect(res.irDropVolts).toBeCloseTo(0.1, 10);
    expect(res.esrOhm).toBeCloseTo(trueEsrOhm, 10);
    expect(res.arealEsrOhmCm2).toBeCloseTo(4.0, 10);
    expect(res.gravimetricEsrOhmG).toBeCloseTo(0.02, 10);

    expect(res.effectiveVoltageWindowV).toBeCloseTo(0.9, 10);
    expect(res.nominalVoltageWindowV).toBeCloseTo(1.0, 10);
    expect(res.dischargeTimeSec).toBeCloseTo(18.0, 10);
    expect(res.linearCapacitanceF).toBeCloseTo(trueCellCapF, 10);
    expect(res.iupacIntegralCapacitanceF).toBeCloseTo(trueCellCapF, 10);
    expect(res.nominalLinearCapacitanceF).toBeCloseTo(0.45, 10);
    expect(res.nonlinearityRatio).toBeCloseTo(1.0, 10);
    expect(res.dischargeRegime).toBe("ideal_edlc");

    // Gravimetric (cell vs Stoller-Ruoff 4x single electrode), areal, volumetric
    expect(res.linearSpecificCapacitanceFPerG).toBeCloseTo(50.0, 10);
    expect(res.iupacSpecificCapacitanceFPerG).toBeCloseTo(50.0, 10);
    expect(res.symmetricSingleElectrodeLinearFPerG).toBeCloseTo(200.0, 10);
    expect(res.symmetricSingleElectrodeIupacFPerG).toBeCloseTo(200.0, 10);
    expect(res.iupacArealCapacitanceMfPerCm2).toBeCloseTo(250.0, 10);
    expect(res.iupacVolumetricCapacitanceFPerCm3).toBeCloseTo(50.0, 10);

    // Efficiencies & Ragone energy/power coordinates
    expect(res.coulombicEfficiencyPercent).toBeCloseTo((18.0 / 19.0) * 100, 8);
    expect(res.dischargeEnergyJoules).toBeCloseTo(0.2025, 10);
    expect(res.energyEfficiencyPercent).toBeCloseTo((0.2025 / 0.249375) * 100, 8);
    expect(res.specificEnergyWhPerKg).toBeCloseTo(5.625, 10);
    expect(res.specificPowerWPerKg).toBeCloseTo(1125.0, 10);
    expect(res.matchedPeakSpecificPowerWPerKg).toBeCloseTo(12500.0, 8);
    expect(res.volumetricEnergyWhPerL).toBeCloseTo(5.625, 10);
    expect(res.volumetricPowerWPerL).toBeCloseTo(1125.0, 10);
  });

  it("recovers exact ESR via IEC linear back-extrapolation on discretely sampled GCD traces and distinguishes OCV-rest transitions", () => {
    // Coarse 1-second potentiostat sampling with NO duplicate sample at t_reversal = 100 s:
    // True C = 5.0 F, I = 0.05 A (slope = -0.01 V/s), V_peak(100^-) = 1.00 V, V(100^+) = 0.90 V => ESR = 1.0 Ohm
    const coarseSampledPoints: GcdTimePotentialPoint[] = [
      { timeSec: 0, potentialV: 0.0 },
      { timeSec: 50, potentialV: 0.5 },
      { timeSec: 100, potentialV: 1.0 },
      { timeSec: 101, potentialV: 0.89 },
      { timeSec: 102, potentialV: 0.88 },
      { timeSec: 145, potentialV: 0.45 },
      { timeSec: 190, potentialV: 0.0 },
    ];

    const coarseRes = analyzeGcdSupercapacitor({
      points: coarseSampledPoints,
      currentAmp: 0.05,
    });

    expect(coarseRes.effectiveMaxPotentialV).toBeCloseTo(0.9, 10);
    expect(coarseRes.irDropVolts).toBeCloseTo(0.1, 10);
    expect(coarseRes.esrOhm).toBeCloseTo(1.0, 10);
    expect(coarseRes.dischargeTimeSec).toBeCloseTo(90.0, 10);
    expect(coarseRes.iupacIntegralCapacitanceF).toBeCloseTo(5.0, 10);

    // Charge -> 10 s Open-Circuit Rest at 1.00 V -> Discharge at I_d = 0.04 A with 0.08 V IR drop:
    // Because discharge starts from OCV rest (I = 0 -> -0.04 A), ΔI = I_d = 0.04 A => ESR = 2.0 Ohm (not 1.0 Ohm!)
    const restToDischargePoints: GcdTimePotentialPoint[] = [
      { timeSec: 0, potentialV: 0.0, phase: "charge" },
      { timeSec: 46, potentialV: 1.04, phase: "charge" },
      { timeSec: 46, potentialV: 1.0, phase: "rest" },
      { timeSec: 56, potentialV: 1.0, phase: "rest" },
      { timeSec: 56, potentialV: 0.92, phase: "discharge" },
      { timeSec: 79, potentialV: 0.46, phase: "discharge" },
      { timeSec: 102, potentialV: 0.0, phase: "discharge" },
    ];

    const restRes = analyzeGcdSupercapacitor({
      points: restToDischargePoints,
      dischargeCurrentAmp: 0.04,
    });

    expect(restRes.irTransitionMode).toBe("ocv_to_discharge");
    expect(restRes.currentStepDeltaIAmp).toBeCloseTo(0.04, 10);
    expect(restRes.irDropVolts).toBeCloseTo(0.08, 10);
    expect(restRes.esrOhm).toBeCloseTo(2.0, 10);
    expect(restRes.iupacIntegralCapacitanceF).toBeCloseTo(2.0, 10);
  });

  it("quantifies IUPAC energy-integral capacitance accurately on nonlinear slumped vs battery-like plateau GCD curves", () => {
    const durationSec = 100;
    const currentAmp = 0.1; // Linear capacitance = 0.1 * 100 / 1.0 = 10.0 F
    const steps = 1000;

    // 1. Concave slumped curve V(t) = (1 - t/100)^2 => ∫ V dt = 100/3 => E = 10/3 J => C_iupac = 20/3 F
    const concavePoints: GcdTimePotentialPoint[] = Array.from(
      { length: steps + 1 },
      (_, idx) => {
        const t = (idx * durationSec) / steps;
        const u = 1 - t / durationSec;
        return { timeSec: t, potentialV: u * u };
      },
    );

    const concaveRes = analyzeGcdSupercapacitor({
      points: concavePoints,
      currentAmp,
      activeMassMg: 50, // 0.05 g
    });

    expect(concaveRes.linearCapacitanceF).toBeCloseTo(10.0, 8);
    expect(concaveRes.dischargeEnergyJoules).toBeCloseTo(10 / 3, 5);
    expect(concaveRes.iupacIntegralCapacitanceF).toBeCloseTo(20 / 3, 5);
    expect(concaveRes.nonlinearityRatio).toBeCloseTo(2 / 3, 5);
    expect(concaveRes.dischargeRegime).toBe("battery_like_nonlinear");

    // 2. Convex Faradaic plateau curve V(t) = 1 - (t/100)^3 => ∫ V dt = 75 => E = 7.5 J => C_iupac = 15.0 F
    const plateauPoints: GcdTimePotentialPoint[] = Array.from(
      { length: steps + 1 },
      (_, idx) => {
        const t = (idx * durationSec) / steps;
        const frac = t / durationSec;
        return { timeSec: t, potentialV: 1 - frac * frac * frac };
      },
    );

    const plateauRes = analyzeGcdSupercapacitor({
      points: plateauPoints,
      currentAmp,
      activeMassMg: 50,
    });

    expect(plateauRes.linearCapacitanceF).toBeCloseTo(10.0, 8);
    expect(plateauRes.dischargeEnergyJoules).toBeCloseTo(7.5, 5);
    expect(plateauRes.iupacIntegralCapacitanceF).toBeCloseTo(15.0, 5);
    expect(plateauRes.nonlinearityRatio).toBeCloseTo(1.5, 5);
    expect(plateauRes.dischargeRegime).toBe("battery_like_nonlinear");
  });

  it("handles industrial 2.70 V -> 1.35 V half-voltage organic EDLC windows and enforces 3-electrode reference-shift invariance", () => {
    // Organic EDLC (C = 10 F) discharged from 2.70 V to 1.35 V at 1.0 A (Δt = 13.5 s)
    // E = 0.5 * 10 * (2.70^2 - 1.35^2) = 27.3375 J
    const halfWindowRes = analyzeGcdSupercapacitor({
      points: [
        { timeSec: 0, potentialV: 2.7 },
        { timeSec: 6.75, potentialV: 2.025 },
        { timeSec: 13.5, potentialV: 1.35 },
      ],
      currentAmp: 1.0,
      cellConfiguration: "two_electrode_symmetric",
    });

    expect(halfWindowRes.dischargeEnergyJoules).toBeCloseTo(27.3375, 8);
    expect(halfWindowRes.linearCapacitanceF).toBeCloseTo(10.0, 8);
    expect(halfWindowRes.iupacIntegralCapacitanceF).toBeCloseTo(10.0, 8);

    // 3-electrode half-cell nonlinear curve from +0.20 V down to -0.80 V vs Hg/HgO,
    // compared against the exact same experiment shifted +0.924 V onto the RHE scale (+1.124 V -> +0.124 V)
    const hgHgoPoints: GcdTimePotentialPoint[] = Array.from(
      { length: 201 },
      (_, idx) => {
        const t = idx * 0.5; // 0..100 s
        const s = t / 100;
        const vVsHgHgo = 0.2 - 1.0 * (0.65 * s + 0.35 * s * s);
        return { timeSec: t, potentialV: vVsHgHgo };
      },
    );
    const rhePoints: GcdTimePotentialPoint[] = hgHgoPoints.map((pt) => ({
      timeSec: pt.timeSec,
      potentialV: pt.potentialV + 0.924,
    }));

    const hgHgoRes = analyzeGcdSupercapacitor({
      points: hgHgoPoints,
      currentMa: 15,
      activeMassMg: 3.0,
      cellConfiguration: "three_electrode",
    });
    const rheRes = analyzeGcdSupercapacitor({
      points: rhePoints,
      currentMa: 15,
      activeMassMg: 3.0,
      cellConfiguration: "three_electrode",
    });

    expect(hgHgoRes.cellConfiguration).toBe("three_electrode");
    expect(hgHgoRes.symmetricSingleElectrodeIupacFPerG).toBeNull();
    expect(hgHgoRes.linearCapacitanceF).toBeCloseTo(rheRes.linearCapacitanceF, 11);
    expect(hgHgoRes.iupacIntegralCapacitanceF).toBeCloseTo(
      rheRes.iupacIntegralCapacitanceF,
      11,
    );
    expect(hgHgoRes.iupacSpecificCapacitanceFPerG).toBeCloseTo(
      rheRes.iupacSpecificCapacitanceFPerG!,
      10,
    );
  });

  it("integrates CV closed-contour capacitance accurately despite mid-window start and DC leakage offset, and captures pseudocapacitive redox peaks", () => {
    // 1. Ideal C = 0.40 F EDLC at scan rate 50 mV/s (0.05 V/s) over [0.0, 1.0] V,
    // starting mid-window at V_OCV = 0.40 V with a constant +2.5 mA Faradaic leakage offset
    const trueCapF = 0.4;
    const nuVPerSec = 0.05;
    const capCurrentAmp = trueCapF * nuVPerSec; // 0.020 A
    const leakageOffsetAmp = 0.0025; // +2.5 mA DC offset

    const rectCvPoints: CvPotentialCurrentPoint[] = [
      // Forward 0.40 -> 1.00 V
      { potentialV: 0.4, currentAmp: capCurrentAmp + leakageOffsetAmp },
      { potentialV: 0.7, currentAmp: capCurrentAmp + leakageOffsetAmp },
      { potentialV: 1.0, currentAmp: capCurrentAmp + leakageOffsetAmp },
      // Reverse 1.00 -> 0.00 V
      { potentialV: 1.0, currentAmp: -capCurrentAmp + leakageOffsetAmp },
      { potentialV: 0.5, currentAmp: -capCurrentAmp + leakageOffsetAmp },
      { potentialV: 0.0, currentAmp: -capCurrentAmp + leakageOffsetAmp },
      // Return 0.00 -> 0.39 V (polygon closure completes 0.39 -> 0.40 V)
      { potentialV: 0.0, currentAmp: capCurrentAmp + leakageOffsetAmp },
      { potentialV: 0.39, currentAmp: capCurrentAmp + leakageOffsetAmp },
    ];

    const rectRes = analyzeCvSupercapacitor({
      points: rectCvPoints,
      scanRateMvPerSec: 50,
      activeMassMg: 8.0,
      electrodeAreaCm2: 1.6,
    });

    expect(rectRes.voltageWindowV).toBeCloseTo(1.0, 10);
    expect(rectRes.enclosedLoopAreaAmpVolts).toBeCloseTo(2 * trueCapF * nuVPerSec * 1.0, 10);
    expect(rectRes.loopIntegralCapacitanceF).toBeCloseTo(trueCapF, 10);
    expect(rectRes.loopSpecificCapacitanceFPerG).toBeCloseTo(50.0, 10);
    expect(rectRes.loopArealCapacitanceMfPerCm2).toBeCloseTo(250.0, 10);

    // 2. Pseudocapacitive CV with reversible Gaussian redox peaks centered at V_0 = 0.50 V
    // I_a(V) = C_dl * ν + I_peak * exp(-((V - 0.5)/w)^2), I_c(V) = -I_a(V)
    // Because V_0 = 0.50 V is symmetric in [0, 1] V, ∫_0^1 V * I_c(V) dV = 0.5 * ∫_0^1 I_c(V) dV,
    // so C_iupac === C_loop === C_dl + (I_peak / (ν * ΔV)) * ∫_0^1 exp(-((V-0.5)/w)^2) dV
    const cdlF = 0.2;
    const nu2 = 0.02; // 20 mV/s
    const iPeakAmp = 0.03;
    const widthV = 0.12;
    const nGrid = 500;

    const redoxCvPoints: CvPotentialCurrentPoint[] = [];
    let analyticalGaussianArea = 0;
    for (let i = 0; i <= nGrid; i += 1) {
      const v = i / nGrid;
      const g = Math.exp(-Math.pow((v - 0.5) / widthV, 2));
      if (i > 0) {
        const vPrev = (i - 1) / nGrid;
        const gPrev = Math.exp(-Math.pow((vPrev - 0.5) / widthV, 2));
        analyticalGaussianArea += 0.5 * (gPrev + g) * (1 / nGrid);
      }
      redoxCvPoints.push({ potentialV: v, currentAmp: cdlF * nu2 + iPeakAmp * g });
    }
    for (let i = nGrid; i >= 0; i -= 1) {
      const v = i / nGrid;
      const g = Math.exp(-Math.pow((v - 0.5) / widthV, 2));
      redoxCvPoints.push({ potentialV: v, currentAmp: -(cdlF * nu2 + iPeakAmp * g) });
    }

    const expectedTotalCapF = cdlF + (iPeakAmp * analyticalGaussianArea) / (nu2 * 1.0);
    const redoxRes = analyzeCvSupercapacitor({
      points: redoxCvPoints,
      scanRateMvPerSec: 20,
      activeMassMg: 10.0,
    });

    expect(redoxRes.coulombicEfficiencyPercent).toBeCloseTo(100.0, 6);
    expect(redoxRes.loopIntegralCapacitanceF).toBeCloseTo(expectedTotalCapF, 6);
    expect(redoxRes.iupacEnergyIntegralCapacitanceF).toBeCloseTo(expectedTotalCapF, 5);
  });

  it("constructs a multi-rate GCD Ragone trajectory with OLS multi-current regression ESR, rate retention %, and RC time constant", () => {
    const activeMassGrams = 0.02; // 20 mg symmetric device
    const trueEsrOhm = 0.5;
    const nominalPeakV = 1.2;
    const ratesAPerG = [0.5, 1, 2, 5, 10, 20];

    // Rate-dependent accessible capacitance C(j) (F) due to porous ion-diffusion resistance
    const capAtRateF = (jAPerG: number): number => 1.6 / (1 + 0.025 * jAPerG);

    const gcdRuns: RagoneGcdRunInput[] = ratesAPerG.map((jAPerG) => {
      const currentAmp = jAPerG * activeMassGrams;
      const capF = capAtRateF(jAPerG);
      const irDropV = 2 * currentAmp * trueEsrOhm;
      const vEffMax = nominalPeakV - irDropV;
      const dtDischarge = (capF * vEffMax) / currentAmp;
      const dtCharge = (capF * (nominalPeakV - currentAmp * trueEsrOhm)) / currentAmp;

      return {
        currentDensityAPerG: jAPerG,
        points: [
          { timeSec: 0, potentialV: currentAmp * trueEsrOhm },
          { timeSec: dtCharge, potentialV: nominalPeakV },
          { timeSec: dtCharge, potentialV: vEffMax },
          { timeSec: dtCharge + dtDischarge, potentialV: 0.0 },
        ],
      };
    });

    const ragone = analyzeSupercapacitorRagone({
      series: [
        {
          id: "porous-carbon-edlc",
          name: "Activated Carbon Symmetric EDLC",
          activeMassGrams,
          electrodeVolumeCm3: 0.032,
          gcdRuns,
        },
      ],
    });

    const s = ragone.series[0]!;
    expect(s.points).toHaveLength(6);

    // Ordered from lowest rate (0.5 A/g) to highest rate (20 A/g): power increases while energy decreases
    for (let i = 0; i < s.points.length - 1; i += 1) {
      expect(s.points[i + 1]!.specificPowerWPerKg!).toBeGreaterThan(
        s.points[i]!.specificPowerWPerKg!,
      );
      expect(s.points[i + 1]!.specificEnergyWhPerKg!).toBeLessThan(
        s.points[i]!.specificEnergyWhPerKg!,
      );
    }

    expect(s.meanEsrOhm).toBeCloseTo(trueEsrOhm, 8);
    expect(s.multiRateRegressionEsr).not.toBeNull();
    expect(s.multiRateRegressionEsr!.esrOhm).toBeCloseTo(trueEsrOhm, 8);
    expect(s.multiRateRegressionEsr!.interceptVolts).toBeCloseTo(0.0, 8);
    expect(s.multiRateRegressionEsr!.rSquared).toBeCloseTo(1.0, 10);

    const expectedCapRetention = (capAtRateF(20) / capAtRateF(0.5)) * 100;
    expect(s.capacitanceRetentionPercent).toBeCloseTo(expectedCapRetention, 6);
    expect(s.characteristicRelaxationTimeSec).toBeCloseTo(
      trueEsrOhm * capAtRateF(0.5),
      8,
    );
  });

  it("ranks multiple energy-storage devices across GCD and CV rate series by energy, power, and rate retention", () => {
    const buildIdealCvLoop = (
      capF: number,
      vMax: number,
      scanRateMvPerSec: number,
    ): CvPotentialCurrentPoint[] => {
      const iAmp = capF * (scanRateMvPerSec * 1e-3);
      return [
        { potentialV: 0, currentAmp: iAmp },
        { potentialV: vMax, currentAmp: iAmp },
        { potentialV: vMax, currentAmp: -iAmp },
        { potentialV: 0, currentAmp: -iAmp },
      ];
    };

    const comparison = analyzeSupercapacitorRagone({
      series: [
        {
          id: "high-power-msc",
          name: "MXene Micro-Supercapacitor (CV)",
          activeMassMg: 5.0,
          cvRuns: [
            { scanRateMvPerSec: 20, points: buildIdealCvLoop(0.35, 1.0, 20) },
            { scanRateMvPerSec: 200, points: buildIdealCvLoop(0.33, 1.0, 200) },
            { scanRateMvPerSec: 1000, points: buildIdealCvLoop(0.315, 1.0, 1000) }, // 90% retention, ultra-high power
          ],
        },
        {
          id: "hybrid-lic",
          name: "2.2 V Hybrid Asymmetric Cell",
          activeMassMg: 10.0,
          cellConfiguration: "two_electrode_asymmetric",
          gcdRuns: [
            {
              currentDensityAPerG: 0.5,
              points: [
                { timeSec: 0, potentialV: 2.2 },
                { timeSec: 440, potentialV: 0.0 },
              ], // C = 1.0 F at 0.5 A/g => high energy
            },
            {
              currentDensityAPerG: 10,
              points: [
                { timeSec: 0, potentialV: 1.9 },
                { timeSec: 9.5, potentialV: 0.0 },
              ], // C = 0.5 F at 10 A/g => 50% retention
            },
          ],
        },
      ],
    });

    expect(comparison.highestEnergySeriesId).toBe("hybrid-lic");
    expect(comparison.highestPowerSeriesId).toBe("high-power-msc");
    expect(comparison.bestRateRetentionSeriesId).toBe("high-power-msc");
  });

  it("renders valid log-log Ragone <svg> markup in both gravimetric and volumetric modes with monotonic axes, isochrones, and XML escaping", () => {
    const result = analyzeSupercapacitorRagone({
      series: [
        {
          id: "device<1>",
          name: "Graphene & MnO2 <Hybrid>",
          color: "javascript:alert(1)",
          directPoints: [
            {
              label: "1 A/g <low>",
              specificPowerWPerKg: 250,
              specificEnergyWhPerKg: 35,
              volumetricPowerWPerL: 200,
              volumetricEnergyWhPerL: 28,
            },
            {
              label: "5 A/g",
              specificPowerWPerKg: 1250,
              specificEnergyWhPerKg: 28,
              volumetricPowerWPerL: 1000,
              volumetricEnergyWhPerL: 22.4,
            },
            {
              label: "20 A/g",
              specificPowerWPerKg: 5000,
              specificEnergyWhPerKg: 19,
              volumetricPowerWPerL: 4000,
              volumetricEnergyWhPerL: 15.2,
            },
          ],
        },
      ],
      svgOptions: {
        subtitle: "2-Electrode Coin Cell <25 °C>",
      },
    });

    const svg = result.svg;
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("Specific Power Density P (W/kg)");
    expect(svg).toContain("Specific Energy Density E (Wh/kg)");
    expect(svg).toContain('class="ragone-isochrone"');
    expect(svg).toContain("Graphene &amp; MnO2 &lt;Hybrid&gt;");
    expect(svg).not.toContain("javascript:alert");
    expect(svg).not.toContain("<Hybrid>");

    // Extract circle marker coordinates and verify log-x rises with power while log-y rises (smaller SVG cy) with energy
    const circleRegex = /<circle class="ragone-point"[^>]*cx="([0-9.]+)" cy="([0-9.]+)"/g;
    const coords: Array<{ cx: number; cy: number }> = [];
    let match: RegExpExecArray | null = circleRegex.exec(svg);
    while (match !== null) {
      coords.push({ cx: Number(match[1]), cy: Number(match[2]) });
      match = circleRegex.exec(svg);
    }
    expect(coords).toHaveLength(3);
    expect(coords[0]!.cx).toBeLessThan(coords[1]!.cx);
    expect(coords[1]!.cx).toBeLessThan(coords[2]!.cx);
    // Energy decreases 35 -> 28 -> 19 Wh/kg, so SVG cy must increase downward
    expect(coords[0]!.cy).toBeLessThan(coords[1]!.cy);
    expect(coords[1]!.cy).toBeLessThan(coords[2]!.cy);

    // Volumetric Wh/L vs W/L SVG mode
    const volSvg = renderSupercapacitorRagoneSvg(result, {
      metricMode: "volumetric",
    });
    expect(volSvg).toContain("Volumetric Power Density P (W/L)");
    expect(volSvg).toContain("Volumetric Energy Density E (Wh/L)");
    expect(volSvg).toContain("data-energy-wh-l=");
    expect(volSvg).toContain("data-power-w-l=");
  });

  it("enforces strict validation guardrails on malformed GCD, CV, and Ragone inputs", () => {
    expect(() =>
      analyzeGcdSupercapacitor({
        points: [{ timeSec: 0, potentialV: 1.0 }],
        currentAmp: 0.1,
      }),
    ).toThrow(/at least 2/i);

    expect(() =>
      analyzeGcdSupercapacitor({
        points: [
          { timeSec: 0, potentialV: 1.0 },
          { timeSec: 10, potentialV: 0.0 },
        ],
        currentAmp: -0.05,
      }),
    ).toThrow(/positive discharge current/i);

    expect(() =>
      analyzeGcdSupercapacitor({
        points: [
          { timeSec: 0, potentialV: 1.0 },
          { timeSec: 10, potentialV: 1.0 },
        ],
        currentAmp: 0.05,
      }),
    ).toThrow(/positive effective voltage drop/i);

    expect(() =>
      analyzeGcdSupercapacitor({
        points: [
          { timeSec: 0, potentialV: 1.0 },
          { timeSec: 10, potentialV: 0.0 },
        ],
        currentDensityAPerG: 2.0,
      }),
    ).toThrow(/activeMassGrams/i);

    expect(() =>
      analyzeCvSupercapacitor({
        points: [
          { potentialV: 0, currentAmp: 0.01 },
          { potentialV: 1, currentAmp: 0.01 },
        ],
        scanRateMvPerSec: 50,
      }),
    ).toThrow(/at least 3/i);

    expect(() =>
      analyzeCvSupercapacitor({
        points: [
          { potentialV: 0, currentAmp: 0.01 },
          { potentialV: 1, currentAmp: 0.01 },
          { potentialV: 0, currentAmp: -0.01 },
        ],
        scanRateMvPerSec: 0,
      }),
    ).toThrow(/positive/i);

    expect(() => analyzeSupercapacitorRagone({ series: [] })).toThrow(
      /at least one series/i,
    );
  });
});
