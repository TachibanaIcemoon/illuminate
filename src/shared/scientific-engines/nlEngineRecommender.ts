/**
 * Deterministic Bilingual (Chinese + English) Natural-Language Intent Router
 * & Scientific Engine Recommender across all 8 domains (128 engines).
 *
 * Tokenizes Chinese scientific phrases, English technical terms & morphological stems,
 * uppercase/mixed-case instrumentation & chemometric acronyms (XRD, BET, XPS, qNMR,
 * EPR, ITC, PCR, KMD, GITT, RRDE, EIS, VTNA, RPKA, LFER, TPSA, QED, PCA, PLS, RSM,
 * ANOVA, GUM, DLVO, LSPR, EOS, CAS, ORCID, PRISMA, GHS, TEA, etc.), and structured
 * chemical hazard / literal task patterns to produce ranked, explainable engine
 * and function recommendations.
 */

import {
  SCIENTIFIC_ENGINE_CATALOG,
  SCIENTIFIC_ENGINE_DOMAINS,
  type ScientificEngineDomainId,
  type ScientificEngineEntry,
} from "./scientificEngineCatalog.js";

export interface RecommendScientificEnginesOptions {
  /** Maximum number of ranked recommendations to return (default: 5). */
  limit?: number;
  /** Optional domain filter restricting candidates to one of the 8 domains. */
  domain?: ScientificEngineDomainId;
  /** Optional minimum relevance score threshold (default: 6). */
  minScore?: number;
}

export interface ScientificEngineRecommendation {
  engineId: string;
  domain: ScientificEngineDomainId;
  titleZh: string;
  titleEn: string;
  recommendedFunction: string;
  score: number;
  matchedKeywords: string[];
  rationaleZh: string;
}

export interface ScientificQueryTokens {
  normalizedQuery: string;
  latinTokens: string[];
  stemmedTokens: string[];
  casePreservedTokens: string[];
  chinesePhrases: string[];
  chineseNgrams: string[];
  detectedPatternLabels: string[];
}

interface SubFunctionTrigger {
  readonly fn: string;
  readonly keywords: readonly string[];
}

interface EngineIntentProfile {
  readonly acronyms: readonly string[];
  readonly termsEn: readonly string[];
  readonly termsZh: readonly string[];
  readonly subFunctions?: readonly SubFunctionTrigger[];
}

interface DetectedTaskPattern {
  readonly engineId: string;
  readonly recommendedFunction?: string;
  readonly boost: number;
  readonly label: string;
  readonly noteZh: string;
}

const DOMAIN_TITLE_ZH = new Map<ScientificEngineDomainId, string>(
  SCIENTIFIC_ENGINE_DOMAINS.map((d) => [d.id, d.titleZh]),
);

const ENGLISH_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "compute",
  "calculate",
  "determine",
  "do",
  "evaluate",
  "analyze",
  "analysis",
  "estimate",
  "find",
  "fit",
  "for",
  "from",
  "get",
  "give",
  "help",
  "how",
  "i",
  "in",
  "into",
  "is",
  "it",
  "me",
  "method",
  "model",
  "my",
  "need",
  "of",
  "on",
  "or",
  "please",
  "predict",
  "run",
  "scientific",
  "show",
  "solve",
  "suite",
  "test",
  "that",
  "the",
  "this",
  "to",
  "tool",
  "use",
  "using",
  "want",
  "what",
  "which",
  "with",
]);

const CHINESE_STOP_PHRASES = new Set([
  "帮我",
  "请问",
  "怎么",
  "如何",
  "什么",
  "一下",
  "一个",
  "是否",
  "可以",
  "进行",
  "使用",
  "利用",
  "通过",
  "根据",
  "计算",
  "分析",
  "评估",
  "拟合",
  "测定",
  "测试",
  "检测",
  "求解",
  "预测",
  "推荐",
  "工具",
  "引擎",
  "方法",
  "数据",
  "结果",
  "实验",
  "需要",
  "我想",
  "我要",
  "能不能",
  "会不会",
]);

const CHINESE_STOP_CHARS = new Set([
  "的",
  "了",
  "在",
  "中",
  "和",
  "与",
  "及",
  "或",
  "对",
  "把",
  "将",
  "用",
  "以",
  "为",
  "是",
  "有",
  "求",
  "算",
  "看",
  "能",
  "会",
  "吗",
  "呢",
  "吧",
  "啊",
  "请",
  "帮",
  "我",
  "你",
  "它",
  "从",
  "到",
  "个",
  "种",
]);

/**
 * Curated bilingual scientific intent profiles covering all 128 engines (8 × 16).
 */
