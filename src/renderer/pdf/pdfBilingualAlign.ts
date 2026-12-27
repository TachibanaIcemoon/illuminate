import {
  anonymizeText,
  getBlindReviewState,
  type BlindReviewState,
} from "../../shared/anonymize";
import type {
  AlignedPdfParagraphBlock,
  AnchoredScientificTerm,
  PdfParagraphRole,
  PdfPositionedTextAtom,
} from "../../shared/literature/advancedLookupContracts";

export const MAX_PARAGRAPH_CHARS = 800;
export const MIN_SEARCH_ANCHOR_CHARS = 28;
export const MAX_SEARCH_ANCHOR_CHARS = 65;

const DEFAULT_PAGE_HEIGHT_PT = 792;
const DEFAULT_AI_TIMEOUT_MS = 25_000;
const MAX_TRANSLATION_CACHE_ENTRIES = 128;

export interface ScientificGlossaryEntry {
  readonly termEn: string;
  readonly termZh: string;
  readonly category: AnchoredScientificTerm["category"];
  readonly caseSensitive?: boolean;
  readonly allowPlural?: boolean;
}

/**
 * Curated 340+ scientific bilingual glossary across chemistry, catalysis,
 * electrocatalysis, photocatalysis, spectroscopy, performance metrics, and
 * experimental/AI-driven optimization methods.
 */
export const SCIENTIFIC_BILINGUAL_GLOSSARY: readonly ScientificGlossaryEntry[] = [
  // ==========================================================================
  // Category 1: Chemical Compounds, Intermediates, Solvents & Electrolytes (96)
  // ==========================================================================
  { termEn: "5-hydroxymethylfurfural", termZh: "5-羟甲基糠醛", category: "chemical" },
  { termEn: "HMF", termZh: "5-羟甲基糠醛", category: "chemical", caseSensitive: true },
  { termEn: "2,5-furandicarboxylic acid", termZh: "2,5-呋喃二甲酸", category: "chemical" },
  { termEn: "FDCA", termZh: "2,5-呋喃二甲酸", category: "chemical", caseSensitive: true },
  { termEn: "2,5-diformylfuran", termZh: "2,5-二甲醛基呋喃", category: "chemical" },
  { termEn: "DFF", termZh: "2,5-二甲醛基呋喃", category: "chemical", caseSensitive: true },
  {
    termEn: "5-hydroxymethyl-2-furancarboxylic acid",
    termZh: "5-羟甲基-2-呋喃甲酸",
    category: "chemical",
  },
  { termEn: "HMFCA", termZh: "5-羟甲基-2-呋喃甲酸", category: "chemical", caseSensitive: true },
  {
    termEn: "5-formyl-2-furancarboxylic acid",
    termZh: "5-甲酰基-2-呋喃甲酸",
    category: "chemical",
  },
  { termEn: "FFCA", termZh: "5-甲酰基-2-呋喃甲酸", category: "chemical", caseSensitive: true },
  { termEn: "furfural", termZh: "糠醛", category: "chemical" },
  { termEn: "furfuryl alcohol", termZh: "糠醇", category: "chemical" },
  { termEn: "levulinic acid", termZh: "乙酰丙酸", category: "chemical" },
  { termEn: "gamma-valerolactone", termZh: "γ-戊内酯", category: "chemical" },
  { termEn: "benzophenone", termZh: "二苯甲酮", category: "chemical" },
  { termEn: "benzhydrol", termZh: "二苯甲醇", category: "chemical" },
  { termEn: "benzopinacol", termZh: "苯频哪醇", category: "chemical" },
  { termEn: "benzaldehyde", termZh: "苯甲醛", category: "chemical" },
  { termEn: "benzyl alcohol", termZh: "苯甲醇", category: "chemical" },
  { termEn: "benzoic acid", termZh: "苯甲酸", category: "chemical" },
  { termEn: "acetophenone", termZh: "苯乙酮", category: "chemical" },
  { termEn: "bromobenzene", termZh: "溴苯", category: "chemical" },
  { termEn: "phenylboronic acid", termZh: "苯硼酸", category: "chemical" },
  { termEn: "biphenyl", termZh: "联苯", category: "chemical" },
  { termEn: "aniline", termZh: "苯胺", category: "chemical" },
  { termEn: "nitrobenzene", termZh: "硝基苯", category: "chemical" },
  { termEn: "styrene", termZh: "苯乙烯", category: "chemical" },
  { termEn: "cyclohexanone", termZh: "环己酮", category: "chemical" },
  { termEn: "cyclohexanol", termZh: "环己醇", category: "chemical" },
  { termEn: "acetonitrile", termZh: "乙腈", category: "chemical" },
  { termEn: "MeCN", termZh: "乙腈", category: "chemical", caseSensitive: true },
  { termEn: "tetrahydrofuran", termZh: "四氢呋喃", category: "chemical" },
  { termEn: "THF", termZh: "四氢呋喃", category: "chemical", caseSensitive: true },
  { termEn: "dimethyl sulfoxide", termZh: "二甲基亚砜", category: "chemical" },
  { termEn: "DMSO", termZh: "二甲基亚砜", category: "chemical", caseSensitive: true },
  { termEn: "N,N-dimethylformamide", termZh: "N,N-二甲基甲酰胺", category: "chemical" },
  { termEn: "DMF", termZh: "N,N-二甲基甲酰胺", category: "chemical", caseSensitive: true },
  { termEn: "1,4-dioxane", termZh: "1,4-二氧六环", category: "chemical" },
  { termEn: "dichloromethane", termZh: "二氯甲烷", category: "chemical" },
  { termEn: "DCM", termZh: "二氯甲烷", category: "chemical", caseSensitive: true },
  { termEn: "ethyl acetate", termZh: "乙酸乙酯", category: "chemical" },
  { termEn: "EtOAc", termZh: "乙酸乙酯", category: "chemical", caseSensitive: true },
  { termEn: "toluene", termZh: "甲苯", category: "chemical" },
  { termEn: "methanol", termZh: "甲醇", category: "chemical" },
  { termEn: "MeOH", termZh: "甲醇", category: "chemical", caseSensitive: true },
  { termEn: "ethanol", termZh: "乙醇", category: "chemical" },
  { termEn: "EtOH", termZh: "乙醇", category: "chemical", caseSensitive: true },
  { termEn: "isopropanol", termZh: "异丙醇", category: "chemical" },
  { termEn: "iPrOH", termZh: "异丙醇", category: "chemical", caseSensitive: true },
  { termEn: "deionized water", termZh: "去离子水", category: "chemical" },
  { termEn: "H2O", termZh: "水", category: "chemical", caseSensitive: true },
  { termEn: "hydrogen peroxide", termZh: "过氧化氢", category: "chemical" },
  { termEn: "H2O2", termZh: "过氧化氢", category: "chemical", caseSensitive: true },
  { termEn: "tert-butyl hydroperoxide", termZh: "叔丁基过氧化氢", category: "chemical" },
  { termEn: "TBHP", termZh: "叔丁基过氧化氢", category: "chemical", caseSensitive: true },
  { termEn: "potassium carbonate", termZh: "碳酸钾", category: "chemical" },
  { termEn: "K2CO3", termZh: "碳酸钾", category: "chemical", caseSensitive: true },
  { termEn: "cesium carbonate", termZh: "碳酸铯", category: "chemical" },
  { termEn: "Cs2CO3", termZh: "碳酸铯", category: "chemical", caseSensitive: true },
  { termEn: "sodium borohydride", termZh: "硼氢化钠", category: "chemical" },
  { termEn: "NaBH4", termZh: "硼氢化钠", category: "chemical", caseSensitive: true },
  { termEn: "triethylamine", termZh: "三乙胺", category: "chemical" },
  { termEn: "Et3N", termZh: "三乙胺", category: "chemical", caseSensitive: true },
  { termEn: "sodium hydroxide", termZh: "氢氧化钠", category: "chemical" },
  { termEn: "NaOH", termZh: "氢氧化钠", category: "chemical", caseSensitive: true },
  { termEn: "sodium bicarbonate", termZh: "碳酸氢钠", category: "chemical" },
  { termEn: "NaHCO3", termZh: "碳酸氢钠", category: "chemical", caseSensitive: true },
  { termEn: "potassium bicarbonate", termZh: "碳酸氢钾", category: "chemical" },
  { termEn: "KHCO3", termZh: "碳酸氢钾", category: "chemical", caseSensitive: true },
  { termEn: "potassium hydroxide", termZh: "氢氧化钾", category: "chemical" },
  { termEn: "KOH", termZh: "氢氧化钾", category: "chemical", caseSensitive: true },
  { termEn: "perchloric acid", termZh: "高氯酸", category: "chemical" },
  { termEn: "HClO4", termZh: "高氯酸", category: "chemical", caseSensitive: true },
  { termEn: "sulfuric acid", termZh: "硫酸", category: "chemical" },
  { termEn: "H2SO4", termZh: "硫酸", category: "chemical", caseSensitive: true },
  { termEn: "formic acid", termZh: "甲酸", category: "chemical" },
  { termEn: "formate", termZh: "甲酸盐", category: "chemical" },
  { termEn: "carbon monoxide", termZh: "一氧化碳", category: "chemical" },
  { termEn: "molecular oxygen", termZh: "分子氧", category: "chemical" },
  { termEn: "carbon dioxide", termZh: "二氧化碳", category: "chemical" },
  { termEn: "CO2", termZh: "二氧化碳", category: "chemical", caseSensitive: true },
  { termEn: "triethanolamine", termZh: "三乙醇胺 (TEOA)", category: "chemical" },
  { termEn: "TEOA", termZh: "三乙醇胺", category: "chemical", caseSensitive: true },
  { termEn: "sacrificial agent", termZh: "牺牲剂", category: "chemical", allowPlural: true },
  { termEn: "hole scavenger", termZh: "空穴捕获剂", category: "chemical", allowPlural: true },
  {
    termEn: "proton exchange membrane",
    termZh: "质子交换膜",
    category: "chemical",
    allowPlural: true,
  },
  { termEn: "Nafion", termZh: "全氟磺酸树脂", category: "chemical", caseSensitive: true },
  { termEn: "superoxide radical", termZh: "超氧自由基", category: "chemical", allowPlural: true },
  { termEn: "hydroxyl radical", termZh: "羟基自由基", category: "chemical", allowPlural: true },
  { termEn: "singlet oxygen", termZh: "单线态氧", category: "chemical" },
  { termEn: "CDCl3", termZh: "氘代氯仿", category: "chemical", caseSensitive: true },
  { termEn: "DMSO-d6", termZh: "氘代二甲基亚砜", category: "chemical", caseSensitive: true },
  { termEn: "substrate", termZh: "底物", category: "chemical", allowPlural: true },
  { termEn: "intermediate", termZh: "中间体", category: "chemical", allowPlural: true },
  { termEn: "byproduct", termZh: "副产物", category: "chemical", allowPlural: true },
  { termEn: "electrolyte", termZh: "电解质", category: "chemical", allowPlural: true },

  // ==========================================================================
  // Category 2: Catalysts, Supports, Heterojunctions & Active Centers (72)
  // ==========================================================================
  {
    termEn: "Au-Pd/TiO2",
    termZh: "金-钯/二氧化钛双金属催化剂",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "Au/TiO2",
    termZh: "负载型金/二氧化钛催化剂",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "Au/CeO2",
    termZh: "负载型金/二氧化铈催化剂",
    category: "catalyst",
    caseSensitive: true,
  },
  { termEn: "Pd/C", termZh: "钯碳催化剂", category: "catalyst", caseSensitive: true },
  { termEn: "Pt/C", termZh: "铂碳催化剂", category: "catalyst", caseSensitive: true },
  { termEn: "Ru/C", termZh: "钌碳催化剂", category: "catalyst", caseSensitive: true },
  { termEn: "Pd(OAc)2", termZh: "醋酸钯", category: "catalyst", caseSensitive: true },
  { termEn: "Pd(PPh3)4", termZh: "四(三苯基膦)钯", category: "catalyst", caseSensitive: true },
  {
    termEn: "PdCl2(dppf)",
    termZh: "1,1'-双(二苯基膦)二茂铁二氯化钯",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "Pd2(dba)3",
    termZh: "三(二亚苄基丙酮)二钯",
    category: "catalyst",
    caseSensitive: true,
  },
  { termEn: "CuBr2", termZh: "溴化铜", category: "catalyst", caseSensitive: true },
  { termEn: "CuCl2", termZh: "氯化铜", category: "catalyst", caseSensitive: true },
  { termEn: "CuI", termZh: "碘化亚铜", category: "catalyst", caseSensitive: true },
  { termEn: "Cu2O", termZh: "氧化亚铜", category: "catalyst", caseSensitive: true },
  { termEn: "NiCl2", termZh: "氯化镍", category: "catalyst", caseSensitive: true },
  { termEn: "FeCl3", termZh: "三氯化铁", category: "catalyst", caseSensitive: true },
  { termEn: "RuCl3", termZh: "三氯化钌", category: "catalyst", caseSensitive: true },
  {
    termEn: "TEMPO",
    termZh: "2,2,6,6-四甲基哌啶氧化物自由基",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "Fe-N-C",
    termZh: "铁-氮-碳单原子催化剂",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "Ni-N-C",
    termZh: "镍-氮-碳单原子催化剂",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "Co-N-C",
    termZh: "钴-氮-碳单原子催化剂",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "NiFe-LDH",
    termZh: "镍铁层状双金属氢氧化物",
    category: "catalyst",
    caseSensitive: true,
  },
  {
    termEn: "layered double hydroxide",
    termZh: "层状双金属氢氧化物",
    category: "catalyst",
    allowPlural: true,
  },
  { termEn: "titanium dioxide", termZh: "二氧化钛", category: "catalyst" },
  { termEn: "TiO2", termZh: "二氧化钛", category: "catalyst", caseSensitive: true },
  { termEn: "CeO2", termZh: "二氧化铈", category: "catalyst", caseSensitive: true },
  { termEn: "ceria", termZh: "二氧化铈", category: "catalyst" },
  { termEn: "ZrO2", termZh: "二氧化锆", category: "catalyst", caseSensitive: true },
  { termEn: "zirconia", termZh: "二氧化锆", category: "catalyst" },
  { termEn: "Al2O3", termZh: "氧化铝", category: "catalyst", caseSensitive: true },
  { termEn: "alumina", termZh: "氧化铝", category: "catalyst" },
  { termEn: "BiVO4", termZh: "钒酸铋", category: "catalyst", caseSensitive: true },
  { termEn: "CdS", termZh: "硫化镉", category: "catalyst", caseSensitive: true },
  { termEn: "ZnO", termZh: "氧化锌", category: "catalyst", caseSensitive: true },
  { termEn: "WO3", termZh: "三氧化钨", category: "catalyst", caseSensitive: true },
  {
    termEn: "MXene",
    termZh: "二维过渡金属碳氮化物",
    category: "catalyst",
    caseSensitive: true,
    allowPlural: true,
  },
  { termEn: "graphitic carbon nitride", termZh: "石墨相氮化碳", category: "catalyst" },
  { termEn: "g-C3N4", termZh: "石墨相氮化碳", category: "catalyst", caseSensitive: true },
  {
    termEn: "bimetallic catalyst",
    termZh: "双金属催化剂",
    category: "catalyst",
    allowPlural: true,
  },
  {
    termEn: "single-atom catalyst",
    termZh: "单原子催化剂",
    category: "catalyst",
    allowPlural: true,
  },
  {
    termEn: "SAC",
    termZh: "单原子催化剂",
    category: "catalyst",
    caseSensitive: true,
    allowPlural: true,
  },
  {
    termEn: "dual-atom catalyst",
    termZh: "双原子催化剂",
    category: "catalyst",
    allowPlural: true,
  },
  {
    termEn: "heterogeneous catalyst",
    termZh: "多相催化剂",
    category: "catalyst",
    allowPlural: true,
  },
  {
    termEn: "homogeneous catalyst",
    termZh: "均相催化剂",
    category: "catalyst",
    allowPlural: true,
  },
  { termEn: "photocatalyst", termZh: "光催化剂", category: "catalyst", allowPlural: true },
  { termEn: "electrocatalyst", termZh: "电催化剂", category: "catalyst", allowPlural: true },
  {
    termEn: "metal-organic framework",
    termZh: "金属有机框架",
    category: "catalyst",
    allowPlural: true,
  },
  { termEn: "MOF", termZh: "金属有机框架", category: "catalyst", caseSensitive: true },
  {
    termEn: "covalent organic framework",
    termZh: "共价有机框架",
    category: "catalyst",
    allowPlural: true,
  },
  { termEn: "COF", termZh: "共价有机框架", category: "catalyst", caseSensitive: true },
  {
    termEn: "Z-scheme heterojunction",
    termZh: "Z型异质结",
    category: "catalyst",
    allowPlural: true,
  },
  {
    termEn: "S-scheme heterojunction",
    termZh: "S型异质结",
    category: "catalyst",
    allowPlural: true,
  },
  { termEn: "heterojunction", termZh: "异质结", category: "catalyst", allowPlural: true },
  { termEn: "quantum dot", termZh: "量子点", category: "catalyst", allowPlural: true },
  {
    termEn: "gas diffusion electrode",
    termZh: "气体扩散电极",
    category: "catalyst",
    allowPlural: true,
  },
  { termEn: "membrane electrode assembly", termZh: "膜电极组件", category: "catalyst" },
  { termEn: "zeolite", termZh: "沸石分子筛", category: "catalyst", allowPlural: true },
  { termEn: "perovskite", termZh: "钙钛矿", category: "catalyst", allowPlural: true },
  { termEn: "nanoparticle", termZh: "纳米颗粒", category: "catalyst", allowPlural: true },
  { termEn: "nanocluster", termZh: "纳米团簇", category: "catalyst", allowPlural: true },
  { termEn: "active site", termZh: "活性位点", category: "catalyst", allowPlural: true },
  { termEn: "oxygen vacancy", termZh: "氧空位", category: "catalyst", allowPlural: true },
  { termEn: "Lewis acid", termZh: "路易斯酸", category: "catalyst", allowPlural: true },
  { termEn: "Brønsted acid", termZh: "布朗斯特酸", category: "catalyst", allowPlural: true },
  { termEn: "Bronsted acid", termZh: "布朗斯特酸", category: "catalyst", allowPlural: true },
  { termEn: "cocatalyst", termZh: "助催化剂", category: "catalyst", allowPlural: true },
  { termEn: "catalyst support", termZh: "催化剂载体", category: "catalyst", allowPlural: true },
  { termEn: "phosphine ligand", termZh: "膦配体", category: "catalyst", allowPlural: true },
  { termEn: "N-heterocyclic carbene", termZh: "氮杂环卡宾", category: "catalyst" },
  { termEn: "photosensitizer", termZh: "光敏剂", category: "catalyst", allowPlural: true },
  { termEn: "polyoxometalate", termZh: "多金属氧酸盐", category: "catalyst", allowPlural: true },
  { termEn: "hydrotalcite", termZh: "水滑石", category: "catalyst" },

  // ==========================================================================
  // Category 3: Performance, Kinetic, Electrochemical & Optimization Metrics (79)
  // ==========================================================================
  { termEn: "isolated yield", termZh: "分离收率", category: "metric", allowPlural: true },
  { termEn: "space-time yield", termZh: "时空收率", category: "metric" },
  { termEn: "apparent quantum yield", termZh: "表观量子产率 (AQY)", category: "metric" },
  { termEn: "AQY", termZh: "表观量子产率", category: "metric", caseSensitive: true },
  { termEn: "yield", termZh: "收率", category: "metric", allowPlural: true },
  { termEn: "conversion", termZh: "转化率", category: "metric", allowPlural: true },
  { termEn: "selectivity", termZh: "选择性", category: "metric" },
  { termEn: "enantiomeric excess", termZh: "对映体过量值", category: "metric" },
  { termEn: "diastereomeric ratio", termZh: "非对映体比例", category: "metric" },
  { termEn: "turnover frequency", termZh: "转换频率 (TOF)", category: "metric" },
  { termEn: "TOF", termZh: "转换频率", category: "metric", caseSensitive: true },
  { termEn: "turnover number", termZh: "转换数 (TON)", category: "metric" },
  { termEn: "TON", termZh: "转换数", category: "metric", caseSensitive: true },
  { termEn: "Faradaic efficiency", termZh: "法拉第效率", category: "metric", allowPlural: true },
  { termEn: "carbon balance", termZh: "碳平衡", category: "metric" },
  { termEn: "mass balance", termZh: "物料衡算", category: "metric" },
  { termEn: "atom economy", termZh: "原子经济性", category: "metric" },
  { termEn: "activation energy", termZh: "活化能", category: "metric" },
  { termEn: "Gibbs free energy", termZh: "吉布斯自由能", category: "metric" },
  { termEn: "energy barrier", termZh: "能垒", category: "metric", allowPlural: true },
  {
    termEn: "rate-determining step",
    termZh: "决速步 (RDS)",
    category: "metric",
    allowPlural: true,
  },
  { termEn: "RDS", termZh: "决速步", category: "metric", caseSensitive: true },
  { termEn: "rate constant", termZh: "速率常数", category: "metric", allowPlural: true },
  { termEn: "reaction rate", termZh: "反应速率", category: "metric", allowPlural: true },
  { termEn: "first-order kinetics", termZh: "一级反应动力学", category: "metric" },
  {
    termEn: "kinetic isotope effect",
    termZh: "动力学同位素效应 (KIE)",
    category: "metric",
    allowPlural: true,
  },
  { termEn: "KIE", termZh: "动力学同位素效应", category: "metric", caseSensitive: true },
  { termEn: "retention time", termZh: "保留时间", category: "metric", allowPlural: true },
  { termEn: "chemical shift", termZh: "化学位移", category: "metric", allowPlural: true },
  { termEn: "coupling constant", termZh: "耦合常数", category: "metric", allowPlural: true },
  { termEn: "peak area", termZh: "峰面积", category: "metric", allowPlural: true },
  { termEn: "calibration curve", termZh: "标准曲线", category: "metric", allowPlural: true },
  { termEn: "internal standard", termZh: "内标", category: "metric", allowPlural: true },
  { termEn: "correlation coefficient", termZh: "相关系数", category: "metric" },
  { termEn: "relative standard deviation", termZh: "相对标准偏差", category: "metric" },
  { termEn: "RSD", termZh: "相对标准偏差", category: "metric", caseSensitive: true },
  { termEn: "limit of detection", termZh: "检出限", category: "metric" },
  { termEn: "LOD", termZh: "检出限", category: "metric", caseSensitive: true },
  { termEn: "theoretical plates", termZh: "理论塔板数", category: "metric" },
  { termEn: "specific surface area", termZh: "比表面积", category: "metric" },
  { termEn: "pore volume", termZh: "孔容", category: "metric" },
  { termEn: "particle size", termZh: "粒径", category: "metric" },
  { termEn: "binding energy", termZh: "结合能", category: "metric" },
  { termEn: "adsorption energy", termZh: "吸附能", category: "metric", allowPlural: true },
  { termEn: "band gap", termZh: "带隙", category: "metric" },
  { termEn: "conduction band", termZh: "导带", category: "metric" },
  { termEn: "valence band", termZh: "价带", category: "metric" },
  { termEn: "work function", termZh: "功函数", category: "metric" },
  { termEn: "density of states", termZh: "态密度 (DOS)", category: "metric" },
  { termEn: "d-band center", termZh: "d带中心", category: "metric" },
  { termEn: "coordination number", termZh: "配位数", category: "metric", allowPlural: true },
  { termEn: "oxidation state", termZh: "氧化态", category: "metric", allowPlural: true },
  { termEn: "overpotential", termZh: "过电位", category: "metric", allowPlural: true },
  { termEn: "onset potential", termZh: "起始电位", category: "metric" },
  { termEn: "half-wave potential", termZh: "半波电位", category: "metric" },
  {
    termEn: "partial current density",
    termZh: "分电流密度",
    category: "metric",
    allowPlural: true,
  },
  { termEn: "photocurrent density", termZh: "光电流密度", category: "metric" },
  { termEn: "current density", termZh: "电流密度", category: "metric", allowPlural: true },
  { termEn: "Tafel slope", termZh: "塔菲尔斜率", category: "metric", allowPlural: true },
  {
    termEn: "electrochemically active surface area",
    termZh: "电化学活性表面积 (ECSA)",
    category: "metric",
  },
  { termEn: "ECSA", termZh: "电化学活性表面积", category: "metric", caseSensitive: true },
  { termEn: "double-layer capacitance", termZh: "双电层电容", category: "metric" },
  { termEn: "charge-transfer resistance", termZh: "电荷转移电阻", category: "metric" },
  { termEn: "mass activity", termZh: "质量活性", category: "metric" },
  { termEn: "intrinsic activity", termZh: "本征活性", category: "metric" },
  { termEn: "charge separation", termZh: "电荷分离", category: "metric" },
  { termEn: "charge carrier recombination", termZh: "载流子复合", category: "metric" },
  { termEn: "catalyst loading", termZh: "催化剂用量", category: "metric" },
  { termEn: "molar ratio", termZh: "摩尔比", category: "metric" },
  { termEn: "recyclability", termZh: "循环稳定性", category: "metric" },
  { termEn: "leaching", termZh: "金属溶出", category: "metric" },
  { termEn: "Pareto front", termZh: "帕累托前沿", category: "metric", allowPlural: true },
  { termEn: "hypervolume", termZh: "超体积指标", category: "metric" },
  { termEn: "expected improvement", termZh: "期望改进 (EI)", category: "metric" },
  { termEn: "upper confidence bound", termZh: "置信上限 (UCB)", category: "metric" },
  { termEn: "root-mean-square error", termZh: "均方根误差 (RMSE)", category: "metric" },
  { termEn: "RMSE", termZh: "均方根误差", category: "metric", caseSensitive: true },
  { termEn: "mean absolute error", termZh: "平均绝对误差 (MAE)", category: "metric" },
  { termEn: "MAE", termZh: "平均绝对误差", category: "metric", caseSensitive: true },

  // ==========================================================================
  // Category 4: Synthetic, Spectroscopic, Electrochemical & AI/BO Methods (104)
  // ==========================================================================
  { termEn: "aerobic oxidation", termZh: "需氧氧化", category: "method" },
  { termEn: "selective oxidation", termZh: "选择性氧化", category: "method" },
  { termEn: "transfer hydrogenation", termZh: "转移加氢", category: "method" },
  { termEn: "catalytic hydrogenation", termZh: "催化加氢", category: "method" },
  { termEn: "Suzuki-Miyaura coupling", termZh: "铃木-宫浦偶联", category: "method" },
  { termEn: "cross-coupling", termZh: "交叉偶联", category: "method" },
  { termEn: "photocatalytic water splitting", termZh: "光催化分解水", category: "method" },
  { termEn: "photocatalysis", termZh: "光催化", category: "method" },
  { termEn: "electrocatalysis", termZh: "电催化", category: "method" },
  { termEn: "hydrogen evolution reaction", termZh: "析氢反应 (HER)", category: "method" },
  { termEn: "HER", termZh: "析氢反应", category: "method", caseSensitive: true },
  { termEn: "oxygen evolution reaction", termZh: "析氧反应 (OER)", category: "method" },
  { termEn: "OER", termZh: "析氧反应", category: "method", caseSensitive: true },
  { termEn: "oxygen reduction reaction", termZh: "氧还原反应 (ORR)", category: "method" },
  { termEn: "ORR", termZh: "氧还原反应", category: "method", caseSensitive: true },
  {
    termEn: "CO2 reduction reaction",
    termZh: "二氧化碳还原反应 (CO2RR)",
    category: "method",
  },
  { termEn: "CO2RR", termZh: "二氧化碳还原反应", category: "method", caseSensitive: true },
  { termEn: "nitrogen reduction reaction", termZh: "氮还原反应 (NRR)", category: "method" },
  { termEn: "NRR", termZh: "氮还原反应", category: "method", caseSensitive: true },
  { termEn: "biomass valorization", termZh: "生物质高值化转化", category: "method" },
  { termEn: "hydrothermal synthesis", termZh: "水热合成", category: "method" },
  { termEn: "solvothermal synthesis", termZh: "溶剂热合成", category: "method" },
  { termEn: "incipient wetness impregnation", termZh: "等体积浸渍法", category: "method" },
  { termEn: "impregnation", termZh: "浸渍法", category: "method" },
  { termEn: "co-precipitation", termZh: "共沉淀法", category: "method" },
  { termEn: "calcination", termZh: "焙烧", category: "method" },
  { termEn: "column chromatography", termZh: "柱层析纯化", category: "method" },
  { termEn: "recrystallization", termZh: "重结晶", category: "method" },
  {
    termEn: "high-performance liquid chromatography",
    termZh: "高效液相色谱",
    category: "method",
  },
  { termEn: "HPLC", termZh: "高效液相色谱", category: "method", caseSensitive: true },
  {
    termEn: "gas chromatography-mass spectrometry",
    termZh: "气相色谱-质谱联用",
    category: "method",
  },
  { termEn: "GC-MS", termZh: "气相色谱-质谱联用", category: "method", caseSensitive: true },
  { termEn: "nuclear magnetic resonance", termZh: "核磁共振波谱", category: "method" },
  { termEn: "1H NMR", termZh: "核磁共振氢谱", category: "method", caseSensitive: true },
  { termEn: "13C NMR", termZh: "核磁共振碳谱", category: "method", caseSensitive: true },
  { termEn: "NMR", termZh: "核磁共振波谱", category: "method", caseSensitive: true },
  { termEn: "high-resolution mass spectrometry", termZh: "高分辨质谱", category: "method" },
  { termEn: "HRMS", termZh: "高分辨质谱", category: "method", caseSensitive: true },
  {
    termEn: "diffuse reflectance infrared Fourier transform spectroscopy",
    termZh: "漫反射傅里叶变换红外光谱 (DRIFTS)",
    category: "method",
  },
  { termEn: "DRIFTS", termZh: "漫反射傅里叶变换红外光谱", category: "method", caseSensitive: true },
  { termEn: "in situ FT-IR", termZh: "原位傅里叶变换红外光谱", category: "method" },
  { termEn: "Fourier-transform infrared", termZh: "傅里叶变换红外光谱", category: "method" },
  { termEn: "FT-IR", termZh: "傅里叶变换红外光谱", category: "method", caseSensitive: true },
  { termEn: "in situ Raman spectroscopy", termZh: "原位拉曼光谱", category: "method" },
  { termEn: "Raman spectroscopy", termZh: "拉曼光谱", category: "method" },
  {
    termEn: "X-ray photoelectron spectroscopy",
    termZh: "X射线光电子能谱 (XPS)",
    category: "method",
  },
  { termEn: "XPS", termZh: "X射线光电子能谱", category: "method", caseSensitive: true },
  { termEn: "X-ray diffraction", termZh: "X射线衍射", category: "method" },
  { termEn: "XRD", termZh: "X射线衍射", category: "method", caseSensitive: true },
  {
    termEn: "HAADF-STEM",
    termZh: "高角环形暗场扫描透射电镜",
    category: "method",
    caseSensitive: true,
  },
  {
    termEn: "transmission electron microscopy",
    termZh: "透射电子显微镜",
    category: "method",
  },
  { termEn: "TEM", termZh: "透射电子显微镜", category: "method", caseSensitive: true },
  { termEn: "scanning electron microscopy", termZh: "扫描电子显微镜", category: "method" },
  { termEn: "SEM", termZh: "扫描电子显微镜", category: "method", caseSensitive: true },
  {
    termEn: "extended X-ray absorption fine structure",
    termZh: "扩展X射线吸收精细结构 (EXAFS)",
    category: "method",
  },
  { termEn: "EXAFS", termZh: "扩展X射线吸收精细结构", category: "method", caseSensitive: true },
  {
    termEn: "X-ray absorption near-edge structure",
    termZh: "X射线吸收近边结构 (XANES)",
    category: "method",
  },
  { termEn: "XANES", termZh: "X射线吸收近边结构", category: "method", caseSensitive: true },
  { termEn: "operando XAS", termZh: "工况原位X射线吸收谱", category: "method" },
  { termEn: "X-ray absorption fine structure", termZh: "X射线吸收精细结构", category: "method" },
  { termEn: "XAFS", termZh: "X射线吸收精细结构", category: "method", caseSensitive: true },
  {
    termEn: "electron paramagnetic resonance",
    termZh: "电子顺磁共振 (EPR)",
    category: "method",
  },
  { termEn: "EPR", termZh: "电子顺磁共振", category: "method", caseSensitive: true },
  {
    termEn: "differential electrochemical mass spectrometry",
    termZh: "在线电化学质谱 (DEMS)",
    category: "method",
  },
  { termEn: "DEMS", termZh: "在线电化学质谱", category: "method", caseSensitive: true },
  { termEn: "thermogravimetric analysis", termZh: "热重分析", category: "method" },
  { termEn: "TGA", termZh: "热重分析", category: "method", caseSensitive: true },
  {
    termEn: "temperature-programmed desorption",
    termZh: "程序升温脱附",
    category: "method",
  },
  { termEn: "TPD", termZh: "程序升温脱附", category: "method", caseSensitive: true },
  { termEn: "ICP-OES", termZh: "电感耦合等离子体发射光谱", category: "method", caseSensitive: true },
  { termEn: "ICP-MS", termZh: "电感耦合等离子体质谱", category: "method", caseSensitive: true },
  { termEn: "UV-vis", termZh: "紫外-可见吸收光谱", category: "method" },
  { termEn: "photoluminescence", termZh: "光致发光光谱 (PL)", category: "method" },
  {
    termEn: "transient absorption spectroscopy",
    termZh: "瞬态吸收光谱 (TAS)",
    category: "method",
  },
  { termEn: "Mott-Schottky", termZh: "莫特-肖特基分析", category: "method", caseSensitive: true },
  { termEn: "density functional theory", termZh: "密度泛函理论", category: "method" },
  { termEn: "DFT", termZh: "密度泛函理论", category: "method", caseSensitive: true },
  {
    termEn: "computational hydrogen electrode",
    termZh: "计算氢电极模型 (CHE)",
    category: "method",
  },
  { termEn: "molecular dynamics", termZh: "分子动力学", category: "method" },
  { termEn: "transition state", termZh: "过渡态", category: "method", allowPlural: true },
  { termEn: "design of experiments", termZh: "实验设计", category: "method" },
  { termEn: "DoE", termZh: "实验设计", category: "method", caseSensitive: true },
  { termEn: "Bayesian optimization", termZh: "贝叶斯优化", category: "method" },
  {
    termEn: "Gaussian process",
    termZh: "高斯过程",
    category: "method",
    allowPlural: true,
  },
  { termEn: "Latin hypercube sampling", termZh: "拉丁超立方采样", category: "method" },
  {
    termEn: "acquisition function",
    termZh: "采集函数",
    category: "method",
    allowPlural: true,
  },
  { termEn: "multi-objective optimization", termZh: "多目标优化", category: "method" },
  { termEn: "active learning", termZh: "主动学习", category: "method" },
  { termEn: "surrogate model", termZh: "代理模型", category: "method", allowPlural: true },
  {
    termEn: "self-driving laboratory",
    termZh: "自主驱动实验室",
    category: "method",
    allowPlural: true,
  },
  { termEn: "high-throughput experimentation", termZh: "高通量实验", category: "method" },
  {
    termEn: "microfluidic platform",
    termZh: "微流控平台",
    category: "method",
    allowPlural: true,
  },
  { termEn: "response surface methodology", termZh: "响应面法", category: "method" },
  { termEn: "in situ spectroscopy", termZh: "原位光谱表征", category: "method" },
  { termEn: "radical trapping", termZh: "自由基捕获实验", category: "method" },
  { termEn: "hot filtration test", termZh: "热过滤实验", category: "method" },
  { termEn: "control experiment", termZh: "对照实验", category: "method", allowPlural: true },
  { termEn: "gram-scale synthesis", termZh: "克级放大合成", category: "method" },
  {
    termEn: "electrochemical impedance spectroscopy",
    termZh: "电化学阻抗谱",
    category: "method",
  },
  { termEn: "EIS", termZh: "电化学阻抗谱", category: "method", caseSensitive: true },
  { termEn: "linear sweep voltammetry", termZh: "线性扫描伏安法", category: "method" },
  { termEn: "LSV", termZh: "线性扫描伏安法", category: "method", caseSensitive: true },
  { termEn: "cyclic voltammetry", termZh: "循环伏安法", category: "method" },
  { termEn: "chronoamperometry", termZh: "计时电流法", category: "method" },
  { termEn: "rotating disk electrode", termZh: "旋转圆盘电极 (RDE)", category: "method" },
  { termEn: "reversible hydrogen electrode", termZh: "可逆氢电极 (RHE)", category: "method" },
  { termEn: "RHE", termZh: "可逆氢电极", category: "method", caseSensitive: true },
];

