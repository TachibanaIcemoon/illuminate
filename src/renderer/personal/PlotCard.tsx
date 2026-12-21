import { useState, useRef } from "react";
import { format } from "./science";
import { download } from "./vault";
type Point = { x: number; y: number; fit?: number; label?: string };
type Kind = "散点" | "折线" | "柱状";
// Baseline uncompressed, little-endian 8-bit RGB TIFF. One strip at 300 dpi.
export function toTiff(data: ImageData) {
  const { width: w, height: h } = data;
  const offset = 180,
    length = w * h * 3;
  const b = new Uint8Array(offset + length),
    v = new DataView(b.buffer);
  function u16(i: number, n: number) {
    v.setUint16(i, n, true);
  }
  function u32(i: number, n: number) {
    v.setUint32(i, n, true);
  }
  b[0] = b[1] = 73;
  u16(2, 42);
  u32(4, 8);
  const fields = [
    [256, 4, 1, w],
    [257, 4, 1, h],
    [258, 3, 3, 158],
    [259, 3, 1, 1],
    [262, 3, 1, 2],
    [273, 4, 1, offset],
    [277, 3, 1, 3],
    [278, 4, 1, h],
    [279, 4, 1, length],
    [282, 5, 1, 164],
    [283, 5, 1, 172],
    [296, 3, 1, 2],
  ];
  u16(8, fields.length);
  fields.forEach(([id, t, count, value], i) => {
    const p = 10 + i * 12;
    u16(p, id);
    u16(p + 2, t);
    u32(p + 4, count);
    u32(p + 8, value);
  });
  for (const i of [158, 160, 162]) u16(i, 8);
  for (const i of [164, 172]) {
    u32(i, 300);
    u32(i + 4, 1);
  }
  for (let i = 0, j = offset; i < data.data.length; i += 4) {
    b[j++] = data.data[i];
    b[j++] = data.data[i + 1];
    b[j++] = data.data[i + 2];
  }
  return b;
}
export async function exportPlot(svg: SVGSVGElement, name: string, kind: string) {
  const text = new XMLSerializer().serializeToString(svg);
  if (
    !svg.querySelector("circle,polyline") ||
    new DOMParser().parseFromString(text, "image/svg+xml").querySelector("parsererror") ||
    /\b(?:NaN|Infinity)\b/.test(text.replace(/>[^<]*</g, "><"))
  )
    throw Error("图形坐标或格式异常，未导出。");
  if (kind === "SVG") return download(new Blob([text], { type: "image/svg+xml" }), name + ".svg");
  const source = new Blob([text], { type: "image/svg+xml" });
  const image = new Image(),
    url = URL.createObjectURL(source);
  try {
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 2160;
    canvas.height = 930;
    const g = canvas.getContext("2d")!;
    g.drawImage(image, 0, 0, canvas.width, canvas.height);
    if (kind === "TIFF")
      return download(
        new Blob([toTiff(g.getImageData(0, 0, canvas.width, canvas.height))], { type: "image/tiff" }),
        name + ".tif",
      );
    const png = await new Promise<Blob>((ok, fail) =>
      canvas.toBlob((b) => (b ? ok(b) : fail(Error("导出失败。")))),
    );
    if (kind === "PNG") return download(png, name + ".png");
    const { PDFDocument } = await import("pdf-lib"),
      pdf = await PDFDocument.create();
    const page = pdf.addPage([720, 310]),
      raster = await pdf.embedPng(await png.arrayBuffer());
    page.drawImage(raster, { x: 0, y: 0, width: 720, height: 310 });
    const result = await pdf.save();
    const check = await PDFDocument.load(result);
    if (check.getPageCount() !== 1) throw Error("导出 PDF 校验失败。");
    download(new Blob([new Uint8Array(result)], { type: "application/pdf" }), name + ".pdf");
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function PlotCard({
  data,
  xName,
  yName,
  bars = false,
  title,
  fitAt,
}: {
  fitAt?: (x: number) => number;
  data: Point[];
  xName: string;
  yName: string;
  bars?: boolean;
  title: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [kind, change] = useState<Kind>(bars ? "柱状" : "散点");
  const [xAxis, setX] = useState(""),
    [yAxis, setY] = useState(""),
    [color, tint] = useState("#116edd"),
    [ext, output] = useState("SVG");
  const [error, report] = useState("");
  const [legend, place] = useState([550, 17]);
  const values = data.flatMap((p) => [p.y, p.fit ?? p.y]);
  const rawX = data.map((d) => d.x),
    isBars = kind === "柱状",
    minY = isBars ? Math.min(0, ...values) : Math.min(...values),
    maxY = isBars ? Math.max(0, ...values) : Math.max(...values);
  const minX = Math.min(...rawX) - (isBars ? 0.5 : 0),
    maxX = Math.max(...rawX) + (isBars ? 0.5 : 0);
  const dx = maxX - minX || 1,
    dy = maxY - minY || 1;
  if (!data.length || ![...values, dx, dy, ...rawX].every(Number.isFinite)) return <p>数据范围无效。</p>;
  const x = (a: number) => 78 + 606 * ((a - minX) / dx),
    y = (b: number) => 252 - 202 * ((b - minY) / dy);
  const ticks = [0, 1, 2, 3, 4],
    hasFit = data.some((p) => p.fit !== undefined);
  const start = Math.min(...rawX),
    span = Math.max(...rawX) - start;
  const curve = fitAt
    ? Array.from({ length: 161 }, (_, i) => {
        const t = start + (span * i) / 160;
        return { x: t, fit: fitAt(t) };
      })
    : data;
  const move = (e: React.PointerEvent<SVGGElement>) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse());
    place([Math.max(5, Math.min(560, pt.x - 50)), Math.max(4, Math.min(280, pt.y - 9))]);
  };
  return (
    <div className="studio-plot">
      <svg
        ref={svg}
        viewBox="0 0 720 310"
        width="720"
        height="310"
        role="img"
        aria-label={title}
        fontSize="12"
        fontFamily="Microsoft YaHei, sans-serif"
        fill="#344964"
      >
        <rect width="720" height="310" fill="#fff" />
        <text x="18" y="26" fontSize="14" fontWeight="600">
          {(yAxis || yName).slice(0, 42)}
        </text>
        {ticks.map((t) => (
          <g key={t}>
            <path d={"M78 " + y(minY + (dy * t) / 4) + "h606"} stroke="#dbe7f4" />
            <text x="69" y={y(minY + (dy * t) / 4) + 4} textAnchor="end">
              {Number((minY + (dy * t) / 4).toPrecision(4))}
            </text>
            {!bars && (
              <text x={x(minX + (dx * t) / 4)} y="273" textAnchor="middle">
                {Number((minX + (dx * t) / 4).toPrecision(4))}
              </text>
            )}
          </g>
        ))}
        {kind === "折线" && (
          <polyline
            points={data.map((p) => x(p.x) + "," + y(p.y)).join(" ")}
            stroke={color}
            fill="none"
            strokeWidth="1.7"
          />
        )}
        {data.map((p, i) => (
          <g key={i} fill={color}>
            <title>{(p.label ?? format(p.x)) + " · " + format(p.y)}</title>
            {isBars ? (
              <rect
                x={x(p.x) - Math.min(35, 185 / data.length)}
                y={Math.min(y(p.y), y(0))}
                width={Math.min(70, 370 / data.length)}
                height={Math.abs(y(p.y) - y(0))}
                rx="3"
                opacity=".78"
              />
            ) : (
              <circle cx={x(p.x)} cy={y(p.y)} r={data.length > 150 ? 2 : 4} stroke="white" strokeWidth=".8" />
            )}
            {bars && i % Math.ceil(data.length / 8) === 0 && (
              <text x={x(p.x)} y="274" fill="#344964" textAnchor="middle">
                {p.label?.slice(0, 6)}
              </text>
            )}
          </g>
        ))}
        {hasFit && (
          <polyline
            points={curve.map((p) => x(p.x) + "," + y(p.fit!)).join(" ")}
            stroke="#019b96"
            fill="none"
            strokeWidth="2.4"
          />
        )}
        <text x="381" y="299" textAnchor="middle">
          {(xAxis || xName).slice(0, 48)}
        </text>
        <g
          transform={"translate(" + legend.join(" ") + ")"}
          style={{ cursor: "grab", touchAction: "none" }}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={move}
        >
          <rect width={hasFit ? 140 : 79} height="24" rx="8" fill="white" stroke="#e3ecf7" />
          <circle cx="14" cy="12" r="4" fill={color} />
          <text x="24" y="16">
            {bars ? "均值" : "数据"}
          </text>
          {hasFit && (
            <>
              <path d="M68 12h17" stroke="#019b96" strokeWidth="2" />
              <text x="93" y="16">
                拟合
              </text>
            </>
          )}
        </g>
      </svg>
      <div className="studio-row">
        <select aria-label="图形类型" value={kind} onChange={(e) => change(e.target.value as Kind)}>
          {["散点", "折线", "柱状"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input type="color" aria-label="数据颜色" value={color} onChange={(e) => tint(e.target.value)} />
        <input
          aria-label="横轴标题"
          value={xAxis}
          onChange={(e) => setX(e.target.value)}
          placeholder={xName}
        />
        <input
          aria-label="纵轴标题"
          value={yAxis}
          onChange={(e) => setY(e.target.value)}
          placeholder={yName}
        />
        <select aria-label="图片格式" value={ext} onChange={(e) => output(e.target.value)}>
          {["SVG", "PNG", "PDF", "TIFF"].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button
          onClick={() => {
            report("");
            void exportPlot(svg.current!, title, ext).catch((e) => report(e.message));
          }}
        >
          导出图
        </button>
      </div>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
