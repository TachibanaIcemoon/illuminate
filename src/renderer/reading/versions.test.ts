import { describe, it, expect } from "vitest";
import { collapseEditions, similarEditions } from "./versions";
import { applyCatalogChange } from "./catalog";
import { prepareDownload } from "../literature/downloadReview";
import type { Paper } from "../../shared/models";
import type { LiteratureDownloadTask } from "../../shared/literature/types";
const a = {
  id: "p",
  title: "Review of example materials",
  doi: "10.1111/example.v1",
  notes: "原注",
  year: 2024,
} as Paper;
const b = { ...a, id: "r", doi: "10.1111/example.v2", journal: "Example", year: 2025 };
const items = [a, b];
describe("reversible catalog maintenance", () => {
  it("keeps supplements and untouched annotations outside edits", () => {
    const si = { ...a, id: "s", attachmentRole: "supplement" } as Paper;
    expect(similarEditions(a, [a, b, si])).toEqual([b]);
    const set = new Set(["p", "r"]);
    const group = applyCatalogChange(items, set, { kind: "version", group: "pair" }, []);
    expect(group).toHaveLength(2);
    expect(collapseEditions(group)).toEqual([group[1]]);
    const undo = applyCatalogChange(group, set, { kind: "version" }, []);
    expect(undo).toEqual(items);
    expect(() => applyCatalogChange([si], new Set(["s"]), { kind: "version", group: "g" }, [])).toThrow();
  });
  it("fills gaps only and rejects conflicting DOI", () => {
    const record = { doi: a.doi!, authors: ["Test"], journal: "Journal", year: 2026, title: "mismatch" };
    const edit = { kind: "metadata", record, original: a.doi! } as const;
    const next = applyCatalogChange(items, new Set(["p"]), edit, []);
    expect(next[0]).toMatchObject({ ...a, authors: ["Test"], journal: "Journal" });
    expect(next[1]).toBe(b);
    expect(() => applyCatalogChange(items, new Set(["r"]), edit, [])).toThrow();
  });
  it("scopes downloads and detects repeated and bad identifiers", () => {
    const tasks = [
      { projectID: "A", doi: "10.1111/k", status: "queued" },
      { projectID: "A", doi: "10.1111/m", status: "succeeded" },
      { projectID: "B", doi: "10.1111/t", status: "running" },
    ] as LiteratureDownloadTask[];
    expect(
      prepareDownload("DOI: 10.1111/K，10.1111/m\n10.1111/t https://doi.org/10.1111/t broken", tasks, "A"),
    ).toEqual({
      ready: ["10.1111/t"],
      pending: ["10.1111/k"],
      known: ["10.1111/m"],
      invalid: ["broken"],
      repeats: 1,
    });
  });
});
