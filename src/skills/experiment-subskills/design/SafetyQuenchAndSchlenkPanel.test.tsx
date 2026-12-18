import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  auditReactionOrWasteMixture,
  evaluateBinaryIncompatibility,
  getSafeQuenchProcedure,
  REACTIVE_HAZARD_GROUPS,
} from "../../../shared/scientific-engines/bio-manuscript/ghsChemicalIncompatibilityMatrix";
import {
  AMBIENT_AIR_O2_PPM,
  computeSchlenkEvacuateBackfillCycles,
  computeSchlenkTraceImpurityQuench,
  formatSchlenkTraceImpurityMarkdown,
} from "../../../shared/scientific-engines/cheminfo/schlenkTraceImpurityQuench";
import {
  auditConditionSurvival,
  evaluatePairwiseOrthogonality,
  planOrthogonalDeprotectionSequence,
  PROTECTING_GROUPS,
  REAGENT_CONDITIONS,
} from "../../../shared/scientific-engines/cheminfo/protectingGroupOrthogonality";
import {
  BUFFER_CATALOG,
  prepareBufferRecipe,
  recommendBuffersForPh,
} from "../../../shared/scientific-engines/cheminfo/bufferHendersonSpeciation";
import {
  evaluateDmsoTolerance,
  planHtsSerialDilution,
  planMasterStockPreparation,
} from "../../../shared/scientific-engines/cheminfo/htsSerialDilutionPlate";
import { SafetyQuenchAndSchlenkPanel } from "./SafetyQuenchAndSchlenkPanel";

