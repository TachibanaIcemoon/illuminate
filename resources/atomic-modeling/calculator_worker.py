"""Line-delimited calculator protocol. Only validated numeric expression trees cross this boundary."""
import json
import math
import re
import sys
import warnings
from decimal import Decimal

# Keep the embedded runtime's existing search roots, including when DLL names
# extend a deep Windows installation directory beyond MAX_PATH.
if sys.platform == "win32" and len(sys.executable) > 110:
    sys.path[:] = ["\\\\?\\" + p if p[1:3] == ":\\" else p for p in sys.path]

import sympy as sp

DECIMAL = re.compile(r"(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,3})?", re.ASCII)
NAME = re.compile(r"[a-z][0-9]{0,2}", re.ASCII)
BINARY = {"+", "-", "/", "*", "^"}
DIRECT = {"sin", "cos", "tan"}
INVERSE = {"asin", "acos", "atan"}
UNARY = DIRECT | INVERSE | {"neg", "deg", "ln", "log10", "exp", "sqrt", "abs", "sinh", "cosh", "tanh"}
NO_VALUE = "这里的函数值未定义或超出数值范围。"
BAD = "计算请求格式不正确。"


class Invalid(Exception):
    pass


def check(ok, message=BAD):
    if not ok:
        raise Invalid(message)


def scalar(v):
    check(type(v) in (int, float) and math.isfinite(v) and abs(v) <= 1e100)
    return float(v)


def rational(v):
    # Decimal input only. Never send a string through an expression parser.
    dec = Decimal(str(v))
    check(dec.is_finite() and len(dec.as_tuple().digits) <= 32 and -360 <= dec.adjusted() <= 308)
    return sp.Rational(*dec.as_integer_ratio())


def real(v):
    try:
        n = float(v)
    except (OverflowError, ValueError, TypeError):
        raise Invalid(NO_VALUE) from None
    check(math.isfinite(n), NO_VALUE)
    return n


def name(v):
    return type(v) is str and NAME.fullmatch(v) and v != "e"


def fields(o, required, optional=()):
    check(type(o) is dict and set(required) <= set(o) <= set(required) | set(optional))


def bounds(interval):
    check(isinstance(interval, list) and len(interval) == 2)
    return tuple(map(scalar, interval))


def validate(e, scope, budget, depth=1):
    budget[0] -= 1
    check(depth <= 28 and budget[0] >= 0 and type(e) is dict, "表达式过长或嵌套太深。")
    tag = e.get("t")
    if tag in ("num", "sym"):
        fields(e, ("t", "v"))
        v = e["v"]
        check(isinstance(v, str))
        if tag == "num":
            check(len(v) <= 32 and DECIMAL.fullmatch(v) and math.isfinite(float(v)))
            check(float(v) != 0 or Decimal(v).is_zero(), NO_VALUE)
        else:
            check(v in scope)
        return
    check(tag in ("un", "bin"))
    fields(e, ("t", "op", "a", "b") if tag == "bin" else ("t", "op", "a"))
    check(type(e["op"]) is str and e["op"] in (BINARY if tag == "bin" else UNARY))
    validate(e["a"], scope, budget, depth + 1)
    if tag == "bin":
        validate(e["b"], scope, budget, depth + 1)


