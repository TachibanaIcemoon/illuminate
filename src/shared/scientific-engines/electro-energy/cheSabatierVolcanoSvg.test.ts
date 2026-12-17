import { describe, expect, it } from "vitest";
import {
  analyzeCheReaction,
  analyzeCo2rrChe,
  analyzeHerChe,
  analyzeOerChe,
  analyzeOrrChe,
  BOLTZMANN_CONSTANT_EV_PER_K,
  buildSabatierVolcano,
  CO2RR_CO_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
  CO2RR_HCOOH_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
  computeCheStepFreeEnergy,
  OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
  renderCheSabatierVolcanoSvg,
  STANDARD_TEMPERATURE_K,
} from "./cheSabatierVolcanoSvg.js";

/**
 * Strict standalone SVG XML tag-balance & character-entity validator.
 */
function assertWellFormedSvgXml(svg: string): void {
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
  expect(svg.trim().endsWith("</svg>")).toBe(true);

  const hasUnescapedAmpersand = svg
    .replace(/&(amp|lt|gt|quot|apos);/g, "")
    .includes("&");
  expect(hasUnescapedAmpersand).toBe(false);

  const stack: string[] = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?(\/?)>/g;
  let match: RegExpExecArray | null;
  let seenRoot = false;

  while ((match = tagRegex.exec(svg)) !== null) {
    const full = match[0]!;
    const tagName = match[1]!;
    const selfClosing = match[3] === "/";
    const isClosing = full.startsWith("</");

    if (tagName === "svg" && !isClosing) {
      seenRoot = true;
    }
    if (selfClosing) {
      continue;
    }
    if (isClosing) {
      expect(stack.pop()).toBe(tagName);
    } else {
      stack.push(tagName);
    }
  }

  expect(seenRoot).toBe(true);
  expect(stack).toEqual([]);
}

