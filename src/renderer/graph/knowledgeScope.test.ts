import { describe, expect, it } from "vitest";

import type { Paper, PaperFolder } from "../../shared/models";
import {
  generationAttemptSignature,
  groupKnowledgePapers,
  missingConceptPaperIDs,
  reconcileScopeSelection,
  shouldAutomaticallyGenerate,
  scopeSelectionState,
  selectedKnowledgePapers,
  updateScopeSelection,
} from "./knowledgeScope";

const paper = (id: string, folderID?: string, concepts?: string[]): Paper => ({
  id,
  filename: `${id}.pdf`,
  title: id,
  pageCount: 1,
  addedAt: 0,
  lastPage: 0,
  isFavorite: false,
  bookmarks: [],
  messages: [],
  notes: "",
  reports: {},
  ...(folderID ? { folderID } : {}),
  ...(concepts
    ? {
        analysis: {
          summary: "summary",
          concepts: concepts.map((name) => ({ name, definition: name })),
          model: "test",
          createdAt: 0,
          sourceTruncated: false,
        },
      }
    : {}),
});

describe("knowledge scope", () => {
  const folders: PaperFolder[] = [
    { id: "folder-a", name: "A" },
    { id: "folder-empty", name: "空文件夹" },
  ];
  const papers = [
    paper("one", "folder-a", ["NMR"]),
    paper("two", "folder-a"),
    paper("three"),
    paper("orphan", "missing-folder", []),
  ];

  it("groups known folders and keeps unfiled or orphaned papers accessible", () => {
    const groups = groupKnowledgePapers(papers, folders);
    expect(groups.map((group) => [group.name, group.papers.map((item) => item.id)])).toEqual([
      ["A", ["one", "two"]],
      ["空文件夹", []],
      ["未归档", ["three", "orphan"]],
    ]);
  });

  it("derives tri-state folders and toggles paper ids without duplicates", () => {
    expect(scopeSelectionState(["one", "two"], new Set())).toBe("unchecked");
    expect(scopeSelectionState(["one", "two"], new Set(["one"]))).toBe("mixed");
    expect(scopeSelectionState(["one", "two"], new Set(["one", "two"]))).toBe("checked");
    expect([...updateScopeSelection(new Set(["one"]), ["one", "two", "two"], true)]).toEqual([
      "one",
      "two",
    ]);
  });

  it("defaults new libraries to all papers but preserves a customized selection", () => {
    expect([...reconcileScopeSelection(papers, new Set(), true)]).toEqual(papers.map((item) => item.id));
    expect([...reconcileScopeSelection(papers, new Set(["one", "removed"]), false)]).toEqual(["one"]);
    expect(selectedKnowledgePapers(papers, new Set(["three", "one"])).map((item) => item.id)).toEqual([
      "one",
      "three",
    ]);
  });

  it("only schedules papers whose concepts are absent or empty", () => {
    expect(missingConceptPaperIDs(papers)).toEqual(["two", "three", "orphan"]);
  });

  it("builds an order-independent retry signature", () => {
    expect(generationAttemptSignature(new Set(["two", "one"]), ["three", "two"]))
      .toBe(generationAttemptSignature(new Set(["one", "two"]), ["two", "three"]));
  });

  it("does not automatically retry a failed unchanged scope", () => {
    const currentSignature = generationAttemptSignature(new Set(["one", "two"]), ["two"]);
    expect(shouldAutomaticallyGenerate({
      enabled: true,
      callbackAvailable: true,
      missingCount: 1,
      generating: false,
      attemptedSignature: currentSignature,
      currentSignature,
    })).toBe(false);
    expect(shouldAutomaticallyGenerate({
      enabled: true,
      callbackAvailable: true,
      missingCount: 1,
      generating: false,
      attemptedSignature: currentSignature,
      currentSignature: `${currentSignature}\u0000changed`,
    })).toBe(true);
  });
});
