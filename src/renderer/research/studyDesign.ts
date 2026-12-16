import { pilotRows, hmfVersion } from "./hmfPilot";
import type { HplcBatch } from "../../shared/hplc/types";
import type { DesignFactor } from "../../shared/unified-skills/types";
import type { StudyMatrix, StudyRecord } from "./studyRoute";
import { nextConditions, targetIn } from "./studyOptimization";

/** Whitelist ranges stated by the researcher. The general design parser can inject demo presets. */
export function statedFactors(goal: string): DesignFactor[] {
  const factors = new Map<string, DesignFactor>();
  const text = goal.normalize("NFKC").replace(/[−–—~～]/g, "-")
    .replace(/(\d)\s*度(?!角)/g, "$1°C")
    .replace(/(\d+(?:\.\d+)?)\s*(?:h|小时)\s*(?:-|到|至)\s*(\d+(?:\.\d+)?)\s*(?:min\b|分钟)/gi, (_,low,high)=>Number(low)*60+"-"+high+" min")
    .replace(/(\d+(?:\.\d+)?)\s*(?:min\b|分钟)\s*(?:-|到|至)\s*(\d+(?:\.\d+)?)\s*(?:h\b|小时)/gi, (_,low,high)=>low+"-"+Number(high)*60+" min");
  const matches = text.matchAll(/(-?\d+(?:\.\d+)?)\s*(?:°C|h|min|小时|分钟|mol\s*%|nm)?\s*(?:-|到|至|to)\s*(-?\d+(?:\.\d+)?)\s*(°\s*C|摄氏度|小时|分钟|min(?:utes?)?\b|h(?:ours?|rs?)?\b|mol\s*%|nm\b)/gi);
  for (const m of matches) {
    const min = Number(m[1]), max = Number(m[2]);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) continue;
    const unit = m[3].toLowerCase();
    const temperature = /°|摄氏度/.test(unit);
    const loading = /mol/.test(unit);
    const wave = unit === "nm";
    if (!temperature && min < 0) continue;
    if (loading && !/催化剂|催化量|catalyst/i.test(text.slice(Math.max(0, m.index! - 12), m.index))) continue;
    const key = temperature ? "temperature" : loading ? "loading" : wave ? "wavelength" : "time";
    factors.set(key, {
      key, label: temperature ? "温度" : loading ? "催化剂用量" : wave ? "波长" : "时间",
      kind: "continuous", min, max, numLevels: 2,
      unit: temperature ? "°C" : loading ? "mol%" : wave ? "nm" : /min|分钟/.test(unit) ? "min" : "h",
    });
  }
  return [...factors.values()];
}

export async function studyMatrix(goal: string, projectId: string): Promise<StudyMatrix | undefined> {
  const factors = statedFactors(goal);
  if (!factors.length) return;
  const runCountMatch =
    /(?:设置|设计|安排|开展|进行|拟设|共|总共|设立|做)\s*(\d{1,2})\s*组(?:反应|实验|条件|平行|筛选)?/i.exec(goal) ??
    /(\d{1,2})\s*组(?:初筛|初步探索|首轮|探索|筛选)?(?:反应|实验)/i.exec(goal);
  const explicitRuns = runCountMatch ? Math.min(32, Math.max(2, Number(runCountMatch[1]))) : undefined;
  const { generateDesignPlan } = await import("../../shared/unified-skills/doe-engine");
  const plan = generateDesignPlan({
    projectId,
    title: "首轮条件筛选",
    method: explicitRuns ? "latin_hypercube" : "full_factorial",
    sampleCount: explicitRuns,
    factors,
    fixedConditions: [],
    reagents: [],
    centerPoints: 0,
    replicates: 1,
    randomize: false,
  });
  // Only the explicitly bounded factor grid belongs in the preview. Never take default volumes or reagents.
  return {
    columns: factors.map(f => f.label + " (" + f.unit + ")"),
    rows: plan.rows.map((r, i) => ({ id: "R1-" + String(i+1).padStart(2, "0"),
      settings: factors.map(f => String(r.factorValues[f.key])) })),
  };
}

