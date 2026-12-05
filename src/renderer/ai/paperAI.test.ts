import { describe, expect, it } from "vitest";

import { defaultPreferences } from "../../shared/models";
import { buildAcademicSystemPrompt, parseGeneratedAnalysis } from "./paperAI";

const validAnalysis = {
  summary: "摘要",
  mindmap: {
    id: "root",
    label: "主题",
    children: [{ id: "method", label: "方法", children: [] }],
  },
  review: "评审",
  concepts: [
    {
      name: "扩散",
      definition: "粒子的迁移过程",
      related_concepts: ["传质"],
    },
  ],
  figures: "图表说明",
};

describe("paper AI prompts", () => {
  it("switches audience and output language", () => {
    expect(buildAcademicSystemPrompt(defaultPreferences)).toContain("同领域研究者");
    expect(
      buildAcademicSystemPrompt({
        ...defaultPreferences,
        readerLevel: "undergraduate",
        outputLanguage: "en",
      }),
    ).toMatch(/大学生.*英文/s);
  });
});

describe("analysis response parser", () => {
  it("accepts a JSON object surrounded by model prose", () => {
    const parsed = parseGeneratedAnalysis(`结果如下：\n\`\`\`json\n${JSON.stringify(validAnalysis)}\n\`\`\``);
    expect(parsed.summary).toBe("摘要");
    expect(parsed.mindmap.children?.[0].id).toBe("method");
    expect(parsed.concepts[0].related_concepts).toEqual(["传质"]);
  });

  it("rejects missing fields and duplicate mind-map ids", () => {
    expect(() => parseGeneratedAnalysis("{}"))
      .toThrow(/summary/);

    const duplicate = structuredClone(validAnalysis);
    duplicate.mindmap.children[0].id = "root";
    expect(() => parseGeneratedAnalysis(JSON.stringify(duplicate)))
      .toThrow(/ID 重复/);
  });

  it("rejects malformed concept relationships", () => {
    const malformed = {
      ...validAnalysis,
      concepts: [{ name: "A", definition: "B", related_concepts: "C" }],
    };
    expect(() => parseGeneratedAnalysis(JSON.stringify(malformed)))
      .toThrow(/概念关系/);
  });
});
