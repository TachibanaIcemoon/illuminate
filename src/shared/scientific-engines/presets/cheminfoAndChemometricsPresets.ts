/**
 * Authentic Scientific Sample Presets & Chinese Parameter Hints
 * for `cheminfo` (16 engines) and `chemometrics` (16 engines).
 *
 * Every preset provides deterministic, JSON-serializable positional `args`
 * aligned with `SCIENTIFIC_ENGINE_CATALOG` and `invokeScientificSuiteEngine`.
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

export const CHEMINFO_AND_CHEMOMETRICS_PRESETS: readonly EnginePresetSpec[] = [
  // ==================== 1. CHEMINFO (16) ====================
  {
    engineId: "smilesMolecularGraph",
    domain: "cheminfo",
    defaultFunction: "parseSmilesMolecularGraph",
    labelZh: "环丙沙星氟喹诺酮多环体系 OpenSMILES 分子图与化合价审计",
    descriptionZh:
      "解析含稠合芳杂环、环丙基与哌嗪多环闭合的环丙沙星（C17H18FN3O3）SMILES，输出 Kekulé 键级、隐式氢计数、Hill 分子式与闭壳层化合价合规校验。",
    args: [
      "O=C(O)c1cn(C2CC2)c2cc(N3CCNCC3)c(F)cc2c1=O",
      { allowRadicals: false },
    ],
    parameterHints: [
      { name: "smilesInput", labelZh: "OpenSMILES 分子结构式" },
      { name: "options.allowRadicals", labelZh: "允许自由基或卡宾低价态" },
    ],
  },
  {
    engineId: "unsaturationDbeMassPct",
    domain: "cheminfo",
    defaultFunction: "analyzeFormulaDbeMassPct",
    labelZh: "一水合咖啡因不饱和度 DBE、氮规则奇偶性与元素质量分数核算",
    descriptionZh:
      "对结晶水合物 C8H10N4O2·H2O 计算不饱和度（DBE = 6）、单同位素精确质量、IUPAC 摩尔质量、质谱氮规则奇偶性及 CHNO 理论元素质量百分含量。",
    args: ["C8H10N4O2·H2O"],
    parameterHints: [
      { name: "formula", labelZh: "化学分子式（支持结晶水合物、成盐与同位素）" },
    ],
  },
  {
    engineId: "admeLipinskiTpsaLogp",
    domain: "cheminfo",
    defaultFunction: "evaluateAdmeFromSmiles",
    labelZh: "塞来昔布（Celecoxib）Lipinski 类药五原则、Ertl TPSA、cLogP 与 QED 评估",
    descriptionZh:
      "基于吡唑芳基磺胺 COX-2 抑制剂塞来昔布 SMILES 定量评估氢键供/受体、可旋转键、拓扑极性表面积 TPSA、Wildman-Crippen cLogP 及 Bickerton 加权 QED 类药性指数。",
    args: [
      "Cc1ccc(-c2cc(C(F)(F)F)nn2-c2ccc(S(N)(=O)=O)cc2)cc1",
      { desalt: true, includeSulfurPhosphorusInTpsa: false },
    ],
    parameterHints: [
      { name: "smiles", labelZh: "候选药物分子 SMILES" },
      { name: "options.desalt", labelZh: "自动剥离成盐抗衡离子" },
      {
        name: "options.includeSulfurPhosphorusInTpsa",
        labelZh: "TPSA 计入硫/磷原子极性碎片",
      },
    ],
  },
  {
    engineId: "morganTanimotoSimilarity",
    domain: "cheminfo",
    defaultFunction: "computeSimilarityMatrix",
    labelZh: "非甾体抗炎药芳基丙酸/水杨酸骨架 ECFP4 (1024-bit) Tanimoto 相似度矩阵",
    descriptionZh:
      "提取阿司匹林、水杨酸、布洛芬与萘普生的半径 r=2 圆形拓扑指纹（1024 bit），构建成对 Tanimoto 与 Dice 分子相似系数矩阵。",
    args: [
      [
        { id: "Aspirin", smiles: "CC(=O)Oc1ccccc1C(=O)O" },
        { id: "SalicylicAcid", smiles: "Oc1ccccc1C(=O)O" },
        { id: "Ibuprofen", smiles: "CC(C)Cc1ccc(C(C)C(=O)O)cc1" },
        { id: "Naproxen", smiles: "COc1ccc2cc(C(C)C(=O)O)ccc2c1" },
      ],
      { radius: 2, nBits: 1024 },
    ],
    parameterHints: [
      { name: "inputs", labelZh: "待比对化合物列表（ID 与 SMILES）" },
      { name: "options.radius", labelZh: "Morgan 圆形邻域半径（r=2 对应 ECFP4）" },
      { name: "options.nBits", labelZh: "折叠位向量长度", unit: "bit" },
    ],
  },
  {
    engineId: "bufferHendersonSpeciation",
    domain: "cheminfo",
    defaultFunction: "prepareBufferRecipe",
    labelZh: "1× 等渗 PBS 磷酸盐缓冲液（pH 7.40, 25 °C）Davies 活度校正配制称量单",
    descriptionZh:
      "计入 137 mM NaCl + 2.7 mM KCl 背景离子强度与 Davies 活度系数修正表观 pKa'，输出 1.0 L pH 7.40 PBS 的干粉称量质量、母液移取体积及 Van Slyke 缓冲容量。",
    args: [
      {
        bufferId: "phosphate-pbs",
        targetPh: 7.4,
        totalConcentrationM: 0.01,
        finalVolumeMl: 1000,
        temperatureC: 25,
        includePbsSalts: true,
        ionicStrengthModel: "davies",
      },
    ],
    parameterHints: [
      { name: "bufferId", labelZh: "缓冲体系名称或目录 ID" },
      { name: "targetPh", labelZh: "目标实测 pH 值" },
      { name: "totalConcentrationM", labelZh: "缓冲总摩尔浓度", unit: "mol/L" },
      { name: "finalVolumeMl", labelZh: "配制定容终体积", unit: "mL" },
      { name: "temperatureC", labelZh: "实验工作温度", unit: "°C" },
      { name: "includePbsSalts", labelZh: "加入等渗 NaCl/KCl 生理盐" },
    ],
  },
  {
    engineId: "hansenSolubilityBlend",
    domain: "cheminfo",
    defaultFunction: "findGreenBinaryBlends",
    labelZh: "替代二氯甲烷（DCM）的 CHEM21 绿色非质子二元混合溶剂 Hansen 寻优",
    descriptionZh:
      "围绕 DCM 的三维 Hansen 溶度参数（δD=18.2, δP=6.3, δH=6.1 MPa^0.5），在 CHEM21 推荐级绿色互溶溶剂库中搜索最小化 Ra 与 RED 的最佳体积配比。",
    args: [
      "DCM",
      {
        r0: 4.0,
        allowedSafetyTiers: ["recommended"],
        requireMiscible: true,
        aproticOnly: true,
        topK: 5,
      },
    ],
    parameterHints: [
      { name: "target", labelZh: "待替代受限溶剂或目标溶度坐标" },
      { name: "options.r0", labelZh: "溶质溶解球作用半径 R0", unit: "MPa^0.5" },
      { name: "options.aproticOnly", labelZh: "仅筛选非质子性溶剂" },
      { name: "options.topK", labelZh: "输出最优候选配方数" },
    ],
  },
  {
    engineId: "rotavapVacuumAzeotrope",
    domain: "cheminfo",
    defaultFunction: "recommendRotavapSettings",
    labelZh: "乙酸乙酯（EtOAc）热敏体系 45 °C 水浴旋蒸 Δ20 规则最佳真空度推荐",
    descriptionZh:
      "依据 Clausius-Clapeyron 汽化焓与旋转蒸发仪 20-40-60（Δ20）防暴沸规则，计算乙酸乙酯在 45 °C 水浴下匹配 25 °C 蒸汽温度与 5 °C 冷凝循环所需的精确真空度。",
    args: [
      {
        solvent: "ethyl_acetate",
        bathTempC: 45,
        deltaTempC: 20,
        minPumpVacuumMbar: 10,
      },
    ],
    parameterHints: [
      { name: "solvent", labelZh: "待浓缩有机溶剂名称或热力学参数" },
      { name: "bathTempC", labelZh: "旋蒸水浴设定温度", unit: "°C" },
      { name: "deltaTempC", labelZh: "水浴-蒸汽-冷阱阶梯温差 ΔT", unit: "°C" },
      { name: "minPumpVacuumMbar", labelZh: "隔膜泵极限真空度", unit: "mbar" },
    ],
  },
  {
    engineId: "algebraicRedoxBalancer",
    domain: "cheminfo",
    defaultFunction: "balanceChemicalEquation",
    labelZh: "酸性重铬酸根氧化乙醇制乙酸的精确整数零空间氧化还原配平",
    descriptionZh:
      "构建元素与电荷守恒矩阵并通过任意精度 BigInt 高斯消元配平酸性介质 Cr2O7^2- 氧化 C2H5OH 反应，自动补齐 H+ 与 H2O 并核算出 12e- 电子转移。",
    args: [
      {
        equation: "Cr2O7^2- + C2H5OH -> Cr3+ + CH3COOH",
        medium: "acidic",
      },
    ],
    parameterHints: [
      { name: "equation", labelZh: "未配平化学或离子反应式" },
      { name: "medium", labelZh: "水溶液酸碱介质（acidic / basic / as_written）" },
    ],
  },
  {
    engineId: "htsSerialDilutionPlate",
    domain: "cheminfo",
    defaultFunction: "planHtsSerialDilution",
    labelZh: "96 孔板激酶抑制剂半对数（10^0.5）8 点双复孔梯度稀释与 DMSO 耐受审计",
    descriptionZh:
      "从 10 mM DMSO 母液规划 96 孔板 8 浓度点半对数梯度稀释（含空白溶剂对照孔、恒定 DMSO 背景回补与 15% 死体积余量），并审计 10 倍进样后终孔 ≤ 0.5% v/v DMSO 合规性。",
    args: [
      {
        labwareFormat: "96-well",
        scheme: "half-log",
        numPoints: 8,
        targetWellVolumeUl: 100,
        deadVolumeOveragePct: 15,
        includeVehicleControl: true,
        normalizeDmso: true,
        maxDmsoPercentVv: 0.5,
        assayDilutionFactor: 10,
        replicates: 2,
        compoundId: "KIN-204",
        stockConcentrationUm: 10000,
        topConcentrationUm: 10,
        molecularWeightGPerMol: 412.45,
        purityPercent: 98.5,
      },
    ],
    parameterHints: [
      { name: "scheme", labelZh: "梯度稀释比例模式" },
      { name: "numPoints", labelZh: "非零有效浓度梯度点数" },
      { name: "targetWellVolumeUl", labelZh: "单孔保留工作体积", unit: "μL" },
      { name: "stockConcentrationUm", labelZh: "母液储备浓度", unit: "μM" },
      { name: "topConcentrationUm", labelZh: "最高终测孔浓度", unit: "μM" },
      { name: "maxDmsoPercentVv", labelZh: "生物实验 DMSO 耐受上限", unit: "% v/v" },
    ],
  },
  {
    engineId: "liquidExtractionPartitionKd",
    domain: "cheminfo",
    defaultFunction: "planLiquidExtractionWorkup",
    labelZh: "碱性芳胺产物 pH 11 乙酸乙酯三级错流液液萃取回收率与干燥剂匹配",
    descriptionZh:
      "计算共轭酸 pKaH=9.2、logP=2.1 的含酯基芳胺在饱和碳酸钠调碱（pH 11.0）下经 3×40 mL 乙酸乙酯萃取的分级回收率、乳化风险及无水解风险干燥剂用量。",
    args: [
      {
        organicSolvent: "EtOAc",
        aqueousVolumeMl: 100,
        organicVolumePerStageMl: 40,
        stages: 3,
        ionizationClass: "base",
        logP: 2.1,
        pKa: 9.2,
        pH: 11.0,
        initialSoluteMassMg: 500,
        aqueousWashType: "sat_na2co3",
        functionalGroups: ["amine", "base_sensitive_ester"],
        dryingGoal: "routine_workup",
      },
    ],
    parameterHints: [
      { name: "organicSolvent", labelZh: "有机萃取溶剂" },
      { name: "aqueousVolumeMl", labelZh: "水相料液初始体积", unit: "mL" },
      { name: "organicVolumePerStageMl", labelZh: "每级有机萃取剂体积", unit: "mL" },
      { name: "stages", labelZh: "分液漏斗错流萃取次数" },
      { name: "logP", labelZh: "中性溶质分配系数 logP" },
      { name: "pKa", labelZh: "溶质酸碱解离常数 pKa / pKaH" },
      { name: "pH", labelZh: "水相控制 pH 值" },
    ],
  },
  {
    engineId: "recrystallizationSolubility",
    domain: "cheminfo",
    defaultFunction: "calculateCoolingRecrystallization",
    labelZh: "5.0 g 药物中间体 78 °C → 4 °C 冷却重结晶 van 't Hoff 溶解度与收率核算",
    descriptionZh:
      "由 4 组实测温度-溶解度数据拟合 van 't Hoff 溶解焓，核算 +5% 热溶过量溶剂下的浊点析晶温度、母液平衡损失、冰冷淋洗损耗及净干品结晶收率。",
    args: [
      {
        soluteMassMg: 5000,
        hotTemperatureC: 78,
        coldTemperatureC: 4,
        hotSolventExcessFraction: 0.05,
        coldWashVolumeMl: 5,
        wetCakeHoldupMlPerGram: 0.25,
        solubilityPoints: [
          { temperatureC: 0, solubilityMgPerMl: 12.5 },
          { temperatureC: 25, solubilityMgPerMl: 31.0 },
          { temperatureC: 55, solubilityMgPerMl: 98.0 },
          { temperatureC: 78, solubilityMgPerMl: 245.0 },
        ],
      },
    ],
    parameterHints: [
      { name: "soluteMassMg", labelZh: "待重结晶粗品总质量", unit: "mg" },
      { name: "hotTemperatureC", labelZh: "热溶操作温度", unit: "°C" },
      { name: "coldTemperatureC", labelZh: "冷却结晶终温", unit: "°C" },
      { name: "hotSolventExcessFraction", labelZh: "最小热溶剂过量比例" },
      { name: "coldWashVolumeMl", labelZh: "滤饼冷溶剂淋洗体积", unit: "mL" },
      { name: "solubilityPoints", labelZh: "不同温度平衡溶解度实测点", unit: "mg/mL" },
    ],
  },
  {
    engineId: "photoredoxCatalystMatcher",
    domain: "cheminfo",
    defaultFunction: "matchPhotoredoxCatalysts",
    labelZh: "450 nm 蓝光脱羧交叉偶联还原猝灭循环光氧化还原催化剂热力学匹配",
    descriptionZh:
      "针对羧酸盐单电子氧化（E_ox = +0.95 V vs SCE）与还原态催化剂再生（E_red = -1.10 V vs SCE），基于 Rehm-Weller ΔG_PET 与 Stern-Volmer 猝灭效率筛选最佳可见光敏剂。",
    args: [
      {
        substrateEOxV: 0.95,
        turnoverERedV: -1.1,
        referenceElectrode: "SCE",
        preferredCycle: "reductive",
        requireClosedCycle: true,
        irradiationWavelengthNm: 450,
        quencherConcentrationM: 0.1,
      },
    ],
    parameterHints: [
      { name: "substrateEOxV", labelZh: "给体底物氧化电位 E1/2(ox)", unit: "V" },
      { name: "turnoverERedV", labelZh: "基态再生还原电位 E1/2(red)", unit: "V" },
      { name: "referenceElectrode", labelZh: "输入电位参比电极" },
      { name: "irradiationWavelengthNm", labelZh: "LED 激发光波长", unit: "nm" },
      { name: "quencherConcentrationM", labelZh: "底物猝灭剂浓度", unit: "mol/L" },
    ],
  },
  {
    engineId: "organicPkaBaseMatcher",
    domain: "cheminfo",
    defaultFunction: "recommendBasesForSubstrate",
    labelZh: "乙腈中 β-酮酸酯原位伯卤代烃 C-烷基化的选择性拔氢碱推荐",
    descriptionZh:
      "基于 Kütt/Leito 乙腈 pKa 标尺评估乙酰乙酸乙酯活性亚甲基去质子化平衡，自动规避强亲核胺季铵化与氢氧化物皂化副反应并推荐高选择性无机/有机碱。",
    args: [
      {
        substrate: "beta_ketoester",
        solvent: "MeCN",
        target: "quantitative",
        electrophilePresent: "primary_alkyl_halide",
        reactionMode: "in_situ_electrophile_trap",
        hasEsterGroup: true,
        maxResults: 5,
      },
    ],
    parameterHints: [
      { name: "substrate", labelZh: "待拔氢酸性官能团类别" },
      { name: "solvent", labelZh: "反应极性溶剂（H2O / DMSO / MeCN）" },
      { name: "target", labelZh: "去质子化平衡转化策略" },
      { name: "electrophilePresent", labelZh: "原位共存亲电试剂类型" },
      { name: "hasEsterGroup", labelZh: "分子含易皂化/酯交换酯基" },
    ],
  },
  {
    engineId: "protectingGroupOrthogonality",
    domain: "cheminfo",
    defaultFunction: "planOrthogonalDeprotectionSequence",
    labelZh: "多官能团中间体 Fmoc / TBS / Boc / Bn 四重保护基零误伤分步脱除规划",
    descriptionZh:
      "基于 Greene 有机保护基耐受矩阵，自动求解依次使用哌啶、TBAF、TFA 与 H2/Pd-C 正交选择性脱除 Fmoc、TBS、Boc、Bn 四种保护基的无冲突实验顺序。",
    args: [
      {
        groups: ["Fmoc", "TBS", "Boc", "Bn"],
        enforceInputOrder: false,
      },
    ],
    parameterHints: [
      { name: "groups", labelZh: "分子上同时携带的保护基列表" },
      { name: "enforceInputOrder", labelZh: "是否强制锁定输入脱除顺序" },
    ],
  },
  {
    engineId: "schlenkTraceImpurityQuench",
    domain: "cheminfo",
    defaultFunction: "computeSchlenkTraceImpurityQuench",
    labelZh: "0.5 mol% 低载量钯/镍偶联反应 Schlenk 痕量水氧催化剂毒化与 3A 分子筛干燥计算",
    descriptionZh:
      "定量核算 0.25 mmol 小试规模下 5 mL THF（35 ppm H2O）与 25 mL Schlenk 管顶空（15 ppmv O2）淬灭的活性金属催化剂比例，并给出 Williams-Lawton 3A 分子筛投加量。",
    args: [
      {
        substrateMmol: 0.25,
        catalystLoadingMolPercent: 0.5,
        solventPreset: "THF",
        solventVolumeMl: 5,
        karlFischerWaterPpm: 35,
        flaskVolumeMl: 25,
        headspaceO2Ppm: 15,
        catalystClass: "general_air_moisture_sensitive",
        targetWaterPpm: 5,
      },
    ],
    parameterHints: [
      { name: "substrateMmol", labelZh: "限量底物投料规模", unit: "mmol" },
      { name: "catalystLoadingMolPercent", labelZh: "催化剂标称摩尔载量", unit: "mol%" },
      { name: "solventPreset", labelZh: "无水溶剂种类预设" },
      { name: "solventVolumeMl", labelZh: "反应溶剂加入体积", unit: "mL" },
      { name: "karlFischerWaterPpm", labelZh: "卡尔费休实测水分", unit: "ppm" },
      { name: "flaskVolumeMl", labelZh: "Schlenk 反应瓶总容积", unit: "mL" },
      { name: "headspaceO2Ppm", labelZh: "惰性气氛残余氧含量", unit: "ppmv" },
    ],
  },
  {
    engineId: "karplusVicinalDihedral",
    domain: "cheminfo",
    defaultFunction: "solveKarplusDihedral",
    labelZh: "吡喃糖邻氧取代 CH-CH 片段 ³J_HH = 9.8 Hz 的 Altona 电负性修正二面角反演",
    descriptionZh:
      "采用 Haasnoot-de Leeuw-Altona (1980) 含羟基/烷氧基电负性修正模型，由实测邻位核磁耦合常数 9.8 Hz 精确反解 0°~180° 二面角分支与 Klyne-Prelog 反式共平面构象区。",
    args: [
      9.8,
      {
        preset: "altona1980",
        substituents: ["OH", "OR", "alkyl"],
      },
    ],
    parameterHints: [
      { name: "observedJHz", labelZh: "实测邻位耦合常数 ³J_HH", unit: "Hz" },
      { name: "options.preset", labelZh: "Karplus-Altona 经验参数集" },
      { name: "options.substituents", labelZh: "邻位碳原子取代基列表" },
    ],
  },

  // ==================== 2. CHEMOMETRICS (16) ====================
  {
    engineId: "grubbsDixonOutlierHorwitz",
    domain: "chemometrics",
    defaultFunction: "auditAnalyticalReplicates",
    labelZh: "ICP-OES 痕量金属 7 次平行测定 Grubbs/Dixon 离群剔除与 HorRat 精密度审计",
    descriptionZh:
      "对含单个可疑高值（108.4 ppm）的 7 组平行测定值同步执行双侧 Grubbs G 检验、Dixon Q 检验、ISO 13528 Huber 稳健估计及 Horwitz-Thompson 室间/室内 HorRat 合规评定。",
    args: [
      [99.8, 100.4, 100.1, 99.6, 100.5, 99.9, 108.4],
      {
        alpha: 0.05,
        unit: "ppm",
        precisionContext: "intralab_repeatability",
      },
    ],
    parameterHints: [
      { name: "replicates", labelZh: "平行样独立测定结果序列", unit: "ppm" },
      { name: "options.alpha", labelZh: "离群检验双侧显著性水平 α" },
      { name: "options.unit", labelZh: "分析物含量浓度单位" },
      { name: "options.precisionContext", labelZh: "HorRat 精密度评估场景" },
    ],
  },
  {
    engineId: "anovaTukeyWelch",
    domain: "chemometrics",
    defaultFunction: "analyzeAnovaTukeyWelch",
    labelZh: "四种膦配体催化偶联平行产率的单因素/Welch ANOVA 与 Tukey-Kramer 多重比较",
    descriptionZh:
      "比较 PPh3、SPhos、XPhos 与 RuPhos 四组催化体系的平行分离产率，执行 Brown-Forsythe 方差齐性诊断、经典/Welch ANOVA 效应量（η²/ω²）与成对显著性置信区间检验。",
    args: [
      [
        { name: "PPh3", values: [61.4, 63.1, 60.8, 62.5] },
        { name: "SPhos", values: [84.2, 86.0, 85.1, 83.7] },
        { name: "XPhos", values: [91.5, 92.8, 90.9, 92.2] },
        { name: "RuPhos", values: [88.4, 87.6, 89.3, 88.9] },
      ],
      { alpha: 0.05 },
    ],
    parameterHints: [
      { name: "groups", labelZh: "各实验处理组名称与平行产率", unit: "%" },
      { name: "options.alpha", labelZh: "族系显著性水平 α" },
    ],
  },
  {
    engineId: "weightedCalibrationLackOfFit",
    domain: "chemometrics",
    defaultFunction: "evaluateCalibrationSuite",
    labelZh: "LC-MS/MS 宽动态范围（1–500 ng/mL）异方差加权标准曲线优选、失拟检验与未知样反算",
    descriptionZh:
      "按 %RE 总和对比 1、1/x、1/x² 三种权重并执行 ICH M10 准确度核查、Mandel 二次曲率检验、纯误差失拟 ANOVA 及未知样双复孔 Fieller 95% 置信区间反算。",
    args: [
      [
        { concentration: 1, response: 0.0124 },
        { concentration: 1, response: 0.0126 },
        { concentration: 5, response: 0.0518 },
        { concentration: 5, response: 0.0532 },
        { concentration: 25, response: 0.246 },
        { concentration: 25, response: 0.259 },
        { concentration: 100, response: 0.972 },
        { concentration: 100, response: 1.034 },
        { concentration: 250, response: 2.41 },
        { concentration: 250, response: 2.59 },
        { concentration: 500, response: 4.79 },
        { concentration: 500, response: 5.22 },
      ],
      {
        alpha: 0.05,
        unknownResponses: [[0.485, 0.492]],
      },
    ],
    parameterHints: [
      { name: "points", labelZh: "标准品标称浓度与仪器响应对", unit: "ng/mL" },
      { name: "options.alpha", labelZh: "统计检验显著性水平 α" },
      { name: "options.unknownResponses", labelZh: "待测未知样平行响应信号" },
    ],
  },
  {
    engineId: "pcaJacobiScoresLoadings",
    domain: "chemometrics",
    defaultFunction: "computePcaJacobi",
    labelZh: "多批次负载型金属催化剂物化表征矩阵自标度化 Jacobi PCA 与双标图 SVG",
    descriptionZh:
      "对 8 批催化剂的 BET 比表面积、金属分散度、酸位密度与本征 TOF 执行单位方差自标度化精确特征分解，输出主成分得分/载荷、95% Hotelling T² 椭圆、SPE Q 残差及双标图 SVG。",
    args: [
      [
        [245, 42.5, 0.68, 185],
        [252, 44.1, 0.71, 194],
        [238, 40.8, 0.65, 178],
        [195, 28.4, 0.52, 126],
        [188, 26.9, 0.49, 119],
        [260, 46.2, 0.74, 205],
        [210, 31.5, 0.56, 140],
        [155, 18.2, 0.89, 92],
      ],
      {
        scaling: "autoscale",
        numComponents: 2,
        alpha: 0.05,
        sampleLabels: ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8"],
        variableLabels: ["S_BET", "Dispersion", "AcidSites", "TOF"],
      },
    ],
    parameterHints: [
      { name: "data", labelZh: "样本×表征指标二维数据矩阵" },
      { name: "options.scaling", labelZh: "变量标准化预处理模式" },
      { name: "options.numComponents", labelZh: "保留主成分维数 A" },
      { name: "options.alpha", labelZh: "Hotelling T² 异常判定显著性水平 α" },
    ],
  },
  {
    engineId: "pls1NipalsLoocvVip",
    domain: "chemometrics",
    defaultFunction: "fitPls1NipalsLoocv",
    labelZh: "ATR-FTIR 六特征波段定量活性成分含量的 PLS-1 (NIPALS) 留一交叉验证与 VIP 筛选",
    descriptionZh:
      "通过折内独立中心化的无泄漏 LOOCV 自动优选潜变量维数 A_opt，计算预测决定系数 Q²、RMSECV、原始物理空间回归系数及 VIP ≥ 1.0 关键红外特征波数。",
    args: [
      [
        [0.182, 0.145, 0.092, 0.118, 0.044, 0.031],
        [0.295, 0.232, 0.104, 0.191, 0.047, 0.029],
        [0.412, 0.326, 0.098, 0.264, 0.051, 0.034],
        [0.528, 0.415, 0.109, 0.338, 0.046, 0.032],
        [0.641, 0.504, 0.101, 0.412, 0.049, 0.035],
        [0.755, 0.596, 0.112, 0.485, 0.052, 0.030],
        [0.869, 0.684, 0.106, 0.559, 0.048, 0.033],
        [0.984, 0.775, 0.115, 0.631, 0.050, 0.031],
      ],
      [2.5, 4.0, 5.6, 7.2, 8.8, 10.3, 11.9, 13.5],
      {
        maxComponents: 3,
        preprocessing: "mean-center",
        vipThreshold: 1.0,
        variableNames: [
          "1715cm-1",
          "1602cm-1",
          "1450cm-1",
          "1245cm-1",
          "1080cm-1",
          "890cm-1",
        ],
      },
    ],
    parameterHints: [
      { name: "X", labelZh: "多通道吸光度光谱矩阵 X", unit: "AU" },
      { name: "y", labelZh: "实测分析物质量分数向量 y", unit: "wt%" },
      { name: "options.maxComponents", labelZh: "最大潜变量搜索维数" },
      { name: "options.preprocessing", labelZh: "光谱预处理方式" },
      { name: "options.vipThreshold", labelZh: "VIP 重要特征波长阈值" },
    ],
  },
  {
    engineId: "rsmBoxBehnkenCcdContour",
    domain: "chemometrics",
    defaultFunction: "analyzeRsmExperiment",
    labelZh: "三因素 Box-Behnken 催化偶联产率二次响应面拟合、极大驻点求解与等高线 SVG",
    descriptionZh:
      "对温度（60–100 °C）、催化剂载量（0.5–2.5 mol%）与反应时间（2–6 h）的 15 轮 Box-Behnken 实验拟合二阶多项式，经 Hessian 特征值确认内部极大值点并生成等高线热力图 SVG。",
    args: [
      [
        [-1, -1, 0],
        [1, -1, 0],
        [-1, 1, 0],
        [1, 1, 0],
        [-1, 0, -1],
        [1, 0, -1],
        [-1, 0, 1],
        [1, 0, 1],
        [0, -1, -1],
        [0, 1, -1],
        [0, -1, 1],
        [0, 1, 1],
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      [
        71.2, 79.6, 80.4, 84.8, 73.5, 81.9, 78.8, 85.2, 75.0, 83.6, 80.1, 87.5,
        92.4, 93.1, 92.7,
      ],
      {
        inputSpace: "coded",
        factors: [
          { name: "Temperature", unit: "°C", low: 60, high: 100 },
          { name: "Catalyst", unit: "mol%", low: 0.5, high: 2.5 },
          { name: "Time", unit: "h", low: 2, high: 6 },
        ],
      },
    ],
    parameterHints: [
      { name: "X", labelZh: "Box-Behnken / CCD 实验设计矩阵 X" },
      { name: "y", labelZh: "各实验轮次实测产率响应 y", unit: "%" },
      { name: "options.factors", labelZh: "因子名称、单位及高低物理水平" },
      { name: "options.inputSpace", labelZh: "输入矩阵坐标空间（coded / natural）" },
    ],
  },
  {
    engineId: "nelderMeadBenchSimplex",
    domain: "chemometrics",
    defaultFunction: "adviseNextSimplexTrial",
    labelZh: "微通道连续流反应器（温度 × 停留时间）湿实验 Nelder-Mead 单纯形下一步条件推荐",
    descriptionZh:
      "基于已完成 3 轮初始单纯形实验测得的产率（68.4%、81.2%、77.5%），在严格遵守反应器温压停留时间物理边界前提下计算下一轮反射/扩展验证实验点坐标。",
    args: [
      {
        goal: "maximize",
        factors: [
          { name: "Temperature", min: 40, max: 140, unit: "°C", resolution: 0.5 },
          {
            name: "ResidenceTime",
            min: 1,
            max: 20,
            unit: "min",
            resolution: 0.1,
          },
        ],
        vertices: [
          { id: "Run-1", coordinates: [60, 5.0], response: 68.4 },
          { id: "Run-2", coordinates: [85, 5.0], response: 81.2 },
          { id: "Run-3", coordinates: [72.5, 10.0], response: 77.5 },
        ],
      },
    ],
    parameterHints: [
      { name: "factors", labelZh: "调控工艺因子及物理边界与步进精度" },
      { name: "vertices", labelZh: "已测单纯形顶点条件与实测产率", unit: "%" },
      { name: "goal", labelZh: "目标响应寻优方向（maximize / minimize）" },
    ],
  },
  {
    engineId: "demingBlandAltmanMethodComp",
    domain: "chemometrics",
    defaultFunction: "compareAnalyticalMethods",
    labelZh: "离线基准 HPLC 与在线流动紫外传感器测定浓度的 Deming 回归及 Bland-Altman 一致性比对",
    descriptionZh:
      "在双测量轴均含随机误差（δ=1.0）下通过 Linnet 刀切置信区间检验比例/恒定系统偏差，并结合 Bland-Altman ±1.96 SD 一致性界限与允许误差上限评定方法学等效性。",
    args: [
      [10.2, 18.5, 25.1, 34.8, 46.2, 55.0, 67.4, 78.9, 89.3, 101.5],
      [10.5, 18.2, 25.6, 35.1, 45.9, 55.4, 67.0, 79.4, 89.8, 101.1],
      {
        delta: 1.0,
        alpha: 0.05,
        maxAllowableDifference: 1.5,
        decisionLevels: [15, 50, 90],
      },
    ],
    parameterHints: [
      { name: "x", labelZh: "基准分析方法测定序列 X", unit: "mg/L" },
      { name: "y", labelZh: "待核验新方法配对测定序列 Y", unit: "mg/L" },
      { name: "options.delta", labelZh: "两方法测量误差方差比 δ" },
      {
        name: "options.maxAllowableDifference",
        labelZh: "方法学最大允许绝对偏差 Δ_max",
        unit: "mg/L",
      },
    ],
  },
  {
    engineId: "isoGumUncertaintyPropagator",
    domain: "chemometrics",
    defaultFunction: "propagateIsoGumUncertainty",
    labelZh: "邻苯二甲酸氢钾（KHP）10.000 mmol/L 基准溶液配制的 ISO GUM 不确定度预算与蒙特卡洛核验",
    descriptionZh:
      "融合天平称量 A 类正态不确定度、试剂纯度证书矩形分布、摩尔质量不确定度与 100 mL A 级容量瓶三角分布，计算 Welch-Satterthwaite 有效自由度、扩展不确定度 U95、方差贡献占比及 JCGM 101 蒙特卡洛区间。",
    args: [
      {
        measurandValue: 10.0,
        confidenceLevel: 0.95,
        components: [
          {
            name: "m_KHP",
            unit: "mg",
            value: 204.324,
            distribution: "gaussian",
            standardUncertainty: 0.12,
            df: 9,
            sensitivityCoefficient: 0.0489419,
          },
          {
            name: "purity_P",
            unit: "1",
            value: 0.9995,
            distribution: "rectangular",
            halfWidth: 0.0005,
            sensitivityCoefficient: 10.005,
          },
          {
            name: "M_KHP",
            unit: "g/mol",
            value: 204.221,
            distribution: "gaussian",
            standardUncertainty: 0.006,
            sensitivityCoefficient: -0.0489666,
          },
          {
            name: "V_flask",
            unit: "mL",
            value: 100.0,
            distribution: "triangular",
            halfWidth: 0.08,
            sensitivityCoefficient: -0.1,
          },
        ],
        monteCarlo: {
          enabled: true,
          trials: 4000,
          seed: 42,
        },
      },
    ],
    parameterHints: [
      { name: "measurandValue", labelZh: "被测量标称浓度值", unit: "mmol/L" },
      { name: "components", labelZh: "各误差源分布、不确定度与灵敏系数清单" },
      { name: "confidenceLevel", labelZh: "扩展不确定度包含概率 p" },
      { name: "monteCarlo.trials", labelZh: "JCGM 101 种子蒙特卡洛试验次数" },
    ],
  },
  {
    engineId: "savitzkyGolayGramFilter",
    domain: "chemometrics",
    defaultFunction: "savitzkyGolayFilter",
    labelZh: "15 点含噪紫外可见吸收峰的 Savitzky-Golay 7 点三次 Gram 多项式无失真平滑",
    descriptionZh:
      "采用精确离散 Gram 多项式内部对称卷积核与边界非对称模板（零填充振铃伪影），对波长步长 2 nm 的吸收谱带执行平滑降噪并计算信噪比增益 dB。",
    args: [
      [
        0.04, 0.06, 0.11, 0.22, 0.43, 0.69, 0.92, 1.03, 0.9, 0.67, 0.41, 0.21,
        0.1, 0.05, 0.04,
      ],
      {
        windowSize: 7,
        polyOrder: 3,
        derivativeOrder: 0,
        dx: 2,
      },
    ],
    parameterHints: [
      { name: "y", labelZh: "等步长原始光谱信号数组", unit: "AU" },
      { name: "options.windowSize", labelZh: "卷积滑动奇数窗口大小 W" },
      { name: "options.polyOrder", labelZh: "局部多项式拟合阶数 p" },
      { name: "options.derivativeOrder", labelZh: "导数阶数 d（0=平滑，1..4=导数谱）" },
      { name: "options.dx", labelZh: "横轴采样间隔步长", unit: "nm" },
    ],
  },
  {
    engineId: "correlationMulticollinearityVif",
    domain: "chemometrics",
    defaultFunction: "analyzeCorrelationAndMulticollinearity",
    labelZh: "手性配体立体/电子描述符矩阵的相关性 BH-FDR 检验与共线性 VIF 贪心剪枝",
    descriptionZh:
      "计算 10 种手性配体 5 维立体与电子特征的 Pearson 相关矩阵与多重检验 FDR q 值，识别与 Sterimol B1 高度共线的冗余埋藏体积描述符（VIF > 5）并自动剪枝。",
    args: [
      [
        [1.52, 28.4, 12.1, -5.82, 2.15],
        [1.68, 31.5, 13.4, -5.65, 2.42],
        [1.85, 34.9, 11.8, -5.91, 1.98],
        [2.04, 38.6, 14.2, -5.54, 2.68],
        [2.19, 41.8, 12.9, -5.73, 2.31],
        [2.35, 44.7, 15.1, -5.42, 2.85],
        [2.51, 48.0, 13.7, -5.61, 2.54],
        [2.68, 51.2, 16.0, -5.33, 3.04],
        [2.84, 54.5, 14.6, -5.49, 2.76],
        [3.02, 57.9, 15.4, -5.38, 2.92],
      ],
      {
        correlationMethod: "pearson",
        vifThreshold: 5.0,
        fdrAlpha: 0.05,
        descriptorNames: [
          "Sterimol_B1",
          "BuriedVol_Vbur",
          "Tolman_Chi",
          "HOMO_eV",
          "Dipole_D",
        ],
        targetValues: [1.8, 2.4, 3.1, 4.2, 4.9, 5.7, 6.3, 7.1, 7.8, 8.5],
      },
    ],
    parameterHints: [
      { name: "X", labelZh: "样本×分子描述符特征矩阵 X" },
      { name: "options.descriptorNames", labelZh: "描述符名称列表" },
      { name: "options.correlationMethod", labelZh: "相关系数算法" },
      { name: "options.vifThreshold", labelZh: "允许最大方差膨胀因子 VIF" },
      { name: "options.fdrAlpha", labelZh: "多重假设检验 FDR 阈值" },
    ],
  },
  {
    engineId: "weibullCensoredLifetime",
    domain: "chemometrics",
    defaultFunction: "fitWeibullCensoredLifetime",
    labelZh: "PEM 电解水膜电极 8 通道耐久性测试（含 1200 h 右删失存活样）Weibull 寿命分析",
    descriptionZh:
      "联合极大似然（MLE）与 Leonard Johnson 修正秩回归拟合含 2 个未失效在运通道的寿命数据，输出形状参数 β 磨损失效判别、特征寿命 η、B10/B50 寿命及 95% 置信区间。",
    args: [
      [
        { id: "MEA-1", lifetime: 620, censored: false },
        { id: "MEA-2", lifetime: 745, censored: false },
        { id: "MEA-3", lifetime: 810, censored: false },
        { id: "MEA-4", lifetime: 890, censored: false },
        { id: "MEA-5", lifetime: 960, censored: false },
        { id: "MEA-6", lifetime: 1055, censored: false },
        { id: "MEA-7", lifetime: 1200, censored: true },
        { id: "MEA-8", lifetime: 1200, censored: true },
      ],
      {
        medianRankMethod: "benard",
      },
    ],
    parameterHints: [
      { name: "samples", labelZh: "寿命观测时长与右删失存活状态", unit: "h" },
      { name: "options.medianRankMethod", labelZh: "概率图中位秩估计公式" },
    ],
  },
  {
    engineId: "logitBoxCoxYieldTransform",
    domain: "chemometrics",
    defaultFunction: "fitBoxCoxYieldTransform",
    labelZh: "逼近 100% 边界的高转化催化产率序列 Box-Cox 剖面似然方差稳定变换与无偏反演",
    descriptionZh:
      "针对高产率区（58%–99.2%）显著左偏与边界压缩分布，通过剖面极大似然搜索最优幂指数 λ 与 95% Wilks 置信区间，并给出二阶 Taylor 与 Duan 涂抹无偏均值反算。",
    args: [
      [58.0, 72.5, 81.0, 86.4, 90.2, 93.5, 95.8, 97.4, 98.6, 99.2],
      {
        scale: "percent",
        confidenceLevel: 0.95,
      },
    ],
    parameterHints: [
      { name: "values", labelZh: "有界产率或选择性百分比序列", unit: "%" },
      { name: "options.scale", labelZh: "数值边界标度（percent / proportion）" },
      { name: "options.confidenceLevel", labelZh: "最优 λ 似然比置信水平" },
    ],
  },
  {
    engineId: "fedorovDOptimalDesign",
    domain: "chemometrics",
    defaultFunction: "selectFedorovDOptimalDesign",
    labelZh: "剔除高温高压危险禁区的加氢催化反应 10 轮 Fedorov D-最优实验设计",
    descriptionZh:
      "在温度（60–120 °C）、氢压（10–40 bar）与催化剂量（0.5–2.5 mol%）的 27 点候选网格中排除 T≥120 °C 且 P≥40 bar 的热安全禁区，经秩-2 行列式交换选出最高信息密度 10 轮实验表。",
    args: [
      {
        nRuns: 10,
        model: "interaction",
        factors: [
          { name: "Temperature", levels: [60, 90, 120], unit: "°C" },
          { name: "H2Pressure", levels: [10, 25, 40], unit: "bar" },
          { name: "Catalyst", levels: [0.5, 1.5, 2.5], unit: "mol%" },
        ],
        forbiddenRules: [
          {
            kind: "zone",
            conditions: [
              { factor: "Temperature", operator: ">=", value: 120 },
              { factor: "H2Pressure", operator: ">=", value: 40 },
            ],
            reason: "高压釜高温高压并发安全上限禁区",
          },
        ],
        seed: 20261218,
      },
    ],
    parameterHints: [
      { name: "factors", labelZh: "实验因子候选水平集合" },
      { name: "nRuns", labelZh: "拟执行实验总轮数 N" },
      { name: "model", labelZh: "拟合模型阶数（linear / interaction / quadratic）" },
      { name: "forbiddenRules", labelZh: "安全或工艺禁区排除条件" },
    ],
  },
  {
    engineId: "shewhartEwmaQcChart",
    domain: "chemometrics",
    defaultFunction: "analyzeShewhartEwmaQcChart",
    labelZh: "质谱日常质控标样回收率序列的 Shewhart / EWMA / CUSUM 漂移预警与质控图 SVG",
    descriptionZh:
      "围绕认证靶值 100.0%（σ = 1.2%）逐批审查 14 针质控回收率，联动 Western Electric 多规则、指数加权移动平均 EWMA 与累积和 CUSUM 捕获后期系统正向微漂移并渲染 SVG 控制图。",
    args: [
      [
        { label: "QC-01", value: 99.8 },
        { label: "QC-02", value: 100.4 },
        { label: "QC-03", value: 99.5 },
        { label: "QC-04", value: 100.1 },
        { label: "QC-05", value: 99.7 },
        { label: "QC-06", value: 100.3 },
        { label: "QC-07", value: 99.9 },
        { label: "QC-08", value: 100.2 },
        { label: "QC-09", value: 101.6 },
        { label: "QC-10", value: 101.9 },
        { label: "QC-11", value: 102.2 },
        { label: "QC-12", value: 102.6 },
        { label: "QC-13", value: 102.8 },
        { label: "QC-14", value: 103.9 },
      ],
      {
        targetMean: 100.0,
        targetSd: 1.2,
        certifiedValue: 100.0,
        ewmaLambda: 0.2,
        cusumK: 0.5,
        cusumH: 5.0,
      },
    ],
    parameterHints: [
      { name: "observations", labelZh: "按时间顺序排列的质控测定序列", unit: "%" },
      { name: "options.targetMean", labelZh: "控制图中心线靶值", unit: "%" },
      { name: "options.targetSd", labelZh: "基线过程标准差 σ", unit: "%" },
      { name: "options.ewmaLambda", labelZh: "EWMA 权重平滑因子 λ" },
    ],
  },
  {
    engineId: "seededBootstrapPermutation",
    domain: "chemometrics",
    defaultFunction: "analyzeTwoSampleBootstrapPermutation",
    labelZh: "单原子催化剂与传统浸渍催化剂本征 TOF 对比的种子 BCa 自助区间与精确置换检验",
    descriptionZh:
      "无需正态分布假设，利用确定性 xoshiro128** 随机流计算两组小样本催化 TOF 均值差与无偏 Hedges' g 效应量的 BCa 95% 置信区间，并枚举精确组合置换双侧 p 值。",
    args: [
      [142, 156, 149, 168, 153, 161],
      [112, 124, 118, 109, 121, 115],
      {
        confidenceLevel: 0.95,
        nBootstrapResamples: 2000,
        alternative: "two-sided",
        seed: 20261218,
      },
    ],
    parameterHints: [
      { name: "sample1", labelZh: "新催化体系平行观测组", unit: "h⁻¹" },
      { name: "sample2", labelZh: "传统参比体系平行观测组", unit: "h⁻¹" },
      { name: "options.confidenceLevel", labelZh: "BCa 置信区间水平" },
      { name: "options.nBootstrapResamples", labelZh: "自助法重抽样次数 B" },
      { name: "options.seed", labelZh: "确定性复现随机种子" },
    ],
  },
] as const;
