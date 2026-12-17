/**
 * Unified 128-Engine Scientific & Literature Computation Suite Catalog & Dispatcher.
 *
 * Indexes all 8 scientific & literature domains (8 × 16 = 128 zero-mock deterministic
 * calculation modules), supports on-demand dynamic loading so startup bundle size stays
 * lean, and exposes a uniform `invokeScientificSuiteEngine` execution dispatcher for both
 * the interactive Scientific Engine Hub UI and the `run_scientific_suite_engine` open
 * natural-language AI tool.
 */

export type ScientificEngineDomainId =
  | "literature-intel"
  | "kinetics"
  | "spectroscopy"
  | "electro-energy"
  | "cheminfo"
  | "chemometrics"
  | "materials"
  | "bio-manuscript";

export interface ScientificEngineDomainMeta {
  readonly id: ScientificEngineDomainId;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly descriptionZh: string;
  readonly engineCount: number;
}

export interface ScientificEngineEntry {
  /** Canonical module identifier (basename, e.g. `"casRegistryValidator"`). */
  readonly id: string;
  readonly domain: ScientificEngineDomainId;
  readonly titleZh: string;
  readonly titleEn: string;
  readonly summaryZh: string;
  readonly defaultFunction: string;
  readonly exportedFunctions: readonly string[];
  readonly loader: () => Promise<Record<string, unknown>>;
}

export interface FeaturedScientificPreset {
  readonly presetId: string;
  readonly labelZh: string;
  readonly domain: ScientificEngineDomainId;
  readonly engineId: string;
  readonly functionName: string;
  /** Positional argument array passed to `fn(...args)`. */
  readonly args: readonly unknown[];
}

export const SCIENTIFIC_ENGINE_DOMAINS: readonly ScientificEngineDomainMeta[] = [
  {
    id: "literature-intel",
    titleZh: "文献计量与出版合规",
    titleEn: "Literature Intelligence & Bibliometrics",
    descriptionZh: "Bradford/Lotka/Zipf、共被引聚类、Kleinberg 突现、森林图/漏斗图 Meta 分析、专利权利要求、CAS/ORCID 校验与 PRISMA 2020 SVG",
    engineCount: 16,
  },
  {
    id: "kinetics",
    titleZh: "反应动力学与反应器工程",
    titleEn: "Reaction Kinetics & Reactor Engineering",
    descriptionZh: "酶催化抑制、表面机理判别、RK45 反应网络、连续流反应器、Weisz-Prater/Mears 传质、VTNA、Marcus 电子转移、失活热安全与 Campbell DRC",
    engineCount: 16,
  },
  {
    id: "spectroscopy",
    titleZh: "现代谱学与物理表征",
    titleEn: "Spectroscopy & Characterization",
    descriptionZh: "XRD Scherrer/W-H、UV-Vis Tauc、BET Rouquerol/BJH、TGA Kissinger、XPS 自旋轨道、Fulmer NMR 杂质、FTIR 同位素位移、qNMR、EPR、Raman 与手性 Kagan",
    engineCount: 16,
  },
  {
    id: "electro-energy",
    titleZh: "电化学与清洁能源",
    titleEn: "Electrochemistry & Clean Energy",
    descriptionZh: "参比电极换算、K-L/RRDE、CV Randles-Sevcik/Laviron、Mott-Schottky 能带图、电池 dQ/dV、GITT、EIS CPE-Warburg、CO2RR 法拉第闭合、IPCE/STH、Pourbaix 与 CHE 火山图",
    engineCount: 16,
  },
  {
    id: "cheminfo",
    titleZh: "化学信息学与合成工艺",
    titleEn: "Cheminformatics & Organic Synthesis",
    descriptionZh: "SMILES 分子图、DBE/元素质量分数、ADME Lipinski/TPSA/QED、Morgan ECFP4 Tanimoto、缓冲液配制、Hansen 溶度参数、旋蒸共沸、氧化还原配平、保护基正交与 Karplus 二面角",
    engineCount: 16,
  },
  {
    id: "chemometrics",
    titleZh: "化学计量学与统计实验设计",
    titleEn: "Chemometrics & Statistical DoE",
    descriptionZh: "Grubbs/Horwitz 质控、ANOVA/Tukey/Welch、加权校准失拟检验、PCA Jacobi 双标图、PLS-1 VIP、RSM 响应面、单纯形寻优、Deming/Bland-Altman、ISO GUM 不确定度与 D-最优设计",
    engineCount: 16,
  },
  {
    id: "materials",
    titleZh: "晶体学、高分子与功能材料",
    titleEn: "Crystallography, Polymers & Materials",
    descriptionZh: "晶胞度规张量、钙钛矿容忍因子、Nernst-Einstein/Haven、GPC Mark-Houwink、Mayo-Lewis/Fox Tg、Owens-Wendt 表面能、DLVO Zeta、等离激元 Mie、Robeson 气体膜与 Birch-Murnaghan EOS",
    engineCount: 16,
  },
  {
    id: "bio-manuscript",
    titleZh: "化学生物学、安全与论文工程",
    titleEn: "Chemical Biology, Safety & Manuscript",
    descriptionZh: "4PL IC50/Chou-Talalay 协同、ITC Wiseman 等温线、多肽 b/y 碎片、PCR 引物 Tm、质谱中性丢失网络、Kendrick 质量亏损、ACS 实验段落生成、三线表导出、GHS 化学品相容性与 TEA 碳足迹",
    engineCount: 16,
  },
] as const;

