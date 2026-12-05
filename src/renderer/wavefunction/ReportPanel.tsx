import { useState } from "react";
import type { WavefunctionEngineResult } from "../../shared/wavefunction";
import { downloadBytes } from "./documents";
import { downloadText } from "../utils/download";
export function ReportPanel({
  results,
}: {
  results: WavefunctionEngineResult[];
}) {
  const [selected, setSelected] = useState(-1),
    [all, setAll] = useState(false);
  const i =
      selected < 0
        ? results.length - 1
        : Math.min(selected, results.length - 1),
    result = results[i];
  if (!result)
    return (
      <p className="wf-hint">
        运行FCHK或Bader计算后，报告、原始输出与计算记录显示在这里。
      </p>
    );
  const report = result.report,
    quote = (s: string) => '"' + s.replaceAll('"', '""') + '"';
  return (
    <section className="wf-panel">
      <label className="wf-stack">
        计算记录
        <select
          value={i}
          onChange={(e) => {
            setSelected(Number(e.target.value));
            setAll(false);
          }}
        >
          {results.map((r, j) => (
            <option key={j} value={j}>
              {r.report?.title ?? JSON.stringify(r.manifest.parameters)} ·{" "}
              {new Date(r.manifest.date).toLocaleString()}
            </option>
          ))}
        </select>
      </label>
      {report && (
        <>
          <div className="wf-row">
            <h3>{report.title}</h3>
            <button
              className="button"
              onClick={() =>
                downloadText(
                  report.title + ".csv",
                  [
                    [quote("对象"), ...report.columns.map(quote)].join(","),
                    ...report.rows.map((r) =>
                      [quote(r.label), ...r.values].join(","),
                    ),
                  ].join("\n"),
                  "text/csv;charset=utf-8",
                )
              }
            >
              导出报告CSV
            </button>
          </div>
          {report.summary.map((s, k) => (
            <p key={k}>{s}</p>
          ))}
          {report.warnings.map((s, k) => (
            <p key={k} className="wf-hint">
              {s}
            </p>
          ))}
          <div className="wf-table">
            <table>
              <thead>
                <tr>
                  <th>对象</th>
                  {report.columns.map((c, k) => (
                    <th key={k}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.rows
                  .slice(0, all ? report.rows.length : 500)
                  .map((r, k) => (
                    <tr key={k}>
                      <td>{r.label}</td>
                      {r.values.map((n, j) => (
                        <td key={j}>{n.toPrecision(8)}</td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {report.rows.length > 500 && !all && (
            <button className="button" onClick={() => setAll(true)}>
              显示全部{report.rows.length}行
            </button>
          )}
        </>
      )}
      <details>
        <summary>原始文件与运行日志</summary>
        <div className="wf-row">
          {Object.entries(result.artifacts).map(([n, b]) => (
            <button
              key={n}
              className="button"
              onClick={() => downloadBytes(n, b)}
            >
              {n}
            </button>
          ))}
          <button
            className="button"
            onClick={() =>
              downloadText(
                "calculation-manifest.json",
                JSON.stringify(result.manifest, null, 2),
                "application/json",
              )
            }
          >
            导出计算记录
          </button>
        </div>
        <pre>{result.log}</pre>
      </details>
      <p className="wf-hint">
        {result.manifest.engine} {result.manifest.version} ·{" "}
        {result.manifest.durationSeconds.toFixed(2)}秒
      </p>
      {result.manifest.citations.map((c, k) => (
        <p key={k} className="wf-hint">
          {c}
        </p>
      ))}
    </section>
  );
}
