import { describe, expect, it } from "vitest";
import {
  ELECTROCHEMICAL_CONSTANTS,
  calculatePourbaixDiagram,
  classifyWaterRegion,
  compilePourbaixSystem,
  computeWaterStabilityAtPh,
  computeWaterStabilityWindow,
  evaluateHalfReactionAcrossPh,
  evaluateHalfReactionAtPh,
  evaluatePourbaixPoint,
  nernstThermalSlopeV,
  type HalfReactionDefinition,
  type PourbaixSpeciesDefinition,
} from "./pourbaixStabilityWindow.js";

describe("pourbaixStabilityWindow", () => {
  it("evaluates Nernst thermal slope and asymmetric stoichiometry half-reactions across pH and T", () => {
    const slope298 = nernstThermalSlopeV(298.15);
    const slope353 = nernstThermalSlopeV(353.15);
    expect(slope298).toBeCloseTo(0.0591593489, 8);
    expect(slope353).toBeCloseTo(0.0700725284, 8);
    expect(slope353 / slope298).toBeCloseTo(353.15 / 298.15, 12);

    // Dichromate reduction: Cr2O7^2- + 14 H+ + 6 e- <-> 2 Cr3+ + 7 H2O (a=1 != b=2)
    const dichromateRxn: HalfReactionDefinition = {
      oxidizedSpecies: "Cr2O7^2-",
      reducedSpecies: "Cr3+",
      a: 1,
      m: 14,
      n: 6,
      b: 2,
      c: 7,
      standardPotentialV: 1.33,
      oxidizedActivity: 1e-2,
      reducedActivity: 1e-3,
      waterActivity: 1.0,
    };

    const sweep = evaluateHalfReactionAcrossPh(dichromateRxn, {
      pHMin: 0,
      pHMax: 14,
      pHStep: 1,
      temperatureK: 298.15,
    });

    expect(sweep.equation).toBe("Cr2O7^2- + 14 H+ + 6 e- <-> 2 Cr3+ + 7 H2O");
    expect(sweep.points).toHaveLength(15);

    // log10(Q) at pH=0: 2*log10(1e-3) - 1*log10(1e-2) = -6 - (-2) = -4
    const expectedE0Ph0 = 1.33 - (slope298 / 6) * -4;
    const expectedSlope = -(14 / 6) * slope298;
    expect(sweep.interceptPh0VsSheV).toBeCloseTo(expectedE0Ph0, 8);
    expect(sweep.slopeVPerPh).toBeCloseTo(expectedSlope, 8);

    const atPh7 = sweep.points[7]!;
    expect(atPh7.pH).toBe(7);
    expect(atPh7.potentialVsSheV).toBeCloseTo(expectedE0Ph0 + 7 * expectedSlope, 8);
    expect(atPh7.potentialVsRheV).toBeCloseTo(
      expectedE0Ph0 + 7 * expectedSlope + 7 * slope298,
      8,
    );
  });

  it("handles pH-independent redox (m = 0) and pure acid-base hydrolysis (n = 0) equilibria", () => {
    const slope298 = nernstThermalSlopeV(298.15);

    // Pure redox: Fe3+ + e- <-> Fe2+ (m = 0, n = 1)
    const feRedox = evaluateHalfReactionAcrossPh(
      {
        oxidizedSpecies: "Fe3+",
        reducedSpecies: "Fe2+",
        m: 0,
        n: 1,
        standardPotentialV: 0.771,
        oxidizedActivity: 1e-3,
        reducedActivity: 1e-5,
      },
      { pHValues: [0, 7, 14] },
    );

    const expectedFeShe = 0.771 - slope298 * -2; // log10(1e-5 / 1e-3) = -2
    expect(feRedox.slopeVPerPh).toBeCloseTo(0, 12);
    expect(feRedox.equilibriumPh).toBeNull();
    for (const pt of feRedox.points) {
      expect(pt.potentialVsSheV).toBeCloseTo(expectedFeShe, 8);
      expect(pt.potentialVsRheV).toBeCloseTo(expectedFeShe + slope298 * pt.pH, 8);
    }

    // Pure chemical hydrolysis: Fe(OH)3(s) + 3 H+ <-> Fe3+ + 3 H2O (n = 0, m = 3)
    const feHydrolysis = evaluateHalfReactionAtPh(
      {
        oxidizedSpecies: "Fe(OH)3(s)",
        reducedSpecies: "Fe3+",
        a: 1,
        m: 3,
        n: 0,
        b: 1,
        c: 3,
        log10K: 4.89,
        oxidizedActivity: 1.0,
        reducedActivity: 1e-6,
      },
      7.0,
    );

    expect(feHydrolysis.isElectrochemical).toBe(false);
    expect(feHydrolysis.potentialVsSheV).toBeNull();
    // pH_eq = (log10K - log10([Fe3+])) / 3 = (4.89 - (-6)) / 3 = 3.63
    expect(feHydrolysis.equilibriumPh).toBeCloseTo(3.63, 8);
  });

  it("computes water HER/OER stability lines across pH, temperature, water activity, and overpotentials", () => {
    const slope298 = nernstThermalSlopeV(298.15);
    const stdWindow = computeWaterStabilityWindow({ pHMin: 0, pHMax: 14, pHStep: 7 });

    expect(stdWindow.points).toHaveLength(3);
    expect(stdWindow.thermodynamicWindowV).toBeCloseTo(1.229, 8);
    expect(stdWindow.slopeVPerPh).toBeCloseTo(-slope298, 8);

    const p0 = stdWindow.points[0]!;
    const p7 = stdWindow.points[1]!;
    const p14 = stdWindow.points[2]!;
    expect(p0.herPotentialVsSheV).toBeCloseTo(0, 10);
    expect(p0.oerPotentialVsSheV).toBeCloseTo(1.229, 10);
    expect(p7.herPotentialVsSheV).toBeCloseTo(-7 * slope298, 8);
    expect(p7.oerPotentialVsSheV).toBeCloseTo(1.229 - 7 * slope298, 8);
    expect(p14.oerPotentialVsSheV - p14.herPotentialVsSheV).toBeCloseTo(1.229, 10);

    // 80 °C (353.15 K) PEM electrolysis temperature shift
    const hotPoint = computeWaterStabilityAtPh(0, { temperatureK: 353.15 });
    const expectedHotOer = 1.229 + -0.000846 * (353.15 - 298.15);
    expect(hotPoint.oerPotentialVsSheV).toBeCloseTo(expectedHotOer, 8);
    expect(hotPoint.thermodynamicWindowV).toBeCloseTo(expectedHotOer, 8);
    expect(hotPoint.slopeVPerPh).toBeCloseTo(-nernstThermalSlopeV(353.15), 8);

    // Water-in-salt (a_H2O = 0.1) + kinetic overpotentials
    const wisPoint = computeWaterStabilityAtPh(7, {
      waterActivity: 0.1,
      herOverpotentialV: 0.35,
      oerOverpotentialV: 0.45,
    });
    // OER shifts positively by -(slope/4)*(2*log10(0.1)) = +0.5 * slope298
    expect(wisPoint.oerPotentialVsSheV - p7.oerPotentialVsSheV).toBeCloseTo(
      0.5 * slope298,
      8,
    );
    expect(wisPoint.practicalWindowV - wisPoint.thermodynamicWindowV).toBeCloseTo(
      0.8,
      10,
    );

    expect(classifyWaterRegion(7, 0.2)).toBe("water_stable");
    expect(classifyWaterRegion(7, -0.6)).toBe("hydrogen_evolution");
    expect(classifyWaterRegion(7, 1.1)).toBe("oxygen_evolution");
  });

  it("solves the 4-domain amphoteric Zn-H2O Pourbaix diagram with exact boundaries and triple points", () => {
    const znReactions: HalfReactionDefinition[] = [
      {
        oxidizedSpecies: "Zn2+",
        reducedSpecies: "Zn(s)",
        m: 0,
        n: 2,
        standardPotentialV: -0.7618,
      },
      {
        oxidizedSpecies: "ZnO(s)",
        reducedSpecies: "Zn(s)",
        m: 2,
        n: 2,
        c: 1,
        standardPotentialV: -0.439,
      },
      {
        oxidizedSpecies: "ZnO2^2-",
        reducedSpecies: "Zn(s)",
        m: 4,
        n: 2,
        c: 2,
        standardPotentialV: 0.441,
      },
    ];

    const diagram = calculatePourbaixDiagram({
      reactions: znReactions,
      defaultAqueousActivity: 1e-6,
      pHMin: 0,
      pHMax: 14,
      pHPoints: 29,
      potentialMinV: -1.5,
      potentialMaxV: 1.5,
      potentialPoints: 31,
    });

    // Probe 4 classic regions: immunity, acidic corrosion, neutral-alkaline passivation, alkaline corrosion
    const immunity = evaluatePourbaixPoint(
      { reactions: znReactions, defaultAqueousActivity: 1e-6 },
      4,
      -1.25,
    );
    expect(immunity.predominantSpecies).toBe("Zn(s)");
    expect(immunity.corrosionDomain).toBe("immunity");

    const acidCorrosion = evaluatePourbaixPoint(
      { reactions: znReactions, defaultAqueousActivity: 1e-6 },
      4,
      -0.4,
    );
    expect(acidCorrosion.predominantSpecies).toBe("Zn2+");
    expect(acidCorrosion.corrosionDomain).toBe("corrosion");

    const passivation = evaluatePourbaixPoint(
      { reactions: znReactions, defaultAqueousActivity: 1e-6 },
      10,
      -0.2,
    );
    expect(passivation.predominantSpecies).toBe("ZnO(s)");
    expect(passivation.corrosionDomain).toBe("passivation");

    const alkalineCorrosion = evaluatePourbaixPoint(
      { reactions: znReactions, defaultAqueousActivity: 1e-6 },
      13.5,
      -0.2,
    );
    expect(alkalineCorrosion.predominantSpecies).toBe("ZnO2^2-");
    expect(alkalineCorrosion.corrosionDomain).toBe("corrosion");

    // Verify analytical vertical acid-base boundaries & triple points
    const acidBaseLines = diagram.activeBoundaries
      .filter((b) => b.kind === "acid_base")
      .sort((a, b) => (a.equilibriumPh ?? 0) - (b.equilibriumPh ?? 0));

    expect(acidBaseLines).toHaveLength(2);
    // Zn2+ / ZnO(s): -0.7618 - 3*0.05915935 = -0.439 - 0.05915935*pH => pH ≈ 8.4565
    expect(acidBaseLines[0]!.equilibriumPh).toBeCloseTo(8.4565, 3);
    // ZnO(s) / ZnO2^2-: -0.439 - s*pH = 0.441 - 3*s - 2*s*pH => pH ≈ 11.8750
    expect(acidBaseLines[1]!.equilibriumPh).toBeCloseTo(11.875, 3);

    expect(diagram.triplePoints).toHaveLength(2);
    expect(diagram.triplePoints[0]!.pH).toBeCloseTo(8.4565, 3);
    expect(diagram.triplePoints[1]!.pH).toBeCloseTo(11.875, 3);
  });

  it("solves multi-nuclear Fe-H2O Pourbaix predominance from formation Gibbs free energies (ΔG°_f)", () => {
    const feSpecies: PourbaixSpeciesDefinition[] = [
      { id: "Fe(s)", deltaG0fJPerMol: 0, metalCount: 1, phase: "solid" },
      {
        id: "Fe2+",
        deltaG0fJPerMol: -78900,
        metalCount: 1,
        charge: 2,
        phase: "aqueous",
      },
      {
        id: "Fe3+",
        deltaG0fJPerMol: -4700,
        metalCount: 1,
        charge: 3,
        phase: "aqueous",
      },
      {
        id: "Fe3O4(s)",
        deltaG0fJPerMol: -1015400,
        metalCount: 3,
        oxygenCount: 4,
        phase: "solid",
      },
      {
        id: "Fe2O3(s)",
        deltaG0fJPerMol: -742200,
        metalCount: 2,
        oxygenCount: 3,
        phase: "solid",
      },
    ];

    const feSystem = compilePourbaixSystem({
      species: feSpecies,
      defaultAqueousActivity: 1e-6,
    });

    expect(evaluatePourbaixPoint(feSystem, 7, -0.85).predominantSpecies).toBe("Fe(s)");
    expect(evaluatePourbaixPoint(feSystem, 2, 0.2).predominantSpecies).toBe("Fe2+");
    expect(evaluatePourbaixPoint(feSystem, 0.5, 1.0).predominantSpecies).toBe("Fe3+");
    // Magnetite wedge at pH=10 between -0.678 V (Fe/Fe3O4) and -0.377 V (Fe3O4/Fe2O3)
    const magnetitePt = evaluatePourbaixPoint(feSystem, 10, -0.55);
    expect(magnetitePt.predominantSpecies).toBe("Fe3O4(s)");
    expect(magnetitePt.corrosionDomain).toBe("passivation");

    const hematitePt = evaluatePourbaixPoint(feSystem, 10, 0.4);
    expect(hematitePt.predominantSpecies).toBe("Fe2O3(s)");
    expect(hematitePt.corrosionDomain).toBe("passivation");
  });

  it("yields identical 2D grids between species ΔG°_f mode and multi-nuclear reaction-network mode (Cu-H2O)", () => {
    const F = ELECTROCHEMICAL_CONSTANTS.F_C_PER_MOL;
    const dgH2O = ELECTROCHEMICAL_CONSTANTS.WATER_LIQUID_DG0F_298_J_PER_MOL;

    const dgCu2Plus = 65500;
    const dgCu2O = -146000;
    const dgCuO = -129700;

    const speciesDiagram = calculatePourbaixDiagram({
      species: [
        { id: "Cu(s)", deltaG0fJPerMol: 0, metalCount: 1 },
        { id: "Cu2+", deltaG0fJPerMol: dgCu2Plus, metalCount: 1, charge: 2 },
        { id: "Cu2O(s)", deltaG0fJPerMol: dgCu2O, metalCount: 2, oxygenCount: 1 },
        { id: "CuO(s)", deltaG0fJPerMol: dgCuO, metalCount: 1, oxygenCount: 1 },
      ],
      defaultAqueousActivity: 1e-6,
      pHMin: 0,
      pHMax: 14,
      pHPoints: 15,
      potentialMinV: -0.6,
      potentialMaxV: 1.4,
      potentialPoints: 21,
    });

    // Equivalent half-reactions derived from exact ΔG°_rxn = -n*F*E°:
    // 1) Cu2+ + 2 e- <-> Cu(s): ΔG°_rxn = 0 - dgCu2Plus
    // 2) Cu2O(s) + 2 H+ + 2 e- <-> 2 Cu(s) + H2O (a=1, b=2!): ΔG°_rxn = dgH2O - dgCu2O
    // 3) 2 CuO(s) + 2 H+ + 2 e- <-> Cu2O(s) + H2O (a=2, b=1!): ΔG°_rxn = dgCu2O + dgH2O - 2*dgCuO
    const networkDiagram = calculatePourbaixDiagram({
      reactions: [
        {
          oxidizedSpecies: "Cu2+",
          reducedSpecies: "Cu(s)",
          m: 0,
          n: 2,
          standardPotentialV: dgCu2Plus / (2 * F),
        },
        {
          oxidizedSpecies: "Cu2O(s)",
          reducedSpecies: "Cu(s)",
          a: 1,
          b: 2,
          m: 2,
          n: 2,
          c: 1,
          standardPotentialV: -(dgH2O - dgCu2O) / (2 * F),
        },
        {
          oxidizedSpecies: "CuO(s)",
          reducedSpecies: "Cu2O(s)",
          a: 2,
          b: 1,
          m: 2,
          n: 2,
          c: 1,
          standardPotentialV: -(dgCu2O + dgH2O - 2 * dgCuO) / (2 * F),
        },
      ],
      defaultAqueousActivity: 1e-6,
      pHMin: 0,
      pHMax: 14,
      pHPoints: 15,
      potentialMinV: -0.6,
      potentialMaxV: 1.4,
      potentialPoints: 21,
    });

    // Verify automatic integer nuclearity inference for Cu2O(s) (metalCount = 2)
    const cu2oSummary = networkDiagram.speciesSummary.find(
      (s) => s.species === "Cu2O(s)",
    );
    expect(cu2oSummary?.metalCount).toBe(2);

    for (let p = 0; p < 15; p++) {
      for (let e = 0; e < 21; e++) {
        const cellA = speciesDiagram.grid[p]![e]!;
        const cellB = networkDiagram.grid[p]![e]!;
        expect(cellB.predominantSpecies).toBe(cellA.predominantSpecies);
        expect(cellB.corrosionDomain).toBe(cellA.corrosionDomain);
        expect(cellB.stabilityMarginJPerMolMetal).toBeCloseTo(
          cellA.stabilityMarginJPerMolMetal,
          5,
        );
      }
    }
  });

  it("distinguishes water-stable noble metals (Cu) from HER-unstable active metals (Zn) and closes area fractions", () => {
    const cuDiagram = calculatePourbaixDiagram({
      reactions: [
        {
          oxidizedSpecies: "Cu2+",
          reducedSpecies: "Cu(s)",
          m: 0,
          n: 2,
          standardPotentialV: 0.339,
        },
        {
          oxidizedSpecies: "CuO(s)",
          reducedSpecies: "Cu(s)",
          m: 2,
          n: 2,
          c: 1,
          standardPotentialV: 0.57,
        },
      ],
      defaultAqueousActivity: 1e-6,
    });

    const znDiagram = calculatePourbaixDiagram({
      reactions: [
        {
          oxidizedSpecies: "Zn2+",
          reducedSpecies: "Zn(s)",
          m: 0,
          n: 2,
          standardPotentialV: -0.7618,
        },
        {
          oxidizedSpecies: "ZnO(s)",
          reducedSpecies: "Zn(s)",
          m: 2,
          n: 2,
          c: 1,
          standardPotentialV: -0.439,
        },
      ],
      defaultAqueousActivity: 1e-6,
    });

    // Metallic Cu(s) is stable inside water's HER..OER window; metallic Zn(s) is purely below HER
    expect(cuDiagram.waterStableSpecies).toContain("Cu(s)");
    expect(znDiagram.waterStableSpecies).not.toContain("Zn(s)");

    const cuGridSum = cuDiagram.speciesSummary.reduce(
      (acc, s) => acc + s.gridAreaFraction,
      0,
    );
    const cuWaterSum = cuDiagram.speciesSummary.reduce(
      (acc, s) => acc + s.waterStableAreaFraction,
      0,
    );
    expect(cuGridSum).toBeCloseTo(1.0, 12);
    expect(cuWaterSum).toBeCloseTo(1.0, 12);
  });

  it("audits Hess's-law cycle discrepancy when redundant reactions are supplied", () => {
    // Fe3+/Fe2+ (0.771 V), Fe2+/Fe (-0.440 V) => exact Fe3+/Fe is (-0.880 + 0.771)/3 = -0.036333 V
    // Supplying textbook rounded -0.037 V introduces a 0.667 mV * 3 * F ≈ 193 J/(mol Fe) cycle discrepancy
    const compiled = compilePourbaixSystem({
      reactions: [
        {
          oxidizedSpecies: "Fe2+",
          reducedSpecies: "Fe(s)",
          m: 0,
          n: 2,
          standardPotentialV: -0.44,
        },
        {
          oxidizedSpecies: "Fe3+",
          reducedSpecies: "Fe2+",
          m: 0,
          n: 1,
          standardPotentialV: 0.771,
        },
        {
          oxidizedSpecies: "Fe3+",
          reducedSpecies: "Fe(s)",
          m: 0,
          n: 3,
          standardPotentialV: -0.037,
        },
      ],
    });

    const expectedDiscrepancy =
      Math.abs(-0.037 - (-2 * 0.44 + 0.771) / 3) *
      3 *
      ELECTROCHEMICAL_CONSTANTS.F_C_PER_MOL;
    expect(compiled.maxCycleDiscrepancyJPerMolMetal).toBeCloseTo(expectedDiscrepancy, 4);
  });

  it("validates physical constraints and rejects invalid or disconnected inputs", () => {
    expect(() => nernstThermalSlopeV(0)).toThrow(/temperatureK/);
    expect(() => nernstThermalSlopeV(-100)).toThrow(/temperatureK/);

    expect(() =>
      evaluateHalfReactionAtPh(
        {
          oxidizedSpecies: "Fe3+",
          reducedSpecies: "Fe2+",
          m: 0,
          n: 1,
          standardPotentialV: 0.771,
          oxidizedActivity: -1e-3,
        },
        7,
      ),
    ).toThrow(/oxidizedActivity/);

    expect(() =>
      evaluateHalfReactionAtPh(
        {
          oxidizedSpecies: "Fe3+",
          reducedSpecies: "Fe2+",
          m: 0,
          n: 1,
        },
        7,
      ),
    ).toThrow(/standardPotentialV/);

    // Disconnected reaction graph
    expect(() =>
      compilePourbaixSystem({
        reactions: [
          {
            oxidizedSpecies: "Fe2+",
            reducedSpecies: "Fe(s)",
            m: 0,
            n: 2,
            standardPotentialV: -0.44,
          },
          {
            oxidizedSpecies: "Cu2+",
            reducedSpecies: "Cu(s)",
            m: 0,
            n: 2,
            standardPotentialV: 0.34,
          },
        ],
      }),
    ).toThrow(/disconnected/i);

    // Conflicting explicit activities on same species across network
    expect(() =>
      compilePourbaixSystem({
        reactions: [
          {
            oxidizedSpecies: "Fe2+",
            reducedSpecies: "Fe(s)",
            m: 0,
            n: 2,
            standardPotentialV: -0.44,
            oxidizedActivity: 1e-6,
          },
          {
            oxidizedSpecies: "Fe3+",
            reducedSpecies: "Fe2+",
            m: 0,
            n: 1,
            standardPotentialV: 0.771,
            reducedActivity: 1e-3,
          },
        ],
      }),
    ).toThrow(/Conflicting explicit activities/);

    // Duplicate species IDs
    expect(() =>
      compilePourbaixSystem({
        species: [
          { id: "Fe(s)", deltaG0fJPerMol: 0 },
          { id: "Fe(s)", deltaG0fJPerMol: 0 },
        ],
      }),
    ).toThrow(/Duplicate species id/);
  });
});