export const SCIENTIFIC_ENGINE_CATALOG: readonly ScientificEngineEntry[] = [
  // ==================== 1. LITERATURE-INTEL (16) ====================
  {
    id: "bradfordLotkaZipf",
    domain: "literature-intel",
    titleZh: "Bradford-Lotka-Zipf 文献计量三定律",
    titleEn: "Bradford, Lotka & Zipf Bibliometric Laws",
    summaryZh: "期刊核心区 Bradford 三区划分、Lotka 作者产出幂律拟合与关键词 Zipf 秩频分析",
    defaultFunction: "analyzeBradfordZones",
    exportedFunctions: ["analyzeBradfordZones", "fitLotkaAuthorProductivity", "analyzeZipfKeywordRanks"],
    loader: () => import("../literature/intel/bradfordLotkaZipf.js"),
  },
  {
    id: "coCitationCoupling",
    domain: "literature-intel",
    titleZh: "文献耦合与共被引模块度聚类",
    titleEn: "Bibliographic Coupling & Co-Citation Modularity",
    summaryZh: "Salton 余弦/Jaccard/关联强度矩阵与 Clauset-Newman-Moore 贪心模块度社区聚类",
    defaultFunction: "computeBibliographicCoupling",
    exportedFunctions: ["computeBibliographicCoupling", "computeCoCitationMatrix", "computeSimilarityWeights", "runGreedyModularityClustering", "computeNewmanModularity"],
    loader: () => import("../literature/intel/coCitationCoupling.js"),
  },
  {
    id: "kleinbergBurstDetector",
    domain: "literature-intel",
    titleZh: "Kleinberg 研究前沿突现词检测",
    titleEn: "Kleinberg 2-State Automaton Burst Detector",
    summaryZh: "基于双态泊松自动机 Viterbi 动态规划识别研究主题与引文年代突现区间",
    defaultFunction: "detectTopicCitationBursts",
    exportedFunctions: ["detectTopicCitationBursts", "analyzeTopicBurstTimelines"],
    loader: () => import("../literature/intel/kleinbergBurstDetector.js"),
  },
  {
    id: "metaAnalysisForestPlot",
    domain: "literature-intel",
    titleZh: "定量综述 Meta 分析与森林图 SVG",
    titleEn: "Fixed/Random-Effects Meta-Analysis & Forest Plot",
    summaryZh: "逆方差固定效应与 DerSimonian-Laird 随机效应合并、Cochran Q / I² / τ² 异质性与森林图 SVG",
    defaultFunction: "runMetaAnalysis",
    exportedFunctions: ["runMetaAnalysis", "renderForestPlotSvg"],
    loader: () => import("../literature/intel/metaAnalysisForestPlot.js"),
  },
  {
    id: "funnelEggerBias",
    domain: "literature-intel",
    titleZh: "发表偏倚 Egger/Begg 检验与漏斗图",
    titleEn: "Publication Bias Egger, Begg & Trim-and-Fill",
    summaryZh: "Egger 加权回归截距 t 检验、Begg 秩相关、Duval-Tweedie 剪补法修正与漏斗图 SVG",
    defaultFunction: "evaluatePublicationBias",
    exportedFunctions: ["evaluatePublicationBias", "renderFunnelPlotSvg"],
    loader: () => import("../literature/intel/funnelEggerBias.js"),
  },
  {
    id: "patentClaimIpcParser",
    domain: "literature-intel",
    titleZh: "专利权利要求树、马库什通式与 IPC 解析",
    titleEn: "Patent Claim Tree, Markush R-Group & IPC/CPC Parser",
    summaryZh: "独立/从属权利要求父子依赖树构建、马库什取代基提取与化学催化 IPC/CPC 分类解析",
    defaultFunction: "parsePatentClaimsAndIpc",
    exportedFunctions: ["parsePatentClaimsAndIpc", "parsePatentClaims", "extractMarkushDefinitions", "extractIpcCpcCodes", "classifyIpcCode"],
    loader: () => import("../literature/intel/patentClaimIpcParser.js"),
  },
  {
    id: "experimentalReproScorer",
    domain: "literature-intel",
    titleZh: "实验步骤可重复性 12 维审计评分",
    titleEn: "12-Criteria Experimental Reproducibility Scorer",
    summaryZh: "定量核查摩尔规模、纯度来源、催化剂载量、气氛、淬灭后处理、纯化方式与产率基准",
    defaultFunction: "scoreExperimentalReproducibility",
    exportedFunctions: ["scoreExperimentalReproducibility", "scoreExperimentalCorpusReproducibility"],
    loader: () => import("../literature/intel/experimentalReproScorer.js"),
  },
  {
    id: "casRegistryValidator",
    domain: "literature-intel",
    titleZh: "CAS 注册号模 10 校验位核验与提取",
    titleEn: "CAS Registry Number Mod-10 Checksum Validator",
    summaryZh: "严格按官方 NNNNNNN-NN-R 模 10 加权校验规则核验与批量提取文本中的真实 CAS 号",
    defaultFunction: "validateCasNumber",
    exportedFunctions: ["validateCasNumber", "isValidCasNumber", "computeCasChecksum", "extractVerifiedCasNumbers"],
    loader: () => import("../literature/intel/casRegistryValidator.js"),
  },
  {
    id: "orcIdCreditMatrix",
    domain: "literature-intel",
    titleZh: "ORCID ISO 7064 核验与 CRediT 贡献矩阵",
    titleEn: "ORCID Mod 11-2 Validator & NISO CRediT Matrix SVG",
    summaryZh: "ORCID 校验位验证（含 X）与 14 项 NISO CRediT 作者贡献角色解析及热力矩阵 SVG",
    defaultFunction: "parseCreditContributions",
    exportedFunctions: ["isValidOrcid", "computeOrcidCheckDigit", "normalizeOrcid", "extractOrcidsFromText", "parseCreditContributions", "renderCreditMatrixSvg"],
    loader: () => import("../literature/intel/orcIdCreditMatrix.js"),
  },
  {
    id: "unitDimensionalNormalizer",
    domain: "literature-intel",
    titleZh: "物理化学量纲检查与 SI 单位精确换算",
    titleEn: "Dimensional Analysis & SI Unit Normalizer",
    summaryZh: "7 维 SI 基本量纲向量一致性检验与压力/能量/浓度/速率/黏度/渗透率跨量纲换算",
    defaultFunction: "convertScientificUnitDetailed",
    exportedFunctions: ["convertScientificUnit", "convertScientificUnitDetailed", "normalizeToCoherentSi", "verifyDimensionalCompatibility"],
    loader: () => import("../literature/intel/unitDimensionalNormalizer.js"),
  },
  {
    id: "acronymGlossaryExtractor",
    domain: "literature-intel",
    titleZh: "Schwartz-Hearst 学术缩略语自动对齐提取",
    titleEn: "Schwartz-Hearst Scientific Acronym Extractor",
    summaryZh: "反向字符动态规划提取论文中 Long Form (LF) 定义、首次出现页码与同缩写异义冲突",
    defaultFunction: "extractAcronymDefinitions",
    exportedFunctions: ["extractAcronymDefinitions", "alignSchwartzHearstLongForm", "isValidShortForm"],
    loader: () => import("../literature/intel/acronymGlossaryExtractor.js"),
  },
  {
    id: "fundingGrantAuditor",
    domain: "literature-intel",
    titleZh: "科研基金编号识别与双盲审稿脱敏审计",
    titleEn: "Funding Grant Extractor & Double-Blind Leak Auditor",
    summaryZh: "识别 NSFC、科技部重点研发、NSF、NIH、ERC、DFG、JSPS 基金号并生成双盲脱敏文本",
    defaultFunction: "extractFundingGrants",
    exportedFunctions: ["extractFundingGrants", "normalizeGrantId", "redactFundingAndIdentityLeaks"],
    loader: () => import("../literature/intel/fundingGrantAuditor.js"),
  },
  {
    id: "journalAbbrevIso4",
    domain: "literature-intel",
    titleZh: "期刊名 ISO 4 / CASSI 标准缩写双向转换",
    titleEn: "ISO 4 / LTWA / CASSI Journal Title Abbreviator",
    summaryZh: "主流化学材料期刊标准缩写库与 LTWA 词根规则双向转换及刊名等价性判定",
    defaultFunction: "abbreviateJournalIso4",
    exportedFunctions: ["abbreviateJournalIso4", "expandJournalTitle", "areSameJournalTitle", "canonicalizeJournalTitle"],
    loader: () => import("../literature/intel/journalAbbrevIso4.js"),
  },
  {
    id: "latexBibtexUnicode",
    domain: "literature-intel",
    titleZh: "BibTeX LaTeX 变音符/mhchem 与 Unicode 互转",
    titleEn: "Bidirectional BibTeX LaTeX / mhchem <-> Unicode",
    summaryZh: "学术姓名变音符、希腊字母数学符号及 \\ce{...} 化学上下标分子式无损双向转码",
    defaultFunction: "latexToUnicodeAcademic",
    exportedFunctions: ["latexToUnicodeAcademic", "unicodeToBibtexLatex", "mhchemToUnicode", "unicodeFormulaToMhchem"],
    loader: () => import("../literature/intel/latexBibtexUnicode.js"),
  },
  {
    id: "citationContextIntent",
    domain: "literature-intel",
    titleZh: "引文语境学术意图分类器",
    titleEn: "Citation Context Intent Classifier",
    summaryZh: "将论文施引句确定性归类为背景综述、实验方法复用、结果支持证实、对比局限或未来拓展",
    defaultFunction: "classifyCitationContexts",
    exportedFunctions: ["classifyCitationContexts", "classifySingleCitationSentence", "extractCitationMarkers"],
    loader: () => import("../literature/intel/citationContextIntent.js"),
  },
  {
    id: "prisma2020FlowSvg",
    domain: "literature-intel",
    titleZh: "PRISMA 2020 系统综述文献筛选流程图 SVG",
    titleEn: "PRISMA 2020 Systematic Review Flow Diagram SVG",
    summaryZh: "校验检索-去重-初筛-全文资格-撤稿剔除-纳入各阶段计数守恒并渲染出版级 PRISMA 2020 SVG",
    defaultFunction: "buildPrisma2020FlowCounts",
    exportedFunctions: ["buildPrisma2020FlowCounts", "renderPrisma2020FlowSvg"],
    loader: () => import("../literature/intel/prisma2020FlowSvg.js"),
  },

  // ==================== 2. KINETICS (16) ====================
  {
    id: "michaelisMentenHill",
    domain: "kinetics",
    titleZh: "Michaelis-Menten / Hill 酶动力学与抑制模式",
    titleEn: "Michaelis-Menten, Hill Cooperativity & Inhibition",
    summaryZh: "非线性拟合 Km/Vmax/kcat、Hill 协同系数 nH 及竞争性/非竞争性/反竞争性/混合抑制 Ki 判别",
    defaultFunction: "fitMichaelisMenten",
    exportedFunctions: ["fitMichaelisMenten", "fitHillEquation", "classifyInhibitionMode", "evaluateMichaelisMenten", "evaluateHillEquation"],
    loader: () => import("./kinetics/michaelisMentenHill.js"),
  },
  {
    id: "surfaceRateLawModelSelect",
    domain: "kinetics",
    titleZh: "多相催化表面速率方程 AICc/BIC 判别",
    titleEn: "Langmuir-Hinshelwood / Eley-Rideal / MvK Selector",
    summaryZh: "对 L-H 单/双位点、Eley-Rideal 与 Mars-van Krevelen 表面机理拟合 Akaike 权重并推荐区分实验点",
    defaultFunction: "selectSurfaceRateLawModel",
    exportedFunctions: ["selectSurfaceRateLawModel", "fitSurfaceRateLaw", "evaluateSurfaceRateLaw", "suggestDiscriminatingConditions"],
    loader: () => import("./kinetics/surfaceRateLawModelSelect.js"),
  },
  {
    id: "rk45ReactionNetworkOde",
    domain: "kinetics",
    titleZh: "Dormand-Prince RK45 串并联反应网络积分器",
    titleEn: "Adaptive RK45 Multi-Step Reaction Network Integrator",
    summaryZh: "自适应步长求解可逆串并联反应微分方程组，搜索目标中间体最高产率最优反应时间 t_opt",
    defaultFunction: "integrateReactionNetwork",
    exportedFunctions: ["integrateReactionNetwork", "findOptimalReactionTime", "computeReactionRates", "buildStoichiometricMatrix"],
    loader: () => import("./kinetics/rk45ReactionNetworkOde.js"),
  },
  {
    id: "continuousFlowReactorSizing",
    domain: "kinetics",
    titleZh: "连续流反应器 CSTR / PFR / 串联体积与空速设计",
    titleEn: "Continuous-Flow CSTR, PFR & Cascade Reactor Sizing",
    summaryZh: "Levenspiel 积分计算达姆科勒数 Da、反应器体积、停留时间 τ、WHSV/GHSV 与时空产率 STY",
    defaultFunction: "sizeContinuousFlowReactor",
    exportedFunctions: ["sizeContinuousFlowReactor", "compareFlowReactorsForConversion", "computeSpaceTimeYield", "computeSpaceVelocities"],
    loader: () => import("./kinetics/continuousFlowReactorSizing.js"),
  },
  {
    id: "transportWeiszPraterMears",
    domain: "kinetics",
    titleZh: "内外扩散与传热限制判据 (Thiele / Weisz-Prater / Mears)",
    titleEn: "Thiele Modulus, Weisz-Prater & Mears Transport Audit",
    summaryZh: "计算有效扩散系数、Thiele 模数、内扩散有效因子 η、Weisz-Prater 判据及 Mears 外扩散/等温判据",
    defaultFunction: "evaluateCatalystTransportCriteria",
    exportedFunctions: ["evaluateCatalystTransportCriteria", "computeThieleAndEffectiveness", "computeWeiszPraterCriterion", "computeMearsExternalMassCriterion"],
    loader: () => import("./kinetics/transportWeiszPraterMears.js"),
  },
  {
    id: "reactionOrderPowerLaw",
    domain: "kinetics",
    titleZh: "反应级数幂律回归与积分速率模型比选",
    titleEn: "Integrated & Differential Power-Law Reaction Order",
    summaryZh: "0/1/2/n 级积分速率方程 AICc 比较、微分法、半衰期法与多组分初速率对数回归求反应级数",
    defaultFunction: "fitIntegratedRateLaws",
    exportedFunctions: ["fitIntegratedRateLaws", "fitPowerLawInitialRates", "fitDifferentialRateOrder", "computeHalfLife"],
    loader: () => import("./kinetics/reactionOrderPowerLaw.js"),
  },
  {
    id: "catalystDeactivationTos",
    domain: "kinetics",
    titleZh: "催化剂失活动力学、Voorhies 积碳与转化率校正寿命",
    titleEn: "Catalyst Deactivation TOS & Schüth Stability",
    summaryZh: "拟合广义幂律失活级数 kd、Voorhies 积碳方程、Scott/Schüth 转化率校正失活速率与累积 TON",
    defaultFunction: "fitPowerLawDeactivation",
    exportedFunctions: ["fitPowerLawDeactivation", "comparePowerLawDeactivationModels", "fitConversionCorrectedStability", "fitVoorhiesCokingLaw"],
    loader: () => import("./kinetics/catalystDeactivationTos.js"),
  },
  {
    id: "vanTHoffEquilibrium",
    domain: "kinetics",
    titleZh: "van 't Hoff 化学平衡热力学与平衡转化率上限",
    titleEn: "van 't Hoff Equilibrium & Kirchhoff Extrapolation",
    summaryZh: "ln Keq ~ 1/T（含 ΔCp 曲率）拟合 ΔH°/ΔS°/ΔG°(T)、转折温度及气液固相平衡转化率 X_eq(T,P)",
    defaultFunction: "fitVanTHoff",
    exportedFunctions: ["fitVanTHoff", "computeEquilibriumConversion", "evaluateThermodynamicsAtTemperature", "findCrossoverTemperature"],
    loader: () => import("./kinetics/vanTHoffEquilibrium.js"),
  },
  {
    id: "hammettLferBreakpoint",
    domain: "kinetics",
    titleZh: "Hammett / Taft 线性自由能关系与机理转折检测",
    titleEn: "Hammett & Taft LFER with V-Shape Breakpoint F-Test",
    summaryZh: "内置 51 种取代基 σp/σm/σ+/σ- 常数表，拟合反应常数 ρ 并通过分段 F 检验识别机理转变折点",
    defaultFunction: "fitHammettCorrelation",
    exportedFunctions: ["fitHammettCorrelation", "fitTaftCorrelation", "lookupHammettSubstituent", "predictHammettResponse"],
    loader: () => import("./kinetics/hammettLferBreakpoint.js"),
  },
  {
    id: "vtnaBurésKineticOverlay",
    domain: "kinetics",
    titleZh: "Burés VTNA 变时间归一化与 RPKA 同过量诊断",
    titleEn: "Burés VTNA Time-Scale Overlay & Blackmond RPKA",
    summaryZh: "梯形积分 ∫[X]^α dt 全程曲线重合度寻优求反应级数，配合同过量实验区分产物抑制与催化剂失活",
    defaultFunction: "optimizeVtnaReactionOrders",
    exportedFunctions: ["optimizeVtnaReactionOrders", "computeVtnaNormalizedTimeAxis", "analyzeRpkaSameExcess", "evaluateVtnaCollapseOverlap"],
    loader: () => import("./kinetics/vtnaBurésKineticOverlay.js"),
  },
  {
    id: "marcusPhotoredoxEt",
    domain: "kinetics",
    titleZh: "Marcus 电子转移速率、重组能与反转区抛物线",
    titleEn: "Marcus & Marcus-Levich-Jortner Electron Transfer",
    summaryZh: "Rehm-Weller 驱动力 ΔG_PET、内外球重组能 λ、半经典 k_ET 速率常数与 Marcus 反转区判别",
    defaultFunction: "evaluateMarcusElectronTransfer",
    exportedFunctions: ["evaluateMarcusElectronTransfer", "computeRehmWellerDrivingForce", "computeMarcusReorganizationEnergy", "analyzePhotoredoxMarcusEt", "scanMarcusParabola"],
    loader: () => import("./kinetics/marcusPhotoredoxEt.js"),
  },
  {
    id: "solidStateAvramiAutocat",
    domain: "kinetics",
    titleZh: "固相成核 Avrami-Erofeev、自催化与缩核模型",
    titleEn: "Avrami-Erofeev, Prout-Tompkins & Shrinking-Core",
    summaryZh: "同时拟合固相相变 Avrami n 指数、Prout-Tompkins 自催化与三维扩散/界面控制缩核动力学",
    defaultFunction: "compareSolidStateKineticModels",
    exportedFunctions: ["compareSolidStateKineticModels", "fitAvramiErofeev", "fitProutTompkins", "fitShrinkingCore3D"],
    loader: () => import("./kinetics/solidStateAvramiAutocat.js"),
  },
  {
    id: "flowRtdDispersionPeclet",
    domain: "kinetics",
    titleZh: "停留时间分布 RTD、轴向扩散 Peclet 与死区诊断",
    titleEn: "Residence Time Distribution (RTD) & Peclet Analyzer",
    summaryZh: "脉冲/阶跃示踪曲线归一化 E(t)/F(t)、平均停留时间、无量纲方差、Pe 数、串联釜数 N 及沟流死区诊断",
    defaultFunction: "analyzeFlowRtd",
    exportedFunctions: ["analyzeFlowRtd", "solveClosedVesselPeclet", "solveOpenVesselPeclet", "evaluateTanksInSeriesE"],
    loader: () => import("./kinetics/flowRtdDispersionPeclet.js"),
  },
  {
    id: "calorimetryRunawaySafety",
    domain: "kinetics",
    titleZh: "反应量热失控热安全与 Stoessel 危险度五级分类",
    titleEn: "Reaction Calorimetry Runaway & Stoessel Criticality",
    summaryZh: "计算绝热温升 ΔT_ad、MTSR、绝热最大反应速率到达时间 TMR_ad / TD24 与 Stoessel 1~5 级热失控分级",
    defaultFunction: "evaluateReactionRunawaySafety",
    exportedFunctions: ["evaluateReactionRunawaySafety", "computeAdiabaticTemperatureRise", "computeTd24", "classifyStoesselCriticality"],
    loader: () => import("./kinetics/calorimetryRunawaySafety.js"),
  },
  {
    id: "gasLiquidMassTransferHatta",
    domain: "kinetics",
    titleZh: "气液传质 Hatta 数、增强因子 E 与气源饥饿诊断",
    titleEn: "Gas-Liquid Mass Transfer Hatta Number & Enhancement",
    summaryZh: "温度/盐效应修正 H2/O2/CO2/CO 亨利溶解度、Hatta 模数、Van Krevelen 增强因子与本征/传质受限判别",
    defaultFunction: "analyzeGasLiquidMassTransferRegime",
    exportedFunctions: ["analyzeGasLiquidMassTransferRegime", "computeGasSolubility", "computeHattaAndEnhancement", "computeVolumetricMassTransferRate"],
    loader: () => import("./kinetics/gasLiquidMassTransferHatta.js"),
  },
  {
    id: "microkineticDegreeRateControl",
    domain: "kinetics",
    titleZh: "微观动力学稳态覆盖度与 Campbell 速率控制度 DRC",
    titleEn: "Microkinetic Steady-State & Campbell X_RC / X_TRC",
    summaryZh: "阻尼 Newton + 伪瞬态延拓求解表面覆盖度 θ*，计算基元步速率控制度 X_RC（∑X_RC=1）与表观活化能",
    defaultFunction: "analyzeThreeStepAbCatalyticCycle",
    exportedFunctions: ["analyzeMicrokineticDegreeOfRateControl", "solveSteadyStateCoverages", "analyzeThreeStepAbCatalyticCycle", "buildThreeStepAbCatalyticCycle"],
    loader: () => import("./kinetics/microkineticDegreeRateControl.js"),
  },

  // ==================== 3. SPECTROSCOPY (16) ====================
  {
    id: "xrdScherrerWilliamsonHall",
    domain: "spectroscopy",
    titleZh: "XRD Bragg 晶面间距、Scherrer 晶粒尺寸与 W-H 微应变",
    titleEn: "Powder XRD Bragg, Scherrer Size & Williamson-Hall",
    summaryZh: "扣除仪器展宽计算相干晶粒尺寸 D_nm、Williamson-Hall 晶格微应变 ε 分离及立方/六方晶胞精修",
    defaultFunction: "computeScherrerCrystalliteSize",
    exportedFunctions: ["computeScherrerCrystalliteSize", "fitWilliamsonHall", "computeBraggDSpacing", "refineLatticeParameters"],
    loader: () => import("./spectroscopy/xrdScherrerWilliamsonHall.js"),
  },
  {
    id: "uvVisKubelkaMunkTauc",
    domain: "spectroscopy",
    titleZh: "漫反射 UV-Vis Kubelka-Munk 变换与 Tauc 带隙拟合",
    titleEn: "Diffuse Reflectance Kubelka-Munk & Tauc Band Gap SVG",
    summaryZh: "F(R)=(1-R)²/(2R) 转换、自动识别直接/间接跃迁最陡线性切线外推光学带隙 Eg (eV) 并生成 Tauc SVG",
    defaultFunction: "analyzeUvVisKubelkaMunkTauc",
    exportedFunctions: ["analyzeUvVisKubelkaMunkTauc", "fitTaucBandGap", "kubelkaMunkFromReflectance", "renderTaucPlotSvg"],
    loader: () => import("./spectroscopy/uvVisKubelkaMunkTauc.js"),
  },
  {
    id: "betRouquerolPorosity",
    domain: "spectroscopy",
    titleZh: "N2/Ar 吸附 ISO 9277 Rouquerol BET 比表面与 BJH 孔径",
    titleEn: "Rouquerol BET Surface Area, t-Plot & Kelvin-Halsey BJH",
    summaryZh: "自动筛选满足 IUPAC 四项 Rouquerol 单调准则的线性区求 S_BET、t-plot 微孔体积与 BJH 介孔分布",
    defaultFunction: "analyzePhysisorptionPorosity",
    exportedFunctions: ["analyzePhysisorptionPorosity", "computeRouquerolBetSurfaceArea", "computeHarkinsJuraTPlot", "computeKelvinHalseyBjh"],
    loader: () => import("./spectroscopy/betRouquerolPorosity.js"),
  },
  {
    id: "tgaDtgKissingerPyrolysis",
    domain: "spectroscopy",
    titleZh: "热重 TGA/DTG 台阶失重分解与 Kissinger 热解活化能",
    titleEn: "TGA/DTG Multi-Stage Pyrolysis & Kissinger / Coats-Redfern",
    summaryZh: "平滑微分热重 DTG 提取 Tonset/Tmax/残炭率，联合多升温速率 Kissinger 与 12 种 Coats-Redfern 机理筛查",
    defaultFunction: "fitKissingerActivationEnergy",
    exportedFunctions: ["analyzeTgaDtgCurve", "fitKissingerActivationEnergy", "screenCoatsRedfernMechanisms", "simulateNonIsothermalTgaCurve"],
    loader: () => import("./spectroscopy/tgaDtgKissingerPyrolysis.js"),
  },
  {
    id: "xpsChargeSpinOrbitAudit",
    domain: "spectroscopy",
    titleZh: "XPS 荷电校准与 p/d/f 自旋轨道双峰物理约束审计",
    titleEn: "XPS C 1s Charge Referencing & Spin-Orbit Doublet Audit",
    summaryZh: "校准结合能位移并严格审查 2p(1:2)/3d(2:3)/4f(3:4) 分支面积比、裂分间距 ΔE 与 FWHM 物理合理性",
    defaultFunction: "auditSpinOrbitDoublet",
    exportedFunctions: ["auditSpinOrbitDoublet", "auditXpsSpectrumFit", "calibrateXpsChargeReference", "getSpinOrbitReference"],
    loader: () => import("./spectroscopy/xpsChargeSpinOrbitAudit.js"),
  },
  {
    id: "nmrFulmerResidualImpurity",
    domain: "spectroscopy",
    titleZh: "Fulmer 核磁微量残留溶剂与实验室杂质指纹指认",
    titleEn: "Fulmer 2010 NMR Trace Solvent & Impurity Identifier",
    summaryZh: "覆盖 CDCl3/DMSO-d6/CD3CN/CD3OD/D2O 五种氘代试剂中 30 种残留溶剂、硅脂与稳定剂 1H/13C 指认及摩尔折算",
    defaultFunction: "identifyFulmerNmrImpurities",
    exportedFunctions: ["identifyFulmerNmrImpurities", "lookupFulmerImpurityByPeak", "getFulmerImpuritySpectrum"],
    loader: () => import("./spectroscopy/nmrFulmerResidualImpurity.js"),
  },
  {
    id: "ftirVibrationalHookeAssigner",
    domain: "spectroscopy",
    titleZh: "FTIR 红外官能团归属与 Hooke 同位素标记红移预测",
    titleEn: "FTIR Band Assigner & Hooke Isotopic Shift Predictor",
    summaryZh: "50+ 有机与表面吸附特征峰归属，基于 NIST 精确核素折合质量预测 ¹⁶O→¹⁸O、¹²C→¹³C、H→D 频率红移",
    defaultFunction: "predictPresetIsotopicShift",
    exportedFunctions: ["assignVibrationalPeaks", "predictHookeIsotopicShift", "predictPresetIsotopicShift", "auditObservedIsotopicShift"],
    loader: () => import("./spectroscopy/ftirVibrationalHookeAssigner.js"),
  },
  {
    id: "hplcResolutionVanDeemter",
    domain: "spectroscopy",
    titleZh: "色谱系统适用性 (Rs / N / 拖尾因子) 与 Van Deemter 最佳流速",
    titleEn: "Chromatographic Suitability & Van Deemter Optimum",
    summaryZh: "USP/EP 理论塔板数 N、分离度 Rs、对称拖尾因子 Tf 核算与 H = A + B/u + C·u 最小板高最佳线速度拟合",
    defaultFunction: "analyzeChromatogramSuitability",
    exportedFunctions: ["analyzeChromatogramSuitability", "fitVanDeemter", "solveVanDeemterOptimum", "computeResolution"],
    loader: () => import("./spectroscopy/hplcResolutionVanDeemter.js"),
  },
  {
    id: "qnmrInternalStandardAssay",
    domain: "spectroscopy",
    titleZh: "定量核磁 qNMR 内标纯度/产率测定与 5·T1 弛豫审计",
    titleEn: "Quantitative NMR (qNMR) Assay & T1 Relaxation Audit",
    summaryZh: "内置马来酸/TMB/二甲基砜等标准内标，计算质量纯度%、摩尔产率%、多报告峰 RSD% 与 D1 < 5·T1 偏差修正",
    defaultFunction: "computeQnmrInternalStandardAssay",
    exportedFunctions: ["computeQnmrInternalStandardAssay", "computeSinglePeakQnmrPurityPercent", "auditQnmrRecycleDelay", "listQnmrReferenceStandards"],
    loader: () => import("./spectroscopy/qnmrInternalStandardAssay.js"),
  },
  {
    id: "icpDigestionMetalLoading",
    domain: "spectroscopy",
    titleZh: "催化剂消解 ICP-OES/MS 金属负载量与滤液浸出物料衡算",
    titleEn: "ICP-OES/MS Metal Loading & Filtrate Leaching Balance",
    summaryZh: "由消解定容体积与各级稀释倍数反推实测金属 wt%/mmol·g⁻¹、真实投料 S/C 比与反应后滤液金属浸出率",
    defaultFunction: "runCatalystIcpMassBalance",
    exportedFunctions: ["calculateSingleMetalLoading", "evaluateFiltrateLeaching", "runCatalystIcpMassBalance", "analyzeCatalystDigestion"],
    loader: () => import("./spectroscopy/icpDigestionMetalLoading.js"),
  },
  {
    id: "chemisorptionTpdAcidity",
    domain: "spectroscopy",
    titleZh: "脉冲化学吸附金属分散度 D% 与 NH3/CO2-TPD 酸碱位解卷积",
    titleEn: "CO/H2 Pulse Chemisorption Dispersion & TPD Acidity",
    summaryZh: "由脉冲突破峰求金属分散度 D%、活性比表面与粒径 d_nm，并按 Redhead 方程与多高斯分峰定量弱/中/强酸位密度",
    defaultFunction: "quantifyPulseChemisorption",
    exportedFunctions: ["quantifyPulseChemisorption", "quantifyTpdSiteDensity", "solveRedheadDesorptionEnergyKjPerMol", "deconvolveTpdGaussians"],
    loader: () => import("./spectroscopy/chemisorptionTpdAcidity.js"),
  },
  {
    id: "plSternVolmerTcspcDecay",
    domain: "spectroscopy",
    titleZh: "荧光 Stern-Volmer 猝灭机理判别与 TCSPC 双指数寿命",
    titleEn: "Stern-Volmer Quenching & Bi-Exponential TCSPC Decay",
    summaryZh: "联合稳态 I0/I 与寿命 τ0/τ 区分动态碰撞/静态配位/向上弯曲复合猝灭，计算双指数振幅/强度平均寿命与 kr/knr",
    defaultFunction: "analyzeSternVolmerQuenching",
    exportedFunctions: ["analyzeSternVolmerQuenching", "computeBiExponentialLifetimeMetrics", "fitMonoExponentialTcspcTail"],
    loader: () => import("./spectroscopy/plSternVolmerTcspcDecay.js"),
  },
  {
    id: "eprSpinTrapGValue",
    domain: "spectroscopy",
    titleZh: "电子顺磁共振 EPR g 因子与 DMPO/TEMP 自旋捕获超精细匹配",
    titleEn: "CW-EPR g-Factor & Spin-Trap Hyperfine Fingerprint",
    summaryZh: "hν/(μB·B) 精确计算各向同性/各向异性 g 张量（氧空位/Ti³⁺/Cu²⁺）并匹配 DMPO-OH / DMPO-O₂•⁻ / TEMP-¹O₂ 裂分谱",
    defaultFunction: "computeEprGFactor",
    exportedFunctions: ["computeEprGFactor", "matchSpinTrapHyperfine", "analyzeAnisotropicGTensor", "simulateFirstDerivativeEprSpectrum"],
    loader: () => import("./spectroscopy/eprSpinTrapGValue.js"),
  },
  {
    id: "ramanCarbonDefectIdIg",
    domain: "spectroscopy",
    titleZh: "碳材料拉曼 ID/IG 缺陷密度 (Tuinstra-Koenig / Cançado)",
    titleEn: "Carbon Raman ID/IG Crystallite Size & Defect Density",
    summaryZh: "多激发波长色散校正计算石墨微晶尺寸 La、点缺陷间距 Ld、缺陷面密度 nD (cm⁻²)、缺陷类型与石墨烯层数",
    defaultFunction: "analyzeRamanCarbonDefects",
    exportedFunctions: ["analyzeRamanCarbonDefects", "computeCancadoCrystalliteSizeLaNm", "solveLuccheseCancadoLdBranches", "classifyGrapheneLayers"],
    loader: () => import("./spectroscopy/ramanCarbonDefectIdIg.js"),
  },
  {
    id: "chiralKaganKineticResolution",
    domain: "spectroscopy",
    titleZh: "手性动力学拆分 Kagan 选择性因子 s 与对映体过量 % ee",
    titleEn: "Chiral Kinetic Resolution Kagan s-Factor & ΔΔG‡",
    summaryZh: "由底物/产物对映体过量 ee_S / ee_P 与转化率 C 精确计算 Kagan 选择性因子 s、对映体比 e.r. 与选择性活化能差 ΔΔG‡",
    defaultFunction: "computeKaganSelectivity",
    exportedFunctions: ["computeKaganSelectivity", "predictKaganKineticResolution", "analyzeChiralPeakAreas", "computeEyringSelectivityBarrier"],
    loader: () => import("./spectroscopy/chiralKaganKineticResolution.js"),
  },
  {
    id: "chnsCombustionSolvateFinder",
    domain: "spectroscopy",
    titleZh: "CHNS 元素分析 ±0.4% 合规审计与残留结晶溶剂化学计量反推",
    titleEn: "CHNS Elemental Analysis & Residual Solvate Finder",
    summaryZh: "核验无水理论值是否满足期刊 ±0.40% 容差，未通过时穷举搜索最佳分数水合物/残留溶剂分子配比 M·xH2O·ySolv",
    defaultFunction: "auditChnsAndFindSolvates",
    exportedFunctions: ["auditChnsAndFindSolvates", "computeTheoreticalChns", "auditElementalAnalysis", "findResidualSolvates"],
    loader: () => import("./spectroscopy/chnsCombustionSolvateFinder.js"),
  },

  // ==================== 4. ELECTRO-ENERGY (16) ====================
  {
    id: "referenceElectrodeConverter",
    domain: "electro-energy",
    titleZh: "多温多溶剂电化学参比电极精确双向换算",
    titleEn: "Multi-Scale Reference Electrode Potential Converter",
    summaryZh: "支持 SHE、RHE、Ag/AgCl(饱和/3M/1M)、SCE、Hg/HgO、Hg/Hg2SO4、Li/Li+ 与非水 Fc/Fc+ 跨 pH/温度/真空能级换算",
    defaultFunction: "convertReferencePotential",
    exportedFunctions: ["convertReferencePotential", "convertPotentialSeries", "calibrateReferenceAgainstRhe", "computeElectrodePotentialVsShe"],
    loader: () => import("./electro-energy/referenceElectrodeConverter.js"),
  },
  {
    id: "kouteckyLevichRrde",
    domain: "electro-energy",
    titleZh: "旋转圆盘/环盘电极 Koutecky-Levich 与 RRDE 电子转移数",
    titleEn: "RDE Koutecky-Levich & RRDE Peroxide Yield / n-Electron",
    summaryZh: "多转速 K-L 线性回归提取本征动力学电流 jk 与转移电子数 n，联合 RRDE 环盘电流计算 H2O2 产率%",
    defaultFunction: "analyzeKouteckyLevich",
    exportedFunctions: ["analyzeKouteckyLevich", "analyzeRrdePolarization", "computeRrdeMetrics", "calibrateRrdeCollectionEfficiency"],
    loader: () => import("./electro-energy/kouteckyLevichRrde.js"),
  },
  {
    id: "cvRandlesSevcikLaviron",
    domain: "electro-energy",
    titleZh: "循环伏安 Randles-Sevcik 扩散、Dunn 赝电容分离与 Laviron ks",
    titleEn: "CV Randles-Sevcik, Dunn b-Value & Laviron Surface ks",
    summaryZh: "多扫速拟合扩散系数 D、i = k1·v + k2·v^0.5 电容/扩散电流贡献占比及表面吸附物种 Laviron 电子转移速率 ks",
    defaultFunction: "computeCvRedoxMetrics",
    exportedFunctions: ["computeCvRedoxMetrics", "fitRandlesSevcikDiffusivity", "fitDunnPowerLawBValue", "fitLavironSurfaceKinetics"],
    loader: () => import("./electro-energy/cvRandlesSevcikLaviron.js"),
  },
  {
    id: "mottSchottkyBandDiagram",
    domain: "electro-energy",
    titleZh: "半导体 Mott-Schottky 平带电位、载流子浓度与能带对齐 SVG",
    titleEn: "Mott-Schottky Flat-Band, Carrier Density & Band SVG",
    summaryZh: "1/C² ~ E 拟合 n/p/p-n 型导电、施主/受主密度 ND/NA、平带电位 Efb，结合光学带隙绘制导带/价带催化对齐 SVG",
    defaultFunction: "analyzeMottSchottkyBandDiagram",
    exportedFunctions: ["analyzeMottSchottkyBandDiagram", "computeSemiconductorBandEdges", "renderMottSchottkyBandDiagramSvg"],
    loader: () => import("./electro-energy/mottSchottkyBandDiagram.js"),
  },
  {
    id: "batteryGcdDifferentialDqDv",
    domain: "electro-energy",
    titleZh: "电池恒流充放电 GCD 库仑效率与微分容量 dQ/dV 相变峰分析",
    titleEn: "Battery GCD Metrics & Differential Capacity dQ/dV",
    summaryZh: "提取比容量、库仑效率 CE%、能量效率 EE%、电压迟滞、平均工作电压及正则化平滑 dQ/dV 氧化还原平台配对",
    defaultFunction: "analyzeGcdCycle",
    exportedFunctions: ["analyzeGcdCycle", "analyzeMultiCycleGcd", "extractSmoothedDqDv", "pairRedoxCouples"],
    loader: () => import("./electro-energy/batteryGcdDifferentialDqDv.js"),
  },
  {
    id: "gittChemicalDiffusivity",
    domain: "electro-energy",
    titleZh: "恒电流间歇滴定 GITT 固相离子化学扩散系数 D_GITT",
    titleEn: "Weppner-Huggins GITT Chemical Diffusivity Analyzer",
    summaryZh: "按脉冲与弛豫稳态电压增量 ΔEs/ΔEτ 计算随荷电态 SOC 变化的离子化学扩散系数 D(cm²/s) 并检验 √t 线性度",
    defaultFunction: "computeWeppnerHugginsDiffusivity",
    exportedFunctions: ["computeWeppnerHugginsDiffusivity", "analyzeGittPulseStep", "analyzeMultiPulseGittTitration", "evaluateSqrtTimeLinearity"],
    loader: () => import("./electro-energy/gittChemicalDiffusivity.js"),
  },
  {
    id: "eisCpeWarburgBrug",
    domain: "electro-energy",
    titleZh: "电化学阻抗 CPE-Warburg 复数非线性拟合与 Brug 有效电容",
    titleEn: "EIS CPE-Warburg CNLS Fitter & Brug Effective Capacitance",
    summaryZh: "拟合 Rs + (CPE || (Rct + Zw)) 电路，按 Brug 公式校正非理想界面有效双电层电容 Ceff（规避 Q 直代电容误区）并提 Warburg 扩散系数",
    defaultFunction: "computeBrugEffectiveCapacitance",
    exportedFunctions: ["fitEisCpeWarburgCircuit", "computeBrugEffectiveCapacitance", "extractWarburgIonDiffusivity", "evaluateEisCpeWarburgSpectrum"],
    loader: () => import("./electro-energy/eisCpeWarburgBrug.js"),
  },
  {
    id: "co2rrMultiProductClosure",
    domain: "electro-energy",
    titleZh: "CO2 电还原气液多产物法拉第效率闭合审计与全槽能量效率",
    titleEn: "CO2RR Gas/Liquid Multi-Product FE Closure & Energy Efficiency",
    summaryZh: "汇总在线 GC 气相与 NMR/HPLC 液相 C1/C2+ 产物的分电流密度、FE 总和闭合度（95%~105% 质控）及阴极/全槽能量效率",
    defaultFunction: "evaluateCo2rrMultiProductClosure",
    exportedFunctions: ["evaluateCo2rrMultiProductClosure", "computeGasProductFaradaicEfficiency", "computeLiquidProductFaradaicEfficiency"],
    loader: () => import("./electro-energy/co2rrMultiProductClosure.js"),
  },
  {
    id: "pecIpceSolarToHydrogen",
    domain: "electro-energy",
    titleZh: "光电催化 IPCE/APCE AM1.5G 光电流积分与太阳能制氢效率 STH",
    titleEn: "PEC IPCE AM1.5G Integration, ABPE & Unbiased STH%",
    summaryZh: "标准 ASTM G173 AM1.5G 太阳光谱积分校验模拟光电流 Jsc 虚标风险，计算外加偏压光子效率 ABPE 与无偏压 STH%",
    defaultFunction: "integrateIpceOverAm15g",
    exportedFunctions: ["integrateIpceOverAm15g", "computeMonochromaticIpceApce", "analyzeAbpeCurve", "computeUnbiasedSth"],
    loader: () => import("./electro-energy/pecIpceSolarToHydrogen.js"),
  },
  {
    id: "supercapacitorRagone",
    domain: "electro-energy",
    titleZh: "超级电容器质量/面积/体积比电容、ESR 与 Ragone 功率能量图",
    titleEn: "Supercapacitor Specific Capacitance, ESR & Ragone SVG",
    summaryZh: "兼容线性与非线性放电能量积分法计算比电容、IR 降等效串联电阻 ESR，生成含等时线的双对数 Ragone 图 SVG",
    defaultFunction: "analyzeSupercapacitorRagone",
    exportedFunctions: ["analyzeSupercapacitorRagone", "analyzeGcdSupercapacitor", "analyzeCvSupercapacitor", "renderSupercapacitorRagoneSvg"],
    loader: () => import("./electro-energy/supercapacitorRagone.js"),
  },
  {
    id: "pourbaixStabilityWindow",
    domain: "electro-energy",
    titleZh: "水溶液电化学 Pourbaix (E-pH) 热力学稳定区与水分解窗口",
    titleEn: "Aqueous Pourbaix E-pH Predominance & Water Window",
    summaryZh: "构建多物种/半反应 (pH, E) 优势相网格、相界线与三相点，评估材料在 HER/OER 窗口下的免疫、钝化与腐蚀区间",
    defaultFunction: "computeWaterStabilityAtPh",
    exportedFunctions: ["calculatePourbaixDiagram", "computeWaterStabilityWindow", "computeWaterStabilityAtPh", "evaluateHalfReactionAtPh"],
    loader: () => import("./electro-energy/pourbaixStabilityWindow.js"),
  },
  {
    id: "butlerVolmerFitter",
    domain: "electro-energy",
    titleZh: "全区间非线性 Butler-Volmer 交换电流密度 j0 与传递系数拟合",
    titleEn: "Full-Curve Nonlinear Butler-Volmer j0 & Alpha Fitter",
    summaryZh: "联合微极化区线性极化电阻 Rp 与高过电位分支非线性拟合交换电流密度 j0、阳极/阴极传递系数 αa/αc",
    defaultFunction: "fitButlerVolmer",
    exportedFunctions: ["fitButlerVolmer", "fitMicropolarization", "evaluateButlerVolmerCurrent", "computePolarizationResistance"],
    loader: () => import("./electro-energy/butlerVolmerFitter.js"),
  },
  {
    id: "ionicConductivityVtf",
    domain: "electro-energy",
    titleZh: "固态/聚合物电解质 VTF 与 Arrhenius 离子电导率及迁移数 t+",
    titleEn: "Solid Electrolyte Arrhenius vs VTF Conductivity & t_Li+",
    summaryZh: "对比 Arrhenius 与非晶聚合物 Vogel-Tamman-Fulcher (T0, B) 电导模型 AICc，并计算 Bruce-Vincent 阳离子迁移数 t+",
    defaultFunction: "compareArrheniusAndVtf",
    exportedFunctions: ["compareArrheniusAndVtf", "fitVtfConductivity", "fitArrheniusConductivity", "computeBruceVincentTransference"],
    loader: () => import("./electro-energy/ionicConductivityVtf.js"),
  },
  {
    id: "electrolyzerVoltageBreakdown",
    domain: "electro-energy",
    titleZh: "水电解槽/成对电解槽槽压损失分解与制氢单位电耗 kWh/kg",
    titleEn: "Electrolyzer Cell Voltage Breakdown & kWh/kg H2",
    summaryZh: "将总槽压精确拆解为可逆热力学电动势 Erev(T,P)、阳极/阴极活化过电位、膜欧姆压降 i·ASR、浓差极化及 LHV/HHV 能效",
    defaultFunction: "computeElectrolyzerVoltageBreakdown",
    exportedFunctions: ["computeElectrolyzerVoltageBreakdown", "decomposeElectrolyzerPolarizationCurve", "computeWaterReversiblePotential"],
    loader: () => import("./electro-energy/electrolyzerVoltageBreakdown.js"),
  },
  {
    id: "cheSabatierVolcanoSvg",
    domain: "electro-energy",
    titleZh: "计算氢电极 CHE 台阶自由能与 Sabatier 催化火山图 SVG",
    titleEn: "Computational Hydrogen Electrode (CHE) & Volcano SVG",
    summaryZh: "按 ΔG = ΔE_DFT + ΔZPE - TΔS - eU - kBT·ln10·pH 评估 HER/OER/ORR/CO2RR 电位决定步 PDS、极限电位 UL 并绘制火山图 SVG",
    defaultFunction: "analyzeHerChe",
    exportedFunctions: ["analyzeCheReaction", "analyzeHerChe", "analyzeOerChe", "analyzeOrrChe", "buildSabatierVolcano", "renderCheSabatierVolcanoSvg"],
    loader: () => import("./electro-energy/cheSabatierVolcanoSvg.js"),
  },
  {
    id: "cottrellAnsonChrono",
    domain: "electro-energy",
    titleZh: "计时电流 Cottrell 方程与双阶跃计时电量 Anson 表面吸附量",
    titleEn: "Cottrell Chronoamperometry & Double-Step Anson Γ",
    summaryZh: "i ~ t⁻¹/² 平台回归求扩散系数 D 或电活性面积 A，双阶跃 Q ~ t¹/² 截距差解卷积双电层电荷 Qdl 与表面覆盖度 Γ",
    defaultFunction: "analyzeCottrellChronoamperometry",
    exportedFunctions: ["analyzeCottrellChronoamperometry", "analyzeAnsonChronocoulometry", "analyzeDoubleStepAnsonChronocoulometry"],
    loader: () => import("./electro-energy/cottrellAnsonChrono.js"),
  },

  // ==================== 5. CHEMINFO (16) ====================
  {
    id: "smilesMolecularGraph",
    domain: "cheminfo",
    titleZh: "纯 TS OpenSMILES 分子图解析、Hückel 芳香化与化合价审计",
    titleEn: "OpenSMILES Molecular Graph Parser & Valence Validator",
    summaryZh: "零外部依赖解析分支、多环闭合、同位素/电荷/手性方括号原子、Kekulé-Hückel 芳香环识别、Hill 分子式与化合价校验",
    defaultFunction: "parseSmilesMolecularGraph",
    exportedFunctions: ["parseSmilesMolecularGraph", "computeHillFormula", "validateMolecularValence"],
    loader: () => import("./cheminfo/smilesMolecularGraph.js"),
  },
  {
    id: "unsaturationDbeMassPct",
    domain: "cheminfo",
    titleZh: "化学式不饱和度 DBE、氮律奇偶检验与元素质量分数反推实验式",
    titleEn: "Unsaturation DBE, Nitrogen Rule & Empirical Formula",
    summaryZh: "支持水合物/同位素/离子式解析，计算不饱和度 DBE、单同位素精确质量、IUPAC 摩尔质量、氮规则与质量百分组成反推",
    defaultFunction: "analyzeFormulaDbeMassPct",
    exportedFunctions: ["analyzeFormulaDbeMassPct", "deriveEmpiricalFormulaFromMassPct", "verifyCombustionAnalysis", "parseChemicalFormula"],
    loader: () => import("./cheminfo/unsaturationDbeMassPct.js"),
  },
  {
    id: "admeLipinskiTpsaLogp",
    domain: "cheminfo",
    titleZh: "类药性 Lipinski Ro5、Ertl TPSA、Wildman-Crippen cLogP 与 QED",
    titleEn: "ADME Lipinski Ro5, Ertl TPSA, cLogP & Bickerton QED",
    summaryZh: "由 SMILES 直接计算氢键供受体、可旋转键、拓扑极性表面积 TPSA (Å²)、原子碎片法 cLogP、结构警示与 0~1 定量类药性 QED",
    defaultFunction: "evaluateAdmeFromSmiles",
    exportedFunctions: ["evaluateAdmeFromSmiles", "evaluateAdme", "parseSmilesToAdmeGraph"],
    loader: () => import("./cheminfo/admeLipinskiTpsaLogp.js"),
  },
  {
    id: "morganTanimotoSimilarity",
    domain: "cheminfo",
    titleZh: "Morgan 圆形指纹 (ECFP4) Tanimoto 相似度矩阵与 Butina 聚类",
    titleEn: "1024-Bit Morgan ECFP4 Tanimoto & Butina Clustering",
    summaryZh: "计算半径 r=0..2 折叠 1024-bit 圆形分子拓扑指纹、成对 Tanimoto/Dice 相似系数矩阵及无监督 Butina 骨架聚类",
    defaultFunction: "computeSimilarityMatrix",
    exportedFunctions: ["computeSimilarityMatrix", "butinaCluster", "computeMorganFingerprint", "tanimotoSimilarity"],
    loader: () => import("./cheminfo/morganTanimotoSimilarity.js"),
  },
  {
    id: "bufferHendersonSpeciation",
    domain: "cheminfo",
    titleZh: "25 种生化/无机缓冲液配制称量单、温度/离子强度校正与形态分布",
    titleEn: "Henderson-Hasselbalch Buffer Recipe & Polyprotic Speciation",
    summaryZh: "Davies 活度系数与 dpKa/dT 温度校正，计算多元酸 α0..αn(pH)、Van Slyke 缓冲容量 β、等电点 pI 及固体/母液精确配制处方",
    defaultFunction: "prepareBufferRecipe",
    exportedFunctions: ["prepareBufferRecipe", "recommendBuffersForPh", "computePolyproticSpeciation", "solveIsoelectricPh"],
    loader: () => import("./cheminfo/bufferHendersonSpeciation.js"),
  },
  {
    id: "hansenSolubilityBlend",
    domain: "cheminfo",
    titleZh: "Hansen 三维溶度参数 (δD, δP, δH) 绿色混合溶剂替代寻优",
    titleEn: "Hansen Solubility Parameters (HSP) Green Solvent Blender",
    summaryZh: "计算 Ra 距离与相对能量差 RED，自动搜索在溶质溶解球内且不含卤代/生殖毒性溶剂的最佳绿色二元/三元混合体积比",
    defaultFunction: "findGreenBinaryBlends",
    exportedFunctions: ["findGreenBinaryBlends", "computeHansenDistance", "optimizeBinaryVolumeFraction", "optimizeTernaryVolumeFractions"],
    loader: () => import("./cheminfo/hansenSolubilityBlend.js"),
  },
  {
    id: "rotavapVacuumAzeotrope",
    domain: "cheminfo",
    titleZh: "旋转蒸发仪 Δ20 真空度推荐、二元共沸物与分水器带水规划",
    titleEn: "Rotavap Vacuum Δ20 Rule, Azeotrope & Dean-Stark Planner",
    summaryZh: "Antoine/Clausius-Clapeyron 减压沸点换算、水浴/真空/冷凝 Δ20 规则防暴沸参数、常见二元共沸组成及 Dean-Stark 共沸除水匹配",
    defaultFunction: "recommendRotavapSettings",
    exportedFunctions: ["recommendRotavapSettings", "calculateRequiredVacuumForBoilingPoint", "lookupBinaryAzeotrope", "planDeanStarkWaterRemoval"],
    loader: () => import("./cheminfo/rotavapVacuumAzeotrope.js"),
  },
  {
    id: "algebraicRedoxBalancer",
    domain: "cheminfo",
    titleZh: "精确整数零空间化学方程式与酸/碱性介质氧化还原配平",
    titleEn: "Exact BigInt Nullspace Algebraic & Redox Equation Balancer",
    summaryZh: "构造元素守恒+电荷守恒矩阵并通过精确有理数/BigInt 零空间消元配平任意复杂离子氧化还原反应，自动补齐 H+/OH-/H2O 并标出电子转移数",
    defaultFunction: "balanceChemicalEquation",
    exportedFunctions: ["balanceChemicalEquation", "buildStoichiometryMatrix", "parseReactionEquationString"],
    loader: () => import("./cheminfo/algebraicRedoxBalancer.js"),
  },
  {
    id: "htsSerialDilutionPlate",
    domain: "cheminfo",
    titleZh: "96/384 孔板高通量梯度稀释移液方案与 DMSO 耐受度审计",
    titleEn: "96/384-Well Serial Dilution & DMSO Tolerance Planner",
    summaryZh: "规划母液配制、过量死体积余量、逐级转移体积与缓冲稀释体积，实时拦截细胞/酶活实验终浓度 DMSO 超标风险",
    defaultFunction: "planHtsSerialDilution",
    exportedFunctions: ["planHtsSerialDilution", "planMasterStockPreparation", "evaluateDmsoTolerance"],
    loader: () => import("./cheminfo/htsSerialDilutionPlate.js"),
  },
  {
    id: "liquidExtractionPartitionKd",
    domain: "cheminfo",
    titleZh: "液液萃取 pH 依赖分配比 D(pH)、多级萃取回收率与干燥剂推荐",
    titleEn: "pH-Swing Liquid-Liquid Extraction & Desiccant Advisor",
    summaryZh: "计算酸/碱/两性溶质随水相 pH 的有效分配比、n 次错流/逆流萃取回收率、乳化风险预警及 MgSO4/Na2SO4/分子筛干燥匹配",
    defaultFunction: "planLiquidExtractionWorkup",
    exportedFunctions: ["planLiquidExtractionWorkup", "calculateMultiStageExtraction", "optimizePhSwingSeparation", "recommendWorkupDesiccant"],
    loader: () => import("./cheminfo/liquidExtractionPartitionKd.js"),
  },
  {
    id: "recrystallizationSolubility",
    domain: "cheminfo",
    titleZh: "重结晶 van 't Hoff 溶解度曲线、理论回收率与反溶剂配比寻优",
    titleEn: "Cooling & Anti-Solvent Recrystallization Optimizer",
    summaryZh: "拟合温度溶解度参数计算热溶最小溶剂量、冷却结晶理论产率与母液损失，并优化良溶剂/反溶剂混合过饱和比",
    defaultFunction: "calculateCoolingRecrystallization",
    exportedFunctions: ["calculateCoolingRecrystallization", "fitVantHoffSolubility", "optimizeAntiSolventRatio"],
    loader: () => import("./cheminfo/recrystallizationSolubility.js"),
  },
  {
    id: "photoredoxCatalystMatcher",
    domain: "cheminfo",
    titleZh: "24 种光氧化还原催化剂激发态电位窗口与三重态能量转移匹配",
    titleEn: "24-Photocatalyst Redox Window, Dexter ET & HAT Matcher",
    summaryZh: "内置 Ru/Ir 配合物与有机光敏剂 (4CzIPN/Mes-Acr+/Eosin Y/TBADT)，匹配还原/氧化猝灭闭环热力学可行性与三重态敏化 ET",
    defaultFunction: "matchPhotoredoxCatalysts",
    exportedFunctions: ["matchPhotoredoxCatalysts", "matchTripletEnergySensitizers", "evaluateDirectHatCatalysts", "getPhotocatalystById"],
    loader: () => import("./cheminfo/photoredoxCatalystMatcher.js"),
  },
  {
    id: "organicPkaBaseMatcher",
    domain: "cheminfo",
    titleZh: "H2O / DMSO / MeCN 跨溶剂官能团 pKa 与最佳拔氢碱推荐",
    titleEn: "Bordwell/Kütt Cross-Solvent pKa & Base Deprotonation Matcher",
    summaryZh: "内置 42 类碳氢酸/杂原子官能团与 22 种常用无机/有机强碱在不同极性溶剂中的 pKa，计算平衡拔氢率并拦截 NaH+DMSO 等副反应禁忌",
    defaultFunction: "recommendBasesForSubstrate",
    exportedFunctions: ["recommendBasesForSubstrate", "evaluateDeprotonation", "compareSolventPkaShift"],
    loader: () => import("./cheminfo/organicPkaBaseMatcher.js"),
  },
  {
    id: "protectingGroupOrthogonality",
    domain: "cheminfo",
    titleZh: "28 种 Greene 有机保护基正交性矩阵与选择性脱保护顺序规划",
    titleEn: "Greene Protecting Group Orthogonality & Cleavage Planner",
    summaryZh: "覆盖 Boc/Fmoc/Cbz/TBS/TIPS/TBDPS/Bn/PMB/MOM/THP/Ac/Ts 等在 12 类试剂下的耐受矩阵，自动求解零误伤分步脱保护序列",
    defaultFunction: "planOrthogonalDeprotectionSequence",
    exportedFunctions: ["planOrthogonalDeprotectionSequence", "auditSelectiveDeprotection", "evaluatePairwiseOrthogonality", "formatSurvivalMatrixMarkdown"],
    loader: () => import("./cheminfo/protectingGroupOrthogonality.js"),
  },
  {
    id: "schlenkTraceImpurityQuench",
    domain: "cheminfo",
    titleZh: "无水无氧 Schlenk 痕量水/氧对低载量催化剂毒化损耗与置换次数",
    titleEn: "Schlenk Trace H2O/O2 Catalyst Poisoning & Purge Calculator",
    summaryZh: "定量计算溶剂 ppm 级水分与顶空残氧消耗的有机锂/钯/镍活性催化剂百分比，并给出达标所需的抽真空-充惰性气体循环次数",
    defaultFunction: "computeSchlenkTraceImpurityQuench",
    exportedFunctions: ["computeSchlenkTraceImpurityQuench", "computeSchlenkEvacuateBackfillCycles", "formatSchlenkTraceImpurityMarkdown"],
    loader: () => import("./cheminfo/schlenkTraceImpurityQuench.js"),
  },
  {
    id: "karplusVicinalDihedral",
    domain: "cheminfo",
    titleZh: "Karplus-Altona 邻位耦合常数 ³J_HH 与二面角/椅式构象反演",
    titleEn: "Karplus-Altona Vicinal 3J_HH <-> Dihedral & Conformations",
    summaryZh: "含取代基电负性修正的正向 ³J 计算、0°~180° 多分支二面角反解、环己烷 ax-ax/ax-eq/eq-eq 构象及烯烃 E/Z 判别",
    defaultFunction: "solveKarplusDihedral",
    exportedFunctions: ["computeKarplusCoupling", "solveKarplusDihedral", "classifyCyclohexaneCoupling", "classifyAlkeneCoupling"],
    loader: () => import("./cheminfo/karplusVicinalDihedral.js"),
  },

  // ==================== 6. CHEMOMETRICS (16) ====================
  {
    id: "grubbsDixonOutlierHorwitz",
    domain: "chemometrics",
    titleZh: "平行样 Grubbs / Dixon Q 离群检验、Huber 稳健均值与 Horwitz 精密度",
    titleEn: "Grubbs, Dixon Q, Huber Robust Stats & HorRat Audit",
    summaryZh: "精确 t 分布双侧 Grubbs 与小样本 Dixon Q 异常值剔除、ISO 13528 Huber/MAD 稳健估计及 HorRat 实验室间精密度合规评估",
    defaultFunction: "auditAnalyticalReplicates",
    exportedFunctions: ["auditAnalyticalReplicates", "grubbsOutlierTest", "dixonQTest", "evaluateHorwitzPrecision"],
    loader: () => import("./chemometrics/grubbsDixonOutlierHorwitz.js"),
  },
  {
    id: "anovaTukeyWelch",
    domain: "chemometrics",
    titleZh: "单因素方差分析 ANOVA / Welch 异方差检验与 Tukey-Kramer 事后比较",
    titleEn: "One-Way / Welch ANOVA, Tukey-Kramer & Games-Howell",
    summaryZh: "精确不完全 Beta 与学生化极差分布 Q(k,df) 计算组间显著性 p 值、效应量 η²/ω² 及成对均差置信区间",
    defaultFunction: "analyzeAnovaTukeyWelch",
    exportedFunctions: ["analyzeAnovaTukeyWelch", "computeOneWayAnova", "computeWelchAnova", "computeTukeyKramer", "computeGamesHowell"],
    loader: () => import("./chemometrics/anovaTukeyWelch.js"),
  },
  {
    id: "weightedCalibrationLackOfFit",
    domain: "chemometrics",
    titleZh: "分析标准曲线加权回归 (1 / 1/x / 1/x²)、失拟 F 检验与反算置信区间",
    titleEn: "Weighted Calibration (1/x²), Lack-of-Fit & Inverse CI",
    summaryZh: "按 %RE 总和优选异方差权重、FDA/ICH M10 回算偏差审核、Mandel 非线性检验、纯误差失拟 ANOVA 与 Fieller 未知样浓度 95% CI",
    defaultFunction: "evaluateCalibrationSuite",
    exportedFunctions: ["evaluateCalibrationSuite", "compareCalibrationWeightings", "runLackOfFitFTest", "predictInverseConcentration"],
    loader: () => import("./chemometrics/weightedCalibrationLackOfFit.js"),
  },
  {
    id: "pcaJacobiScoresLoadings",
    domain: "chemometrics",
    titleZh: "主成分分析 PCA (Jacobi 特征分解)、Hotelling T² / Q 残差与双标图 SVG",
    titleEn: "Exact Jacobi PCA Scores, Loadings, Hotelling T² & Biplot SVG",
    summaryZh: "中心化/自标度化协方差精确特征值分解、累积方差贡献率、95%/99% Hotelling T² 椭圆与 SPE Q 异常样本检测及双标图 SVG",
    defaultFunction: "computePcaJacobi",
    exportedFunctions: ["computePcaJacobi", "projectPcaSample", "renderPcaBiplotSvg"],
    loader: () => import("./chemometrics/pcaJacobiScoresLoadings.js"),
  },
  {
    id: "pls1NipalsLoocvVip",
    domain: "chemometrics",
    titleZh: "偏最小二乘回归 PLS-1 (NIPALS)、留一交叉验证 Q² 与 VIP 特征筛选",
    titleEn: "PLS-1 NIPALS Regression, LOOCV Q² & VIP Wavelength Selector",
    summaryZh: "光谱/描述符高维共线数据潜变量建模，严格折外中心化 LOOCV 优选主成分数 A_opt，输出 RMSECV、Q² 与 VIP ≥ 1 关键波长",
    defaultFunction: "fitPls1NipalsLoocv",
    exportedFunctions: ["fitPls1NipalsLoocv", "predictPls1", "selectVipFeatures", "computePls1VipScores"],
    loader: () => import("./chemometrics/pls1NipalsLoocvVip.js"),
  },
  {
    id: "rsmBoxBehnkenCcdContour",
    domain: "chemometrics",
    titleZh: "响应面法 RSM (Box-Behnken / CCD) 二次回归、驻点特征分析与等高线 SVG",
    titleEn: "Response Surface Methodology (BBD / CCD) & Contour SVG",
    summaryZh: "生成 BBD/CCD 实验矩阵，拟合含交互项与平方项的二阶多项式，通过 Hessian 特征值判定极大/极小/鞍点并绘制等高线 SVG",
    defaultFunction: "analyzeRsmExperiment",
    exportedFunctions: ["generateBoxBehnkenDesign", "generateCentralCompositeDesign", "analyzeRsmExperiment", "renderRsmContourSvg"],
    loader: () => import("./chemometrics/rsmBoxBehnkenCcdContour.js"),
  },
  {
    id: "nelderMeadBenchSimplex",
    domain: "chemometrics",
    titleZh: "实验台逐步单纯形寻优 (Nelder-Mead) 下一轮湿实验坐标推荐器",
    titleEn: "Step-by-Step Wet-Lab Nelder-Mead Simplex Advisor",
    summaryZh: "无需一次性给定解析目标函数：输入已测顶点产率即可推荐下一步反射/扩展/内外收缩实验条件，严格截断物理边界",
    defaultFunction: "adviseNextSimplexTrial",
    exportedFunctions: ["generateInitialBenchSimplex", "adviseNextSimplexTrial", "runSequentialSimplexOptimization"],
    loader: () => import("./chemometrics/nelderMeadBenchSimplex.js"),
  },
  {
    id: "demingBlandAltmanMethodComp",
    domain: "chemometrics",
    titleZh: "两种分析方法学比对：Deming 误差变量回归与 Bland-Altman 一致性界限",
    titleEn: "Deming Regression & Bland-Altman Method Agreement",
    summaryZh: "双轴均有测量误差时以 Jackknife 置信区间检验系统比例/恒定偏差，结合 Bland-Altman 均值偏移与 ±1.96 SD LoA 判定等效性",
    defaultFunction: "compareAnalyticalMethods",
    exportedFunctions: ["compareAnalyticalMethods", "fitDemingRegression", "computeBlandAltmanAgreement"],
    loader: () => import("./chemometrics/demingBlandAltmanMethodComp.js"),
  },
  {
    id: "isoGumUncertaintyPropagator",
    domain: "chemometrics",
    titleZh: "ISO/IEC GUM 测量不确定度传播、Welch-Satterthwaite 自由度与方差预算",
    titleEn: "ISO GUM & JCGM 101 Uncertainty Propagation Engine",
    summaryZh: "支持正态/矩形/三角分布B类分量与协方差矩阵，计算合成标准不确定度 uc、有效自由度、扩展不确定度 U95 及各误差源贡献占比%",
    defaultFunction: "propagateIsoGumUncertainty",
    exportedFunctions: ["propagateIsoGumUncertainty", "resolveComponentStandardUncertainty"],
    loader: () => import("./chemometrics/isoGumUncertaintyPropagator.js"),
  },
  {
    id: "savitzkyGolayGramFilter",
    domain: "chemometrics",
    titleZh: "Savitzky-Golay 离散 Gram 多项式平滑与 1~4 阶导数光谱卷积",
    titleEn: "Savitzky-Golay Gram Smoothing & 1st-4th Derivative Filter",
    summaryZh: "窗口 5..51、阶数 2..6 精确非对称边界模板（零振铃伪影）同步输出平滑谱图及一阶/二阶/四阶导数寻峰曲线",
    defaultFunction: "savitzkyGolayFilter",
    exportedFunctions: ["savitzkyGolayFilter", "savitzkyGolaySmoothAndDifferentiate", "buildSavitzkyGolayStencilTable"],
    loader: () => import("./chemometrics/savitzkyGolayGramFilter.js"),
  },
  {
    id: "correlationMulticollinearityVif",
    domain: "chemometrics",
    titleZh: "Pearson / Spearman / Kendall 相关矩阵、BH-FDR 校正与共线性 VIF 剪枝",
    titleEn: "Correlation Matrix, BH-FDR q-Values & Collinearity VIF Pruner",
    summaryZh: "计算参数与非参数相关系数及多重假设 FDR q 值，诊断描述符方差膨胀因子 VIF = (R⁻¹)jj 并贪心剔除冗余共线特征",
    defaultFunction: "analyzeCorrelationAndMulticollinearity",
    exportedFunctions: ["analyzeCorrelationAndMulticollinearity", "computeCorrelationMatrix", "computeDescriptorVif", "pruneCollinearDescriptors"],
    loader: () => import("./chemometrics/correlationMulticollinearityVif.js"),
  },
  {
    id: "weibullCensoredLifetime",
    domain: "chemometrics",
    titleZh: "含右删失存活样本的催化剂/器件 Weibull 寿命可靠性分析",
    titleEn: "Right-Censored Weibull Reliability (MLE & Median-Rank)",
    summaryZh: "极大似然与 Johnson 修正秩回归拟合形状参数 β（早期失效/随机/磨损失效判别）、特征寿命 η、B10/B50 寿命与 MTTF",
    defaultFunction: "fitWeibullCensoredLifetime",
    exportedFunctions: ["fitWeibullCensoredLifetime", "fitWeibullMle", "fitWeibullMedianRankRegression"],
    loader: () => import("./chemometrics/weibullCensoredLifetime.js"),
  },
  {
    id: "logitBoxCoxYieldTransform",
    domain: "chemometrics",
    titleZh: "有界产率 [0, 100%] Logit 边界挤压与 Box-Cox 方差稳定变换",
    titleEn: "Bounded-Yield Logit Squeeze & Box-Cox MLE Transform",
    summaryZh: "解决接近 0% 或 100% 产率回归异方差与预测越界问题，提供 Smithson-Verkuilen Logit、Box-Cox λ 剖面似然及无偏反变换",
    defaultFunction: "fitBoxCoxYieldTransform",
    exportedFunctions: ["fitBoxCoxYieldTransform", "fitSmithsonVerkuilenLogit", "compareYieldVarianceStabilizers", "inverseBoxCoxTransform"],
    loader: () => import("./chemometrics/logitBoxCoxYieldTransform.js"),
  },
  {
    id: "fedorovDOptimalDesign",
    domain: "chemometrics",
    titleZh: "受安全禁区约束的 Fedorov D-最优实验子集设计",
    titleEn: "Constrained Fedorov D-Optimal Experimental Design",
    summaryZh: "支持剔除高温高压危险组合与锁定历史已完成实验点，通过秩-2 行列式交换最大化 |XᵀX|^(1/p) 生成最高信息密度候选集",
    defaultFunction: "selectFedorovDOptimalDesign",
    exportedFunctions: ["selectFedorovDOptimalDesign", "generateCandidateGrid", "expandModelTerms"],
    loader: () => import("./chemometrics/fedorovDOptimalDesign.js"),
  },
  {
    id: "shewhartEwmaQcChart",
    domain: "chemometrics",
    titleZh: "仪器质控 Shewhart / EWMA / CUSUM 控制图与 Western Electric 规则",
    titleEn: "Shewhart, EWMA & CUSUM QC Chart with WE Rules & SVG",
    summaryZh: "无偏 c4 校正 ±3σ 控制限、指数加权移动平均微漂移预警、Western Electric 四大失控规则逐点审计与质控图 SVG",
    defaultFunction: "analyzeShewhartEwmaQcChart",
    exportedFunctions: ["analyzeShewhartEwmaQcChart", "evaluateWesternElectricRules", "renderQcChartSvg"],
    loader: () => import("./chemometrics/shewhartEwmaQcChart.js"),
  },
  {
    id: "seededBootstrapPermutation",
    domain: "chemometrics",
    titleZh: "确定性种子 BCa 自助法置信区间、精确置换检验与 Hedges' g 效应量",
    titleEn: "Seeded BCa Bootstrap, Exact Permutation & Hedges' g",
    summaryZh: "基于可复现 xoshiro128** 伪随机流计算偏倚加速修正 BCa 区间、小样本精确组合/蒙特卡洛置换 p 值与小样本无偏 Hedges' g",
    defaultFunction: "analyzeTwoSampleBootstrapPermutation",
    exportedFunctions: ["analyzeTwoSampleBootstrapPermutation", "seededBcaBootstrap", "twoSamplePermutationTest", "computeHedgesGEffectSize"],
    loader: () => import("./chemometrics/seededBootstrapPermutation.js"),
  },

  // ==================== 7. MATERIALS (16) ====================
  {
    id: "unitCellMetricTensorDensity",
    domain: "materials",
    titleZh: "三斜至立方七大晶系度规张量、晶面间距 d_hkl 与理论晶体密度",
    titleEn: "Triclinic-to-Cubic Metric Tensor, d_hkl & Crystal Density",
    summaryZh: "由 (a,b,c,α,β,γ) 计算实空间/倒易度规张量 G/G*、单胞体积 V(Å³)、任意 (hkl) 面间距、Z 值、理论密度 ρ_calc 与孔隙率",
    defaultFunction: "analyzeUnitCellCrystallography",
    exportedFunctions: ["analyzeUnitCellCrystallography", "computeUnitCellMetrics", "computeDhklSpacing", "computeTheoreticalDensityAndPorosity"],
    loader: () => import("./materials/unitCellMetricTensorDensity.js"),
  },
  {
    id: "perovskiteGoldschmidtBartel",
    domain: "materials",
    titleZh: "钙钛矿/双钙钛矿 Goldschmidt 容忍因子 t、八面体因子 μ 与 Bartel τ",
    titleEn: "Perovskite Goldschmidt t, Octahedral μ & Bartel τ Predictor",
    summaryZh: "内置 77 种 Shannon/有机阳离子配位半径，支持混合组分固溶体与双钙钛矿 A2BB'X6 相稳定性预测及组分窗口扫描",
    defaultFunction: "evaluatePerovskiteStability",
    exportedFunctions: ["evaluatePerovskiteStability", "scanBinaryASitePerovskiteAlloy", "computeBartelToleranceFactor", "listPerovskiteIons"],
    loader: () => import("./materials/perovskiteGoldschmidtBartel.js"),
  },
  {
    id: "nernstEinsteinHavenDiffusion",
    domain: "materials",
    titleZh: "固态离子导体 Nernst-Einstein 扩散系数与 Haven 比关联机制分析",
    titleEn: "Nernst-Einstein Diffusivity & Haven Ratio Transport",
    summaryZh: "衔接晶胞载流子体密度、阻抗电导率 σ 与示踪/NMR 扩散系数 D*，计算 Haven 比 H_R 判别空位/间隙协同跳跃机制",
    defaultFunction: "solveNernstEinsteinHavenTransport",
    exportedFunctions: ["solveNernstEinsteinHavenTransport", "analyzeHavenRatio", "computeNernstEinsteinDiffusivity", "fitArrheniusIonicConductivity"],
    loader: () => import("./materials/nernstEinsteinHavenDiffusion.js"),
  },
  {
    id: "polymerGpcMarkHouwink",
    domain: "materials",
    titleZh: "高分子 GPC 分子量分布 (Mn/Mw/Mz/Đ)、Carothers 凝胶点与普适标定",
    titleEn: "GPC Molar-Mass Distribution, Mark-Houwink & Carothers",
    summaryZh: "由色谱流出切片积分 Mn/Mw/Mz/分散度 Đ，支持 Mark-Houwink [η]=KMᵃ 普适标定换算与逐步聚合 Carothers 聚合度/凝胶点",
    defaultFunction: "evaluateGpcMolarMassDistribution",
    exportedFunctions: ["evaluateGpcMolarMassDistribution", "convertUniversalCalibrationMolarMass", "evaluateCarothersStepGrowth", "evaluateStepGrowthGelPoint"],
    loader: () => import("./materials/polymerGpcMarkHouwink.js"),
  },
  {
    id: "copolymerMayoLewisFoxTg",
    domain: "materials",
    titleZh: "共聚物 Mayo-Lewis 竞聚率 (r1, r2)、恒比共聚点与 Fox/Gordon-Taylor Tg",
    titleEn: "Mayo-Lewis Reactivity Ratios & Fox / Gordon-Taylor Tg",
    summaryZh: "非线性拟合竞聚率 r1/r2 判别交替/无规/嵌段倾向与恒比点 f_azeo，并按 Fox / Gordon-Taylor / Flory-Fox 预测玻璃化转变温度 Tg",
    defaultFunction: "predictCopolymerCompositionAndTg",
    exportedFunctions: ["fitMayoLewisReactivityRatios", "computeFoxTg", "computeGordonTaylorTg", "predictCopolymerCompositionAndTg"],
    loader: () => import("./materials/copolymerMayoLewisFoxTg.js"),
  },
  {
    id: "surfaceEnergyOwensWendt",
    domain: "materials",
    titleZh: "接触角 Owens-Wendt / Wu 固体表面自由能分解与 Wenzel/Cassie 润湿",
    titleEn: "Owens-Wendt / Wu Surface Free Energy & Wenzel/Cassie",
    summaryZh: "多探针液体接触角分离固体色散分量 γS^d 与极性分量 γS^p、粘附功 Wa、铺展系数 S 及粗糙微纳结构 Wenzel/Cassie 状态计算",
    defaultFunction: "fitOwensWendtSurfaceEnergy",
    exportedFunctions: ["fitOwensWendtSurfaceEnergy", "fitWuHarmonicSurfaceEnergy", "compareSurfaceEnergyModels", "computeCassieBaxterAirPocket"],
    loader: () => import("./materials/surfaceEnergyOwensWendt.js"),
  },
  {
    id: "colloidDlvoZetaPotential",
    domain: "materials",
    titleZh: "胶体 Henry 电泳迁移率-Zeta 电位、DLVO 势垒与临界聚沉浓度 CCC",
    titleEn: "Colloid Henry Zeta Potential, DLVO Barrier & CCC",
    summaryZh: "精确 Ohshima-Henry 函数双向换算 μe ↔ ζ，计算 Debye 屏蔽长度 κ⁻¹、范德华+双电层 DLVO 势能曲线、Fuchs 稳定比与 CCC",
    defaultFunction: "computeDlvoPotentialProfile",
    exportedFunctions: ["zetaPotentialFromMobility", "computeDlvoPotentialProfile", "computeIonicStrengthAndDebyeLength", "solveNumericalDlvoCcc"],
    loader: () => import("./materials/colloidDlvoZetaPotential.js"),
  },
  {
    id: "plasmonicMieDrudeExtinction",
    domain: "materials",
    titleZh: "Au/Ag/Cu 纳米颗粒 Drude-Lorentz 介电与 Mie 局域表面等离激元消光谱",
    titleEn: "Au/Ag/Cu Size-Damped Mie LSPR Extinction & RIU Sensitivity",
    summaryZh: "含 Kreibig 表面散射阻尼修正模拟 300..900 nm 消光/散射/吸收截面、LSPR 峰值波长 λmax、品质因子 Q 与折射率灵敏度 nm/RIU",
    defaultFunction: "simulatePlasmonicLsprSpectrum",
    exportedFunctions: ["simulatePlasmonicLsprSpectrum", "evaluateRefractiveIndexSensitivity", "renderPlasmonicExtinctionSvg"],
    loader: () => import("./materials/plasmonicMieDrudeExtinction.js"),
  },
  {
    id: "membranePermeabilityRobeson",
    domain: "materials",
    titleZh: "气体分离膜 Barrer/GPU 渗透通量、时间滞后法 D·S 与 Robeson 上限评估",
    titleEn: "Gas Membrane Barrer/GPU, Time-Lag & Robeson Upper Bound",
    summaryZh: "Barrer/GPU/SI 换算、Daynes-Barrer 时间滞后 θ=L²/(6D) 拆解扩散/溶解选择性，并计算距 2008/2019 Robeson 上限线的跨越距离",
    defaultFunction: "evaluateRobesonUpperBound",
    exportedFunctions: ["evaluateRobesonUpperBound", "separateTimeLagDiffusivitySolubility", "barrerToGpu", "computeMembranePermeabilityFromFlux"],
    loader: () => import("./materials/membranePermeabilityRobeson.js"),
  },
  {
    id: "adsorptionIsothermSuite",
    domain: "materials",
    titleZh: "液固/气固五种吸附等温线 (Langmuir / Freundlich / Sips / Temkin / D-R) 比选",
    titleEn: "5-Model Nonlinear Adsorption Isotherm Suite & AICc Ranker",
    summaryZh: "在原始 q_e 空间执行非线性最小二乘拟合，输出饱和容量 qmax、分离因子 RL、D-R 自由能 E（物理/化学吸附判别）与 AICc 权重排名",
    defaultFunction: "fitAdsorptionIsothermSuite",
    exportedFunctions: ["fitAdsorptionIsothermSuite", "fitLangmuirIsotherm", "fitFreundlichIsotherm", "fitSipsIsotherm"],
    loader: () => import("./materials/adsorptionIsothermSuite.js"),
  },
  {
    id: "adsorptionKineticsIntraparticle",
    domain: "materials",
    titleZh: "非线性准一/二级吸附动力学、t/qt 伪线性偏倚审计与颗粒内扩散分段",
    titleEn: "Nonlinear PFO/PSO/Elovich & Piecewise Weber-Morris Kinetics",
    summaryZh: "规避经典 t/qt 线性化伪高 R² 陷阱，非线性拟合 PFO/PSO/Elovich 并自动划分 1~3 段 Weber-Morris 膜扩散与孔道扩散阶段",
    defaultFunction: "analyzeBatchAdsorptionKinetics",
    exportedFunctions: ["analyzeBatchAdsorptionKinetics", "fitHoMcKayPsoKinetics", "fitWeberMorrisIntraparticle", "auditLinearizedPsoSpuriousBias"],
    loader: () => import("./materials/adsorptionKineticsIntraparticle.js"),
  },
  {
    id: "beerLambertMulticomponent",
    domain: "materials",
    titleZh: "多波长多组分 Beer-Lambert 非负最小二乘解混与共线干扰诊断",
    titleEn: "Multicomponent Beer-Lambert NNLS Unmixing & Residual Audit",
    summaryZh: "Lawson-Hanson 活性集 NNLS 同时定量重叠吸收谱多组分浓度，输出消光矩阵条件数 κ₂、VIF 与未建模干扰物残差预警",
    defaultFunction: "solveMulticomponentBeerLambert",
    exportedFunctions: ["solveMulticomponentBeerLambert", "fitMolarExtinctionCalibration", "calculateMolarExtinction"],
    loader: () => import("./materials/beerLambertMulticomponent.js"),
  },
  {
    id: "thermoelectricZtWiedemannFranz",
    domain: "materials",
    titleZh: "热电材料优值 ZT、Kim 经验 Lorenz 数晶格热导分离与器件效率",
    titleEn: "Thermoelectric ZT, Kim Lorenz κ_L & Conversion Efficiency",
    summaryZh: "计算功率因子 S²σ、按 Seebeck 自适应 Lorenz 数精确拆分电子热导 κe 与晶格热导 κL、无量纲 ZT 及温差发电最大效率 ηmax",
    defaultFunction: "evaluateThermoelectricState",
    exportedFunctions: ["evaluateThermoelectricState", "computeThermoelectricDeviceEfficiency", "computeKimLorenzNumber", "computeLaserFlashThermalConductivity"],
    loader: () => import("./materials/thermoelectricZtWiedemannFranz.js"),
  },
  {
    id: "stressStrainMechanicalCurve",
    domain: "materials",
    titleZh: "材料拉伸应力-应变曲线：杨氏模量、0.2% 屈服强度、韧性与 Hollomon 硬化",
    titleEn: "Tensile Stress-Strain Young's Modulus, Rp0.2 & Toughness",
    summaryZh: "自动校正夹具起始松弛区，提取弹性模量 E、0.2% 残余应变偏置屈服强度 σ0.2、抗拉强度 UTS、断裂体积韧性 MJ/m³ 与真实应力应变",
    defaultFunction: "analyzeStressStrainCurve",
    exportedFunctions: ["analyzeStressStrainCurve", "convertEngineeringToTrue", "computeTrapezoidalToughnessMJPerM3"],
    loader: () => import("./materials/stressStrainMechanicalCurve.js"),
  },
  {
    id: "photothermalRoperEfficiency",
    domain: "materials",
    titleZh: "光热转换效率 Roper 冷却时间常数法与太阳能界面水蒸发效率",
    titleEn: "Roper Photothermal Conversion η_PT & Solar Steam Efficiency",
    summaryZh: "暗态降温曲线 t = -τs·ln(θ) 拟合系统热时间常数求光热转换效率 η_PT%，以及扣除暗蒸发与水凝胶等效焓的界面光热蒸发效率",
    defaultFunction: "computePhotothermalRoperEfficiency",
    exportedFunctions: ["computePhotothermalRoperEfficiency", "fitRoperCoolingTimeConstant", "computeSolarEvaporationEfficiency", "renderPhotothermalRoperSvg"],
    loader: () => import("./materials/photothermalRoperEfficiency.js"),
  },
  {
    id: "birchMurnaghanEosDft",
    domain: "materials",
    titleZh: "DFT 三阶 Birch-Murnaghan 状态方程体积模量 B0 与截断能/K 点收敛门禁",
    titleEn: "3rd-Order Birch-Murnaghan EOS & DFT ENCUT/k-Mesh Gate",
    summaryZh: "拟合 E(V) 得平衡体积 V0、体积模量 B0 (GPa) 与 B0'，同时核查平面波 ENCUT ≥ 1.3·ENMAX (防 Pulay 应力) 及 k 网格 meV/atom 收敛",
    defaultFunction: "fitBirchMurnaghanEos",
    exportedFunctions: ["fitBirchMurnaghanEos", "auditDftConvergenceGate", "auditEncutConvergence", "auditKMeshConvergence"],
    loader: () => import("./materials/birchMurnaghanEosDft.js"),
  },

  // ==================== 8. BIO-MANUSCRIPT (16) ====================
  {
    id: "doseResponse4PlSynergy",
    domain: "bio-manuscript",
    titleZh: "四参数剂量效应曲线 (4PL IC50/EC50)、Cheng-Prusoff Ki 与双药协同指数 CI",
    titleEn: "4PL Dose-Response IC50, Cheng-Prusoff Ki & Chou-Talalay CI",
    summaryZh: "非线性拟合 4PL Hill 斜率与 IC50/IC90、换算竞争性抑制常数 Ki，并按 Chou-Talalay 中效方程计算联合用药协同/拮抗指数 CI",
    defaultFunction: "fitDoseResponse4Pl",
    exportedFunctions: ["fitDoseResponse4Pl", "computeChengPrusoffKi", "computeChouTalalayCi", "renderDoseResponse4PlSvg"],
    loader: () => import("./bio-manuscript/doseResponse4PlSynergy.js"),
  },
  {
    id: "itcWisemanBindingIsotherm",
    domain: "bio-manuscript",
    titleZh: "等温滴定量热 ITC Wiseman 单组位点非线性拟合与焓熵热力学拆解",
    titleEn: "ITC Wiseman Quadratic Binding Isotherm & ΔG/ΔH/-TΔS",
    summaryZh: "精确二次质量作用方程拟合结合常数 Ka/Kd、计量比 n、ΔH、ΔG 与 -TΔS，同时审计 Wiseman c 参数 (5 ≤ c ≤ 500) 窗口有效性",
    defaultFunction: "fitItcWisemanIsotherm",
    exportedFunctions: ["fitItcWisemanIsotherm", "simulateWisemanIsotherm", "auditWisemanCWindow", "renderWisemanIsothermSvg"],
    loader: () => import("./bio-manuscript/itcWisemanBindingIsotherm.js"),
  },
  {
    id: "peptideByFragmentIon",
    domain: "bio-manuscript",
    titleZh: "多肽理化性质 (pI / ε280 / GRAVY) 与串联质谱 MS/MS b/y 碎片离子阶梯",
    titleEn: "Peptide pI, ε280 & Tandem MS/MS b/y Fragment Ion Ladder",
    summaryZh: "支持 Cys 烷基化/磷酸化/乙酰化等 PTM 修饰，计算单同位素质量、等电点 pI、280nm 消光系数并匹配实测 MS/MS b/y 多电荷碎片峰",
    defaultFunction: "analyzePeptideByFragmentIons",
    exportedFunctions: ["analyzePeptideByFragmentIons", "generateByFragmentLadder", "computeIsoelectricPoint", "parsePeptideSequence"],
    loader: () => import("./bio-manuscript/peptideByFragmentIon.js"),
  },
  {
    id: "oligoNearestNeighborPcr",
    domain: "bio-manuscript",
    titleZh: "DNA 引物 SantaLucia 最近邻解链温度 Tm、二聚体发夹筛查与 PCR 配液表",
    titleEn: "SantaLucia Nearest-Neighbor Primer Tm, Hairpin & PCR Mix",
    summaryZh: "含 Owczarzy Mg²⁺/dNTP 螯合盐校正计算引物 ΔH°/ΔS°/Tm、3' GC 夹、自二聚体/发夹结构风险及 N 反应含余量 Master Mix 移液单",
    defaultFunction: "calculatePrimerTmAndAudit",
    exportedFunctions: ["calculatePrimerTmAndAudit", "auditPrimerPair", "calculatePcrMasterMix", "reverseComplementDna"],
    loader: () => import("./bio-manuscript/oligoNearestNeighborPcr.js"),
  },
  {
    id: "msNeutralLossAdductMatrix",
    domain: "bio-manuscript",
    titleZh: "高分辨质谱 ESI/EI 加合离子配对反推中性分子量与 54 种特征中性丢失网络",
    titleEn: "HRMS Adduct Deconvolution & 54-Rule Neutral Loss Network",
    summaryZh: "由 [M+H]+/[M+Na]+/[M+K]+/[M+NH4]+ 质量差自动锁定真实中性质量 M，并在 ppm 容差内构建脱水/脱羧/脱 Boc/脱糖苷级联裂解图",
    defaultFunction: "analyzeMsNeutralLossAdductNetwork",
    exportedFunctions: ["analyzeMsNeutralLossAdductNetwork", "inferNeutralMassFromAdductMz", "computeAdductMzFromNeutralMass"],
    loader: () => import("./bio-manuscript/msNeutralLossAdductMatrix.js"),
  },
  {
    id: "kendrickMassDefectPolymer",
    domain: "bio-manuscript",
    titleZh: "高分子与复杂有机质谱 Kendrick 质量亏损 (KMD) 同系物自动成簇与端基识别",
    titleEn: "Polymer & Petroleomics Kendrick Mass Defect (KMD) Series",
    summaryZh: "支持 CH2/C2H4O(PEG)/C3H6O/CF2/Si(CH3)2O 等重复单元重标度，将同端基聚合物聚为水平 KMD 直线并识别残余端基质量及分散度 Đ",
    defaultFunction: "analyzeKendrickPolymerSeries",
    exportedFunctions: ["analyzeKendrickPolymerSeries", "computeKendrickMassMetrics", "renderKendrickMassDefectSvg"],
    loader: () => import("./bio-manuscript/kendrickMassDefectPolymer.js"),
  },
  {
    id: "acsExperimentalProseFormatter",
    domain: "bio-manuscript",
    titleZh: "J. Org. Chem. / RSC 标准实验表征段落生成器与 HRMS 电子质量精确审计",
    titleEn: "ACS / RSC Experimental Characterization Prose Formatter",
    summaryZh: "零编造将结构化产率、熔点、Rf、旋光、1H/13C/19F NMR、IR 与含电子质量修正的 HRMS 排版为可直接投稿的纯文本与 LaTeX 段落",
    defaultFunction: "formatExperimentalParagraph",
    exportedFunctions: ["formatExperimentalParagraph", "auditHrmsMeasurement", "computeAdductIonMass"],
    loader: () => import("./bio-manuscript/acsExperimentalProseFormatter.js"),
  },
  {
    id: "publicationTableBooktabsExporter",
    domain: "bio-manuscript",
    titleZh: "学术论文三线表一键导出器 (LaTeX booktabs · Word HTML · Markdown)",
    titleEn: "Publication Three-Line Table Exporter (LaTeX / Word / GFM)",
    summaryZh: "自动加粗每列最优指标、对齐 ± 不确定度有效数字、转换化学式上下标与 a,b,c 表注，同步生成 LaTeX booktabs 与 Word 三线表",
    defaultFunction: "exportPublicationTable",
    exportedFunctions: ["exportPublicationTable", "exportLatexBooktabs", "exportWordHtmlTable", "exportGfmMarkdownTable"],
    loader: () => import("./bio-manuscript/publicationTableBooktabsExporter.js"),
  },
  {
    id: "manuscriptCrossRefAuditor",
    domain: "bio-manuscript",
    titleZh: "投稿前全文图/表/反应式/公式与化合物编号 (1a, 2b) 跳号乱序审计",
    titleEn: "Manuscript Figure/Table/Scheme/Compound Cross-Ref Auditor",
    summaryZh: "扫描 Markdown/LaTeX/纯文本手稿，精准捕获跳号、正文首次引用乱序、有题注未引用、有引用缺题注及孤立化合物编号",
    defaultFunction: "auditManuscriptCrossRefs",
    exportedFunctions: ["auditManuscriptCrossRefs", "extractCompoundMentions", "formatCrossRefAuditMarkdown"],
    loader: () => import("./bio-manuscript/manuscriptCrossRefAuditor.js"),
  },
  {
    id: "ghsChemicalIncompatibilityMatrix",
    domain: "bio-manuscript",
    titleZh: "实验室化学品/废液混合相容性矩阵、NaH+DMF 热失控拦截与安全淬灭规程",
    titleEn: "EPA/NOAA/Bretherick Chemical Incompatibility & Safe Quench",
    summaryZh: "覆盖 18 类反应性危险组与经典爆炸禁忌（NaH+DMSO/DMF、酸+NaN3/NaCN、食人鱼洗液+丙酮、过氧醚类），输出废液分桶与淬灭 SOP",
    defaultFunction: "auditReactionOrWasteMixture",
    exportedFunctions: ["auditReactionOrWasteMixture", "evaluateBinaryIncompatibility", "getSafeQuenchProcedure", "classifyReagentHazardGroup"],
    loader: () => import("./bio-manuscript/ghsChemicalIncompatibilityMatrix.js"),
  },
  {
    id: "centrifugeRotorRcfKFactor",
    domain: "bio-manuscript",
    titleZh: "离心机 RPM ↔ RCF 换算、转子 k-Factor 沉降时间与纳米颗粒差速离心级联",
    titleEn: "Centrifuge RPM/RCF, Rotor k-Factor & Stokes Sedimentation",
    summaryZh: "精确换算相对离心力 ×g、转子清除因子 k、Stokes 纳米颗粒完全沉降时间及不同半径转子间的等效离心方案迁移",
    defaultFunction: "computeRotorKinematics",
    exportedFunctions: ["computeRotorKinematics", "rpmToRcf", "rcfToRpm", "computeStokesNanoparticleSedimentation", "transferCentrifugeProtocol"],
    loader: () => import("./bio-manuscript/centrifugeRotorRcfKFactor.js"),
  },
  {
    id: "electrosynthesisFaradayScale",
    domain: "bio-manuscript",
    titleZh: "有机电合成法拉第电量 (F/mol) 恒流时长、支持电解质与流通池放大规划",
    titleEn: "Organic Electrosynthesis Faraday Charge & Scale-Up Planner",
    summaryZh: "按底物毫摩尔量、电子数与设定电子当量 (如 2.2 F/mol) 计算理论库仑数、恒流电解时长、电极电流密度与支持电解质称量克数",
    defaultFunction: "planElectrosynthesisFaraday",
    exportedFunctions: ["planElectrosynthesisFaraday", "scaleElectrosynthesisPlan", "computeElectrosynthesisYieldAndFaradaicEfficiency"],
    loader: () => import("./bio-manuscript/electrosynthesisFaradayScale.js"),
  },
  {
    id: "photoreactorBeerLambertFlux",
    domain: "bio-manuscript",
    titleZh: "光化学反应器透光深度 (99% 消光层) 暗区诊断与微通道连续流放大",
    titleEn: "Photoreactor Beer-Lambert Optical Penetration & Flow Scale-Up",
    summaryZh: "诊断釜式放大时高浓度催化剂导致的毫米级皮层吸光与釜心暗区，匹配微通道内径使整管透光均匀并计算目标产能体积流量",
    defaultFunction: "planPhotoreactorScaleUp",
    exportedFunctions: ["planPhotoreactorScaleUp", "computeBeerLambertPenetration", "compareBatchVsMicroflowPhotoreactor"],
    loader: () => import("./bio-manuscript/photoreactorBeerLambertFlux.js"),
  },
  {
    id: "earlyStageCatalystTeaCarbon",
    domain: "bio-manuscript",
    titleZh: "早期催化工艺技术经济分析 (TEA $/kg)、贵金属最低可行 TON 与碳足迹估算",
    titleEn: "Early-Stage Catalyst TEA ($/kg, Min TON) & CO2e Footprint",
    summaryZh: "核算化学计量与实测原料成本、贵金属价格/回收率决定的最低商业可行 TON、Sheldon 完整 E-Factor 及溶剂能耗 kg CO2e/kg 产物",
    defaultFunction: "evaluateEarlyStageCatalystTeaCarbon",
    exportedFunctions: ["evaluateEarlyStageCatalystTeaCarbon", "computeMinimumViableTon", "computeCatalystCostContribution"],
    loader: () => import("./bio-manuscript/earlyStageCatalystTeaCarbon.js"),
  },
  {
    id: "bibliographyPreprintUpgrader",
    domain: "bio-manuscript",
    titleZh: "参考文献库 arXiv/ChemRxiv/bioRxiv 预印本自动升级正式版与无损去重",
    titleEn: "Bibliography Preprint-to-Journal Upgrader & Lossless Dedup",
    summaryZh: "识别题录中的预印本并与已发表正式期刊条目匹配合并，100% 保留原有本地 PDF 附件路径、标签、笔记与引用键别名",
    defaultFunction: "deduplicateAndUpgradeLibrary",
    exportedFunctions: ["deduplicateAndUpgradeLibrary", "detectPreprintInfo", "parseBibliography"],
    loader: () => import("./bio-manuscript/bibliographyPreprintUpgrader.js"),
  },
  {
    id: "colorimetricMicroplateAssay",
    domain: "bio-manuscript",
    titleZh: "96 孔酶标仪比色定量 (Bradford / BCA / DNS / DPPH IC50) 批处理",
    titleEn: "96-Well Microplate Assay (Bradford, BCA, DNS & DPPH IC50)",
    summaryZh: "自动扣除空白孔、拟合线性/二次/4PL 标准曲线、标记 CV% > 15% 异常复孔与 OD 超限需稀释样品，一键回算全部未知样浓度",
    defaultFunction: "quantifyMicroplateAssay",
    exportedFunctions: ["quantifyMicroplateAssay", "computeRadicalInhibition", "estimateRadicalScavengingIc50"],
    loader: () => import("./bio-manuscript/colorimetricMicroplateAssay.js"),
  },
] as const;

