import { describe, expect, it } from "vitest";
import { SCIENTIFIC_ENGINE_CATALOG, findScientificEngine } from "./scientificEngineCatalog.js";
import { recommendScientificEngines, tokenizeScientificQuery } from "./nlEngineRecommender.js";

describe("nlEngineRecommender (deterministic bilingual intent router for 128 scientific engines)", () => {
  it("tokenizes mixed Chinese scientific phrases, English terms, compound symbols, and hazard patterns", () => {
    const tokens = tokenizeScientificQuery(
      "帮我把饱和Ag/AgCl参比电极在pH=13测得的电位换算成RHE，并检查CAS号50-78-2",
    );
    expect(tokens.latinTokens).toContain("ag/agcl");
    expect(tokens.latinTokens).toContain("rhe");
    expect(tokens.latinTokens).toContain("cas");
    expect(tokens.chinesePhrases).toContain("参比电极");
    expect(tokens.detectedPatternLabels.some((l) => l.includes("CAS号(50-78-2)"))).toBe(true);
    expect(tokens.detectedPatternLabels).toContain("参比电极跨标度换算");
  });

  it("routes >= 12 diverse Chinese natural-language scientific queries to exact top-1 engines", () => {
    const chineseQueries: ReadonlyArray<{
      readonly query: string;
      readonly expectedEngineId: string;
      readonly expectedDomain: string;
      readonly expectedFn?: string;
    }> = [
      {
        query: "用谢乐公式和XRD衍射半峰宽计算二氧化钛纳米颗粒的晶粒尺寸",
        expectedEngineId: "xrdScherrerWilliamsonHall",
        expectedDomain: "spectroscopy",
        expectedFn: "computeScherrerCrystalliteSize",
      },
      {
        query: "氢化钠和DMF混合会不会发生热失控爆炸？实验后怎么安全淬灭？",
        expectedEngineId: "ghsChemicalIncompatibilityMatrix",
        expectedDomain: "bio-manuscript",
        expectedFn: "getSafeQuenchProcedure",
      },
      {
        query: "把饱和Ag/AgCl参比电极在碱性溶液测得的电位换算成可逆氢电极RHE",
        expectedEngineId: "referenceElectrodeConverter",
        expectedDomain: "electro-energy",
        expectedFn: "convertReferencePotential",
      },
      {
        query: "核磁共振谱图里氘代氯仿CDCl3中出现了微量残留溶剂和硅脂杂质峰怎么指认",
        expectedEngineId: "nmrFulmerResidualImpurity",
        expectedDomain: "spectroscopy",
        expectedFn: "identifyFulmerNmrImpurities",
      },
      {
        query: "旋转蒸发仪减压浓缩溶剂的水浴真空度推荐，以及分水器共沸带水规划",
        expectedEngineId: "rotavapVacuumAzeotrope",
        expectedDomain: "cheminfo",
        expectedFn: "planDeanStarkWaterRemoval",
      },
      {
        query: "计算CsPbI3钙钛矿材料的Goldschmidt容忍因子和八面体因子评估相稳定性",
        expectedEngineId: "perovskiteGoldschmidtBartel",
        expectedDomain: "materials",
        expectedFn: "evaluatePerovskiteStability",
      },
      {
        query: "系统综述文献筛选各阶段去重初筛计数守恒并生成PRISMA 2020流程图SVG",
        expectedEngineId: "prisma2020FlowSvg",
        expectedDomain: "literature-intel",
        expectedFn: "buildPrisma2020FlowCounts",
      },
      {
        query: "对三组催化剂产率做单因素方差分析ANOVA和事后多重比较检验显著性",
        expectedEngineId: "anovaTukeyWelch",
        expectedDomain: "chemometrics",
        expectedFn: "analyzeAnovaTukeyWelch",
      },
      {
        query: "连续流反应器CSTR与PFR的体积设计、停留时间空速和时空产率计算",
        expectedEngineId: "continuousFlowReactorSizing",
        expectedDomain: "kinetics",
        expectedFn: "sizeContinuousFlowReactor",
      },
      {
        query: "把参考文献题录里的arXiv和ChemRxiv预印本自动升级成正式发表期刊并无损去重",
        expectedEngineId: "bibliographyPreprintUpgrader",
        expectedDomain: "bio-manuscript",
        expectedFn: "deduplicateAndUpgradeLibrary",
      },
      {
        query: "测定接触角并用Owens-Wendt法分解固体表面自由能的色散与极性分量",
        expectedEngineId: "surfaceEnergyOwensWendt",
        expectedDomain: "materials",
        expectedFn: "fitOwensWendtSurfaceEnergy",
      },
      {
        query: "28种有机合成保护基Boc、Fmoc、TBS的正交性矩阵与选择性脱保护顺序规划",
        expectedEngineId: "protectingGroupOrthogonality",
        expectedDomain: "cheminfo",
        expectedFn: "planOrthogonalDeprotectionSequence",
      },
    ];

    for (const item of chineseQueries) {
      const recs = recommendScientificEngines(item.query, { limit: 5 });
      expect(recs.length, item.query).toBeGreaterThan(0);
      const top = recs[0]!;
      expect(top.engineId, item.query).toBe(item.expectedEngineId);
      expect(top.domain, item.query).toBe(item.expectedDomain);
      if (item.expectedFn) {
        expect(top.recommendedFunction, item.query).toBe(item.expectedFn);
      }
      expect(top.score).toBeGreaterThan(20);
      expect(top.matchedKeywords.length).toBeGreaterThan(0);
      expect(top.rationaleZh).toContain(top.titleZh);
    }
  });

  it("routes >= 12 diverse English natural-language scientific queries to exact top-1 engines", () => {
    const englishQueries: ReadonlyArray<{
      readonly query: string;
      readonly expectedEngineId: string;
      readonly expectedDomain: string;
      readonly expectedFn?: string;
    }> = [
      {
        query: "Fit diffuse reflectance UV-Vis Kubelka-Munk spectrum and extrapolate optical band gap from Tauc plot",
        expectedEngineId: "uvVisKubelkaMunkTauc",
        expectedDomain: "spectroscopy",
      },
      {
        query: "Evaluate Marcus photoredox electron transfer rate, reorganization energy and inverted region",
        expectedEngineId: "marcusPhotoredoxEt",
        expectedDomain: "kinetics",
      },
      {
        query: "Audit CO2RR gas and liquid multi-product Faradaic efficiency closure and full-cell energy efficiency",
        expectedEngineId: "co2rrMultiProductClosure",
        expectedDomain: "electro-energy",
      },
      {
        query: "Compute 1024-bit Morgan ECFP4 molecular fingerprints, Tanimoto similarity matrix and Butina clustering",
        expectedEngineId: "morganTanimotoSimilarity",
        expectedDomain: "cheminfo",
        expectedFn: "butinaCluster",
      },
      {
        query: "Fit 4PL dose-response IC50 curve and evaluate Chou-Talalay drug synergy combination index",
        expectedEngineId: "doseResponse4PlSynergy",
        expectedDomain: "bio-manuscript",
        expectedFn: "computeChouTalalayCi",
      },
      {
        query: "Analyze GPC molar mass distribution Mn, Mw, dispersity and Mark-Houwink universal calibration",
        expectedEngineId: "polymerGpcMarkHouwink",
        expectedDomain: "materials",
      },
      {
        query: "Evaluate publication bias with Egger regression, Begg rank test, trim-and-fill and funnel plot",
        expectedEngineId: "funnelEggerBias",
        expectedDomain: "literature-intel",
      },
      {
        query: "Select safety-constrained Fedorov D-optimal experimental design excluding high-T high-P corner",
        expectedEngineId: "fedorovDOptimalDesign",
        expectedDomain: "chemometrics",
      },
      {
        query: "Check Thiele modulus, internal effectiveness factor, Weisz-Prater and Mears mass transfer criteria",
        expectedEngineId: "transportWeiszPraterMears",
        expectedDomain: "kinetics",
      },
      {
        query: "Analyze Mott-Schottky flat-band potential, donor carrier density and semiconductor band alignment",
        expectedEngineId: "mottSchottkyBandDiagram",
        expectedDomain: "electro-energy",
      },
      {
        query: "Redact NSFC and NIH funding grant numbers for double-blind peer review manuscript anonymization",
        expectedEngineId: "fundingGrantAuditor",
        expectedDomain: "literature-intel",
        expectedFn: "redactFundingAndIdentityLeaks",
      },
      {
        query: "Evaluate reaction calorimetry adiabatic temperature rise MTSR, TD24 and Stoessel thermal runaway class",
        expectedEngineId: "calorimetryRunawaySafety",
        expectedDomain: "kinetics",
      },
    ];

    for (const item of englishQueries) {
      const recs = recommendScientificEngines(item.query, { limit: 5 });
      expect(recs.length, item.query).toBeGreaterThan(0);
      const top = recs[0]!;
      expect(top.engineId, item.query).toBe(item.expectedEngineId);
      expect(top.domain, item.query).toBe(item.expectedDomain);
      if (item.expectedFn) {
        expect(top.recommendedFunction, item.query).toBe(item.expectedFn);
      }
      const catalogEntry = findScientificEngine(top.engineId);
      expect(catalogEntry?.exportedFunctions).toContain(top.recommendedFunction);
    }
  });

  it("accurately resolves all 29 core scientific acronyms (XRD, BET, XPS, qNMR, EPR, ITC, PCR, KMD, GITT, RRDE, EIS, VTNA, RPKA, LFER, TPSA, QED, PCA, PLS, RSM, ANOVA, GUM, DLVO, LSPR, EOS, CAS, ORCID, PRISMA, GHS, TEA)", () => {
    const acronymExpectations: ReadonlyArray<{
      readonly query: string;
      readonly expectedEngineId: string;
      readonly expectedFn?: string;
    }> = [
      { query: "XRD peak broadening", expectedEngineId: "xrdScherrerWilliamsonHall" },
      { query: "BET N2 physisorption", expectedEngineId: "betRouquerolPorosity" },
      { query: "XPS 2p doublet splitting", expectedEngineId: "xpsChargeSpinOrbitAudit" },
      { query: "qNMR purity assay", expectedEngineId: "qnmrInternalStandardAssay" },
      { query: "EPR DMPO spin trap", expectedEngineId: "eprSpinTrapGValue", expectedFn: "matchSpinTrapHyperfine" },
      { query: "ITC binding isotherm", expectedEngineId: "itcWisemanBindingIsotherm" },
      { query: "PCR primer Tm", expectedEngineId: "oligoNearestNeighborPcr" },
      { query: "KMD polymer mass defect", expectedEngineId: "kendrickMassDefectPolymer" },
      { query: "GITT Li+ diffusivity", expectedEngineId: "gittChemicalDiffusivity" },
      { query: "RRDE peroxide yield", expectedEngineId: "kouteckyLevichRrde", expectedFn: "analyzeRrdePolarization" },
      { query: "EIS Brug capacitance", expectedEngineId: "eisCpeWarburgBrug" },
      { query: "VTNA kinetic order overlay", expectedEngineId: "vtnaBurésKineticOverlay", expectedFn: "optimizeVtnaReactionOrders" },
      { query: "RPKA same-excess diagnosis", expectedEngineId: "vtnaBurésKineticOverlay", expectedFn: "analyzeRpkaSameExcess" },
      { query: "LFER substituent rho", expectedEngineId: "hammettLferBreakpoint" },
      { query: "TPSA polar surface area", expectedEngineId: "admeLipinskiTpsaLogp" },
      { query: "QED drug-likeness", expectedEngineId: "admeLipinskiTpsaLogp" },
      { query: "PCA scores loadings biplot", expectedEngineId: "pcaJacobiScoresLoadings" },
      { query: "PLS LOOCV VIP regression", expectedEngineId: "pls1NipalsLoocvVip" },
      { query: "RSM Box-Behnken contour", expectedEngineId: "rsmBoxBehnkenCcdContour" },
      { query: "ANOVA Tukey comparison", expectedEngineId: "anovaTukeyWelch" },
      { query: "ISO GUM uncertainty budget", expectedEngineId: "isoGumUncertaintyPropagator" },
      { query: "DLVO colloid zeta barrier", expectedEngineId: "colloidDlvoZetaPotential" },
      { query: "LSPR gold nanoparticle Mie", expectedEngineId: "plasmonicMieDrudeExtinction" },
      { query: "Birch-Murnaghan EOS bulk modulus", expectedEngineId: "birchMurnaghanEosDft" },
      { query: "CAS 50-78-2 checksum", expectedEngineId: "casRegistryValidator" },
      { query: "ORCID 0000-0002-1825-0097 validation", expectedEngineId: "orcIdCreditMatrix", expectedFn: "isValidOrcid" },
      { query: "PRISMA 2020 screening diagram", expectedEngineId: "prisma2020FlowSvg" },
      { query: "GHS waste incompatibility", expectedEngineId: "ghsChemicalIncompatibilityMatrix" },
      { query: "Catalyst TEA $/kg carbon footprint", expectedEngineId: "earlyStageCatalystTeaCarbon" },
    ];

    expect(acronymExpectations).toHaveLength(29);
    for (const item of acronymExpectations) {
      const recs = recommendScientificEngines(item.query, { limit: 3 });
      expect(recs.length, item.query).toBeGreaterThan(0);
      expect(recs[0]!.engineId, item.query).toBe(item.expectedEngineId);
      if (item.expectedFn) {
        expect(recs[0]!.recommendedFunction, item.query).toBe(item.expectedFn);
      }
    }
  });

  it("detects structured chemical equations, acid+azide hazard pairs, DNA sequences, and LaTeX mhchem markup", () => {
    const redoxRecs = recommendScientificEngines("配平反应 MnO4- + Fe2+ -> Mn2+ + Fe3+ 酸性介质");
    expect(redoxRecs[0]?.engineId).toBe("algebraicRedoxBalancer");
    expect(redoxRecs[0]?.recommendedFunction).toBe("balanceChemicalEquation");

    const azideRecs = recommendScientificEngines("废液桶里把盐酸HCl倒入含叠氮化钠NaN3的水相会有什么风险");
    expect(azideRecs[0]?.engineId).toBe("ghsChemicalIncompatibilityMatrix");
    expect(azideRecs[0]?.recommendedFunction).toBe("evaluateBinaryIncompatibility");

    const oligoRecs = recommendScientificEngines("计算引物序列 GCTAGCTAGCTAGCTAATCG 的Tm值和发夹风险");
    expect(oligoRecs[0]?.engineId).toBe("oligoNearestNeighborPcr");
    expect(oligoRecs[0]?.recommendedFunction).toBe("calculatePrimerTmAndAudit");

    const mhchemRecs = recommendScientificEngines("把 BibTeX 里的 \\ce{Fe3O4} 转成 Unicode 上下标");
    expect(mhchemRecs[0]?.engineId).toBe("latexBibtexUnicode");
    expect(mhchemRecs[0]?.recommendedFunction).toBe("mhchemToUnicode");
  });

  it("disambiguates cross-domain scientific homonyms (Bradford, Langmuir, Beer-Lambert) accurately", () => {
    // Bradford bibliometric zones vs Bradford 96-well protein assay
    const bradfordBib = recommendScientificEngines("Bradford 期刊核心区三定律与 Lotka 作者产出");
    expect(bradfordBib[0]?.engineId).toBe("bradfordLotkaZipf");

    const bradfordAssay = recommendScientificEngines("96孔酶标仪 Bradford 蛋白定量空白孔扣除");
    expect(bradfordAssay[0]?.engineId).toBe("colorimetricMicroplateAssay");

    // Langmuir-Hinshelwood catalytic surface rate law vs Langmuir adsorption isotherm
    const surfaceLh = recommendScientificEngines("Langmuir-Hinshelwood vs Eley-Rideal 表面速率方程判别");
    expect(surfaceLh[0]?.engineId).toBe("surfaceRateLawModelSelect");

    const isothermLangmuir = recommendScientificEngines("Langmuir 与 Freundlich 液固吸附等温线饱和容量 qmax 拟合");
    expect(isothermLangmuir[0]?.engineId).toBe("adsorptionIsothermSuite");

    // Multicomponent Beer-Lambert spectral unmixing vs photoreactor Beer-Lambert penetration
    const unmixing = recommendScientificEngines("多波长多组分 Beer-Lambert 重叠吸收谱 NNLS 解混");
    expect(unmixing[0]?.engineId).toBe("beerLambertMulticomponent");

    const photoreactor = recommendScientificEngines("光化学反应器透光深度釜心暗区与微通道连续流放大");
    expect(photoreactor[0]?.engineId).toBe("photoreactorBeerLambertFlux");
  });

  it("prevents false-positive substring matches on short acronyms (CAS in cascade, BET in between, TEA in steam)", () => {
    const cascade = recommendScientificEngines("cascade CSTR continuous flow reactor sizing", {
      limit: 5,
    });
    expect(cascade[0]?.engineId).toBe("continuousFlowReactorSizing");
    expect(cascade.map((r) => r.engineId)).not.toContain("casRegistryValidator");

    const between = recommendScientificEngines(
      "crossover temperature between enthalpy and entropy in van't Hoff equilibrium",
      { limit: 5 },
    );
    expect(between[0]?.engineId).toBe("vanTHoffEquilibrium");
    expect(between.map((r) => r.engineId)).not.toContain("betRouquerolPorosity");

    const steam = recommendScientificEngines(
      "Roper photothermal conversion and interfacial solar steam evaporation efficiency",
      { limit: 5 },
    );
    expect(steam[0]?.engineId).toBe("photothermalRoperEfficiency");
    expect(steam.map((r) => r.engineId)).not.toContain("earlyStageCatalystTeaCarbon");
  });

  it("respects domain filtering, limit bounds, empty inputs, and deterministic repeat execution", () => {
    expect(recommendScientificEngines("")).toEqual([]);
    expect(recommendScientificEngines("   \n\t  ")).toEqual([]);

    const electroOnly = recommendScientificEngines("diffusion coefficient diffusivity", {
      domain: "electro-energy",
      limit: 3,
    });
    expect(electroOnly.length).toBeGreaterThan(0);
    expect(electroOnly.length).toBeLessThanOrEqual(3);
    for (const rec of electroOnly) {
      expect(rec.domain).toBe("electro-energy");
    }

    const materialsOnly = recommendScientificEngines("diffusion coefficient diffusivity", {
      domain: "materials",
      limit: 3,
    });
    expect(materialsOnly.length).toBeGreaterThan(0);
    for (const rec of materialsOnly) {
      expect(rec.domain).toBe("materials");
    }

    const runA = recommendScientificEngines("主成分分析 PCA 双标图与偏最小二乘 PLS VIP 波长筛选", {
      limit: 4,
    });
    const runB = recommendScientificEngines("主成分分析 PCA 双标图与偏最小二乘 PLS VIP 波长筛选", {
      limit: 4,
    });
    expect(runA).toEqual(runB);
  });

  it("routes colloquial wet-lab workup, air-free Schlenk, Karplus NMR, centrifuge, and CHE volcano queries", () => {
    const schlenk = recommendScientificEngines(
      "无水无氧Schlenk双排管操作需要抽真空充惰性气体置换循环次数来防止痕量水氧毒化钯催化剂",
    );
    expect(schlenk[0]?.engineId).toBe("schlenkTraceImpurityQuench");
    expect(schlenk[0]?.recommendedFunction).toBe("computeSchlenkEvacuateBackfillCycles");

    const desiccant = recommendScientificEngines(
      "Which workup desiccant MgSO4 or Na2SO4 should I choose after liquid-liquid extraction?",
    );
    expect(desiccant[0]?.engineId).toBe("liquidExtractionPartitionKd");
    expect(desiccant[0]?.recommendedFunction).toBe("recommendWorkupDesiccant");

    const karplus = recommendScientificEngines(
      "用Karplus邻位耦合常数3J_HH反演环己烷椅式构象二面角",
    );
    expect(karplus[0]?.engineId).toBe("karplusVicinalDihedral");

    const centrifuge = recommendScientificEngines(
      "Convert centrifuge rotor speed RPM to RCF relative centrifugal force",
    );
    expect(centrifuge[0]?.engineId).toBe("centrifugeRotorRcfKFactor");
    expect(centrifuge[0]?.recommendedFunction).toBe("rpmToRcf");

    const volcano = recommendScientificEngines(
      "计算氢电极CHE台阶自由能并绘制Sabatier催化火山图SVG",
    );
    expect(volcano[0]?.engineId).toBe("cheSabatierVolcanoSvg");
    expect(volcano[0]?.recommendedFunction).toBe("buildSabatierVolcano");
  });

  it("ranks scores strictly non-increasingly and deduplicates matchedKeywords with Chinese rationales", () => {
    const recs = recommendScientificEngines(
      "electrochemical impedance EIS capacitance supercapacitor Ragone Mott-Schottky",
      { limit: 8 },
    );
    expect(recs.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < recs.length; i++) {
      expect(recs[i - 1]!.score).toBeGreaterThanOrEqual(recs[i]!.score);
    }
    for (const rec of recs) {
      const lowerSet = new Set(rec.matchedKeywords.map((k) => k.toLowerCase()));
      expect(lowerSet.size).toBe(rec.matchedKeywords.length);
      expect(rec.rationaleZh.length).toBeGreaterThan(15);
      expect(rec.rationaleZh).toContain(rec.recommendedFunction);
    }
  });

  it("supports direct engineId and exportedFunction mentions inside natural-language prompts", () => {
    const byId = recommendScientificEngines("请调用 savitzkyGolayGramFilter 对红外光谱做7点平滑");
    expect(byId[0]?.engineId).toBe("savitzkyGolayGramFilter");
    expect(byId[0]?.recommendedFunction).toBe("savitzkyGolayFilter");

    const byFn = recommendScientificEngines("Run twoSamplePermutationTest for small-sample p-value");
    expect(byFn[0]?.engineId).toBe("seededBootstrapPermutation");
    expect(byFn[0]?.recommendedFunction).toBe("twoSamplePermutationTest");
  });

  it("covers all 128 catalog engines with valid exported functions and top-1 recall on title queries", () => {
    expect(SCIENTIFIC_ENGINE_CATALOG).toHaveLength(128);
    for (const entry of SCIENTIFIC_ENGINE_CATALOG) {
      const recs = recommendScientificEngines(`${entry.titleZh} ${entry.titleEn}`, { limit: 3 });
      expect(recs.length, entry.id).toBeGreaterThan(0);
      expect(recs[0]!.engineId, entry.id).toBe(entry.id);
      expect(entry.exportedFunctions, entry.id).toContain(recs[0]!.recommendedFunction);
    }
  });
});
