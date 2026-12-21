import { compoundKey, type HplcBatch, type HplcResult } from "../../shared/hplc/types";
import type { CompareRow, Comparison } from "../reading/comparison";
import type { Series } from "../reading/series";
import { makeID } from "../scientific/types";
import {
  axisTitle,
  blank,
  calculatorNamespace,
  renamed,
  type Observations,
  type OriginLink,
} from "./document";
import { overlay } from "./observations";
import { storePage } from "./session";

export interface MeasurementColumn {
  name: string;
  unit: string;
  values: Map<number, number>;
}
export interface SourceTable {
  origin: "paper" | "hplc";
  columns: MeasurementColumn[];
  rows: Map<number, OriginLink>;
  total: number;
  indices?: Map<number, CompareRow>;
}
export function literatureTable(result: Comparison, rows: CompareRow[], series: Series[]): SourceTable {
  const indices = new Map<number, CompareRow>(),
    links = new Map<number, OriginLink>();
  const ids = new Set(rows.filter((row) => row.verdict === "checked").map((row) => row.id));
  const fingerprints = new Map(result.coverage.map((p) => [p.ref.id, p.fingerprint]));
  const confirmed = new Map<string, number>();
  result.rows.forEach((row, i) => {
    if (!ids.has(row.id) || row.verdict !== "checked") return;
    const n = i + 1;
    confirmed.set(row.id, n);
    indices.set(n, row);
    links.set(n, {
      type: "paper",
      paperID: row.ref.id,
      comparison: result.id,
      page: row.page,
      pageCount: row.ref.pageCount,
      rowID: row.id,
      doi: row.ref.doi,
      fingerprint: fingerprints.get(row.ref.id),
      edited: Object.keys(row.edits).length > 0,
    });
  });
  const columns: MeasurementColumn[] = [];
  for (const s of series) {
    const values = new Map<number, number>();
    for (const item of s.entries) {
      const n = confirmed.get(item.row.id);
      if (n !== undefined && item.row.verdict === "checked" && Number.isFinite(item.numeric))
        values.set(n, item.numeric);
    }
    if (values.size >= 2) columns.push({ name: s.field, unit: s.unit, values });
  }
  return { origin: "paper", rows: links, indices, columns, total: rows.length };
}

export function chromatographyTable(
  batch: HplcBatch,
  selected: readonly HplcResult[],
  projectID: string,
): SourceTable {
  if (batch.projectID !== undefined && batch.projectID !== projectID) throw Error("批次不属于当前项目。");
  const selection = new Set(selected.map((s) => s.id));
  const columns = new Map<string, MeasurementColumn>();
  const rows = new Map<number, OriginLink>();
  const warnings = [...batch.analysis.warnings, ...batch.importWarnings].filter(
    (w) => w.code !== "name-mismatch-reviewed",
  );
  const blockedFiles = new Set(warnings.map((w) => w.file));
  const blocked = warnings.some((w) => !w.file);
  const curves = new Set(batch.curves.filter((c) => c.review === "pending").map((c) => c.id));
  const missingID = new Set(
    batch.reports
      .filter((r) => r.mismatched && !batch.config.reviews[r.id]?.identityConfirmed)
      .map((r) => r.fileID),
  );
  const files = new Map(batch.files.map((f) => [f.id, f]));
  const originalIDs = new Map<string, number>();
  for (const row of batch.analysis.results) originalIDs.set(row.id, 1 + (originalIDs.get(row.id) ?? 0));
  const insert = (n: number, name: string, unit: string, value?: number) => {
    if (value === undefined || !Number.isFinite(value) || value < 0 || (unit === "%" && value > 100)) return;
    const k = JSON.stringify([name, unit]);
    const col = columns.get(k) ?? { name, unit, values: new Map() };
    col.values.set(n, value);
    columns.set(k, col);
  };
  batch.analysis.results.forEach((r, i) => {
    const n = i + 1;
    if (
      !selection.has(r.id) ||
      r.excluded ||
      !r.sample.trim() ||
      r.sample === "样品名缺失" ||
      originalIDs.get(r.id) !== 1 ||
      blocked ||
      blockedFiles.has(r.path) ||
      missingID.has(r.fileID) ||
      files.get(r.fileID)?.state !== "parsed" ||
      r.measurements.some((m) => m.state === "review" || (m.curveID && curves.has(m.curveID)))
    )
      return;
    rows.set(n, {
      type: "hplc",
      batchID: batch.id,
      revision: batch.revision,
      resultID: r.id,
      sample: r.sample,
    });
    insert(n, "转化率", "%", r.conversionPct);
    insert(n, "底物剩余率", "%", r.remainingPct);
    for (const m of r.measurements) {
      if (
        m.state !== "matched" ||
        !m.compound ||
        r.measurements.filter((o) => compoundKey(o.compound) === compoundKey(m.compound)).length !== 1
      )
        continue;
      const what = m.compound;
      insert(n, what + " · 进样浓度", "mg/mL", m.concentrationMgMl);
      insert(n, what + " · 反应液质量", "mg", m.massMg);
      insert(n, what + " · 物质的量", "mmol", m.amountMmol);
      if (m.role === "product") {
        insert(n, what + " · 摩尔产率", "%", m.yieldPct);
        insert(n, what + " · 选择性", "%", m.selectivityPct);
      }
    }
  });
  return {
    origin: "hplc",
    rows,
    columns: [...columns.values()].filter((c) => c.values.size >= 2),
    total: selection.size,
  };
}

export function selectedMeasurements(t: SourceTable, x: number, y: number): Observations {
  const hor = t.columns[x],
    vert = t.columns[y];
  if (!vert || x === y || (!hor && x !== -1)) throw Error("请为 X 和 Y 选择不同的指标。");
  const axes = {
    x: hor?.name ?? (t.origin === "paper" ? "对照行号" : "批次行号"),
    xUnit: hor?.unit ?? "",
    y: vert.name,
    yUnit: vert.unit,
  };
  const links: OriginLink[] = [],
    rows: number[] = [],
    numbers: number[][] = [];
  for (const [n, link] of t.rows) {
    const a = hor ? hor.values.get(n) : n,
      b = vert.values.get(n);
    // Missing fields may not be silently paired with a value from another row.
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) continue;
    links.push(link);
    rows.push(n);
    numbers.push([a, b]);
  }
  if (rows.length < 2) throw Error("同一行中有效的数值对不足两组，请更换指标或回到来源核对。");
  const title = (t.origin === "paper" ? "论文对照" : "HPLC 定量") + " · " + axes.y;
  return {
    origin: t.origin,
    rows,
    links,
    axes,
    table: {
      id: makeID(),
      title,
      format: t.origin,
      rows: numbers,
      columns: [axisTitle(axes.x, axes.xUnit), axisTitle(axes.y, axes.yUnit)],
      notes: [],
    },
  };
}
export async function saveTransferred(projectID: string, data: Observations, signal: AbortSignal) {
  signal.throwIfAborted();
  const page = await storePage(renamed(overlay(blank(projectID), data), data.table.title), signal);
  signal.throwIfAborted();
  return () =>
    window.dispatchEvent(
      new CustomEvent("illuminate:open-workspace-document", {
        detail: { namespace: calculatorNamespace, id: page.current.id, projectID },
      }),
    );
}