class Formula:
    """Real arithmetic for residuals and a separate bounded path for symbolic work."""

    def __init__(self, bindings, names, angle):
        self.deg = angle == "deg"
        self.values = {k: scalar(v) for k, v in bindings.items()}
        self.symbols = {k: sp.Symbol(k, real=True) for k in names}
        self.variables = tuple(self.symbols.values())
        self.symbols.update({k: rational(v) for k, v in bindings.items()})
        self.symbols.update(pi=sp.pi, e=sp.E)
        self.values.update(pi=math.pi, e=math.e)
        self.budget = [360]

    def numeric(self, e, env, guards=None, denominator=False):
        t = e["t"]
        if t == "num":
            return float(e["v"])
        if t == "sym":
            key = e["v"]
            return env[key] if key in env else self.values[key]
        op = e["op"]
        # A squared denominator or an absolute value can vanish without
        # changing sign. Track its inner factors without evaluating them twice.
        a = self.numeric(e["a"], env, guards, denominator and op in ("*", "^", "abs", "neg", "sqrt"))
        if guards is not None and denominator and op in ("*", "abs", "sqrt"):
            guards.append(a)
        if t == "bin":
            b = self.numeric(e["b"], env, guards, op == "/" or (denominator and op == "*"))
            if op == "+":
                return real(a+b)
            if op == "-":
                return real(a-b)
            if op == "*":
                if denominator and guards is not None:
                    guards.append(b)
                return real(a*b)
            if op == "/":
                if guards is not None:
                    guards.append(b)
                return real(a/b)
            if guards is not None and (b < 0 or denominator):
                guards.append(a)
            check(a != 0 or b > 0, NO_VALUE)
            return real(math.pow(a, b))
        if op == "neg":
            return -a
        if op == "deg":
            return a if self.deg else math.radians(a)
        if op == "abs":
            return abs(a)
        if op in DIRECT:
            a = math.radians(a) if self.deg else a
            if op == "tan":
                c = math.cos(a)
                check(abs(c) > 1e-14, NO_VALUE)
                if guards is not None:
                    guards.append(c)
        y = real(getattr(math, "log" if op == "ln" else op)(a))
        return math.degrees(y) if self.deg and op in INVERSE else y

    def symbolic(self, e, polynomial=False, power_weight=1):
        if e["t"] == "num":
            return rational(e["v"])
        if e["t"] == "sym":
            return self.symbols[e["v"]]
        op = e["op"]
        # Bound algebraic expansion before creating a power, including nested constants.
        if op == "^":
            b = self.symbolic(e["b"], polynomial, power_weight)
            if b.free_symbols and not polynomial:
                a = self.symbolic(e["a"], False, power_weight)
                check(not a.free_symbols and a.is_positive, "变量指数求导需要正的常数底。")
                return sp.exp(b*sp.log(a))
            check(not b.free_symbols and b.is_Rational and abs(b) <= 100 and b.q <= 100,
                  "此指数暂不支持符号运算，请简化表达式或指定数值求根区间。")
            weight = max(1, abs(int(b.p)), int(b.q)) * power_weight
            check(weight <= 128, "幂运算层次过多。")
            a = self.symbolic(e["a"], polynomial, weight)
            check(a != 0 or b > 0, NO_VALUE)
            if polynomial and a.free_symbols:
                check(b.is_Integer and 0 <= b <= 2, "高次或非多项式方程请设置求根区间。")
            return a**b
        a = self.symbolic(e["a"], polynomial, power_weight)
        if e["t"] == "bin":
            b = self.symbolic(e["b"], polynomial, power_weight)
            if op == "+":
                return a+b
            if op == "-":
                return a-b
            if op == "*":
                if polynomial and a.free_symbols and b.free_symbols:
                    check(sp.total_degree(a, *self.variables) + sp.total_degree(b, *self.variables) <= 2,
                          "高次方程请设置求根区间。")
                return a*b
            check(not polynomial or not b.free_symbols, "分母包含未知数，请指定连续的求根区间。")
            check(b != 0, NO_VALUE)
            return a/b
        if op == "neg":
            return -a
        if op == "deg":
            return a if self.deg else a*sp.pi/180
        check(not polynomial or not a.free_symbols, "非多项式方程请设置求根区间。")
        if self.deg and op in DIRECT:
            a = a*sp.pi/180
        if op == "ln":
            return sp.log(a)
        if op == "log10":
            return sp.log(a, 10)
        if op == "abs":
            return sp.Abs(a)
        result = getattr(sp, op)(a)
        return result*180/sp.pi if self.deg and op in INVERSE else result

    def diff(self, eq, env, guards=None):
        a = self.numeric(eq["left"], env, guards)
        b = self.numeric(eq["right"], env, guards) if "right" in eq else 0
        return real(a-b)


