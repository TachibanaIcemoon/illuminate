import { describe, expect, it } from "vitest";
import { cell, defaultOrder, grid, relocate, restoreLayout, slotAt } from "./launchLayout";
import { tools } from "./toolCatalog";

describe("launcher desktop layout", () => {
  it("keeps every registered tool exactly once and handles missing, stale and corrupt preferences", () => {
    expect(defaultOrder[0]).toBe("calculator");
    expect(defaultOrder.slice().sort()).toEqual([...tools.map((t) => t.id), "reading"].sort());
    for (const data of [null, "bad-json", "null", "[]", "[false,1]", "{}"]) {
      expect(restoreLayout(data).order).toEqual(defaultOrder);
    }
    const { order } = restoreLayout(JSON.stringify(["preview", "stale", "preview", "hplc", "__proto__"]));
    expect(order.slice(0, 2)).toEqual(["preview", "hplc"]);
    expect(order.slice().sort()).toEqual(defaultOrder.slice().sort());
  });

  it("validates layout choices without losing the user order", () => {
    const { prefs, order } = restoreLayout(
      JSON.stringify({ order: ["design"], scale: "small", spacing: "bad", align: "left" }),
    );
    expect(prefs).toEqual({ scale: "small", spacing: "normal", align: "left" });
    expect(order[0]).toBe("design");
    expect(cell(18, 23, 6, "left").gridColumn).toBe("1 / span 2");
    expect(slotAt(0.19, 0.87, 23, grid(1440, 900), "left")).toBe(19);
    expect(slotAt(0.19, 0.87, 23, grid(1440, 900), "center")).toBe(18);
  });

  it("reorders by insertion without losing the hidden reading-room position", () => {
    const a = ["one", "reading", "two", "three"];
    expect(relocate(a, "one", 2, false)).toEqual(["two", "reading", "three", "one"]);
    expect(relocate(a, "three", 0, false)).toEqual(["three", "reading", "one", "two"]);
    expect(relocate(a, "reading", 0, true)).toEqual(["reading", "one", "two", "three"]);
    expect(relocate(a, "reading", 0, false)).toBe(a);
    expect(relocate(a, "missing", 1, true)).toBe(a);
    expect(relocate(a, "two", 4, true)).toBe(a);
    expect(a).toEqual(["one", "reading", "two", "three"]);
  });

  it("maps each visual cell back to itself, including centered final rows at every size", () => {
    for (const [w, h] of [
      [1440, 900],
      [1024, 680],
      [819, 544],
      [650, 480],
      [500, 430],
      [350, 300],
    ]) {
      const layout = grid(w, h);
      for (let count = 1; count <= layout.size; count++) {
        for (let i = 0; i < count; i++) {
          const { gridRow, gridColumn } = cell(i, count, layout.columns);
          const x = parseInt(gridColumn) / (2 * layout.columns);
          const y = (gridRow - 0.5) / layout.rows;
          expect(slotAt(x, y, count, layout)).toBe(i);
        }
        expect(slotAt(-1, -1, count, layout)).toBe(0);
        expect(slotAt(2, 2, count, layout)).toBe(count - 1);
      }
    }
  });
});