export const FEATURED_SCIENTIFIC_PRESETS: readonly FeaturedScientificPreset[] = [
  {
    presetId: "lit-cas",
    labelZh: "文献合规 · 核验阿司匹林 CAS 号 50-78-2",
    domain: "literature-intel",
    engineId: "casRegistryValidator",
    functionName: "validateCasNumber",
    args: ["50-78-2"],
  },
  {
    presetId: "lit-prisma-svg",
    labelZh: "文献综述 · 生成 PRISMA 2020 筛选统计与流程图 SVG",
    domain: "literature-intel",
    engineId: "prisma2020FlowSvg",
    functionName: "buildPrisma2020FlowCounts",
    args: [
      {
        databaseBreakdown: {
          OpenAlex: 520,
          Crossref: 430,
          PubMed: 300,
        },
        registerHits: 30,
        otherSourceHits: 20,
        duplicatesRemoved: 380,
        screeningExcluded: 760,
        reportsNotRetrieved: 12,
        retractedExcluded: 3,
        fullTextExclusionReasons: {
          "Missing catalytic control run": 65,
          "Incomplete NMR/HRMS SI": 42,
        },
        studiesIncluded: 38,
        metaAnalysisIncluded: 24,
      },
    ],
  },
  {
    presetId: "kin-marcus",
    labelZh: "光氧化还原 · Marcus 电子转移速率与反转区判据",
    domain: "kinetics",
    engineId: "marcusPhotoredoxEt",
    functionName: "evaluateMarcusElectronTransfer",
    args: [
      {
        deltaGEv: -0.65,
        lambdaEv: 0.85,
        electronicCouplingEv: 0.015,
        temperatureK: 298.15,
      },
    ],
  },
  {
    presetId: "spec-xrd",
    labelZh: "物理表征 · XRD Cu Kα (2θ=25.3°) Scherrer 晶粒尺寸",
    domain: "spectroscopy",
    engineId: "xrdScherrerWilliamsonHall",
    functionName: "computeScherrerCrystalliteSize",
    args: [
      {
        twoThetaDeg: 25.3,
        fwhmDeg: 0.48,
        fwhmInstrumentalDeg: 0.08,
        anode: "Cu_Ka",
      },
    ],
  },
  {
    presetId: "elec-ref",
    labelZh: "电化学 · Ag/AgCl (饱和 KCl, pH 13) 换算为 vs RHE",
    domain: "electro-energy",
    engineId: "referenceElectrodeConverter",
    functionName: "convertReferencePotential",
    args: [
      {
        potentialV: 0.62,
        from: "Ag/AgCl_sat",
        to: "RHE",
        pH: 13,
        temperatureK: 298.15,
      },
    ],
  },
  {
    presetId: "chem-redox",
    labelZh: "合成化学 · 酸性介质高锰酸钾氧化亚铁离子精确配平",
    domain: "cheminfo",
    engineId: "algebraicRedoxBalancer",
    functionName: "balanceChemicalEquation",
    args: [
      {
        equation: "MnO4- + Fe2+ -> Mn2+ + Fe3+",
        medium: "acidic",
      },
    ],
  },
  {
    presetId: "stat-savgol",
    labelZh: "化学计量学 · Savitzky-Golay 7 点三次多项式光谱平滑",
    domain: "chemometrics",
    engineId: "savitzkyGolayGramFilter",
    functionName: "savitzkyGolayFilter",
    args: [
      [0.12, 0.25, 0.58, 0.96, 1.02, 0.64, 0.28, 0.14, 0.09],
      { windowSize: 7, polyOrder: 3, derivativeOrder: 0, dx: 1 },
    ],
  },
  {
    presetId: "mat-perovskite",
    labelZh: "晶体材料 · CsPbI3 钙钛矿 Goldschmidt t 与 Bartel τ 稳定性",
    domain: "materials",
    engineId: "perovskiteGoldschmidtBartel",
    functionName: "evaluatePerovskiteStability",
    args: [
      {
        siteA: "Cs+",
        siteB: "Pb2+",
        siteX: "I-",
        label: "CsPbI3",
      },
    ],
  },
  {
    presetId: "bio-ghs",
    labelZh: "实验安全 · NaH + DMF 混合热失控爆炸风险与安全淬灭审计",
    domain: "bio-manuscript",
    engineId: "ghsChemicalIncompatibilityMatrix",
    functionName: "evaluateBinaryIncompatibility",
    args: ["NaH", "DMF"],
  },
] as const;

