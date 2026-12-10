import type { SkillManifest } from "../../../shared/unified-skills/types";

export const structureManifest: SkillManifest = {
  id: "structure",
  name: "Structure",
  zhName: "分子结构与轨迹",
  description:
    "分析分子结构与分子动力学轨迹，计算 RMSD、回转半径、配位数及距离/角度集体变量。",
  category: "data",
  route: "/structure",
  workspace: "molecules",
  icon: "molecule",
  version: "1.0.0",
  status: "ready",
  commands: ["/structure"],
  hiddenAliases: [
    {
      alias: "/molecule",
      note: "Backward-compatible alias redirecting /molecule to /structure.",
    },
    {
      alias: "molecule",
      note: "Backward-compatible id alias redirecting molecule to structure.",
    },
    {
      alias: "molecules",
      note: "Workspace id alias resolving molecules to structure.",
    },
  ],
  children: [],
  capabilities: [
    "molecular-structure-inspection",
    "trajectory-rmsd-rg",
    "collective-variables-distance-angle-dihedral",
    "coordination-number-tracking",
  ],
  callableBy: ["user", "experiment"],
  quickPrompts: [
    "计算当前结构或轨迹的 RMSD 与回转半径变化",
    "测量指定原子编号之间的距离、键角或二面角",
    "统计轨迹中目标配位原子的配位数随帧变化",
    "读取当前分子结构的原子坐标摘要与帧数信息",
  ],
};