interface CompiledGlossaryRule {
  readonly entry: ScientificGlossaryEntry;
  readonly regex: RegExp;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildGlossaryRegex(entry: ScientificGlossaryEntry): RegExp {
  const raw = entry.termEn.trim();
  let body: string;
  if (entry.allowPlural && raw.endsWith("y") && !/[aeiou]y$/i.test(raw)) {
    body = `${escapeRegExp(raw.slice(0, -1))}(?:y|ies)`;
  } else if (entry.allowPlural && /(?:s|x|z|ch|sh)$/i.test(raw)) {
    body = `${escapeRegExp(raw)}(?:es)?`;
  } else if (entry.allowPlural) {
    body = `${escapeRegExp(raw)}s?`;
  } else {
    body = escapeRegExp(raw);
  }
  body = body.replace(/\s+/g, "\\s+");
  const flags = entry.caseSensitive ? "g" : "gi";
  return new RegExp(`(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])`, flags);
}

const COMPILED_GLOSSARY_RULES: readonly CompiledGlossaryRule[] = [
  ...SCIENTIFIC_BILINGUAL_GLOSSARY,
]
  .sort((a, b) => b.termEn.length - a.termEn.length)
  .map((entry) => ({
    entry,
    regex: buildGlossaryRegex(entry),
  }));

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, Math.round(value * 10_000) / 10_000));
}

function sanitizePageNumber(pageNumber: number): number {
  if (!Number.isFinite(pageNumber) || pageNumber < 1) {
    return 1;
  }
  return Math.max(1, Math.trunc(pageNumber));
}

function normalizeInlineWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// ============================================================================
// PDF Ligature, Soft-Hyphen Line-Wrap & Inline-Markup Normalization
// ============================================================================

const PDF_LIGATURE_MAP: Readonly<Record<string, string>> = {
  "\uFB00": "ff",
  "\uFB01": "fi",
  "\uFB02": "fl",
  "\uFB03": "ffi",
  "\uFB04": "ffl",
  "\uFB05": "ft",
  "\uFB06": "st",
};

