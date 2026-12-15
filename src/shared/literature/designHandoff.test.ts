import { describe, expect, it } from "vitest";
import { generateDesignPlan } from "../unified-skills/doe-engine.js";
import {
  buildDesignHandoffFromConditions,
  consumeLiteratureDesignHandoff,
  extractReactionConditionsFromSources,
  formatExperimentalProtocolCardMarkdown,
  requestLiteratureDesignHandoff,
} from "./designHandoff.js";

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
});