def numerical_roots(f, eq, var, interval):
    from scipy.optimize import brentq
    low, high = bounds(interval)
    check(high > low, "区间上限应大于下限。")
    found = []
    had_gap = False

    def residual(x):
        return f.diff(eq, {var: x})

    def add(x):
        r = abs(residual(x))
        if r > 1e-8:
            return False
        if not found or abs(x-found[-1]["real"]) > 1e-10*max(1, abs(x)):
            found.append(dict(real=x, residual=r))
        return True

    # Detect polynomial identities exactly. Returning a full list of grid points
    # for an interval of solutions would misrepresent the cardinality.
    try:
        relation = f.symbolic(eq["left"], True)
        if "right" in eq:
            relation -= f.symbolic(eq["right"], True)
        if not relation.free_symbols:
            status = "all" if relation == 0 else "none"
            return dict(kind="solve", variables=[var], roots=[], classification=status)
    except Invalid:
        pass
    prev = None
    plateau = False
    for i in range(1025):
        x = high if i == 1024 else low + (high-low)*(i/1024)
        guards = []
        try:
            v = f.diff(eq, {var: x}, guards)
            if v == 0:
                # Flat runs can arise from underflow or zero on a whole
                # subinterval. They are not a list of isolated roots.
                if prev and prev[1] == 0:
                    plateau = True
                    if found and found[-1]["real"] == prev[0]:
                        found.pop()
                else:
                    add(x)
            elif i in (0, 1024) and abs(v) < 1e-13:
                # Accommodate sin(pi) and cos(pi/2) at a closed endpoint.
                # A small constant alone is not evidence of a zero.
                nearby = residual(x+(high-low)*(1e-6 if i==0 else -1e-6))
                if abs(nearby) > abs(v)*1e6:
                    add(x)
            elif prev and prev[1] and (v > 0) != (prev[1] > 0):
                if any((a < 0) != (b < 0) for a, b in zip(guards, prev[2])):
                    had_gap = True
                elif not add(brentq(residual, prev[0], x, xtol=1e-14, rtol=1e-14, maxiter=100)):
                    had_gap = True
            prev = (x, v, guards)
        except (Invalid, ArithmeticError, ValueError, RuntimeError):
            had_gap = True
            prev = None
        if len(found) >= 64:
            break
    note = "仅列出通过代回的区间近似根，可能遗漏相切或密集的根。" if found else "区间内未检出可核验的根，可缩小区间或检查相切点。"
    if had_gap:
        note += " 已跳过无效或不连续区段。"
    if plateau:
        note += " 存在连续为零的采样点，可能为解区间或数值下溢，未列作孤立根。"
    if len(found) >= 64:
        note += " 已达到 64 个候选点上限，请缩小区间。"
    return dict(kind="solve", variables=[var], roots=found, classification="approximate" if found else "notFound", note=note)


