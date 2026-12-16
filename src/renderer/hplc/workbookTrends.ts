import type { HplcTrendIndicator, HplcTrendSample } from "../../shared/hplc/trends";
import type { PreviewCell, PreviewSheet } from "./workbookPreview";

const headingKey = (value: string) => value.normalize("NFKC").replace(/[\s_-]+/gu, "").toLowerCase();
const fileHeading = /^(?:来源文件|原始文件|报告文件|文件路径|文件名|文件名称|文件|sourcefile|filename|file)$/u;
const sampleHeading = /^(?:编号|样品编号|样品名|样品名称|样品|sampleid|samplename|sample)$/u;
const extraHeading = /^(?:报告原编号|文件名编号|样品状态|状态备注|状态|实验组|组别|批次|定量及质量提示|质量提示|备注|status|group|batch|note|notes)$/u;
const summaryLabel = /^(?:统计|合计|总计|小计|平均|平均值|标准差|total|subtotal|average|mean|sd)$/iu;

function findHeader(sheet: PreviewSheet) {
  if (sheet.headingRows) return sheet.headingRows - 1;
  const openingRows = sheet.rows.slice(0, 20);
  const files = openingRows.findIndex((row) => row.some(({ text }) => fileHeading.test(headingKey(text))));
  if (files >= 0) return files;
  const labeled = openingRows.findIndex((row) => row.some(({ text }) => sampleHeading.test(headingKey(text))));
  if (labeled >= 0) return labeled;
  return openingRows.findIndex((row) => row.some(({ value, text }) => value === undefined && text.trim()));
}

export function workbookTrendData(sheet: PreviewSheet) {
  const headerIndex = findHeader(sheet);
  const headers = sheet.rows[headerIndex] ?? [];
  const findColumn = (test: RegExp) => headers.find(({ text }) => test.test(headingKey(text)))?.column;
  const fileColumn = findColumn(fileHeading);
  const sampleColumn = findColumn(sampleHeading);
  const groupColumn = findColumn(/^(?:实验组|组别|group)$/u);
  const statusColumn = findColumn(/^(?:样品状态|状态|status)$/u);
  // The bundled statistics sheets end at 来源文件; cells to its right are calculation inputs.
  const end = sheet.headingRows===3 && fileColumn !== undefined && /HPLC.*统计/u.test(sheet.rows[0]?.[0]?.text ?? "")
    ? fileColumn : Infinity;
  const metricHeaders = headers.filter(({ text, column }) => {
    const key = headingKey(text);
    return column <= end && key && !fileHeading.test(key) && !sampleHeading.test(key) && !extraHeading.test(key);
  });
  const groupHeaders = sheet.rows[headerIndex - 1] ?? [];
  const groupName = (column: number) => groupHeaders.find((cell) =>
    cell.columns > 1 && cell.column <= column && cell.column + cell.columns > column)?.text.trim();

  const samples: (HplcTrendSample & { sampleNumber?: string })[] = [];
  const data: Map<number, PreviewCell>[] = [];
  sheet.rows.slice(headerIndex + 1).forEach((row, index) => {
    const cells = new Map(row.map((cell) => [cell.column, cell]));
    const text = (column?: number) => column === undefined ? "" : cells.get(column)?.text.trim() ?? "";
    const filePath = text(fileColumn);
    const sample = text(sampleColumn);
    if ((!filePath && summaryLabel.test(sample)) || summaryLabel.test(filePath)) return;
    const rowNumber = row[0]?.address.match(/\d+$/u)?.[0] ?? String(index + headerIndex + 2);
    if (!filePath && !sample && (fileColumn !== undefined || sampleColumn !== undefined ||
      !metricHeaders.some(({ column }) => cells.get(column)?.value !== undefined))) return;
    const filename = filePath.split(/[/\\]/u).pop() || filePath;
    const status = text(statusColumn);
    const details = sample && filename && sample !== filename.replace(/\.[^.]+$/u, "") ? "样品 " + sample : undefined;
    samples.push({
      id: rowNumber, label: filename || sample || "第 " + rowNumber + " 行", path: filePath, sampleNumber: sample || undefined,
      group: text(groupColumn) || undefined, detail: details, excluded: /^(已排除|排除|excluded)$/iu.test(status),
      review: status && !/^(?:纳入统计|有效|included)$/iu.test(status) ? status : undefined,
    });
    data.push(cells);
  });

  const indicators = new Map<string, HplcTrendIndicator>();
  for (const header of metricHeaders) {
    const cells = data.map((row) => row.get(header.column));
    const values = cells.map((cell) => {
      if (cell?.value === undefined) return;
      const value = cell.value * (cell.percentage ? 100 : 1);
      return Number.isFinite(value) ? value : undefined;
    });
    if (!values.some((value) => value !== undefined)) continue;
    const label = header.text.trim();
    const labeledPercentage = /[%％]/u.test(label);
    const percentage = labeledPercentage || cells.some((cell) => cell?.percentage);
    const id = headingKey(label) + (percentage ? ":percentage" : "");
    let indicator = indicators.get(id);
    if (!indicator) {
      indicator = { id, label: percentage && !labeledPercentage ? label + " (%)" : label,
        digits: percentage ? 2 : 6, percentage, series: [] };
      indicators.set(id, indicator);
    }
    indicator.series.push({
      id: String(header.column), title: groupName(header.column) || label,
      values,
      displayValues: cells.map((cell) => cell?.value === undefined ? undefined : cell.text),
    });
  }
  const item = fileColumn !== undefined ? "文件" : sampleColumn !== undefined ? "样品" : "数据行";
  const axis = fileColumn !== undefined ? "来源文件" : sampleColumn !== undefined ? "样品编号" : "工作表行号";
  return { samples, indicators: [...indicators.values()], item, axis, sampleColumn };
}
