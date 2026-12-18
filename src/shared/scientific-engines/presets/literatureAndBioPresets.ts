/**
 * Authentic Scientific Sample Presets & Chinese Parameter Hints for Slice 1:
 * - Domain 1: `literature-intel` (16 Literature Intelligence & Bibliometrics engines)
 * - Domain 8: `bio-manuscript` (16 Chemical Biology, Lab Safety & Manuscript Engineering engines)
 *
 * Pure deterministic TypeScript preset specifications compatible with
 * `invokeScientificSuiteEngine` under strict `NodeNext` module resolution.
 */

export interface EnginePresetSpec {
  readonly engineId: string;
  readonly domain: string;
  readonly defaultFunction: string;
  readonly labelZh: string;
  readonly descriptionZh: string;
  readonly args: readonly unknown[];
  readonly parameterHints: ReadonlyArray<{
    readonly name: string;
    readonly labelZh: string;
    readonly unit?: string;
  }>;
}

export const LITERATURE_AND_BIO_PRESETS: readonly EnginePresetSpec[] = [
  // =========================================================================
  // 1. LITERATURE-INTEL (16 Engines)
  // =========================================================================
  {
    engineId: "bradfordLotkaZipf",
    domain: "literature-intel",
    defaultFunction: "analyzeBradfordZones",
    labelZh: "催化领域 15 本期刊 Bradford 核心区三区划分",
    descriptionZh:
      "基于多相与均相催化主题 230 篇代表性文献的期刊载文分布，自动划分核心区、相关区与离散区并计算 Bradford 乘数 k 与 Brookes 对数拟合优度 R²。",
    args: [
      {
        "ACS Catalysis": 48,
        "Journal of Catalysis": 42,
        "Applied Catalysis B: Environment and Energy": 26,
        "Journal of the American Chemical Society": 22,
        "Angewandte Chemie International Edition": 19,
        "Nature Catalysis": 15,
        "Chemical Science": 12,
        ChemCatChem: 10,
        "Catalysis Science & Technology": 9,
        "Green Chemistry": 7,
        "Industrial & Engineering Chemistry Research": 6,
        "Chemical Engineering Journal": 5,
        Fuel: 4,
        "Molecular Catalysis": 3,
        "Catalysis Today": 2,
      },
    ],
    parameterHints: [
      {
        name: "journalCounts",
        labelZh: "期刊名称与载文量统计映射或列表",
        unit: "篇/刊",
      },
    ],
  },
  {
    engineId: "coCitationCoupling",
    domain: "literature-intel",
    defaultFunction: "computeBibliographicCoupling",
    labelZh: "光镍双催化与 CO2 电还原文献耦合模块度聚类",
    descriptionZh:
      "构建 Kessler 文献耦合矩阵，同步输出共引频次、Salton 余弦、Jaccard 与关联强度权重，并用贪心模块度算法自动识别研究社区。",
    args: [
      [
        {
          id: "10.1021/jacs.2c01450",
          title: "Dual Ni/Photoredox C(sp2)-C(sp3) Cross-Coupling via Radical Sorting",
          year: 2022,
          references: ["MacMillan2014", "Molander2014", "Doyle2016", "Fu2017"],
        },
        {
          id: "10.1002/anie.202301120",
          title: "Metallaphotoredox Decarboxylative Arylation in Continuous Microflow",
          year: 2023,
          references: ["MacMillan2014", "Doyle2016", "Noel2020"],
        },
        {
          id: "10.1038/s41929-022-00811-z",
          title: "Copper-Single-Atom Tandem CO2 Electroreduction to Ethylene",
          year: 2022,
          references: ["Hori2008", "Sargent2018", "Jaramillo2019", "Koper2020"],
        },
        {
          id: "10.1039/d3ee00412k",
          title: "Membrane Electrode Assembly Zero-Gap CO2 Electrolyzer Stability",
          year: 2023,
          references: ["Hori2008", "Sargent2018", "Koper2020", "Berlinguette2021"],
        },
      ],
      {
        minRawOverlap: 1,
        clusterWeightMetric: "associationStrength",
        resolution: 1.0,
      },
    ],
    parameterHints: [
      {
        name: "papersWithRefs",
        labelZh: "施引论文条目及其参考文献 ID 集合",
      },
      {
        name: "options.minRawOverlap",
        labelZh: "保留耦合边的最小共享参考文献数",
        unit: "篇",
      },
      {
        name: "options.clusterWeightMetric",
        labelZh: "社区模块度优化权重指标",
      },
    ],
  },
  {
    engineId: "kleinbergBurstDetector",
    domain: "literature-intel",
    defaultFunction: "detectTopicCitationBursts",
    labelZh: "单原子催化与机器学习势函数 2016–2023 突现检测",
    descriptionZh:
      "采用 Kleinberg 双态非齐次泊松自动机与 Viterbi 动态规划，精准定位研究主题引文激增的起止年份与对数似然突现强度。",
    args: [
      {
        "Single-Atom Catalysis": {
          2016: 4,
          2017: 6,
          2018: 8,
          2019: 11,
          2020: 38,
          2021: 52,
          2022: 64,
          2023: 71,
        },
        "Machine-Learning Interatomic Potential": {
          2016: 1,
          2017: 2,
          2018: 3,
          2019: 4,
          2020: 7,
          2021: 26,
          2022: 49,
          2023: 68,
        },
        "Zeolite Cracking": {
          2016: 22,
          2017: 21,
          2018: 23,
          2019: 20,
          2020: 22,
          2021: 21,
          2022: 19,
          2023: 20,
        },
      },
      {
        s: 2.0,
        gamma: 1.0,
        minBurstLength: 2,
      },
    ],
    parameterHints: [
      {
        name: "yearlyTermCounts",
        labelZh: "各研究主题逐年发文或被引频次序列",
        unit: "篇/年",
      },
      {
        name: "opts.s",
        labelZh: "突现状态泊松强度倍增系数 s",
      },
      {
        name: "opts.gamma",
        labelZh: "状态向上跃迁惩罚权重 γ",
      },
    ],
  },
  {
    engineId: "metaAnalysisForestPlot",
    domain: "literature-intel",
    defaultFunction: "runMetaAnalysis",
    labelZh: "氧化物负载钯催化剂活性提升效应定量 Meta 分析",
    descriptionZh:
      "计算逆方差固定效应与 DerSimonian-Laird 随机效应合并估计值、Cochran Q、I² 与 τ² 异质性指标，并自动配套渲染出版级森林图 SVG。",
    args: [
      [
        { label: "Wang et al. 2021 (Pd/CeO2)", effect: 0.42, se: 0.11 },
        { label: "Muller et al. 2022 (Pd/TiO2)", effect: 0.58, se: 0.14 },
        { label: "Chen et al. 2022 (Pd1/CeO2-SAC)", effect: 0.74, se: 0.16 },
        { label: "Sato et al. 2023 (Pd/Al2O3-Ce)", effect: 0.49, se: 0.1 },
        { label: "Patel et al. 2024 (Pd/ZrO2)", effect: 0.36, se: 0.13 },
      ],
      {
        confidenceLevel: 0.95,
        nullEffect: 0,
      },
    ],
    parameterHints: [
      {
        name: "studies",
        labelZh: "纳入研究效应量点估计与标准误列表",
      },
      {
        name: "options.confidenceLevel",
        labelZh: "置信区间覆盖概率 (如 0.95)",
      },
      {
        name: "options.nullEffect",
        labelZh: "无效假设参考效应值",
      },
    ],
  },
  {
    engineId: "funnelEggerBias",
    domain: "literature-intel",
    defaultFunction: "evaluatePublicationBias",
    labelZh: "小样本阳性偏倚 Egger 回归、Begg 秩相关与剪补修正",
    descriptionZh:
      "联合 Egger 加权线性回归截距检验、Begg-Mazumdar 秩相关与 Duval-Tweedie 迭代剪补法评估发表偏倚并估算缺失研究修正效应。",
    args: [
      [
        { label: "Li et al. 2020", effect: 0.31, se: 0.08 },
        { label: "Garcia et al. 2021", effect: 0.35, se: 0.09 },
        { label: "Kim et al. 2021", effect: 0.44, se: 0.12 },
        { label: "Tanaka et al. 2022", effect: 0.62, se: 0.18 },
        { label: "Zhao et al. 2023", effect: 0.85, se: 0.24 },
        { label: "Novak et al. 2024", effect: 1.04, se: 0.31 },
      ],
      {
        alpha: 0.05,
        trimFillEstimator: "L0",
        trimFillSide: "auto",
      },
    ],
    parameterHints: [
      {
        name: "studies",
        labelZh: "各独立研究效应量与标准误数组",
      },
      {
        name: "options.alpha",
        labelZh: "不对称性检验显著性水平 α",
      },
      {
        name: "options.trimFillEstimator",
        labelZh: "Duval-Tweedie 缺失研究数估计器 (L0/R0/Q0)",
      },
    ],
  },
  {
    engineId: "patentClaimIpcParser",
    domain: "literature-intel",
    defaultFunction: "parsePatentClaimsAndIpc",
    labelZh: "贵金属加氢催化剂专利权利要求依赖树与马库什基团解析",
    descriptionZh:
      "解析独立与多项从属权利要求的父子引用树，提取马库什通式取代基成员集合，并对 B01J / C07D / H01M 等 IPC/CPC 号进行技术领域归类。",
    args: [
      "IPC: B01J 23/44; C07D 401/12; H01M 4/92\n1. A heterogeneous catalyst composition comprising a porous CeO2-ZrO2 support and a noble metal M, wherein M is selected from the group consisting of Pd, Pt, Rh, and Ru.\n2. The catalyst composition according to claim 1, wherein the noble metal loading is 0.5 wt% to 5.0 wt%.\n3. A process for selective hydrogenation of heteroaromatic compounds of formula (I) using the catalyst of claim 1 or 2, wherein R1 is independently selected from hydrogen, C1-C6 alkyl, CF3, and methoxy.",
    ],
    parameterHints: [
      {
        name: "text",
        labelZh: "含编号权利要求与 IPC/CPC 分类号的专利文本",
      },
    ],
  },
  {
    engineId: "experimentalReproScorer",
    domain: "literature-intel",
    defaultFunction: "scoreExperimentalReproducibility",
    labelZh: "Suzuki 偶联标准合成步骤 12 维可重复性满分审计",
    descriptionZh:
      "逐项核查反应摩尔规模、投料质量体积、试剂纯度来源、催化剂载量、溶剂等级、温度、时间、惰性气氛、淬灭萃取、柱层析纯化、产率基准与重复误差。",
    args: [
      "To an oven-dried 25 mL Schlenk tube under an argon atmosphere were added 4-bromoanisole (187.0 mg, 1.00 mmol, Sigma-Aldrich, 99%), phenylboronic acid (146.3 mg, 1.20 mmol), Pd(PPh3)4 (23.1 mg, 2.0 mol%), and K2CO3 (276.4 mg, 2.00 mmol) in degassed anhydrous 1,4-dioxane/H2O (4:1 v/v, 5.0 mL). The mixture was stirred at 85 °C for 12 h, cooled to room temperature, quenched with saturated aqueous NH4Cl (10 mL), extracted with EtOAc (3 × 15 mL), dried over anhydrous Na2SO4, and concentrated in vacuo. Purification by flash silica gel column chromatography (hexanes/EtOAc = 20:1) afforded 4-methoxybiphenyl as a white crystalline solid (173.2 mg, 94.0 ± 1.5% isolated yield, n = 3).",
    ],
    parameterHints: [
      {
        name: "paragraph",
        labelZh: "待审计有机合成或材料制备实验操作段落",
      },
    ],
  },
  {
    engineId: "casRegistryValidator",
    domain: "literature-intel",
    defaultFunction: "validateCasNumber",
    labelZh: "阿司匹林 CAS 注册号 50-78-2 模 10 校验位核验",
    descriptionZh:
      "按美国化学文摘社官方右起加权求和模 10 规则严格验证 CAS 号格式与校验位真伪，拦截大模型幻觉编造的伪 CAS 号。",
    args: ["50-78-2"],
    parameterHints: [
      {
        name: "cas",
        labelZh: "待核验 CAS 注册号字符串 (NNNNNNN-NN-R)",
      },
    ],
  },
  {
    engineId: "orcIdCreditMatrix",
    domain: "literature-intel",
    defaultFunction: "parseCreditContributions",
    labelZh: "含 ORCID 校验的 NISO CRediT 14 角色作者贡献矩阵解析",
    descriptionZh:
      "自动校验内嵌 ORCID 标识符 (ISO 7064 Mod 11-2，支持末尾 X)，并将作者贡献声明映射为标准 14 维 NISO CRediT 角色与主导度矩阵。",
    args: [
      "CRediT authorship contribution statement: Lin Chen (0000-0002-1825-0097): Conceptualization (lead), Methodology (lead), Investigation, Writing – original draft. Maya Rao (0000-0002-1694-233X): Formal analysis, Visualization, Validation, Supervision, Funding acquisition, Writing – review & editing.",
    ],
    parameterHints: [
      {
        name: "statement",
        labelZh: "论文作者贡献声明文本 (支持内嵌 ORCID 与角色程度标注)",
      },
    ],
  },
  {
    engineId: "unitDimensionalNormalizer",
    domain: "literature-intel",
    defaultFunction: "convertScientificUnitDetailed",
    labelZh: "DFT 活化能垒 1.25 eV 精确跨量纲换算为 kJ/mol",
    descriptionZh:
      "基于 2019 SI 精确定义常数 (阿伏伽德罗常数 N_A 与基本电荷 e) 和 6 维基本量纲向量，执行量子化学单粒子能与摩尔热化学能高精度换算。",
    args: [1.25, "eV", "kJ/mol"],
    parameterHints: [
      {
        name: "value",
        labelZh: "待转换物理量数值",
      },
      {
        name: "fromUnit",
        labelZh: "源单位符号",
        unit: "如 eV, Ha, bar, Torr",
      },
      {
        name: "toUnit",
        labelZh: "目标单位符号",
        unit: "如 kJ/mol, kcal/mol, MPa",
      },
    ],
  },
  {
    engineId: "acronymGlossaryExtractor",
    domain: "literature-intel",
    defaultFunction: "extractAcronymDefinitions",
    labelZh: "催化表征论文多页缩略语 (MOF/XPS/DFT/DRIFTS) 对齐提取",
    descriptionZh:
      "利用 Schwartz-Hearst 反向字符边界动态规划对齐英文全称与括号缩写，追踪首次定义页码 [p.X] 并检测跨页同缩写异义冲突。",
    args: [
      [
        {
          pageNumber: 1,
          text: "Metal-organic frameworks (MOFs) and X-ray photoelectron spectroscopy (XPS) enable precise active-site elucidation in density functional theory (DFT) guided heterogeneous catalysis.",
        },
        {
          pageNumber: 3,
          text: "Operando diffuse reflectance infrared Fourier transform spectroscopy (DRIFTS) confirmed linear CO adsorption on open metal sites of the MOF catalyst.",
        },
      ],
      {
        normalizePlurals: true,
      },
    ],
    parameterHints: [
      {
        name: "pages",
        labelZh: "含页码标注的论文分页文本数组",
      },
      {
        name: "options.normalizePlurals",
        labelZh: "是否自动合并复数后缀缩略语",
      },
    ],
  },
  {
    engineId: "fundingGrantAuditor",
    domain: "literature-intel",
    defaultFunction: "extractFundingGrants",
    labelZh: "NSFC / 国家重点研发 / NSF 基金号提取与双盲匿名风险审计",
    descriptionZh:
      "结构化提取国内外主流科研资助机构项目编号、解码学部代码，并评估双盲审稿手稿中可反查 PI 身份的泄密风险等级与整改建议。",
    args: [
      "Acknowledgements: This work was financially supported by the National Natural Science Foundation of China (NSFC Grant No. 22173018), the National Key R&D Program of China (2022YFA1503100), and the U.S. National Science Foundation (CHE-2102405).",
      {
        flagBareAgencyDisclosure: true,
      },
    ],
    parameterHints: [
      {
        name: "text",
        labelZh: "论文致谢、资助声明或作者注文本",
      },
      {
        name: "options.flagBareAgencyDisclosure",
        labelZh: "是否标记仅披露国家资助机构名称的地域线索",
      },
    ],
  },
  {
    engineId: "journalAbbrevIso4",
    domain: "literature-intel",
    defaultFunction: "abbreviateJournalIso4",
    labelZh: "JACS 期刊全称转换为 ISO 4 / CASSI 标准缩写",
    descriptionZh:
      "结合 220+ 核心化学材料期刊权威词库与 ISSN LTWA 词根后缀规则，将期刊全称或简称规范化为标准 ISO 4:1997 缩写。",
    args: ["Journal of the American Chemical Society", { stripPeriods: false }],
    parameterHints: [
      {
        name: "title",
        labelZh: "学术期刊全称、缩写或常用别名",
      },
      {
        name: "options.stripPeriods",
        labelZh: "是否省略缩写点号 (PubMed/NLM 样式)",
      },
    ],
  },
  {
    engineId: "latexBibtexUnicode",
    domain: "literature-intel",
    defaultFunction: "latexToUnicodeAcademic",
    labelZh: "BibTeX 变音符、mhchem 配合物分子式与热力学符号转 Unicode",
    descriptionZh:
      "将含欧洲学者姓名变音符、\\ce{...} 化学上下标离子式及内联 LaTeX 希腊数学表达式的题录无损解码为标准 NFC Unicode 文本。",
    args: [
      'M{\\"u}ller & {\\AA}ngstr{\\"o}m: Operando {DFT} Study of \\ce{[Cu(NH3)4]^2+} on \\ce{Fe2O3} ($\\Delta G^{\\ddagger} = 48.5 \\pm 1.2$~kJ/mol)',
    ],
    parameterHints: [
      {
        name: "input",
        labelZh: "含变音符、\\ce{} 分子式及 $...$ 数学公式的 LaTeX/BibTeX 文本",
      },
    ],
  },
  {
    engineId: "citationContextIntent",
    domain: "literature-intel",
    defaultFunction: "classifyCitationContexts",
    labelZh: "催化论文四类施引语境学术意图与评价极性分类",
    descriptionZh:
      "自动分句并识别方括号数字与作者-年份引文标记，将每处施引语境归类为背景综述、实验方法沿用、结果印证支持或对比局限。",
    args: [
      "Heterogeneous single-atom catalysts have attracted broad interest for selective hydrogenation [1, 2]. Catalyst synthesis and pulse CO chemisorption were performed following the protocol established by Zhang et al. (2022). Our observed turnover frequency agrees closely with prior kinetic measurements (Wang et al., 2023). However, conventional nanoparticle catalysts suffer from severe coking above 450 °C [5].",
    ],
    parameterHints: [
      {
        name: "fullText",
        labelZh: "含内嵌参考文献引用标记的学术正文段落",
      },
    ],
  },
  {
    engineId: "prisma2020FlowSvg",
    domain: "literature-intel",
    defaultFunction: "buildPrisma2020FlowCounts",
    labelZh: "PRISMA 2020 四阶段系统综述文献筛选流量守恒核算",
    descriptionZh:
      "严格校验检索识别、去重、题录初筛、全文获取、撤稿与分原因排除、最终纳入定性及定量 Meta 分析各节点的文献数量守恒并支持导出流程图 SVG。",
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
          "Missing catalytic blank control": 65,
          "Incomplete NMR/HRMS characterization": 42,
        },
        studiesIncluded: 38,
        metaAnalysisIncluded: 24,
      },
    ],
    parameterHints: [
      {
        name: "databaseBreakdown",
        labelZh: "各文献数据库检索命中记录数",
        unit: "篇",
      },
      {
        name: "duplicatesRemoved",
        labelZh: "初筛前去重剔除记录数",
        unit: "篇",
      },
      {
        name: "screeningExcluded",
        labelZh: "题录与摘要初筛排除记录数",
        unit: "篇",
      },
      {
        name: "studiesIncluded",
        labelZh: "最终纳入系统综述的研究总数",
        unit: "篇",
      },
    ],
  },

  // =========================================================================
  // 8. BIO-MANUSCRIPT (16 Engines)
  // =========================================================================
  {
    engineId: "doseResponse4PlSynergy",
    domain: "bio-manuscript",
    defaultFunction: "fitDoseResponse4Pl",
    labelZh: "激酶抑制剂细胞存活率四参数 Hill 曲线 (4PL IC50) 拟合",
    descriptionZh:
      "采用多初值阻尼 Gauss-Newton 非线性最小二乘拟合上下渐近平台、相对与绝对 IC50/EC50、Hill 协同斜率及参数渐近标准误。",
    args: [
      [
        { concentration: 0, response: 99.4 },
        { concentration: 0.5, response: 98.1 },
        { concentration: 2, response: 93.2 },
        { concentration: 8, response: 78.5 },
        { concentration: 25, response: 51.8 },
        { concentration: 80, response: 24.1 },
        { concentration: 250, response: 10.6 },
        { concentration: 1000, response: 6.2 },
      ],
      {
        absoluteTargetResponse: 50,
      },
    ],
    parameterHints: [
      {
        name: "points",
        labelZh: "抑制剂浓度梯度与细胞存活率响应序列",
        unit: "nM / %",
      },
      {
        name: "options.absoluteTargetResponse",
        labelZh: "绝对半效浓度对应的目标响应百分比",
        unit: "%",
      },
    ],
  },
  {
    engineId: "itcWisemanBindingIsotherm",
    domain: "bio-manuscript",
    defaultFunction: "fitItcWisemanIsotherm",
    labelZh: "蛋白-配体等温滴定量热 ITC Wiseman 等温线与焓熵拆解",
    descriptionZh:
      "求解单位点结合精确二次 Wiseman 质量作用方程，拟合结合常数 Ka/Kd、化学计量比 n、ΔH、ΔG 与 -TΔS，并审计 Wiseman c 值窗口 (c ≈ 50)。",
    args: [
      {
        macromoleculeConc_M: 5.0e-5,
        temperature_K: 298.15,
        points: [
          { molarRatio: 0.15, dQdXt_kJ: -41.8 },
          { molarRatio: 0.35, dQdXt_kJ: -41.2 },
          { molarRatio: 0.55, dQdXt_kJ: -39.9 },
          { molarRatio: 0.75, dQdXt_kJ: -36.5 },
          { molarRatio: 0.9, dQdXt_kJ: -29.8 },
          { molarRatio: 1.0, dQdXt_kJ: -21.6 },
          { molarRatio: 1.1, dQdXt_kJ: -13.5 },
          { molarRatio: 1.25, dQdXt_kJ: -6.4 },
          { molarRatio: 1.5, dQdXt_kJ: -2.6 },
          { molarRatio: 1.8, dQdXt_kJ: -1.4 },
          { molarRatio: 2.1, dQdXt_kJ: -1.0 },
          { molarRatio: 2.4, dQdXt_kJ: -0.9 },
        ],
      },
    ],
    parameterHints: [
      {
        name: "macromoleculeConc_M",
        labelZh: "量热池靶标蛋白初始摩尔浓度 [M]₀",
        unit: "mol/L",
      },
      {
        name: "temperature_K",
        labelZh: "等温滴定热力学温度 T",
        unit: "K",
      },
      {
        name: "points",
        labelZh: "配体/大分子摩尔比 X_r 与单针积分结合热 dQ/dX_t",
        unit: "kJ/mol",
      },
    ],
  },
  {
    engineId: "peptideByFragmentIon",
    domain: "bio-manuscript",
    defaultFunction: "analyzePeptideByFragmentIons",
    labelZh: "翻译后修饰脑啡肽类似物等电点 pI 与 MS/MS b/y 碎片阶梯",
    descriptionZh:
      "支持端基乙酰化/酰胺化与 Cys 烷基化修饰，精确计算多肽单同位素质量、pI、280 nm 消光系数、GRAVY 疏水性及 1+/2+ 价 b/y 串联质谱碎片表。",
    args: [
      "Ac-YGGFLC(Cam)R-NH2",
      {
        pKaScale: "emboss",
        referencePh: 7.4,
      },
    ],
    parameterHints: [
      {
        name: "sequence",
        labelZh: "含端基与侧链修饰标记的多肽单字母序列",
      },
      {
        name: "options.pKaScale",
        labelZh: "氨基酸侧链电离常数标度 (emboss/lehninger/bjellqvist)",
      },
      {
        name: "options.referencePh",
        labelZh: "净电荷计算参考缓冲液 pH",
      },
    ],
  },
  {
    engineId: "oligoNearestNeighborPcr",
    domain: "bio-manuscript",
    defaultFunction: "calculatePrimerTmAndAudit",
    labelZh: "20-nt PCR 引物 SantaLucia/Owczarzy 盐校正 Tm 与二级结构筛查",
    descriptionZh:
      "计入 Mg²⁺-dNTP 螯合平衡的 Owczarzy 双盐修正计算解链温度 Tm，同步审计 3' 端 GC 夹稳定性、自二聚体回文风险与茎环发夹 ΔG37。",
    args: [
      "CGTACCTGATGCAGTCATGC",
      {
        oligoConcNanomolar: 250,
        naMillimolar: 50,
        mgMillimolar: 1.5,
        dntpMillimolar: 0.8,
        saltCorrection: "owczarzy2008",
      },
    ],
    parameterHints: [
      {
        name: "rawSequence",
        labelZh: "5'→3' 单链 DNA 引物序列",
      },
      {
        name: "options.oligoConcNanomolar",
        labelZh: "引物工作浓度",
        unit: "nM",
      },
      {
        name: "options.naMillimolar",
        labelZh: "一价 Na⁺/K⁺ 离子浓度",
        unit: "mM",
      },
      {
        name: "options.mgMillimolar",
        labelZh: "二价 Mg²⁺ 总浓度",
        unit: "mM",
      },
      {
        name: "options.dntpMillimolar",
        labelZh: "四种 dNTP 总浓度",
        unit: "mM",
      },
    ],
  },
  {
    engineId: "msNeutralLossAdductMatrix",
    domain: "bio-manuscript",
    defaultFunction: "analyzeMsNeutralLossAdductNetwork",
    labelZh: "Boc 保护苯丙氨醇 ESI+ 加合离子解卷积与级联脱保护中性丢失网络",
    descriptionZh:
      "由 [M+H]⁺、[M+NH4]⁺、[M+Na]⁺、[M+K]⁺ 质量差自动锁定中性单同位素分子量 (251.1521 Da)，并构建 -C4H8 / -Boc / -H2O 裂解路径图。",
    args: [
      {
        polarity: "positive",
        tolerancePpm: 5.0,
        peaks: [
          { mz: 290.115301, intensity: 18000, label: "[M+K]+" },
          { mz: 274.141364, intensity: 64000, label: "[M+Na]+" },
          { mz: 269.185969, intensity: 29000, label: "[M+NH4]+" },
          { mz: 252.15942, intensity: 100000, label: "[M+H]+" },
          { mz: 196.09682, intensity: 72000, label: "[M+H-C4H8]+" },
          { mz: 152.106991, intensity: 85000, label: "[M+H-Boc]+" },
          { mz: 134.096426, intensity: 41000, label: "[M+H-Boc-H2O]+" },
        ],
      },
    ],
    parameterHints: [
      {
        name: "peaks",
        labelZh: "实测高分辨质谱峰数组 (mz, intensity)",
        unit: "m/z",
      },
      {
        name: "polarity",
        labelZh: "质谱电离极性模式 (positive/negative/ei)",
      },
      {
        name: "tolerancePpm",
        labelZh: "精确质量匹配容差上限",
        unit: "ppm",
      },
    ],
  },
  {
    engineId: "kendrickMassDefectPolymer",
    domain: "bio-manuscript",
    defaultFunction: "analyzeKendrickPolymerSeries",
    labelZh: "聚乙二醇 PEG [HO-(C2H4O)n-H+Na]⁺ Kendrick 质量亏损同系物聚类",
    descriptionZh:
      "按环氧乙烷重复单元 (C2H4O = 44.0262 Da) 重标度高分辨质谱，提取水平同系物链，反推羟基端基质量 (18.01 Da)、Mn/Mw/PDI 并生成 KMD 气泡图 SVG。",
    args: [
      [
        { mz: 305.157074, intensity: 32000, label: "PEG6+Na" },
        { mz: 349.183289, intensity: 68000, label: "PEG7+Na" },
        { mz: 393.209503, intensity: 100000, label: "PEG8+Na" },
        { mz: 437.235718, intensity: 91000, label: "PEG9+Na" },
        { mz: 481.261933, intensity: 54000, label: "PEG10+Na" },
        { mz: 525.288148, intensity: 25000, label: "PEG11+Na" },
      ],
      {
        baseUnit: "C2H4O",
        adductMass: 22.989221,
        kmdTolerancePpt: 5.0,
        minSeriesLength: 3,
      },
    ],
    parameterHints: [
      {
        name: "peaks",
        labelZh: "聚合物高分辨质谱离子峰列表",
        unit: "m/z",
      },
      {
        name: "options.baseUnit",
        labelZh: "聚合物重复单体化学式或预设键 (如 C2H4O, CH2, CF2)",
      },
      {
        name: "options.adductMass",
        labelZh: "电离加合离子扣除质量 (如 Na⁺ 为 22.9892)",
        unit: "Da",
      },
      {
        name: "options.kmdTolerancePpt",
        labelZh: "Kendrick 质量亏损成簇容差",
        unit: "ppt",
      },
    ],
  },
  {
    engineId: "acsExperimentalProseFormatter",
    domain: "bio-manuscript",
    defaultFunction: "formatExperimentalParagraph",
    labelZh: "4-甲氧基联苯 (3a) J. Org. Chem. / RSC 标准表征段落生成与 HRMS 审计",
    descriptionZh:
      "零编造将合成收率、熔点、Rf、¹H/¹³C NMR、ATR-IR 及扣除电子静止质量的精确 HRMS 排版为可直接投稿的纯文本与 LaTeX 段落，并核验 ≤5 ppm 合规性。",
    args: [
      {
        titleCompound: "4-Methoxybiphenyl",
        compoundLabel: "3a",
        molecularFormula: "C13H12O",
        physicalState: "solid",
        scale: {
          mmol: 0.5,
          reagentName: "4-bromoanisole",
        },
        purification: {
          method: "flash column chromatography",
          stationaryPhase: "silica gel",
          eluent: "hexanes/EtOAc = 20:1",
        },
        rf: {
          value: 0.45,
          eluent: "hexanes/EtOAc 20:1",
        },
        appearance: "white crystalline solid",
        yield: {
          massMg: 84.7,
          percent: 92,
        },
        mp: {
          lowC: 89,
          highC: 90,
        },
        h1Nmr: {
          frequencyMhz: 400,
          solvent: "CDCl3",
          peaks: [
            { shift: 7.55, multiplicity: "d", jHz: [8.0], integration: 2, assignment: "ArH" },
            { shift: 7.53, multiplicity: "d", jHz: [8.8], integration: 2, assignment: "ArH" },
            { shift: 7.42, multiplicity: "t", jHz: [7.6], integration: 2, assignment: "ArH" },
            { shift: 7.31, multiplicity: "t", jHz: [7.4], integration: 1, assignment: "ArH" },
            { shift: 6.98, multiplicity: "d", jHz: [8.8], integration: 2, assignment: "ArH" },
            { shift: 3.86, multiplicity: "s", integration: 3, assignment: "OCH3" },
          ],
        },
        c13Nmr: {
          frequencyMhz: 101,
          solvent: "CDCl3",
          peaks: [159.2, 140.8, 133.8, 128.7, 128.2, 126.8, 126.7, 114.2, 55.4],
        },
        ir: {
          technique: "ATR",
          bandsCm1: [1606, 1521, 1487, 1248, 1036, 833, 760],
        },
        hrms: {
          ionization: "ESI-TOF",
          adduct: "[M+H]+",
          molecularFormula: "C13H12O",
          calcdMz: 185.0961,
          foundMz: 185.0963,
        },
      },
    ],
    parameterHints: [
      {
        name: "titleCompound",
        labelZh: "目标产物系统命名",
      },
      {
        name: "molecularFormula",
        labelZh: "中性化合物分子式",
      },
      {
        name: "yield",
        labelZh: "分离产物质量与摩尔收率",
        unit: "mg / %",
      },
      {
        name: "h1Nmr",
        labelZh: "核磁共振氢谱频率、氘代溶剂与裂分峰表",
        unit: "MHz / ppm",
      },
      {
        name: "hrms",
        labelZh: "高分辨质谱加合离子理论与实测 m/z",
        unit: "m/z",
      },
    ],
  },
  {
    engineId: "publicationTableBooktabsExporter",
    domain: "bio-manuscript",
    defaultFunction: "exportPublicationTable",
    labelZh: "钯催化条件筛选学术三线表一键导出 (LaTeX booktabs / Word / GFM)",
    descriptionZh:
      "自动识别化学式上下标、对齐均值 ± 不确定度小数位、高亮每列最优产率与 ee% 指标，同步输出 LaTeX booktabs、Word 三线表 HTML 与 Markdown。",
    args: [
      {
        tableNumber: 1,
        caption: "Optimization of Pd-Catalyzed Cross-Coupling Conditions",
        label: "tab:optimization",
        columns: [
          { key: "entry", header: "Entry", align: "center" },
          { key: "catalyst", header: "Catalyst", isFormula: true },
          { key: "solvent", header: "Solvent", isFormula: true },
          { key: "yield", header: "Yield", unit: "%", decimals: 1, highlightBest: "max" },
          { key: "ee", header: "ee", unit: "%", decimals: 1, highlightBest: "max" },
        ],
        rows: [
          { entry: 1, catalyst: "Pd(PPh3)4", solvent: "THF", yield: "64.2 ± 1.8", ee: 82.0 },
          { entry: 2, catalyst: "Pd(OAc)2", solvent: "CH3CN", yield: "78.5 ± 1.4", ee: 88.5 },
          {
            cells: {
              entry: 3,
              catalyst: "Pd2(dba)3",
              solvent: "PhMe",
              yield: { value: 95.4, uncertainty: 1.1, footnotes: ["a"] },
              ee: 97.2,
            },
          },
        ],
        footnotes: {
          a: "Reaction performed on 1.0 mmol scale at 80 °C for 12 h (isolated yield, mean ± SD of 3 runs).",
        },
      },
    ],
    parameterHints: [
      {
        name: "caption",
        labelZh: "论文三线表标题说明",
      },
      {
        name: "columns",
        labelZh: "表头列定义、单位及最优指标加粗规则",
      },
      {
        name: "rows",
        labelZh: "筛选实验条件与带误差指标数据行",
      },
      {
        name: "footnotes",
        labelZh: "上标表注文本映射 (a, b, c...)",
      },
    ],
  },
  {
    engineId: "manuscriptCrossRefAuditor",
    domain: "bio-manuscript",
    defaultFunction: "auditManuscriptCrossRefs",
    labelZh: "论文正文与支撑材料图/表/反应式/化合物编号连续性审计",
    descriptionZh:
      "全文扫描 Figure、Table、Scheme、SI 图表与加粗化合物编号 (**1a**, **1b**)，检查跳号、首次引用乱序、缺题注或未被引用的悬浮图表。",
    args: [
      "Optimization of ligand bite angle in Scheme 1 enabled synthesis of biaryl **1a** and fluorinated analogue **1b** (Table 1). Kinetic time-course profiles are plotted in Figure 1 and Supporting Information Figure S1.\n\nScheme 1. Palladium-catalyzed cross-coupling route to biaryls **1a** and **1b**.\nTable 1. Ligand screening and isolated yields.\nFigure 1. Reaction profile and VTNA overlay at 80 °C.\nFigure S1. Operando FTIR monitoring of catalyst resting state.",
    ],
    parameterHints: [
      {
        name: "manuscript",
        labelZh: "待核查交叉引用编号的 Markdown 或 LaTeX 手稿全文",
      },
    ],
  },
  {
    engineId: "ghsChemicalIncompatibilityMatrix",
    domain: "bio-manuscript",
    defaultFunction: "auditReactionOrWasteMixture",
    labelZh: "NaH + DMF + THF 反应体系热失控禁忌拦截与安全淬灭审计",
    descriptionZh:
      "基于 Bretherick 事故判据与 EPA 18 类反应性危险组矩阵，拦截氢化钠/DMF 自催化热爆炸风险、过氧醚类浓缩隐患并生成低温惰性淬灭与分桶规程。",
    args: [["NaH", "DMF", "THF"]],
    parameterHints: [
      {
        name: "reagentInputs",
        labelZh: "拟混合投料或同桶收集的化学试剂/溶剂名称列表",
      },
    ],
  },
  {
    engineId: "centrifugeRotorRcfKFactor",
    domain: "bio-manuscript",
    defaultFunction: "computeRotorKinematics",
    labelZh: "Beckman SW 41 Ti 水平转子 35000 RPM 相对离心力与 k-Factor 核算",
    descriptionZh:
      "由转子最小/最大旋转半径与转速精确计算液面至管底 RCF (×g) 梯度、角速度与转子清除因子 k-Factor，评估超速离心颗粒完全沉降性能。",
    args: [
      {
        rotor: {
          name: "Beckman Coulter SW 41 Ti (6 × 13.2 mL Swinging-Bucket)",
          rotorType: "swinging_bucket",
          rMinCm: 6.67,
          rMaxCm: 15.31,
          rAvgCm: 10.99,
          maxRpm: 41000,
        },
        rpm: 35000,
        fillFraction: 1.0,
      },
    ],
    parameterHints: [
      {
        name: "rotor.rMinCm",
        labelZh: "转子满管液面最小旋转半径 r_min",
        unit: "cm",
      },
      {
        name: "rotor.rMaxCm",
        labelZh: "转子管底最大旋转半径 r_max",
        unit: "cm",
      },
      {
        name: "rpm",
        labelZh: "离心机设定工作转速",
        unit: "RPM",
      },
      {
        name: "fillFraction",
        labelZh: "离心管液柱填充比例 (0~1)",
      },
    ],
  },
  {
    engineId: "electrosynthesisFaradayScale",
    domain: "bio-manuscript",
    defaultFunction: "planElectrosynthesisFaraday",
    labelZh: "0.5 mmol 双电子有机阳极氧化恒流电解时长与支持电解质配制规划",
    descriptionZh:
      "按 2.2 F/mol 目标电子当量与 10 mA 恒定电流精确计算理论库仑电量、电解持续时长、电极表观电流密度 (mA/cm²) 及 0.10 M Bu4NPF6 称量质量。",
    args: [
      {
        substrateMmol: 0.5,
        electronsPerMolecule: 2,
        chargeEquivalentsFPerMol: 2.2,
        appliedCurrentMa: 10,
        electrodeAreaCm2: 2.0,
        reactionVolumeMl: 5.0,
        supportingElectrolyte: {
          electrolyte: "Bu4NPF6",
          concentrationM: 0.1,
          purityPercent: 99,
        },
        averageCellVoltageV: 3.2,
      },
    ],
    parameterHints: [
      {
        name: "substrateMmol",
        labelZh: "限制性反应底物摩尔量",
        unit: "mmol",
      },
      {
        name: "electronsPerMolecule",
        labelZh: "每分子底物转移电子化学计量数 z",
        unit: "e⁻",
      },
      {
        name: "chargeEquivalentsFPerMol",
        labelZh: "设定通电法拉第当量",
        unit: "F/mol",
      },
      {
        name: "appliedCurrentMa",
        labelZh: "恒流源输出电流",
        unit: "mA",
      },
      {
        name: "electrodeAreaCm2",
        labelZh: "工作电极浸液几何面积",
        unit: "cm²",
      },
      {
        name: "reactionVolumeMl",
        labelZh: "反应电解液总体积",
        unit: "mL",
      },
    ],
  },
  {
    engineId: "photoreactorBeerLambertFlux",
    domain: "bio-manuscript",
    defaultFunction: "planPhotoreactorScaleUp",
    labelZh: "450 nm 铱光催化剂微通道连续流透光深度诊断与光子当量放大",
    descriptionZh:
      "核算 Beer-Lambert 90%/99% 光穿透深度与暗区饥饿比例，结合 LED 耦合光功率与反应量子产率规划 1.6 mm PFA 微流控盘管最佳流速、停留时间与产能。",
    args: [
      {
        wavelengthNm: 450,
        epsilonMolarCm: 2400,
        chromophoreConcentrationM: 0.002,
        pathLengthCm: 0.16,
        reactionVolumeMl: 50,
        substrateConcentrationM: 0.1,
        quantumYield: 0.35,
        targetConversionFraction: 0.95,
        opticalPowerW: 18,
        opticalCouplingEfficiency: 0.65,
        reactorType: "microflow-tubing",
        illuminationGeometry: "radial-symmetric",
        irradiatedFlowVolumeMl: 10,
        productMolarMassGPerMol: 242.3,
        expectedChemicalYieldFraction: 0.9,
      },
    ],
    parameterHints: [
      {
        name: "wavelengthNm",
        labelZh: "单色 LED 峰值照射波长 λ",
        unit: "nm",
      },
      {
        name: "epsilonMolarCm",
        labelZh: "光敏剂在该波长下的摩尔消光系数 ε",
        unit: "M⁻¹·cm⁻¹",
      },
      {
        name: "chromophoreConcentrationM",
        labelZh: "光催化剂摩尔浓度",
        unit: "mol/L",
      },
      {
        name: "pathLengthCm",
        labelZh: "反应器光程或微通道管内径 L",
        unit: "cm",
      },
      {
        name: "opticalPowerW",
        labelZh: "光源总辐射光功率",
        unit: "W",
      },
      {
        name: "quantumYield",
        labelZh: "表观光化学量子产率 Φ",
        unit: "mol/einstein",
      },
    ],
  },
  {
    engineId: "earlyStageCatalystTeaCarbon",
    domain: "bio-manuscript",
    defaultFunction: "evaluateEarlyStageCatalystTeaCarbon",
    labelZh: "钯催化联苯医药中间体早期技术经济分析 (TEA) 与碳足迹评估",
    descriptionZh:
      "综合核算原料单耗成本、贵金属回收精炼损失后的催化剂成本占比 ($/kg)、满足 35% 目标毛利率的最低可行 TON、Sheldon E-Factor 及溶剂能耗 kg CO2e/kg。",
    args: [
      {
        processTitle: "Pd-Catalyzed Suzuki-Miyaura Biaryl Intermediate Synthesis",
        reactants: [
          {
            name: "4-Chloroanisole",
            molecularWeightGPerMol: 142.58,
            priceUsdPerKg: 14.5,
            stoichiometricCoeff: 1,
          },
          {
            name: "Phenylboronic acid",
            molecularWeightGPerMol: 121.93,
            priceUsdPerKg: 38.0,
            stoichiometricCoeff: 1,
            excessPercent: 10,
          },
          {
            name: "Potassium carbonate",
            molecularWeightGPerMol: 138.21,
            priceUsdPerKg: 2.4,
            stoichiometricCoeff: 1.5,
          },
        ],
        product: {
          name: "4-Methoxybiphenyl",
          molecularWeightGPerMol: 184.24,
          isolatedYieldPercent: 92,
          sellingPriceUsdPerKg: 165.0,
        },
        catalyst: {
          metal: "Pd",
          loadingMolPercent: 0.1,
          recycleFraction: 0.85,
          refiningLossPercent: 4.0,
        },
        solvents: [
          {
            name: "2-MeTHF",
            massKgPerKgProduct: 6.5,
            recycleFraction: 0.85,
            priceUsdPerKg: 6.2,
          },
          {
            name: "Water",
            massKgPerKgProduct: 4.0,
            isWater: true,
          },
        ],
        energy: {
          electricityKwhPerKgProduct: 1.8,
          thermalEnergyMjPerKgProduct: 5.4,
          gridPreset: "eu_average",
        },
        targetGrossMarginRatio: 0.35,
      },
    ],
    parameterHints: [
      {
        name: "reactants",
        labelZh: "反应底物分子量、采购单价与过量百分比",
        unit: "USD/kg",
      },
      {
        name: "product",
        labelZh: "目标产物分子量、分离收率与市场参考售价",
        unit: "% / USD·kg⁻¹",
      },
      {
        name: "catalyst.loadingMolPercent",
        labelZh: "催化金属投料摩尔分数",
        unit: "mol%",
      },
      {
        name: "catalyst.recycleFraction",
        labelZh: "催化剂单批回收套用比例 (0~1)",
      },
      {
        name: "solvents",
        labelZh: "工艺溶剂质量单耗与精馏回收率",
        unit: "kg/kg 产物",
      },
    ],
  },
  {
    engineId: "bibliographyPreprintUpgrader",
    domain: "bio-manuscript",
    defaultFunction: "deduplicateAndUpgradeLibrary",
    labelZh: "ChemRxiv 预印本自动匹配升级 Nature Catalysis 正式版并保留本地附件",
    descriptionZh:
      "基于标题与作者相似度及发表年份窗口将预印本升级为同行评审期刊正式题录，100% 无损保留本地 PDF 路径、科研标签、阅读笔记与旧引用键别名。",
    args: [
      [
        {
          id: "chen2023chemrxiv",
          sourceFormat: "bibtex",
          entryType: "unpublished",
          title:
            "Operando XAS Elucidation of Dynamic Cu-N4 Single-Atom Sites in CO2 Electroreduction",
          authors: ["Chen, Lin", "Wang, Hao", "Müller, Stefan"],
          year: 2023,
          doi: "10.26434/chemrxiv-2023-abc12",
          preprintServer: "ChemRxiv",
          pdfPaths: ["library/pdfs/chen2023_cu_n4_preprint.pdf"],
          tags: ["CO2RR", "Operando-XAS", "Single-Atom"],
          notes: ["Key adsorption free energy benchmark on page 4"],
        },
        {
          id: "chen2024natcatal",
          sourceFormat: "bibtex",
          entryType: "article",
          title:
            "Operando XAS elucidation of dynamic Cu–N4 single-atom sites in CO2 electroreduction",
          authors: ["Chen, Lin", "Wang, Hao", "Müller, Stefan"],
          year: 2024,
          journal: "Nature Catalysis",
          volume: "7",
          pages: "214-226",
          doi: "10.1038/s41929-024-01102-x",
          pdfPaths: [],
          tags: ["Published"],
          notes: [],
        },
      ],
      {
        citeKeyStrategy: "prefer-journal",
      },
    ],
    parameterHints: [
      {
        name: "entries",
        labelZh: "待去重升级的参考文献条目集合",
      },
      {
        name: "options.citeKeyStrategy",
        labelZh: "合并后主引用键命名策略 (prefer-journal / preserve-preprint)",
      },
    ],
  },
  {
    engineId: "colorimetricMicroplateAssay",
    domain: "bio-manuscript",
    defaultFunction: "quantifyMicroplateAssay",
    labelZh: "96 孔酶标仪 BCA 蛋白定量 (562 nm) 标准曲线拟合与稀释样回算",
    descriptionZh:
      "自动扣除空白复孔均值、拟合 BSA 标准曲线并计算 ICH LOD/LOQ，同时质控复孔变异系数 CV% > 15% 与吸光度饱和异常，回算各未知酶液真实蛋白浓度。",
    args: [
      {
        assayType: "BCA",
        blankWells: [
          { wellId: "A1", signal: 0.082 },
          { wellId: "A2", signal: 0.085 },
          { wellId: "A3", signal: 0.083 },
        ],
        standards: [
          {
            concentration: 125,
            label: "BSA 125 ug/mL",
            wells: [
              { wellId: "B1", signal: 0.212 },
              { wellId: "B2", signal: 0.216 },
            ],
          },
          {
            concentration: 250,
            label: "BSA 250 ug/mL",
            wells: [
              { wellId: "C1", signal: 0.342 },
              { wellId: "C2", signal: 0.338 },
            ],
          },
          {
            concentration: 500,
            label: "BSA 500 ug/mL",
            wells: [
              { wellId: "D1", signal: 0.598 },
              { wellId: "D2", signal: 0.604 },
            ],
          },
          {
            concentration: 1000,
            label: "BSA 1000 ug/mL",
            wells: [
              { wellId: "E1", signal: 1.115 },
              { wellId: "E2", signal: 1.109 },
            ],
          },
        ],
        samples: [
          {
            sampleId: "Enzyme_Lysate_Frac1",
            dilutionFactor: 5,
            wells: [
              { wellId: "F1", signal: 0.468 },
              { wellId: "F2", signal: 0.474 },
              { wellId: "F3", signal: 0.471 },
            ],
          },
          {
            sampleId: "Purified_P450_Eluate",
            dilutionFactor: 2,
            wells: [
              { wellId: "G1", signal: 0.724 },
              { wellId: "G2", signal: 0.718 },
              { wellId: "G3", signal: 0.721 },
            ],
          },
        ],
        options: {
          curveModel: "linear",
          concentrationUnit: "ug/mL",
        },
      },
    ],
    parameterHints: [
      {
        name: "assayType",
        labelZh: "微孔板比色/荧光定量方法预设 (BCA/Bradford/DNS/DPPH)",
      },
      {
        name: "blankWells",
        labelZh: "试剂空白复孔坐标与原始读数",
        unit: "OD",
      },
      {
        name: "standards",
        labelZh: "标准品浓度梯度及复孔读数列表",
        unit: "μg/mL / OD",
      },
      {
        name: "samples",
        labelZh: "未知样品复孔读数及预稀释倍数",
      },
      {
        name: "options.curveModel",
        labelZh: "标准曲线拟合方程类型 (linear/quadratic/4pl)",
      },
    ],
  },
];