const INLINE_MARKUP_TAG_REGEX =
  /^<\/?(?:sub|sup|i|em|b|strong|u|small|scp|italic|bold|roman|monospace|span)(?:\s+[^<>]{0,80})?>/iu;

const NEEDS_SPECIAL_PDF_NORMALIZATION_REGEX =
  /[\uFB00-\uFB06\u00AD\u200B-\u200D\uFEFF]|<\/?(?:sub|sup|i|em|b|strong|u|small|scp|italic|bold|roman|monospace|span)\b|[-‐\u2011][ \t]*\r?\n/iu;

const GLOSSARY_HYPHENATED_WORDS: ReadonlySet<string> = (() => {
  const words = new Set<string>();
  for (const entry of SCIENTIFIC_BILINGUAL_GLOSSARY) {
    const matches = entry.termEn
      .toLowerCase()
      .match(/[a-z0-9]+-[a-z0-9]+(?:-[a-z0-9]+)*/g);
    if (matches) {
      for (const token of matches) {
        words.add(token);
        const parts = token.split("-");
        for (let i = 0; i + 1 < parts.length; i += 1) {
          words.add(`${parts[i]}-${parts[i + 1]}`);
        }
      }
    }
  }
  return words;
})();

const COMPOUND_HYPHEN_PREFIXES = new Set([
  "single",
  "double",
  "triple",
  "dual",
  "multi",
  "self",
  "non",
  "semi",
  "quasi",
  "pseudo",
  "co",
  "cross",
  "high",
  "low",
  "solid",
  "liquid",
  "gas",
  "metal",
  "open",
  "closed",
  "well",
  "full",
  "half",
  "first",
  "second",
  "third",
  "one",
  "two",
  "three",
  "four",
  "all",
  "rate",
  "space",
  "time",
  "spin",
  "charge",
  "band",
  "light",
  "water",
  "acid",
  "base",
  "free",
  "solvent",
  "earth",
  "noble",
  "room",
  "long",
  "short",
  "real",
  "gram",
  "tert",
  "sec",
  "iso",
  "neo",
  "cis",
  "trans",
  "syn",
  "anti",
  "endo",
  "exo",
  "fac",
  "mer",
  "rac",
  "meso",
  "ortho",
  "meta",
  "para",
  "alpha",
  "beta",
  "gamma",
  "delta",
  "operando",
]);

const METAL_AND_ELEMENT_HYPHEN_PREFIXES = new Set([
  "Au",
  "Pd",
  "Pt",
  "Ru",
  "Rh",
  "Ir",
  "Ag",
  "Cu",
  "Fe",
  "Co",
  "Ni",
  "Zn",
  "Mn",
  "Cr",
  "Mo",
  "Ti",
  "Zr",
  "Hf",
  "Ce",
  "La",
  "Al",
  "Ga",
  "Sn",
  "Bi",
  "Li",
  "Na",
  "Cs",
  "Mg",
  "Ca",
  "Ba",
  "Cd",
  "Si",
  "Se",
  "Te",
  "Br",
  "Cl",
]);

const UNHYPHENATED_IN_EX_WORDS_REGEX =
  /^(?:in(?:vestigat|creas|dicat|troduc|termediat|corporat|itial|depend|fluenc|clud|habit|hibit|ject|organ|sulat|tegrat|tens|teract|terest|terfac|tern|terpret|trins|vit|volv|form|heren|evitab|fer|fin|flam|frared|gredien|spic|spir|stabil|stanc|stant|stead|stitut|struct|strument|sufficien|tak|tuit)|ex(?:periment|hibit|tract|chang|cellen|ceed|cit|clus|ecut|haust|ist|pand|pans|pect|pens|perien|plain|planat|plicit|ploit|plor|pos|press|tend|tens|tern|trem|amin|ampl))/iu;

const COMPOUND_HYPHEN_SUFFIXES = new Set([
  "free",
  "based",
  "driven",
  "assisted",
  "like",
  "type",
  "rich",
  "poor",
  "doped",
  "supported",
  "catalyzed",
  "mediated",
  "induced",
  "resolved",
  "programmed",
  "selective",
  "scale",
  "fold",
  "order",
  "layer",
  "wave",
  "band",
]);

function expandPdfLigaturesInToken(token: string): string {
  return token.replace(/[\uFB00-\uFB06]/gu, (ch) => PDF_LIGATURE_MAP[ch] ?? ch);
}

function shouldPreserveHyphenOnLineWrap(
  prefixWord: string,
  suffixWord: string,
  hyphenChar = "-",
): boolean {
  if (hyphenChar === "\u2011") {
    return true;
  }
  // Numeric/letter locants ("5-", "2,5-", "N-", "O-", "C-", "S-", "p-", "m-", "o-", "n-", "α-", "β-", "γ-", "δ-", "(R)-", "TiO2-")
  if (!/^[A-Za-z]{2,}$/u.test(prefixWord)) {
    return true;
  }
  // Acronym or camelCase formula prefix followed by a suffix ("DMSO-d6", "pH-dependent", "MOF-derived")
  if (/[A-Z]/u.test(prefixWord.slice(1))) {
    return true;
  }
  // Uppercase, digit, or Greek letter starting suffix ("Au-Pd/TiO2", "propan-2-ol", "trans-β-methylstyrene")
  if (/^[A-Z0-9\u0370-\u03FF]/u.test(suffixWord)) {
    return true;
  }
  // Capitalized metal/catalyst element tokens ("Au-", "Pd-", "Pt-", "Ru-", "Cu-", "Fe-", "Co-", "Ni-", "Zn-", "Ti-", "Ce-", "Li-", "Na-")
  if (METAL_AND_ELEMENT_HYPHEN_PREFIXES.has(prefixWord)) {
    return true;
  }
  const pLower = prefixWord.toLowerCase();
  const sLower = suffixWord.toLowerCase();
  // Guard "sec-ond" (broken "second") while preserving "sec-butyl", "sec-alcohol", etc.
  if (pLower === "sec" && /^ond(?:s|ary|arily)?$/u.test(sLower)) {
    return false;
  }
  // Preserve scientific "in-situ", "in-plane", "in-operando", "ex-situ", etc. while healing "in-vestigated", "ex-perimental"
  if (pLower === "in" || pLower === "ex") {
    return !UNHYPHENATED_IN_EX_WORDS_REGEX.test(`${pLower}${sLower}`);
  }
  if (
    GLOSSARY_HYPHENATED_WORDS.has(`${pLower}-${sLower}`) ||
    COMPOUND_HYPHEN_PREFIXES.has(pLower) ||
    COMPOUND_HYPHEN_SUFFIXES.has(sLower)
  ) {
    return true;
  }
  return false;
}

interface NormalizedParagraphProvenance {
  readonly cleanText: string;
  readonly hasMutations: boolean;
  readonly nfkcBreakBefore: readonly boolean[];
  readonly isLiteralChar: readonly boolean[];
}

