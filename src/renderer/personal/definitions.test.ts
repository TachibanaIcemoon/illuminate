import { describe, expect, it } from "vitest";
import {
  emptyCollection,
  examples,
  parseToolIntent,
  localDraft,
  modelDraft,
  inputNames,
  renderRequest,
  saveTool,
  restoreCollection,
  removeTool,
  setFavorite,
  available,
  validateSpec,
  type PersonalTool,
} from "./definitions";
import { defaultOrder, relocate, restoreLayout } from "../components/launchLayout";
import { goalSpec, searchPhrase } from "../desk/literatureGoal";
import { suggest } from "../desk/domain";

const paper: PersonalTool = { ...localDraft(examples[0]), id: "user-a", project: "p" };
const compare: PersonalTool = {
  id: "user-b",
  title: "两个概念",
  template: "比较 {{甲}} 和 {{乙}}，以 {{ 甲 }} 为基准",
  icon: "research",
  mode: "chat",
};
const items = [paper, compare];

describe("自建工具指令", () => {
  it.each(examples)("示例可以直接保存 %s", (description) => {
    const spec = localDraft(description);
    const state = saveTool(emptyCollection(), { ...spec, id: "user-sample" }, true);
    expect(restoreCollection(JSON.stringify(state))).toEqual(state);
    expect(parseToolIntent(description, [])).toEqual({ kind: "create", description });
  });
  it("检索只生成文献步骤，保留数量、主题、DOI 核验", () => {
    for (const description of [
      examples[0],
      "帮我创建一个文献速查工具，每次输入研究主题，找20篇带DOI的论文",
    ]) {
      const draft = localDraft(description);
      expect(draft.title).toBe("文献速查");
      const q = renderRequest(draft, new Map([[inputNames(draft.template)[0], "锂电池"]]));
      expect(searchPhrase(q)).toBe("锂电池");
      expect(goalSpec(q)).toMatchObject({ count: 20, requireDoi: true });
      expect(suggest(q, 3)).toEqual([{ action: "library", text: "锂电池" }]);
    }
  });
  it("多输入项只替换一次，保留特殊文本", () => {
    expect(inputNames(compare.template)).toEqual(["甲", "乙"]);
    const params = new Map([
      ["甲", "{{乙}}"],
      ["乙", "$& + $1"],
    ]);
    expect(renderRequest(compare, params)).toEqual("比较 {{乙}} 和 $& + $1，以 {{乙}} 为基准");
    expect(() => renderRequest(compare, new Map())).toThrow("甲");
    expect(() => inputNames("{{x")).toThrow();
    expect(() => inputNames("{{id}} {{a[0]}}")).toThrow();
    expect(() => inputNames(Array.from({ length: 13 }, (_, i) => "{{x" + i + "}}").join(" "))).toThrow();
  });
  it("保留现有技能入口和文本", () => {
    const draft = localDraft("/calculator 计算 {{甲}}+{{乙}}");
    expect(
      renderRequest(
        draft,
        new Map([
          ["甲", "3"],
          ["乙", "4"],
        ]),
      ),
    ).toBe("/calculator 计算 3+4");
    expect(() => validateSpec({ ...compare, skill: "settings" })).toThrow();
    expect(() => validateSpec({ ...compare, skill: "calculator", mode: "agent" })).toThrow();
    expect(() => renderRequest({ ...compare, template: "{{甲}}" }, new Map([["甲", "/terminal"]]))).toThrow();
  });
  it("统计模板只接受数字", () => {
    const cell = (v: string) => renderRequest(localDraft(examples[3]), new Map([["样本数值", v]]));
    expect(suggest(cell("12，15 18"), 0)).toEqual([
      { action: "cell", text: "values = [12, 15, 18]\nmean(values)\nstdev(values)" },
    ]);
    expect(() => cell("0")).toThrow();
    expect(() => cell("12, NaN, 13")).toThrow();
    expect(() => cell("1,2]\nmean([0])")).toThrow();
    expect(localDraft("输入一组数字，计算均值和中位数").template).toContain("中位数");
    expect(localDraft("输入一组数字，计算均值和总体标准差").template).toContain("总体标准差");
  });
  it("仅接受受限的模型草稿，不信任模型选择权限、技能、路径或执行动作", () => {
    const draft = localDraft(examples[0]);
    expect(modelDraft(JSON.stringify(draft))).toEqual(draft);
    for (const p of [
      { run: true },
      { mode: "install" },
      { icon: "../../other" },
      { template: "密码 abc" },
      { skill: "project" },
      { template: "{{未闭合" },
      { template: "/terminal" },
    ]) {
      expect(() => modelDraft(JSON.stringify({ ...draft, ...p }))).toThrow();
    }
    expect(() => modelDraft("invalid")).toThrow();
    expect(() => renderRequest(paper, new Map([["主题", "api_key: demo"]]))).toThrow();
  });
  it("明确的收藏、创建与调用口令，与普通问题分开", () => {
    expect(parseToolIntent("收藏图形计算器", [])).toEqual({ kind: "favorite", id: "calculator", pin: true });
    expect(parseToolIntent("把「两个概念」加入常用", items)).toMatchObject({
      kind: "favorite",
      id: "user-b",
      pin: true,
    });
    expect(parseToolIntent("取消收藏两个概念", items)).toMatchObject({
      kind: "favorite",
      id: "user-b",
      pin: false,
    });
    expect(parseToolIntent("把上一条提问保存为工具", items, "整理摘要")).toEqual({
      kind: "create",
      description: "整理摘要",
    });
    for (const text of [
      "查文献",
      "怎么创建工具",
      "如何创建工具？",
      "用两个概念说明这个问题",
      "打开图形计算器",
      "/calculator 1+1",
      "创建项目",
      "帮我做一个实验计划",
      "收藏这篇文献",
    ]) {
      expect(parseToolIntent(text, items)).toBeUndefined();
    }
    expect(parseToolIntent("调用两个概念，乙=方法二，甲=方法一", items)).toMatchObject({
      kind: "use",
      values: new Map([
        ["甲", "方法一"],
        ["乙", "方法二"],
      ]),
    });
    expect(parseToolIntent("/文献速查 主题： 石墨", items)).toMatchObject({
      kind: "use",
      values: new Map([["主题", "石墨"]]),
    });
  });
  it("自然语言支持常见口语、英文标点和具体命名", () => {
    for (const s of [
      "我想做个翻译小工具，输入英文摘要，翻译成中文",
      "请帮我创建一个工具叫翻译，每次输入英文摘要，翻译成中文",
      "创建一个叫“翻译”的工具, 输入英文摘要, 翻译成中文",
    ]) {
      expect(parseToolIntent(s, [])).toMatchObject({ kind: "create" });
      const spec = localDraft(s);
      expect(spec.title).toBe("翻译");
      expect(inputNames(spec.template)).toEqual(["英文摘要"]);
    }
  });
});
describe("项目与收藏", () => {
  it("按项目分开，允许不同项目使用同名模板，阻止同项目或公开重名", () => {
    const state = saveTool(emptyCollection(), paper, true);
    expect(available(paper, "p")).toBe(true);
    expect(available(paper, "q")).toBe(false);
    expect(available(compare, "q")).toBe(true);
    expect(saveTool(state, { ...paper, id: "user-x", project: "q" }, false).items).toHaveLength(2);
    for (const p of [
      { project: undefined },
      { project: "p" },
      { title: "图形计算器" },
      { title: "calculator" },
    ]) {
      expect(() => saveTool(state, { ...paper, id: "user-x", ...p }, false)).toThrow();
    }
    expect(saveTool(state, { ...paper, title: "重命名" }, true).favorites).toEqual([paper.id]);
  });
  it("持久化后不重复，剔除已删除记录，不静默重置损坏记录", () => {
    const data = saveTool(emptyCollection(), paper, true);
    const next = restoreCollection(
      JSON.stringify({ ...data, favorites: [paper.id, paper.id, "xxx", "calculator"] }),
    );
    expect(next.favorites).toEqual([paper.id, "calculator"]);
    expect(removeTool(next, paper.id)).toEqual({ items: [], favorites: ["calculator"] });
    expect(setFavorite(next, "calculator", false)).toEqual(data);
    expect(() => restoreCollection("truncated")).toThrow();
    expect(() => restoreCollection(JSON.stringify({ items: [paper, paper], favorites: [] }))).toThrow();
    expect(() => setFavorite(data, "unknown", true)).toThrow();
  });
  it("自建和内置工具一起排序，常用视图下不移动其他项目或其他工具", () => {
    const order = restoreLayout(JSON.stringify(["user-a", "user-z", "calculator", "user-b"]), [
      "user-a",
      "user-b",
    ]).order;
    expect(order.slice(0, 3)).toEqual(["user-a", "calculator", "user-b"]);
    expect(relocate(order, "user-a", 1, true, new Set(["user-a", "user-b"])).slice(0, 3)).toEqual([
      "user-b",
      "calculator",
      "user-a",
    ]);
    expect(restoreLayout(null, ["user-b"]).order).toEqual([...defaultOrder, "user-b"]);
    expect(restoreLayout(JSON.stringify(order)).order).toEqual(defaultOrder);
  });
});
