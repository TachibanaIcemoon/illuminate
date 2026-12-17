import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
  ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
  ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
  type CompoundSpectralFingerprint,
  type LiteratureBenchmarkHandoffPayload,
  type LiteratureDrawHandoffPayload,
  type LiteratureSpectrumHandoffPayload,
} from "../../shared/literature/advancedLookupContracts";
import {
  ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
  buildDesignHandoffFromConditions,
  consumeLiteratureDesignHandoff,
  extractReactionConditionsFromSources,
  requestLiteratureDesignHandoff,
  type LiteratureDesignHandoffPayload,
} from "../../shared/literature/designHandoff";
import {
  consumeLiteratureDrawHandoff,
  recognizeChemicalEntitiesInText,
  requestLiteratureDrawHandoff,
} from "../../shared/literature/pdfTableOcsr";
import type { ExtractedReactionConditionRow } from "../../shared/literature/publicLookupTypes";
import {
  consumeLiteratureSpectrumHandoff,
  extractSpectralFingerprintsFromTexts,
  requestLiteratureSpectrumHandoff,
} from "../../shared/literature/siSpectrumFingerprints";
import {
  consumeLiteratureBenchmarkHandoff,
  extractLiteratureSotaPoints,
  requestLiteratureBenchmarkHandoff,
} from "../../shared/literature/sotaBenchmarkDiagnosis";

const STORAGE_KEYS = {
  design: "illuminate:pending-literature-design-handoff",
  draw: "illuminate:pending-literature-draw-handoff",
  spectrum: "illuminate:pending-literature-spectrum-handoff",
  benchmark: "illuminate:pending-literature-benchmark-handoff",
} as const;

const HANDOFF_TTL_MS = 120_000;
const BASE_NOW_MS = 1_765_900_000_000;

interface MockBrowserBusEnv {
  readonly storageMap: Map<string, string>;
  readonly dispatchedEvents: CustomEvent<unknown>[];
  readonly eventTarget: EventTarget;
  readonly windowMock: {
    readonly sessionStorage: Storage;
    readonly addEventListener: EventTarget["addEventListener"];
    readonly removeEventListener: EventTarget["removeEventListener"];
    readonly dispatchEvent: (event: Event) => boolean;
  };
}

function installMockBrowserBusEnv(): MockBrowserBusEnv {
  const storageMap = new Map<string, string>();
  const dispatchedEvents: CustomEvent<unknown>[] = [];
  const eventTarget = new EventTarget();

  const sessionStorageMock: Storage = {
    get length() {
      return storageMap.size;
    },
    clear() {
      storageMap.clear();
    },
    getItem(key: string) {
      return storageMap.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(storageMap.keys())[index] ?? null;
    },
    removeItem(key: string) {
      storageMap.delete(key);
    },
    setItem(key: string, value: string) {
      storageMap.set(key, String(value));
    },
  };

  const windowMock = {
    sessionStorage: sessionStorageMock,
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent(event: Event): boolean {
      dispatchedEvents.push(event as CustomEvent<unknown>);
      return eventTarget.dispatchEvent(event);
    },
  };

  vi.stubGlobal("window", windowMock);
  vi.stubGlobal("sessionStorage", sessionStorageMock);

  return {
    storageMap,
    dispatchedEvents,
    eventTarget,
    windowMock,
  };
}

function drainAllHandoffBuses(): void {
  consumeLiteratureDesignHandoff();
  consumeLiteratureDrawHandoff();
  consumeLiteratureSpectrumHandoff();
  consumeLiteratureBenchmarkHandoff();
}

