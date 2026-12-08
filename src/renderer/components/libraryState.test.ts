import { describe, expect, it } from "vitest";

import type { Paper } from "../../shared/models";
import {
  WORKSPACE_IDS,
  WORKSPACE_TITLES,
  filterPapers,
  mergeImportedPapers,
  reconcilePaperSelection,
  swiftTimestampToDate,
  updatePaper,
} from "./libraryState";

const paper = (overrides: Partial<Paper> = {}): Paper => ({
  id: "paper-1",
  filename: "sample.pdf",
  title: "多孔材料中的分子扩散",
  pageCount: 12,
  addedAt: 0,
  lastPage: 0,
  isFavorite: false,
  bookmarks: [],
  messages: [],
  notes: "",
  reports: {},
  ...overrides,
});

describe("WORKSPACE_TITLES", () => {
  it("aligns workspace titles with the canonical 2-level module names", () => {
    expect(WORKSPACE_TITLES["research-runs"]).toBe("Research");
    expect(WORKSPACE_TITLES.library).toBe("Literature");
    expect(WORKSPACE_TITLES.drawing).toBe("Draw");
    expect(WORKSPACE_TITLES.modeling).toBe("Model");
    expect(WORKSPACE_TITLES.analysis).toBe("Data");
    expect(WORKSPACE_TITLES.spectroscopy).toBe("Spectrum");
    expect(WORKSPACE_TITLES.molecules).toBe("Structure");
    expect(WORKSPACE_TITLES.wavefunction).toBe("Wavefunction");
    expect(WORKSPACE_TITLES.hplc).toBe("HPLC");
    expect(WORKSPACE_TITLES.concepts).toBe("知识网络");
    expect(WORKSPACE_TITLES.terminal).toBe("终端");
    expect(WORKSPACE_TITLES.projects).toBe("项目");

    for (const id of WORKSPACE_IDS) {
      expect(WORKSPACE_TITLES[id].trim().length).toBeGreaterThan(0);
    }
  });
});

describe("filterPapers", () => {
  const papers = [
    paper({
      id: "a",
      folderID: "chemistry",
      isFavorite: true,
      analysis: {
        summary: "讨论沸石孔道内的传质规律",
        concepts: [
          { name: "Zeolite", definition: "A porous aluminosilicate" },
        ],
        model: "test",
        createdAt: 0,
        sourceTruncated: false,
      },
    }),
    paper({
      id: "b",
      title: "蛋白质折叠动力学",
      filename: "protein.pdf",
      folderID: "biology",
    }),
  ];

  it("filters favorites without changing source order", () => {
    expect(
      filterPapers(papers, {
        workspace: "favorites",
        query: "",
      }).map((item) => item.id),
    ).toEqual(["a"]);
  });

  it("combines folder scope with a case-insensitive search", () => {
    expect(
      filterPapers(papers, {
        workspace: "library",
        folderID: "chemistry",
        query: "ZEOLITE",
      }).map((item) => item.id),
    ).toEqual(["a"]);
  });

  it("searches notes, summaries and Chinese text", () => {
    const withNotes = updatePaper(papers, "b", (item) => ({
      ...item,
      notes: "关注自由能曲面",
    }));

    expect(
      filterPapers(withNotes, {
        workspace: "library",
        query: "自由能",
      }).map((item) => item.id),
    ).toEqual(["b"]);
    expect(
      filterPapers(papers, {
        workspace: "library",
        query: "沸石",
      }).map((item) => item.id),
    ).toEqual(["a"]);
  });

  it("keeps source papers available to the knowledge workspace", () => {
    expect(
      filterPapers(papers, { workspace: "concepts", query: "" }).map(
        (item) => item.id,
      ),
    ).toEqual(["a", "b"]);
  });

  it("does not expose paper rows in workspaces with their own data source", () => {
    expect(
      filterPapers(papers, { workspace: "molecules", query: "" }),
    ).toEqual([]);
  });
});

describe("paper collection helpers", () => {
  it("keeps a valid selection and falls back to the first visible paper", () => {
    const papers = [paper({ id: "a" }), paper({ id: "b" })];
    expect(reconcilePaperSelection(papers, "b")).toBe("b");
    expect(reconcilePaperSelection(papers, "missing")).toBe("a");
    expect(reconcilePaperSelection([], "a")).toBeUndefined();
  });

  it("places imported papers first and replaces duplicate ids", () => {
    const existing = [paper({ id: "a" }), paper({ id: "b" })];
    const imported = [paper({ id: "b", title: "更新后的论文" })];
    const merged = mergeImportedPapers(existing, imported);

    expect(merged.map((item) => item.id)).toEqual(["b", "a"]);
    expect(merged[0]?.title).toBe("更新后的论文");
  });

  it("does not mutate the original list when updating a paper", () => {
    const source = [paper({ id: "a" })];
    const updated = updatePaper(source, "a", (item) => ({
      ...item,
      isFavorite: true,
    }));

    expect(source[0]?.isFavorite).toBe(false);
    expect(updated[0]?.isFavorite).toBe(true);
  });

  it("converts Swift reference timestamps to JavaScript dates", () => {
    expect(swiftTimestampToDate(0).toISOString()).toBe(
      "2001-01-01T00:00:00.000Z",
    );
  });
});
