import type { Expr, Angle, Bindings } from "../../shared/calculator/expression";
import type { MathResult } from "../../shared/calculator/protocol";
import { lineAnswer, type Calculation } from "./document";
import type { Sheet } from "./evaluate";
import { modelValues } from "./models";

/** Produce a transparent recipe from the typed tree. No interpolation of editable
 * labels, source text, paths, chat content or arbitrary Python identifiers. */
function decimal(value: number | string) {
  const token = String(value);
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(token)) throw Error("数值无法导出。");
  if (/^(?:0|[1-9]\d{0,14})$/.test(token)) return "sp.Integer(" + token + ")";
  return "sp.Rational('" + token + "')";
}
function expression(e: Expr, bind: Bindings, angle: Angle): string {
  if (e.t === "num") return decimal(e.v);
  if (e.t === "sym") {
    if (e.v === "pi") return "sp.pi";
    if (e.v === "e") return "sp.E";
    if (Object.hasOwn(bind, e.v)) return decimal(bind[e.v]!);
    if (!/^[a-z]\d{0,2}$/.test(e.v)) throw Error("变量名无效。");
    return "v_" + e.v;
  }
  const a = expression(e.a, bind, angle);
  if (e.t === "bin")
    return "(" + a + " " + (e.op === "^" ? "**" : e.op) + " " + expression(e.b, bind, angle) + ")";
  if (e.op === "neg") return "(-" + a + ")";
  if (e.op === "deg") return angle === "deg" ? a : "(" + a + "*sp.pi/180)";
  const input = angle === "deg" && ["sin", "cos", "tan"].includes(e.op) ? "(" + a + "*sp.pi/180)" : a;
  if (e.op === "log10") return "sp.log(" + a + ", 10)";
  const name = e.op === "ln" ? "log" : e.op === "abs" ? "Abs" : e.op;
  const result = "sp." + name + "(" + input + ")";
  return angle === "deg" && ["asin", "acos", "atan"].includes(e.op) ? "(" + result + "*180/sp.pi)" : result;
}

