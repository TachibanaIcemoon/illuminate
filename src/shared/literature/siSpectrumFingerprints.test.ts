import { afterEach, describe, expect, it, vi } from "vitest";
import { ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT } from "./advancedLookupContracts.js";
import {
  consumeLiteratureSpectrumHandoff,
  extractChromatographyRetentionPeaks,
  extractSpectralFingerprintsFromTexts,
  matchFingerprintAgainstMeasuredPeaks,
  requestLiteratureSpectrumHandoff,
} from "./siSpectrumFingerprints.js";

describe("SI Spectral Fingerprint Extractor, Peak Matcher & Handoff (Direction 2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    consumeLiteratureSpectrumHandoff();
  });

  it("deterministically parses full 1H NMR, 13C NMR, HRMS, IR, and HPLC characterization blocks", () => {
    const fingerprints = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#1 SI p.S4]",
        paperId: "paper-dff-1",
        paperTitle: "Selective Aerobic Oxidation of HMF to DFF",
        pageNumber: 4,
        text: [
          "Supporting Information",
          "2,5-Diformylfuran (DFF)",
          "White solid (116 mg, 93% yield).",
          "1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H), 7.42 (d, J = 3.6 Hz, 2H).",
          "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
          "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236.",
          "IR (ATR / KBr): νmax = 1682, 1574, 1260 cm-1.",
          "HPLC (C18 column, MeCN/H2O, UV 284 nm): tR = 8.42 min (99.2% ee).",
        ].join("\n"),
      },
    ]);

    expect(fingerprints).toHaveLength(1);
    const dff = fingerprints[0]!;
    expect(dff.compoundName).toBe("2,5-Diformylfuran (DFF)");
    expect(dff.smiles).toBe("O=CC1=CC=C(C=O)O1");
    expect(dff.sourceRef).toBe("[#1 SI p.S4]");
    expect(dff.paperId).toBe("paper-dff-1");
    expect(dff.pageNumber).toBe(4);

    // 1H NMR
    expect(dff.h1Nmr?.frequencyMhz).toBe(400);
    expect(dff.h1Nmr?.solvent).toBe("CDCl3");
    expect(dff.h1Nmr?.shifts).toEqual([
      { deltaPpm: 9.84, multiplicity: "s", integrationH: 2 },
      {
        deltaPpm: 7.42,
        multiplicity: "d",
        couplingHz: [3.6],
        integrationH: 2,
      },
    ]);

    // 13C NMR
    expect(dff.c13Nmr?.frequencyMhz).toBe(101);
    expect(dff.c13Nmr?.solvent).toBe("CDCl3");
    expect(dff.c13Nmr?.shiftsPpm).toEqual([179.2, 154.1, 119.3]);

    // HRMS with exact ppm error |(125.0236 - 125.0233) / 125.0233 * 1e6| = 2.4
    expect(dff.hrms).toMatchObject({
      ionMode: "ESI-TOF [M + H]+",
      formula: "C6H5O3",
      calcMz: 125.0233,
      foundMz: 125.0236,
      ppmError: 2.4,
    });

    // IR
    expect(dff.irCm1).toEqual([1682, 1574, 1260]);

    // HPLC
    expect(dff.hplcRetention).toMatchObject({
      retentionTimeMin: 8.42,
      wavelengthNm: 284,
      column: "C18 column",
      mobilePhase: "MeCN/H2O",
      eePercent: 99.2,
    });
  });

  it("segments multi-compound SI pages, handles unicode superscripts/wrapped lines/RSC order, and falls back when untitled", () => {
    const multiText = `
      5-Hydroxymethylfurfural (HMF): Pale yellow oil.
      1H-NMR (500 MHz, DMSO-d6): δ = 9.61 (s, 1H), 7.52 (dd, J = 8.2, 1.6 Hz, 1H),
      6.60 (d, J = 3.5 Hz, 1H), 5.58 (br. s, 1H, OH), 4.50 (s, 2H, CH2).
      ¹³C{1H} NMR (126 MHz, DMSO-d6) δ 178.4 (C=O), 162.6, 152.2 (q, J = 32.0 Hz), 124.9 (2C), 110.1, 56.3.

      Product 3a
      ¹H NMR (CDCl3, 400 MHz) δ 7.80 (2H, d, J = 8.4 Hz), 7.38–7.32 (3H, m), 3.86 (3H, s).
      FT-IR (KBr): νmax = 1715, 1602, 1245 cm⁻¹.
      retention time tR = 6.15 min.
    `;

    const extracted = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#2 SI p.S8]",
        paperTitle: "Photocatalytic Biomass Valorization",
        pageNumber: 8,
        text: multiText,
      },
      {
        sourceRef: "[#3 p.6]",
        paperTitle: "Untitled Experimental Snippet",
        text: "1H NMR (400 MHz, CD3OD) δ 8.10 (s, 1H), 7.22 (t, J = 7.5 Hz, 2H).",
      },
    ]);

    expect(extracted).toHaveLength(3);

    const hmf = extracted[0]!;
    expect(hmf.compoundName).toBe("5-Hydroxymethylfurfural (HMF)");
    expect(hmf.smiles).toBe("OCC1=CC=C(C=O)O1");
    expect(hmf.h1Nmr?.frequencyMhz).toBe(500);
    expect(hmf.h1Nmr?.solvent).toBe("DMSO-d6");
    expect(hmf.h1Nmr?.shifts).toHaveLength(5);
    expect(hmf.h1Nmr?.shifts[1]).toEqual({
      deltaPpm: 7.52,
      multiplicity: "dd",
      couplingHz: [8.2, 1.6],
      integrationH: 1,
    });
    expect(hmf.h1Nmr?.shifts[3]).toEqual({
      deltaPpm: 5.58,
      multiplicity: "br s",
      integrationH: 1,
      assignment: "OH",
    });
    // Ensure (q, J = 32.0 Hz) and (2C) annotations did not leak 32.0 or 2 into 13C shiftsPpm
    expect(hmf.c13Nmr?.shiftsPpm).toEqual([
      178.4, 162.6, 152.2, 124.9, 110.1, 56.3,
    ]);

    const prod3a = extracted[1]!;
    expect(prod3a.compoundName).toBe("Product 3a");
    expect(prod3a.smiles).toBeUndefined();
    expect(prod3a.h1Nmr?.frequencyMhz).toBe(400);
    expect(prod3a.h1Nmr?.solvent).toBe("CDCl3");
    expect(prod3a.h1Nmr?.shifts).toEqual([
      {
        deltaPpm: 7.8,
        multiplicity: "d",
        couplingHz: [8.4],
        integrationH: 2,
      },
      {
        deltaPpm: 7.35,
        multiplicity: "m",
        integrationH: 3,
      },
      {
        deltaPpm: 3.86,
        multiplicity: "s",
        integrationH: 3,
      },
    ]);
    expect(prod3a.irCm1).toEqual([1715, 1602, 1245]);
    expect(prod3a.hplcRetention?.retentionTimeMin).toBe(6.15);

    const untitled = extracted[2]!;
    expect(untitled.compoundName).toBe("Untitled Experimental Snippet · 表征指纹");
    expect(untitled.h1Nmr?.solvent).toBe("CD3OD");
  });

  it("never fabricates spectral numbers from non-characterization prose", () => {
    const empty = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#4]",
        paperTitle: "Policy Review on Green Catalysis",
        text: "This review discusses industrial biorefinery economics over 25 years and 500 MHz wireless sensors.",
      },
    ]);
    expect(empty).toEqual([]);
  });

  it("matches fingerprints against measured peaks across HPLC (min), 1H/13C NMR (ppm), HRMS (m/z), and IR (cm-1)", () => {
    const [dff] = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#1 SI]",
        paperTitle: "DFF Characterization",
        text: [
          "2,5-Diformylfuran (DFF)",
          "1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H), 7.42 (d, J = 3.6 Hz, 2H), 6.55 (s, 1H), 4.12 (s, 2H).",
          "13C NMR (101 MHz, CDCl3) δ 179.2, 154.1, 119.3.",
          "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236.",
          "IR (ATR): νmax = 1682, 1574, 1260 cm-1.",
          "HPLC (C18 column, MeCN/H2O, UV 284 nm): tR = 8.42 min.",
        ].join("\n"),
      },
    ]);
    expect(dff).toBeDefined();

    // 1) HPLC retention matching (default toleranceMin = 0.25)
    const hplcReport = matchFingerprintAgainstMeasuredPeaks(dff!, [
      { position: 4.15, unit: "min", label: "HMF" },
      { position: 8.51, unit: "min", label: "Peak 2" },
    ]);
    expect(hplcReport.unit).toBe("min");
    expect(hplcReport.matchedCount).toBe(1);
    expect(hplcReport.matchRate).toBe(1);
    expect(hplcReport.verdict).toBe("high_match");
    expect(hplcReport.entries[0]).toMatchObject({
      literatureValue: 8.42,
      measuredValue: 8.51,
      delta: 0.09,
      matched: true,
    });

    // 2) 1H NMR partial matching (2 of 4 peaks within 0.08 ppm -> matchRate 0.5 -> partial_match)
    const h1Partial = matchFingerprintAgainstMeasuredPeaks(dff!, [
      { position: 9.81, unit: "ppm" },
      { position: 7.46, unit: "ppm" },
      { position: 6.9, unit: "ppm" },
      { position: 3.5, unit: "ppm" },
    ]);
    expect(h1Partial.unit).toBe("ppm");
    expect(h1Partial.totalLiteraturePeaks).toBe(4);
    expect(h1Partial.matchedCount).toBe(2);
    expect(h1Partial.matchRate).toBe(0.5);
    expect(h1Partial.verdict).toBe("partial_match");
    expect(h1Partial.summaryText).toContain("部分特征峰匹配");

    // 3) 13C NMR auto-selection when measured ppm includes carbon range (> 20 ppm, default tolerance 0.6)
    const c13Report = matchFingerprintAgainstMeasuredPeaks(dff!, [
      { position: 179.5, unit: "ppm" },
      { position: 153.7, unit: "ppm" },
      { position: 119.1, unit: "ppm" },
    ]);
    expect(c13Report.unit).toBe("ppm");
    expect(c13Report.totalLiteraturePeaks).toBe(3);
    expect(c13Report.matchedCount).toBe(3);
    expect(c13Report.verdict).toBe("high_match");
    expect(c13Report.meanAbsDelta).toBeCloseTo(0.3, 3);

    // 4) HRMS matching (toleranceMzPpm = 10 ppm)
    const hrmsHigh = matchFingerprintAgainstMeasuredPeaks(dff!, [
      { position: 125.0239, unit: "m/z" }, // ~4.8 ppm error <= 10 ppm
    ]);
    expect(hrmsHigh.unit).toBe("m/z");
    expect(hrmsHigh.verdict).toBe("high_match");
    expect(hrmsHigh.entries[0]?.matched).toBe(true);

    const hrmsMiss = matchFingerprintAgainstMeasuredPeaks(dff!, [
      { position: 125.05, unit: "m/z" }, // ~213.6 ppm error > 10 ppm
    ]);
    expect(hrmsMiss.verdict).toBe("no_match");
    expect(hrmsMiss.entries[0]?.matched).toBe(false);

    // 5) IR matching (default toleranceCm1 = 12 cm-1)
    const irReport = matchFingerprintAgainstMeasuredPeaks(dff!, [
      { position: 1688, unit: "cm-1" },
      { position: 1568, unit: "cm-1" },
      { position: 1255, unit: "cm-1" },
    ]);
    expect(irReport.unit).toBe("cm-1");
    expect(irReport.matchedCount).toBe(3);
    expect(irReport.verdict).toBe("high_match");

    // 6) Empty measured peaks -> graceful no_match without NaN meanAbsDelta
    const emptyReport = matchFingerprintAgainstMeasuredPeaks(dff!, []);
    expect(emptyReport.matchedCount).toBe(0);
    expect(emptyReport.meanAbsDelta).toBeUndefined();
    expect(emptyReport.verdict).toBe("no_match");
    expect(emptyReport.summaryText).toContain("待导入");
  });

  it("persists, dispatches CustomEvent, consumes once, and enforces 120s TTL on spectrum handoff", () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
      key: () => null,
      length: 0,
    } as Storage;

    const dispatchedEvents: CustomEvent[] = [];
    const mockWindow = {
      sessionStorage: mockStorage,
      dispatchEvent: (evt: Event) => {
        dispatchedEvents.push(evt as CustomEvent);
        return true;
      },
    };
    vi.stubGlobal("window", mockWindow);

    const [fp] = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#1]",
        paperTitle: "DFF Paper",
        text: "DFF: HPLC: tR = 8.42 min.",
      },
    ]);

    const payload = {
      projectId: "proj-biomass",
      fingerprints: [fp!],
      sourceSummary: "提取自 1 篇文献 SI",
      createdAt: Date.now(),
    };

    requestLiteratureSpectrumHandoff(payload);

    expect(
      store.get("illuminate:pending-literature-spectrum-handoff"),
    ).toBeTruthy();
    expect(dispatchedEvents).toHaveLength(1);
    expect(dispatchedEvents[0]?.type).toBe(
      ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
    );
    expect(dispatchedEvents[0]?.detail).toEqual(payload);

    const consumed = consumeLiteratureSpectrumHandoff();
    expect(consumed).toEqual(payload);
    expect(
      store.get("illuminate:pending-literature-spectrum-handoff"),
    ).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();

    // Expired payload (> 120s TTL) returns undefined
    requestLiteratureSpectrumHandoff({
      ...payload,
      createdAt: Date.now() - 125_000,
    });
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();

    // Cold sessionStorage recovery (simulating cross-route mount when memory cache is empty)
    store.set(
      "illuminate:pending-literature-spectrum-handoff",
      JSON.stringify(payload),
    );
    expect(consumeLiteratureSpectrumHandoff()).toEqual(payload);
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();

    // Malformed sessionStorage JSON fails soft without throwing
    store.set("illuminate:pending-literature-spectrum-handoff", "{corrupted");
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
  });

  it("handles single-line semicolon-joined SI blocks, chiral HPLC flow rates, sodium adducts, and custom match tolerances", () => {
    const fps = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#5 SI p.S12]",
        paperTitle: "Asymmetric Hydrogenation SI",
        pageNumber: 12,
        text: [
          "Product 4a: 1H NMR (400 MHz, CDCl3) δ 7.85 (d, J = 8.0 Hz, 2H), 7.41 (t, J = 7.6 Hz, 2H), 4.89 (q, J = 6.5 Hz, 1H), 1.49 (d, J = 6.5 Hz, 3H); 13C NMR (101 MHz, CDCl3) δ 145.8, 128.5, 125.4, 70.4, 25.2; HRMS (ESI) m/z: [M + Na]+ calcd. for C8H10ONa 145.0624, obsd. 145.0628; IR (neat): νmax = 3350, 2972, 1452 cm-1; Chiral HPLC (Chiralpak AD-H, hexane/i-PrOH = 95:5, 1.0 mL/min, UV 254 nm): tR = 12.45 min (97.6% ee).",
          "Product 4b: MS (ESI) m/z: 137.1 [M + H]+.",
        ].join("\n"),
      },
    ]);

    expect(fps).toHaveLength(2);
    const p4a = fps[0]!;
    expect(p4a.compoundName).toBe("Product 4a");
    expect(p4a.h1Nmr?.shifts).toHaveLength(4);
    expect(p4a.c13Nmr?.shiftsPpm).toEqual([145.8, 128.5, 125.4, 70.4, 25.2]);
    expect(p4a.hrms).toMatchObject({
      ionMode: "ESI [M + Na]+",
      formula: "C8H10ONa",
      calcMz: 145.0624,
      foundMz: 145.0628,
      ppmError: 2.76,
    });
    expect(p4a.irCm1).toEqual([3350, 2972, 1452]);
    // Flow rate 1.0 mL/min must NOT overshadow tR = 12.45 min
    expect(p4a.hplcRetention).toMatchObject({
      retentionTimeMin: 12.45,
      column: "Chiralpak AD-H",
      mobilePhase: "hexane/i-PrOH = 95:5",
      wavelengthNm: 254,
      eePercent: 97.6,
    });

    // Exact 3/4 (0.75) boundary -> high_match; tightened tolerancePpm -> no_match
    const measured3of4 = [
      { position: 7.83, unit: "ppm" as const },
      { position: 7.42, unit: "ppm" as const },
      { position: 4.88, unit: "ppm" as const },
      { position: 1.9, unit: "ppm" as const },
    ];
    const boundaryHigh = matchFingerprintAgainstMeasuredPeaks(p4a, measured3of4);
    expect(boundaryHigh.matchRate).toBe(0.75);
    expect(boundaryHigh.verdict).toBe("high_match");

    const tightened = matchFingerprintAgainstMeasuredPeaks(p4a, measured3of4, {
      tolerancePpm: 0.005,
    });
    expect(tightened.matchedCount).toBe(0);
    expect(tightened.verdict).toBe("no_match");

    // LRMS without calcd does not fabricate calcMz or ppmError
    const p4b = fps[1]!;
    expect(p4b.compoundName).toBe("Product 4b");
    expect(p4b.hrms?.foundMz).toBe(137.1);
    expect(p4b.hrms?.calcMz).toBeUndefined();
    expect(p4b.hrms?.ppmError).toBeUndefined();
  });

  it("parses Unicode ¹H NMR (600 MHz, DMSO-d₆ / CDCl₃ / CD₃OD / D₂O) with composite multiplets and multi-value coupling lists", () => {
    const fps = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#6 SI p.S15]",
        paperId: "paper-unicode-nmr",
        paperTitle: "High-Field 600 MHz Characterization SI",
        pageNumber: 15,
        text: [
          "Compound 5a",
          "¹H NMR (600 MHz, DMSO-d₆) δ 10.42 (br s, 1H, NH), 8.14 (ddd, J = 8.4, 6.8, 1.4 Hz, 1H), 7.78 (ddd, J = 8.4, 2.1, 0.8 Hz, 1H), 7.62 (dd, J = 8.0, 1.6 Hz, 1H), 7.46 (dt, J = 7.8, 1.5 Hz, 1H), 7.31 (td, J = 7.5, 1.2 Hz, 1H), 7.12 (tt, J = 7.4, 1.1 Hz, 1H), 6.95 (appt t, J = 7.8 Hz, 2H), 6.38 (dq, J = 15.6, 6.5 Hz, 1H), 5.84 (qd, J = 7.0, 2.1 Hz, 1H), 5.18 (br d, J = 6.4 Hz, 1H), 4.22 (ABq, J = 14.2 Hz, 2H), 3.44 (hept, J = 6.8 Hz, 1H), 2.96 (sept, J = 6.9 Hz, 1H).",
          "¹³C{¹H} NMR (151 MHz, CDCl₃) δ 172.4, 141.8, 129.6, 127.2, 64.5, 21.8.",
          "",
          "Compound 5b",
          "¹H NMR (500 MHz, CD₃OD) δ 7.55 (dd, J = 8.2, 1.8 Hz, 2H), 3.91 (s, 3H).",
          "",
          "Compound 5c",
          "¹H NMR (400 MHz, D₂O) δ 8.02 (s, 1H), 4.65 (d, J = 5.2 Hz, 2H).",
        ].join("\n"),
      },
    ]);

    expect(fps).toHaveLength(3);

    const c5a = fps[0]!;
    expect(c5a.compoundName).toBe("Compound 5a");
    expect(c5a.h1Nmr?.frequencyMhz).toBe(600);
    expect(c5a.h1Nmr?.solvent).toBe("DMSO-d6");
    expect(c5a.h1Nmr?.shifts).toEqual([
      { deltaPpm: 10.42, multiplicity: "br s", integrationH: 1, assignment: "NH" },
      { deltaPpm: 8.14, multiplicity: "ddd", couplingHz: [8.4, 6.8, 1.4], integrationH: 1 },
      { deltaPpm: 7.78, multiplicity: "ddd", couplingHz: [8.4, 2.1, 0.8], integrationH: 1 },
      { deltaPpm: 7.62, multiplicity: "dd", couplingHz: [8, 1.6], integrationH: 1 },
      { deltaPpm: 7.46, multiplicity: "dt", couplingHz: [7.8, 1.5], integrationH: 1 },
      { deltaPpm: 7.31, multiplicity: "td", couplingHz: [7.5, 1.2], integrationH: 1 },
      { deltaPpm: 7.12, multiplicity: "tt", couplingHz: [7.4, 1.1], integrationH: 1 },
      { deltaPpm: 6.95, multiplicity: "appt t", couplingHz: [7.8], integrationH: 2 },
      { deltaPpm: 6.38, multiplicity: "dq", couplingHz: [15.6, 6.5], integrationH: 1 },
      { deltaPpm: 5.84, multiplicity: "qd", couplingHz: [7, 2.1], integrationH: 1 },
      { deltaPpm: 5.18, multiplicity: "br d", couplingHz: [6.4], integrationH: 1 },
      { deltaPpm: 4.22, multiplicity: "ABq", couplingHz: [14.2], integrationH: 2 },
      { deltaPpm: 3.44, multiplicity: "hept", couplingHz: [6.8], integrationH: 1 },
      { deltaPpm: 2.96, multiplicity: "sept", couplingHz: [6.9], integrationH: 1 },
    ]);

    expect(c5a.c13Nmr?.frequencyMhz).toBe(151);
    expect(c5a.c13Nmr?.solvent).toBe("CDCl3");
    expect(c5a.c13Nmr?.shiftsPpm).toEqual([172.4, 141.8, 129.6, 127.2, 64.5, 21.8]);

    expect(fps[1]?.h1Nmr?.solvent).toBe("CD3OD");
    expect(fps[2]?.h1Nmr?.solvent).toBe("D2O");
  });

  it("parses JATS/HTML inline markup tags (<sup>1</sup>H NMR, <sup>13</sup>C NMR, CDCl<sub>3</sub>, DMSO-<i>d</i><sub>6</sub>)", () => {
    const fps = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#7 JATS XML]",
        paperTitle: "Europe PMC JATS Full-Text Characterization",
        text: [
          "<p><b>Product 6a</b>: <sup>1</sup>H NMR (600 MHz, CDCl<sub>3</sub>) &delta; 7.91 (ddd, <i>J</i> = 8.4, 6.8, 1.4 Hz, 1H), 7.44 (appt. t, <i>J</i> = 7.6 Hz, 2H), 3.88 (s, 3H); <sup>13</sup>C NMR (151 MHz, CDCl<sub>3</sub>) &delta; 167.2, 133.4, 129.8, 128.5, 52.1; FT-IR (ATR): &nu;<sub>max</sub> = 1718, 1276 cm<sup>-1</sup>.</p>",
          "<jats:p>Product 6b: <jats:sup>1</jats:sup>H NMR (500 MHz, DMSO-<jats:italic>d</jats:italic><jats:sub>6</jats:sub>) &delta; 8.32 (dd, <jats:italic>J</jats:italic> = 8.1, 1.9 Hz, 2H); <jats:sup>13</jats:sup>C{<jats:sup>1</jats:sup>H} NMR (126 MHz, DMSO-<jats:italic>d</jats:italic><jats:sub>6</jats:sub>) &delta; 165.0, 130.4.</jats:p>",
        ].join("\n"),
      },
    ]);

    expect(fps).toHaveLength(2);

    const p6a = fps[0]!;
    expect(p6a.compoundName).toBe("Product 6a");
    expect(p6a.h1Nmr?.frequencyMhz).toBe(600);
    expect(p6a.h1Nmr?.solvent).toBe("CDCl3");
    expect(p6a.h1Nmr?.shifts).toEqual([
      { deltaPpm: 7.91, multiplicity: "ddd", couplingHz: [8.4, 6.8, 1.4], integrationH: 1 },
      { deltaPpm: 7.44, multiplicity: "appt t", couplingHz: [7.6], integrationH: 2 },
      { deltaPpm: 3.88, multiplicity: "s", integrationH: 3 },
    ]);
    expect(p6a.c13Nmr?.frequencyMhz).toBe(151);
    expect(p6a.c13Nmr?.solvent).toBe("CDCl3");
    expect(p6a.c13Nmr?.shiftsPpm).toEqual([167.2, 133.4, 129.8, 128.5, 52.1]);
    expect(p6a.irCm1).toEqual([1718, 1276]);

    const p6b = fps[1]!;
    expect(p6b.compoundName).toBe("Product 6b");
    expect(p6b.h1Nmr?.solvent).toBe("DMSO-d6");
    expect(p6b.c13Nmr?.frequencyMhz).toBe(126);
    expect(p6b.c13Nmr?.solvent).toBe("DMSO-d6");
    expect(p6b.c13Nmr?.shiftsPpm).toEqual([165, 130.4]);
  });

  it("extracts chiral HPLC / UPLC / GC major & minor enantiomer retention-time pairs (tR, t_R, RT, retention time) with % ee and creates match entries for both peaks", () => {
    const chiralPeaks = extractChromatographyRetentionPeaks(
      "Chiral HPLC (Chiralpak AD-H, hexane/i-PrOH = 90:10, 1.0 mL/min, UV 254 nm): major enantiomer tR = 12.4 min, minor enantiomer tR = 15.8 min (96% ee).",
    );
    expect(chiralPeaks).toEqual([
      { retentionTimeMin: 12.4, role: "major" },
      { retentionTimeMin: 15.8, role: "minor" },
    ]);

    const fps = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#8 SI p.S21]",
        paperTitle: "Enantioselective Catalysis SI",
        pageNumber: 21,
        text: [
          "Chiral Alcohol 7a",
          "¹H NMR (600 MHz, DMSO-d₆) δ 7.42 (ddd, J = 8.4, 6.8, 1.4 Hz, 2H), 4.82 (q, J = 6.5 Hz, 1H).",
          "Chiral HPLC (Chiralpak AD-H, hexane/i-PrOH = 90:10, 1.0 mL/min, UV 254 nm): major enantiomer tR = 12.4 min, minor enantiomer tR = 15.8 min (96% ee).",
          "",
          "Chiral Ester 7b",
          "Chiral GC (CP-Chirasil-Dex CB, 1.2 mL/min): RT (minor) = 9.15 min, RT (major) = 11.40 min (94.5% ee).",
          "",
          "Ketone 7c",
          "UPLC (BEH C18, MeCN/H2O, 254 nm): t_R = 3.28 min.",
          "",
          "Aldehyde 7d",
          "GC (HP-5MS column): retention time = 7.64 min.",
        ].join("\n"),
      },
      {
        sourceRef: "[#9 Workup Prose]",
        paperTitle: "Non-Spectral Workup",
        text: "The reaction mixture was stirred at rt for 30 min under nitrogen and afforded 94% GC yield.",
      },
    ]);

    expect(fps).toHaveLength(4);

    // 7a: Chiral HPLC major + minor pair in the same sentence
    const c7a = fps[0]!;
    expect(c7a.compoundName).toBe("Chiral Alcohol 7a");
    expect(c7a.hplcRetention).toMatchObject({
      retentionTimeMin: 12.4,
      column: "Chiralpak AD-H",
      mobilePhase: "hexane/i-PrOH = 90:10",
      wavelengthNm: 254,
      eePercent: 96,
    });

    // Peak matching creates PeakMatchEntry items for BOTH major (12.4 min) and minor (15.8 min) peaks
    const fullChiralReport = matchFingerprintAgainstMeasuredPeaks(c7a, [
      { position: 12.44, unit: "min", label: "Major Peak", areaPercent: 98 },
      { position: 15.76, unit: "min", label: "Minor Peak", areaPercent: 2 },
    ]);
    expect(fullChiralReport.unit).toBe("min");
    expect(fullChiralReport.totalLiteraturePeaks).toBe(2);
    expect(fullChiralReport.matchedCount).toBe(2);
    expect(fullChiralReport.matchRate).toBe(1);
    expect(fullChiralReport.verdict).toBe("high_match");
    expect(fullChiralReport.entries).toHaveLength(2);
    expect(fullChiralReport.entries[0]).toMatchObject({
      literatureValue: 12.4,
      measuredValue: 12.44,
      delta: 0.04,
      matched: true,
    });
    expect(fullChiralReport.entries[0]?.note).toContain("major enantiomer");
    expect(fullChiralReport.entries[1]).toMatchObject({
      literatureValue: 15.8,
      measuredValue: 15.76,
      delta: -0.04,
      matched: true,
    });
    expect(fullChiralReport.entries[1]?.note).toContain("minor enantiomer");

    // 7b: Chiral GC where minor is listed before major -> primary retentionTimeMin still selects major (11.40)
    const c7b = fps[1]!;
    expect(c7b.compoundName).toBe("Chiral Ester 7b");
    expect(c7b.hplcRetention?.retentionTimeMin).toBe(11.4);
    expect(c7b.hplcRetention?.eePercent).toBe(94.5);
    const gcReport = matchFingerprintAgainstMeasuredPeaks(c7b, [
      { position: 11.38, unit: "min" },
    ]);
    expect(gcReport.totalLiteraturePeaks).toBe(2);
    expect(gcReport.matchedCount).toBe(1);
    expect(gcReport.verdict).toBe("partial_match");
    expect(gcReport.entries.map((e) => e.literatureValue)).toEqual([11.4, 9.15]);

    // 7c: UPLC with t_R
    expect(fps[2]?.hplcRetention?.retentionTimeMin).toBe(3.28);
    expect(fps[2]?.hplcRetention?.column).toBe("BEH C18");

    // 7d: GC with retention time = ...
    expect(fps[3]?.hplcRetention?.retentionTimeMin).toBe(7.64);
    expect(fps[3]?.hplcRetention?.column).toBe("HP-5MS column");
  });

  it("parses real PDF-extracted multi-line wrapped SI blocks with Unicode ¹H/¹³C{¹H} NMR, deuterated solvents (CDCl₃/DMSO-d₆/CD₂Cl₂/CD₃CN/C₆D₆/THF-d₈), [M + Na]⁺ / C₆H₆O₃Na⁺, cm⁻¹, ligatures, and 2–5 wrapped peak lines", () => {
    const pdfExtractedSi = [
      "Supporting Information",
      "5-Hydroxymethylfurfural (HMF): Pale\u00a0yellow ﬁbrous solid (92% yield).",
      "¹H NMR (400\u00a0MHz, CDCl₃) δ 9.84 (s, 2H), 7.42",
      "(d, J = 3.6 Hz, 2H), 6.88–6.82",
      "(m, 1H), 5.58 (br",
      "s, 1H, OH), 4.50",
      "(s, 2H, CH₂).",
      "¹³C{¹H} NMR (101 MHz, DMSO\u2011d₆) δ 179.2, 154.1",
      "(2C), 129.6,",
      "119.3, 56.3.",
      "HRMS (ESI\u2011TOF) m/z: [M + Na]⁺ calcd for C₆H₆O₃Na⁺",
      "149.0209; found",
      "149.0212.",
      "FT\u2011IR (ATR): νₘₐₓ = 3380, 1682, 1574,",
      "1260cm⁻¹.",
      "Chiral HPLC (Chiralpak AD-H, hexane/i-PrOH = 90:10,",
      "1.0 mL/min, UV 284 nm):",
      "major enantiomer tR = 11.20 min,",
      "minor enantiomer tR = 14.65 min (98.4% ee).",
      "(R)-1-Phenylethanol",
      "Colorless ﬂuid oil. ¹H",
      "NMR (500 MHz, THF-d₈) δ 7.36 (d, 𝐽 = 7.5",
      "Hz, 2H), 4.82",
      "(q, J = 6.5 Hz, 1H), 1.41 (d, J = 6.5 Hz, 3H).",
      "¹³C{¹H} NMR (126 MHz, CD₂Cl₂) δ 146.4, 128.6, 125.7, 70.3, 25.4.",
      "HRMS (ESI⁻) m/z: [M − H]⁻ calcd for C₈H₉O⁻ 121.0659, found 121.0661.",
      "",
      "Complex 9c",
      "¹ H NMR (400 MHz, CD₃CN) δ 7.72 (dd, J = 8.0, 1.6 Hz, 2H), 2.35 (s, 3H).",
      "¹³ C{¹ H} NMR (101 MHz, C₆D₆) δ 168.5, 138.2, 129.1, 21.4.",
    ].join("\n");

    const fps = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#10 PDF SI p.S6]",
        paperId: "paper-real-pdf-si",
        paperTitle: "Real PDF Unicode & Line-Wrap Benchmark",
        pageNumber: 6,
        text: pdfExtractedSi,
      },
    ]);

    expect(fps).toHaveLength(3);

    // 1) HMF with 5-line wrapped 1H NMR, 3-line wrapped 13C{1H} NMR, 3-line wrapped [M + Na]+ / C6H6O3Na+ HRMS, wrapped cm-1 IR, and 4-line Chiral HPLC
    const hmf = fps[0]!;
    expect(hmf.compoundName).toBe("5-Hydroxymethylfurfural (HMF)");
    expect(hmf.smiles).toBe("OCC1=CC=C(C=O)O1");
    expect(hmf.h1Nmr?.frequencyMhz).toBe(400);
    expect(hmf.h1Nmr?.solvent).toBe("CDCl3");
    expect(hmf.h1Nmr?.shifts).toEqual([
      { deltaPpm: 9.84, multiplicity: "s", integrationH: 2 },
      { deltaPpm: 7.42, multiplicity: "d", couplingHz: [3.6], integrationH: 2 },
      { deltaPpm: 6.85, multiplicity: "m", integrationH: 1 },
      { deltaPpm: 5.58, multiplicity: "br s", integrationH: 1, assignment: "OH" },
      { deltaPpm: 4.5, multiplicity: "s", integrationH: 2, assignment: "CH2" },
    ]);

    expect(hmf.c13Nmr?.frequencyMhz).toBe(101);
    expect(hmf.c13Nmr?.solvent).toBe("DMSO-d6");
    expect(hmf.c13Nmr?.shiftsPpm).toEqual([179.2, 154.1, 129.6, 119.3, 56.3]);

    expect(hmf.hrms).toMatchObject({
      ionMode: "ESI-TOF [M + Na]+",
      formula: "C6H6O3Na",
      calcMz: 149.0209,
      foundMz: 149.0212,
      ppmError: 2.01,
    });

    expect(hmf.irCm1).toEqual([3380, 1682, 1574, 1260]);
    expect(hmf.hplcRetention).toMatchObject({
      retentionTimeMin: 11.2,
      column: "Chiralpak AD-H",
      mobilePhase: "hexane/i-PrOH = 90:10",
      wavelengthNm: 284,
      eePercent: 98.4,
    });

    // 2) Stereochemical heading (R)-1-Phenylethanol cleanly separated without being swallowed into HMF
    const phenylethanol = fps[1]!;
    expect(phenylethanol.compoundName).toBe("(R)-1-Phenylethanol");
    expect(phenylethanol.h1Nmr?.frequencyMhz).toBe(500);
    expect(phenylethanol.h1Nmr?.solvent).toBe("THF-d8");
    expect(phenylethanol.h1Nmr?.shifts).toEqual([
      { deltaPpm: 7.36, multiplicity: "d", couplingHz: [7.5], integrationH: 2 },
      { deltaPpm: 4.82, multiplicity: "q", couplingHz: [6.5], integrationH: 1 },
      { deltaPpm: 1.41, multiplicity: "d", couplingHz: [6.5], integrationH: 3 },
    ]);
    expect(phenylethanol.c13Nmr?.solvent).toBe("CD2Cl2");
    expect(phenylethanol.c13Nmr?.shiftsPpm).toEqual([
      146.4, 128.6, 125.7, 70.3, 25.4,
    ]);
    expect(phenylethanol.hrms).toMatchObject({
      ionMode: "ESI- [M - H]-",
      formula: "C8H9O",
      calcMz: 121.0659,
      foundMz: 121.0661,
    });

    // 3) Space-separated PDF superscripts + CD3CN / C6D6 solvents
    const complex9c = fps[2]!;
    expect(complex9c.compoundName).toBe("Complex 9c");
    expect(complex9c.h1Nmr?.solvent).toBe("CD3CN");
    expect(complex9c.c13Nmr?.solvent).toBe("C6D6");
    expect(complex9c.c13Nmr?.shiftsPpm).toEqual([168.5, 138.2, 129.1, 21.4]);
  });

  it("ignores preceding screening-table rows and numbered section headers when extracting inline compound heading", () => {
    const fps = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[p.2]",
        paperTitle: "Selective Aerobic Oxidation of HMF to DFF",
        pageNumber: 2,
        text: [
          "Table 1. Catalyst screening",
          "Entry Substrate Product Catalyst Solvent Temp (C) Time (h) Yield (%)",
          "1 HMF DFF Pd/C Toluene/H2O 80 4 94.2%",
          "3 HMF DFF Au-Pd/TiO2 1,4-Dioxane 90 5 89.5%",
          "3.2 Product Spectral Characterization",
          "2,5-Diformylfuran (DFF): 1H NMR (400 MHz, CDCl3) delta 9.86 (s, 2H), 7.32 (s, 2H).",
          "13C NMR (100 MHz, CDCl3) delta 179.2, 154.1, 119.4.",
          "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0236. HPLC: tR = 6.42 min (284 nm).",
        ].join("\n"),
      },
    ]);
    expect(fps).toHaveLength(1);
    expect(fps[0]!.compoundName).toBe("2,5-Diformylfuran (DFF)");
    expect(fps[0]!.h1Nmr?.shifts.map((s) => s.deltaPpm)).toEqual([9.86, 7.32]);
  });
});
