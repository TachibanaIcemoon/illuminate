import { useEffect, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import type { MathResult } from "../../shared/calculator/protocol";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import { listProjectAssets, readProjectDocument, type WorkspaceAsset } from "../workbench/persistence";
import { optionalBound } from "../scientific/math";
import { renamed, validView, type Calculation, type AxisLabels, type Viewport } from "./document";
import { checkOverlay, overlay, pastePairs, selectedPairs, type TableRecord } from "./observations";
import { calculationCSV, downloadChart, exportName, exportRangeFor } from "./export";
import { saveTemplate } from "./templates";
import { plottedAxes, type Sheet } from "./evaluate";
import type { CalculationSession } from "./session";

const titles = {
  axes: "坐标与范围",
  paste: "叠加数据",
  export: "导出",
  rename: "重命名计算页",
  template: "保存为模板",
};
export type DialogName = keyof typeof titles;
const number = (form: FormData, key: string) => {
  const text = String(form.get(key) ?? "").trim();
  if (!text || !Number.isFinite(Number(text))) throw Error("请输入有效的数值。");
  return Number(text);
};
const axisNames = { x0: "X 下限", x1: "X 上限", y0: "Y 下限", y1: "Y 上限" } as const;
const axes = { x: "X 轴名称", xUnit: "X 单位", y: "Y 轴名称", yUnit: "Y 单位" } as const;

function PickData({ projectID, onChange }: { projectID: string; onChange: (record?: TableRecord) => void }) {
  const [options, setOptions] = useState<WorkspaceAsset[]>([]);
  const [id, select] = useState("");
  const [tableIndex, setTableIndex] = useState(0);
  const [record, setRecord] = useState<TableRecord>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    listProjectAssets(projectID)
      .then((assets) => {
        if (active) setOptions(assets.filter((a) => a.namespace === "analysis"));
      })
      .catch(() => {
        if (active) setError("无法读取项目表。");
      });
    return () => {
      active = false;
    };
  }, [projectID]);
  useEffect(() => {
    let active = true;
    setError("");
    setRecord(undefined);
    onChange(undefined);
    setTableIndex(0);
    if (id)
      readProjectDocument<TableRecord>("analysis", projectID, id)
        .then((data) => {
          if (!active) return;
          if (!data) {
            setError("找不到当前文件。");
            return;
          }
          setRecord(data);
          onChange(data);
        })
        .catch(() => {
          if (active) setError("数据载入失败。");
        });
    return () => {
      active = false;
    };
  }, [id, projectID, onChange]);
  const table = record?.tables[tableIndex];
  return (
    <>
      {!!options.length && (
        <label>
          数据来源
          <select name="source" value={id} onChange={(e) => select(e.target.value)}>
            <option value="">粘贴两列</option>
            {options.map((a) => (
              <option value={a.id} key={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <div className="calc-invalid" role="alert">
          {error}
        </div>
      )}
      {!id ? (
        <label>
          X 和 Y 两列
          <textarea
            name="text"
            aria-label="两列数据"
            placeholder={"时间 (s)\t浓度 (mmol/L)\n0\t1.00\n1\t0.82\n2\t0.67"}
            rows={6}
            required
            spellCheck={false}
          />
          <small>可从 Excel 复制，或粘贴 CSV。首行可填名称和括号内的单位。</small>
        </label>
      ) : table ? (
        <>
          <label>
            工作表
            <select name="table" value={tableIndex} onChange={(e) => setTableIndex(Number(e.target.value))}>
              {record!.tables.map((v, i) => (
                <option key={v.id} value={i}>
                  {v.title}
                </option>
              ))}
            </select>
          </label>
          <div className="calc-row" key={table.id}>
            {["x", "y"].map((key, i) => (
              <label key={key}>
                {key.toUpperCase()} 列
                <select name={key} defaultValue={table.columns.length === 1 ? i - 1 : i}>
                  {!i && <option value={-1}>行号</option>}
                  {table.columns.map((column, j) => (
                    <option key={j} value={j}>
                      {column}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="calc-row">
            <label>
              X 下限
              <input type="number" name="lower" step="any" placeholder="不限" />
            </label>
            <label>
              X 上限
              <input type="number" name="upper" step="any" placeholder="不限" />
            </label>
          </div>
        </>
      ) : (
        !error && <div>正在加载数据…</div>
      )}
    </>
  );
}

export function CalculatorDialog({
  kind,
  close,
  session,
  doc,
  sheet,
  result,
  svgRef,
  onDone,
}: {
  kind: DialogName;
  close: () => void;
  session: CalculationSession;
  doc: Calculation;
  sheet: Sheet;
  result?: MathResult;
  svgRef: RefObject<SVGSVGElement | null>;
  onDone: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    title = useId();
  const [record, setRecord] = useState<TableRecord>();
  const [issue, setIssue] = useState(""),
    [busy, setBusy] = useState(false);
  const chart = !!svgRef.current;
  const [format, setFormat] = useState(chart ? "svg" : "csv");
  const range = exportRangeFor(sheet.view);
  const displayedAxes = plottedAxes(doc, sheet);
  useEffect(() => {
    const ref = dialog.current!;
    ref.showModal();
    return () => ref.close();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setIssue("");
    setBusy(true);
    try {
      const form = new FormData(e.currentTarget);
      const field = (name: string) => String(form.get(name) ?? "").trim();
      if (kind === "rename") {
        session.change((d) => renamed(d, field("title")));
      } else if (kind === "template") {
        await saveTemplate(doc, field("name"));
      } else if (kind === "axes") {
        const viewport = Object.fromEntries(
          Object.keys(axisNames).map((key) => [key, number(form, key)]),
        ) as unknown as Viewport;
        if (!validView(viewport)) throw Error("坐标上限应大于下限，且范围须为有限数。");
        const next = Object.fromEntries(
          Object.keys(axes).map((key) => [key, field(key)]),
        ) as unknown as AxisLabels;
        if (doc.model && (doc.axes.xUnit !== next.xUnit || doc.axes.yUnit !== next.yUnit))
          throw Error("模板有固定单位，不能直接更换。");
        if (doc.observations) checkOverlay({ ...doc, axes: next }, doc.observations);
        // Unchanged automatic labels can still follow a later variable change.
        if (next.x === displayedAxes.x) next.x = doc.axes.x;
        if (next.y === displayedAxes.y) next.y = doc.axes.y;
        session.change((d) => ({ ...d, viewport, axes: next }));
      } else if (kind === "paste") {
        if (field("source") && (!record || record.id !== field("source")))
          throw Error("请选择已经加载的数据。");
        const next =
          record && field("source")
            ? selectedPairs(
                record,
                record.tables[number(form, "table")]!,
                number(form, "x"),
                number(form, "y"),
                optionalBound(field("lower")),
                optionalBound(field("upper")),
              )
            : pastePairs(field("text"));
        session.change((d) => ({ ...overlay(d, next), fit: form.get("fit") === "on" }));
      } else if (kind === "export") {
        if (format === "csv") {
          const contents = calculationCSV(
            doc,
            sheet,
            { from: number(form, "from"), to: number(form, "to"), step: number(form, "step") },
            result,
          );
          downloadText(exportName(doc) + ".csv", contents, "text/csv;charset=utf-8");
        } else if (svgRef.current)
          await downloadChart(svgRef.current, doc, sheet, format === "svg" ? "svg" : "png");
        else throw Error("没有可以导出的图像。");
      }
      onDone(
        kind === "export"
          ? "已开始导出 " + format.toUpperCase()
          : kind === "paste"
            ? "已添加所选数据的副本。"
            : kind === "template"
              ? "已保存至本项目的模板。"
              : "",
      );
      close();
    } catch (error) {
      setIssue(error instanceof Error ? error.message : "操作没有完成。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="calc-dialog"
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <form onSubmit={(e) => void submit(e)}>
        <header>
          <h2 id={title}>{titles[kind]}</h2>
          <button type="button" aria-label="关闭" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {kind === "rename" && (
          <label>
            标题
            <input name="title" defaultValue={doc.title} maxLength={100} required />
          </label>
        )}
        {kind === "template" && (
          <>
            <label>
              模板名称
              <input name="name" placeholder="例如，动力学参数比较" maxLength={80} required />
            </label>
            <small>
              在当前项目中保留公式、参数、单位、视窗和图层样式。观察点、历史、来源路径、标定系数和反算值不会随模板保存。
            </small>
          </>
        )}
        {kind === "axes" && (
          <>
            <div className="calc-grid">
              {(Object.keys(axisNames) as (keyof Viewport)[]).map((key) => (
                <label key={key}>
                  {axisNames[key]}
                  <input
                    name={key}
                    type="number"
                    step="any"
                    required
                    defaultValue={+sheet.view[key].toPrecision(12)}
                  />
                </label>
              ))}
            </div>
            <div className="calc-grid">
              {(Object.keys(axes) as (keyof AxisLabels)[]).map((key) => (
                <label key={key}>
                  {axes[key]}
                  <input
                    name={key}
                    defaultValue={displayedAxes[key]}
                    maxLength={42}
                    required={key === "x" || key === "y"}
                    readOnly={!!doc.model && key.endsWith("Unit")}
                  />
                </label>
              ))}
            </div>
            <small>单位只用于标注，更换名称不会换算数据。</small>
          </>
        )}
        {kind === "paste" && (
          <>
            <PickData projectID={doc.projectID} onChange={setRecord} />
            {doc.model && <small>请确认所选数据与当前坐标含义和单位一致。系统不会自动换算。</small>}
            <label className="calc-checkbox">
              <input name="fit" type="checkbox" defaultChecked={!!doc.fit} />
              同时做线性拟合
            </label>
            {doc.observations && <small>将替换本页已叠加的点，可撤销。原表保留。</small>}
          </>
        )}
        {kind === "export" && (
          <>
            <div className="calc-formats">
              {(chart ? ["svg", "png", "csv"] : ["csv"]).map((k) => (
                <button type="button" key={k} aria-pressed={k === format} onClick={() => setFormat(k)}>
                  {k.toUpperCase()}
                </button>
              ))}
            </div>
            {format === "csv" ? (
              <>
                <div className="calc-row" hidden={!sheet.curves.length}>
                  <label>
                    X 起点
                    <input name="from" defaultValue={range.from} type="number" step="any" required />
                  </label>
                  <label>
                    X 终点
                    <input name="to" defaultValue={range.to} type="number" step="any" required />
                  </label>
                  <label>
                    步长
                    <input name="step" defaultValue={range.step} type="number" step="any" required />
                  </label>
                </div>
                <small>观察值、模拟数据和预测值分行保存，保留原始精度。预测值按指定步长计算。</small>
              </>
            ) : (
              <small>
                {format === "svg" ? "矢量图，适合排版。" : "高清位图，适合演示。"}{" "}
                保留当前视窗、曲线和坐标，隐藏操作控件。
              </small>
            )}
          </>
        )}
        {!!issue && (
          <div role="alert" className="calc-invalid">
            {issue}
          </div>
        )}
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="calc-primary" disabled={busy} type="submit">
            {kind === "export" ? "导出" : kind === "paste" ? "叠加" : "确定"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
