import { z } from "zod";
import type { AIGenerateMessage } from "../../shared/ipc";
import { MIN_OPTIMIZATION_CONDITIONS, type Metric } from "../../shared/reaction/optimizer";
import { previewProjectRound, type ReactionProject } from "../../shared/reaction/project";

const line = z.string().trim().min(1).max(240);
export const exploratoryDraftSchema = z.strictObject({
  target: line,
  conditions: z.array(z.strictObject({
    factor: line, setting: line, basis: z.enum(["given", "hypothesis", "unknown"]),
  })).min(1).max(14),
  controls: z.array(line).max(6),
  measurements: z.array(line).min(1).max(6),
  next: line,
});

export type ExploratoryDraft = z.infer<typeof exploratoryDraftSchema>;
export type ProjectRound = ReturnType<typeof previewProjectRound>;

const reactionSubject = /反应|催化|氧化|还原|偶联|配体|底物|HMF|UPLC|reaction|oxidation|cataly/i;
const researchIntent = /研究|调研|初探|首轮|下一轮|筛选|候选|条件|设计|优化|对照|起步|计划|screen|explor|optimiz|condition|next round|design/i;

export function shouldPlanReaction(topic: string, hasReactionContext: boolean): boolean {
  if (/(?:仅|只)查文献|(?:不要|无需|不用)(?:给出?|推荐|生成|做)(?:任何)?(?:实验方案|候选|初探|优化)/.test(topic)) return false;
  return (hasReactionContext || reactionSubject.test(topic)) && researchIntent.test(topic);
}

export const reactionPlanningPrompt = [
  "即使文献未命中、被限流或未核实，也要给出一组明确基线、各对照和测定指标，再说明如何回填实测并比较下一轮。",
  "区分用户给出的条件、待审核的探索假设和待确认的设置。目标产物未指定时，各阶段均标记待确认，不能替用户把 DFF、FFCA 等其中一种设为目标。",
  "没有预先计算的候选时，根据用户列出的组分起草一组条件，覆盖具体试剂、投料配比、浓度、温度、时间和氧化剂。能从已知信息合理提出起始值时给具体建议并标为待审核假设，缺乏依据或受装置约束的参数逐项标明待确认。",
  "比较仅使用已有实测指标，点明示例或用户口述与已保存实测之间的区别。按已有数据推荐下一轮，阶段性最佳仅指已测试条件。",
].join("\n");

export const draftResponsePrompt =
  '实验设计角色在没有已计算候选时提交一组完整基线，并在 JSON 对象中给出 explorationDraft：{"target":"用户指定的目标或待确认","conditions":[{"factor":"条件项","setting":"具体设置或待确认的参数","basis":"given|hypothesis|unknown"}],"controls":["基线去掉哪一个组分"],"measurements":["每组要回填的实测指标"],"next":"根据首轮的什么结果选择下一轮要改变的变量"}。只在实验设计阶段填写这个字段。';

const metricLabels: Record<Metric, string> = {
  yieldPct: "目标产物产率", selectivityPct: "目标产物选择性", conversionPct: "底物转化率",
  durationMin: "反应时间", cost: "成本",
};

export function planProjectRound(project: ReactionProject, topic: string): ProjectRound {
  const intent = topic + "\n" + project.reaction.goal;
  const metric = /缩短.*时间|minimi[sz]e.*time/i.test(intent) ? "durationMin"
    : /降低.*成本|minimi[sz]e.*cost/i.test(intent) ? "cost"
    : /选择性|selectivity/i.test(intent) && !/产率|收率|yield/i.test(intent) ? "selectivityPct"
    : /转化率|conversion/i.test(intent) && !/产率|收率|yield/i.test(intent) ? "conversionPct" : "yieldPct";
  return previewProjectRound(project, {
    count: 4,
    objectives: [{ metric, direction: metric === "durationMin" || metric === "cost" ? "minimize" : "maximize", weight: 1 }],
  });
}

const cell = (text: string | number | undefined) => String(text ?? "待确认").replace(/\|/g, "｜").replace(/\s+/g, " ").trim();

export function formatProjectRound(project: ReactionProject, round: ProjectRound): string {
  const explore = round.strategy === "initial-exploration";
  const steps = [
    "### " + (explore ? "初探条件" : "下一轮候选") + "（待审核）",
    "候选来自" + (round.source === "saved-screening" ? "项目已保存的筛选条件。" : "当前化学空间的临时筛选。") +
      (round.design === "oneFactor" ? " 本轮为单因素候选。" : ""),
    "本轮目标为" + round.input.objectives.map(({ metric, direction }) =>
      (direction === "maximize" ? "提高" : "降低") + metricLabels[metric]).join("、") +
      (round.input.analyte ? "（" + round.input.analyte + "）" : "") + "。有效实测条件 " + round.trainingConditions + " 组。",
    explore
      ? "当前优先覆盖候选空间。积累至少 " + MIN_OPTIMIZATION_CONDITIONS + " 组可比较、结果有变化的实测条件后，按项目数据排序。"
      : "本轮使用 Matérn GP 与期望改进排序，候选条件在确认后再实验。",
  ];
  if (project.isDemo) steps.push("当前为演示项目。模拟记录不计入有效实测条件。");
  const factors = project.space.factors;
  const names = new Map(project.space.reagents.map(({ code, name }) => [code, name]));
  const columns = ["组别", ...factors.map(({ label }) => cell(label))];
  steps.push(
    "",
    "| " + columns.join(" | ") + " |",
    "| " + columns.map(() => "---").join(" | ") + " |",
    ...round.recommendations.map(({ values }, index) => "| " + [index + 1, ...factors.map(({ key }) => {
      const value = values[key];
      return cell(typeof value === "string" ? names.get(value) ?? value : value);
    })].join(" | ") + " |"),
    "",
    "完成一小批后，在 **反应项目 → 批次执行 / UPLC** 记录实际条件和同口径的测定结果。再问我「根据新增实测推荐下一轮」。",
  );
  return steps.join("\n");
}

