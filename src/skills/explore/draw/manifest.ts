import type { SkillManifest } from "../../../shared/unified-skills/types";

export const drawManifest: SkillManifest = {
  id: "draw",
  name: "Draw",
  zhName: "二维化学绘图",
  description:
    "绘制分子结构与化学反应式，支持 SMILES 互转与 ChemDraw 图稿导入导出。",
  category: "explore",
  route: "/draw",
  workspace: "drawing",
  icon: "drawing",
  version: "1.0.0",
  status: "ready",
  commands: ["/draw"],
  children: [],
  capabilities: [
    "molecule-sketching",
    "reaction-scheme-drawing",
    "smiles-generation",
    "cdx-cdxml-import-export",
  ],
  callableBy: ["user", "experiment"],
  quickPrompts: [
    "绘制二苯甲酮光还原生成二苯甲醇的反应式",
    "根据 SMILES 绘制目标分子结构并保存到当前项目",
    "列出当前项目已保存的二维化学结构图稿",
    "检查当前分子图稿中的官能团与结构信息",
  ],
};
