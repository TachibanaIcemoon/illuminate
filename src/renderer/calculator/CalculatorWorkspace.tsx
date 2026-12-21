import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Icon } from "../components/Icon";
import { BrandMark } from "../components/BrandMark";
import { useWorkspaceShelf } from "../components/EdgePanels";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import {
  blank,
  copySheet,
  makeFormula,
  meaningful,
  stamp,
  type Calculation,
  type Model,
  type Viewport,
} from "./document";
import { evaluateSheet, withResult } from "./evaluate";
import { modelNames, startModel } from "./models";
import { estimateTangent, fitCurves, zoom } from "./graph";
import { initialPage, loadPage, newPage, watchPage, type CalculationSession } from "./session";
import { pythonFor } from "./reproduce";
import { CalculatorDialog, type DialogName } from "./Dialogs";
import { Controls } from "./Controls";
import { Action } from "./Fields";
import { reason, useMathTask, useTitles, useProvenance } from "./calculationHooks";
import { Plot } from "./Plot";
import { Residuals } from "./ResidualPanel";
import { startMatrix, startOde } from "./advanced";
import { MatrixDesk, SystemDesk } from "./MatrixDesk";
import { instantiateTemplate, removeTemplate, templateNamespace } from "./templates";
import "./calculator.css";

type SelectPage = (session: CalculationSession) => void;
interface Props {
  projectID: string;
  documentRequest?: { id: string; projectID: string; token: number; namespace: string };
  openSource?: import("./document").OriginAction;
}
export default function CalculatorWorkspace({ projectID, documentRequest, openSource }: Props) {
  const [page, setPage] = useState<CalculationSession>(),
    [error, setError] = useState("");
  const askID = documentRequest?.projectID === projectID ? documentRequest.id : undefined;
  useEffect(() => {
    let live = true;
    setError("");
    const load =
      askID && documentRequest?.namespace === templateNamespace
        ? instantiateTemplate(projectID, askID).then((doc) => newPage(doc))
        : initialPage(projectID, askID);
    load
      .then((session) => {
        if (live) setPage(session);
      })
      .catch((e) => {
        if (live) setError(reason(e));
      });
    return () => {
      live = false;
    };
  }, [askID, documentRequest?.token, projectID]);
  if (error)
    return (
      <section className="workspace-empty-state">
        <p role="alert">{error}</p>
        <button
          type="button"
          onClick={() => {
            setPage(newPage(blank(projectID)));
            setError("");
          }}
        >
          新建计算
        </button>
      </section>
    );
  if (!page || page.current.projectID !== projectID)
    return (
      <div className="workspace-empty-state" role="status">
        正在打开计算器…
      </div>
    );
  return <Page key={page.current.id} session={page} open={setPage} openSource={openSource} />;
}

