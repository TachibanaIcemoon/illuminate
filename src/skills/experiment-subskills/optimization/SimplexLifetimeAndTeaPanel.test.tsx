import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  adviseNextSimplexTrial,
  clampToFactorBounds,
  generateInitialBenchSimplex,
  runSequentialSimplexOptimization,
} from "../../../shared/scientific-engines/chemometrics/nelderMeadBenchSimplex";
import {
  computeJohnsonAdjustedRanks,
  fitWeibullCensoredLifetime,
  weibullHazardRateAt,
  weibullReliabilityAt,
} from "../../../shared/scientific-engines/chemometrics/weibullCensoredLifetime";
import {
  comparePowerLawDeactivationModels,
  fitConversionCorrectedStability,
  fitVoorhiesCokingLaw,
} from "../../../shared/scientific-engines/kinetics/catalystDeactivationTos";
import {
  computeCatalystCostContribution,
  computeMinimumViableTon,
  evaluateEarlyStageCatalystTeaCarbon,
  formatEarlyStageCatalystTeaMarkdown,
} from "../../../shared/scientific-engines/bio-manuscript/earlyStageCatalystTeaCarbon";
import {
  buildDeactivationAndStabilitySvg,
  buildSimplex2dProjectionSvg,
  buildTeaCostAndCarbonSvg,
  buildWeibullReliabilitySvg,
  EARLY_STAGE_TEA_PRESETS,
  SIMPLEX_BENCH_PRESETS,
  SimplexLifetimeAndTeaPanel,
  TOS_DEACTIVATION_PRESETS,
  WEIBULL_RELIABILITY_PRESETS,
} from "./SimplexLifetimeAndTeaPanel";

function assertStrictSecurityAndLiquidGlassHtml(html: string): void {
  expect(html).toContain('data-testid="simplex-lifetime-tea-panel"');
  expect(html).toContain("rgba(37,99,235,0.16)");
  expect(html.toLowerCase()).not.toContain("<kbd");
  expect(html.toLowerCase()).not.toContain("<svg");
}

