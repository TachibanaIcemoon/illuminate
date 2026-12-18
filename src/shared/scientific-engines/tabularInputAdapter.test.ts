import { describe, expect, it } from "vitest";
import { invokeScientificSuiteEngine } from "./scientificEngineCatalog.js";
import { analyzeSternVolmerQuenching, type SternVolmerPoint } from "./spectroscopy/plSternVolmerTcspcDecay.js";
import { fitWilliamsonHall, type WilliamsonHallPeakInput } from "./spectroscopy/xrdScherrerWilliamsonHall.js";
import {
  applyEditableFormFieldChange,
  inferEditableFormFields,
  mapTabularToPointArray,
  parseClipboardTabularText,
  parseScientificNumber,
} from "./tabularInputAdapter.js";

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

describe("tabularInputAdapter", () => {
  it("parses scientific notation variants and rejects non-numeric tokens deterministically", () => {
    expect(parseScientificNumber("25.32")).toBe(25.32);
    expect(parseScientificNumber("1.2e-4")).toBeCloseTo(1.2e-4, 12);
    expect(parseScientificNumber("-3.5E+03")).toBe(-3500);
    expect(parseScientificNumber("1.25D-04")).toBeCloseTo(1.25e-4, 12);
    expect(parseScientificNumber("\u22122.4e-5")).toBeCloseTo(-2.4e-5, 12);
    expect(parseScientificNumber("6.02 \u00D7 10^-3")).toBeCloseTo(6.02e-3, 12);
    expect(parseScientificNumber("1.5\u00D710\u207B\u2074")).toBeCloseTo(1.5e-4, 12);
    expect(parseScientificNumber("-0")).toBe(0);

    expect(parseScientificNumber("")).toBeNull();
    expect(parseScientificNumber("NA")).toBeNull();
    expect(parseScientificNumber("0x10")).toBeNull();
    expect(parseScientificNumber("Infinity")).toBeNull();
    expect(parseScientificNumber("2D")).toBeNull();
  });

  it("parses Excel/Origin TSV with automatic header detection, scientific notation, and missing cells", () => {
    const rawTsv = [
      "Sample\tQuencher_M\tIntensity\tLifetime_ns",
      "Blank\t0\t1.00e3\t12.4",
      "Run_1\t1.2e-4\t845.5\t--",
      "\t2.4E-4\t732.0\t#N/A",
      "Run_3\t4.8e-4\t\t8.1",
    ].join("\r\n");

    const parsed = parseClipboardTabularText(rawTsv);

    expect(parsed.detectedFormat).toBe("tsv");
    expect(parsed.hasDetectedHeader).toBe(true);
    expect(parsed.headers).toEqual(["Sample", "Quencher_M", "Intensity", "Lifetime_ns"]);
    expect(parsed.rows).toHaveLength(4);

    // Leading empty cell and Origin `--` / Excel `#N/A` missing tokens become `""` in `rows`
    expect(parsed.rows[1]).toEqual({
      Sample: "Run_1",
      Quencher_M: 1.2e-4,
      Intensity: 845.5,
      Lifetime_ns: "",
    });
    expect(parsed.rows[2]).toEqual({
      Sample: "",
      Quencher_M: 2.4e-4,
      Intensity: 732,
      Lifetime_ns: "",
    });

    // `pointObjects` omits missing keys cleanly so optional properties are not polluted
    expect(parsed.pointObjects[1]).toEqual({
      Sample: "Run_1",
      Quencher_M: 1.2e-4,
      Intensity: 845.5,
    });

    // `numericColumns` collects finite numbers per numeric column and excludes pure text column `Sample`
    expect(Object.keys(parsed.numericColumns)).toEqual([
      "Quencher_M",
      "Intensity",
      "Lifetime_ns",
    ]);
    expect(parsed.numericColumns.Quencher_M).toEqual([0, 1.2e-4, 2.4e-4, 4.8e-4]);
    expect(parsed.numericColumns.Intensity).toEqual([1000, 845.5, 732]);
    expect(parsed.numericColumns.Lifetime_ns).toEqual([12.4, 8.1]);
  });

  it("parses RFC-4180 CSV and semicolon-delimited tables with quoted commas and missing cells", () => {
    const rawCsv = [
      '"Peak Label","2Theta, deg",FWHM_deg,Area',
      '"Anatase (101)",25.28,0.45,1.25e4',
      '"Anatase (004)",37.80,,3.10e3',
      '"Anatase ""200""",48.05,0.56,6.40e3',
    ].join("\n");

    const parsedCsv = parseClipboardTabularText(rawCsv);
    expect(parsedCsv.detectedFormat).toBe("csv");
    expect(parsedCsv.hasDetectedHeader).toBe(true);
    expect(parsedCsv.headers).toEqual(["Peak Label", "2Theta, deg", "FWHM_deg", "Area"]);
    expect(parsedCsv.rows[2]?.["Peak Label"]).toBe('Anatase "200"');
    expect(parsedCsv.numericColumns["2Theta, deg"]).toEqual([25.28, 37.8, 48.05]);
    expect(parsedCsv.numericColumns.FWHM_deg).toEqual([0.45, 0.56]);

    const rawSemi = [
      '"Catalyst, Support";Conversion_pct;Rate_mol_s',
      '"Pt/C, 5 wt%";88.4;1.85e-5',
      '"Pd/C, 5 wt%";74.2;9.10e-6',
    ].join("\n");

    const parsedSemi = parseClipboardTabularText(rawSemi);
    expect(parsedSemi.detectedFormat).toBe("semicolon");
    expect(parsedSemi.headers).toEqual(["Catalyst, Support", "Conversion_pct", "Rate_mol_s"]);
    expect(parsedSemi.numericColumns.Rate_mol_s).toEqual([1.85e-5, 9.1e-6]);
  });

  it("parses whitespace-delimited columns for both headerless dumps and multi-space headers", () => {
    const headerlessRaw = [
      "  25.30   0.48  ",
      "  37.80   0.52  ",
      "  48.05   0.57  ",
    ].join("\n");

    const parsedHeaderless = parseClipboardTabularText(headerlessRaw);
    expect(parsedHeaderless.detectedFormat).toBe("whitespace");
    expect(parsedHeaderless.hasDetectedHeader).toBe(false);
    expect(parsedHeaderless.headers).toEqual(["col_1", "col_2"]);
    expect(parsedHeaderless.rows).toHaveLength(3);
    expect(parsedHeaderless.numericColumns.col_1).toEqual([25.3, 37.8, 48.05]);

    // Headerless rows starting with sample IDs + numbers must NOT eat row 0 as header
    const labeledHeaderless = [
      "Sample_A   1.0e-4   0.912",
      "Sample_B   2.0e-4   0.831",
    ].join("\n");
    const parsedLabeled = parseClipboardTabularText(labeledHeaderless);
    expect(parsedLabeled.hasDetectedHeader).toBe(false);
    expect(parsedLabeled.headers).toEqual(["col_1", "col_2", "col_3"]);
    expect(parsedLabeled.rows).toHaveLength(2);

    // Multi-word header aligned with 2+ spaces
    const multiWordHeaderWs = [
      "2Theta (deg)    FWHM (deg)",
      "25.30           0.48",
      "48.05           0.56",
    ].join("\n");
    const parsedAligned = parseClipboardTabularText(multiWordHeaderWs);
    expect(parsedAligned.hasDetectedHeader).toBe(true);
    expect(parsedAligned.headers).toEqual(["2Theta (deg)", "FWHM (deg)"]);
    expect(parsedAligned.numericColumns["FWHM (deg)"]).toEqual([0.48, 0.56]);
  });

  it("parses GFM Markdown tables with alignment colons, escaped pipes, and missing markers", () => {
    const gfm = [
      "| Reflection | 2\u03B8 (deg) | FWHM (deg) | Note |",
      "| :--- | :---: | ---: | --- |",
      "| (111) | 28.44 | 0.32 | Si\\|std |",
      "| (220) | 47.30 | -- | - |",
      "| (311) | 56.12 | 0.38 | clean |",
    ].join("\n");

    const parsed = parseClipboardTabularText(gfm);
    expect(parsed.detectedFormat).toBe("markdown");
    expect(parsed.hasDetectedHeader).toBe(true);
    expect(parsed.headers).toEqual(["Reflection", "2\u03B8 (deg)", "FWHM (deg)", "Note"]);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rows[0]?.Note).toBe("Si|std");
    expect(parsed.rows[1]).toEqual({
      Reflection: "(220)",
      "2\u03B8 (deg)": 47.3,
      "FWHM (deg)": "",
      Note: "",
    });
    expect(parsed.numericColumns["2\u03B8 (deg)"]).toEqual([28.44, 47.3, 56.12]);
    expect(parsed.numericColumns["FWHM (deg)"]).toEqual([0.32, 0.38]);
  });

  it("handles UTF-8 BOM, empty input, duplicate column headers, and ragged rows safely", () => {
    expect(parseClipboardTabularText("   \n\t  \r\n ")).toEqual({
      headers: [],
      rows: [],
      numericColumns: {},
      pointObjects: [],
      detectedFormat: "empty",
      hasDetectedHeader: false,
    });

    const raggedWithBom = "\uFEFFSignal\tSignal\t\n10.5\t11.2\t1.0e-3\t99.9\n12.0";
    const parsed = parseClipboardTabularText(raggedWithBom);
    expect(parsed.headers).toEqual(["Signal", "Signal_2", "col_3", "col_4"]);
    expect(parsed.rows[0]).toEqual({
      Signal: 10.5,
      Signal_2: 11.2,
      col_3: 1e-3,
      col_4: 99.9,
    });
    expect(parsed.rows[1]).toEqual({
      Signal: 12,
      Signal_2: "",
      col_3: "",
      col_4: "",
    });
  });

  it("maps pasted PXRD peak table into Williamson-Hall points and executes fitWilliamsonHall", () => {
    const pastedXrd = [
      "hkl\t2\u03B8 (deg)\tFWHM_obs (deg)",
      "(111)\t28.44\t0.310",
      "(200)\t33.00\t--",
      "(220)\t47.30\t0.365",
      "(311)\t56.12\t0.398",
      "(400)\t69.13\t0.455",
    ].join("\n");

    const peaks = mapTabularToPointArray<
      WilliamsonHallPeakInput & Record<string, number | string>
    >(pastedXrd, {
      twoThetaDeg: "2\u03B8 (deg)",
      fwhmDeg: "fwhm_obs (deg)", // case-insensitive header resolution
      label: "hkl",
    });

    // Row `(200)` with missing FWHM `--` is skipped automatically
    expect(peaks).toHaveLength(4);
    expect(peaks[0]).toEqual({
      twoThetaDeg: 28.44,
      fwhmDeg: 0.31,
      label: "(111)",
    });

    const whResult = fitWilliamsonHall(peaks, {
      anode: "Cu_Ka",
      fwhmInstrumentalDeg: 0.08,
    });
    expect(whResult.crystalliteSizeNm).toBeGreaterThan(20);
    expect(whResult.crystalliteSizeNm).toBeLessThan(80);
    expect(whResult.microstrainEpsilon).toBeGreaterThan(0);
  });

  it("maps headerless quenching columns by 0-based index into Stern-Volmer points and executes engine", () => {
    const rawQuenching = [
      "0        1000.0   10.0",
      "2.0e-4    833.3   --",
      "5.0e-4    666.7   6.67",
      "1.0e-3    500.0   5.00",
    ].join("\n");

    const points = mapTabularToPointArray<SternVolmerPoint & Record<string, number | string>>(
      rawQuenching,
      {
        quencherM: 0,
        intensity: 1,
        lifetimeNs: 2,
      },
      { optionalFields: ["lifetimeNs"] },
    );

    expect(points).toHaveLength(4);
    expect(points[1]).toEqual({
      quencherM: 2e-4,
      intensity: 833.3,
    });
    expect(points[0]?.lifetimeNs).toBe(10);

    const sv = analyzeSternVolmerQuenching({ points });
    expect(sv.kSvPerM).toBeCloseTo(1000, 0);
    expect(sv.rSquared).toBeGreaterThan(0.9999);
  });

  it("skips instrument overflow markers in numeric columns and validates invalid column mappings", () => {
    const rawWithOverflow = [
      "Conc_M,Absorbance",
      "1.0e-5,0.12",
      "2.0e-5,OVERFLOW",
      "3.0e-5,0.36",
    ].join("\n");

    const cleanPoints = mapTabularToPointArray(rawWithOverflow, {
      concentration: "Conc_M",
      response: "Absorbance",
    });
    expect(cleanPoints).toEqual([
      { concentration: 1e-5, response: 0.12 },
      { concentration: 3e-5, response: 0.36 },
    ]);

    expect(() =>
      mapTabularToPointArray(rawWithOverflow, { concentration: "NonExistentCol" }),
    ).toThrow(/not found/i);

    expect(() =>
      mapTabularToPointArray(rawWithOverflow, { concentration: 5 }),
    ).toThrow(/out of range/i);
  });

  it("infers editable form fields for top-level scalar, boolean, string, and number-array args while skipping nested object arrays", () => {
    // 1. Positional number-array + options object (`savitzkyGolayFilter` shape)
    const savGolArgs: readonly unknown[] = [
      [0.12, 0.25, 0.58, 0.96, 1.02],
      { windowSize: 5, polyOrder: 2, normalize: true, label: "UV-Vis" },
    ];
    const savGolFields = inferEditableFormFields(savGolArgs);
    expect(savGolFields).toEqual([
      {
        path: "0",
        argIndex: 0,
        propertyKey: null,
        label: "arg[0]",
        kind: "number-array",
        value: [0.12, 0.25, 0.58, 0.96, 1.02],
        rawValue: "0.12, 0.25, 0.58, 0.96, 1.02",
      },
      {
        path: "1.windowSize",
        argIndex: 1,
        propertyKey: "windowSize",
        label: "windowSize",
        kind: "number",
        value: 5,
        rawValue: "5",
      },
      {
        path: "1.polyOrder",
        argIndex: 1,
        propertyKey: "polyOrder",
        label: "polyOrder",
        kind: "number",
        value: 2,
        rawValue: "2",
      },
      {
        path: "1.normalize",
        argIndex: 1,
        propertyKey: "normalize",
        label: "normalize",
        kind: "boolean",
        value: true,
        rawValue: "true",
      },
      {
        path: "1.label",
        argIndex: 1,
        propertyKey: "label",
        label: "label",
        kind: "string",
        value: "UV-Vis",
        rawValue: "UV-Vis",
      },
    ]);

    // 2. Object containing nested `points` object-array: only top-level scalars are surfaced
    const mixedObjArgs: readonly unknown[] = [
      {
        points: [
          { quencherM: 0, intensity: 1000 },
          { quencherM: 1e-3, intensity: 500 },
        ],
        tau0Ns: 12.5,
        diffusionLimitPerMPerSec: 1e10,
      },
    ];
    const mixedFields = inferEditableFormFields(mixedObjArgs);
    expect(mixedFields.map((f) => f.path)).toEqual([
      "0.tau0Ns",
      "0.diffusionLimitPerMPerSec",
    ]);
  });

  it("applies zero-JSON form edits across all parameter kinds while preserving deep immutability", async () => {
    const frozenInitialArgs = deepFreeze([
      {
        twoThetaDeg: 25.3,
        fwhmDeg: 0.48,
        fwhmInstrumentalDeg: 0.08,
        anode: "Cu_Ka",
      },
    ] as const);

    const step1 = applyEditableFormFieldChange(frozenInitialArgs, "0.twoThetaDeg", "28.44");
    const step2 = applyEditableFormFieldChange(step1, "[0].fwhmDeg", "3.2e-1");
    const step3 = applyEditableFormFieldChange(step2, "anode", "Mo_Ka");

    expect(step3).not.toBe(frozenInitialArgs);
    expect(step3[0]).not.toBe(frozenInitialArgs[0]);
    expect(frozenInitialArgs[0]).toEqual({
      twoThetaDeg: 25.3,
      fwhmDeg: 0.48,
      fwhmInstrumentalDeg: 0.08,
      anode: "Cu_Ka",
    });
    expect(step3[0]).toEqual({
      twoThetaDeg: 28.44,
      fwhmDeg: 0.32,
      fwhmInstrumentalDeg: 0.08,
      anode: "Mo_Ka",
    });

    // Execute updated args through the unified 128-engine dispatcher
    const engineRes = await invokeScientificSuiteEngine({
      engineId: "xrdScherrerWilliamsonHall",
      functionName: "computeScherrerCrystalliteSize",
      args: step3,
    });
    expect(engineRes.result).toBeDefined();

    // Test boolean + number-array immutable editing
    const frozenArrayArgs = deepFreeze([
      [1, 2, 3],
      { twoSided: true, alpha: 0.05 },
    ] as const);
    const updatedArr = applyEditableFormFieldChange(
      frozenArrayArgs,
      "0",
      "1.2e-2, 2.5e-2; 3.8e-2",
    );
    const updatedBool = applyEditableFormFieldChange(updatedArr, "1.twoSided", "false");

    expect(frozenArrayArgs[0]).toEqual([1, 2, 3]);
    expect((frozenArrayArgs[1] as { twoSided: boolean }).twoSided).toBe(true);
    expect(updatedBool[0]).toEqual([0.012, 0.025, 0.038]);
    expect((updatedBool[1] as { twoSided: boolean }).twoSided).toBe(false);
  });

  it("rejects invalid form-field coercions, out-of-range paths, and unsafe prototype keys", () => {
    const sampleArgs: readonly unknown[] = [
      { count: 10, enabled: true, ratios: [0.1, 0.2] },
    ];

    expect(() => applyEditableFormFieldChange(sampleArgs, "0.count", "not-a-number")).toThrow(
      /invalid numeric/i,
    );
    expect(() => applyEditableFormFieldChange(sampleArgs, "0.enabled", "maybe")).toThrow(
      /invalid boolean/i,
    );
    expect(() => applyEditableFormFieldChange(sampleArgs, "0.ratios", "0.1, bad, 0.3")).toThrow(
      /invalid number/i,
    );
    expect(() => applyEditableFormFieldChange(sampleArgs, "3.count", "5")).toThrow(
      /out of bounds/i,
    );
    expect(() => applyEditableFormFieldChange(sampleArgs, "0.unknownProp", "5")).toThrow(
      /does not exist/i,
    );
    expect(() => applyEditableFormFieldChange(sampleArgs, "0.__proto__", "x")).toThrow(
      /unsafe/i,
    );
  });
});
