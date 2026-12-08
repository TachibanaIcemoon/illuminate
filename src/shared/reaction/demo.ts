import { applyReactionCommand, newProject } from "./project.js";
import type { CreateProject, ReactionProject } from "./project.js";
import { createProjectInput } from "./project.js";
export { photoreactionProject, photoreactionTemplate } from "./photoreaction-bo.js";

export const demoTemplate: CreateProject = {
  name: "5-HMF → FFCA · 演示",
  isDemo: true,
  reaction: {
    name: "5-HMF → FFCA", reactants: "5-HMF", product: "FFCA", catalyst: "", oxidant: "",
    solvent: "用户指定", otherVariables: "合成数据用于校准、结果计算和图表演示。",
    goal: "评估目标产物含量、产率与下一轮条件覆盖",
  },
};

export const ffcaTemplate = {
  name: "FFCA · FA 内标",
  analyte: "FFCA",
  method: "internal" as const,
  internalStandard: "FA",
  toleranceMin: 0.05,
};

export function demoProject(input: CreateProject, at: string): ReactionProject {
  const project = newProject(createProjectInput.parse(input), at);
  const apply = (command: Parameters<typeof applyReactionCommand>[1]) => applyReactionCommand(project, command, at);
  apply({ type: "space", confirmRemoval: false, space: {
    reagents: [
      { code: "HMF", name: "5-HMF", category: "底物", formula: "C6H6O3", molarMass: 126.11, available: true, charge: { basis: "amountMmol", value: 0.1 }, notes: "演示计量" },
      { code: "WATER", name: "水", category: "溶剂", formula: "H2O", molarMass: 18.015, available: true, charge: { basis: "neatMl", value: 1 }, notes: "演示体积" },
      { code: "FFCA", name: "FFCA", category: "标准品", formula: "C6H4O4", molarMass: 140.09, available: true, notes: "" },
      { code: "FA", name: "FA", category: "内标标签", available: true, notes: "请按实验确认 FA 的具体化学身份。" },
    ],
    factors: [
      { key: "temperatureC", label: "温度（°C）", kind: "numeric", levels: [25, 35, 45] },
      { key: "timeMin", label: "时间（min）", kind: "numeric", levels: [15, 30, 45] },
    ],
    rules: [{ type: "feasibility", label: "演示排除条件", when: { temperatureC: 45, timeMin: 45 } }],
  } });
  apply({ type: "screen", request: { design: "cartesian", sampleSize: 12, repeats: 2 } });
  const screen = project.screenings[0];
  apply({ type: "batch", request: {
    name: "模拟批次 · 合成峰面积", source: "screening", sourceId: screen.id,
    keys: [screen.selected[0].key, screen.selected[4].key], repeats: 2,
    placement: "wells", fixedCodes: ["HMF", "WATER"], referenceMmol: 0.1,
    mode: "simulation", operator: "演示", protocol: "按编号登记模拟样品，使用合成峰面积演示定量。",
  } });
  const batch = project.batches[0];
  apply({ type: "approveBatch", batchId: batch.id, reviewer: "演示流程" });
  apply({ type: "startBatch", batchId: batch.id });
  apply({ type: "calibration", input: {
    ...ffcaTemplate, retentionMin: 4, internalRetentionMin: 2, source: "合成数据 · 仅用于演示",
    points: [0.25, 0.5, 0.75, 1].map((concentrationMm) => ({
      concentrationMm, area: 100 * concentrationMm + 5, internalConcentrationMm: 1, internalArea: 100,
    })),
  } });
  const curve = project.curves[0];
  for (const [index, condition] of batch.conditions.entries()) {
    apply({ type: "saveRecord", batchId: batch.id, conditionId: condition.id, record: {
      operator: "演示", actualCharges: [], observations: "软件模拟记录",
    } });
    apply({ type: "quantify", input: {
      conditionId: condition.id, raw: { kind: "manual", name: "合成峰面积 · 演示" },
      peaks: [{ retentionMin: 2, area: 100 }, { retentionMin: 4, area: [55, 57, 73, 74][index] }],
      product: { curveId: curve.id, internalConcentrationMm: 1 }, byproducts: [],
      initialSubstrateMmol: 0.1, reactionVolumeMl: 1, dilutionFactor: 100, productPerSubstrate: 1,
      samplePreparation: "演示：合成峰面积及体积、稀释输入",
    } });
  }
  apply({ type: "finishBatch", batchId: batch.id });
  return project;
}
