import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANONYMIZED_CUSTOM_TERM,
  ANONYMIZED_INSTITUTION_EN,
  ANONYMIZED_INSTITUTION_ZH,
  setBlindReviewState,
} from "../../shared/anonymize";
import type { PdfPositionedTextAtom } from "../../shared/literature/advancedLookupContracts";
import {
  MAX_PARAGRAPH_CHARS,
  MAX_SEARCH_ANCHOR_CHARS,
  MIN_SEARCH_ANCHOR_CHARS,
  SCIENTIFIC_BILINGUAL_GLOSSARY,
  buildBilingualTranslationCacheKey,
  clearBilingualTranslationCache,
  computeBlockTextHash,
  normalizePdfLigaturesAndMarkup,
  segmentPdfPageIntoParagraphBlocks,
  segmentPlainPageTextIntoParagraphBlocks,
  translateAlignedBlocksWithAIOrFallback,
} from "./pdfBilingualAlign";
import { findPdfTextItemMatches, findPdfTextMatches } from "./pdfReaderUtils";

describe("pdfBilingualAlign — Direction 3 Paragraph-Aligned Bilingual Reading Engine", () => {
  beforeEach(() => {
    clearBilingualTranslationCache();
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  afterEach(() => {
    clearBilingualTranslationCache();
    setBlindReviewState({ enabled: false, customTerms: [] });
  });

  describe("curated 150+ scientific bilingual glossary & terminology anchoring", () => {
    it("provides at least 150 unique scientific glossary entries across all 4 categories", () => {
      expect(SCIENTIFIC_BILINGUAL_GLOSSARY.length).toBeGreaterThanOrEqual(150);

      const countsByCategory = {
        chemical: 0,
        catalyst: 0,
        metric: 0,
        method: 0,
      };
      for (const entry of SCIENTIFIC_BILINGUAL_GLOSSARY) {
        countsByCategory[entry.category] += 1;
        expect(entry.termEn.trim().length).toBeGreaterThan(0);
        expect(entry.termZh.trim().length).toBeGreaterThan(0);
      }

      expect(countsByCategory.chemical).toBeGreaterThanOrEqual(35);
      expect(countsByCategory.catalyst).toBeGreaterThanOrEqual(35);
      expect(countsByCategory.metric).toBeGreaterThanOrEqual(35);
      expect(countsByCategory.method).toBeGreaterThanOrEqual(35);
    });

    it("anchors longest non-overlapping terms, handles plurals, and avoids false positives on short lowercase words", () => {
      const blocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 3,
        pageText:
          "Selective aerobic oxidation of HMF over Au-Pd/TiO2 nanoparticles with abundant oxygen vacancies afforded FDCA in 96.4% isolated yield, as confirmed by XPS and DFT transition states. We bet a ton of effort went into setup.",
      });

      expect(blocks).toHaveLength(1);
      const terms = blocks[0].anchoredTerms;
      const termEnList = terms.map((t) => t.termEn);

      expect(termEnList).toContain("aerobic oxidation");
      expect(termEnList).toContain("HMF");
      expect(termEnList).toContain("Au-Pd/TiO2");
      // "TiO2" inside "Au-Pd/TiO2" must NOT also emit a redundant overlapping "TiO2" match
      expect(termEnList).not.toContain("TiO2");
      expect(termEnList).toContain("nanoparticle");
      expect(termEnList).toContain("oxygen vacancy");
      expect(termEnList).toContain("FDCA");
      expect(termEnList).toContain("isolated yield");
      expect(termEnList).not.toContain("yield");
      expect(termEnList).toContain("XPS");
      expect(termEnList).toContain("DFT");
      expect(termEnList).toContain("transition state");

      // Lowercase prose "ton" must not trigger uppercase-only acronym "TON"
      expect(termEnList).not.toContain("TON");

      // Offline translation preserves numbers, percentages, formulas, and never double-replaces sub-acronyms
      expect(blocks[0].translationOrigin).toBe("offline-glossary-assisted");
      expect(blocks[0].translatedZhText).toContain("96.4%");
      expect(blocks[0].translatedZhText).toContain("(Au-Pd/TiO2)");
      expect(blocks[0].translatedZhText).not.toContain("Au-Pd/二氧化钛");
    });

    it("provides 265+ domain-accurate unique glossary entries including electrocatalysis, photocatalysis, spectroscopy, and Bayesian optimization terms", () => {
      expect(SCIENTIFIC_BILINGUAL_GLOSSARY.length).toBeGreaterThanOrEqual(265);

      const seenLower = new Set<string>();
      const countsByCategory = {
        chemical: 0,
        catalyst: 0,
        metric: 0,
        method: 0,
      };
      const zhByTermEn = new Map<string, string>();

      for (const entry of SCIENTIFIC_BILINGUAL_GLOSSARY) {
        const lowerKey = entry.termEn.trim().toLowerCase();
        expect(seenLower.has(lowerKey)).toBe(false);
        seenLower.add(lowerKey);
        countsByCategory[entry.category] += 1;
        zhByTermEn.set(entry.termEn, entry.termZh);
      }

      expect(countsByCategory.chemical).toBeGreaterThanOrEqual(65);
      expect(countsByCategory.catalyst).toBeGreaterThanOrEqual(65);
      expect(countsByCategory.metric).toBeGreaterThanOrEqual(65);
      expect(countsByCategory.method).toBeGreaterThanOrEqual(65);

      // Verify exact canonical mappings across electrocatalysis, photocatalysis, spectroscopy & AI/BO
      const expectedCanonicalMappings: ReadonlyArray<readonly [string, string]> = [
        ["single-atom catalyst", "单原子催化剂"],
        ["turnover frequency", "转换频率 (TOF)"],
        ["turnover number", "转换数 (TON)"],
        ["apparent quantum yield", "表观量子产率 (AQY)"],
        ["Faradaic efficiency", "法拉第效率"],
        ["overpotential", "过电位"],
        ["Tafel slope", "塔菲尔斜率"],
        ["rate-determining step", "决速步 (RDS)"],
        ["kinetic isotope effect", "动力学同位素效应 (KIE)"],
        ["electron paramagnetic resonance", "电子顺磁共振 (EPR)"],
        ["X-ray photoelectron spectroscopy", "X射线光电子能谱 (XPS)"],
        ["in situ FT-IR", "原位傅里叶变换红外光谱"],
        ["Bayesian optimization", "贝叶斯优化"],
        ["Gaussian process", "高斯过程"],
        ["Pareto front", "帕累托前沿"],
        ["Latin hypercube sampling", "拉丁超立方采样"],
      ];

      for (const [termEn, expectedZh] of expectedCanonicalMappings) {
        expect(zhByTermEn.get(termEn)).toBe(expectedZh);
      }
    });

    it("anchors electrocatalysis, photocatalysis, operando spectroscopy, and AI/BO optimization terms accurately", () => {
      const blocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 2,
        pageText: [
          "Fe-N-C single-atom catalysts delivered 97.8% Faradaic efficiency in KHCO3 electrolyte at a low overpotential of 280 mV with a Tafel slope of 52 mV dec-1, achieving high turnover frequency and turnover number.",
          "Mechanistic analysis via in situ FT-IR, X-ray photoelectron spectroscopy (XPS), and electron paramagnetic resonance (EPR) identified the rate-determining step and kinetic isotope effect alongside 18.4% apparent quantum yield.",
          "Multi-objective Bayesian optimization initialized by Latin hypercube sampling and Gaussian processes mapped the Pareto fronts within 24 closed-loop experiments.",
        ].join("\n\n"),
      });

      expect(blocks).toHaveLength(3);

      const block0Map = new Map(
        blocks[0].anchoredTerms.map((t) => [t.termEn, t.termZh]),
      );
      expect(block0Map.get("Fe-N-C")).toBe("铁-氮-碳单原子催化剂");
      expect(block0Map.get("single-atom catalyst")).toBe("单原子催化剂");
      expect(block0Map.get("Faradaic efficiency")).toBe("法拉第效率");
      expect(block0Map.get("KHCO3")).toBe("碳酸氢钾");
      expect(block0Map.get("electrolyte")).toBe("电解质");
      expect(block0Map.get("overpotential")).toBe("过电位");
      expect(block0Map.get("Tafel slope")).toBe("塔菲尔斜率");
      expect(block0Map.get("turnover frequency")).toBe("转换频率 (TOF)");
      expect(block0Map.get("turnover number")).toBe("转换数 (TON)");

      const block1Map = new Map(
        blocks[1].anchoredTerms.map((t) => [t.termEn, t.termZh]),
      );
      // Longest-first: "in situ FT-IR" takes precedence over shorter "FT-IR"
      expect(block1Map.get("in situ FT-IR")).toBe("原位傅里叶变换红外光谱");
      expect(block1Map.has("FT-IR")).toBe(false);
      expect(block1Map.get("X-ray photoelectron spectroscopy")).toBe(
        "X射线光电子能谱 (XPS)",
      );
      expect(block1Map.get("electron paramagnetic resonance")).toBe(
        "电子顺磁共振 (EPR)",
      );
      expect(block1Map.get("rate-determining step")).toBe("决速步 (RDS)");
      expect(block1Map.get("kinetic isotope effect")).toBe(
        "动力学同位素效应 (KIE)",
      );
      expect(block1Map.get("apparent quantum yield")).toBe(
        "表观量子产率 (AQY)",
      );
      // Full-name (ACRONYM) collapse prevents duplicated "(XPS) (X射线光电子能谱 (XPS))"
      expect(blocks[1].translatedZhText).toContain("X射线光电子能谱 (XPS)");
      expect(blocks[1].translatedZhText).not.toContain("(XPS) (");

      const block2Map = new Map(
        blocks[2].anchoredTerms.map((t) => [t.termEn, t.termZh]),
      );
      expect(block2Map.get("Bayesian optimization")).toBe("贝叶斯优化");
      expect(block2Map.get("Latin hypercube sampling")).toBe("拉丁超立方采样");
      // Plural "-es" on "Gaussian processes" and "-s" on "Pareto fronts" anchor canonical singular entries
      expect(block2Map.get("Gaussian process")).toBe("高斯过程");
      expect(block2Map.get("Pareto front")).toBe("帕累托前沿");
      expect(blocks[2].translatedZhText).toContain("贝叶斯优化");
      expect(blocks[2].translatedZhText).toContain("拉丁超立方采样");
      expect(blocks[2].translatedZhText).toContain("高斯过程");
      expect(blocks[2].translatedZhText).toContain("帕累托前沿");
    });
  });

  describe("PDF ligature, soft-hyphen line-wrap & inline-markup normalization", () => {
    it("normalizes all PDF typographic ligatures (ﬁ, ﬂ, ﬀ, ﬃ, ﬄ), heals broken hyphenated line wraps while keeping true compound hyphens, and strips inline formatting markup", () => {
      const raw =
        "An eﬃcient microﬂuidic baﬄed reactor aﬀorded 98.2% Faradaic efﬁ-\nciency and superior selec-\ntivity over single-\natom catal-\nysts during <i>in situ</i> FT-IR CO<sub>2</sub> electro\u00ADcatalysis.";

      const normalized = normalizePdfLigaturesAndMarkup(raw);
      expect(normalized).toBe(
        "An efficient microfluidic baffled reactor afforded 98.2% Faradaic efficiency and superior selectivity over single-atom catalysts during in situ FT-IR CO2 electrocatalysis.",
      );
    });

    it("heals PDF ligatures (ﬁ/ﬂ) and hyphenated line breaks across positioned PDF atoms while keeping searchAnchorSnippet matchable against real PDF page text", () => {
      const items: PdfPositionedTextAtom[] = [
        {
          str: "Single-atom Fe-N-C electrocatal-",
          x: 52,
          y: 710,
          width: 224,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "yst delivered 97.6% Faradaic efﬁciency and high selec-",
          x: 52,
          y: 696,
          width: 230,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "tivity in a microﬂuidic ﬂow cell with low overpotential and small Tafel slope.",
          x: 52,
          y: 682,
          width: 242,
          height: 10.5,
          hasEOL: true,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 2,
        pageHeightPt: 792,
        items,
      });

      expect(blocks).toHaveLength(1);
      const block = blocks[0];

      // Healed sourceText merges "electrocatal-\nyst" -> "electrocatalyst", "selec-\ntivity" -> "selectivity", "efﬁciency" -> "efficiency", "microﬂuidic" -> "microfluidic"
      expect(block.sourceText).toContain("electrocatalyst");
      expect(block.sourceText).toContain("Faradaic efficiency");
      expect(block.sourceText).toContain("selectivity");
      expect(block.sourceText).toContain("microfluidic flow cell");
      expect(block.sourceText).not.toContain("electrocatal-");
      expect(block.sourceText).not.toContain("selec-");
      expect(block.sourceText).not.toContain("ﬁ");
      expect(block.sourceText).not.toContain("ﬂ");

      // Glossary terms match cleanly after healing
      const anchoredEn = block.anchoredTerms.map((t) => t.termEn);
      expect(anchoredEn).toContain("Fe-N-C");
      expect(anchoredEn).toContain("electrocatalyst");
      expect(anchoredEn).toContain("Faradaic efficiency");
      expect(anchoredEn).toContain("selectivity");
      expect(anchoredEn).toContain("overpotential");
      expect(anchoredEn).toContain("Tafel slope");

      // Offline Chinese translation reflects healed terms cleanly
      expect(block.translatedZhText).toContain("电催化剂");
      expect(block.translatedZhText).toContain("法拉第效率");
      expect(block.translatedZhText).toContain("选择性");
      expect(block.translatedZhText).toContain("过电位");
      expect(block.translatedZhText).toContain("塔菲尔斜率");

      // searchAnchorSnippet stays a verbatim substring of sourceText AND matches real unhealed PDF page text in PdfReader!
      expect(block.sourceText.includes(block.searchAnchorSnippet)).toBe(true);
      expect(block.searchAnchorSnippet.length).toBeGreaterThanOrEqual(
        MIN_SEARCH_ANCHOR_CHARS,
      );
      expect(block.searchAnchorSnippet.length).toBeLessThanOrEqual(
        MAX_SEARCH_ANCHOR_CHARS,
      );

      const rawTextItems = items.map((item) => item.str);
      const rawPageText = items.map((item) => `${item.str}\n`).join("").trim();
      expect(
        findPdfTextItemMatches(rawTextItems, block.searchAnchorSnippet).length,
      ).toBeGreaterThanOrEqual(1);
      expect(
        findPdfTextMatches([rawPageText], block.searchAnchorSnippet).length,
      ).toBeGreaterThanOrEqual(1);
    });

    it("heals plain-text soft-hyphen wraps (catal-\\nyst, selec-\\ntivity), inline markup, and ligatures while preserving real PDF page text anchor matching", () => {
      const rawPageText = [
        "Bayesian opti-",
        "mization guided by Latin hyper-",
        "cube sampling and Gaussian processes discovered a single-",
        "atom catal-",
        "yst with 98.9% selec-",
        "tivity and high Faradaic efﬁ-",
        "ciency for <i>in situ</i> FT-IR monitored CO<sub>2</sub> reduction under ambient reaction conditions.",
      ].join("\n");

      const blocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 3,
        pageText: rawPageText,
      });

      expect(blocks).toHaveLength(1);
      const block = blocks[0];

      expect(block.sourceText).toContain("Bayesian optimization");
      expect(block.sourceText).toContain("Latin hypercube sampling");
      expect(block.sourceText).toContain("single-atom catalyst");
      expect(block.sourceText).toContain("98.9% selectivity");
      expect(block.sourceText).toContain("Faradaic efficiency");
      expect(block.sourceText).toContain("in situ FT-IR");
      expect(block.sourceText).toContain("CO2 reduction");

      const anchoredEn = block.anchoredTerms.map((t) => t.termEn);
      expect(anchoredEn).toEqual(
        expect.arrayContaining([
          "Bayesian optimization",
          "Latin hypercube sampling",
          "Gaussian process",
          "single-atom catalyst",
          "selectivity",
          "Faradaic efficiency",
          "in situ FT-IR",
          "CO2",
        ]),
      );

      // Anchor snippet matches both healed sourceText and raw unhealed PDF page text
      expect(block.sourceText.includes(block.searchAnchorSnippet)).toBe(true);
      expect(
        findPdfTextMatches([rawPageText], block.searchAnchorSnippet).length,
      ).toBeGreaterThanOrEqual(1);
    });

    it("preserves chemical locants, metal/catalyst prefixes, and scientific compound hyphens across line wraps while healing ordinary broken English words", () => {
      const items: PdfPositionedTextAtom[] = [
        {
          str: "The photocata-",
          x: 50,
          y: 720,
          width: 92,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "lytic oxidation of 5-",
          x: 50,
          y: 706,
          width: 118,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "hydroxymethylfurfural and 2,5-",
          x: 50,
          y: 692,
          width: 162,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "diformylfuran over N-",
          x: 50,
          y: 678,
          width: 124,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "doped single-",
          x: 50,
          y: 664,
          width: 84,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "atom and Au-",
          x: 50,
          y: 650,
          width: 82,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "Pd/TiO2 catalysts in γ-",
          x: 50,
          y: 636,
          width: 132,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "valerolactone was in-",
          x: 50,
          y: 622,
          width: 120,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "vestigated via in-",
          x: 50,
          y: 608,
          width: 108,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "situ spectroscopy, delivering 97.5% selec-",
          x: 50,
          y: 594,
          width: 210,
          height: 10.5,
          hasEOL: true,
        },
        {
          str: "tivity toward FDCA under mild reaction conditions in deionized water.",
          x: 50,
          y: 580,
          width: 245,
          height: 10.5,
          hasEOL: true,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 3,
        pageHeightPt: 792,
        items,
      });

      expect(blocks).toHaveLength(1);
      const block = blocks[0];

      // Chemical & scientific hyphens are preserved
      expect(block.sourceText).toContain("5-hydroxymethylfurfural");
      expect(block.sourceText).toContain("2,5-diformylfuran");
      expect(block.sourceText).toContain("N-doped");
      expect(block.sourceText).toContain("single-atom");
      expect(block.sourceText).toContain("Au-Pd/TiO2");
      expect(block.sourceText).toContain("γ-valerolactone");
      expect(block.sourceText).toContain("in-situ");

      // Ordinary English words broken across lines are healed
      expect(block.sourceText).toContain("photocatalytic");
      expect(block.sourceText).toContain("was investigated");
      expect(block.sourceText).toContain("97.5% selectivity");
      expect(block.sourceText).not.toContain("photocata-lytic");
      expect(block.sourceText).not.toContain("selec-tivity");
      expect(block.sourceText).not.toContain("in-vestigated");

      // Also verify additional chemical prefixes & digit/uppercase suffixes via direct normalizer
      const directSample = [
        "Pd-\ncatalyzed and tert-\nbutyl hydroperoxide in propan-\n2-ol with solid-\nstate spin-\npolarized operando-\nXAS and ex-\nsitu XRD",
        "in the ex-\nperimental section.",
      ].join(" ");
      expect(normalizePdfLigaturesAndMarkup(directSample)).toBe(
        "Pd-catalyzed and tert-butyl hydroperoxide in propan-2-ol with solid-state spin-polarized operando-XAS and ex-situ XRD in the experimental section.",
      );

      // Reconstructed chemical terms anchor accurately in glossary
      const anchoredEn = block.anchoredTerms.map((t) => t.termEn);
      expect(anchoredEn).toEqual(
        expect.arrayContaining([
          "5-hydroxymethylfurfural",
          "2,5-diformylfuran",
          "Au-Pd/TiO2",
          "selectivity",
          "FDCA",
        ]),
      );

      // Provenance-aware searchAnchorSnippet matches both healed sourceText and raw PDF text items
      expect(block.sourceText.includes(block.searchAnchorSnippet)).toBe(true);
      const rawTextItems = items.map((item) => item.str);
      const rawPageText = items.map((item) => `${item.str}\n`).join("").trim();
      expect(
        findPdfTextItemMatches(rawTextItems, block.searchAnchorSnippet).length,
      ).toBeGreaterThanOrEqual(1);
      expect(
        findPdfTextMatches([rawPageText], block.searchAnchorSnippet).length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  describe("1-column and 2-column PDF positioned atom layout grouping", () => {
    it("reads pure 2-column academic layouts column-by-column without interleaving left and right baselines", () => {
      const items: PdfPositionedTextAtom[] = [
        // Same-baseline and slightly staggered 2-column atoms (PDF bottom-up Y coordinates)
        {
          str: "1. Introduction",
          x: 48,
          y: 720,
          width: 96,
          height: 12,
        },
        {
          str: "2. Experimental Section",
          x: 318,
          y: 720,
          width: 142,
          height: 12,
        },
        {
          str: "Biomass valorization of HMF into FDCA",
          x: 48,
          y: 696,
          width: 228,
          height: 10.5,
        },
        {
          str: "HMF (0.5 mmol, 63 mg) and Au-Pd/TiO2 (2.5 mol%)",
          x: 318,
          y: 695,
          width: 235,
          height: 10.5,
        },
        {
          str: "has attracted intense interest in green catalysis",
          x: 48,
          y: 682,
          width: 230,
          height: 10.5,
        },
        {
          str: "were stirred in H2O (10 mL) at 80 °C for 4 h",
          x: 318,
          y: 681,
          width: 226,
          height: 10.5,
        },
        {
          str: "for sustainable polymer synthesis [1, 2].",
          x: 48,
          y: 668,
          width: 184,
          height: 10.5,
        },
        {
          str: "under 1 atm O2 in a sealed autoclave to afford FDCA.",
          x: 318,
          y: 667,
          width: 232,
          height: 10.5,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 2,
        pageHeightPt: 792,
        items,
      });

      expect(blocks).toHaveLength(4);

      // Left column comes completely first
      expect(blocks[0].role).toBe("heading");
      expect(blocks[0].sourceText).toBe("1. Introduction");
      expect(blocks[0].translatedZhText).toContain("引言");

      expect(blocks[1].role).toBe("body");
      expect(blocks[1].sourceText).toBe(
        "Biomass valorization of HMF into FDCA has attracted intense interest in green catalysis for sustainable polymer synthesis [1, 2].",
      );
      expect(blocks[1].translatedZhText).toContain("[1, 2]");

      // Right column comes second
      expect(blocks[2].role).toBe("heading");
      expect(blocks[2].sourceText).toBe("2. Experimental Section");
      expect(blocks[2].translatedZhText).toContain("实验");

      expect(blocks[3].role).toBe("experimental");
      expect(blocks[3].sourceText).toContain("HMF (0.5 mmol, 63 mg)");
      expect(blocks[3].sourceText).toContain("at 80 °C for 4 h");
      expect(blocks[3].translatedZhText).toContain("80 °C");
      expect(blocks[3].translatedZhText).toContain("4 h");

      // Every block has valid normalized [0..1] vertical bounds & verbatim search anchor
      for (const block of blocks) {
        expect(block.pageNumber).toBe(2);
        expect(block.pdfYTopRatio).toBeGreaterThanOrEqual(0);
        expect(block.pdfYBottomRatio).toBeGreaterThanOrEqual(block.pdfYTopRatio);
        expect(block.pdfYBottomRatio).toBeLessThanOrEqual(1);
        expect(block.sourceText.includes(block.searchAnchorSnippet)).toBe(true);
      }
    });

    it("handles mixed Page 1 layout (full-width Title + Abstract banner above 2-column body + bottom Figure caption) and classifies all 7 roles", () => {
      const page1Atoms: PdfPositionedTextAtom[] = [
        // Full-width Title (larger 17pt font near top of page 1)
        {
          str: "Synergistic Au-Pd/TiO2 Bimetallic Catalyst for Aerobic Oxidation of HMF in Water",
          x: 62,
          y: 742,
          width: 472,
          height: 17,
        },
        // Full-width inline Abstract
        {
          str: "Abstract: Herein, we report an efficient bimetallic catalyst for selective oxidation of 5-hydroxymethylfurfural (HMF) into",
          x: 54,
          y: 702,
          width: 488,
          height: 10,
        },
        {
          str: "2,5-furandicarboxylic acid (FDCA) under mild reaction conditions with high turnover frequency (TOF).",
          x: 54,
          y: 688,
          width: 462,
          height: 10,
        },
        // Left column: Introduction heading + body
        {
          str: "1. Introduction",
          x: 50,
          y: 642,
          width: 92,
          height: 11.5,
        },
        {
          str: " Catalytic upgrading of renewable furanic intermediates is a cornerstone of sustainable chemical manufacturing.",
          x: 50,
          y: 622,
          width: 232,
          height: 10,
        },
        {
          str: "Noble-metal nanoparticles supported on reducible metal oxides offer tunable electronic structures.",
          x: 50,
          y: 608,
          width: 228,
          height: 10,
        },
        // Right column: Results heading + results prose ("Table 1 summarizes..." must be 'results', NOT 'caption'!)
        {
          str: "3. Results and Discussion",
          x: 316,
          y: 642,
          width: 146,
          height: 11.5,
        },
        {
          str: "Table 1 summarizes the catalytic performance at 80 °C in water (DOI: 10.1021/acscatal.4c00111).",
          x: 316,
          y: 622,
          width: 234,
          height: 10,
        },
        {
          str: "Conversion reached 99.2% with 96.4% selectivity toward FDCA within 4 h [15].",
          x: 316,
          y: 608,
          width: 226,
          height: 10,
        },
        // Full-width bottom Figure caption
        {
          str: "Figure 1. High-resolution XPS spectra and DFT energy barrier profile over Au-Pd/TiO2 active sites.",
          x: 54,
          y: 112,
          width: 486,
          height: 9.5,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 1,
        pageHeightPt: 800,
        items: page1Atoms,
      });

      expect(blocks.map((b) => b.role)).toEqual([
        "title",
        "abstract",
        "heading",
        "body",
        "heading",
        "results",
        "caption",
      ]);

      // Verify vertical ratios reflect top banner vs bottom caption
      expect(blocks[0].pdfYTopRatio).toBeLessThan(0.1);
      expect(blocks[6].pdfYTopRatio).toBeGreaterThan(0.8);

      // Verify DOI and citation preservation in offline translation
      const resultsBlock = blocks[5];
      expect(resultsBlock.translatedZhText).toContain("10.1021/acscatal.4c00111");
      expect(resultsBlock.translatedZhText).toContain("[15]");
      expect(resultsBlock.translatedZhText).toContain("99.2%");
      expect(resultsBlock.translatedZhText).toContain("96.4%");

      // Verify searchAnchorSnippet length (28..65 chars when sourceText >= 28) & PdfReader text-layer matchability
      const rawTextItems = page1Atoms.map((a) => a.str);
      for (const block of blocks) {
        expect(block.sourceText.includes(block.searchAnchorSnippet)).toBe(true);
        if (block.sourceText.length >= MIN_SEARCH_ANCHOR_CHARS) {
          expect(block.searchAnchorSnippet.length).toBeGreaterThanOrEqual(
            MIN_SEARCH_ANCHOR_CHARS,
          );
          expect(block.searchAnchorSnippet.length).toBeLessThanOrEqual(
            MAX_SEARCH_ANCHOR_CHARS,
          );
        }
        const matches = findPdfTextItemMatches(
          rawTextItems,
          block.searchAnchorSnippet,
        );
        expect(matches.length).toBeGreaterThanOrEqual(1);
      }
    });

    it("separates 2-column atoms even when explicit atom widths are omitted and enforces <= 800 chars per block", () => {
      const longSentence =
        "The heterogeneous catalyst exhibited remarkable recyclability across six consecutive runs without leaching in deionized water at 80 °C.";
      const leftLines: PdfPositionedTextAtom[] = Array.from(
        { length: 8 },
        (_, i) => ({
          str: `${longSentence} [L${i + 1}]`,
          x: 45,
          y: 700 - i * 14,
        }),
      );
      const rightLines: PdfPositionedTextAtom[] = [
        {
          str: "HPLC retention time and calibration curve analysis confirmed 98.5% mass balance.",
          x: 325,
          y: 700,
        },
        {
          str: "1H NMR and HRMS spectra in CDCl3 matched authentic FDCA standards.",
          x: 325,
          y: 686,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 5,
        items: [...leftLines, ...rightLines],
      });

      expect(blocks.length).toBeGreaterThanOrEqual(3);
      for (const block of blocks) {
        expect(block.sourceText.length).toBeLessThanOrEqual(MAX_PARAGRAPH_CHARS);
      }

      // Left column blocks appear strictly before the right column block
      const rightBlockIdx = blocks.findIndex((b) =>
        b.sourceText.includes("HPLC retention time"),
      );
      expect(rightBlockIdx).toBe(blocks.length - 1);
      expect(blocks[0].sourceText).toContain("[L1]");
      expect(blocks[0].sourceText).not.toContain("HPLC retention time");
    });

    it("preserves 1-column reading order with paragraph indentation and joins kerned sub-word atoms accurately", () => {
      const items: PdfPositionedTextAtom[] = [
        // Paragraph 1: kerned "Catal" + "yst" (0.1pt gap -> no space) + word gap (4pt -> space)
        { str: "Catal", x: 60, y: 710, width: 26, height: 11 },
        { str: "yst", x: 86.1, y: 710, width: 15, height: 11 },
        {
          str: "preparation via incipient wetness impregnation on ZrO2 support",
          x: 105.5,
          y: 710,
          width: 410,
          height: 11,
        },
        // Short sentence-ending line on left half of 1-column page (must NOT trigger fake 2-col!)
        { str: "yielded uniform nanoclusters.", x: 60, y: 695, width: 152, height: 11 },
        // Paragraph 2: indented first line (x = 78 vs baseLeft = 60)
        {
          str: "Subsequent calcination at 400 °C enhanced specific surface area and pore volume across all batches.",
          x: 78,
          y: 680,
          width: 445,
          height: 11,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 3,
        pageHeightPt: 792,
        items,
      });

      expect(blocks).toHaveLength(2);
      expect(blocks[0].sourceText).toBe(
        "Catalyst preparation via incipient wetness impregnation on ZrO2 support yielded uniform nanoclusters.",
      );
      expect(blocks[1].sourceText).toContain("Subsequent calcination at 400 °C");
      expect(blocks[0].anchoredTerms.map((t) => t.termEn)).toEqual(
        expect.arrayContaining(["incipient wetness impregnation", "ZrO2", "nanocluster"]),
      );
    });

    it("handles empty or whitespace-only inputs and invalid page numbers gracefully", () => {
      expect(
        segmentPdfPageIntoParagraphBlocks({
          pageNumber: 0,
          items: [{ str: "   ", x: 50, y: 500 }],
        }),
      ).toEqual([]);
      expect(
        segmentPlainPageTextIntoParagraphBlocks({
          pageNumber: -3,
          pageText: "   \n\n  ",
        }),
      ).toEqual([]);
    });

    it("segments 2-column academic pages vertically into bands around mid-page spanning Figure/Table/Scheme captions (Top-Left -> Top-Right -> Mid Spanning Caption -> Bottom-Left -> Bottom-Right)", () => {
      const items: PdfPositionedTextAtom[] = [
        // Band 0 — Top-Left prose (y = 720..692)
        {
          str: "[TL] Selective oxidation of HMF over supported gold nanoparticles",
          x: 48,
          y: 720,
          width: 228,
          height: 10.5,
        },
        {
          str: "proceeds rapidly in alkaline aqueous media at 80 °C",
          x: 48,
          y: 706,
          width: 224,
          height: 10.5,
        },
        {
          str: "with minimal humin formation [3].",
          x: 48,
          y: 692,
          width: 172,
          height: 10.5,
        },
        // Band 0 — Top-Right prose (y = 720..692)
        {
          str: "[TR] Kinetic isotope measurements revealed that C-H bond cleavage",
          x: 318,
          y: 720,
          width: 230,
          height: 10.5,
        },
        {
          str: "serves as the rate-determining step during aldehyde oxidation",
          x: 318,
          y: 706,
          width: 226,
          height: 10.5,
        },
        {
          str: "on bimetallic active sites [4].",
          x: 318,
          y: 692,
          width: 164,
          height: 10.5,
        },
        // Mid-page full-width spanning Figure caption (2 lines, y = 468..455)
        {
          str: "Figure 2. Operando DRIFTS spectra and DFT free-energy profiles for aerobic HMF oxidation",
          x: 48,
          y: 468,
          width: 500,
          height: 9.5,
        },
        {
          str: "over Au-Pd/TiO2 catalysts in deionized water under 1 atm molecular oxygen.",
          x: 48,
          y: 455,
          width: 468,
          height: 9.5,
        },
        // Band 1 — Bottom-Left prose (y = 360..332)
        {
          str: "[BL] Recyclability experiments demonstrated stable FDCA selectivity",
          x: 48,
          y: 360,
          width: 230,
          height: 10.5,
        },
        {
          str: "above 96.2% across seven consecutive catalytic runs",
          x: 48,
          y: 346,
          width: 224,
          height: 10.5,
        },
        {
          str: "without detectable noble-metal leaching.",
          x: 48,
          y: 332,
          width: 190,
          height: 10.5,
        },
        // Band 1 — Bottom-Right prose (y = 360..332)
        {
          str: "[BR] Post-reaction ICP-OES and HAADF-STEM analyses confirmed preserved",
          x: 318,
          y: 360,
          width: 232,
          height: 10.5,
        },
        {
          str: "nanoparticle dispersion and unchanged oxidation states on the TiO2 support",
          x: 318,
          y: 346,
          width: 230,
          height: 10.5,
        },
        {
          str: "after hot filtration tests [5].",
          x: 318,
          y: 332,
          width: 162,
          height: 10.5,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 4,
        pageHeightPt: 792,
        items,
      });

      expect(blocks).toHaveLength(5);

      // Exact human 2-column reading order around mid-page spanning figure:
      // Top-Left -> Top-Right -> Mid Spanning Figure Caption -> Bottom-Left -> Bottom-Right
      expect(blocks[0].sourceText).toContain("[TL] Selective oxidation of HMF");
      expect(blocks[0].sourceText).not.toContain("[BL]");

      expect(blocks[1].sourceText).toContain("[TR] Kinetic isotope measurements");
      expect(blocks[1].sourceText).not.toContain("[BR]");

      expect(blocks[2].role).toBe("caption");
      expect(blocks[2].sourceText).toContain("Figure 2. Operando DRIFTS spectra");
      expect(blocks[2].sourceText).toContain("over Au-Pd/TiO2 catalysts");

      expect(blocks[3].sourceText).toContain("[BL] Recyclability experiments");
      expect(blocks[3].sourceText).not.toContain("[TL]");

      expect(blocks[4].sourceText).toContain("[BR] Post-reaction ICP-OES");
      expect(blocks[4].sourceText).not.toContain("[TR]");

      // Also verify top-banner + mid-page spanning Scheme + bottom-banner coexist cleanly on Page 1
      const mixedPage1WithMidSpan: PdfPositionedTextAtom[] = [
        {
          str: "Bimetallic Catalysis for Selective HMF Valorization in Water",
          x: 60,
          y: 772,
          width: 470,
          height: 16.5,
        },
        {
          str: "Abstract: Selective aerobic oxidation of 5-hydroxymethylfurfural into FDCA is demonstrated under mild conditions.",
          x: 52,
          y: 746,
          width: 488,
          height: 10,
        },
        ...items,
        {
          str: "Table 1. Summary of conversion, FDCA yield, and TOF across supported bimetallic catalysts.",
          x: 48,
          y: 112,
          width: 496,
          height: 9.5,
        },
      ];

      const page1Blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 1,
        pageHeightPt: 800,
        items: mixedPage1WithMidSpan,
      });

      expect(page1Blocks.map((b) => b.role)).toEqual([
        "title",
        "abstract",
        "body",
        "body",
        "caption",
        "body",
        "body",
        "caption",
      ]);
      expect(page1Blocks[2].sourceText).toContain("[TL]");
      expect(page1Blocks[3].sourceText).toContain("[TR]");
      expect(page1Blocks[4].sourceText).toContain("Figure 2.");
      expect(page1Blocks[5].sourceText).toContain("[BL]");
      expect(page1Blocks[6].sourceText).toContain("[BR]");
      expect(page1Blocks[7].sourceText).toContain("Table 1.");
    });

    it("absorbs displaced smaller-font chemical subscript and superscript atoms (TiO2, H2O2, Fe3O4, sp3, Cu2+) onto the parent baseline without stray noise blocks or spaces", () => {
      // Main baseline at y = 700, height = 10.5pt;
      // Subscripts at y = 694.0 (-0.57 * H), height = 7.2pt (0.69 * H);
      // Superscripts at y = 706.0 (+0.57 * H), height = 7.2pt (0.69 * H).
      const items: PdfPositionedTextAtom[] = [
        { str: "Fenton-like activation of H", x: 52, y: 700, width: 122, height: 10.5 },
        { str: "2", x: 175.2, y: 694.0, width: 3.8, height: 7.2 },
        { str: "O", x: 180.0, y: 700, width: 7.8, height: 10.5 },
        { str: "2", x: 188.8, y: 694.0, width: 3.8, height: 7.2 },
        { str: " over magnetic Fe", x: 193.5, y: 700, width: 82, height: 10.5 },
        { str: "3", x: 276.8, y: 694.0, width: 3.8, height: 7.2 },
        { str: "O", x: 281.6, y: 700, width: 7.8, height: 10.5 },
        { str: "4", x: 290.4, y: 694.0, width: 3.8, height: 7.2 },
        { str: " and anatase TiO", x: 295.0, y: 700, width: 76, height: 10.5 },
        { str: "2", x: 372.4, y: 694.0, width: 3.8, height: 7.2 },
        { str: " with sp", x: 377.0, y: 700, width: 36, height: 10.5 },
        { str: "3", x: 414.2, y: 706.0, width: 3.8, height: 7.2 },
        { str: " carbon and Cu", x: 419.0, y: 700, width: 68, height: 10.5 },
        { str: "2+", x: 488.5, y: 706.0, width: 7.5, height: 7.2 },
        {
          str: " centers afforded 95.8% conversion under mild reaction conditions in deionized water.",
          x: 52,
          y: 684,
          width: 392,
          height: 10.5,
        },
      ];

      const blocks = segmentPdfPageIntoParagraphBlocks({
        pageNumber: 2,
        pageHeightPt: 792,
        items,
      });

      // Must merge into 1 clean paragraph with ZERO stray "2", "3", "4", or "2+" blocks
      expect(blocks).toHaveLength(1);
      const block = blocks[0];

      expect(block.sourceText).toBe(
        "Fenton-like activation of H2O2 over magnetic Fe3O4 and anatase TiO2 with sp3 carbon and Cu2+ centers afforded 95.8% conversion under mild reaction conditions in deionized water.",
      );
      expect(block.sourceText).not.toContain("TiO 2");
      expect(block.sourceText).not.toContain("H 2");
      expect(block.sourceText).not.toContain("Fe 3");

      // Reconstructed H2O2 and TiO2 formulas match scientific glossary entries cleanly
      const anchoredEn = block.anchoredTerms.map((t) => t.termEn);
      expect(anchoredEn).toContain("H2O2");
      expect(anchoredEn).toContain("TiO2");
      expect(anchoredEn).toContain("conversion");

      // Provenance-aware searchAnchorSnippet hits verbatim in both sourceText and PdfReader raw text items
      expect(block.sourceText.includes(block.searchAnchorSnippet)).toBe(true);
      const rawTextItems = items.map((item) => item.str);
      expect(
        findPdfTextItemMatches(rawTextItems, block.searchAnchorSnippet).length,
      ).toBeGreaterThanOrEqual(1);
    });
  });

  describe("segmentPlainPageTextIntoParagraphBlocks fallback", () => {
    it("segments plain page text into <= 800 char blocks with roles, anchored terms, and monotonic Y ratios", () => {
      const longBody = Array.from(
        { length: 10 },
        (_, idx) =>
          `Sentence ${idx + 1} describes Bayesian optimization and design of experiments (DoE) for Suzuki-Miyaura coupling in THF using Pd(PPh3)4.`,
      ).join(" ");

      const pageText = [
        "Data-Driven Optimization of Cross-Coupling Reactions",
        "Abstract",
        "We combine response surface methodology with high-performance liquid chromatography (HPLC) to accelerate solvent screening.",
        "2.1. General Procedure",
        "Bromobenzene (1.0 mmol), phenylboronic acid (1.2 mmol), K2CO3 (2.0 mmol), and Pd(PPh3)4 (2.0 mol%) were stirred in THF (5 mL) at 65 °C for 6 h under N2 and purified by column chromatography.",
        longBody,
        "Table S1: Screening of phosphine ligands and bases for biphenyl synthesis.",
      ].join("\n\n");

      const blocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 1,
        pageText,
      });

      expect(blocks.length).toBeGreaterThanOrEqual(7);
      expect(blocks[0].role).toBe("title");
      expect(blocks[1].role).toBe("heading");
      expect(blocks[2].role).toBe("abstract");
      expect(blocks[3].role).toBe("heading");
      expect(blocks[4].role).toBe("experimental");
      expect(blocks.at(-1)?.role).toBe("caption");

      for (let i = 0; i < blocks.length; i += 1) {
        expect(blocks[i].sourceText.length).toBeLessThanOrEqual(
          MAX_PARAGRAPH_CHARS,
        );
        expect(blocks[i].blockIndex).toBe(i);
        if (i > 0) {
          expect(blocks[i].pdfYTopRatio).toBeGreaterThanOrEqual(
            blocks[i - 1].pdfYTopRatio,
          );
        }
      }
    });
  });

  describe("translateAlignedBlocksWithAIOrFallback — AI JSON parsing, caching, fallback & blind review", () => {
    it("translates blocks via compact JSON-array AI prompt, caches in memory by exact key format, and sets ai-aligned origin", async () => {
      const baseBlocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 4,
        pageText: [
          "3. Results and Discussion",
          "At 80 °C, HMF conversion reached 99.2% over Au-Pd/TiO2 in H2O with 96.4% FDCA yield (DOI: 10.1021/acscatal.4c00111) [12].",
        ].join("\n\n"),
      });

      expect(baseBlocks).toHaveLength(2);
      const expectedKey = buildBilingualTranslationCacheKey({
        paperTitle: "Aerobic HMF Oxidation",
        pageNumber: 4,
        blockCount: 2,
        firstBlockText: baseBlocks[0].sourceText,
      });
      expect(expectedKey).toBe(
        `Aerobic HMF Oxidation::p4::2::${computeBlockTextHash(baseBlocks[0].sourceText)}`,
      );

      const aiGenerate = vi.fn(async (prompt: string) => {
        expect(prompt).toContain("Aerobic HMF Oxidation");
        expect(prompt).toContain("10.1021/acscatal.4c00111");
        expect(prompt).toContain("JSON");
        return [
          "```json",
          JSON.stringify([
            { index: 0, zh: "3. 结果与讨论" },
            {
              index: 1,
              zh: "在 80 °C 下，H2O 体系中 Au-Pd/TiO2 催化 HMF 转化率达 99.2%，FDCA 收率达 96.4%（DOI: 10.1021/acscatal.4c00111）[12]。",
            },
          ]),
          "```",
        ].join("\n");
      });

      const firstRun = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle: "Aerobic HMF Oxidation",
        aiGenerate,
      });

      expect(aiGenerate).toHaveBeenCalledTimes(1);
      expect(firstRun).toHaveLength(2);
      expect(firstRun[0].translationOrigin).toBe("ai-aligned");
      expect(firstRun[0].translatedZhText).toBe("3. 结果与讨论");
      expect(firstRun[1].translationOrigin).toBe("ai-aligned");
      expect(firstRun[1].translatedZhText).toContain("99.2%");
      expect(firstRun[1].translatedZhText).toContain("10.1021/acscatal.4c00111");
      expect(firstRun[1].translatedZhText).toContain("[12]");

      // Second call with same paperTitle + pageNumber + blocks hits in-memory cache without re-invoking AI
      const secondRun = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle: "Aerobic HMF Oxidation",
        aiGenerate,
      });

      expect(aiGenerate).toHaveBeenCalledTimes(1);
      expect(secondRun).toEqual(firstRun);
    });

    it("falls back seamlessly to rich offline glossary-assisted blocks when aiGenerate is omitted, throws, returns malformed JSON, or aborts", async () => {
      const baseBlocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 6,
        pageText:
          "HMF (0.5 mmol) and Pd/C (2.0 mol%) were stirred in MeCN (5 mL) at 60 °C for 3 h to afford DFF in 91.5% yield [8].",
      });

      // 1. Omitted aiGenerate
      const omittedResult = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle: "DFF Paper",
      });
      expect(omittedResult[0].translationOrigin).toBe(
        "offline-glossary-assisted",
      );
      expect(omittedResult[0].translatedZhText).toContain("91.5%");
      expect(omittedResult[0].translatedZhText).toContain("[8]");

      // 2. Throwing aiGenerate
      const throwingAi = vi.fn(async () => {
        throw new Error("Network 503 unavailable");
      });
      const errorFallback = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle: "DFF Paper",
        aiGenerate: throwingAi,
      });
      expect(throwingAi).toHaveBeenCalledTimes(1);
      expect(errorFallback[0].translationOrigin).toBe(
        "offline-glossary-assisted",
      );
      expect(errorFallback[0].translatedZhText).toContain("5-羟甲基糠醛");

      // 3. Malformed non-JSON output
      const badJsonAi = vi.fn(async () => "Sorry, I cannot output JSON right now.");
      const malformedFallback = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle: "DFF Paper",
        aiGenerate: badJsonAi,
      });
      expect(malformedFallback[0].translationOrigin).toBe(
        "offline-glossary-assisted",
      );

      // 4. Aborted signal
      const controller = new AbortController();
      controller.abort();
      const neverCalledAi = vi.fn(async () => '["不应调用"]');
      const abortedFallback = await translateAlignedBlocksWithAIOrFallback({
        blocks: baseBlocks,
        paperTitle: "DFF Paper",
        aiGenerate: neverCalledAi,
        signal: controller.signal,
      });
      expect(neverCalledAi).not.toHaveBeenCalled();
      expect(abortedFallback[0].translationOrigin).toBe(
        "offline-glossary-assisted",
      );
    });

    it("respects competition blind-review mode via anonymizeText across segmentation, outgoing AI prompts, and translated outputs", async () => {
      setBlindReviewState({
        enabled: true,
        customTerms: ["Prof. Chen", "SmartCat-Lab"],
      });

      const blocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 1,
        pageText:
          "Catalytic HMF oxidation was performed at East China Normal University by Prof. Chen in SmartCat-Lab with 95.0% yield.",
      });

      expect(blocks).toHaveLength(1);
      expect(blocks[0].sourceText).not.toContain("East China Normal University");
      expect(blocks[0].sourceText).toContain(ANONYMIZED_INSTITUTION_EN);
      expect(blocks[0].sourceText).not.toContain("Prof. Chen");
      expect(blocks[0].sourceText).toContain(ANONYMIZED_CUSTOM_TERM);
      expect(blocks[0].sourceText.includes(blocks[0].searchAnchorSnippet)).toBe(
        true,
      );

      const aiGenerate = vi.fn(async (prompt: string) => {
        // Outgoing prompt must not leak sensitive university or advisor/lab terms
        expect(prompt).not.toContain("East China Normal University");
        expect(prompt).not.toContain("华东师范大学");
        expect(prompt).not.toContain("Prof. Chen");
        expect(prompt).not.toContain("SmartCat-Lab");

        // Even if the model echoes an unredacted institution name, output scrubbing catches it
        return JSON.stringify([
          "该催化氧化反应在华东师范大学化学学院由 Prof. Chen 团队完成，收率达 95.0%。",
        ]);
      });

      const translated = await translateAlignedBlocksWithAIOrFallback({
        blocks,
        paperTitle: "華夏研究 - 华东师范大学 Prof. Chen Report",
        aiGenerate,
      });

      expect(translated[0].translationOrigin).toBe("ai-aligned");
      expect(translated[0].translatedZhText).not.toContain("华东师范大学");
      expect(translated[0].translatedZhText).not.toContain("Prof. Chen");
      expect(translated[0].translatedZhText).toContain(ANONYMIZED_INSTITUTION_ZH);
      expect(translated[0].translatedZhText).toContain(ANONYMIZED_CUSTOM_TERM);
      expect(translated[0].translatedZhText).toContain("95.0%");
    });

    it("accepts 1-based object arrays, wrapped translations objects, and partial AI responses cleanly", async () => {
      // Single-newline wrapped PDF lines below a heading merge into 1 coherent paragraph
      const singleNewlineBlocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 2,
        pageText: [
          "1. Introduction",
          "Photocatalysis over g-C3N4 enables benzophenone reduction to benzhydrol in iPrOH.",
          "Radical trapping and EPR spectroscopy confirmed superoxide radical intermediates.",
        ].join("\n"),
      });
      expect(singleNewlineBlocks).toHaveLength(2);
      expect(singleNewlineBlocks[0].role).toBe("heading");

      // Double-newline separated paragraphs remain distinct blocks
      const blocks = segmentPlainPageTextIntoParagraphBlocks({
        pageNumber: 2,
        pageText: [
          "1. Introduction",
          "Photocatalysis over g-C3N4 enables benzophenone reduction to benzhydrol in iPrOH.",
          "Radical trapping and EPR spectroscopy confirmed superoxide radical intermediates.",
        ].join("\n\n"),
      });

      expect(blocks).toHaveLength(3);

      // 1-based index objects wrapped inside { translations: [...] }, omitting block 3 to test partial fallback
      const aiGenerate = vi.fn(async () =>
        JSON.stringify({
          translations: [
            { index: 1, zh: "1. 研究引言" },
            {
              index: 2,
              zh: "g-C3N4 光催化体系可在 iPrOH 中实现二苯甲酮向二苯甲醇的还原。",
            },
          ],
        }),
      );

      const result = await translateAlignedBlocksWithAIOrFallback({
        blocks,
        paperTitle: "Photocatalytic Benzophenone Paper",
        aiGenerate,
      });

      expect(result).toHaveLength(3);
      expect(result[0].translationOrigin).toBe("ai-aligned");
      expect(result[0].translatedZhText).toBe("1. 研究引言");
      expect(result[1].translationOrigin).toBe("ai-aligned");
      expect(result[1].translatedZhText).toContain("g-C3N4");
      // Missing 3rd entry retains offline glossary-assisted translation without failing
      expect(result[2].translationOrigin).toBe("offline-glossary-assisted");
      expect(result[2].translatedZhText).toContain("自由基捕获实验");
    });
  });
});
