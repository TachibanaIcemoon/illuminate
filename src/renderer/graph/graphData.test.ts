import { describe, expect, it } from "vitest";

import type { Concept } from "../../shared/models";
import {
  MAX_GRAPH_NODES,
  calculateDegrees,
  createDeterministicLayout,
  createDeterministicLayout2D,
  filterConcepts,
  generateGraphEdges,
  normalizeConcepts,
} from "./graphData";

const concept = (name: string, definition: string, related: string[] = []): Concept => ({
  name,
  definition,
  related_concepts: related,
});

describe("normalizeConcepts", () => {
  it("merges duplicate paper concepts without mutating the input", () => {
    const source = [
      concept("NMR", "definition", ["Shift"]),
      concept("NMR", "second", ["Coupling", "Shift"]),
      concept("Shift", "shift"),
    ];
    const before = structuredClone(source);

    expect(normalizeConcepts(source)).toEqual([
      concept("NMR", "definition", ["Coupling", "Shift"]),
      concept("Shift", "shift"),
    ]);
    expect(source).toEqual(before);
  });
});

describe("generateGraphEdges", () => {
  it("keeps only visible, unique, non-self edges in stable order", () => {
    const concepts = [
      concept("B", "", ["A", "A", "B", "missing"]),
      concept("A", "", ["B", "C"]),
      concept("C", "", ["A"]),
    ];

    expect(generateGraphEdges(concepts)).toEqual([
      { source: "A", target: "B" },
      { source: "A", target: "C" },
    ]);
    expect([...calculateDegrees(concepts).entries()]).toEqual([
      ["B", 1],
      ["A", 2],
      ["C", 1],
    ]);
  });
});

describe("filterConcepts", () => {
  const concepts = [
    concept("A", "alpha", ["B", "C"]),
    concept("B", "beta", ["A"]),
    concept("C", "gamma"),
    concept("D", "delta"),
  ];

  it("ranks hubs and uses a stable name tie break", () => {
    expect(filterConcepts(concepts, { coreOnly: true, coreLimit: 2 }).map((item) => item.name)).toEqual([
      "A",
      "B",
    ]);
  });

  it("keeps incoming and outgoing neighbours around search matches", () => {
    expect(
      new Set(filterConcepts(concepts, { query: "ALPHA", coreOnly: true, coreLimit: 1 }).map((item) => item.name)),
    ).toEqual(new Set(["A", "B", "C"]));
    expect(filterConcepts(concepts, { query: "absent" })).toEqual([]);
  });

  it("enforces the hard 200-node limit", () => {
    const many = Array.from({ length: 240 }, (_, index) => concept(`Concept ${index}`, `${index}`));
    expect(filterConcepts(many, { coreOnly: false })).toHaveLength(MAX_GRAPH_NODES);
    expect(filterConcepts(many, { coreOnly: true, coreLimit: 999 })).toHaveLength(MAX_GRAPH_NODES);
  });

  it("allows the 2D reading view to request the complete concept union", () => {
    const many = Array.from({ length: 240 }, (_, index) => concept(`Concept ${index}`, `${index}`));
    expect(filterConcepts(many, {
      coreOnly: false,
      maxNodes: many.length,
      allowBeyondGraphLimit: true,
    })).toHaveLength(240);
  });
});

describe("createDeterministicLayout", () => {
  const names = Array.from({ length: 18 }, (_, index) => `C${index}`);
  const edges = names.slice(0, -1).map((name, index) => ({ source: name, target: names[index + 1] }));

  it("is deterministic, finite, centred and genuinely three-dimensional", () => {
    const first = createDeterministicLayout(names, edges);
    const second = createDeterministicLayout([...names].reverse(), [...edges].reverse());
    expect(first).toEqual(second);

    const points = Object.values(first);
    const centroid = points.reduce(
      (sum, point) => [sum[0] + point[0], sum[1] + point[1], sum[2] + point[2]],
      [0, 0, 0],
    ).map((value) => value / points.length);
    for (const point of points) expect(point.every(Number.isFinite)).toBe(true);
    for (const coordinate of centroid) expect(coordinate).toBeCloseTo(0, 8);
    const zValues = points.map((point) => point[2]);
    expect(Math.max(...zValues) - Math.min(...zValues)).toBeGreaterThan(1);
  });

  it("handles empty and singleton graphs", () => {
    expect(createDeterministicLayout([], [])).toEqual({});
    expect(createDeterministicLayout(["only"], [])).toEqual({ only: [0, 0, 0] });
  });

  it("produces a finite layout at the product limit", () => {
    const largeNames = Array.from({ length: MAX_GRAPH_NODES }, (_, index) => `N${index}`);
    const largeEdges = largeNames.slice(0, -1).map((name, index) => ({ source: name, target: largeNames[index + 1] }));
    const result = createDeterministicLayout(largeNames, largeEdges);
    expect(Object.keys(result)).toHaveLength(MAX_GRAPH_NODES);
    expect(Object.values(result).every((point) => point.every(Number.isFinite))).toBe(true);
  });
});

describe("createDeterministicLayout2D", () => {
  const names = Array.from({ length: 24 }, (_, index) => `P${index}`);
  const edges = names.slice(0, -1).map((name, index) => ({ source: name, target: names[index + 1] }));

  it("is stable across input order and keeps finite, centred plane coordinates", () => {
    const first = createDeterministicLayout2D(names, edges);
    const second = createDeterministicLayout2D([...names].reverse(), [...edges].reverse());
    expect(first).toEqual(second);
    const points = Object.values(first);
    expect(points).toHaveLength(names.length);
    expect(points.every((point) => point.every(Number.isFinite))).toBe(true);
    expect(points.reduce((sum, point) => sum + point[0], 0) / points.length).toBeCloseTo(0, 8);
    expect(points.reduce((sum, point) => sum + point[1], 0) / points.length).toBeCloseTo(0, 8);
  });

  it("handles empty and singleton graphs", () => {
    expect(createDeterministicLayout2D([], [])).toEqual({});
    expect(createDeterministicLayout2D(["only"], [])).toEqual({ only: [0, 0] });
  });

  it("stays finite at the 200-node product limit", () => {
    const largeNames = Array.from({ length: MAX_GRAPH_NODES }, (_, index) => `Plane ${index}`);
    const largeEdges = largeNames.slice(0, -1).map((name, index) => ({
      source: name,
      target: largeNames[index + 1],
    }));
    const result = createDeterministicLayout2D(largeNames, largeEdges);
    expect(Object.keys(result)).toHaveLength(MAX_GRAPH_NODES);
    expect(Object.values(result).every((point) => point.every(Number.isFinite))).toBe(true);
  });
});