def exact_solve(f, equations, names):
    vs = [f.symbols[n] for n in names]
    expressions = []
    for eq in equations:
        p = f.symbolic(eq["left"], True)
        if "right" in eq:
            p -= f.symbolic(eq["right"], True)
        expressions.append(p)
    out = dict(kind="solve", variables=names, roots=[])
    if len(vs) > 1:
        try:
            a, b = sp.linear_eq_to_matrix(expressions, vs)
        except Exception:
            raise Invalid("方程组只支持线性项，请检查乘积、幂和分母。") from None
        aug = a.row_join(b)
        out["lines"] = [[real(v) for v in row] for row in aug.tolist()]
        if a.rank() < len(vs):
            out["classification"] = "dependent" if a.rank() == aug.rank() else "none"
            return out
        solution = a.LUsolve(b)
        values = [real(v.evalf(32)) for v in solution]
        residual = max(abs(f.diff(eq, dict(zip(names, values)))) for eq in equations)
        out.update(classification="unique", values=values, residual=residual)
        # A scaled condition estimate catches nearly parallel lines despite a tiny residual.
        norm = lambda matrix: max(sum(abs(real(v)) for v in row) for row in matrix.tolist())
        if norm(a)*norm(a.inv()) > 1e9:
            out["note"] = "系数矩阵接近奇异，微小输入误差可能显著改变解。"
        return out

    p = sp.Poly(expressions[0], vs[0])
    check(p.degree() <= 2, "次数超过二次，请设置连续的求根区间。")
    a, b, c = (p.nth(i) for i in (2, 1, 0))
    out["polynomial"] = [real(v) for v in (a, b, c)]
    if a == 0:
        if b == 0:
            out["classification"] = "all" if c == 0 else "none"
            return out
        roots = [-c/b]
        out["classification"] = "linear"
    else:
        # Keep the sign on the exact decimal coefficients. A discriminant may
        # overflow or underflow binary64 while both roots are easily representable.
        d = b*b-4*a*c
        exact_delta = d.evalf(40)
        check(exact_delta.is_real and exact_delta.is_finite, NO_VALUE)
        delta = float(exact_delta)
        if math.isfinite(delta) and (delta or exact_delta.is_zero):
            out["discriminant"] = delta
        else:
            out["discriminantText"] = str(d.evalf(10))
        if exact_delta.is_zero:
            roots = [-b/(2*a)]
            out["classification"] = "double"
        elif exact_delta.is_negative:
            roots = [(-b+sp.sqrt(d))/(2*a), (-b-sp.sqrt(d))/(2*a)]
            out["classification"] = "complex"
        else:
            # The sign avoids subtracting nearly equal numbers.
            q = -(b+(1 if real(b) >= 0 else -1)*sp.sqrt(d))/2
            roots = [q/a, c/q]
            out["classification"] = "two"
    for r in roots:
        parts = r.evalf(40).as_real_imag()
        rx, im = map(real, parts)
        check(all(x or part.is_zero for x, part in zip((rx, im), parts)),
              "根的量级过小，不能用双精度表示，请缩放未知数。")
        # Substitute the returned decimal approximation, not the exact symbolic
        # root. Evaluate before casting: a*x*x alone may overflow in double.
        z = rational(rx) + sp.I*rational(im)
        value = abs(((a*z + b)*z + c).evalf(40))
        scale = (abs(a)*abs(z)**2 + abs(b)*abs(z) + abs(c)).evalf(40)
        relative = real(value / scale) if scale else 0
        check(relative <= 1e-8, "代回误差偏大，请检查系数精度或缩放变量。")
        out["roots"].append(dict(real=rx, imag=im, residual=real(value), scaledResidual=relative))
    out["roots"].sort(key=lambda z: (z["real"], -z["imag"]))
    if len(out["roots"]) == 2 and out["classification"] == "two" and out["roots"][0]["real"] == out["roots"][1]["real"]:
        out["note"] = "两实根过于接近，双精度显示时重合。"
    return out


def derivative(f, e, at):
    v = f.numeric(e, {"x":at})
    x = f.symbols["x"]
    d = sp.diff(f.symbolic(e), x)
    check(sp.count_ops(d) < 400, "导数过于复杂，请简化表达式。")
    m = real(d.evalf(24, subs={x: rational(at)}))
    # SymPy's sign(0)=0 for abs(x) must not turn a corner into a horizontal tangent.
    h = 1e-6 * max(1, abs(at))
    sides = [(f.numeric(e, {"x":at+t})-v)/t for t in (h, -h)]
    tolerance = .001 * max(1, abs(m)) + 1e-8 * abs(v)/h
    check(max(abs(k-m) for k in sides) <= tolerance, "无法确认此处有唯一切线，请检查拐角、定义域或数值精度。")
    return dict(kind="slope", value=v, slope=m, derivative=str(d).replace("**","^").replace("pi","π")[:640])


