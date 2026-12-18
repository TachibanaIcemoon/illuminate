/**
 * Curated Scientific Presets for Reaction Kinetics & Reactor Engineering (`kinetics`, 16 engines)
 * and Electrochemistry & Clean Energy (`electro-energy`, 16 engines).
 *
 * Every preset supplies physically authentic, publication-grade numerical inputs (`args`)
 * aligned with the target engine's `defaultFunction` in `SCIENTIFIC_ENGINE_CATALOG`,
 * together with Chinese parameter hints (`parameterHints`) for interactive form guidance.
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

export const KINETICS_AND_ELECTRO_PRESETS: readonly EnginePresetSpec[] = [
  // ==================== 1. KINETICS (16) ====================
  {
    engineId: "michaelisMentenHill",
    domain: "kinetics",
    defaultFunction: "fitMichaelisMenten",
    labelZh: "酶催化动力学 · 辣根过氧化物酶 (HRP) 米氏常数 Km 与转换数 kcat 拟合",
    descriptionZh:
      "对 5–320 μM 底物浓度下的稳态初速率进行非线性阻尼 Gauss-Newton 拟合，提取 Vmax、Km、kcat 与催化效率 kcat/Km。",
    args: [
      [
        { substrateConcentration: 5, velocity: 20.0 },
        { substrateConcentration: 10, velocity: 34.29 },
        { substrateConcentration: 20, velocity: 53.33 },
        { substrateConcentration: 40, velocity: 73.85 },
        { substrateConcentration: 80, velocity: 91.43 },
        { substrateConcentration: 160, velocity: 103.78 },
        { substrateConcentration: 320, velocity: 111.3 },
      ],
      { enzymeConcentration: 0.05 },
    ],
    parameterHints: [
      { name: "points[].substrateConcentration", labelZh: "底物浓度 [S]", unit: "μM" },
      { name: "points[].velocity", labelZh: "稳态初反应速率 v₀", unit: "μM·min⁻¹" },
      { name: "options.enzymeConcentration", labelZh: "活性酶总浓度 [E]ₜ", unit: "μM" },
    ],
  },
  {
    engineId: "surfaceRateLawModelSelect",
    domain: "kinetics",
    defaultFunction: "selectSurfaceRateLawModel",
    labelZh: "多相催化表面机理 · CO 催化氧化 L-H / Eley-Rideal / MvK 模型 AICc 优选",
    descriptionZh:
      "基于 3×3 分压网格 (P_A, P_B, rate) 同时拟合 L-H 单/双位点竞争吸附、Eley-Rideal 与 Mars-van Krevelen 速率方程并计算 Akaike 权重。",
    args: [
      [
        { pA: 0.5, pB: 0.5, rate: 0.674 },
        { pA: 1.5, pB: 0.5, rate: 1.022 },
        { pA: 4.0, pB: 0.5, rate: 0.85 },
        { pA: 0.5, pB: 1.5, rate: 1.246 },
        { pA: 1.5, pB: 1.5, rate: 2.138 },
        { pA: 4.0, pB: 1.5, rate: 1.988 },
        { pA: 0.5, pB: 4.0, rate: 1.08 },
        { pA: 1.5, pB: 4.0, rate: 2.264 },
        { pA: 4.0, pB: 4.0, rate: 2.579 },
      ],
      { primaryCriterion: "aicc" },
    ],
    parameterHints: [
      { name: "data[].pA", labelZh: "反应物 A 分压 P_A", unit: "bar" },
      { name: "data[].pB", labelZh: "反应物 B 分压 P_B", unit: "bar" },
      { name: "data[].rate", labelZh: "本征表面反应速率 r", unit: "mmol·g⁻¹·h⁻¹" },
      { name: "options.primaryCriterion", labelZh: "模型排序准则 (aicc/aic/bic/rss)" },
    ],
  },
  {
    engineId: "rk45ReactionNetworkOde",
    domain: "kinetics",
    defaultFunction: "integrateReactionNetwork",
    labelZh: "串并联反应网络 · HMF 选择性氧化制 DFF/FDCA 最优淬灭时间 t_opt 寻优",
    descriptionZh:
      "采用自适应步长 Dormand-Prince RK45 求解 HMF → DFF → FFCA → FDCA 串联网络浓度轨迹，并精确定位目标中间体 DFF 最高收率时间。",
    args: [
      {
        species: ["HMF", "DFF", "FFCA", "FDCA"],
        initialConcentrations: { HMF: 0.5, DFF: 0, FFCA: 0, FDCA: 0 },
        reactions: [
          { id: "HMF_to_DFF", reactants: { HMF: 1 }, products: { DFF: 1 }, kForward: 0.45 },
          { id: "DFF_to_FFCA", reactants: { DFF: 1 }, products: { FFCA: 1 }, kForward: 0.18 },
          { id: "FFCA_to_FDCA", reactants: { FFCA: 1 }, products: { FDCA: 1 }, kForward: 0.32 },
        ],
        tStart: 0,
        tEnd: 12,
        optimization: {
          targetSpecies: "DFF",
          reactantSpecies: "HMF",
          primaryObjective: "yield",
        },
      },
    ],
    parameterHints: [
      { name: "config.initialConcentrations", labelZh: "各物种初始摩尔浓度 C₀", unit: "mol·L⁻¹" },
      { name: "config.reactions[].kForward", labelZh: "基元步正向速率常数 k_f", unit: "h⁻¹" },
      { name: "config.tEnd", labelZh: "积分终止反应时间 t_end", unit: "h" },
      { name: "config.optimization.targetSpecies", labelZh: "目标收率寻优中间体物种" },
    ],
  },
  {
    engineId: "continuousFlowReactorSizing",
    domain: "kinetics",
    defaultFunction: "sizeContinuousFlowReactor",
    labelZh: "连续流反应器设计 · 平推流 PFR 达 90% 转化率所需体积、空速与时空产率 STY",
    descriptionZh:
      "计算一级液相连续流催化反应达到 90% 转化率所需的 Damköhler 数、反应器体积 V、停留时间 τ、WHSV 与时空产率 STY。",
    args: [
      {
        reactorType: "PFR",
        inletConcentrationMolPerL: 0.8,
        volumetricFlowLPerH: 2.4,
        rateConstant: 0.015,
        reactionOrder: 1,
        rateTimeUnit: "s",
        targetConversion: 0.9,
        productMolarMassGPerMol: 156.14,
        selectivity: 0.96,
        catalystBulkDensityGPerL: 650,
        feedDensityGPerL: 920,
      },
    ],
    parameterHints: [
      { name: "input.reactorType", labelZh: "反应器类型 (PFR / CSTR / N_CSTR)" },
      { name: "input.inletConcentrationMolPerL", labelZh: "进料反应物浓度 C_A0", unit: "mol·L⁻¹" },
      { name: "input.volumetricFlowLPerH", labelZh: "进料体积流量 v₀", unit: "L·h⁻¹" },
      { name: "input.rateConstant", labelZh: "本征反应速率常数 k", unit: "s⁻¹" },
      { name: "input.targetConversion", labelZh: "目标转化率 X" },
      { name: "input.productMolarMassGPerMol", labelZh: "目标产物摩尔质量 M_P", unit: "g·mol⁻¹" },
    ],
  },
  {
    engineId: "transportWeiszPraterMears",
    domain: "kinetics",
    defaultFunction: "evaluateCatalystTransportCriteria",
    labelZh: "传质传热限制审计 · 固定床催化颗粒 Weisz-Prater 内扩散与 Mears 等温判据",
    descriptionZh:
      "联合核算球形多孔催化剂颗粒的 Weisz-Prater 内扩散模数、Mears 外膜传质数与内外传热温差判据，验证实测速率是否处于本征动力学区。",
    args: [
      {
        observedRateMolPerKgCatS: 0.012,
        pelletDensityKgPerM3: 1450,
        bedPorosity: 0.4,
        pelletRadiusM: 0.00025,
        geometry: "sphere",
        effectiveDiffusivityM2PerS: 1.8e-6,
        massTransferCoeffMPerS: 0.045,
        bulkConcentrationMolPerM3: 25,
        reactionOrder: 1,
        heatTransferCoeffWPerM2K: 180,
        bulkTemperatureK: 523.15,
        deltaHRxnKJPerMol: -92,
        activationEnergyKJPerMol: 78,
        effectiveThermalConductivityWPerMK: 0.35,
      },
    ],
    parameterHints: [
      { name: "input.observedRateMolPerKgCatS", labelZh: "实测质量比反应速率 (-r_A')_obs", unit: "mol·kg⁻¹·s⁻¹" },
      { name: "input.pelletRadiusM", labelZh: "催化剂颗粒半径 R", unit: "m" },
      { name: "input.effectiveDiffusivityM2PerS", labelZh: "孔内有效扩散系数 D_e", unit: "m²·s⁻¹" },
      { name: "input.massTransferCoeffMPerS", labelZh: "外膜传质系数 k_c", unit: "m·s⁻¹" },
      { name: "input.bulkConcentrationMolPerM3", labelZh: "流体主体反应物浓度 C_Ab", unit: "mol·m⁻³" },
      { name: "input.deltaHRxnKJPerMol", labelZh: "反应摩尔焓变 ΔH_rxn", unit: "kJ·mol⁻¹" },
    ],
  },
  {
    engineId: "reactionOrderPowerLaw",
    domain: "kinetics",
    defaultFunction: "fitIntegratedRateLaws",
    labelZh: "积分速率方程比选 · 二级亲核取代衰减曲线 0/1/2/n 级动力学 AICc 判别",
    descriptionZh:
      "在未变形浓度空间上同时拟合零级、一级、二级与连续 n 级积分速率定律，输出反应级数、表观速率常数 k、半衰期 t₁/₂ 与 AICc 排名。",
    args: [
      [
        { time: 0, concentration: 0.2 },
        { time: 30, concentration: 0.1739 },
        { time: 60, concentration: 0.1538 },
        { time: 120, concentration: 0.125 },
        { time: 200, concentration: 0.1 },
        { time: 300, concentration: 0.08 },
        { time: 450, concentration: 0.0615 },
        { time: 600, concentration: 0.05 },
      ],
      { concentrationUnit: "M", timeUnit: "s" },
    ],
    parameterHints: [
      { name: "rawPoints[].time", labelZh: "反应时间 t", unit: "s" },
      { name: "rawPoints[].concentration", labelZh: "反应物瞬时浓度 C(t)", unit: "mol·L⁻¹" },
      { name: "options.concentrationUnit", labelZh: "浓度单位符号" },
      { name: "options.timeUnit", labelZh: "时间单位符号" },
    ],
  },
  {
    engineId: "catalystDeactivationTos",
    domain: "kinetics",
    defaultFunction: "fitPowerLawDeactivation",
    labelZh: "催化剂寿命评估 · 丙烷脱氢 PtSn/Al₂O₃ 烧结失活动力学与累积 TON 积分",
    descriptionZh:
      "拟合在线反应时间 (TOS) 下的 TOF 衰减曲线 (-da/dt = k_d·a²)，计算失活速率常数 k_d、本征半衰期、再生周期与再生前总转换数 TON。",
    args: [
      [
        { time: 0, tof: 180.0 },
        { time: 4, tof: 161.2 },
        { time: 8, tof: 145.8 },
        { time: 16, tof: 122.0 },
        { time: 24, tof: 104.7 },
        { time: 36, tof: 86.2 },
        { time: 48, tof: 73.1 },
        { time: 72, tof: 55.9 },
      ],
      { order: 2, regenerationActivityThreshold: 0.25 },
    ],
    parameterHints: [
      { name: "points[].time", labelZh: "在线运行时间 TOS", unit: "h" },
      { name: "points[].tof", labelZh: "瞬时转换频率 TOF(t)", unit: "h⁻¹" },
      { name: "options.order", labelZh: "失活级数 d (1/2/auto)" },
      { name: "options.regenerationActivityThreshold", labelZh: "触发再生的残余活性阈值 a_regen" },
    ],
  },
  {
    engineId: "vanTHoffEquilibrium",
    domain: "kinetics",
    defaultFunction: "fitVanTHoff",
    labelZh: "化学平衡热力学 · 水煤气变换反应 (WGS) van 't Hoff ΔH° / ΔS° 拟合",
    descriptionZh:
      "对 550–750 K 区间平衡常数 K_eq 执行 ln K_eq ~ 1/T 回归，严格传播协方差求标准反应焓 ΔH°、标准反应熵 ΔS°、ΔG° 与转折温度。",
    args: [
      [
        { temperatureK: 550, keq: 50.4 },
        { temperatureK: 600, keq: 24.6 },
        { temperatureK: 650, keq: 13.3 },
        { temperatureK: 700, keq: 7.89 },
        { temperatureK: 750, keq: 5.02 },
      ],
      { referenceTemperatureK: 298.15 },
    ],
    parameterHints: [
      { name: "points[].temperatureK", labelZh: "绝对温度 T", unit: "K" },
      { name: "points[].keq", labelZh: "无量纲化学平衡常数 K_eq" },
      { name: "options.referenceTemperatureK", labelZh: "标准热力学参考温度 T_ref", unit: "K" },
    ],
  },
  {
    engineId: "hammettLferBreakpoint",
    domain: "kinetics",
    defaultFunction: "fitHammettCorrelation",
    labelZh: "线性自由能关系 · 取代苯甲酸乙酯碱性水解 Hammett 反应常数 ρ 与折点检验",
    descriptionZh:
      "结合内置 51 种芳环取代基 σ 常数表回归 log₁₀(k_X) ~ ρ·σ，同时执行连续分段 F 检验排查竞争机理或决速步转变折点。",
    args: [
      [
        { substituent: "p-OMe", rateConstant: 0.00215 },
        { substituent: "p-Me", rateConstant: 0.00385 },
        { substituent: "H", rateConstant: 0.0098 },
        { substituent: "p-Cl", rateConstant: 0.0365 },
        { substituent: "m-Cl", rateConstant: 0.079 },
        { substituent: "p-CF3", rateConstant: 0.212 },
        { substituent: "p-CN", rateConstant: 0.415 },
        { substituent: "p-NO2", rateConstant: 0.812 },
      ],
      { sigmaScale: "sigma_p" },
    ],
    parameterHints: [
      { name: "points[].substituent", labelZh: "芳环取代基代号 (如 p-OMe, H, m-Cl, p-NO2)" },
      { name: "points[].rateConstant", labelZh: "实测反应速率常数 k_X", unit: "L·mol⁻¹·s⁻¹" },
      { name: "options.sigmaScale", labelZh: "Hammett 标度 (auto/sigma_p/sigma_m/sigma_plus/sigma_minus)" },
    ],
  },
  {
    engineId: "vtnaBurésKineticOverlay",
    domain: "kinetics",
    defaultFunction: "optimizeVtnaReactionOrders",
    labelZh: "变时间归一化动力学 · Pd 催化偶联反应 Burés VTNA 全程曲线重合求级数",
    descriptionZh:
      "无需数值微分放大噪声，直接对多组不同初始底物与催化剂浓度的全程浓度曲线执行 ∫[A]^α[B]^β[cat]^γ dt 归一化重合度 R² 寻优。",
    args: [
      [
        {
          runId: "Run-1 (标准条件)",
          initialAM: 0.2,
          initialBM: 0.24,
          initialCatM: 0.01,
          time: [0, 10, 20, 40, 60, 90, 120],
          substrateAM: [0.2, 0.1884, 0.1774, 0.1573, 0.1395, 0.1165, 0.0974],
        },
        {
          runId: "Run-2 (降低 [A]₀)",
          initialAM: 0.15,
          initialBM: 0.24,
          initialCatM: 0.01,
          time: [0, 10, 20, 40, 60, 90, 120],
          substrateAM: [0.15, 0.1413, 0.133, 0.118, 0.1047, 0.0874, 0.073],
        },
        {
          runId: "Run-3 (加倍 [cat]₀ 并提高 [B]₀)",
          initialAM: 0.2,
          initialBM: 0.36,
          initialCatM: 0.02,
          time: [0, 10, 20, 40, 60, 90],
          substrateAM: [0.2, 0.1774, 0.1573, 0.1238, 0.0974, 0.0679],
        },
      ],
      { overlayAxis: "extent" },
    ],
    parameterHints: [
      { name: "runs[].time", labelZh: "取样时间序列 t", unit: "min" },
      { name: "runs[].substrateAM", labelZh: "底物 A 浓度轨迹 [A](t)", unit: "mol·L⁻¹" },
      { name: "runs[].initialBM", labelZh: "共底物 B 初始浓度 [B]₀", unit: "mol·L⁻¹" },
      { name: "runs[].initialCatM", labelZh: "催化剂总浓度 [cat]₀", unit: "mol·L⁻¹" },
    ],
  },
  {
    engineId: "marcusPhotoredoxEt",
    domain: "kinetics",
    defaultFunction: "evaluateMarcusElectronTransfer",
    labelZh: "光氧化还原电子转移 · Marcus 活化能垒 ΔG‡、k_ET 速率与反转区判据",
    descriptionZh:
      "由电子转移自由能驱动力 ΔG⁰、总重组能 λ 与电子耦合矩阵元 |H_AB| 计算半经典 Marcus 速率常数 k_ET、Landau-Zener 绝热度与反转区裕度。",
    args: [
      {
        deltaGEv: -0.65,
        lambdaEv: 0.85,
        electronicCouplingEv: 0.015,
        temperatureK: 298.15,
      },
    ],
    parameterHints: [
      { name: "input.deltaGEv", labelZh: "电子转移吉布斯自由能变 ΔG⁰", unit: "eV" },
      { name: "input.lambdaEv", labelZh: "内外球总重组能 λ", unit: "eV" },
      { name: "input.electronicCouplingEv", labelZh: "电子耦合矩阵元 |H_AB|", unit: "eV" },
      { name: "input.temperatureK", labelZh: "反应温度 T", unit: "K" },
    ],
  },
  {
    engineId: "solidStateAvramiAutocat",
    domain: "kinetics",
    defaultFunction: "compareSolidStateKineticModels",
    labelZh: "固相拓扑化学动力学 · MOF 晶化成核生长 Avrami-Erofeev 与缩核模型比选",
    descriptionZh:
      "同步拟合 Prout-Tompkins 自催化、Avrami-Erofeev 成核生长及三维球形反应/灰层扩散缩核模型，按 AICc 甄别主导固相转化机理。",
    args: [
      [
        { time: 0, alpha: 0 },
        { time: 5, alpha: 0.0392 },
        { time: 10, alpha: 0.1479 },
        { time: 15, alpha: 0.3023 },
        { time: 20, alpha: 0.4727 },
        { time: 25, alpha: 0.6321 },
        { time: 35, alpha: 0.8591 },
        { time: 50, alpha: 0.9817 },
      ],
    ],
    parameterHints: [
      { name: "points[].time", labelZh: "固相反应时间 t", unit: "min" },
      { name: "points[].alpha", labelZh: "归一化转化分数 α ∈ [0, 1]" },
    ],
  },
  {
    engineId: "flowRtdDispersionPeclet",
    domain: "kinetics",
    defaultFunction: "analyzeFlowRtd",
    labelZh: "反应器停留时间分布 · 脉冲示踪 RTD 轴向扩散 Peclet 数与死区/旁路诊断",
    descriptionZh:
      "对脉冲示踪浓度响应曲线执行梯形归一化得 E(t)/F(t)，计算平均停留时间、Danckwerts 闭式 Peclet 数、等效串联釜数 N 及死区容积率。",
    args: [
      [
        { t: 0, concentration: 0 },
        { t: 2, concentration: 0.02 },
        { t: 4, concentration: 0.24 },
        { t: 6, concentration: 0.78 },
        { t: 8, concentration: 1.35 },
        { t: 10, concentration: 1.42 },
        { t: 12, concentration: 1.05 },
        { t: 15, concentration: 0.46 },
        { t: 18, concentration: 0.15 },
        { t: 22, concentration: 0.03 },
        { t: 26, concentration: 0 },
      ],
      {
        mode: "pulse",
        boundaryCondition: "closed-closed",
        reactorVolume: 0.5,
        volumetricFlowRate: 0.05,
      },
    ],
    parameterHints: [
      { name: "rawPoints[].t", labelZh: "示踪采样时间 t", unit: "min" },
      { name: "rawPoints[].concentration", labelZh: "出口示踪剂浓度 C(t)", unit: "g·L⁻¹" },
      { name: "options.reactorVolume", labelZh: "反应器几何容积 V", unit: "L" },
      { name: "options.volumetricFlowRate", labelZh: "体积流量 Q", unit: "L·min⁻¹" },
    ],
  },
  {
    engineId: "calorimetryRunawaySafety",
    domain: "kinetics",
    defaultFunction: "evaluateReactionRunawaySafety",
    labelZh: "反应量热与热失控安全 · 半间歇放热合成 ΔT_ad、MTSR、T_D24 与 Stoessel 分级",
    descriptionZh:
      "核算绝热温升 ΔT_ad、失控最高合成温度 MTSR、二次分解 TMR_ad = 24 h 临界温度 T_D24，并按 Stoessel 1–5 级热危险度给出工程联锁建议。",
    args: [
      {
        processTemperatureC: 45,
        mttC: 110,
        synthesisCalorimetry: {
          specificHeatCapacityJPerKgK: 1850,
          reactionEnthalpyKJPerMol: -145,
          concentrationMolPerL: 1.2,
          densityKgPerL: 0.98,
        },
        thermalAccumulationFraction: 0.22,
        decompositionKinetics: {
          activationEnergyKJPerMol: 135,
          specificHeatCapacityJPerKgK: 1850,
          refSpecificPowerWPerKg: 0.08,
          refTemperatureC: 120,
        },
      },
    ],
    parameterHints: [
      { name: "input.processTemperatureC", labelZh: "工艺操作温度 T_p", unit: "°C" },
      { name: "input.mttC", labelZh: "技术最高允许温度 MTT (如溶剂沸点)", unit: "°C" },
      { name: "input.synthesisCalorimetry.reactionEnthalpyKJPerMol", labelZh: "主反应摩尔焓变 ΔH_rxn", unit: "kJ·mol⁻¹" },
      { name: "input.thermalAccumulationFraction", labelZh: "未反应物料热累积分数 X_ac" },
      { name: "input.decompositionKinetics.activationEnergyKJPerMol", labelZh: "二次分解活化能 E_a,decomp", unit: "kJ·mol⁻¹" },
    ],
  },
  {
    engineId: "gasLiquidMassTransferHatta",
    domain: "kinetics",
    defaultFunction: "analyzeGasLiquidMassTransferRegime",
    labelZh: "气液传质与反应耦合 · 5 bar 加氢反应 Hatta 模数、增强因子 E 与氢饥饿诊断",
    descriptionZh:
      "基于温度修正的 H₂ Henry 溶解度与双膜-腹地耦合方程求解 Hatta 数、Van Krevelen 化学增强因子 E、液相主体饱和度与传质受限区。",
    args: [
      {
        solubility: {
          gas: "H2",
          temperatureK: 323.15,
          partialPressureBar: 5.0,
        },
        kLMPerS: 2.5e-4,
        interfacialAreaPerM: 240,
        liquidHoldup: 0.85,
        k2LPerMolS: 1.8,
        bulkConcentrationBMolPerL: 0.25,
      },
    ],
    parameterHints: [
      { name: "input.solubility.gas", labelZh: "内置气体组分 (H2/O2/CO2/CO/N2/CH4)" },
      { name: "input.solubility.partialPressureBar", labelZh: "气相分压 p_A", unit: "bar" },
      { name: "input.kLMPerS", labelZh: "液膜传质系数 k_L", unit: "m·s⁻¹" },
      { name: "input.interfacialAreaPerM", labelZh: "气液比界面积 a", unit: "m⁻¹" },
      { name: "input.k2LPerMolS", labelZh: "二级本征反应速率常数 k₂", unit: "L·mol⁻¹·s⁻¹" },
      { name: "input.bulkConcentrationBMolPerL", labelZh: "液相底物主体浓度 C_B,bulk", unit: "mol·L⁻¹" },
    ],
  },
  {
    engineId: "microkineticDegreeRateControl",
    domain: "kinetics",
    defaultFunction: "analyzeThreeStepAbCatalyticCycle",
    labelZh: "微观动力学循环 · 三步催化循环稳态表面覆盖度 θ* 与 Campbell 速率控制度 X_RC",
    descriptionZh:
      "求解 A + * ⇌ A* → B* ⇌ B + * 稳态位点平衡，定量输出各基元步 Campbell 速率控制度 X_RC（∑X_RC = 1）、热力学 DRC 与表观活化能。",
    args: [
      {
        k1Forward: 100,
        k1Reverse: 50,
        k2Forward: 2.5,
        k2Reverse: 0.1,
        k3Forward: 40,
        k3Reverse: 2.0,
        pressureA: 1.0,
        pressureB: 0.05,
        ea1ForwardKjPerMol: 25,
        ea1ReverseKjPerMol: 65,
        ea2ForwardKjPerMol: 82,
        ea2ReverseKjPerMol: 95,
        ea3ForwardKjPerMol: 58,
        ea3ReverseKjPerMol: 20,
      },
    ],
    parameterHints: [
      { name: "params.k1Forward", labelZh: "吸附步正向速率常数 k₁⁺", unit: "s⁻¹·bar⁻¹" },
      { name: "params.k2Forward", labelZh: "表面反应正向速率常数 k₂⁺", unit: "s⁻¹" },
      { name: "params.k3Forward", labelZh: "脱附步正向速率常数 k₃⁺", unit: "s⁻¹" },
      { name: "params.pressureA", labelZh: "反应物 A 活度/分压 P_A", unit: "bar" },
      { name: "params.ea2ForwardKjPerMol", labelZh: "表面反应正向活化能 E_a2⁺", unit: "kJ·mol⁻¹" },
    ],
  },

  // ==================== 2. ELECTRO-ENERGY (16) ====================
  {
    engineId: "referenceElectrodeConverter",
    domain: "electro-energy",
    defaultFunction: "convertReferencePotential",
    labelZh: "参比电极电位换算 · 碱性 OER 饱和 Ag/AgCl (pH 13) 精确换算为 vs RHE",
    descriptionZh:
      "按 2019 SI 精确法拉第/气体常数与温度校正系数，在 Ag/AgCl、SCE、Hg/HgO、SHE、RHE、Li/Li⁺ 与非水 Fc/Fc⁺ 标度间双向换算并给出真空费米能级。",
    args: [
      {
        potentialV: 0.62,
        from: "Ag/AgCl_sat",
        to: "RHE",
        pH: 13,
        temperatureK: 298.15,
      },
    ],
    parameterHints: [
      { name: "request.potentialV", labelZh: "实测工作电极电位 E", unit: "V" },
      { name: "request.from", labelZh: "源参比电极标度" },
      { name: "request.to", labelZh: "目标参比电极标度" },
      { name: "request.pH", labelZh: "电解液 pH" },
      { name: "request.temperatureK", labelZh: "电解池温度 T", unit: "K" },
    ],
  },
  {
    engineId: "kouteckyLevichRrde",
    domain: "electro-energy",
    defaultFunction: "analyzeKouteckyLevich",
    labelZh: "旋转圆盘电极 RDE · Pt/C 碱性氧还原 (0.1 M KOH) 多转速 K-L 电子转移数拟合",
    descriptionZh:
      "对 400–2500 rpm 多转速极化电流密度执行 1/|j| ~ ω⁻¹/² 线性回归，提取动力学电流密度 j_k、质量比活性与表观转移电子数 n。",
    args: [
      {
        electrolytePreset: "0.1M_KOH",
        potentialV: 0.8,
        catalystLoadingMgPerCm2: 0.1,
        points: [
          { rotationRpm: 400, currentDensityMaPerCm2: -2.39 },
          { rotationRpm: 900, currentDensityMaPerCm2: -3.3 },
          { rotationRpm: 1600, currentDensityMaPerCm2: -4.08 },
          { rotationRpm: 2025, currentDensityMaPerCm2: -4.43 },
          { rotationRpm: 2500, currentDensityMaPerCm2: -4.76 },
        ],
      },
    ],
    parameterHints: [
      { name: "input.electrolytePreset", labelZh: "O₂ 饱和电解液预设 (0.1M_KOH / 0.1M_HClO4)" },
      { name: "input.potentialV", labelZh: "取样圆盘电位 E", unit: "V vs RHE" },
      { name: "input.catalystLoadingMgPerCm2", labelZh: "催化剂面载量", unit: "mg·cm⁻²" },
      { name: "input.points[].rotationRpm", labelZh: "电极旋转速率", unit: "rpm" },
      { name: "input.points[].currentDensityMaPerCm2", labelZh: "圆盘电流密度 j", unit: "mA·cm⁻²" },
    ],
  },
  {
    engineId: "cvRandlesSevcikLaviron",
    domain: "electro-energy",
    defaultFunction: "computeCvRedoxMetrics",
    labelZh: "循环伏安氧化还原诊断 · 单电子氧化还原电对 E₁/₂、ΔE_p 与可逆性判别",
    descriptionZh:
      "由阳极/阴极峰电位与基线校正峰电流计算半波电位 E₁/₂、峰电位差 ΔE_p、峰电流比 |i_pa/i_pc| 并对比理论 Nernst 可逆极限。",
    args: [
      {
        epaV: 0.258,
        epcV: 0.199,
        ipaA: 1.42e-4,
        ipcA: -1.39e-4,
        electrons: 1,
        temperatureK: 298.15,
      },
    ],
    parameterHints: [
      { name: "input.epaV", labelZh: "阳极氧化峰电位 E_pa", unit: "V" },
      { name: "input.epcV", labelZh: "阴极还原峰电位 E_pc", unit: "V" },
      { name: "input.ipaA", labelZh: "阳极基线校正峰电流 i_pa", unit: "A" },
      { name: "input.ipcA", labelZh: "阴极基线校正峰电流 i_pc", unit: "A" },
      { name: "input.electrons", labelZh: "化学计量电子转移数 n" },
    ],
  },
  {
    engineId: "mottSchottkyBandDiagram",
    domain: "electro-energy",
    defaultFunction: "analyzeMottSchottkyBandDiagram",
    labelZh: "半导体能带表征 · 锐钛矿 TiO₂ Mott-Schottky 平带电位、施主密度与能带对齐 SVG",
    descriptionZh:
      "由空间电荷电容 1/C² ~ E 拟合导电类型、平带电位 E_fb 与施主浓度 N_D，耦合 3.20 eV 光学带隙输出导带/价带水分解对齐图 SVG。",
    args: [
      {
        materialName: "Anatase TiO2",
        dielectricConstant: 55,
        referenceElectrode: "Ag/AgCl_sat",
        pH: 7.0,
        temperatureK: 298.15,
        bandGapEv: 3.2,
        redoxPreset: "water_splitting",
        points: [
          { potentialV: -0.5, capacitanceUfPerCm2: 40.82 },
          { potentialV: -0.35, capacitanceUfPerCm2: 28.87 },
          { potentialV: -0.2, capacitanceUfPerCm2: 23.57 },
          { potentialV: -0.05, capacitanceUfPerCm2: 20.41 },
          { potentialV: 0.1, capacitanceUfPerCm2: 18.26 },
          { potentialV: 0.25, capacitanceUfPerCm2: 16.67 },
        ],
      },
    ],
    parameterHints: [
      { name: "input.dielectricConstant", labelZh: "半导体相对介电常数 ε_r" },
      { name: "input.bandGapEv", labelZh: "光学带隙 E_g", unit: "eV" },
      { name: "input.pH", labelZh: "测试电解液 pH" },
      { name: "input.points[].potentialV", labelZh: "外加偏压电位 E", unit: "V" },
      { name: "input.points[].capacitanceUfPerCm2", labelZh: "界面面积比电容 C/A", unit: "μF·cm⁻²" },
    ],
  },
  {
    engineId: "batteryGcdDifferentialDqDv",
    domain: "electro-energy",
    defaultFunction: "analyzeGcdCycle",
    labelZh: "锂电恒流充放电 · LiFePO₄ 正极首周库仑/能量效率与平滑 dQ/dV 相变峰提取",
    descriptionZh:
      "积分充放电比容量与质量比能量，计算库仑效率 CE%、能量效率 EE%、电压迟滞 ΔV，并通过电荷守恒高斯平滑提取 3.4 V 两相平台 dQ/dV 氧化还原对。",
    args: [
      {
        cycleNumber: 1,
        activeMassMg: 4.5,
        electrodeAreaCm2: 1.13,
        theoreticalCapacityMahPerG: 170,
        chargePoints: [
          { specificCapacityMahPerG: 0, voltageV: 2.85 },
          { specificCapacityMahPerG: 10, voltageV: 3.38 },
          { specificCapacityMahPerG: 35, voltageV: 3.43 },
          { specificCapacityMahPerG: 80, voltageV: 3.45 },
          { specificCapacityMahPerG: 125, voltageV: 3.47 },
          { specificCapacityMahPerG: 150, voltageV: 3.55 },
          { specificCapacityMahPerG: 162, voltageV: 4.0 },
        ],
        dischargePoints: [
          { specificCapacityMahPerG: 0, voltageV: 3.95 },
          { specificCapacityMahPerG: 12, voltageV: 3.44 },
          { specificCapacityMahPerG: 45, voltageV: 3.41 },
          { specificCapacityMahPerG: 90, voltageV: 3.4 },
          { specificCapacityMahPerG: 135, voltageV: 3.38 },
          { specificCapacityMahPerG: 152, voltageV: 3.2 },
          { specificCapacityMahPerG: 159, voltageV: 2.8 },
        ],
      },
    ],
    parameterHints: [
      { name: "input.activeMassMg", labelZh: "活性物质质量 m", unit: "mg" },
      { name: "input.theoreticalCapacityMahPerG", labelZh: "理论克容量", unit: "mAh·g⁻¹" },
      { name: "input.chargePoints[].specificCapacityMahPerG", labelZh: "充电累积比容量 q_chg", unit: "mAh·g⁻¹" },
      { name: "input.chargePoints[].voltageV", labelZh: "充电工作电压 V", unit: "V" },
      { name: "input.dischargePoints[].specificCapacityMahPerG", labelZh: "放电累积比容量 q_dis", unit: "mAh·g⁻¹" },
    ],
  },
  {
    engineId: "gittChemicalDiffusivity",
    domain: "electro-energy",
    defaultFunction: "computeWeppnerHugginsDiffusivity",
    labelZh: "恒电流间歇滴定 GITT · LiCoO₂ 正极固相 Li⁺ 化学扩散系数 Weppner-Huggins 计算",
    descriptionZh:
      "依据脉冲时长 τ、宿主摩尔体积 V_M、活性质量 m_B、接触面积 S 及稳态/瞬态电位增量比 (ΔE_s / ΔE_τ)² 计算固相离子化学扩散系数 D_GITT。",
    args: [
      {
        pulseDurationSec: 600,
        activeMassG: 0.012,
        molarVolumeCm3PerMol: 19.53,
        molarMassGPerMol: 97.87,
        electrodeAreaCm2: 1.13,
        deltaEsV: 0.018,
        deltaETauV: 0.042,
      },
    ],
    parameterHints: [
      { name: "input.pulseDurationSec", labelZh: "恒流脉冲持续时间 τ", unit: "s" },
      { name: "input.activeMassG", labelZh: "活性宿主材料质量 m_B", unit: "g" },
      { name: "input.molarVolumeCm3PerMol", labelZh: "宿主晶体摩尔体积 V_M", unit: "cm³·mol⁻¹" },
      { name: "input.molarMassGPerMol", labelZh: "宿主摩尔质量 M_B", unit: "g·mol⁻¹" },
      { name: "input.electrodeAreaCm2", labelZh: "电极电活性接触面积 S", unit: "cm²" },
      { name: "input.deltaEsV", labelZh: "弛豫稳态开路电位增量 ΔE_s", unit: "V" },
      { name: "input.deltaETauV", labelZh: "扣除 iR 降的脉冲电位变化 ΔE_τ", unit: "V" },
    ],
  },
  {
    engineId: "eisCpeWarburgBrug",
    domain: "electro-energy",
    defaultFunction: "computeBrugEffectiveCapacitance",
    labelZh: "电化学阻抗双电层校准 · 多孔 NiFe-LDH 电极 CPE 频散 Brug 有效电容与 ECSA",
    descriptionZh:
      "按 Brug 表面分布公式由 (Q, n, R_s, R_ct) 计算真实界面有效电容 C_eff 与电化学活性面积 ECSA，定量审计将原始 Q (S·sⁿ) 误作法拉的相对偏差。",
    args: [
      {
        cpeQ: 1.2e-3,
        cpeExponentN: 0.84,
        rsOhm: 4.2,
        rctOhm: 18.5,
        electrodeAreaCm2: 0.5,
        specificCapacitanceUfPerCm2: 40,
      },
    ],
    parameterHints: [
      { name: "input.cpeQ", labelZh: "常相位元件系数 Q", unit: "S·sⁿ" },
      { name: "input.cpeExponentN", labelZh: "常相位弥散指数 n ∈ (0, 1]" },
      { name: "input.rsOhm", labelZh: "溶液欧姆串联电阻 R_s", unit: "Ω" },
      { name: "input.rctOhm", labelZh: "电荷转移电阻 R_ct", unit: "Ω" },
      { name: "input.electrodeAreaCm2", labelZh: "电极几何面积 A_geo", unit: "cm²" },
      { name: "input.specificCapacitanceUfPerCm2", labelZh: "基准平双电层比电容 C_s", unit: "μF·cm⁻²" },
    ],
  },
  {
    engineId: "co2rrMultiProductClosure",
    domain: "electro-energy",
    defaultFunction: "evaluateCo2rrMultiProductClosure",
    labelZh: "CO₂ 电还原物料闭合 · Cu 气体扩散电极 C₂H₄/EtOH/CO/甲酸气液法拉第效率与能效审计",
    descriptionZh:
      "汇总在线 GC 气相与 NMR 液相多产物分电流密度、C₂⁺/C₁ 选择性、总法拉第效率 95%–105% 电荷守恒质控，以及半电池与全槽能量效率。",
    args: [
      {
        totalCurrentMa: 200,
        electrodeAreaCm2: 1.0,
        electrolysisDurationS: 3600,
        catholyteVolumeMl: 15,
        cathodePotentialV_RHE: -0.72,
        uncompensatedResistanceOhm: 1.2,
        fullCellVoltageV: 2.85,
        gasFlow: {
          sccm: 20,
          referenceStandard: "AMBIENT_298K_1ATM",
          inletCo2FlowMlPerMin: 22,
        },
        gasProducts: [
          { product: "C2H4", concentrationPpm: 6000 },
          { product: "CO", concentrationPpm: 11000 },
          { product: "H2", concentrationPpm: 9000 },
        ],
        liquidProducts: [
          { product: "EtOH", concentrationMm: 8.2 },
          { product: "formate", concentrationMm: 13.5 },
        ],
        targetProducts: ["C2H4", "EtOH"],
      },
    ],
    parameterHints: [
      { name: "input.totalCurrentMa", labelZh: "总电解电流 |I|", unit: "mA" },
      { name: "input.electrodeAreaCm2", labelZh: "电极有效几何面积 A", unit: "cm²" },
      { name: "input.electrolysisDurationS", labelZh: "恒流电解时间 t", unit: "s" },
      { name: "input.gasFlow.sccm", labelZh: "尾气体积流量", unit: "sccm" },
      { name: "input.gasProducts[].concentrationPpm", labelZh: "气相产物在线 GC 浓度", unit: "ppm" },
      { name: "input.liquidProducts[].concentrationMm", labelZh: "阴极液相产物累积浓度", unit: "mmol·L⁻¹" },
    ],
  },
  {
    engineId: "pecIpceSolarToHydrogen",
    domain: "electro-energy",
    defaultFunction: "integrateIpceOverAm15g",
    labelZh: "光电催化光谱校验 · BiVO₄ 光阳极 IPCE 在 ASTM G173 AM1.5G 光谱下的积分光电流",
    descriptionZh:
      "将单色光 IPCE(λ) 动作光谱与标准 AM1.5G 太阳光子通量做梯形求积，核查太阳光模拟器实测光电流 J_sc 是否存在光谱失配虚标并输出双轴 SVG。",
    args: [
      {
        spectrum: [
          { wavelengthNm: 320, ipcePercent: 62 },
          { wavelengthNm: 360, ipcePercent: 74 },
          { wavelengthNm: 400, ipcePercent: 78 },
          { wavelengthNm: 440, ipcePercent: 72 },
          { wavelengthNm: 470, ipcePercent: 56 },
          { wavelengthNm: 500, ipcePercent: 24 },
          { wavelengthNm: 520, ipcePercent: 4 },
          { wavelengthNm: 540, ipcePercent: 0 },
        ],
        measuredSolarPhotocurrentMaPerCm2: 4.35,
        mismatchTolerancePercent: 10,
      },
    ],
    parameterHints: [
      { name: "input.spectrum[].wavelengthNm", labelZh: "单色光波长 λ", unit: "nm" },
      { name: "input.spectrum[].ipcePercent", labelZh: "入射光子-电流转换效率 IPCE", unit: "%" },
      { name: "input.measuredSolarPhotocurrentMaPerCm2", labelZh: "1-sun 模拟太阳光实测光电流密度", unit: "mA·cm⁻²" },
      { name: "input.mismatchTolerancePercent", labelZh: "允许光谱失配容差阈值", unit: "%" },
    ],
  },
  {
    engineId: "supercapacitorRagone",
    domain: "electro-energy",
    defaultFunction: "analyzeSupercapacitorRagone",
    labelZh: "超级电容器倍率与 Ragone 图 · 对称多孔碳器件能量积分比电容、ESR 与双对数 SVG",
    descriptionZh:
      "分析不同电流密度下的恒流充放电曲线，计算 IUPAC 能量积分电容、欧姆内阻 ESR、倍率保持率与 RC 弛豫时间常数，并渲染含等时线的 Ragone SVG。",
    args: [
      {
        series: [
          {
            id: "ac-sym-cell",
            name: "多孔活性炭对称超级电容器 (2.7 V)",
            activeMassMg: 4.0,
            cellConfiguration: "two_electrode_symmetric",
            gcdRuns: [
              {
                label: "1 A/g",
                currentMa: 4.0,
                points: [
                  { timeSec: 0, potentialV: 0.0, phase: "charge" },
                  { timeSec: 40.5, potentialV: 2.7, phase: "charge" },
                  { timeSec: 40.51, potentialV: 2.66, phase: "discharge" },
                  { timeSec: 60.0, potentialV: 1.33, phase: "discharge" },
                  { timeSec: 79.9, potentialV: 0.0, phase: "discharge" },
                ],
              },
              {
                label: "5 A/g",
                currentMa: 20.0,
                points: [
                  { timeSec: 0, potentialV: 0.0, phase: "charge" },
                  { timeSec: 7.4, potentialV: 2.7, phase: "charge" },
                  { timeSec: 7.41, potentialV: 2.5, phase: "discharge" },
                  { timeSec: 10.8, potentialV: 1.25, phase: "discharge" },
                  { timeSec: 14.2, potentialV: 0.0, phase: "discharge" },
                ],
              },
            ],
          },
        ],
      },
    ],
    parameterHints: [
      { name: "input.series[].activeMassMg", labelZh: "双电极活性物质总质量", unit: "mg" },
      { name: "input.series[].cellConfiguration", labelZh: "器件构型 (two_electrode_symmetric / three_electrode)" },
      { name: "input.series[].gcdRuns[].currentMa", labelZh: "恒流充放电电流 I", unit: "mA" },
      { name: "input.series[].gcdRuns[].points[].timeSec", labelZh: "采样时间 t", unit: "s" },
      { name: "input.series[].gcdRuns[].points[].potentialV", labelZh: "器件电压 V", unit: "V" },
    ],
  },
  {
    engineId: "pourbaixStabilityWindow",
    domain: "electro-energy",
    defaultFunction: "computeWaterStabilityAtPh",
    labelZh: "水溶液电化学稳定窗 · 中性电解液 (pH 7.0) 热力学与实际 HER/OER 分解边界",
    descriptionZh:
      "计算指定 pH、温度与气体分压下水析氢 (HER) 与析氧 (OER) 的热力学平衡电位（vs SHE 及 vs RHE）以及叠加动力学过电位后的实际稳定电化学窗口。",
    args: [
      7.0,
      {
        temperatureK: 298.15,
        hydrogenPressureBar: 1.0,
        oxygenPressureBar: 1.0,
        herOverpotentialV: 0.08,
        oerOverpotentialV: 0.28,
      },
    ],
    parameterHints: [
      { name: "pH", labelZh: "水溶液电解质 pH" },
      { name: "options.temperatureK", labelZh: "绝对温度 T", unit: "K" },
      { name: "options.herOverpotentialV", labelZh: "析氢动力学过电位裕度 η_HER", unit: "V" },
      { name: "options.oerOverpotentialV", labelZh: "析氧动力学过电位裕度 η_OER", unit: "V" },
    ],
  },
  {
    engineId: "butlerVolmerFitter",
    domain: "electro-energy",
    defaultFunction: "fitButlerVolmer",
    labelZh: "电极动力学非线性拟合 · 全区间阴阳极 Butler-Volmer 交换电流密度 j₀ 与传递系数",
    descriptionZh:
      "直接拟合涵盖微极化区与中等/高过电位区的完整双分支 Butler-Volmer 方程，同时交叉核验微极化线性极化电阻 R_p = RT/(nFj₀) 自洽性。",
    args: [
      [
        { etaV: -0.12, currentDensity: -11.19 },
        { etaV: -0.08, currentDensity: -5.11 },
        { etaV: -0.04, currentDensity: -2.0 },
        { etaV: -0.01, currentDensity: -0.466 },
        { etaV: -0.005, currentDensity: -0.233 },
        { etaV: 0.005, currentDensity: 0.235 },
        { etaV: 0.01, currentDensity: 0.474 },
        { etaV: 0.04, currentDensity: 2.13 },
        { etaV: 0.08, currentDensity: 5.79 },
        { etaV: 0.12, currentDensity: 13.49 },
      ],
      {
        temperatureK: 298.15,
        electronsTransferred: 1,
        currentDensityUnit: "mA/cm2",
      },
    ],
    parameterHints: [
      { name: "points[].etaV", labelZh: "表面过电位 η = E - E_eq", unit: "V" },
      { name: "points[].currentDensity", labelZh: "净法拉第电流密度 j", unit: "mA·cm⁻²" },
      { name: "options.temperatureK", labelZh: "绝对温度 T", unit: "K" },
      { name: "options.electronsTransferred", labelZh: "化学计量电子数 n" },
    ],
  },
  {
    engineId: "ionicConductivityVtf",
    domain: "electro-energy",
    defaultFunction: "compareArrheniusAndVtf",
    labelZh: "固态电解质离子输运 · PEO-LiTFSI 聚合物变温电导率 VTF 与 Arrhenius 机理判别",
    descriptionZh:
      "在对数电导率空间同步拟合晶格跳跃 Arrhenius 模型与链段松弛耦合 Vogel-Tammann-Fulcher (T₀, B) 模型，通过 ΔBIC 判定主导离子传导机制。",
    args: [
      [
        { temperatureK: 303.15, sigma: 0.0154 },
        { temperatureK: 313.15, sigma: 0.0469 },
        { temperatureK: 323.15, sigma: 0.116 },
        { temperatureK: 333.15, sigma: 0.246 },
        { temperatureK: 343.15, sigma: 0.464 },
        { temperatureK: 353.15, sigma: 0.795 },
        { temperatureK: 363.15, sigma: 1.265 },
      ],
      { conductivityUnit: "mS/cm" },
    ],
    parameterHints: [
      { name: "points[].temperatureK", labelZh: "测试绝对温度 T", unit: "K" },
      { name: "points[].sigma", labelZh: "体相离子电导率 σ", unit: "mS·cm⁻¹" },
      { name: "options.conductivityUnit", labelZh: "电导率单位 (mS/cm 或 S/cm)" },
    ],
  },
  {
    engineId: "electrolyzerVoltageBreakdown",
    domain: "electro-energy",
    defaultFunction: "computeElectrolyzerVoltageBreakdown",
    labelZh: "水电解槽压降拆解 · PEM 电解水 (80 °C, 30 bar H₂, 2 A/cm²) 过电位与制氢单位电耗",
    descriptionZh:
      "将工作槽压精确拆解为高温高压可逆电动势 E_rev(T,P)、阴阳极活化过电位、质子交换膜欧姆压降 j·ASR 与浓差极化，并核算 HHV/LHV 能效与 kWh/kg H₂ 电耗。",
    args: [
      {
        mode: "water",
        currentDensityACm2: 2.0,
        waterConditions: {
          temperatureK: 353.15,
          cathodePressureBar: 30,
          anodePressureBar: 1.0,
          gasHumidityMode: "saturated",
        },
        anodeKineticOverpotentialV: 0.31,
        cathodeKineticOverpotentialV: 0.06,
        asrOhmCm2: 0.11,
        massTransportOverpotentialV: 0.03,
        faradaicEfficiency: 0.99,
      },
    ],
    parameterHints: [
      { name: "input.currentDensityACm2", labelZh: "工作电流密度 j", unit: "A·cm⁻²" },
      { name: "input.waterConditions.temperatureK", labelZh: "电解槽工作温度 T", unit: "K" },
      { name: "input.waterConditions.cathodePressureBar", labelZh: "阴极氢气侧总压 P_cat", unit: "bar" },
      { name: "input.anodeKineticOverpotentialV", labelZh: "阳极 OER 活化过电位 η_an", unit: "V" },
      { name: "input.asrOhmCm2", labelZh: "膜与接触总面比电阻 ASR", unit: "Ω·cm²" },
      { name: "input.faradaicEfficiency", labelZh: "产氢法拉第效率 FE ∈ (0, 1]" },
    ],
  },
  {
    engineId: "cheSabatierVolcanoSvg",
    domain: "electro-energy",
    defaultFunction: "analyzeHerChe",
    labelZh: "计算氢电极 CHE 热力学 · Pt(111) 表面氢吸附自由能 ΔG_H* 与极限电位分析",
    descriptionZh:
      "按 Nørskov 计算氢电极框架评估 Volmer/Heyrovsky 析氢基元步自由能阶梯、电位决定步 PDS、极限电位 U_L 与理论过电位 η_THEO。",
    args: [
      {
        deltaGH: -0.09,
        potentialV: -0.05,
        potentialScale: "RHE",
        pH: 0,
        temperatureK: 298.15,
      },
    ],
    parameterHints: [
      { name: "input.deltaGH", labelZh: "氢吸附标准自由能 ΔG_H*", unit: "eV" },
      { name: "input.potentialV", labelZh: "施加电极电位 U", unit: "V" },
      { name: "input.potentialScale", labelZh: "电位参考标度 (RHE / SHE)" },
      { name: "input.pH", labelZh: "电解质 pH" },
    ],
  },
  {
    engineId: "cottrellAnsonChrono",
    domain: "electro-energy",
    defaultFunction: "analyzeCottrellChronoamperometry",
    labelZh: "计时电流法 Cottrell 方程 · 5 mM 铁氰化钾阶跃扩散电流测定扩散系数 D",
    descriptionZh:
      "通过 i ~ t⁻¹/² 线性回归与 |i|·t¹/² Cottrell 乘积平台一致性检验，由玻碳圆盘阶跃响应精确测定电活性物种液相扩散系数 D。",
    args: [
      {
        bulkConcentrationMm: 5.0,
        electronsTransferred: 1,
        areaCm2: 0.0707,
        points: [
          { timeSec: 0.25, currentUa: 106.16 },
          { timeSec: 0.5, currentUa: 75.07 },
          { timeSec: 1.0, currentUa: 53.08 },
          { timeSec: 2.0, currentUa: 37.53 },
          { timeSec: 4.0, currentUa: 26.54 },
          { timeSec: 8.0, currentUa: 18.77 },
        ],
      },
    ],
    parameterHints: [
      { name: "input.bulkConcentrationMm", labelZh: "电活性物种本体浓度 C₀*", unit: "mmol·L⁻¹" },
      { name: "input.electronsTransferred", labelZh: "电子转移数 n" },
      { name: "input.areaCm2", labelZh: "电极电活性面积 A", unit: "cm²" },
      { name: "input.points[].timeSec", labelZh: "电位阶跃采样时间 t", unit: "s" },
      { name: "input.points[].currentUa", labelZh: "计时响应电流 i(t)", unit: "μA" },
    ],
  },
] as const;