describe("cheSabatierVolcanoSvg — Nørskov CHE Free-Energy Step & Sabatier Volcano Engine", () => {
  it("evaluates exact CHE ΔG(U, pH) = ΔE_DFT + ΔZPE − T·ΔS − e·U − k_B·T·ln(10)·pH and RHE pH invariance", () => {
    const T = STANDARD_TEMPERATURE_K; // 298.15 K
    const kBTln10 = BOLTZMANN_CONSTANT_EV_PER_K * T * Math.LN10;
    expect(kBTln10).toBeCloseTo(0.05915935, 7);

    // Acidic pH = 0, U = 1.23 V vs SHE
    const acidStep = computeCheStepFreeEnergy({
      deltaEDftEv: 1.45,
      deltaZpeEv: 0.35,
      deltaSEvPerK: 0.2 / T,
      temperatureK: T,
      potentialV: 1.23,
      pH: 0,
      potentialScale: "SHE",
    });
    expect(acidStep.deltaGZeroEv).toBeCloseTo(1.6, 8);
    expect(acidStep.deltaGEv).toBeCloseTo(1.6 - 1.23, 8);

    // Alkaline pH = 14 at the same U_RHE = 1.23 V => U_SHE = 1.23 - 14 * k_B*T*ln(10)
    const uSheAlkaline = 1.23 - 14 * kBTln10;
    const alkalineStep = computeCheStepFreeEnergy({
      deltaEDftEv: 1.45,
      deltaZpeEv: 0.35,
      tDeltaSEv: 0.2,
      temperatureK: T,
      potentialV: uSheAlkaline,
      pH: 14,
      potentialScale: "SHE",
    });
    expect(alkalineStep.potentialVvsRhe).toBeCloseTo(1.23, 8);
    expect(alkalineStep.phTermEv).toBeCloseTo(14 * kBTln10, 8);
    expect(alkalineStep.deltaGEv).toBeCloseTo(acidStep.deltaGEv, 10);

    // Passing U directly on RHE scale yields identical ΔG across pH
    const rheDirect = computeCheStepFreeEnergy({
      deltaEDftEv: 1.45,
      deltaZpeEv: 0.35,
      tDeltaSEv: 0.2,
      temperatureK: T,
      potentialV: 1.23,
      pH: 14,
      potentialScale: "RHE",
    });
    expect(rheDirect.potentialVvsShe).toBeCloseTo(uSheAlkaline, 8);
    expect(rheDirect.deltaGEv).toBeCloseTo(acidStep.deltaGEv, 10);
  });

  it("computes HER CHE steps, DFT+ZPE-TS adsorbate resolution, PDS switching, and Sabatier apex at ΔG_H* = 0 eV", () => {
    // Pt(111): ΔE_DFT(H*) = -0.33 eV, ΔZPE = +0.035 eV, TΔS = -0.205 eV => ΔG_H*° = -0.09 eV (strong binding)
    const ptHer = analyzeHerChe({
      deltaGH: { deltaEDftEv: -0.33, deltaZpeEv: 0.035, tDeltaSEv: -0.205 },
      potentialV: -0.09,
      pH: 0,
    });
    expect(ptHer.adsorbateFreeEnergiesZeroEv["H*"]).toBeCloseTo(-0.09, 8);
    expect(ptHer.pds.id).toBe("her-heyrovsky");
    expect(ptHer.limitingPotentialVvsRhe).toBeCloseTo(-0.09, 8);
    expect(ptHer.theoreticalOverpotentialV).toBeCloseTo(0.09, 8);
    expect(ptHer.allStepsDownhillAtAppliedPotential).toBe(true);

    // Au(111): ΔG_H*° = +0.42 eV (weak binding -> Volmer adsorption is PDS)
    const auHer = analyzeHerChe({ deltaGH: 0.42 });
    expect(auHer.pds.id).toBe("her-volmer");
    expect(auHer.limitingPotentialVvsRhe).toBeCloseTo(-0.42, 8);
    expect(auHer.theoreticalOverpotentialV).toBeCloseTo(0.42, 8);

    // Sabatier Volcano for HER with literature benchmark catalysts
    const herVolcano = buildSabatierVolcano({
      reaction: "HER",
      includeBenchmarkCatalysts: true,
    });
    expect(herVolcano.apex.descriptorEv).toBeCloseTo(0.0, 6);
    expect(herVolcano.apex.limitingPotentialVvsRhe).toBeCloseTo(0.0, 6);
    expect(herVolcano.apex.theoreticalOverpotentialV).toBeCloseTo(0.0, 6);
    // MoS2(edge) (0.08 eV) and Pt(111) (-0.09 eV) rank 1 & 2 ahead of Ni(111) and Ag(111)
    expect(herVolcano.bestCatalystId).toBe("mos2-edge");
    const ptRanked = herVolcano.catalysts.find((c) => c.id === "pt-111")!;
    expect(ptRanked.rank).toBe(2);
  });

  it("reproduces the Man–Nørskov 4e⁻ OER universal scaling wall (η_min = 0.37 V at ΔG_O* − ΔG_OH* = 1.60 eV) and ideal unscaled limit", () => {
    const oerVolcano = buildSabatierVolcano({
      reaction: "OER",
      includeBenchmarkCatalysts: true,
    });

    // Universal scaling ΔG_OOH* = ΔG_OH* + 3.20 eV => apex at ΔG_O* - ΔG_OH* = 1.60 eV, U_L = 1.60 V, η_min = 0.37 V
    expect(oerVolcano.apex.descriptorEv).toBeCloseTo(1.6, 5);
    expect(oerVolcano.apex.limitingPotentialVvsRhe).toBeCloseTo(1.6, 5);
    expect(oerVolcano.apex.theoreticalOverpotentialV).toBeCloseTo(
      1.6 - OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      5,
    );
    expect(oerVolcano.apex.scalingWallOverpotentialV).toBeCloseTo(0.37, 5);
    expect(oerVolcano.apex.strongBindingLegEquation).toBe(
      "O* + H2O(l) -> OOH* + H+ + e-",
    );
    expect(oerVolcano.apex.weakBindingLegEquation).toBe("OH* -> O* + H+ + e-");
    expect(oerVolcano.bestCatalystId).toBe("ruo2-110");

    // Breaking OOH*/OH* scaling (ΔG_OH* = 1.23, ΔG_O* = 2.46, ΔG_OOH* = 3.69) yields η_THEO = 0.00 V
    const idealBifunctionalOer = analyzeOerChe({
      deltaGOh: 1.23,
      deltaGO: 2.46,
      deltaGOoh: 3.69,
    });
    expect(idealBifunctionalOer.usedScalingRelations).toBe(false);
    expect(idealBifunctionalOer.overallReactionFreeEnergyZeroEv).toBeCloseTo(4.92, 8);
    expect(idealBifunctionalOer.limitingPotentialVvsRhe).toBeCloseTo(1.23, 8);
    expect(idealBifunctionalOer.theoreticalOverpotentialV).toBeCloseTo(0.0, 8);
  });

  it("evaluates 4e⁻ ORR scaling volcano peaking at ΔG_OH* = 0.86 eV (U_L = 0.86 V, η_min = 0.37 V) and Pt3Ni > Pt > Au trend", () => {
    const orrVolcano = buildSabatierVolcano({
      reaction: "ORR",
      includeBenchmarkCatalysts: true,
    });

    expect(orrVolcano.apex.descriptorEv).toBeCloseTo(0.86, 5);
    expect(orrVolcano.apex.limitingPotentialVvsRhe).toBeCloseTo(0.86, 5);
    expect(orrVolcano.apex.theoreticalOverpotentialV).toBeCloseTo(0.37, 5);
    expect(orrVolcano.apex.strongBindingLegEquation).toBe(
      "OH* + H+ + e- -> * + H2O(l)",
    );
    expect(orrVolcano.apex.weakBindingLegEquation).toBe(
      "O2(g) + * + H+ + e- -> OOH*",
    );

    // Pt(111) (ΔG_OH* = 0.79 eV) sits on strong-binding leg (OH* -> H2O PDS, U_L = 0.79 V, η = 0.44 V)
    const ptOrr = analyzeOrrChe({ deltaGOh: 0.79 });
    expect(ptOrr.pds.id).toBe("orr-4-h2o");
    expect(ptOrr.limitingPotentialVvsRhe).toBeCloseTo(0.79, 8);
    expect(ptOrr.theoreticalOverpotentialV).toBeCloseTo(0.44, 8);

    // Au(111) (ΔG_OH* = 1.34 eV) sits on weak-binding leg (O2 -> OOH* PDS, U_L = 1.72 - 1.34 = 0.38 V, η = 0.85 V)
    const auOrr = analyzeOrrChe({ deltaGOh: 1.34 });
    expect(auOrr.pds.id).toBe("orr-1-ooh");
    expect(auOrr.limitingPotentialVvsRhe).toBeCloseTo(0.38, 8);
    expect(auOrr.theoreticalOverpotentialV).toBeCloseTo(0.85, 8);

    // Weakening OH* binding by ~0.06 eV from Pt(111) to Pt3Ni(111) (0.85 eV) reaches near-apex rank 1
    expect(orrVolcano.bestCatalystId).toBe("pt3ni-111");
  });

  it("models 2e⁻ CO2RR in both 3-step COOH*/CO* scaling mode (CO poisoning vs activation) and 2-step HCOOH PCET mode", () => {
    // 1. 3-step CO2RR -> CO volcano with Hansen scaling ΔG_COOH* = 0.67·ΔG_CO* + 0.85 eV
    // Weak leg: η_1 = 0.67*x + 0.85 + U_eq; Strong leg (CO* desorption): η_3 = -x
    // Exact analytical intersection: 1.67*x = -(0.85 + U_eq) = -0.744 => x = -0.445509 eV
    const expectedApexCoEv = -(0.85 + CO2RR_CO_EQUILIBRIUM_POTENTIAL_V_VS_RHE) / 1.67;
    const coVolcano = buildSabatierVolcano({
      reaction: "CO2RR",
      co2rrProduct: "CO",
      includeBenchmarkCatalysts: true,
    });
    expect(coVolcano.descriptor).toBe("CO*");
    expect(coVolcano.apex.descriptorEv).toBeCloseTo(expectedApexCoEv, 5);
    expect(coVolcano.apex.theoreticalOverpotentialV).toBeCloseTo(-expectedApexCoEv, 5);
    expect(coVolcano.bestCatalystId).toBe("cu-211");

    // Strong-binding Pt(211) (ΔG_CO* = -1.12 eV) is limited by thermal CO* desorption
    const ptCo2rr = analyzeCo2rrChe({ deltaGCo: -1.12 });
    expect(ptCo2rr.pds.id).toBe("co2rr-3-co-desorp");
    expect(ptCo2rr.theoreticalOverpotentialV).toBeCloseTo(1.12, 6);

    // 2. 2-step PCET CO2RR -> HCOOH (U_eq = -0.199 V => ΔG_rxn° = +0.398 eV, apex at ΔG_HCOO* = +0.199 eV)
    const hcoohVolcano = buildSabatierVolcano({
      reaction: "CO2RR",
      co2rrProduct: "HCOOH",
    });
    expect(hcoohVolcano.descriptor).toBe("HCOO*");
    expect(hcoohVolcano.apex.descriptorEv).toBeCloseTo(
      -CO2RR_HCOOH_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      5,
    );
    expect(hcoohVolcano.apex.limitingPotentialVvsRhe).toBeCloseTo(
      CO2RR_HCOOH_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      5,
    );
    expect(hcoohVolcano.apex.theoreticalOverpotentialV).toBeCloseTo(0.0, 5);
  });

  it("tracks alkaline pH = 14 SHE limiting potentials and exact downhill step threshold", () => {
    const kBTln10 = BOLTZMANN_CONSTANT_EV_PER_K * STANDARD_TEMPERATURE_K * Math.LN10;
    const pH = 14;

    // RuO2(110) OER: ΔG_OH* = 1.21, ΔG_O* = 2.79, ΔG_OOH* = 4.39 => PDS is Step 3 (1.60 eV), U_L,RHE = 1.60 V
    const uLimShe = 1.6 - pH * kBTln10;

    const belowLimiting = analyzeOerChe({
      deltaGOh: 1.21,
      deltaGO: 2.79,
      deltaGOoh: 4.39,
      pH,
      potentialV: uLimShe - 0.05,
      potentialScale: "SHE",
    });
    expect(belowLimiting.limitingPotentialVvsRhe).toBeCloseTo(1.6, 8);
    expect(belowLimiting.limitingPotentialVvsShe).toBeCloseTo(uLimShe, 8);
    expect(belowLimiting.allStepsDownhillAtAppliedPotential).toBe(false);
    expect(belowLimiting.maxStepFreeEnergyAppliedEv).toBeCloseTo(0.05, 8);

    const aboveLimiting = analyzeOerChe({
      deltaGOh: 1.21,
      deltaGO: 2.79,
      deltaGOoh: 4.39,
      pH,
      potentialV: uLimShe + 0.02,
      potentialScale: "SHE",
    });
    expect(aboveLimiting.allStepsDownhillAtAppliedPotential).toBe(true);
    expect(aboveLimiting.maxStepFreeEnergyAppliedEv).toBeCloseTo(-0.02, 8);
  });

  it("conserves Hess's Law across cumulative CHE state ladders for HER, OER, ORR, and CO2RR", () => {
    const cases = [
      analyzeCheReaction({ reaction: "HER", deltaGH: -0.15 }),
      analyzeCheReaction({ reaction: "OER", deltaGOh: 1.15 }),
      analyzeCheReaction({ reaction: "ORR", deltaGOh: 0.82 }),
      analyzeCheReaction({ reaction: "CO2RR", deltaGCo: -0.35 }),
    ];

    const expectedZeroTotals = [
      0.0,
      4 * OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      -4 * OER_ORR_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
      -2 * CO2RR_CO_EQUILIBRIUM_POTENTIAL_V_VS_RHE,
    ];

    cases.forEach((res, idx) => {
      const terminalState = res.states[res.states.length - 1]!;
      expect(res.overallReactionFreeEnergyZeroEv).toBeCloseTo(
        expectedZeroTotals[idx]!,
        8,
      );
      expect(terminalState.freeEnergyZeroEv).toBeCloseTo(
        expectedZeroTotals[idx]!,
        8,
      );
      // At U = U_eq, overall ΔG_rxn(U_eq) must vanish identically to 0.0 eV
      expect(terminalState.freeEnergyEquilibriumEv).toBeCloseTo(0.0, 8);
    });
  });

  it("renders valid standalone Sabatier Volcano <svg> XML with upward apex geometry and XSS sanitization", () => {
    const oerVolcano = buildSabatierVolcano({
      reaction: "OER",
      catalysts: [
        {
          id: "ruo2",
          name: "RuO2 <110> & Ov",
          deltaGOh: 1.21,
          deltaGO: 2.79,
          deltaGOoh: 4.39,
          color: "#2563eb",
        },
        {
          id: "bad-color",
          name: 'IrO2 "rutile"',
          deltaGOh: 0.96,
          deltaGO: 2.27,
          deltaGOoh: 4.14,
          color: "javascript:alert(1)",
        },
      ],
    });

    // Test both default `-η_THEO` metric and inverted anodic `U_L` metric
    for (const yAxisMetric of ["neg_overpotential", "limiting_potential"] as const) {
      const svg = renderCheSabatierVolcanoSvg(oerVolcano, {
        title: "OER Sabatier Volcano <4e- & Scaling>",
        yAxisMetric,
      });

      assertWellFormedSvgXml(svg);
      expect(svg).toContain('class="volcano-curve"');
      expect(svg).toContain('data-role="sabatier-apex"');
      expect(svg).toContain('data-role="scaling-wall-line"');
      expect(svg).toContain('data-catalyst="ruo2"');
      expect(svg).toContain("RuO2 &lt;110&gt; &amp; Ov");
      expect(svg).not.toContain("javascript:alert");

      // Verify upward-pointing volcano tent in SVG y-down coordinates (apex Y < left & right leg Y)
      const curveMatch = svg.match(/class="volcano-curve"[^>]*d="([^"]+)"/);
      expect(curveMatch).not.toBeNull();
      const coords = [...curveMatch![1]!.matchAll(/[ML]\s+([\d.]+)\s+([\d.]+)/g)].map(
        (m) => ({ x: Number(m[1]), y: Number(m[2]) }),
      );
      expect(coords.length).toBeGreaterThan(20);
      const minCanvasY = Math.min(...coords.map((c) => c.y));
      expect(minCanvasY).toBeLessThan(coords[0]!.y - 25);
      expect(minCanvasY).toBeLessThan(coords[coords.length - 1]!.y - 25);
    }
  });

  it("enforces strict validation on non-physical temperatures, invalid ranges, and missing adsorbates", () => {
    expect(() =>
      computeCheStepFreeEnergy({ deltaEDftEv: 1.0, temperatureK: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      computeCheStepFreeEnergy({ deltaEDftEv: Number.NaN }),
    ).toThrow(RangeError);
    expect(() =>
      buildSabatierVolcano({
        reaction: "HER",
        descriptorRangeEv: [0.5, -0.5],
      }),
    ).toThrow(RangeError);
    expect(() =>
      buildSabatierVolcano({
        reaction: "HER",
        numPoints: 3,
      }),
    ).toThrow(RangeError);
    expect(() => analyzeCo2rrChe({ pathwayMode: "2step_pcet" })).toThrow(
      RangeError,
    );
  });
});
