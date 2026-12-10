import type { SkillManifest } from "../../../shared/unified-skills/types";

export const wavefunctionManifest: SkillManifest = {
  id: "wavefunction",
  name: "Wavefunction",
  zhName: "三维波函数与体数据",
  description:
    "读取三维波函数、电荷密度与静电势体数据网格，计算平面平均、空间极值与体积分。",
  category: "data",
  route: "/wavefunction",
  workspace: "wavefunction",
  icon: "wave",
  version: "1.0.0",
  status: "ready",
  commands: ["/wavefunction"],
  children: [],
  capabilities: [
    "volumetric-grid-inspection",
    "planar-average-profile",
    "spatial-extrema-integration",
    "isosurface-field-analysis",
  ],
  callableBy: ["user", "experiment"],
  quickPrompts: [
    "计算当前三维场网格沿 Z 轴的平面平均与总积分",
    "读取当前波函数/体数据的网格极值与空间维度",
    "比较不同轴向上的电荷密度或势能平面平均分布",
    "列出当前项目已保存的波函数与体数据文件",
  ],
};
