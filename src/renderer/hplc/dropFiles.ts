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

function validateAndCollect(
  target: { file: File; path: string }[],
  file: File,
  path: string,
  runningTotal: { bytes: number },
): void {
  runningTotal.bytes += file.size;
  if (
    file.size > HPLC_SINGLE_LIMIT ||
    runningTotal.bytes > HPLC_BYTES_LIMIT ||
    target.length >= HPLC_FILE_LIMIT
  ) {
    throw new Error("拖入文件超过单项 64 MiB 或单批 1,000 项、256 MiB。");
  }
  target.push({ file, path });
}

export async function filesToHplcUploads(
  files: readonly File[],
): Promise<HplcUpload[]> {
  if (!files.length) throw new Error("拖入内容没有可读取的文件。");
  const staged: { file: File; path: string }[] = [];
  const total = { bytes: 0 };
  for (const file of files) {
    validateAndCollect(staged, file, file.webkitRelativePath || file.name, total);
  }
  const uploads: HplcUpload[] = [];
  for (const { file, path } of staged) {
    uploads.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return uploads;
}

export async function readDroppedHplcFiles(
  data: DataTransfer,
): Promise<HplcUpload[]> {
  const entries = [...(data.items ?? [])]
    .filter((item) => item.kind === "file")
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null));
  const looseFiles = [...(data.files ?? [])];
  const staged: { file: File; path: string }[] = [];
  const total = { bytes: 0 };

  async function walk(entry: FileSystemEntry): Promise<void> {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) =>
        (entry as FileSystemFileEntry).file(resolve, reject),
      );
      validateAndCollect(staged, file, entry.fullPath.replace(/^\//, "") || file.name, total);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const block = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (!block.length) break;
        for (const nested of block) await walk(nested);
      }
    }
  }

  if (entries.length > 0 && entries.every((entry): entry is FileSystemEntry => entry !== null)) {
    for (const entry of entries) await walk(entry);
  } else {
    for (const file of looseFiles) {
      validateAndCollect(staged, file, file.webkitRelativePath || file.name, total);
    }
  }

  if (!staged.length) throw new Error("拖入内容没有可读取的文件。");
  const uploads: HplcUpload[] = [];
  for (const { file, path } of staged) {
    uploads.push({ path, bytes: new Uint8Array(await file.arrayBuffer()) });
  }
  return uploads;
}