def integrate(f, e, interval):
    from scipy.integrate import IntegrationWarning, quad
    a, b = bounds(interval)
    prev = None
    for i in range(513):
        guards = []
        f.numeric(e, {"x":a+(b-a)*(i/512)}, guards)
        if prev is not None:
            check(not any((l < 0) != (r < 0) for l, r in zip(prev, guards)), "区间可能含奇点，请分段检查。")
        prev = guards
    with warnings.catch_warnings():
        warnings.simplefilter("error", IntegrationWarning)
        try:
            v, err = quad(lambda x:f.numeric(e, {"x":x}), a, b, epsabs=1e-10, epsrel=1e-10, limit=180)
        except IntegrationWarning:
            raise Invalid("积分未收敛，请检查奇点和积分范围。") from None
    return dict(kind="integral", value=real(v), error=real(err))


def initial_value(f, task):
    import numpy as np
    from scipy.integrate import solve_ivp
    fields(task, ("operation", "expression", "start", "end", "initial", "step", "tolerance"))
    e = task["expression"]
    validate(e, f.symbols, f.budget)
    a, b, y0, step, rtol = (scalar(task[key]) for key in ("start", "end", "initial", "step", "tolerance"))
    check(a < b and step > 0 and a+step > a and b-step < b, "请检查积分区间和步长。")
    check(1e-10 <= rtol <= 1e-3 and (b-a)/step <= 1200.00000001, "请检查采样数量和精度。")
    count = min(1200, max(1, math.ceil((b-a)/step-1e-11)))
    grid = np.linspace(a, b, count+1)
    check(np.all(np.diff(grid) > 0), "区间跨度小于数值精度。")
    calls = 0

    def rhs(x, state):
        nonlocal calls
        calls += 1
        check(calls <= 120000, "计算步数过多。请缩小区间或检查刚性与奇点。")
        value = f.numeric(e, {"x":real(x), "y":real(state[0])})
        return [real(value)]

    # Compare two independent adaptive methods on exactly the same output grid.
    def integrate_once(method, scale, max_step):
        result = solve_ivp(rhs, (a, b), [y0], method=method, t_eval=grid,
                           max_step=max_step, rtol=rtol*scale, atol=rtol*scale*.01)
        check(result.success and result.y.shape == (1,count+1) and np.all(np.isfinite(result.y)),
              "初值问题未能积分至终点，请检查奇点、定义域与步长。")
        return result.y[0]

    u = integrate_once("RK45", 1, step)
    v = integrate_once("DOP853", .25, step/2)
    previous = None
    for x, y in zip(grid, v):
        guards = []
        f.numeric(e, {"x":float(x), "y":float(y)}, guards)
        if previous is not None:
            check(not any((l < 0) != (r < 0) for l, r in zip(previous, guards)),
                  "积分路径疑似穿过不连续点，请检查区间。")
        previous = guards
    difference = real(np.max(np.abs(u-v)))
    out = dict(kind="ode", evaluations=calls, error=difference,
               points=[[float(x),float(y)] for x, y in zip(grid, v)])
    if np.max(np.abs(u-v)/(1+np.abs(v))) > max(1e-8, 20*rtol):
        out["note"] = "两种方法的结果差异较大，请缩小步长或提高精度后复算。"
    return out


