import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readPreviewWorkbook } from "./workbookPreview";
import { workbookTrendData } from "./workbookTrends";

function readSheet(rows: XLSX.CellObject[][] | (string | number | undefined)[][], customize?: (sheet: XLSX.WorkSheet) => void) {
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  customize?.(sheet);
  XLSX.utils.book_append_sheet(book, sheet, "统计");
  const bytes = XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return readPreviewWorkbook(new Uint8Array(bytes), "测试.xlsx").sheets[0];
}

describe("workbook statistics curves", () => {
  it("follows source-file order and retains saved values, displayed precision, gaps, and groups", () => {
    const sheet = readSheet([
      ["2025 秋季 HPLC 样品统计"],
      ["样品", "产物 A", undefined, "核对"],
      ["编号", "产率 (%)", "峰面积", "样品状态", "来源文件", undefined, "反应体积", 2],
      ["样品2", 240.3034, 1412, "编号待核对", "原件\\报告10.pdf", undefined, "备注", 22],
      ["样品3", undefined, 30, "纳入统计", "原件/报告2.pdf"],
      ["样品1", 0, 0, "纳入统计", "原件/报告1.pdf"],
    ], (value) => {
      value["!merges"] = [{ s: { r: 1, c: 1 }, e: { r: 1, c: 2 } }];
      value.B4.z = "0.00";
    });
    const trends = workbookTrendData(sheet);
    expect(trends.axis).toBe("来源文件");
    expect(trends.samples.map((row) => row.label)).toEqual(["报告10.pdf", "报告2.pdf", "报告1.pdf"]);
    expect(trends.samples[0]).toMatchObject({ detail: "样品 样品2", review: "编号待核对" });
    expect(trends.indicators.map(({ label }) => label)).toEqual(["产率 (%)", "峰面积"]);
    expect(trends.indicators[0].series).toMatchObject([{
      title: "产物 A", values: [240.3034, undefined, 0], displayValues: ["240.30", undefined, "0"],
    }]);
  });

  it("reads percentage units in user-selected Excel files and excludes total rows", () => {
    const sheet = readSheet([
      ["文件名", "产率"],
      ["run-b.pdf", 0.375],
      ["run-a.pdf", 0.5],
      ["平均", 0.4375],
    ], (value) => {
      value.B2.z = "0.0%";
      value.B3.z = "0.0%";
    });
    const trends = workbookTrendData(sheet);
    expect(trends.samples.map((row) => row.label)).toEqual(["run-b.pdf", "run-a.pdf"]);
    expect(trends.indicators[0]).toMatchObject({
      label: "产率 (%)", percentage: true,
      series: [{ values: [37.5, 50], displayValues: ["37.5%", "50.0%"] }],
    });
  });
});
