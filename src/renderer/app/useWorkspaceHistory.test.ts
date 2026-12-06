import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceLocation } from "./useWorkspaceHistory";

// The project has no DOM/React test renderer, so React's hooks are replaced by a tiny
// synchronous harness that honours useState/useRef/useLayoutEffect semantics (dependency
// comparison, state updaters, re-render until stable) for the hook under test.
const runtime = vi.hoisted(() => ({
  cells: [] as any[],
  cursor: 0,
  dirty: false,
  effects: [] as Array<() => void>,
}));

vi.mock("react", () => ({
  useState<T>(initial: T) {
    const index = runtime.cursor++;
    const cell = (runtime.cells[index] ??= { value: initial });
    return [cell.value as T, (update: T | ((previous: T) => T)) => {
      const next = typeof update === "function" ? (update as (previous: T) => T)(cell.value) : update;
      if (!Object.is(next, cell.value)) { cell.value = next; runtime.dirty = true; }
    }] as const;
  },
  useRef<T>(initial: T) {
    const index = runtime.cursor++;
    return (runtime.cells[index] ??= { current: initial }) as { current: T };
  },
  useLayoutEffect(effect: () => void, deps?: unknown[]) {
    const cell = (runtime.cells[runtime.cursor++] ??= { ran: false, deps: undefined as unknown[] | undefined });
    const changed = !cell.ran || !deps || !cell.deps || deps.some((value, i) => !Object.is(value, cell.deps![i]));
    if (changed) runtime.effects.push(() => { cell.ran = true; cell.deps = deps; effect(); });
  },
}));

const { useWorkspaceHistory } = await import("./useWorkspaceHistory");

const at = (overrides: Partial<WorkspaceLocation> = {}): WorkspaceLocation =>
  ({ workspace: "chat", projectID: "p1", ...overrides }) as WorkspaceLocation;

/** Drives the hook the way a component would: render, flush layout effects, repeat until stable. */
function mount(initial: WorkspaceLocation, options: { ready?: boolean; clone?: boolean } = {}) {
  runtime.cells = [];
  let current = initial;
  let ready = options.ready ?? true;
  const restored: WorkspaceLocation[] = [];
  const restore = (location: WorkspaceLocation) => {
    restored.push(location);
    current = options.clone ? { ...location } : location;
  };
  let api!: ReturnType<typeof useWorkspaceHistory>;
  const render = () => {
    for (let pass = 0; pass < 25; pass++) {
      runtime.cursor = 0; runtime.dirty = false; runtime.effects = [];
      api = useWorkspaceHistory(current, ready, restore);
      const effects = runtime.effects;
      effects.forEach((effect) => effect());
      if (!runtime.dirty) return;
    }
    throw new Error("history hook did not settle");
  };
  render();
  return {
    get api() { return api; },
    restored,
    push(location: WorkspaceLocation) { current = location; render(); },
    back() { api.back(); render(); },
    forward() { api.forward(); render(); },
    setReady(value: boolean) { ready = value; render(); },
    get current() { return current; },
  };
}

beforeEach(() => { runtime.cells = []; });

describe("useWorkspaceHistory", () => {
  it("starts with a single entry and nothing to navigate to", () => {
    const history = mount(at());
    expect(history.api.canGoBack).toBe(false);
    expect(history.api.canGoForward).toBe(false);
  });

  it("records distinct locations and navigates back and forward, restoring each", () => {
    const history = mount(at({ conversationID: "c1" }));
    history.push(at({ conversationID: "c2" }));
    history.push(at({ workspace: "library" as WorkspaceLocation["workspace"] }));
    expect(history.api).toMatchObject({ canGoBack: true, canGoForward: false });

    history.back();
    expect(history.restored.at(-1)).toMatchObject({ conversationID: "c2" });
    expect(history.api).toMatchObject({ canGoBack: true, canGoForward: true });

    history.back();
    expect(history.restored.at(-1)).toMatchObject({ conversationID: "c1" });
    expect(history.api).toMatchObject({ canGoBack: false, canGoForward: true });

    history.back(); // already at the start: no-op
    expect(history.restored).toHaveLength(2);

    history.forward();
    history.forward();
    expect(history.restored.at(-1)).toMatchObject({ workspace: "library" });
    expect(history.api).toMatchObject({ canGoBack: true, canGoForward: false });
    history.forward(); // already at the end: no-op
    expect(history.restored).toHaveLength(4);
  });

  it("does not grow when traversing, even if restore() hands back an equivalent clone", () => {
    const history = mount(at({ conversationID: "c1" }), { clone: true });
    history.push(at({ conversationID: "c2" }));
    history.back();
    history.forward();
    history.back();
    expect(history.api).toMatchObject({ canGoBack: false, canGoForward: true });
    history.forward();
    expect(history.api).toMatchObject({ canGoBack: true, canGoForward: false });
  });

  it("replaces the current entry when only non-identity fields (query) change", () => {
    const history = mount(at({ query: "" }));
    history.push(at({ query: "b" }));
    history.push(at({ query: "be" }));
    expect(history.api.canGoBack).toBe(false);
  });

  it("tracks paperID so switching papers creates Back/Forward entries", () => {
    const history = mount(at({ workspace: "pdf" as WorkspaceLocation["workspace"], paperID: "paper-A" }));
    history.push(at({ workspace: "pdf" as WorkspaceLocation["workspace"], paperID: "paper-B" }));
    expect(history.api).toMatchObject({ canGoBack: true, canGoForward: false });
    history.back();
    expect(history.restored.at(-1)).toMatchObject({ paperID: "paper-A" });
    history.forward();
    expect(history.restored.at(-1)).toMatchObject({ paperID: "paper-B" });
  });

  it("discards forward entries when navigating somewhere new after going back", () => {
    const history = mount(at({ conversationID: "c1" }));
    history.push(at({ conversationID: "c2" }));
    history.push(at({ conversationID: "c3" }));
    history.back();
    history.back();
    history.push(at({ conversationID: "c9" }));
    expect(history.api).toMatchObject({ canGoBack: true, canGoForward: false });
    history.back();
    expect(history.restored.at(-1)).toMatchObject({ conversationID: "c1" });
  });

  it("keeps only the most recent 100 entries", () => {
    const history = mount(at({ conversationID: "c0" }));
    for (let i = 1; i <= 150; i++) history.push(at({ conversationID: "c" + i }));
    let steps = 0;
    while (history.api.canGoBack) { history.back(); steps++; }
    expect(steps).toBe(99);
    expect(history.restored.at(-1)).toMatchObject({ conversationID: "c51" });
    history.forward();
    expect(history.restored.at(-1)).toMatchObject({ conversationID: "c52" });
  });

  it("does nothing until the workspace is ready, then records the current location", () => {
    const history = mount(at({ conversationID: "c1" }), { ready: false });
    history.push(at({ conversationID: "c2" }));
    expect(history.api).toMatchObject({ canGoBack: false, canGoForward: false });
    history.setReady(true);
    expect(history.api.canGoBack).toBe(false);
    history.push(at({ conversationID: "c3" }));
    expect(history.api.canGoBack).toBe(true);
    history.back();
    expect(history.restored.at(-1)).toMatchObject({ conversationID: "c2" });
  });
});