function Page({
  session,
  open,
  openSource,
}: {
  session: CalculationSession;
  open: SelectPage;
  openSource?: Props["openSource"];
}) {
  const { doc, undo, redo, locked, saving, error } = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
  );
  const raw = useMemo(() => evaluateSheet(doc), [doc]);
  const graph = !doc.matrix;
  const [python, setPython] = useState(false),
    [dialog, setDialog] = useState<DialogName>();
  const [focusRow, focus] = useState<{ number: number }>();
  useEffect(() => focus(undefined), [doc.observations]);
  const [popup, setPopup] = useState(""),
    [issue, setIssue] = useState("");

  const svgRef = useRef<SVGSVGElement>(null);
  const shelf = useWorkspaceShelf("calculator", graph);
  const job = useMathTask(doc, raw.request);
  const system = raw.request?.task.operation === "solve" && raw.request.task.variables.length === 3;
  const titles = useTitles(doc),
    sourceWarning = useProvenance(doc, openSource);
  const templates = useTitles(doc, true);
  const [removing, remove] = useState("");
  useEffect(() => {
    remove("");
  }, [popup]);
  const root = useRef<HTMLDivElement>(null),
    seq = useRef(0);

  const [toast, status] = useState("");
  const write = useCallback((v: string) => {
    status(v);
    setIssue("");
  }, []);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => status(""), 2000);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useWorkspaceResearchSource("calculator", doc.id, doc.title, "calculator");
  useLayoutEffect(() => watchPage(session), [session]);
  useEffect(() => {
    if (graph) shelf.reveal?.();
  }, [shelf.reveal, graph]);
  useEffect(() => {
    const unloading = () => void session.flush().catch(() => {});
    window.addEventListener("pagehide", unloading);
    window.addEventListener("blur", unloading);
    return () => {
      seq.current++;
      window.removeEventListener("pagehide", unloading);
      window.removeEventListener("blur", unloading);
    };
  }, [session]);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || dialog || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.target instanceof Element && e.target.closest("input,textarea,select,[contenteditable]")) return;
      if (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y") {
        e.preventDefault();
        if (e.shiftKey || e.key.toLowerCase() === "y") session.redo();
        else session.undo();
      }
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [session, dialog]);
  useEffect(() => {
    if (!popup) return;
    const outside = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest(".calc-menu"))) setPopup("");
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setPopup("");
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", esc, true);
    };
  }, [popup]);
  const preview = useMemo(() => {
    if (job.result || !job.busy || doc.probe?.kind !== "slope") return;
    const id = doc.probe.lineID,
      curve = raw.curves.find((c) => c.id === id);
    const value = curve && estimateTangent(curve.evaluate, doc.probe.at);
    return value ? { kind: "slope" as const, ...value, derivative: "计算中…" } : undefined;
  }, [job.result, job.busy, doc, raw]);
  const sheet = useMemo(() => withResult(doc, raw, job.result ?? preview), [doc, raw, job.result, preview]);
  const source = useMemo(
    () => (python ? pythonFor(doc, sheet, job.result) : ""),
    [python, doc, sheet, job.result],
  );
  async function switchPage(next: Calculation | string) {
    const token = ++seq.current;
    setPopup("");
    setIssue("");
    try {
      await session.flush();
      if (token !== seq.current) return;
      const page = typeof next === "string" ? await loadPage(doc.projectID, next) : newPage(next);
      if (typeof next !== "string" && meaningful(next)) await page.flush();
      if (token === seq.current) open(page);
    } catch (e) {
      setIssue(reason(e));
    }
  }
  function openTemplate(key: string) {
    if (key === "matrix") void switchPage(startMatrix(doc));
    else if (key === "ode") void switchPage(startOde(doc));
    else if (key === "tangent") {
      const f = makeFormula("x³ − 3x");
      void switchPage(
        stamp({
          ...blank(doc.projectID, doc.history),
          title: "函数与切线",
          renamed: true,
          formulas: [f],
          mode: "plot",
          probe: { kind: "slope", at: 1.5, lineID: f.id },
          homeView: { x0: -2.4, x1: 2.4, y0: -2.9, y1: 2.9 },
        }),
      );
    } else if (key === "solve") {
      void switchPage(
        stamp({
          ...blank(doc.projectID, doc.history),
          formulas: [makeFormula("x² − 5x + 6 = 0")],
          mode: "solve",
        }),
      );
    } else if (key === "curves") {
      void switchPage(
        stamp({
          ...blank(doc.projectID, doc.history),
          formulas: [makeFormula("a sin(x) + b"), makeFormula("cos(x)", 1)],
          parameters: {
            a: { value: 1.5, min: -3, max: 3, step: 0.1 },
            b: { value: 0.5, min: -3, max: 3, step: 0.1 },
          },
          mode: "plot",
        }),
      );
    } else if (Object.hasOwn(modelNames, key)) void switchPage(startModel(doc, key as Model));
  }
  const toggle = (name: string) => setPopup((current) => (current === name ? "" : name));
  const modal = (name: DialogName) => {
    setPopup("");
    setDialog(name);
  };
  const inspectRow = (number: number) => {
    shelf.reveal?.();
    focus({ number });
  };
  const copy = (text: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => write("已复制"))
      .catch(() => setIssue("无法访问剪贴板，可直接选择文字复制。"));
  function changeView(viewport?: Viewport, group?: string) {
    session.change((d) => ({ ...d, viewport }), group);
  }
  const stepZoom = (amount: number) => {
    const v = sheet.view;
    changeView(zoom(v, { x: (v.x0 + v.x1) / 2, y: (v.y0 + v.y1) / 2 }, amount));
  };
  const fit = () => {
    const range = fitCurves(
      sheet.view,
      sheet.curves,
      sheet.marks,
      sheet.pairs,
      doc.probe?.kind === "integral",
    );
    if (range) {
      setIssue("");
      changeView(range);
    } else setIssue("当前横坐标范围内没有可显示的数值，请检查范围、定义域或图层。");
  };
  const warnings = [
    ...new Set([issue, error, sourceWarning, sheet.error, job.error, ...sheet.notices].filter(Boolean)),
  ];
  const menu = (id: string) => popup === id;
  const controls = (
    <Controls
      doc={doc}
      session={session}
      sheet={sheet}
      result={job.result ?? preview}
      focusRow={focusRow}
      openSource={openSource}
      report={setIssue}
      copy={copy}
      paste={() => modal("paste")}
    />
  );
  return (
    <div ref={root} className="calc-workspace" data-graph={graph} data-doc={doc.id} aria-label="图形计算器">
      <div className="calc-toolbar">
        <div className="calc-menu calc-document">
          <button
            type="button"
            onClick={() => toggle("documents")}
            title={doc.title}
            aria-label="计算页与历史"
            aria-expanded={menu("documents")}
          >
            <BrandMark size={21} />
            <strong>{meaningful(doc) ? doc.title : "图形计算器"}</strong>
            <Icon name="chevron" size={14} />
          </button>
          {menu("documents") && (
            <div className="calc-list">
              <button type="button" onClick={() => modal("rename")}>
                <Icon name="compose" size={15} />
                重命名
              </button>
              <button type="button" onClick={() => void switchPage(copySheet(doc))}>
                <Icon name="copy" size={15} />
                另存副本
              </button>
              {!doc.matrix && (
                <button type="button" disabled={!meaningful(doc)} onClick={() => modal("template")}>
                  <Icon name="star" size={15} />
                  保存为模板
                </button>
              )}
              <small>本项目的计算页</small>
              {!titles.length && <small>首次计算后自动保存</small>}
              {titles.map((page) => (
                <button
                  type="button"
                  key={page.id}
                  aria-pressed={doc.id === page.id}
                  onClick={() => void switchPage(page.id)}
                >
                  <span>{page.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <Action
          title="新建计算"
          icon="plus"
          onClick={() => void switchPage(blank(doc.projectID, doc.history, doc.angle))}
        />
        <span className="calc-separator" />
        <Action title="撤销" disabled={!undo || locked} onClick={session.undo}>
          <span className="calc-turn">↶</span>
        </Action>
        <Action title="重做" disabled={!redo || locked} onClick={session.redo}>
          <span className="calc-turn">↷</span>
        </Action>
        <div className="calc-space" />
        <div className="calc-menu">
          <button
            type="button"
            aria-label="模板"
            aria-expanded={menu("models")}
            title="模板"
            onClick={() => toggle("models")}
          >
            <Icon name="grid" size={15} />
            <span>模板</span>
          </button>
          {menu("models") && (
            <div className="calc-list calc-templates">
              {templates.length > 0 && <small>本项目</small>}
              {templates.map((t) => (
                <div key={t.id} className="calc-template-row">
                  {removing === t.id ? (
                    <>
                      <button
                        type="button"
                        className="calc-danger"
                        onClick={() =>
                          void removeTemplate(doc.projectID, t.id)
                            .then(() => remove(""))
                            .catch((e) => setIssue(reason(e)))
                        }
                      >
                        删除此模板
                      </button>
                      <button type="button" onClick={() => remove("")}>
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        title={t.title}
                        onClick={() =>
                          void instantiateTemplate(doc.projectID, t.id)
                            .then((page) => switchPage(page))
                            .catch((e) => setIssue(reason(e)))
                        }
                      >
                        <span>{t.title}</span>
                      </button>
                      <button type="button" aria-label={"移除模板 " + t.title} onClick={() => remove(t.id)}>
                        <Icon name="close" size={13} />
                      </button>
                    </>
                  )}
                </div>
              ))}
              <small>数学</small>
              <button type="button" onClick={() => openTemplate("curves")}>
                参数与多函数
              </button>
              <button type="button" onClick={() => openTemplate("tangent")}>
                函数与切线
              </button>
              <button type="button" onClick={() => openTemplate("solve")}>
                一元二次方程
              </button>
              <button type="button" onClick={() => openTemplate("matrix")}>
                矩阵运算
              </button>
              <small>数理方程</small>
              <button type="button" onClick={() => openTemplate("ode")}>
                一阶常微分方程
              </button>
              {(["heat", "wave", "damped", "laplace", "growth"] as const).map((id) => (
                <button type="button" key={id} onClick={() => openTemplate(id)}>
                  {modelNames[id]}
                </button>
              ))}
              <small>化学 · 模拟数据</small>
              {(["kinetics", "calibration"] as const).map((id) => (
                <button type="button" key={id} onClick={() => openTemplate(id)}>
                  {modelNames[id]}
                </button>
              ))}
            </div>
          )}
        </div>
        {!doc.matrix && !system && (
          <Action title="叠加数据" icon="import" onClick={() => modal("paste")}>
            <span>数据</span>
          </Action>
        )}
        <Action
          title="查看 Python"
          pressed={python}
          disabled={!meaningful(doc)}
          onClick={() => setPython((v) => !v)}
        >
          <Icon name="terminal" size={15} />
          <span>Python</span>
        </Action>
        <Action
          title="导出"
          icon="download"
          disabled={!meaningful(doc) || job.busy || !!job.error || !!sheet.error}
          onClick={() => modal("export")}
        >
          <span>导出</span>
        </Action>
      </div>
      {!!warnings.length && (
        <div
          role="alert"
          className="calc-alert"
          data-info={
            !issue && !error && !sourceWarning && !job.error && !sheet.error && !sheet.fit?.extrapolated
          }
        >
          <Icon name="warning" size={15} />
          <span>{warnings.join(" ")}</span>
          {job.error && (
            <button type="button" onClick={job.retry}>
              重试计算
            </button>
          )}
          {error && (
            <button type="button" onClick={() => void session.flush().catch(() => {})}>
              重试保存
            </button>
          )}
          {issue && (
            <button type="button" aria-label="关闭提示" onClick={() => setIssue("")}>
              <Icon name="close" size={15} />
            </button>
          )}
        </div>
      )}
      {graph ? shelf.render(controls) : null}
      {doc.matrix ? (
        <MatrixDesk
          doc={doc}
          session={session}
          result={job.result?.kind === "matrix" ? job.result : undefined}
          busy={job.busy}
          copy={copy}
        />
      ) : system ? (
        <SystemDesk
          doc={doc}
          result={job.result?.kind === "solve" ? job.result : undefined}
          busy={job.busy}
          copy={copy}
        />
      ) : (
        <div className="calc-chart-space">
          <Plot
            doc={doc}
            sheet={sheet}
            svgRef={svgRef}
            onView={changeView}
            inspectRow={inspectRow}
            onPoint={(x) =>
              session.change(
                (d) =>
                  d.probe?.kind === "slope"
                    ? { ...d, viewport: d.viewport ?? sheet.view, probe: { ...d.probe, at: x } }
                    : d,
                "drag:probe",
              )
            }
            onFinish={session.finishGesture}
          />
          {doc.residuals && sheet.pairs && (
            <Residuals
              pairs={sheet.pairs}
              curves={sheet.curves}
              unit={doc.axes.yUnit}
              inspect={inspectRow}
              hide={() => session.change((d) => ({ ...d, residuals: false }))}
            />
          )}
          <div className="calc-plot-footer">
            <div className="calc-facts" aria-live="polite">
              {job.busy && (
                <button type="button" onClick={job.cancel} title="停止计算">
                  计算中 · 停止
                </button>
              )}
              {sheet.facts.map((fact, i) => (
                <span key={i}>
                  {fact.name} <b>{fact.value}</b>
                </span>
              ))}
              {!sheet.facts.length &&
                !job.busy &&
                sheet.curves
                  .filter((c) => !c.hidden)
                  .slice(0, 5)
                  .map((c) => (
                    <span key={c.id} className="calc-legend" title={c.label}>
                      <i style={{ borderColor: c.color, borderTopStyle: c.dashed ? "dashed" : "solid" }} />
                      {c.label}
                    </span>
                  ))}
              {!shelf.visible &&
                !sheet.facts.length &&
                !sheet.curves.length &&
                !job.busy &&
                !sheet.error &&
                !job.error && (
                  <button
                    type="button"
                    className="calc-first-function"
                    onClick={() => {
                      shelf.reveal?.();
                      requestAnimationFrame(() =>
                        document.querySelector<HTMLInputElement>(".calc-controls .calc-expression")?.focus(),
                      );
                    }}
                  >
                    <Icon name="calculator" size={15} />
                    表达式
                  </button>
                )}
            </div>
            <div className="calc-plot-tools">
              <Action title="缩小" onClick={() => stepZoom(1.25)}>
                −
              </Action>
              <Action title="放大" icon="plus" onClick={() => stepZoom(0.8)} />
              <Action title="适合曲线" icon="expand" onClick={fit} />
              <Action title="恢复范围" icon="refresh" onClick={() => changeView()} />
              <Action title="坐标与范围" icon="sliders" onClick={() => modal("axes")} />
            </div>
          </div>
        </div>
      )}
      {python && (
        <section className="calc-python">
          <header>
            <strong>Python</strong>
            <span>SymPy · NumPy{source.includes("from scipy") ? " · SciPy" : ""}</span>
            {source.includes("data = np.array(") && doc.observations?.origin !== "sample" && (
              <span>含本页数据</span>
            )}
            <div className="calc-space" />
            <Action title="复制 Python 代码" icon="copy" onClick={() => copy(source)} />
            <Action title="收起 Python" icon="close" onClick={() => setPython(false)} />
          </header>
          <PythonSource source={source} />
        </section>
      )}
      {(toast || locked || saving) && (
        <div role="status" className="calc-toast">
          {toast || (locked ? "正在应用修改…" : "保存中…")}
        </div>
      )}
      {dialog && (
        <CalculatorDialog
          kind={dialog}
          session={session}
          sheet={sheet}
          result={job.result}
          doc={doc}
          close={() => setDialog(undefined)}
          svgRef={svgRef}
          onDone={(text) => {
            if (dialog === "paste") {
              shelf.reveal?.();
            }
            write(text);
          }}
        />
      )}
    </div>
  );
}

/** Highlight only fixed Python snippets. Render tokens as text, with exactly the
 * same whitespace and characters as the reproducible copy. */
function PythonSource({ source }: { source: string }) {
  const nodes = useMemo(() => {
    const token =
      /#.*|'[^'\r\n]*'|\b(?:from|import|as|def|for|in|try|except|if|else|elif|lambda|and|or|not|raise|return|with|continue|break|None|True|False)\b|\b(?:sp|np|print|math|scipy)\b|\b\d+(?:\.\d*)?(?:e[+-]?\d+)?\b/g;
    const list: ReactNode[] = [];
    let pos = 0;
    for (const found of source.matchAll(token)) {
      const text = found[0],
        at = found.index!;
      const kind = text.startsWith("#")
        ? "comment"
        : text.startsWith("'")
          ? "string"
          : /^\d/.test(text)
            ? "value"
            : /^(?:sp|np|print|math|scipy)$/.test(text)
              ? "library"
              : "keyword";
      list.push(
        source.slice(pos, at),
        <span key={at} data-token={kind}>
          {text}
        </span>,
      );
      pos = at + text.length;
    }
    return [...list, source.slice(pos)];
  }, [source]);
  return (
    <pre>
      <code>{nodes}</code>
    </pre>
  );
}
