import { describe, expect, it, vi } from "vitest";
import { generateDesignPlan } from "../unified-skills/doe-engine.js";
import {
  LITERATURE_DESIGN_HANDOFF_EVENT,
  buildDesignHandoffFromConditions,
  buildMultiComponentFormulationBrief,
  consumeLiteratureDesignHandoff,
  extractReactionConditionsFromSources,
  formatExperimentalProtocolCardMarkdown,
  peekLiteratureDesignHandoff,
  requestLiteratureDesignHandoff,
} from "./designHandoff.js";

async function loadDynamicModule<T>(specifier: string): Promise<T> {
  return (await import(specifier)) as T;
}

describe("Literature -> Experiment Design (/design) condition extractor & handoff", () => {
  it("extracts grounded reaction conditions without fabricating missing fields", () => {
    const rows = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Aerobic Oxidation of HMF over Au-Pd/TiO2",
        doi: "10.1021/acscatal.3c00123",
        texts: [
          "The aerobic oxidation of 5-hydroxymethylfurfural to FDCA was carried out over Au-Pd/TiO2 (2.5 mol%) in H2O at 80 °C for 4 h under 1 atm O2. HPLC analysis (UV 284 nm) confirmed 96.4% yield.",
        ],
      },
      {
        sourceRef: "[#2 p.5]",
        paperTitle: "Copper-TEMPO Oxidation in Organic Solvents",
        paperId: "paper-2",
        pageNumber: 5,
        texts: [
          "Reaction of HMF using CuBr2 (5 mol%) in MeCN at 60 °C for 8 h afforded 91% conversion determined by 1H NMR.",
        ],
      },
      {
        sourceRef: "[#3]",
        paperTitle: "Pure Theoretical Review Without Experimental Numbers",
        texts: ["This perspective discusses future policy directions in biorefineries."],
      },
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      sourceRef: "[#1]",
      catalyst: "Au-Pd/TiO2",
      catalystLoading: "2.5 mol%",
      catalystLoadingMolPercent: 2.5,
      solvent: "H2O",
      temperatureC: 80,
      timeHours: 4,
      analyticalMethod: "HPLC",
      yieldOrSelectivity: "96.4% yield",
    });
    expect(rows[0].lightWavelengthNm).toBeUndefined();
    expect(rows[0].lightOrOxidant).toBe("1 atm O2");
    expect(rows[1]).toMatchObject({
      sourceRef: "[#2 p.5]",
      catalyst: "CuBr2",
      catalystLoadingMolPercent: 5,
      solvent: "MeCN",
      temperatureC: 60,
      timeHours: 8,
      analyticalMethod: "NMR",
      yieldOrSelectivity: "91% conversion",
    });
  });

  it("aggregates multi-paper conditions into a valid DoE DesignPlanRequest consumable by generateDesignPlan", () => {
    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Paper A",
        texts: ["Catalyzed by Pd/C (1.5 mol%) in Toluene at 70 °C for 3 h giving 88% yield."],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Paper B",
        texts: ["Catalyzed by Au/TiO2 (5 mol%) in MeCN at 110 °C for 10 h giving 94% yield."],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-hmf",
      topicQuery: "HMF 选择性氧化",
      conditions,
    });

    expect(handoff.sourcePaperRefs).toEqual(["[#1]", "[#2]"]);
    const tempFactor = handoff.requestDraft.factors.find((f) => f.key === "temperature");
    const timeFactor = handoff.requestDraft.factors.find((f) => f.key === "time");
    const solventFactor = handoff.requestDraft.factors.find((f) => f.key === "solvent");
    expect(tempFactor).toMatchObject({ kind: "continuous", min: 70, max: 110, unit: "°C" });
    expect(timeFactor).toMatchObject({ kind: "continuous", min: 3, max: 10, unit: "h" });
    expect(solventFactor?.levels).toEqual(["Toluene", "MeCN"]);

    // Verify full compatibility with the real DoE engine!
    const generated = generateDesignPlan(handoff.requestDraft);
    expect(generated.rows.length).toBeGreaterThan(0);
    expect(generated.sopMarkdown).toContain("反应温度");

    requestLiteratureDesignHandoff(handoff);
    const consumed = consumeLiteratureDesignHandoff();
    expect(consumed?.title).toContain("HMF 选择性氧化");
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();
  });

  it("formats selected PDF experimental paragraphs into structured protocol stoichiometry cards", () => {
    const card = formatExperimentalProtocolCardMarkdown({
      rawText:
        "HMF (1.0 mmol, 126 mg) and Pd/C (5 mol%, 10 mg) were stirred in MeCN (5 mL) at 85 °C for 6 h under 1 atm O2 to afford DFF in 93% yield.",
      paperTitle: "Selective Aerobic Oxidation of HMF",
      pageNumber: 4,
    });
    expect(card).toContain("实验步骤摘录卡");
    expect(card).toContain("[p.4]");
    expect(card).toContain("85 °C");
    expect(card).toContain("6 h");
    expect(card).toContain("1.0 mmol, 126 mg");
  });

  it("builds a v0.31.1 formulation.ts-parseable multi-component brief for single-catalyst multi-reagent systems", async () => {
    const { readComponents, amountBindings } = await loadDynamicModule<{
      readComponents: (raw: string) => Array<{ name: string; role: string }>;
      amountBindings: (
        text: string,
        components?: unknown,
      ) => Map<string, Record<string, unknown>>;
    }>("../../renderer/research/formulation.js");
    const { validateBrief } = await loadDynamicModule<{
      validateBrief: (draft: {
        text: string;
        count: number;
        metric: string;
        source: "input" | "model";
      }) => unknown[];
    }>("../../renderer/research/screening.js");

    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1 p.3]",
        paperTitle: "Aerobic Cu/ABNO Oxidation of HMF to DFF",
        texts: [
          "The aerobic oxidation of HMF to DFF using CuBr2 (2 mol%), MeObpy, ABNO, and DMAP in MeCN at 25 °C for 2 h under air gave 97% yield by HPLC.",
        ],
      },
      {
        sourceRef: "[#2 p.5]",
        paperTitle: "Elevated-Temperature CuBr2 Protocol",
        texts: [
          "Oxidation of HMF to DFF with CuBr2 (5 mol%), MeObpy, ABNO, and DMAP in MeCN at 60 °C for 6 h under air gave 94% yield by GC-MS.",
        ],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-cu-abno",
      topicQuery: "HMF 铜催化多组分选择性氧化",
      conditions,
    });

    const brief = buildMultiComponentFormulationBrief(handoff);
    expect(brief).toContain("底物：HMF");
    expect(brief).toContain("催化剂：CuBr2");
    expect(brief).toContain("配体：MeObpy");
    expect(brief).toContain("助催化剂：ABNO");
    expect(brief).toContain("添加剂：DMAP");
    expect(brief).toContain("目标产物：DFF");
    expect(brief).toContain("固定条件：");
    expect(brief).toContain("溶剂 MeCN");
    expect(brief).toContain("考察变量：");
    expect(brief).toContain("CuBr2 负载量 2–5 mol%");

    const components = readComponents(brief);
    expect(components.map((c) => [c.name, c.role])).toEqual([
      ["HMF", "底物"],
      ["CuBr2", "催化剂"],
      ["MeObpy", "配体"],
      ["ABNO", "助催化剂"],
      ["DMAP", "添加剂"],
    ]);

    const bindings = amountBindings(brief, components);
    expect(bindings.get("CuBr2")).toMatchObject({
      name: "CuBr2",
      measure: "负载量",
      unit: "mol%",
      values: [2, 5],
      range: true,
    });

    const axes = validateBrief({
      text: brief,
      count: 8,
      metric: "yieldPct",
      source: "input",
    });
    expect(axes).toMatchObject([
      { kind: "range", label: "温度 (°C)", min: 25, max: 60 },
      { kind: "range", label: "时间 (h)", min: 2, max: 6 },
      { kind: "range", label: "CuBr2 负载量 (mol%)", min: 2, max: 5 },
    ]);
  });

  it("builds a clean formulation brief for multi-paper categorical catalyst/solvent choices including supported catalysts with '/'", async () => {
    const { extractAxes, validateBrief } = await loadDynamicModule<{
      extractAxes: (raw: string) => unknown[];
      validateBrief: (draft: {
        text: string;
        count: number;
        metric: string;
        source: "input" | "model";
      }) => unknown[];
    }>("../../renderer/research/screening.js");

    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1]",
        paperTitle: "Supported Au-Pd Oxidation",
        texts: [
          "Oxidation of 5-hydroxymethylfurfural to FDCA over Au-Pd/TiO2 (1.5 mol%) in H2O at 70 °C for 3 h under 1 atm O2 gave 96% yield by HPLC.",
        ],
      },
      {
        sourceRef: "[#2]",
        paperTitle: "Pd/C Toluene Oxidation",
        texts: [
          "Conversion of 5-hydroxymethylfurfural to FDCA over Pd/C (5 mol%) in CH2Cl2 at 110 °C for 10 h gave 88% yield by NMR.",
        ],
      },
    ]);

    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-cat-choice",
      topicQuery: "HMF 多体系对比筛选",
      conditions,
    });

    const brief = buildMultiComponentFormulationBrief(handoff);
    const axes = extractAxes(brief);
    expect(axes).toMatchObject([
      { kind: "range", label: "温度 (°C)", min: 70, max: 110 },
      { kind: "range", label: "时间 (h)", min: 3, max: 10 },
      { kind: "range", label: "催化剂负载量 (mol%)", min: 1.5, max: 5 },
      { kind: "levels", label: "溶剂", values: ["H2O", "DCM"] },
      { kind: "levels", label: "催化剂", values: ["Au-Pd/TiO2", "Pd/C"] },
    ]);
    expect(() =>
      validateBrief({
        text: brief,
        count: 12,
        metric: "yieldPct",
        source: "input",
      }),
    ).not.toThrow();
  });

  it("supports non-destructive peekLiteratureDesignHandoff alongside 120s TTL consumeLiteratureDesignHandoff", () => {
    const baseNow = 1_760_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);
    consumeLiteratureDesignHandoff();

    expect(LITERATURE_DESIGN_HANDOFF_EVENT).toBe(
      "illuminate:literature-design-handoff",
    );
    expect(peekLiteratureDesignHandoff()).toBeUndefined();

    const payload = buildDesignHandoffFromConditions({
      projectId: "proj-peek",
      topicQuery: "Peek Test",
      conditions: [],
    });
    requestLiteratureDesignHandoff(payload);

    // Non-destructive peek keeps payload available for subsequent consume
    expect(peekLiteratureDesignHandoff()?.requestDraft.projectId).toBe("proj-peek");
    expect(peekLiteratureDesignHandoff()?.requestDraft.projectId).toBe("proj-peek");

    // Past 120s TTL, peek and consume both return undefined
    nowSpy.mockReturnValue(baseNow + 120_000);
    expect(peekLiteratureDesignHandoff()).toBeUndefined();
    expect(consumeLiteratureDesignHandoff()).toBeUndefined();

    nowSpy.mockRestore();
  });

  it("enforces strict anti-clutter (zero extra banner when no handoff) and renders provenance banner + brief when handoff is present in ExperimentGuide & DesignWorkspace", async () => {
    const { createElement } = await loadDynamicModule<{
      createElement: (type: unknown, props?: Record<string, unknown>) => unknown;
    }>("react");
    const { renderToStaticMarkup } = await loadDynamicModule<{
      renderToStaticMarkup: (element: unknown) => string;
    }>("react-dom/server");
    const { readComponents } = await loadDynamicModule<{
      readComponents: (raw: string) => Array<{ name: string; role: string }>;
    }>("../../renderer/research/formulation.js");
    const { validateBrief } = await loadDynamicModule<{
      validateBrief: (draft: {
        text: string;
        count: number;
        metric: string;
        source: "input" | "model";
      }) => unknown[];
    }>("../../renderer/research/screening.js");
    const { ExperimentGuide } = await loadDynamicModule<{
      ExperimentGuide: unknown;
    }>("../../renderer/research/ExperimentGuide.js");
    const { DesignWorkspace } = await loadDynamicModule<{
      DesignWorkspace: unknown;
    }>("../../skills/experiment-subskills/design/DesignWorkspace.js");

    consumeLiteratureDesignHandoff();

    const mockController = {
      conversations: [],
      projects: [],
      batches: [],
      selected: undefined,
      selectedID: undefined,
      busy: false,
      busyConversationID: undefined,
      ready: true,
      status: "",
      error: "",
      create: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      select: vi.fn(),
      saveStudy: vi.fn(),
      updateDraft: vi.fn(),
    };

    // 1. Cold render without handoff -> ZERO provenance banner in both ExperimentGuide & DesignWorkspace
    const coldGuideHtml = renderToStaticMarkup(
      createElement(ExperimentGuide, {
        projectID: "proj-cold",
        controller: mockController as never,
        openThread: vi.fn(),
        onPaper: vi.fn(),
        onDownloads: vi.fn(),
        onBind: vi.fn(),
      }),
    );
    expect(coldGuideHtml).toContain('data-testid="guided-design"');
    expect(coldGuideHtml).not.toContain("design-literature-handoff-banner");

    const coldWorkspaceHtml = renderToStaticMarkup(
      createElement(DesignWorkspace, { projectId: "proj-cold" }),
    );
    expect(coldWorkspaceHtml).toContain('data-testid="design-workspace"');
    expect(coldWorkspaceHtml).not.toContain("design-literature-handoff-banner");

    // 2. Handoff into ExperimentGuide -> pre-fills multi-component brief and shows dismissible provenance banner
    const conditions = extractReactionConditionsFromSources([
      {
        sourceRef: "[#1 p.4]",
        paperTitle: "Selective Aerobic Oxidation of HMF over CuBr2",
        texts: [
          "Oxidation of HMF to DFF over CuBr2 (3 mol%) and ABNO in MeCN at 65 °C for 4 h gave 95% yield by HPLC.",
        ],
      },
    ]);
    const handoff = buildDesignHandoffFromConditions({
      projectId: "proj-guide",
      topicQuery: "HMF 选择性氧化",
      conditions,
    });
    requestLiteratureDesignHandoff(handoff);

    const activeGuideHtml = renderToStaticMarkup(
      createElement(ExperimentGuide, {
        projectID: "proj-guide",
        controller: mockController as never,
        openThread: vi.fn(),
        onPaper: vi.fn(),
        onDownloads: vi.fn(),
        onBind: vi.fn(),
      }),
    );
    expect(activeGuideHtml).toContain(
      'data-testid="design-literature-handoff-banner"',
    );
    expect(activeGuideHtml).toContain(
      "Selective Aerobic Oxidation of HMF over CuBr2",
    );
    expect(activeGuideHtml).toContain("底物：HMF");
    expect(activeGuideHtml).toContain("助催化剂：ABNO");
    expect(activeGuideHtml).toContain("考察变量：");
    expect(activeGuideHtml).toContain("×");

    // 3. When an existing thread was previously selected, a new handoff switches ExperimentGuide to a fresh study draft
    const existingThread = {
      id: "thread-prior",
      projectID: "proj-guide",
      title: "/design 旧课题",
      mode: "workspace",
      draft: "",
      messages: [
        {
          id: "msg-1",
          role: "assistant",
          state: "complete",
          content: "历史方案",
          study: {
            kind: "study",
            goal: "旧目标",
            steps: [],
            pending: [],
            sources: [],
            notices: [],
            brief: {
              text: "底物：A\n考察变量：温度 20–40 °C",
              count: 4,
              metric: "yieldPct",
              source: "input",
            },
          },
        },
      ],
    };
    const controllerWithThread = {
      ...mockController,
      conversations: [existingThread],
      selected: existingThread,
      selectedID: "thread-prior",
    };

    // Cold render selects existing thread and shows zero handoff banner
    const coldExistingHtml = renderToStaticMarkup(
      createElement(ExperimentGuide, {
        projectID: "proj-guide",
        controller: controllerWithThread as never,
        openThread: vi.fn(),
        onPaper: vi.fn(),
        onDownloads: vi.fn(),
        onBind: vi.fn(),
      }),
    );
    expect(coldExistingHtml).toContain("guide-record");
    expect(coldExistingHtml).not.toContain("design-literature-handoff-banner");

    // With pending handoff, switches to new-study draft (.guide-start) with pre-filled brief & banner
    requestLiteratureDesignHandoff(handoff);
    const switchedGuideHtml = renderToStaticMarkup(
      createElement(ExperimentGuide, {
        projectID: "proj-guide",
        controller: controllerWithThread as never,
        openThread: vi.fn(),
        onPaper: vi.fn(),
        onDownloads: vi.fn(),
        onBind: vi.fn(),
      }),
    );
    expect(switchedGuideHtml).toContain("guide-start");
    expect(switchedGuideHtml).toContain(
      'data-testid="design-literature-handoff-banner"',
    );
    expect(switchedGuideHtml).toContain("底物：HMF");

    // 4. DesignWorkspace applies designRequest (reagents, factors, fixedConditions, title, objectiveText)
    const customReqHandoff = {
      ...handoff,
      designRequest: {
        ...handoff.requestDraft,
        title: "Buchwald-Hartwig 文献偶联首轮矩阵",
        objectiveText: "考察芳基溴与吗啉偶联的碱当量与温度窗口",
        reagents: [
          {
            code: "SUB-1",
            name: "4-Bromoanisole",
            role: "substrate" as const,
            equivalents: 1,
            stockConcentrationM: 0.2,
          },
          {
            code: "LIG-1",
            name: "Xantphos",
            role: "ligand" as const,
            equivalents: 0.04,
          },
          {
            code: "BASE-1",
            name: "Cs2CO3",
            role: "base" as const,
            equivalents: 2,
          },
        ],
        factors: [
          {
            key: "temperature",
            label: "反应温度",
            kind: "continuous" as const,
            unit: "°C",
            min: 80,
            max: 110,
            numLevels: 2,
            role: "temperature" as const,
          },
          {
            key: "base_equiv",
            label: "碱当量",
            kind: "continuous" as const,
            unit: "eq",
            min: 1.2,
            max: 2.5,
            numLevels: 2,
            role: "equivalent" as const,
          },
        ],
        fixedConditions: [
          { key: "solvent", label: "溶剂", value: "1,4-Dioxane" },
          { key: "catalyst_type", label: "催化剂", value: "Pd/C" },
        ],
      },
    };

    const customBrief = buildMultiComponentFormulationBrief(customReqHandoff);
    expect(customBrief).toContain("配体：Xantphos");
    expect(customBrief).toContain("碱：Cs2CO3");
    expect(customBrief).toContain("基准催化剂 Pd/C");
    // Supported catalyst 'Pd/C' must NOT be split into 'Pd' and 'C' components
    const parsedCustomComponents = readComponents(customBrief);
    expect(parsedCustomComponents.map((c) => c.name)).not.toContain("Pd");
    expect(parsedCustomComponents.map((c) => c.name)).not.toContain("C");
    expect(
      validateBrief({
        text: customBrief,
        count: 4,
        metric: "yieldPct",
        source: "input",
      }),
    ).toMatchObject([
      { kind: "range", label: "温度 (°C)", min: 80, max: 110 },
      { kind: "range", label: "Cs2CO3 当量 (eq)", min: 1.2, max: 2.5 },
    ]);

    requestLiteratureDesignHandoff(customReqHandoff);
    const activeWorkspaceHtml = renderToStaticMarkup(
      createElement(DesignWorkspace, { projectId: "proj-bh" }),
    );
    expect(activeWorkspaceHtml).toContain(
      'data-testid="design-literature-handoff-banner"',
    );
    expect(activeWorkspaceHtml).toContain("Buchwald-Hartwig 文献偶联首轮矩阵");
    expect(activeWorkspaceHtml).toContain("4-Bromoanisole");
    expect(activeWorkspaceHtml).toContain("Xantphos");
    expect(activeWorkspaceHtml).toContain("关闭提示 ×");
  }, 25_000);
});