const ENGINE_INTENT_PROFILES: Readonly<Record<string, EngineIntentProfile>> = {
  // ==================== 1. LITERATURE-INTEL (16) ====================
  bradfordLotkaZipf: {
    acronyms: ["Lotka", "Zipf"],
    termsEn: [
      "bradford zones",
      "bradford law",
      "bibliometric law",
      "core journals",
      "author productivity",
      "keyword rank",
      "rank frequency",
      "journal scattering",
    ],
    termsZh: [
      "文献计量",
      "三定律",
      "布拉德福",
      "洛特卡",
      "齐普夫",
      "核心期刊",
      "期刊核心区",
      "作者产出",
      "词频秩频",
      "秩频分析",
    ],
    subFunctions: [
      {
        fn: "fitLotkaAuthorProductivity",
        keywords: ["lotka", "洛特卡", "作者产出", "author productivity"],
      },
      {
        fn: "analyzeZipfKeywordRanks",
        keywords: ["zipf", "齐普夫", "秩频", "词频定律", "keyword rank"],
      },
    ],
  },
  coCitationCoupling: {
    acronyms: ["CNM"],
    termsEn: [
      "bibliographic coupling",
      "co-citation",
      "cocitation",
      "modularity clustering",
      "newman modularity",
      "salton cosine",
      "citation network",
      "community detection",
    ],
    termsZh: ["文献耦合", "共被引", "同被引", "模块度", "社区聚类", "引文聚类", "关联强度矩阵"],
    subFunctions: [
      {
        fn: "computeCoCitationMatrix",
        keywords: ["co-citation", "cocitation", "共被引", "同被引"],
      },
      {
        fn: "runGreedyModularityClustering",
        keywords: ["modularity clustering", "模块度聚类", "社区聚类"],
      },
    ],
  },
  kleinbergBurstDetector: {
    acronyms: ["Kleinberg", "Viterbi"],
    termsEn: [
      "citation burst",
      "burst detection",
      "burst detector",
      "research front",
      "emerging topic",
      "poisson automaton",
      "topic burst",
    ],
    termsZh: ["突现词", "突现检测", "研究前沿", "引文突现", "爆发词", "热点突现", "年代突现"],
  },
  metaAnalysisForestPlot: {
    acronyms: ["Cochran", "DerSimonian-Laird"],
    termsEn: [
      "meta-analysis",
      "meta analysis",
      "forest plot",
      "random-effects",
      "fixed-effects",
      "heterogeneity",
      "pooled effect",
      "inverse variance",
    ],
    termsZh: ["定量综述", "荟萃分析", "元分析", "森林图", "异质性", "随机效应合并", "固定效应合并"],
  },
  funnelEggerBias: {
    acronyms: ["Egger", "Begg", "Duval-Tweedie"],
    termsEn: [
      "publication bias",
      "funnel plot",
      "trim-and-fill",
      "trim and fill",
      "small-study effect",
      "funnel asymmetry",
    ],
    termsZh: ["发表偏倚", "漏斗图", "剪补法", "小样本偏倚"],
  },
  patentClaimIpcParser: {
    acronyms: ["IPC", "CPC", "Markush"],
    termsEn: [
      "patent claim",
      "independent claim",
      "dependent claim",
      "claim tree",
      "markush group",
      "r-group",
      "patent classification",
    ],
    termsZh: ["专利权利要求", "独立权利要求", "从属权利要求", "权利要求树", "马库什", "马库什通式", "专利分类"],
    subFunctions: [
      { fn: "extractMarkushDefinitions", keywords: ["markush", "马库什"] },
      { fn: "extractIpcCpcCodes", keywords: ["ipc code", "cpc code", "提取ipc"] },
    ],
  },
  experimentalReproScorer: {
    acronyms: [],
    termsEn: [
      "experimental reproducibility",
      "reproducibility score",
      "reproducibility audit",
      "protocol completeness",
      "methods reproducibility",
    ],
    termsZh: ["可重复性", "实验可重复性", "实验步骤审计", "复现性评分", "步骤完整性", "12维审计"],
  },
  casRegistryValidator: {
    acronyms: ["CAS"],
    termsEn: [
      "cas number",
      "cas registry",
      "cas checksum",
      "mod-10 checksum",
      "validate cas",
      "extract cas",
    ],
    termsZh: ["注册号", "化学文摘号", "校验位", "模10校验", "提取CAS", "核验CAS"],
    subFunctions: [
      {
        fn: "extractVerifiedCasNumbers",
        keywords: ["extract cas", "批量提取", "提取文本中的cas", "extractverifiedcasnumbers"],
      },
    ],
  },
  orcIdCreditMatrix: {
    acronyms: ["ORCID", "CRediT", "NISO"],
    termsEn: [
      "orcid check",
      "iso 7064",
      "mod 11-2",
      "author contribution",
      "credit taxonomy",
      "credit matrix",
      "authorship role",
    ],
    termsZh: ["作者贡献", "贡献矩阵", "贡献角色", "ORCID核验", "ORCID校验"],
    subFunctions: [
      {
        fn: "isValidOrcid",
        keywords: [
          "validate orcid",
          "valid orcid",
          "orcid check",
          "check digit",
          "orcid校验",
          "orcid核验",
          "核验orcid",
        ],
      },
      { fn: "extractOrcidsFromText", keywords: ["extract orcid", "提取orcid"] },
    ],
  },
  unitDimensionalNormalizer: {
    acronyms: ["SI"],
    termsEn: [
      "dimensional analysis",
      "unit conversion",
      "unit normalizer",
      "coherent si",
      "dimensional compatibility",
      "convert unit",
    ],
    termsZh: ["量纲检查", "量纲分析", "单位换算", "国际单位制", "跨量纲", "量纲一致性"],
    subFunctions: [
      {
        fn: "verifyDimensionalCompatibility",
        keywords: ["dimensional compatibility", "量纲检查", "量纲一致性"],
      },
    ],
  },
  acronymGlossaryExtractor: {
    acronyms: ["Schwartz-Hearst"],
    termsEn: [
      "acronym extractor",
      "abbreviation extractor",
      "acronym glossary",
      "long form",
      "short form",
      "acronym definition",
    ],
    termsZh: ["缩略语", "缩写提取", "术语表", "学术缩略语", "同缩写异义", "缩写对齐"],
  },
  fundingGrantAuditor: {
    acronyms: ["NSFC", "NIH", "NSF", "ERC", "DFG", "JSPS"],
    termsEn: [
      "funding grant",
      "grant number",
      "double-blind",
      "double blind",
      "identity leak",
      "redact grant",
      "anonymize manuscript",
    ],
    termsZh: ["基金编号", "基金号", "国家自然科学基金", "重点研发", "双盲审稿", "脱敏审计", "双盲脱敏"],
    subFunctions: [
      {
        fn: "redactFundingAndIdentityLeaks",
        keywords: ["double-blind", "double blind", "redact", "anonymize", "双盲", "脱敏"],
      },
    ],
  },
  journalAbbrevIso4: {
    acronyms: ["ISO4", "ISO-4", "LTWA", "CASSI"],
    termsEn: [
      "iso 4",
      "journal abbreviation",
      "abbreviate journal",
      "expand journal",
      "journal title",
    ],
    termsZh: ["期刊缩写", "刊名缩写", "标准缩写", "期刊名转换", "刊名等价", "期刊全称"],
    subFunctions: [
      {
        fn: "expandJournalTitle",
        keywords: ["expand journal", "缩写还原", "全称还原", "expandjournaltitle"],
      },
    ],
  },
  latexBibtexUnicode: {
    acronyms: ["BibTeX", "mhchem", "Unicode"],
    termsEn: [
      "latex to unicode",
      "unicode to bibtex",
      "bibtex diacritics",
      "latex accents",
      "chemical subscript",
    ],
    termsZh: ["变音符", "化学上下标", "希腊字母转码", "分子式转码", "双向转码"],
    subFunctions: [
      { fn: "mhchemToUnicode", keywords: ["mhchem", "\\ce{"] },
      { fn: "unicodeToBibtexLatex", keywords: ["unicode to bibtex", "转bibtex"] },
    ],
  },
  citationContextIntent: {
    acronyms: [],
    termsEn: [
      "citation context",
      "citation intent",
      "citing sentence",
      "citation classification",
      "method reuse citation",
    ],
    termsZh: ["引文语境", "引文意图", "施引句", "引用意图", "引用动机", "对比局限"],
  },
  prisma2020FlowSvg: {
    acronyms: ["PRISMA"],
    termsEn: [
      "prisma 2020",
      "systematic review flow",
      "screening flow diagram",
      "literature screening",
      "duplicates removed",
    ],
    termsZh: ["系统综述流程图", "文献筛选流程图", "初筛", "去重", "全文资格", "撤稿剔除"],
  },

  // ==================== 2. KINETICS (16) ====================
  michaelisMentenHill: {
    acronyms: ["Km", "Vmax", "kcat"],
    termsEn: [
      "michaelis-menten",
      "michaelis menten",
      "hill cooperativity",
      "hill equation",
      "enzyme kinetics",
      "competitive inhibition",
      "uncompetitive inhibition",
      "noncompetitive inhibition",
      "mixed inhibition",
    ],
    termsZh: ["酶动力学", "酶催化", "米氏方程", "米氏常数", "抑制模式", "竞争性抑制", "非竞争性抑制", "反竞争性抑制", "协同系数"],
    subFunctions: [
      {
        fn: "classifyInhibitionMode",
        keywords: ["inhibition mode", "competitive", "抑制模式", "竞争性抑制", "非竞争性"],
      },
      { fn: "fitHillEquation", keywords: ["hill equation", "hill cooperativity", "协同系数"] },
    ],
  },
  surfaceRateLawModelSelect: {
    acronyms: ["L-H", "MvK", "AICc", "BIC"],
    termsEn: [
      "langmuir-hinshelwood",
      "eley-rideal",
      "mars-van krevelen",
      "surface rate law",
      "heterogeneous mechanism",
      "akaike weight",
    ],
    termsZh: ["多相催化表面", "表面速率方程", "表面机理", "双位点", "机理判别"],
  },
  rk45ReactionNetworkOde: {
    acronyms: ["RK45", "ODE", "t_opt"],
    termsEn: [
      "dormand-prince",
      "reaction network",
      "series-parallel",
      "consecutive reaction",
      "optimal reaction time",
      "optimal quench time",
      "stoichiometric matrix",
    ],
    termsZh: ["串并联反应", "连串反应", "反应网络", "微分方程组", "最优反应时间", "最佳淬灭时间", "中间体最高产率"],
    subFunctions: [
      {
        fn: "findOptimalReactionTime",
        keywords: ["t_opt", "optimal reaction time", "optimal quench", "最优反应时间", "最高产率时间"],
      },
    ],
  },
  continuousFlowReactorSizing: {
    acronyms: ["CSTR", "PFR", "WHSV", "GHSV", "STY"],
    termsEn: [
      "continuous flow reactor",
      "plug flow",
      "stirred tank",
      "levenspiel",
      "damkohler",
      "space velocity",
      "space-time yield",
      "cascade reactor",
    ],
    termsZh: ["连续流反应器", "平推流", "全混釜", "串联釜", "空速", "重时空速", "气时空速", "时空产率", "达姆科勒数"],
  },
  transportWeiszPraterMears: {
    acronyms: ["Thiele", "Weisz-Prater", "Mears"],
    termsEn: [
      "thiele modulus",
      "weisz prater",
      "mears criterion",
      "effectiveness factor",
      "internal diffusion",
      "external mass transfer",
      "intraparticle diffusion limitation",
    ],
    termsZh: ["内外扩散", "内扩散", "外扩散", "传热限制", "西勒模数", "有效因子", "扩散限制判据"],
  },
  reactionOrderPowerLaw: {
    acronyms: [],
    termsEn: [
      "reaction order",
      "power-law kinetics",
      "power law rate",
      "integrated rate law",
      "initial rates",
      "differential rate",
      "half-life",
      "first-order kinetics",
      "second-order kinetics",
    ],
    termsZh: ["反应级数", "幂律回归", "积分速率方程", "初速率", "半衰期", "零级", "一级反应", "二级反应"],
  },
  catalystDeactivationTos: {
    acronyms: ["TOS", "Voorhies"],
    termsEn: [
      "catalyst deactivation",
      "time-on-stream",
      "time on stream",
      "voorhies coking",
      "conversion-corrected stability",
      "schuth stability",
      "sintering deactivation",
    ],
    termsZh: ["催化剂失活", "失活动力学", "积碳", "积碳方程", "转化率校正寿命", "失活级数", "累积TON"],
    subFunctions: [{ fn: "fitVoorhiesCokingLaw", keywords: ["voorhies", "coking", "积碳"] }],
  },
  vanTHoffEquilibrium: {
    acronyms: ["Keq", "X_eq"],
    termsEn: [
      "van't hoff",
      "vant hoff",
      "van t hoff",
      "kirchhoff",
      "equilibrium conversion",
      "chemical equilibrium",
      "crossover temperature",
    ],
    termsZh: ["化学平衡", "平衡转化率", "平衡常数", "范特霍夫", "转折温度", "热力学平衡"],
  },
  hammettLferBreakpoint: {
    acronyms: ["LFER", "Hammett", "Taft"],
    termsEn: [
      "linear free-energy",
      "linear free energy",
      "substituent constant",
      "sigma_p",
      "sigma_m",
      "reaction constant rho",
      "v-shape breakpoint",
    ],
    termsZh: ["线性自由能关系", "哈米特", "塔夫脱", "取代基常数", "机理转折", "机理转变折点"],
    subFunctions: [{ fn: "fitTaftCorrelation", keywords: ["taft", "塔夫脱"] }],
  },
  vtnaBurésKineticOverlay: {
    acronyms: ["VTNA", "RPKA"],
    termsEn: [
      "variable time normalization",
      "bures",
      "burés",
      "blackmond",
      "same-excess",
      "same excess",
      "time-scale overlay",
      "reaction progress kinetic",
    ],
    termsZh: ["变时间归一化", "同过量", "同过量诊断", "曲线重合度", "产物抑制与失活"],
    subFunctions: [
      {
        fn: "analyzeRpkaSameExcess",
        keywords: ["rpka", "same-excess", "same excess", "blackmond", "同过量"],
      },
    ],
  },
  marcusPhotoredoxEt: {
    acronyms: ["Marcus", "Rehm-Weller", "PET"],
    termsEn: [
      "marcus electron transfer",
      "reorganization energy",
      "inverted region",
      "marcus parabola",
      "marcus-levich-jortner",
      "driving force",
    ],
    termsZh: ["马库斯", "电子转移速率", "重组能", "反转区", "抛物线", "光诱导电子转移"],
  },
  solidStateAvramiAutocat: {
    acronyms: ["Avrami", "JMAK"],
    termsEn: [
      "avrami-erofeev",
      "prout-tompkins",
      "shrinking-core",
      "shrinking core",
      "solid-state nucleation",
      "autocatalytic kinetics",
    ],
    termsZh: ["固相成核", "阿夫拉米", "自催化", "缩核模型", "固相相变", "界面控制缩核"],
  },
  flowRtdDispersionPeclet: {
    acronyms: ["RTD", "Peclet"],
    termsEn: [
      "residence time distribution",
      "axial dispersion",
      "peclet number",
      "tanks-in-series",
      "dead zone",
      "channeling",
      "tracer pulse",
    ],
    termsZh: ["停留时间分布", "轴向扩散", "佩克莱", "脉冲示踪", "阶跃示踪", "死区诊断", "沟流"],
  },
  calorimetryRunawaySafety: {
    acronyms: ["MTSR", "TMRad", "TD24", "Stoessel", "ARC"],
    termsEn: [
      "thermal runaway",
      "adiabatic temperature rise",
      "reaction calorimetry",
      "stoessel criticality",
      "runaway safety",
    ],
    termsZh: ["反应量热", "热失控", "绝热温升", "热安全", "危险度五级", "最大反应速率到达时间"],
  },
  gasLiquidMassTransferHatta: {
    acronyms: ["Hatta", "kLa"],
    termsEn: [
      "hatta number",
      "enhancement factor",
      "gas-liquid mass transfer",
      "henry solubility",
      "gas starvation",
      "volumetric mass transfer",
    ],
    termsZh: ["气液传质", "哈塔数", "增强因子", "气源饥饿", "亨利溶解度", "盐效应"],
  },
  microkineticDegreeRateControl: {
    acronyms: ["DRC", "X_RC", "X_TRC", "Campbell"],
    termsEn: [
      "degree of rate control",
      "microkinetic",
      "steady-state coverage",
      "surface coverage",
      "apparent activation energy",
      "catalytic cycle",
    ],
    termsZh: ["微观动力学", "速率控制度", "稳态覆盖度", "表面覆盖度", "基元步", "决速步控制度"],
  },

  // ==================== 3. SPECTROSCOPY (16) ====================
  xrdScherrerWilliamsonHall: {
    acronyms: ["XRD", "PXRD", "FWHM", "W-H", "Scherrer"],
    termsEn: [
      "williamson-hall",
      "crystallite size",
      "bragg spacing",
      "microstrain",
      "powder diffraction",
      "lattice refinement",
      "instrumental broadening",
    ],
    termsZh: ["X射线衍射", "粉末衍射", "晶粒尺寸", "谢乐公式", "微应变", "晶格微应变", "半峰宽", "仪器展宽", "晶胞精修"],
    subFunctions: [
      {
        fn: "fitWilliamsonHall",
        keywords: ["williamson-hall", "w-h", "微应变", "microstrain"],
      },
    ],
  },
  uvVisKubelkaMunkTauc: {
    acronyms: ["UV-Vis", "DRS", "Tauc", "Kubelka-Munk"],
    termsEn: [
      "diffuse reflectance",
      "optical band gap",
      "bandgap",
      "band gap",
      "tauc plot",
      "direct transition",
      "indirect transition",
    ],
    termsZh: ["漫反射", "紫外可见", "带隙", "光学带隙", "禁带宽度", "直接跃迁", "间接跃迁"],
  },
  betRouquerolPorosity: {
    acronyms: ["BET", "S_BET", "BJH", "Rouquerol"],
    termsEn: [
      "iso 9277",
      "specific surface area",
      "surface area",
      "t-plot",
      "pore size distribution",
      "micropore volume",
      "mesopore",
      "physisorption",
      "n2 adsorption",
    ],
    termsZh: ["比表面积", "比表面", "孔径分布", "微孔体积", "介孔分布", "物理吸附", "氮气吸附"],
    subFunctions: [
      { fn: "computeKelvinHalseyBjh", keywords: ["bjh", "kelvin-halsey", "介孔分布"] },
      { fn: "computeHarkinsJuraTPlot", keywords: ["t-plot", "harkins-jura", "微孔体积"] },
    ],
  },
  tgaDtgKissingerPyrolysis: {
    acronyms: ["TGA", "DTG", "Kissinger", "Coats-Redfern"],
    termsEn: [
      "thermogravimetric",
      "pyrolysis activation energy",
      "weight loss stage",
      "char yield",
      "tonset",
    ],
    termsZh: ["热重", "微分热重", "台阶失重", "热解活化能", "残炭率", "多升温速率"],
    subFunctions: [
      { fn: "analyzeTgaDtgCurve", keywords: ["dtg curve", "台阶失重", "残炭率", "tonset"] },
      { fn: "screenCoatsRedfernMechanisms", keywords: ["coats-redfern"] },
    ],
  },
  xpsChargeSpinOrbitAudit: {
    acronyms: ["XPS", "ESCA"],
    termsEn: [
      "spin-orbit doublet",
      "spin orbit",
      "charge referencing",
      "adventitious carbon",
      "c 1s",
      "binding energy",
      "branching ratio",
      "doublet splitting",
    ],
    termsZh: ["光电子能谱", "荷电校准", "荷电校正", "自旋轨道", "自旋轨道双峰", "结合能位移", "分支面积比"],
    subFunctions: [
      {
        fn: "calibrateXpsChargeReference",
        keywords: ["charge referencing", "荷电校准", "荷电校正", "284.8"],
      },
    ],
  },
  nmrFulmerResidualImpurity: {
    acronyms: ["Fulmer", "CDCl3", "DMSO-d6", "CD3CN", "CD3OD", "D2O"],
    termsEn: [
      "nmr impurity",
      "residual solvent",
      "trace solvent",
      "silicone grease",
      "fulmer 2010",
    ],
    termsZh: ["核磁杂质", "残留溶剂", "微量残留溶剂", "实验室杂质", "硅脂", "氘代氯仿", "氘代试剂"],
  },
  ftirVibrationalHookeAssigner: {
    acronyms: ["FTIR", "FT-IR", "DRIFTS", "ATR-IR", "Hooke"],
    termsEn: [
      "vibrational band",
      "isotopic shift",
      "isotopic redshift",
      "reduced mass",
      "infrared band",
      "18o shift",
      "13c shift",
    ],
    termsZh: ["红外官能团", "傅里叶红外", "同位素标记", "同位素位移", "红移预测", "特征峰归属", "折合质量"],
    subFunctions: [
      {
        fn: "assignVibrationalPeaks",
        keywords: ["band assign", "红外官能团归属", "特征峰归属", "红外峰归属"],
      },
    ],
  },
  hplcResolutionVanDeemter: {
    acronyms: ["HPLC", "UHPLC", "HETP", "USP"],
    termsEn: [
      "van deemter",
      "chromatographic suitability",
      "theoretical plates",
      "tailing factor",
      "chromatographic resolution",
      "optimum flow rate",
    ],
    termsZh: ["色谱系统适用性", "高效液相", "理论塔板数", "分离度", "拖尾因子", "最佳流速", "最佳线速度"],
    subFunctions: [
      { fn: "fitVanDeemter", keywords: ["van deemter", "最佳流速", "最佳线速度", "最小板高"] },
    ],
  },
  qnmrInternalStandardAssay: {
    acronyms: ["qNMR", "TMB"],
    termsEn: [
      "quantitative nmr",
      "internal standard purity",
      "maleic acid",
      "dimethyl sulfone",
      "recycle delay",
      "t1 relaxation",
    ],
    termsZh: ["定量核磁", "内标纯度", "核磁产率", "弛豫审计", "马来酸", "二甲基砜"],
  },
  icpDigestionMetalLoading: {
    acronyms: ["ICP", "ICP-OES", "ICP-MS", "AAS"],
    termsEn: [
      "metal loading",
      "acid digestion",
      "filtrate leaching",
      "catalyst digestion",
      "leaching balance",
    ],
    termsZh: ["催化剂消解", "金属负载量", "消解定容", "滤液浸出", "金属浸出率", "物料衡算"],
  },
  chemisorptionTpdAcidity: {
    acronyms: ["TPD", "NH3-TPD", "CO2-TPD", "Redhead"],
    termsEn: [
      "pulse chemisorption",
      "metal dispersion",
      "acid site density",
      "tpd deconvolution",
      "desorption energy",
    ],
    termsZh: ["脉冲化学吸附", "金属分散度", "程序升温脱附", "酸碱位", "酸位密度", "高斯分峰"],
    subFunctions: [
      {
        fn: "quantifyTpdSiteDensity",
        keywords: ["tpd", "nh3-tpd", "co2-tpd", "程序升温脱附", "酸位密度", "酸碱位"],
      },
    ],
  },
  plSternVolmerTcspcDecay: {
    acronyms: ["TCSPC", "TRPL", "Stern-Volmer", "Ksv"],
    termsEn: [
      "stern volmer",
      "fluorescence quenching",
      "photoluminescence quenching",
      "bi-exponential decay",
      "fluorescence lifetime",
      "dynamic quenching",
      "static quenching",
    ],
    termsZh: ["荧光猝灭", "猝灭机理", "荧光寿命", "双指数寿命", "动态碰撞", "静态配位"],
    subFunctions: [
      {
        fn: "computeBiExponentialLifetimeMetrics",
        keywords: ["tcspc", "trpl", "bi-exponential", "双指数寿命", "荧光寿命"],
      },
    ],
  },
  eprSpinTrapGValue: {
    acronyms: ["EPR", "CW-EPR", "DMPO", "TEMP", "TEMPO"],
    termsEn: [
      "g-factor",
      "g-value",
      "spin trap",
      "hyperfine coupling",
      "oxygen vacancy",
      "hydroxyl radical",
      "superoxide",
      "singlet oxygen",
    ],
    termsZh: ["电子顺磁共振", "顺磁共振", "g因子", "自旋捕获", "超精细", "氧空位", "自由基裂分"],
    subFunctions: [
      {
        fn: "matchSpinTrapHyperfine",
        keywords: ["dmpo", "temp", "spin trap", "hyperfine", "自旋捕获", "超精细"],
      },
    ],
  },
  ramanCarbonDefectIdIg: {
    acronyms: ["Raman", "ID/IG", "Tuinstra-Koenig", "Cancado"],
    termsEn: [
      "carbon defect",
      "cançado",
      "lucchese",
      "graphene layers",
      "d-band",
      "g-band",
      "defect density",
    ],
    termsZh: ["碳材料拉曼", "拉曼缺陷", "缺陷密度", "石墨微晶", "石墨烯层数", "点缺陷间距"],
  },
  chiralKaganKineticResolution: {
    acronyms: ["Kagan"],
    termsEn: [
      "kinetic resolution",
      "chiral resolution",
      "s-factor",
      "enantiomeric excess",
      "enantiomeric ratio",
      "selectivity factor",
    ],
    termsZh: ["手性动力学拆分", "动力学拆分", "选择性因子", "对映体过量", "对映体比"],
  },
  chnsCombustionSolvateFinder: {
    acronyms: ["CHNS", "CHN"],
    termsEn: [
      "elemental analysis",
      "combustion analysis",
      "residual solvate",
      "hydrate stoichiometry",
      "0.4% tolerance",
    ],
    termsZh: ["元素分析", "残留结晶溶剂", "结晶水", "水合物配比", "合规审计"],
  },

  // ==================== 4. ELECTRO-ENERGY (16) ====================
  referenceElectrodeConverter: {
    acronyms: ["RHE", "SHE", "NHE", "SCE", "Ag/AgCl", "Hg/HgO", "Fc/Fc+"],
    termsEn: [
      "reference electrode",
      "potential converter",
      "potential conversion",
      "reversible hydrogen electrode",
      "ferrocene reference",
    ],
    termsZh: ["参比电极", "参比电极换算", "可逆氢电极", "银氯化银", "饱和甘汞", "电位换算"],
  },
  kouteckyLevichRrde: {
    acronyms: ["RDE", "RRDE", "K-L", "Koutecky-Levich"],
    termsEn: [
      "rotating disk",
      "rotating ring-disk",
      "electron transfer number",
      "peroxide yield",
      "collection efficiency",
      "kinetic current",
    ],
    termsZh: ["旋转圆盘", "旋转环盘", "电子转移数", "双氧水产率", "环盘电流", "动力学电流"],
    subFunctions: [
      {
        fn: "analyzeRrdePolarization",
        keywords: ["rrde", "ring-disk", "旋转环盘", "peroxide yield", "h2o2产率", "双氧水产率"],
      },
    ],
  },
  cvRandlesSevcikLaviron: {
    acronyms: ["Randles-Sevcik", "Laviron", "Dunn"],
    termsEn: [
      "cyclic voltammetry",
      "pseudocapacitance",
      "capacitive contribution",
      "b-value",
      "surface electron transfer",
      "scan rate dependence",
    ],
    termsZh: ["循环伏安", "赝电容分离", "电容贡献", "扩散电流贡献", "多扫速"],
    subFunctions: [
      { fn: "fitDunnPowerLawBValue", keywords: ["dunn", "b-value", "赝电容", "电容贡献"] },
      { fn: "fitLavironSurfaceKinetics", keywords: ["laviron"] },
    ],
  },
  mottSchottkyBandDiagram: {
    acronyms: ["Mott-Schottky", "Efb"],
    termsEn: [
      "mott schottky",
      "flat-band potential",
      "flat band",
      "carrier density",
      "donor density",
      "band alignment",
      "conduction band",
      "valence band",
    ],
    termsZh: ["莫特肖特基", "莫特-肖特基", "平带电位", "载流子浓度", "施主密度", "能带对齐", "导带价带"],
  },
  batteryGcdDifferentialDqDv: {
    acronyms: ["GCD", "dQ/dV"],
    termsEn: [
      "galvanostatic charge-discharge",
      "coulombic efficiency",
      "differential capacity",
      "voltage hysteresis",
      "specific capacity",
    ],
    termsZh: ["恒流充放电", "电池充放电", "库仑效率", "微分容量", "相变峰", "电压迟滞", "比容量"],
    subFunctions: [
      { fn: "extractSmoothedDqDv", keywords: ["dq/dv", "differential capacity", "微分容量"] },
    ],
  },
  gittChemicalDiffusivity: {
    acronyms: ["GITT", "D_GITT", "Weppner-Huggins"],
    termsEn: [
      "galvanostatic intermittent titration",
      "chemical diffusivity",
      "ion diffusivity",
      "pulse relaxation",
    ],
    termsZh: ["恒电流间歇滴定", "固相离子扩散", "化学扩散系数", "荷电态扩散"],
  },
  eisCpeWarburgBrug: {
    acronyms: ["EIS", "CPE", "CNLS", "Warburg", "Brug", "Nyquist"],
    termsEn: [
      "electrochemical impedance",
      "constant phase element",
      "effective capacitance",
      "charge transfer resistance",
      "randles circuit",
    ],
    termsZh: ["电化学阻抗", "交流阻抗", "有效电容", "有效双电层电容", "常相位元件", "等效电路", "瓦尔堡"],
    subFunctions: [
      {
        fn: "fitEisCpeWarburgCircuit",
        keywords: ["nyquist", "cnls", "circuit fit", "等效电路拟合", "复数非线性拟合"],
      },
    ],
  },
  co2rrMultiProductClosure: {
    acronyms: ["CO2RR", "eCO2RR"],
    termsEn: [
      "co2 electroreduction",
      "co2 reduction",
      "faradaic efficiency closure",
      "partial current density",
      "multi-product fe",
    ],
    termsZh: ["CO2电还原", "二氧化碳电还原", "法拉第效率闭合", "多产物法拉第", "分电流密度", "气液多产物"],
  },
  pecIpceSolarToHydrogen: {
    acronyms: ["PEC", "IPCE", "APCE", "ABPE", "STH", "AM1.5G"],
    termsEn: [
      "photoelectrochemical",
      "solar-to-hydrogen",
      "solar to hydrogen",
      "photocurrent integration",
      "astm g173",
    ],
    termsZh: ["光电催化", "光电流积分", "太阳能制氢效率", "太阳光谱积分", "偏压光子效率"],
    subFunctions: [
      {
        fn: "computeUnbiasedSth",
        keywords: ["sth", "solar-to-hydrogen", "太阳能制氢效率", "无偏压"],
      },
    ],
  },
  supercapacitorRagone: {
    acronyms: ["Ragone", "ESR", "EDLC"],
    termsEn: [
      "supercapacitor",
      "specific capacitance",
      "ragone plot",
      "energy power density",
      "equivalent series resistance",
    ],
    termsZh: ["超级电容器", "比电容", "功率能量图", "拉贡图", "等效串联电阻"],
  },
  pourbaixStabilityWindow: {
    acronyms: ["Pourbaix", "E-pH"],
    termsEn: [
      "pourbaix diagram",
      "water stability window",
      "predominance diagram",
      "corrosion passivation immunity",
    ],
    termsZh: ["普尔贝", "水分解窗口", "热力学稳定区", "优势相", "钝化与腐蚀"],
    subFunctions: [
      {
        fn: "calculatePourbaixDiagram",
        keywords: ["pourbaix diagram", "predominance", "普尔贝图", "优势相网格"],
      },
    ],
  },
  butlerVolmerFitter: {
    acronyms: ["Butler-Volmer", "j0"],
    termsEn: [
      "butler volmer",
      "exchange current density",
      "transfer coefficient",
      "micropolarization",
      "polarization resistance",
    ],
    termsZh: ["交换电流密度", "传递系数", "微极化", "线性极化电阻", "过电位分支"],
  },
  ionicConductivityVtf: {
    acronyms: ["VTF", "Bruce-Vincent"],
    termsEn: [
      "vogel-tamman-fulcher",
      "solid electrolyte conductivity",
      "polymer electrolyte",
      "transference number",
      "cation transference",
    ],
    termsZh: ["固态电解质", "聚合物电解质", "离子电导率", "迁移数", "阳离子迁移数"],
    subFunctions: [
      {
        fn: "computeBruceVincentTransference",
        keywords: ["bruce-vincent", "transference number", "迁移数"],
      },
    ],
  },
  electrolyzerVoltageBreakdown: {
    acronyms: ["PEMWE", "AEMWE", "ASR", "LHV", "HHV"],
    termsEn: [
      "electrolyzer voltage",
      "cell voltage breakdown",
      "kwh/kg",
      "water electrolyzer",
      "ohmic drop",
      "reversible potential",
    ],
    termsZh: ["水电解槽", "电解槽", "槽压损失", "槽压分解", "制氢单位电耗", "欧姆压降"],
  },
  cheSabatierVolcanoSvg: {
    acronyms: ["CHE", "PDS", "Sabatier"],
    termsEn: [
      "computational hydrogen electrode",
      "sabatier volcano",
      "volcano plot",
      "limiting potential",
      "potential-determining step",
      "step free energy",
    ],
    termsZh: ["计算氢电极", "台阶自由能", "催化火山图", "火山图", "电位决定步", "极限电位"],
    subFunctions: [
      { fn: "analyzeOerChe", keywords: ["oer che", "oer台阶"] },
      { fn: "analyzeOrrChe", keywords: ["orr che", "orr台阶"] },
      { fn: "buildSabatierVolcano", keywords: ["volcano", "sabatier", "火山图"] },
    ],
  },
  cottrellAnsonChrono: {
    acronyms: ["Cottrell", "Anson"],
    termsEn: [
      "chronoamperometry",
      "chronocoulometry",
      "double-step chronocoulometry",
      "surface adsorption coverage",
    ],
    termsZh: ["计时电流", "计时电量", "双阶跃", "表面吸附量", "双电层电荷"],
    subFunctions: [
      {
        fn: "analyzeDoubleStepAnsonChronocoulometry",
        keywords: ["anson", "chronocoulometry", "计时电量", "双阶跃"],
      },
    ],
  },

  // ==================== 5. CHEMINFO (16) ====================
  smilesMolecularGraph: {
    acronyms: ["SMILES", "OpenSMILES"],
    termsEn: [
      "molecular graph",
      "huckel aromaticity",
      "valence validator",
      "valence audit",
      "hill formula",
    ],
    termsZh: ["分子图解析", "芳香化", "化合价审计", "化合价校验", "多环闭合"],
  },
  unsaturationDbeMassPct: {
    acronyms: ["DBE", "IHD", "RDB"],
    termsEn: [
      "degree of unsaturation",
      "double bond equivalent",
      "nitrogen rule",
      "empirical formula",
      "mass percentage",
      "monoisotopic mass",
    ],
    termsZh: ["不饱和度", "氮律", "氮规则", "元素质量分数", "实验式反推", "单同位素精确质量"],
    subFunctions: [
      {
        fn: "deriveEmpiricalFormulaFromMassPct",
        keywords: ["empirical formula", "实验式反推", "质量分数反推"],
      },
    ],
  },
  admeLipinskiTpsaLogp: {
    acronyms: ["ADME", "Ro5", "Lipinski", "TPSA", "QED", "cLogP"],
    termsEn: [
      "rule of five",
      "drug-likeness",
      "druglikeness",
      "polar surface area",
      "wildman-crippen",
      "ertl tpsa",
      "bickerton qed",
      "rotatable bonds",
    ],
    termsZh: ["类药性", "五规则", "拓扑极性表面积", "氢键供受体", "可旋转键", "结构警示"],
  },
  morganTanimotoSimilarity: {
    acronyms: ["ECFP4", "ECFP", "Morgan", "Tanimoto", "Butina"],
    termsEn: [
      "circular fingerprint",
      "molecular fingerprint",
      "tanimoto similarity",
      "dice similarity",
      "butina clustering",
    ],
    termsZh: ["圆形指纹", "分子指纹", "相似度矩阵", "骨架聚类", "摩根指纹"],
    subFunctions: [{ fn: "butinaCluster", keywords: ["butina", "骨架聚类"] }],
  },
  bufferHendersonSpeciation: {
    acronyms: ["PBS", "Tris", "HEPES", "MOPS", "MES"],
    termsEn: [
      "henderson-hasselbalch",
      "buffer recipe",
      "polyprotic speciation",
      "buffer capacity",
      "van slyke",
      "davies activity",
    ],
    termsZh: ["缓冲液配制", "缓冲液处方", "称量单", "形态分布", "缓冲容量", "离子强度校正", "多元酸"],
    subFunctions: [
      { fn: "recommendBuffersForPh", keywords: ["recommend buffer", "推荐缓冲液"] },
      { fn: "computePolyproticSpeciation", keywords: ["polyprotic", "形态分布", "多元酸"] },
    ],
  },
  hansenSolubilityBlend: {
    acronyms: ["HSP", "Hansen", "RED"],
    termsEn: [
      "hansen solubility",
      "green solvent",
      "co-solvent blend",
      "solubility sphere",
      "solubility parameter",
    ],
    termsZh: ["三维溶度参数", "溶度参数", "绿色混合溶剂", "绿色溶剂替代", "溶解球"],
  },
  rotavapVacuumAzeotrope: {
    acronyms: ["Rotavap", "Dean-Stark", "Antoine"],
    termsEn: [
      "rotary evaporator",
      "delta 20 rule",
      "vacuum boiling point",
      "binary azeotrope",
      "azeotropic water removal",
      "clausius-clapeyron",
    ],
    termsZh: ["旋转蒸发仪", "旋蒸", "减压沸点", "真空度推荐", "防暴沸", "二元共沸", "分水器", "带水规划"],
    subFunctions: [
      { fn: "lookupBinaryAzeotrope", keywords: ["azeotrope", "二元共沸", "共沸物"] },
      { fn: "planDeanStarkWaterRemoval", keywords: ["dean-stark", "分水器", "带水"] },
    ],
  },
  algebraicRedoxBalancer: {
    acronyms: ["Redox"],
    termsEn: [
      "balance chemical equation",
      "redox balancer",
      "equation balancer",
      "nullspace balancer",
      "acidic medium",
      "basic medium",
    ],
    termsZh: ["化学方程式配平", "氧化还原配平", "方程式配平", "离子反应配平", "酸性介质", "碱性介质", "零空间"],
  },
  htsSerialDilutionPlate: {
    acronyms: ["HTS", "DMSO"],
    termsEn: [
      "serial dilution",
      "96-well plate",
      "384-well plate",
      "dmso tolerance",
      "pipetting scheme",
      "dead volume",
    ],
    termsZh: ["高通量梯度稀释", "梯度稀释", "倍比稀释", "96孔板", "384孔板", "移液方案", "DMSO耐受度", "死体积"],
  },
  liquidExtractionPartitionKd: {
    acronyms: ["LLE", "MgSO4", "Na2SO4"],
    termsEn: [
      "liquid-liquid extraction",
      "partition ratio",
      "ph-swing extraction",
      "multi-stage extraction",
      "emulsion risk",
      "workup desiccant",
    ],
    termsZh: ["液液萃取", "分配比", "多级萃取", "萃取回收率", "乳化风险", "干燥剂推荐", "分子筛干燥"],
    subFunctions: [
      { fn: "recommendWorkupDesiccant", keywords: ["desiccant", "mgso4", "na2so4", "干燥剂"] },
    ],
  },
  recrystallizationSolubility: {
    acronyms: [],
    termsEn: [
      "recrystallization",
      "cooling crystallization",
      "anti-solvent",
      "antisolvent",
      "mother liquor",
      "supersaturation",
    ],
    termsZh: ["重结晶", "冷却结晶", "溶解度曲线", "反溶剂", "母液损失", "理论回收率"],
    subFunctions: [
      { fn: "optimizeAntiSolventRatio", keywords: ["anti-solvent", "antisolvent", "反溶剂"] },
    ],
  },
  photoredoxCatalystMatcher: {
    acronyms: ["4CzIPN", "TBADT", "HAT", "Dexter"],
    termsEn: [
      "photoredox catalyst",
      "excited-state redox",
      "triplet energy transfer",
      "triplet sensitizer",
      "reductive quenching",
      "oxidative quenching",
      "eosin y",
    ],
    termsZh: ["光氧化还原催化剂", "激发态电位", "三重态能量转移", "三重态敏化", "还原猝灭", "氧化猝灭", "光敏剂"],
    subFunctions: [
      { fn: "matchTripletEnergySensitizers", keywords: ["triplet", "dexter", "三重态"] },
      { fn: "evaluateDirectHatCatalysts", keywords: ["hat", "tbadt", "氢原子转移"] },
    ],
  },
  organicPkaBaseMatcher: {
    acronyms: ["pKa", "LDA", "LiHMDS", "KOtBu", "DBU", "DIPEA", "Bordwell"],
    termsEn: [
      "cross-solvent pka",
      "deprotonation",
      "base matcher",
      "recommend base",
      "bordwell pka",
    ],
    termsZh: ["跨溶剂", "拔氢", "拔氢碱", "有机强碱", "平衡拔氢率"],
  },
  protectingGroupOrthogonality: {
    acronyms: ["Boc", "Fmoc", "Cbz", "TBS", "TIPS", "TBDPS", "PMB", "Greene"],
    termsEn: [
      "protecting group",
      "orthogonality matrix",
      "selective deprotection",
      "deprotection sequence",
      "cleavage planner",
    ],
    termsZh: ["保护基", "保护基正交", "正交性矩阵", "选择性脱保护", "脱保护顺序"],
  },
  schlenkTraceImpurityQuench: {
    acronyms: ["Schlenk"],
    termsEn: [
      "trace moisture",
      "trace oxygen",
      "catalyst poisoning",
      "evacuate-backfill",
      "purge cycles",
      "air-free",
    ],
    termsZh: ["无水无氧", "痕量水", "痕量水氧", "催化剂毒化", "置换次数", "抽真空充惰性气体", "双排管"],
    subFunctions: [
      {
        fn: "computeSchlenkEvacuateBackfillCycles",
        keywords: ["evacuate-backfill", "purge cycles", "置换次数", "循环次数"],
      },
    ],
  },
  karplusVicinalDihedral: {
    acronyms: ["Karplus", "Altona", "3J_HH", "3J"],
    termsEn: [
      "vicinal coupling",
      "dihedral angle",
      "cyclohexane chair",
      "ax-ax",
      "alkene coupling",
    ],
    termsZh: ["邻位耦合常数", "耦合常数", "二面角", "椅式构象", "环己烷构象", "烯烃顺反"],
  },

  // ==================== 6. CHEMOMETRICS (16) ====================
  grubbsDixonOutlierHorwitz: {
    acronyms: ["Grubbs", "Dixon", "Huber", "Horwitz", "HorRat", "MAD"],
    termsEn: [
      "outlier test",
      "dixon q",
      "robust mean",
      "analytical replicates",
      "iso 13528",
      "interlaboratory precision",
    ],
    termsZh: ["平行样", "离群检验", "异常值剔除", "稳健均值", "实验室间精密度"],
    subFunctions: [
      { fn: "grubbsOutlierTest", keywords: ["grubbs", "格拉布斯"] },
      { fn: "dixonQTest", keywords: ["dixon", "狄克逊"] },
      { fn: "evaluateHorwitzPrecision", keywords: ["horwitz", "horrat"] },
    ],
  },
  anovaTukeyWelch: {
    acronyms: ["ANOVA", "Tukey", "Welch", "Games-Howell"],
    termsEn: [
      "one-way anova",
      "welch anova",
      "tukey-kramer",
      "post-hoc comparison",
      "eta squared",
    ],
    termsZh: ["单因素方差分析", "方差分析", "异方差检验", "事后比较", "组间显著性"],
  },
  weightedCalibrationLackOfFit: {
    acronyms: ["LOF", "Fieller", "Mandel"],
    termsEn: [
      "weighted calibration",
      "1/x2",
      "lack-of-fit",
      "lack of fit",
      "ich m10",
      "inverse concentration",
      "standard curve",
    ],
    termsZh: ["标准曲线", "加权回归", "失拟检验", "失拟F检验", "反算置信区间", "回算偏差"],
  },
  pcaJacobiScoresLoadings: {
    acronyms: ["PCA", "Hotelling", "Biplot"],
    termsEn: [
      "principal component analysis",
      "scores and loadings",
      "hotelling t2",
      "q residual",
      "pca biplot",
    ],
    termsZh: ["主成分分析", "特征分解", "双标图", "得分载荷", "异常样本检测"],
  },
  pls1NipalsLoocvVip: {
    acronyms: ["PLS", "PLS-1", "PLS1", "NIPALS", "LOOCV", "RMSECV", "VIP"],
    termsEn: [
      "partial least squares",
      "vip scores",
      "wavelength selector",
      "latent variable regression",
    ],
    termsZh: ["偏最小二乘", "留一交叉验证", "特征筛选", "关键波长", "潜变量建模"],
    subFunctions: [
      { fn: "selectVipFeatures", keywords: ["vip wavelength", "关键波长", "vip特征筛选"] },
    ],
  },
  rsmBoxBehnkenCcdContour: {
    acronyms: ["RSM", "BBD", "CCD", "Box-Behnken"],
    termsEn: [
      "response surface",
      "central composite design",
      "box behnken",
      "stationary point",
      "saddle point",
      "contour plot",
    ],
    termsZh: ["响应面", "响应面法", "中心复合", "二次回归", "驻点", "鞍点", "等高线"],
    subFunctions: [
      { fn: "generateBoxBehnkenDesign", keywords: ["generate box-behnken", "生成bbd"] },
      { fn: "generateCentralCompositeDesign", keywords: ["generate ccd", "生成ccd"] },
    ],
  },
  nelderMeadBenchSimplex: {
    acronyms: ["Nelder-Mead", "Simplex"],
    termsEn: [
      "sequential simplex",
      "bench simplex",
      "next trial",
      "wet-lab optimization",
    ],
    termsZh: ["单纯形寻优", "逐步单纯形", "下一轮湿实验", "实验台寻优"],
  },
  demingBlandAltmanMethodComp: {
    acronyms: ["Deming", "Bland-Altman", "LoA"],
    termsEn: [
      "deming regression",
      "bland altman",
      "limits of agreement",
      "method comparison",
      "errors-in-variables",
    ],
    termsZh: ["方法学比对", "两种分析方法", "一致性界限", "误差变量回归", "等效性"],
  },
  isoGumUncertaintyPropagator: {
    acronyms: ["GUM", "JCGM", "U95"],
    termsEn: [
      "iso gum",
      "uncertainty propagation",
      "combined uncertainty",
      "expanded uncertainty",
      "welch-satterthwaite",
      "variance budget",
    ],
    termsZh: ["测量不确定度", "不确定度传播", "扩展不确定度", "合成标准不确定度", "有效自由度", "方差预算"],
  },
  savitzkyGolayGramFilter: {
    acronyms: ["Savitzky-Golay", "SavGol"],
    termsEn: [
      "savitzky golay",
      "gram polynomial",
      "spectral smoothing",
      "derivative filter",
      "second derivative spectrum",
    ],
    termsZh: ["多项式平滑", "光谱平滑", "导数光谱", "平滑谱图", "二阶导数寻峰"],
  },
  correlationMulticollinearityVif: {
    acronyms: ["VIF", "FDR", "BH-FDR", "Pearson", "Spearman", "Kendall"],
    termsEn: [
      "correlation matrix",
      "multicollinearity",
      "variance inflation factor",
      "collinear descriptors",
      "benjamini-hochberg",
    ],
    termsZh: ["相关矩阵", "多重共线性", "方差膨胀因子", "共线性剪枝", "冗余共线特征"],
  },
  weibullCensoredLifetime: {
    acronyms: ["Weibull", "MTTF", "MLE"],
    termsEn: [
      "right-censored",
      "weibull reliability",
      "characteristic life",
      "median-rank regression",
      "b10 life",
    ],
    termsZh: ["威布尔", "右删失", "寿命可靠性", "特征寿命", "早期失效", "磨损失效"],
  },
  logitBoxCoxYieldTransform: {
    acronyms: ["Logit", "Box-Cox"],
    termsEn: [
      "bounded yield",
      "smithson-verkuilen",
      "variance stabilizing",
      "yield transform",
      "logit squeeze",
    ],
    termsZh: ["有界产率", "边界挤压", "方差稳定变换", "产率越界"],
  },
  fedorovDOptimalDesign: {
    acronyms: ["Fedorov", "D-optimal", "DoE"],
    termsEn: [
      "d-optimal design",
      "constrained experimental design",
      "determinant exchange",
      "candidate grid",
    ],
    termsZh: ["最优实验子集", "D-最优", "安全禁区约束", "锁定历史实验点"],
  },
  shewhartEwmaQcChart: {
    acronyms: ["Shewhart", "EWMA", "CUSUM", "SPC"],
    termsEn: [
      "western electric",
      "qc chart",
      "control chart",
      "3-sigma control",
      "instrument drift",
    ],
    termsZh: ["仪器质控", "控制图", "质控图", "失控规则", "微漂移预警"],
  },
  seededBootstrapPermutation: {
    acronyms: ["BCa", "Bootstrap", "Hedges"],
    termsEn: [
      "bca bootstrap",
      "permutation test",
      "hedges' g",
      "hedges g",
      "effect size",
      "exact permutation",
    ],
    termsZh: ["自助法", "置换检验", "效应量", "偏倚加速修正", "置信区间重抽样"],
    subFunctions: [
      { fn: "twoSamplePermutationTest", keywords: ["permutation test", "置换检验"] },
      { fn: "seededBcaBootstrap", keywords: ["bca bootstrap", "bca区间", "自助法置信区间"] },
    ],
  },

  // ==================== 7. MATERIALS (16) ====================
  unitCellMetricTensorDensity: {
    acronyms: ["d_hkl", "hkl"],
    termsEn: [
      "metric tensor",
      "unit cell volume",
      "crystal density",
      "theoretical density",
      "seven crystal systems",
      "reciprocal lattice",
    ],
    termsZh: ["晶胞度规张量", "度规张量", "七大晶系", "晶面间距", "理论晶体密度", "单胞体积"],
  },
  perovskiteGoldschmidtBartel: {
    acronyms: ["Goldschmidt", "Bartel", "ABX3", "CsPbI3", "FAPbI3", "MAPbI3"],
    termsEn: [
      "perovskite stability",
      "double perovskite",
      "tolerance factor",
      "octahedral factor",
      "shannon radius",
    ],
    termsZh: ["钙钛矿", "双钙钛矿", "容忍因子", "八面体因子", "固溶体相稳定性"],
  },
  nernstEinsteinHavenDiffusion: {
    acronyms: ["Nernst-Einstein", "Haven"],
    termsEn: [
      "haven ratio",
      "nernst einstein",
      "tracer diffusivity",
      "correlated jump",
      "solid ionic conductor",
    ],
    termsZh: ["固态离子导体", "哈文比", "示踪扩散", "协同跳跃机制"],
  },
  polymerGpcMarkHouwink: {
    acronyms: ["GPC", "SEC", "Mark-Houwink", "Carothers", "PDI"],
    termsEn: [
      "molar mass distribution",
      "molecular weight distribution",
      "universal calibration",
      "step-growth gel point",
      "dispersity",
    ],
    termsZh: ["高分子GPC", "凝胶渗透色谱", "分子量分布", "数均重均", "普适标定", "凝胶点"],
  },
  copolymerMayoLewisFoxTg: {
    acronyms: ["Mayo-Lewis", "Gordon-Taylor", "Tg"],
    termsEn: [
      "reactivity ratios",
      "fox equation",
      "glass transition temperature",
      "azeotropic copolymer",
      "copolymer composition",
    ],
    termsZh: ["共聚物", "竞聚率", "恒比共聚点", "玻璃化转变温度", "嵌段无规交替"],
    subFunctions: [
      { fn: "fitMayoLewisReactivityRatios", keywords: ["mayo-lewis", "reactivity ratio", "竞聚率"] },
    ],
  },
  surfaceEnergyOwensWendt: {
    acronyms: ["Owens-Wendt", "Wenzel", "Cassie", "Cassie-Baxter"],
    termsEn: [
      "surface free energy",
      "contact angle",
      "wu harmonic",
      "work of adhesion",
      "wettability",
    ],
    termsZh: ["接触角", "固体表面自由能", "表面自由能", "色散与极性分量", "润湿", "粘附功"],
  },
  colloidDlvoZetaPotential: {
    acronyms: ["DLVO", "Zeta", "CCC", "Ohshima"],
    termsEn: [
      "zeta potential",
      "electrophoretic mobility",
      "dlvo barrier",
      "debye length",
      "critical coagulation concentration",
      "fuchs stability",
    ],
    termsZh: ["胶体", "Zeta电位", "电泳迁移率", "势垒", "临界聚沉浓度", "双电层屏蔽"],
    subFunctions: [
      {
        fn: "zetaPotentialFromMobility",
        keywords: ["electrophoretic mobility", "电泳迁移率"],
      },
    ],
  },
  plasmonicMieDrudeExtinction: {
    acronyms: ["LSPR", "Mie", "Drude", "RIU", "Kreibig"],
    termsEn: [
      "plasmonic extinction",
      "localized surface plasmon",
      "drude-lorentz",
      "refractive index sensitivity",
      "gold nanoparticle extinction",
    ],
    termsZh: ["局域表面等离激元", "等离激元", "消光谱", "纳米颗粒消光", "折射率灵敏度"],
  },
  membranePermeabilityRobeson: {
    acronyms: ["Barrer", "GPU", "Robeson"],
    termsEn: [
      "gas separation membrane",
      "robeson upper bound",
      "time-lag diffusivity",
      "daynes-barrer",
      "membrane permeability",
    ],
    termsZh: ["气体分离膜", "渗透通量", "时间滞后法", "上限线", "扩散溶解选择性"],
    subFunctions: [{ fn: "barrerToGpu", keywords: ["barrer to gpu", "barrer转gpu"] }],
  },
  adsorptionIsothermSuite: {
    acronyms: ["Langmuir", "Freundlich", "Sips", "Temkin", "qmax"],
    termsEn: [
      "adsorption isotherm",
      "dubinin-radushkevich",
      "saturation capacity",
      "separation factor rl",
    ],
    termsZh: ["吸附等温线", "五种吸附等温线", "饱和吸附容量", "物理化学吸附判别"],
  },
  adsorptionKineticsIntraparticle: {
    acronyms: ["PFO", "PSO", "Elovich", "Weber-Morris", "Ho-McKay"],
    termsEn: [
      "pseudo-first-order",
      "pseudo-second-order",
      "intraparticle diffusion",
      "batch adsorption kinetics",
      "linearized pso bias",
    ],
    termsZh: ["准一级", "准二级", "吸附动力学", "颗粒内扩散", "伪线性偏倚", "孔道扩散"],
  },
  beerLambertMulticomponent: {
    acronyms: ["NNLS"],
    termsEn: [
      "multicomponent beer-lambert",
      "spectral unmixing",
      "lawson-hanson",
      "overlapping absorption",
      "molar extinction",
    ],
    termsZh: ["多波长多组分", "非负最小二乘解混", "重叠吸收谱", "摩尔消光系数"],
  },
  thermoelectricZtWiedemannFranz: {
    acronyms: ["ZT", "Seebeck", "Wiedemann-Franz", "Lorenz"],
    termsEn: [
      "thermoelectric figure of merit",
      "power factor",
      "lattice thermal conductivity",
      "kim lorenz",
      "laser flash",
    ],
    termsZh: ["热电材料", "热电优值", "晶格热导", "电子热导", "功率因子", "温差发电效率"],
  },
  stressStrainMechanicalCurve: {
    acronyms: ["UTS", "Rp0.2", "Hollomon"],
    termsEn: [
      "stress-strain",
      "stress strain",
      "young's modulus",
      "youngs modulus",
      "yield strength",
      "tensile toughness",
      "true stress",
    ],
    termsZh: ["拉伸应力应变", "应力-应变", "应力应变", "杨氏模量", "屈服强度", "抗拉强度", "断裂体积韧性"],
  },
  photothermalRoperEfficiency: {
    acronyms: ["Roper"],
    termsEn: [
      "photothermal conversion",
      "cooling time constant",
      "solar steam",
      "solar evaporation efficiency",
    ],
    termsZh: ["光热转换效率", "冷却时间常数", "暗态降温", "太阳能界面水蒸发", "光热蒸发"],
    subFunctions: [
      {
        fn: "computeSolarEvaporationEfficiency",
        keywords: ["solar steam", "solar evaporation", "界面水蒸发"],
      },
    ],
  },
  birchMurnaghanEosDft: {
    acronyms: ["EOS", "DFT", "ENCUT", "ENMAX", "Pulay", "Birch-Murnaghan"],
    termsEn: [
      "birch murnaghan",
      "equation of state",
      "bulk modulus",
      "k-mesh convergence",
      "plane-wave cutoff",
    ],
    termsZh: ["状态方程", "体积模量", "截断能", "K点收敛", "收敛门禁", "普雷应力"],
    subFunctions: [
      {
        fn: "auditDftConvergenceGate",
        keywords: ["encut", "enmax", "k-mesh", "pulay", "截断能", "k点收敛"],
      },
    ],
  },

  // ==================== 8. BIO-MANUSCRIPT (16) ====================
  doseResponse4PlSynergy: {
    acronyms: ["4PL", "IC50", "EC50", "IC90", "Cheng-Prusoff", "Chou-Talalay"],
    termsEn: [
      "dose-response",
      "dose response",
      "combination index",
      "drug synergy",
      "synergy ci",
    ],
    termsZh: ["四参数剂量效应", "剂量效应曲线", "半数抑制浓度", "双药协同", "联合用药", "协同指数"],
    subFunctions: [
      {
        fn: "computeChouTalalayCi",
        keywords: ["chou-talalay", "combination index", "drug synergy", "双药协同", "协同指数"],
      },
      { fn: "computeChengPrusoffKi", keywords: ["cheng-prusoff"] },
    ],
  },
  itcWisemanBindingIsotherm: {
    acronyms: ["ITC", "Wiseman"],
    termsEn: [
      "isothermal titration calorimetry",
      "binding isotherm",
      "wiseman c",
      "enthalpy entropy",
    ],
    termsZh: ["等温滴定量热", "结合等温线", "焓熵热力学", "结合常数"],
  },
  peptideByFragmentIon: {
    acronyms: ["MS/MS", "PTM", "GRAVY"],
    termsEn: [
      "peptide fragment",
      "b/y fragment",
      "b/y ion",
      "tandem ms",
      "isoelectric point",
      "extinction 280",
    ],
    termsZh: ["多肽理化性质", "串联质谱", "碎片离子", "等电点", "磷酸化修饰"],
  },
  oligoNearestNeighborPcr: {
    acronyms: ["PCR", "qPCR", "Tm", "SantaLucia", "dNTP"],
    termsEn: [
      "primer tm",
      "nearest-neighbor",
      "melting temperature",
      "primer dimer",
      "hairpin",
      "pcr master mix",
      "reverse complement",
    ],
    termsZh: ["引物", "解链温度", "退火温度", "二聚体", "发夹结构", "PCR配液表", "反向互补"],
    subFunctions: [
      { fn: "calculatePcrMasterMix", keywords: ["master mix", "pcr配液", "pcr mix"] },
      { fn: "reverseComplementDna", keywords: ["reverse complement", "反向互补"] },
    ],
  },
  msNeutralLossAdductMatrix: {
    acronyms: ["ESI"],
    termsEn: [
      "adduct deconvolution",
      "neutral loss",
      "[m+h]+",
      "[m+na]+",
      "neutral mass inference",
    ],
    termsZh: ["加合离子", "中性丢失", "反推中性分子量", "质谱裂解网络", "脱水脱羧"],
  },
  kendrickMassDefectPolymer: {
    acronyms: ["KMD", "Kendrick", "MALDI-TOF", "PEG"],
    termsEn: [
      "kendrick mass defect",
      "homologous series",
      "polymer end-group",
      "petroleomics",
    ],
    termsZh: ["质量亏损", "同系物成簇", "端基识别", "高分子质谱", "重复单元重标度"],
  },
  acsExperimentalProseFormatter: {
    acronyms: ["ACS", "JOC", "RSC", "HRMS"],
    termsEn: [
      "experimental characterization prose",
      "j. org. chem.",
      "experimental paragraph",
      "hrms electron mass",
    ],
    termsZh: ["实验表征段落", "标准实验段落", "投稿排版", "电子质量修正"],
    subFunctions: [
      { fn: "auditHrmsMeasurement", keywords: ["audit hrms", "电子质量精确审计", "hrms审计"] },
    ],
  },
  publicationTableBooktabsExporter: {
    acronyms: ["booktabs"],
    termsEn: [
      "three-line table",
      "publication table",
      "latex booktabs",
      "word html table",
    ],
    termsZh: ["三线表", "学术论文三线表", "表格导出", "最优指标加粗"],
    subFunctions: [{ fn: "exportLatexBooktabs", keywords: ["booktabs", "latex三线表"] }],
  },
  manuscriptCrossRefAuditor: {
    acronyms: [],
    termsEn: [
      "cross-ref auditor",
      "figure numbering",
      "compound numbering",
      "skipped numbering",
      "orphan caption",
    ],
    termsZh: ["跳号乱序", "图表跳号", "化合物编号", "投稿前审计", "有引用缺题注"],
  },
  ghsChemicalIncompatibilityMatrix: {
    acronyms: ["GHS", "Bretherick", "SOP", "NaH", "NaN3"],
    termsEn: [
      "chemical incompatibility",
      "waste mixture",
      "safe quench",
      "piranha solution",
      "peroxide ether",
      "explosive hazard",
    ],
    termsZh: ["化学品相容性", "废液混合", "废液分桶", "安全淬灭", "淬灭规程", "爆炸禁忌", "氢化钠", "叠氮化钠", "食人鱼洗液", "过氧醚"],
    subFunctions: [
      {
        fn: "getSafeQuenchProcedure",
        keywords: ["safe quench", "quench procedure", "quench sop", "安全淬灭", "淬灭规程", "怎么淬灭", "如何淬灭"],
      },
      {
        fn: "evaluateBinaryIncompatibility",
        keywords: ["binary incompatibility", "两种试剂相容"],
      },
    ],
  },
  centrifugeRotorRcfKFactor: {
    acronyms: ["RPM", "RCF", "Stokes"],
    termsEn: [
      "centrifuge rotor",
      "k-factor",
      "rpm to rcf",
      "rcf to rpm",
      "nanoparticle sedimentation",
      "differential centrifugation",
    ],
    termsZh: ["离心机", "相对离心力", "转子清除因子", "沉降时间", "差速离心", "转子迁移"],
    subFunctions: [
      { fn: "rpmToRcf", keywords: ["rpm to rcf", "rpm转rcf"] },
      { fn: "rcfToRpm", keywords: ["rcf to rpm", "rcf转rpm"] },
      {
        fn: "computeStokesNanoparticleSedimentation",
        keywords: ["stokes", "sedimentation time", "纳米颗粒沉降", "沉降时间"],
      },
    ],
  },
  electrosynthesisFaradayScale: {
    acronyms: ["Faraday", "F/mol"],
    termsEn: [
      "organic electrosynthesis",
      "faraday charge",
      "constant-current electrolysis",
      "supporting electrolyte",
      "flow electrosynthesis",
    ],
    termsZh: ["有机电合成", "法拉第电量", "恒流时长", "恒流电解", "支持电解质", "流通池放大"],
  },
  photoreactorBeerLambertFlux: {
    acronyms: [],
    termsEn: [
      "photoreactor",
      "optical penetration",
      "dark zone",
      "microflow photoreactor",
      "attenuation depth",
    ],
    termsZh: ["光化学反应器", "光反应器", "透光深度", "消光层", "釜心暗区", "微通道连续流放大"],
  },
  earlyStageCatalystTeaCarbon: {
    acronyms: ["TEA", "CO2e", "E-Factor", "TON"],
    termsEn: [
      "techno-economic",
      "techno economic",
      "$/kg",
      "minimum viable ton",
      "carbon footprint",
      "sheldon e-factor",
    ],
    termsZh: ["技术经济分析", "最低可行TON", "贵金属成本", "碳足迹", "早期催化工艺"],
  },
  bibliographyPreprintUpgrader: {
    acronyms: ["arXiv", "ChemRxiv", "bioRxiv", "medRxiv"],
    termsEn: [
      "preprint upgrader",
      "preprint to journal",
      "bibliography dedup",
      "deduplicate library",
    ],
    termsZh: ["预印本", "预印本自动升级", "参考文献去重", "无损去重", "题录合并"],
  },
  colorimetricMicroplateAssay: {
    acronyms: ["BCA", "DNS", "DPPH", "ELISA"],
    termsEn: [
      "microplate assay",
      "96-well colorimetric",
      "bradford protein",
      "radical scavenging",
      "blank subtraction",
    ],
    termsZh: ["酶标仪", "比色定量", "蛋白定量", "自由基清除", "空白孔扣除", "异常复孔"],
  },
};

