import { z } from "zod";
import type { CalculatorAPI, MathResult } from "../../shared/calculator/protocol";
import { isMatrix, matrixMethods } from "../../shared/calculator/protocol";
import { normalizeMath } from "../../shared/calculator/expression";
import { startMatrix, startOde } from "./advanced";
import { compareResiduals } from "./residuals";
import type { ConversationContext } from "../research/types";
import type { ScientificOutput } from "../research/chatFiles";
import { readProjectDocument } from "../workbench/persistence";
import {
  addFormula,
  asParameter,
  blank,
  calculatorNamespace,
  display,
  editText,
  makeFormula,
  maxRows,
  remember,
  renamed,
  styled,
  type Calculation,
  type Model,
} from "./document";
import { evaluateSheet, plottedAxes, withResult, type Sheet } from "./evaluate";
import { modelNames, modelParams, modelValues, startModel, updateParameter } from "./models";
import { drawPath, projection } from "./graph";
import { runNative } from "./native";
import { loadPage, obsolete, storePage, type CalculationSession } from "./session";
import { overlay, selectedPairs, type TableRecord } from "./observations";

const finite = z.number().finite().min(-1e100).max(1e100);
const argsSchema = z
  .object({
    action: z.enum([
      "evaluate",
      "plot",
      "solve",
      "update",
      "append",
      "model",
      "slope",
      "integral",
      "inspect",
      "overlay",
      "ode",
      "matrix",
      "residuals",
    ]),
    matrix: z
      .object({
        method: z.enum(matrixMethods),
        a: z.custom<number[][]>(isMatrix),
        b: z.custom<number[][]>(isMatrix).optional(),
      })
      .strict()
      .optional(),
    ode: z
      .object({
        rhs: z.string().trim().min(1).max(384),
        start: finite,
        end: finite,
        initial: finite,
        step: finite.optional(),
        tolerance: finite.optional(),
      })
      .strict()
      .optional(),
    expressions: z.array(z.string().trim().min(1).max(384)).min(1).max(maxRows).optional(),
    parameters: z.record(z.string().regex(/^(?:[a-zA-Z][0-9]{0,2}|α)$/), finite).optional(),
    angle: z.enum(["rad", "deg"]).optional(),
    interval: z.tuple([finite, finite]).optional(),
    at: finite.optional(),
    line: z.number().int().positive().max(maxRows).optional(),
    style: z
      .object({
        color: z
          .string()
          .regex(/^#[\da-f]{6}$/i)
          .optional(),
        hidden: z.boolean().optional(),
        dashed: z.boolean().optional(),
      })
      .strict()
      .refine((s) => Object.values(s).some((v) => v !== undefined))
      .optional(),
    slider: z
      .object({
        name: z.string().regex(/^[a-z]\d{0,2}$/),
        min: finite.optional(),
        max: finite.optional(),
        step: finite.optional(),
      })
      .strict()
      .refine((v) => v.min !== undefined || v.max !== undefined || v.step !== undefined)
      .optional(),
    id: z.string().trim().min(1).max(150).optional(),
    title: z.string().trim().min(1).max(100).optional(),
    model: z.enum(["heat", "wave", "growth", "kinetics", "calibration", "damped", "laplace"]).optional(),
    example: z.boolean().optional(),
    dataID: z.string().trim().min(1).max(150).optional(),
    tableIndex: z.number().int().nonnegative().optional(),
    x: z.number().int().min(-1).optional(),
    y: z.number().int().nonnegative().optional(),
    fit: z.boolean().optional(),
  })
  .strict();
type Args = z.infer<typeof argsSchema>;
export interface CalculatorAnchor {
  id: string;
  revision: string;
}
export interface ToolOptions {
  projectID: string;
  context?: ConversationContext;
  anchor?: CalculatorAnchor;
  api?: CalculatorAPI;
  question: string;
  signal: AbortSignal;
  canWrite: () => boolean;
  onOutput?: (out: ScientificOutput) => void;
}
export function calculatorContext(doc: Calculation) {
  const sheet = evaluateSheet(doc);
  const sliders = {
    ...Object.fromEntries(sheet.parameterNames.map((key) => [key, asParameter()])),
    ...doc.parameters,
  };
  return {
    title: doc.title,
    id: doc.id,
    angle: doc.angle,
    mode: doc.mode,
    model: doc.model,
    ode: doc.ode,
    matrix: doc.matrix
      ? {
          method: doc.matrix.method,
          left: doc.matrix.left.slice(0, 500),
          right: doc.matrix.right.slice(0, 500),
        }
      : undefined,
    expressions: doc.formulas.map((line, i) => ({
      line: i + 1,
      text: line.text,
      hidden: line.hidden,
      dashed: line.dashed,
      color: line.color,
    })),
    parameters: Object.fromEntries(Object.entries(sliders).map(([key, p]) => [key, p.value])),
    ranges: Object.fromEntries(
      Object.entries(sliders).map(([key, p]) => [key, { min: p.min, max: p.max, step: p.step }]),
    ),
    interval: doc.interval,
    probe: doc.probe,
    axes: plottedAxes(doc, sheet),
    data: doc.observations
      ? {
          title: doc.observations.table.title,
          origin: doc.observations.origin,
          rows: doc.observations.rows.length,
        }
      : undefined,
  };
}
function checkModelUnits(model: Model | undefined, text: string) {
  if (
    model === "kinetics" &&
    /(?:\d|\s)(?:mol\s*\/\s*l|m(?![a-z])|[μµu]mol\s*\/\s*l|[μµum]?g\s*\/\s*(?:m?l)|秒|小时|h(?:r)?\b|s(?:ec)?\b)|\/(?:s|h)\b/i.test(
      text,
    )
  )
    throw Error("一级反应模板使用 mmol/L、min 和 min⁻¹，请先换算再输入。");
  if (
    (model === "heat" ||
      model === "wave" ||
      model === "growth" ||
      model === "damped" ||
      model === "laplace") &&
    /(?:\d|\s)(?:cm|mm\b|[μµu]m\b|km|ms\b|min\b|h\b|分钟|小时|毫秒|厘米|毫米|微米|千米)|\/(?:min|h)\b/i.test(
      text,
    )
  )
    throw Error("该模型使用米和秒，请先换算长度、速度或时间单位。");
}
function checkWaveConditions(model: "wave" | "heat", question: string, demo: boolean) {
  const text = normalizeMath(question).replace(/\s+/g, "");
  const incompatible = () => {
    throw Error("当前支持两端取零、初值为单个正弦模态的模型，弦振动的初速度为零。请核对条件。");
  };
  const zero = "(?:[-+]?0+(?:\\.0+)?(?![.\\d])|零)";
  const ends =
    "(?:两端|端点|左右边界|两侧边界)(?:温度|温差|位移|边界条件)?(?:均|都)?(?:固定|保持)?(?:均|都)?(?:设为|取|为|等于|=|是)?";
  const speed = "初(?:始)?速度(?:固定)?(?:设为|取|为|等于|=|是)?";
  const fixed = new RegExp(ends + zero).test(text) || /固定端|两端固定(?!为|[=+\d-])/.test(text);
  const still = new RegExp(speed + zero).test(text) || /静止释放/.test(text);
  // A 0 in "10", in an initial time or in another boundary does not establish zero end values.
  if (
    /非齐次|外力|绝热|边界通量|非零|余弦|cos\(|高斯|分段|傅里叶级数|叠加(?:初值|模态)|混合模态/.test(text) ||
    new RegExp(ends + "(?:分别|" + zero + "(?:和|、|与)[+\\d-])").test(text) ||
    new RegExp(ends + "(?!" + zero + ")[+-]?[.\\d]").test(text) ||
    (model === "wave" && /初(?:始)?速度/.test(text) && !still)
  )
    incompatible();
  const shape = text.match(
    /(?:初始(?:温差|温度|分布|位移|形状)|初值|初位移|初温)(?:为|=|取|是)?([^，,。；;]+)/,
  )?.[1];
  if (
    shape &&
    (!/正弦|sin\(/.test(shape) ||
      /(?:sin\(.+\).*[+-]|[+-].*sin\(.+\).*sin\(|\d\+[^,]*sin\(|sin\(.+\)[*^/]|(?:sin\(|正弦).*(?:sin\(|正弦))/.test(
        shape,
      ))
  )
    incompatible();
  if (!demo && (!fixed || !/sin|正弦/.test(text) || (model === "wave" && !still)))
    throw Error(
      "请给出两端条件和初始正弦分布" +
        (model === "wave" ? "、初速度" : "") +
        "，或明确使用「" +
        modelNames[model] +
        "示例」。",
    );
}
function modelDoc(doc: Calculation, args: Args, question: string) {
  if (!args.model) throw Error("请指定模型。");
  const model = args.model;
  checkModelUnits(model, question);
  const demo = args.example === true && /示例|例子|演示|举例|模板|样例|demo|example/i.test(question);
  if (model === "heat" || model === "wave") checkWaveConditions(model, question, demo);
  if (model === "calibration" && !demo) throw Error("请先选择已核对的标液数据，或明确打开标准曲线示例。");
  if (
    model === "laplace" &&
    !demo &&
    (!/上边界|顶部|顶边/.test(question) ||
      !/其余.{0,5}(?:零|0)|其他.{0,5}(?:零|0)/.test(question) ||
      !/正弦|sin/i.test(question))
  )
    throw Error("目前支持矩形顶边单一正弦分布、其余三边为零的拉普拉斯方程。请明确边界或使用示例。");
  if (model === "damped" && /驱动|受迫|正弦激励|周期外力/.test(question))
    throw Error("当前阻尼模型仅计算无外力的自由振动。");
  let next = startModel(doc, model, demo);
  const params = normalizedParameters(next, args);
  const missing = modelParams[model].filter(
    (def) =>
      !(def.key in params) &&
      !(model === "kinetics" && def.key === "k2") &&
      !(model === "growth" && def.key === "t"),
  );
  if (!demo && missing.length)
    throw Error(
      "请补充" +
        missing.map((p) => p.label + (p.unit ? " (" + p.unit + ")" : "")).join("、") +
        "，或明确使用示例。",
    );
  if (model === "kinetics" && !demo && !("k2" in params)) {
    next = { ...next, styles: { k2: { color: "#008777", hidden: true, dashed: true } } };
  }
  return next;
}
function normalizedParameters(doc: Calculation, args: Args) {
  const result: Record<string, number> = {};
  for (const [raw, value] of Object.entries(args.parameters ?? {})) {
    let k = raw.toLowerCase();
    if (k === "α" && doc.model === "heat") k = "d";
    if (doc.model === "kinetics") {
      if (k === "k") {
        if (args.line && args.line !== 1 && args.line !== 2) throw Error("一级反应只有两条曲线。");
        if (args.action === "update" && !args.line && !doc.styles.k2?.hidden)
          throw Error("请指定 k₁ 或 k₂。");
        k = "k" + (args.line ?? 1);
      }
      if (k === "c0") k = "a";
    }
    if (k === "y0" && doc.model === "growth") k = "a";
    if (Object.hasOwn(result, k)) throw Error("参数重复，请核对 " + k + "。");
    result[k] = value;
  }
  return result;
}
function targetLine(doc: Calculation, args: Args) {
  const visible = doc.formulas.filter((f) => f.text.trim() && !f.hidden);
  if (!args.line && visible.length > 1) throw Error("请指定要调整的曲线序号，例如「只改第二条」。");
  const row = args.line ? doc.formulas[args.line - 1] : visible[0];
  if (!row) throw Error("没有找到指定曲线，请核对行号。");
  return row;
}
function changesExisting(args: Args) {
  return (
    args.action === "update" ||
    args.action === "append" ||
    args.action === "inspect" ||
    args.action === "residuals" ||
    ((args.action === "integral" || args.action === "slope") && !args.expressions)
  );
}

/** Operations are immutable proposals until the native result and revision have been checked. */
export function propose(doc: Calculation, args: Args, question: string): Calculation {
  const { action, expressions: input, angle, interval } = args;
  let next: Calculation = doc;
  if ((args.style || args.slider) && action !== "update") throw Error("请在现有图上指定要修改的曲线或滑块。");
  if (action === "matrix") {
    if (!args.matrix) throw Error("请给出要计算的矩阵和运算。");
    const { a, b, method } = args.matrix;
    if ((method === "multiply" || method === "linear") && !b) throw Error("请给出第二个矩阵或常数列。");
    next = startMatrix(doc, { method, a, b });
  } else if (action === "ode") {
    if (!args.ode) throw Error("请给出 dy/dx、初始横坐标、初值和终点。");
    const { start, end, initial, rhs, step, tolerance } = args.ode;
    next = startOde(doc, {
      start,
      end,
      initial,
      rhs,
      step: step ?? (end - start) / 200,
      tolerance: tolerance ?? 1e-7,
    });
  } else if (action === "model") next = modelDoc(doc, args, question);
  else if (action === "append") {
    if (doc.matrix || doc.ode) throw Error("请在普通函数图里添加表达式。");
    if (!input) throw Error("请给出要叠加的函数。");
    for (const s of input) next = addFormula(next, s);
  } else if (action === "update") {
    if (args.model && args.model !== doc.model) throw Error("当前计算页与指定的模板不同，请先打开对应图表。");
    checkModelUnits(doc.model, question);
    if (doc.ode && args.ode) {
      next = { ...doc, ode: { ...doc.ode, ...args.ode }, viewport: undefined };
    } else if (doc.matrix && args.matrix) {
      if (["multiply", "linear"].includes(args.matrix.method) && !args.matrix.b)
        throw Error("缺少矩阵 B 或常数列。");
      next = { ...doc, matrix: startMatrix(doc, args.matrix).matrix };
    } else if (input) {
      if (input.length !== 1) throw Error("每次局部修改请指定一条曲线。");
      const target = targetLine(doc, args);
      next = editText(next, target.id, input[0]!);
    } else if (
      !angle &&
      !interval &&
      !args.style &&
      !args.slider &&
      !Object.keys(args.parameters ?? {}).length
    )
      throw Error("请给出新的参数值或函数。");
    if (args.style) {
      if (!args.line) throw Error("请指定要改样式的曲线序号。");
      const index = args.line - 1;
      if (doc.model && doc.formulas.length) throw Error("同一页含模板与自定义曲线，请在参数栏修改对应线条。");
      const line = doc.model ? evaluateSheet(doc).model.curves[index] : doc.formulas[index];
      if (!line) throw Error("此页没有这条曲线，请核对序号。");
      if (args.style.hidden && evaluateSheet(doc).solving)
        throw Error("隐藏等式会改变求解条件，请在参数栏确认后操作。");
      next = styled(
        next,
        line.id,
        { color: line.color, hidden: line.hidden, dashed: line.dashed, ...args.style },
        index,
      );
    }
  } else if (action === "residuals") {
    if (!doc.observations) throw Error("请先叠加可用于比较的观测数据。");
    next = { ...doc, residuals: true };
  } else if (action === "inspect" || action === "overlay") {
    return doc;
  } else if (input) {
    next = {
      ...blank(doc.projectID, doc.history, angle ?? doc.angle),
      formulas: input.map(makeFormula),
      mode: action === "solve" ? "solve" : action === "evaluate" ? "auto" : "plot",
    };
  } else if (action !== "slope" && action !== "integral") throw Error("请输入数学表达式或方程。");

  if (angle) next = { ...next, angle };
  if (args.title && action !== "update") next = renamed(next, args.title);
  const defined = normalizedParameters(next, args);
  const parsedSheet = evaluateSheet(next);
  const allowed = new Set([
    ...parsedSheet.parameterNames,
    ...Object.keys(next.model ? modelValues(next) : {}),
  ]);
  for (const [k, v] of Object.entries(defined)) {
    if (!allowed.has(k)) throw Error("当前表达式没有参数 " + k + "，请核对名称。");
    if (args.line && action === "update" && !next.model && !input) {
      if (!parsedSheet.rows[args.line - 1]?.parsed?.symbols.includes(k))
        throw Error("指定曲线没有参数 " + k + "，请核对参数名称和行号。");
      if (parsedSheet.rows.some((r, i) => i !== args.line! - 1 && r.parsed?.symbols.includes(k)))
        throw Error(k + " 是多条曲线共用的参数。要一起调整请直接指定参数，单独调整请先使用不同的参数名。");
    }
    next = updateParameter(next, k, v);
  }
  if (args.slider) {
    const { name, min, max, step } = args.slider;
    if (!allowed.has(name)) throw Error("当前计算页没有滑块 " + name + "。");
    const p = next.parameters[name] ?? asParameter();
    next = updateParameter(next, name, p.value, {
      value: p.value,
      min: min ?? p.min,
      max: max ?? p.max,
      step: step ?? p.step,
    });
  }
  if (interval && action !== "integral") {
    const [lo, hi] = interval;
    if (hi <= lo) throw Error("区间上限须大于下限。");
    if (action === "solve" || next.mode === "solve") next = { ...next, interval };
    else {
      const view = evaluateSheet(next).view;
      next = { ...next, homeView: { ...view, x0: lo, x1: hi }, viewport: { ...view, x0: lo, x1: hi } };
    }
  }
  if (action === "slope" || action === "integral") {
    const row = targetLine(next, args);
    if (action === "slope") {
      if (args.at === undefined) throw Error("请给出切点的横坐标。");
      next = { ...next, probe: { kind: "slope", lineID: row.id, at: args.at } };
    } else {
      if (!interval) throw Error("请给出定积分的上下限。");
      next = { ...next, probe: { kind: "integral", lineID: row.id, interval } };
    }
  }
  return next;
}

function summary(doc: Calculation, sheet: Sheet, result?: MathResult) {
  const lines = [...sheet.facts.map((f) => f.name + " " + f.value)];
  for (const row of sheet.rows)
    if (row.value !== undefined) lines.unshift(row.line.text + " = " + display(row.value, 12));
  if (result?.kind === "slope") lines.push("导数 " + result.derivative);
  if (result?.kind === "solve" && result.roots.length) {
    lines.push("最大代回残差 " + display(Math.max(...result.roots.map((r) => r.residual)), 5));
  }
  if (result?.kind === "solve" && result.residual !== undefined)
    lines.push("最大代回残差 " + display(result.residual, 5));
  if (doc.model) lines.push(sheet.model.formula, sheet.model.conditions);
  const parameters = [
    ...sheet.parameterNames,
    ...(doc.model ? modelParams[doc.model].map((v) => v.key) : []),
  ];
  if (parameters.length)
    lines.push(parameters.map((k) => k + " = " + display(doc.parameters[k]?.value ?? 1)).join("，"));
  if (sheet.graph) lines.push(...sheet.curves.filter((c) => !c.hidden).map((c) => c.label));
  return [...lines, ...sheet.notices].join("\n");
}
function preview(sheet: Sheet): ScientificOutput["mathPreview"] {
  const size = { width: 176, height: 54 },
    map = projection(sheet.view, size.width, size.height);
  const layers = sheet.curves
    .filter((c) => !c.hidden)
    .slice(0, 5)
    .map((c) => ({ path: drawPath(c, sheet.view, size), color: c.color, dashed: c.dashed }));
  const points = sheet.pairs?.summary.points ?? [];
  const dots = points
    .filter((_, i) => i % Math.max(1, Math.ceil(points.length / 48)) === 0)
    .map((p) => ({ x: map.x(p.x), y: map.y(p.y) }))
    .filter((p) => p.x >= 0 && p.x <= size.width && p.y >= 0 && p.y <= size.height);
  return layers.length || dots.length ? { layers, dots } : undefined;
}
export async function executeCalculator(raw: unknown, options: ToolOptions): Promise<string> {
  const parsed = argsSchema.safeParse(raw);
  if (!parsed.success) throw Error("请提供计算动作和有效的算式、参数或范围。");
  const args = parsed.data;
  const { context, projectID, anchor, signal, canWrite, question } = options;
  signal.throwIfAborted();
  const bound = context?.kind === "calculator" ? context.sourceID : undefined;
  const id = args.id ?? bound;
  const edit = changesExisting(args) || (args.action === "overlay" && !!id);
  if (edit && !id) throw Error("请先打开或指定要修改的计算页。");
  if (edit && args.action !== "inspect" && args.id && args.id !== bound)
    throw Error("请先打开要修改的计算页，以免改动另一个结果。");
  if (
    args.action === "update" &&
    !/改|调|设|换|使用|更新|变成|隐藏|显示|步长|范围|[=＝]|update|change|set/i.test(question)
  )
    throw Error("需要明确指定要改动的参数或曲线。");
  let session: CalculationSession | undefined;
  if (id && (edit || bound)) session = await loadPage(projectID, id);
  const base = session?.current ?? blank(projectID);
  if (edit && anchor && (base.id !== anchor.id || anchor.revision !== base.revision)) throw Error(obsolete);
  if (args.action === "inspect") {
    const page = evaluateSheet(base);
    const native = page.request ? await runNative(base, page.request, signal, options.api) : undefined;
    if (session && session.current.revision !== base.revision) throw Error(obsolete);
    return [
      base.title,
      summary(base, withResult(base, page, native), native),
      page.error,
      ...page.rows.map((r) => r.issue),
    ]
      .filter(Boolean)
      .join("\n");
  }
  const writable = canWrite();
  if (edit && !writable && args.action !== "residuals")
    throw Error("当前对话只读，请切换到可写模式后再修改计算页。");
  let doc = propose(base, args, question);
  if (args.action === "overlay") {
    if (doc.matrix || (doc.formulas.length >= 3 && doc.mode === "solve"))
      throw Error("请先打开需要叠加数据的函数图。");
    const dataID = args.dataID ?? (context?.kind === "data" ? context.sourceID : undefined);
    if (!dataID || args.x === undefined || args.y === undefined)
      throw Error("请明确选择项目中的数据表及 X、Y 两列。");
    const data = await readProjectDocument<TableRecord>("analysis", projectID, dataID);
    const table = data?.tables[args.tableIndex ?? 0];
    if (!data || !table) throw Error("当前项目中没有找到所选数据表。");
    doc = overlay(doc, selectedPairs(data, table, args.x, args.y, args.interval?.[0], args.interval?.[1]));
    if (args.fit !== undefined) doc = { ...doc, fit: args.fit };
  }
  const sheet = evaluateSheet(doc);
  if (args.action === "solve" && !/示例|演示|滑块|样例|demo|example/i.test(question)) {
    const free = sheet.parameterNames.filter((k) => !Object.hasOwn(doc.parameters, k));
    if (free.length) throw Error("请给出 " + free.join("、") + " 的值，或指定用滑块探索参数。");
  }
  const issue = sheet.error ?? sheet.rows.find((r) => r.issue)?.issue;
  if (issue) throw Error(issue);
  if (args.action === "evaluate" && sheet.graph) throw Error("算式仍含变量，请给出变量值或选择绘图。");
  if (
    (args.action === "slope" || args.action === "integral") &&
    sheet.request?.task.operation !== args.action
  )
    throw Error("请选择以 x 为自变量的可见函数。");
  signal.throwIfAborted();
  const result = sheet.request ? await runNative(doc, sheet.request, signal, options.api) : undefined;
  const final = withResult(doc, sheet, result);
  if (args.action === "residuals" && final.pairs) {
    const report = await compareResiduals(final.pairs, final.curves, signal);
    if (!report.count) throw Error("没有各条曲线都能预测的观测点。请检查曲线与定义域。");
    final.facts.unshift(
      { name: "共同配对", value: report.count + " 对" },
      ...report.lines.map((line) => ({
        name: line.label,
        value:
          "RMSE " +
          display(line.rmse, 6) +
          "，MAE " +
          display(line.mae, 6) +
          "，最大偏差在第 " +
          line.worst!.row +
          " 行",
      })),
    );
  }
  if (!edit)
    for (const row of sheet.rows)
      if (row.value !== undefined) doc = remember(doc, row.line.text, row.value, row.line);
  const details = summary(doc, final, result);
  signal.throwIfAborted();
  if (!writable) return details + "\n当前对话只读，未保存计算页。";
  if (!canWrite()) throw Error("项目或对话权限已变更，未保存计算页。");
  const saved =
    edit && session
      ? await session.apply(doc, base.revision, signal)
      : (await storePage(doc, signal)).current;
  signal.throwIfAborted();
  const graphical = final.graph;
  const figures = final.curves.filter((c) => !c.hidden).length;
  const caption = saved.matrix
    ? "矩阵运算"
    : saved.ode
      ? "一阶初值问题"
      : graphical
        ? saved.model
          ? modelNames[saved.model]
          : final.solving
            ? "方程求解"
            : figures + " 条曲线"
        : "科学计算";
  options.onOutput?.({
    context: { kind: "calculator", namespace: calculatorNamespace, sourceID: saved.id, title: saved.title },
    title: saved.title,
    caption,
    summary: details,
    facts: final.facts.slice(0, 4),
    mathPreview: graphical ? preview(final) : undefined,
  });
  if (!graphical) return details;
  const head = edit
    ? "已更新当前计算页。"
    : saved.model
      ? modelNames[saved.model] + (args.example ? "示例" : "") + "。"
      : final.solving
        ? ""
        : figures
          ? "已绘制 " + figures + " 条曲线。"
          : "已叠加所选数据。";
  return [
    head,
    final.facts
      .slice(0, 6)
      .map((f) => f.name + " " + f.value)
      .join("，"),
    ...final.notices,
  ]
    .filter(Boolean)
    .join("\n");
}
