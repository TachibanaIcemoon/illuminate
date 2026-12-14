import {
  combineDensity,
  exportCube,
  exportPlaneCSV,
  exportSliceCSV,
  integral,
  MAX_BYTES,
  parseElectronic,
  planeAverage,
  type CubeOptions,
  type ElectronicVolume,
} from "../../shared/wavefunction";
import { makeSurfaces } from "./geometry";
export type WorkerRequest =
  | {
      action: "parse-file";
      source: Blob;
      filename: string;
      options: CubeOptions;
    }
  | {
      action: "parse";
      bytes: Uint8Array;
      filename: string;
      options: CubeOptions;
    }
  | {
      action: "surface";
      volume: ElectronicVolume;
      field: number;
      level: number;
      stride: number;
      signed: boolean;
      mappedField?: number;
    }
  | { action: "analyze"; volume: ElectronicVolume; field: number; axis: number }
  | {
      action: "combine";
      volume: ElectronicVolume;
      field: number;
      references: { volume: ElectronicVolume; field: number }[];
      operation: "add" | "difference";
      validateFragments: boolean;
    }
  | {
      action: "export";
      volume: ElectronicVolume;
      field: number;
      axis: number;
      index: number;
      format: "cube" | "plane" | "slice";
    };
const sha = async (b: Uint8Array) =>
  Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
async function decoded(bytes: Uint8Array): Promise<Uint8Array> {
  if (!bytes.length || bytes.length > MAX_BYTES)
    throw new Error("文件为空或超过512MB。");
  if (bytes[0] !== 31 || bytes[1] !== 139) return bytes;
  const stream = new Blob([bytes as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("gzip")),
    reader = stream.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) throw new Error("解压文件超过512MB。");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel();
    throw error;
  }
  const output = new Uint8Array(size);
  let pos = 0;
  for (const c of chunks) {
    output.set(c, pos);
    pos += c.length;
  }
  return output;
}
self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  try {
    const r = event.data;
    let result: unknown;
    if (r.action === "parse" || r.action === "parse-file") {
      if (r.action === "parse-file" && r.source.size > MAX_BYTES)
        throw new Error("波函数文件超过解析器的 512 MiB 上限。");
      const original = r.action === "parse-file" ? new Uint8Array(await r.source.arrayBuffer()) : r.bytes;
      const bytes = await decoded(original);
      const parsed = parseElectronic(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        r.filename.replace(/\.gz$/i, ""),
        await sha(bytes),
        r.options,
      );
      if (original[0] === 31 && original[1] === 139) {
        const source =
          parsed.type === "volume"
            ? parsed.volume.source
            : parsed.checkpoint.source;
        source.compressedSHA256 = await sha(original);
        source.transformations.unshift(
          "gzip解压；source SHA256针对解压文本，compressedSHA256针对保留的压缩原件。",
        );
      }
      if (r.action === "parse-file") {
        // Hand the original back to the project store without cloning a second large buffer.
        self.postMessage({ ok:true, result:{ parsed, bytes:original } }, { transfer:[original.buffer as ArrayBuffer] });
        return;
      }
      result = parsed;
    } else if (r.action === "surface")
      result = makeSurfaces(
        r.volume,
        r.field,
        r.level,
        r.stride,
        r.signed,
        r.mappedField,
      );
    else if (r.action === "analyze") {
      let min = Infinity,
        max = -Infinity;
      for (const n of r.volume.fields[r.field].values) {
        min = Math.min(min, n);
        max = Math.max(max, n);
      }
      result = {
        integral: integral(r.volume, r.field),
        squaredIntegral:
          r.volume.fields[r.field].kind === "orbital"
            ? integral(r.volume, r.field, true)
            : undefined,
        min,
        max,
        planes: planeAverage(r.volume, r.field, r.axis),
      };
    } else if (r.action === "combine") {
      const v = combineDensity(
        r.volume,
        r.field,
        r.references,
        r.operation,
        r.validateFragments,
      );
      v.source.sha256 = await sha(new TextEncoder().encode(exportCube(v, 0)));
      result = v;
    } else
      result =
        r.format === "cube"
          ? exportCube(r.volume, r.field)
          : r.format === "plane"
            ? exportPlaneCSV(r.volume, r.field, r.axis)
            : exportSliceCSV(r.volume, r.field, r.axis, r.index);
    self.postMessage({ ok: true, result });
  } catch (error) {
    self.postMessage({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