describe("SimplexLifetimeAndTeaPanel — SSR Sub-Tabs & Scientific Engines", () => {
  it("1. renders Sub-Tab 1 (Wet-Lab Nelder-Mead Simplex) in SSR with Liquid Glass border, encoded SVG <img>, boundary clamping KPIs, and collapsible state", () => {
    const html2d = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "simplex",
        topicTitle: "HMF Flow Campaign",
      }),
    );

    assertStrictSecurityAndLiquidGlassHtml(html2d);
    expect(html2d).toContain("HMF Flow Campaign");
    expect(html2d).toContain('data-testid="slt-panel-simplex"');
    expect(html2d).toContain('data-testid="simplex-kpi-next-move"');
    expect(html2d).toContain("REFLECTION");
    expect(html2d).toContain("Temperature: 90 °C");
    expect(html2d).toContain("Residence Time: 110 min");
    expect(html2d).toContain('data-testid="simplex-geometry-svg-img"');
    expect(html2d).toContain("data:image/svg+xml;charset=utf-8,");

    // 3D boundary-clamped preset SSR check
    const html3d = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "simplex",
        initialSimplexPresetId: "cn-coupling-3d-clamped",
      }),
    );
    assertStrictSecurityAndLiquidGlassHtml(html3d);
    expect(html3d).toContain("已触发边界钳制");
    expect(html3d).toContain("Temperature");

    // Collapsed mode check
    const collapsedHtml = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        defaultExpanded: false,
      }),
    );
    assertStrictSecurityAndLiquidGlassHtml(collapsedHtml);
    expect(collapsedHtml).toContain("展开工作台");
    expect(collapsedHtml).not.toContain('data-testid="slt-panel-simplex"');
  });

  it("2. renders Sub-Tab 2 (Time-on-Stream Catalyst Deactivation & Schüth Stability) in SSR with high-conversion masking alert, true k_d, cumulative TON, and encoded SVG <img>", () => {
    const html = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "deactivation",
        initialDeactivationPresetId: "schuth-high-conv-cstr",
      }),
    );

    assertStrictSecurityAndLiquidGlassHtml(html);
    expect(html).toContain('data-testid="slt-panel-deactivation"');
    expect(html).toContain('data-testid="deact-high-conversion-masking-warning"');
    expect(html).toContain("Schüth / Scott 高转化率失活掩蔽预警");
    expect(html).toContain('data-testid="deact-kpi-true-kd"');
    expect(html).toContain("0.0450 h⁻¹");
    expect(html).toContain('data-testid="deact-kpi-cumulative-ton"');
    expect(html).toContain('data-testid="deactivation-stability-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
  });

  it("3. renders Sub-Tab 3 (Right-Censored Weibull Reliability) in SSR across wear-out, early-failure, and random-failure presets with encoded SVG <img>", () => {
    const wearOutHtml = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "weibull",
        initialWeibullPresetId: "pem-electrolyzer-wearout",
      }),
    );

    assertStrictSecurityAndLiquidGlassHtml(wearOutHtml);
    expect(wearOutHtml).toContain('data-testid="slt-panel-weibull"');
    expect(wearOutHtml).toContain('data-testid="weibull-kpi-beta-regime"');
    expect(wearOutHtml).toContain('data-testid="weibull-kpi-b10-b50"');
    expect(wearOutHtml).toContain('data-testid="weibull-kpi-mttf-eta"');
    expect(wearOutHtml).toContain("老化磨损失效");
    expect(wearOutHtml).toContain("在运右删失 3");
    expect(wearOutHtml).toContain('data-testid="weibull-reliability-svg-img"');
    expect(wearOutHtml).toContain("data:image/svg+xml;charset=utf-8,");

    const earlyHtml = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "weibull",
        initialWeibullPresetId: "catalyst-breakin-early",
      }),
    );
    assertStrictSecurityAndLiquidGlassHtml(earlyHtml);
    expect(earlyHtml).toContain("早期磨合失效");

    const randomHtml = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "weibull",
        initialWeibullPresetId: "feed-spike-random",
      }),
    );
    assertStrictSecurityAndLiquidGlassHtml(randomHtml);
    expect(randomHtml).toContain("随机恒定风险");
  });

  it("4. renders Sub-Tab 4 (Early-Stage Catalyst TEA & Carbon Footprint) in SSR across noble-metal and earth-abundant presets with $/kg, Min Viable TON, E-Factor, CO2e, and encoded SVG <img>", () => {
    const pdHtml = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "tea",
        initialTeaPresetId: "pd-biaryl-pharma",
      }),
    );

    assertStrictSecurityAndLiquidGlassHtml(pdHtml);
    expect(pdHtml).toContain('data-testid="slt-panel-tea"');
    expect(pdHtml).toContain('data-testid="tea-feasibility-banner"');
    expect(pdHtml).toContain('data-testid="tea-kpi-variable-cost"');
    expect(pdHtml).toContain('data-testid="tea-kpi-min-ton"');
    expect(pdHtml).toContain('data-testid="tea-kpi-efactor"');
    expect(pdHtml).toContain('data-testid="tea-kpi-carbon"');
    expect(pdHtml).toContain("kg CO2e/kg");
    expect(pdHtml).toContain('data-testid="tea-cost-carbon-svg-img"');
    expect(pdHtml).toContain("data:image/svg+xml;charset=utf-8,");

    const cuGreenHtml = renderToStaticMarkup(
      createElement(SimplexLifetimeAndTeaPanel, {
        initialTab: "tea",
        initialTeaPresetId: "cu-hmf-dff-green",
      }),
    );
    assertStrictSecurityAndLiquidGlassHtml(cuGreenHtml);
    expect(cuGreenHtml).toContain("经济可行");
  });

  it("5. executes Nelder-Mead Simplex advisor transitions (reflection -> expansion / contraction / shrink), bound clamping, and closed-loop convergence accurately", () => {
    const preset3d = SIMPLEX_BENCH_PRESETS[1]!;
    const step0 = adviseNextSimplexTrial({
      factors: preset3d.factors,
      vertices: preset3d.vertices,
      goal: preset3d.goal,
    });

    expect(step0.recommendedTrial.operation).toBe("reflection");
    expect(step0.recommendedTrial.wasClamped).toBe(true);
    expect(step0.recommendedTrial.clampedFactors[0]?.boundHit).toBe("max");
    expect(step0.recommendedTrial.coordinates[0]).toBe(120);

    // Reflection beats best (89.4) -> advisor requests expansion probe
    const stepExp = adviseNextSimplexTrial({
      factors: preset3d.factors,
      vertices: preset3d.vertices,
      goal: "maximize",
      stageEvaluation: { reflection: { response: 93.2 } },
    });
    expect(stepExp.simplexUpdated).toBe(false);
    expect(stepExp.recommendedTrial.operation).toBe("expansion");

    // Expansion outperforms reflection -> worst vertex V1 is replaced by expansion
    const stepAccepted = adviseNextSimplexTrial({
      factors: preset3d.factors,
      vertices: preset3d.vertices,
      goal: "maximize",
      stageEvaluation: {
        reflection: { response: 93.2 },
        expansion: { response: 95.8 },
      },
    });
    expect(stepAccepted.simplexUpdated).toBe(true);
    expect(stepAccepted.stepResolution.acceptedOperation).toBe("expansion");
    expect(stepAccepted.activeGeometry.bestVertex.response).toBeCloseTo(95.8, 5);

    // Bench resolution rounding check
    const clamped = clampToFactorBounds([112.37, 0.824, 3.45], preset3d.factors);
    expect(clamped.benchRoundedCoordinates).toEqual([112.5, 0.8, 3.0]);

    // Closed-loop quadratic maximization
    const factors2d = SIMPLEX_BENCH_PRESETS[0]!.factors;
    const initDesign = generateInitialBenchSimplex({
      factors: factors2d,
      method: "spendley-regular",
      stepFraction: 0.25,
    });
    expect(initDesign.trials).toHaveLength(3);
    expect(initDesign.regularityRatio).toBeGreaterThan(0.95);

    const closedLoop = runSequentialSimplexOptimization({
      factors: factors2d,
      goal: "maximize",
      maxEvaluations: 120,
      evaluate: ([temp, time]) =>
        96 - 0.04 * (temp - 82) * (temp - 82) - 0.008 * (time - 75) * (time - 75),
    });
    expect(closedLoop.bestVertex.response).toBeGreaterThan(95.8);
    expect(closedLoop.bestVertex.coordinates[0]).toBeCloseTo(82, 0);
    expect(closedLoop.bestVertex.coordinates[1]).toBeCloseTo(75, 0);

    const svg = buildSimplex2dProjectionSvg(preset3d.factors, step0);
    expect(svg).toContain("<svg");
    expect(svg).toContain("Next: reflection [Clamped]");
  });

  it("6. executes Schüth conversion-corrected stability, AICc power-law sintering discrimination, and Voorhies coking kinetics accurately", () => {
    const highConvPreset = TOS_DEACTIVATION_PRESETS[0]!;
    const stability = fitConversionCorrectedStability(highConvPreset.conversionPoints, {
      equilibriumConversion: highConvPreset.equilibriumConversion,
      reactorModel: highConvPreset.reactorModel,
      regenerationActivityThreshold: highConvPreset.regenerationActivityThreshold,
      molarFeedRate: highConvPreset.molarFeedRate,
      activeSitesMol: highConvPreset.activeSitesMol,
    });

    expect(stability.isHighConversionMasked).toBe(true);
    expect(stability.kd).toBeCloseTo(0.045, 3);
    expect(stability.deactivationMaskingFactor).toBeDefined();
    expect(stability.deactivationMaskingFactor!).toBeGreaterThan(3.0);
    expect(stability.halfLife).toBeCloseTo(Math.LN2 / 0.045, 1);
    expect(stability.apparentConversionHalfTime!).toBeGreaterThan(stability.halfLife! * 2.5);
    expect(stability.totalTonBeforeRegeneration!).toBeGreaterThan(50000);
    expect(stability.reactorCumulativeTonBeforeRegeneration!).toBeCloseTo(6037.5, 0);

    // 2nd-order sintering discrimination by AICc
    const sinteringPreset = TOS_DEACTIVATION_PRESETS[1]!;
    const powerLawCmp = comparePowerLawDeactivationModels(sinteringPreset.activityPoints, {
      regenerationActivityThreshold: sinteringPreset.regenerationActivityThreshold,
    });
    expect(powerLawCmp.bestModelName).toBe("second_order");
    expect(powerLawCmp.bestModel.order).toBe(2);
    expect(powerLawCmp.bestModel.mechanismClassification).toBe(
      "second_order_sintering_or_coalescence",
    );
    expect(powerLawCmp.bestModel.kd).toBeCloseTo(0.035, 3);

    // Voorhies coking law fit
    const voorhies = fitVoorhiesCokingLaw(highConvPreset.cokingPoints, {
      maxCokeLimit: highConvPreset.maxCokeLimit,
    });
    expect(voorhies.voorhiesExponentN).toBeCloseTo(0.51, 1);
    expect(voorhies.cokingRegime).toBe("classic_voorhies_parabolic_coking");
    expect(voorhies.timeToRegenerationByCoke!).toBeGreaterThan(70);

    const svg = buildDeactivationAndStabilitySvg(stability, powerLawCmp);
    expect(svg).toContain("<svg");
    expect(svg).toContain("True Intrinsic a(t)");
  });

  it("7. executes Right-Censored Weibull MLE & Johnson MRR reliability fitting and survival/hazard functions accurately", () => {
    const wearPreset = WEIBULL_RELIABILITY_PRESETS[0]!;
    const censoredFit = fitWeibullCensoredLifetime(wearPreset.samples);

    expect(censoredFit.totalSamples).toBe(8);
    expect(censoredFit.failedCount).toBe(5);
    expect(censoredFit.censoredCount).toBe(3);
    expect(censoredFit.beta).toBeGreaterThan(2.0);
    expect(censoredFit.regime).toBe("wear_out");
    expect(censoredFit.hazardTrend).toBe("increasing");
    expect(censoredFit.b10).toBeLessThan(censoredFit.b50);
    expect(censoredFit.b50).toBeLessThan(censoredFit.eta);

    // Right-censored survivors must shift characteristic life eta higher than fitting failed subset alone
    const uncensoredOnly = wearPreset.samples.filter((s) => !s.censored);
    const failedOnlyFit = fitWeibullCensoredLifetime(uncensoredOnly);
    expect(censoredFit.eta).toBeGreaterThan(failedOnlyFit.eta);

    // Johnson adjusted ranks account for interleaved censored sample at t = 660 h
    const jRanks = computeJohnsonAdjustedRanks(wearPreset.samples);
    expect(jRanks).toHaveLength(5);
    expect(jRanks[3]!.adjustedOrderNumber).toBeGreaterThan(4.0);

    // Survival R(t) at B10 is exactly 0.90; hazard increases over time in wear-out regime
    expect(weibullReliabilityAt(censoredFit.beta, censoredFit.eta, censoredFit.b10)).toBeCloseTo(
      0.9,
      6,
    );
    expect(weibullHazardRateAt(censoredFit.beta, censoredFit.eta, 800)).toBeGreaterThan(
      weibullHazardRateAt(censoredFit.beta, censoredFit.eta, 400),
    );

    const svg = buildWeibullReliabilitySvg(censoredFit, 500);
    expect(svg).toContain("<svg");
    expect(svg).toContain("B10=");
  });

  it("8. executes Early-Stage Catalyst TEA, analytical Minimum Viable TON solver, Sheldon PMI = cEF + 1 invariant, and Markdown/SVG builders accurately", () => {
    const rhPreset = EARLY_STAGE_TEA_PRESETS[2]!;
    const tea = evaluateEarlyStageCatalystTeaCarbon({
      processTitle: rhPreset.processTitle,
      reactants: rhPreset.reactants,
      product: {
        name: rhPreset.productName,
        molecularWeightGPerMol: rhPreset.productMw,
        isolatedYieldPercent: rhPreset.isolatedYieldPercent,
        sellingPriceUsdPerKg: rhPreset.sellingPriceUsdPerKg,
      },
      catalyst: {
        metal: rhPreset.metal,
        metalPriceUsdPerG: rhPreset.metalPriceUsdPerG,
        ton: rhPreset.singlePassTon,
        metalLoadingWtPercent: rhPreset.metalLoadingWtPercent,
        recycleFraction: rhPreset.recycleFraction,
        refiningLossPercent: rhPreset.refiningLossPercent,
        unrecoveredLigandOrSupportUsdPerMolMetal: rhPreset.unrecoveredLigandUsdPerMolMetal,
      },
      solvents: rhPreset.solvents,
      solidAuxiliaryMassKgPerKgProduct: rhPreset.solidAuxiliaryMassKgPerKgProduct,
      energy: {
        gridPreset: rhPreset.gridPreset,
        electricityKwhPerKgProduct: rhPreset.electricityKwhPerKgProduct,
        thermalEnergyMjPerKgProduct: rhPreset.thermalEnergyMjPerKgProduct,
      },
      targetGrossMarginRatio: rhPreset.targetGrossMarginRatio,
    });

    // Mass-balance identity: Net PMI === Complete Net E-Factor + 1
    expect(tea.carbonAndEFactor.processMassIntensityNet).toBeCloseTo(
      tea.carbonAndEFactor.eFactorCompleteNet + 1,
      8,
    );
    expect(tea.feasibilityStatus).not.toBe("viable");
    expect(tea.minimumViableTon).toBeGreaterThan(rhPreset.singlePassTon);

    // Analytical consistency: evaluating catalyst cost at exact minimumViableTon achieves targetGrossMarginRatio
    const nonCatCost = tea.rawMaterialCostUsdPerKg + tea.solventAndEnergyCostUsdPerKg;
    const minTonDirect = computeMinimumViableTon({
      metal: rhPreset.metal,
      metalPriceUsdPerG: rhPreset.metalPriceUsdPerG,
      productMolecularWeightGPerMol: rhPreset.productMw,
      isolatedYieldPercent: rhPreset.isolatedYieldPercent,
      metalLoadingWtPercent: rhPreset.metalLoadingWtPercent,
      recycleFraction: rhPreset.recycleFraction,
      refiningLossPercent: rhPreset.refiningLossPercent,
      unrecoveredLigandOrSupportUsdPerMolMetal: rhPreset.unrecoveredLigandUsdPerMolMetal,
      productSellingPriceUsdPerKg: rhPreset.sellingPriceUsdPerKg,
      nonCatalystCostUsdPerKg: nonCatCost,
      targetGrossMarginRatio: rhPreset.targetGrossMarginRatio,
    });
    expect(minTonDirect.minimumViableTon).toBeCloseTo(tea.minimumViableTon, 6);

    const catAtMinTon = computeCatalystCostContribution({
      metal: rhPreset.metal,
      metalPriceUsdPerG: rhPreset.metalPriceUsdPerG,
      productMolecularWeightGPerMol: rhPreset.productMw,
      isolatedYieldPercent: rhPreset.isolatedYieldPercent,
      ton: minTonDirect.minimumViableTon,
      metalLoadingWtPercent: rhPreset.metalLoadingWtPercent,
      recycleFraction: rhPreset.recycleFraction,
      refiningLossPercent: rhPreset.refiningLossPercent,
      unrecoveredLigandOrSupportUsdPerMolMetal: rhPreset.unrecoveredLigandUsdPerMolMetal,
    });
    const achievedMargin =
      (rhPreset.sellingPriceUsdPerKg - (nonCatCost + catAtMinTon.totalCatalystCostUsdPerKg)) /
      rhPreset.sellingPriceUsdPerKg;
    expect(achievedMargin).toBeCloseTo(rhPreset.targetGrossMarginRatio, 6);

    const md = formatEarlyStageCatalystTeaMarkdown(tea);
    expect(md).toContain("Minimum Viable Single-Pass TON");
    expect(md).toContain("kg CO2e / kg");

    const svg = buildTeaCostAndCarbonSvg(tea);
    expect(svg).toContain("<svg");
    expect(svg).toContain("Variable Cost Attribution");
  });
});
