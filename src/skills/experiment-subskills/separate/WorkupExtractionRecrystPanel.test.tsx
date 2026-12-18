import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  calculateVacuumBoilingPoint,
  lookupBinaryAzeotrope,
  planDeanStarkWaterRemoval,
  recommendRotavapSettings,
} from "../../../shared/scientific-engines/cheminfo/rotavapVacuumAzeotrope";
import {
  calculateMultiStageExtraction,
  optimizePhSwingSeparation,
  recommendWorkupDesiccant,
} from "../../../shared/scientific-engines/cheminfo/liquidExtractionPartitionKd";
import {
  calculateCoolingRecrystallization,
  fitVantHoffSolubility,
  optimizeAntiSolventRatio,
} from "../../../shared/scientific-engines/cheminfo/recrystallizationSolubility";
import {
  computeHansenDistance,
  computeRelativeEnergyDifference,
  findGreenBinaryBlends,
  optimizeBinaryVolumeFraction,
} from "../../../shared/scientific-engines/cheminfo/hansenSolubilityBlend";
import {
  WorkupExtractionRecrystPanel,
  buildHansen2dProjectionSvg,
  buildPhExtractionProfileSvg,
  buildRecrystallizationDualSvg,
  buildRotavapClausiusCurveSvg,
  toSvgDataUri,
} from "./WorkupExtractionRecrystPanel";

