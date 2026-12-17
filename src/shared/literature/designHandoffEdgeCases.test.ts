import { afterEach, describe, expect, it, vi } from "vitest";
import { generateDesignPlan } from "../unified-skills/doe-engine.js";
import {
  ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT,
  buildDesignHandoffFromConditions,
  consumeLiteratureDesignHandoff,
  extractReactionConditionsFromSources,
  requestLiteratureDesignHandoff,
  type ConditionExtractionSourceInput,
  type LiteratureDesignHandoffPayload,
} from "./designHandoff.js";
import type { ExtractedReactionConditionRow } from "./publicLookupTypes.js";

const SESSION_STORAGE_KEY = "illuminate:pending-literature-design-handoff";

/**
 * Mirrors the exact UI table display fallback contract in PaperLookupWorkspace
 * and DesignWorkspace: unmentioned fields must stay `undefined` so they render
 * deterministically as `—` with zero fabricated numbers or labels.
 */
function formatConditionRowDisplayCells(row: ExtractedReactionConditionRow) {
  return {
    catalystAndLoading:
      [row.catalyst, row.catalystLoading].filter(Boolean).join(" · ") || "—",
    solvent: row.solvent ?? "—",
    temperature: row.temperatureRaw ?? "—",
    time: row.timeRaw ?? "—",
    lightOrOxidant: row.lightOrOxidant ?? "—",
    analyticalMethod: row.analyticalMethod ?? "—",
    yieldOrSelectivity: row.yieldOrSelectivity ?? "—",
    evidenceSnippet: row.evidenceSnippet || "—",
  };
}

function createMockWindowEnvironment(options?: {
  readonly throwOnSetItem?: boolean;
}) {
  const store = new Map<string, string>();
  const dispatchedEvents: CustomEvent<LiteratureDesignHandoffPayload>[] = [];

  const sessionStorage = {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (options?.throwOnSetItem) {
        throw new Error("QuotaExceededError");
      }
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };

  const mockWindow = {
    sessionStorage,
    dispatchEvent(event: Event): boolean {
      dispatchedEvents.push(
        event as CustomEvent<LiteratureDesignHandoffPayload>,
      );
      return true;
    },
  };

  return { store, sessionStorage, dispatchedEvents, mockWindow };
}