function createDesignFixture(createdAt: number): LiteratureDesignHandoffPayload {
  const conditions = extractReactionConditionsFromSources([
    {
      sourceRef: "[#1 p.4]",
      paperTitle: "Selective Aerobic Oxidation of HMF to DFF over Au-Pd/TiO2",
      doi: "10.1021/acscatal.5c00101",
      paperId: "paper-hmf-1",
      pageNumber: 4,
      texts: [
        "Oxidation of 5-hydroxymethylfurfural to 2,5-diformylfuran over Au-Pd/TiO2 (2.5 mol%) in MeCN at 70 °C for 3 h under 1 atm O2 gave 94.2% yield by HPLC.",
      ],
    },
    {
      sourceRef: "[#2 p.6]",
      paperTitle: "Solvent Effects in Catalytic HMF Oxidation",
      doi: "10.1016/j.jcat.2025.115432",
      paperId: "paper-hmf-2",
      pageNumber: 6,
      texts: [
        "Reaction in toluene over RuCl3 (5 mol%) at 110 °C for 8 h afforded 88.5% selectivity monitored by GC-MS.",
      ],
    },
  ]);

  const built = buildDesignHandoffFromConditions({
    projectId: "proj-catalysis-01",
    topicQuery: "HMF 选择性氧化制备 DFF",
    conditions,
  });

  return {
    ...built,
    createdAt,
  };
}

function createDrawFixture(createdAt: number): LiteratureDrawHandoffPayload {
  return {
    label: "5-Hydroxymethylfurfural (HMF) → 2,5-Diformylfuran (DFF)",
    smiles: "OCC1=CC=C(C=O)O1",
    reactionSmiles: "OCC1=CC=C(C=O)O1>>O=CC1=CC=C(C=O)O1",
    molecularFormula: "C6H6O3",
    sourceRef: "[#1 Table 2 p.3]",
    paperTitle: "Selective Aerobic Oxidation of HMF to DFF over Au-Pd/TiO2",
    createdAt,
  };
}

function createSpectrumFixture(
  createdAt: number,
): LiteratureSpectrumHandoffPayload {
  const fingerprints: CompoundSpectralFingerprint[] =
    extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#1 SI p.S8]",
        paperId: "paper-hmf-1",
        paperTitle: "Selective Aerobic Oxidation of HMF to DFF — SI",
        pageNumber: 8,
        text: [
          "2,5-Diformylfuran (DFF): White crystalline solid.",
          "1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H).",
          "13C NMR (101 MHz, CDCl3) δ 179.2, 154.3, 119.3.",
          "HRMS (ESI) m/z: [M + H]+ calcd for C6H5O3 125.0233; found 125.0235.",
          "IR (ATR): νmax = 3120, 1682, 1518 cm-1.",
          "HPLC (C18, MeCN/H2O = 30:70, UV 284 nm): tR = 6.42 min.",
        ].join("\n"),
      },
    ]);

  return {
    projectId: "proj-catalysis-01",
    fingerprints,
    sourceSummary: "提取自 1 篇文献补充材料 ([p.S8])",
    createdAt,
  };
}

function createBenchmarkFixture(
  createdAt: number,
): LiteratureBenchmarkHandoffPayload {
  const rows: ExtractedReactionConditionRow[] = [
    {
      sourceRef: "[#1 p.4]",
      paperTitle: "Selective Aerobic Oxidation of HMF to DFF over Au-Pd/TiO2",
      doi: "10.1021/acscatal.5c00101",
      catalyst: "Au-Pd/TiO2",
      solvent: "MeCN",
      temperatureC: 80,
      timeHours: 4,
      yieldOrSelectivity: "94.2% yield, 98.1% selectivity",
      evidenceSnippet: "94.2% yield and 98.1% selectivity at 80 °C for 4 h.",
    },
    {
      sourceRef: "[#2 p.6]",
      paperTitle: "Solvent Effects in Catalytic HMF Oxidation",
      doi: "10.1016/j.jcat.2025.115432",
      catalyst: "Ru/CeO2",
      solvent: "Toluene",
      temperatureC: 100,
      timeHours: 6,
      yieldOrSelectivity: "89.5% yield",
      evidenceSnippet: "Afforded 89.5% yield over Ru/CeO2 in toluene.",
    },
  ];

  return {
    projectId: "proj-catalysis-01",
    topicQuery: "HMF aerobic oxidation to DFF",
    sotaPoints: extractLiteratureSotaPoints(rows),
    createdAt,
  };
}

