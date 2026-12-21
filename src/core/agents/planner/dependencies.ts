/** One-based edges match the numbers shown in the editor. Only earlier producers
 * may be referenced. This makes the displayed order a valid topological order. */
export interface TaskNode {
  action: string;
  after?: number[];
  role?: string;
  skipped?: boolean;
  done?: number;
}
export const workActions = {
  extension: "外部工具",
  script: "本地脚本",
  file: "读取文件",
  delegate: "委派任务",
  command: "执行命令",
  patch: "修改文件",
  write: "保存文件",
};
export type WorkAction = keyof typeof workActions;
export const isWorkAction = (action: string): action is WorkAction => Object.hasOwn(workActions, action);
export const usesWorkspace = (a: string) => a === "file" || a === "script" || a === "command" || a === "write" || a === "patch";
export const changesWorkspace = (a: string) => a === "script" || a === "command" || a === "write" || a === "patch";
export const isGraph = (nodes: readonly TaskNode[]) =>
  nodes.some((n) => n.after !== undefined || isWorkAction(n.action));

export function checkGraph(nodes: readonly TaskNode[]) {
  for (const [i, node] of nodes.entries()) {
    if (
      node.role !== undefined &&
      (node.action !== "delegate" ||
        typeof node.role !== "string" ||
        node.role.trim().length > 32 ||
        /[\r\n]/.test(node.role))
    )
      throw Error("请核对第 " + (i + 1) + " 步的角色。");
    const deps = node.after;
    if (deps === undefined) continue;
    if (
      !Array.isArray(deps) ||
      deps.length > i ||
      new Set(deps).size !== deps.length ||
      deps.some((n) => !Number.isInteger(n) || n < 1 || n > i)
    )
      throw Error("第 " + (i + 1) + " 步只能依赖前面的步骤，且不能重复。");
    if (!node.skipped && deps.some((n) => nodes[n - 1].skipped))
      throw Error("第 " + (i + 1) + " 步依赖已跳过的步骤，请先调整依赖。");
  }
}

/** Resolve the transitive inputs of one worker, never include unrelated siblings. */
export function inputsOf(nodes: readonly TaskNode[], index: number) {
  const result = new Set<number>();
  function visit(n: number) {
    const deps = nodes[n].after ?? Array.from({ length: n }, (_, i) => i + 1);
    for (const ref of deps) {
      const i = ref - 1;
      if (i < 0 || i >= n || !nodes[i] || nodes[i].skipped || result.has(i)) continue;
      result.add(i);
      visit(i);
    }
  }
  visit(index);
  return [...result].sort((a, b) => a - b);
}

/** Each wave is a barrier. A change, a command or a legacy specialist never
 * races with a reader. Explicitly independent research-free workers may overlap. */
export function taskWaves(nodes: readonly TaskNode[], parallel: boolean) {
  checkGraph(nodes);
  const remaining = new Set(nodes.flatMap((node, i) => (node.skipped ? [] : [i])));
  const waves: number[][] = [];
  while (remaining.size) {
    const first = remaining.values().next().value!;
    const group = [first];
    const independent = (n: TaskNode) => n.action === "file" || n.action === "delegate";
    if (parallel && independent(nodes[first])) {
      for (const i of remaining) {
        if (i === first) continue;
        const item = nodes[i];
        if (!independent(item)) break;
        if (item.after && item.after.every((ref) => !remaining.has(ref - 1))) group.push(i);
        if (group.length === 2) break;
      }
    }
    for (const i of group) remaining.delete(i);
    waves.push(group);
  }
  return waves;
}

/** A drag, move or removal keeps edges attached to their source steps. */
export function reindex<T extends TaskNode>(original: readonly T[], next: readonly T[]): T[] {
  if (!isGraph(original)) return next.slice();
  const updated = next.map((node) => {
    if (!node.after?.length) return node;
    const after = node.after.map((n) => next.indexOf(original[n - 1]) + 1);
    if (after.includes(0)) throw Error("后续步骤仍需此结果，请先取消对应依赖。");
    return after.every((n, i) => n === node.after![i])
      ? node
      : { ...node, after: after.sort((a, b) => a - b) };
  });
  checkGraph(updated);
  return updated;
}

/** The desktop backend has two model request slots. Do not reserve budget or
 * a model request ID until a slot is acquired. Cancellation also removes waiters. */
export class ModelSlots {
  private waiting = new Set<() => void>();
  private used = 0;
  constructor(private readonly limit = 2) {}
  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.used >= this.limit)
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal.removeEventListener("abort", cancel);
          resolve();
        };
        const cancel = () => {
          this.waiting.delete(start);
          reject(signal.reason);
        };
        this.waiting.add(start);
        signal.addEventListener("abort", cancel, { once: true });
      });
    else this.used++;
    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      const next = this.waiting.values().next().value;
      if (next) {
        this.waiting.delete(next);
        next();
      } else this.used--;
    }
  }
}
