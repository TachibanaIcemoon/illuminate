import { optimizeReaction, type Observation } from "../../shared/reaction/optimizer";
import { conditionKey } from "../../shared/reaction/space";
import type { HplcResult } from "../../shared/hplc/types";
import type { StudyMatrix } from "./studyRoute";

export function targetIn(goal: string): string | undefined {
  const explicit = [...goal.matchAll(/(?:目标(?:产物)?\s*(?:是|为|设为|改为|更改为|[:：])|目标产物(?=\s+[A-Za-z])|优先(?:生成|考虑)|希望得到|转化为|氧化为|target(?: product)?(?: is)?\s+|→|->)\s*([A-Za-z0-9][A-Za-z0-9.+()-]{0,40}|[\u4e00-\u9fff]{2,20})/gi)];
  return explicit.at(-1)?.[1].replace(/的(?:文献|论文|研究|反应|方案).*$/, "").replace(/[.]$/, "");
}

function safeRows(matrix: StudyMatrix) {
  if (!matrix.columns.length || matrix.columns.length > 4 || matrix.rows.length > 16) return false;
  return matrix.rows.every(row => row.settings.length === matrix.columns.length &&
    row.settings.every(value => value.trim() && Number.isFinite(Number(value))));
}

/** Only model one explicitly approved grid with an exact one-to-one sample map. */
export function nextConditions(
  matrix: StudyMatrix, rows: HplcResult[], target: string, dual: boolean,
): { instructions: string[]; fitted: boolean } | undefined {
  if (!safeRows(matrix) || rows.length !== matrix.rows.length || new Set(rows.map(r => r.sample.trim())).size !== rows.length) return;
  const observations: Observation[] = [];
  for (const run of matrix.rows) {
    const sample = rows.find(r => r.sample.trim() === run.id);
    if (!sample || sample.excluded) return;
    const matches = sample.measurements.filter(m => m.compound.trim().toLowerCase() === target.toLowerCase() &&
      m.role === "product" && m.state === "matched");
    if (matches.length !== 1) return;
    const { yieldPct, selectivityPct } = matches[0];
    if (!Number.isFinite(yieldPct) || yieldPct! < 0 || yieldPct! > 100) return;
    if (dual && (!Number.isFinite(selectivityPct) || selectivityPct! < 0 || selectivityPct! > 100)) return;
    observations.push({ id: sample.id, condition: Object.fromEntries(run.settings.map((value,i) => ["x"+i, Number(value)])),
      metrics: { yieldPct, selectivityPct } });
  }
  const seen = new Set(observations.map(o => conditionKey(o.condition)));
  if (seen.size !== observations.length || seen.size < 2) return;
  const grid = matrix.columns.reduce<Record<string, number>[]>((points, _, index) => {
    const key = "x"+index;
    const levels = observations.map(o => Number(o.condition[key]));
    const lo = Math.min(...levels), hi = Math.max(...levels);
    return points.flatMap(point => [lo, (lo+hi)/2, hi].map(value => ({...point, [key]:value})));
  }, [{}]);
  const available = grid.map(values => ({ key: conditionKey(values), values })).filter(c => !seen.has(c.key));
  if (!available.length) return;
  const result = optimizeReaction({
    count: Math.min(2, available.length),
    objectives: dual ? [
      {metric:"yieldPct", direction:"maximize", weight:1},
      {metric:"selectivityPct", direction:"maximize", weight:1},
    ] : [{metric:"yieldPct", direction:"maximize", weight:1}],
  }, available, observations);
  const fitted = result.strategy === "matern-ei";
  const label = dual ? "产率与选择性等权" : "产率优先";
  return {
    fitted,
    instructions: [
      (fitted ? "根据 " + result.modelConditions + " 组实测条件，按 " + target + " " + label + "计算贝叶斯候选。"
        : "有效条件数或响应差异不足以拟合模型。以下仅补充设计空间中的未测点。") +
      "所有候选均待人工核对，未执行。",
      ...result.recommendations.map((item,i) => "候选 " + (i+1) + " · " + matrix.columns.map((column,j) =>
        column + " " + Number(Number(item.values["x"+j]).toPrecision(8))).join("，")),
    ],
  };
}
