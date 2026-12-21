import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseMath, type Angle } from "../src/shared/calculator/expression.js";
import {
  sameJob,
  type Bounds,
  type CalculationRequest,
  type MathTask,
  type Solution,
} from "../src/shared/calculator/protocol.js";
import { CalculatorService } from "./calculator-service.js";

const runtime = resolve("resources");
const hasRuntime = process.platform === "win32" && existsSync(resolve(runtime, "atomic-runtime/python.exe"));
const req = (
  task: MathTask,
  angle: Angle = "rad",
  bindings: Record<string, number> = {},
): CalculationRequest => ({
  projectID: "unit",
  documentID: "example",
  revision: "v1",
  jobID: randomUUID(),
  angle,
  task,
  bindings,
});
const equation = (text: string) => {
  const { left, right } = parseMath(text);
  return { left, right };
};
const task = (text: string, interval?: Bounds): MathTask => ({
  operation: "solve",
  equations: [equation(text)],
  variables: ["x"],
  interval,
});

it("rejects untrusted operations and reports missing runtimes", async () => {
  const service = new CalculatorService(resolve("missing"));
  await expect(
    service.compute(1, { ...req(task("x=0")), task: { operation: "exec" } as never }),
  ).rejects.toThrow("表达式");
  await expect(service.compute(1, req(task("x=0")))).rejects.toThrow("缺少");
  service.dispose();
});
describe.skipIf(!hasRuntime)("packaged Python calculator bridge", () => {
  const service = new CalculatorService(runtime);
  afterAll(() => service.dispose());
  const solve = async (text: string, interval?: Bounds) => {
    const request = req(task(text, interval));
    const reply = await service.compute(1, request);
    expect(sameJob(request, reply)).toBe(true);
    return reply.result as Solution;
  };
  it("matches analytical real roots and a double root, even after cancellation-prone subtraction", async () => {
    const solved = await solve("x²−5x+6=0");
    expect(solved.roots.map((v) => [v.real, v.residual])).toEqual([
      [2, 0],
      [3, 0],
    ]);
    expect(solved.discriminant).toBe(1);
    expect((await solve("(x-2)^2=0")).classification).toBe("double");
    const ill = await solve("x²+1e12*x+1=0");
    expect(ill.roots[1]!.real).toBeCloseTo(-1e-12, 18);
    expect((await solve("0x²+2x=3")).roots[0]!.real).toBe(1.5);
  }, 35000);
  it("distinguishes conjugates, identities and contradictions", async () => {
    const result = await solve("x²+1=0");
    expect(result.classification).toBe("complex");
    expect(result.roots.map((v) => v.imag)).toEqual([1, -1]);
    expect((await solve("x=x")).classification).toBe("all");
    expect((await solve("x+2=x")).classification).toBe("none");
  });
  it("keeps the discriminant sign and checks roots across extreme coefficient scales", async () => {
    for (const k of ["1e200", "1e-200"]) {
      const roots = await solve(k + "*x^2-5*" + k + "*x+6*" + k + "=0");
      expect(roots.discriminantText).toMatch(/e[+-]?400/);
      expect(roots.roots.map((z) => z.real)).toEqual([2, 3]);
      expect(roots.roots.every((z) => z.scaledResidual === 0)).toBe(true);
      const complex = await solve(k + "*x^2+" + k + "=0");
      expect(complex.classification).toBe("complex");
      expect(complex.roots.map((z) => z.imag)).toEqual([1, -1]);
    }
    const ill = await solve("x^2+1e200*x+1=0");
    expect(ill.roots.map((z) => z.real)).toEqual([-1e200, -1e-200]);
    expect(ill.roots[0]!.scaledResidual).toBeLessThan(1e-10);
  });
  it("solves linear systems, including vertical and singular lines", async () => {
    const system = async (...lines: string[]) =>
      (
        await service.compute(
          1,
          req({
            operation: "solve",
            equations: lines.map(equation),
            variables: ["x", "y", "z"].slice(0, lines.length),
          }),
        )
      ).result as Solution;
    expect((await system("2x+y=5", "x−y=1")).values).toEqual([2, 1]);
    expect((await system("x=2", "y=-1")).values).toEqual([2, -1]);
    expect((await system("x=2", "2x=4")).classification).toBe("dependent");
    expect((await system("x+y=2", "x+y=3")).classification).toBe("none");
    expect((await system("x+y+z=6", "x-y=-1", "z=3")).values).toEqual([1, 2, 3]);
    expect((await system("x+y=2", "x+1.00000000001y=2.00000000001")).note).toMatch(/奇异/);
    await expect(system("x*y=2", "x-y=0")).rejects.toThrow("线性");
  });
  it("brackets continuous roots, rejects poles and does not claim completeness", async () => {
    const r = await solve("cos(x)=x", [0, 1]);
    expect(r.roots[0]?.real).toBeCloseTo(0.739085133215, 10);
    expect(r.roots[0]!.residual).toBeLessThan(1e-8);
    expect(r.note).toContain("遗漏");
    for (const e of ["1/x=0", "1/(x-.137)=0", "tan(x)=0"]) {
      const result = await solve(e, e.includes("tan") ? [1, 2] : [-1, 1]);
      expect(result.roots).toEqual([]);
      expect(result.note).toContain("未检出");
    }
    expect((await solve("(x-.14321)^2=0", [-1, 1])).classification).toBe("notFound");
    expect((await solve("sin(x)=0", [0, 4])).roots).toHaveLength(2);
    expect((await solve("sin(x)=0", [0, Math.PI])).roots).toHaveLength(2);
    expect((await solve("x=x", [-2, 2])).classification).toBe("all");
    expect((await solve("1e-15=0", [-2, 2])).roots).toHaveLength(0);
    const flat = await solve("exp(-x)=0", [750, 800]);
    expect(flat.roots).toHaveLength(0);
    expect(flat.note).toContain("下溢");
  }, 20000);
  it("shares bindings and angle mode with the renderer", async () => {
    const r = await service.compute(2, req(task("a*x=sin(30)"), "deg", { a: 2 }));
    expect((r.result as Solution).roots[0]!.real).toBeCloseTo(0.25, 12);
    const s = await service.compute(2, req(task("x=sin(30°)")));
    expect((s.result as Solution).roots[0]!.real).toBeCloseTo(0.5, 12);
  });
  it("checks differentiability and signed quadrature", async () => {
    const slope = async (text: string, at: number) =>
      (await service.compute(2, req({ operation: "slope", expression: parseMath(text).left, at }))).result;
    const integral = async (text: string, interval: Bounds) =>
      (await service.compute(2, req({ operation: "integral", expression: parseMath(text).left, interval })))
        .result;
    expect(await slope("x^3-3x", 1.5)).toMatchObject({ value: -1.125, slope: 3.75 });
    expect(await slope("e^(-x^2)", 1)).toMatchObject({ slope: expect.closeTo(-2 / Math.E, 10) });
    expect(await slope("2^x", 2)).toMatchObject({ slope: expect.closeTo(4 * Math.LN2, 10) });
    await expect(slope("abs(x)", 0)).rejects.toThrow(/切线/);
    expect(await integral("sin(x)", [0, Math.PI])).toMatchObject({ value: expect.closeTo(2, 10) });
    expect(await integral("sin(x)", [Math.PI, 0])).toMatchObject({ value: expect.closeTo(-2, 10) });
    await expect(integral("1/(x-.137)", [0, 1])).rejects.toThrow();
    await expect(integral("1e-24/(x-.137)^2", [0, 1])).rejects.toThrow(/奇点/);
    await expect(integral("1e-24/abs(x-.137)", [0, 1])).rejects.toThrow(/奇点/);
    await expect(integral("1e-24/((x-.137)*(x-.137))", [0, 1])).rejects.toThrow(/奇点/);
    await expect(slope("sqrt(x)", -1)).rejects.toThrow();
  });
  it("enforces isolation, cancellation, stale job IDs and worker restart", async () => {
    const isolated = new CalculatorService(runtime);
    try {
      const first = req(task("x=1")),
        second = req(task("x=2")),
        third = req(task("x=3"));
      const f = isolated.compute(1, first);
      const g = isolated.compute(1, second);
      const h = isolated.compute(2, third);
      const cancelled = Promise.all([expect(f).rejects.toThrow("取消"), expect(g).rejects.toThrow("取消")]);
      isolated.cancel(1, second.jobID);
      isolated.cancel(1, first.jobID);
      isolated.cancel(1, third.jobID);
      await cancelled;
      expect((await h).result).toMatchObject({ roots: [{ real: 3 }] });
      expect(sameJob(first, third)).toBe(false);
      await expect(isolated.compute(2, req(task("x=2^(2^100)")))).rejects.toThrow();
      expect((await isolated.compute(2, req(task("x=7")))).result).toMatchObject({ roots: [{ real: 7 }] });
    } finally {
      isolated.dispose();
    }
  }, 35000);
  it("reaps a timed-out cold worker and permits dispose", async () => {
    const constrained = new CalculatorService(runtime, { job: 1, idle: 20 });
    try {
      await expect(constrained.compute(1, req(task("2x=4")))).rejects.toThrow("超时");
    } finally {
      constrained.dispose();
    }
  });
});

