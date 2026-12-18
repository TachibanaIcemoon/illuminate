import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PHOTOREDOX_CATALYST_ATLAS,
  evaluateDirectHatCatalysts,
  matchPhotoredoxCatalysts,
  matchTripletEnergySensitizers,
} from "../../shared/scientific-engines/cheminfo/photoredoxCatalystMatcher";
import {
  compareSolventPkaShift,
  evaluateDeprotonation,
  recommendBasesForSubstrate,
} from "../../shared/scientific-engines/cheminfo/organicPkaBaseMatcher";
import { balanceChemicalEquation } from "../../shared/scientific-engines/cheminfo/algebraicRedoxBalancer";
import { formatExperimentalParagraph } from "../../shared/scientific-engines/bio-manuscript/acsExperimentalProseFormatter";
import { exportPublicationTable } from "../../shared/scientific-engines/bio-manuscript/publicationTableBooktabsExporter";
import {
  DrawSynthesisAndProsePanel,
  buildCrossSolventPkaSvg,
  buildPhotoredoxWindowSvg,
  parseBatchPhotoredoxCsv,
  parseBatchRedoxEquations,
  parseDelimitedPublicationTable,
  parseH1NmrPeaksTsv,
  parsePolyfunctionalPkaSites,
  parseReagentsTsv,
  toSvgDataUri,
} from "./DrawSynthesisAndProsePanel";

