import { normalizeMath, parseMath } from "../../shared/calculator/expression";
import type { ResearchToolCall, ConversationContext } from "../research/types";
import type { Model } from "./document";

const quantity = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/.source;
const rangePattern = new RegExp(
  "[\\[【(]\\s*(" + quantity + "|[-+]?π|[-+]?pi)\\s*[,，]\\s*(" + quantity + "|[-+]?π|[-+]?pi)\\s*[\\]】)]",
  "i",
);
const toRange = new RegExp(
  "(?:从|在|区间|范围|时间|积分|from)\\s*(" +
    quantity +
    "|[-+]?π|[-+]?pi)\\s*(?:到|至|~|～|to)\\s*(" +
    quantity +
    "|[-+]?π|[-+]?pi)",
  "i",
);
const atPattern = new RegExp("\\bx\\s*(?:=|取|为)\\s*(" + quantity + ")\\s*(?:处|时|附近|的|$)");
const parameterPattern = new RegExp(
  "(?:^|[\\s,，、；]|把|将|的|令|设置|调整|修改|让)([a-z][0-9]{0,2}|α|时间|波速|长度|模态|热扩散率|扩散系数|初始浓度|初始值|振幅|阻尼比)\\s*(?:=|改(?:成|为)?|设(?:成|为)?|调(?:到|为|成)|取|变为|为)\\s*(" +
    quantity +
    ")",
  "g",
);
const ordinal = /第\s*([一二三四五六七八九十]|\d{1,2})\s*(?:条|个|行)/;
const order = (v: string) => Number(v) || "零一二三四五六七八九十".indexOf(v);
const num = (v: string) => (/π|pi/i.test(v) ? (v.startsWith("-") ? -Math.PI : Math.PI) : Number(v));
const letters: Record<string, string> = {
  α: "d",
  时间: "t",
  波速: "c",
  长度: "l",
  模态: "n",
  热扩散率: "d",
  扩散系数: "d",
  初始浓度: "a",
  初始值: "a",
  振幅: "a",
  阻尼比: "z",
};
const sliderPattern = new RegExp(
  "^(?:把|将|设置|调整|修改)?(?:滑块|参数)?([a-z]\\d{0,2}|α|时间|波速|长度|模态|热扩散率|扩散系数|阻尼比|振幅)(?:的)?(?:滑块)?" +
    "(?:范围(?:改成|改为|设为|调到|从|为|=)?[\\[【]?(" +
    quantity +
    ")(?:(?:到|至|～|~|,|，))(" +
    quantity +
    ")[\\]】]?)?" +
    "(?:[，,、]?步长(?:改成|改为|设为|调到|为|=)?(" +
    quantity +
    "))?$",
);
const example = /示例|例子|演示|样例|举例|模板|demo|example/;
const skip =
  /文献|综述|检索|查阅|论文|doi\b|hplc|色谱|光谱|波函数|峰面积|实验方案|实验设计|分子结构|反应式|终端|命令行|脚本|代码|不要(?:算|画|计算|调用|执行|运行)|仅解释|只解释|如何|是什么|为什么|怎么|教程|原理|搜索|导出|\.csv\b|\.xlsx\b/i;
const graphVerb = /绘制|绘图|画|作图|图像|plot\b|graph\b/i;
const equationVerb = /求解|解方程|求根|联立|解出|^解\s*|^solve\b/i;
const derive = /求导|求.*斜率|切线|导数|derivative|tangent/i;

