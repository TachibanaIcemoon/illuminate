import { decompress, parseXML, xmlElements } from "../scientific/archive";
import { makeID } from "../scientific/types";
import type { Spectrum, SpectrumKind } from "./types";

export function companionMatches(
  source: Spectrum,
  reference: Spectrum,
): boolean {
  if (
    source.points.length < 20 ||
    reference.points.length < 20 ||
    Math.abs(source.points.length - reference.points.length) > 1
  )
    return false;
  const a = [...source.points].sort((p, q) => p.x - q.x),
    b = [...reference.points].sort((p, q) => p.x - q.x);
  let minY = Infinity,
    maxY = -Infinity;
  for (const point of b) {
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  const xTolerance = Math.max(0.002, (b.at(-1)!.x - b[0].x) * 1e-6),
    yTolerance = Math.max(0.0001, (maxY - minY) * 1e-5);
  let matches = 0;
  for (let index = 0; index < 33; index++) {
    const point = a[Math.floor((index * (a.length - 1)) / 32)];
    let lo = 0,
      hi = b.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (b[mid].x < point.x) lo = mid + 1;
      else hi = mid;
    }
    if (
      [lo - 1, lo].some(
        (i) =>
          i >= 0 &&
          i < b.length &&
          Math.abs(b[i].x - point.x) <= xTolerance &&
          Math.abs(b[i].y - point.y) <= yTolerance,
      )
    )
      matches++;
  }
  return matches >= 31;
}

