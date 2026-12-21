import { useEffect, useRef } from "react";
import type { CalculationSession } from "./session";
import type { Calculation } from "./document";
import { modelValues, potentialRatio, updateParameter } from "./models";

/** Rectangle in normalized coordinates; quantification and the line plot use SI coordinates. */
export function PotentialField({ doc, session }: { doc: Calculation; session: CalculationSession }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { a, l, n, h, p } = modelValues(doc);
  useEffect(() => {
    const el = canvas.current!,
      context = el.getContext("2d");
    if (!context) return;
    const { width: w, height: height } = el;
    const field = context.createImageData(w, height);
    const sign = Math.sign(a),
      qH = (n * Math.PI * h) / l;
    const sines = Array.from({ length: w }, (_, i) => Math.sin((n * Math.PI * i) / (w - 1)) * sign);
    for (let j = 0; j < height; j++) {
      const coeff = potentialRatio(qH, 1 - j / (height - 1));
      for (let i = 0; i < w; i++) {
        const u = sines[i]! * coeff,
          at = 4 * (j * w + i);
        const end = u < 0 ? [18, 104, 231] : [202, 82, 34];
        for (let k = 0; k < 3; k++) field.data[at + k] = 247 * (1 - Math.abs(u)) + Math.abs(u) * end[k]!;
        field.data[at + 3] = 255;
      }
    }
    context.putImageData(field, 0, 0);
  }, [a, l, n, h]);
  const change = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const next = 1 - Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
    session.change((d) => updateParameter(d, "p", Number(next.toFixed(3))), "drag:p");
  };
  return (
    <figure className="calc-field-preview">
      <div>
        <canvas
          ref={canvas}
          width={340}
          height={160}
          aria-label="矩形区域电势分布，可上下拖动设置截面高度"
          onPointerDown={(e) => {
            if (e.button === 0) {
              e.currentTarget.setPointerCapture(e.pointerId);
              change(e);
            }
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) change(e);
          }}
          onLostPointerCapture={session.finishGesture}
        />
        <span style={{ top: 100 * (1 - p) + "%" }} />
      </div>
      <figcaption>
        <span>−{Math.abs(a)} V</span>
        <i />0<i />
        <span>+{Math.abs(a)} V</span>
      </figcaption>
    </figure>
  );
}
