// A versioned feasibility design, kept separate from measured data and the optimization grid.
export const hmfVersion = "hmf-air-dff-01" as const;
export type HmfVersion = typeof hmfVersion;

export function matchesHmfPilot(goal: string) {
  const t = goal.normalize("NFKC");
  if (!/(?:\bHMF\b|羟甲基糠醛|hydroxymethyl.?furfural)/i.test(t) ||
      !/(?:氧化|oxidation|\bDFF\b|二甲酰基呋喃)/i.test(t)) return false;
  if(/浓度|负载量|投料量|用量|筛选.*组分|当量|配比|筛选变量|考察变量|催化体系[:：]|催化剂[:：]|调控|调节|梯度|\d\s*(?:mM|M|[μu]M|eq(?:uiv)?\b)|\d+\s*组/i.test(t))return false;
  // Do not substitute the lab's proposed recipe for a different system or a user-specified setting.
  if (/(?:keto[- ]?ABNO|TEMPO|CuCl|CuBr|CuSO4|Cu\(II\)|Cu\(NO|CuI\b|Cu\(MeCN\)4(?:BF4|PF6)|氯化铜|硝酸铜|溴化铜|醋酸铜|纯氧|氧气球|加压|密闭|氮气|厌氧|无氧|电催化|光催化|电化学|光氧化|NMI\b|DMF|DMSO|水相|水溶剂|溶剂为水|不加铜|不使用铜|不用铜|不用ABNO|不要.{0,4}方案|只.{0,3}文献)/i.test(t)) return false;
  if (/\d\s*(?:°\s*C|摄氏度|分钟|小时|min\b|h\b|mol\s*%|mmol|mL\b|rpm\b|毫升|毫摩尔)|(?:温度|时间|转速|浓度|投料量?)\s*[为是:约]?\s*\d/i.test(t)) return false;
  const target = [...t.matchAll(/(?:目标产物|目标|优先(?:制备|获得)|氧化为|转化为|→|->)\s*(?:为|是|改为|设为|:)?\s*([A-Za-z0-9-]+)/gi)].at(-1)?.[1];
  if (target && !/^DFF$/i.test(target)) return false;
  if (/(?:^|\n)\s*(?:HMFCA|FFCA|FDCA)\s*[。.]?\s*$/i.test(t)) return false;
  if (/(?:不考虑|不研究|不要|排除|不做)\s*(?:制备|生成|研究)?\s*DFF|(?:改用|换成|改成)(?:水|甲醇|乙醇|丙酮|其他)|(?:不加|去掉|不用|去除|不要|不使用)\s*(?:ABNO|Cu|DMAP|MeObpy|铜盐)/i.test(t)) return false;
  if (/HMFCA|FDCA|FFCA/i.test(t) && !/\bDFF\b/i.test(t)) return false;
  return (/(?:\bCu\b|铜)/i.test(t) && /\bABNO\b/i.test(t)) ||
    (/\bDFF\b/i.test(t) && !/催化剂|催化体系|催化氧化|catalyst|金属盐|酶催化|无催化剂/i.test(t));
}

export const pilotRecipe = "每瓶 HMF 0.200 mmol（按纯品约 25.22 mg），[Cu(MeCN)₄]OTf 10 µmol、MeObpy 10 µmol、ABNO 2 µmol、DMAP 20 µmol。用乙腈定容至 2.00 mL，HMF 初浓度 0.100 mol/L。";
export const pilotConditions = "室温，目标 25 °C，记录实温。敞口接触空气，磁搅先试 500 rpm，确认不飞溅、磁子不失步。使用相同瓶型、开口和磁子，不加热、不通纯氧。";
export const pilotBoundary = "配比借自安息香氧化。规模、浓度和转速为本轮提案，尚未在此 HMF 体系验证。实施前由实验室核对通风、防火、储液相容性和取样终止方法。";
export const pilotReadout = "两轮中完整组 120 min 的 DFF 均高于定量限，且高于各自 t₀、无铜、无 ABNO 和底物空白，差值需超过方法误差。若更早达峰，在该时间补齐同时间对照。";

const designs = [
  ["FULL", "完整体系", 0,   1, 1, 1, 1, 1],
  ["FULL", "完整体系", 15,  1, 1, 1, 1, 1],
  ["FULL", "完整体系", 45,  1, 1, 1, 1, 1],
  ["FULL", "完整体系", 120, 1, 1, 1, 1, 1],
  ["NCU", "无铜", 120, 1, 0, 1, 1, 1],
  ["NAB", "无 ABNO", 120, 1, 1, 1, 0, 1],
  ["SUB", "仅 HMF 与乙腈", 120, 1, 0, 0, 0, 0],
  ["MAT", "无 HMF 基质空白", 120, 0, 1, 1, 1, 1],
  ["SOL", "乙腈挥发空白", 120, 0, 0, 0, 0, 0],
] as const;

export const stockLabels = ["HMF 500 mM", "铜盐 50 mM", "MeObpy 50 mM", "ABNO 10 mM", "DMAP 100 mM", "补乙腈"];
export const pilotRows = ["A", "B"].flatMap(block =>
  designs.map(([code, name, min, hmf, cu, ligand, radical, base]) => {
    const volumes = [400 * hmf, 200 * cu, 200 * ligand, 200 * radical, 200 * base];
    volumes.push(2000 - volumes.reduce((sum, vol) => sum + vol, 0));
    return { block, id: block + "-" + code + "-" + String(min).padStart(3, "0"), name, min, volumes };
  }),
);

export const pilotReferences = [
  { name: "醇氧化方法 · Steves 与 Stahl，2013", url: "https://doi.org/10.1021/ja409241h" },
  { name: "同底物、不同催化体系 · Hansen 等，2013", url: "https://doi.org/10.1016/j.apcata.2013.01.042" },
  { name: "五组分 HPLC 参考 · Wadaugsorn 等，图 2", url: "https://doi.org/10.1039/D2RA01976K" },
  { name: "乙腈危害 · CDC/NIOSH", url: "https://www.cdc.gov/niosh/npg/npgd0006.html" },
];

export const pilotSteps = [
  "先做分析验收。用 HMF、DFF、HMFCA、FFCA、FDCA 单标和混标确认分离及各自标曲，在含铜空白中核对 DFF 加标回收和共洗脱。",
  "先做 A 批 9 瓶。各瓶按表加入乙腈及相应催化组分，最后加入 HMF 储液启动独立计时。无底物组用等体积乙腈替代。错开启动，记录每瓶实温、起止时刻和失重。",
  "完整组 0、15、45、120 min 各用独立瓶。t₀ 是混合后尽快取样的实测时间。其余五瓶均在 120 min 结束。乙腈空白只做称重。",
  "以已验证的终止和稀释方法处理各瓶。核对 DFF 共进样或加标与等待期间稳定性，按校准浓度、稀释倍数和实测体积回算物质的量。峰面积占比不能替代产率。",
  "A 批分析与回收合格后，独立配制 B 批并轮换瓶位。两批结果分开报告，保留所有异常和原始峰表。",
  pilotReadout,
];
export const pilotQC = [
  "正式排样前先做基质验证。可用 10 µL 试样加 990 µL 经确认相容的预冷稀释液做 100 倍稀释测试。按初始浓度计，此时 HMF 约 1 mM，需按标曲范围再调整。",
  "稀释本身不保证终止。比较立即进样与放置至实际最长排队时间后的结果，检查 HMF 消耗和 DFF 增加。若变化超过重复测量误差，先验证其他终止方法，暂停时间比较。",
  "参考起始质控标准为相邻峰 Rs ≥ 1.5、基质加标回收率 90–110%、混标重复进样 RSD ≤ 5%。这些是项目建议，定量限附近需另行确认。",
  "校准合格后计算 DFF 净收率 = 100 × [n(DFF,t) − n(DFF,t₀)] / n(HMF,初始)。HMF 转化率 = 100 × [n(HMF,初始) − n(HMF,t)] / n(HMF,初始)。净选择性用净 DFF 生成量除以 HMF 消耗量，分母接近测量误差时不报选择性。",
  "用 HMF 与四种产物的终点量合计检查可识别 C₆ 回收，校正初始杂质、体积损失和各相回收。出现析出、超标曲、干扰峰或回收异常时，暂停产率排序。",
];
export const pilotDecisions = [
  "若两批满足判据，下一步围绕 DFF 峰值加密时间点并做独立重复。两次重复用于初筛，不能证明机理或最佳条件。",
  "若 DFF 先升后降且 FFCA 增加，补做 DFF 独立进料及同期空白，检查继续氧化。单凭产物同时出现不能确定路径。",
  "若 DFF 与对照相近，先检查标准品、样品稳定性、储液和空气接触。若 120 min 仍无信号，仅说明当前窗口未检出，不能据此排除更慢的反应。",
];

export function pilotCsv() {
  const fields = ["样品编号","批次","条件","计划终点_min","目标室温_C","候选转速_rpm",
    ...stockLabels.map(label => label+"_uL"), "总体积_uL","实温_C","实际转速_rpm","实际时间_min","起始质量_g","结束质量_g",
    "终点液量_mL","稀释倍数","原始文件","HMF_umol","DFF_umol","HMFCA_umol","FFCA_umol","FDCA_umol","异常和复核"];
  const rows = pilotRows.map(r => {
    const input = [r.id,r.block,r.name,r.min,25,500,...r.volumes,2000];
    return input.concat(Array(fields.length - input.length).fill(""));
  });
  return "\ufeff" + [fields,...rows].map(row => row.join(",")).join("\r\n") + "\r\n";
}

export function pilotMarkdown() {
  return [
    "## HMF → DFF 首轮可行性小试",
    "**待审核 · 未执行**　先判断在空气下能否重复生成 DFF，兼测 HMFCA、FFCA、FDCA。对照与独立重复单独计量。",
    "### 完整组与边界", pilotRecipe, pilotConditions, pilotBoundary,
    "MeObpy 指 4,4′-二甲氧基-2,2′-联吡啶。铜盐为四乙腈合铜(I)三氟甲磺酸盐，各组分相对 HMF 的摩尔负载依次为 5%、5%、1%、10%。名义不额外加水，记录试剂带入的水。",
    "### 分瓶与移液",
    "每批 9 瓶，共两批。下表均为候选乙腈储液体积，单位 µL。缺省组分用乙腈补齐，实际浓度、溶解性、铜液龄和移液精度需先核实。若无法配制目标浓度，按物质的量重新计算并核对总体积。",
    ["| 编号 | 条件 | min | " + stockLabels.join(" | ") + " |",
      "|---|---|---:|---:|---:|---:|---:|---:|---:|",
      ...pilotRows.map(r => "| " + [r.id,r.name,r.min,...r.volumes].join(" | ") + " |")].join("\n"),
    "两批理论耗量（不含配液损耗、校准或质控）为 " + stockLabels.map((name,i) =>
      name + " " + (pilotRows.reduce((a,r)=>a+r.volumes[i],0)/1000).toFixed(2) + " mL").join("、") + "。",
    "### 操作与比较", ...pilotSteps.map((step,i) => (i+1)+". "+step),
    "### 分析与质控", ...pilotQC.map(step => "- " + step),
    "### 如何决定下一轮", ...pilotDecisions.map(step => "- " + step),
    "### 依据与限制",
    "项目记录 SRC-03 §2.4.1 使用同一配比氧化安息香。Steves 与 Stahl 报道 Cu(I)/ABNO 有氧醇氧化，Hansen 等的 HMF 制 DFF 采用 CuCl/TEMPO。两项先例均不能证明本配方对 HMF 的产率。取样点参考项目 Baseline_Experiment.md，规模、储液、分组、搅拌和判据为待验证的实验设计。",
    "乙腈易燃且有暴露风险。限经实验室批准的通风、无点火源环境，核实试剂安全数据表、防护与含铜废液处置。不得将本草案直接下发设备。",
    ...pilotReferences.map(r => "- [" + r.name + "](" + r.url + ")"),
  ].join("\n\n");
}
