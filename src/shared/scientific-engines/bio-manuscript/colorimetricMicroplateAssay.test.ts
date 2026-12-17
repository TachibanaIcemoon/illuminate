import { describe, expect, it } from "vitest";
import {
  ASSAY_PRESET_METADATA,
  computeRadicalInhibition,
  DEFAULT_MAX_ABSORBANCE_OD,
  DEFAULT_MAX_CV_PERCENT,
  estimateRadicalScavengingIc50,
  extractWellReadingsFromGrid,
  format96WellId,
  parse96WellGrid,
  parse96WellId,
  quantifyMicroplateAssay,
} from "./colorimetricMicroplateAssay.js";

describe("colorimetricMicroplateAssay 96-well bioanalytical engine", () => {
  it("quantifies DNS reducing-sugar linear standard curve with blank subtraction, dilution correction, and ICH LOD/LOQ", () => {
    // Blank at 540 nm: mean = 0.060, SD = 0.002
    const blankWells = [
      { wellId: "H1", signal: 0.058 },
      { wellId: "H2", signal: 0.060 },
      { wellId: "H3", signal: 0.062 },
    ];

    // True DNS glucose response: netOD = 0.850 * [Glucose mg/mL] - 0.015 (sulfite/O2 lag offset)
    // Standards: 0.2, 0.4, 0.6, 0.8, 1.0 mg/mL
    const slope = 0.85;
    const intercept = -0.015;
    const blankMean = 0.06;
    const concentrations = [0.2, 0.4, 0.6, 0.8, 1.0];

    const standards = concentrations.map((conc, idx) => {
      const exactRaw = blankMean + intercept + slope * conc;
      const col = idx * 2 + 1;
      return {
        concentration: conc,
        label: `Glucose_${conc}`,
        wells: [
          { wellId: `A${col}`, signal: exactRaw - 0.001 },
          { wellId: `A${col + 1}`, signal: exactRaw + 0.001 },
        ],
      };
    });

    // Unknown samples:
    // 1) Broth_1x: undiluted, true conc = 0.50 mg/mL
    // 2) Hydrolysate_20x: 20-fold pre-diluted, in-well conc = 0.72 mg/mL => original = 14.40 mg/mL
    const rawSample1 = blankMean + intercept + slope * 0.5;
    const rawSample2 = blankMean + intercept + slope * 0.72;

    const result = quantifyMicroplateAssay({
      assayType: "DNS",
      blankWells,
      standards,
      samples: [
        {
          sampleId: "Broth_1x",
          dilutionFactor: 1,
          wells: [
            { wellId: "B1", signal: rawSample1 - 0.002 },
            { wellId: "B2", signal: rawSample1 },
            { wellId: "B3", signal: rawSample1 + 0.002 },
          ],
        },
        {
          sampleId: "Hydrolysate_20x",
          dilutionFactor: 20,
          wells: [
            { wellId: "B4", signal: rawSample2 - 0.003 },
            { wellId: "B5", signal: rawSample2 },
            { wellId: "B6", signal: rawSample2 + 0.003 },
          ],
        },
      ],
      options: { curveModel: "linear" },
    });

    expect(result.assayType).toBe("DNS");
    expect(result.modality).toBe("colorimetric");
    expect(result.wavelengthNm).toBe(540);
    expect(result.concentrationUnit).toBe("mg/mL");
    expect(result.blankMeanSubtracted).toBeCloseTo(0.06, 12);
    expect(result.blankSummary!.rawSd).toBeCloseTo(0.002, 12);

    expect(result.standardCurve).toBeDefined();
    expect(result.standardCurve!.model).toBe("linear");
    expect(result.standardCurve!.rSquared).toBeCloseTo(1.0, 12);
    expect(result.standardCurve!.linearParams!.slope).toBeCloseTo(0.85, 10);
    expect(result.standardCurve!.linearParams!.intercept).toBeCloseTo(-0.015, 10);
    expect(result.standardCurve!.lodConcentration).toBeCloseTo((3.3 * 0.002) / 0.85, 10);
    expect(result.standardCurve!.loqConcentration).toBeCloseTo((10 * 0.002) / 0.85, 10);

    const broth = result.samples[0]!;
    expect(broth.rangeStatus).toBe("within_range");
    expect(broth.requiresDilution).toBe(false);
    expect(broth.highCvFlag).toBe(false);
    expect(broth.inWellConcentration).toBeCloseTo(0.5, 10);
    expect(broth.dilutionCorrectedConcentration).toBeCloseTo(0.5, 10);

    const hydrolysate = result.samples[1]!;
    expect(hydrolysate.rangeStatus).toBe("within_range");
    expect(hydrolysate.inWellConcentration).toBeCloseTo(0.72, 10);
    expect(hydrolysate.dilutionCorrectedConcentration).toBeCloseTo(14.4, 9);
    expect(hydrolysate.dilutionCorrectedSd).toBeCloseTo((0.003 / 0.85) * 20, 9);
  });

  it("fits concave-down Bradford protein quadratic calibration (595 nm) and selects exact Citardauq branch", () => {
    // Coomassie G-250 reagent blank at 595 nm ≈ 0.380 OD
    const blankMean = 0.38;
    const blankWells = [
      { wellId: "A1", signal: 0.379 },
      { wellId: "A2", signal: 0.380 },
      { wellId: "A3", signal: 0.381 },
    ];

    // True Bradford BSA quadratic response over 0..2000 ug/mL:
    // netOD(x) = 0.004 + 0.00115 * x - 2.1e-7 * x^2 (vertex at ~2738 ug/mL > 2000 ug/mL)
    const c0 = 0.004;
    const c1 = 0.00115;
    const c2 = -2.1e-7;
    const evalNet = (x: number): number => c0 + c1 * x + c2 * x * x;

    const stdConcs = [0, 125, 250, 500, 1000, 1500, 2000];
    const standards = stdConcs.map((conc, i) => ({
      concentration: conc,
      wells: [
        { wellId: `B${i + 1}`, signal: blankMean + evalNet(conc) },
        { wellId: `C${i + 1}`, signal: blankMean + evalNet(conc) },
      ],
    }));

    // Unknown lysate diluted 15x, true in-well BSA equivalent = 850 ug/mL => original = 12,750 ug/mL
    const inWellTrue = 850;
    const sampleRaw = blankMean + evalNet(inWellTrue);

    const result = quantifyMicroplateAssay({
      assayType: "Bradford",
      blankWells,
      standards,
      samples: [
        {
          sampleId: "CellLysate_15x",
          dilutionFactor: 15,
          wells: [
            { wellId: "D1", signal: sampleRaw - 0.004 },
            { wellId: "D2", signal: sampleRaw },
            { wellId: "D3", signal: sampleRaw + 0.004 },
          ],
        },
      ],
      options: { curveModel: "quadratic" },
    });

    expect(result.wavelengthNm).toBe(595);
    expect(result.standardCurve!.model).toBe("quadratic");
    expect(result.standardCurve!.rSquared).toBeCloseTo(1.0, 12);

    const qParams = result.standardCurve!.quadraticParams!;
    expect(qParams.c0).toBeCloseTo(c0, 10);
    expect(qParams.c1).toBeCloseTo(c1, 10);
    expect(qParams.c2).toBeCloseTo(c2, 12);
    expect(qParams.isMonotonicInRange).toBe(true);
    expect(qParams.vertexConcentration!).toBeCloseTo(-c1 / (2 * c2), 6);

    const lysate = result.samples[0]!;
    expect(lysate.inWellConcentration).toBeCloseTo(850, 7);
    expect(lysate.dilutionCorrectedConcentration).toBeCloseTo(12750, 6);
    expect(lysate.rangeStatus).toBe("within_range");
    expect(lysate.requiresDilution).toBe(false);
  });

  it("fits 4-Parameter Logistic (4PL) sigmoidal calibration via damped Gauss-Newton and inverts unknowns accurately", () => {
    // Rodbard 4PL net signal: y(x) = D + (A - D) / (1 + (x / C)^B)
    const trueA = 0.015;
    const trueB = 1.38;
    const trueC = 220;
    const trueD = 1.95;
    const blankMean = 0.05;
    const eval4Pl = (x: number): number =>
      x <= 0 ? trueA : trueD + (trueA - trueD) / (1 + Math.pow(x / trueC, trueB));

    const stdConcs = [0, 15, 45, 135, 270, 600, 1500, 3000];
    const standards = stdConcs.map((conc, i) => ({
      concentration: conc,
      wells: [
        { wellId: `A${i + 1}`, signal: blankMean + eval4Pl(conc) },
        { wellId: `B${i + 1}`, signal: blankMean + eval4Pl(conc) },
      ],
    }));

    // Sample 1: inside sigmoidal dynamic range (in-well = 310 ug/mL, 8x dilution => 2480 ug/mL)
    // Sample 2: above upper asymptote D (net = 2.02 > 1.95, raw = 2.07 <= 2.5 OD) => requires dilution!
    const result = quantifyMicroplateAssay({
      assayType: "BCA",
      blankWells: [
        { wellId: "H1", signal: 0.049 },
        { wellId: "H2", signal: 0.051 },
      ],
      standards,
      samples: [
        {
          sampleId: "Serum_8x",
          dilutionFactor: 8,
          wells: [
            { wellId: "C1", signal: blankMean + eval4Pl(310) },
            { wellId: "C2", signal: blankMean + eval4Pl(310) },
          ],
        },
        {
          sampleId: "ConcentratedFraction_2x",
          dilutionFactor: 2,
          wells: [
            { wellId: "C3", signal: blankMean + 2.02 },
            { wellId: "C4", signal: blankMean + 2.03 },
          ],
        },
      ],
      options: { curveModel: "4pl" },
    });

    const curve = result.standardCurve!;
    expect(curve.model).toBe("4pl");
    expect(curve.rSquared).toBeGreaterThan(0.99999999);

    const p4 = curve.fourPlParams!;
    expect(p4.converged).toBe(true);
    expect(p4.zeroAsymptoteA).toBeCloseTo(trueA, 5);
    expect(p4.hillSlopeB).toBeCloseTo(trueB, 4);
    expect(p4.ec50C).toBeCloseTo(trueC, 3);
    expect(p4.infAsymptoteD).toBeCloseTo(trueD, 5);

    const serum = result.samples[0]!;
    expect(serum.rangeStatus).toBe("within_range");
    expect(serum.inWellConcentration!).toBeCloseTo(310, 3);
    expect(serum.dilutionCorrectedConcentration!).toBeCloseTo(2480, 2);

    const overAsymptote = result.samples[1]!;
    expect(overAsymptote.isSaturated).toBe(false);
    expect(overAsymptote.rangeStatus).toBe("above_calibration_range");
    expect(overAsymptote.requiresDilution).toBe(true);
    expect(overAsymptote.inWellConcentration).toBeUndefined();
    expect(overAsymptote.qcFlags).toContain("ABOVE_UPPER_STANDARD_REQUIRES_DILUTION");
    expect(overAsymptote.recommendedAdditionalDilutionFactor).toBeGreaterThanOrEqual(4);
  });

  it("flags CV% > 15% replicate outliers, pinpoints discordant outlier wells, and avoids zero-analyte divide-by-zero false positives", () => {
    expect(DEFAULT_MAX_CV_PERCENT).toBe(15);

    const result = quantifyMicroplateAssay({
      assayType: "BCA",
      blankWells: [
        { wellId: "A1", signal: 0.080 },
        { wellId: "A2", signal: 0.081 },
        { wellId: "A3", signal: 0.079 },
      ],
      standards: [
        {
          concentration: 0,
          wells: [
            { wellId: "B1", signal: 0.080 },
            { wellId: "B2", signal: 0.082 },
          ],
        },
        {
          concentration: 500,
          wells: [
            { wellId: "B3", signal: 0.580 },
            { wellId: "B4", signal: 0.584 },
          ],
        },
        {
          concentration: 1000,
          wells: [
            { wellId: "B5", signal: 1.080 },
            { wellId: "B6", signal: 1.078 },
          ],
        },
      ],
      samples: [
        {
          // Spiked pipetting error in well C3 (0.920 vs 0.480, 0.490) -> net ~ [0.400, 0.410, 0.840] => CV ~ 45.8% > 15%!
          sampleId: "NoisyTriplicate",
          wells: [
            { wellId: "C1", signal: 0.480 },
            { wellId: "C2", signal: 0.490 },
            { wellId: "C3", signal: 0.920 },
          ],
        },
        {
          // Tight triplicate (< 2% CV)
          sampleId: "CleanTriplicate",
          wells: [
            { wellId: "C4", signal: 0.620 },
            { wellId: "C5", signal: 0.628 },
            { wellId: "C6", signal: 0.624 },
          ],
        },
        {
          // True negative buffer sample near blank (raw ~ 0.0807, raw CV = 1.9% << 15%, net ~ 0.0007)
          sampleId: "NegativeControlSample",
          wells: [
            { wellId: "C7", signal: 0.081 },
            { wellId: "C8", signal: 0.079 },
            { wellId: "C9", signal: 0.082 },
          ],
        },
      ],
    });

    const noisy = result.samples[0]!;
    expect(noisy.cvPercent).toBeGreaterThan(15);
    expect(noisy.highCvFlag).toBe(true);
    expect(noisy.outlierWellIds).toEqual(["C3"]);
    expect(noisy.qcFlags).toContain("HIGH_REPLICATE_CV");

    const clean = result.samples[1]!;
    expect(clean.cvPercent).toBeLessThan(2);
    expect(clean.highCvFlag).toBe(false);
    expect(clean.outlierWellIds).toEqual([]);

    const negative = result.samples[2]!;
    expect(negative.highCvFlag).toBe(false);
    expect(negative.cvPercent).toBeLessThan(3);

    expect(result.qcSummary.highCvGroupIds).toEqual(["NoisyTriplicate"]);
    expect(result.qcSummary.highCvOutlierWellIds).toEqual(["C3"]);
    expect(result.qcSummary.plateFlags).toContain("HIGH_REPLICATE_CV");
  });

  it("flags out-of-range saturated OD > 2.5 wells and recommends actionable re-assay dilution factors", () => {
    expect(DEFAULT_MAX_ABSORBANCE_OD).toBe(2.5);

    const result = quantifyMicroplateAssay({
      assayType: "Bradford",
      blankWells: [
        { wellId: "A1", signal: 0.250 },
        { wellId: "A2", signal: 0.250 },
      ],
      standards: [
        { concentration: 100, wells: [{ wellId: "B1", signal: 0.450 }, { wellId: "B2", signal: 0.450 }] },
        { concentration: 500, wells: [{ wellId: "B3", signal: 1.050 }, { wellId: "B4", signal: 1.050 }] },
        { concentration: 1000, wells: [{ wellId: "B5", signal: 1.850 }, { wellId: "B6", signal: 1.850 }] },
      ],
      samples: [
        {
          // Photometric detector saturation: OD = 2.82 & 2.95 > 2.5!
          sampleId: "CrudeExtract_4x",
          dilutionFactor: 4,
          wells: [
            { wellId: "D1", signal: 2.82 },
            { wellId: "D2", signal: 2.95 },
          ],
        },
        {
          // Exactly OD = 2.50 (at Beer-Lambert ceiling, not > 2.5, but above 1.850 upper standard)
          sampleId: "BoundaryOd250_2x",
          dilutionFactor: 2,
          wells: [
            { wellId: "D3", signal: 2.50 },
            { wellId: "D4", signal: 2.48 },
          ],
        },
      ],
    });

    const saturatedSample = result.samples[0]!;
    expect(saturatedSample.isSaturated).toBe(true);
    expect(saturatedSample.saturatedWellIds).toEqual(["D1", "D2"]);
    expect(saturatedSample.rangeStatus).toBe("saturated");
    expect(saturatedSample.requiresDilution).toBe(true);
    expect(saturatedSample.inWellConcentration).toBeUndefined();
    expect(saturatedSample.dilutionCorrectedConcentration).toBeUndefined();
    expect(saturatedSample.qcFlags).toContain("SATURATED_OD_REQUIRES_DILUTION");
    expect(saturatedSample.recommendedAdditionalDilutionFactor).toBeGreaterThanOrEqual(5);
    expect(saturatedSample.suggestedTotalDilutionFactor).toBe(
      4 * saturatedSample.recommendedAdditionalDilutionFactor!,
    );

    const boundarySample = result.samples[1]!;
    expect(boundarySample.isSaturated).toBe(false);
    expect(boundarySample.rangeStatus).toBe("above_calibration_range");
    expect(boundarySample.requiresDilution).toBe(true);
    expect(boundarySample.qcFlags).toContain("ABOVE_UPPER_STANDARD_REQUIRES_DILUTION");
    expect(boundarySample.recommendedAdditionalDilutionFactor).toBeGreaterThanOrEqual(2);

    expect(result.qcSummary.saturatedWellIds).toEqual(["D1", "D2"]);
    expect(result.qcSummary.sampleIdsRequiringDilution).toEqual([
      "CrudeExtract_4x",
      "BoundaryOd250_2x",
    ]);
  });

  it("computes DPPH / ABTS % radical inhibition, pigment color-blank correction, TEAC equivalents, and IC50", () => {
    // 517 nm DPPH assay:
    // Methanol blank = 0.050 OD; Uninhibited DPPH control = 0.950 OD => net control = 0.900 OD
    // Trolox curve (0..400 uM): netOD = 0.900 - 0.0020 * [Trolox uM]
    const blankMean = 0.05;
    const stdConcs = [0, 50, 100, 200, 300, 400];
    const standards = stdConcs.map((conc, idx) => {
      const raw = blankMean + (0.9 - 0.002 * conc);
      return {
        concentration: conc,
        wells: [
          { wellId: `A${idx * 2 + 1}`, signal: raw },
          { wellId: `A${idx * 2 + 2}`, signal: raw },
        ],
      };
    });

    // Sample 1: GreenTea_10x (colorless at 10x), raw OD = 0.410 => net = 0.360
    //   % Radical Inhibition = (1 - 0.360 / 0.900) * 100 = 60.0%
    //   In-well Trolox eq = (0.900 - 0.360) / 0.002 = 270 uM => Dilution-corrected = 2700 uM TE
    // Sample 2: AnthocyaninBerry_5x with inherent 517 nm pigment color blank = 0.140 OD!
    //   Sample + DPPH raw OD = 0.365 => DPPH-only net = 0.365 - 0.140 = 0.225 OD
    //   % Radical Inhibition = (1 - 0.225 / 0.900) * 100 = 75.0%
    //   In-well Trolox eq = (0.900 - 0.225) / 0.002 = 337.5 uM => Dilution-corrected = 1687.5 uM TE
    const plateResult = quantifyMicroplateAssay({
      assayType: "DPPH",
      blankWells: [
        { wellId: "H1", signal: 0.049 },
        { wellId: "H2", signal: 0.051 },
      ],
      // Note: radicalControlWells omitted to test automatic fallback to concentration=0 Trolox standard!
      standards,
      samples: [
        {
          sampleId: "GreenTea_10x",
          dilutionFactor: 10,
          wells: [
            { wellId: "C1", signal: 0.405 },
            { wellId: "C2", signal: 0.410 },
            { wellId: "C3", signal: 0.415 },
          ],
        },
        {
          sampleId: "AnthocyaninBerry_5x",
          dilutionFactor: 5,
          wells: [
            { wellId: "D1", signal: 0.365 },
            { wellId: "D2", signal: 0.365 },
          ],
          colorBlankWells: [
            { wellId: "D3", signal: 0.139 },
            { wellId: "D4", signal: 0.141 },
          ],
        },
      ],
    });

    expect(plateResult.wavelengthNm).toBe(517);
    expect(plateResult.radicalControlSummary!.netMean).toBeCloseTo(0.9, 10);
    expect(plateResult.standards[0]!.radicalInhibitionPercent).toBeCloseTo(0, 10);
    expect(plateResult.standards[3]!.radicalInhibitionPercent).toBeCloseTo((0.4 / 0.9) * 100, 10);

    const tea = plateResult.samples[0]!;
    expect(tea.radicalInhibitionPercent).toBeCloseTo(60.0, 10);
    expect(tea.radicalInhibitionSdPercent).toBeCloseTo((0.005 / 0.9) * 100, 10);
    expect(tea.inWellConcentration).toBeCloseTo(270, 8);
    expect(tea.dilutionCorrectedConcentration).toBeCloseTo(2700, 7);

    const berry = plateResult.samples[1]!;
    expect(berry.appliedBlankSignal).toBeCloseTo(0.14, 10);
    expect(berry.radicalInhibitionPercent).toBeCloseTo(75.0, 10);
    expect(berry.inWellConcentration).toBeCloseTo(337.5, 8);
    expect(berry.dilutionCorrectedConcentration).toBeCloseTo(1687.5, 7);

    // Direct standalone radical inhibition check with ABTS-style replicates
    const directAbts = computeRadicalInhibition({
      sampleSignals: [0.365, 0.365],
      radicalControlSignals: [0.948, 0.952],
      blankSignals: [0.049, 0.051],
      sampleColorBlankSignals: [0.139, 0.141],
    });
    expect(directAbts.inhibitionPercent).toBeCloseTo(75.0, 10);
    expect(directAbts.propagatedInhibitionSdPercent).toBeGreaterThan(0);

    // Dose-response DPPH IC50 check (true IC50 = 42.0 ug/mL, Hill = 1.25, 0..100% inhibition)
    const doseSeries = [5, 10, 20, 40, 80, 160, 320].map((c) => ({
      concentration: c,
      inhibitionPercent: 100 / (1 + Math.pow(42 / c, 1.25)),
    }));
    const ic50Fit = estimateRadicalScavengingIc50(doseSeries);
    expect(ic50Fit.method).toBe("4pl");
    expect(ic50Fit.ic50).toBeCloseTo(42.0, 3);
    expect(ic50Fit.rSquared!).toBeGreaterThan(0.999999);
  });

  it("supports fluorometric RFU assays without triggering colorimetric OD > 2.5 saturation and enforces custom detector overflow", () => {
    expect(ASSAY_PRESET_METADATA.Fluorometric.modality).toBe("fluorometric");

    const result = quantifyMicroplateAssay({
      assayType: "Fluorometric",
      blankWells: [
        { wellId: "A1", signal: 120 },
        { wellId: "A2", signal: 130 },
      ],
      standards: [
        { concentration: 10, wells: [{ wellId: "B1", signal: 1125 }, { wellId: "B2", signal: 1125 }] },
        { concentration: 50, wells: [{ wellId: "B3", signal: 5125 }, { wellId: "B4", signal: 5125 }] },
        { concentration: 200, wells: [{ wellId: "B5", signal: 20125 }, { wellId: "B6", signal: 20125 }] },
        { concentration: 500, wells: [{ wellId: "B7", signal: 50125 }, { wellId: "B8", signal: 50125 }] },
      ],
      samples: [
        {
          sampleId: "PicoGreen_dsDNA_5x",
          dilutionFactor: 5,
          wells: [
            { wellId: "C1", signal: 12625 },
            { wellId: "C2", signal: 12625 },
          ],
        },
        {
          sampleId: "OverflowSample_1x",
          dilutionFactor: 1,
          wells: [
            { wellId: "C3", signal: 65535 },
            { wellId: "C4", signal: 65535 },
          ],
        },
      ],
      options: {
        maxSignalSaturation: 60000,
        concentrationUnit: "ng/mL",
      },
    });

    expect(result.modality).toBe("fluorometric");
    expect(result.blankMeanSubtracted).toBeCloseTo(125, 10);

    const validSample = result.samples[0]!;
    expect(validSample.isSaturated).toBe(false);
    expect(validSample.rangeStatus).toBe("within_range");
    expect(validSample.inWellConcentration).toBeCloseTo(125, 8);
    expect(validSample.dilutionCorrectedConcentration).toBeCloseTo(625, 8);

    const overflowSample = result.samples[1]!;
    expect(overflowSample.isSaturated).toBe(true);
    expect(overflowSample.rangeStatus).toBe("saturated");
    expect(overflowSample.requiresDilution).toBe(true);
    expect(result.qcSummary.saturatedWellIds).toEqual(["C3", "C4"]);
  });

  it("parses 96-well plate reader TSV/CSV grids and normalizes zero-padded well coordinates (a01..H12)", () => {
    expect(parse96WellId("a01")).toEqual({
      wellId: "A1",
      row: "A",
      rowIndex: 0,
      col: 1,
      colIndex: 0,
    });
    expect(parse96WellId("h12")).toEqual({
      wellId: "H12",
      row: "H",
      rowIndex: 7,
      col: 12,
      colIndex: 11,
    });
    expect(format96WellId(3, 11)).toBe("D12");

    const header = ["<>", ...Array.from({ length: 12 }, (_, i) => String(i + 1))].join("\t");
    const rows = ["A", "B", "C", "D", "E", "F", "G", "H"].map((letter, rIdx) => {
      const vals = Array.from({ length: 12 }, (_, cIdx) =>
        (0.05 + 0.1 * rIdx + 0.01 * cIdx).toFixed(3),
      );
      return [letter, ...vals].join("\t");
    });
    const tsvText = [header, ...rows].join("\n");

    const gridMap = parse96WellGrid(tsvText);
    expect(Object.keys(gridMap)).toHaveLength(96);
    expect(gridMap.A1).toBeCloseTo(0.05, 10);
    expect(gridMap.H12).toBeCloseTo(0.05 + 0.7 + 0.11, 10);

    const extracted = extractWellReadingsFromGrid(gridMap, ["a01", "A02", "H12"]);
    expect(extracted).toEqual([
      { wellId: "A1", signal: 0.05 },
      { wellId: "A2", signal: 0.06 },
      { wellId: "H12", signal: 0.86 },
    ]);
  });

  it("enforces strict validation on invalid coordinates, duplicate well collisions, insufficient standards, and missing radical controls", () => {
    expect(() => parse96WellId("I1")).toThrow(RangeError);
    expect(() => parse96WellId("A0")).toThrow(RangeError);
    expect(() => parse96WellId("A13")).toThrow(RangeError);

    // Duplicate 96-well assignment collision across blank and sample
    expect(() =>
      quantifyMicroplateAssay({
        assayType: "BCA",
        blankWells: [{ wellId: "A1", signal: 0.08 }],
        standards: [
          { concentration: 100, wells: [{ wellId: "B1", signal: 0.25 }] },
          { concentration: 500, wells: [{ wellId: "B2", signal: 0.95 }] },
        ],
        samples: [
          { sampleId: "CollisionSample", wells: [{ wellId: "a01", signal: 0.45 }] },
        ],
      }),
    ).toThrow(RangeError);

    // Quadratic requires >= 3 standard concentrations
    expect(() =>
      quantifyMicroplateAssay({
        assayType: "Bradford",
        standards: [
          { concentration: 100, wells: [{ wellId: "A1", signal: 0.25 }] },
          { concentration: 500, wells: [{ wellId: "A2", signal: 0.95 }] },
        ],
        samples: [{ sampleId: "S1", wells: [{ wellId: "B1", signal: 0.5 }] }],
        options: { curveModel: "quadratic" },
      }),
    ).toThrow(RangeError);

    // 4PL requires >= 4 standard concentrations
    expect(() =>
      quantifyMicroplateAssay({
        assayType: "BCA",
        standards: [
          { concentration: 10, wells: [{ wellId: "A1", signal: 0.15 }] },
          { concentration: 100, wells: [{ wellId: "A2", signal: 0.55 }] },
          { concentration: 1000, wells: [{ wellId: "A3", signal: 1.45 }] },
        ],
        samples: [{ sampleId: "S1", wells: [{ wellId: "B1", signal: 0.5 }] }],
        options: { curveModel: "4pl" },
      }),
    ).toThrow(RangeError);

    // ABTS without radicalControlWells or 0-concentration standard must reject
    expect(() =>
      quantifyMicroplateAssay({
        assayType: "ABTS",
        blankWells: [{ wellId: "A1", signal: 0.04 }],
        standards: [
          { concentration: 50, wells: [{ wellId: "A2", signal: 0.65 }] },
          { concentration: 200, wells: [{ wellId: "A3", signal: 0.25 }] },
        ],
        samples: [{ sampleId: "Extract1", wells: [{ wellId: "B1", signal: 0.45 }] }],
      }),
    ).toThrow(RangeError);

    // Invalid dilution factor <= 0
    expect(() =>
      quantifyMicroplateAssay({
        assayType: "DNS",
        standards: [
          { concentration: 0.2, wells: [{ wellId: "A1", signal: 0.2 }] },
          { concentration: 1.0, wells: [{ wellId: "A2", signal: 1.0 }] },
        ],
        samples: [
          { sampleId: "BadDilution", dilutionFactor: 0, wells: [{ wellId: "B1", signal: 0.5 }] },
        ],
      }),
    ).toThrow(RangeError);
  });
});
