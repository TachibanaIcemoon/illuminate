import { normalizeLiteratureDoi } from "./deepseekPlanner";
import type { LiteratureDownloadTask } from "../../shared/literature/types";
import { downloadIssue } from "../../shared/literature/downloadIssue";
export function prepareDownload(raw: string, tasks: readonly LiteratureDownloadTask[], project?: string) {
  const seen = new Set<string>(),
    invalid: string[] = [],
    pending: string[] = [],
    ready: string[] = [],
    known: string[] = [];
  const existing = new Map<string, Set<string>>();
  for (const t of tasks) {
    if (t.projectID !== project) continue;
    const key = normalizeLiteratureDoi(t.doi);
    if (!key) continue;
    if (!existing.has(key)) existing.set(key, new Set());
    existing.get(key)!.add(t.status);
  }
  let repeats = 0;
  for (const token of raw
    .replace(/doi\s*:\s*(?=10\.)/gi, "")
    .split(/[\s,，;；]+/)
    .filter(Boolean)) {
    const doi = normalizeLiteratureDoi(token);
    if (!doi || doi.length > 512 || /[<>"']/.test(doi)) {
      invalid.push(token);
      continue;
    }
    if (seen.has(doi)) {
      repeats++;
      continue;
    }
    seen.add(doi);
    const status = existing.get(doi);
    if (status?.has("running") || status?.has("queued")) pending.push(doi);
    else if (status?.has("succeeded") || status?.has("partial")) known.push(doi);
    else ready.push(doi);
  }
  return { invalid, ready, repeats, pending, known };
}
export function problemKind(t: LiteratureDownloadTask) {
  if (t.status !== "failed") return "";
  const issue = downloadIssue(t);
  if (issue.institutionUnavailable) return "检查学校配置";
  if (issue.kind === "needs_user") return "等待认证";
  if (issue.kind === "external") return "网络或服务";
  if (issue.preferOriginal || issue.kind === "unsupported") return "打开原文";
  return issue.kind === "no_access" ? "全文权限" : "其他原因";
}
