/** The renderer and the native worker exchange data, never executable source. */
export type Angle = "rad" | "deg";
export const functions = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "ln",
  "log10",
  "exp",
  "sqrt",
  "abs",
  "sinh",
  "cosh",
  "tanh",
] as const;
export type FunctionName = (typeof functions)[number];
export type Operator = "+" | "-" | "*" | "/" | "^";
export type Expr =
  | { t: "num"; v: string }
  | { t: "sym"; v: string }
  | { t: "un"; op: "neg" | "deg" | FunctionName; a: Expr }
  | { t: "bin"; op: Operator; a: Expr; b: Expr };

export type Bindings = Readonly<Record<string, number>>;
export interface Parsed {
  left: Expr;
  right?: Expr;
  symbols: string[];
}
export const maxNodes = 120,
  maxDepth = 28,
  maxCharacters = 384;
export const validName = /^[a-z][0-9]{0,2}$/;
export const isParameter = (s: string) => validName.test(s) && !["e", "x", "y"].includes(s);
export const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,3})?$/;
export function allowedNumber(v: string) {
  if (v.length > 32 || !decimal.test(v) || !Number.isFinite(+v)) return false;
  const [mantissa, power] = v.split("e");
  return (!power || Math.abs(+power) <= 324) && (+v !== 0 || !/[1-9]/.test(mantissa!));
}
export function literal(v: number): Expr {
  if (!Number.isFinite(v)) throw new Error("数值超出范围。");
  return v < 0 ? { t: "un", op: "neg", a: literal(-v) } : { t: "num", v: String(v) };
}
export function binary(op: Operator, a: Expr, b: Expr): Expr {
  return { t: "bin", op, a, b };
}
export class MathInputError extends Error {
  constructor(
    message: string,
    readonly position: number,
  ) {
    super(message + "（第 " + (position + 1) + " 位）");
    this.name = "MathInputError";
  }
}
const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const subscripts = "₀₁₂₃₄₅₆₇₈₉";
export function normalizeMath(source: string): string {
  return source
    .replace(
      /⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu,
      (power) => "^" + [...power].map((c) => (c === "⁻" ? "-" : superscripts.indexOf(c))).join(""),
    )
    .replace(/[₀₁₂₃₄₅₆₇₈₉]/gu, (c) => String(subscripts.indexOf(c)))
    .replace(/[−–﹣－]/gu, "-")
    .replace(/[×·⋅＊]/gu, "*")
    .replace(/[÷／]/gu, "/")
    .replace(/[（]/gu, "(")
    .replace(/[）]/gu, ")")
    .replace(/＝/g, "=")
    .replace(/[＋]/gu, "+")
    .replace(/[０-９]/gu, (c) => String(Number(c.normalize("NFKC"))))
    .replace(/．/g, ".")
    .replaceAll("**", "^")
    .toLowerCase();
}

interface Token {
  text: string;
  at: number;
  type: "number" | "identifier" | "op" | "end";
}
const functionNames = new Set<string>(functions);
const aliases = new Map([
  ["π", "pi"],
  ["√", "sqrt"],
  ["lg", "log10"],
  ["arcsin", "asin"],
  ["arccos", "acos"],
  ["arctan", "atan"],
]);
function tokenize(input: string) {
  const s = normalizeMath(input),
    tokens: Token[] = [];
  // Only a complete exponent belongs to a number. 2e is 2 × Euler's number.
  const token = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z]+[0-9]*|[π√]|[=+\-*/^°()]|./guy;
  for (const match of s.matchAll(token)) {
    const part = match[0],
      at = match.index!;
    if (/^\s/.test(part)) continue;
    if (tokens.length >= maxNodes * 2) throw new MathInputError("表达式太长，请拆成两行", at);
    if (/^[0-9.]/.test(part)) {
      if (!allowedNumber(part)) throw new MathInputError("请检查数字格式或数量级", at);
      tokens.push({ type: "number", text: part, at });
    } else if (/^[a-zπ√]/.test(part)) {
      const text = aliases.get(part) ?? part;
      if (text === "log") throw new MathInputError("请用 ln 或 log10 指明对数的底", at);
      if (!functionNames.has(text) && !validName.test(text) && !["pi", "ans"].includes(text)) {
        throw new MathInputError("无法识别 " + part.slice(0, 24) + "，变量相乘请写 *", at);
      }
      tokens.push({ type: "identifier", text, at });
    } else if (/^[=+\-*/^°()]$/.test(part)) tokens.push({ type: "op", text: part, at });
    else throw new MathInputError("不支持符号 “" + part + "”", at);
  }
  tokens.push({ type: "end", text: "", at: s.trimEnd().length });
  return tokens;
}