export function readOmnicSPA(bytes: Uint8Array, filename: string): Spectrum {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const uint = (offset: number, width = 4): number => {
    if (offset < 0 || offset + width > bytes.length)
      throw new Error("SPA目录或数据块被截断。");
    return width === 2
      ? view.getUint16(offset, true)
      : view.getUint32(offset, true);
  };
  const float = (offset: number) => {
    uint(offset);
    return view.getFloat32(offset, true);
  };
  if (
    bytes.length < 320 ||
    !new TextDecoder()
      .decode(bytes.subarray(0, 18))
      .startsWith("Spectral Data File")
  )
    throw new Error("不是支持的OMNIC SPA光谱文件。");
  const records = uint(294, 2);
  if (records < 1 || records > 4096 || 304 + records * 16 > bytes.length)
    throw new Error("SPA记录表无效。");
  let header: [number, number] | undefined,
    payload: [number, number] | undefined;
  for (let i = 0; i < records; i++) {
    const at = 304 + i * 16,
      kind = bytes[at],
      position = uint(at + 2),
      length = uint(at + 6);
    if (position > bytes.length || length > bytes.length - position)
      throw new Error("SPA数据块超出文件范围。");
    if (kind === 2) {
      if (header) throw new Error("暂不支持包含多个主头的SPA。");
      header = [position, length];
    }
    if (kind === 3) {
      if (payload) throw new Error("暂不支持包含多个主光谱的SPA。");
      payload = [position, length];
    }
  }
  if (!header || header[1] < 24 || !payload)
    throw new Error("SPA缺少主光谱或坐标信息；干涉图暂不支持。");
  const count = uint(header[0] + 4),
    xCode = bytes[header[0] + 8],
    yCode = bytes[header[0] + 12];
  const first = float(header[0] + 16),
    last = float(header[0] + 20);
  if (count < 2 || count > 500_000 || payload[1] !== count * 4)
    throw new Error("SPA点数与数据长度不一致。");
  if (
    !Number.isFinite(first) ||
    !Number.isFinite(last) ||
    first === last ||
    xCode === 2
  )
    throw new Error("SPA坐标无效或是未支持的干涉图。");
  const kind: SpectrumKind =
    xCode === 32 || yCode === 31
      ? "raman"
      : xCode === 1
        ? "infrared"
        : "generic";
  const xLabel =
    xCode === 1 || xCode === 32
      ? "波数 (cm⁻¹)"
      : xCode === 3
        ? "波长 (nm)"
        : xCode === 4
          ? "波长 (µm)"
          : `X（代码${xCode}）`;
  const yLabel =
    (
      {
        16: "透过率 (%)",
        17: "吸光度",
        11: "反射率 (%)",
        15: "单光束强度",
        31: "Raman强度",
      } as Record<number, string>
    )[yCode] ?? `强度（代码${yCode}）`;
  return {
    id: makeID(),
    title: filename,
    kind,
    xLabel,
    yLabel,
    sticks: false,
    points: Array.from({ length: count }, (_, i) => ({
      x: first + (i * (last - first)) / (count - 1),
      y: float(payload![0] + i * 4),
    })),
    metadata: {
      format: "OMNIC SPA",
      x_unit_code: String(xCode),
      y_unit_code: String(yCode),
      identification: "SPA头的坐标/信号单位",
    },
    notes: ["直接读取SPA主光谱float32数据，保留原始单位。"],
  };
}
async function binaryArray(
  element: Element,
  length: number,
  groups: Map<string, Set<string>>,
): Promise<{ flags: Set<string>; values: number[] }> {
  const flags = flagsFor(element, groups);
  if (
    [
      "MS:1002312",
      "MS:1002313",
      "MS:1002314",
      "MS:1002746",
      "MS:1002747",
      "MS:1002748",
    ].some((flag) => flags.has(flag)) ||
    flags.has("MS:1000523") === flags.has("MS:1000521")
  )
    throw new Error(
      "mzML仅支持float32/float64及zlib；请将Numpress或整数编码转为标准浮点数组。",
    );
  const width = flags.has("MS:1000523") ? 8 : 4,
    compact = (xmlElements(element, "binary")[0]?.textContent ?? "").replace(
      /\s/g,
      "",
    );
  if (compact.length > 12 * 1024 * 1024)
    throw new Error("mzML单个数组超过容量。");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(compact), (character) =>
      character.charCodeAt(0),
    );
  } catch {
    throw new Error("mzML Base64数组无效。");
  }
  if (flags.has("MS:1000574"))
    bytes = new Uint8Array(await decompress(bytes, "deflate", length * width));
  else if (!flags.has("MS:1000576"))
    throw new Error("mzML缺少支持的压缩类型标识。");
  if (bytes.length !== length * width)
    throw new Error("mzML浮点数组字节数与点数不符。");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = Array.from({ length }, (_, i) =>
    width === 8 ? view.getFloat64(i * 8, true) : view.getFloat32(i * 4, true),
  );
  if (!values.every(Number.isFinite)) throw new Error("mzML包含非有限数值。");
  return { flags, values };
}
function flagsFor(
  element: Element,
  groups: Map<string, Set<string>>,
): Set<string> {
  const flags = new Set(
    xmlElements(element, "cvParam").map(
      (param) => param.getAttribute("accession") ?? "",
    ),
  );
  for (const ref of xmlElements(element, "referenceableParamGroupRef")) {
    const group = groups.get(ref.getAttribute("ref") ?? "");
    if (!group) throw new Error("mzML引用了未知参数组。");
    for (const flag of group) flags.add(flag);
  }
  return flags;
}
export async function readMzML(
  text: string,
  filename: string,
): Promise<Spectrum[]> {
  const document = parseXML(text),
    groups = new Map<string, Set<string>>(),
    spectra: Spectrum[] = [];
  for (const group of xmlElements(document, "referenceableParamGroup"))
    groups.set(
      group.getAttribute("id") ?? "",
      new Set(
        xmlElements(group, "cvParam").map(
          (param) => param.getAttribute("accession") ?? "",
        ),
      ),
    );
  let total = 0;
  for (const element of xmlElements(document, "spectrum")) {
    const length = Number(element.getAttribute("defaultArrayLength")),
      identifier = element.getAttribute("id") ?? String(spectra.length + 1);
    if (
      !element.hasAttribute("defaultArrayLength") ||
      !Number.isInteger(length) ||
      length < 0 ||
      length > 500_000 ||
      spectra.length >= 2000
    )
      throw new Error("mzML单谱点数无效或超过容量。");
    if (!length) continue;
    const arrays = xmlElements(element, "binaryDataArray");
    let x: number[] | undefined, y: number[] | undefined;
    for (const array of arrays) {
      const flags = flagsFor(array, groups);
      if (!flags.has("MS:1000514") && !flags.has("MS:1000515")) continue;
      const decoded = await binaryArray(array, length, groups);
      if (flags.has("MS:1000514")) x = decoded.values;
      else y = decoded.values;
    }
    if (!x || !y || x.length !== length || y.length !== length)
      throw new Error("mzML的m/z与强度数组缺失或长度不符。");
    total += length;
    if (total > 1_000_000)
      throw new Error("mzML总点数超过100万，请先截取扫描。");
    const flags = flagsFor(element, groups),
      centroid = flags.has("MS:1000127"),
      profile = flags.has("MS:1000128");
    const metadata: Record<string, string> = { scan: identifier };
    for (const param of xmlElements(element, "cvParam")) {
      if (
        ["MS:1000511", "MS:1000016", "MS:1000744"].includes(
          param.getAttribute("accession") ?? "",
        )
      )
        metadata[param.getAttribute("name") ?? "参数"] =
          `${param.getAttribute("value") ?? ""} ${param.getAttribute("unitName") ?? ""}`;
    }
    spectra.push({
      id: makeID(),
      title: `${filename} · ${identifier}`,
      kind: "mass",
      xLabel: "m/z",
      yLabel: "强度",
      sticks: centroid,
      points: x.map((value, i) => ({ x: value, y: y![i] })),
      metadata,
      notes:
        centroid || profile
          ? []
          : [
              "文件未记录profile/centroid，当前按连续谱处理；请核对原始采样模式。",
            ],
    });
  }
  if (!spectra.length) throw new Error("mzML中没有有效质谱。");
  return spectra;
}
