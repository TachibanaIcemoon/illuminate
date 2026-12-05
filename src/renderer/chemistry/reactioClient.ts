interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

/** The editor runs in an opaque-origin iframe. Only its WindowProxy can send responses. */
export class ReactioClient {
  private readonly pending = new Map<number, PendingRequest>();
  private nextID = 0;
  private closed = false;
  private readonly ready: Promise<void>;
  private readonly readyTimeout: ReturnType<typeof setTimeout>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;

  constructor(
    private readonly frame: HTMLIFrameElement,
    private readonly onChange?: (snapshot: string) => void,
    private readonly onFiles?: (files: File[]) => void,
  ) {
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    void this.ready.catch(() => undefined);
    this.readyTimeout = setTimeout(() => this.rejectReady(new Error("Reactio Draw 加载超时。")), 25_000);
    window.addEventListener("message", this.receive);
    frame.src = new URL("reactio-draw/index.html?embed", document.baseURI).href;
  }

  private readonly receive = (event: MessageEvent) => {
    const data: unknown = event.data;
    if (this.closed || event.origin !== "null" || event.source !== this.frame.contentWindow ||
      !data || typeof data !== "object" || !("reactio" in data) || data.reactio !== 1) return;
    if ("event" in data) {
      if (data.event === "ready") {
        clearTimeout(this.readyTimeout);
        this.resolveReady();
      } else if (data.event === "illuminate-change" && "snapshot" in data && typeof data.snapshot === "string")
        this.onChange?.(data.snapshot);
      else if (data.event === "illuminate-files" && "files" in data && Array.isArray(data.files) &&
        data.files.every((file) => file instanceof File)) this.onFiles?.(data.files);
      return;
    }
    if (!("id" in data) || typeof data.id !== "number") return;
    const request = this.pending.get(data.id);
    if (!request) return;
    this.pending.delete(data.id);
    clearTimeout(request.timer);
    if ("ok" in data && data.ok === true) request.resolve("result" in data ? data.result : undefined);
    else request.reject(new Error("error" in data && typeof data.error === "string" ? data.error : "Reactio Draw 未能完成操作。"));
  };

  async request(operation: string, args: Record<string, unknown> = {}): Promise<unknown> {
    await this.ready;
    const target = this.frame.contentWindow;
    if (this.closed || !target) throw new Error("Reactio Draw 已关闭。");
    return new Promise((resolve, reject) => {
      const id = ++this.nextID;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Reactio Draw 操作超时。"));
      }, 20_000);
      this.pending.set(id, { resolve, reject, timer });
      try { target.postMessage({ reactio: 1, id, op: operation, args }, "*"); }
      catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.readyTimeout);
    window.removeEventListener("message", this.receive);
    const error = new Error("Reactio Draw 已关闭。");
    this.rejectReady(error);
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }
}

/** A laid-out offscreen editor gives chat commands the same renderer as the workbench. */
export async function withReactio<T>(run: (client: ReactioClient) => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const frame = document.createElement("iframe");
  frame.sandbox.add("allow-scripts");
  frame.title = "Reactio Draw 绘图处理";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-4000px;top:0;width:1000px;height:760px;border:0;pointer-events:none";
  document.body.append(frame);
  const client = new ReactioClient(frame);
  const abort = () => client.close();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const result = await run(client);
    signal?.throwIfAborted();
    return result;
  } finally {
    signal?.removeEventListener("abort", abort);
    client.close();
    frame.remove();
  }
}
