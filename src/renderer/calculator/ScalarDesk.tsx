import { useRef, useState, type RefObject } from "react";
import { formatNumber } from "../../shared/calculator/expression";
import { Icon } from "../components/Icon";
import {
  addFormula,
  display,
  editText,
  maxRows,
  recallInto,
  remember,
  type Calculation,
  type Memory,
} from "./document";
import type { LineEvaluation, Sheet } from "./evaluate";
import type { CalculationSession } from "./session";
import { Action } from "./Fields";

const keys = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "ln",
  "log10",
  "√",
  "^",
  "(",
  ")",
  "π",
  "e",
  "7",
  "8",
  "9",
  "÷",
  "abs",
  "exp",
  "4",
  "5",
  "6",
  "×",
  "Ans",
  "²",
  "1",
  "2",
  "3",
  "−",
  "AC",
  "⌫",
  "0",
  ".",
  "=",
  "+",
];
const operators = new Set(["+", "-", "−", "*", "×", "/", "÷", "^", "²"]);

export function useInlineCalculator(
  session: CalculationSession,
  doc: Calculation,
  sheet: Sheet,
  root: RefObject<HTMLDivElement | null>,
  report: (s: string) => void,
) {
  const [keyboard, setKeyboard] = useState(false);
  const lastField = useRef<string | undefined>(undefined);
  const committed = useRef<string | undefined>(undefined);
  const field = (id: string) =>
    Array.from(root.current?.querySelectorAll<HTMLInputElement>(".calc-formula .calc-expression") ?? []).find(
      (input) => input.closest<HTMLElement>(".calc-formula")?.dataset.line === id,
    );
  const focus = (id: string, position?: number) => {
    requestAnimationFrame(() => {
      const input = field(id);
      if (!input) return;
      input.focus();
      if (position === undefined) input.select();
      else input.setSelectionRange(position, position);
    });
  };
  function update(id: string, text: string) {
    committed.current = undefined;
    session.change((d) => editText(d, id, text), "field:" + id);
    report("");
  }
  function append() {
    const existing = doc.formulas.find((line) => !line.text.trim());
    if (existing) {
      focus(existing.id);
      return;
    }
    if (doc.formulas.length >= maxRows) {
      report("本页已满，可点顶部加号新建一页。");
      return;
    }
    session.change((d) => addFormula(d));
    focus(session.current.formulas.at(-1)!.id);
    report("");
  }
  function submit(row: LineEvaluation) {
    session.finishGesture();
    const { line, value, issue } = row;
    if (issue || !line.text.trim()) return;
    if (value === undefined) {
      if (!sheet.solving) append();
      return;
    }
    if (
      committed.current !== doc.revision ||
      lastField.current !== line.id ||
      doc.history[0]?.expression !== line.text
    ) {
      session.change((d) => remember(d, line.text, value, line));
      committed.current = session.current.revision;
    }
    lastField.current = line.id;
    const el = field(line.id);
    el?.focus();
    el?.select();
  }
  function keypress(row: LineEvaluation, key: string, physical = false) {
    // The physical Equals key is part of y=f(x) and equations. Only the
    // on-screen calculator key acts like Enter.
    if (key === "=" && !physical) {
      submit(row);
      return true;
    }
    const { line } = row,
      input = field(line.id);
    if (!input) return false;
    const lo = input.selectionStart ?? line.text.length,
      hi = input.selectionEnd ?? lo;
    const continuation =
      operators.has(key) &&
      committed.current === doc.revision &&
      lo === 0 &&
      hi === line.text.length &&
      doc.history[0]?.expression === line.text &&
      lastField.current === line.id;
    if (physical && !continuation) return false;
    const token = /^(?:sin|cos|tan|asin|acos|atan|abs|ln|log10|exp|√)$/.test(key) ? key + "(" : key;
    const start = key === "⌫" && lo === hi ? Math.max(0, lo - 1) : lo;
    const insert = key === "⌫" ? "" : continuation ? "Ans" + token : token;
    const text = key === "AC" ? "" : line.text.slice(0, start) + insert + line.text.slice(hi);
    if (text.length > 384) {
      report("每行最多 384 个字符。");
      return true;
    }
    update(line.id, text);
    focus(line.id, key === "AC" ? 0 : start + insert.length);
    return true;
  }
  function recall(entry: Memory) {
    const row =
      sheet.rows.find((r) => r.line.id === lastField.current) ??
      sheet.rows.find((r) => r.value !== undefined);
    let id =
      row && (row.value !== undefined || !row.line.text.trim())
        ? row.line.id
        : doc.formulas.find((line) => !line.text.trim())?.id;
    if (!id && doc.formulas.length >= maxRows) {
      report("本页已满，请先选择一条算式或新建一页。");
      return;
    }
    session.change((d) => {
      const next = id ? d : addFormula(d);
      id ??= next.formulas.at(-1)!.id;
      return recallInto(next, id, entry);
    });
    if (id) focus(id);
  }
  return { keyboard, setKeyboard, append, update, submit, keypress, recall, lastField };
}
export type InlineCalculator = ReturnType<typeof useInlineCalculator>;

export function InlineAnswer({
  row,
  pad,
  copy,
}: {
  row: LineEvaluation;
  pad: InlineCalculator;
  copy: (s: string) => void;
}) {
  if (row.value === undefined) return null;
  const result = row.value;
  return (
    <div className="calc-answer">
      <output aria-label="计算结果">= {formatNumber(result, 14)}</output>
      <Action title="复制结果" icon="copy" onClick={() => copy(String(result))} />
      <button
        type="button"
        className="calc-record"
        title="存入历史并更新 Ans"
        onClick={() => pad.submit(row)}
      >
        记入 Ans
      </button>
    </div>
  );
}

export function CalculationPad({
  doc,
  sheet,
  pad,
}: {
  doc: Calculation;
  sheet: Sheet;
  pad: InlineCalculator;
}) {
  return (
    <>
      {doc.history.length > 0 && (
        <details className="calc-past">
          <summary>
            <Icon name="history" size={14} />
            计算历史 <span>{doc.history.length}</span>
            <Icon name="chevron" size={13} />
          </summary>
          <div className="calc-history">
            {doc.history.map((entry, i) => (
              <button key={i} type="button" title="回填算式" onClick={() => pad.recall(entry)}>
                <small>{entry.angle.toUpperCase()}</small>
                <span>{entry.expression}</span>
                <strong>= {display(entry.value, 12)}</strong>
              </button>
            ))}
          </div>
        </details>
      )}
      {pad.keyboard && doc.formulas.length > 0 && (
        <div className="calc-keys">
          {keys.map((key) => (
            <button
              type="button"
              key={key}
              data-kind={
                key === "="
                  ? "equal"
                  : operators.has(key)
                    ? "operator"
                    : key === "AC" || key === "⌫"
                      ? "clear"
                      : /^\d$|^\.$/.test(key)
                        ? "digit"
                        : "function"
              }
              title={
                key === "AC" ? "清空当前行" : key === "⌫" ? "退格" : key === "Ans" ? "上一次结果" : undefined
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const row = sheet.rows.find((r) => r.line.id === pad.lastField.current) ?? sheet.rows.at(-1);
                if (row) pad.keypress(row, key);
              }}
            >
              {key}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
