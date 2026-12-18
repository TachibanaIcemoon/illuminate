/**
 * Curated Scientific Presets for Domain 3 (`spectroscopy`, 16 engines) and
 * Domain 7 (`materials`, 16 engines) — 32 deterministic scientific presets in total.
 *
 * Every preset targets the canonical `defaultFunction` registered in
 * `SCIENTIFIC_ENGINE_CATALOG`, supplies physically authentic laboratory/DFT sample
 * arguments (`args`), and provides Chinese parameter hints (`parameterHints`) with units.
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

export const SPECTROSCOPY_AND_MATERIALS_PRESETS: readonly EnginePresetSpec[] = [
  // ==================== SPECTROSCOPY (16) ====================
  {
    engineId: "xrdScherrerWilliamsonHall",
    domain: "spectroscopy",
    defaultFunction: "computeScherrerCrystalliteSize",
    labelZh: "锐钛矿 TiO₂ (101) 主峰 XRD Scherrer 晶粒尺寸核算",
    descriptionZh:
      "基于 Cu Kα 辐射 (λ = 1.5406 Å) 在 2θ = 25.28° 处的实测半峰全宽，扣除 LaB₆ 标样仪器展宽后计算相干晶粒尺寸 D 与位错密度。",
    args: [
      {
        twoThetaDeg: 25.28,
        fwhmDeg: 0.46,
        fwhmInstrumentalDeg: 0.08,
        anode: "Cu_Ka",
        shapeFactorK: 0.9,
        hkl: [1, 0, 1],
        label: "Anatase TiO2 (101)",
      },
    ],
    parameterHints: [
      { name: "twoThetaDeg", labelZh: "布拉格衍射角 2θ", unit: "°" },
      { name: "fwhmDeg", labelZh: "实测衍射峰半峰全宽 FWHM", unit: "°" },
      { name: "fwhmInstrumentalDeg", labelZh: "仪器固有展宽 FWHM_inst", unit: "°" },
      { name: "anode", labelZh: "X 射线阳极靶材" },
      { name: "shapeFactorK", labelZh: "Scherrer 晶粒形状因子 K" },
    ],
  },
  {
    engineId: "uvVisKubelkaMunkTauc",
    domain: "spectroscopy",
    defaultFunction: "analyzeUvVisKubelkaMunkTauc",
    labelZh: "半导体光催化剂漫反射 UV-Vis Kubelka-Munk 与双模式 Tauc 带隙拟合",
    descriptionZh:
      "由 310–560 nm 粉末漫反射光谱 (%R) 计算 Kubelka-Munk 函数 F(R)，采用 Makula 亚带隙基线交点法对比直接与间接跃迁光学带隙 Eg 并生成 Tauc SVG。",
    args: [
      [
        { wavelengthNm: 310, reflectancePercent: 13.0 },
        { wavelengthNm: 320, reflectancePercent: 13.5 },
        { wavelengthNm: 330, reflectancePercent: 17.5 },
        { wavelengthNm: 340, reflectancePercent: 23.4 },
        { wavelengthNm: 350, reflectancePercent: 32.1 },
        { wavelengthNm: 360, reflectancePercent: 44.3 },
        { wavelengthNm: 370, reflectancePercent: 59.5 },
        { wavelengthNm: 380, reflectancePercent: 78.0 },
        { wavelengthNm: 390, reflectancePercent: 89.2 },
        { wavelengthNm: 405, reflectancePercent: 91.2 },
        { wavelengthNm: 425, reflectancePercent: 91.8 },
        { wavelengthNm: 450, reflectancePercent: 92.2 },
        { wavelengthNm: 480, reflectancePercent: 92.5 },
        { wavelengthNm: 520, reflectancePercent: 92.8 },
        { wavelengthNm: 560, reflectancePercent: 93.0 },
      ],
      {
        baselineMode: "makula",
      },
    ],
    parameterHints: [
      { name: "points", labelZh: "波长-漫反射率光谱序列 (λ, %R)", unit: "nm / %" },
      { name: "baselineMode", labelZh: "亚带隙基线偏移校正模式" },
    ],
  },
  {
    engineId: "betRouquerolPorosity",
    domain: "spectroscopy",
    defaultFunction: "analyzePhysisorptionPorosity",
    labelZh: "介孔 γ-Al₂O₃ 载体 77 K N₂ 吸脱附 Rouquerol BET 与 BJH 孔径分析",
    descriptionZh:
      "自动筛选满足 ISO 9277 四项 Rouquerol 判据的 BET 线性区求比表面积 S_BET，结合 Harkins-Jura t-plot 微孔体积与脱附支 Kelvin-Halsey BJH 介孔分布。",
    args: [
      {
        adsorbate: "N2_77K",
        uptakeUnit: "cm3_STP_g",
        adsorptionPoints: [
          { relativePressure: 0.02, uptake: 52.09 },
          { relativePressure: 0.05, uptake: 65.25 },
          { relativePressure: 0.08, uptake: 71.19 },
          { relativePressure: 0.12, uptake: 76.85 },
          { relativePressure: 0.16, uptake: 81.84 },
          { relativePressure: 0.2, uptake: 86.79 },
          { relativePressure: 0.25, uptake: 93.32 },
          { relativePressure: 0.3, uptake: 100.53 },
          { relativePressure: 0.38, uptake: 113.8 },
          { relativePressure: 0.45, uptake: 127.4 },
          { relativePressure: 0.55, uptake: 152.0 },
          { relativePressure: 0.65, uptake: 210.5 },
          { relativePressure: 0.75, uptake: 345.0 },
          { relativePressure: 0.85, uptake: 418.0 },
          { relativePressure: 0.95, uptake: 446.0 },
          { relativePressure: 0.985, uptake: 455.0 },
        ],
        desorptionPoints: [
          { relativePressure: 0.985, uptake: 455.0 },
          { relativePressure: 0.95, uptake: 447.0 },
          { relativePressure: 0.85, uptake: 426.0 },
          { relativePressure: 0.75, uptake: 392.0 },
          { relativePressure: 0.65, uptake: 295.0 },
          { relativePressure: 0.55, uptake: 178.0 },
          { relativePressure: 0.45, uptake: 131.0 },
          { relativePressure: 0.38, uptake: 114.5 },
        ],
      },
    ],
    parameterHints: [
      { name: "adsorbate", labelZh: "物理吸附探针气体 (N2_77K / Ar_87K)" },
      { name: "uptakeUnit", labelZh: "比吸附量单位", unit: "cm³(STP)/g" },
      { name: "adsorptionPoints", labelZh: "吸附分支等温线 (P/P₀, V_ads)", unit: "cm³(STP)/g" },
      { name: "desorptionPoints", labelZh: "脱附分支等温线 (P/P₀, V_des)", unit: "cm³(STP)/g" },
    ],
  },
  {
    engineId: "tgaDtgKissingerPyrolysis",
    domain: "spectroscopy",
    defaultFunction: "fitKissingerActivationEnergy",
    labelZh: "多升温速率 TGA/DTG 峰值温度 Kissinger 热解活化能拟合",
    descriptionZh:
      "利用 5、10、15、20 K/min 四组线性升温速率下的 DTG 最大失重速率峰温 Tp，按 ln(β/Tp²) ~ 1/Tp 线性回归求表观热解活化能 Ea 与指前因子 A。",
    args: [
      [
        { heatingRateKPerMin: 5, peakTemperature: 698.4, temperatureUnit: "K" },
        { heatingRateKPerMin: 10, peakTemperature: 714.2, temperatureUnit: "K" },
        { heatingRateKPerMin: 15, peakTemperature: 723.8, temperatureUnit: "K" },
        { heatingRateKPerMin: 20, peakTemperature: 730.9, temperatureUnit: "K" },
      ],
    ],
    parameterHints: [
      { name: "heatingRateKPerMin", labelZh: "线性升温速率 β", unit: "K/min" },
      { name: "peakTemperature", labelZh: "DTG 最大失重峰温 Tp", unit: "K" },
      { name: "temperatureUnit", labelZh: "输入温度单位 (K / C)" },
    ],
  },
  {
    engineId: "xpsChargeSpinOrbitAudit",
    domain: "spectroscopy",
    defaultFunction: "auditSpinOrbitDoublet",
    labelZh: "PdO 催化剂 Pd 3d (3d₅/₂–3d₃/₂) XPS 自旋轨道双峰物理约束审计",
    descriptionZh:
      "针对单色化 Al Kα 激发的 Pd²⁺ 3d 双峰分峰结果，核验 3:2 简并面积比、5.26 eV 自旋轨道裂分间距 ΔE 与半峰宽比值的量子力学合规性。",
    args: [
      {
        id: "Pd3d-PdO-surface",
        coreLevel: "Pd 3d",
        chemicalState: "Pd2+",
        highJComponent: {
          bindingEnergyEv: 336.8,
          area: 15000,
          fwhmEv: 1.32,
        },
        lowJComponent: {
          bindingEnergyEv: 342.06,
          area: 10000,
          fwhmEv: 1.34,
        },
      },
      {
        anodeSource: "Al_Ka_mono",
      },
      0,
    ],
    parameterHints: [
      { name: "coreLevel", labelZh: "XPS 芯能级轨道名称" },
      { name: "highJComponent.bindingEnergyEv", labelZh: "高 J 分支结合能 (3d₅/₂)", unit: "eV" },
      { name: "lowJComponent.bindingEnergyEv", labelZh: "低 J 分支结合能 (3d₃/₂)", unit: "eV" },
      { name: "highJComponent.area", labelZh: "高 J 分支积分面积", unit: "CPS·eV" },
      { name: "highJComponent.fwhmEv", labelZh: "单组分半峰全宽 FWHM", unit: "eV" },
    ],
  },
  {
    engineId: "nmrFulmerResidualImpurity",
    domain: "spectroscopy",
    defaultFunction: "identifyFulmerNmrImpurities",
    labelZh: "CDCl₃ 核磁谱图中微量乙酸乙酯、二氯甲烷与水分的 Fulmer 指纹指认",
    descriptionZh:
      "对照 Fulmer 2010 标准化学位移库自动识别锁场残余溶剂峰及后处理残留 EtOAc/DCM/H₂O，并按积分化学计量比估算杂质摩尔当量与质量纯度。",
    args: [
      {
        solvent: "CDCl3",
        analyteMolecularWeight: 284.35,
        analyteEquivalents: 1.0,
        peaks1H: [
          { shiftPpm: 7.26, multiplicity: "s", integral: 0.12 },
          { shiftPpm: 5.3, multiplicity: "s", integral: 0.2 },
          { shiftPpm: 4.12, multiplicity: "q", integral: 0.4, couplingHz: 7.1 },
          { shiftPpm: 2.05, multiplicity: "s", integral: 0.6 },
          { shiftPpm: 1.58, multiplicity: "br s", integral: 0.5 },
          { shiftPpm: 1.26, multiplicity: "t", integral: 0.6, couplingHz: 7.1 },
        ],
      },
    ],
    parameterHints: [
      { name: "solvent", labelZh: "氘代核磁锁场溶剂" },
      { name: "peaks1H", labelZh: "实测 ¹H NMR 峰位移与积分列表", unit: "ppm" },
      { name: "analyteMolecularWeight", labelZh: "目标分析物分子量", unit: "g/mol" },
      { name: "analyteEquivalents", labelZh: "目标物归一化基准当量", unit: "eq" },
    ],
  },
  {
    engineId: "ftirVibrationalHookeAssigner",
    domain: "spectroscopy",
    defaultFunction: "predictPresetIsotopicShift",
    labelZh: "羰基 C=O 红外伸缩振动 (1715 cm⁻¹) ¹⁶O → ¹⁸O 同位素红移预测",
    descriptionZh:
      "依据 NIST 精确核素原子质量与折合质量 Hooke 简谐/Morse 非谐振子模型，计算同位素标记后的红外特征峰波数红移量与化学键力常数。",
    args: [1715, ["12C", "16O"], "16O->18O", 0.006],
    parameterHints: [
      { name: "referenceWavenumberCm1", labelZh: "未标记基准红外波数 ν₀", unit: "cm⁻¹" },
      { name: "referenceBond", labelZh: "基准成键核素对 [A, B]" },
      { name: "preset", labelZh: "同位素取代方案" },
      { name: "anharmonicityChiE", labelZh: "Morse 非谐性修正系数 χe" },
    ],
  },
  {
    engineId: "hplcResolutionVanDeemter",
    domain: "spectroscopy",
    defaultFunction: "analyzeChromatogramSuitability",
    labelZh: "反相 HPLC 偶联产物与内标峰 USP/EP 系统适用性 (Rs / N / Tf) 核算",
    descriptionZh:
      "针对 150 mm (3.5 μm 填料) 反相色谱柱分离谱图，计算保留因子 k'、理论塔板数 N、有效塔板数、5% 峰高 USP 拖尾因子 Tf 与相邻峰基线分离度 Rs。",
    args: [
      [
        {
          name: "苯甲酸甲酯内标",
          retentionTime: 3.42,
          widthAtBaseline: 0.21,
          widthAtHalfHeight: 0.124,
          widthAt5PercentHeight: 0.26,
          frontHalfWidthAt5Percent: 0.122,
        },
        {
          name: "4-甲氧基联苯产物",
          retentionTime: 5.18,
          widthAtBaseline: 0.28,
          widthAtHalfHeight: 0.165,
          widthAt5PercentHeight: 0.34,
          frontHalfWidthAt5Percent: 0.155,
        },
      ],
      {
        deadTime: 1.05,
        columnLengthMm: 150,
        particleDiameterUm: 3.5,
        preferredMethod: "usp-tangent",
      },
    ],
    parameterHints: [
      { name: "peaks", labelZh: "色谱峰保留时间与峰宽参数数组", unit: "min" },
      { name: "deadTime", labelZh: "色谱柱死时间 t₀", unit: "min" },
      { name: "columnLengthMm", labelZh: "色谱柱长度 L", unit: "mm" },
      { name: "particleDiameterUm", labelZh: "固定相填料粒径 dp", unit: "μm" },
    ],
  },
  {
    engineId: "qnmrInternalStandardAssay",
    domain: "spectroscopy",
    defaultFunction: "computeQnmrInternalStandardAssay",
    labelZh: "1,3,5-三甲氧基苯内标 ¹H qNMR 绝对质量纯度、原位产率与 5·T₁ 弛豫审计",
    descriptionZh:
      "基于认证内标 TMB (Ar-H, 3H) 与待测联苯双独立报告峰积分面积，计算绝对质量纯度%、相对于限量底物的摩尔产率%、多峰 RSD% 及弛豫延迟充分性。",
    args: [
      {
        standard: {
          standardId: "1,3,5-trimethoxybenzene",
          signalKey: "aromatic_3H",
          massMg: 8.42,
          integral: 1.0,
          purityPercent: 99.9,
        },
        analyte: {
          name: "4-甲氧基联苯粗品",
          molecularWeightGPerMol: 184.23,
          sampleMassMg: 19.25,
          limitingSubstrateMmol: 0.11,
          signals: [
            {
              label: "Ar-H doublet (2H)",
              protonCount: 2,
              integral: 1.306,
              chemicalShiftPpm: 7.53,
              t1Seconds: 2.8,
            },
            {
              label: "OCH3 singlet (3H)",
              protonCount: 3,
              integral: 1.959,
              chemicalShiftPpm: 3.85,
              t1Seconds: 1.9,
            },
          ],
        },
        acquisition: {
          relaxationDelayD1Seconds: 25,
          acquisitionTimeAqSeconds: 4.0,
          pulseFlipAngleDeg: 90,
          solvent: "CDCl3",
        },
      },
    ],
    parameterHints: [
      { name: "standard.massMg", labelZh: "认证内标称量质量 m_std", unit: "mg" },
      { name: "standard.integral", labelZh: "内标报告峰积分面积 I_std" },
      { name: "analyte.sampleMassMg", labelZh: "待测样品称量质量 m_sample", unit: "mg" },
      { name: "analyte.molecularWeightGPerMol", labelZh: "待测物分子量 MW_x", unit: "g/mol" },
      { name: "acquisition.relaxationDelayD1Seconds", labelZh: "脉冲弛豫延迟 D1", unit: "s" },
    ],
  },
  {
    engineId: "icpDigestionMetalLoading",
    domain: "spectroscopy",
    defaultFunction: "runCatalystIcpMassBalance",
    labelZh: "5 wt% Pd/C 催化剂王水消解 ICP 实测负载量与反应滤液浸出物料衡算",
    descriptionZh:
      "由新鲜催化剂消解定容体积、稀释倍数与空白扣除 ppm 读数计算干基 Pd wt%，并结合反应后滤液体积核算钯浸出率% 与产物最大金属残留 ppm。",
    args: [
      {
        freshDigestion: {
          digestedCatalystMassMg: 25.0,
          volumetricFlaskVolumeMl: 50.0,
          dilutionFactor: 5,
          moistureLossPercent: 1.5,
          analytes: [
            {
              element: "Pd",
              measuredReading: 4.92,
              blankReading: 0.02,
              unit: "ppm",
              nominalWtPercent: 5.0,
            },
          ],
        },
        catalystMassInReactorMg: 20.0,
        totalFiltrateVolumeMl: 15.0,
        filtrateDilutionFactor: 2,
        isolatedProductMassMg: 180.0,
        filtrateAnalytes: [
          {
            element: "Pd",
            measuredReading: 0.18,
            blankReading: 0.01,
            unit: "ppm",
          },
        ],
      },
    ],
    parameterHints: [
      { name: "freshDigestion.digestedCatalystMassMg", labelZh: "消解催化剂称样量", unit: "mg" },
      { name: "freshDigestion.volumetricFlaskVolumeMl", labelZh: "消解液定容体积", unit: "mL" },
      { name: "catalystMassInReactorMg", labelZh: "催化反应投料催化剂质量", unit: "mg" },
      { name: "totalFiltrateVolumeMl", labelZh: "反应后收集滤液总体积", unit: "mL" },
      { name: "isolatedProductMassMg", labelZh: "分离有机产物质量", unit: "mg" },
    ],
  },
  {
    engineId: "chemisorptionTpdAcidity",
    domain: "spectroscopy",
    defaultFunction: "quantifyPulseChemisorption",
    labelZh: "1.0 wt% Pt/Al₂O₃ 催化剂脉冲 CO 化学吸附金属分散度 D% 与本征 TOF 计算",
    descriptionZh:
      "由不可逆 CO 脉冲化学吸附量计算表面活性 Pt 位点密度、金属分散度 D%、活性金属比表面积、平均金属纳米粒径 d_nm 及单活性位转换频率 TOF。",
    args: [
      {
        metal: "Pt",
        metalLoadingWtPercent: 1.0,
        probeGas: "CO",
        stoichiometryFactor: 1,
        uptakeUmolPerG: 21.5,
        geometry: "hemisphere",
        apparentRate: 0.043,
        apparentRateUnit: "mmol/(g_cat*s)",
      },
    ],
    parameterHints: [
      { name: "metal", labelZh: "负载活性金属元素" },
      { name: "metalLoadingWtPercent", labelZh: "活性金属质量负载量", unit: "wt%" },
      { name: "probeGas", labelZh: "脉冲滴定探针分子 (CO / H2)" },
      { name: "uptakeUmolPerG", labelZh: "饱和化学吸附量", unit: "μmol/g" },
      { name: "apparentRate", labelZh: "表观质量比反应速率", unit: "mmol/(g_cat·s)" },
    ],
  },
  {
    engineId: "plSternVolmerTcspcDecay",
    domain: "spectroscopy",
    defaultFunction: "analyzeSternVolmerQuenching",
    labelZh: "[Ru(bpy)₃]²⁺ 光敏剂稳态/瞬态荧光 Stern-Volmer 动态碰撞猝灭分析",
    descriptionZh:
      "同步回归稳态发射强度比 I₀/I 与时间分辨寿命比 τ₀/τ 随猝灭剂浓度的变化，提取 Stern-Volmer 常数 K_SV、双分子猝灭速率常数 k_q 并判别动态/静态机理。",
    args: [
      {
        tau0Ns: 620,
        points: [
          { quencherM: 0, intensity: 1000, lifetimeNs: 620 },
          { quencherM: 0.0005, intensity: 826, lifetimeNs: 513 },
          { quencherM: 0.001, intensity: 704, lifetimeNs: 437 },
          { quencherM: 0.002, intensity: 543, lifetimeNs: 337 },
          { quencherM: 0.004, intensity: 373, lifetimeNs: 231 },
        ],
      },
    ],
    parameterHints: [
      { name: "tau0Ns", labelZh: "未加猝灭剂本征荧光寿命 τ₀", unit: "ns" },
      { name: "points", labelZh: "猝灭剂浓度-荧光强度-寿命数据点", unit: "mol/L · ns" },
    ],
  },
  {
    engineId: "eprSpinTrapGValue",
    domain: "spectroscopy",
    defaultFunction: "computeEprGFactor",
    labelZh: "X 波段 CW-EPR 金属氧化物体相氧空位顺磁中心 g 因子精确计算与归属",
    descriptionZh:
      "根据 CODATA 塞曼共振方程 g = hν/(μ_B·B₀) 计算有效朗德 g 因子及相对于自由电子 g_e 的自旋轨道偏移 Δg (ppm)，自动判别氧空位/Ti³⁺/Cu²⁺/O₂•⁻ 顺磁物种。",
    args: [
      {
        frequencyGHz: 9.452,
        field: 337.1,
        fieldUnit: "mT",
      },
    ],
    parameterHints: [
      { name: "frequencyGHz", labelZh: "微波桥工作频率 ν", unit: "GHz" },
      { name: "field", labelZh: "共振中心磁场强度 B₀", unit: "mT" },
      { name: "fieldUnit", labelZh: "磁场输入单位 (mT / G / T)" },
    ],
  },
  {
    engineId: "ramanCarbonDefectIdIg",
    domain: "spectroscopy",
    defaultFunction: "analyzeRamanCarbonDefects",
    labelZh: "532 nm 激光激发掺氮缺陷石墨烯拉曼 ID/IG 微晶尺寸 La 与点缺陷密度 nD",
    descriptionZh:
      "扣除背景后计算 I_D/I_G、I_2D/I_G 与 I_D/I_D'，按 Cançado 四次波长色散公式求面内微晶尺寸 La、缺陷平均间距 Ld、缺陷面密度 nD (cm⁻²) 及 Eckmann 缺陷类型。",
    args: [
      {
        laserWavelengthNm: 532,
        iD: 1420,
        iG: 1680,
        i2D: 640,
        iDPrime: 205,
        baselineOffset: 80,
        fwhm2DCm1: 54,
      },
    ],
    parameterHints: [
      { name: "laserWavelengthNm", labelZh: "拉曼激发激光波长 λ_L", unit: "nm" },
      { name: "iD", labelZh: "D 峰 (~1350 cm⁻¹) 强度或积分面积" },
      { name: "iG", labelZh: "G 峰 (~1582 cm⁻¹) 强度或积分面积" },
      { name: "i2D", labelZh: "2D 峰 (~2680 cm⁻¹) 强度或积分面积" },
      { name: "fwhm2DCm1", labelZh: "2D 峰半峰全宽 FWHM", unit: "cm⁻¹" },
    ],
  },
  {
    engineId: "chiralKaganKineticResolution",
    domain: "spectroscopy",
    defaultFunction: "computeKaganSelectivity",
    labelZh: "不对称催化动力学拆分 Kagan 选择性因子 s、对映体比 e.r. 与活化能差 ΔΔG‡",
    descriptionZh:
      "由拆分转化率 C = 51.5% 与回收底物对映体过量 ee_S = 96.4% 精确求解 Kagan 选择性因子 s = k_fast/k_slow、产物理论 ee_P 与对映选择性过渡态自由能差 ΔΔG‡。",
    args: [
      {
        conversionPercent: 51.5,
        eeSubstratePercent: 96.4,
        temperatureC: 25,
      },
    ],
    parameterHints: [
      { name: "conversionPercent", labelZh: "外消旋底物转化率 C", unit: "%" },
      { name: "eeSubstratePercent", labelZh: "回收未反应底物对映体过量 ee_S", unit: "%" },
      { name: "temperatureC", labelZh: "动力学拆分反应温度 T", unit: "°C" },
    ],
  },
  {
    engineId: "chnsCombustionSolvateFinder",
    domain: "spectroscopy",
    defaultFunction: "auditChnsAndFindSolvates",
    labelZh: "有机结晶样品 CHNS 元素分析 ±0.40% 合规审计与半水合物配比自动反推",
    descriptionZh:
      "核验实测 %C/%H/%N 是否符合 ACS 期刊无水理论值 ±0.40 wt% 标准；对超差样品在 H₂O/EtOAc/DCM/MeOH/THF 等结晶溶剂网格中穷举定位最佳溶剂合物组成。",
    args: [
      "C16H14N2O2",
      {
        C: 69.74,
        H: 5.53,
        N: 10.12,
      },
      {
        tolerancePercent: 0.4,
        step: 0.25,
        maxEquivalents: 2,
      },
    ],
    parameterHints: [
      { name: "formulaOrComposition", labelZh: "无水目标化合物分子式" },
      { name: "measured", labelZh: "实测 CHNS 质量百分含量", unit: "wt%" },
      { name: "tolerancePercent", labelZh: "期刊合规最大允许绝对偏差", unit: "wt%" },
    ],
  },

  // ==================== MATERIALS (16) ====================
  {
    engineId: "unitCellMetricTensorDensity",
    domain: "materials",
    defaultFunction: "analyzeUnitCellCrystallography",
    labelZh: "四方锐钛矿 TiO₂ 晶胞度规张量、(hkl) 晶面间距与理论晶体密度计算",
    descriptionZh:
      "由晶胞参数 (a=b=3.7845 Å, c=9.5143 Å) 求解实空间/倒易度规张量 G/G*、单胞体积、特征晶面 d_hkl 与 Cu Kα 衍射角，并结合 Z=4 计算理论密度与体孔隙率。",
    args: [
      {
        cell: {
          a: 3.7845,
          b: 3.7845,
          c: 9.5143,
          alphaDeg: 90,
          betaDeg: 90,
          gammaDeg: 90,
        },
        reflections: [
          [1, 0, 1],
          [0, 0, 4],
          [2, 0, 0],
        ],
        wavelengthA: 1.540598,
        formulaMolarMassGPerMol: 79.866,
        formulaUnitsZ: 4,
        bulkOrMeasuredDensityGPerCm3: 3.82,
      },
    ],
    parameterHints: [
      { name: "cell", labelZh: "晶胞边长与夹角 (a, b, c, α, β, γ)", unit: "Å / °" },
      { name: "reflections", labelZh: "衍射晶面密勒指数列表 (hkl)" },
      { name: "wavelengthA", labelZh: "X 射线波长 λ", unit: "Å" },
      { name: "formulaMolarMassGPerMol", labelZh: "化学式摩尔质量 M", unit: "g/mol" },
      { name: "formulaUnitsZ", labelZh: "单胞所含化学式单元数 Z" },
    ],
  },
  {
    engineId: "perovskiteGoldschmidtBartel",
    domain: "materials",
    defaultFunction: "evaluatePerovskiteStability",
    labelZh: "全无机卤化物钙钛矿 CsPbI₃ Goldschmidt 容忍因子 t 与 Bartel τ 相稳定性评估",
    descriptionZh:
      "基于 Shannon 配位有效离子半径自动匹配 XII 配位 A 位、VI 配位 B 位与阴离子半径，同步计算容忍因子 t、八面体因子 μ 与 Bartel τ 判别立方/正交畸变风险。",
    args: [
      {
        siteA: "Cs+",
        siteB: "Pb2+",
        siteX: "I-",
        label: "CsPbI3",
      },
    ],
    parameterHints: [
      { name: "siteA", labelZh: "A 位十二配位阳离子或固溶组分" },
      { name: "siteB", labelZh: "B 位八面体六配位阳离子" },
      { name: "siteX", labelZh: "X 位阴离子 (O²⁻ / F⁻ / Cl⁻ / Br⁻ / I⁻)" },
      { name: "label", labelZh: "钙钛矿化学式标识" },
    ],
  },
  {
    engineId: "nernstEinsteinHavenDiffusion",
    domain: "materials",
    defaultFunction: "solveNernstEinsteinHavenTransport",
    labelZh: "硫银锗矿固态电解质 Li₆PS₅Cl Nernst-Einstein 离子电导与 Haven 比关联机制",
    descriptionZh:
      "耦合载流子体密度、微观跳跃频率 Γ、跳跃距离与 Haven 比 H_R = 0.35，自洽推演示踪自扩散系数 D*、电导扩散系数 D_σ、室温体相离子电导率 σ 与协同迁移机制。",
    args: [
      {
        temperatureK: 298.15,
        chargeNumber: 1,
        carrierDensityPerCm3: 1.85e22,
        jumpFrequencyHz: 4.8e8,
        jumpDistanceAngstrom: 2.2,
        dimensionality: 3,
        correlationFactor: 0.65,
        havenRatio: 0.35,
      },
    ],
    parameterHints: [
      { name: "temperatureK", labelZh: "绝对热力学温度 T", unit: "K" },
      { name: "chargeNumber", labelZh: "迁移载流子电荷数 z" },
      { name: "carrierDensityPerCm3", labelZh: "可迁移离子体数密度 n", unit: "cm⁻³" },
      { name: "jumpFrequencyHz", labelZh: "微观有效跳跃频率 Γ", unit: "Hz" },
      { name: "havenRatio", labelZh: "Haven 扩散关联因子 H_R" },
    ],
  },
  {
    engineId: "polymerGpcMarkHouwink",
    domain: "materials",
    defaultFunction: "evaluateGpcMolarMassDistribution",
    labelZh: "聚合物凝胶渗透色谱 SEC/GPC 流出曲线积分 Mn / Mw / Mz 与分散度 Đ",
    descriptionZh:
      "按复合梯形法积分校准后的 GPC 洗脱体积-分子量-浓度检测器切片序列，计算数均分子量 Mn、重均分子量 Mw、Z 均分子量 Mz、峰值 Mp 与多分散指数 Đ。",
    args: [
      [
        { elutionVolume: 12.0, molarMass: 185000, signal: 0.08 },
        { elutionVolume: 12.5, molarMass: 128000, signal: 0.26 },
        { elutionVolume: 13.0, molarMass: 88000, signal: 0.62 },
        { elutionVolume: 13.5, molarMass: 61000, signal: 0.95 },
        { elutionVolume: 14.0, molarMass: 42000, signal: 0.84 },
        { elutionVolume: 14.5, molarMass: 29000, signal: 0.45 },
        { elutionVolume: 15.0, molarMass: 19500, signal: 0.16 },
      ],
      {
        basis: "weight",
        integrationMethod: "trapezoidal",
      },
    ],
    parameterHints: [
      { name: "slices", labelZh: "GPC 洗脱体积-分子量-信号高度切片", unit: "mL · g/mol" },
      { name: "basis", labelZh: "检测器丰度基准 (weight / number)" },
      { name: "integrationMethod", labelZh: "切片积分算法 (trapezoidal / discrete)" },
    ],
  },
  {
    engineId: "copolymerMayoLewisFoxTg",
    domain: "materials",
    defaultFunction: "predictCopolymerCompositionAndTg",
    labelZh: "苯乙烯–丙烯酸正丁酯自由基共聚 Mayo-Lewis 瞬时链组成与 Fox/Gordon-Taylor Tg",
    descriptionZh:
      "由单体投料摩尔分数 f₁ 与竞聚率 (r₁, r₂) 计算共聚物链段摩尔分数 F₁ 与质量分数 w₁，并进一步预测无规共聚物的 Fox 与 Gordon-Taylor 玻璃化转变温度 Tg。",
    args: [
      {
        f1: 0.6,
        r1: 0.75,
        r2: 0.2,
        molarMass1: 104.15,
        molarMass2: 128.17,
        tg1K: 373.15,
        tg2K: 219.15,
        gordonTaylorK: 0.82,
      },
    ],
    parameterHints: [
      { name: "f1", labelZh: "单体 1 投料摩尔分数 f₁" },
      { name: "r1", labelZh: "单体 1 竞聚率 r₁" },
      { name: "r2", labelZh: "单体 2 竞聚率 r₂" },
      { name: "molarMass1", labelZh: "单体 1 重复单元摩尔质量", unit: "g/mol" },
      { name: "tg1K", labelZh: "均聚物 1 玻璃化转变温度 Tg₁", unit: "K" },
      { name: "tg2K", labelZh: "均聚物 2 玻璃化转变温度 Tg₂", unit: "K" },
    ],
  },
  {
    engineId: "surfaceEnergyOwensWendt",
    domain: "materials",
    defaultFunction: "fitOwensWendtSurfaceEnergy",
    labelZh: "疏水氟硅涂层三探针液体接触角 Owens-Wendt-Rabel-Kaelble 表面自由能分解",
    descriptionZh:
      "利用水、二碘甲烷与乙二醇的静态接触角测量值进行 Rabel 线性回归，分离固体表面自由能色散分量 γ_S^d、极性分量 γ_S^p、极性度% 与粘附功 W_A。",
    args: [
      {
        measurements: [
          { liquid: "water", contactAngleDeg: 108.4 },
          { liquid: "diiodomethane", contactAngleDeg: 76.2 },
          { liquid: "ethylene glycol", contactAngleDeg: 84.5 },
        ],
        weighting: "rabel",
      },
    ],
    parameterHints: [
      { name: "measurements", labelZh: "标准探针液体静态接触角列表", unit: "°" },
      { name: "weighting", labelZh: "OWRK 最小二乘回归权重约定" },
    ],
  },
  {
    engineId: "colloidDlvoZetaPotential",
    domain: "materials",
    defaultFunction: "computeDlvoPotentialProfile",
    labelZh: "水相纳米胶体颗粒双电层-范德华 DLVO 相互作用势垒与聚沉动力学稳定性",
    descriptionZh:
      "计算半径 25 nm、Zeta 电位 -45 mV 胶体微球在 5 mM 1:1 电解质中的 Debye 屏蔽长度 κ⁻¹、全距离 DLVO 势能曲线 (kT)、排斥势垒高度与 Fuchs 稳定比 W。",
    args: [
      {
        particleRadiusNm: 25,
        zetaPotentialMv: -45,
        hamakerConstantJ: 1.4e-20,
        salt: {
          concentrationMm: 5,
          cationValence: 1,
        },
        vdwModel: "hamaker_exact",
        edlModel: "hhf_constant_potential",
        temperatureK: 298.15,
      },
    ],
    parameterHints: [
      { name: "particleRadiusNm", labelZh: "球形胶体颗粒半径 a", unit: "nm" },
      { name: "zetaPotentialMv", labelZh: "颗粒表面 Zeta 电位 ζ", unit: "mV" },
      { name: "hamakerConstantJ", labelZh: "介质有效 Hamaker 常数 A_H", unit: "J" },
      { name: "salt.concentrationMm", labelZh: "背景支持电解质浓度", unit: "mM" },
      { name: "temperatureK", labelZh: "分散体系绝对温度 T", unit: "K" },
    ],
  },
  {
    engineId: "plasmonicMieDrudeExtinction",
    domain: "materials",
    defaultFunction: "simulatePlasmonicLsprSpectrum",
    labelZh: "水相 24 nm 金纳米球 Kreibig 尺寸阻尼 Mie 局域表面等离激元 (LSPR) 消光谱",
    descriptionZh:
      "结合 Drude-Lorentz 带间跃迁介电模型与 Kreibig 表面电子散射修正，模拟 400–750 nm 消光/吸收/散射截面谱、LSPR 共振峰位 λ_max、折射率灵敏度 nm/RIU 与光谱 SVG。",
    args: [
      {
        metal: "Au",
        radiusNm: 12,
        mediumRefractiveIndex: 1.333,
        minWavelengthNm: 400,
        maxWavelengthNm: 750,
        stepNm: 2,
        surfaceScatteringA: 1.0,
      },
    ],
    parameterHints: [
      { name: "metal", labelZh: "等离激元金属材质 (Au / Ag / Cu)" },
      { name: "radiusNm", labelZh: "纳米球颗粒半径 R", unit: "nm" },
      { name: "mediumRefractiveIndex", labelZh: "周围分散介质折射率 n_m" },
      { name: "minWavelengthNm", labelZh: "模拟起始波长", unit: "nm" },
      { name: "maxWavelengthNm", labelZh: "模拟终止波长", unit: "nm" },
    ],
  },
  {
    engineId: "membranePermeabilityRobeson",
    domain: "materials",
    defaultFunction: "evaluateRobesonUpperBound",
    labelZh: "自具微孔聚合物 PIM-1 气体分离膜 CO₂/N₂ 渗透选择性 2008/2019 Robeson 上限评估",
    descriptionZh:
      "根据 CO₂ 与 N₂ 单组分渗透系数 (Barrer) 计算理想分离因子 α，定量评估该膜在双对数贸易平衡图上距 2008 Robeson 与 2019 McKeown 上限线的正交距离与性能等级。",
    args: [
      {
        gasPair: "CO2/N2",
        fastGasPermeabilityBarrer: 3500,
        slowGasPermeabilityBarrer: 140,
      },
    ],
    parameterHints: [
      { name: "gasPair", labelZh: "目标气体分离对 (如 CO2/N2, CO2/CH4)" },
      { name: "fastGasPermeabilityBarrer", labelZh: "快气渗透系数 P_fast", unit: "Barrer" },
      { name: "slowGasPermeabilityBarrer", labelZh: "慢气渗透系数 P_slow", unit: "Barrer" },
    ],
  },
  {
    engineId: "adsorptionIsothermSuite",
    domain: "materials",
    defaultFunction: "fitAdsorptionIsothermSuite",
    labelZh: "水相污染物吸附五模型非线性等温线 (Langmuir/Freundlich/Sips/Temkin/D-R) AICc 比选",
    descriptionZh:
      "在原始平衡吸附量 q_e 空间同时执行五种经典等温线非线性最小二乘拟合，输出单层饱和容量 q_max、分离因子 R_L、D-R 平均吸附能 E 及 Akaike 权重最优模型排名。",
    args: [
      [
        { ce: 2, qe: 20.8 },
        { ce: 5, qe: 43.1 },
        { ce: 10, qe: 66.5 },
        { ce: 20, qe: 92.0 },
        { ce: 40, qe: 114.5 },
        { ce: 75, qe: 128.4 },
        { ce: 120, qe: 136.0 },
        { ce: 180, qe: 140.2 },
      ],
      {
        temperatureK: 298.15,
        initialConcentrationC0: 200,
      },
    ],
    parameterHints: [
      { name: "points", labelZh: "平衡浓度 Ce 与平衡吸附量 qe 数据点", unit: "mg/L · mg/g" },
      { name: "temperatureK", labelZh: "等温吸附实验绝对温度 T", unit: "K" },
      { name: "initialConcentrationC0", labelZh: "参考初始液相浓度 C₀", unit: "mg/L" },
    ],
  },
  {
    engineId: "adsorptionKineticsIntraparticle",
    domain: "materials",
    defaultFunction: "analyzeBatchAdsorptionKinetics",
    labelZh: "批式固液吸附非线性准一级/准二级/Elovich 动力学与 Weber-Morris 颗粒内扩散分段",
    descriptionZh:
      "在未变换 q_t 空间非线性拟合 PFO、PSO 与 Elovich 动力学模型（规避经典 t/qt 线性化伪高 R² 偏倚），并自动识别 Weber-Morris q_t ~ t⁰·⁵ 膜扩散与孔道内扩散转折段。",
    args: [
      [
        { time: 0, qt: 0 },
        { time: 5, qt: 38.9 },
        { time: 10, qt: 58.8 },
        { time: 20, qt: 78.9 },
        { time: 35, qt: 92.5 },
        { time: 60, qt: 102.2 },
        { time: 90, qt: 107.6 },
        { time: 150, qt: 112.2 },
        { time: 240, qt: 115.0 },
        { time: 360, qt: 116.6 },
      ],
    ],
    parameterHints: [
      { name: "rawPoints", labelZh: "接触时间 t 与吸附量 qt 实验序列", unit: "min · mg/g" },
    ],
  },
  {
    engineId: "beerLambertMulticomponent",
    domain: "materials",
    defaultFunction: "solveMulticomponentBeerLambert",
    labelZh: "罗丹明 B 与亚甲基蓝双染料重叠吸收光谱多波长 Beer-Lambert NNLS 非负解混",
    descriptionZh:
      "基于四特征波长处的摩尔消光系数矩阵与实测混合吸光度向量，通过 Lawson-Hanson 非负最小二乘 (NNLS) 同步定量各组分摩尔浓度，并审计矩阵条件数 κ₂ 与未建模残差。",
    args: [
      {
        wavelengthsNm: [520, 554, 620, 664],
        absorbances: [0.378, 0.906, 0.474, 0.891],
        extinctionMatrix: [
          [42000, 3500],
          [106000, 4800],
          [2200, 38000],
          [400, 74000],
        ],
        pathlengthCm: 1.0,
        speciesNames: ["罗丹明 B (RhB)", "亚甲基蓝 (MB)"],
      },
    ],
    parameterHints: [
      { name: "wavelengthsNm", labelZh: "分析检测波长列表 λ", unit: "nm" },
      { name: "absorbances", labelZh: "混合样品实测吸光度向量 A" },
      { name: "extinctionMatrix", labelZh: "摩尔消光系数矩阵 ε(λ, j)", unit: "L·mol⁻¹·cm⁻¹" },
      { name: "pathlengthCm", labelZh: "比色皿光程长度 l", unit: "cm" },
      { name: "speciesNames", labelZh: "待定量组分名称列表" },
    ],
  },
  {
    engineId: "thermoelectricZtWiedemannFranz",
    domain: "materials",
    defaultFunction: "evaluateThermoelectricState",
    labelZh: "n 型 Bi₂Te₃ 热电合金功率因子 S²σ、Kim 自适应 Lorenz 晶格热导拆分与优值 ZT",
    descriptionZh:
      "在 350 K 下由 Seebeck 系数、电导率与总热导率计算功率因子 PF，采用 Kim 经验 Lorenz 数精确分离电子热导 κ_e 与声子晶格热导 κ_L，并求解无量纲热电优值 ZT。",
    args: [
      {
        temperatureK: 350,
        seebeckUvPerK: -215,
        electricalConductivitySPerCm: 850,
        totalThermalConductivityWPerMK: 1.32,
        lorenzModel: "kim",
      },
    ],
    parameterHints: [
      { name: "temperatureK", labelZh: "测试绝对温度 T", unit: "K" },
      { name: "seebeckUvPerK", labelZh: "Seebeck 系数 S", unit: "μV/K" },
      { name: "electricalConductivitySPerCm", labelZh: "电导率 σ", unit: "S/cm" },
      { name: "totalThermalConductivityWPerMK", labelZh: "总热导率 κ_tot", unit: "W/(m·K)" },
      { name: "lorenzModel", labelZh: "Wiedemann-Franz Lorenz 数模型" },
    ],
  },
  {
    engineId: "stressStrainMechanicalCurve",
    domain: "materials",
    defaultFunction: "analyzeStressStrainCurve",
    labelZh: "结构钢单轴拉伸工程应力-应变曲线：杨氏模量 E、0.2% 屈服强度 Rp0.2 与断裂韧性",
    descriptionZh:
      "自动识别胡克线弹性区回归杨氏模量 E，求解 0.2% 塑性偏置屈服强度 σ₀.₂、抗拉强度 UTS、均匀塑性区 Hollomon 应变硬化指数 n、真实应力应变与体积断裂韧性。",
    args: [
      [
        { strain: 0.0, stress: 0 },
        { strain: 0.0004, stress: 80 },
        { strain: 0.0008, stress: 160 },
        { strain: 0.0012, stress: 240 },
        { strain: 0.0016, stress: 320 },
        { strain: 0.002, stress: 400 },
        { strain: 0.042, stress: 440 },
        { strain: 0.082, stress: 480 },
        { strain: 0.122, stress: 520 },
        { strain: 0.162, stress: 560 },
        { strain: 0.202, stress: 510 },
        { strain: 0.242, stress: 460 },
      ],
      {
        mode: "tension",
        stressUnit: "MPa",
        strainUnit: "ratio",
      },
    ],
    parameterHints: [
      { name: "rawPoints", labelZh: "工程应变-工程应力数据点序列", unit: "mm/mm · MPa" },
      { name: "mode", labelZh: "单轴加载模式 (tension / compression)" },
      { name: "stressUnit", labelZh: "输入应力单位", unit: "MPa" },
      { name: "strainUnit", labelZh: "输入应变单位 (ratio / percent)" },
    ],
  },
  {
    engineId: "photothermalRoperEfficiency",
    domain: "materials",
    defaultFunction: "computePhotothermalRoperEfficiency",
    labelZh: "金纳米棒水分散液 808 nm 激光升温-暗态冷却 Roper 光热转换效率 η_PT% 测定",
    descriptionZh:
      "由 600 s 关闭激光后的牛顿暗态降温曲线拟合系统热弛豫时间常数 τ_s 与传热系数 hS，扣除纯溶剂基线热功率后计算 808 nm 近红外光热转换效率 η_PT%。",
    args: [
      {
        sampleName: "Au-Nanorods",
        wavelengthNm: 808,
        ambientTempC: 24.0,
        laserOffTimeSec: 600,
        solutionMassGrams: 1.0,
        laserPowerWatts: 1.0,
        absorbanceAtWavelength: 1.0,
        baselineHeatMw: 25.0,
        coolingCurve: [
          { timeSec: 0, tempC: 24.0 },
          { timeSec: 150, tempC: 36.2 },
          { timeSec: 300, tempC: 43.5 },
          { timeSec: 450, tempC: 47.2 },
          { timeSec: 600, tempC: 49.0 },
          { timeSec: 650, tempC: 44.47 },
          { timeSec: 700, tempC: 40.76 },
          { timeSec: 750, tempC: 37.72 },
          { timeSec: 800, tempC: 35.23 },
          { timeSec: 850, tempC: 33.2 },
          { timeSec: 920, tempC: 30.95 },
          { timeSec: 1000, tempC: 29.05 },
          { timeSec: 1100, tempC: 27.38 },
        ],
      },
    ],
    parameterHints: [
      { name: "ambientTempC", labelZh: "环境基准温度 T_amb", unit: "°C" },
      { name: "laserOffTimeSec", labelZh: "关闭激光开始冷却时刻", unit: "s" },
      { name: "solutionMassGrams", labelZh: "样品溶液质量 m_sol", unit: "g" },
      { name: "laserPowerWatts", labelZh: "入射激发激光功率 I", unit: "W" },
      { name: "absorbanceAtWavelength", labelZh: "激发波长处吸光度 A_λ" },
      { name: "coolingCurve", labelZh: "时间-温度升降温实验曲线", unit: "s · °C" },
    ],
  },
  {
    engineId: "birchMurnaghanEosDft",
    domain: "materials",
    defaultFunction: "fitBirchMurnaghanEos",
    labelZh: "金刚石相单晶硅 DFT 原胞 E(V) 三阶 Birch-Murnaghan 状态方程与体模量 B₀ 拟合",
    descriptionZh:
      "对双原子 FCC 原胞在 ±10% 体积应变范围内的第一性原理总能量 E(V) 进行三阶欧拉应变 Birch-Murnaghan 非线性拟合，提取平衡体积 V₀、晶格常数 a₀、体模量 B₀ (GPa) 与 B₀'。",
    args: [
      [
        { volumeA3: 36.8, energyEv: -10.7065, label: "strain-0.90" },
        { volumeA3: 38.4, energyEv: -10.7957, label: "strain-0.94" },
        { volumeA3: 39.6, energyEv: -10.8305, label: "strain-0.97" },
        { volumeA3: 40.888, energyEv: -10.8424, label: "equilibrium" },
        { volumeA3: 42.2, energyEv: -10.8314, label: "strain-1.03" },
        { volumeA3: 43.6, energyEv: -10.7979, label: "strain-1.07" },
        { volumeA3: 45.0, energyEv: -10.7457, label: "strain-1.10" },
      ],
      {
        atomCount: 2,
        cellType: "primitive-fcc",
      },
    ],
    parameterHints: [
      { name: "dataPoints", labelZh: "DFT 原胞体积与总能量扫描点 (V, E)", unit: "Å³ · eV" },
      { name: "atomCount", labelZh: "计算晶胞内包含的原子数" },
      { name: "cellType", labelZh: "立方原胞/惯用胞晶格折算类型" },
    ],
  },
] as const;