/**
 * Collect all curated Chinese dictionary phrases (>= 2 CJK chars) sorted longest-first
 * for deterministic Forward Maximum Matching & substring tokenization.
 */
const CHINESE_LEXICON: readonly string[] = (() => {
  const phraseSet = new Set<string>();
  const cjkExtractRe = /[\u4e00-\u9fff]{2,12}/g;

  for (const profile of Object.values(ENGINE_INTENT_PROFILES)) {
    for (const term of profile.termsZh) {
      const cleaned = term.trim();
      if (cleaned.length >= 2 && !CHINESE_STOP_PHRASES.has(cleaned)) {
        phraseSet.add(cleaned);
      }
      const subMatches = cleaned.match(cjkExtractRe);
      if (subMatches) {
        for (const sub of subMatches) {
          if (sub.length >= 2 && !CHINESE_STOP_PHRASES.has(sub)) {
            phraseSet.add(sub);
          }
        }
      }
    }
  }

  for (const entry of SCIENTIFIC_ENGINE_CATALOG) {
    const titleMatches = entry.titleZh.match(cjkExtractRe);
    if (titleMatches) {
      for (const seg of titleMatches) {
        if (seg.length >= 2 && seg.length <= 8 && !CHINESE_STOP_PHRASES.has(seg)) {
          phraseSet.add(seg);
        }
      }
    }
  }

  return Array.from(phraseSet).sort((a, b) => b.length - a.length || a.localeCompare(b));
})();

