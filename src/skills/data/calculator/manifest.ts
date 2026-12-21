import type { SkillManifest } from "../../../shared/unified-skills/types";

export const calculatorManifest = {
  id: "calculator",
  name: "Calculator",
  zhName: "图形计算器",
  category: "data",
  workspace: "calculator",
  icon: "calculator",
  route: "/calculator",
  commands: ["/calculator", "/calc"],
  version: "1.0.0",
  status: "ready",
  children: [],
  description: "科学计算、函数绘图、方程求解、微积分、数理方程、矩阵运算与数据拟合。",
  capabilities: [
    "evaluate-expression",
    "graph-functions",
    "solve-equations",
    "math-models",
    "matrix",
    "ode",
    "overlay-data",
  ],
  callableBy: ["user", "experiment", "optimization"],
  quickPrompts: [
    "在同一张图画 y=a sin(x)+b 和 y=cos(x)，给 a、b 加滑块",
    "解 x²−5x+6=0，并在图上标出根",
    "画 y=x³−3x，标出 x=1.5 处的切线",
    "打开一维热传导示例，时间设为 1 秒",
  ],
} satisfies SkillManifest;
