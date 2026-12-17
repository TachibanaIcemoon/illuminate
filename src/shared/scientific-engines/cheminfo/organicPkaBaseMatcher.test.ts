import { describe, expect, it } from "vitest";
import {
  DEPROTONATION_BASE_CATALOG,
  ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG,
  compareSolventPkaShift,
  computeClosedSystemDeprotonationFraction,
  computeEquilibriumDeprotonationFraction,
  evaluateDeprotonation,
  findBasePka,
  findFunctionalGroupPka,
  recommendBasesForSubstrate,
} from "./organicPkaBaseMatcher.js";

describe("Bordwell/Evans Organic pKa (H2O / DMSO / MeCN) & Deprotonation Base Selector", () => {
  it("curates >=35 organic functional groups and >=20 bases with valid H2O, DMSO, and MeCN literature pKa values", () => {
    expect(ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG.length).toBeGreaterThanOrEqual(35);
    expect(DEPROTONATION_BASE_CATALOG.length).toBeGreaterThanOrEqual(20);

    const fgIds = new Set(ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG.map((e) => e.id));
    expect(fgIds.size).toBe(ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG.length);

    for (const fg of ORGANIC_FUNCTIONAL_GROUP_PKA_CATALOG) {
      expect(Number.isFinite(fg.pka.H2O)).toBe(true);
      expect(Number.isFinite(fg.pka.DMSO)).toBe(true);
      expect(Number.isFinite(fg.pka.MeCN)).toBe(true);
    }

    const baseIds = new Set(DEPROTONATION_BASE_CATALOG.map((b) => b.id));
    expect(baseIds.size).toBe(DEPROTONATION_BASE_CATALOG.length);

    // Spot-check Bordwell (DMSO), Evans (H2O), and Kütt/Leito (MeCN) benchmarks
    expect(findFunctionalGroupPka("acetic acid")?.pka).toEqual({
      H2O: 4.76,
      DMSO: 12.3,
      MeCN: 23.51,
    });
    expect(findFunctionalGroupPka("phenol")?.pka).toEqual({
      H2O: 9.95,
      DMSO: 18.0,
      MeCN: 29.14,
    });
    expect(findFunctionalGroupPka("Meldrum's acid")?.pka.DMSO).toBeCloseTo(7.32, 2);
    expect(findFunctionalGroupPka("diethyl malonate")?.pka.DMSO).toBeCloseTo(16.4, 2);
    expect(findFunctionalGroupPka("acetone")?.pka.DMSO).toBeCloseTo(26.5, 2);
    expect(findFunctionalGroupPka("terminal alkyne")?.pka.DMSO).toBeCloseTo(28.8, 2);
    expect(findFunctionalGroupPka("fluorene")?.pka.DMSO).toBeCloseTo(22.6, 2);

    expect(findBasePka("DBU")?.pkaBHPlus).toEqual({
      H2O: 13.5,
      DMSO: 13.9,
      MeCN: 24.34,
    });
    expect(findBasePka("Hünig's base")?.id).toBe("dipea");
    expect(findBasePka("KOtBu")?.pkaBHPlus.DMSO).toBeCloseTo(32.2, 2);
    expect(findBasePka("LDA")?.pkaBHPlus.DMSO).toBeCloseTo(35.7, 2);
  });

  it("computes exact equilibrium deprotonation fraction 1 / (1 + 10^(pKa_sub - pKa_BH+)) and standard free energy DeltaG°", () => {
    // Equal pKa -> 50% equilibrium deprotonation, DeltaG° = 0
    expect(computeEquilibriumDeprotonationFraction(18.0, 18.0)).toBeCloseTo(0.5, 10);

    // +2.0 pKa base advantage -> 1 / 1.01 = 99.0099% (>99% quantitative threshold)
    const quantRes = evaluateDeprotonation({
      substrate: { customPka: 16.0, name: "Model Carbon Acid" },
      base: { customConjugateAcidPka: 18.0, name: "Model Base" },
      solvent: "DMSO",
      temperatureK: 298.15,
    });
    expect(quantRes.deltaPka).toBeCloseTo(-2.0, 8);
    expect(quantRes.basePkaAdvantage).toBeCloseTo(2.0, 8);
    expect(quantRes.deprotonationFraction).toBeCloseTo(1 / 1.01, 8);
    expect(quantRes.isQuantitativeGt99Pct).toBe(true);
    expect(quantRes.regime).toBe("quantitative");
    expect(quantRes.equilibriumConstantKeq).toBeCloseTo(100, 8);
    // DeltaG° = -2 * 8.314462618 * 298.15 * ln(10) / 1000 = -11.4161 kJ/mol
    expect(quantRes.deltaGkJPerMol).toBeCloseTo(-11.4161, 3);

    // -2.0 pKa disadvantage -> 1 / 101 = 0.9901% catalytic reversible
    const catRes = evaluateDeprotonation({
      substrate: { customPka: 18.0 },
      base: { customConjugateAcidPka: 16.0 },
      solvent: "DMSO",
    });
    expect(catRes.deprotonationFraction).toBeCloseTo(1 / 101, 8);
    expect(catRes.isQuantitativeGt99Pct).toBe(false);
    expect(catRes.regime).toBe("catalytic_reversible");

    // Extreme exponents remain overflow/underflow-safe
    expect(computeEquilibriumDeprotonationFraction(10, 500)).toBe(1);
    expect(computeEquilibriumDeprotonationFraction(500, 10)).toBe(0);
  });

  it("solves closed-system stoichiometric mass-action conversion across varying base equivalents", () => {
    // For K_eq = 100 (pKa_BH+ - pKa_sub = +2) at 1.0 equiv: x^2 / (1 - x)^2 = 100 => x = 10 / 11
    const eq1 = computeClosedSystemDeprotonationFraction(15.0, 17.0, 1.0);
    expect(eq1).toBeCloseTo(10 / 11, 8);

    // Adding excess base (2.0 equiv) shifts conversion higher via Le Chatelier's principle
    const eq2 = computeClosedSystemDeprotonationFraction(15.0, 17.0, 2.0);
    expect(eq2).toBeGreaterThan(0.99);
    const lhsRatio = (eq2 * eq2) / ((1 - eq2) * (2 - eq2));
    expect(lhsRatio).toBeCloseTo(100, 6);

    // Sub-stoichiometric base (0.4 equiv) with huge K_eq caps conversion at 0.40
    const subStoich = computeClosedSystemDeprotonationFraction(5.0, 25.0, 0.4);
    expect(subStoich).toBeCloseTo(0.4, 6);
  });

  it("captures protic-to-aprotic pKa inversion of acetic acid + Et3N across H2O, DMSO, and MeCN", () => {
    const shiftReport = compareSolventPkaShift("acetic acid", "Et3N");
    expect(shiftReport.dmsoMinusH2OShift).toBeCloseTo(7.54, 2);
    expect(shiftReport.mecnMinusDmsoShift).toBeCloseTo(11.21, 2);

    const bySolvent = shiftReport.baseComparisonBySolvent!;
    // In H2O: HOAc (4.76) vs Et3NH+ (10.75) -> >99.999% quantitative
    expect(bySolvent.H2O.regime).toBe("quantitative");
    expect(bySolvent.H2O.deprotonationPercent).toBeGreaterThan(99.999);

    // In DMSO: HOAc (12.3) vs Et3NH+ (9.0) -> inverted! Only ~0.05% free uncomplexed ion pair
    expect(bySolvent.DMSO.regime).toBe("catalytic_reversible");
    expect(bySolvent.DMSO.deprotonationPercent).toBeCloseTo(0.0501, 3);

    // In MeCN: HOAc (23.51) vs Et3NH+ (18.82) -> negligible (<0.01%), whereas BEMP (27.63) is quantitative
    expect(bySolvent.MeCN.regime).toBe("negligible");
    const bempInMeCN = evaluateDeprotonation({
      substrate: "acetic acid",
      base: "BEMP",
      solvent: "MeCN",
    });
    expect(bempInMeCN.regime).toBe("quantitative");
    expect(bempInMeCN.deprotonationPercent).toBeGreaterThan(99.99);
  });

  it("flags critical process-safety hazards (NaH + DMSO runaway, organometallics in H2O/MeCN) and solvent leveling", () => {
    const nahDmso = evaluateDeprotonation({
      substrate: "indole",
      base: "NaH",
      solvent: "DMSO",
    });
    expect(nahDmso.hasCriticalHazard).toBe(true);
    expect(nahDmso.warnings.some((w) => w.code === "NAH_DMSO_RUNAWAY_HAZARD")).toBe(true);

    const ldaWater = evaluateDeprotonation({
      substrate: "acetone",
      base: "LDA",
      solvent: "H2O",
    });
    expect(ldaWater.hasCriticalHazard).toBe(true);
    expect(ldaWater.isSolventLeveled).toBe(true);
    expect(ldaWater.effectiveLeveledBasePka).toBeCloseTo(15.74, 2);
    expect(ldaWater.warnings.some((w) => w.code === "ORGANOMETALLIC_PROTIC_QUENCH")).toBe(true);
    expect(ldaWater.warnings.some((w) => w.code === "SOLVENT_LEVELING_EFFECT")).toBe(true);

    const nBuliMeCN = evaluateDeprotonation({
      substrate: "terminal alkyne",
      base: "n-BuLi",
      solvent: "MeCN",
    });
    expect(nBuliMeCN.hasCriticalHazard).toBe(true);
    expect(nBuliMeCN.warnings.some((w) => w.code === "STRONG_BASE_MECN_SOLVENT_ATTACK")).toBe(true);
  });

  it("detects ester saponification, alkoxide transesterification, n-BuLi nucleophilic addition, and amine quaternization", () => {
    // Hydroxide saponifies diethyl malonate
    const malonateNaoh = evaluateDeprotonation({
      substrate: "diethyl malonate",
      base: "NaOH",
      solvent: "H2O",
    });
    expect(malonateNaoh.hasCriticalHazard).toBe(true);
    expect(
      malonateNaoh.warnings.some((w) => w.code === "HYDROXIDE_ESTER_SAPONIFICATION")
    ).toBe(true);

    // NaOMe warns of transesterification on ethyl esters, but not when isMethylEster is true
    const ethylMalonateNaome = evaluateDeprotonation({
      substrate: "diethyl malonate",
      base: "NaOMe",
      solvent: "DMSO",
      isMethylEster: false,
    });
    expect(
      ethylMalonateNaome.warnings.some(
        (w) => w.code === "ALKOXIDE_TRANSESTERIFICATION_SCRAMBLING"
      )
    ).toBe(true);

    const methylMalonateNaome = evaluateDeprotonation({
      substrate: "diethyl malonate",
      base: "NaOMe",
      solvent: "DMSO",
      isMethylEster: true,
    });
    expect(
      methylMalonateNaome.warnings.some(
        (w) => w.code === "ALKOXIDE_TRANSESTERIFICATION_SCRAMBLING"
      )
    ).toBe(false);

    // n-BuLi attacks ester carbonyl instead of clean alpha-deprotonation
    const esterBuli = evaluateDeprotonation({
      substrate: "ester alpha-CH",
      base: "n-BuLi",
      solvent: "DMSO",
    });
    expect(
      esterBuli.warnings.some((w) => w.code === "ORGANOLITHIUM_NUCLEOPHILIC_ADDITION")
    ).toBe(true);

    // DABCO / DMAP quaternize with primary alkyl halides, whereas hindered DIPEA avoids quaternization
    const dabcoAlkylation = evaluateDeprotonation({
      substrate: "thiophenol",
      base: "DABCO",
      solvent: "MeCN",
      electrophilePresent: "primary_alkyl_halide",
    });
    expect(
      dabcoAlkylation.warnings.some((w) => w.code === "AMINE_BASE_N_ALKYLATION_OR_ACYLATION")
    ).toBe(true);

    const dipeaAlkylation = evaluateDeprotonation({
      substrate: "4-nitrophenol",
      base: "DIPEA",
      solvent: "H2O",
      electrophilePresent: "primary_alkyl_halide",
    });
    expect(
      dipeaAlkylation.warnings.some((w) => w.code === "AMINE_BASE_N_ALKYLATION_OR_ACYLATION")
    ).toBe(false);
  });

  it("warns against self-aldol condensation during incomplete ketone/aldehyde enolization unless catalytic mode is selected", () => {
    // Acetone (pKa 26.5 in DMSO) + LiHMDS (pKa 25.8 in DMSO) -> ~16.6% reversible enolate
    const stoichAttempt = evaluateDeprotonation({
      substrate: "acetone",
      base: "LiHMDS",
      solvent: "DMSO",
      reactionMode: "stoichiometric_predeprotonation",
    });
    expect(stoichAttempt.deprotonationPercent).toBeGreaterThan(10);
    expect(stoichAttempt.deprotonationPercent).toBeLessThan(25);
    expect(
      stoichAttempt.warnings.some((w) => w.code === "INCOMPLETE_ENOLIZATION_SELF_ALDOL_RISK")
    ).toBe(true);

    // Intentional catalytic aldol mode suppresses the pre-enolization self-aldol warning
    const catalyticMode = evaluateDeprotonation({
      substrate: "acetone",
      base: "LiHMDS",
      solvent: "DMSO",
      reactionMode: "catalytic_reversible",
    });
    expect(
      catalyticMode.warnings.some((w) => w.code === "INCOMPLETE_ENOLIZATION_SELF_ALDOL_RISK")
    ).toBe(false);
  });

  it("recommends mild, non-nucleophilic quantitative or catalytic bases while disqualifying hazardous/unselective bases", () => {
    // Williamson O-alkylation of an ester-bearing phenol in DMSO with a primary alkyl bromide
    const quantReport = recommendBasesForSubstrate({
      substrate: "phenol",
      solvent: "DMSO",
      target: "quantitative",
      requireNonNucleophilic: true,
      electrophilePresent: "primary_alkyl_halide",
      hasEsterGroup: true,
    });

    expect(quantReport.topRecommendations.length).toBe(5);
    const best = quantReport.topRecommendations[0]!;
    expect(best.isRecommended).toBe(true);
    expect(best.evaluation.isQuantitativeGt99Pct).toBe(true);
    expect(["k2co3", "k3po4", "cs2co3"]).toContain(best.evaluation.baseId);

    // Hazardous / incompatible bases must be rejected (isRecommended === false)
    const rejectedIds = ["nah", "naoh", "n_buli", "lda", "dmap", "dabco"];
    for (const badId of rejectedIds) {
      const candidate = quantReport.allCandidates.find((c) => c.evaluation.baseId === badId);
      expect(candidate?.isRecommended, `Expected ${badId} to not be recommended`).toBe(false);
    }

    // Catalytic reversible Henry nitroaldol deprotonation of nitromethane (pKa 17.2 in DMSO)
    const catReport = recommendBasesForSubstrate({
      substrate: "nitroalkane",
      solvent: "DMSO",
      target: "catalytic_reversible",
      requireNonNucleophilic: true,
    });
    const bestCat = catReport.topRecommendations[0]!;
    expect(bestCat.isRecommended).toBe(true);
    expect(bestCat.evaluation.regime).toBe("catalytic_reversible");
    expect(["bemp", "nahco3"]).toContain(bestCat.evaluation.baseId);
  });

  it("flags alpha-stereocenter epimerization risks for strong amidine/alkoxide bases and spares hindered 2,6-lutidine", () => {
    const dbuChiral = evaluateDeprotonation({
      substrate: "phthalimide",
      base: "DBU",
      solvent: "MeCN",
      hasBaseSensitiveChiralCenter: true,
    });
    expect(
      dbuChiral.warnings.some((w) => w.code === "CHIRAL_CENTER_EPIMERIZATION_RISK")
    ).toBe(true);

    const lutidineChiral = evaluateDeprotonation({
      substrate: "sulfonic acid",
      base: "2,6-lutidine",
      solvent: "H2O",
      hasBaseSensitiveChiralCenter: true,
    });
    expect(lutidineChiral.isQuantitativeGt99Pct).toBe(true);
    expect(
      lutidineChiral.warnings.some((w) => w.code === "CHIRAL_CENTER_EPIMERIZATION_RISK")
    ).toBe(false);
  });
});