/**
 * Simple deterministic English scientific morphological stemmer.
 */
function stemEnglishToken(token: string): string {
  const lower = token.toLowerCase();
  if (lower.length <= 3) return lower;
  if (lower === "matrices") return "matrix";
  if (lower === "spectra") return "spectrum";
  if (lower === "analyses") return "analysis";
  if (lower === "species") return "species";
  if (lower === "series") return "series";
  if (lower === "kinetics") return "kinetic";
  if (lower === "thermodynamics") return "thermodynamic";
  if (lower === "chemometrics") return "chemometric";
  if (lower === "bibliometrics") return "bibliometric";
  if (lower.endsWith("ies") && lower.length > 4) {
    return `${lower.slice(0, -3)}y`;
  }
  if (lower.endsWith("ves") && lower.length > 5) {
    return `${lower.slice(0, -3)}f`;
  }
  if (
    (lower.endsWith("ches") ||
      lower.endsWith("shes") ||
      lower.endsWith("xes") ||
      lower.endsWith("zes")) &&
    lower.length > 5
  ) {
    return lower.slice(0, -2);
  }
  if (lower.endsWith("ing") && lower.length > 6) {
    return lower.slice(0, -3);
  }
  if (lower.endsWith("ed") && lower.length > 5 && !lower.endsWith("eed")) {
    return lower.slice(0, -2);
  }
  if (lower.endsWith("s") && !lower.endsWith("ss") && !lower.endsWith("us") && !lower.endsWith("is")) {
    return lower.slice(0, -1);
  }
  return lower;
}

