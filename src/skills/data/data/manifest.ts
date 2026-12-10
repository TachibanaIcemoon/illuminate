import type { SkillManifest } from "../../../shared/unified-skills/types";

export const dataManifest: SkillManifest = {
  id: "data",
  name: "Data",
  zhName: "统计与回归分析",
  description:
    "对实验与计算数据表执行描述统计汇总、OLS 线性回归拟合与分布分箱分析。",
  category: "data",
  route: "/data",
  workspace: "analysis",
  icon: "chart",
  version: "1.0.0",
  status: "ready",
  commands: ["/data"],
  children: [],
  capabilities: [
    "descriptive-statistics",
    "linear-regression",
    "distribution-histogram",
    "tabular-dataset-inspection",
  ],
  callableBy: ["user", "experiment", "optimization"],
  quickPrompts: [
    "统计当前数据表各列的均值、标准差与极值",
    "对选定自变量与因变量执行线性回归拟合",
    "计算指定数据列的数值分布与分箱统计",
    "列出当前项目中的所有数据表资源",
  ],
};