/** Right-associative power, with unary sign below power and above multiplication. */
export function parseMath(input: string): Parsed {
  if (input.length > maxCharacters) throw new MathInputError("表达式太长，请拆分计算", maxCharacters);
  const tokens = tokenize(input);
  let i = 0,
    recursion = 0,
    count = 0;
  const peek = () => tokens[i]!;
  const take = (text: string) => peek().text === text && !!tokens[i++];
  const symbols = new Set<string>();
  const fail = (message: string): never => {
    throw new MathInputError(message, peek().at);
  };
  function node(e: Expr): Expr {
    if (++count > maxNodes) fail("表达式过于复杂");
    return e;
  }
  function group() {
    if (!take("(")) fail("函数参数请用括号括起");
    const e = sum();
    if (!take(")")) fail("缺少右括号");
    return e;
  }
  function atom(): Expr {
    const { text, type } = peek();
    if (text === "(") return group();
    if (type === "number") {
      i++;
      return node({ t: "num", v: text });
    }
    if (type === "identifier") {
      i++;
      if (functionNames.has(text)) {
        if (text === "sqrt" && peek().type === "number") return node({ t: "un", op: "sqrt", a: atom() });
        return node({ t: "un", op: text as FunctionName, a: group() });
      }
      if (text !== "pi" && text !== "e") symbols.add(text);
      return node({ t: "sym", v: text });
    }
    return fail("此处需要数字、变量或左括号");
  }
  function signed(): Expr {
    if (++recursion > maxDepth) fail("嵌套太深");
    let e: Expr;
    if (take("-")) e = node({ t: "un", op: "neg", a: signed() });
    else if (take("+")) e = signed();
    else {
      e = atom();
      if (take("°")) e = node({ t: "un", op: "deg", a: e });
      if (take("^")) e = node(binary("^", e, signed()));
    }
    recursion--;
    return e;
  }
  function product(): Expr {
    let e = signed(),
      divided = false;
    for (;;) {
      const tok = peek();
      let op: "*" | "/";
      if (take("*")) op = "*";
      else if (take("/")) op = "/";
      else if (tok.type === "identifier" || tok.text === "(") {
        if (divided) fail("除法后请用 * 或括号明确分母范围");
        op = "*";
      } else break;
      e = node(binary(op, e, signed()));
      divided = op === "/";
    }
    return e;
  }
  function sum(): Expr {
    let e = product();
    while (peek().text === "+" || peek().text === "-") {
      const op = tokens[i++]!.text as Operator;
      e = node(binary(op, e, product()));
    }
    return e;
  }
  const left = sum(),
    right = take("=") ? sum() : undefined;
  if (peek().type !== "end") fail(peek().text === "=" ? "一行只支持一个等号" : "请检查括号和乘号");
  for (const e of [left, right]) if (e && depth(e) > maxDepth) fail("运算层次过多，请分行");
  return { left, right, symbols: [...symbols] };
}

function depth(e: Expr): number {
  if (e.t === "bin") return 1 + Math.max(depth(e.a), depth(e.b));
  return e.t === "un" ? 1 + depth(e.a) : 1;
}
export function expressionValue(p: Parsed): Expr {
  return p.right ? binary("-", p.left, p.right) : p.left;
}
export function isSymbol(e: Expr, name: string) {
  return e.t === "sym" && e.v === name;
}