const ENGINE_BY_NORMALIZED_ID = new Map<string, ScientificEngineEntry>();
for (const entry of SCIENTIFIC_ENGINE_CATALOG) {
  ENGINE_BY_NORMALIZED_ID.set(entry.id.toLowerCase(), entry);
  ENGINE_BY_NORMALIZED_ID.set(`${entry.domain}/${entry.id}`.toLowerCase(), entry);
}

export function findScientificEngine(engineId: string): ScientificEngineEntry | undefined {
  const key = engineId.trim().toLowerCase();
  return ENGINE_BY_NORMALIZED_ID.get(key);
}

export function listScientificEngines(options?: {
  domain?: ScientificEngineDomainId | string;
  query?: string;
}): ScientificEngineEntry[] {
  const domainFilter = options?.domain?.trim().toLowerCase();
  const q = options?.query?.trim().toLowerCase();
  return SCIENTIFIC_ENGINE_CATALOG.filter((entry) => {
    if (domainFilter && domainFilter !== "all" && entry.domain.toLowerCase() !== domainFilter) {
      return false;
    }
    if (!q) return true;
    return (
      entry.id.toLowerCase().includes(q) ||
      entry.titleZh.toLowerCase().includes(q) ||
      entry.titleEn.toLowerCase().includes(q) ||
      entry.summaryZh.toLowerCase().includes(q) ||
      entry.exportedFunctions.some((fn) => fn.toLowerCase().includes(q))
    );
  });
}

