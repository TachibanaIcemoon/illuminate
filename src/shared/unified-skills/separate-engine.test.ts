import { describe, expect, it } from "vitest";
import {
  analyzeCompoundSmiles,
  analyzeTlcImagePixels,
  buildColumnChromatographyPlan,
  buildSeparationPlanPayload,
  computeSelectivityAlpha,
  computeSpotRf,
  createCalibrationTlcPlatePixels,
  enrichCompoundWithSmilesAnalysis,
  evaluateSeparationFeedback,
  recalculateTlcFromManualCalibration,
  recommendEluentSystems,
  SEPARATION_PRESET_SYSTEMS,
} from "./separate-engine.js";

describe("Phase 5 Separate Scientific Engine (SMILES, Clean-Room TLC CV, Snyder Eluent & Flash Column)", () => {
  it("parses HMF, DFF, FFCA, Benzophenone, Benzhydrol, Benzopinacol & Morpholine SMILES accurately", () => {
    const hmf = analyzeCompoundSmiles("OCC1=CC=C(C=O)O1");
    const dff = analyzeCompoundSmiles("O=CC1=CC=C(C=O)O1");
    const ffca = analyzeCompoundSmiles("O=CC1=CC=C(C(=O)O)O1");

    expect(hmf.valid).toBe(true);
    expect(hmf.formula).toBe("C6H6O3");
    expect(hmf.molecularWeight).toBeCloseTo(126.11, 1);
    expect(hmf.hbd).toBe(1);
    expect(hmf.hba).toBe(3);
    expect(hmf.tpsa).toBeCloseTo(50.44, 1);
    expect(hmf.functionalGroups.some((g) => g.includes("呋喃"))).toBe(true);

    expect(dff.valid).toBe(true);
    expect(dff.formula).toBe("C6H4O3");
    expect(dff.molecularWeight).toBeCloseTo(124.09, 1);
    expect(dff.hbd).toBe(0);
    expect(dff.hba).toBe(3);
    expect(dff.tpsa).toBeCloseTo(47.28, 1);

    expect(ffca.valid).toBe(true);
    expect(ffca.formula).toBe("C6H4O4");
    expect(ffca.molecularWeight).toBeCloseTo(140.09, 1);
    expect(ffca.hasCarboxylicAcid).toBe(true);
    expect(ffca.tpsa).toBeCloseTo(67.51, 1);

    // Normal-phase silica adsorption polarity order: DFF (no OH) < HMF (1 OH) < FFCA (COOH)
    expect(dff.polarityIndex).toBeLessThan(hmf.polarityIndex);
    expect(hmf.polarityIndex).toBeLessThan(ffca.polarityIndex);

    // Photoreduction family: Benzophenone < Benzhydrol < Benzopinacol
    const bp = analyzeCompoundSmiles("O=C(c1ccccc1)c2ccccc2");
    const bh = analyzeCompoundSmiles("OC(c1ccccc1)c2ccccc2");
    const pinacol = analyzeCompoundSmiles("OC(c1ccccc1)(c2ccccc2)C(O)(c3ccccc3)c4ccccc4");

    expect(bp.formula).toBe("C13H10O");
    expect(bp.molecularWeight).toBeCloseTo(182.22, 1);
    expect(bp.tpsa).toBeCloseTo(17.07, 1);

    expect(bh.formula).toBe("C13H12O");
    expect(bh.molecularWeight).toBeCloseTo(184.24, 1);
    expect(bh.tpsa).toBeCloseTo(20.23, 1);

    expect(pinacol.formula).toBe("C26H22O2");
    expect(pinacol.molecularWeight).toBeCloseTo(366.46, 1);
    expect(pinacol.hbd).toBe(2);
    expect(pinacol.tpsa).toBeCloseTo(40.46, 1);

    expect(bp.polarityIndex).toBeLessThan(bh.polarityIndex);
    expect(bh.polarityIndex).toBeLessThan(pinacol.polarityIndex);

    // Basic amine check
    const morpholine = analyzeCompoundSmiles("C1COCCN1");
    expect(morpholine.formula).toBe("C4H9NO");
    expect(morpholine.molecularWeight).toBeCloseTo(87.12, 1);
    expect(morpholine.hasBasicAmine).toBe(true);
  });

  it("auto-detects TLC baseline, solvent front, lanes & spot Rf from pixel data and supports manual calibration", () => {
    const preset = SEPARATION_PRESET_SYSTEMS[0]; // HMF -> DFF 3-lane plate (5 spots)
    const fixture = createCalibrationTlcPlatePixels({
      width: 240,
      height: 360,
      baselineYNorm: 0.86,
      solventFrontYNorm: 0.14,
      spots: preset.calibrationSpots,
    });

    expect(fixture.isSyntheticCalibration).toBe(true);
    expect(fixture.label).toContain("合成校准");

    const compounds = preset.compounds.map((c) =>
      enrichCompoundWithSmilesAnalysis({ ...c }),
    );

    const analysis = analyzeTlcImagePixels(fixture, {
      imageName: fixture.label,
      eluentSystem: preset.defaultTlcEluentSystem,
      eluentRatio: preset.defaultTlcEluentRatio,
      compounds,
    });

    expect(analysis.baselineYNorm).toBeCloseTo(0.86, 1);
    expect(analysis.solventFrontYNorm).toBeCloseTo(0.14, 1);
    expect(analysis.spots).toHaveLength(5);

    // Lane 2 (crude mixture) has 3 spots at Rf ~ 0.56 (DFF), 0.27 (HMF), 0.09 (FFCA)
    const lane2Spots = analysis.spots.filter((s) => s.laneIndex === 2);
    expect(lane2Spots).toHaveLength(3);
    expect(lane2Spots[0].rf).toBeCloseTo(0.56, 1);
    expect(lane2Spots[1].rf).toBeCloseTo(0.27, 1);
    expect(lane2Spots[2].rf).toBeCloseTo(0.09, 1);

    // Target DFF spot should have Delta-Rf ~ 0.29 against HMF -> "easy" separation
    expect(analysis.nearestImpurityDeltaRf).toBeGreaterThan(0.24);
    expect(analysis.chromatographicSelectivityAlpha).toBeGreaterThan(2.5);
    expect(analysis.separationDifficulty).toBe("easy");

    // Manual drag calibration check
    expect(computeSpotRf(0.5, 0.9, 0.1)).toBeCloseTo(0.5, 3);
    expect(computeSelectivityAlpha(0.5, 0.25)).toBeCloseTo(3.0, 2);

    const shifted = recalculateTlcFromManualCalibration(
      {
        ...analysis,
        baselineYNorm: 0.9,
        solventFrontYNorm: 0.1,
      },
      compounds,
    );
    expect(shifted.manuallyCalibrated).toBe(true);
    for (const s of shifted.spots) {
      const expectedRf = computeSpotRf(s.yNorm, 0.9, 0.1);
      expect(s.rf).toBeCloseTo(expectedRf, 3);
    }
  });

  it("recommends Snyder-translated eluents with explicit applicability domain, +-sigma_Rf bounds, and acid/base modifiers", () => {
    const hmfPreset = SEPARATION_PRESET_SYSTEMS[0];
    const hmfCompounds = hmfPreset.compounds.map((c) => enrichCompoundWithSmilesAnalysis({ ...c }));

    // 1) Pre-TLC (SMILES-only): uncertainty must be >= +-0.14 Rf and exploratory confidence
    const preTlcRecs = recommendEluentSystems(hmfCompounds, undefined);
    expect(preTlcRecs.length).toBeGreaterThanOrEqual(4);
    expect(preTlcRecs[0].uncertaintyPlusMinusRf).toBeCloseTo(0.14, 2);
    expect(preTlcRecs[0].confidenceLevel).toBe("exploratory");
    expect(preTlcRecs[0].applicabilityDomain).toContain("SMILES");
    // FFCA has -COOH so modifier should recommend 0.5% AcOH
    expect(preTlcRecs[0].modifier).toContain("AcOH");

    // 2) Anchored to observed TLC where DFF Rf = 0.56 in 33% EtOAc:
    // Snyder translation must reduce EtOAc % (< 33%) to bring column Rf down to ~0.30, with +-0.06 uncertainty!
    const fixture = createCalibrationTlcPlatePixels();
    const tlc = analyzeTlcImagePixels(fixture, {
      imageName: fixture.label,
      eluentSystem: "Hexane / EtOAc",
      eluentRatio: "2 : 1 (33% EtOAc)",
      compounds: hmfCompounds,
    });
    const anchoredRecs = recommendEluentSystems(hmfCompounds, tlc);
    expect(anchoredRecs[0].uncertaintyPlusMinusRf).toBeCloseTo(0.06, 2);
    expect(anchoredRecs[0].confidenceLevel).toBe("high");
    expect(anchoredRecs[0].recommendedStrongPct).toBeLessThan(33);
    expect(anchoredRecs[0].applicabilityDomain).toContain("Snyder");

    // 3) Basic amine system (Buchwald morpholine coupling) recommends 0.5% Et3N (TEA) modifier
    const amineCompounds = SEPARATION_PRESET_SYSTEMS[2].compounds.map((c) =>
      enrichCompoundWithSmilesAnalysis({ ...c }),
    );
    const amineRecs = recommendEluentSystems(amineCompounds, undefined);
    expect(amineRecs[0].modifier).toContain("Et3N");
  });

  it("scales flash column silica mass by Delta-Rf (30:1 / 50:1 / 80:1), builds CV gradient & evaluates feedback", () => {
    const compounds = SEPARATION_PRESET_SYSTEMS[1].compounds.map((c) =>
      enrichCompoundWithSmilesAnalysis({ ...c }),
    );
    const recs = recommendEluentSystems(compounds, undefined);
    const eluent = recs[0];

    const easyCol = buildColumnChromatographyPlan({
      crudeMassMg: 500,
      eluent,
      deltaRf: 0.25,
    });
    const modCol = buildColumnChromatographyPlan({
      crudeMassMg: 500,
      eluent,
      deltaRf: 0.14,
    });
    const hardCol = buildColumnChromatographyPlan({
      crudeMassMg: 500,
      eluent,
      deltaRf: 0.06,
    });

    expect(easyCol.silicaToSampleRatio).toBe(30);
    expect(easyCol.silicaMassG).toBeCloseTo(15, 1);
    expect(modCol.silicaToSampleRatio).toBe(50);
    expect(modCol.silicaMassG).toBeCloseTo(25, 1);
    expect(hardCol.silicaToSampleRatio).toBe(80);
    expect(hardCol.silicaMassG).toBeCloseTo(40, 1);

    expect(modCol.bedHeightCm).toBeGreaterThan(9);
    expect(modCol.bedHeightCm).toBeLessThan(24);
    expect(modCol.gradientTable).toHaveLength(4);
    expect(modCol.targetFractionWindow).toContain("管");

    // Feedback diagnostics
    const tailingFb = evaluateSeparationFeedback({
      crudeMassMg: 500,
      isolatedMassMg: 390,
      isolatedPurityPct: 97.5,
      issueEncountered: "tailing",
      currentEluent: eluent,
      currentSilicaRatio: 50,
    });
    expect(tailingFb.isolatedYieldPct).toBeCloseTo(78, 1);
    expect(tailingFb.adjustmentSuggestion).toContain("Et3N");

    const coElutionFb = evaluateSeparationFeedback({
      crudeMassMg: 500,
      isolatedMassMg: 310,
      isolatedPurityPct: 84,
      issueEncountered: "co_elution",
      currentEluent: eluent,
      currentSilicaRatio: 50,
    });
    expect(coElutionFb.adjustmentSuggestion).toContain("80:1");

    const payload = buildSeparationPlanPayload({
      projectId: "proj-sep-1",
      title: "Benzhydrol Flash Purification",
      crudeMassMg: 500,
      compounds,
      feedback: coElutionFb,
      isSyntheticTlc: true,
    });
    expect(payload.columnPlan.silicaToSampleRatio).toBe(80);
    expect(payload.warnings.some((w) => w.includes("合成校准"))).toBe(true);
  });

  it("matches aromatic vs Kekule furan SMILES identically and detects stained spots on white silica plates", () => {
    const hmfKekule = analyzeCompoundSmiles("OCC1=CC=C(C=O)O1");
    const hmfAromatic = analyzeCompoundSmiles("OCc1ccc(C=O)o1");
    expect(hmfAromatic.formula).toBe(hmfKekule.formula);
    expect(hmfAromatic.molecularWeight).toBe(hmfKekule.molecularWeight);
    expect(hmfAromatic.hbd).toBe(hmfKekule.hbd);
    expect(hmfAromatic.hba).toBe(hmfKekule.hba);
    expect(hmfAromatic.tpsa).toBe(hmfKekule.tpsa);

    const bromoAnisole = analyzeCompoundSmiles("COc1ccc(Br)cc1");
    expect(bromoAnisole.formula).toBe("C7H7BrO");
    expect(bromoAnisole.molecularWeight).toBeCloseTo(187.03, 1);

    const benzonitrile = analyzeCompoundSmiles("N#Cc1ccccc1");
    expect(benzonitrile.formula).toBe("C7H5N");
    expect(benzonitrile.tpsa).toBeCloseTo(23.79, 1);

    // Render a white KMnO4 / p-anisaldehyde stained silica plate (200x300) with 2 purple-brown spots at Rf = 0.65 & 0.25
    const width = 200;
    const height = 300;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const basePx = 0.85 * height;
    const frontPx = 0.15 * height;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const idx = (y * width + x) * 4;
        let r = 242;
        let g = 243;
        let b = 238;
        if (x > 20 && x < 180 && (Math.abs(y - basePx) <= 1 || Math.abs(y - frontPx) <= 1)) {
          r = 145;
          g = 145;
          b = 145;
        }
        for (const rf of [0.65, 0.25]) {
          const cy = basePx - rf * (basePx - frontPx);
          const distSq = (x - 100) ** 2 + (y - cy) ** 2;
          if (distSq < 120) {
            const w = Math.exp(-distSq / 38);
            r = Math.round(r * (1 - 0.58 * w));
            g = Math.round(g * (1 - 0.78 * w));
            b = Math.round(b * (1 - 0.42 * w));
          }
        }
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }

    const stainedResult = analyzeTlcImagePixels(
      { width, height, rgba },
      { imageName: "Anisaldehyde Stained Plate", eluentSystem: "PE / Acetone", eluentRatio: "4 : 1" },
    );
    expect(stainedResult.baselineYNorm).toBeCloseTo(0.85, 1);
    expect(stainedResult.solventFrontYNorm).toBeCloseTo(0.15, 1);
    expect(stainedResult.spots).toHaveLength(2);
    expect(stainedResult.spots[0].rf).toBeCloseTo(0.65, 1);
    expect(stainedResult.spots[1].rf).toBeCloseTo(0.25, 1);
  });
});
