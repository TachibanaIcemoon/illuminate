import { asBytes, byteLength, droppedSources, fileSources, type FileSource } from "../utils/fileSources";
import {
  HPLC_BYTES_LIMIT,
  HPLC_FILE_LIMIT,
  HPLC_SINGLE_LIMIT,
  type HplcUpload,
} from "../../shared/hplc/ipc";

const HPLC_CANDIDATE_PATTERN = /\.(?:rar|zip|7z|pdf|xlsx|xls|csv|png)$/i;
const HPLC_ARCHIVE_PATTERN = /\.(?:rar|zip|7z)$/i;

export function isHplcCandidateFileName(name: string): boolean {
  return HPLC_CANDIDATE_PATTERN.test(name.trim());
}

export function isHplcArchiveFileName(name: string): boolean {
  return HPLC_ARCHIVE_PATTERN.test(name.trim());
}

// Only HPLC batches cross the existing whole-batch IPC boundary. Validate
// before allocating any buffers, never while collecting general chat files.
export async function hplcUploads(sources: readonly FileSource[], signal?: AbortSignal): Promise<HplcUpload[]> {
  signal?.throwIfAborted();
  if (!sources.length) throw new Error("拖入内容没有可读取的文件。");
  if (sources.length > HPLC_FILE_LIMIT)
    throw new Error(`HPLC 批次有 ${sources.length} 个文件，每批最多 ${HPLC_FILE_LIMIT} 个。请拆分色谱批次。`);
  let total = 0;
  for (const source of sources) {
    const size = byteLength(source);
    if (size > HPLC_SINGLE_LIMIT)
      throw new Error(`HPLC 文件「${source.path}」为 ${(size / 1048576).toFixed(1)} MiB，超过单份色谱文件的 ${HPLC_SINGLE_LIMIT / 1048576} MiB 上限。`);
    total += size;
  }
  if (total > HPLC_BYTES_LIMIT)
    throw new Error(`HPLC 批次合计 ${(total / 1048576).toFixed(1)} MiB，超过 ${HPLC_BYTES_LIMIT / 1048576} MiB。请拆分色谱批次。`);
  const uploads: HplcUpload[] = [];
  for (const source of sources) uploads.push(await asBytes(source, signal));
  return uploads;
}

export async function filesToHplcUploads(files: readonly File[]): Promise<HplcUpload[]> {
  return hplcUploads(fileSources(files));
}

export async function readDroppedHplcFiles(data: DataTransfer): Promise<HplcUpload[]> {
  return hplcUploads(await droppedSources(data));
}
