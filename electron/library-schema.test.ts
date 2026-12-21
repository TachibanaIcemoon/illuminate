import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseLibraryData, parsePreferences } from "./library-schema.js";
import { defaultPreferences, providerDefaults } from "../src/shared/models.js";

it("round-trips per-provider context settings and ignores corrupted or unsupported windows",()=>{
  const prefs=(contextTokens:unknown)=>parsePreferences({...defaultPreferences,
    configurations:{deepseek:{...providerDefaults.deepseek,contextTokens},ollama:providerDefaults.ollama}});
  expect(prefs(16384).configurations.deepseek?.contextTokens).toBe(16384);
  expect(prefs(16384).configurations.ollama?.contextTokens).toBeUndefined();
  for(const size of [undefined,-1,0,8000,0.33,Number.POSITIVE_INFINITY,"65536"]) {
    expect(prefs(size).configurations.deepseek?.contextTokens).toBeUndefined();
  }
});

function validVersionOneLibrary(): Record<string, unknown> {
  return {
    version: 1,
    papers: [
      {
        id: randomUUID(),
        filename: "paper.pdf",
        title: "Paper",
        pageCount: 3,
        addedAt: 812_345_678,
        lastPage: 1,
        isFavorite: true,
        bookmarks: [0, 2],
        messages: [{ id: randomUUID(), role: "user", content: "问题" }],
        notes: "笔记",
        reports: { review: "报告" },
      },
    ],
    preferences: {
      provider: "deepseek",
      configurations: {
        deepseek: { baseURL: "https://api.deepseek.com/v1", model: "deepseek-chat" },
      },
      readerLevel: "researcher",
      outputLanguage: "zh",
      appearance: "light",
    },
    research: [],
  };
}

describe("parseLibraryData", () => {
  it("keeps actual provider reasoning when saving and reopening a paper conversation", () => {
    const original = validVersionOneLibrary();
    const paper = (original.papers as Array<Record<string, unknown>>)[0];
    paper.messages = [{ id: randomUUID(), role: "assistant", content: "实际回答", reasoning: "服务商返回的摘要" }];
    const parsed = parseLibraryData(original);
    expect(parseLibraryData(JSON.parse(JSON.stringify(parsed))).papers[0].messages[0].reasoning).toBe("服务商返回的摘要");
  });
  it("migrates a Swift v1 library to v2 without losing paper fields", () => {
    const original = validVersionOneLibrary();
    const parsed = parseLibraryData(original);
    expect(parsed.version).toBe(2);
    expect(parsed.folders).toEqual([]);
    expect(parsed.papers[0]).toMatchObject({
      filename: "paper.pdf",
      isFavorite: true,
      bookmarks: [0, 2],
      notes: "笔记",
      reports: { review: "报告" },
    });
  });

  it("rejects unsupported versions and unsafe paper IDs", () => {
    const unsupported = validVersionOneLibrary();
    unsupported.version = 3;
    expect(() => parseLibraryData(unsupported)).toThrow(/版本 1 或 2/);

    const unsafe = validVersionOneLibrary();
    (unsafe.papers as Array<Record<string, unknown>>)[0].id = "../outside";
    expect(() => parseLibraryData(unsafe)).toThrow(/UUID/);
  });

  it("rejects duplicate IDs instead of silently aliasing attachments", () => {
    const value = validVersionOneLibrary();
    const first = (value.papers as Array<Record<string, unknown>>)[0];
    (value.papers as Array<Record<string, unknown>>).push({ ...first });
    expect(() => parseLibraryData(value)).toThrow(/重复 ID/);
  });
});