function normalizeParagraphWithAnchorMetadata(
  rawInput: string,
): NormalizedParagraphProvenance {
  if (!rawInput) {
    return {
      cleanText: "",
      hasMutations: false,
      nfkcBreakBefore: [],
      isLiteralChar: [],
    };
  }

  if (!NEEDS_SPECIAL_PDF_NORMALIZATION_REGEX.test(rawInput)) {
    const cleanText = normalizeInlineWhitespace(rawInput);
    return {
      cleanText,
      hasMutations: false,
      nfkcBreakBefore: [],
      isLiteralChar: [],
    };
  }

  const chars: string[] = [];
  const nfkcBreakBefore: boolean[] = [];
  const isLiteralChar: boolean[] = [];
  let pendingNfkcBreak = false;

  const pushOut = (str: string, literal: boolean) => {
    for (let k = 0; k < str.length; k += 1) {
      chars.push(str[k]);
      nfkcBreakBefore.push(pendingNfkcBreak);
      isLiteralChar.push(literal);
      pendingNfkcBreak = false;
    }
  };

  const getTrailingHyphenPrefix = (): string => {
    let idx = chars.length - 1;
    if (idx >= 0 && chars[idx] === ")") {
      while (idx >= 0 && /[A-Za-z0-9,()'′]/u.test(chars[idx])) {
        idx -= 1;
      }
      return chars.slice(idx + 1).join("");
    }
    while (idx >= 0 && /[A-Za-z0-9,\u0370-\u03FF'′]/u.test(chars[idx])) {
      idx -= 1;
    }
    return chars.slice(idx + 1).join("").replace(/^[,']+/u, "");
  };

  let cursor = 0;
  while (cursor < rawInput.length) {
    const ch = rawInput[cursor];

    // 1. Strip invisible zero-width PDF glyph artifacts
    if (/[\u200B-\u200D\uFEFF]/u.test(ch)) {
      cursor += 1;
      if (chars.length > 0) {
        pendingNfkcBreak = true;
      }
      continue;
    }

    // 2. Heal discretionary Unicode soft-hyphens (\u00AD) across or within lines
    if (ch === "\u00AD") {
      cursor += 1;
      const softWrapWs = /^[ \t]*\r?\n[ \t]*(?=[a-z\uFB00-\uFB06])|^[ \t]+(?=[a-z\uFB00-\uFB06])/u.exec(
        rawInput.slice(cursor),
      );
      if (softWrapWs) {
        cursor += softWrapWs[0].length;
      }
      if (chars.length > 0) {
        pendingNfkcBreak = true;
      }
      continue;
    }

    // 3. Strip inline formatting HTML/JATS markup tags (<sub>, <sup>, <i>, <b>, etc.)
    if (ch === "<") {
      const tagMatch = INLINE_MARKUP_TAG_REGEX.exec(rawInput.slice(cursor));
      if (tagMatch) {
        cursor += tagMatch[0].length;
        if (chars.length > 0) {
          pendingNfkcBreak = true;
        }
        continue;
      }
    }

    // 4. Expand PDF typographic ligatures (ﬁ -> fi, ﬂ -> fl, ﬀ -> ff, ﬃ -> ffi, ﬄ -> ffl)
    const ligatureExpansion = PDF_LIGATURE_MAP[ch];
    if (ligatureExpansion) {
      pushOut(ligatureExpansion, false);
      cursor += 1;
      continue;
    }

    // 5. Heal hyphenated line wraps (e.g. "catal-\nyst" -> "catalyst", "selec-\ntivity" -> "selectivity")
    // while preserving chemical locants, metal/catalyst prefixes, and scientific compounds ("5-hydroxymethylfurfural", "Au-Pd/TiO2", "single-atom")
    if (ch === "-" || ch === "\u2010" || ch === "\u2011") {
      const wrapLookahead =
        /^([-‐\u2011][ \t]*\r?\n[ \t]*)([A-Za-z0-9\u0370-\u03FF\uFB00-\uFB06][A-Za-z0-9\u0370-\u03FF\uFB00-\uFB06]*)/u.exec(
          rawInput.slice(cursor),
        );
      const prefixWord = wrapLookahead ? getTrailingHyphenPrefix() : "";
      if (wrapLookahead && prefixWord.length > 0) {
        const suffixWord = expandPdfLigaturesInToken(wrapLookahead[2]);
        cursor += wrapLookahead[1].length;
        if (shouldPreserveHyphenOnLineWrap(prefixWord, suffixWord, ch)) {
          pushOut("-", ch === "-");
          pendingNfkcBreak = true;
        } else if (chars.length > 0) {
          pendingNfkcBreak = true;
        }
        continue;
      }
    }

    // 6. Collapse whitespace runs to a single space
    if (/\s/u.test(ch)) {
      const wsMatch = /^\s+/u.exec(rawInput.slice(cursor));
      const wsLen = wsMatch ? wsMatch[0].length : 1;
      const isSingleAsciiSpace = wsMatch ? wsMatch[0] === " " : ch === " ";
      cursor += wsLen;
      if (chars.length === 0 || cursor >= rawInput.length) {
        continue;
      }
      if (chars[chars.length - 1] !== " ") {
        pushOut(" ", isSingleAsciiSpace);
      }
      continue;
    }

    // 7. Standard character (code-point aware)
    const cp = rawInput.codePointAt(cursor)!;
    const glyph = String.fromCodePoint(cp);
    pushOut(glyph, true);
    cursor += glyph.length;
  }

  // Trim any trailing space left before trailing stripped tags/artifacts
  while (chars.length > 0 && chars[chars.length - 1] === " ") {
    chars.pop();
    nfkcBreakBefore.pop();
    isLiteralChar.pop();
  }

  return {
    cleanText: chars.join(""),
    hasMutations: true,
    nfkcBreakBefore,
    isLiteralChar,
  };
}

/**
 * Normalizes PDF typographic ligatures (`ﬁ` -> `fi`, `ﬂ` -> `fl`, `ﬀ` -> `ff`,
 * `ﬃ` -> `ffi`, `ﬄ` -> `ffl`), stray soft-hyphen / line-break word wraps
 * (`catal-\nyst` -> `catalyst`, `selec-\ntivity` -> `selectivity`), and inline
 * formatting markup (`CO<sub>2</sub>` -> `CO2`, `<i>in situ</i>` -> `in situ`).
 */
export function normalizePdfLigaturesAndMarkup(text: string): string {
  if (!text) {
    return "";
  }
  return normalizeParagraphWithAnchorMetadata(text).cleanText;
}

function pickSearchAnchorFromProvenance(
  cleanText: string,
  nfkcBreakBefore: readonly boolean[],
  isLiteralChar: readonly boolean[],
  hasMutations: boolean,
): string {
  if (!cleanText) {
    return "";
  }
  if (
    !hasMutations ||
    nfkcBreakBefore.length !== cleanText.length ||
    isLiteralChar.length !== cleanText.length
  ) {
    return pickSearchAnchorSnippet(cleanText);
  }

  const literalIntervals: Array<[number, number]> = [];
  let litStart = -1;
  for (let i = 0; i < cleanText.length; i += 1) {
    if (!isLiteralChar[i]) {
      if (litStart >= 0) {
        literalIntervals.push([litStart, i]);
        litStart = -1;
      }
      continue;
    }
    if (litStart >= 0 && nfkcBreakBefore[i]) {
      literalIntervals.push([litStart, i]);
      litStart = i;
    } else if (litStart < 0) {
      litStart = i;
    }
  }
  if (litStart >= 0) {
    literalIntervals.push([litStart, cleanText.length]);
  }

  const nfkcIntervals: Array<[number, number]> = [];
  let nfkcStart = 0;
  for (let i = 1; i < cleanText.length; i += 1) {
    if (nfkcBreakBefore[i]) {
      nfkcIntervals.push([nfkcStart, i]);
      nfkcStart = i;
    }
  }
  if (cleanText.length > 0) {
    nfkcIntervals.push([nfkcStart, cleanText.length]);
  }

  const refineIntervalToWholeWords = (s: number, e: number): string => {
    let ws = s;
    let we = e;
    if (
      ws > 0 &&
      (/[A-Za-z0-9]/u.test(cleanText[ws - 1]) || cleanText[ws - 1] === "-") &&
      /[A-Za-z0-9]/u.test(cleanText[ws])
    ) {
      while (ws < we && !/\s/u.test(cleanText[ws])) {
        ws += 1;
      }
    }
    if (
      we < cleanText.length &&
      (/[A-Za-z0-9]/u.test(cleanText[we - 1]) || cleanText[we - 1] === "-") &&
      /[A-Za-z0-9]/u.test(cleanText[we])
    ) {
      while (we > ws && !/\s/u.test(cleanText[we - 1])) {
        we -= 1;
      }
    }
    while (ws < we && /\s/u.test(cleanText[ws])) {
      ws += 1;
    }
    while (we > ws && /\s/u.test(cleanText[we - 1])) {
      we -= 1;
    }
    return cleanText.slice(ws, we);
  };

  // Pass 1: Whole-word verbatim span >= MIN_SEARCH_ANCHOR_CHARS (matches both raw text & PdfReader)
  for (const [s, e] of literalIntervals) {
    if (e - s < MIN_SEARCH_ANCHOR_CHARS) continue;
    const whole = refineIntervalToWholeWords(s, e);
    if (whole.length >= MIN_SEARCH_ANCHOR_CHARS) {
      return pickSearchAnchorSnippet(whole);
    }
  }

  // Pass 2: Whole-word NFKC-compatible span >= MIN_SEARCH_ANCHOR_CHARS (matches PdfReader text layer)
  for (const [s, e] of nfkcIntervals) {
    if (e - s < MIN_SEARCH_ANCHOR_CHARS) continue;
    const whole = refineIntervalToWholeWords(s, e);
    if (whole.length >= MIN_SEARCH_ANCHOR_CHARS) {
      return pickSearchAnchorSnippet(whole);
    }
  }

  // Pass 3: Untrimmed NFKC-compatible span >= MIN_SEARCH_ANCHOR_CHARS
  for (const [s, e] of nfkcIntervals) {
    const span = cleanText.slice(s, e).trim();
    if (span.length >= MIN_SEARCH_ANCHOR_CHARS) {
      return pickSearchAnchorSnippet(span);
    }
  }

  // Pass 4: Short paragraph fallback — pick the longest unbroken span so PdfReader highlight still hits
  let bestWhole = "";
  let bestRaw = "";
  for (const [s, e] of nfkcIntervals) {
    const whole = refineIntervalToWholeWords(s, e);
    if (whole.length > bestWhole.length) {
      bestWhole = whole;
    }
    const raw = cleanText.slice(s, e).trim();
    if (raw.length > bestRaw.length) {
      bestRaw = raw;
    }
  }
  if (bestWhole.length >= 12) {
    return pickSearchAnchorSnippet(bestWhole);
  }
  if (bestRaw.length > 0) {
    return pickSearchAnchorSnippet(bestRaw);
  }
  return pickSearchAnchorSnippet(cleanText);
}

/**
 * Extracts deduplicated scientific terminology pills from a paragraph,
 * scanning longest terms first so compound formulas/phrases (e.g. `Au-Pd/TiO2`,
 * `isolated yield`) take precedence over shorter sub-tokens on the same span.
 */
export function extractAnchoredScientificTerms(
  text: string,
): AnchoredScientificTerm[] {
  if (!text || !text.trim()) {
    return [];
  }
  const normalizedText = normalizePdfLigaturesAndMarkup(text);
  if (!normalizedText) {
    return [];
  }

  const occupiedSpans: Array<[number, number]> = [];
  const matchesWithOrder: Array<{
    readonly firstIndex: number;
    readonly term: AnchoredScientificTerm;
  }> = [];
  const seenTerms = new Set<string>();

  const overlapsOccupied = (start: number, end: number): boolean =>
    occupiedSpans.some(([s, e]) => start < e && end > s);

  for (const { entry, regex } of COMPILED_GLOSSARY_RULES) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(normalizedText)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (overlapsOccupied(start, end)) {
        continue;
      }
      occupiedSpans.push([start, end]);
      const dedupKey = `${entry.category}::${entry.termEn.toLowerCase()}`;
      if (!seenTerms.has(dedupKey)) {
        seenTerms.add(dedupKey);
        matchesWithOrder.push({
          firstIndex: start,
          term: {
            termEn: entry.termEn,
            termZh: entry.termZh,
            category: entry.category,
          },
        });
      }
    }
  }

  matchesWithOrder.sort((a, b) => a.firstIndex - b.firstIndex);
  return matchesWithOrder.map((item) => item.term);
}

/**
 * Picks a clean 28-65 character verbatim substring from `sourceText` so clicking
 * the aligned bilingual card highlights the exact English sentence in `PdfReader`.
 */
export function pickSearchAnchorSnippet(sourceText: string): string {
  if (!sourceText) {
    return "";
  }
  const trimmed = sourceText.trim();
  if (!trimmed) {
    return "";
  }
  if (trimmed.length <= MAX_SEARCH_ANCHOR_CHARS) {
    return trimmed;
  }

  // Prefer starting after a leading short label such as "Abstract: " if the rest is long enough.
  let baseStart = sourceText.indexOf(trimmed);
  if (baseStart < 0) {
    baseStart = 0;
  }

  const inlinePrefixMatch = /^(?:Abstract|ABSTRACT|Summary)\s*[:.—\-–]\s+/u.exec(
    sourceText.slice(baseStart),
  );
  if (
    inlinePrefixMatch &&
    sourceText.length - (baseStart + inlinePrefixMatch[0].length) >=
      MIN_SEARCH_ANCHOR_CHARS
  ) {
    baseStart += inlinePrefixMatch[0].length;
  }

  const remainder = sourceText.slice(baseStart);

  // Check if there is a clean sentence ending within [28..65] characters.
  const sentenceEndRegex = /[.?!;](?=\s|$)/g;
  let sentenceMatch: RegExpExecArray | null;
  while ((sentenceMatch = sentenceEndRegex.exec(remainder)) !== null) {
    const endIdx = sentenceMatch.index + 1;
    if (
      endIdx >= MIN_SEARCH_ANCHOR_CHARS &&
      endIdx <= MAX_SEARCH_ANCHOR_CHARS
    ) {
      return remainder.slice(0, endIdx);
    }
    if (endIdx > MAX_SEARCH_ANCHOR_CHARS) {
      break;
    }
  }

  // Otherwise slice at the cleanest word boundary in [MIN_SEARCH_ANCHOR_CHARS..MAX_SEARCH_ANCHOR_CHARS].
  const windowSlice = remainder.slice(0, MAX_SEARCH_ANCHOR_CHARS + 1);
  if (windowSlice.length <= MAX_SEARCH_ANCHOR_CHARS) {
    return windowSlice.trimEnd();
  }

  let cutAt = -1;
  for (let idx = MAX_SEARCH_ANCHOR_CHARS; idx >= MIN_SEARCH_ANCHOR_CHARS; idx -= 1) {
    if (/\s/u.test(windowSlice[idx])) {
      cutAt = idx;
      break;
    }
  }

  if (cutAt >= MIN_SEARCH_ANCHOR_CHARS) {
    const candidate = windowSlice.slice(0, cutAt).trimEnd();
    if (candidate.length >= MIN_SEARCH_ANCHOR_CHARS) {
      return candidate;
    }
  }

  return remainder.slice(0, MAX_SEARCH_ANCHOR_CHARS).trimEnd();
}

// ============================================================================
// Role Classification (Title, Abstract, Heading, Experimental, Results, Caption, Body)
// ============================================================================

type ActiveSectionContext = "none" | "abstract" | "experimental" | "results" | "body";

const LEADING_HEADING_NUM_REGEX =
  /^(?:Section\s+\d+(?:\.\d+)*[:.\s]+|(?:[IVX]{1,5}\.|[IVX]{1,5})\s+|\d+(?:\.\d+){0,3}\.?\s+|[一二三四五六七八九十]+[、.．\s]\s*|[（(][一二三四五六七八九十\d]+[)）]\s*)/iu;

const CAPTION_VERB_EXCLUSION_REGEX =
  /^(?:Fig(?:ure)?s?\.?|Tables?|Schemes?|Charts?)\s*(?:S?\d+[A-Za-z]?|[IVX]+)\s+(?:shows?|summarizes?|lists?|compares?|illustrates?|presents?|depicts?|demonstrates?|indicates?|reveals?|confirms?|displays?|gives?|provides?|is|are|was|were)\b/i;

const CAPTION_START_REGEX =
  /^(?:(?:Fig(?:ure)?s?\.?|Tables?|Schemes?|Charts?)\s*(?:S?\d+[A-Za-z]?|[IVX]+)\s*(?:[:.|—\-–(]|\s+[A-Z0-9])|(?:图|表|方案)\s*S?\d+\s*(?:[:：.、—\-–]|\s+\S))/u;

const INLINE_ABSTRACT_REGEX =
  /^(?:Abstract|ABSTRACT|Summary|【\s*摘\s*要\s*】|摘\s*要)\s*(?:[:：.—\-–]\s*|\s+)\S/u;

interface HeadingClassification {
  readonly isHeading: boolean;
  readonly nextContext: ActiveSectionContext;
  readonly zhHeading?: string;
}

const CANONICAL_HEADING_PATTERNS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly nextContext: ActiveSectionContext;
  readonly zhTitle: string;
}> = [
  { pattern: /^abstract$/i, nextContext: "abstract", zhTitle: "摘要" },
  { pattern: /^(?:摘要|内容提要)$/u, nextContext: "abstract", zhTitle: "摘要" },
  {
    pattern: /^introduction(?:\s+and\s+background)?$/i,
    nextContext: "body",
    zhTitle: "引言",
  },
  { pattern: /^(?:引言|前言|绪论)$/u, nextContext: "body", zhTitle: "引言" },
  {
    pattern: /^(?:background|theoretical\s+background|literature\s+review)$/i,
    nextContext: "body",
    zhTitle: "研究背景",
  },
  {
    pattern:
      /^(?:experimental(?:\s+(?:section|procedures?|details|methods?|setup))?|materials?\s+(?:and|&)\s+methods?|methods?|methodology|catalyst\s+(?:preparation|synthesis|characterization)|general\s+procedures?(?:\s+for\s+[\w\s-]+)?|synthesis\s+of\s+[\w\s,()-]+|characterization(?:\s+techniques|\s+methods)?|computational\s+(?:methods?|details))$/i,
    nextContext: "experimental",
    zhTitle: "实验与方法",
  },
  {
    pattern: /^(?:实验部分|实验方法|实验|材料[与和]方法|催化剂制备|表征方法|计算方法)$/u,
    nextContext: "experimental",
    zhTitle: "实验与方法",
  },
  {
    pattern:
      /^(?:results?\s+(?:and|&)\s+discussions?|results?|discussions?|catalytic\s+(?:performance|activity|evaluation|testing)|reaction\s+optimization|optimization\s+of\s+reaction\s+conditions|substrate\s+scope|mechanistic\s+(?:studies|investigation|insights?)|kinetic\s+(?:analysis|studies))$/i,
    nextContext: "results",
    zhTitle: "结果与讨论",
  },
  {
    pattern: /^(?:结果[与和]讨论|结果|实验结果|讨论|催化性能评价|机理研究)$/u,
    nextContext: "results",
    zhTitle: "结果与讨论",
  },
  {
    pattern: /^conclusions?(?:\s+(?:and|&)\s+(?:outlook|perspectives?))?$|^summary(?:\s+and\s+outlook)?$/i,
    nextContext: "body",
    zhTitle: "结论与展望",
  },
  { pattern: /^(?:结论|结论与展望|小结)$/u, nextContext: "body", zhTitle: "结论" },
  {
    pattern:
      /^(?:supporting\s+information|supplementary\s+(?:information|materials?|data)|associated\s+content)$/i,
    nextContext: "body",
    zhTitle: "支持信息",
  },
  { pattern: /^(?:支持信息|补充材料)$/u, nextContext: "body", zhTitle: "支持信息" },
  {
    pattern: /^acknowledg(?:e)?ments?$|^funding$|^conflicts?\s+of\s+interest$/i,
    nextContext: "body",
    zhTitle: "致谢与声明",
  },
  { pattern: /^致谢$/u, nextContext: "body", zhTitle: "致谢" },
  {
    pattern: /^(?:references?(?:\s+and\s+notes)?|bibliography|literature\s+cited)$/i,
    nextContext: "body",
    zhTitle: "参考文献",
  },
  { pattern: /^参考文献$/u, nextContext: "body", zhTitle: "参考文献" },
];

function classifyHeadingLine(rawText: string): HeadingClassification {
  const trimmed = normalizePdfLigaturesAndMarkup(rawText);
  if (!trimmed || trimmed.length > 92) {
    return { isHeading: false, nextContext: "none" };
  }
  if (INLINE_ABSTRACT_REGEX.test(trimmed) || isCaptionText(trimmed)) {
    return { isHeading: false, nextContext: "none" };
  }
  if (/[.?!;,。？！；，]$/u.test(trimmed)) {
    return { isHeading: false, nextContext: "none" };
  }

  const prefixMatch = LEADING_HEADING_NUM_REGEX.exec(trimmed);
  const numberPrefix = prefixMatch ? prefixMatch[0].trim() : "";
  const stripped = trimmed
    .replace(LEADING_HEADING_NUM_REGEX, "")
    .replace(/\s*[:：]\s*$/u, "")
    .replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, "$1")
    .trim();

  if (!stripped) {
    return { isHeading: false, nextContext: "none" };
  }

  for (const rule of CANONICAL_HEADING_PATTERNS) {
    if (rule.pattern.test(stripped)) {
      return {
        isHeading: true,
        nextContext: rule.nextContext,
        zhHeading: numberPrefix ? `${numberPrefix} ${rule.zhTitle}` : rule.zhTitle,
      };
    }
  }

  // Numbered subheadings such as "2.1. Aerobic Oxidation of HMF" or "3.2 Kinetic Isotope Studies"
  if (
    numberPrefix &&
    stripped.length >= 3 &&
    stripped.length <= 72 &&
    /^[A-Z\u4e00-\u9fff]/u.test(stripped) &&
    !/\b(?:was|were|is|are|have|has|had|showed|demonstrated|stirred|heated|afforded)\b/i.test(
      stripped,
    )
  ) {
    let inferredContext: ActiveSectionContext = "body";
    if (
      /\b(?:experimental|synthesis|preparation|procedure|characterization|material|method)\b|实验|制备|合成|表征/iu.test(
        stripped,
      )
    ) {
      inferredContext = "experimental";
    } else if (
      /\b(?:result|discussion|performance|optimization|mechanism|kinetic|scope|activity|stability)\b|结果|讨论|性能|优化|机理|动力学/iu.test(
        stripped,
      )
    ) {
      inferredContext = "results";
    }
    return {
      isHeading: true,
      nextContext: inferredContext,
    };
  }

  return { isHeading: false, nextContext: "none" };
}

function isCaptionText(text: string): boolean {
  const trimmed = normalizePdfLigaturesAndMarkup(text);
  if (!trimmed) return false;
  if (CAPTION_VERB_EXCLUSION_REGEX.test(trimmed)) {
    return false;
  }
  return CAPTION_START_REGEX.test(trimmed);
}

function countExperimentalCues(text: string): number {
  let score = 0;
  if (/\b\d+(?:\.\d+)?\s*(?:mmol|mg|g|mL|μL|uL|mol\s*%|wt\s*%|equiv\.?)\b/i.test(text)) {
    score += 2;
  }
  if (
    /\b(?:stirred|heated|refluxed|autoclave|Schlenk|flask|centrifuged|filtered|washed|dried|calcined|impregnation|purified|chromatography|evaporated|quenched|degassed|sonicated)\b/i.test(
      text,
    )
  ) {
    score += 2;
  }
  if (
    /\b(?:1H\s*NMR|13C\s*NMR|HRMS|CDCl3|DMSO-d6|calcd\s+for|general\s+procedure|typical\s+procedure|analytical\s+grade|purchased\s+from|used\s+without\s+further\s+purification)\b/i.test(
      text,
    )
  ) {
    score += 2;
  }
  if (/(?:实验步骤|置于|搅拌|高压釜|离心|洗涤|干燥|焙烧|柱层析|分析纯)/u.test(text)) {
    score += 2;
  }
  return score;
}

function countResultsCues(text: string): number {
  let score = 0;
  if (
    /\b\d+(?:\.\d+)?\s*%\s*(?:yield|isolated\s+yield|conversion|selectivity|ee|Faradaic\s+efficiency)\b|\b(?:yield|conversion|selectivity)\s+(?:of|reached|attained|exceeded|increased\s+to)\s+\d+(?:\.\d+)?\s*%/i.test(
      text,
    )
  ) {
    score += 2;
  }
  if (
    /\b(?:Table|Fig(?:ure)?\.?|Scheme)\s+S?\d+[A-Za-z]?\s+(?:summarizes?|shows?|lists?|compares?|illustrates?|depicts?|demonstrates?)\b|\bas\s+(?:shown|illustrated|depicted|summarized)\s+in\s+(?:Fig(?:ure)?\.?|Table|Scheme)\s+S?\d+/i.test(
      text,
    )
  ) {
    score += 2;
  }
  if (
    /\b(?:attributed\s+to|rate-determining\s+step|activation\s+energy|turnover\s+frequency|\bTOF\b|\bTON\b|synergistic\s+effect|reaction\s+mechanism|kinetic\s+analysis|control\s+experiments?\s+(?:showed|revealed|indicated|confirmed))\b/i.test(
      text,
    )
  ) {
    score += 1;
  }
  if (/(?:收率达到|转化率达|选择性达|表\s*\d+\s*总结|如图\s*\d+\s*所示|归因于)/u.test(text)) {
    score += 2;
  }
  return score;
}

function looksLikeDocumentTitle(options: {
  readonly text: string;
  readonly pageNumber: number;
  readonly blockIndex: number;
  readonly maxFontHeight?: number;
  readonly medianFontHeight?: number;
  readonly pdfYTopRatio: number;
}): boolean {
  const { text, pageNumber, blockIndex, maxFontHeight, medianFontHeight, pdfYTopRatio } =
    options;
  if (pageNumber !== 1 || blockIndex > 1 || pdfYTopRatio > 0.35) {
    return false;
  }
  const trimmed = normalizeInlineWhitespace(text);
  if (trimmed.length < 12 || trimmed.length > 240) {
    return false;
  }
  if (
    INLINE_ABSTRACT_REGEX.test(trimmed) ||
    isCaptionText(trimmed) ||
    classifyHeadingLine(trimmed).isHeading
  ) {
    return false;
  }
  if (
    /^(?:doi\s*:|https?:\/\/|received\s+\d|accepted\s+\d|published\s+|cite\s+this|copyright\s+|©)/i.test(
      trimmed,
    )
  ) {
    return false;
  }

  // Prominent font height on page 1 top region strongly indicates the manuscript title.
  if (
    typeof maxFontHeight === "number" &&
    typeof medianFontHeight === "number" &&
    medianFontHeight > 0 &&
    maxFontHeight >= medianFontHeight * 1.18
  ) {
    return true;
  }

  // Fallback for plain text or uniform-font mocks on page 1 block 0:
  // A single title line/phrase without prose sentence periods.
  if (
    blockIndex === 0 &&
    !/[.?!。？！]$/u.test(trimmed) &&
    !/\.\s+[A-Z]/u.test(trimmed) &&
    trimmed.length <= 185
  ) {
    return true;
  }

  return false;
}

function classifyParagraphRole(options: {
  readonly text: string;
  readonly pageNumber: number;
  readonly blockIndex: number;
  readonly activeContext: ActiveSectionContext;
  readonly abstractParagraphsSeen: number;
  readonly titleAlreadyAssigned: boolean;
  readonly maxFontHeight?: number;
  readonly medianFontHeight?: number;
  readonly pdfYTopRatio: number;
}): {
  readonly role: PdfParagraphRole;
  readonly nextContext: ActiveSectionContext;
  readonly nextAbstractCount: number;
  readonly zhHeadingOverride?: string;
} {
  const {
    text,
    pageNumber,
    blockIndex,
    activeContext,
    abstractParagraphsSeen,
    titleAlreadyAssigned,
    maxFontHeight,
    medianFontHeight,
    pdfYTopRatio,
  } = options;
  const trimmed = normalizeInlineWhitespace(text);

  if (isCaptionText(trimmed)) {
    return {
      role: "caption",
      nextContext: activeContext,
      nextAbstractCount: abstractParagraphsSeen,
    };
  }

  const headingInfo = classifyHeadingLine(trimmed);
  if (headingInfo.isHeading) {
    return {
      role: "heading",
      nextContext:
        headingInfo.nextContext !== "none" ? headingInfo.nextContext : activeContext,
      nextAbstractCount:
        headingInfo.nextContext === "abstract" ? 0 : abstractParagraphsSeen,
      zhHeadingOverride: headingInfo.zhHeading,
    };
  }

  if (INLINE_ABSTRACT_REGEX.test(trimmed)) {
    return {
      role: "abstract",
      nextContext: "body",
      nextAbstractCount: abstractParagraphsSeen + 1,
    };
  }

  if (
    !titleAlreadyAssigned &&
    looksLikeDocumentTitle({
      text: trimmed,
      pageNumber,
      blockIndex,
      maxFontHeight,
      medianFontHeight,
      pdfYTopRatio,
    })
  ) {
    return {
      role: "title",
      nextContext: activeContext,
      nextAbstractCount: abstractParagraphsSeen,
    };
  }

  if (activeContext === "abstract" && abstractParagraphsSeen < 2) {
    return {
      role: "abstract",
      nextContext: "abstract",
      nextAbstractCount: abstractParagraphsSeen + 1,
    };
  }

  const expScore = countExperimentalCues(trimmed);
  const resScore = countResultsCues(trimmed);

  if (activeContext === "experimental") {
    if (resScore >= 4 && expScore === 0) {
      return {
        role: "results",
        nextContext: activeContext,
        nextAbstractCount: abstractParagraphsSeen,
      };
    }
    return {
      role: "experimental",
      nextContext: activeContext,
      nextAbstractCount: abstractParagraphsSeen,
    };
  }

  if (activeContext === "results") {
    if (expScore >= 4 && resScore === 0) {
      return {
        role: "experimental",
        nextContext: activeContext,
        nextAbstractCount: abstractParagraphsSeen,
      };
    }
    return {
      role: "results",
      nextContext: activeContext,
      nextAbstractCount: abstractParagraphsSeen,
    };
  }

  if (expScore >= 3 && expScore >= resScore) {
    return {
      role: "experimental",
      nextContext: activeContext,
      nextAbstractCount: abstractParagraphsSeen,
    };
  }

  if (resScore >= 2) {
    return {
      role: "results",
      nextContext: activeContext,
      nextAbstractCount: abstractParagraphsSeen,
    };
  }

  return {
    role: "body",
    nextContext: activeContext,
    nextAbstractCount: abstractParagraphsSeen,
  };
}

// ============================================================================
// Deterministic Offline Glossary-Assisted Academic Chinese Translation
// ============================================================================

const PHRASE_TRANSLATION_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:Abstract|ABSTRACT)\s*[:.—\-–]\s*/u, "【摘要】"],
  [/^Summary\s*[:.—\-–]\s*/iu, "【摘要】"],
  [/^(?:Fig(?:ure)?\.?)\s*(S?\d+[A-Za-z]?)\s*[:.|—\-–]?\s*/iu, "图 $1："],
  [/^Table\s*(S?\d+[A-Za-z]?)\s*[:.|—\-–]\s*/iu, "表 $1："],
  [/^Scheme\s*(S?\d+[A-Za-z]?)\s*[:.|—\-–]?\s*/iu, "反应方案 $1："],
  [/\bHerein,\s*we\s+(?:report|present|demonstrate|develop|describe)\b/gi, "本文中，我们报道了"],
  [/\bIn\s+this\s+(?:work|study|paper),\s*we\s+(?:report|present|investigate|demonstrate|develop)\b/gi, "本研究中，我们探究并报道了"],
  [/\bIn\s+this\s+(?:work|study|paper),\s*/gi, "本研究中，"],
  [/\bIn\s+(?:summary|conclusion),\s*/gi, "综上所述，"],
  [/\bOn\s+the\s+other\s+hand,\s*/gi, "另一方面，"],
  [/\bIn\s+contrast,\s*/gi, "相比之下，"],
  [/\bFurthermore,\s*/gi, "此外，"],
  [/\bMoreover,\s*/gi, "进一步地，"],
  [/\bHowever,\s*/gi, "然而，"],
  [/\bTherefore,\s*/gi, "因此，"],
  [/\bConsequently,\s*/gi, "因此，"],
  [/\bSpecifically,\s*/gi, "具体而言，"],
  [/\bNotably,\s*/gi, "值得注意的是，"],
  [/\bMeanwhile,\s*/gi, "与此同时，"],
  [/\bAs\s+(?:shown|illustrated|depicted)\s+in\s+(?:Fig(?:ure)?\.?)\s*(S?\d+[A-Za-z]?)/gi, "如图 $1 所示"],
  [/\bAs\s+(?:summarized|listed|shown)\s+in\s+Table\s*(S?\d+[A-Za-z]?)/gi, "如表 $1 所总结"],
  [/\bTable\s*(S?\d+[A-Za-z]?)\s+summarizes\b/gi, "表 $1 总结了"],
  [/\bTable\s*(S?\d+[A-Za-z]?)\s+(?:shows|lists|presents|compares)\b/gi, "表 $1 列出了"],
  [/\b(?:Fig(?:ure)?\.?)\s*(S?\d+[A-Za-z]?)\s+(?:shows|illustrates|depicts|presents|displays)\b/gi, "图 $1 展示了"],
  [/\bGeneral\s+procedure\s+for\b/gi, "通用实验步骤："],
  [/\bTypical\s+procedure\s+for\b/gi, "典型实验步骤："],
  [/\bwere\s+used\s+without\s+further\s+purification\b/gi, "未经进一步纯化直接使用"],
  [/\ball\s+reagents\s+were\s+of\s+analytical\s+grade\b/gi, "所有试剂均为分析纯"],
  [/\b(?:was|were)\s+synthesized\s+(?:via|by|through)\b/gi, "通过以下方法合成："],
  [/\b(?:was|were)\s+prepared\s+(?:via|by|through)\b/gi, "采用以下方法制备："],
  [/\b(?:was|were)\s+investigated\s+in\s+detail\b/gi, "进行了系统深入的探究"],
  [/\b(?:was|were)\s+investigated\b/gi, "进行了研究"],
  [/\b(?:was|were)\s+evaluated\b/gi, "进行了性能评价"],
  [/\b(?:was|were)\s+characterized\s+by\b/gi, "采用以下手段进行了表征："],
  [/\b(?:was|were)\s+stirred\s+in\b/gi, "在以下溶剂中搅拌反应："],
  [/\b(?:was|were)\s+stirred\s+at\b/gi, "在以下温度搅拌反应："],
  [/\b(?:was|were)\s+heated\s+at\b/gi, "在以下温度加热反应："],
  [/\b(?:was|were)\s+dissolved\s+in\b/gi, "溶解于"],
  [/\b(?:was|were)\s+purified\s+by\b/gi, "经以下方法纯化："],
  [/\bto\s+afford\s+([A-Za-z0-9,-]+)\s+in\s+(\d+(?:\.\d+)?\s*%)\s+(?:isolated\s+)?yield\b/gi, "以 $2 的收率制得 $1"],
  [/\baffording\s+([A-Za-z0-9,-]+)\s+in\s+(\d+(?:\.\d+)?\s*%)\s+(?:isolated\s+)?yield\b/gi, "以 $2 的收率得到 $1"],
  [/\bin\s+(\d+(?:\.\d+)?\s*%)\s+isolated\s+yield\b/gi, "分离收率达 $1"],
  [/\bin\s+(\d+(?:\.\d+)?\s*%)\s+yield\b/gi, "收率达 $1"],
  [/\bwith\s+a\s+selectivity\s+of\s+(\d+(?:\.\d+)?\s*%)/gi, "选择性达 $1"],
  [/\bwith\s+(\d+(?:\.\d+)?\s*%)\s+selectivity\b/gi, "选择性达 $1"],
  [/\bwith\s+a\s+conversion\s+of\s+(\d+(?:\.\d+)?\s*%)/gi, "转化率达 $1"],
  [/\bwith\s+(\d+(?:\.\d+)?\s*%)\s+conversion\b/gi, "转化率达 $1"],
  [/\bconversion\s+reached\s+(\d+(?:\.\d+)?\s*%)/gi, "转化率达到 $1"],
  [/\byield\s+reached\s+(\d+(?:\.\d+)?\s*%)/gi, "收率达到 $1"],
  [/\bselectivity\s+reached\s+(\d+(?:\.\d+)?\s*%)/gi, "选择性达到 $1"],
  [/\btoward\s+([A-Z0-9-]{2,12})\b/g, "针对目标产物 $1"],
  [/\bunder\s+mild\s+(?:reaction\s+)?conditions\b/gi, "在温和反应条件下"],
  [/\bunder\s+optimal\s+(?:reaction\s+)?conditions\b/gi, "在最优反应条件下"],
  [/\bunder\s+ambient\s+conditions\b/gi, "在常温常压条件下"],
  [/\bat\s+room\s+temperature\b/gi, "在室温下"],
  [/\bfor\s+(\d+(?:\.\d+)?\s*(?:h|hr|hrs|hours|min|mins|minutes|d|days))\b/gi, "持续反应 $1"],
  [/\bat\s+(-?\d+(?:\.\d+)?\s*(?:°\s*C|℃|K))\b/gi, "于 $1 温度下"],
  [/\bunder\s+(\d+(?:\.\d+)?\s*(?:atm|bar|MPa)\s+[A-Za-z0-9]+)\b/gi, "在 $1 气氛下"],
  [/\b(?:is|are|was|were)\s+attributed\s+to\b/gi, "归因于"],
  [/\bcan\s+be\s+attributed\s+to\b/gi, "可归因于"],
  [/\bplays?\s+a\s+(?:crucial|critical|key|vital|important)\s+role\s+in\b/gi, "在以下过程中起关键作用："],
  [/\b(?:is|are)\s+critical\s+for\b/gi, "对于以下过程至关重要："],
  [/\bcatalytic\s+performance\b/gi, "催化性能"],
  [/\bcatalytic\s+activity\b/gi, "催化活性"],
  [/\bcatalytic\s+stability\b/gi, "催化稳定性"],
  [/\bcatalytic\s+mechanism\b/gi, "催化机理"],
  [/\bcatalytic\s+cycle\b/gi, "催化循环"],
  [/\breaction\s+conditions\b/gi, "反应条件"],
  [/\breaction\s+mechanism\b/gi, "反应机理"],
  [/\breaction\s+pathway\b/gi, "反应路径"],
  [/\breaction\s+time\b/gi, "反应时间"],
  [/\breaction\s+temperature\b/gi, "反应温度"],
  [/\bsolvent\s+effect\b/gi, "溶剂效应"],
  [/\bsynergistic\s+effect\b/gi, "协同效应"],
  [/\belectronic\s+structure\b/gi, "电子结构"],
  [/\bsurface\s+morphology\b/gi, "表面形貌"],
  [/\bsubstrate\s+scope\b/gi, "底物适用范围"],
  [/\bexperimental\s+results\s+(?:show|indicate|demonstrate|reveal|confirm)\s+that\b/gi, "实验结果表明"],
  [/\bresults\s+(?:show|indicate|demonstrate|reveal|confirm)\s+that\b/gi, "结果表明"],
  [/\bthese\s+findings\s+(?:demonstrate|indicate|suggest|reveal)\s+that\b/gi, "上述研究结果表明"],
  [/\bwithout\s+significant\s+loss\s+of\s+activity\b/gi, "且催化活性无明显衰减"],
];

