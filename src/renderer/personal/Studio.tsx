import { computeFormula } from "./formula";
import { useEffect, useState, useRef } from "react";
import { defaultField, matrixRows, numericList, kinds, type Field } from "./fields";
import {
  fitKinetics,
  concentration,
  kineticsScript,
  describe,
  format,
  splitTable,
  workbook,
  tableFromFile,
  tableFromText,
} from "./science";
import { download } from "./vault";
import { PlotCard } from "./PlotCard";
import type { ToolSpec } from "./definitions";
import { verifyWithPython } from "../desk/checks";
import "./studio.css";

type Output = (string | number)[][];
const errorText = (e: unknown) => (e instanceof Error ? e.message : "未能完成。");
function Results({ rows, title }: { rows: Output; title: string }) {
  const [page, turn] = useState(0),
    [issue, show] = useState("");
  const count = Math.ceil((rows.length - 1) / 40),
    index = Math.min(page, count - 1);
  if (rows.length < 2) return null;
  return (
    <div className="studio-results">
      <div className="studio-row">
        <strong>
          {title} · {rows.length - 1} 行
        </strong>
        {count > 1 && (
          <>
            <button disabled={!index} onClick={() => turn(index - 1)}>
              上一页
            </button>
            {index + 1}/{count}
            <button disabled={index === count - 1} onClick={() => turn(index + 1)}>
              下一页
            </button>
          </>
        )}
        <button
          onClick={() =>
            void workbook(rows)
              .then((b) => download(b, title + ".xlsx"))
              .catch((e) => show(errorText(e)))
          }
        >
          导出 Excel
        </button>
      </div>
      <div className="studio-table">
        <table>
          <thead>
            <tr>
              {rows[0].map((s, i) => (
                <th key={i}>{s}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(index * 40 + 1, index * 40 + 41).map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{typeof v === "number" ? format(v) : v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {issue && <small role="alert">{issue}</small>}
    </div>
  );
}
type Tables = Awaited<ReturnType<typeof tableFromFile>>;
function DataSource({ choose }: { choose: (tables: Tables) => void }) {
  const [raw, setRaw] = useState(""),
    [issue, setIssue] = useState(""),
    [pending, setBusy] = useState(false);
  const seq = useRef(0);
  async function parse(file?: File) {
    const n = ++seq.current;
    setBusy(true);
    setIssue("");
    choose([]);
    try {
      const tables = await (file ? tableFromFile(file) : tableFromText(raw));
      if (!tables.length) throw Error("没有可用的工作表。");
      if (n === seq.current) choose(tables);
    } catch (e) {
      if (n === seq.current) setIssue(errorText(e));
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }
  return (
    <div className="studio-source">
      <label className="studio-file">
        导入 Excel / CSV
        <input
          type="file"
          aria-label="导入数据文件"
          accept=".xlsx,.xls,.csv,.tsv,.txt"
          disabled={pending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) {
              setRaw("");
              void parse(file);
            }
          }}
        />
      </label>
      <details>
        <summary>粘贴表格</summary>
        <textarea
          aria-label="粘贴原始数据"
          placeholder="从 Excel 复制含列名的两列数据"
          maxLength={250000}
          disabled={pending}
          value={raw}
          onChange={(e) => {
            choose([]);
            setRaw(e.target.value);
          }}
        />
        <button disabled={!raw.trim() || pending} onClick={() => void parse()}>
          读取表格
        </button>
      </details>
      {issue && <small role="alert">{issue}</small>}
    </div>
  );
}
function Analysis({ kind }: { kind: "kinetics" | "summary" }) {
  const kinetic = kind === "kinetics";
  const [tables, setTables] = useState<Tables>([]),
    [sheet, setSheet] = useState(0),
    [x, setX] = useState(0),
    [y, setY] = useState(1),
    [by, setBy] = useState(-1);
  const [header, check] = useState(true),
    [model, select] = useState(-1),
    [residual, toggle] = useState(false);
  const { labels, values } = splitTable(tables[sheet]?.rows ?? [], header);
  const reset = (t: Tables, i: number) => {
    setTables(t);
    setSheet(i);
    setX(0);
    setY((t[i]?.rows[0]?.length ?? 2) > 1 ? 1 : 0);
    select(-1);
    setBy(-1);
    toggle(false);
  };
  const example = () =>
    reset(
      [
        {
          name: "示例数据",
          rows: kinetic
            ? [
                ["时间 (min)", "浓度 (mM)"],
                ["0", "10"],
                ["1", "8.15"],
                ["2", "6.73"],
                ["3", "5.47"],
                ["4", "4.49"],
                ["5", "3.67"],
              ]
            : [
                ["组别", "数值"],
                ["A", "12"],
                ["A", "15"],
                ["A", "18"],
                ["B", "11"],
                ["B", "13"],
                ["B", "15"],
              ],
        },
      ],
      0,
    );
  let result;
  try {
    if (values.length && kinetic) {
      const { models, best, data } = fitKinetics(values, x, y);
      const chosen = models.find((m) => m.order === model && m.valid) ?? best;
      const rows: Output = [
        ["模型", "速率常数 k", "截距", "R²（原浓度）", "RMSE"],
        ...models.map((m) =>
          m.valid
            ? [m.name, m.rate, m.intercept, m.score, m.rmse]
            : [m.name, "不符合衰减或浓度无效", "—", "—", "—"],
        ),
      ];
      result = (
        <>
          <Results title="模型比较" rows={rows} />
          <small>
            线性化最小二乘拟合。按原浓度残差比较，k 的单位随反应级数和输入单位变化。拟合优度不能单独确定机理。
          </small>
          {chosen && (
            <>
              <div className="studio-row">
                <strong>拟合优度最高 · {best!.name}</strong>
                <select
                  aria-label="选择拟合曲线"
                  value={chosen.order}
                  onChange={(e) => select(+e.target.value)}
                >
                  {models
                    .filter((m) => m.valid)
                    .map((m) => (
                      <option key={m.order} value={m.order}>
                        {m.name}
                      </option>
                    ))}
                </select>
                <label>
                  <input type="checkbox" checked={residual} onChange={(e) => toggle(e.target.checked)} />
                  查看残差
                </label>
                <button
                  onClick={() =>
                    download(new Blob([kineticsScript(data)], { type: "text/plain" }), "动力学复算.py")
                  }
                >
                  导出 Python
                </button>
              </div>
              <PlotCard
                fitAt={residual ? undefined : (t) => concentration(chosen, t)}
                key={[sheet, x, y, residual].join("/")}
                data={data.map((p, i) => ({
                  x: p.t,
                  y: residual ? p.c - chosen.values[i] : p.c,
                  fit: residual ? 0 : chosen.values[i],
                }))}
                xName={labels[x]}
                yName={residual ? "残差" : labels[y]}
                title={chosen.name + (residual ? "残差" : "动力学拟合")}
              />
              <details>
                <summary>拟合值与原始行</summary>
                <Results
                  title={chosen.name + "拟合值"}
                  rows={[
                    ["数据行", labels[x], labels[y], "拟合浓度", "残差"],
                    ...data.map((p, i) => [p.source, p.t, p.c, chosen.values[i], p.c - chosen.values[i]]),
                  ]}
                />
              </details>
            </>
          )}
        </>
      );
    } else if (values.length) {
      const stats = describe(values, y, by);
      result = (
        <>
          <Results
            title="描述统计"
            rows={[
              ["组别", "样本数", "均值", "中位数", "样本标准差", "标准误"],
              ...stats.map((g) => [g.key, g.n, g.avg, g.median, g.sd ?? "—", g.se ?? "—"]),
            ]}
          />
          {stats.length <= 100 && (
            <PlotCard
              key={[sheet, y, by].join("/")}
              bars
              xName={labels[by] ?? "分组"}
              yName={labels[y] + " · 均值"}
              title="分组比较"
              data={stats.map((g, i) => ({ x: i + 1, y: g.avg, label: g.key }))}
            />
          )}
          <small>每组至少两个样本才计算样本标准差与标准误。分组列不会自动推断。</small>
        </>
      );
    } else if (tables.length) throw Error("请检查表头或数据行。");
  } catch (e) {
    result = <small role="alert">{errorText(e)}</small>;
  }
  const column = (title: string, value: number, change: (n: number) => void, empty = false) => (
    <label>
      {title}
      <select
        value={value}
        aria-label={title}
        onChange={(e) => {
          change(+e.target.value);
          select(-1);
        }}
      >
        {empty && <option value="-1">全部</option>}
        {labels.map((l, i) => (
          <option key={i} value={i}>
            {i + 1} · {l}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="studio-stack">
      <div className="studio-row">
        <DataSource choose={(t) => reset(t, 0)} />
        <button onClick={example}>载入示例</button>
      </div>
      {tables.length > 0 && (
        <div className="studio-row">
          <select aria-label="工作表" value={sheet} onChange={(e) => reset(tables, +e.target.value)}>
            {tables.map((t, i) => (
              <option value={i} key={i}>
                {t.name}
              </option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={header} onChange={(e) => check(e.target.checked)} />
            首行列名
          </label>
          {kinetic ? column("时间", x, setX) : column("分组", by, setBy, true)}
          {column(kinetic ? "浓度" : "数值", y, setY)}
        </div>
      )}
      {result ?? (
        <div className="studio-prompt">
          {kinetic ? "选择时间和浓度列，比较零级、一级和二级拟合。" : "选择数值列，可再选一列分组。"}
          <small>仅本机读取，原文件保持不变。</small>
        </div>
      )}
    </div>
  );
}
function Matrix({ initial }: { initial?: Map<string, string> }) {
  const [rows, edit] = useState(() =>
    initial?.size
      ? [...initial].map(([name, value]) => ({ name, value, unit: "" }))
      : [
          { name: "温度", value: "", unit: "℃" },
          { name: "时间", value: "", unit: "min" },
        ],
  );
  const [paired, mode] = useState(false);
  let content;
  if (rows.some((r) => r.value))
    try {
      const names = rows.map((r) => r.name.trim());
      if (names.some((n) => !n) || new Set(names).size !== names.length)
        throw Error("请为每个变量设置不同的名称。");
      const columns = rows.map((r) => numericList(r.value, r.unit.trim()));
      const matrix = matrixRows(names, columns, paired ? "paired" : "product");
      content = (
        <Results
          title="条件矩阵"
          rows={[
            ["编号", ...rows.map((r) => r.name + (r.unit ? " (" + r.unit + ")" : ""))],
            ...matrix.map((v, i) => [i + 1, ...v]),
          ]}
        />
      );
    } catch (e) {
      content = <small role="alert">{errorText(e)}</small>;
    }
  return (
    <div className="studio-stack">
      <small>填写变量名、单位和取值。逗号分隔同一因素的不同水平。</small>
      {rows.map((row, i) => (
        <div className="studio-row factor" key={i}>
          {(["name", "unit", "value"] as const).map((k, j) => (
            <input
              key={k}
              aria-label={["变量", "单位", "取值"][j] + (i + 1)}
              value={row[k]}
              placeholder={["变量", "单位", "如 10, 20, 30"][j]}
              maxLength={j === 2 ? 2000 : 30}
              onChange={(e) => edit(rows.map((r, n) => (n === i ? { ...r, [k]: e.target.value } : r)))}
            />
          ))}
          <button disabled={rows.length === 1} onClick={() => edit(rows.filter((_, n) => n !== i))}>
            移除
          </button>
        </div>
      ))}
      <div className="studio-row">
        <button
          disabled={rows.length >= 12}
          onClick={() => edit([...rows, { name: "", unit: "", value: "" }])}
        >
          ＋ 添加因素
        </button>
        <select
          aria-label="矩阵组合方式"
          value={paired ? 1 : 0}
          onChange={(e) => mode(e.target.value === "1")}
        >
          <option value="0">全组合</option>
          <option value="1">按行配对</option>
        </select>
      </div>
      {content}
    </div>
  );
}
function Notebook({ projectID, check }: { projectID: string; check: () => Promise<void> }) {
  const [cells, set] = useState([""]),
    [results, output] = useState<string[]>([]),
    [active, mark] = useState(-1);
  const running = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => running.current?.abort(), []);
  const edit = (next: string[], i: number) => {
    running.current?.abort();
    set(next);
    output(results.slice(0, i));
  };
  async function execute(end: number) {
    if (running.current) return;
    const ctrl = new AbortController();
    running.current = ctrl;
    mark(end);
    const lines = cells.slice(0, end + 1).map((s) => s.trim());
    const text = lines.join("\n");
    let response = "";
    try {
      const api = window.illuminate?.calculator;
      if (!api) throw Error("需要桌面版 Python。");
      if (!lines.at(-1)) throw Error("请填写数值表达式。");
      await check();
      ctrl.signal.throwIfAborted();
      response = await verifyWithPython(projectID, crypto.randomUUID(), text, api, ctrl.signal, true);
    } catch (err) {
      response = errorText(err);
    }
    if (!ctrl.signal.aborted)
      output((prev) => {
        const next = [...prev];
        next[end] = response;
        return next;
      });
    running.current = undefined;
    mark(-1);
  }
  return (
    <div className="studio-stack">
      <small>
        按顺序计算至所选单元，变量可复用。支持数值、列表、mean、stdev、sqrt 等运算。最多 30 条语句、1200
        字，不支持导入模块和系统命令。
      </small>
      <div className="studio-row">
        <button
          disabled={active !== -1 || !!cells.some((c) => c.trim())}
          onClick={() => edit(["values = [12, 15, 18]\nmean(values)", "stdev(values)"], 0)}
        >
          载入示例
        </button>
        <button disabled={active !== -1} onClick={() => void execute(cells.length - 1)}>
          运行全部
        </button>
        {active !== -1 && <button onClick={() => running.current?.abort()}>停止</button>}
        <button
          onClick={() => download(new Blob([cells.join("\n\n")], { type: "text/plain" }), "数值笔记.txt")}
        >
          导出代码
        </button>
      </div>
      {cells.map((raw, i) => (
        <section key={i} className="studio-cell">
          <div className="studio-row">
            <strong>单元 {i + 1}</strong>
            <button disabled={active !== -1} onClick={() => void execute(i)}>
              {active === i ? "计算中…" : "运行至此"}
            </button>
            <button
              disabled={cells.length === 1 || active !== -1}
              onClick={() =>
                edit(
                  cells.filter((_, j) => i !== j),
                  i,
                )
              }
            >
              删除
            </button>
          </div>
          <textarea
            aria-label={"数值单元" + (i + 1)}
            value={raw}
            maxLength={1200}
            onChange={(e) =>
              edit(
                cells.map((c, j) => (i === j ? e.target.value : c)),
                i,
              )
            }
          />
          {results[i] && <pre>{results[i]}</pre>}
        </section>
      ))}
      <button disabled={active !== -1 || cells.length >= 30} onClick={() => set([...cells, ""])}>
        ＋ 添加单元
      </button>
    </div>
  );
}
function Formula({
  spec,
  names,
  initial,
}: {
  spec: ToolSpec;
  names: string[];
  initial?: Map<string, string>;
}) {
  const [data, set] = useState(() => new Map(initial));
  const inputs = names.map(
    (name) => spec.fields?.find((f) => f.name === name) ?? { name, kind: "series" as const },
  );
  let result;
  try {
    const values = computeFormula(spec.template, inputs, data);
    result = (
      <>
        <Results
          title={spec.title}
          rows={[[...inputs.map((f) => f.name + (f.unit ? " (" + f.unit + ")" : "")), "结果"], ...values]}
        />
        {values.length > 1 && (
          <PlotCard
            data={values.map((v) => ({ x: v[0], y: v.at(-1)! }))}
            xName={names[0]}
            yName="结果"
            title={spec.title}
          />
        )}
      </>
    );
  } catch (e) {
    result = <small>{errorText(e)}</small>;
  }
  return (
    <div className="studio-stack">
      <strong>{spec.template}</strong>
      <small>使用弧度制。单位仅作标注，请先统一量纲。列表用逗号分隔。</small>
      {inputs.map((f, i) => (
        <Parameter
          key={f.name}
          first={!i}
          f={f}
          value={data.get(f.name) ?? ""}
          set={(v) => set(new Map(data).set(f.name, v))}
        />
      ))}
      {result}
    </div>
  );
}
export function Studio({
  app,
  projectID,
  check,
  initial,
  spec,
  names,
}: {
  spec: ToolSpec;
  names: string[];
  app: NonNullable<ToolSpec["app"]>;
  projectID: string;
  check: () => Promise<void>;
  initial?: Map<string, string>;
}) {
  if (app === "formula") return <Formula spec={spec} names={names} initial={initial} />;
  if (app === "matrix") return <Matrix initial={initial} />;
  if (app === "notebook") return <Notebook projectID={projectID} check={check} />;
  return <Analysis kind={app} />;
}

export function FieldSettings({
  spec,
  names,
  update,
}: {
  spec: ToolSpec;
  names: string[];
  update: (s: Partial<ToolSpec>) => void;
}) {
  if (!names.length) return null;
  const list = names.map(
    (n) =>
      spec.fields?.find((f) => f.name === n) ??
      (spec.app === "formula" ? { name: n, kind: "series" as const } : defaultField(n)),
  );
  const apply = (f: Field) => update({ fields: list.map((old) => (old.name === f.name ? f : old)) });
  return (
    <details className="studio-fields">
      <summary>参数类型与单位</summary>
      {list.map((f) => (
        <div className="studio-row" key={f.name}>
          <strong>{f.name}</strong>
          <select
            aria-label={f.name + "输入类型"}
            value={f.kind}
            onChange={(e) => {
              const kind = e.target.value as Field["kind"];
              apply({ name: f.name, kind, ...(kind === "range" ? { min: 0, max: 100, step: 1 } : {}) });
            }}
          >
            {Object.entries(kinds)
              .filter(([k]) => spec.app !== "formula" || ["series", "range", "number"].includes(k))
              .map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
          </select>
          {f.kind === "range" &&
            (["min", "max", "step"] as const).map((key, i) => (
              <input
                type="number"
                key={key}
                aria-label={["最小", "最大", "步长"][i]}
                value={f[key] ?? ""}
                onChange={(e) => apply({ ...f, [key]: e.target.value === "" ? undefined : +e.target.value })}
              />
            ))}
          {["number", "series", "range"].includes(f.kind) && (
            <input
              placeholder="单位"
              value={f.unit ?? ""}
              aria-label={f.name + "单位"}
              onChange={(e) => apply({ ...f, unit: e.target.value })}
            />
          )}
          {f.kind === "choice" && (
            <input
              placeholder="选项用逗号分隔"
              value={f.options?.join(",") ?? ""}
              onChange={(e) => apply({ ...f, options: e.target.value.split(/[,，]/) })}
            />
          )}
        </div>
      ))}
    </details>
  );
}
export function Parameter({
  f,
  value,
  set,
  first,
}: {
  f: Field;
  value: string;
  set: (s: string) => void;
  first: boolean;
}) {
  const [issue, report] = useState(""),
    [sheets, load] = useState<Tables>([]);
  const version = useRef(0);
  const props = {
    "aria-label": f.name,
    "data-initial": first ? "" : undefined,
    className: "pt-value",
    value,
  };
  const file = f.kind === "file" || f.kind === "table";
  return (
    <label>
      {f.name}
      {f.unit ? " · " + f.unit : ""}
      {file && (
        <>
          <input
            type="file"
            accept={f.kind === "table" ? ".xls,.xlsx,.tsv,.txt,.csv" : ".txt,.md,.csv,.tsv"}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const n = ++version.current;
              set("");
              load([]);
              report("");
              try {
                if (file.size > 16 * 1024 * 1024) throw Error("文件过大。");
                const tables = f.kind === "table" ? await tableFromFile(file) : [];
                if (n !== version.current) return;
                load(tables);
                const text = tables.length
                  ? tables[0].rows.map((row) => row.join("\t")).join("\n")
                  : await file.text();
                if (n !== version.current) return;
                if (text.length > 30000) throw Error("请先选择 30000 字以内的内容。");
                set(text);
              } catch (e) {
                report(errorText(e));
              }
            }}
          />
          {sheets.length > 1 && (
            <select
              onChange={(e) => set(sheets[+e.target.value].rows.map((row) => row.join("\t")).join("\n"))}
            >
              {sheets.map((t, i) => (
                <option key={i} value={i}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <small>文件内容会填入下方指令。发送前请核对，可在文本框删减。</small>
          {issue && <small role="alert">{issue}</small>}
        </>
      )}
      {f.kind === "choice" ? (
        <select {...props} onChange={(e) => set(e.target.value)}>
          <option value="">请选择</option>
          {f.options?.map((o) => <option key={o}>{o}</option>)}
        </select>
      ) : f.kind === "range" ? (
        <>
          <input
            {...props}
            type="range"
            min={f.min}
            max={f.max}
            step={f.step}
            value={value || f.min}
            onChange={(e) => set(e.target.value)}
          />
          <input
            type="number"
            min={f.min}
            max={f.max}
            step={f.step}
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        </>
      ) : f.kind === "number" ? (
        <input {...props} type="number" step="any" onChange={(e) => set(e.target.value)} />
      ) : (
        <textarea
          {...props}
          rows={1}
          maxLength={30000}
          placeholder={f.kind === "series" ? "例如 1.2, 2.4, 3.6" : "请输入" + f.name}
          onChange={(e) => {
            version.current++;
            set(e.target.value);
          }}
        />
      )}
    </label>
  );
}
