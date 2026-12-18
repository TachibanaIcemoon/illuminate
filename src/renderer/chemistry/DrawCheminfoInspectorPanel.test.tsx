import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { parseSmilesMolecularGraph } from "../../shared/scientific-engines/cheminfo/smilesMolecularGraph";
import { analyzeFormulaDbeMassPct } from "../../shared/scientific-engines/cheminfo/unsaturationDbeMassPct";
import { evaluateAdmeFromSmiles } from "../../shared/scientific-engines/cheminfo/admeLipinskiTpsaLogp";
import { butinaCluster } from "../../shared/scientific-engines/cheminfo/morganTanimotoSimilarity";
import {
  classifyAlkeneCoupling,
  classifyCyclohexaneCoupling,
  deriveKarplusParameters,
  solveKarplusDihedral,
} from "../../shared/scientific-engines/cheminfo/karplusVicinalDihedral";
import {
  CHEMINFO_MOLECULE_PRESETS,
  DrawCheminfoInspectorPanel,
  SIMILARITY_LIBRARY_PRESETS,
  buildElementalMassPctSvg,
  buildKarplusCurveSvg,
  buildQedDesirabilitySvg,
  buildSimilarityHeatmapSvg,
  parseCombustionCsv,
  parseCouplingBatchCsv,
  parseMultiRowSmilesLibrary,
} from "./DrawCheminfoInspectorPanel";