const WORD_CONNECTOR_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bselective\b/gi, "选择性"],
  [/\bcatalytic\b/gi, "催化"],
  [/\boxidation\s+of\b/gi, "氧化"],
  [/\bhydrogenation\s+of\b/gi, "加氢"],
  [/\bconversion\s+of\b/gi, "转化"],
  [/\bsynthesis\s+of\b/gi, "合成"],
  [/\bpreparation\s+of\b/gi, "制备"],
  [/\boptimization\s+of\b/gi, "优化"],
  [/\bcharacterization\s+of\b/gi, "表征"],
  [/\baqueous\s+solution\b/gi, "水溶液"],
  [/\baqueous\b/gi, "水相"],
  [/\bsolvent-free\b/gi, "无溶剂"],
  [/\bhigh-yield\b/gi, "高收率"],
  [/\bhigh\s+efficiency\b/gi, "高效率"],
  [/\bhigh\b/gi, "高"],
  [/\befficient\b/gi, "高效"],
  [/\busing\b/gi, "采用"],
  [/\bvia\b/gi, "通过"],
  [/\bover\b(?=\s+[A-Z0-9])/g, "在"],
  [/\band\b/gi, "与"],
  [/\bwith\b/gi, "配合"],
  [/\binto\b/gi, "转化为"],
  [/\bfrom\b/gi, "由"],
  [/\bunder\b/gi, "在"],
];

const SHORT_FORMULA_TERMS_KEEP_EN = new Set([
  "HMF",
  "FDCA",
  "DFF",
  "HMFCA",
  "FFCA",
  "MeCN",
  "THF",
  "DMSO",
  "DMF",
  "DCM",
  "EtOAc",
  "MeOH",
  "EtOH",
  "iPrOH",
  "H2O",
  "H2O2",
  "TBHP",
  "K2CO3",
  "Cs2CO3",
  "NaBH4",
  "Et3N",
  "NaOH",
  "NaHCO3",
  "KHCO3",
  "KOH",
  "HClO4",
  "H2SO4",
  "CO2",
  "TEOA",
  "Nafion",
  "CDCl3",
  "DMSO-d6",
  "Au-Pd/TiO2",
  "Au/TiO2",
  "Au/CeO2",
  "Pd/C",
  "Pt/C",
  "Ru/C",
  "Pd(OAc)2",
  "Pd(PPh3)4",
  "PdCl2(dppf)",
  "Pd2(dba)3",
  "CuBr2",
  "CuCl2",
  "CuI",
  "Cu2O",
  "NiCl2",
  "FeCl3",
  "RuCl3",
  "TEMPO",
  "Fe-N-C",
  "Ni-N-C",
  "Co-N-C",
  "NiFe-LDH",
  "TiO2",
  "CeO2",
  "ZrO2",
  "Al2O3",
  "BiVO4",
  "CdS",
  "ZnO",
  "WO3",
  "MXene",
  "g-C3N4",
  "SAC",
  "MOF",
  "COF",
  "TOF",
  "TON",
  "AQY",
  "RDS",
  "KIE",
  "ECSA",
  "RSD",
  "LOD",
  "RMSE",
  "MAE",
  "HER",
  "OER",
  "ORR",
  "CO2RR",
  "NRR",
  "RHE",
  "HPLC",
  "GC-MS",
  "1H NMR",
  "13C NMR",
  "NMR",
  "HRMS",
  "DRIFTS",
  "FT-IR",
  "XPS",
  "XRD",
  "HAADF-STEM",
  "TEM",
  "SEM",
  "EXAFS",
  "XANES",
  "XAFS",
  "EPR",
  "DEMS",
  "TGA",
  "TPD",
  "ICP-OES",
  "ICP-MS",
  "Mott-Schottky",
  "DFT",
  "DoE",
  "EIS",
  "LSV",
]);

const ROLE_OFFLINE_PREFIX: Readonly<Record<PdfParagraphRole, string>> = {
  title: "【题名对译】",
  abstract: "【摘要精读】",
  heading: "",
  experimental: "【实验步骤】",
  results: "【结果要点】",
  caption: "",
  body: "",
};

function containsSubstantialHan(text: string): boolean {
  const hanMatches = text.match(/\p{Script=Han}/gu);
  const hanCount = hanMatches ? hanMatches.length : 0;
  return hanCount >= Math.max(4, Math.floor(text.length * 0.18));
}

/**
 * Deterministically builds an offline glossary-anchored Chinese structural
 * translation while keeping numbers, units, chemical formulas, DOIs, and
 * bracketed `[Ref]` citations verbatim.
 */
export function buildOfflineGlossaryTranslation(options: {
  readonly sourceText: string;
  readonly role: PdfParagraphRole;
  readonly anchoredTerms: readonly AnchoredScientificTerm[];
  readonly zhHeadingOverride?: string;
}): string {
  const { sourceText, role, anchoredTerms, zhHeadingOverride } = options;
  const cleaned = normalizePdfLigaturesAndMarkup(sourceText);
  if (!cleaned) {
    return "";
  }

  if (role === "heading" && zhHeadingOverride) {
    return zhHeadingOverride;
  }

  // Already predominantly Chinese text (e.g. Chinese journal PDF)
  const existingHan = cleaned.match(/\p{Script=Han}/gu)?.length ?? 0;
  if (existingHan >= Math.max(6, cleaned.length * 0.35)) {
    return cleaned;
  }

  // Protect DOIs, bracketed citations ([1], [12-15], [Ref], [p.4]), and already-translated
  // glossary spans via Private-Use-Area sentinels so shorter sub-terms never double-replace.
  const protectedTokens: string[] = [];
  const stashToken = (raw: string): string => {
    const id = protectedTokens.length;
    protectedTokens.push(raw);
    return `\uE000${id}\uE001`;
  };
  const unstashAll = (input: string): string =>
    input.replace(/\uE000(\d+)\uE001/g, (_full, idxStr: string) => {
      const idx = Number.parseInt(idxStr, 10);
      return protectedTokens[idx] ?? _full;
    });

  let working = cleaned
    .replace(/\b10\.\d{4,9}\/[^\s,;)\]]+/g, stashToken)
    .replace(/\[(?:Ref|\d+(?:\s*[-–,]\s*\d+)*|pp?\.\s*\d+(?:\s*[-–]\s*\d+)?)\]/gi, stashToken);

  for (const [pattern, replacement] of PHRASE_TRANSLATION_RULES) {
    working = working.replace(pattern, replacement);
  }

  // Collapse "full name (ACRONYM)" pairs (e.g. "5-hydroxymethylfurfural (HMF)") cleanly first
  working = working.replace(
    /\b5-hydroxymethylfurfural\s*\(\s*HMF\s*\)/gi,
    () => stashToken("5-羟甲基糠醛 (HMF)"),
  );
  working = working.replace(
    /\b2,5-furandicarboxylic\s+acid\s*\(\s*FDCA\s*\)/gi,
    () => stashToken("2,5-呋喃二甲酸 (FDCA)"),
  );
  working = working.replace(
    /\b2,5-diformylfuran\s*\(\s*DFF\s*\)/gi,
    () => stashToken("2,5-二甲醛基呋喃 (DFF)"),
  );
  working = working.replace(
    /\bdensity\s+functional\s+theory\s*\(\s*DFT\s*\)/gi,
    () => stashToken("密度泛函理论 (DFT)"),
  );
  working = working.replace(
    /\bturnover\s+frequency\s*\(\s*TOF\s*\)/gi,
    () => stashToken("转换频率 (TOF)"),
  );
  working = working.replace(
    /\bturnover\s+number\s*\(\s*TON\s*\)/gi,
    () => stashToken("转换数 (TON)"),
  );
  working = working.replace(
    /\bapparent\s+quantum\s+yield\s*\(\s*AQY\s*\)/gi,
    () => stashToken("表观量子产率 (AQY)"),
  );
  working = working.replace(
    /\brate-determining\s+steps?\s*\(\s*RDS\s*\)/gi,
    () => stashToken("决速步 (RDS)"),
  );
  working = working.replace(
    /\bkinetic\s+isotope\s+effects?\s*\(\s*KIE\s*\)/gi,
    () => stashToken("动力学同位素效应 (KIE)"),
  );
  working = working.replace(
    /\belectron\s+paramagnetic\s+resonance\s*\(\s*EPR\s*\)/gi,
    () => stashToken("电子顺磁共振 (EPR)"),
  );
  working = working.replace(
    /\bX-ray\s+photoelectron\s+spectroscopy\s*\(\s*XPS\s*\)/gi,
    () => stashToken("X射线光电子能谱 (XPS)"),
  );
  working = working.replace(
    /\bsingle-atom\s+catalysts?\s*\(\s*SACs?\s*\)/gi,
    () => stashToken("单原子催化剂 (SAC)"),
  );
  working = working.replace(
    /\bFaradaic\s+efficiency\s*\(\s*FE\s*\)/gi,
    () => stashToken("法拉第效率 (FE)"),
  );
  working = working.replace(
    /\bBayesian\s+optimization\s*\(\s*BO\s*\)/gi,
    () => stashToken("贝叶斯优化 (BO)"),
  );
  working = working.replace(
    /\bGaussian\s+process(?:es)?\s*\(\s*GPs?\s*\)/gi,
    () => stashToken("高斯过程 (GP)"),
  );
  working = working.replace(
    /\bLatin\s+hypercube\s+sampling\s*\(\s*LHS\s*\)/gi,
    () => stashToken("拉丁超立方采样 (LHS)"),
  );
  working = working.replace(
    /\bhydrogen\s+evolution\s+reaction\s*\(\s*HER\s*\)/gi,
    () => stashToken("析氢反应 (HER)"),
  );
  working = working.replace(
    /\boxygen\s+evolution\s+reaction\s*\(\s*OER\s*\)/gi,
    () => stashToken("析氧反应 (OER)"),
  );
  working = working.replace(
    /\boxygen\s+reduction\s+reaction\s*\(\s*ORR\s*\)/gi,
    () => stashToken("氧还原反应 (ORR)"),
  );
  working = working.replace(
    /\bCO2\s+reduction\s+reaction\s*\(\s*CO2RR\s*\)/gi,
    () => stashToken("二氧化碳还原反应 (CO2RR)"),
  );
  working = working.replace(
    /\belectrochemically\s+active\s+surface\s+area\s*\(\s*ECSA\s*\)/gi,
    () => stashToken("电化学活性表面积 (ECSA)"),
  );
  working = working.replace(
    /\breversible\s+hydrogen\s+electrode\s*\(\s*RHE\s*\)/gi,
    () => stashToken("可逆氢电极 (RHE)"),
  );

  // Substitute glossary terms longest-first, stashing each replacement immediately
  for (const { entry, regex } of COMPILED_GLOSSARY_RULES) {
    regex.lastIndex = 0;
    if (!regex.test(working)) {
      continue;
    }
    regex.lastIndex = 0;
    working = working.replace(regex, (matched) => {
      if (SHORT_FORMULA_TERMS_KEEP_EN.has(entry.termEn)) {
        return stashToken(`${entry.termZh} (${matched})`);
      }
      return stashToken(entry.termZh);
    });
  }

  for (const [pattern, replacement] of WORD_CONNECTOR_RULES) {
    working = working.replace(pattern, replacement);
  }

  // Restore stashed glossary terms, DOIs, and [Ref] markers verbatim before final spacing polish
  working = unstashAll(working);

  // Clean up redundant articles around translated Chinese spans
  working = working
    .replace(/\b(?:the|a|an)\s+(?=[\u4e00-\u9fff])/gi, "")
    .replace(/([\u4e00-\u9fff])\s+\b(?:of|for)\b\s+(?=[\u4e00-\u9fff])/gi, "$1")
    .replace(/\s+([，。；：])/gu, "$1")
    .replace(/\.\s*$/u, "。")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (!containsSubstantialHan(working)) {
    const termSummary =
      anchoredTerms.length > 0
        ? `（核心术语：${anchoredTerms
            .slice(0, 4)
            .map((t) => `${t.termZh} ${t.termEn}`)
            .join("；")}）`
        : "";
    const prefix = ROLE_OFFLINE_PREFIX[role] || "【段落对译】";
    return `${prefix}${working}${termSummary}`;
  }

  const prefix =
    role === "abstract" && !working.startsWith("【摘要")
      ? ROLE_OFFLINE_PREFIX.abstract
      : role === "experimental" || role === "results" || role === "title"
        ? ROLE_OFFLINE_PREFIX[role]
        : "";

  return `${prefix}${working}`;
}

