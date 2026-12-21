import { useRef, useEffect } from "react";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import { display, styled } from "./document";
import { candidateCurves } from "./residuals";
import { NumberField, Swatch } from "./Fields";
import type { ControlProps } from "./Controls";

export function FitControls({ doc, sheet, session, report, paste, focusRow, openSource }: ControlProps) {
  const pairs = sheet.pairs,
    fit = sheet.fit;
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!focusRow || !details.current) return;
    const area = details.current;
    area.open = true;
    const frame = requestAnimationFrame(() =>
      area.querySelector("[data-focus=true]")?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [focusRow]);
  if (!pairs || !doc.observations)
    return (
      <section>
        <button type="button" onClick={paste}>
          添加数据
        </button>
      </section>
    );
  const data = doc.observations;
  const focusIndex = focusRow ? data.rows.indexOf(focusRow.number) : -1;
  const start = Math.max(0, Math.min(focusIndex - 6, data.rows.length - 30));
  return (
    <section className="calc-fit">
      <div className="calc-row">
        <strong>{data.origin === "sample" ? "模拟样本" : data.table.title}</strong>
        <button type="button" onClick={paste}>
          更换
        </button>
        <button
          type="button"
          aria-label="移除叠加数据"
          onClick={() =>
            session.change((d) => ({
              ...d,
              observations: undefined,
              manual: undefined,
              response: undefined,
              residuals: false,
            }))
          }
        >
          <Icon name="close" size={14} />
        </button>
      </div>
      <div className="calc-note">
        有效 {pairs.summary.count} 对 · 跳过 {pairs.missing} 行
      </div>
      <div className="calc-note">
        范围 {display(pairs.xMin)} – {display(pairs.xMax)} {doc.axes.xUnit}
      </div>
      <label className="calc-checkbox">
        <input
          type="checkbox"
          checked={!!doc.fit}
          onChange={(e) => {
            const fit = e.target.checked;
            session.change((d) => ({ ...d, fit, residuals: false }));
          }}
        />
        线性拟合
      </label>
      {fit && (
        <>
          <div className="calc-row">
            <Swatch
              name={fit.line.label}
              style={fit.line}
              set={(patch) =>
                session.change((d) =>
                  styled(
                    d,
                    fit.line.id,
                    {
                      color: patch.color ?? fit.line.color,
                      dashed: patch.dashed ?? fit.line.dashed,
                      hidden: patch.hidden ?? fit.line.hidden,
                    },
                    0,
                  ),
                )
              }
            />
            <div className="calc-formula-text">{fit.label}</div>
          </div>
          <div className="calc-note">
            {doc.manual
              ? "手动调整"
              : "R² = " + (fit.rSquared === undefined ? "未定义" : display(fit.rSquared))}
          </div>
          <div className="calc-row">
            <label>
              斜率 m
              <NumberField
                label="斜率"
                value={fit.m}
                invalid={report}
                set={(n) => {
                  if (n !== undefined)
                    session.change((d) => ({ ...d, manual: { slope: n, intercept: fit.b } }));
                }}
              />
            </label>
            <label>
              截距 b
              <NumberField
                label="截距"
                value={fit.b}
                invalid={report}
                set={(n) => {
                  if (n !== undefined)
                    session.change((d) => ({ ...d, manual: { slope: fit.m, intercept: n } }));
                }}
              />
            </label>
          </div>
          {doc.manual && (
            <button type="button" onClick={() => session.change((d) => ({ ...d, manual: undefined }))}>
              恢复拟合
            </button>
          )}
          <div className="calc-row">
            <label>
              {doc.axes.y} → {doc.axes.x}
              <NumberField
                optional
                label="待测响应值"
                value={doc.response}
                invalid={report}
                set={(n) => session.change((d) => ({ ...d, response: n }))}
              />
            </label>
            {fit.concentration !== undefined && (
              <strong>
                {display(fit.concentration)} {doc.axes.xUnit}
              </strong>
            )}
          </div>
        </>
      )}
      {candidateCurves(sheet.curves).length > 0 && (
        <label className="calc-checkbox">
          <input
            type="checkbox"
            checked={!!doc.residuals}
            onChange={(e) => {
              const residuals = e.target.checked;
              session.change((d) => ({ ...d, residuals }));
            }}
          />
          比较残差
        </label>
      )}
      <details ref={details} className="calc-data-preview">
        <summary>查看数据与来源</summary>
        {data.source && (
          <div className="calc-note">
            来源 {data.source.title} · 列 {data.source.x + 1}、{data.source.y + 1} · 已保留副本
          </div>
        )}
        <table>
          <thead>
            <tr>
              <th>行</th>
              {data.table.columns.map((col, i) => (
                <th key={i}>{anonymizeText(col)}</th>
              ))}
              {data.links && <th>来源</th>}
            </tr>
          </thead>
          <tbody>
            {data.table.rows.slice(start, start + 30).map(([x, y], i) => (
              <tr key={i} data-focus={start + i === focusIndex}>
                <td>{data.rows[i + start]}</td>
                <td>{x ?? "—"}</td>
                <td>{y ?? "—"}</td>
                {data.links && (
                  <td>
                    <OriginButton link={data.links[start + i]!} open={openSource} report={report} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {data.table.rows.length > 30 && <small>这里只预览 30 行，计算包含全部有效配对。</small>}
      </details>
    </section>
  );
}

function OriginButton({
  link,
  open,
  report,
}: {
  link: import("./document").OriginLink;
  open: ControlProps["openSource"];
  report: (s: string) => void;
}) {
  const text =
    link.type === "paper"
      ? "第 " + link.page + " 页" + (link.edited ? " · 更正" : "")
      : anonymizeText(link.sample);
  const task = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      task.current?.abort();
      task.current = undefined;
    },
    [link],
  );
  async function follow() {
    if (!open || task.current) return;
    const job = new AbortController();
    task.current = job;
    try {
      await open(link, job.signal, "open");
    } catch (e) {
      if (!job.signal.aborted) report((e as Error).message);
    } finally {
      if (task.current === job) task.current = undefined;
    }
  }
  return (
    <button
      type="button"
      className="calc-origin"
      title={link.type === "paper" ? "返回论文原页" : "查看样品所属批次"}
      disabled={!open}
      onClick={() => void follow()}
    >
      {text}
    </button>
  );
}
