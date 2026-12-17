import { describe, expect, it } from "vitest";
import {
  analyzeBradfordZones,
  analyzeZipfKeywordRanks,
  fitLotkaAuthorProductivity,
} from "./bradfordLotkaZipf.js";

describe("Bibliometric Laws Engine (Bradford, Lotka, Zipf)", () => {
  it("partitions a canonical 1 : 3 : 9 journal scattering corpus with Bradford multiplier k = 3", () => {
    const journalCounts: Record<string, number> = {
      "J. Am. Chem. Soc.": 30,
      "Angew. Chem. Int. Ed.": 12,
      "ACS Catal.": 10,
      "Nat. Catal.": 8,
      "Chem. Sci.": 5,
      "Org. Lett.": 5,
      "J. Org. Chem.": 4,
      "Chem. Commun.": 4,
      "Adv. Synth. Catal.": 3,
      "Organometallics": 3,
      "Eur. J. Org. Chem.": 2,
      "Tetrahedron": 2,
      "Synlett": 2,
    };

    const result = analyzeBradfordZones(journalCounts);

    expect(result.totalJournals).toBe(13);
    expect(result.totalArticles).toBe(90);
    expect(result.targetArticlesPerZone).toBe(30);

    expect(result.core.journalCount).toBe(1);
    expect(result.core.articleCount).toBe(30);
    expect(result.core.journals[0]?.journal).toBe("J. Am. Chem. Soc.");

    expect(result.zone2.journalCount).toBe(3);
    expect(result.zone2.articleCount).toBe(30);

    expect(result.zone3.journalCount).toBe(9);
    expect(result.zone3.articleCount).toBe(30);

    expect(result.k1).toBeCloseTo(3.0, 10);
    expect(result.k2).toBeCloseTo(3.0, 10);
    expect(result.bradfordMultiplier).toBeCloseTo(3.0, 10);
    expect(result.geometricMultiplier).toBeCloseTo(3.0, 10);
    expect(result.brookesLogRankR2).toBeGreaterThan(0.98);
  });

  it("merges duplicate journal entries, filters invalid counts, and breaks ties deterministically", () => {
    const entries = [
      { journal: "  ACS Catal. ", count: 20 },
      { journal: "ACS Catal.", count: 16 }, // merged -> 36
      { journal: "J. Catal.", count: 36 }, // tie with ACS Catal. -> ACS Catal. ranks 1st alphabetically
      { journal: "Catal. Sci. Technol.", count: 14 },
      { journal: "Appl. Catal. B", count: 12 },
      { journal: "ChemCatChem", count: 11 },
      { journal: "Mol. Catal.", count: 10 },
      { journal: "Catal. Today", count: 9 },
      { journal: "Catal. Lett.", count: 8 },
      { journal: "Top. Catal.", count: 7 },
      { journal: "Green Chem.", count: 6 },
      { journal: "React. Chem. Eng.", count: 5 },
      { journal: "Chin. J. Catal.", count: 5 },
      { journal: "Catalysts", count: 4 },
      { journal: "Ind. Eng. Chem. Res.", count: 4 },
      { journal: "Chem. Eng. J.", count: 3 },
      { journal: "AIChE J.", count: 3 },
      { journal: "Fuel", count: 3 },
      { journal: "Energy Fuels", count: 2 },
      { journal: "RSC Adv.", count: 2 },
      { journal: "Empty", count: 0 },
      { journal: "Negative", count: -5 },
      { journal: "   ", count: 10 },
    ];

    const result = analyzeBradfordZones(entries);

    expect(result.totalJournals).toBe(19);
    expect(result.totalArticles).toBe(180);
    expect(result.rankedJournals[0]?.journal).toBe("ACS Catal.");
    expect(result.rankedJournals[1]?.journal).toBe("J. Catal.");
    expect(result.core.journalCount).toBe(2);
    expect(result.core.articleCount).toBe(72);
    expect(result.zone2.journalCount).toBe(5);
    expect(result.zone2.articleCount).toBe(56);
    expect(result.zone3.journalCount).toBe(12);
    expect(result.zone3.articleCount).toBe(52);
    expect(result.bradfordMultiplier).toBeCloseTo(0.5 * (5 / 2 + 12 / 5), 10);
  });

  it("handles empty and tiny (1 or 2 journal) Bradford inputs without NaN", () => {
    const empty = analyzeBradfordZones({});
    expect(empty.totalJournals).toBe(0);
    expect(empty.totalArticles).toBe(0);
    expect(empty.bradfordMultiplier).toBe(0);
    expect(empty.zones.map((z) => z.journalCount)).toEqual([0, 0, 0]);

    const single = analyzeBradfordZones(new Map([["Nature", 15]]));
    expect(single.core.journalCount).toBe(1);
    expect(single.zone2.journalCount).toBe(0);
    expect(single.zone3.journalCount).toBe(0);
    expect(single.bradfordMultiplier).toBe(0);

    const pair = analyzeBradfordZones({ Nature: 20, Science: 18 });
    expect(pair.core.journalCount).toBe(1);
    expect(pair.zone2.journalCount).toBe(1);
    expect(pair.zone3.journalCount).toBe(0);
    expect(pair.k1).toBe(1);
    expect(pair.bradfordMultiplier).toBe(1);
  });

  it("recovers exact Lotka inverse-square exponent n = 2 and Riemann-zeta constant 6 / pi^2", () => {
    // 3600 / x^2 yields exact integers for x = 1..6: 3600, 900, 400, 225, 144, 100
    const exactInverseSquare = [
      { papers: 1, authors: 3600 },
      { papers: 2, authors: 900 },
      { papers: 3, authors: 400 },
      { papers: 4, authors: 225 },
      { papers: 5, authors: 144 },
      { papers: 6, authors: 100 },
    ];

    const fit = fitLotkaAuthorProductivity(exactInverseSquare);
    const totalAuthors = 3600 + 900 + 400 + 225 + 144 + 100; // 5369

    expect(fit.totalAuthors).toBe(totalAuthors);
    expect(fit.exponentN).toBeCloseTo(2.0, 10);
    expect(fit.n).toBeCloseTo(2.0, 10);
    expect(fit.r2).toBeCloseTo(1.0, 10);
    expect(fit.countConstant).toBeCloseTo(3600, 8);
    expect(fit.constantC).toBeCloseTo(3600 / totalAuthors, 10);
    expect(fit.C).toBeCloseTo(3600 / totalAuthors, 10);
    expect(fit.theoreticalZetaC).not.toBeNull();
    expect(fit.theoreticalZetaC!).toBeCloseTo(6 / Math.PI ** 2, 12);
  });

  it("produces identical Lotka fits across per-author Record and raw count array inputs", () => {
    const countsArray = [
      ...Array<number>(61).fill(1),
      ...Array<number>(15).fill(2),
      ...Array<number>(7).fill(3),
      ...Array<number>(4).fill(4),
      ...Array<number>(2).fill(5),
      1, // total 62 authors with 1 paper
    ];

    const authorRecord: Record<string, number> = {};
    countsArray.forEach((c, idx) => {
      authorRecord[`Author_${idx + 1}`] = c;
    });

    const fitFromArray = fitLotkaAuthorProductivity(countsArray);
    const fitFromRecord = fitLotkaAuthorProductivity(authorRecord);

    expect(fitFromArray.totalAuthors).toBe(90);
    expect(fitFromRecord.totalAuthors).toBe(90);
    expect(fitFromRecord.totalPaperAttributions).toBe(62 * 1 + 15 * 2 + 7 * 3 + 4 * 4 + 2 * 5);
    expect(fitFromRecord.exponentN).toBeCloseTo(fitFromArray.exponentN, 12);
    expect(fitFromRecord.constantC).toBeCloseTo(fitFromArray.constantC, 12);
    expect(fitFromRecord.exponentN).toBeGreaterThan(1.9);
    expect(fitFromRecord.exponentN).toBeLessThan(2.3);
    expect(fitFromRecord.r2).toBeGreaterThan(0.99);
    expect(fitFromRecord.ksMaxDeviation).toBeLessThan(fitFromRecord.ksCritical05);
  });

  it("handles degenerate Lotka inputs (empty or single productivity level) safely", () => {
    const empty = fitLotkaAuthorProductivity([]);
    expect(empty.totalAuthors).toBe(0);
    expect(empty.exponentN).toBe(0);
    expect(empty.constantC).toBe(0);
    expect(empty.theoreticalZetaC).toBeNull();

    const singleLevel = fitLotkaAuthorProductivity({ Alice: 2, Bob: 2, Carol: 2 });
    expect(singleLevel.totalAuthors).toBe(3);
    expect(singleLevel.totalPaperAttributions).toBe(6);
    expect(singleLevel.exponentN).toBe(0);
    expect(singleLevel.constantC).toBe(1);
    expect(singleLevel.theoreticalZetaC).toBeNull();
  });

  it("recovers exact Zipf exponent alpha = 1.0 and zero high-salience false positives on pure f(r) = 120 / r", () => {
    // 120 / r is an exact integer for r = 1..6: 120, 60, 40, 30, 24, 20
    const pureZipf = {
      catalysis: 120,
      ligand: 60,
      palladium: 40,
      substrate: 30,
      solvent: 24,
      yield: 20,
    };

    const result = analyzeZipfKeywordRanks(pureZipf);

    expect(result.totalDistinctTerms).toBe(6);
    expect(result.totalOccurrences).toBe(294);
    expect(result.exponentAlpha).toBeCloseTo(1.0, 10);
    expect(result.scaleConstantA).toBeCloseTo(120, 8);
    expect(result.r2).toBeCloseTo(1.0, 10);
    expect(result.residualStdError).toBe(0);
    expect(result.highSalienceTerms).toEqual([]);
    for (const pt of result.rankedTerms) {
      expect(pt.logResidual).toBe(0);
      expect(pt.zResidual).toBe(0);
    }
  });

  it("identifies over-represented topical keywords via positive Zipf log-residuals", () => {
    const corpusTerms: Record<string, number> = {
      catalysis: 120, // r=1 (baseline ~120)
      reaction: 60, // r=2 (baseline ~60)
      "nickel-photoredox": 58, // r=3 (strong positive bulge above ~40)
      "dual-catalysis": 56, // r=4 (even stronger positive bulge above ~30)
      substrate: 24, // r=5
      yield: 20, // r=6
      solvent: 17, // r=7
      ligand: 15, // r=8
      mechanism: 13, // r=9
      selectivity: 12, // r=10
      coupling: 11, // r=11
      radical: 10, // r=12
    };

    const result = analyzeZipfKeywordRanks(corpusTerms);

    expect(result.totalDistinctTerms).toBe(12);
    expect(result.r2).toBeGreaterThan(0.88);
    expect(result.highSalienceTerms.length).toBe(2);
    expect(result.highSalienceTerms.map((t) => t.term)).toEqual([
      "dual-catalysis",
      "nickel-photoredox",
    ]);

    for (const salient of result.highSalienceTerms) {
      expect(salient.isHighSalience).toBe(true);
      expect(salient.logResidual).toBeGreaterThan(0.25);
      expect(salient.zResidual).toBeGreaterThanOrEqual(1.0);
      expect(salient.salienceRatio).toBeGreaterThan(1.28);
    }
  });

  it("aggregates raw string token lists and computes Booth hapax legomena ratios", () => {
    const tokens = [
      "zeolite",
      "zeolite",
      "zeolite",
      "zeolite",
      "zeolite",
      "zeolite",
      "mof",
      "mof",
      "mof",
      "covalent-organic-framework",
      "covalent-organic-framework",
      "mesoporous",
      "microporous",
      "   desorption  ",
      "",
    ];

    const result = analyzeZipfKeywordRanks(tokens);

    expect(result.totalDistinctTerms).toBe(6);
    expect(result.totalOccurrences).toBe(14);
    expect(result.rankedTerms[0]?.term).toBe("zeolite");
    expect(result.rankedTerms[0]?.count).toBe(6);
    expect(result.hapaxCount).toBe(3); // mesoporous, microporous, desorption
    expect(result.hapaxRatio).toBeCloseTo(0.5, 10);
  });
});