describe("DrawSynthesisAndProsePanel SSR & Deterministic Chemistry / Manuscript Engines", () => {
  it("1. renders collapsible Liquid Glass workbench on Photoredox & Dexter E_T sub-tab via <img data:image/svg+xml> without raw <svg> or keyboard tags", () => {
    const collapsedHtml = renderToStaticMarkup(
      createElement(DrawSynthesisAndProsePanel, { defaultExpanded: false }),
    );
    expect(collapsedHtml).toContain('data-testid="draw-synthesis-prose-panel"');
    expect(collapsedHtml).toContain("rgba(37,99,235,0.16)");
    expect(collapsedHtml).toContain("Expand Workbench");
    expect(collapsedHtml).not.toContain('data-testid="tab-panel-photoredox"');

    const html = renderToStaticMarkup(
      createElement(DrawSynthesisAndProsePanel, {
        defaultExpanded: true,
        initialTab: "photoredox",
      }),
    );
    expect(html).toContain('data-testid="tab-panel-photoredox"');
    expect(html).toContain('data-testid="kpi-photoredox-feasible-count"');
    expect(html).toContain('data-testid="kpi-photoredox-top-catalyst"');
    expect(html).toContain('data-testid="photoredox-window-svg-img"');
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).toContain('data-testid="photoredox-matches-table"');
    expect(html).toContain("4CzIPN");
    expect(html.toLowerCase()).not.toContain("<svg");
    expect(html.toLowerCase()).not.toContain("<" + "kbd");
  });

  it("2. executes 24-photocatalyst Rehm-Weller SET matching, Dexter E_T sensitization, and TBADT direct-HAT screening", () => {
    expect(PHOTOREDOX_CATALYST_ATLAS.length).toBe(24);

    const dualNiReport = matchPhotoredoxCatalysts({
      substrateEOxV: 0.95,
      turnoverERedV: -1.1,
      referenceElectrode: "SCE",
      preferredCycle: "reductive",
      irradiationWavelengthNm: 427,
      requireClosedCycle: true,
    });
    expect(dualNiReport.feasibleMatches.length).toBeGreaterThan(0);
    const topIds = dualNiReport.feasibleMatches.map((m) => m.catalyst.id);
    expect(topIds).toContain("[Ir(dF(CF3)ppy)2(dtbbpy)]+");
    expect(topIds).toContain("4CzIPN");

    const tripletMatches = matchTripletEnergySensitizers(58.5, {
      irradiationWavelengthNm: 427,
    });
    const feasibleEnT = tripletMatches.filter((m) => m.isFeasible);
    expect(feasibleEnT.length).toBeGreaterThan(0);
    expect(feasibleEnT[0]!.catalyst.tripletEnergyKcalMol).toBeGreaterThanOrEqual(57.5);

    const hatHydridic = evaluateDirectHatCatalysts(93.0, "hydridic");
    expect(hatHydridic.length).toBeGreaterThan(0);
    expect(hatHydridic[0]!.catalyst.id).toBe("TBADT");
    expect(hatHydridic[0]!.isFeasible).toBe(true);
    expect(hatHydridic[0]!.bdeMarginKcalMol).toBeCloseTo(5.0, 2);

    const hatProtic = evaluateDirectHatCatalysts(93.0, "protic");
    expect(hatProtic[0]!.polarityMatched).toBe(false);
    expect(hatProtic[0]!.isFeasible).toBe(false);

    const svg = buildPhotoredoxWindowSvg(dualNiReport, 6);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(toSvgDataUri(svg)).toContain("data:image/svg+xml;charset=utf-8,%3Csvg");
  });

  it("3. renders Cross-Solvent (H2O / DMSO / MeCN) pKa & Optimal Base Advisor sub-tab and audits NaH + DMSO hazard & protic-aprotic inversion", () => {
    const html = renderToStaticMarkup(
      createElement(DrawSynthesisAndProsePanel, {
        defaultExpanded: true,
        initialTab: "pka-base",
      }),
    );
    expect(html).toContain('data-testid="tab-panel-pka-base"');
    expect(html).toContain('data-testid="kpi-pka-substrate"');
    expect(html).toContain('data-testid="kpi-pka-advantage"');
    expect(html).toContain('data-testid="cross-solvent-pka-svg-img"');
    expect(html).toContain('data-testid="pka-recommended-bases-table"');
    expect(html.toLowerCase()).not.toContain("<svg");
    expect(html.toLowerCase()).not.toContain("<" + "kbd");

    // Protic-to-aprotic equilibrium inversion: Acetic acid + Et3N in H2O vs DMSO/MeCN
    const hoacShift = compareSolventPkaShift("aliphatic_carboxylic_acid", "et3n");
    expect(hoacShift.pkaBySolvent.H2O).toBeCloseTo(4.76, 2);
    expect(hoacShift.pkaBySolvent.DMSO).toBeCloseTo(12.3, 2);
    expect(hoacShift.pkaBySolvent.MeCN).toBeCloseTo(23.51, 2);
    expect(hoacShift.baseComparisonBySolvent?.H2O.isQuantitativeGt99Pct).toBe(true);
    expect(hoacShift.baseComparisonBySolvent?.DMSO.isQuantitativeGt99Pct).toBe(false);
    expect(hoacShift.baseComparisonBySolvent?.MeCN.isQuantitativeGt99Pct).toBe(false);

    // Critical process-safety runaway hazard: NaH in DMSO
    const nahDmso = evaluateDeprotonation({
      substrate: "indole_nh",
      base: "nah",
      solvent: "DMSO",
    });
    expect(nahDmso.hasCriticalHazard).toBe(true);
    expect(nahDmso.warnings.some((w) => w.code === "NAH_DMSO_RUNAWAY_HAZARD")).toBe(true);

    // Optimal mild base recommendation for malonate diester with ester sensitivity
    const malonateRec = recommendBasesForSubstrate({
      substrate: "malonate_diester",
      solvent: "DMSO",
      target: "mild_selective",
      hasEsterGroup: true,
      requireNonNucleophilic: false,
    });
    expect(malonateRec.topRecommendations.length).toBeGreaterThan(0);
    expect(malonateRec.topRecommendations[0]!.isRecommended).toBe(true);
    expect(malonateRec.topRecommendations[0]!.evaluation.hasCriticalHazard).toBe(false);

    const ladderSvg = buildCrossSolventPkaSvg(hoacShift);
    expect(ladderSvg).toContain("H2O");
    expect(ladderSvg).toContain("DMSO");
    expect(ladderSvg).toContain("MeCN");
  });

  it("4. renders Exact BigInt Nullspace Redox Balancer sub-tab and balances acidic, basic, disproportionation, and 1176-electron equations", () => {
    const html = renderToStaticMarkup(
      createElement(DrawSynthesisAndProsePanel, {
        defaultExpanded: true,
        initialTab: "redox-balancer",
      }),
    );
    expect(html).toContain('data-testid="tab-panel-redox-balancer"');
    expect(html).toContain('data-testid="redox-balanced-equation-card"');
    expect(html).toContain("2 MnO4- + 5 C2O4^2- + 16 H+ -&gt; 2 Mn2+ + 10 CO2 + 8 H2O");
    expect(html).toContain("10 e⁻");
    expect(html).toContain('data-testid="redox-stoichiometry-matrix"');
    expect(html).toContain('data-testid="redox-transfers-table"');
    expect(html.toLowerCase()).not.toContain("<svg");
    expect(html.toLowerCase()).not.toContain("<" + "kbd");

    // Basic medium completion: MnO4- + I- -> MnO2 + IO3-
    const basicPerm = balanceChemicalEquation("MnO4- + I- -> MnO2 + IO3-", {
      medium: "basic",
    });
    expect(basicPerm.balancedEquation).toBe("2 MnO4- + I- + H2O -> 2 MnO2 + IO3- + 2 OH-");
    expect(basicPerm.isChargeBalanced).toBe(true);
    expect(basicPerm.electronsTransferred).toBe(6);

    // Alkaline disproportionation: Cl2 -> Cl- + ClO3-
    const cl2Disp = balanceChemicalEquation("Cl2 -> Cl- + ClO3-", { medium: "basic" });
    expect(cl2Disp.balancedEquation).toBe("3 Cl2 + 6 OH- -> 5 Cl- + ClO3- + 3 H2O");
    expect(cl2Disp.isDisproportionation).toBe(true);
    expect(cl2Disp.electronsTransferred).toBe(5);

    // 1176-electron high-coefficient coordination complex exact BigInt nullspace test
    const complexRes = balanceChemicalEquation(
      "[Cr(N2H4CO)6]4[Cr(CN)6]3 + KMnO4 + H2SO4 -> K2Cr2O7 + MnSO4 + CO2 + KNO3 + K2SO4 + H2O",
      { medium: "as_written" },
    );
    expect(complexRes.reactantCoefficients).toEqual([10, 1176, 1399]);
    expect(complexRes.productCoefficients).toEqual([35, 1176, 420, 660, 223, 1879]);
    expect(complexRes.electronsTransferred).toBe(5880);
    expect(complexRes.isChargeBalanced).toBe(true);
  });

  it("5. renders Manuscript Prose & Booktabs Exporter sub-tab with JOC/RSC output and live three-line table preview", () => {
    const html = renderToStaticMarkup(
      createElement(DrawSynthesisAndProsePanel, {
        defaultExpanded: true,
        initialTab: "manuscript-prose",
      }),
    );
    expect(html).toContain('data-testid="tab-panel-manuscript-prose"');
    expect(html).toContain('data-testid="kpi-prose-readiness"');
    expect(html).toContain("Publication Ready");
    expect(html).toContain('data-testid="kpi-prose-hrms"');
    expect(html).toContain('data-testid="prose-formatted-output"');
    expect(html).toContain("tert-Butyl 2-(4-fluorophenyl)pyrrolidine-1-carboxylate (3a).");
    expect(html).toContain('data-testid="booktabs-live-preview"');
    expect(html).toContain('data-testid="table-exported-code"');
    expect(html).toContain("\\toprule");
    expect(html).toContain("\\midrule");
    expect(html).toContain("\\bottomrule");
    expect(html.toLowerCase()).not.toContain("<svg");
    expect(html.toLowerCase()).not.toContain("<" + "kbd");
  });

  it("6. enforces Zero-Fabrication J. Org. Chem. & RSC formatting rules and exact 5.0 ppm HRMS / NMR consistency audits", () => {
    const h1Peaks = parseH1NmrPeaksTsv(
      "7.38 | dd | 8.6/5.4 | 2 | ArH\n7.01 | t | 8.7 | 2 | ArH\n4.82 | dd | 8.1/3.4 | 1 | NCH\n3.60-3.44 | m | - | 2 | NCH2\n2.31-2.15 | m | - | 1 | CH2\n1.98-1.84 | m | - | 3 | CH2\n1.41 | s | - | 9 | Boc-tBu",
    );
    expect(h1Peaks.length).toBe(7);

    const passRes = formatExperimentalParagraph({
      titleCompound: "tert-Butyl 2-(4-fluorophenyl)pyrrolidine-1-carboxylate",
      compoundLabel: "3a",
      molecularFormula: "C15H20FNO2",
      physicalState: "solid",
      appearance: "white crystalline solid",
      scale: { mmol: 0.5 },
      yield: { massMg: 122.0, percent: 92 },
      mp: { lowC: 78, highC: 79 },
      h1Nmr: { frequencyMhz: 400, solvent: "CDCl3", peaks: h1Peaks },
      c13Nmr: {
        frequencyMhz: 101,
        solvent: "CDCl3",
        peaks: [161.6, 154.6, 140.5, 127.1, 115.1, 79.4, 60.6, 46.9, 36.0, 28.5, 23.3],
      },
      f19Nmr: { frequencyMhz: 376, solvent: "CDCl3", peaks: [-116.8] },
      hrms: { ionization: "ESI-TOF", adduct: "[M + Na]+", foundMz: 288.1372 },
    });

    expect(passRes.audit.zeroFabricationVerified).toBe(true);
    expect(passRes.audit.isPublicationReady).toBe(true);
    expect(passRes.audit.hrmsAudit?.within5Ppm).toBe(true);
    expect(passRes.audit.nmrAudit?.protonDelta).toBe(0);
    // IR and opticalRotation were omitted -> strictly not fabricated in JOC or RSC prose!
    expect(passRes.omittedFields).toContain("ir");
    expect(passRes.omittedFields).toContain("opticalRotation");
    expect(passRes.jocText).not.toContain("IR");
    expect(passRes.rscText).not.toContain("νmax");
    expect(passRes.jocLatex).toContain("$^{13}$C\\{$^{1}$H\\} NMR");
    expect(passRes.rscText).toContain("requires 288.1370");

    // Failing HRMS (> 5.0 ppm drift) audit
    const driftRes = formatExperimentalParagraph({
      titleCompound: "Methyl 4-acetylbenzoate",
      molecularFormula: "C10H10O3",
      h1Nmr: { frequencyMhz: 400, solvent: "CDCl3", peaks: [{ shift: 3.95, integration: 3 }] },
      c13Nmr: { frequencyMhz: 101, solvent: "CDCl3", peaks: [197.6, 166.3] },
      hrms: { ionization: "ESI-TOF", adduct: "[M + H]+", foundMz: 179.0745 },
    });
    expect(driftRes.audit.isPublicationReady).toBe(false);
    expect(driftRes.audit.hrmsAudit?.within5Ppm).toBe(false);
    expect(driftRes.audit.errors.some((e) => e.includes("5 ppm audit failed"))).toBe(true);
  });

  it("7. parses delimited screening tables and exports LaTeX booktabs, Word three-line HTML, and GFM Markdown with bold best & underlined second-best metrics", () => {
    const spec = parseDelimitedPublicationTable(
      [
        "Entry | Photocatalyst | Base | Yield (%) [max] | E-Factor [min]",
        "1 | [Ru(bpy)3]Cl2 | K2CO3 | 54.2 ± 2.1 | 18.4",
        "2 | [Ir(dF(CF3)ppy)2(dtbbpy)]PF6 | Cs2CO3 | 91.6 ± 1.1^a | 7.2",
        "3 | 4CzIPN | Cs2CO3 | 94.8 ± 0.9^a | 5.8",
      ].join("\n"),
      {
        caption: "Photoredox Screening Summary",
        tableNumber: 1,
        label: "tab:screen",
        footnotesRaw: "a: Isolated yield on 0.50 mmol scale.",
        highlightSecondBest: true,
      },
    );

    const exported = exportPublicationTable(spec);
    expect(exported.warnings).toEqual([]);
    expect(exported.columnStats["col_3"]?.bestRowIndices).toEqual([2]);
    expect(exported.columnStats["col_3"]?.secondBestRowIndices).toEqual([1]);
    expect(exported.columnStats["col_4"]?.bestRowIndices).toEqual([2]);

    // LaTeX booktabs assertions
    expect(exported.latex).toContain("\\toprule");
    expect(exported.latex).toContain("\\midrule");
    expect(exported.latex).toContain("\\bottomrule");
    expect(exported.latex).toContain("\\textbf{94.8 $\\pm$ 0.9}");
    expect(exported.latex).toContain("\\underline{91.6 $\\pm$ 1.1}");
    expect(exported.latex).toContain("Cs\\textsubscript{2}CO\\textsubscript{3}");

    // Word three-line HTML assertions
    expect(exported.wordHtml).toContain("1.5pt solid #000000");
    expect(exported.wordHtml).toContain("<strong>94.8 ± 0.9</strong>");
    expect(exported.wordHtml).toContain("Cs<sub>2</sub>CO<sub>3</sub>");

    // GFM Markdown assertions
    expect(exported.markdown).toContain("**94.8 ± 0.9**");
    expect(exported.markdown).toContain("<u>91.6 ± 1.1</u>");
  });

  it("8. parses multi-row CSV/TSV batch helpers for photoredox scopes, polyfunctional pKa sites, redox equations, and reagent tables", () => {
    const batchPhoto = parseBatchPhotoredoxCsv(
      "Substrate, E_ox, E_red, E_T\nBoc-Pro-OCs, 0.95, -, 58.0\nArylBromide, -, -1.95, 62.0",
    );
    expect(batchPhoto).toEqual([
      { label: "Boc-Pro-OCs", eOxV: 0.95, eRedV: undefined, eTKcalMol: 58.0 },
      { label: "ArylBromide", eOxV: undefined, eRedV: -1.95, eTKcalMol: 62.0 },
    ]);

    const sites = parsePolyfunctionalPkaSites("C4-OH, phenol\nN1-H, indole_nh");
    expect(sites.length).toBe(2);
    expect(sites[0]).toEqual({ siteLabel: "C4-OH", groupOrPka: "phenol" });

    const redoxBatch = parseBatchRedoxEquations(
      "MnO4- + Fe2+ -> Mn2+ + Fe3+ | acidic\nCl2 -> Cl- + ClO- | basic",
    );
    expect(redoxBatch).toEqual([
      { equation: "MnO4- + Fe2+ -> Mn2+ + Fe3+", medium: "acidic" },
      { equation: "Cl2 -> Cl- + ClO-", medium: "basic" },
    ]);

    const reagents = parseReagentsTsv(
      "N-Boc-proline | substrate | 107.6 | 0.50 | 1.0 | limiting\n4CzIPN | catalyst | 3.9 | 0.005 | 1.0% | false",
    );
    expect(reagents.length).toBe(2);
    expect(reagents[0]?.isLimiting).toBe(true);
    expect(reagents[1]?.molPercent).toBe(1.0);
  });
});
