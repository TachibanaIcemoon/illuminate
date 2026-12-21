import type { ReactNode } from "react";
import type { Expr, Parsed } from "../../shared/calculator/expression";

const order = (e: Expr) =>
  e.t === "bin"
    ? e.op === "^"
      ? 4
      : e.op === "+" || e.op === "-"
        ? 1
        : 2
    : e.t === "un" && e.op === "neg"
      ? 3
      : 5;
const variable = (s: string) =>
  s === "pi" ? (
    "π"
  ) : s === "ans" ? (
    "Ans"
  ) : (
    <i>
      {s[0]}
      {s.length > 1 && <sub>{s.slice(1)}</sub>}
    </i>
  );
function node(e: Expr, min = 0): ReactNode {
  const p = order(e);
  let content: ReactNode;
  switch (e.t) {
    case "num":
      return e.v;
    case "sym":
      return variable(e.v);
    case "bin": {
      if (e.op === "/") {
        content = (
          <span className="calc-fraction">
            <span>{node(e.a)}</span>
            <span>{node(e.b)}</span>
          </span>
        );
      } else if (e.op === "^") {
        content = (
          <>
            {node(e.a, 5)}
            <sup>{node(e.b)}</sup>
          </>
        );
      } else {
        const concat =
          e.op === "*" &&
          e.a.t === "num" &&
          (e.b.t === "sym" ||
            (e.b.t === "un" && e.b.op !== "neg") ||
            (e.b.t === "bin" && e.b.op === "^" && e.b.a.t === "sym"));
        const sign = concat ? "" : e.op === "*" ? " · " : e.op === "-" ? " − " : " + ";
        content = (
          <>
            {node(e.a, p)}
            {sign}
            {node(e.b, p + (e.op === "-" ? 1 : 0))}
          </>
        );
      }
      break;
    }
    case "un": {
      const child = node(e.a, e.op === "neg" ? p : e.op === "deg" ? 5 : 0);
      if (e.op === "neg") content = <>−{child}</>;
      else if (e.op === "deg") content = <>{child}°</>;
      else if (e.op === "sqrt")
        content = (
          <span className="calc-radical">
            √<span>{child}</span>
          </span>
        );
      else if (e.op === "abs") content = <>|{child}|</>;
      else if (e.op === "exp")
        content = (
          <>
            <i>e</i>
            <sup>{child}</sup>
          </>
        );
      else
        content = (
          <>
            {e.op === "log10" ? (
              <>
                log<sub>10</sub>
              </>
            ) : (
              e.op
            )}
            ({child})
          </>
        );
    }
  }
  return min > p ? <>({content})</> : content;
}
export function MathText({ parsed, source }: { parsed?: Parsed; source: string }) {
  return (
    <span className="calc-math" aria-label={source} title={source}>
      {parsed ? (
        <>
          {node(parsed.left)}
          {parsed.right && <> = {node(parsed.right)}</>}
        </>
      ) : (
        source
      )}
    </span>
  );
}