def matrix_calculation(task):
    import numpy as np
    fields(task, ("operation", "method", "a"), ("b",))
    method=task["method"]
    check(method in ("multiply", "det", "rank", "inverse", "linear", "eigen"))

    def array(rows):
        check(type(rows) is list and 1 <= len(rows) <= 8 and type(rows[0]) is list and 1 <= len(rows[0]) <= 8)
        check(all(type(row) is list and len(row)==len(rows[0]) for row in rows))
        return np.array([[scalar(x) for x in row] for row in rows], dtype=float)

    a=array(task["a"])
    if method in ("multiply","linear"):
        b=array(task.get("b"))
        if method=="multiply":
            check(a.shape[1]==b.shape[0], "A 的列数必须等于 B 的行数。")
        else:
            check(a.shape[0]==b.shape[0] and b.shape[1]==1, "需要与 A 行数相同的单列常数向量。")
    else:
        check("b" not in task)
    if method not in ("multiply","rank","linear"):
        check(a.shape[0] == a.shape[1], "此操作需要方阵。")
    rank=int(np.linalg.matrix_rank(a))
    out=dict(kind="matrix",method=method,rank=rank)
    if method=="rank":
        return out
    if method=="multiply":
        out["values"]=(a@b).tolist()
        return out
    if method=="det":
        value = sp.Matrix([[rational(x) for x in row] for row in task["a"]]).det()
        det = real(value)
        check(det or not value, "行列式量级过小，无法以双精度表示。")
        out["determinant"]=det
        return out
    if method=="eigen":
        values = np.linalg.eigvals(a)
        order = sorted(values, key=lambda v:(float(v.real), -float(v.imag)))
        out["eigenvalues"]=[[real(v.real),real(v.imag)] for v in order]
        return out
    if method=="linear":
        aug=np.column_stack([a,b])
        if int(np.linalg.matrix_rank(aug))>rank:
            out["note"]="线性方程组不相容，无解。"
            return out
        if rank<a.shape[1]:
            out["note"]="线性方程组有自由变量，无穷多解。"
            return out
    if rank<a.shape[1]:
        out["note"]="矩阵奇异或在双精度下不可逆。"
        return out
    condition = real(np.linalg.cond(a))
    out["condition"]=condition
    if condition>1e9:
        out["note"]="矩阵接近奇异。微小的输入误差可能显著改变结果。"
    if method=="linear":
        x = np.linalg.lstsq(a,b,rcond=None)[0] if a.shape[0]!=a.shape[1] else np.linalg.solve(a,b)
        test=a@x-b
    else:
        x=np.linalg.inv(a)
        test=a@x-np.eye(a.shape[0])
    check(np.all(np.isfinite(x)),NO_VALUE)
    out["values"]=x.tolist()
    out["residual"]=real(np.max(np.abs(test)))
    return out


def numeric_cell(task):
    """Evaluate a small numerical grammar, never run arbitrary Python code."""
    import ast
    import operator
    import statistics

    fields(task, ("operation", "source"))
    source = task["source"]
    check(type(source) is str and 0 < len(source) <= 1200)
    try:
        body = ast.parse(source.strip(), mode="exec")
    except (SyntaxError, RecursionError, ValueError) as exc:
        raise Invalid("请检查第 %d 行的表达式。" % (getattr(exc, "lineno", 1) or 1))
    check(0 < len(body.body) <= 30 and sum(1 for _ in ast.walk(body)) <= 420, "请缩短数值单元。")
    binary = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
              ast.Div: operator.truediv, ast.Pow: math.pow, ast.Mod: operator.mod}
    functions = {"sqrt": math.sqrt, "log": math.log, "log10": math.log10, "exp": math.exp,
                 "sin": math.sin, "cos": math.cos, "tan": math.tan, "abs": abs}
    aggregates = {"mean": statistics.fmean, "median": statistics.median,
                  "stdev": statistics.stdev, "sum": math.fsum, "min": min, "max": max, "len": len}
    variables = {"pi": math.pi, "e": math.e}

    def evaluate(n, level=0):
        check(level < 24)
        def arg(v):
            return evaluate(v, level+1)
        if type(n) is ast.Constant:
            return scalar(n.value)
        if type(n) is ast.Name and n.id in variables:
            return variables[n.id]
        if type(n) is ast.List:
            check(0 < len(n.elts) <= 160)
            return [scalar(arg(item)) for item in n.elts]
        if type(n) is ast.UnaryOp and type(n.op) in (ast.USub, ast.UAdd):
            v = scalar(arg(n.operand))
            return -v if type(n.op) is ast.USub else v
        if type(n) is ast.BinOp and type(n.op) in binary:
            return scalar(binary[type(n.op)](scalar(arg(n.left)), scalar(arg(n.right))))
        if type(n) is ast.Call and type(n.func) is ast.Name and not n.keywords and len(n.args) == 1:
            fn, v = n.func.id, arg(n.args[0])
            if fn in functions:
                return scalar(functions[fn](scalar(v)))
            if fn in aggregates and type(v) is list:
                return scalar(aggregates[fn](v))
        raise Invalid("仅支持数值、列表、变量、算术和内置统计函数。")

    outputs = []
    for line in body.body:
        try:
            if type(line) is ast.Assign and len(line.targets) == 1 and type(line.targets[0]) is ast.Name:
                key = line.targets[0].id
                check(re.fullmatch(r"[a-zA-Z][a-zA-Z_0-9]{0,29}", key)
                      and key not in functions and key not in aggregates and key not in ("pi","e"))
                variables[key] = evaluate(line.value)
            elif type(line) is ast.Expr:
                outputs.append({"line":line.lineno,"value":scalar(evaluate(line.value))})
            else:
                raise Invalid("不支持导入、控制流或系统操作。")
        except (Invalid, ValueError, TypeError, ArithmeticError) as exc:
            raise Invalid("第 %d 行 · %s" % (line.lineno, str(exc) if isinstance(exc, Invalid) else NO_VALUE))
    check(outputs, "在末行输入要查看的数值表达式。")
    return dict(kind="cell", outputs=outputs)