describe.skipIf(!hasRuntime)("numerical task cells",()=>{
  it("calculates, reports mistakes by line and refuses operations outside the numeric grammar", async()=>{
    const worker=new CalculatorService(runtime);
    const cell=(source:string)=>worker.compute(3,req({operation:"cell",source}));
    try{
      const first=await cell("data = [12, 15, 18]\nmean(data)\nstdev(data)\nsqrt(81)");
      expect(first.result).toEqual({kind:"cell",outputs:[{line:2,value:15},{line:3,value:3},{line:4,value:9}]});
      await expect(cell("data = [1, 2]\ndata")).rejects.toThrow("第 2 行");
      await expect(cell("x = 1\nx / 0")).rejects.toThrow("第 2 行");
      for(const invalid of ["data = [1]\nmean(data) + 'x'","import math\nmath.pi","[x for x in [1,2]]","sqrt.__name__","[1]*100000","sum([1,2], start=3)","data=2","2**100000","unknown(4)"]){
        await expect(cell(invalid)).rejects.toThrow();
      }
      await expect(cell("data")).rejects.toThrow();
      await expect(cell(" ".repeat(1201)+"3")).rejects.toThrow();
      expect((await cell("sin(pi/2)")).result).toEqual({kind:"cell",outputs:[{line:1,value:1}]});
    }finally{worker.dispose();}
  },40000);
});