export interface InvokeScientificEngineRequest {
  readonly engineId: string;
  readonly functionName?: string;
  /**
   * Arguments passed to the target function:
   * - If an Array is supplied (`[arg0, arg1, ...]`), invoked positionally `fn(...args)`.
   * - If a single non-array value/object is supplied, invoked as `fn(args)`.
   * - If `undefined`, invoked as `fn()`.
   */
  readonly args?: unknown;
}

export interface InvokeScientificEngineResponse {
  readonly engineId: string;
  readonly domain: ScientificEngineDomainId;
  readonly titleZh: string;
  readonly functionName: string;
  readonly result: unknown;
  readonly svgPreview?: string;
}

function extractFirstSvgFromResult(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().startsWith("<svg")) {
    return value.trim();
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const val of Object.values(value as Record<string, unknown>)) {
      if (typeof val === "string" && val.trim().startsWith("<svg")) {
        return val.trim();
      }
    }
  }
  return undefined;
}

export async function invokeScientificSuiteEngine(
  request: InvokeScientificEngineRequest,
): Promise<InvokeScientificEngineResponse> {
  const entry = findScientificEngine(request.engineId);
  if (!entry) {
    throw new Error(
      `未找到科学计算引擎 "${request.engineId}"。可先调用 action="list" 查询 8 大领域全部 128 个引擎 ID。`,
    );
  }
  const mod = await entry.loader();
  const targetFnName = request.functionName?.trim() || entry.defaultFunction;
  const candidate = mod[targetFnName];
  if (typeof candidate !== "function") {
    const available = Object.keys(mod).filter((k) => typeof mod[k] === "function");
    throw new Error(
      `引擎 "${entry.id}" 中不存在函数 "${targetFnName}"。可用导出函数：${available.join(", ")}`,
    );
  }
  const fn = candidate as (...fnArgs: unknown[]) => unknown;
  const rawResult = Array.isArray(request.args)
    ? await fn(...request.args)
    : request.args !== undefined
      ? await fn(request.args)
      : await fn();

  let svgPreview = extractFirstSvgFromResult(rawResult);
  if (!svgPreview && rawResult && typeof rawResult === "object") {
    const svgRenderKey = Object.keys(mod).find(
      (k) => /^render.*Svg$/i.test(k) && typeof mod[k] === "function",
    );
    if (svgRenderKey) {
      try {
        const rendered = (mod[svgRenderKey] as (arg: unknown) => unknown)(rawResult);
        if (typeof rendered === "string" && rendered.trim().startsWith("<svg")) {
          svgPreview = rendered.trim();
        }
      } catch {
        /* Companion SVG renderer may require extra options; ignore safely */
      }
    }
  }
  return {
    engineId: entry.id,
    domain: entry.domain,
    titleZh: entry.titleZh,
    functionName: targetFnName,
    result: rawResult,
    ...(svgPreview ? { svgPreview } : {}),
  };
}
