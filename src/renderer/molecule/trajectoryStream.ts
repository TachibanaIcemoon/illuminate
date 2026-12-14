import { MAX_COORDINATES, MAX_FRAMES, MoleculeParseError, type MoleculeFrame, type MoleculeSampling } from "./types";

export interface StreamControl {
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}

export interface TrajectorySource {
  name: string;
  blob: Blob;
}

/** Yield actual I/O turns so that a memory-backed Blob cannot starve the
 * renderer of progress, paint or user cancellation events. */
export async function yieldToUI(signal?: AbortSignal) {
  signal?.throwIfAborted();
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  signal?.throwIfAborted();
}

export async function* trajectoryLines(
  source: TrajectorySource,
  control: StreamControl,
  format: string,
): AsyncGenerator<string> {
  const reader = source.blob.stream().getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  control.signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let bytesRead = 0;
  let nextReport = 16 * 1024 * 1024;
  let completed = false;
  try {
    while (true) {
      control.signal?.throwIfAborted();
      const chunk = await reader.read();
      control.signal?.throwIfAborted();
      if (chunk.done) break;
      bytesRead += chunk.value.byteLength;
      buffer += decoder.decode(chunk.value, { stream: true });
      // Handle CR, LF and CRLF, even when a CRLF straddles two chunks.
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const c = buffer.charCodeAt(i);
        if (c !== 10 && c !== 13) continue;
        if (c === 13 && i + 1 === buffer.length) break;
        if (i - start > 1_048_576) throw new MoleculeParseError("INCOMPLETE_RECORD", format + " 文本单行超过 1 MiB。");
        yield buffer.slice(start, i);
        if (c === 13 && buffer.charCodeAt(i+1) === 10) i++;
        start = i+1;
      }
      buffer = buffer.slice(start);
      if (buffer.length > 1_048_576 + Number(buffer.endsWith("\r"))) {
        throw new MoleculeParseError("INCOMPLETE_RECORD", format + " 文本单行超过 1 MiB。");
      }
      if (bytesRead >= nextReport) {
        const percent =
          source.blob.size > 0 ? Math.min(100, (bytesRead / source.blob.size) * 100) : 100;
        control.onProgress?.(
          "正在流式读取 " + source.name + "：" + percent.toFixed(1) + "%",
        );
        nextReport += 16 * 1024 * 1024;
        await yieldToUI(control.signal);
      }
    }
    buffer += decoder.decode();
    if (buffer.length) {
      if (buffer.endsWith("\r")) buffer = buffer.slice(0, -1);
      if (buffer.length > 1_048_576) throw new MoleculeParseError("INCOMPLETE_RECORD", format + " 文本单行超过 1 MiB。");
      yield buffer;
    }
    completed = true;
  } catch (error) {
    if (control.signal?.aborted) throw control.signal.reason;
    if (error instanceof MoleculeParseError) throw error;
    throw new MoleculeParseError(
      "INCOMPLETE_RECORD",
      format + " 文本不是有效的 UTF-8，或读取过程中发生错误。",
    );
  } finally {
    control.signal?.removeEventListener("abort", cancel);
    if (!completed) {
      try {
        await reader.cancel();
      } catch {
        // The parse error or AbortSignal remains the actionable failure.
      }
    }
    reader.releaseLock();
  }
}

/** Bound only the working set. All original files stay in the project.
 * Never silently discard the final frame, even when it falls between samples. */
export class FrameSample {
  private readonly capacity: number;
  private stride = 1;
  private last?: MoleculeFrame;
  private kept: MoleculeFrame[] = [];
  private total = 0;

  constructor(atomCount: number, private readonly automatic = true) {
    this.capacity = Math.min(MAX_FRAMES, Math.floor(MAX_COORDINATES / atomCount));
  }

  add(frame: MoleculeFrame) {
    const index = this.total++;
    this.last = frame;
    if (index % this.stride) return;
    if (this.kept.length >= this.capacity) {
      if (!this.automatic) throw new MoleculeParseError("CAPACITY_EXCEEDED", "轨迹超过内存载入容量。请使用文件导入的自动采样。");
      this.kept = this.kept.filter((_,i) => i % 2 === 0);
      this.stride *= 2;
    }
    if (index % this.stride === 0) this.kept.push(frame);
  }

  finish(): { frames: MoleculeFrame[]; sampling?: MoleculeSampling } {
    if (this.last && this.last !== this.kept.at(-1)) {
      if (this.kept.length >= this.capacity) this.kept.pop();
      this.kept.push(this.last);
    }
    const sampling = this.stride > 1 ? {
      sourceFrameCount: this.total, loadedFrameCount: this.kept.length,
      stride: this.stride, automatic: true,
    } : undefined;
    return { frames: this.kept, sampling };
  }
}
