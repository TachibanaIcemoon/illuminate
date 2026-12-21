import { computeFormula, detectFormula } from "./formula";
import { it, describe, expect } from "vitest";
import { argumentsFor, validateFields, normalizedValue, numericList, matrixRows } from "./fields";
import { localDraft, parseToolIntent, renderRequest, examples, type PersonalTool } from "./definitions";
import { assemble, encodeTool, decodeTool } from "./vault";
import {
  fitKinetics,
  describe as summarize,
  tableFromText,
  tableFromFile,
  splitTable,
  workbook,
} from "./science";
import { toTiff } from "./PlotCard";
import { withLocation, tabKey } from "../app/WorkspaceTabs";
const paper: PersonalTool = { ...localDraft(examples[0]), id: "user-qa", project: "private-project" };
describe("自然语言与表单", () => {
  it.each(["温度=25,50,75；时间=1,2,3", "温度：25，50，75，时间：1，2，3", "25,50,75;1,2,3"])(
    "多个数值保留 %s",
    (s) => {
      const args = argumentsFor(s, ["温度", "时间"]);
      expect(numericList(args.get("温度")!)).toEqual([25, 50, 75]);
      expect(numericList(args.get("时间")!)).toEqual([1, 2, 3]);
    },
  );
  it("rejects ambiguous, empty and duplicate values", () => {
    expect(() => argumentsFor("1,2,3", ["a", "b"])).toThrow();
    expect(() => argumentsFor("a=2;b=3;a=4", ["a", "b"])).toThrow();
    expect(() => numericList("1,,2")).toThrow();
    expect(() => numericList("2,1e500")).toThrow();
    expect(() => normalizedValue({ name: "t", kind: "range", min: 1, max: 6, step: 2 }, "2")).toThrow();
    expect(() => validateFields([{ name: "t", kind: "choice", options: ["a", "a"] }], ["t"])).toThrow();
    expect(normalizedValue({ name: "长度", kind: "number", unit: "nm" }, "5 nm")).toBe("5 nm");
  });
  it.each(["用文献速查帮我找钙钛矿论文", "请帮我用论文快搜 钙钛矿", "用文献速查 钙钛矿", "/文献速查 钙钛矿"])(
    "matches %s",
    (s) => {
      expect(parseToolIntent(s, [paper])).toMatchObject({
        kind: "use",
        values: new Map([["主题", "钙钛矿"]]),
      });
    },
  );
  it("materializes dynamic paper target and recognizes an oral request", () => {
    expect(parseToolIntent("能不能帮我做一个文献速查工具？", [])).toMatchObject({ kind: "create" });
    const draft = localDraft("创建一个叫「文献速查」的工具，每次输入主题和篇数，只查带 DOI 的论文");
    expect(draft.mode).toBe("agent");
    expect(
      renderRequest(
        draft,
        new Map([
          ["主题", "OLED"],
          ["篇数", "15"],
        ]),
      ),
    ).toContain("15 篇关于「OLED」");
    expect(localDraft("创建一个每次输入一组数字，求均值和样本标准差的工具").template).toContain(
      "stdev(values)",
    );
  });
  it("uses four approved local app types", () => {
    expect(localDraft("我要导入 Excel 进行反应动力学拟合").app).toBe("kinetics");
    expect(localDraft("数值笔记本").app).toBe("notebook");
    expect(localDraft("全因子条件矩阵").app).toBe("matrix");
    expect(localDraft("导入 Excel 做描述统计和画图").app).toBe("summary");
  });
});
describe("保存与共享", () => {
  it("valid records survive a damaged record and dangling pins", () => {
    const state = assemble(
      [
        { id: paper.id, current: paper, versions: [] },
        { id: "user-b", current: { ...paper, template: "{{broken" }, versions: [] },
      ],
      ["calculator", paper.id, "gone"],
      2,
    );
    expect(state.skipped).toBe(1);
    expect(state.state.items).toHaveLength(1);
    expect(state.state.favorites).toEqual(["calculator", paper.id]);
  });
  it("shares instructions without history, project, user input or fabricated action", () => {
    const json = encodeTool(paper);
    expect(json).not.toContain(paper.project);
    expect(json).not.toContain(paper.id);
    expect(decodeTool(json).title).toBe(paper.title);
    const obj = JSON.parse(json);
    obj.spec.run = "file";
    expect(() => decodeTool(JSON.stringify(obj))).toThrow();
  });
  it("keeps papers open independently, removes the least recently used unpinned page", () => {
    const loc = (n: number) => ({ workspace: "library" as const, projectID: "p", paperID: String(n) });
    let tabs = withLocation([], loc(0), "zero", 1);
    tabs[0].pinned = true;
    for (let i = 1; i <= 11; i++) tabs = withLocation(tabs, loc(i), String(i), i);
    expect(tabs).toHaveLength(11);
    expect(tabs[0].id).toBe(tabKey(loc(0)));
    expect(tabs[1].id).toBe(tabKey(loc(2)));
  });
});
describe("数值核对与离线产物", () => {
  it.each([0, 1, 2])("known decay order %i", (order) => {
    const rows = Array.from({ length: 6 }, (_, i) => [
      String(i),
      String(order === 0 ? 10 - i : order === 1 ? 10 * Math.exp(-0.1 * i) : 1 / (0.1 + 0.01 * i)),
    ]);
    const best = fitKinetics(rows, 0, 1).best!;
    expect(best.order).toBe(order);
    expect(best.rate).toBeCloseTo([1, 0.1, 0.01][order], 10);
    expect(best.score).toBeCloseTo(1, 9);
  });
  it("does not silently discard bad rows", () => {
    expect(() =>
      fitKinetics(
        [
          ["0", "5"],
          ["1", "0"],
          ["2", "2"],
        ],
        0,
        1,
      ),
    ).toThrow("第 2");
    expect(() =>
      fitKinetics(
        [
          ["0", "5"],
          ["0", "4"],
          ["2", "2"],
        ],
        0,
        1,
      ),
    ).toThrow("三个");
    expect(() => summarize([["4"], [""]], 0, -1)).toThrow();
  });
  it("checks sample SD and SE, missing SD of singleton", () => {
    const out = summarize(
      [
        ["A", "12"],
        ["A", "15"],
        ["B", "1"],
        ["A", "18"],
      ],
      1,
      0,
    );
    expect(out[0]).toMatchObject({ avg: 15, sd: 3, n: 3, median: 15 });
    expect(out[0].se).toBeCloseTo(Math.sqrt(3));
    expect(out[1].sd).toBeNull();
  });
  it("validates product, pairing and blowing up matrices", () => {
    expect(
      matrixRows(
        ["a", "b"],
        [
          [1, 2],
          [3, 4],
        ],
        "paired",
      ),
    ).toEqual([
      [1, 3],
      [2, 4],
    ]);
    expect(
      matrixRows(
        ["a", "b"],
        [
          [1, 2],
          [3, 4],
        ],
        "product",
      ),
    ).toEqual([
      [1, 3],
      [1, 4],
      [2, 3],
      [2, 4],
    ]);
    expect(() => matrixRows(["a", "b"], [[1, 2], [1]], "paired")).toThrow();
    expect(() => matrixRows(["a", "b"], [Array(101).fill(1), Array(101).fill(3)], "product")).toThrow();
  });
  it("keeps quoted CSV and validates exported workbook with actual parser", async () => {
    const csv = (await tableFromText('time,signal\n0,"one,two"\n1,4'))[0];
    expect(splitTable(csv.rows, true).values[0][1]).toBe("one,two");
    const result = await workbook([
      ["x", "y"],
      [1, 5],
      [2, 11],
    ]);
    const table = (await tableFromFile(new File([result], "verified.xlsx")))[0];
    expect(table.rows).toEqual([
      ["x", "y"],
      ["1", "5"],
      ["2", "11"],
    ]);
  });
  it("writes TIFF width, RGB payload and 300dpi tags", () => {
    const bytes = toTiff({
      width: 2,
      height: 1,
      data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]),
    } as ImageData);
    const v = new DataView(bytes.buffer);
    expect(v.getUint16(2, true)).toBe(42);
    expect(v.getUint32(18, true)).toBe(2);
    expect(v.getUint32(164, true)).toBe(300);
    expect([...bytes.slice(180)]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
describe("custom expressions", () => {
  it("binds lists by row, broadcasts single values and isolates the formula grammar", () => {
    const draft = localDraft("创建一个密度工具，输入质量和体积，公式是质量/体积");
    expect(draft.app).toBe("formula");
    expect(
      computeFormula(
        draft.template,
        draft.fields!,
        new Map([
          ["质量", "2,4,6"],
          ["体积", "2"],
        ]),
      ).map((r) => r.at(-1)),
    ).toEqual([1, 2, 3]);
    expect(() =>
      computeFormula(
        draft.template,
        draft.fields!,
        new Map([
          ["质量", "2,4,6"],
          ["体积", "0"],
        ]),
      ),
    ).toThrow();
    expect(() => computeFormula("{{质量}} + window", draft.fields!, new Map())).toThrow();
    expect(detectFormula("输入质量和体积，公式是质量")).toBeUndefined();
  });
});
