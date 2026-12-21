import { describe, expect, it } from "vitest";
import { mathIntent } from "./intent";
import { executeCalculator, propose } from "./tool";
import { blank } from "./document";
import { evaluateSheet } from "./evaluate";

const bound = { kind: "calculator" as const, sourceID: "id", namespace: "calculator", title: "图" };
const args = (text: string, update = false) => {
  const call = mathIntent(text, update ? bound : undefined);
  expect(call?.tool, text).toBe("calculate_math");
  return call!.arguments as Parameters<typeof propose>[1];
};
describe("math intent and immutable plans", () => {
  it("creates and locally edits a two-curve plot in Chinese", () => {
    const q = "在同一张图画 y=a sin(x)+b 和 y=cos(x)，给 a、b 加滑块";
    const req = args(q);
    expect(req).toMatchObject({ action: "plot", expressions: ["y=a sin(x)+b", "y=cos(x)"] });
    const doc = propose(blank("p"), req, q),
      sheet = evaluateSheet(doc);
    expect(sheet.parameterNames).toEqual(["a", "b"]);
    const next = propose(doc, args("只把第二条改成 cos(2x)，保留第一条", true), "");
    expect(next.id).toBe(doc.id);
    expect(next.formulas[0]).toBe(doc.formulas[0]);
    expect(evaluateSheet(next).curves[1]?.evaluate(Math.PI / 2)).toBeCloseTo(-1, 9);
    expect(propose(next, args("把 a 改成 2", true), "").parameters.a?.value).toBe(2);
    expect(() => propose(doc, { action: "update", expressions: ["sin(x)"] }, "")).toThrow("序号");
  });
  it.each([
    ["解 x²−5x+6=0，并在图上标出根", "solve", ["x^2-5x+6=0"]],
    ["联立 2x+y=5 和 x−y=1", "solve", ["2x+y=5", "x-y=1"]],
    ["帮我在 [0,1] 上解 cos(x)=x", "solve", ["cos(x)=x"]],
    ["计算 √9+2^3", "evaluate", ["√9+2^3"]],
    ["sqrt(2)^2+sin(pi/2)", "evaluate", ["sqrt(2)^2+sin(pi/2)"]],
    ["画 y=x³−3x，标出 x=1.5 处的切线", "slope", ["y=x^3-3x"]],
    ["只画 sin(x)", "plot", ["sin(x)"]],
    ["从 0 到 π 积分 sin(x)", "integral", ["sin(x)"]],
    ["请帮我求 sin(x) 在 [0,π] 上的定积分", "integral", ["sin(x)"]],
    ["角度制下计算 sin(30)", "evaluate", ["sin(30)"]],
    ["画 x = 2 和 y=sin(x)", "plot", ["x = 2", "y=sin(x)"]],
  ] as [string, string, string[]][])("routes %s", (q, action, expressions) => {
    const call = args(q);
    expect(call).toMatchObject({ action, expressions });
    expect(evaluateSheet(propose(blank("p"), call, q)).error).toBeUndefined();
  });
  it("uses explicit examples and asks for missing scientific conditions", () => {
    const q = "打开一维热传导示例，时间设为 1 秒";
    const doc = propose(blank("p"), args(q), q);
    expect(doc.model).toBe("heat");
    expect(evaluateSheet(doc).curves[0]?.evaluate(0.5)).toBeCloseTo(0.37270784, 7);
    expect(() => propose(blank("p"), args("解一维热传导方程"), "解一维热传导方程")).toThrow("初始");
    expect(() =>
      propose(blank("p"), { action: "model", model: "heat", example: true }, "计算热传导"),
    ).toThrow("初始");
  });
  it.each(["两端取10", "两端为0.1", "两端分别为0和10", "初值为sin(πx) + sin(2πx)", "初值 x(1-x)", "外力为1"])(
    "rejects incompatible data even in a demo: %s",
    (statement) => {
      const s = "打开一维热传导示例，" + statement;
      expect(() => propose(blank("p"), args(s), s)).toThrow("两端取零");
    },
  );
  it("requires zero initial velocity and preserves a single-mode wave", () => {
    const q = "解弦振动，长度为1 m，两端固定，初始位移为2 sin(2πx)，初速度为0，波速1 m/s，时间为1秒";
    const doc = propose(blank("p"), args(q), q);
    expect(doc.model).toBe("wave");
    expect(doc.parameters.n?.value).toBe(2);
    expect(doc.parameters.a?.value).toBe(2);
    const moving = q.replace("初速度为0", "初速度为10");
    expect(() => propose(blank("p"), args(moving), moving)).toThrow("初速度");
  });
  it("targets styles by row without changing formulas and settings", () => {
    const q = "画 y=a sin(x) 和 y=cos(x)";
    const doc = propose(blank("p"), args(q), q);
    const styled = propose(doc, args("把第二条曲线改成橙色实线", true), "");
    expect(styled.formulas[0]).toBe(doc.formulas[0]);
    expect(styled.formulas[1]).toMatchObject({ color: "#c46115", dashed: false, text: "y=cos(x)" });
    const hidden = propose(styled, args("隐藏第二条曲线", true), "");
    expect(evaluateSheet(hidden).curves).toHaveLength(1);
    expect(propose(hidden, args("重新显示第二条", true), "").formulas).toEqual(styled.formulas);
    expect(mathIntent("把第二条曲线改成红色，再添加一条", bound)).toBeUndefined();
  });
  it("edits the correct slider and protects other curves sharing a parameter", () => {
    const q = "画 y=a sin(x) 和 y=a cos(x)";
    const doc = propose(blank("p"), args(q), q);
    const updated = propose(doc, args("把 a 的范围改为 -2 到 2，步长 0.05", true), "");
    expect(updated.parameters.a).toEqual({ min: -2, max: 2, step: 0.05, value: 1 });
    expect(updated.formulas).toBe(doc.formulas);
    expect(() => propose(updated, args("把 a 的范围改为 2 到 5", true), "")).toThrow("范围");
    expect(() => propose(updated, args("只把第二条的 a 改为 2", true), "")).toThrow("共用");
    const heat = propose(blank("p"), args("打开热传导示例"), "打开热传导示例");
    const partial = propose(heat, args("把热传导的扩散系数改为 0.2", true), "");
    expect(partial.id).toBe(heat.id);
    expect(partial.parameters.d!.value).toBe(0.2);
    expect(partial.parameters.t).toBe(heat.parameters.t);
    expect(() => propose(updated, args("把热传导的扩散系数改为 0.2", true), "")).toThrow("不同");
  });
  it("extracts compatible initial data and rejects incompatible units", () => {
    const q =
      "求解一维热传导方程，长度为1 m，两端温度固定为零，初始温差为 sin(πx)，热扩散率为0.1 m²/s，时间为1秒";
    const doc = propose(blank("p"), args(q), q);
    expect(doc.parameters.n?.value).toBe(1);
    expect(doc.parameters.a?.value).toBe(1);
    expect(evaluateSheet(doc).curves[0]?.evaluate(0.5)).toBeCloseTo(0.37270784, 7);
    const other = q.replace("1 m", "1 cm");
    expect(() => propose(blank("p"), args(other), other)).toThrow("单位");
    const growth = "求解 y′=−2y，y(0)=3，求 t=1 的值";
    const next = propose(blank("p"), args(growth), growth);
    expect(evaluateSheet(next).curves[0]!.evaluate(1)).toBeCloseTo(0.40600584971, 10);
    const u = "画两条一级反应曲线，初始浓度为 1 mol/L，k 分别为 0.1 和 0.2";
    expect(() => propose(blank("p"), args(u), u)).toThrow("mmol/L");
  });
  it("edits exactly one rate constant and preserves a numeric domain", () => {
    const q =
      "画两条一级衰减曲线，初始浓度 1 mmol/L，k 分别为 0.1 和 0.2 min⁻¹，时间 0 到 20 min，标出半衰期";
    const doc = propose(blank("p"), args(q), q);
    expect(doc.viewport).toMatchObject({ x0: 0, x1: 20 });
    expect(doc.parameters.k1?.value).toBe(0.1);
    const next = propose(doc, args("只把第二条的 k 改成 0.05，保留第一条", true), "");
    expect(next.parameters.k1?.value).toBe(0.1);
    expect(next.parameters.k2?.value).toBe(0.05);
    expect(next.observations).toBeUndefined();
    expect(next.viewport).toEqual(doc.viewport);
  });
  it.each([
    "查找一级动力学的综述",
    "只查 sin(x) 相关文献",
    "分析这个 HPLC 批次",
    "请设计实验方案",
    "计算电子密度的平面平均",
    "给我画一个反应式",
    "解释一下什么是导数",
    "2025-01-20",
    "介绍一下怎么画 sin(x)",
    "不要计算 2+2",
    "运行 Python 脚本",
    "plot C(=O)O",
  ])("leaves other domains alone: %s", (q) => {
    expect(mathIntent(q)).toBeUndefined();
  });
  it("does not silently treat unspecified equation coefficients as one in chat", async () => {
    const question = "解 a*x²+b*x=1";
    await expect(
      executeCalculator(args(question), {
        question,
        projectID: "p",
        canWrite: () => true,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/a、b.*滑块/);
  });
  it("can return read-only math without creating an asset", async () => {
    const v = await executeCalculator(args("2+3*4"), {
      question: "2+3*4",
      projectID: "test",
      canWrite: () => false,
      signal: new AbortController().signal,
    });
    expect(v).toContain("14");
    expect(v).toContain("未保存");
  });
});
