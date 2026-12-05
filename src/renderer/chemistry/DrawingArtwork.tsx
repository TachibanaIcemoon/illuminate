import { useMemo } from "react";
import { kekuleOrders, valence } from "./editing";
import type { ChemicalDrawing } from "./types";
import type { DrawingSelection } from "./DrawingCanvas";
export function DrawingArtwork({
  doc,
  selection,
  showHydrogens,
}: {
  doc: ChemicalDrawing;
  selection: DrawingSelection;
  showHydrogens: boolean;
}) {
  const aromatic = useMemo(() => kekuleOrders(doc), [doc]);
  const visible = doc.atoms.filter(
    (a) =>
      showHydrogens ||
      a.element !== "H" ||
      a.isotope ||
      a.charge ||
      doc.bonds.filter((b) => b.begin === a.id || b.end === a.id).length !==
        1 ||
      !doc.bonds.some(
        (b) =>
          ((b.begin === a.id &&
            doc.atoms.find((x) => x.id === b.end)?.element === "C") ||
            (b.end === a.id &&
              doc.atoms.find((x) => x.id === b.begin)?.element === "C")) &&
          b.order === 1 &&
          b.stereo === "plain",
      ),
  );
  const atomMap = new Map(doc.atoms.map((a) => [a.id, a])),
    visibleIDs = new Set(visible.map((a) => a.id));
  return (
    <>
      <defs>
        <marker
          id="drawing-arrow-head"
          markerWidth="7"
          markerHeight="6"
          refX="6"
          refY="3"
          orient="auto"
        >
          <path
            d="M0 0L6 3L0 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </marker>
      </defs>
      {doc.bonds
        .filter((b) => visibleIDs.has(b.begin) && visibleIDs.has(b.end))
        .map((b) => {
          const a = atomMap.get(b.begin)!,
            c = atomMap.get(b.end)!,
            dx = c.x - a.x,
            dy = c.y - a.y,
            length = Math.hypot(dx, dy);
          if (length < 0.1) return null;
          const ux = dx / length,
            uy = dy / length,
            nx = -uy,
            ny = ux;
          const trimA = a.element !== "C" || a.isotope || a.charge || a.query ? 9 : 0,
            trimB = c.element !== "C" || c.isotope || c.charge || c.query ? 9 : 0,
            p = { x: a.x + ux * trimA, y: a.y + uy * trimA },
            q = { x: c.x - ux * trimB, y: c.y - uy * trimB };
          const selected =
              selection.bonds.includes(b.id) ||
              (selection.atoms.includes(a.id) &&
                selection.atoms.includes(c.id)),
            order = aromatic.get(b.id) ?? b.order;
          const line = (offset: number, shorten = 0) => (
            <path
              key={offset}
              d={`M${p.x + nx * offset + ux * shorten} ${p.y + ny * offset + uy * shorten}L${q.x + nx * offset - ux * shorten} ${q.y + ny * offset - uy * shorten}`}
              fill="none"
              strokeWidth="1.5"
            />
          );
          return (
            <g
              key={b.id}
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {selected && (
                <path
                  data-decoration="selection"
                  d={`M${a.x} ${a.y}L${c.x} ${c.y}`}
                  stroke="#4c98df"
                  strokeWidth="7"
                  opacity=".25"
                />
              )}
              {b.queryOrder ? <path d={`M${p.x} ${p.y}L${q.x} ${q.y}`} fill="none" strokeWidth="1.5" strokeDasharray="4 3"><title>查询或特殊键：{b.queryOrder}</title></path> : b.stereo === "wedge" ? (
                <path
                  d={`M${p.x} ${p.y}L${q.x + nx * 4.5} ${q.y + ny * 4.5}L${q.x - nx * 4.5} ${q.y - ny * 4.5}Z`}
                  fill="currentColor"
                  stroke="none"
                />
              ) : b.stereo === "hash" ? (
                Array.from({ length: 8 }, (_, i) => {
                  const t = (i + 1) / 9,
                    x = p.x + (q.x - p.x) * t,
                    y = p.y + (q.y - p.y) * t;
                  return (
                    <path
                      key={i}
                      d={`M${x - nx * 4.5 * t} ${y - ny * 4.5 * t}L${x + nx * 4.5 * t} ${y + ny * 4.5 * t}`}
                      strokeWidth="1.3"
                    />
                  );
                })
              ) : b.stereo === "wavy" ? (
                <path
                  d={`M${p.x} ${p.y}${Array.from({ length: 10 }, (_, i) => {
                    const t = (i + 1) / 10,
                      o = i === 9 ? 0 : i % 2 ? -2.5 : 2.5;
                    return `L${p.x + (q.x - p.x) * t + nx * o} ${p.y + (q.y - p.y) * t + ny * o}`;
                  }).join("")}`}
                  fill="none"
                  strokeWidth="1.4"
                />
              ) : order === 2 ? (
                <>
                  {line(-2.3)}
                  {line(2.3)}
                </>
              ) : order === 3 ? (
                <>
                  {line(-3.6)}
                  {line(0)}
                  {line(3.6)}
                </>
              ) : (
                line(0)
              )}
            </g>
          );
        })}
      {visible.map((a) => {
        const selected = selection.atoms.includes(a.id),
          color =
            (
              {
                N: "#3777c7",
                O: "#d34b47",
                S: "#a18a14",
                P: "#c37932",
                F: "#409e59",
                Cl: "#409e59",
                Br: "#98614a",
                I: "#8666ae",
              } as Record<string, string>
            )[a.element] ?? "currentColor";
        const label =
          a.element !== "C" ||
          !doc.bonds.some((b) => b.begin === a.id || b.end === a.id) ||
          a.isotope ||
          a.charge ||
          a.radical || a.query;
        const target =
          a.element === "N"
            ? a.charge > 0
              ? 4
              : 3
            : a.element === "O"
              ? a.charge > 0
                ? 3
                : a.charge < 0
                  ? 1
                  : 2
              : 2;
        const implicitH = a.hydrogenCount ?? (
          ["N", "O", "S"].includes(a.element) &&
          doc.bonds.some((b) => b.begin === a.id || b.end === a.id)
            ? Math.max(0, Math.floor(target - valence(doc, a.id)))
            : 0);
        const text =
          a.query ? a.query.label : a.element +
          (implicitH
            ? `H${implicitH > 1 ? (({ 2: "₂", 3: "₃", 4: "₄" } as Record<number, string>)[implicitH] ?? implicitH) : ""}`
            : "");
        return (
          <g key={a.id}>
            {selected && (
              <circle
                data-decoration="selection"
                cx={a.x}
                cy={a.y}
                r="10"
                fill="#4c98df"
                opacity=".23"
              />
            )}
            {label && (
              <>
                <text
                  x={a.x}
                  y={a.y + 4.5}
                  fontFamily="Arial,sans-serif"
                  fontSize="14"
                  textAnchor="middle"
                  fill={color}
                >
                  {text}
                </text>
                {a.isotope && (
                  <text
                    x={a.x - 8}
                    y={a.y - 5}
                    fontSize="8"
                    textAnchor="end"
                    fill={color}
                  >
                    {a.isotope}
                  </text>
                )}
                {a.charge !== 0 && (
                  <text x={a.x + 8} y={a.y - 5} fontSize="9" fill={color}>
                    {Math.abs(a.charge) > 1 ? Math.abs(a.charge) : ""}
                    {a.charge > 0 ? "+" : "−"}
                  </text>
                )}
                {a.radical && (
                  <text x={a.x + 9} y={a.y + 2} fontSize="12" fill={color}>
                    •{a.radical === "triplet" ? "•" : ""}
                  </text>
                )}
              </>
            )}
            {a.mapNumber && (
              <text
                x={a.x}
                y={a.y + 16}
                fontSize="8"
                textAnchor="middle"
                fill="#8994a3"
              >
                {a.mapNumber}
              </text>
            )}
            {a.enhancedStereo && a.enhancedStereo !== "unknown" && (
              <text x={a.x + 10} y={a.y - 10} fontSize="8" fill="#718295">
                {a.enhancedStereo === "absolute" ? "abs" : a.enhancedStereo === "and" ? `&${a.enhancedStereoGroup ?? 1}` : `or${a.enhancedStereoGroup ?? 1}`}
              </text>
            )}
          </g>
        );
      })}
      {doc.annotations.map((a) => (
        <g
          key={a.id}
          color={
            selection.annotations.includes(a.id) ? "#4c98df" : "currentColor"
          }
        >
          {a.kind === "text" ? (
            <text
              x={a.x}
              y={a.y}
              fontSize="13"
              textAnchor="middle"
              fill="currentColor"
            >
              {a.text}
            </text>
          ) : a.kind === "plus" ? (
            <text
              x={a.x}
              y={a.y + 6}
              fontSize="22"
              textAnchor="middle"
              fill="currentColor"
            >
              +
            </text>
          ) : (
            <>
              <path
                d={`M${a.x} ${a.y}L${a.endX} ${a.endY}`}
                stroke="currentColor"
                strokeWidth="1.5"
                markerEnd={
                  a.arrowStyle !== "none"
                    ? "url(#drawing-arrow-head)"
                    : undefined
                }
              />
              {a.arrowStyle === "equilibrium" && (
                <path
                  d={`M${a.endX} ${a.endY + 7}L${a.x} ${a.y + 7}`}
                  stroke="currentColor"
                  strokeWidth="1.5"
                  markerEnd="url(#drawing-arrow-head)"
                />
              )}
              {a.arrowStyle === "retro" && (
                <path
                  d={`M${a.x} ${a.y + 5}L${a.endX} ${a.endY + 5}`}
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
              )}
            </>
          )}
        </g>
      ))}
      {doc.reaction?.conditions &&
        (() => {
          const a = doc.annotations.find((a) => a.id === doc.reaction?.arrowID);
          return a ? (
            <text
              x={(a.x + a.endX) / 2}
              y={(a.y + a.endY) / 2 - 14}
              fontSize="11"
              textAnchor="middle"
              fill="currentColor"
            >
              {doc.reaction.conditions}
            </text>
          ) : null;
        })()}
    </>
  );
}