def calculate(request):
    fields(request, ("jobID","angle","bindings","task"))
    check(request["angle"] in ("deg", "rad"))
    bindings = request["bindings"]
    check(type(bindings) is dict and len(bindings) <= 20 and
          all((name(n) or n == "ans") and n != "x" for n in bindings))
    task = request["task"]
    check(type(task) is dict)
    op = task.get("operation")
    if op == "cell":
        check(not bindings and request["angle"] == "rad")
        return numeric_cell(task)
    if op == "matrix":
        check(not bindings)
        return matrix_calculation(task)
    if op == "ode":
        check("y" not in bindings)
        return initial_value(Formula(bindings, ["x", "y"], request["angle"]), task)
    if op == "solve":
        fields(task, ("operation","variables","equations"), ("interval",))
        vs, eqs = task["variables"], task["equations"]
        check(type(vs) is list and type(eqs) is list and 1 <= len(vs) <= 3 and len(vs) == len(eqs))
        check(all(name(n) and n not in bindings for n in vs) and len(set(vs)) == len(vs))
        f = Formula(bindings, vs, request["angle"])
        for eq in eqs:
            fields(eq, ("left",), ("right",))
            for expr in eq.values():
                validate(expr, f.symbols, f.budget)
        if "interval" in task:
            check(len(vs) == 1)
            return numerical_roots(f, eqs[0], vs[0], task["interval"])
        return exact_solve(f, eqs, vs)
    check(op in ("slope","integral"))
    fields(task, ("operation","expression","at" if op == "slope" else "interval"))
    f = Formula(bindings, ["x"], request["angle"])
    e = task["expression"]
    validate(e, f.symbols, f.budget)
    if op == "slope":
        return derivative(f, e, scalar(task["at"]))
    return integrate(f, e, task["interval"])


def main():
    for line in sys.stdin.buffer:
        job_id = ""
        try:
            check(len(line) <= 65536)
            request = json.loads(line.decode("utf-8"))
            job_id = request["jobID"]
            check(type(job_id) is str and re.fullmatch(r"[a-zA-Z0-9_-]{1,100}",job_id))
            reply = {"jobID":job_id,"result":calculate(request)}
            output = json.dumps(reply, ensure_ascii=True, allow_nan=False, separators=(",",":"))
        except Invalid as e:
            output = json.dumps({"jobID": job_id, "error":str(e)})
        except (ValueError, TypeError, ArithmeticError):
            output = json.dumps({"jobID":job_id, "error":NO_VALUE})
        except Exception:
            output = json.dumps({"jobID":job_id, "error":"无法完成此运算，请检查式子、变量与区间。"})
        print(output, flush=True)


if __name__ == "__main__":
    main()
