import { makeID } from "../scientific/types";
import {
  deleteDocument,
  listProjectAssets,
  readProjectDocument,
  saveDocumentBatch,
} from "../workbench/persistence";
import { blank, stamp, type Calculation } from "./document";
import { evaluateSheet } from "./evaluate";
import { exportLabel } from "./export";
import { advancedRequest } from "./advanced";

export const templateNamespace = "calculator-templates";
export interface SavedTemplate {
  id: string;
  projectID: string;
  title: string;
  updatedAt: number;
  schema: 1;
  options: Pick<
    Calculation,
    | "angle"
    | "mode"
    | "formulas"
    | "parameters"
    | "axes"
    | "model"
    | "ode"
    | "probe"
    | "viewport"
    | "styles"
    | "interval"
    | "fit"
  >;
}

export function captureTemplate(doc: Calculation, title: string): SavedTemplate {
  const name = title.trim();
  if (!name || name.length > 80 || exportLabel(name, "") !== name)
    throw Error("请为模板取一个不含文件路径的简短名称。");
  if (doc.matrix) throw Error("模板不保存矩阵中的原始数值，请使用另存副本。");
  if (!doc.model && !doc.ode && !doc.formulas.some((f) => f.text.trim()))
    throw Error("请先添加一个数学表达式。");
  const sheet = evaluateSheet(doc);
  if (sheet.error || sheet.rows.some((r) => r.line.text.trim() && (!r.parsed || r.issue)))
    throw Error("请先修正当前计算页的表达式。");
  if (doc.ode) advancedRequest(doc);
  if (sheet.rows.some((r) => r.parsed?.symbols.includes("ans")) || /\bans\b/i.test(doc.ode?.rhs ?? ""))
    throw Error("模板不保存历史结果，请先把 Ans 换成参数或数值。");
  const { angle, mode, model, ode, probe, interval, fit } = doc;
  const viewport = doc.viewport ?? doc.homeView;
  const formulas = doc.formulas.map(({ text, id, color, dashed, hidden }) => ({
    text,
    id,
    color,
    dashed,
    hidden,
  }));
  const axes = {
    x: exportLabel(doc.axes.x, "x"),
    y: exportLabel(doc.axes.y, "y"),
    xUnit: exportLabel(doc.axes.xUnit, ""),
    yUnit: exportLabel(doc.axes.yUnit, ""),
  };
  const styles = Object.fromEntries(
    Object.entries(doc.styles).map(([id, { color, dashed, hidden }]) => [id, { color, dashed, hidden }]),
  );
  const parameters = Object.fromEntries(
    Object.entries(doc.parameters).map(([k, { value, min, max, step }]) => [k, { value, min, max, step }]),
  );
  return {
    schema: 1,
    id: makeID(),
    projectID: doc.projectID,
    title: name,
    updatedAt: Date.now(),
    options: { angle, mode, formulas, parameters, axes, model, ode, probe, viewport, styles, interval, fit },
  };
}
export function templateDocument(t: SavedTemplate, projectID: string) {
  if (t.projectID !== projectID || t.schema !== 1) throw Error("模板不属于当前项目或版本不兼容。");
  const { formulas, probe, model, mode, angle, axes, parameters, styles, viewport, interval, fit, ode } =
    t.options;
  const rows = formulas.map((row) => ({ ...row, id: makeID() }));
  const target = probe ? rows[formulas.findIndex((f) => f.id === probe.lineID)] : undefined;
  return stamp({
    ...blank(projectID),
    model,
    mode,
    angle,
    axes,
    parameters,
    styles,
    homeView: viewport,
    interval,
    fit,
    ode,
    title: t.title,
    renamed: true,
    formulas: rows,
    probe: probe && target ? { ...probe, lineID: target.id } : undefined,
  });
}
export async function savedTemplates(project: string) {
  return (await listProjectAssets(project))
    .filter((d) => d.namespace === templateNamespace)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
export async function saveTemplate(doc: Calculation, name: string) {
  const entry = captureTemplate(doc, name);
  await saveDocumentBatch(templateNamespace, doc.projectID, [], [entry]);
  return entry;
}
export async function instantiateTemplate(project: string, id: string) {
  const t = await readProjectDocument<SavedTemplate>(templateNamespace, project, id);
  if (!t || t.id !== id) throw Error("未找到此项目中的模板。");
  return templateDocument(t, project);
}
export function removeTemplate(project: string, id: string) {
  return deleteDocument(templateNamespace, project, id);
}