describe("WorkupExtractionRecrystPanel SSR & Cheminfo Workup Engines", () => {
  it("1. renders default Rotavap Δ20 sub-tab SSR with Liquid Glass border, img SVG data-URI, and zero forbidden tags", () => {
    const html = renderToStaticMarkup(
      createElement(WorkupExtractionRecrystPanel, {
        projectTitle: "5-HMF to DFF Purification",
      }),
    );

    expect(html).toContain('data-testid="workup-extraction-recryst-panel"');
    expect(html).toContain("rgba(37,99,235,0.16)");
    expect(html).toContain('data-testid="workup-subpanel-rotavap"');
    expect(html).toContain('data-testid="rotavap-kpi-vacuum"');
    expect(html).toContain('data-testid="rotavap-kpi-azeotrope"');
    expect(html).toContain('data-testid="dean-stark-planner-card"');
    expect(html).toContain('data-testid="rotavap-clausius-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html.toLowerCase()).not.toContain("<kbd");
    expect(html.toLowerCase()).not.toContain("<svg");
  });

  it("2. supports collapsed Liquid Glass state when defaultExpanded is false", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(WorkupExtractionRecrystPanel, {
        defaultExpanded: false,
      }),
    );

    expect(collapsedHtml).toContain('data-testid="workup-extraction-recryst-panel"');
    expect(collapsedHtml).toContain('data-testid="workup-panel-toggle"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain('data-testid="workup-subpanel-rotavap"');
    expect(collapsedHtml.toLowerCase()).not.toContain("<kbd");
  });

  it("3. renders Sub-Tab 2 (pH-Swing LLE, Emulsion Risk & Desiccant Advisor) SSR cleanly", () => {
    const html = renderToStaticMarkup(
      createElement(WorkupExtractionRecrystPanel, {
        initialTab: "extraction",
        crudeMassMg: 480,
      }),
    );

    expect(html).toContain('data-testid="workup-subpanel-extraction"');
    expect(html).toContain('data-testid="extraction-kpi-recovery"');
    expect(html).toContain('data-testid="extraction-kpi-phswing"');
    expect(html).toContain('data-testid="extraction-kpi-emulsion"');
    expect(html).toContain('data-testid="extraction-kpi-desiccant"');
    expect(html).toContain('data-testid="extraction-ph-svg-img"');
    expect(html).toContain("MgSO4");
    expect(html).toContain("Na2SO4");
    expect(html).toContain("3A MS");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html.toLowerCase()).not.toContain("<kbd");
    expect(html.toLowerCase()).not.toContain("<svg");
  });

  it("4. renders Sub-Tab 3 (Cooling & Binary Anti-Solvent Recrystallization) SSR cleanly", () => {
    const html = renderToStaticMarkup(
      createElement(WorkupExtractionRecrystPanel, {
        initialTab: "recrystallization",
        crudeMassMg: 1200,
      }),
    );

    expect(html).toContain('data-testid="workup-subpanel-recrystallization"');
    expect(html).toContain('data-testid="recryst-kpi-cooling-yield"');
    expect(html).toContain('data-testid="recryst-kpi-antisolvent"');
    expect(html).toContain('data-testid="recryst-dual-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html.toLowerCase()).not.toContain("<kbd");
    expect(html.toLowerCase()).not.toContain("<svg");
  });

  it("5. renders Sub-Tab 4 (Hansen 3D Green Binary Co-Solvent Replacer) SSR cleanly", () => {
    const html = renderToStaticMarkup(
      createElement(WorkupExtractionRecrystPanel, {
        initialTab: "hansen",
      }),
    );

    expect(html).toContain('data-testid="workup-subpanel-hansen"');
    expect(html).toContain('data-testid="hansen-kpi-target"');
    expect(html).toContain('data-testid="hansen-kpi-top-blend"');
    expect(html).toContain('data-testid="hansen-kpi-red"');
    expect(html).toContain('data-testid="hansen-2d-svg-img"');
    expect(html).toContain('data-testid="hansen-candidates-table"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html.toLowerCase()).not.toContain("<kbd");
    expect(html.toLowerCase()).not.toContain("<svg");
  });

  it("6. executes Clausius-Clapeyron rotavap Δ20 rule, binary azeotrope lookup, and Dean-Stark trap geometry accurately", () => {
    const etoacRec = recommendRotavapSettings({
      solvent: "ethyl_acetate",
      bathTempC: 60,
      deltaTempC: 20,
    });
    expect(etoacRec.targetVaporTempC).toBeCloseTo(40, 2);
    expect(etoacRec.chillerTempC).toBeCloseTo(20, 2);
    expect(etoacRec.recommendedVacuumMbar).toBeGreaterThan(200);
    expect(etoacRec.recommendedVacuumMbar).toBeLessThan(280);

    // Check inverse consistency with calculateVacuumBoilingPoint
    const verifyBp = calculateVacuumBoilingPoint({
      solvent: "ethyl_acetate",
      pressure: etoacRec.recommendedVacuumMbar,
      pressureUnit: "mbar",
    });
    expect(verifyBp.boilingPointC).toBeCloseTo(40, 3);

    // Toluene + Water heterogeneous top-return Dean-Stark vs DCM heavy bottom-return warning
    const tolWaterAzeo = lookupBinaryAzeotrope("toluene", "water");
    expect(tolWaterAzeo.formsAzeotrope).toBe(true);
    expect(tolWaterAzeo.azeotropeBoilingPointC).toBeCloseTo(84.1, 1);
    expect(tolWaterAzeo.heterogeneous).toBe(true);
    expect(tolWaterAzeo.deanStarkTrapType).toBe("standard_top_return");

    const dcmDeanStark = planDeanStarkWaterRemoval({
      entrainerSolvent: "dichloromethane",
      reactionScaleMmol: 20,
      equivalentsWaterFormed: 1,
    });
    expect(dcmDeanStark.trapType).toBe("heavy_solvent_bottom_return");
    expect(dcmDeanStark.warnings.some((w) => w.includes("bottom-return"))).toBe(true);
  });

  it("7. executes pH-swing extraction optimization, desiccant pore-exclusion compatibility, and Van 't Hoff / anti-solvent crossover math", () => {
    // 3-stage crosscurrent beats 1-stage equal total solvent budget
    const multiExt = calculateMultiStageExtraction({
      aqueousVolumeMl: 100,
      totalOrganicVolumeMl: 90,
      stages: 3,
      kd: 4.0,
      ionizationClass: "neutral",
    });
    expect(multiExt.multiStageRecoveryPct).toBeGreaterThan(
      multiExt.singleStageFullBudgetRecoveryPct,
    );
    expect(multiExt.multiStageGainOverSingleBudgetPct).toBeGreaterThan(8);

    // Selective pH-swing separation of Aniline (pKaH 4.6) vs Benzoic Acid (pKa 4.2)
    const phSwing = optimizePhSwingSeparation({
      soluteA: { name: "Aniline", logP: 0.9, ionizationClass: "base", pKa: 4.6 },
      soluteB: { name: "Benzoic Acid", logP: 1.87, ionizationClass: "acid", pKa: 4.2 },
      aqueousVolumeMl: 100,
      organicVolumePerStageMl: 50,
      stages: 3,
    });
    expect(phSwing.equimolarOrganicPurityPct).toBeGreaterThan(99);
    expect(phSwing.backExtractionRecoveryPct).toBeDefined();

    // Acid-sensitive epoxide rejects MgSO4 and prefers Na2SO4; MeCN ultra-dry polishing prefers 3A MS over 4A MS
    const epoxideDesiccant = recommendWorkupDesiccant({
      organicSolvent: "mtbe",
      organicVolumeMl: 100,
      functionalGroups: ["epoxide"],
      dryingGoal: "routine_workup",
    });
    expect(epoxideDesiccant.optimalDesiccant).toBe("Na2SO4");
    const mgso4Eval = epoxideDesiccant.rankedCandidates.find((c) => c.id === "MgSO4");
    expect(mgso4Eval?.compatible).toBe(false);

    const mecnSieve = recommendWorkupDesiccant({
      organicSolvent: "mecn",
      organicVolumeMl: 60,
      dryingGoal: "ultra_dry_polishing",
    });
    expect(mecnSieve.optimalDesiccant).toBe("3A MS");
    expect(mecnSieve.rankedCandidates.find((c) => c.id === "4A MS")?.compatible).toBe(false);

    // Van 't Hoff fit + analytical anti-solvent optimum r* = ln(S_good / S_anti) - 1
    const model = fitVantHoffSolubility([
      { temperatureC: 0, solubilityMgPerMl: 8.5 },
      { temperatureC: 25, solubilityMgPerMl: 24.0 },
      { temperatureC: 75, solubilityMgPerMl: 145.0 },
    ]);
    expect(model.isEndothermicNormalSolubility).toBe(true);
    expect(model.rSquared).toBeGreaterThan(0.99);

    const cooling = calculateCoolingRecrystallization({
      soluteMassMg: 1000,
      hotTemperatureC: 75,
      coldTemperatureC: 0,
      model,
      hotSolventExcessFraction: 0.05,
      coldWashVolumeMl: 1.0,
    });
    expect(cooling.netIsolatedRecoveryPct).toBeGreaterThan(85);
    expect(cooling.suitabilityRating).toBe("excellent");

    const antiOpt = optimizeAntiSolventRatio({
      soluteMassMg: 1000,
      goodSolventVolumeMl: 6.0,
      goodSolventSolubilityMgPerMl: 180.0,
      antiSolventSolubilityMgPerMl: 2.0,
    });
    const expectedRStar = Math.log(180.0 / 2.0) - 1;
    expect(antiOpt.hasInteriorDilutionOptimum).toBe(true);
    expect(antiOpt.unconstrainedAnalyticalOptimumRatio).toBeCloseTo(expectedRStar, 6);
    expect(antiOpt.optimalYieldPoint.antiSolventToSolventRatio).toBeCloseTo(expectedRStar, 6);
  });

  it("8. finds CHEM21-green binary co-solvent blends replacing DCM & DMF inside Hansen sphere and builds valid SVG data-URIs", () => {
    const dcmReplacements = findGreenBinaryBlends("DCM", {
      r0: 4.0,
      allowedSafetyTiers: ["recommended"],
      aproticOnly: true,
      topK: 5,
    });
    expect(dcmReplacements.length).toBeGreaterThan(0);
    const bestDcm = dcmReplacements[0]!;
    expect(bestDcm.solvent1.safetyTier).toBe("recommended");
    expect(bestDcm.solvent2.safetyTier).toBe("recommended");
    expect(bestDcm.miscible).toBe(true);
    expect(bestDcm.isInsideSphere).toBe(true);
    expect(bestDcm.red).toBeLessThanOrEqual(1.0);

    const dmfReplacements = findGreenBinaryBlends("DMF", {
      r0: 4.0,
      allowedSafetyTiers: ["recommended"],
      topK: 3,
    });
    expect(dmfReplacements.length).toBeGreaterThan(0);
    expect(dmfReplacements[0]!.isInsideSphere).toBe(true);

    // Closed-form binary optimizer reduces R_a vs either pure solvent endpoint
    const optPair = optimizeBinaryVolumeFraction("anisole", "mek", "dcm");
    expect(optPair.ra).toBeLessThan(computeHansenDistance("anisole", "dcm"));
    expect(optPair.ra).toBeLessThan(computeHansenDistance("mek", "dcm"));
    const redRes = computeRelativeEnergyDifference(optPair.deltaMix, {
      deltaD: 18.2,
      deltaP: 6.3,
      deltaH: 6.1,
      r0: 4.0,
    });
    expect(redRes.isInsideSphere).toBe(true);

    // Validate all 4 deterministic SVG builders produce standalone XML & valid data URIs
    const rotSvg = buildRotavapClausiusCurveSvg(
      "ethyl_acetate",
      recommendRotavapSettings({ solvent: "ethyl_acetate" }),
    );
    const extSvg = buildPhExtractionProfileSvg(
      { name: "Aniline", logP: 0.9, ionizationClass: "base", pKa: 4.6 },
      { name: "Benzoic Acid", logP: 1.87, ionizationClass: "acid", pKa: 4.2 },
      100,
      40,
      3,
      8.3,
      8.3,
    );
    const model = fitVantHoffSolubility([
      { temperatureC: 0, solubilityMgPerMl: 8.5 },
      { temperatureC: 75, solubilityMgPerMl: 145 },
    ]);
    const cool = calculateCoolingRecrystallization({
      soluteMassMg: 1000,
      hotTemperatureC: 75,
      coldTemperatureC: 0,
      model,
    });
    const anti = optimizeAntiSolventRatio({
      soluteMassMg: 1000,
      goodSolventVolumeMl: 6,
      goodSolventSolubilityMgPerMl: 180,
      antiSolventSolubilityMgPerMl: 2,
    });
    const recSvg = buildRecrystallizationDualSvg(
      cool,
      anti,
      anti.optimalYieldPoint,
      6,
      1000,
      180,
      2,
      0,
    );
    const hanSvg = buildHansen2dProjectionSvg(
      { deltaD: 18.2, deltaP: 6.3, deltaH: 6.1 },
      "DCM",
      4.0,
      {
        solvent1Label: bestDcm.solvent1.abbreviation,
        solvent1Coords: bestDcm.solvent1,
        solvent2Label: bestDcm.solvent2.abbreviation,
        solvent2Coords: bestDcm.solvent2,
        deltaMix: bestDcm.deltaMix,
        blendLabel: "Green Blend",
      },
    );

    for (const svg of [rotSvg, extSvg, recSvg, hanSvg]) {
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      expect(toSvgDataUri(svg).startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    }
  });
});
