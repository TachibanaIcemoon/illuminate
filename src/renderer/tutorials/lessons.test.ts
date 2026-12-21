import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { conversationSkills } from "../research/conversationSkills";
import { chapters } from "./catalog";
import { filterLessons } from "./lessons";

const lessons = chapters.flatMap((chapter) => chapter.lessons);
const find = (query: string, category = "") =>
  filterLessons(chapters, category, query).flatMap((chapter) => chapter.lessons);

describe("settings tutorials", () => {
  it("has stable ids and actionable instructions for every skill", () => {
    expect(new Set(chapters.map((chapter) => chapter.title)).size).toBe(chapters.length);
    expect(new Set(lessons.map((lesson) => lesson.id)).size).toBe(lessons.length);
    for (const lesson of lessons) {
      expect(lesson.id).toMatch(/^[a-z0-9-]+$/);
      expect(lesson.steps.length).toBeGreaterThanOrEqual(3);
      expect([lesson.title, lesson.entry, lesson.intro, ...lesson.steps, lesson.result]
        .every((text) => text.trim().length > 0)).toBe(true);
    }
    for (const command of [...conversationSkills.map((skill) => skill.command), "/hplc"]) {
      expect(find(command).some((lesson) => lesson.command === command), command).toBe(true);
    }
  });

  it("connects the calculator workflows and their example figures",()=>{
    const math=find("/calculator","图形计算器");
    expect(math).toHaveLength(12);
    expect(math.every(v=>v.image?.startsWith("calc-"))).toBe(true);
    expect(new Set(math.map(v=>v.image)).size).toBe(math.length);
    expect(find("/calculator","图形计算器").map(v=>v.id)).toEqual(expect.arrayContaining([
      "calculator-start","calculator-chat","calculator-solve","calculator-calculus","calculator-models","calculator-calibration","calculator-save"
    ]));
    for(const term of ["切点","热传导","反算","改图"])expect(find(term,"图形计算器").some(v=>v.image)).toBe(true);
  });
  it("ships exactly the local illustrations used by the catalog", () => {
    const images = new Set(lessons.flatMap(({ image }) => image ? [image + ".png"] : []));
    expect(images.size).toBeGreaterThan(0);
    expect(readdirSync(join(process.cwd(), "public", "tutorials")).sort()).toEqual([...images].sort());
  });

  it("searches across instructions using normalized keywords and shortcut prefixes", () => {
    expect(find("用一句话开始研究")[0].id).toBe("chat-study");
    expect(find("  ／ＤＲＡＷ   苯环  ").map((lesson) => lesson.id)).toContain("first-drawing");
    expect(find("HPLC")[0].id).toBe("hplc-import");
    expect(find("/HpLc   总峰面积").map((lesson) => lesson.id)).toContain("trends");
    expect(find("/oc").map((lesson) => lesson.command)).toEqual(["/ocr"]);
    expect(find("/unknown")).toEqual([]);
  });

  it("finds all reading-room walkthroughs and their diagrams",()=>{
    for(const [word,id] of [["智能分类","reading-catalog"],["双语阅读","reading-bilingual"],["项目摘录","reading-clips"],
      ["联合问答","reading-joint"],["导出 Excel","reading-comparison"],["术语归一","knowledge"]]){
      expect(find(word,"阅读与知识网络").some(item=>item.id===id&&item.image)).toBe(true);
    }
  });
  it("respects the selected category and clears back to the complete index", () => {
    const first = chapters[0];
    expect(find("", first.title)).toEqual(first.lessons);
    expect(find("/hplc", first.title)).toEqual([]);
    expect(find("  ")).toEqual(lessons);
  });
});
