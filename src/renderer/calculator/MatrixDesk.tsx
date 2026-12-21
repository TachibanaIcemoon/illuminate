import type { Matrix, MatrixMethod, MatrixResult, Solution } from "../../shared/calculator/protocol";
import { matrixText, operations } from "./advanced";
import { display, type Calculation } from "./document";
import type { CalculationSession } from "./session";

interface Inputs {
  session: CalculationSession;
  doc: Calculation;
  busy: boolean;
  copy: (s: string) => void;
}
function MatrixView({ rows }: { rows: Matrix }) {
  return (
    <div className="calc-matrix-scroll">
      <div
        className="calc-matrix-values"
        style={{ gridTemplateColumns: "repeat(" + rows[0]!.length + ",max-content)" }}
      >
        {rows.flat().map((v, i) => (
          <span key={i} title={String(v)}>
            {display(v, 10)}
          </span>
        ))}
      </div>
    </div>
  );
}

export function MatrixDesk({ session, doc, busy, result, copy }: { result?: MatrixResult } & Inputs) {
  const matrix = doc.matrix!,
    method = matrix.method;
  const update = (key: "left" | "right", text: string) =>
    session.change((d) => ({ ...d, matrix: { ...d.matrix!, [key]: text } }), "matrix:" + key);
  const select = (value: MatrixMethod) =>
    session.change((d) => ({ ...d, matrix: { ...d.matrix!, method: value } }));
  const field = (key: "left" | "right", label: string) => (
    <label className="calc-matrix-input">
      {label}
      <textarea
        aria-label={label}
        value={matrix[key]}
        spellCheck={false}
        rows={Math.max(3, Math.min(8, matrix[key].split("\n").length))}
        maxLength={5000}
        onChange={(e) => update(key, e.target.value)}
        onBlur={session.finishGesture}
      />
    </label>
  );
  return (
    <section className="calc-desk calc-matrix-desk">
      <div className="calc-matrix-inner">
        <div className="calc-row">
          <select
            aria-label="矩阵运算"
            value={method}
            onChange={(e) => select(e.target.value as MatrixMethod)}
          >
            {Object.entries(operations).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="calc-matrix-pair">
          {field("left", "矩阵 A")}
          {method === "multiply" && field("right", "矩阵 B")}
          {method === "linear" && field("right", "常数向量 b")}
        </div>
        <p className="calc-note">每行输入一行，列用空格、逗号或制表符分开。支持粘贴 Excel，最大 8 × 8。</p>
        <div className="calc-matrix-output" aria-live="polite">
          {busy && <span>正在计算…</span>}
          {result && (
            <>
              {result.values && (
                <>
                  <div className="calc-row">
                    <strong>
                      {method === "linear" ? "解向量 x" : method === "inverse" ? "A⁻¹" : "A × B"}
                    </strong>
                    <div className="calc-space" />
                    <button type="button" onClick={() => copy(matrixText(result.values!))}>
                      复制数值
                    </button>
                  </div>
                  <MatrixView rows={result.values} />
                </>
              )}
              {result.determinant !== undefined && (
                <div className="calc-math">det(A) = {display(result.determinant, 12)}</div>
              )}
              {result.eigenvalues && (
                <div className="calc-eigenvalues">
                  {result.eigenvalues.map(([r, i], index) => (
                    <span className="calc-math" key={index}>
                      λ<sub>{index + 1}</sub> = {display(r, 10)}
                      {i ? (i < 0 ? " − " : " + ") + display(Math.abs(i), 10) + "i" : ""}
                    </span>
                  ))}
                </div>
              )}
              <div className="calc-matrix-meta">
                <span>
                  秩 <b>{result.rank}</b>
                </span>
                {result.condition !== undefined && (
                  <span>
                    条件数 <b>{display(result.condition, 6)}</b>
                  </span>
                )}
                {result.residual !== undefined && (
                  <span>
                    最大绝对残差 <b>{display(result.residual, 6)}</b>
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function SystemDesk({ doc, result, busy, copy }: Omit<Inputs, "session"> & { result?: Solution }) {
  return (
    <section className="calc-desk">
      <div className="calc-notebook">
        <h3>联立方程组</h3>
        {doc.formulas
          .filter((f) => !f.hidden && f.text.trim())
          .map((f) => (
            <div className="calc-formula-text" key={f.id}>
              {f.text}
            </div>
          ))}
        {busy && <div>正在求解…</div>}
        {result && (
          <div className="calc-matrix-output">
            {result.values ? (
              <>
                <div className="calc-row">
                  <strong>解向量</strong>
                  <div className="calc-space" />
                  <button type="button" onClick={() => copy(result.values!.join("\t"))}>
                    复制数值
                  </button>
                </div>
                <div className="calc-eigenvalues">
                  {result.variables.map((k, i) => (
                    <span className="calc-math" key={k}>
                      {k} = {display(result.values![i], 12)}
                    </span>
                  ))}
                </div>
                <div className="calc-note">最大绝对残差 {display(result.residual, 6)}</div>
              </>
            ) : (
              <strong>{result.classification === "none" ? "无解" : "无穷多解"}</strong>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
