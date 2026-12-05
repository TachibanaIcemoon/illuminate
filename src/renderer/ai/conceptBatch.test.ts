import { describe, expect, it } from "vitest";

import type { Analysis, Paper } from "../../shared/models";
import {
  generateMissingConceptsSequentially,
  mergeGeneratedConcepts,
} from "./conceptBatch";

const analysis = (concepts: string[], summary = "new summary"): Analysis => ({
  summary,
  concepts: concepts.map((name) => ({ name, definition: `${name} definition` })),
  review: "new review",
  figures: "new figures",
  model: "new model",
  createdAt: 20,
  sourceTruncated: false,
});

const paper = (id: string, currentAnalysis?: Analysis): Paper => ({
  id,
  filename: `${id}.pdf`,
  title: `Paper ${id}`,
  pageCount: 1,
  addedAt: 0,
  lastPage: 0,
  isFavorite: false,
  bookmarks: [],
  ...(currentAnalysis ? { analysis: currentAnalysis } : {}),
  messages: [],
  notes: "",
  reports: {},
});

describe("concept generation batch", () => {
  it("runs only missing papers sequentially and persists each before starting the next", async () => {
    const papers = new Map([
      ["ready", paper("ready", analysis(["existing"]))],
      ["one", paper("one")],
      ["two", paper("two", analysis([], "keep me"))],
    ]);
    const events: string[] = [];
    const result = await generateMissingConceptsSequentially({
      paperIDs: ["ready", "one", "one", "missing", "two"],
      getPaper: (id) => papers.get(id),
      generate: async (item) => {
        events.push(`generate:${item.id}`);
        return analysis([`concept-${item.id}`]);
      },
      save: async (id, generated) => {
        events.push(`save-start:${id}`);
        await Promise.resolve();
        papers.set(id, mergeGeneratedConcepts(papers.get(id)!, generated));
        events.push(`save-done:${id}`);
      },
    }, new AbortController().signal);

    expect(events).toEqual([
      "generate:one",
      "save-start:one",
      "save-done:one",
      "generate:two",
      "save-start:two",
      "save-done:two",
    ]);
    expect(result).toEqual({ completed: 2, total: 2, generated: 2 });
    expect(papers.get("two")?.analysis?.summary).toBe("keep me");
    expect(papers.get("two")?.analysis?.concepts[0]?.name).toBe("concept-two");
  });

  it("keeps earlier saves when a later generation is cancelled", async () => {
    const controller = new AbortController();
    const papers = new Map([["one", paper("one")], ["two", paper("two")]]);
    const saved: string[] = [];

    await expect(generateMissingConceptsSequentially({
      paperIDs: ["one", "two"],
      getPaper: (id) => papers.get(id),
      generate: async (item) => {
        if (item.id === "two") controller.abort();
        return analysis([item.id]);
      },
      save: (id, generated) => {
        saved.push(id);
        papers.set(id, mergeGeneratedConcepts(papers.get(id)!, generated));
      },
    }, controller.signal)).rejects.toMatchObject({ name: "AbortError" });

    expect(saved).toEqual(["one"]);
    expect(papers.get("one")?.analysis?.concepts[0]?.name).toBe("one");
    expect(papers.get("two")?.analysis).toBeUndefined();
  });

  it("does not replace a concurrent concepts result", () => {
    const current = paper("paper", analysis(["current"], "current summary"));
    expect(mergeGeneratedConcepts(current, analysis(["stale"]))).toBe(current);
  });
});