// ============================================================================
// PDF Positioned Text Atom Layout Analysis (1-Column & 2-Column Grouping)
// ============================================================================

interface SanitizedAtom {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly hasExplicitWidth: boolean;
  readonly height: number;
  readonly hasEOL: boolean;
}

interface LineFragment {
  readonly text: string;
  readonly left: number;
  right: number;
  readonly hasExplicitWidth: boolean;
  readonly y: number;
  readonly topY: number;
  readonly bottomY: number;
  readonly height: number;
  readonly hasEOL: boolean;
}

interface OrderedStreamLine extends LineFragment {
  readonly streamId: string;
}

function estimateTextWidthPt(text: string, fontHeight: number): number {
  let units = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    units += code > 0x024f ? 0.95 : 0.5;
  }
  return Math.max(fontHeight * 0.5, units * fontHeight);
}

function computeMedian(values: readonly number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

const CHEM_SUB_SUP_TOKEN_REGEX =
  /^(?:\d+(?:\.\d+)?(?:[+\-−•*]+)?|[+\-−•]+|\d*[+\-−]\d*|\d+[+-][xyδ]|(?:[δΔ][+\-−])|[•*][+\-−]?|\(\d+[+\-−]?\))$/u;
const CHEM_VAR_SUB_TOKEN_REGEX = /^[nxyδ]$/u;
const CAPTION_OR_SECTION_LABEL_END_REGEX =
  /\b(?:Table|Tables|Figure|Figures|Fig|Figs|Scheme|Schemes|Chart|Charts|Section|Entry|Run|Step|Page)$/iu;
const FORMULA_ELEMENT_CONTINUATION_REGEX =
  /^(?:[([/\-·•+−]|[A-Z][a-z]?(?=$|[^a-z]))/u;
const PROSE_SHORT_CAPITAL_WORD_WITH_SPACE_REGEX =
  /^(?:In|On|At|As|Of|Or|To|By|If|Is|It|We|He|An|No|Up|So|Do|Go|A|I)\s/u;

function isChemicalSubOrSupToken(raw: string, yOffsetPt: number): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 10) {
    return false;
  }
  if (CHEM_SUB_SUP_TOKEN_REGEX.test(trimmed)) {
    return true;
  }
  return yOffsetPt >= 1.2 && CHEM_VAR_SUB_TOKEN_REGEX.test(trimmed);
}

function shouldTightJoinFormulaAtoms(
  outSoFar: string,
  prev: SanitizedAtom,
  curr: SanitizedAtom,
  gap: number,
): boolean {
  if (gap < -2.5 || gap > 3.8) {
    return false;
  }
  const cleanOut = outSoFar.replace(/[\u200B-\u200D\uFEFF]/gu, "");
  const yDiff = Math.abs(curr.y - prev.y);

  // Case 1: curr is a chemical subscript/superscript immediately following a formula/element/paren atom
  const currLooksSubOrSup =
    isChemicalSubOrSupToken(curr.str, yDiff) &&
    (curr.height <= prev.height * 0.84 ||
      yDiff >= Math.max(1.2, Math.min(prev.height, curr.height) * 0.18));
  if (
    currLooksSubOrSup &&
    /[A-Za-z0-9)\]}]$/u.test(cleanOut) &&
    !(yDiff < 1.0 && CAPTION_OR_SECTION_LABEL_END_REGEX.test(cleanOut))
  ) {
    return true;
  }

  // Case 2: prev was a chemical subscript/superscript and curr continues the formula (e.g. "H" + "2" + "O" + "2", "Fe" + "3" + "O" + "4", "13" + "C NMR")
  const prevLooksSubOrSup =
    isChemicalSubOrSupToken(prev.str, yDiff) &&
    (prev.height <= curr.height * 0.84 ||
      yDiff >= Math.max(1.2, Math.min(prev.height, curr.height) * 0.18));
  if (
    prevLooksSubOrSup &&
    FORMULA_ELEMENT_CONTINUATION_REGEX.test(curr.str) &&
    !PROSE_SHORT_CAPITAL_WORD_WITH_SPACE_REGEX.test(curr.str)
  ) {
    return true;
  }

  return false;
}

function joinAtomsOnSingleLine(atoms: readonly SanitizedAtom[]): string {
  if (atoms.length === 0) return "";
  let out = atoms[0].str;

  for (let i = 1; i < atoms.length; i += 1) {
    const prev = atoms[i - 1];
    const curr = atoms[i];
    const prevEndsWithSpace = /\s$/u.test(out);
    const currStartsWithSpace = /^\s/u.test(curr.str);

    if (prevEndsWithSpace || currStartsWithSpace) {
      out = `${out.trimEnd()} ${curr.str.trimStart()}`;
      continue;
    }

    const gap = curr.x - (prev.x + prev.width);
    if (shouldTightJoinFormulaAtoms(out, prev, curr, gap)) {
      out += `\u200B${curr.str}`;
      continue;
    }

    if (prev.hasExplicitWidth) {
      const minSpaceGap = Math.max(1.2, Math.min(prev.height, curr.height) * 0.14);
      if (gap > minSpaceGap && !/^[,.;:!?)%\]]/u.test(curr.str)) {
        out += ` ${curr.str}`;
      } else {
        out += `\u200B${curr.str}`;
      }
    } else if (!/^[,.;:!?)%\]]/u.test(curr.str) && !/[-/([]$/u.test(out)) {
      out += ` ${curr.str}`;
    } else {
      out += `\u200B${curr.str}`;
    }
  }

  return normalizeInlineWhitespace(out);
}

function computeRowReferenceStats(row: readonly SanitizedAtom[]): {
  readonly refY: number;
  readonly refH: number;
} {
  const maxH = Math.max(...row.map((a) => a.height));
  const dominant = row.filter((a) => a.height >= maxH * 0.85);
  const basis = dominant.length > 0 ? dominant : row;
  return {
    refY: computeMedian(
      basis.map((a) => a.y),
      basis[0].y,
    ),
    refH: computeMedian(
      basis.map((a) => a.height),
      maxH,
    ),
  };
}

function absorbAdjacentChemicalSubSupRows(
  rawRows: SanitizedAtom[][],
): SanitizedAtom[][] {
  if (rawRows.length <= 1) {
    return rawRows;
  }

  const rowStats = rawRows.map((row) => computeRowReferenceStats(row));

  for (let rIdx = 0; rIdx < rawRows.length; rIdx += 1) {
    const candRow = rawRows[rIdx];
    if (candRow.length === 0) continue;

    // Sort left-to-right so chained sub/superscripts (e.g. "4" then "2-" in SO4^2-) absorb sequentially
    candRow.sort((a, b) => a.x - b.x);
    const remainingInCandRow: SanitizedAtom[] = [];

    for (const subAtom of candRow) {
      const subTrim = subAtom.str.trim();
      if (!subTrim || subTrim.length > 10) {
        remainingInCandRow.push(subAtom);
        continue;
      }

      let bestParentIdx = -1;
      let bestDy = Infinity;

      // If candRow itself already contains dominant full-height parent atoms within yTol,
      // do not let a more distant line steal an already-placed sub/superscript.
      const ownStats = rowStats[rIdx];
      if (subAtom.height <= ownStats.refH * 0.84) {
        bestDy = Math.abs(subAtom.y - ownStats.refY);
      }

      for (let pIdx = 0; pIdx < rawRows.length; pIdx += 1) {
        if (pIdx === rIdx || rawRows[pIdx].length === 0) continue;
        const pStats = rowStats[pIdx];
        if (subAtom.height > pStats.refH * 0.84) {
          continue;
        }
        const dy = Math.abs(subAtom.y - pStats.refY);
        if (dy > pStats.refH * 0.64) {
          continue;
        }
        if (!isChemicalSubOrSupToken(subTrim, dy)) {
          continue;
        }

        const parentRow = rawRows[pIdx];
        let hasAdjacentFormulaHost = false;

        for (const host of parentRow) {
          const hostTrimEnd = host.str.trimEnd();
          const gapAfterHost = subAtom.x - (host.x + host.width);
          if (gapAfterHost >= -2.5 && gapAfterHost <= 3.8) {
            const hostEndsFormulaChar =
              /[A-Za-z)\]}•]$/u.test(hostTrimEnd) &&
              !CAPTION_OR_SECTION_LABEL_END_REGEX.test(hostTrimEnd);
            const hostIsChainedSubDigit =
              /^\d+$/u.test(hostTrimEnd) &&
              /^(?:[+\-−•*]+|\d+[+\-−])$/u.test(subTrim);
            if (hostEndsFormulaChar || hostIsChainedSubDigit) {
              hasAdjacentFormulaHost = true;
              break;
            }
          }

          // Leading isotope superscripts (e.g. "13" + "C NMR", "1" + "H NMR")
          if (
            /^\d{1,3}$/u.test(subTrim) &&
            subAtom.y > pStats.refY + 1.0
          ) {
            const gapBeforeHost = host.x - (subAtom.x + subAtom.width);
            const hostTrimStart = host.str.trimStart();
            if (
              gapBeforeHost >= -2.0 &&
              gapBeforeHost <= 3.5 &&
              FORMULA_ELEMENT_CONTINUATION_REGEX.test(hostTrimStart) &&
              !PROSE_SHORT_CAPITAL_WORD_WITH_SPACE_REGEX.test(hostTrimStart)
            ) {
              hasAdjacentFormulaHost = true;
              break;
            }
          }
        }

        if (hasAdjacentFormulaHost && dy < bestDy) {
          bestDy = dy;
          bestParentIdx = pIdx;
        }
      }

      if (bestParentIdx >= 0) {
        rawRows[bestParentIdx].push(subAtom);
      } else {
        remainingInCandRow.push(subAtom);
      }
    }

    rawRows[rIdx] = remainingInCandRow;
  }

  return rawRows.filter((row) => row.length > 0);
}

function buildBaselineFragments(atoms: readonly SanitizedAtom[]): LineFragment[] {
  if (atoms.length === 0) return [];

  // Sort top-to-bottom in PDF coordinates (descending Y), then left-to-right (ascending X)
  const sorted = [...atoms].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 1.5) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  // Pass 1: Group into primary horizontal baseline clusters
  const primaryRows: SanitizedAtom[][] = [];
  for (const atom of sorted) {
    let placed = false;
    for (let idx = primaryRows.length - 1; idx >= Math.max(0, primaryRows.length - 4); idx -= 1) {
      const row = primaryRows[idx];
      const rowMeanY = row.reduce((s, a) => s + a.y, 0) / row.length;
      const rowMeanH = row.reduce((s, a) => s + a.height, 0) / row.length;
      const yTol = Math.max(3.5, Math.min(atom.height, rowMeanH) * 0.48);
      if (Math.abs(atom.y - rowMeanY) <= yTol) {
        row.push(atom);
        placed = true;
        break;
      }
    }
    if (!placed) {
      primaryRows.push([atom]);
    }
  }

  // Pass 2: Absorb adjacent chemical subscript/superscript atoms (e.g. "2" in TiO2, H2O2, "3"/"4" in Fe3O4, "3" in sp3, "2+"/"3+")
  // onto their parent baseline row instead of stranding them on separate noise lines.
  const baselineRows = absorbAdjacentChemicalSubSupRows(primaryRows);

  const fragments: LineFragment[] = [];

  for (const row of baselineRows) {
    row.sort((a, b) => a.x - b.x);
    const rowHeight = computeMedian(
      row.map((a) => a.height),
      11,
    );

    // Detect if this baseline is a dense multi-cell data table row (>= 4 separated short cells)
    let largeGapCount = 0;
    for (let i = 1; i < row.length; i += 1) {
      const prev = row[i - 1];
      const curr = row[i];
      const gap = curr.x - (prev.x + prev.width);
      if (gap >= Math.max(16, rowHeight * 1.5)) {
        largeGapCount += 1;
      }
    }
    const avgAtomChars =
      row.reduce((sum, a) => sum + a.str.trim().length, 0) / row.length;
    const isMultiColumnTableRow = largeGapCount >= 3 && avgAtomChars <= 16;

    const groups: SanitizedAtom[][] = [[row[0]]];
    const maxRightOverrides = new Map<number, number>();

    if (!isMultiColumnTableRow) {
      for (let i = 1; i < row.length; i += 1) {
        const prev = row[i - 1];
        const curr = row[i];
        const colSplitThreshold = Math.max(18, rowHeight * 1.85);
        let isColSplit = false;

        if (prev.hasExplicitWidth) {
          const gap = curr.x - (prev.x + prev.width);
          if (gap >= colSplitThreshold) {
            isColSplit = true;
          }
        } else {
          const estGap = curr.x - (prev.x + prev.width);
          if (estGap >= colSplitThreshold) {
            isColSplit = true;
          } else if (
            curr.x - prev.x >= 160 &&
            prev.str.trim().length >= 10 &&
            curr.str.trim().length >= 4
          ) {
            isColSplit = true;
            maxRightOverrides.set(groups.length - 1, curr.x - 18);
          }
        }

        if (isColSplit) {
          groups.push([curr]);
        } else {
          groups[groups.length - 1].push(curr);
        }
      }
    } else {
      groups[0] = row;
    }

    groups.forEach((group, groupIdx) => {
      const text = joinAtomsOnSingleLine(group);
      if (!text) return;
      const left = Math.min(...group.map((a) => a.x));
      let right = Math.max(...group.map((a) => a.x + a.width));
      const overrideRight = maxRightOverrides.get(groupIdx);
      if (typeof overrideRight === "number") {
        right = Math.min(right, Math.max(left + 20, overrideRight));
      }
      const maxH = Math.max(...group.map((a) => a.height));
      const dominantAtoms = group.filter((a) => a.height >= maxH * 0.85);
      const yBasis = dominantAtoms.length > 0 ? dominantAtoms : group;
      const meanY = yBasis.reduce((s, a) => s + a.y, 0) / yBasis.length;
      const topY = Math.max(...group.map((a) => a.y + a.height));
      const bottomY = Math.min(...group.map((a) => a.y));
      const allExplicit = group.every((a) => a.hasExplicitWidth);
      const hasEOL = group.some((a) => a.hasEOL);

      fragments.push({
        text,
        left,
        right,
        hasExplicitWidth: allExplicit,
        y: meanY,
        topY,
        bottomY,
        height: maxH,
        hasEOL,
      });
    });
  }

  return fragments;
}

function detectTwoColumnSplitX(fragments: LineFragment[]): number | null {
  if (fragments.length < 4) {
    return null;
  }

  const minLeft = Math.min(...fragments.map((f) => f.left));

  // If atoms omitted explicit widths on staggered rows in a 2-column layout,
  // detect a clear right-column X-start cluster and cap implicit left-column widths.
  const rightStartCandidates = fragments.filter((f) => f.left >= minLeft + 150);
  const leftStartCandidates = fragments.filter((f) => f.left <= minLeft + 75);
  if (rightStartCandidates.length >= 2 && leftStartCandidates.length >= 2) {
    const rightColMinLeft = Math.min(...rightStartCandidates.map((f) => f.left));
    const rightMinY = Math.min(...rightStartCandidates.map((f) => f.bottomY));
    const rightMaxY = Math.max(...rightStartCandidates.map((f) => f.topY));
    const hasSideBySideOverlap = leftStartCandidates.some(
      (f) => f.topY >= rightMinY - 24 && f.bottomY <= rightMaxY + 24,
    );
    if (hasSideBySideOverlap) {
      for (const frag of leftStartCandidates) {
        if (
          !frag.hasExplicitWidth &&
          frag.bottomY <= rightMaxY + 24 &&
          !isCaptionText(frag.text) &&
          frag.right > rightColMinLeft - 12
        ) {
          frag.right = Math.max(frag.left + 40, rightColMinLeft - 16);
        }
      }
    }
  }

  const maxRight = Math.max(...fragments.map((f) => f.right));
  const span = maxRight - minLeft;
  if (span < 190) {
    return null;
  }

  const zoneLow = minLeft + span * 0.28;
  const zoneHigh = minLeft + span * 0.72;

  const candidates = new Set<number>();
  for (let step = 0; step <= 24; step += 1) {
    candidates.add(zoneLow + ((zoneHigh - zoneLow) * step) / 24);
  }
  for (const frag of fragments) {
    if (frag.right >= zoneLow && frag.right <= zoneHigh) {
      candidates.add(frag.right + 4);
    }
    if (frag.left >= zoneLow && frag.left <= zoneHigh) {
      candidates.add(frag.left - 4);
    }
  }

  let bestSplitX: number | null = null;
  let bestScore = -Infinity;

  for (const candX of candidates) {
    const leftFrags: LineFragment[] = [];
    const rightFrags: LineFragment[] = [];
    const spanningFrags: LineFragment[] = [];

    for (const frag of fragments) {
      if (frag.right <= candX + 5) {
        leftFrags.push(frag);
      } else if (frag.left >= candX - 5) {
        rightFrags.push(frag);
      } else {
        spanningFrags.push(frag);
      }
    }

    if (leftFrags.length < 2 || rightFrags.length < 2) {
      continue;
    }

    const leftMinY = Math.min(...leftFrags.map((f) => f.bottomY));
    const leftMaxY = Math.max(...leftFrags.map((f) => f.topY));
    const rightMinY = Math.min(...rightFrags.map((f) => f.bottomY));
    const rightMaxY = Math.max(...rightFrags.map((f) => f.topY));

    const verticalOverlap =
      Math.min(leftMaxY, rightMaxY) - Math.max(leftMinY, rightMinY);
    if (verticalOverlap < -18) {
      continue;
    }

    const twoColBottom = Math.min(leftMinY, rightMinY);
    const twoColTop = Math.max(leftMaxY, rightMaxY);

    const interiorSpanning = spanningFrags.filter(
      (f) => f.y < twoColTop - 8 && f.y > twoColBottom + 8,
    );
    const nonCaptionInteriorSpanning = interiorSpanning.filter(
      (f) => !isCaptionText(f.text),
    );
    const colTotal = leftFrags.length + rightFrags.length;
    if (
      interiorSpanning.length >= colTotal ||
      nonCaptionInteriorSpanning.length > Math.max(1, Math.floor(colTotal * 0.25))
    ) {
      continue;
    }

    const maxLeftRight = Math.max(...leftFrags.map((f) => f.right));
    const minRightLeft = Math.min(...rightFrags.map((f) => f.left));
    const gutterWidth = minRightLeft - maxLeftRight;
    if (gutterWidth < -4) {
      continue;
    }

    const balance = Math.min(leftFrags.length, rightFrags.length);
    const centerBias = 1 - Math.abs(candX - (minLeft + span / 2)) / span;
    const score =
      colTotal * 10 +
      balance * 8 +
      Math.min(40, Math.max(0, gutterWidth)) -
      interiorSpanning.length * 25 +
      centerBias * 4;

    if (score > bestScore) {
      bestScore = score;
      bestSplitX = gutterWidth > 0 ? (maxLeftRight + minRightLeft) / 2 : candX;
    }
  }

  return bestSplitX;
}

