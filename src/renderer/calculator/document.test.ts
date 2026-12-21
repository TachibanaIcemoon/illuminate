import { it, describe, expect } from "vitest";
import { parseMath, evaluator } from "../../shared/calculator/expression";
import {
  addFormula,
  blank,
  copySheet,
  defaultView,
  editText,
  makeFormula,
  pasteLines,
  recall,
  recallInto,
  remember,
  stamp,
  type Calculation,
} from "./document";
import { evaluateSheet, plottedAxes, withResult } from "./evaluate";
import { segments, projection, zoom, estimateTangent, fitCurves } from "./graph";
import { displacement, modelValues, potentialRatio, startModel, studyModel, updateParameter } from "./models";
import { linearFit, overlay, paired, pastePairs, selectedPairs } from "./observations";
import { CalculationSession } from "./session";

function page(...texts: string[]): Calculation {
  return { ...blank("demo"), formulas: texts.map(makeFormula) };
}
describe("one math surface", () => {
  it("labels a residual plot with its actual unknown and respects custom axes", () => {
    const d = page("t^2-5t+6=0");
    expect(plottedAxes(d, evaluateSheet(d))).toMatchObject({ x: "t", y: "左式 − 右式" });
    const sys = page("2a+b=5", "a-b=1");
    expect(plottedAxes(sys, evaluateSheet(sys))).toMatchObject({ x: "a", y: "b" });
    d.axes = { x: "时间", y: "偏差", xUnit: "s", yUnit: "V" };
    expect(plottedAxes(d, evaluateSheet(d))).toEqual(d.axes);
    const p = page("cos(x)=x");
    p.interval = [0, 1];
    expect(evaluateSheet(p).view.y1).toBeLessThan(2);
  });
  it("returns a number without generating a horizontal line and preserves Ans across recall", () => {
    const first = page("1/3"),
      sheet = evaluateSheet(first);
    expect(sheet.graph).toBe(false);
    let doc = remember(first, "1/3", sheet.rows[0]!.value!);
    doc = editText(doc, doc.formulas[0]!.id, "Ans * 3");
    doc = remember(doc, "Ans * 3", evaluateSheet(doc).rows[0]!.value!);
    expect(evaluateSheet(doc).rows[0]!.value).toBe(1);
    expect(evaluateSheet(recall({ ...doc, ans: 99 }, doc.history[0]!)).rows[0]!.value).toBe(1);
  });
  it("mixes a live function, numeric results and an explicit constant with independent Ans snapshots", () => {
    let doc = page("sin(x)", "2+3*4", "y=5");
    doc = remember(doc, "2+3*4", 14);
    doc = addFormula(doc, "Ans/2");
    doc = remember(doc, "Ans/2", 7);
    doc = addFormula(doc, "Ans+2");
    const mixed = evaluateSheet(doc);
    expect(mixed.rows.map((row) => row.value)).toEqual([undefined, 14, undefined, 7, 9]);
    expect(mixed.curves).toHaveLength(2);
    expect(mixed.curves[1]!.evaluate(-5)).toBe(5);
    const recalled = recallInto(doc, doc.formulas[4]!.id, doc.history[0]!);
    expect(evaluateSheet(recalled).rows[4]?.value).toBe(7);
    expect(recalled.formulas[0]).toBe(doc.formulas[0]);
  });
  it("does not count arithmetic as a second equation or disturb its plot", () => {
    const mixed = evaluateSheet(page("7*6", "x^2=4", "1/0"));
    expect(mixed.rows[0]?.value).toBe(42);
    expect(mixed.request?.task).toMatchObject({
      operation: "solve",
      variables: ["x"],
      equations: [expect.anything()],
    });
    expect(mixed.curves[0]?.evaluate(2)).toBe(0);
    expect(mixed.rows[2]?.issue).toBeTruthy();
  });
  it("keeps valid layers when one expression is incomplete", () => {
    const doc = page("y = a sin(x)+b", "y=cos(x)", "ln("),
      adjusted = updateParameter(updateParameter(doc, "a", 2), "b", 0);
    const sheet = evaluateSheet(adjusted);
    expect(sheet.parameterNames).toEqual(["a", "b"]);
    expect(sheet.curves[0]!.evaluate(Math.PI / 2)).toBeCloseTo(2, 12);
    expect(sheet.curves[1]!.evaluate(0)).toBe(1);
    expect(sheet.rows[2]!.issue).toBeTruthy();
    expect(sheet.request).toBeUndefined();
  });
  it("makes explicit requests for equations, and handles vertical lines", () => {
    const plotted = evaluateSheet({ ...page("x=a", "y=3"), mode: "plot" });
    expect(plotted.rows[0]?.issue).toBeUndefined();
    expect(plotted.parameterNames).toEqual(["a"]);
    expect(plotted.curves[0]?.vertical).toBe(1);
    expect(plotted.curves[1]?.evaluate(7)).toBe(3);
    const s = evaluateSheet(page("2x+y=5", "x-y=1"));
    expect(s.request?.task).toMatchObject({ operation: "solve", variables: ["x", "y"] });
    const doc = page("x=2", "y=3");
    const result = withResult(doc, evaluateSheet(doc), {
      kind: "solve",
      classification: "unique",
      variables: ["x", "y"],
      values: [2, 3],
      lines: [
        [1, 0, 2],
        [0, 1, 3],
      ],
      roots: [],
    });
    expect(result.curves[0]?.vertical).toBe(2);
    expect(result.curves[1]?.evaluate(-9)).toBe(3);
    expect(result.marks[0]).toMatchObject({ x: 2, y: 3 });
  });
  it("can paste a system without merging lines or treating a table as a formula", () => {
    const d = blank("x"),
      id = d.formulas[0]!.id;
    const system = pasteLines(d, id, "2x+y=5\r\nx-y=1\r\n");
    expect(evaluateSheet(system).request?.task).toMatchObject({ operation: "solve", variables: ["x", "y"] });
    expect(() => pasteLines(d, id, "1\t2\n3\t4")).toThrow("多列");
    expect(() => pasteLines(d, id, Array(14).fill("x").join("\n"))).toThrow("12 行");
  });
  it("does not lose entered angle settings or swap history across projects", () => {
    const doc = page("sin(30)");
    doc.angle = "deg";
    const saved = stamp(remember(doc, "sin(30)", 0.5)),
      other = blank("another");
    expect(copySheet(saved).id).not.toBe(saved.id);
    expect(saved.title).toBe("sin(30)");
    expect(other.history).toHaveLength(0);
    expect(other.ans).toBeUndefined();
  });
});
describe("model templates", () => {
  it("satisfies free vibration ODE and initial data for all three damping regimes", () => {
    for (const z of [0, 0.15, 0.999999999, 1, 1.000000001, 2, 25]) {
      const w = 3,
        f = (t: number) => displacement(2, 0.5, w, z, t);
      expect(f(0)).toBe(2);
      expect((f(1e-8) - 2) / 1e-8).toBeCloseTo(0.5, 5);
      const t = 0.4,
        h = 1e-4,
        u = f(t),
        v = (f(t + h) - f(t - h)) / (2 * h),
        acc = (f(t + h) + f(t - h) - 2 * u) / (h * h);
      expect(Math.abs(acc + 2 * w * z * v + w * w * u)).toBeLessThan(2e-5);
    }
    const damped = startModel(blank("p"), "damped");
    expect(studyModel(updateParameter(damped, "z", 1)).facts[0]?.name).toContain("临界");
    expect(studyModel(updateParameter(damped, "z", 2)).facts[0]?.name).toContain("过阻尼");
  });
  it("reproduces the boundary values and harmonic interior of a rectangle", () => {
    const page = startModel(blank("p"), "laplace");
    const u = (x: number, y: number) => studyModel(updateParameter(page, "p", y)).curves[0]!.evaluate(x);
    expect(u(0.5, 1)).toBe(1);
    expect(u(0.5, 0)).toBe(0);
    expect(u(1, 0.4)).toBe(0);
    expect(u(0, 0.4)).toBe(0);
    expect(u(0.5, 0.5)).toBeCloseTo(1 / (2 * Math.cosh(Math.PI / 2)), 11);
    const h = 0.0001,
      x = 0.6,
      y = 0.7;
    expect(
      Math.abs((u(x - h, y) + u(x + h, y) + u(x, y - h) + u(x, y + h) - 4 * u(x, y)) / (h * h)),
    ).toBeLessThan(0.00001);
    expect(potentialRatio(1000, 0.999)).toBeCloseTo(Math.exp(-1), 10);
    expect(() => updateParameter(page, "p", 1.1)).toThrow("高度");
  });
  it("retains the same heat/wave initial mode and both end conditions", () => {
    const doc = startModel(blank("x"), "heat");
    const {
      curves: [heat, initial],
    } = studyModel({ ...doc, angle: "deg" });
    expect(heat!.evaluate(0.5)).toBeCloseTo(0.372707838853, 10);
    expect(heat!.evaluate(0)).toBe(0);
    expect(heat!.evaluate(1)).toBe(0);
    expect(initial!.evaluate(0.5)).toBe(1);
    const wave = startModel(doc, "wave");
    for (const [t, v] of [
      [0, 1],
      [0.5, 0],
      [1, -1],
      [2, 1],
    ]) {
      expect(studyModel(updateParameter(wave, "t", t!)).curves[0]!.evaluate(0.5)).toBeCloseTo(v!, 10);
    }
    expect(modelValues(startModel(updateParameter(wave, "n", 2), "heat")).n).toBe(2);
    expect(() => updateParameter(doc, "n", 0.5)).toThrow();
    expect(() => updateParameter(doc, "l", 0)).toThrow();
    expect(() => updateParameter(doc, "t", -1)).toThrow();
  });
  it("checks first-order examples and never updates samples when changing the model", () => {
    const base = startModel(blank("x"), "kinetics");
    expect(studyModel(base).marks.map((m) => m.x)).toEqual([Math.LN2 / 0.1, Math.LN2 / 0.2]);
    expect(studyModel(base).curves[0]!.evaluate(10)).toBeCloseTo(0.36787944, 7);
    expect(studyModel(base).curves[1]!.evaluate(10)).toBeCloseTo(0.13533528, 7);
    const modified = updateParameter(base, "k2", 0.05);
    expect(modified.observations).toBe(base.observations);
    expect(studyModel(modified).marks[1]!.x).toBeCloseTo(13.86294, 5);
    expect(studyModel(updateParameter(base, "k1", 0)).marks).toHaveLength(1);
    expect(() => updateParameter(base, "k1", -0.1)).toThrow();
    const growth = startModel(blank("x"), "growth");
    expect(studyModel(growth).curves[0]!.evaluate(1)).toBeCloseTo(0.40600584971, 10);
    expect(studyModel(updateParameter(growth, "r", 0)).curves[0]!.evaluate(50)).toBe(3);
  });
});
describe("measurement provenance", () => {
  it("fits only complete pairs with full precision and flags extrapolation", () => {
    const data = pastePairs("c (mmol/L),吸光度\n0,.02\n1,.22\n2,.42\n3,.62\n5,\n,3");
    expect(data.axes.xUnit).toBe("mmol/L");
    const s = paired(data),
      doc = overlay(startModel(blank("x"), "calibration"), data);
    expect(s.sourceRows).toEqual([2, 3, 4, 5]);
    expect(s.missing).toBe(2);
    const result = linearFit({ ...doc, response: 0.32 }, s)!;
    expect(result.rSquared).toBeCloseTo(1, 10);
    expect(result.m).toBeCloseTo(0.2, 12);
    expect(result.b).toBeCloseTo(0.02, 12);
    expect(result.concentration).toBeCloseTo(1.5, 12);
    expect(linearFit({ ...doc, response: 0.02 }, s)?.extrapolated).toBe(false);
    expect(linearFit({ ...doc, response: 0.62 }, s)?.extrapolated).toBe(false);
    expect(linearFit({ ...doc, response: 0.620000001 }, s)?.extrapolated).toBe(true);
    expect(linearFit({ ...doc, response: 0.82 }, s)?.extrapolated).toBe(true);
    expect(linearFit({ ...doc, manual: { slope: 0, intercept: 2 } }, s)?.rSquared).toBeUndefined();
  });
  it("keeps zero and does not fabricate calibration for constant data", () => {
    for (const source of ["0,0", "0,0\n0,1"]) {
      const doc = overlay(startModel(blank("x"), "calibration"), pastePairs(source));
      expect(evaluateSheet(doc).fit).toBeUndefined();
      expect(evaluateSheet(doc).notices.length).toBeGreaterThan(0);
    }
    const flat = overlay(startModel(blank("x"), "calibration"), pastePairs("0\t0\n1\t0"));
    expect(evaluateSheet(flat).fit?.rSquared).toBeUndefined();
    expect(evaluateSheet(flat).fit?.concentration).toBeUndefined();
    expect(() => overlay(flat, pastePairs("浓度 (mol/L),A\n1,2"))).toThrow("单位");
    expect(() => overlay(flat, pastePairs("x,峰面积\n1,2"))).toThrow("含义");
  });
  it("copies the selected columns, with units, range and original row indices", () => {
    const data = pastePairs("time (s),V\n0,0\n1,10\n2,20");
    const record = {
      id: "abc",
      title: "table",
      tables: [data.table],
      updatedAt: "2026",
      source: new Blob(),
      sourceName: "table",
    };
    const selection = selectedPairs(record, record.tables[0]!, 0, 1, 1, 1);
    expect(selection.rows).toEqual([2]);
    expect(selection.table.rows).toEqual([[1, 10]]);
    expect(selection.source?.id).toBe("abc");
    expect(selection.axes.xUnit).toBe("s");
    selection.table.rows[0]![1] = 77;
    expect(record.tables[0]!.rows[1]![1]).toBe(10);
  });
  it("keeps the data bounds on first expression entry", () => {
    const doc = overlay(blank("demo"), pastePairs("x,y\n0,0\n10,100"));
    const first = evaluateSheet(doc);
    const next = evaluateSheet(addFormula(doc, "y=x²"));
    expect(next.view).toEqual(first.view);
    expect(next.view.y1).toBeGreaterThan(100);
  });
});
describe("bounded client graph sampling", () => {
  it("fits visible functions and measurements and ignores hidden lines", () => {
    const plotted = evaluateSheet({ ...page("y=100+x", "y=0", "x=12"), mode: "plot" });
    plotted.curves[1]!.hidden = true;
    const v = fitCurves(defaultView, plotted.curves)!;
    expect(v.x1).toBeGreaterThan(12);
    expect(v.y0).toBeGreaterThan(50);
    expect(v.y1).toBeGreaterThan(112);
    const a = fitCurves(v, plotted.curves, [], { xMin: 0, xMax: 4, yMin: -1e3, yMax: 2e3 })!;
    expect(a.y0).toBeLessThan(-1e3);
    expect(a.y1).toBeGreaterThan(2e3);
    expect(fitCurves(defaultView, evaluateSheet(page("sqrt(x-10)")).curves)).toBeUndefined();
  });
  it("keeps remote tangents and signed intervals visible without overriding a manual zoom", () => {
    const d = page("x³"),
      lineID = d.formulas[0]!.id;
    d.probe = { kind: "slope", at: 12, lineID };
    const view = withResult(d, evaluateSheet(d), {
      kind: "slope",
      value: 1728,
      slope: 432,
      derivative: "3*x^2",
    }).view;
    expect(view.x0).toBeLessThan(12);
    expect(view.x1).toBeGreaterThan(12);
    expect(view.y0).toBeLessThan(1728);
    expect(view.y1).toBeGreaterThan(1728);
    d.probe = { kind: "integral", interval: [24, 21], lineID };
    const graph = evaluateSheet(d);
    expect(graph.view.x0).toBeLessThan(21);
    expect(graph.view.x1).toBeGreaterThan(24);
    expect(graph.view.y0).toBeLessThan(0);
    expect(graph.view.y1).toBeGreaterThan(24 ** 3);
    expect(evaluateSheet({ ...d, viewport: defaultView }).view).toEqual(defaultView);
  });
  it.each(["1e-8/(x-0.137)", "1e-24/(x-0.137)^2", "1e-24/abs(x-0.137)", "1e-24/((x-0.137)*(x-0.137))"])(
    "detects a pole even for a visually tiny response: %s",
    (text) => {
      const c = evaluateSheet(page(text)).curves[0]!;
      const lines = segments(c.evaluate, defaultView, { width: 1200, height: 480 }, c.gap);
      expect(lines.length).toBe(2);
      expect(lines[0]!.at(-1)!.x).toBeLessThan(0.137);
      expect(lines[1]![0]!.x).toBeGreaterThan(0.137);
    },
  );
  it("rejects an overflowing model before it can be committed", () => {
    const doc = startModel(blank("p"), "growth");
    expect(() => updateParameter(doc, "t", -1)).toThrow();
    expect(() => updateParameter(doc, "r", 10000)).toThrow("范围");
  });
  it.each([
    ["1/(x-0.137)", 0.137],
    ["tan(x)", Math.PI / 2],
    ["1/x", 0],
  ] as const)("does not bridge the pole of %s", (source, pole) => {
    const f = evaluator(parseMath(source).left);
    const lines = segments(f, defaultView, { width: 671, height: 400 });
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      expect(line[0]!.x < pole && line.at(-1)!.x > pole).toBe(false);
      expect(line.every((p) => Number.isFinite(p.y) && Math.abs(p.y) <= 4)).toBe(true);
    }
  });
  it("uses the cursor as zoom anchor, and rejects a non-smooth tangent", () => {
    const a = { x: 1.5, y: -1.125 },
      m = projection(defaultView, 500, 320);
    const z = projection(zoom(defaultView, a, 0.75), 500, 320);
    expect(z.x(a.x)).toBeCloseTo(m.x(a.x), 10);
    expect(z.y(a.y)).toBeCloseTo(m.y(a.y), 10);
    expect(estimateTangent(Math.abs, 0)).toBeUndefined();
  });
});
describe("one session for chat and the live document", () => {
  it("makes one undo entry per drag and refuses stale replies", async () => {
    const doc = stamp(page("cos(x)")),
      saved: Calculation[] = [];
    const session = new CalculationSession(doc, true, async (_, next) => {
      saved.push(next);
    });
    const change = (v: number) => session.change((d) => updateParameter(d, "a", v), "drag:a");
    change(1);
    change(2);
    change(3);
    session.finishGesture();
    expect(session.current.parameters.a!.value).toBe(3);
    await expect(session.apply(doc, doc.revision)).rejects.toThrow("已更新");
    session.undo();
    expect(session.current.parameters.a).toBeUndefined();
    session.redo();
    expect(session.current.parameters.a!.value).toBe(3);
    await session.apply(addFormula(session.current, "sin(x)"), session.current.revision);
    expect(session.current.formulas).toHaveLength(2);
    session.undo();
    expect(session.current.formulas).toHaveLength(1);
    await session.flush();
    expect(saved.at(-1)).toBe(session.current);
  });
  it("does not apply a failed chat write", async () => {
    const doc = stamp(page("x^2"));
    const session = new CalculationSession(doc, true, async () => {
      throw Error("failure");
    });
    await expect(session.apply(addFormula(doc, "sin(x)"), doc.revision)).rejects.toThrow("failure");
    expect(session.current).toBe(doc);
    expect(session.getSnapshot().locked).toBe(false);
  });
});