describe("Cross-Module Literature Handoff Buses (/design, /draw, /spectrum, /optimization)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    drainAllHandoffBuses();
  });

  afterEach(() => {
    drainAllHandoffBuses();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("1. dispatches typed CustomEvents and enforces single-consumption clearing across all 4 handoff buses", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { storageMap, windowMock } = installMockBrowserBusEnv();

    // Cold consumption before any request must return undefined across all 4 buses
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();

    const observedEvents: Array<{ type: string; detail: unknown }> = [];
    for (const eventName of [
      ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
      ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
      ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
      ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
    ]) {
      windowMock.addEventListener(eventName, (evt: Event) => {
        observedEvents.push({
          type: evt.type,
          detail: (evt as CustomEvent<unknown>).detail,
        });
      });
    }

    const designPayload = createDesignFixture(BASE_NOW_MS);
    const drawPayload = createDrawFixture(BASE_NOW_MS);
    const spectrumPayload = createSpectrumFixture(BASE_NOW_MS);
    const benchmarkPayload = createBenchmarkFixture(BASE_NOW_MS);

    // 1) Design bus
    requestLiteratureDesignHandoff(designPayload);
    expect(storageMap.has(STORAGE_KEYS.design)).toBe(true);
    expect(consumeLiteratureDesignHandoff()).toEqual(designPayload);
    expect(storageMap.has(STORAGE_KEYS.design)).toBe(false);
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();

    // 2) Draw bus
    requestLiteratureDrawHandoff(drawPayload);
    expect(storageMap.has(STORAGE_KEYS.draw)).toBe(true);
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(storageMap.has(STORAGE_KEYS.draw)).toBe(false);
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();

    // 3) Spectrum bus
    requestLiteratureSpectrumHandoff(spectrumPayload);
    expect(storageMap.has(STORAGE_KEYS.spectrum)).toBe(true);
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(storageMap.has(STORAGE_KEYS.spectrum)).toBe(false);
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();

    // 4) Benchmark bus
    requestLiteratureBenchmarkHandoff(benchmarkPayload);
    expect(storageMap.has(STORAGE_KEYS.benchmark)).toBe(true);
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);
    expect(storageMap.has(STORAGE_KEYS.benchmark)).toBe(false);
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();

    expect(observedEvents).toEqual([
      {
        type: ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
        detail: designPayload,
      },
      {
        type: ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
        detail: drawPayload,
      },
      {
        type: ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
        detail: spectrumPayload,
      },
      {
        type: ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
        detail: benchmarkPayload,
      },
    ]);
  });

  it("2. maintains strict channel isolation when all 4 cross-module buses hold pending payloads simultaneously", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { storageMap } = installMockBrowserBusEnv();

    const designPayload = createDesignFixture(BASE_NOW_MS);
    const drawPayload = createDrawFixture(BASE_NOW_MS);
    const spectrumPayload = createSpectrumFixture(BASE_NOW_MS);
    const benchmarkPayload = createBenchmarkFixture(BASE_NOW_MS);

    requestLiteratureDesignHandoff(designPayload);
    requestLiteratureDrawHandoff(drawPayload);
    requestLiteratureSpectrumHandoff(spectrumPayload);
    requestLiteratureBenchmarkHandoff(benchmarkPayload);

    expect(storageMap.size).toBe(4);

    // Consuming Draw leaves Design, Spectrum, and Benchmark intact
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(3);
    expect(storageMap.has(STORAGE_KEYS.draw)).toBe(false);

    // Consuming Benchmark leaves Design and Spectrum intact
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(2);
    expect(storageMap.has(STORAGE_KEYS.benchmark)).toBe(false);

    // Consuming Design leaves Spectrum intact
    expect(consumeLiteratureDesignHandoff()).toEqual(designPayload);
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(1);
    expect(storageMap.has(STORAGE_KEYS.spectrum)).toBe(true);

    // Consuming Spectrum empties the final bus
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(0);
  });

  it("3. recovers pending payloads from sessionStorage across simulated route reloads and purges storage on first read", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { storageMap } = installMockBrowserBusEnv();

    const designPayload = createDesignFixture(BASE_NOW_MS);
    const drawPayload = createDrawFixture(BASE_NOW_MS);
    const spectrumPayload = createSpectrumFixture(BASE_NOW_MS);
    const benchmarkPayload = createBenchmarkFixture(BASE_NOW_MS);

    // Populate ONLY sessionStorage (simulating cold module memory after navigation / reload)
    storageMap.set(STORAGE_KEYS.design, JSON.stringify(designPayload));
    storageMap.set(STORAGE_KEYS.draw, JSON.stringify(drawPayload));
    storageMap.set(STORAGE_KEYS.spectrum, JSON.stringify(spectrumPayload));
    storageMap.set(STORAGE_KEYS.benchmark, JSON.stringify(benchmarkPayload));

    expect(consumeLiteratureDesignHandoff()).toEqual(designPayload);
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);

    expect(storageMap.size).toBe(0);

    // Second consume after sessionStorage hydration returns undefined
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
  });

  it("4. enforces the 120,000 ms TTL boundary (119,999 ms fresh vs 120,000 ms expired) via mocked Date.now() on sessionStorage hydration for all 4 buses", () => {
    let currentNow = BASE_NOW_MS;
    vi.spyOn(Date, "now").mockImplementation(() => currentNow);
    const { storageMap } = installMockBrowserBusEnv();

    const designPayload = createDesignFixture(BASE_NOW_MS);
    const drawPayload = createDrawFixture(BASE_NOW_MS);
    const spectrumPayload = createSpectrumFixture(BASE_NOW_MS);
    const benchmarkPayload = createBenchmarkFixture(BASE_NOW_MS);

    // Case A: 119,999 ms elapsed (1 ms inside 120s TTL window) -> all 4 succeed
    storageMap.set(STORAGE_KEYS.design, JSON.stringify(designPayload));
    storageMap.set(STORAGE_KEYS.draw, JSON.stringify(drawPayload));
    storageMap.set(STORAGE_KEYS.spectrum, JSON.stringify(spectrumPayload));
    storageMap.set(STORAGE_KEYS.benchmark, JSON.stringify(benchmarkPayload));

    currentNow = BASE_NOW_MS + HANDOFF_TTL_MS - 1;
    expect(consumeLiteratureDesignHandoff()).toEqual(designPayload);
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);

    // Case B: Exactly 120,000 ms elapsed (strict `< 120_000` cutoff) -> all 4 expire and clean up storage
    storageMap.set(STORAGE_KEYS.design, JSON.stringify(designPayload));
    storageMap.set(STORAGE_KEYS.draw, JSON.stringify(drawPayload));
    storageMap.set(STORAGE_KEYS.spectrum, JSON.stringify(spectrumPayload));
    storageMap.set(STORAGE_KEYS.benchmark, JSON.stringify(benchmarkPayload));

    currentNow = BASE_NOW_MS + HANDOFF_TTL_MS;
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(0);

    // Case C: 300,000 ms elapsed (5 minutes stale) -> all 4 expire cleanly
    storageMap.set(STORAGE_KEYS.design, JSON.stringify(designPayload));
    storageMap.set(STORAGE_KEYS.draw, JSON.stringify(drawPayload));
    storageMap.set(STORAGE_KEYS.spectrum, JSON.stringify(spectrumPayload));
    storageMap.set(STORAGE_KEYS.benchmark, JSON.stringify(benchmarkPayload));

    currentNow = BASE_NOW_MS + 300_000;
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(0);
  });

  it("5. expires stale in-memory pending payloads via mocked Date.now() for draw, spectrum, and benchmark buses", () => {
    let currentNow = BASE_NOW_MS;
    vi.spyOn(Date, "now").mockImplementation(() => currentNow);
    const { storageMap } = installMockBrowserBusEnv();

    const drawPayload = createDrawFixture(BASE_NOW_MS);
    const spectrumPayload = createSpectrumFixture(BASE_NOW_MS);
    const benchmarkPayload = createBenchmarkFixture(BASE_NOW_MS);

    // Within TTL (t + 119,999 ms) in-memory payloads remain consumable
    requestLiteratureDrawHandoff(drawPayload);
    requestLiteratureSpectrumHandoff(spectrumPayload);
    requestLiteratureBenchmarkHandoff(benchmarkPayload);

    currentNow = BASE_NOW_MS + HANDOFF_TTL_MS - 1;
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);

    // At or past TTL (t + 120,000 ms) in-memory + sessionStorage payloads both expire
    currentNow = BASE_NOW_MS;
    requestLiteratureDrawHandoff(drawPayload);
    requestLiteratureSpectrumHandoff(spectrumPayload);
    requestLiteratureBenchmarkHandoff(benchmarkPayload);

    currentNow = BASE_NOW_MS + HANDOFF_TTL_MS;
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(0);
  });

  it("6. applies last-write-wins overwrite semantics on rapid back-to-back handoff requests while still clearing on single consume", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { dispatchedEvents, storageMap } = installMockBrowserBusEnv();

    const firstDraw = createDrawFixture(BASE_NOW_MS);
    const secondDraw: LiteratureDrawHandoffPayload = {
      label: "2,5-Furandicarboxylic acid (FDCA)",
      smiles: "OC(=O)C1=CC=C(C(=O)O)O1",
      molecularFormula: "C6H4O5",
      sourceRef: "[#3 p.5]",
      paperTitle: "Complete Oxidation of HMF to FDCA",
      createdAt: BASE_NOW_MS + 500,
    };

    requestLiteratureDrawHandoff(firstDraw);
    requestLiteratureDrawHandoff(secondDraw);

    const firstBench = createBenchmarkFixture(BASE_NOW_MS);
    const secondBench: LiteratureBenchmarkHandoffPayload = {
      projectId: "proj-catalysis-02",
      topicQuery: "FDCA alkaline electro-oxidation",
      sotaPoints: [
        {
          id: "lit-sota-override",
          sourceRef: "[#3 p.5]",
          paperTitle: "Complete Oxidation of HMF to FDCA",
          yieldPercent: 99.1,
          selectivityPercent: 99.5,
        },
      ],
      createdAt: BASE_NOW_MS + 800,
    };

    requestLiteratureBenchmarkHandoff(firstBench);
    requestLiteratureBenchmarkHandoff(secondBench);

    expect(dispatchedEvents).toHaveLength(4);
    expect(consumeLiteratureDrawHandoff()).toEqual(secondDraw);
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(secondBench);
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
    expect(storageMap.size).toBe(0);
  });

  it("7. preserves grounded DesignPlanRequest factors, fixedConditions, provenance refs, and zero-hallucination absences in design handoff payloads", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { storageMap } = installMockBrowserBusEnv();

    const designPayload = createDesignFixture(BASE_NOW_MS);
    requestLiteratureDesignHandoff(designPayload);

    // Simulate cold reload by draining in-memory state after snapshotting raw sessionStorage
    const persistedJson = storageMap.get(STORAGE_KEYS.design)!;
    expect(persistedJson).toBeTruthy();
    consumeLiteratureDesignHandoff();
    storageMap.set(STORAGE_KEYS.design, persistedJson);

    const hydrated = consumeLiteratureDesignHandoff();
    expect(hydrated).toBeDefined();
    expect(hydrated).toEqual(designPayload);
    expect(hydrated!.createdAt).toBe(BASE_NOW_MS);
    expect(hydrated!.sourcePaperRefs).toEqual(["[#1 p.4]", "[#2 p.6]"]);
    expect(hydrated!.requestDraft.projectId).toBe("proj-catalysis-01");

    const tempFactor = hydrated!.requestDraft.factors.find(
      (f) => f.key === "temperature",
    );
    const timeFactor = hydrated!.requestDraft.factors.find(
      (f) => f.key === "time",
    );
    const loadingFactor = hydrated!.requestDraft.factors.find(
      (f) => f.key === "catalyst_loading",
    );
    const solventFactor = hydrated!.requestDraft.factors.find(
      (f) => f.key === "solvent",
    );

    expect(tempFactor).toMatchObject({
      kind: "continuous",
      min: 70,
      max: 110,
      unit: "°C",
    });
    expect(timeFactor).toMatchObject({
      kind: "continuous",
      min: 3,
      max: 8,
      unit: "h",
    });
    expect(loadingFactor).toMatchObject({
      kind: "continuous",
      min: 2.5,
      max: 5,
      unit: "mol%",
    });
    expect(solventFactor).toMatchObject({
      kind: "categorical",
      levels: ["MeCN", "Toluene"],
    });

    // Zero-hallucination check: neither source mentioned irradiation wavelength (nm)
    expect(
      hydrated!.extractedConditions.every(
        (row) => row.lightWavelengthNm === undefined,
      ),
    ).toBe(true);
  });

  it("8. preserves stereochemical SMILES, reactionSmiles (>>), molecular formulas, and provenance citations in draw handoff payloads", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    installMockBrowserBusEnv();

    const entities = recognizeChemicalEntitiesInText(
      "Selective isomerization of maleic acid to fumaric acid alongside L-proline catalyst.",
      7,
    );
    const maleic = entities.find((e) => e.canonicalName === "Maleic acid");
    const fumaric = entities.find((e) => e.canonicalName === "Fumaric acid");
    expect(maleic?.smiles).toBe("OC(=O)/C=C\\C(=O)O");
    expect(fumaric?.smiles).toBe("OC(=O)/C=C/C(=O)O");

    const stereoDrawPayload: LiteratureDrawHandoffPayload = {
      label: `${maleic!.canonicalName} → ${fumaric!.canonicalName} (Z/E Alkene Isomerization)`,
      smiles: maleic!.smiles,
      reactionSmiles: `${maleic!.smiles}>>${fumaric!.smiles}`,
      molecularFormula: maleic!.molecularFormula,
      sourceRef: "[#4 Scheme 1 p.7]",
      paperTitle: "Stereoselective Cis-Trans Isomerization of Butenedioic Acids",
      createdAt: BASE_NOW_MS,
    };

    requestLiteratureDrawHandoff(stereoDrawPayload);
    const consumed = consumeLiteratureDrawHandoff();

    // Backslashes in cis-alkene SMILES (`\C`) and `>>` reaction delimiter must survive JSON serialization intact
    expect(consumed).toEqual(stereoDrawPayload);
    expect(consumed?.smiles).toBe("OC(=O)/C=C\\C(=O)O");
    expect(consumed?.reactionSmiles).toBe(
      "OC(=O)/C=C\\C(=O)O>>OC(=O)/C=C/C(=O)O",
    );
    expect(consumed?.molecularFormula).toBe("C4H4O4");
  });

  it("9. preserves multi-modal SI spectral fingerprints (1H/13C NMR, HRMS, IR, chiral HPLC) without fabricating missing modalities in spectrum handoff payloads", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { storageMap } = installMockBrowserBusEnv();

    // Include one complete 5-modality compound and one 1H-NMR-only compound to verify zero fabrication
    const partialFingerprints = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "[#1 SI p.S8]",
        paperId: "paper-hmf-1",
        paperTitle: "Selective Aerobic Oxidation of HMF to DFF — SI",
        pageNumber: 8,
        text: [
          "2,5-Diformylfuran (DFF): 1H NMR (400 MHz, CDCl3) δ 9.86 (s, 2H), 7.33 (s, 2H); 13C NMR (101 MHz, CDCl3) δ 179.2, 154.3, 119.3; HRMS (ESI) m/z: [M + H]+ calcd for C6H5O3 125.0233, found 125.0235; IR (ATR): νmax = 3120, 1682, 1518 cm-1; Chiral HPLC (Chiralpak AD-H, UV 254 nm): tR = 6.42 min (98.4% ee).",
          "",
          "Compound 3b: 1H NMR (500 MHz, DMSO-d6) δ 8.12 (d, J = 8.4 Hz, 2H), 7.54 (d, J = 8.4 Hz, 2H).",
        ].join("\n"),
      },
    ]);

    expect(partialFingerprints).toHaveLength(2);

    const payload: LiteratureSpectrumHandoffPayload = {
      projectId: "proj-spectrum-fidelity",
      fingerprints: partialFingerprints,
      sourceSummary: "2 个化合物表征指纹 ([p.S8])",
      createdAt: BASE_NOW_MS,
    };

    requestLiteratureSpectrumHandoff(payload);
    const rawJson = storageMap.get(STORAGE_KEYS.spectrum)!;
    consumeLiteratureSpectrumHandoff();
    storageMap.set(STORAGE_KEYS.spectrum, rawJson);

    const hydrated = consumeLiteratureSpectrumHandoff();
    expect(hydrated).toEqual(payload);

    const [dff, compound3b] = hydrated!.fingerprints;
    expect(dff.smiles).toBe("O=CC1=CC=C(C=O)O1");
    expect(dff.h1Nmr?.frequencyMhz).toBe(400);
    expect(dff.h1Nmr?.shifts).toHaveLength(2);
    expect(dff.c13Nmr?.shiftsPpm).toEqual([179.2, 154.3, 119.3]);
    expect(dff.hrms?.calcMz).toBeCloseTo(125.0233, 4);
    expect(dff.hrms?.foundMz).toBeCloseTo(125.0235, 4);
    expect(dff.irCm1).toEqual([3120, 1682, 1518]);
    expect(dff.hplcRetention?.retentionTimeMin).toBeCloseTo(6.42, 2);
    expect(dff.hplcRetention?.eePercent).toBeCloseTo(98.4, 1);

    // Zero-hallucination invariant: unknown Compound 3b has no fabricated SMILES, 13C, HRMS, IR, or HPLC
    expect(compound3b.smiles).toBeUndefined();
    expect(compound3b.h1Nmr?.shifts[0]?.couplingHz).toEqual([8.4]);
    expect(compound3b.c13Nmr).toBeUndefined();
    expect(compound3b.hrms).toBeUndefined();
    expect(compound3b.irCm1).toBeUndefined();
    expect(compound3b.hplcRetention).toBeUndefined();
  });

  it("10. preserves grounded SOTA benchmark points and excludes percentage-free qualitative rows in benchmark handoff payloads", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    installMockBrowserBusEnv();

    const mixedRows: ExtractedReactionConditionRow[] = [
      {
        sourceRef: "[#1 p.4]",
        paperTitle: "High-Efficiency Au-Pd HMF Oxidation",
        doi: "10.1021/acscatal.5c00101",
        catalyst: "Au-Pd/TiO2",
        solvent: "MeCN",
        temperatureC: 80,
        timeHours: 4,
        yieldOrSelectivity: "96.5% yield, 99.0% selectivity",
        evidenceSnippet: "Gave 96.5% yield and 99.0% selectivity.",
      },
      {
        sourceRef: "[#2 p.2]",
        paperTitle: "Qualitative Mechanistic Note Without Numeric Percent",
        catalyst: "TEMPO",
        solvent: "H2O",
        temperatureC: 25,
        yieldOrSelectivity: "high conversion observed qualitatively",
        evidenceSnippet: "High conversion observed qualitatively at r.t.",
      },
      {
        sourceRef: "[#3 p.5]",
        paperTitle: "Out-of-Range OCR Artifact Paper",
        yieldOrSelectivity: "145% yield",
        evidenceSnippet: "OCR typo 145% yield.",
      },
    ];

    const sotaPoints = extractLiteratureSotaPoints(mixedRows);
    expect(sotaPoints).toHaveLength(1);

    const payload: LiteratureBenchmarkHandoffPayload = {
      projectId: "proj-sota-guard",
      topicQuery: "HMF oxidation SOTA",
      sotaPoints,
      createdAt: BASE_NOW_MS,
    };

    requestLiteratureBenchmarkHandoff(payload);
    const consumed = consumeLiteratureBenchmarkHandoff();

    expect(consumed).toEqual(payload);
    expect(consumed?.sotaPoints).toEqual([
      {
        id: "lit-sota-1",
        sourceRef: "[#1 p.4]",
        paperTitle: "High-Efficiency Au-Pd HMF Oxidation",
        doi: "10.1021/acscatal.5c00101",
        catalyst: "Au-Pd/TiO2",
        solvent: "MeCN",
        temperatureC: 80,
        timeHours: 4,
        yieldPercent: 96.5,
        selectivityPercent: 99,
      },
    ]);
  });

  it("11. fails soft without throwing and scrubs poisoned keys when sessionStorage contains malformed JSON or adversarial createdAt values", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);
    const { storageMap } = installMockBrowserBusEnv();

    const adversarialPayloads = [
      "{truncated-json-payload",
      "null",
      "42",
      JSON.stringify({ label: "missing createdAt" }),
      JSON.stringify({ createdAt: "2026-12-17T00:00:00Z" }),
      JSON.stringify({ createdAt: null }),
    ];

    for (const badRaw of adversarialPayloads) {
      storageMap.set(STORAGE_KEYS.design, badRaw);
      storageMap.set(STORAGE_KEYS.draw, badRaw);
      storageMap.set(STORAGE_KEYS.spectrum, badRaw);
      storageMap.set(STORAGE_KEYS.benchmark, badRaw);

      expect(consumeLiteratureDesignHandoff()).toBeUndefined();
      expect(consumeLiteratureDrawHandoff()).toBeUndefined();
      expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
      expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();

      // Every poisoned sessionStorage entry is removed on read
      expect(storageMap.size).toBe(0);
    }

    // Also verify non-finite in-memory timestamps (`NaN`, `Infinity`) are rejected on finite-checked buses
    requestLiteratureDrawHandoff(createDrawFixture(Number.NaN));
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();

    requestLiteratureBenchmarkHandoff(
      createBenchmarkFixture(Number.NEGATIVE_INFINITY),
    );
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
  });

  it("12. degrades gracefully to in-memory single-consumption bus under headless Node (window undefined) or throwing sessionStorage QuotaExceededError", () => {
    vi.spyOn(Date, "now").mockReturnValue(BASE_NOW_MS);

    // Phase A: Pure headless Node (no window, no sessionStorage)
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("sessionStorage", undefined);

    const designPayload = createDesignFixture(BASE_NOW_MS);
    const drawPayload = createDrawFixture(BASE_NOW_MS);
    const spectrumPayload = createSpectrumFixture(BASE_NOW_MS);
    const benchmarkPayload = createBenchmarkFixture(BASE_NOW_MS);

    expect(() => requestLiteratureDesignHandoff(designPayload)).not.toThrow();
    expect(() => requestLiteratureDrawHandoff(drawPayload)).not.toThrow();
    expect(() =>
      requestLiteratureSpectrumHandoff(spectrumPayload),
    ).not.toThrow();
    expect(() =>
      requestLiteratureBenchmarkHandoff(benchmarkPayload),
    ).not.toThrow();

    expect(consumeLiteratureDesignHandoff()).toEqual(designPayload);
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);

    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();

    // Phase B: Restricted browser context where sessionStorage throws QuotaExceededError / SecurityError
    const dispatchedTypes: string[] = [];
    const throwingStorage = {
      getItem(): string | null {
        throw new Error("SecurityError: sessionStorage blocked");
      },
      setItem(): void {
        throw new Error("QuotaExceededError: sessionStorage quota exceeded");
      },
      removeItem(): void {
        throw new Error("SecurityError: sessionStorage blocked");
      },
    };
    vi.stubGlobal("window", {
      sessionStorage: throwingStorage,
      dispatchEvent(ev: Event): boolean {
        dispatchedTypes.push(ev.type);
        return true;
      },
    });
    vi.stubGlobal("sessionStorage", throwingStorage);

    requestLiteratureDesignHandoff(designPayload);
    requestLiteratureDrawHandoff(drawPayload);
    requestLiteratureSpectrumHandoff(spectrumPayload);
    requestLiteratureBenchmarkHandoff(benchmarkPayload);

    expect(dispatchedTypes).toEqual([
      ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
      ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
      ILLUMINATE_LITERATURE_SPECTRUM_HANDOFF_EVENT,
      ILLUMINATE_LITERATURE_BENCHMARK_HANDOFF_EVENT,
    ]);

    expect(consumeLiteratureDesignHandoff()).toEqual(designPayload);
    expect(consumeLiteratureDrawHandoff()).toEqual(drawPayload);
    expect(consumeLiteratureSpectrumHandoff()).toEqual(spectrumPayload);
    expect(consumeLiteratureBenchmarkHandoff()).toEqual(benchmarkPayload);

    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    expect(consumeLiteratureSpectrumHandoff()).toBeUndefined();
    expect(consumeLiteratureBenchmarkHandoff()).toBeUndefined();
  });
});
