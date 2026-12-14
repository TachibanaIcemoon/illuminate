/** Keep desktop files as Blob references until the selected reader actually needs bytes.
 * Pasted tables and existing in-memory tools may also supply a byte-backed source. */
export type ByteSource = { path: string; bytes: Uint8Array };
export type LocalSource = { path: string; blob: Blob };
export type FileSource = LocalSource | ByteSource;

export function byteLength(source: FileSource): number {
  return "blob" in source ? source.blob.size : source.bytes.byteLength;
}

export function asBlob(source: FileSource): Blob {
  return "blob" in source ? source.blob : new Blob([source.bytes as BlobPart]);
}

export async function asBytes(source: FileSource, signal?: AbortSignal): Promise<ByteSource> {
  signal?.throwIfAborted();
  if ("bytes" in source) return source;
  try {
    const bytes = new Uint8Array(await source.blob.arrayBuffer());
    signal?.throwIfAborted();
    return { path: source.path, bytes };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof RangeError) throw new Error("当前格式需要整份读取，可用内存不足。请拆分文件后重试。");
    throw error;
  }
}

export function fileSources(files: readonly File[]): LocalSource[] {
  if (!files.length) throw new Error("没有可读取的文件。");
  return files.map(file => ({ path: file.webkitRelativePath || file.name, blob: file }));
}

/** DataTransfer is only accessible during the drop event. Capture its handles
 * synchronously, including fallback files, before traversing directories. */
export async function droppedSources(data: DataTransfer, signal?: AbortSignal): Promise<LocalSource[]> {
  const entries = Array.from(data.items ?? []).filter(item => item.kind === "file")
    .map(item => item.webkitGetAsEntry?.());
  const looseFiles = Array.from(data.files ?? []);
  signal?.throwIfAborted();
  if (!entries.length || !entries.every((entry): entry is FileSystemEntry => !!entry)) return fileSources(looseFiles);

  const pending = entries.slice().reverse();
  const sources: LocalSource[] = [];
  while (pending.length) {
    signal?.throwIfAborted();
    const entry = pending.pop()!;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      sources.push({ path: entry.fullPath.replace(/^\//, "") || file.name, blob: file });
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const children: FileSystemEntry[] = [];
      for (;;) {
        signal?.throwIfAborted();
        const block = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!block.length) break;
        for (const child of block) children.push(child);
      }
      for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
    }
  }
  signal?.throwIfAborted();
  if (!sources.length) throw new Error("拖入内容没有可读取的文件。");
  return sources;
}