function splitCamelCaseIdentifier(token: string): string[] {
  const parts = token
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/\s+/)
    .map((p) => p.toLowerCase())
    .filter((p) => p.length >= 3);
  return parts;
}

/**
 * Detects structured scientific literals, chemical hazards, reaction equations,
 * electrode scales, and task-specific patterns directly from the user query.
 */
function detectScientificTaskPatterns(rawQuery: string): DetectedTaskPattern[] {
  const patterns: DetectedTaskPattern[] = [];
  const lower = rawQuery.toLowerCase();

  // 1. Official CAS Registry Number pattern (NNNNNNN-NN-R)
  const casMatch = rawQuery.match(/\b(\d{2,7}-\d{2}-\d)\b/);
  if (casMatch) {
    const multiCas = (rawQuery.match(/\b\d{2,7}-\d{2}-\d\b/g) ?? []).length > 1;
    patterns.push({
      engineId: "casRegistryValidator",
      recommendedFunction: multiCas ? "extractVerifiedCasNumbers" : "validateCasNumber",
      boost: 42,
      label: `CAS号(${casMatch[1]})`,
      noteZh: "识别到标准 NNNNNNN-NN-R 格式 CAS 注册号",
    });
  }

  // 2. ORCID ISO 7064 identifier pattern (0000-0002-1825-0097 / X)
  const orcidMatch = rawQuery.match(/\b(\d{4}-\d{4}-\d{4}-\d{3}[\dXx])\b/);
  if (orcidMatch) {
    patterns.push({
      engineId: "orcIdCreditMatrix",
      recommendedFunction: "isValidOrcid",
      boost: 44,
      label: `ORCID(${orcidMatch[1]})`,
      noteZh: "识别到 16 位 ISO 7064 ORCID 作者标识符",
    });
  }

  // 3. Explosive / incompatible reagent hazard & safe quench combinations
  const hasHydrideMetal =
    /\b(nah|kh|lialh4|n-buli|t-buli|s-buli|grignard)\b/i.test(rawQuery) ||
    /氢化钠|氢化钾|四氢铝锂|丁基锂|格氏试剂/.test(rawQuery);
  const hasPolarAproticRunaway =
    /\b(dmf|dmso|dmac)\b/i.test(rawQuery) || /二甲基甲酰胺|二甲基亚砜/.test(rawQuery);
  const hasAzideOrCyanide =
    /\b(nan3|kn3|tms-?n3|azide|nacn|kcn|cyanide)\b/i.test(rawQuery) ||
    /叠氮化钠|叠氮|氰化钠|氰化钾|氰化物/.test(rawQuery);
  const hasAcid =
    /\b(acid|hcl|h2so4|hno3|tfa|acoh)\b/i.test(rawQuery) || /盐酸|硫酸|硝酸|强酸|酸性废液|加酸/.test(rawQuery);
  const hasPiranhaOrOxidizer =
    /\b(piranha|hno3|kmno4|h2o2|perchlorate)\b/i.test(rawQuery) ||
    /食人鱼洗液|食人鱼溶液|浓硝酸|高氯酸|双氧水/.test(rawQuery);
  const hasOrganicSolvent =
    /\b(acetone|ethanol|ipa|isopropanol|methanol|thf|ether)\b/i.test(rawQuery) ||
    /丙酮|乙醇|异丙醇|有机废液|乙醚|四氢呋喃/.test(rawQuery);
  const asksQuench =
    /\b(quench|quenching)\b/i.test(rawQuery) || /淬灭|安全处理|销毁/.test(rawQuery);

  if (hasHydrideMetal && hasPolarAproticRunaway) {
    patterns.push({
      engineId: "ghsChemicalIncompatibilityMatrix",
      recommendedFunction: asksQuench ? "getSafeQuenchProcedure" : "evaluateBinaryIncompatibility",
      boost: 46,
      label: "强还原氢化物+DMF/DMSO热失控禁忌",
      noteZh: "识别到 NaH/强还原剂与 DMF/DMSO 经典热失控爆炸危险组合",
    });
  } else if (hasAzideOrCyanide && hasAcid) {
    patterns.push({
      engineId: "ghsChemicalIncompatibilityMatrix",
      recommendedFunction: "evaluateBinaryIncompatibility",
      boost: 46,
      label: "酸+叠氮化物/氰化物剧毒气体禁忌",
      noteZh: "识别到酸与叠氮化物/氰化物混合释放剧毒/爆炸性 HN3/HCN 风险",
    });
  } else if (hasPiranhaOrOxidizer && hasOrganicSolvent) {
    patterns.push({
      engineId: "ghsChemicalIncompatibilityMatrix",
      recommendedFunction: "auditReactionOrWasteMixture",
      boost: 42,
      label: "强氧化剂+有机溶剂爆炸禁忌",
      noteZh: "识别到食人鱼洗液/强氧化剂与丙酮/醇类有机溶剂混合爆炸风险",
    });
  } else if (hasHydrideMetal && asksQuench) {
    patterns.push({
      engineId: "ghsChemicalIncompatibilityMatrix",
      recommendedFunction: "getSafeQuenchProcedure",
      boost: 40,
      label: "高活性金属试剂安全淬灭规程",
      noteZh: "识别到高活性有机锂/金属氢化物安全淬灭 SOP 请求",
    });
  }

  // 4. Chemical reaction equation arrow pattern (e.g. MnO4- + Fe2+ -> Mn2+ + Fe3+)
  if (
    /[A-Z][a-z]?\d*[\+\-]?\s*\+\s*[A-Z][a-z]?.*(?:->|→|=>|<=>|⇌)\s*[A-Z]/.test(rawQuery)
  ) {
    patterns.push({
      engineId: "algebraicRedoxBalancer",
      recommendedFunction: "balanceChemicalEquation",
      boost: 44,
      label: "化学反应方程式(->)",
      noteZh: "识别到待配平的化学/离子氧化还原反应式结构",
    });
  }

  // 5. Reference electrode conversion pattern
  if (
    (/\b(ag\/agcl|sce|hg\/hgo|hg\/hg2so4|fc\/fc\+|she)\b/i.test(rawQuery) &&
      /\b(rhe|she|vs\.?\s*rhe|convert)\b/i.test(rawQuery)) ||
    (/(ag\/agcl|甘汞|sce|hg\/hgo)/i.test(rawQuery) && /(换算|转换|转成).*rhe/i.test(rawQuery))
  ) {
    patterns.push({
      engineId: "referenceElectrodeConverter",
      recommendedFunction: "convertReferencePotential",
      boost: 38,
      label: "参比电极跨标度换算",
      noteZh: "识别到电化学参比电极电位跨 pH/标度换算任务",
    });
  }

  // 6. Contiguous DNA primer oligo sequence (>= 12 nt of A/T/C/G)
  if (/\b[ATCGatcg]{12,60}\b/.test(rawQuery)) {
    patterns.push({
      engineId: "oligoNearestNeighborPcr",
      recommendedFunction: "calculatePrimerTmAndAudit",
      boost: 40,
      label: "DNA寡核苷酸序列",
      noteZh: "识别到 DNA 引物碱基序列，适配最近邻解链温度 Tm 与二级结构筛查",
    });
  }

  // 7. LaTeX mhchem or BibTeX accent markup
  if (/\\ce\{[^}]+\}/.test(rawQuery) || /\\['"`^~=.uvHckbdt]\{?[A-Za-z]\}?/.test(rawQuery)) {
    patterns.push({
      engineId: "latexBibtexUnicode",
      recommendedFunction: /\\ce\{/.test(rawQuery) ? "mhchemToUnicode" : "latexToUnicodeAcademic",
      boost: 40,
      label: "LaTeX/mhchem转码语法",
      noteZh: "识别到 LaTeX 变音符或 \\ce{...} 化学分子式标记",
    });
  }

  // 8. SMILES aromatic/branch motif paired with ADME or molecular graph
  if (/(?:c1[cnos]c[cnos]?c[cnos]?c1|CC\(=O\)[ON]|C1=CC=CC=C1)/.test(rawQuery)) {
    const wantsAdme =
      /\b(adme|lipinski|tpsa|qed|logp|clogp|ro5|drug)\b/i.test(lower) ||
      /类药性|极性表面积/.test(rawQuery);
    patterns.push({
      engineId: wantsAdme ? "admeLipinskiTpsaLogp" : "smilesMolecularGraph",
      recommendedFunction: wantsAdme ? "evaluateAdmeFromSmiles" : "parseSmilesMolecularGraph",
      boost: 34,
      label: "SMILES分子结构式",
      noteZh: "识别到 OpenSMILES 分子结构字符串",
    });
  }

  return patterns;
}

/**
 * Tokenizes a bilingual (Chinese + English) scientific query into normalized Latin tokens,
 * morphological stems, case-preserved tokens, curated Chinese phrases, CJK n-grams, and
 * detected task patterns.
 */
export function tokenizeScientificQuery(query: string): ScientificQueryTokens {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      normalizedQuery: "",
      latinTokens: [],
      stemmedTokens: [],
      casePreservedTokens: [],
      chinesePhrases: [],
      chineseNgrams: [],
      detectedPatternLabels: [],
    };
  }

  const normalizedQuery = trimmed.toLowerCase();

  // Extract compound & atomic Latin/alphanumeric tokens (e.g. Ag/AgCl, dQ/dV, ID/IG, UV-Vis, PLS-1, AM1.5G, qNMR, 3J_HH, [M+Na]+)
  const rawCompoundMatches =
    trimmed.match(/[A-Za-z0-9$\[\]]+(?:[\/\-+.'²³_][A-Za-z0-9+²³\]]+)*/g) ?? [];

  const casePreservedSet = new Set<string>();
  const latinSet = new Set<string>();
  const stemSet = new Set<string>();

  for (const rawTok of rawCompoundMatches) {
    const clean = rawTok.replace(/^[.'\-_/]+|[.'\-_/]+$/g, "");
    if (!clean) continue;
    casePreservedSet.add(clean);

    const lower = clean.toLowerCase();
    if (!ENGLISH_STOP_WORDS.has(lower)) {
      latinSet.add(lower);
      stemSet.add(stemEnglishToken(lower));
    }

    // Split compound hyphen/slash/plus sub-parts (e.g., "ICP-OES" -> "icp", "oes"; "NaH+DMF" -> "nah", "dmf")
    if (/[\/\-+_]/.test(clean)) {
      for (const sub of clean.split(/[\/\-+_]+/)) {
        if (sub.length >= 2) {
          casePreservedSet.add(sub);
          const subLower = sub.toLowerCase();
          if (!ENGLISH_STOP_WORDS.has(subLower)) {
            latinSet.add(subLower);
            stemSet.add(stemEnglishToken(subLower));
          }
        }
      }
    }

    // Split camelCase identifiers (e.g. "xrdScherrerWilliamsonHall" or "qNMR" -> "nmr")
    for (const camelPart of splitCamelCaseIdentifier(clean)) {
      if (!ENGLISH_STOP_WORDS.has(camelPart)) {
        latinSet.add(camelPart);
        stemSet.add(stemEnglishToken(camelPart));
      }
    }
  }

  // Extract Chinese scientific phrases via curated lexicon scan + Forward Maximum Matching
  const chinesePhraseSet = new Set<string>();
  for (const phrase of CHINESE_LEXICON) {
    if (normalizedQuery.includes(phrase)) {
      chinesePhraseSet.add(phrase);
    }
  }

  // Extract CJK contiguous segments for FMM & 2/3-gram fallback coverage
  const cjkRuns = trimmed.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  const chineseNgramSet = new Set<string>();
  for (const run of cjkRuns) {
    // Forward Maximum Matching over each CJK run
    let idx = 0;
    while (idx < run.length) {
      let matchedLen = 0;
      for (let len = Math.min(8, run.length - idx); len >= 2; len--) {
        const candidate = run.slice(idx, idx + len);
        if (CHINESE_STOP_PHRASES.has(candidate)) {
          matchedLen = len;
          break;
        }
        if (CHINESE_LEXICON.includes(candidate)) {
          chinesePhraseSet.add(candidate);
          matchedLen = len;
          break;
        }
      }
      idx += matchedLen > 0 ? matchedLen : 1;
    }

    // Generate clean 2-grams and 3-grams excluding stop-character edges
    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i + n <= run.length; i++) {
        const gram = run.slice(i, i + n);
        if (CHINESE_STOP_PHRASES.has(gram)) continue;
        const firstChar = gram[0] ?? "";
        const lastChar = gram[gram.length - 1] ?? "";
        if (CHINESE_STOP_CHARS.has(firstChar) || CHINESE_STOP_CHARS.has(lastChar)) continue;
        chineseNgramSet.add(gram);
      }
    }
  }

  const detectedPatterns = detectScientificTaskPatterns(trimmed);

  return {
    normalizedQuery,
    latinTokens: Array.from(latinSet),
    stemmedTokens: Array.from(stemSet),
    casePreservedTokens: Array.from(casePreservedSet),
    chinesePhrases: Array.from(chinesePhraseSet),
    chineseNgrams: Array.from(chineseNgramSet),
    detectedPatternLabels: detectedPatterns.map((p) => p.label),
  };
}