export function starterSteps(goal: string, matrix?: StudyMatrix): string[] {
  const hmf = /羟甲基糠醛|\bHMF\b|hydroxymethylfurfural/i.test(goal);
  const target = targetIn(goal);
  const controls = [
    ...(/铜|\bCu\b|copper/i.test(goal) ? ["无铜"] : []),
    ...(/ABNO/i.test(goal) ? ["无 ABNO"] : []),
  ];
  return [
    target ? "以 " + target + " 为目标。分别考察底物转化率、目标产率和选择性，检查竞争路径与物料衡算。"
      : hmf ? "明确目标产物。分开记录 HMF 消耗和各产物形成，先核对目标是 DFF、其他中间体，还是 FDCA。"
      : "明确研究问题。写出目标产物、可能的竞争路径和首要评价指标，列出可推翻假设的观察。",
    "核对文献。逐篇区分同底物、同催化体系的直接证据与类似体系的线索，回查正文与补充材料。",
    hmf ? "建立分析方法。用空白、单标和混标核对 HMF、DFF、HMFCA、FFCA 和 FDCA 的分离与校准范围。"
      : "确定分析方法。用空白、标准品和重复样验证定性、定量范围与测量重复性。",
    "设置对照。以完整体系为基线，另设" + (controls.length ? controls.join("、") + "对照" : "空白和撤去关键组分的对照") + "，保持其他条件一致。",
    matrix ? "在人工核对范围后，按下方 " + matrix.rows.length + " 组组合进行首轮筛选，另排独立重复和对照，逐个记录样品编号。"
      : "先确认可用设备和允许的变量范围，再生成条件表。首轮保留基线与独立重复，给每组分配唯一样品编号。",
    "回填与复核。导入 HPLC 报告，核对样品对应、校准和物料衡算。确认重复性后再比较产率与选择性，决定下一轮。",
  ];
}