function orderFragmentsInReadingOrder(
  fragments: LineFragment[],
  splitX: number | null,
): OrderedStreamLine[] {
  if (fragments.length === 0) return [];

  const sortTopDown = (list: readonly LineFragment[]): LineFragment[] =>
    [...list].sort((a, b) => {
      if (Math.abs(b.y - a.y) > 2) return b.y - a.y;
      return a.left - b.left;
    });

  if (splitX === null) {
    return sortTopDown(fragments).map((frag) => ({
      ...frag,
      streamId: "single-col",
    }));
  }

  const isSpanning = (f: LineFragment): boolean =>
    f.left < splitX - 6 && f.right > splitX + 6;

  const colFrags = fragments.filter((f) => !isSpanning(f));
  const spanFrags = fragments.filter(isSpanning);

  if (colFrags.length === 0) {
    return sortTopDown(fragments).map((frag) => ({
      ...frag,
      streamId: "single-col",
    }));
  }

  const twoColTop = Math.max(...colFrags.map((f) => f.y));
  const twoColBottom = Math.min(...colFrags.map((f) => f.y));

  const topSpan = sortTopDown(spanFrags.filter((f) => f.y >= twoColTop - 4));
  const bottomSpan = sortTopDown(spanFrags.filter((f) => f.y < twoColTop - 4));

  // If a top banner exists (e.g. Page 1 Title + Abstract), any isolated short line
  // strictly above the lowest top-banner line (such as a centered short subtitle or author line)
  // belongs in the top header before the 2-column body begins.
  const lowestTopBannerY =
    topSpan.length > 0 ? Math.min(...topSpan.map((f) => f.y)) : Infinity;

  const headerLines: LineFragment[] = [...topSpan];
  const bodyColFrags: LineFragment[] = [];

  for (const frag of colFrags) {
    if (topSpan.length > 0 && frag.y > lowestTopBannerY + 2) {
      headerLines.push(frag);
    } else {
      bodyColFrags.push(frag);
    }
  }

  // Separate mid-page spanning captions/blocks from bottom spanning captions cleanly
  const midOrBottomSpan = sortTopDown(
    bottomSpan.filter((f) => f.y <= twoColTop),
  );

  // Cluster contiguous mid-page/bottom spanning lines that have no 2-column body lines strictly between them
  const spanClusters: LineFragment[][] = [];
  for (const spanLine of midOrBottomSpan) {
    const prevCluster = spanClusters[spanClusters.length - 1];
    if (!prevCluster) {
      spanClusters.push([spanLine]);
      continue;
    }
    const prevBottomLine = prevCluster[prevCluster.length - 1];
    const hasBodyColBetween = bodyColFrags.some(
      (f) => f.y < prevBottomLine.y - 2 && f.y > spanLine.y + 2,
    );
    if (!hasBodyColBetween) {
      prevCluster.push(spanLine);
    } else {
      spanClusters.push([spanLine]);
    }
  }

  const isWideMidSpanDivider = (f: LineFragment): boolean =>
    f.left < splitX - 18 && f.right > splitX + 18;

  const ordered: OrderedStreamLine[] = [];
  for (const line of sortTopDown(headerLines)) {
    ordered.push({ ...line, streamId: "banner-top" });
  }

  let remainingColFrags = [...bodyColFrags];
  const trailingSpanLines: LineFragment[] = [];
  let bandIdx = 0;
  let midBannerIdx = 0;

  for (const cluster of spanClusters) {
    const clusterTopY = Math.max(...cluster.map((f) => f.y));
    const clusterBottomY = Math.min(...cluster.map((f) => f.y));
    const hasWideSpan = cluster.some(isWideMidSpanDivider);
    const colLinesAbove = remainingColFrags.filter((f) => f.y > clusterTopY + 4);
    const colLinesBelow = remainingColFrags.filter(
      (f) => f.y < clusterBottomY - 4,
    );

    if (
      hasWideSpan &&
      colLinesAbove.length >= 2 &&
      colLinesBelow.length >= 2
    ) {
      const midCutY = (clusterTopY + clusterBottomY) / 2;
      const bandFrags = remainingColFrags.filter((f) => f.y >= midCutY);
      remainingColFrags = remainingColFrags.filter((f) => f.y < midCutY);

      const bandLeft = sortTopDown(
        bandFrags.filter((f) => (f.left + f.right) / 2 <= splitX),
      );
      const bandRight = sortTopDown(
        bandFrags.filter((f) => (f.left + f.right) / 2 > splitX),
      );

      for (const line of bandLeft) {
        ordered.push({ ...line, streamId: `col-left-b${bandIdx}` });
      }
      for (const line of bandRight) {
        ordered.push({ ...line, streamId: `col-right-b${bandIdx}` });
      }
      for (const line of sortTopDown(cluster)) {
        ordered.push({ ...line, streamId: `banner-mid-${midBannerIdx}` });
      }

      bandIdx += 1;
      midBannerIdx += 1;
    } else {
      trailingSpanLines.push(...cluster);
    }
  }

  if (midBannerIdx === 0) {
    const leftCol = sortTopDown(
      bodyColFrags.filter((f) => (f.left + f.right) / 2 <= splitX),
    );
    const rightCol = sortTopDown(
      bodyColFrags.filter((f) => (f.left + f.right) / 2 > splitX),
    );
    for (const line of leftCol) {
      ordered.push({ ...line, streamId: "col-left" });
    }
    for (const line of rightCol) {
      ordered.push({ ...line, streamId: "col-right" });
    }
    for (const line of midOrBottomSpan) {
      ordered.push({
        ...line,
        streamId: line.y < twoColBottom + 6 ? "banner-bottom" : "banner-span",
      });
    }
    return ordered;
  }

  const finalLeft = sortTopDown(
    remainingColFrags.filter((f) => (f.left + f.right) / 2 <= splitX),
  );
  const finalRight = sortTopDown(
    remainingColFrags.filter((f) => (f.left + f.right) / 2 > splitX),
  );
  for (const line of finalLeft) {
    ordered.push({ ...line, streamId: `col-left-b${bandIdx}` });
  }
  for (const line of finalRight) {
    ordered.push({ ...line, streamId: `col-right-b${bandIdx}` });
  }
  for (const line of sortTopDown(trailingSpanLines)) {
    ordered.push({
      ...line,
      streamId: line.y < twoColBottom + 6 ? "banner-bottom" : "banner-span",
    });
  }

  return ordered;
}

interface RawParagraphGroup {
  readonly text: string;
  readonly searchAnchorSnippet?: string;
  readonly topY: number;
  readonly bottomY: number;
  readonly maxFontHeight: number;
}