describe("DrawCheminfoInspectorPanel", () => {
  it("renders Tab 1 (OpenSMILES Graph, Hill Formula, DBE, Nitrogen Rule & Mass-%) via SSR without <kbd> or raw <svg>", () => {
    const html = renderToStaticMarkup(<DrawCheminfoInspectorPanel initialTab="graph" />);

    expect(html).toContain("C9H8O4");
    expect(html).toContain("DBE = 6");
    expect(html).toContain("PASS (0 Violations)");
    expect(html).toContain("Anal. Calcd for C9H8O4");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("renders Tab 2 (ADME Lipinski Ro5, Veber, Ertl TPSA, Wildman-Crippen cLogP & Bickerton QED) for Ibuprofen and XPhos ligand", () => {
    const ibuprofenSmiles = "CC(C)Cc1ccc(cc1)[C@@H](C)C(=O)O";
    const ibuHtml = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel initialSmiles={ibuprofenSmiles} initialTab="adme" />,
    );

    expect(ibuHtml).toContain("C13H18O2");
    expect(ibuHtml).toContain("37.30 Å²");
    expect(ibuHtml).toContain("PASS");
    expect(ibuHtml).toContain("data:image/svg+xml;charset=utf-8,");
    expect(ibuHtml).not.toContain("<kbd");
    expect(ibuHtml).not.toContain("<svg");

    const xphosPreset = CHEMINFO_MOLECULE_PRESETS.find((p) => p.id === "xphos")!;
    const xphosHtml = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel initialSmiles={xphosPreset.smiles} initialTab="adme" />,
    );
    expect(xphosHtml).toContain("cLogP &gt; 5");
  });

  it("renders Tab 3 (Multi-SMILES 1024-Bit Morgan ECFP4 Tanimoto Similarity Matrix & Butina Clustering)", () => {
    const html = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel
        initialTab="similarity"
        initialLibraryText={SIMILARITY_LIBRARY_PRESETS[0]!.csvText}
      />,
    );

    expect(html).toContain("6 Molecules");
    expect(html).toContain("Taylor-Butina Sphere-Exclusion Clusters");
    expect(html).toContain("Aspirin");
    expect(html).toContain("SalicylicAcid");
    expect(html).toContain("1024 on-bits");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("renders Tab 4 (Karplus-Altona Vicinal 3J_HH <-> Dihedral & Cyclohexane/Alkene Stereochemistry Solver)", () => {
    const html = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel initialTab="karplus" initialObservedJHz={10.2} />,
    );

    expect(html).toContain("ax-ax");
    expect(html).toContain("Karplus Parameterization");
    expect(html).toContain("Solved Torsion Roots");
    expect(html).toContain("H1-H2_ax_ax");
    expect(html).toContain("data:image/svg+xml;charset=utf-8,");
    expect(html).not.toContain("<kbd");
    expect(html).not.toContain("<svg");
  });

  it("supports collapsed Liquid Glass state and detects valence violations & odd/even Nitrogen Rule parities", () => {
    const collapsedHtml = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel defaultCollapsed={true} />,
    );
    expect(collapsedHtml).toContain("Expand Workbench");
    expect(collapsedHtml).toContain("C9H8O4");
    expect(collapsedHtml).not.toContain("Active OpenSMILES Structure");
    expect(collapsedHtml).not.toContain("<kbd");

    const invalidValenceHtml = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel initialSmiles="CC(=O)(O)=O" initialTab="graph" />,
    );
    expect(invalidValenceHtml).toContain("ALERT (1 Violation)");
    expect(invalidValenceHtml).toContain("over_valence");

    const paracetamolHtml = renderToStaticMarkup(
      <DrawCheminfoInspectorPanel initialSmiles="CC(=O)Nc1ccc(O)cc1" initialTab="graph" />,
    );
    expect(paracetamolHtml).toContain("N=1 (odd)");
    expect(paracetamolHtml).toContain("151 Da (odd)");
  });

  it("executes all 6 drug, Buchwald catalyst ligand, and Nitrogen-Rule presets deterministically across cheminfo engines", () => {
    expect(CHEMINFO_MOLECULE_PRESETS.length).toBeGreaterThanOrEqual(6);

    for (const preset of CHEMINFO_MOLECULE_PRESETS) {
      const graph = parseSmilesMolecularGraph(preset.smiles);
      expect(graph.isValidValence).toBe(true);
      expect(graph.hillFormula.length).toBeGreaterThan(0);

      const dbeRes = analyzeFormulaDbeMassPct(graph.hillFormula);
      expect(dbeRes.dbe).toBeGreaterThanOrEqual(4);
      expect(dbeRes.nitrogenRule.obeysClassicNitrogenRule).toBe(true);

      const adme = evaluateAdmeFromSmiles(preset.smiles, { desalt: true });
      expect(adme.mw).toBeCloseTo(dbeRes.molarMass, 1);
      expect(adme.qed).toBeGreaterThan(0);
      expect(adme.qed).toBeLessThanOrEqual(1);
    }

    const clustering = butinaCluster(
      CHEMINFO_MOLECULE_PRESETS.map((p) => ({ id: p.id, smiles: p.smiles })),
      { radius: 2, nBits: 1024, similarityCutoff: 0.4 },
    );
    expect(clustering.matrix.tanimotoMatrix).toHaveLength(CHEMINFO_MOLECULE_PRESETS.length);
    expect(clustering.clusterCount).toBeGreaterThanOrEqual(3);
  });

  it("parses CSV/TSV SMILES libraries, CHNS combustion data, and batch 3J_HH couplings accurately", () => {
    const lib = parseMultiRowSmilesLibrary(
      "ID, SMILES\nAspirin, CC(=O)Oc1ccccc1C(=O)O\nIbuprofen\tCC(C)Cc1ccc(cc1)C(C)C(=O)O\nc1ccccc1 Benzene",
    );
    expect(lib).toEqual([
      { id: "Aspirin", smiles: "CC(=O)Oc1ccccc1C(=O)O" },
      { id: "Ibuprofen", smiles: "CC(C)Cc1ccc(cc1)C(C)C(=O)O" },
      { id: "Benzene", smiles: "c1ccccc1" },
    ]);

    const comb = parseCombustionCsv("C, 60.00\nH, 4.48\nN: 0.00");
    expect(comb).toEqual({ C: 60, H: 4.48, N: 0 });

    const batch = parseCouplingBatchCsv(
      "H_ax_ax, 10.6\nH_alkene_E, 15.9",
      { preset: "altona1980", substituents: ["OH", "OR"] },
      ["OH", "OR"],
      true,
      ["OH", "OR"],
    );
    expect(batch).toHaveLength(2);
    expect(batch[0]!.cyclohexane.relationship).toBe("ax-ax");
    expect(batch[1]!.alkene.stereochemistry).toBe("E");
  });

  it("generates valid SVG strings for all 4 sub-tab visualizations and solves Karplus inverse branches", () => {
    const formulaRes = analyzeFormulaDbeMassPct("C9H8O4");
    const massSvg = buildElementalMassPctSvg(formulaRes);
    expect(massSvg).toContain("<svg");
    expect(massSvg).toContain("C9H8O4");

    const admeRes = evaluateAdmeFromSmiles("CC(=O)Oc1ccccc1C(=O)O");
    const qedSvg = buildQedDesirabilitySvg(admeRes);
    expect(qedSvg).toContain("<svg");
    expect(qedSvg).toContain("Bickerton QED");

    const clusterRes = butinaCluster(parseMultiRowSmilesLibrary(SIMILARITY_LIBRARY_PRESETS[1]!.csvText), {
      similarityCutoff: 0.45,
    });
    const heatSvg = buildSimilarityHeatmapSvg(clusterRes, "tanimoto");
    expect(heatSvg).toContain("<svg");
    expect(heatSvg).toContain("SPhos");

    const params = deriveKarplusParameters({ preset: "altona1980", substituents: ["OH", "OR"] });
    expect(params.A).toBeGreaterThan(5);
    const inv = solveKarplusDihedral(9.2, { preset: "altona1980", substituents: ["OH", "OR"] });
    expect(inv.withinModelRange).toBe(true);
    expect(inv.branchCount).toBeGreaterThanOrEqual(1);

    const chair = classifyCyclohexaneCoupling(2.0, { substituents: ["F", "OH"], includeEndocyclicCarbons: true });
    expect(["eq-eq", "ax-eq"]).toContain(chair.relationship);

    const alkeneZ = classifyAlkeneCoupling(6.8, { substituents: ["OMe", "alkyl"] });
    expect(alkeneZ.stereochemistry).toBe("Z");

    const karplusSvg = buildKarplusCurveSvg(inv, 175, 9.5);
    expect(karplusSvg).toContain("<svg");
    expect(karplusSvg).toContain("Karplus-Altona");
  });
});
