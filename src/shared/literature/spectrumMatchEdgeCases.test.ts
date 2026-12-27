import { describe, expect, it } from "vitest";
import {
  extractSpectralFingerprintsFromTexts,
  matchFingerprintAgainstMeasuredPeaks,
  type CompoundSpectralFingerprint,
  type MeasuredPeakComparisonInput,
  type PeakMatchToleranceOptions,
} from "./siSpectrumFingerprints.js";

function makeBaseFingerprint(
  overrides: Partial<CompoundSpectralFingerprint>,
): CompoundSpectralFingerprint {
  return {
    id: "fp-edge-test",
    compoundName: "2,5-Diformylfuran (DFF)",
    sourceRef: "[#1 SI p.S4]",
    paperTitle: "Selective Aerobic Oxidation of HMF",
    ...overrides,
  };
}

describe("matchFingerprintAgainstMeasuredPeaks — Boundary Tolerances & Edge Cases", () => {
  it("enforces exact ±0.08 ppm boundary tolerance for 1H NMR shifts (inclusive bounds, signed deltas, and TMS 0.00 ppm)", () => {
    const fp = makeBaseFingerprint({
      h1Nmr: {
        frequencyMhz: 500,
        solvent: "CDCl3",
        rawText:
          "1H NMR (500 MHz, CDCl3) δ 7.42 (d, J = 3.6 Hz, 2H), 1.93 (m, 2H), 0.75 (t, J = 7.4 Hz, 3H), 0.00 (s, TMS).",
        shifts: [
          { deltaPpm: 7.42, multiplicity: "d", couplingHz: [3.6], integrationH: 2 },
          { deltaPpm: 1.93, multiplicity: "m", integrationH: 2 },
          { deltaPpm: 0.75, multiplicity: "t", couplingHz: [7.4], integrationH: 3 },
          { deltaPpm: 0.0, multiplicity: "s", assignment: "TMS" },
        ],
      },
    });

    // Inclusive boundary hits (<= 0.08 ppm on both positive and negative sides)
    const atBoundary = matchFingerprintAgainstMeasuredPeaks(fp, [
      { position: 7.4999, unit: "ppm", label: "Ar-H" }, // +0.0799 ppm
      { position: 1.85, unit: "ppm", label: "CH2" }, // -0.08 ppm exact
      { position: 0.83, unit: "ppm", label: "CH3" }, // +0.08 ppm exact
      { position: -0.08, unit: "ppm", label: "TMS" }, // -0.08 ppm exact
    ]);

    expect(atBoundary.unit).toBe("ppm");
    expect(atBoundary.totalLiteraturePeaks).toBe(4);
    expect(atBoundary.matchedCount).toBe(4);
    expect(atBoundary.matchRate).toBe(1);
    expect(atBoundary.verdict).toBe("high_match");
    expect(atBoundary.entries.map((e) => e.matched)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(atBoundary.entries.map((e) => e.delta)).toEqual([
      0.0799,
      -0.08,
      0.08,
      -0.08,
    ]);
    expect(atBoundary.entries[0]?.note).toContain("d, J = 3.6 Hz, 2H");
    expect(atBoundary.entries[0]?.note).toContain("实测: Ar-H");

    // Just outside ±0.08 ppm by 0.0001 ppm -> all rejected
    const outsideBoundary = matchFingerprintAgainstMeasuredPeaks(fp, [
      { position: 7.5001, unit: "ppm" }, // +0.0801 ppm
      { position: 1.8499, unit: "ppm" }, // -0.0801 ppm
      { position: 0.8301, unit: "ppm" }, // +0.0801 ppm
      { position: 0.0801, unit: "ppm" }, // +0.0801 ppm
    ]);

    expect(outsideBoundary.matchedCount).toBe(0);
    expect(outsideBoundary.matchRate).toBe(0);
    expect(outsideBoundary.verdict).toBe("no_match");
    expect(outsideBoundary.meanAbsDelta).toBe(0.0801);
    expect(outsideBoundary.entries.every((e) => !e.matched)).toBe(true);
  });

  it("enforces exact ±0.6 ppm boundary tolerance for 13C NMR shifts and switches between 1H/13C at the >20 ppm carbon heuristic", () => {
    const fp = makeBaseFingerprint({
      h1Nmr: {
        frequencyMhz: 400,
        solvent: "CDCl3",
        rawText: "1H NMR (400 MHz, CDCl3) δ 19.95 (s, 1H, enol-OH).",
        shifts: [{ deltaPpm: 19.95, multiplicity: "s", integrationH: 1 }],
      },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        rawText: "13C NMR (101 MHz, CDCl3) δ 170.0, 128.5, 68.5, 31.7.",
        shiftsPpm: [170.0, 128.5, 68.5, 31.7],
      },
    });

    // Exact ±0.6 ppm boundaries on both +0.6 and -0.6 sides
    const c13BoundaryHit = matchFingerprintAgainstMeasuredPeaks(fp, [
      { position: 170.6, unit: "ppm" }, // +0.6 ppm exact
      { position: 129.1, unit: "ppm" }, // +0.6 ppm exact
      { position: 67.9, unit: "ppm" }, // -0.6 ppm exact
      { position: 31.1, unit: "ppm" }, // -0.6 ppm exact
    ]);

    expect(c13BoundaryHit.totalLiteraturePeaks).toBe(4);
    expect(c13BoundaryHit.matchedCount).toBe(4);
    expect(c13BoundaryHit.verdict).toBe("high_match");
    expect(c13BoundaryHit.meanAbsDelta).toBe(0.6);
    expect(c13BoundaryHit.entries.map((e) => e.delta)).toEqual([
      0.6,
      0.6,
      -0.6,
      -0.6,
    ]);

    // Just outside ±0.6 ppm by 0.001 ppm -> 0 matches
    const c13BoundaryMiss = matchFingerprintAgainstMeasuredPeaks(fp, [
      { position: 170.601, unit: "ppm" },
      { position: 129.101, unit: "ppm" },
      { position: 67.899, unit: "ppm" },
      { position: 31.099, unit: "ppm" },
    ]);

    expect(c13BoundaryMiss.matchedCount).toBe(0);
    expect(c13BoundaryMiss.verdict).toBe("no_match");
    expect(c13BoundaryMiss.meanAbsDelta).toBe(0.601);

    // Exact heuristic switch: position === 20.0 (not > 20) selects 1H NMR; position === 20.01 (> 20) selects 13C NMR
    const atTwentySelectsH1 = matchFingerprintAgainstMeasuredPeaks(fp, [
      { position: 20.0, unit: "ppm" },
    ]);
    expect(atTwentySelectsH1.totalLiteraturePeaks).toBe(1);
    expect(atTwentySelectsH1.entries[0]?.literatureValue).toBe(19.95);
    expect(atTwentySelectsH1.matchedCount).toBe(1);

    const aboveTwentySelectsC13 = matchFingerprintAgainstMeasuredPeaks(fp, [
      { position: 20.01, unit: "ppm" },
    ]);
    expect(aboveTwentySelectsC13.totalLiteraturePeaks).toBe(4);
    expect(aboveTwentySelectsC13.entries[0]?.note).toContain("13C NMR");
  });

  it("falls back to 13C NMR (±0.6 ppm) for aliphatic-only (<=20 ppm) carbon fingerprints when 1H NMR is absent", () => {
    const aliphaticC13Only = makeBaseFingerprint({
      compoundName: "n-Butane Reference",
      c13Nmr: {
        frequencyMhz: 126,
        solvent: "CDCl3",
        rawText: "13C NMR (126 MHz, CDCl3) δ 19.5, 13.8.",
        shiftsPpm: [19.5, 13.8],
      },
    });

    // Deltas (+0.45 and -0.50 ppm) exceed 1H ±0.08 ppm but fit 13C ±0.6 ppm
    const report = matchFingerprintAgainstMeasuredPeaks(aliphaticC13Only, [
      { position: 19.95, unit: "ppm" },
      { position: 13.3, unit: "ppm" },
    ]);

    expect(report.unit).toBe("ppm");
    expect(report.totalLiteraturePeaks).toBe(2);
    expect(report.matchedCount).toBe(2);
    expect(report.verdict).toBe("high_match");
    expect(report.meanAbsDelta).toBe(0.475);
  });

  it("enforces exact 10 ppm relative mass-error boundary for HRMS m/z and scales tolerance proportionally with ion mass", () => {
    const hrms250 = makeBaseFingerprint({
      hrms: {
        ionMode: "ESI-TOF [M + H]+",
        formula: "C14H18O4",
        calcMz: 250.0,
        rawText: "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C14H18O4 250.0000.",
      },
    });

    // Exact +10.00 ppm (+0.0025 Da at m/z 250.0)
    const upperExact = matchFingerprintAgainstMeasuredPeaks(hrms250, [
      { position: 250.0025, unit: "m/z", label: "[M+H]+" },
    ]);
    expect(upperExact.matchedCount).toBe(1);
    expect(upperExact.verdict).toBe("high_match");
    expect(upperExact.entries[0]).toMatchObject({
      literatureValue: 250,
      measuredValue: 250.0025,
      delta: 0.0025,
      matched: true,
    });
    expect(upperExact.entries[0]?.note).toContain("质量误差 10 ppm");

    // Exact -10.00 ppm (-0.0025 Da at m/z 250.0)
    const lowerExact = matchFingerprintAgainstMeasuredPeaks(hrms250, [
      { position: 249.9975, unit: "m/z" },
    ]);
    expect(lowerExact.matchedCount).toBe(1);
    expect(lowerExact.entries[0]?.delta).toBe(-0.0025);
    expect(lowerExact.entries[0]?.matched).toBe(true);

    // Just outside 10 ppm (10.4 ppm -> ±0.0026 Da at m/z 250.0)
    const upperMiss = matchFingerprintAgainstMeasuredPeaks(hrms250, [
      { position: 250.0026, unit: "m/z" },
    ]);
    expect(upperMiss.matchedCount).toBe(0);
    expect(upperMiss.verdict).toBe("no_match");
    expect(upperMiss.entries[0]?.matched).toBe(false);
    expect(upperMiss.entries[0]?.note).toContain("质量误差 10.4 ppm");

    const lowerMiss = matchFingerprintAgainstMeasuredPeaks(hrms250, [
      { position: 249.9974, unit: "m/z" },
    ]);
    expect(lowerMiss.matchedCount).toBe(0);
    expect(lowerMiss.verdict).toBe("no_match");

    // Relative-mass scaling invariant: fixed +0.0050 Da shift is 10 ppm at m/z 500 (match) vs 40 ppm at m/z 125 (miss)
    const heavyIon = makeBaseFingerprint({
      hrms: { calcMz: 500.0, rawText: "HRMS calcd 500.0000" },
    });
    const lightIon = makeBaseFingerprint({
      hrms: { calcMz: 125.0, rawText: "HRMS calcd 125.0000" },
    });
    expect(
      matchFingerprintAgainstMeasuredPeaks(heavyIon, [
        { position: 500.005, unit: "m/z" },
      ]).verdict,
    ).toBe("high_match");
    expect(
      matchFingerprintAgainstMeasuredPeaks(lightIon, [
        { position: 125.005, unit: "m/z" },
      ]).verdict,
    ).toBe("no_match");
  });

  it("prioritizes theoretical calcMz over foundMz in HRMS matching and rejects non-positive m/z without Infinity notes", () => {
    const withBothMz = makeBaseFingerprint({
      hrms: {
        ionMode: "ESI [M + Na]+",
        formula: "C15H16O5Na",
        calcMz: 300.0,
        foundMz: 300.015, // 50 ppm drifted literature reading
        rawText: "HRMS calcd 300.0000, found 300.0150",
      },
    });

    // Anchors on theoretical calcMz (300.0000), not drifted foundMz (300.0150)
    const matchToCalc = matchFingerprintAgainstMeasuredPeaks(withBothMz, [
      { position: 300.0015, unit: "m/z" }, // 5 ppm vs calcMz, 45 ppm vs foundMz
    ]);
    expect(matchToCalc.entries[0]?.literatureValue).toBe(300.0);
    expect(matchToCalc.matchedCount).toBe(1);

    const missAtDriftedFound = matchFingerprintAgainstMeasuredPeaks(
      withBothMz,
      [{ position: 300.015, unit: "m/z" }],
    );
    expect(missAtDriftedFound.matchedCount).toBe(0);

    // Falls back to foundMz when calcMz is absent (e.g., LRMS)
    const lrmsOnly = makeBaseFingerprint({
      hrms: {
        ionMode: "ESI [M + H]+",
        foundMz: 200.0,
        rawText: "MS (ESI) m/z: 200.0 [M + H]+",
      },
    });
    const lrmsMatch = matchFingerprintAgainstMeasuredPeaks(lrmsOnly, [
      { position: 200.001, unit: "m/z" }, // 5 ppm
    ]);
    expect(lrmsMatch.entries[0]?.literatureValue).toBe(200.0);
    expect(lrmsMatch.matchedCount).toBe(1);

    // Adversarial non-positive calcMz (0 or negative) must never divide by zero into a false match or emit "Infinity ppm"
    for (const invalidMz of [0, -125.0233]) {
      const malformedHrms = makeBaseFingerprint({
        hrms: { calcMz: invalidMz, rawText: "malformed m/z" },
      });
      const res = matchFingerprintAgainstMeasuredPeaks(malformedHrms, [
        { position: invalidMz, unit: "m/z" },
      ]);
      expect(res.matchedCount).toBe(0);
      expect(res.verdict).toBe("no_match");
      expect(res.entries[0]?.matched).toBe(false);
      expect(res.entries[0]?.note ?? "").not.toContain("Infinity");
      expect(res.entries[0]?.note ?? "").not.toContain("NaN");
    }
  });

  it("enforces exact ±12 cm-1 boundary tolerance for FT-IR wavenumbers", () => {
    const [fp] = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#2 SI p.S6]",
        paperTitle: "DFF FT-IR Characterization",
        text: "2,5-Diformylfuran (DFF)\nFT-IR (ATR): νmax = 1682, 1574, 1260 cm-1.",
      },
    ]);
    expect(fp).toBeDefined();

    // Inclusive ±12 cm-1 boundaries (+12, -12, +12)
    const exactHit = matchFingerprintAgainstMeasuredPeaks(fp!, [
      { position: 1694, unit: "cm-1", label: "C=O stretch" },
      { position: 1562, unit: "cm-1", label: "C=C ring" },
      { position: 1272, unit: "cm-1", label: "C-O-C" },
    ]);
    expect(exactHit.unit).toBe("cm-1");
    expect(exactHit.matchedCount).toBe(3);
    expect(exactHit.matchRate).toBe(1);
    expect(exactHit.verdict).toBe("high_match");
    expect(exactHit.meanAbsDelta).toBe(12);
    expect(exactHit.entries.map((e) => e.delta)).toEqual([12, -12, 12]);

    // Just outside ±12 cm-1 by 0.01 cm-1
    const exactMiss = matchFingerprintAgainstMeasuredPeaks(fp!, [
      { position: 1694.01, unit: "cm-1" },
      { position: 1561.99, unit: "cm-1" },
      { position: 1247.99, unit: "cm-1" },
    ]);
    expect(exactMiss.matchedCount).toBe(0);
    expect(exactMiss.verdict).toBe("no_match");
    expect(exactMiss.meanAbsDelta).toBe(12.01);
  });

  it("enforces HPLC retention-time boundaries across ±0.15 min tolerance window and ±0.25 min default window", () => {
    const [fp] = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#3 SI p.S9]",
        paperTitle: "HPLC Retention Calibration",
        text: "5-Hydroxymethylfurfural (HMF)\nHPLC (C18 column, MeCN/H2O, UV 284 nm): tR = 7.88 min.",
      },
    ]);
    expect(fp).toBeDefined();

    const strict15Min: PeakMatchToleranceOptions = { toleranceMin: 0.15 };

    // Exact +0.15 min (8.03 min) and -0.15 min (7.73 min) under ±0.15 min tolerance
    const plus15 = matchFingerprintAgainstMeasuredPeaks(
      fp!,
      [{ position: 8.03, unit: "min", label: "HMF +0.15" }],
      strict15Min,
    );
    expect(plus15.matchedCount).toBe(1);
    expect(plus15.verdict).toBe("high_match");
    expect(plus15.entries[0]).toMatchObject({
      literatureValue: 7.88,
      measuredValue: 8.03,
      delta: 0.15,
      matched: true,
    });

    const minus15 = matchFingerprintAgainstMeasuredPeaks(
      fp!,
      [{ position: 7.73, unit: "min", label: "HMF -0.15" }],
      strict15Min,
    );
    expect(minus15.matchedCount).toBe(1);
    expect(minus15.entries[0]?.delta).toBe(-0.15);
    expect(minus15.entries[0]?.matched).toBe(true);

    // Just outside ±0.15 min (±0.151 min -> 8.031 and 7.729 min) fails under toleranceMin: 0.15
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        fp!,
        [{ position: 8.031, unit: "min" }],
        strict15Min,
      ).verdict,
    ).toBe("no_match");
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        fp!,
        [{ position: 7.729, unit: "min" }],
        strict15Min,
      ).verdict,
    ).toBe("no_match");

    // Default toleranceMin (0.25 min) accepts +0.151 min and enforces exact ±0.25 min bounds
    expect(
      matchFingerprintAgainstMeasuredPeaks(fp!, [
        { position: 8.031, unit: "min" },
      ]).verdict,
    ).toBe("high_match");

    const fp8 = makeBaseFingerprint({
      hplcRetention: {
        retentionTimeMin: 8.0,
        rawText: "HPLC: tR = 8.00 min.",
      },
    });
    expect(
      matchFingerprintAgainstMeasuredPeaks(fp8, [
        { position: 8.25, unit: "min" },
      ]).matchedCount,
    ).toBe(1);
    expect(
      matchFingerprintAgainstMeasuredPeaks(fp8, [
        { position: 7.75, unit: "min" },
      ]).matchedCount,
    ).toBe(1);
    expect(
      matchFingerprintAgainstMeasuredPeaks(fp8, [
        { position: 8.251, unit: "min" },
      ]).matchedCount,
    ).toBe(0);
  });

  it("applies custom PeakMatchToleranceOptions overrides independently per modality including zero-tolerance exact matching", () => {
    const multiFp = makeBaseFingerprint({
      h1Nmr: {
        rawText: "1H NMR δ 9.84 (s, 2H).",
        shifts: [{ deltaPpm: 9.84, multiplicity: "s", integrationH: 2 }],
      },
      c13Nmr: {
        rawText: "13C NMR δ 179.2.",
        shiftsPpm: [179.2],
      },
      hrms: {
        calcMz: 125.0,
        rawText: "HRMS calcd 125.0000",
      },
      irCm1: [1682],
    });

    // Zero-tolerance override requires bit-identical measured peak position
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        multiFp,
        [{ position: 9.84, unit: "ppm" }],
        { tolerancePpm: 0 },
      ).matchedCount,
    ).toBe(1);
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        multiFp,
        [{ position: 9.8401, unit: "ppm" }],
        { tolerancePpm: 0 },
      ).matchedCount,
    ).toBe(0);

    // Relaxed 1H tolerancePpm (0.30 ppm for solvent shift) & tightened 13C tolerancePpm (0.20 ppm)
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        multiFp,
        [{ position: 10.1, unit: "ppm" }], // +0.26 ppm (< 20 ppm -> 1H)
        { tolerancePpm: 0.3 },
      ).verdict,
    ).toBe("high_match");
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        multiFp,
        [{ position: 179.55, unit: "ppm" }], // +0.35 ppm (> 20 ppm -> 13C, default 0.6 would match)
        { tolerancePpm: 0.2 },
      ).verdict,
    ).toBe("no_match");

    // Orbitrap ultra-strict 2 ppm vs relaxed 25 ppm HRMS override (at m/z 125.0, +0.001 Da = 8 ppm)
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        multiFp,
        [{ position: 125.001, unit: "m/z" }],
        { toleranceMzPpm: 2 },
      ).verdict,
    ).toBe("no_match");
    expect(
      matchFingerprintAgainstMeasuredPeaks(
        multiFp,
        [{ position: 125.0025, unit: "m/z" }], // 20 ppm
        { toleranceMzPpm: 25 },
      ).verdict,
    ).toBe("high_match");

    // Cross-modality isolation: ultra-tight IR/HPLC/HRMS tolerances must not alter default 1H NMR ±0.08 ppm
    const isolatedH1 = matchFingerprintAgainstMeasuredPeaks(
      multiFp,
      [{ position: 9.89, unit: "ppm" }], // +0.05 ppm <= 0.08
      { toleranceMin: 0.0001, toleranceCm1: 0.01, toleranceMzPpm: 0.01 },
    );
    expect(isolatedH1.matchedCount).toBe(1);
    expect(isolatedH1.verdict).toBe("high_match");
  });

  it("breaks equidistant nearest-neighbor ties deterministically by first-seen candidate order and supports many-to-one peak mapping", () => {
    const irSingle = makeBaseFingerprint({
      irCm1: [1700],
    });

    // Equidistant ±10 cm-1 within ±12 cm-1 tolerance: first candidate wins (strict `diff < minAbsDiff`)
    const lowerFirst = matchFingerprintAgainstMeasuredPeaks(irSingle, [
      { position: 1690, unit: "cm-1", label: "Lower-Shoulder" },
      { position: 1710, unit: "cm-1", label: "Upper-Shoulder" },
    ]);
    expect(lowerFirst.entries[0]).toMatchObject({
      literatureValue: 1700,
      measuredValue: 1690,
      delta: -10,
      matched: true,
    });
    expect(lowerFirst.entries[0]?.note).toContain("实测: Lower-Shoulder");

    // Reversing candidate order deterministically flips the tie-break winner
    const upperFirst = matchFingerprintAgainstMeasuredPeaks(irSingle, [
      { position: 1710, unit: "cm-1", label: "Upper-Shoulder" },
      { position: 1690, unit: "cm-1", label: "Lower-Shoulder" },
    ]);
    expect(upperFirst.entries[0]).toMatchObject({
      literatureValue: 1700,
      measuredValue: 1710,
      delta: 10,
      matched: true,
    });
    expect(upperFirst.entries[0]?.note).toContain("实测: Upper-Shoulder");

    // Breaking tie by 0.001 cm-1 selects the strictly nearer second candidate
    const brokenTie = matchFingerprintAgainstMeasuredPeaks(irSingle, [
      { position: 1690, unit: "cm-1", label: "Lower-Shoulder" },
      { position: 1709.999, unit: "cm-1", label: "Closer-Upper" },
    ]);
    expect(brokenTie.entries[0]?.measuredValue).toBe(1709.999);
    expect(brokenTie.entries[0]?.delta).toBe(9.999);
    expect(brokenTie.entries[0]?.note).toContain("实测: Closer-Upper");

    // Many-to-one mapping: two closely spaced literature 1H peaks map to one coalesced measured peak
    const overlappingDoublet = makeBaseFingerprint({
      h1Nmr: {
        rawText: "1H NMR δ 7.40 (d, 1H), 7.46 (d, 1H).",
        shifts: [
          { deltaPpm: 7.4, multiplicity: "d", integrationH: 1 },
          { deltaPpm: 7.46, multiplicity: "d", integrationH: 1 },
        ],
      },
    });
    const coalesced = matchFingerprintAgainstMeasuredPeaks(overlappingDoublet, [
      { position: 7.43, unit: "ppm", label: "Broad Singlet" },
    ]);
    expect(coalesced.matchedCount).toBe(2);
    expect(coalesced.entries.map((e) => e.delta)).toEqual([0.03, -0.03]);
    expect(coalesced.meanAbsDelta).toBe(0.03);
  });

  it("classifies high_match (>=0.75), partial_match ([0.35, 0.75)), and no_match (<0.35) at exact rational threshold boundaries", () => {
    // 20 well-separated 13C peaks (25, 30, 35, ..., 120 ppm) so single-peak hits never cross-contaminate
    const twentyPeaks = Array.from({ length: 20 }, (_, idx) => 25 + idx * 5);
    const fp20 = makeBaseFingerprint({
      c13Nmr: {
        rawText: `13C NMR δ ${twentyPeaks.join(", ")}.`,
        shiftsPpm: twentyPeaks,
      },
    });

    const buildMeasuredHits = (hitCount: number): MeasuredPeakComparisonInput[] =>
      hitCount === 0
        ? [{ position: 250.0, unit: "ppm" }]
        : twentyPeaks.slice(0, hitCount).map((v) => ({
            position: v + 0.1,
            unit: "ppm" as const,
          }));

    // 0/20 -> matchRate 0 -> no_match
    const zeroMatch = matchFingerprintAgainstMeasuredPeaks(
      fp20,
      buildMeasuredHits(0),
    );
    expect(zeroMatch.matchRate).toBe(0);
    expect(zeroMatch.verdict).toBe("no_match");
    expect(zeroMatch.summaryText).toContain("未检出显著匹配（0/20 峰命中");

    // 6/20 -> matchRate 0.30 (< 0.35) -> no_match
    const belowPartial = matchFingerprintAgainstMeasuredPeaks(
      fp20,
      buildMeasuredHits(6),
    );
    expect(belowPartial.matchedCount).toBe(6);
    expect(belowPartial.matchRate).toBe(0.3);
    expect(belowPartial.verdict).toBe("no_match");

    // 7/20 -> matchRate 0.35 (exact lower bound of partial_match) -> partial_match
    const exactPartial = matchFingerprintAgainstMeasuredPeaks(
      fp20,
      buildMeasuredHits(7),
    );
    expect(exactPartial.matchedCount).toBe(7);
    expect(exactPartial.matchRate).toBe(0.35);
    expect(exactPartial.verdict).toBe("partial_match");
    expect(exactPartial.summaryText).toContain("部分特征峰匹配（7/20 峰命中，匹配率 35%");

    // 14/20 -> matchRate 0.70 (just below 0.75) -> partial_match
    const upperPartial = matchFingerprintAgainstMeasuredPeaks(
      fp20,
      buildMeasuredHits(14),
    );
    expect(upperPartial.matchedCount).toBe(14);
    expect(upperPartial.matchRate).toBe(0.7);
    expect(upperPartial.verdict).toBe("partial_match");

    // 14/19 -> matchRate 0.7368 (< 0.75) & 10/29 -> matchRate 0.3448 (< 0.35) rational edge checks
    const nineteenPeaks = Array.from({ length: 19 }, (_, idx) => 25 + idx * 5);
    const fp19 = makeBaseFingerprint({
      c13Nmr: { rawText: "13C NMR", shiftsPpm: nineteenPeaks },
    });
    const rate7368 = matchFingerprintAgainstMeasuredPeaks(
      fp19,
      nineteenPeaks.slice(0, 14).map((v) => ({ position: v, unit: "ppm" as const })),
    );
    expect(rate7368.matchRate).toBe(0.7368);
    expect(rate7368.verdict).toBe("partial_match");

    const twentyNinePeaks = Array.from({ length: 29 }, (_, idx) => 25 + idx * 5);
    const fp29 = makeBaseFingerprint({
      c13Nmr: { rawText: "13C NMR", shiftsPpm: twentyNinePeaks },
    });
    const rate3448 = matchFingerprintAgainstMeasuredPeaks(
      fp29,
      twentyNinePeaks.slice(0, 10).map((v) => ({ position: v, unit: "ppm" as const })),
    );
    expect(rate3448.matchRate).toBe(0.3448);
    expect(rate3448.verdict).toBe("no_match");

    // 15/20 -> matchRate 0.75 (exact lower bound of high_match) -> high_match
    const exactHigh = matchFingerprintAgainstMeasuredPeaks(
      fp20,
      buildMeasuredHits(15),
    );
    expect(exactHigh.matchedCount).toBe(15);
    expect(exactHigh.matchRate).toBe(0.75);
    expect(exactHigh.verdict).toBe("high_match");
    expect(exactHigh.summaryText).toContain("高置信匹配（15/20 峰命中，匹配率 75%");
  });

  it("filters out NaN/Infinity measured positions and prevents cross-unit false matches across incompatible spectral modalities", () => {
    const h1Only = makeBaseFingerprint({
      h1Nmr: {
        rawText: "1H NMR δ 7.42 (s, 2H), 9.84 (s, 2H).",
        shifts: [
          { deltaPpm: 7.42, multiplicity: "s", integrationH: 2 },
          { deltaPpm: 9.84, multiplicity: "s", integrationH: 2 },
        ],
      },
    });

    // Mixed non-finite measured peaks do not poison valid peak matching or meanAbsDelta
    const mixedFinite = matchFingerprintAgainstMeasuredPeaks(h1Only, [
      { position: Number.NaN, unit: "ppm", label: "Corrupt-NaN" },
      { position: Number.POSITIVE_INFINITY, unit: "ppm", label: "Corrupt-Inf" },
      { position: Number.NEGATIVE_INFINITY, unit: "ppm", label: "Corrupt-NegInf" },
      { position: 7.44, unit: "ppm", label: "Valid-Peak" },
      { position: 9.82, unit: "ppm", label: "Valid-Peak-2" },
    ]);
    expect(mixedFinite.matchedCount).toBe(2);
    expect(mixedFinite.verdict).toBe("high_match");
    expect(mixedFinite.meanAbsDelta).toBe(0.02);

    // All non-finite positions degrade cleanly to 0 candidates without NaN delta/meanAbsDelta
    const allNonFinite = matchFingerprintAgainstMeasuredPeaks(h1Only, [
      { position: Number.NaN, unit: "ppm" },
      { position: Number.POSITIVE_INFINITY, unit: "ppm" },
    ]);
    expect(allNonFinite.matchedCount).toBe(0);
    expect(allNonFinite.meanAbsDelta).toBeUndefined();
    expect(allNonFinite.verdict).toBe("no_match");
    expect(allNonFinite.entries[0]?.measuredValue).toBeUndefined();
    expect(allNonFinite.entries[0]?.delta).toBeUndefined();
    expect(allNonFinite.summaryText).toContain("待导入 ppm 实测峰");

    // Cross-unit isolation: identical numeric values in min, cm-1, or m/z must never match ppm shifts
    const wrongUnits = matchFingerprintAgainstMeasuredPeaks(h1Only, [
      { position: 7.42, unit: "min" },
      { position: 9.84, unit: "min" },
      { position: 7.42, unit: "cm-1" },
      { position: 9.84, unit: "m/z" },
    ]);
    expect(wrongUnits.unit).toBe("ppm");
    expect(wrongUnits.matchedCount).toBe(0);
    expect(wrongUnits.meanAbsDelta).toBeUndefined();
    expect(wrongUnits.verdict).toBe("no_match");
  });

  it("handles empty/malformed fingerprints gracefully without fabricating peaks, NaN metrics, or mutating frozen inputs", () => {
    const emptyFingerprint = Object.freeze(
      makeBaseFingerprint({
        id: "fp-empty-0",
        compoundName: "Uncatalogued Intermediate",
        sourceRef: "[#9 SI p.S30]",
        h1Nmr: Object.freeze({ rawText: "", shifts: Object.freeze([]) }),
        c13Nmr: Object.freeze({ rawText: "", shiftsPpm: Object.freeze([]) }),
        irCm1: Object.freeze([]),
      }),
    );
    const frozenMeasured = Object.freeze([
      Object.freeze({
        position: 8.42,
        unit: "min" as const,
        label: "Trace Peak",
      }),
    ]);
    const frozenOptions = Object.freeze({
      toleranceMin: 0.15,
      tolerancePpm: 0.08,
    });

    const emptyReport = matchFingerprintAgainstMeasuredPeaks(
      emptyFingerprint,
      frozenMeasured,
      frozenOptions,
    );

    expect(emptyReport).toEqual({
      fingerprintId: "fp-empty-0",
      compoundName: "Uncatalogued Intermediate",
      sourceRef: "[#9 SI p.S30]",
      unit: "min",
      totalLiteraturePeaks: 0,
      matchedCount: 0,
      matchRate: 0,
      verdict: "no_match",
      entries: [],
      summaryText:
        "Uncatalogued Intermediate ([#9 SI p.S30])：未检出可比对的文献谱峰。",
    });
    expect("meanAbsDelta" in emptyReport).toBe(false);
  });
});