function matchesAcronymToken(
  acronym: string,
  latinSet: ReadonlySet<string>,
  caseSet: ReadonlySet<string>,
): { matched: boolean; weight: number } {
  const lower = acronym.toLowerCase();
  const exactCase = caseSet.has(acronym);
  const tokenHit = latinSet.has(lower);

  if (!exactCase && !tokenHit) {
    return { matched: false, weight: 0 };
  }

  // Short 2-character symbols get modest weight unless exact case matches
  if (lower.length <= 2) {
    return { matched: true, weight: exactCase ? 18 : 13 };
  }
  return { matched: true, weight: exactCase ? 26 : 24 };
}

function matchesEnglishTerm(
  term: string,
  normalizedQuery: string,
  latinSet: ReadonlySet<string>,
  stemSet: ReadonlySet<string>,
): { matched: boolean; weight: number } {
  const lowerTerm = term.toLowerCase().trim();
  if (!lowerTerm) return { matched: false, weight: 0 };

  // Compound symbols containing slash, caret, bracket, dollar (e.g., "$/kg", "[m+na]+", "1/x2")
  if (/[$\[\]\/]/.test(lowerTerm) && !/\s/.test(lowerTerm)) {
    if (latinSet.has(lowerTerm) || normalizedQuery.includes(lowerTerm)) {
      return { matched: true, weight: 20 };
    }
    return { matched: false, weight: 0 };
  }

  const words = lowerTerm
    .split(/[\s\-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 0);

  if (words.length === 0) return { matched: false, weight: 0 };

  if (words.length === 1) {
    const word = words[0]!;
    if (latinSet.has(word)) {
      return { matched: true, weight: 14 };
    }
    const stem = stemEnglishToken(word);
    if (stem.length >= 4 && stemSet.has(stem)) {
      return { matched: true, weight: 12 };
    }
    return { matched: false, weight: 0 };
  }

  // Multi-word English scientific phrase: require all constituent non-stop tokens to match
  const significantWords = words.filter((w) => !ENGLISH_STOP_WORDS.has(w) || words.length <= 2);
  if (significantWords.length === 0) return { matched: false, weight: 0 };

  const allPresent = significantWords.every(
    (w) => latinSet.has(w) || (w.length >= 3 && stemSet.has(stemEnglishToken(w))),
  );
  if (!allPresent) return { matched: false, weight: 0 };

  // Bonus if contiguous phrase appears directly in normalized query
  const contiguousRe = words.join("[\\s\\-]+");
  const isAdjacent = new RegExp(contiguousRe, "i").test(normalizedQuery);
  return { matched: true, weight: isAdjacent ? 21 : 16 };
}

function selectRecommendedFunction(
  entry: ScientificEngineEntry,
  profile: EngineIntentProfile | undefined,
  patternFn: string | undefined,
  normalizedQuery: string,
  latinSet: ReadonlySet<string>,
  stemSet: ReadonlySet<string>,
): string {
  // 1. Explicit exported function name mentioned verbatim in query
  for (const fn of entry.exportedFunctions) {
    if (normalizedQuery.includes(fn.toLowerCase())) {
      return fn;
    }
  }

  // 2. Structured task/hazard pattern function recommendation
  if (patternFn && entry.exportedFunctions.includes(patternFn)) {
    return patternFn;
  }

  // 3. Curated sub-function keyword triggers
  if (profile?.subFunctions) {
    let bestFn: string | undefined;
    let bestHits = 0;
    for (const rule of profile.subFunctions) {
      if (!entry.exportedFunctions.includes(rule.fn)) continue;
      let hits = 0;
      for (const kw of rule.keywords) {
        const kwLower = kw.toLowerCase();
        const isChinese = /[\u4e00-\u9fff]/.test(kwLower);
        if (isChinese) {
          if (normalizedQuery.includes(kwLower)) hits += 1;
        } else if (/\s/.test(kwLower) || /[\/\-\\{]/.test(kwLower)) {
          if (normalizedQuery.includes(kwLower)) hits += 1;
        } else if (latinSet.has(kwLower) || stemSet.has(stemEnglishToken(kwLower))) {
          hits += 1;
        }
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestFn = rule.fn;
      }
    }
    if (bestFn) return bestFn;
  }

  return entry.defaultFunction;
}

function buildRecommendationRationaleZh(
  entry: ScientificEngineEntry,
  recommendedFunction: string,
  matchedKeywords: readonly string[],
  patternNotes: readonly string[],
): string {
  const domainLabel = DOMAIN_TITLE_ZH.get(entry.domain) ?? entry.domain;
  const topClues = matchedKeywords.slice(0, 5).join("、");
  const patternPrefix = patternNotes.length > 0 ? `${patternNotes.join("；")}；` : "";
  const fnNote =
    recommendedFunction === entry.defaultFunction
      ? `默认主函数 ${recommendedFunction}`
      : `针对性子函数 ${recommendedFunction}`;
  return `${patternPrefix}命中特征词【${topClues}】，匹配「${domainLabel}」领域的《${entry.titleZh}》，建议调用${fnNote}（${entry.summaryZh}）。`;
}

/**
 * Deterministically scores and recommends scientific engines from `SCIENTIFIC_ENGINE_CATALOG`
 * for any Chinese, English, or mixed natural-language scientific query.
 */
export function recommendScientificEngines(
  query: string,
  options?: RecommendScientificEnginesOptions,
): ScientificEngineRecommendation[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const limit = Math.max(1, Math.floor(options?.limit ?? 5));
  const domainFilter = options?.domain;
  const minScore = options?.minScore ?? 6;

  const tokens = tokenizeScientificQuery(trimmed);
  const latinSet = new Set(tokens.latinTokens);
  const stemSet = new Set(tokens.stemmedTokens);
  const caseSet = new Set(tokens.casePreservedTokens);
  const detectedPatterns = detectScientificTaskPatterns(trimmed);

  const wantsSvg =
    latinSet.has("svg") ||
    /流程图|森林图|漏斗图|火山图|双标图|等高线|能带图|质控图|拉贡图/.test(trimmed);

  const scored: Array<{
    rec: ScientificEngineRecommendation;
    catalogIndex: number;
  }> = [];

  for (let idx = 0; idx < SCIENTIFIC_ENGINE_CATALOG.length; idx++) {
    const entry = SCIENTIFIC_ENGINE_CATALOG[idx]!;
    if (domainFilter && entry.domain !== domainFilter) {
      continue;
    }

    let score = 0;
    let curatedHitCount = 0;
    const matchedKeywords: string[] = [];
    const seenKeywordLower = new Set<string>();
    const patternNotes: string[] = [];
    let patternRecommendedFn: string | undefined;

    const pushKeyword = (kw: string): void => {
      const key = kw.toLowerCase();
      if (!seenKeywordLower.has(key)) {
        seenKeywordLower.add(key);
        matchedKeywords.push(kw);
      }
    };

    // 1. Direct engine ID or exported function match
    if (tokens.normalizedQuery.includes(entry.id.toLowerCase())) {
      score += 60;
      curatedHitCount += 2;
      pushKeyword(entry.id);
    }
    for (const fn of entry.exportedFunctions) {
      if (tokens.normalizedQuery.includes(fn.toLowerCase())) {
        score += 55;
        curatedHitCount += 2;
        pushKeyword(fn);
      }
    }

    // 2. Structured task / hazard / literal pattern boosts
    for (const pat of detectedPatterns) {
      if (pat.engineId === entry.id) {
        score += pat.boost;
        curatedHitCount += 2;
        pushKeyword(pat.label);
        patternNotes.push(pat.noteZh);
        if (pat.recommendedFunction && !patternRecommendedFn) {
          patternRecommendedFn = pat.recommendedFunction;
        }
      }
    }

    // 3. Curated 128-engine bilingual intent profile matching
    const profile = ENGINE_INTENT_PROFILES[entry.id];
    if (profile) {
      let acronymHitsForEngine = 0;
      for (const acr of profile.acronyms) {
        const res = matchesAcronymToken(acr, latinSet, caseSet);
        if (res.matched) {
          acronymHitsForEngine += 1;
          // Slightly taper 2nd+ acronym hits on the same engine while keeping strong signal
          score += acronymHitsForEngine === 1 ? res.weight : Math.round(res.weight * 0.72);
          curatedHitCount += 1;
          pushKeyword(acr);
        }
      }

      for (const termEn of profile.termsEn) {
        const res = matchesEnglishTerm(termEn, tokens.normalizedQuery, latinSet, stemSet);
        if (res.matched) {
          score += res.weight;
          curatedHitCount += 1;
          pushKeyword(termEn);
        }
      }

      for (const termZh of profile.termsZh) {
        if (tokens.normalizedQuery.includes(termZh.toLowerCase())) {
          score += termZh.length >= 4 ? 20 : termZh.length === 3 ? 17 : 13;
          curatedHitCount += 1;
          pushKeyword(termZh);
        }
      }
    }

    // 4. Catalog titleEn / id camelCase word fallback
    const catalogEnglishWords = [
      ...splitCamelCaseIdentifier(entry.id),
      ...(entry.titleEn.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []),
    ];
    const seenCatalogWord = new Set<string>();
    for (const word of catalogEnglishWords) {
      if (ENGLISH_STOP_WORDS.has(word) || word === "svg" || seenCatalogWord.has(word)) continue;
      seenCatalogWord.add(word);
      if (seenKeywordLower.has(word)) continue;
      if (latinSet.has(word) || (word.length >= 4 && stemSet.has(stemEnglishToken(word)))) {
        score += 8;
        curatedHitCount += 1;
        pushKeyword(word);
      }
    }

    // 5. Catalog Chinese phrase & CJK n-gram fallback against titleZh / summaryZh
    let ngramBonus = 0;
    for (const phrase of tokens.chinesePhrases) {
      if (seenKeywordLower.has(phrase)) continue;
      if (entry.titleZh.includes(phrase)) {
        score += phrase.length >= 3 ? 12 : 8;
        curatedHitCount += 1;
        pushKeyword(phrase);
      } else if (entry.summaryZh.includes(phrase)) {
        score += phrase.length >= 3 ? 8 : 5;
        curatedHitCount += 1;
        pushKeyword(phrase);
      }
    }

    for (const gram of tokens.chineseNgrams) {
      if (seenKeywordLower.has(gram) || ngramBonus >= 12) continue;
      if (entry.titleZh.includes(gram)) {
        const add = gram.length === 3 ? 5 : 3;
        ngramBonus += add;
        pushKeyword(gram);
      } else if (entry.summaryZh.includes(gram)) {
        const add = gram.length === 3 ? 3 : 2;
        ngramBonus += add;
        pushKeyword(gram);
      }
    }
    score += Math.min(12, ngramBonus);

    // Require at least one high-confidence lexical/pattern hit unless n-gram match is very strong
    if (curatedHitCount === 0 && ngramBonus < 8) {
      continue;
    }

    // 6. Multi-concept co-occurrence synergy & SVG tie-breaker
    if (curatedHitCount >= 2) {
      score += Math.min(3, curatedHitCount - 1) * 5;
    }
    if (
      wantsSvg &&
      score > 0 &&
      entry.exportedFunctions.some((fn) => /^render.*Svg$/i.test(fn))
    ) {
      score += 5;
      pushKeyword("SVG");
    }

    if (score < minScore || matchedKeywords.length === 0) {
      continue;
    }

    const recommendedFunction = selectRecommendedFunction(
      entry,
      profile,
      patternRecommendedFn,
      tokens.normalizedQuery,
      latinSet,
      stemSet,
    );

    const rationaleZh = buildRecommendationRationaleZh(
      entry,
      recommendedFunction,
      matchedKeywords,
      patternNotes,
    );

    scored.push({
      rec: {
        engineId: entry.id,
        domain: entry.domain,
        titleZh: entry.titleZh,
        titleEn: entry.titleEn,
        recommendedFunction,
        score,
        matchedKeywords,
        rationaleZh,
      },
      catalogIndex: idx,
    });
  }

  scored.sort(
    (a, b) =>
      b.rec.score - a.rec.score ||
      b.rec.matchedKeywords.length - a.rec.matchedKeywords.length ||
      a.catalogIndex - b.catalogIndex,
  );

  return scored.slice(0, limit).map((item) => item.rec);
}