describe("SafetyQuenchAndSchlenkPanel SSR & Pre-Experiment Safety / Schlenk / Greene / Buffer-HTS Engines", () => {
  it("1. renders default Sub-Tab 1 (EPA/Bretherick GHS & Safe Quench) SSR with Liquid Glass styling, data-URI SVG heatmap, and zero <kbd> or raw <svg>", () => {
    const html = renderToStaticMarkup(createElement(SafetyQuenchAndSchlenkPanel, {}));

    expect(html).toContain('data-testid="safety-quench-schlenk-panel"');
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain('data-testid="safety-workbench-subtabs"');
    expect(html).toContain('data-testid="subtab-panel-ghs-quench"');
    expect(html).toContain('data-testid="ghs-incompatibility-matrix-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain("CRITICAL");
    expect(html).toContain("NaH");
    expect(html).toContain("DMF");
    expect(html).toContain('data-testid="ghs-safe-quench-sop"');
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("2. renders Sub-Tab 1 with acid + NaN3 + peroxide ethers (iPr2O/THF) warnings and supports collapsed Liquid Glass header mode", () => {
    const hazardHtml = renderToStaticMarkup(
      createElement(SafetyQuenchAndSchlenkPanel, {
        initialTab: "ghs-quench",
        initialReagents: ["NaN3", "HCl", "DCM", "iPr2O", "THF"],
      }),
    );

    expect(hazardHtml).toContain("HN3");
    expect(hazardHtml).toContain('data-testid="ghs-peroxide-warnings"');
    expect(hazardHtml).toContain("CLASS_A_SEVERE_STORAGE");
    expect(hazardHtml).toContain('data-testid="ghs-waste-warnings"');
    expect(hazardHtml).not.toContain("<kbd");
    expect(hazardHtml).not.toContain("<svg");

    const collapsedHtml = renderToStaticMarkup(
      createElement(SafetyQuenchAndSchlenkPanel, {
        defaultCollapsed: true,
      }),
    );
    expect(collapsedHtml).toContain('data-testid="header-ghs-severity-pill"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain('data-testid="safety-workbench-subtabs"');
  });

  it("3. renders Sub-Tab 2 (Air-Free Schlenk Trace H2O/O2 & Evacuate-Backfill) SSR across moisture-crisis and halogenated DCM presets", () => {
    const schlenkHtml = renderToStaticMarkup(
      createElement(SafetyQuenchAndSchlenkPanel, {
        initialTab: "schlenk-airfree",
        initialSchlenkPresetId: "rli-dcm-halogenated-guard",
      }),
    );

    expect(schlenkHtml).toContain('data-testid="subtab-panel-schlenk-airfree"');
    expect(schlenkHtml).toContain('data-testid="schlenk-kpi-poisoned"');
    expect(schlenkHtml).toContain('data-testid="schlenk-kpi-sieves"');
    expect(schlenkHtml).toContain("3A MS");
    expect(schlenkHtml).toContain('data-testid="schlenk-kpi-backfill"');
    expect(schlenkHtml).toContain('data-testid="schlenk-attenuation-img"');
    expect(schlenkHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(schlenkHtml).toContain('data-testid="schlenk-warnings-box"');
    expect(schlenkHtml).toContain("benzophenone");
    expect(schlenkHtml).not.toContain("<kbd");
    expect(schlenkHtml).not.toContain("<svg");
  });

  it("4. renders Sub-Tab 3 (Greene 28-Protecting-Group Orthogonality Matrix & Sequence Planner) SSR with 4-step conflict-free sequence", () => {
    const greeneHtml = renderToStaticMarkup(
      createElement(SafetyQuenchAndSchlenkPanel, {
        initialTab: "greene-orthogonality",
        initialGreenePresetId: "polyketide-4pg",
      }),
    );

    expect(greeneHtml).toContain('data-testid="subtab-panel-greene-orthogonality"');
    expect(greeneHtml).toContain('data-testid="greene-sequence-planner-card"');
    expect(greeneHtml).toContain('data-testid="greene-survival-pairwise-card"');
    expect(greeneHtml).toContain('data-testid="greene-matrix-table-card"');
    expect(greeneHtml).toContain("Step 1");
    expect(greeneHtml).toContain("Step 4");
    expect(greeneHtml).toContain("mutually_orthogonal");
    expect(greeneHtml).not.toContain("<kbd");
    expect(greeneHtml).not.toContain("<svg");
  });

  it("5. renders Sub-Tab 4 (25-Buffer Recipe pH/T/I & 96-Well HTS Serial Dilution / DMSO Audit) SSR for compliant PBS and DMSO-breach presets", () => {
    const pbsHtsHtml = renderToStaticMarkup(
      createElement(SafetyQuenchAndSchlenkPanel, {
        initialTab: "buffer-hts",
        initialBufferHtsPresetId: "pbs-kinase-hts",
      }),
    );

    expect(pbsHtsHtml).toContain('data-testid="subtab-panel-buffer-hts"');
    expect(pbsHtsHtml).toContain('data-testid="buffer-recipe-section"');
    expect(pbsHtsHtml).toContain('data-testid="buffer-dry-solid-recipe"');
    expect(pbsHtsHtml).toContain('data-testid="buffer-speciation-img"');
    expect(pbsHtsHtml).toContain('data-testid="hts-dilution-section"');
    expect(pbsHtsHtml).toContain('data-testid="hts-kpi-dmso"');
    expect(pbsHtsHtml).toContain('data-testid="hts-plate-layout-img"');
    expect(pbsHtsHtml).toContain('data-testid="hts-pipetting-table"');
    expect(pbsHtsHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(pbsHtsHtml).not.toContain("<kbd");
    expect(pbsHtsHtml).not.toContain("<svg");

    const breachHtml = renderToStaticMarkup(
      createElement(SafetyQuenchAndSchlenkPanel, {
        initialTab: "buffer-hts",
        initialBufferHtsPresetId: "tris-coldroom-dmso-breach",
      }),
    );
    expect(breachHtml).toContain("DMSO_TOLERANCE_EXCEEDED");
  });

  it("6. verifies EPA/Bretherick GHS chemical incompatibility symmetry, onset temperature, peroxide ether audit, and Fieser quench SOP", () => {
    expect(REACTIVE_HAZARD_GROUPS.length).toBe(18);

    const nahDmf = evaluateBinaryIncompatibility("NaH", "DMF");
    const dmfNah = evaluateBinaryIncompatibility("DMF", "NaH");
    expect(nahDmf.severity).toBe("CRITICAL");
    expect(nahDmf.severity).toBe(dmfNah.severity);
    expect(nahDmf.consequences).toContain("THERMAL_RUNAWAY");
    expect(nahDmf.onsetTemperatureC).toBeDefined();

    const acidAzide = evaluateBinaryIncompatibility("HCl", "NaN3");
    expect(acidAzide.severity).toBe("CRITICAL");
    expect(acidAzide.consequences).toContain("TOXIC_EXPLOSIVE_GAS_HN3");

    const audit = auditReactionOrWasteMixture(["iPr2O", "Piranha", "Acetone"]);
    expect(audit.overallSeverity).toBe("CRITICAL");
    expect(audit.isSafeToMix).toBe(false);
    expect(audit.peroxideWarnings[0]?.peroxideClass).toBe("CLASS_A_SEVERE_STORAGE");
    expect(audit.peroxideWarnings[0]?.maxOpenedStorageMonths).toBe(3);
    expect(audit.wasteSegregationWarnings.length).toBeGreaterThan(0);

    const lahSop = getSafeQuenchProcedure("LiAlH4");
    expect(lahSop.inertAtmosphereRequired).toBe(true);
    expect(lahSop.quenchReagentSequence.some((s) => s.includes("Fieser"))).toBe(true);
  });

  it("7. verifies quantitative Schlenk trace Karl Fischer H2O + Ideal-Gas O2 catalyst poisoning and evacuate-backfill geometric attenuation", () => {
    const trace = computeSchlenkTraceImpurityQuench({
      substrateMmol: 0.2,
      catalystLoadingMolPercent: 1.0, // 2.0 umol active catalyst
      solventPreset: "THF", // density 0.889 g/mL -> 3A MS
      solventVolumeMl: 5.0,
      flaskVolumeMl: 25.0, // 20 mL headspace
      karlFischerWaterPpm: 50, // 5 * 0.889 * 50 = 222.25 ug H2O = 12.3368 umol H2O
      headspaceO2Ppm: 10,
      temperatureC: 25,
      pressureAtm: 1.0,
      catalystClass: "general_air_moisture_sensitive",
      targetWaterPpm: 5,
    });

    expect(trace.activeCatalystUmol).toBeCloseTo(2.0, 6);
    expect(trace.waterUmol).toBeCloseTo((5 * 0.889 * 50) / 18.01528, 3);
    expect(trace.percentCatalystPoisoned).toBe(100);
    expect(trace.riskLevel).toBe("lethal");
    expect(trace.dominantPoisonSource).toBe("H2O");
    expect(trace.sieveRecommendation.dryingRequired).toBe(true);
    expect(trace.sieveRecommendation.recommendedSieveType).toBe("3A");
    // Williams-Lawton 10% w/v on 5 mL = 0.50 g dominates trace stoichiometric mass
    expect(trace.sieveRecommendation.recommendedSieveMassG).toBeCloseTo(0.5, 4);

    const md = formatSchlenkTraceImpurityMarkdown(trace);
    expect(md).toContain("KF");
    expect(md).toContain("3A");

    const cycles = computeSchlenkEvacuateBackfillCycles({
      initialO2Ppm: AMBIENT_AIR_O2_PPM,
      vacuumPressureTorr: 1.0,
      backfillPressureTorr: 760,
      inertGasO2Ppm: 2.0,
      cycles: 3,
      targetO2Ppm: 5.0,
    });
    const r = 1 / 760;
    const c1 = r * AMBIENT_AIR_O2_PPM + (1 - r) * 2.0;
    const c2 = r * c1 + (1 - r) * 2.0;
    const c3 = r * c2 + (1 - r) * 2.0;
    expect(cycles.finalO2Ppm).toBeCloseTo(c3, 6);
    expect(cycles.meetsTarget).toBe(true);
    expect(cycles.minimumCyclesForTarget).toBe(2);
  });

  it("8. verifies Greene 28-PG orthogonal sequence planning, 25-buffer Davies pH/T/I speciation, and 96-well HTS mass-balanced dilution", () => {
    expect(PROTECTING_GROUPS.length).toBe(28);
    expect(REAGENT_CONDITIONS.length).toBe(12);
    expect(BUFFER_CATALOG.length).toBe(25);

    const plan = planOrthogonalDeprotectionSequence(["Boc", "Fmoc", "TBS", "Alloc"]);
    expect(plan.feasible).toBe(true);
    expect(plan.steps.length).toBe(4);
    expect(plan.unresolvableGroupIds).toEqual([]);

    const lahOnBoc = auditConditionSurvival({
      condition: "LiAlH4",
      presentGroups: ["Boc", "Bn", "TBS"],
    });
    expect(lahOnBoc.hasSevereConflict).toBe(true);
    expect(lahOnBoc.cleavedOrDestroyedGroupIds).toContain("Boc");
    expect(lahOnBoc.stableGroupIds).toEqual(["Bn", "TBS"]);

    const pmbBn = evaluatePairwiseOrthogonality("PMB", "Bn");
    expect(pmbBn.classification).toBe("unidirectionally_selective");
    expect(pmbBn.removeAWhileRetainingB).toContain("DDQ");

    // 25-Buffer recipe: 1x PBS at 37 C with isotonic NaCl + KCl
    const pbs37 = prepareBufferRecipe({
      bufferId: "phosphate-pbs",
      targetPh: 7.4,
      totalConcentrationM: 0.01,
      finalVolumeMl: 1000,
      temperatureC: 37,
      ionicStrengthModel: "davies",
      includePbsSalts: true,
    });
    const alphaSum = pbs37.speciation.alphas.reduce((acc, a) => acc + a, 0);
    expect(alphaSum).toBeCloseTo(1.0, 10);
    expect(pbs37.ionicStrengthM).toBeGreaterThan(0.14);
    expect(pbs37.pKaApparent[1]!).toBeLessThan(pbs37.pKa25[1]!);
    expect(pbs37.drySolidRecipe.naclMassGrams).toBeCloseTo(0.137 * 58.44, 2);

    const nhsSafeRecs = recommendBuffersForPh(7.5, { excludePrimaryAmines: true });
    expect(nhsSafeRecs.length).toBeGreaterThan(0);
    expect(nhsSafeRecs.every((r) => !r.buffer.hasPrimaryAmine)).toBe(true);

    // 96-well HTS serial dilution mass-balance & DMSO compliance
    const stockPrep = planMasterStockPreparation({
      molecularWeightGPerMol: 400,
      targetStockConcentrationMm: 10,
      purityPercent: 98,
      desiredVolumeUl: 500,
    });
    // 10 mM * 500 uL = 5 umol pure = 2.0 mg pure -> 2.0 / 0.98 = 2.040816 mg
    expect(stockPrep.requiredMassMg).toBeCloseTo(2 / 0.98, 5);

    const dmsoCheck = evaluateDmsoTolerance({
      stockConcentrationUm: 10_000,
      topAssayConcentrationUm: 100,
      assayDilutionFactor: 10,
      maxDmsoPercentVv: 1.0,
    });
    expect(dmsoCheck.passed).toBe(true);
    expect(dmsoCheck.assayTopDmsoPercentVv).toBeCloseTo(1.0, 6);

    const htsPlan = planHtsSerialDilution({
      labwareFormat: "96-well",
      scheme: "2-fold",
      numPoints: 8,
      replicates: 2,
      targetWellVolumeUl: 100,
      deadVolumeOveragePct: 10,
      includeVehicleControl: true,
      normalizeDmso: true,
      maxDmsoPercentVv: 1.0,
      assayDilutionFactor: 10,
      compoundId: "KIN-402",
      stockConcentrationUm: 10_000,
      topConcentrationUm: 50,
    });
    expect(htsPlan.occupiedWellCount).toBe(18); // (8 + 1 vehicle) * 2 replicates
    expect(htsPlan.dmsoCompliance.passed).toBe(true);
    // Normalized DMSO ensures every well (including vehicle control A9) has identical 0.5% assay DMSO
    for (const step of htsPlan.steps) {
      expect(step.assayDmsoPercentVv).toBeCloseTo(0.5, 6);
      expect(step.retainedWellVolumeUl).toBeCloseTo(110, 6);
    }
  });
});