function splitOversizedParagraphText(
  text: string,
  topY: number,
  bottomY: number,
  maxFontHeight: number,
  maxChunkChars = MAX_PARAGRAPH_CHARS,
): RawParagraphGroup[] {
  const provenance = normalizeParagraphWithAnchorMetadata(text);
  const normalized = provenance.cleanText;
  if (!normalized) return [];
  if (normalized.length <= maxChunkChars) {
    return [
      {
        text: normalized,
        searchAnchorSnippet: pickSearchAnchorFromProvenance(
          normalized,
          provenance.nfkcBreakBefore,
          provenance.isLiteralChar,
          provenance.hasMutations,
        ),
        topY,
        bottomY,
        maxFontHeight,
      },
    ];
  }

  // Split first by sentence boundaries, then pack up to maxChunkChars
  const sentences = normalized
    .split(/(?<=[.?!;。？！；])\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let acc = "";

  const pushHardWrapped = (longSegment: string) => {
    let cursor = 0;
    while (cursor < longSegment.length) {
      let end = Math.min(longSegment.length, cursor + maxChunkChars);
      if (end < longSegment.length) {
        const lastSpace = longSegment.lastIndexOf(" ", end);
        if (lastSpace > cursor + Math.floor(maxChunkChars * 0.5)) {
          end = lastSpace;
        }
      }
      const piece = longSegment.slice(cursor, end).trim();
      if (piece) {
        chunks.push(piece);
      }
      cursor = end;
      while (cursor < longSegment.length && longSegment[cursor] === " ") {
        cursor += 1;
      }
    }
  };

  for (const sentence of sentences) {
    if (sentence.length > maxChunkChars) {
      if (acc) {
        chunks.push(acc);
        acc = "";
      }
      pushHardWrapped(sentence);
      continue;
    }
    if (!acc) {
      acc = sentence;
    } else if (acc.length + 1 + sentence.length <= maxChunkChars) {
      acc = `${acc} ${sentence}`;
    } else {
      chunks.push(acc);
      acc = sentence;
    }
  }
  if (acc) {
    chunks.push(acc);
  }

  const totalLen = chunks.reduce((s, c) => s + c.length, 0) || 1;
  const ySpan = topY - bottomY;
  let consumed = 0;
  let searchFrom = 0;

  return chunks.map((chunk) => {
    const startFrac = consumed / totalLen;
    consumed += chunk.length;
    const endFrac = consumed / totalLen;
    let chunkAnchor: string;
    if (!provenance.hasMutations) {
      chunkAnchor = pickSearchAnchorSnippet(chunk);
    } else {
      const sliceOffset = normalized.indexOf(chunk, searchFrom);
      if (sliceOffset >= 0) {
        const sliceEnd = sliceOffset + chunk.length;
        searchFrom = sliceEnd;
        const subNfkc = provenance.nfkcBreakBefore.slice(sliceOffset, sliceEnd);
        const subLit = provenance.isLiteralChar.slice(sliceOffset, sliceEnd);
        chunkAnchor = pickSearchAnchorFromProvenance(chunk, subNfkc, subLit, true);
      } else {
        chunkAnchor = pickSearchAnchorSnippet(chunk);
      }
    }
    return {
      text: chunk,
      searchAnchorSnippet: chunkAnchor,
      topY: topY - ySpan * startFrac,
      bottomY: topY - ySpan * endFrac,
      maxFontHeight,
    };
  });
}

function mergeStreamLinesIntoParagraphGroups(
  lines: readonly OrderedStreamLine[],
): RawParagraphGroup[] {
  if (lines.length === 0) return [];

  // Compute per-stream left margin, typical right edge, and typical baseline step
  const streamStats = new Map<
    string,
    { baseLeft: number; typicalRight: number; typicalStep: number }
  >();

  const byStream = new Map<string, OrderedStreamLine[]>();
  for (const line of lines) {
    const arr = byStream.get(line.streamId) ?? [];
    arr.push(line);
    byStream.set(line.streamId, arr);
  }

  for (const [streamId, sLines] of byStream) {
    const sortedLefts = [...sLines.map((l) => l.left)].sort((a, b) => a - b);
    const baseLeft = sortedLefts[Math.floor(sortedLefts.length * 0.15)] ?? sortedLefts[0];
    const sortedRights = [...sLines.map((l) => l.right)].sort((a, b) => a - b);
    const typicalRight =
      sortedRights[Math.floor(sortedRights.length * 0.8)] ??
      sortedRights[sortedRights.length - 1];

    const steps: number[] = [];
    for (let i = 1; i < sLines.length; i += 1) {
      const dy = sLines[i - 1].y - sLines[i].y;
      if (dy > 2 && dy < sLines[i].height * 3.2) {
        steps.push(dy);
      }
    }
    const medianH = computeMedian(
      sLines.map((l) => l.height),
      11,
    );
    const typicalStep = computeMedian(steps, medianH * 1.32);
    streamStats.set(streamId, { baseLeft, typicalRight, typicalStep });
  }

  const groups: RawParagraphGroup[] = [];
  let accLines: OrderedStreamLine[] = [];
  let accText = "";

  const flushAccumulator = () => {
    if (accLines.length === 0 || !accText.trim()) {
      accLines = [];
      accText = "";
      return;
    }
    const topY = Math.max(...accLines.map((l) => l.topY));
    const bottomY = Math.min(...accLines.map((l) => l.bottomY));
    const maxFontHeight = Math.max(...accLines.map((l) => l.height));
    groups.push(
      ...splitOversizedParagraphText(accText, topY, bottomY, maxFontHeight),
    );
    accLines = [];
    accText = "";
  };

  for (const curr of lines) {
    if (accLines.length === 0) {
      accLines.push(curr);
      accText = curr.text;
      continue;
    }

    const prev = accLines[accLines.length - 1];
    const stats = streamStats.get(curr.streamId)!;
    let startNewParagraph = false;

    // 1. Different column or banner stream -> always break
    if (curr.streamId !== prev.streamId) {
      startNewParagraph = true;
    }

    // 2. Standalone section headings, inline abstract headers, or captions
    if (!startNewParagraph) {
      const currNormalized = normalizePdfLigaturesAndMarkup(curr.text);
      if (
        classifyHeadingLine(prev.text).isHeading ||
        classifyHeadingLine(currNormalized).isHeading ||
        INLINE_ABSTRACT_REGEX.test(currNormalized) ||
        isCaptionText(currNormalized)
      ) {
        startNewParagraph = true;
      }
    }

    // 3. Significant font size jump (e.g. Title -> Author/Abstract or Heading -> Body)
    if (
      !startNewParagraph &&
      Math.abs(curr.height - prev.height) > Math.max(1.8, prev.height * 0.2)
    ) {
      startNewParagraph = true;
    }

    // 4. Vertical paragraph spacing gap
    if (!startNewParagraph) {
      const dy = prev.y - curr.y;
      const gapThreshold = Math.max(
        stats.typicalStep * 1.46,
        Math.max(prev.height, curr.height) * 1.82,
      );
      if (dy > gapThreshold || dy < -4) {
        startNewParagraph = true;
      }
    }

    // 5. Indented first line or short sentence-ending previous line
    if (!startNewParagraph) {
      const colWidth = Math.max(80, stats.typicalRight - stats.baseLeft);
      const isCurrIndented =
        curr.left - stats.baseLeft >= Math.max(10, curr.height * 0.9);
      const prevEndsSentence = /[.?!。？！]$/u.test(prev.text);
      const prevShortLine =
        stats.typicalRight - prev.right > Math.max(42, colWidth * 0.24);

      if ((isCurrIndented && prevEndsSentence) || (prevEndsSentence && prevShortLine)) {
        startNewParagraph = true;
      }
    }

    // 6. Enforce <= 800 characters per paragraph (join with newline so hyphen wraps heal cleanly)
    const joinedCandidate = `${accText}\n${curr.text}`;
    if (
      !startNewParagraph &&
      normalizePdfLigaturesAndMarkup(joinedCandidate).length > MAX_PARAGRAPH_CHARS
    ) {
      startNewParagraph = true;
    }

    if (startNewParagraph) {
      flushAccumulator();
      accLines.push(curr);
      accText = curr.text;
    } else {
      accLines.push(curr);
      accText = joinedCandidate;
    }
  }

  flushAccumulator();
  return groups;
}

function applyBlindReviewToBlock(
  block: AlignedPdfParagraphBlock,
  blindState: BlindReviewState,
): AlignedPdfParagraphBlock {
  if (!blindState.enabled) {
    return block;
  }
  const scrubbedSource = anonymizeText(block.sourceText, blindState);
  const scrubbedZh = anonymizeText(block.translatedZhText, blindState);
  const scrubbedAnchor = scrubbedSource.includes(block.searchAnchorSnippet)
    ? block.searchAnchorSnippet
    : pickSearchAnchorSnippet(scrubbedSource);

  return {
    ...block,
    sourceText: scrubbedSource,
    translatedZhText: scrubbedZh,
    searchAnchorSnippet: scrubbedAnchor,
  };
}

function finalizeParagraphBlocks(options: {
  readonly pageNumber: number;
  readonly rawGroups: ReadonlyArray<{
    readonly text: string;
    readonly searchAnchorSnippet?: string;
    readonly pdfYTopRatio: number;
    readonly pdfYBottomRatio: number;
    readonly maxFontHeight?: number;
  }>;
  readonly medianFontHeight?: number;
}): AlignedPdfParagraphBlock[] {
  const { pageNumber, rawGroups, medianFontHeight } = options;
  const blindState = getBlindReviewState();
  const result: AlignedPdfParagraphBlock[] = [];

  let activeContext: ActiveSectionContext = "none";
  let abstractParagraphsSeen = 0;
  let titleAlreadyAssigned = false;

  rawGroups.forEach((group, blockIndex) => {
    const cleanSource = normalizePdfLigaturesAndMarkup(group.text);
    if (!cleanSource) return;

    const classification = classifyParagraphRole({
      text: cleanSource,
      pageNumber,
      blockIndex: result.length,
      activeContext,
      abstractParagraphsSeen,
      titleAlreadyAssigned,
      maxFontHeight: group.maxFontHeight,
      medianFontHeight,
      pdfYTopRatio: group.pdfYTopRatio,
    });

    activeContext = classification.nextContext;
    abstractParagraphsSeen = classification.nextAbstractCount;
    if (classification.role === "title") {
      titleAlreadyAssigned = true;
    }

    const anchoredTerms = extractAnchoredScientificTerms(cleanSource);
    const translatedZhText = buildOfflineGlossaryTranslation({
      sourceText: cleanSource,
      role: classification.role,
      anchoredTerms,
      zhHeadingOverride: classification.zhHeadingOverride,
    });
    const searchAnchorSnippet =
      group.searchAnchorSnippet && cleanSource.includes(group.searchAnchorSnippet)
        ? group.searchAnchorSnippet
        : pickSearchAnchorSnippet(cleanSource);

    const idx = result.length;
    const rawBlock: AlignedPdfParagraphBlock = {
      id: `p${pageNumber}-b${idx}`,
      blockIndex: idx,
      pageNumber,
      role: classification.role,
      sourceText: cleanSource,
      translatedZhText,
      translationOrigin: "offline-glossary-assisted",
      anchoredTerms,
      pdfYTopRatio: clamp01(group.pdfYTopRatio),
      pdfYBottomRatio: clamp01(
        Math.max(group.pdfYTopRatio, group.pdfYBottomRatio),
      ),
      searchAnchorSnippet,
    };

    result.push(applyBlindReviewToBlock(rawBlock, blindState));
    void blockIndex;
  });

  return result;
}

/**
 * Segments `pdfjs` positioned text atoms on a PDF page into reading-order
 * paragraph blocks (`<= 800` chars), handling both 1-column and 2-column
 * academic layouts, role classification, normalized `[0..1]` vertical bounds,
 * scientific terminology anchoring, and offline bilingual translation.
 */
export function segmentPdfPageIntoParagraphBlocks(options: {
  pageNumber: number;
  pageHeightPt?: number;
  items: readonly PdfPositionedTextAtom[];
}): AlignedPdfParagraphBlock[] {
  const safePageNumber = sanitizePageNumber(options.pageNumber);
  if (!options.items || options.items.length === 0) {
    return [];
  }

  const sanitizedAtoms: SanitizedAtom[] = [];
  for (const item of options.items) {
    if (
      !item ||
      typeof item.str !== "string" ||
      !item.str.trim() ||
      !Number.isFinite(item.x) ||
      !Number.isFinite(item.y)
    ) {
      continue;
    }
    const height =
      typeof item.height === "number" && Number.isFinite(item.height) && item.height > 0
        ? item.height
        : 11;
    const hasExplicitWidth =
      typeof item.width === "number" && Number.isFinite(item.width) && item.width > 0;
    const width = hasExplicitWidth
      ? (item.width as number)
      : estimateTextWidthPt(item.str, height);

    sanitizedAtoms.push({
      str: item.str,
      x: item.x,
      y: item.y,
      width,
      hasExplicitWidth,
      height,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (sanitizedAtoms.length === 0) {
    return [];
  }

  const maxAtomTopY = Math.max(...sanitizedAtoms.map((a) => a.y + a.height));
  const effectivePageHeight =
    typeof options.pageHeightPt === "number" &&
    Number.isFinite(options.pageHeightPt) &&
    options.pageHeightPt > 0
      ? Math.max(options.pageHeightPt, maxAtomTopY)
      : Math.max(DEFAULT_PAGE_HEIGHT_PT, maxAtomTopY + 32);

  const medianFontHeight = computeMedian(
    sanitizedAtoms.map((a) => a.height),
    11,
  );

  const fragments = buildBaselineFragments(sanitizedAtoms);
  const splitX = detectTwoColumnSplitX(fragments);
  const orderedLines = orderFragmentsInReadingOrder(fragments, splitX);
  const paragraphGroups = mergeStreamLinesIntoParagraphGroups(orderedLines);

  const positionedGroups = paragraphGroups.map((group) => {
    const topRatio = clamp01((effectivePageHeight - group.topY) / effectivePageHeight);
    const bottomRatio = clamp01(
      (effectivePageHeight - group.bottomY) / effectivePageHeight,
    );
    return {
      text: group.text,
      searchAnchorSnippet: group.searchAnchorSnippet,
      pdfYTopRatio: Math.min(topRatio, bottomRatio),
      pdfYBottomRatio: Math.max(topRatio, bottomRatio),
      maxFontHeight: group.maxFontHeight,
    };
  });

  return finalizeParagraphBlocks({
    pageNumber: safePageNumber,
    rawGroups: positionedGroups,
    medianFontHeight,
  });
}

// ============================================================================
// Plain Text Fallback Segmentation
// ============================================================================

/**
 * Fallback paragraph segmenter when only plain extracted page text is available.
 */
export function segmentPlainPageTextIntoParagraphBlocks(options: {
  pageNumber: number;
  pageText: string;
}): AlignedPdfParagraphBlock[] {
  const safePageNumber = sanitizePageNumber(options.pageNumber);
  if (!options.pageText || !options.pageText.trim()) {
    return [];
  }

  const normalizedNewlines = options.pageText.replace(/\r\n?/g, "\n").trim();
  const hasBlankLineBreaks = /\n\s*\n/u.test(normalizedNewlines);

  const rawChunks: Array<{ readonly raw: string; readonly maxChars: number }> = [];

  if (hasBlankLineBreaks) {
    const blocks = normalizedNewlines
      .split(/\n\s*\n+/u)
      .map((b) => b.trim())
      .filter(Boolean);

    for (const block of blocks) {
      const lines = block
        .split(/\n+/u)
        .map((l) => l.trim())
        .filter(Boolean);
      let acc = "";
      for (const line of lines) {
        const lineNormalized = normalizePdfLigaturesAndMarkup(line);
        if (!lineNormalized) continue;
        const lineIsHeading = classifyHeadingLine(lineNormalized).isHeading;
        if (
          lineIsHeading ||
          INLINE_ABSTRACT_REGEX.test(lineNormalized) ||
          isCaptionText(lineNormalized)
        ) {
          if (acc) {
            rawChunks.push({ raw: acc, maxChars: MAX_PARAGRAPH_CHARS });
            acc = "";
          }
          if (lineIsHeading) {
            rawChunks.push({ raw: line, maxChars: MAX_PARAGRAPH_CHARS });
          } else {
            acc = line;
          }
        } else if (!acc) {
          acc = line;
        } else if (
          normalizePdfLigaturesAndMarkup(`${acc}\n${line}`).length <= MAX_PARAGRAPH_CHARS
        ) {
          acc = `${acc}\n${line}`;
        } else {
          rawChunks.push({ raw: acc, maxChars: MAX_PARAGRAPH_CHARS });
          acc = line;
        }
      }
      if (acc) {
        rawChunks.push({ raw: acc, maxChars: MAX_PARAGRAPH_CHARS });
      }
    }
  } else {
    const lines = normalizedNewlines
      .split(/\n+/u)
      .map((l) => l.trim())
      .filter((l) => Boolean(normalizePdfLigaturesAndMarkup(l)));

    if (lines.length <= 1) {
      // Single giant line: pack sentences into coherent paragraphs (~420-520 chars, <= 800)
      const single = lines[0] ?? "";
      if (single) {
        rawChunks.push({ raw: single, maxChars: 520 });
      }
    } else {
      const normalizedLineLengths = lines.map(
        (l) => normalizePdfLigaturesAndMarkup(l).length,
      );
      const medianLineLen = computeMedian(normalizedLineLengths, 72);
      let acc = "";
      lines.forEach((line, idx) => {
        const lineNormalized = normalizePdfLigaturesAndMarkup(line);
        const isHeading = classifyHeadingLine(lineNormalized).isHeading;
        const isSpecialStart =
          isHeading ||
          INLINE_ABSTRACT_REGEX.test(lineNormalized) ||
          isCaptionText(lineNormalized);
        const isFirstTitleCandidate =
          safePageNumber === 1 &&
          idx === 0 &&
          !isSpecialStart &&
          lineNormalized.length >= 12 &&
          lineNormalized.length <= 185 &&
          !/[.?!。？！]$/u.test(lineNormalized);

        if (isSpecialStart) {
          if (acc) {
            rawChunks.push({ raw: acc, maxChars: MAX_PARAGRAPH_CHARS });
            acc = "";
          }
          if (isHeading) {
            rawChunks.push({ raw: line, maxChars: MAX_PARAGRAPH_CHARS });
          } else {
            acc = line;
          }
          return;
        }

        if (isFirstTitleCandidate) {
          rawChunks.push({ raw: line, maxChars: MAX_PARAGRAPH_CHARS });
          return;
        }

        if (!acc) {
          acc = line;
          return;
        }

        const prevNormalized = normalizePdfLigaturesAndMarkup(lines[idx - 1]);
        const prevEndedParagraph =
          /[.?!。？！]$/u.test(prevNormalized) &&
          prevNormalized.length < Math.max(48, medianLineLen * 0.76);

        if (
          prevEndedParagraph ||
          normalizePdfLigaturesAndMarkup(`${acc}\n${line}`).length > MAX_PARAGRAPH_CHARS
        ) {
          rawChunks.push({ raw: acc, maxChars: MAX_PARAGRAPH_CHARS });
          acc = line;
        } else {
          acc = `${acc}\n${line}`;
        }
      });

      if (acc) {
        rawChunks.push({ raw: acc, maxChars: MAX_PARAGRAPH_CHARS });
      }
    }
  }

  // Normalize ligatures/hyphens/markup and enforce <= 800 character maximum across all chunks
  const boundedChunks: Array<{
    readonly text: string;
    readonly searchAnchorSnippet?: string;
  }> = [];
  for (const chunk of rawChunks) {
    const split = splitOversizedParagraphText(chunk.raw, 1, 0, 11, chunk.maxChars);
    for (const part of split) {
      boundedChunks.push({
        text: part.text,
        searchAnchorSnippet: part.searchAnchorSnippet,
      });
    }
  }

  if (boundedChunks.length === 0) {
    return [];
  }

  const totalChars =
    boundedChunks.reduce((sum, c) => sum + Math.max(20, c.text.length), 0) || 1;
  const usableVerticalSpan = 0.86;
  const topMarginRatio = 0.06;
  let consumedWeight = 0;

  const estimatedGroups = boundedChunks.map((chunk) => {
    const weight = Math.max(20, chunk.text.length);
    const topRatio = topMarginRatio + (consumedWeight / totalChars) * usableVerticalSpan;
    consumedWeight += weight;
    const bottomRatio =
      topMarginRatio + (consumedWeight / totalChars) * usableVerticalSpan;
    return {
      text: chunk.text,
      searchAnchorSnippet: chunk.searchAnchorSnippet,
      pdfYTopRatio: clamp01(topRatio),
      pdfYBottomRatio: clamp01(Math.max(topRatio + 0.015, bottomRatio - 0.004)),
    };
  });

  return finalizeParagraphBlocks({
    pageNumber: safePageNumber,
    rawGroups: estimatedGroups,
  });
}

// ============================================================================
// AI JSON-Array Paragraph Translation with Memory Cache & Offline Fallback
// ============================================================================

interface CachedTranslationEntry {
  readonly blocks: readonly AlignedPdfParagraphBlock[];
  readonly recordedUnderBlindReview: boolean;
}

const aiTranslationMemoryCache = new Map<string, CachedTranslationEntry>();

export function computeBlockTextHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function buildBilingualTranslationCacheKey(options: {
  readonly paperTitle?: string;
  readonly pageNumber: number;
  readonly blockCount: number;
  readonly firstBlockText: string;
}): string {
  const firstBlockHash = computeBlockTextHash(options.firstBlockText);
  return `${options.paperTitle ?? ""}::p${options.pageNumber}::${options.blockCount}::${firstBlockHash}`;
}

export function clearBilingualTranslationCache(): void {
  aiTranslationMemoryCache.clear();
}

function buildAiBilingualPrompt(options: {
  readonly blocks: readonly AlignedPdfParagraphBlock[];
  readonly paperTitle?: string;
  readonly blindState: BlindReviewState;
}): string {
  const safeTitle = options.paperTitle
    ? anonymizeText(options.paperTitle.trim(), options.blindState)
    : "";
  const numberedPayload = options.blocks.map((block, index) => ({
    index,
    role: block.role,
    en: anonymizeText(block.sourceText, options.blindState),
  }));

  return [
    "请将以下英文学术论文页面段落逐段精准翻译为流畅、专业的学术中文。",
    safeTitle ? `论文标题：${safeTitle}` : "",
    "严格要求：",
    "1. 必须原样保留所有数值、百分比、物理与化学单位（如 °C, h, min, mmol, mg, mL, mol%, MHz, ppm, m/z, cm-1）、化学式与催化剂符号（如 HMF, FDCA, Au-Pd/TiO2, CDCl3, H2O）、DOI 编号以及文献引用标记（如 [1], [12-15], [Ref], [p.2]），严禁篡改或编造任何数据。",
    "2. 仅返回一个合法的 JSON 数组，数组元素格式为 [{\"index\":0,\"zh\":\"第0段中文译文\"}, ...]，长度与输入段落数一致，不要输出任何额外解释文本。",
    `输入段落 JSON：\n${JSON.stringify(numberedPayload)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function extractBalancedJsonPayload(rawOutput: string): unknown {
  const trimmed = rawOutput.trim();
  if (!trimmed) {
    throw new Error("Empty AI translation output");
  }

  // Strip optional markdown code fences ```json ... ```
  const fenceStripped = trimmed
    .replace(/^```(?:json)?\s*/iu, "")
    .replace(/\s*```$/u, "")
    .trim();

  try {
    return JSON.parse(fenceStripped);
  } catch {
    // Locate outermost JSON array [...] or object {...}
    const arrStart = fenceStripped.indexOf("[");
    const arrEnd = fenceStripped.lastIndexOf("]");
    const objStart = fenceStripped.indexOf("{");
    const objEnd = fenceStripped.lastIndexOf("}");

    if (
      arrStart >= 0 &&
      arrEnd > arrStart &&
      (objStart < 0 || arrStart < objStart)
    ) {
      return JSON.parse(fenceStripped.slice(arrStart, arrEnd + 1));
    }
    if (objStart >= 0 && objEnd > objStart) {
      return JSON.parse(fenceStripped.slice(objStart, objEnd + 1));
    }
    throw new Error("No valid JSON found in AI translation output");
  }
}

function parseAiTranslationsMap(
  rawOutput: string,
  expectedCount: number,
): Map<number, string> {
  const parsed = extractBalancedJsonPayload(rawOutput);
  let items: unknown[];

  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed !== null && typeof parsed === "object") {
    const rec = parsed as Record<string, unknown>;
    const candidateArray =
      rec.translations ?? rec.blocks ?? rec.items ?? rec.results ?? rec.data;
    if (!Array.isArray(candidateArray)) {
      throw new Error("AI JSON object missing translations array");
    }
    items = candidateArray;
  } else {
    throw new Error("AI output is not a JSON array");
  }

  const resultMap = new Map<number, string>();

  // Case 1: Array of plain strings ["译文0", "译文1", ...]
  if (items.every((item) => typeof item === "string")) {
    items.forEach((item, idx) => {
      const cleaned = (item as string).trim();
      if (cleaned && idx < expectedCount) {
        resultMap.set(idx, cleaned);
      }
    });
    return resultMap;
  }

  // Case 2: Array of objects [{ index, zh }, ...] (handle both 0-based and 1-based numbering)
  const rawObjectEntries: Array<{ rawIndex?: number; positionalIndex: number; zh: string }> =
    [];

  items.forEach((item, positionalIndex) => {
    if (typeof item === "string") {
      const cleaned = item.trim();
      if (cleaned) {
        rawObjectEntries.push({ positionalIndex, zh: cleaned });
      }
      return;
    }
    if (item === null || typeof item !== "object") {
      return;
    }
    const obj = item as Record<string, unknown>;
    const rawIdxVal = obj.index ?? obj.blockIndex ?? obj.i ?? obj.id;
    let rawIndex: number | undefined;
    if (typeof rawIdxVal === "number" && Number.isInteger(rawIdxVal)) {
      rawIndex = rawIdxVal;
    } else if (typeof rawIdxVal === "string" && /^\d+$/.test(rawIdxVal.trim())) {
      rawIndex = Number.parseInt(rawIdxVal.trim(), 10);
    }

    const zhCandidate =
      obj.zh ??
      obj.translatedZhText ??
      obj.translation ??
      obj.zhText ??
      obj.text ??
      obj.content;
    if (typeof zhCandidate === "string" && zhCandidate.trim()) {
      rawObjectEntries.push({
        rawIndex,
        positionalIndex,
        zh: zhCandidate.trim(),
      });
    }
  });

  const hasZeroIndex = rawObjectEntries.some((e) => e.rawIndex === 0);
  const looksOneBased =
    !hasZeroIndex &&
    rawObjectEntries.length > 0 &&
    rawObjectEntries.every(
      (e) =>
        typeof e.rawIndex === "number" &&
        e.rawIndex >= 1 &&
        e.rawIndex <= expectedCount,
    );

  for (const entry of rawObjectEntries) {
    const resolvedIdx =
      typeof entry.rawIndex === "number"
        ? looksOneBased
          ? entry.rawIndex - 1
          : entry.rawIndex
        : entry.positionalIndex;
    if (resolvedIdx >= 0 && resolvedIdx < expectedCount && !resultMap.has(resolvedIdx)) {
      resultMap.set(resolvedIdx, entry.zh);
    }
  }

  return resultMap;
}

function ensureOfflineBlockReady(
  block: AlignedPdfParagraphBlock,
  blindState: BlindReviewState,
): AlignedPdfParagraphBlock {
  const anchoredTerms =
    block.anchoredTerms.length > 0
      ? block.anchoredTerms
      : extractAnchoredScientificTerms(block.sourceText);
  const offlineZh =
    block.translatedZhText && block.translatedZhText.trim()
      ? block.translatedZhText
      : buildOfflineGlossaryTranslation({
          sourceText: block.sourceText,
          role: block.role,
          anchoredTerms,
        });
  const anchorSnippet =
    block.searchAnchorSnippet &&
    block.sourceText.includes(block.searchAnchorSnippet)
      ? block.searchAnchorSnippet
      : pickSearchAnchorSnippet(block.sourceText);

  return applyBlindReviewToBlock(
    {
      ...block,
      anchoredTerms,
      translatedZhText: offlineZh,
      translationOrigin: "offline-glossary-assisted",
      searchAnchorSnippet: anchorSnippet,
    },
    blindState,
  );
}

async function runWithAbortAndTimeout<T>(
  promiseFactory: () => Promise<T>,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_AI_TIMEOUT_MS,
): Promise<T> {
  if (signal?.aborted) {
    throw new Error("Aborted");
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("AI translation timed out"));
      }
    }, timeoutMs);

    const onAbort = () => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error("Aborted"));
      }
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    promiseFactory().then(
      (value) => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(value);
        }
      },
      (err: unknown) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      },
    );
  });
}

/**
 * Upgrades aligned PDF paragraph blocks with AI academic Chinese translation
 * (`translationOrigin: "ai-aligned"`), caching in memory by
 * `${paperTitle ?? ""}::p${pageNumber}::${blocks.length}::${firstBlockHash}`,
 * respecting blind-review anonymization, and seamlessly returning offline
 * glossary-assisted blocks if `aiGenerate` is omitted, throws, or times out.
 */
export async function translateAlignedBlocksWithAIOrFallback(options: {
  blocks: readonly AlignedPdfParagraphBlock[];
  paperTitle?: string;
  aiGenerate?: (prompt: string) => Promise<string>;
  signal?: AbortSignal;
}): Promise<AlignedPdfParagraphBlock[]> {
  const { blocks, paperTitle, aiGenerate, signal } = options;
  if (!blocks || blocks.length === 0) {
    return [];
  }

  const blindState = getBlindReviewState();
  const pageNumber = sanitizePageNumber(blocks[0].pageNumber);
  const cacheKey = buildBilingualTranslationCacheKey({
    paperTitle,
    pageNumber,
    blockCount: blocks.length,
    firstBlockText: blocks[0].sourceText,
  });

  const cached = aiTranslationMemoryCache.get(cacheKey);
  if (
    cached &&
    !(cached.recordedUnderBlindReview && !blindState.enabled)
  ) {
    return cached.blocks.map((block) => applyBlindReviewToBlock(block, blindState));
  }

  const offlineFallbackBlocks = blocks.map((block) =>
    ensureOfflineBlockReady(block, blindState),
  );

  if (typeof aiGenerate !== "function" || signal?.aborted) {
    return offlineFallbackBlocks;
  }

  try {
    const prompt = buildAiBilingualPrompt({
      blocks,
      paperTitle,
      blindState,
    });
    const rawAiResponse = await runWithAbortAndTimeout(
      () => aiGenerate(prompt),
      signal,
    );
    const translationsByIndex = parseAiTranslationsMap(
      rawAiResponse,
      blocks.length,
    );

    if (translationsByIndex.size === 0) {
      return offlineFallbackBlocks;
    }

    const upgradedBlocks = blocks.map((baseBlock, idx) => {
      const aiZh = translationsByIndex.get(idx);
      const fallbackBlock = offlineFallbackBlocks[idx];
      if (!aiZh) {
        return fallbackBlock;
      }
      return applyBlindReviewToBlock(
        {
          ...fallbackBlock,
          translatedZhText: aiZh,
          translationOrigin: "ai-aligned",
        },
        blindState,
      );
    });

    if (aiTranslationMemoryCache.size >= MAX_TRANSLATION_CACHE_ENTRIES) {
      const oldestKey = aiTranslationMemoryCache.keys().next().value;
      if (typeof oldestKey === "string") {
        aiTranslationMemoryCache.delete(oldestKey);
      }
    }

    aiTranslationMemoryCache.set(cacheKey, {
      blocks: upgradedBlocks,
      recordedUnderBlindReview: blindState.enabled,
    });

    return upgradedBlocks;
  } catch {
    return offlineFallbackBlocks;
  }
}
