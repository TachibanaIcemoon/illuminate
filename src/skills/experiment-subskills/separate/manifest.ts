import type { SkillManifest } from "../../../shared/unified-skills/types";

export const separateManifest: SkillManifest = {
  id: "separate",
  name: "Separate",
  zhName: "薄层分析与柱层析纯化",
  description:
    "Pure-TypeScript SMILES polarity analyzer, clean-room TLC pixel computer-vision Rf detector, Snyder eluent recommender with applicability domain and +-Rf uncertainty bounds, and flash column chromatography planner.",
  category: "experiment-subskill",
  route: "/separate",
  workspace: "experiment",
  defaultSubpage: "separate",
  icon: "molecule",
  version: "2.0.0",
  status: "ready",
  commands: ["/separate"],
  children: [],
  capabilities: [
    "smiles-polarity-descriptors",
    "tlc-plate-rf-vision-analysis",
    "interactive-tlc-rf-calibration",
    "snyder-eluent-recommendation",
    "flash-column-gradient-planner",
    "separation-outcome-feedback",
  ],
  callableBy: ["user", "experiment", "optimization"],
  dependencies: [],
  quickPrompts: [
    "帮我设计 HMF 氧化制 DFF 粗产物（含残余 HMF 与 FFCA）的 TLC 展开剂与硅胶柱层析纯化梯度",
    "规划 250 mg 二苯甲酮光还原粗产物（二苯甲醇 + 二苯甲酮 + 苯频哪醇）的柱层析分离方案",
    "Buchwald 偶联芳胺粗产物过硅胶柱严重拖尾，给出防拖尾改性剂与洗脱梯度调整建议",
  ],
  inputSchema: {
    type: "object",
    title: "SeparationPlanRequest",
    description: "Structured purification & TLC/flash chromatography planning request.",
    properties: {
      projectId: { type: "string", description: "Target project ID." },
      experimentId: { type: "string", description: "Optional parent experiment ID." },
      title: { type: "string", description: "Purification plan title." },
      crudeMassMg: { type: "number", description: "Crude reaction mixture mass in mg." },
    },
  },
  outputSchema: {
    type: "object",
    title: "SeparationPlanPayload",
    description: "Complete SMILES polarity table, TLC Rf analysis, eluent recommendations, and flash column plan.",
    required: [
      "separationId",
      "projectId",
      "crudeMassMg",
      "compounds",
      "eluentRecommendations",
      "columnPlan",
    ],
  },
};