/** Invalid real arithmetic propagates a gap, including in 0 * undefined and 1 / undefined. */
function unary(op: Extract<Expr, { t: "un" }>["op"], a: number, unit: number): number {
  if (!Number.isFinite(a)) return NaN;
  switch (op) {
    case "neg":
      return -a;
    case "deg":
      return unit === 1 ? a * (Math.PI / 180) : a;
    case "sin":
      return Math.sin(a * unit);
    case "cos":
      return Math.cos(a * unit);
    case "tan":
      return Math.abs(Math.cos(a * unit)) < 1e-14 ? NaN : Math.tan(a * unit);
    case "asin":
      return Math.asin(a) / unit;
    case "acos":
      return Math.acos(a) / unit;
    case "atan":
      return Math.atan(a) / unit;
    case "ln":
      return Math.log(a);
    default:
      return Math[op](a);
  }
}
function combine(op: Operator, a: number, b: number) {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
  switch (op) {
    case "+":
      return a + b;
    case "-":
      return a - b;
    case "*":
      return a * b;
    case "/":
      return b === 0 ? NaN : a / b;
    case "^":
      return a === 0 && b <= 0 ? NaN : a ** b;
  }
}
export type CurveFn = (x: number) => number;
/** Compile closures once per parameter set. No string evaluation, even in the plot sampler. */
export function evaluator(e: Expr, bindings: Bindings = {}, angle: Angle = "rad", variable = "x"): CurveFn {
  const unit = angle === "deg" ? Math.PI / 180 : 1;
  function compile(term: Expr): CurveFn {
    if (term.t === "num") {
      const v = Number(term.v);
      return () => v;
    }
    if (term.t === "sym") {
      if (term.v === variable) return (x) => x;
      const v =
        term.v === "pi"
          ? Math.PI
          : term.v === "e"
            ? Math.E
            : Object.hasOwn(bindings, term.v)
              ? bindings[term.v]!
              : undefined;
      if (v === undefined || !Number.isFinite(v))
        throw new Error(
          term.v === "ans" ? "请先计算一个结果，再使用 Ans。" : "请为 " + term.v + " 设置数值。",
        );
      return () => v;
    }
    const a = compile(term.a);
    if (term.t === "un") return (x) => unary(term.op, a(x), unit);
    const b = compile(term.b);
    return (x) => combine(term.op, a(x), b(x));
  }
  const compiled = compile(e);
  return (x) => {
    const y = compiled(x);
    return Number.isFinite(y) ? y : NaN;
  };
}
/** A tiny numerator can hide a pole between two pixels. Check denominators and
 * trigonometric branch boundaries even when the endpoint values look smooth. */
export function discontinuity(e: Expr, bindings: Bindings = {}, angle: Angle = "rad", variable = "x") {
  const tests: Array<(left: number, right: number) => boolean> = [];
  const sign = (v: Expr) => {
    const f = evaluator(v, bindings, angle, variable);
    tests.push((a, b) => {
      const l = f(a),
        r = f(b);
      return !Number.isFinite(l) || !Number.isFinite(r) || !l || !r || Math.sign(l) !== Math.sign(r);
    });
  };
  // Repeated factors, powers and |x-a| can touch zero without changing
  // denominator sign. Inspect the vanishing factors as well, once per tree.
  function zeroFactors(v: Expr) {
    if (v.t === "bin" && v.op === "*") {
      zeroFactors(v.a);
      zeroFactors(v.b);
      return;
    }
    if (v.t === "bin" && v.op === "^" && v.b.t === "num" && Number(v.b.v) > 0) {
      zeroFactors(v.a);
      return;
    }
    if (v.t === "un" && (v.op === "abs" || v.op === "sqrt" || v.op === "neg")) {
      zeroFactors(v.a);
      return;
    }
    sign(v);
  }
  function visit(part: Expr) {
    if (part.t === "bin") {
      if (part.op === "/") zeroFactors(part.b);
      if (part.op === "^" && part.b.t === "un" && part.b.op === "neg") zeroFactors(part.a);
      visit(part.a);
      visit(part.b);
    } else if (part.t === "un") {
      if (part.op === "tan") {
        const f = evaluator(part.a, bindings, angle, variable),
          half = angle === "deg" ? 180 : Math.PI;
        tests.push((a, b) => Math.floor(f(a) / half + 0.5) !== Math.floor(f(b) / half + 0.5));
      }
      visit(part.a);
    }
  }
  visit(e);
  return tests.length ? (a: number, b: number) => tests.some((test) => test(a, b)) : undefined;
}
export function scalar(e: Expr, bindings: Bindings = {}, angle: Angle = "rad"): number {
  const value = evaluator(e, bindings, angle, "")(0);
  if (!Number.isFinite(value)) throw new Error("结果未定义或超出实数范围。请检查除数、幂和函数定义域。");
  return value;
}
export function formatNumber(value: number, precision = 12) {
  if (!Number.isFinite(value)) return "未定义";
  return String(Number(value.toPrecision(precision))).replace(/-/g, "−");
}