function recognizeModel(text: string): Model | undefined {
  if (/阻尼振动|阻尼振子|damped oscillator/.test(text)) return "damped";
  if (/拉普拉斯方程|laplace equation/.test(text)) return "laplace";
  if (/热传导|热方程|一维扩散|heat equation/.test(text)) return "heat";
  if (/弦振动|波动方程|wave equation/.test(text)) return "wave";
  if (/一级(?:反应|衰减|动力学)|一阶(?:衰减|反应)/.test(text)) return "kinetics";
  if (/指数(?:增长|衰减)|一阶增长/.test(text)) return "growth";
  if (/标准曲线|标定曲线/.test(text) && example.test(text)) return "calibration";
}
function expressionOK(s: string) {
  if (!s || s.length > 384) return false;
  try {
    parseMath(s.replace(/^[fgh]\s*\(\s*x\s*\)\s*=/, "y="));
    return true;
  } catch {
    return false;
  }
}
function params(text: string) {
  const p: Record<string, number> = {};
  for (const [, k, v] of text.matchAll(parameterPattern)) {
    if (k === "x" || k === "y") continue;
    p[letters[k!] ?? k!] = Number(v);
  }
  return p;
}
function modelParameters(model: Model, text: string) {
  const p = params(text);
  const extra: Record<string, string> = {
    阻尼比: "z",
    固有角频率: "w",
    初始位移: "a",
    初始速度: "v",
    高度: "h",
    ζ: "z",
    ω0: "w",
  };
  if (model === "damped" || model === "laplace")
    for (const [key, alias] of Object.entries(extra)) {
      const found = text.match(new RegExp(key + "\\s*(?:为|=|设为|取)?\\s*(" + quantity + ")"));
      if (found) p[alias] = Number(found[1]);
    }
  for (const [word, key] of Object.entries(letters)) {
    const found = text.match(new RegExp(word + "\\s*(?:设为|取|为|=)?\\s*(" + quantity + ")"));
    if (found && key !== "t") p[key] = num(found[1]!);
  }
  if (model === "heat" || model === "wave") {
    const initial = text.match(
      /初(?:始|值|温|位移)[^，,。\n]*?(?:(-?\d+(?:\.\d+)?)\s*\*?\s*)?sin\(\s*(\d*)\s*\*?\s*(?:π|pi)\s*\*?\s*x\s*(?:\/\s*(l|\d+(?:\.\d+)?))?\s*\)/,
    );
    if (initial) {
      const denominator = initial[3] === "l" ? p.l : Number(initial[3] ?? 1);
      if (denominator && p.l !== undefined) {
        const n = (Number(initial[2] || 1) * p.l) / denominator;
        if (Number.isInteger(n) && n > 0) {
          p.n ??= n;
          p.a ??= Number(initial[1] ?? 1);
        }
      }
    }
    if (p.t === undefined && /滑块|随时间|播放|初始时刻/.test(text)) p.t = 0;
  }
  if (model === "growth") {
    const r = text.match(/(?:y['′]|dy\/dt)\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)?)\s*\*?\s*y/);
    if (r) p.r = Number(r[1] === "-" ? "-1" : r[1] === "+" || !r[1] ? "1" : r[1]);
    const initial = text.match(new RegExp("y\\(0\\)\\s*=\\s*(" + quantity + ")"));
    if (initial) p.a = num(initial[1]!);
  }
  return p;
}
function math(args: Record<string, unknown>): ResearchToolCall {
  return { action: "tool", tool: "calculate_math", arguments: args };
}
const lineColors: Record<string, string> = {
  红: "#d94449",
  蓝: "#1469ed",
  绿: "#008777",
  青: "#078a9e",
  紫: "#8257cb",
  橙: "#c46115",
  黑: "#1d2b47",
  粉: "#cc4378",
};
/** Restrict deterministic style edits to one named row. Do not discard a trailing instruction. */
function styleChange(text: string, line: number | undefined) {
  if (!line) return;
  const verb = text
    .replace(ordinal, "")
    .replace(/^(把|将|让)/, "")
    .replace(/^(?:函数|曲线|线条|线|图像)?(?:的)?/, "")
    .trim();
  if (/^(?:隐藏|显示|重新显示|取消隐藏)(?:这条)?(?:曲线|函数|线条|线)?$/.test(verb))
    return math({ action: "update", line, style: { hidden: verb.startsWith("隐藏") } });
  const change = verb.match(
    /^(?:颜色|线型|样式)?\s*(?:调成|调为|变成|改成|改为|改用|切换到|换成|设为|设成|用)\s*(?:([红蓝绿青紫橙黑粉])色?|(#[0-9a-f]{6}))?\s*(虚线|实线)?$/,
  );
  if (change && (change[1] || change[2] || change[3]))
    return math({
      action: "update",
      line,
      style: {
        ...(change[1] || change[2] ? { color: change[2] ?? lineColors[change[1]!] } : {}),
        ...(change[3] ? { dashed: change[3] === "虚线" } : {}),
      },
    });
}
function matrixCall(text: string) {
  const method = /行列式|\bdet\b/.test(text)
    ? "det"
    : /求逆|逆矩阵|的逆|\binv\b/.test(text)
      ? "inverse"
      : /特征值|\beig\b/.test(text)
        ? "eigen"
        : /秩|\brank\b/.test(text)
          ? "rank"
          : /矩阵乘|相乘|乘积/.test(text)
            ? "multiply"
            : /线性方程组|ax\s*=\s*b/.test(text)
              ? "linear"
              : undefined;
  if (!method) return;
  const bodies = text.replaceAll("，", ",").match(/\[\s*\[[0-9e+.,\s\]\[-]+?\]\s*\]/g);
  if (!bodies || bodies.length > 2) return;
  try {
    const [a, b] = bodies.map((body) => JSON.parse(body));
    return math({ action: "matrix", matrix: b ? { method, a, b } : { method, a } });
  } catch {
    return;
  }
}
function odeCall(text: string, interval?: number[]) {
  const match = text.match(/(?:dy\s*\/\s*dx|y['′])\s*=\s*([^,，;；\n]+)/);
  if (!match) return;
  const initial = text.match(new RegExp("y\\(\\s*(" + quantity + ")\\s*\\)\\s*=\\s*(" + quantity + ")"));
  const stop = text.match(new RegExp("(?:到|终点|求)\\s*(?:x\\s*=\\s*)?(" + quantity + ")"));
  const step = text.match(new RegExp("步长\\s*(?:为|=|设为)?\\s*(" + quantity + ")"));
  if (!initial || (!stop && !interval)) return;
  const rhs = match[1]!.trim();
  if (!expressionOK(rhs)) return;
  if (interval && interval[0] !== num(initial[1]!)) return;
  const spec = {
    rhs,
    start: num(initial[1]!),
    end: interval?.[1] ?? num(stop![1]!),
    initial: num(initial[2]!),
  };
  return math({ action: "ode", ode: step ? { ...spec, step: num(step[1]!) } : spec });
}

/** Resolve only direct requests whose operands are in the user text. Richer prose
 * is handled by the existing model planner using the same checked tool. */
export function mathIntent(
  question: string,
  context?: ConversationContext,
  explicit = false,
): ResearchToolCall | undefined {
  if (!question || question.length > 2000 || skip.test(question)) return;
  const text = normalizeMath(question.trim())
    .replace(/[。!！?？]+$/, "")
    .replace(/^(?:(?:麻烦|请|能否|可以|帮我|给我|我想|用计算器|仅|只|一下)\s*)+/, "")
    .trim();
  const bound = context?.kind === "calculator";
  const slider = (bound || explicit) && text.replace(/\s/g, "").match(sliderPattern);
  if (slider && (slider[2] || slider[4])) {
    return math({
      action: "update",
      slider: {
        name: letters[slider[1]!] ?? slider[1],
        ...(slider[2] ? { min: num(slider[2]), max: num(slider[3]!) } : {}),
        ...(slider[4] ? { step: num(slider[4]) } : {}),
      },
    });
  }
  const intervalMatch = text.match(rangePattern) ?? text.match(toRange);
  const interval = intervalMatch ? [num(intervalMatch[1]!), num(intervalMatch[2]!)] : undefined;
  const angle = /角度制|\bdeg\b/.test(text) ? "deg" : /弧度制|\brad\b/.test(text) ? "rad" : undefined;
  const opt = { ...(angle ? { angle } : {}), ...(interval ? { interval } : {}) };
  if (
    bound &&
    /^(?:对比|比较|查看|检查|显示|分析|打开|计算)(?:这些|当前|两个|这两条|模型|曲线|图中|的|\s)*(?:残差|误差|RMSE)$/i.test(
      text,
    )
  )
    return math({ action: "residuals" });
  const advanced = matrixCall(text) ?? odeCall(text, interval);
  if (advanced) return advanced;
  if (
    bound &&
    /^(?:查看|读取|列出|显示|检查)(?:当前|这个|本页|这张图的)?(?:计算|参数|公式|函数|计算结果|计算页|图中参数)$/.test(
      text,
    )
  )
    return math({ action: "inspect" });
  const model =
    recognizeModel(text) ??
    (/(?:y['′]|dy\/dt)\s*=\s*[+-]?[\d.]*\s*\*?\s*y\s*[,，;；]/.test(text) && /y\(0\)\s*=/.test(text)
      ? "growth"
      : undefined);
  const lineToken = text.match(ordinal),
    line = lineToken ? order(lineToken[1]!) : undefined;
  const variables = model ? modelParameters(model, text) : params(text);
  if (model) {
    if (
      bound &&
      !example.test(text) &&
      Object.keys(variables).length &&
      /改为|改成|调到|调成|调整|设为/.test(text) &&
      !/边界|两端|初速度|初值|外力|正弦|sin\(|cos\(/.test(text)
    )
      return math({ action: "update", model, parameters: variables, ...(line ? { line } : {}) });
    if (!example.test(text) && !graphVerb.test(text) && !/算|解|设|打开|显示|比较|求/.test(text)) return;
    if (model === "kinetics") {
      const constants = text.match(
        new RegExp(
          "k\\s*(?:分别)?\\s*(?:是|为|=|取)?\\s*(" +
            quantity +
            ")\\s*(?:和|、|,|，|及|与|以及|and)\\s*(" +
            quantity +
            ")",
        ),
      );
      if (constants) {
        variables.k1 = num(constants[1]!);
        variables.k2 = num(constants[2]!);
        delete variables.k;
      }
      const initial = text.match(new RegExp("(?:c0|初始浓度)\\s*(?:为|=|取)?\\s*(" + quantity + ")"));
      if (initial) variables.a = num(initial[1]!);
    }
    return math({ action: "model", model, parameters: variables, ...opt, example: example.test(text) });
  }
  if (bound || explicit) {
    const style = styleChange(text, line);
    if (style) return style;
    if (angle && /^(?:切换|切换到|换成|改成|使用|改为|设为)?(?:角度制|弧度制|deg|rad)$/.test(text))
      return math({ action: "update", angle });
    if (line && /改成|改为|替换为|换成|修改为/.test(text)) {
      const tail = text
        .split(/改成|改为|替换为|换成|修改为/)
        .at(-1)!
        .split(/[，,。；]/)[0]!
        .trim();
      if (expressionOK(tail) && !Object.keys(variables).length)
        return math({ action: "update", line, expressions: [tail] });
    }
    if (
      Object.keys(variables).length &&
      !/^(?:画|解|求|联立)/.test(text) &&
      /改成|改为|调到|调为|设为|调成|只改|^把|^将|^令|调整|^参数|^([a-w][0-9]{0,2}|α)\s*=/.test(text)
    )
      return math({ action: "update", parameters: variables, ...(line ? { line } : {}) });
    if (/(?:添加|加上|叠加|再画|增加|加一条)/.test(text)) {
      const tail = text
        .replace(/^.*?(?:添加|加上|叠加|再画|增加|加一条)\s*(?:一条曲线|一条|曲线|函数)?\s*/, "")
        .trim();
      if (expressionOK(tail)) return math({ action: "append", expressions: [tail] });
    }
  }
  const at = text.match(atPattern);
  const tangent = derive.test(text) && at;
  const integral = /积分|integral/.test(text) && interval;
  const plot = graphVerb.test(text),
    solve = equationVerb.test(text);
  const body = text
    .replace(rangePattern, "")
    .replace(toRange, "")
    .replace(/(?:使用|按|用|在)?(?:角度制|弧度制|\bdeg\b|\brad\b)(?:模式)?(?:下)?/g, "")
    .replace(
      /^(?:请|求|解|出|计算器|计算|一下|算出|算|绘制|画出|画|绘图|作图|在|上|同一张图|同时|两条|函数图像|函数|联立|方程组?|求根|求导|标出|对|积分|定积分|solve\b|plot\b|graph\b|calculate\b|[ :：，,])+/i,
      "",
    );
  const expressions: string[] = [];
  for (let candidate of body
    .replace(/[，,]\s*给[^，,]*滑块.*$/, "")
    .split(/[，,；;\n]|和|以及|与|、|\band\b/)) {
    if (integral)
      candidate = candidate
        .replace(/(?:在\s*)?(?:区间\s*)?(?:上\s*)?(?:的\s*)?(?:定积分|积分)\s*$/, "")
        .replace(/^(?:求|计算)?(?:在\s*)?(?:区间\s*)?上(?:的)?$/, "");
    if (/切线|导数/.test(candidate) && at && atPattern.test(candidate) && !candidate.includes("在")) continue;
    candidate = candidate
      .replace(
        /(?:并|然后|在图上|给.*加滑块|画出图像|标出.*根|的图像|的根|的解|的零点|的定积分|处的切线|求导).*$/,
        "",
      )
      .replace(/在\s*x\s*=.*$/, "")
      .replace(/(?:的|等于多少|是多少|=)\s*$/, "")
      .trim();
    if (!candidate || /滑块|切线|导数|区间|保留|精度/.test(candidate)) continue;
    if (expressionOK(candidate)) expressions.push(candidate);
    else return;
  }
  if (!expressions.length && bound && (tangent || integral))
    return math({
      action: tangent ? "slope" : "integral",
      ...opt,
      ...(at ? { at: num(at[1]!) } : {}),
      ...(line ? { line } : {}),
    });
  if (!expressions.length || expressions.length > 12) return;
  if (tangent) return math({ action: "slope", expressions, at: num(at[1]!), ...opt });
  if (integral) return math({ action: "integral", expressions, ...opt });
  if (solve) return math({ action: "solve", expressions, ...opt });
  if (plot) return math({ action: "plot", expressions, ...opt });
  if (expressions.length > 1 && expressions.every((s) => s.includes("=")))
    return math({ action: "solve", expressions, ...opt });
  if (expressions.length !== 1) return;
  const expression = expressions[0]!;
  if (!explicit && !bound && !/[+*/^()=√π°]|\d\s*-\s*\d|(?:计算|求|算|等于)/.test(text)) return;
  if (!explicit && !bound && /^\d{4}-\d\d?-\d\d?$/.test(expression)) return;
  const parsed = parseMath(expression.replace(/^[fgh]\s*\(\s*x\s*\)\s*=/, "y="));
  if (parsed.right)
    return math({
      action: /^\s*(?:y|[fgh]\s*\(\s*x\s*\))\s*=/.test(expression) ? "plot" : "solve",
      expressions,
      ...opt,
    });
  if (parsed.symbols.some((n) => n !== "ans"))
    return bound || explicit ? math({ action: "plot", expressions, ...opt }) : undefined;
  return math({ action: "evaluate", expressions, ...opt });
}
