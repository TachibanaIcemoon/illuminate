export const HPLC_STATISTICS_WORKBOOK_NAME = "HPLC_2024与2025_样品统计.xlsx";
export const HPLC_STATISTICS_WORKBOOK_RESOURCE = "hplc-workbooks";
export const HPLC_STATISTICS_WORKBOOK_DIRECTORY = "resources/" + HPLC_STATISTICS_WORKBOOK_RESOURCE;
export const HPLC_STATISTICS_WORKBOOK_ROUTE = "/__illuminate-local/hplc-statistics.xlsx";
export const HPLC_WORKBOOK_PREVIEW_LIMIT = 8 * 1024 * 1024;
export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function isLocalWorkbookHost(hostname: string) {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname.toLowerCase());
}