function suppliedComponents(text: string): string[] {
  const marker = text.match(/(?:候选[^\n：:]{0,14}(?:组分|试剂|条件)|已知(?:组分|条件)|试剂清单)(?:涉及|包括|为|如下)?\s*[：:]/);
  if (!marker || marker.index === undefined) return [];
  return text.slice(marker.index + marker[0].length)
    .split(/\r?\n|；|;|、/)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.、])\s*/, "").trim())
    .filter((line) => line.length > 0 && line.length <= 100 && !/[？?。]/.test(line))
    .slice(0, 10);
}

function userInputs(topic: string, history: AIGenerateMessage[]) {
  return [topic, ...history.filter((item) => item.role === "user").toReversed().map((item) => item.content)];
}

function confirmedTarget(topic: string, history: AIGenerateMessage[], project?: ReactionProject): string | undefined {
  const recorded = project?.reaction.product.trim();
  if (recorded) return recorded;
  for (const text of userInputs(topic, history)) {
    const stated = text.match(/(?:目标(?:产物)?|target product)\s*(?:[:：]|是|为)\s*([^\n。；;，,？?]{1,80})/i) ??
      text.match(/以\s*([^\n。；;，,？?]{1,80}?)\s*(?:作为|为)\s*(?:目标产物|目标)/);
    if (stated?.[1].trim()) return stated[1].trim();
  }
}

export function verifyDraftTarget(
  draft: ExploratoryDraft, topic: string, history: AIGenerateMessage[], project?: ReactionProject,
): ExploratoryDraft {
  return { ...draft, target: confirmedTarget(topic, history, project) ?? "目标产物待确认。" };
}

export function fallbackExploratoryDraft(topic: string, history: AIGenerateMessage[], project?: ReactionProject): ExploratoryDraft {
  const components = userInputs(topic, history).map(suppliedComponents).find((items) => items.length > 0) ?? [];
  const base = project?.reaction;
  const recorded = base ? [
    ["底物", base.reactants], ["催化剂", base.catalyst], ["溶剂", base.solvent], ["氧化剂", base.oxidant],
    ["温度", base.temperatureC === undefined ? "" : base.temperatureC + " °C"],
    ["时间", base.durationMin === undefined ? "" : base.durationMin + " min"],
  ].filter(([, setting]) => setting.trim()).map(([factor, setting]) => ({ factor, setting, basis: "given" as const })) : [];
  const controls = [
    ...(components.some((value) => /铜盐|\bCu\b/i.test(value))
      ? ["做一组无铜对照，其余条件与基线一致。"] : []),
    ...(components.some((value) => /\bABNO\b/i.test(value))
      ? ["另做一组无 ABNO 对照，其余条件与基线一致。"] : []),
  ];
  return {
    target: confirmedTarget(topic, history, project) ?? "目标产物待确认。",
    conditions: [
      ...(components.length
        ? [{ factor: "基线组分", setting: components.join("、"), basis: "given" as const }]
        : recorded),
      { factor: "投料配比与浓度", setting: "确认具体试剂及初始投料，基线与各对照使用同一底物浓度。", basis: "unknown" },
      { factor: "温度、气氛与取样时间", setting: "在已确认的装置范围选定一组设置，各组使用同一取样时间。", basis: "unknown" },
    ],
    controls: controls.length ? controls : ["设一组空白或去掉一个关键催化组分的对照，其他条件与基线一致。"],
    measurements: ["记录初始投料、实际条件、转化率和各已标定产物的产率或选择性。"],
    next: "用同一测定口径比较基线和对照。固定其他条件，逐轮改变一个已确认变量。把条件和结果回填到反应项目后，再推荐下一轮。",
  };
}

export function formatExploratoryDraft(draft: ExploratoryDraft): string {
  const labels = { given: "用户给定", hypothesis: "待审核假设", unknown: "待确认" } as const;
  return [
    "### 首轮初探方案（待审核）",
    "**目标** " + draft.target,
    "",
    "| 条件项 | 起点 | 依据 |",
    "| --- | --- | --- |",
    ...draft.conditions.map(({ factor, setting, basis }) => "| " + [cell(factor), cell(setting), labels[basis]].join(" | ") + " |"),
    "",
    ...draft.controls.map((control) => "- " + control),
    ...draft.measurements.map((measurement) => "- " + measurement),
    "",
    draft.next,
    "",
    "想让软件按实测排序时，用 `/reaction` 打开反应项目，录入允许的变量范围与每批测量，再在对话的 **资料 → 来源** 绑定该项目。",
  ].join("\n");
}