export function reviewBatch(batch: HplcBatch, prior?: StudyRecord, instruction = "") {
  const matrix = prior?.matrix;
  let fitted = false;
  const rows = batch.analysis.results;
  const badFiles = new Set(batch.reports.filter(r => r.mismatched).map(r => r.fileID));
  const warnings = [...batch.importWarnings, ...batch.analysis.warnings];
  const excluded = rows.filter(r => r.excluded || badFiles.has(r.fileID)).length;
  const valid = rows.filter(r => !r.excluded && !badFiles.has(r.fileID));
  const products = new Map<string, Array<{ name: string; value: number }>>();
  const quantified = new Set<string>();
  let flagged = 0;
  for (const row of valid) {
    for (const m of row.measurements) {
      if (m.role !== "product" || m.state !== "matched" || m.yieldPct === undefined) continue;
      if (!Number.isFinite(m.yieldPct) || m.yieldPct < 0 || m.yieldPct > 100) { flagged++; continue; }
      const group = products.get(m.compound) ?? [];
      group.push({ name: row.sample, value: m.yieldPct });
      products.set(m.compound, group);
      quantified.add(row.id);
    }
  }
  const notices = ["仅使用当前批次核对。峰面积不作为产率。"];
  const pending: string[] = [];
  const steps: string[] = [];
  const matched = matrix ? valid.filter(row => matrix.rows.some(r => r.id === row.sample.trim())) : [];
  if (matrix) notices.push("按样品编号与首轮条件表匹配 " + matched.length + " 条，共 " + matrix.rows.length + " 组计划条件。");
  if (excluded) notices.push("排除 " + excluded + " 个已剔除或编号冲突的样品。");
  if (flagged || warnings.length || excluded) {
    pending.push("先处理 " + warnings.length + " 条导入或分析提示、" + flagged + " 个范围异常值及被排除样品，再做条件比较。");
    steps.push(...warnings.slice(0, 3).map(w => w.reason + " " + w.action));
  }
  if (prior?.pilot === hmfVersion && !matrix) {
    const expected = pilotRows.filter(r => !r.id.includes("-SOL-"));
    const observed = new Set(valid.map(r => r.sample.trim().toUpperCase()));
    const matchedCount = expected.filter(r => observed.has(r.id)).length;
    notices.push("本批次按分瓶表核对了 " + matchedCount + " 个编号，乙腈挥发空白只称重。");
    for (const block of ["A", "B"]) {
      const planned = expected.filter(r => r.block === block);
      const here = planned.filter(r => observed.has(r.id));
      if (!here.length) continue;
      const missing = planned.filter(r => !observed.has(r.id)).map(r=>r.id);
      if (missing.length) pending.push(block + " 批尚未匹配 " + missing.join("、") + "。");
      const values = here.flatMap(r => {
        const samples = valid.filter(v => v.sample.trim().toUpperCase() === r.id);
        if (samples.length !== 1 || r.id.includes("-MAT-")) return [];
        const dff = samples[0].measurements.find(m => m.state === "matched" && m.role === "product" && /^DFF$/i.test(m.compound.trim()));
        return dff && dff.yieldPct !== undefined && dff.yieldPct >= 0 && dff.yieldPct <= 100
          ? [r.id + " " + dff.yieldPct.toFixed(2) + "%"] : [];
      });
      if (values.length) steps.push("DFF 表观产率（未扣除 t₀） · " + values.join("，"));
    }
    if (!matchedCount) pending.push("按移液表逐一核对样品编号，例如 A-FULL-015、A-NCU-120。");
    if (!quantified.size) pending.push("请核对 DFF 标准曲线、稀释倍数和初始投料量。峰面积不能替代产率。");
    steps.push("检查 t₀、基质空白、120 min 对照与两批重复。如早期达峰，补做同时点对照。空白与缺组分对照不进入优化模型。");
    return { summary: "已按 HMF 分瓶方案核对「" + batch.name + "」，匹配 " + matchedCount + " 个样品编号。", steps, notices, pending };
  }
  if (!quantified.size) {
    pending.push("请核对产物标准曲线、稀释倍数和初始投料量。");
    steps.push("核实峰归属和外标定量，再用标准品或重复样复测。当前不能按产率筛选条件。");
  } else {
    for (const [name, values] of [...products.entries()].slice(0, 5)) {
      const high = values.reduce((a,b) => a.value > b.value ? a : b);
      steps.push(name + " 有 " + values.length + " 条产率记录，" + high.name + " 的表观产率为 " + high.value.toFixed(2) + "%。");
    }
    if (!matrix || matched.length !== matrix.rows.length || new Set(matched.map(r=>r.sample.trim())).size !== matrix.rows.length)
      pending.push("按样品编号补全条件与实测值的对应关系，避免跨批次误配。");
    const target = targetIn((prior?.goal ?? "") + "\n" + instruction);
    if (!target) pending.push("请指明目标产物，名称需与定量表一致。");
    if (matrix && !prior?.saved) pending.push("请先确认并保存与本批次对应的条件表。");
    if (!pending.length && matrix && target) {
      const both = /选择性.{0,8}(?:产率|收率)|(?:产率|收率).{0,8}选择性|多目标/.test(instruction + " " + prior?.goal);
      const next = nextConditions(matrix, valid, target, both);
      if (next) {
        fitted = next.fitted;
        steps.push(...next.instructions);
      } else pending.push("请核对目标产物、样品对应关系和每组有效的" + (both ? "产率及选择性" : "产率") + "。");
    }
    steps.push(pending.length ? "完成上述复核后再决定下一轮，暂不推荐最优点。"
      : "复验高产率样品与基线，核对选择性和误差后再缩小变量范围。");
  }
  return {
    summary: "「" + batch.name + "」共有 " + batch.reports.length + " 份报告，" +
      quantified.size + " 个样品有可列出的产物产率。" + (fitted ? "已拟合本地模型，候选仍需审核。" : "未拟合优化模型。"),
    steps, notices, pending,
  };
}
