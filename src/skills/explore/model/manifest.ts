import type { SkillManifest } from "../../../shared/unified-skills/types";

export const modelManifest: SkillManifest = {
  id: "model",
  name: "Model",
  zhName: "三维原子建模",
  description: "三维原子与晶体建模、空间群对称性分析及键长键角几何测量。",
  category: "explore",
  route: "/model",
  workspace: "modeling",
  icon: "cube",
  version: "1.0.0",
  status: "ready",
  commands: ["/model"],
  children: [],
  capabilities: [
    "3d-atomic-modeling",
    "crystal-symmetry-analysis",
    "bond-geometry-measurement",
    "surface-supercell-builder",
  ],
  callableBy: ["user", "experiment"],
  quickPrompts: [
    "检查当前三维原子模型的组成、晶胞与对称性",
    "测量当前三维模型中关键原子对的键长与键角",
    "列出当前项目中的三维结构模型与支持的计算操作",
    "分析当前晶体或分子模型的关键几何位点",
  ],
};