describe("designHandoff edge cases, scientific accuracy & zero-hallucination invariants", () => {
  const hadOriginalWindow = "window" in globalThis;
  const originalWindow = (globalThis as { window?: unknown }).window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (hadOriginalWindow) {
      (globalThis as { window?: unknown }).window = originalWindow;
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
    // Drain any in-memory pending payload between tests
    consumeLiteratureDesignHandoff();
  });

  it("1. rejects analytical detector wavelengths (UV 284 nm, HPLC 254 nm) from becoming photoreaction wavelengths", () => {
    const rows = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "HPLC Quantification of HMF Oxidation Products",
        doi: "10.1021/acscatal.4c00901",
        texts: [
          "The aerobic oxidation of HMF in H2O at 80 °C for 4 h gave 95.2% yield, quantified by HPLC 254 nm with UV 284 nm PDA calibration.",
        ],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Chromatographic Purity Check",
        texts: [
          "Aliquots were diluted in eluent and analyzed on C18 column (HPLC 254 nm, UV 284 nm).",
        ],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Pure Detector Calibration Note Without Reaction Conditions",
        texts: ["Absorbance baseline calibrated at UV 284 nm and 254 nm."],
      },
    ]);

    // Source [#3] has neither reaction parameters nor recognized analytical method tags -> omitted
    expect(rows).toHaveLength(2);

    expect(rows[0]).toMatchObject({
      sourceRef: "[#1]",
      solvent: "H2O",
      temperatureC: 80,
      timeHours: 4,
      analyticalMethod: "HPLC",
      yieldOrSelectivity: "95.2% yield",
    });
    expect(rows[0]?.lightWavelengthNm).toBeUndefined();
    expect(rows[0]?.lightOrOxidant).toBeUndefined();

    expect(rows[1]).toMatchObject({
      sourceRef: "[#2]",
      analyticalMethod: "HPLC",
    });
    expect(rows[1]?.lightWavelengthNm).toBeUndefined();
    expect(rows[1]?.lightOrOxidant).toBeUndefined();
  });

  it("2. extracts 455 nm blue LED photoreaction wavelength even when preceded by analytical UV/HPLC detector wavelengths", () => {
    const rows = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1 p.3]",
        paperTitle: "Visible-Light Photoredox Cross-Coupling",
        texts: [
          "Conversion was tracked by HPLC 254 nm (UV 284 nm, detector at 320 nm, monitored at 365 nm) while irradiating the reaction with a 455 nm blue LED in MeCN under Ar atmosphere at room temperature for 12 h to afford 89% isolated yield.",
        ],
      },
      {
        sourceRef: "[#2 p.6]",
        paperTitle: "Qualitative Blue LEDs Without Explicit Nanometer Number",
        texts: [
          "Photocatalytic coupling over g-C3N4 (5 wt%) in DMF under blue LEDs and N2 atmosphere for 6 h gave 81% yield (UV 365 nm detector, absorbance at 420 nm).",
        ],
      },
    ]);

    expect(rows).toHaveLength(2);

    // 455 nm blue LED is captured while 254/284/320/365 nm analytical wavelengths are skipped
    expect(rows[0]?.lightWavelengthNm).toBe(455);
    expect(rows[0]?.lightOrOxidant).toBe("455 nm · Ar atmosphere");
    expect(rows[0]?.analyticalMethod).toBe("HPLC");
    expect(rows[0]?.temperatureC).toBe(25);
    expect(rows[0]?.timeHours).toBe(12);
    expect(rows[0]?.yieldOrSelectivity).toBe("89% isolated yield");

    // In [#2], UV 365 nm and absorbance at 420 nm are rejected; qualitative blue LEDs is kept without fabricating nm
    expect(rows[1]?.lightWavelengthNm).toBeUndefined();
    expect(rows[1]?.lightOrOxidant).toBe("blue LEDs · N2 atmosphere");
    expect(rows[1]?.catalyst).toBe("g-C3N4");
    expect(rows[1]?.catalystLoading).toBe("5 wt%");
    expect(rows[1]?.catalystLoadingMolPercent).toBeUndefined();
  });

  it("3. preserves undefined for unmentioned or literal '—' fields so table display cells deterministically resolve to '—'", () => {
    const sources: ConditionExtractionSourceInput[] = [
      {
        sourceRef: "[#1]",
        paperTitle: "Partial Prose Mentioning Only Solvent and Yield",
        texts: ["The transformation proceeded smoothly in THF to afford 74% yield."],
      },
      {
        sourceRef: "[#2 p.2]",
        paperTitle: "Screening Table Blank Control Entry With Em-Dashes",
        texts: [
          "Entry 1 (control) | Catalyst: — | Loading: — | Solvent: MeCN | Temp: — | Time: 4 h | Light: — | Detection: — | Yield: —",
        ],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "All Em-Dash Table Skeleton & Whitespace",
        texts: [
          "   \n\t  ",
          "Entry 0 | Catalyst: — | Solvent: — | Temp: — | Time: — | Yield: —",
        ],
      },
    ];

    const rows = extractReactionConditionsFromSources(sources);
    expect(rows).toHaveLength(2);

    const row1 = rows[0]!;
    expect(row1.catalyst).toBeUndefined();
    expect(row1.catalystLoading).toBeUndefined();
    expect(row1.catalystLoadingMolPercent).toBeUndefined();
    expect(row1.temperatureC).toBeUndefined();
    expect(row1.temperatureRaw).toBeUndefined();
    expect(row1.timeHours).toBeUndefined();
    expect(row1.timeRaw).toBeUndefined();
    expect(row1.lightWavelengthNm).toBeUndefined();
    expect(row1.lightOrOxidant).toBeUndefined();
    expect(row1.analyticalMethod).toBeUndefined();
    expect(row1.substrateToProduct).toBeUndefined();

    expect(formatConditionRowDisplayCells(row1)).toMatchObject({
      catalystAndLoading: "—",
      solvent: "THF",
      temperature: "—",
      time: "—",
      lightOrOxidant: "—",
      analyticalMethod: "—",
      yieldOrSelectivity: "74% yield",
    });

    const row2 = rows[1]!;
    expect(formatConditionRowDisplayCells(row2)).toMatchObject({
      catalystAndLoading: "—",
      solvent: "MeCN",
      temperature: "—",
      time: "4 h",
      lightOrOxidant: "—",
      analyticalMethod: "—",
      yieldOrSelectivity: "—",
    });
  });

  it("4. normalizes Kelvin, cryogenic sub-zero Celsius, minute intervals, reflux, and rejects out-of-bounds numbers", () => {
    const rows = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Kelvin and Minute-Range Kinetics",
        texts: [
          "Oxidation of HMF to DFF in EtOH at 353 K for 30–90 min gave 92% conversion.",
        ],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Cryogenic Lithiation",
        texts: [
          "Reaction in THF at -78 °C for 45 min afforded 产率达 91%.",
        ],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Qualitative Reflux and Out-of-Bounds 800 h Guard",
        texts: [
          "Heated under reflux in 1,4-dioxane for 800 h (72% yield).",
        ],
      },
      {
        sourceRef: "[#4]",
        paperTitle: "Out-of-Bounds Cryogenic Celsius Guard",
        texts: [
          "Attempted reaction in DCM at -120 °C gave 12% yield.",
        ],
      },
    ]);

    expect(rows).toHaveLength(4);

    // 353 K -> 79.9 °C; 30-90 min midpoint 60 min -> 1 h
    expect(rows[0]?.temperatureC).toBe(79.9);
    expect(rows[0]?.temperatureRaw).toBe("353 K (79.9 °C)");
    expect(rows[0]?.timeHours).toBe(1);
    expect(rows[0]?.timeRaw).toBe("30–90 min");
    expect(rows[0]?.substrateToProduct).toBe("HMF → DFF");

    // -78 °C valid cryogenic; 45 min -> 0.75 h
    expect(rows[1]?.temperatureC).toBe(-78);
    expect(rows[1]?.timeHours).toBe(0.75);
    expect(rows[1]?.yieldOrSelectivity).toBe("产率达 91%");

    // Qualitative "reflux" sets temperatureRaw without fabricating temperatureC; 800 h rejected (> 720 h)
    expect(rows[2]?.temperatureC).toBeUndefined();
    expect(rows[2]?.temperatureRaw).toBe("reflux");
    expect(rows[2]?.timeHours).toBeUndefined();
    expect(rows[2]?.timeRaw).toBeUndefined();
    expect(rows[2]?.solvent).toBe("1,4-Dioxane");

    // -120 °C is rejected (< -100 °C physical guard)
    expect(rows[3]?.temperatureC).toBeUndefined();
    expect(rows[3]?.temperatureRaw).toBeUndefined();
    expect(rows[3]?.solvent).toBe("DCM");
  });

  it("5. aggregates multi-paper temperature, time, and mol% catalyst loading into min-max continuous DoE ranges", () => {
    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Mild Room-Temp Protocol",
        texts: ["Catalyzed by Pd(OAc)2 (0.5 mol%) in MeCN at room temperature for 30 min giving 70% yield."],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Moderate Kelvin Protocol",
        texts: ["Catalyzed by Pd/C (2.0 mol%) in Toluene at 353 K for 4 h giving 88% yield."],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "High-Temp Range Protocol",
        texts: ["Catalyzed by Au-Pd/TiO2 (4.5 mol%) in DMF at 110–130 °C for 16 h giving 95% yield."],
      },
      {
        sourceRef: "[#4]",
        paperTitle: "Qualitative Reflux Protocol With wt% Loading",
        texts: ["Catalyzed by TiO2 (10 wt%) in H2O under reflux giving 64% conversion."],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-multi-range",
      topicQuery: "多文献反应窗口聚合",
      conditions,
    });

    expect(handoff.sourcePaperRefs).toEqual(["[#1]", "[#2]", "[#3]", "[#4]"]);
    const factors = handoff.requestDraft.factors;

    expect(factors.find((f) => f.key === "temperature")).toMatchObject({
      kind: "continuous",
      unit: "°C",
      min: 25,
      max: 120,
      numLevels: 3,
    });
    expect(factors.find((f) => f.key === "time")).toMatchObject({
      kind: "continuous",
      unit: "h",
      min: 0.5,
      max: 16,
      numLevels: 3,
    });
    // 10 wt% from [#4] must not pollute mol% continuous range [0.5, 4.5]
    expect(factors.find((f) => f.key === "catalyst_loading")).toMatchObject({
      kind: "continuous",
      unit: "mol%",
      min: 0.5,
      max: 4.5,
      numLevels: 2,
    });
    expect(handoff.provenanceNotice).not.toContain("单点报道");

    const plan = generateDesignPlan(handoff.requestDraft);
    expect(plan.rows).toHaveLength(12);
    for (const row of plan.rows) {
      expect(Number(row.factorValues.temperature)).toBeGreaterThanOrEqual(25);
      expect(Number(row.factorValues.temperature)).toBeLessThanOrEqual(120);
      expect(Number(row.factorValues.time)).toBeGreaterThanOrEqual(0.5);
      expect(Number(row.factorValues.time)).toBeLessThanOrEqual(16);
    }
  });

  it("6. expands identical single-point multi-paper temperature and time observations within physical safety floors", () => {
    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Paper A at -10 °C for 30 min",
        texts: ["Using CuI (0.4 mol%) in THF at -10 °C for 30 min gave 80% ee."],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Paper B also at -10 °C for 30 min",
        texts: ["Using CuBr2 (0.4 mol%) in THF at -10 °C for 0.5 h gave 84% ee."],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-single-point",
      topicQuery: "低温不对称催化",
      conditions,
    });

    const tempFactor = handoff.requestDraft.factors.find((f) => f.key === "temperature");
    const timeFactor = handoff.requestDraft.factors.find((f) => f.key === "time");
    const loadingFactor = handoff.requestDraft.factors.find((f) => f.key === "catalyst_loading");

    // -10 - 15 = -25 -> clamped at -20 °C floor; -10 + 15 = 5 °C
    expect(tempFactor).toMatchObject({ min: -20, max: 5 });
    // 0.5 * 0.5 = 0.25 -> clamped at 0.5 h floor; 0.5 * 1.5 = 0.8 h
    expect(timeFactor).toMatchObject({ min: 0.5, max: 0.8 });
    // 0.4 * 0.5 = 0.2 -> clamped at 0.5 mol% floor; 0.4 * 2 = 0.8 mol%
    expect(loadingFactor).toMatchObject({ min: 0.5, max: 0.8 });

    expect(handoff.provenanceNotice).toContain("温度单点报道 -10 °C，草案自动扩展为 -20–5 °C 待确认");
    expect(handoff.provenanceNotice).toContain("反应时间单点报道 0.5 h，草案自动扩展为 0.5–0.8 h 待确认");
  });

  it("7. canonicalizes solvent synonyms, splits mixed-solvent pairs, deduplicates discrete catalysts/solvents, and caps at 5 levels", () => {
    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "MeCN/Water Biphasic",
        texts: ["Catalyzed by Pd(OAc)2 in CH3CN and deionized water at 80 °C (90% yield)."],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Chinese Acetonitrile Duplicate",
        texts: ["Catalyzed by Pd(OAc)2 in 乙腈 at 90 °C (88% yield)."],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "English Acetonitrile/Aqueous Duplicate",
        texts: ["Catalyzed by CuBr2 in aqueous acetonitrile at 70 °C (85% yield)."],
      },
      {
        sourceRef: "[#4]",
        paperTitle: "Toluene Paper",
        texts: ["Catalyzed by FeCl3 in 甲苯 at 100 °C (79% yield)."],
      },
      {
        sourceRef: "[#5]",
        paperTitle: "THF Paper",
        texts: ["Catalyzed by NiCl2 in 四氢呋喃 at 65 °C (82% yield)."],
      },
      {
        sourceRef: "[#6]",
        paperTitle: "DCM Paper",
        texts: ["Catalyzed by RuCl3 in CH2Cl2 at 40 °C (76% yield)."],
      },
      {
        sourceRef: "[#7]",
        paperTitle: "6th Distinct Solvent & Catalyst Overflow Paper",
        texts: ["Catalyzed by CeO2 in DMSO at 110 °C (91% yield)."],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-dedup",
      topicQuery: "离散溶剂与催化剂去重",
      conditions,
    });

    const solventFactor = handoff.requestDraft.factors.find((f) => f.key === "solvent");
    const catalystFactor = handoff.requestDraft.factors.find((f) => f.key === "catalyst_type");

    // "MeCN / H2O", "乙腈", and "aqueous acetonitrile" deduplicate into ["MeCN", "H2O"], capped at 5 total
    expect(solventFactor).toMatchObject({
      kind: "categorical",
      levels: ["MeCN", "H2O", "Toluene", "THF", "DCM"],
    });
    // Pd(OAc)2 appears twice in [#1] and [#2] -> deduplicated once, capped at 5 total
    expect(catalystFactor).toMatchObject({
      kind: "categorical",
      levels: ["Pd(OAc)2", "CuBr2", "FeCl3", "NiCl2", "RuCl3"],
    });
  });

  it("8. demotes single unique solvent/catalyst to fixedConditions and switches DoE method between full_factorial and latin_hypercube", () => {
    const singleSolventCatalystConditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Paper 1",
        texts: ["Reaction over Pd/C in CH3CN at 60 °C for 2 h (80% yield)."],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Paper 2",
        texts: ["Reaction over Pd/C in acetonitrile at 95 °C for 8 h (93% yield)."],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Paper 3",
        texts: ["Reaction over Pd/C in 乙腈 at 75 °C for 5 h (87% yield)."],
      },
    ]);

    const lhsHandoff = buildDesignHandoffFromConditions({
      projectId: "proj-fixed",
      topicQuery: "单一溶剂催化剂固定条件",
      conditions: singleSolventCatalystConditions,
    });

    expect(lhsHandoff.requestDraft.factors.map((f) => f.key)).toEqual(["temperature", "time"]);
    expect(lhsHandoff.requestDraft.fixedConditions).toEqual([
      { key: "solvent", label: "文献基准溶剂", value: "MeCN" },
      { key: "catalyst_type", label: "文献基准催化剂", value: "Pd/C" },
    ]);
    expect(lhsHandoff.requestDraft.method).toBe("latin_hypercube");
    expect(lhsHandoff.requestDraft.sampleCount).toBe(12);

    // <= 3 factors including categorical factor(s) -> full_factorial
    const threeFactorCategorical = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Cat A",
        texts: ["Catalyzed by Pd/C in MeCN at 60 °C (82% yield)."],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Cat B",
        texts: ["Catalyzed by Au/TiO2 in Toluene at 90 °C (94% yield)."],
      },
    ]);

    const factorialHandoff = buildDesignHandoffFromConditions({
      projectId: "proj-factorial",
      topicQuery: "三因子全因子筛选",
      conditions: threeFactorCategorical,
    });

    expect(factorialHandoff.requestDraft.factors.map((f) => f.key)).toEqual([
      "temperature",
      "solvent",
      "catalyst_type",
    ]);
    expect(factorialHandoff.requestDraft.method).toBe("full_factorial");
    expect(factorialHandoff.requestDraft.sampleCount).toBeUndefined();
  });

  it("9. falls back to a clearly flagged review-required 2-factor scaffold when conditions have zero numeric or multi-level factors", () => {
    const qualitativeOnly = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Reflux Paper Section 1",
        texts: ["Stirred in Toluene over Pd/C under reflux and 1 atm O2 (88% yield)."],
      },
      {
        sourceRef: "[#1]",
        paperTitle: "Reflux Paper Section 2 (same sourceRef)",
        texts: ["Repeated in Toluene over Pd/C under reflux (87% yield)."],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "",
      topicQuery: "   ",
      conditions: qualitativeOnly,
    });

    expect(handoff.requestDraft.projectId).toBe("default");
    expect(handoff.title).toBe("文献驱动实验设计 · 文献驱动首轮实验筛选");
    expect(handoff.sourcePaperRefs).toEqual(["[#1]"]);
    expect(handoff.requestDraft.factors).toHaveLength(2);
    expect(handoff.requestDraft.factors[0]?.label).toContain("待核定");
    expect(handoff.requestDraft.factors[1]?.label).toContain("待核定");
    expect(handoff.provenanceNotice).toContain("所选片段未检出明确数值区间，已提供默认双因子骨架请按原文手工核定");
  });

  it("10. enforces latest-payload precedence and single-consumption clearing on in-memory handoff bus", () => {
    const first = buildDesignHandoffFromConditions({
      projectId: "proj-1",
      topicQuery: "First Topic",
      conditions: [],
    });
    const second = buildDesignHandoffFromConditions({
      projectId: "proj-2",
      topicQuery: "Second Overwriting Topic",
      conditions: [],
    });

    requestLiteratureDesignHandoff(first);
    requestLiteratureDesignHandoff(second);

    const consumed = consumeLiteratureDesignHandoff();
    expect(consumed?.requestDraft.projectId).toBe("proj-2");
    expect(consumed?.title).toContain("Second Overwriting Topic");
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
  });

  it("11. dispatches CustomEvent, recovers handoff from window.sessionStorage within 120s TTL, and rejects expired payloads", () => {
    const baseNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);
    const env = createMockWindowEnvironment();
    (globalThis as { window?: unknown }).window = env.mockWindow;

    const payload = buildDesignHandoffFromConditions({
      projectId: "proj-ttl",
      topicQuery: "Photoredox Minisci",
      conditions: [],
    });

    requestLiteratureDesignHandoff(payload);
    expect(env.dispatchedEvents).toHaveLength(1);
    expect(env.dispatchedEvents[0]?.type).toBe(ILLUMINATE_LITERATURE_DESIGN_HANDOFF_EVENT);
    expect(env.dispatchedEvents[0]?.detail).toEqual(payload);
    const savedJson = env.store.get(SESSION_STORAGE_KEY);
    expect(savedJson).toBeDefined();

    // Drain once (clears both in-memory and sessionStorage)
    expect(consumeLiteratureDesignHandoff()?.title).toContain("Photoredox Minisci");
    expect(env.store.has(SESSION_STORAGE_KEY)).toBe(false);

    // Simulate soft reload: in-memory is empty, sessionStorage still holds payload within 119_999 ms
    env.store.set(SESSION_STORAGE_KEY, savedJson!);
    nowSpy.mockReturnValue(baseNow + 119_999);
    const recovered = consumeLiteratureDesignHandoff();
    expect(recovered?.requestDraft.projectId).toBe("proj-ttl");
    expect(env.store.has(SESSION_STORAGE_KEY)).toBe(false);

    // At exact 120_000 ms TTL boundary (Date.now() - createdAt < 120_000 is false) -> rejected & cleaned up
    env.store.set(SESSION_STORAGE_KEY, savedJson!);
    nowSpy.mockReturnValue(baseNow + 120_000);
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
    expect(env.store.has(SESSION_STORAGE_KEY)).toBe(false);
  });

  it("12. degrades gracefully on malformed sessionStorage JSON, missing createdAt, or QuotaExceededError without throwing", () => {
    const normalEnv = createMockWindowEnvironment();
    (globalThis as { window?: unknown }).window = normalEnv.mockWindow;

    normalEnv.store.set(SESSION_STORAGE_KEY, "{corrupted-json");
    expect(() => consumeLiteratureDesignHandoff()).not.toThrow();
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();

    normalEnv.store.set(
      SESSION_STORAGE_KEY,
      JSON.stringify({ title: "Missing Numeric Timestamp" }),
    );
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();

    // QuotaExceededError on setItem must not block CustomEvent dispatch or in-memory consumption
    const quotaEnv = createMockWindowEnvironment({ throwOnSetItem: true });
    (globalThis as { window?: unknown }).window = quotaEnv.mockWindow;

    const payload = buildDesignHandoffFromConditions({
      projectId: "proj-quota",
      topicQuery: "Quota Safe Handoff",
      conditions: [],
    });
    expect(() => requestLiteratureDesignHandoff(payload)).not.toThrow();
    expect(quotaEnv.dispatchedEvents).toHaveLength(1);
    expect(consumeLiteratureDesignHandoff()?.requestDraft.projectId).toBe("proj-quota");
  });
});