export function pythonFor(doc: Calculation, sheet: Sheet, result?: MathResult) {
  const code = ["import sympy as sp", "import numpy as np", ""];
  const { task, bindings = {} } = sheet.request ?? {};
  if (task?.operation === "matrix") {
    code.push("A = np.array(" + JSON.stringify(task.a) + ", dtype=float)");
    if (task.b) code.push("B = np.array(" + JSON.stringify(task.b) + ", dtype=float)");
    code.push("print('rank:', np.linalg.matrix_rank(A))");
    if (task.method === "linear")
      code.push(
        "M = np.column_stack((A, B))",
        "if np.linalg.matrix_rank(M) > np.linalg.matrix_rank(A): print('inconsistent')",
        "elif np.linalg.matrix_rank(A) < A.shape[1]: print('underdetermined')",
        "else:",
        "    x = np.linalg.lstsq(A, B, rcond=None)[0]",
        "    print(x, np.max(np.abs(A@x-B)))",
      );
    if (task.method === "multiply") code.push("print(A @ B)");
    if (task.method === "det")
      code.push("print(sp.Matrix([[sp.Rational(str(v)) for v in row] for row in A]).det())");
    if (task.method === "inverse")
      code.push(
        "print(np.linalg.cond(A))",
        "if np.linalg.matrix_rank(A) == len(A): print(np.linalg.inv(A))",
        "else: print('singular')",
      );
    if (task.method === "eigen") code.push("print(np.linalg.eigvals(A))");
    return code.join("\n");
  }
  const vars = new Set<string>(task?.operation === "solve" ? task.variables : ["x"]);
  for (const r of sheet.rows) if (r.variable) vars.add(r.variable);
  for (const v of vars)
    if (/^[a-z]\d{0,2}$/.test(v)) code.push("v_" + v + " = sp.Symbol('" + v + "', real=True)");
  code.push("# " + (doc.angle === "deg" ? "角度制 DEG" : "弧度制 RAD"));
  const emit = (e: Expr) => expression(e, bindings, doc.angle);
  if (task?.operation === "ode") {
    code.push(
      "from scipy.integrate import solve_ivp",
      "v_y = sp.Symbol('y', real=True)",
      "rhs = sp.lambdify((v_x, v_y), " + emit(task.expression) + ", 'math')",
      "x0, x1, y0 = " + [task.start, task.end, task.initial].join(", "),
      "step, tol = " + task.step + ", " + task.tolerance,
      "xs = np.linspace(x0, x1, min(1200, max(1, int(np.ceil((x1-x0)/step-1e-11))))+1)",
      "def integrate(method, rtol, h):",
      "    s = solve_ivp(lambda x,y: [rhs(x, y[0])], (x0,x1), [y0], t_eval=xs, method=method, max_step=h, rtol=rtol, atol=rtol*.01)",
      "    if not s.success: raise ValueError(s.message)",
      "    return s.y[0]",
      "u = integrate('RK45', tol, step)",
      "v = integrate('DOP853', tol/4, step/2)",
      "print(v[-1], np.max(np.abs(u-v)))",
    );
  } else if (task?.operation === "solve") {
    const names = task.variables.map((v) => "v_" + v);
    const eqs = task.equations.map((e) => emit(e.left) + (e.right ? " - " + emit(e.right) : ""));
    code.push("equations = [" + eqs.join(", ") + "]");
    if (task.interval) {
      code.push(
        "from scipy.optimize import brentq",
        "import math",
        "f = sp.lambdify(" + names[0] + ", equations[0], 'math')",
        "grid = np.linspace(" + task.interval.join(", ") + ", 1025)",
        "roots = []",
        "for u, v in zip(grid, grid[1:]):",
        "    try:",
        "        x = brentq(f, u, v, xtol=1e-14, rtol=1e-14)",
        "        if math.isfinite(x) and abs(f(x)) <= 1e-8 and (not roots or abs(x - roots[-1]) > 1e-10 * max(1,abs(x))):",
        "            roots.append(x)",
        "            if len(roots) == 64: break",
        "    except (ArithmeticError, ValueError, RuntimeError):",
        "        continue",
        "print(roots)",
      );
    } else if (names.length > 1) code.push("print(sp.linsolve(equations, (" + names.join(", ") + ")))");
    else code.push("print(sp.solveset(equations[0], " + names[0] + ", domain=sp.S.Complexes))");
  } else if (task?.operation === "slope") {
    code.push(
      "f = " + emit(task.expression),
      "a = " + decimal(task.at),
      "y = f.subs(v_x, a)",
      "d = sp.diff(f, v_x)",
      "m = d.subs(v_x, a)",
      "tangent = m * (v_x - a) + y",
      "print('f(a), slope:', y.evalf(14), m.evalf(14))",
      "print('dy/dx:', d, 'tangent:', sp.simplify(tangent))",
    );
  } else if (task?.operation === "integral") {
    code.push(
      "from scipy.integrate import quad",
      "f = sp.lambdify(v_x, " + emit(task.expression) + ", 'math')",
      "value, error = quad(f, " + task.interval.join(", ") + ", epsabs=1e-10, epsrel=1e-10, limit=180)",
      "print(value, error)",
    );
  }
  const { x0, x1 } = sheet.view;
  if (sheet.graph) code.push("", "grid = np.linspace(" + [x0, x1].join(", ") + ", 501)");
  {
    const bind: Record<string, number> = {};
    for (const key of sheet.parameterNames) bind[key] = doc.parameters[key]?.value ?? 1;
    for (const [key, v] of Object.entries(doc.parameters)) bind[key] = v.value;
    for (const [i, row] of sheet.rows.entries()) {
      if (row.line.hidden || row.issue || !row.parsed) continue;
      if (sheet.solving && row.value === undefined) continue;
      const last = lineAnswer(doc, row.line);
      if (last !== undefined) bind.ans = last;
      else delete bind.ans;
      if (row.value !== undefined) {
        code.push("print(sp.N(" + expression(row.parsed.left, bind, doc.angle) + ", 15))");
      } else if (row.expression && row.variable) {
        const inputs = { ...bind };
        delete inputs[row.variable];
        const formula = expression(row.expression, inputs, doc.angle);
        code.push(
          "y" + (i + 1) + " = sp.lambdify(v_" + row.variable + ", " + formula + ", 'numpy')(grid)",
          "print('f" + (i + 1) + "', np.asarray(y" + (i + 1) + ").flatten()[:6])",
        );
      } else if (row.parsed.right)
        code.push("print('x =', " + expression(row.parsed.right, bind, doc.angle) + ")");
    }
  }
  if (doc.model) {
    const v = modelValues(doc);
    code.push("");
    if (doc.model === "heat" || doc.model === "wave") {
      code.push(
        "# 单一正弦初值，两端为零。单位 m、s。弦初速度为零。",
        "A, L, n, t = " + [v.a, v.l, v.n, v.t].join(", "),
        "x = np.linspace(0, L, 501)",
        "q = n*np.pi/L",
        "initial = A*np.sin(q*x)",
      );
      if (doc.model === "heat") code.push("alpha = " + v.d + "  # m²/s", "factor = np.exp(-alpha*q*q*t)");
      else code.push("c = " + v.c + "  # m/s", "factor = np.cos(c*q*t)", "print('T / s:', 2*L/(c*n))");
      code.push("u = initial * factor", "print('midpoint:', u[250])");
    }
    if (doc.model === "growth")
      code.push(
        "y0, r, t = " + [v.a, v.r, v.t].join(", ") + "  # r in s^-1, t in s",
        "y = y0*np.exp(r*grid[grid >= 0])",
        "print('y(t):', y0*np.exp(r*t))",
      );
    if (doc.model === "damped") {
      code.push(
        "# 自由阻尼振动。位移 m，时间 s，固有角频率 rad/s",
        "u0, v0, w, z, t = " + [v.a, v.v, v.w, v.z, v.t].join(", "),
        "def displacement(t):",
        "    if z < 1:",
        "        wd = w*np.sqrt(1-z*z)",
        "        return np.exp(-z*w*t)*(u0*np.cos(wd*t)+(v0+z*w*u0)*np.sin(wd*t)/wd)",
        "    if z == 1:",
        "        return np.exp(-w*t)*(u0+(v0+w*u0)*t)",
        "    q = np.sqrt((z-1)*(z+1))",
        "    r = -w/(z+q)",
        "    return np.exp(r*t)*(u0-(v0-r*u0)*np.expm1(-2*w*q*t)/(2*w*q))",
        "u = displacement(grid[grid >= 0])",
        "print('displacement:', displacement(t))",
      );
    }
    if (doc.model === "laplace") {
      code.push(
        "# 矩形区域上边界为单一正弦电势，其余三边电势为零，p=y/H",
        "A, L, H, n, p = " + [v.a, v.l, v.h, v.n, v.p].join(", "),
        "x = np.linspace(0, L, 501)",
        "q = n*np.pi/L",
        "z = q*H",
        "ratio = p if z < 1e-8 else np.exp(z*(p-1))*np.expm1(-2*p*z)/np.expm1(-2*z)",
        "u = A*np.sin(q*x)*ratio",
        "print('midpoint:', u[250])",
      );
    }
    if (doc.model === "kinetics") {
      code.push(
        "c0 = " + v.a + "  # mmol/L",
        "t = grid[grid >= 0]  # min",
        "for k in [" + [v.k1, v.k2].filter((_, i) => !doc.styles[i ? "k2" : "k1"]?.hidden).join(", ") + "]:",
        "    y = c0*np.exp(-k*t)",
        "    print('half-life / min:', np.log(2)/k if k and c0 else None)",
      );
    }
  }
  if (sheet.pairs && doc.observations) {
    const pairs = sheet.pairs.summary.points;
    code.push("");
    if (pairs.length <= 120) {
      code.push("data = np.array(" + JSON.stringify(pairs.map((p) => [p.x, p.y])) + ", dtype=float)");
    } else {
      code.push(
        "# 导出本页 CSV 后，指定其文件名。仅选配对数据行。",
        "import csv",
        "with open('data.csv', encoding='utf-8-sig', newline='') as fh:",
        "    data = np.array([[float(r[2]),float(r[3])] for r in csv.reader(fh) if r[0] in ('observed','simulated') and r[2] and r[3]])",
      );
    }
    code.push("print('paired:', len(data))");
    if (sheet.fit) {
      code.push("x, y = data.T");
      if (doc.manual) code.push("m, b = " + doc.manual.slope + ", " + doc.manual.intercept + "  # 手动调整");
      else
        code.push(
          "dx, dy = x-x.mean(), y-y.mean()",
          "m = (dx@dy)/(dx@dx)",
          "b = y.mean() - m*x.mean()",
          "print('R^2:', (dx@dy)**2/((dx@dx)*(dy@dy)) if (dy@dy)>0 else None)",
        );
      code.push("print('m, b:', m, b)");
      if (doc.response !== undefined)
        code.push("print('inverse:', (" + doc.response + " - b)/m if m != 0 else None)");
    }
  }
  if (result?.kind === "integral") code.push("# error 是自适应积分器估计的绝对误差。");
  return code.join("\n");
}
