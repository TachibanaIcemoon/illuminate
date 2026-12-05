import { describe, expect, it } from "vitest";

import { sourcesForConcept, type ConceptSource } from "./conceptSources";

describe("sourcesForConcept", () => {
  const sources: ConceptSource[] = [
    { conceptName: "NMR", paperID: "paper-a", paperTitle: "A" },
    { conceptName: "NMR", paperID: "paper-a", paperTitle: "duplicate" },
    { conceptName: "IR", paperID: "paper-b", paperTitle: "B" },
    { conceptName: "NMR", paperID: "paper-c", paperTitle: "  " },
    { conceptName: "NMR", paperID: "paper-d", paperTitle: "D" },
  ];

  it("filters, deduplicates and limits source records in input order", () => {
    expect(sourcesForConcept(sources, "NMR", 2)).toEqual([
      { conceptName: "NMR", paperID: "paper-a", paperTitle: "A" },
      { conceptName: "NMR", paperID: "paper-c", paperTitle: "未命名论文" },
    ]);
  });

  it("handles missing or unusable inputs", () => {
    expect(sourcesForConcept(undefined, "NMR")).toEqual([]);
    expect(sourcesForConcept(sources, "NMR", 0)).toEqual([]);
  });

  it("returns every source by default", () => {
    expect(sourcesForConcept(sources, "NMR").map((source) => source.paperID)).toEqual([
      "paper-a",
      "paper-c",
      "paper-d",
    ]);
  });
});
