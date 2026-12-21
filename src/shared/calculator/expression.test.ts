import { describe, it, expect } from "vitest";
import {
  evaluator,
  formatNumber,
  literal,
  MathInputError,
  parseMath,
  scalar,
  type Angle,
} from "./expression.js";
import { isCalculationRequest } from "./protocol.js";

const answer = (text: string, unit: Angle = "rad") => scalar(parseMath(text).left, { ans: 0.5 }, unit);
describe("calculator grammar", () => {
  it.each([
    ["2+3*4", 14],
    ["-2^2", -4],
    ["(-2)^2", 4],
    ["2^3^2", 512],
    ["2^-3", 0.125],
    ["1e-3+2E-2", 0.021],
    ["π+2pi", 3 * Math.PI],
    ["sin(pi/2)", 1],
    ["sin(30°)", 0.5],
    ["sin(π/6) + cos(0) + tan(0)", 1.5],
    ["sin(π/4)cos(π/4)", 0.5],
    ["sqrt(2)^2+sin(pi/2)", 3],
    ["√9", 3],
    ["x", -1],
    ["2（３＋４）", 14],
    ["log10(100)+ln(e)", 3],
    ["1 − (2＋3)²", -24],
    ["Ans * 2", 1],
    ["abs(-3) - exp(0)", 2],
    ["cosh(0) - sinh(0)", 1],
  ] as [string, number][])("%s", (s, r) => {
    if (s === "x") expect(evaluator(parseMath(s).left)(-1)).toBe(-1);
    else expect(answer(s)).toBeCloseTo(r, 11);
  });
  it("uses angle units consistently", () => {
    expect(answer("sin(30)", "deg")).toBeCloseTo(0.5, 14);
    expect(answer("sin(30°)", "deg")).toBeCloseTo(0.5, 14);
    expect(answer("arcsin(.5)", "deg")).toBeCloseTo(30, 12);
    expect(answer("atan(1)")).toBeCloseTo(Math.PI / 4, 14);
    expect(() => answer("tan(90)", "deg")).toThrow();
  });
  it("recognizes editable parameters without injecting source", () => {
    const graph = parseMath("y = a sin(x) + b");
    expect(graph.symbols).toEqual(["y", "a", "x", "b"]);
    expect(evaluator(graph.right!, { a: 2, b: 1 })(Math.PI / 2)).toBeCloseTo(3, 14);
    const p = parseMath("k₁ exp(-k₂ x)");
    expect(evaluator(p.left, { k1: 1, k2: 0.1 })(10)).toBeCloseTo(Math.exp(-1), 12);
    expect(evaluator(parseMath("x²−5x+6").left)(2)).toBe(0);
    expect(answer("(-.5)⁻²")).toBe(4);
  });
  it.each([
    "x=2=3",
    "1 2",
    "1/2x",
    "(x",
    "2^^4",
    "()",
    "sin x",
    "1.2.3",
    "process.exit()",
    "constructor",
    "x[1]",
    "alert(1)",
    "x;1",
    "sin(",
    "√()",
    "1e999",
    "1e-999",
    "log(3)",
    "(".repeat(60) + "1" + ")".repeat(60),
    "9".repeat(400),
    "+".repeat(41) + "1",
  ])("stops unsupported input at a character: %.24s", (s) => {
    expect(() => parseMath(s)).toThrow(MathInputError);
  });
  it.each([
    "sqrt(-1)",
    "1/0",
    "ln(0)",
    "0^0",
    "0^-1",
    "1/(1/0)",
    "(-1)^.5",
    "exp(800)",
    "1/ln(0)",
    "asin(2)",
    "tan(pi/2)",
  ])("does not turn %s into a value", (s) => {
    expect(() => answer(s)).toThrow();
  });
  it("keeps the internal value for Ans", () => {
    const value = answer("1/3");
    expect(scalar(parseMath("3Ans").left, { ans: value })).toBe(1);
    expect(formatNumber(value)).toBe("0.333333333333");
    expect(() => scalar(parseMath("ans").left)).toThrow("Ans");
    expect(scalar(literal(-0.25))).toBe(-0.25);
  });
});
describe("calculator IPC shape", () => {
  const good = {
    jobID: "test",
    documentID: "one",
    projectID: "default-workspace",
    revision: "v1",
    angle: "rad",
    bindings: {},
    task: {
      operation: "solve",
      variables: ["x"],
      equations: [{ left: parseMath("cos(x)-x").left }],
      interval: [0, 1],
    },
  };
  it("accepts bounded trees only", () => {
    expect(isCalculationRequest(good)).toBe(true);
    const bad: any = { t: "un", op: "neg" };
    bad.a = bad;
    for (const left of [
      null,
      "x+1",
      { t: "sym", v: "z" },
      { t: "num", v: "0/0" },
      { t: "num", v: "999e999" },
      { t: "num", v: "1", extra: true },
      bad,
    ]) {
      expect(isCalculationRequest({ ...good, task: { ...good.task, equations: [{ left }] } })).toBe(false);
    }
    for (const delta of [
      { bindings: { x: 1 } },
      { angle: "foo" },
      { task: { operation: "run" } },
      { projectID: "" },
      { jobID: "Bad job" },
      { bindings: { q: NaN } },
      { task: { ...good.task, interval: [0, 0] } },
    ]) {
      expect(isCalculationRequest({ ...good, ...delta })).toBe(false);
    }
  });
});
