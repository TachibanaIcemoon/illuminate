import {
  booleanValue,
  enumValue,
  knownKeys,
  toolObject,
  type WorkspaceToolCall,
  type WorkspaceTools,
} from "../ai/toolContracts";
import type { DrawingSelection } from "./DrawingCanvas";
import { addBond, addRing, arrangeReaction, checkEdit, removeObjects } from "./editing";
import { atom, bond, clone, newDrawing, uid, validateDrawing, type ChemicalDrawing, type DrawAtom } from "./types";
import { extendChain, groupObjects, groupTemplates, insertGroup, insertTemplate, repairOverlaps, ringTemplates } from "./drawingAutomation";
import { executeDrawingPlan } from "./drawingPlan";
import { importProjectDrawing, exportProjectDrawing } from "./drawingProjectFiles";
import type { AtomicResponse } from "../modeling/engine";
import type { IlluminateAPI } from "../../shared/ipc";
import { normalizeDrawingCall } from "./drawingToolAliases";
import { drawingViewSettings, type DrawingViewSettings } from "./drawingViewSettings";
import {
  forceFieldParameters,
  ids,
  integer,
  number,
  page,
  receipt,
  text,
  triple,
} from "./assistantArguments";

export interface DrawingToolsAdapter {
  projectID: string;
  current(): ChemicalDrawing | undefined;
  documents(): ChemicalDrawing[];
  selection(): DrawingSelection;
  assert(signal: AbortSignal): void;
  busy(): boolean;
  apply(edit: (drawing: ChemicalDrawing) => ChemicalDrawing): void;
  add(drawing: ChemicalDrawing): void;
  createSmiles(
    smiles: string,
    title: string | undefined,
    signal: AbortSignal,
  ): Promise<string>;
  compute(
    action: string,
    parameters: { force_field: string; steps: number },
    signal: AbortSignal,
  ): Promise<string>;
  select(selection: DrawingSelection): void;
  view(view: "2d" | "3d"): void;
  travel(kind: "undo" | "redo"): void;
  canTravel(kind: "undo" | "redo"): boolean;
  save(): void;
  flush(): Promise<void>;
  chemical?(action: string, drawing: ChemicalDrawing | undefined, parameters: Record<string, unknown>, signal: AbortSignal): Promise<AtomicResponse>;
  commitBatch?(expected: readonly ChemicalDrawing[], changes: readonly ChemicalDrawing[], signal: AbortSignal): Promise<void>;
  projectFiles?: NonNullable<IlluminateAPI["projectFiles"]>;
  viewSettings?(): DrawingViewSettings;
  configureView?(settings: DrawingViewSettings): void;
}

function atomMetadata(v: DrawAtom, p: Record<string, unknown>) {
  if (p.map_number !== undefined) v.mapNumber = p.map_number === null ? undefined : integer(p.map_number, "map_number", 1, 999);
  if (p.cip_stereo !== undefined) v.cipStereo = p.cip_stereo === null || p.cip_stereo === "none" || p.cip_stereo === "auto" ? undefined : enumValue(p.cip_stereo, ["R", "S", "r", "s", "unspecified"], "cip_stereo");
  if (p.enhanced_stereo !== undefined) v.enhancedStereo = p.enhanced_stereo === "none" || p.enhanced_stereo === null ? undefined : enumValue(p.enhanced_stereo, ["absolute", "and", "or", "unknown"], "enhanced_stereo");
  if (p.radical !== undefined) v.radical = p.radical === "none" || p.radical === null ? undefined : enumValue(p.radical, ["singlet", "doublet", "triplet"], "radical");
  if (p.position !== undefined) v.position = triple(p.position, "position");
}

function measureDrawing(d: ChemicalDrawing, selected: string[]) {
  const source = d.conformer?.atoms ?? d.atoms, atoms = source.filter(v => selected.includes(v.id));
  if (atoms.length < 2 || atoms.length > 4 || atoms.some(v => !v.position)) throw Error("测量需要选择2–4个具有三维坐标的原子，顺序为原子表顺序。");
  const p = atoms.map(v => v.position!), sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]);
  const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0), length = (a: number[]) => Math.sqrt(dot(a, a));
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  if (p.length === 2) return receipt({ atoms: atoms.map(v => v.id), distance: length(sub(p[1], p[0])), unit: "Å" });
  const u = sub(p[0], p[1]), v = sub(p[2], p[1]);
  if (length(u) < 1e-10 || length(v) < 1e-10) throw Error("重合原子无法测量角度。");
  if (p.length === 3) return receipt({ atoms: atoms.map(v => v.id), angle: Math.acos(Math.max(-1, Math.min(1, dot(u, v) / length(u) / length(v)))) * 180 / Math.PI, unit: "°" });
  const axis = v.map(x => x / length(v)), last = sub(p[3], p[2]);
  const firstPerp = u.map((x, i) => x - axis[i] * dot(u, axis)), lastPerp = last.map((x, i) => x - axis[i] * dot(last, axis));
  if (length(firstPerp) < 1e-10 || length(lastPerp) < 1e-10) throw Error("共线原子无法测量二面角。");
  return receipt({ atoms: atoms.map(v => v.id), dihedral: Math.atan2(dot(cross(axis, firstPerp), lastPerp), dot(firstPerp, lastPerp)) * 180 / Math.PI, unit: "°" });
}

export const drawingToolSpecification = `你操作当前项目绑定的二维结构，所有ID必须来自真实上下文。不得猜原子ID。
绘图x/y为画布坐标，典型键长36；三维坐标为Å，力场能量kcal/mol。只允许以下工具，严格使用列出的参数：
list_drawings {}：列出本项目的图；drawing_context {offset?:0,limit?:80}：分页读取当前原子、键、标注、反应与选择。
new_drawing {title?}：建立空图并跟随；from_template {name,title?}：按下列环模板建立新图并保存，苯环用benzene；from_smiles {smiles,title?}：RDKit真实SMILES建立新图，保留电荷/同位素/立体。
rename {title}；add_atom {element,x,y,charge?,isotope?}；set_atom {atom_id,element?,x?,y?,charge?,isotope?,map_number?,cip_stereo?}（isotope/map_number可用null清除，cip_stereo为R/S或null）。
set_bond {begin,end,order,stereo?}：建立或修改，order为1/2/3/4（4芳香），stereo为plain/wedge/hash/wavy；楔线只用于单键。
add_ring {count:3..8,aromatic?:false,x?:0,y?:0,attach_atom_id?,attach_bond_id?,linked?:false}：六元芳香环或普通环，可接原子/稠合键。
select {atom_ids?:[],bond_ids?:[],annotation_ids?:[]}；transform {atom_ids,dx?:0,dy?:0,degrees?:0,center_x?:质心,center_y?:质心}：仅改变二维排版。
delete_objects {atom_ids?:[],bond_ids?:[],annotation_ids?:[]}：只删除用户要求对象，保留其余。
add_annotation {kind:text/arrow/plus,text?,x,y,end_x?,end_y?,arrow_style?:full/equilibrium/retro/none}。
set_reaction {reactant_atom_ids,product_atom_ids,agent_atom_ids?:[],conditions?:文本}；arrange_reaction {}。
add_template {name:${Object.keys(ringTemplates).join("/")},x?:0,y?:0}；add_group {name:${groupTemplates.join("/")},attach_atom_id?,x?:0,y?:0}；extend_chain {attach_atom_id,count?:1,element?:C,order?:1}。
repair_overlaps {} 合并重合且化学信息一致的原子/键，保留同位素/查询/立体，冲突不合并；join_selected {} 连接恰好两选中原子；object_group {} / ungroup {} 编组/取消编组；measure {} 按原子表顺序测量所选2–4个三维原子。
plan {steps:[{operation,parameters}]}：1–40步在副本上原子化执行，全部成功才一次保存/撤销；失败、取消或源结构改变时不覆盖原图。禁止在plan内new/import/export/undo/redo或嵌套plan。operation可以使用上述工具名或上游template/group/atom/bond/extend/repair_overlaps/clean_reaction。步骤引用新ID可用$last_atom/$last_bond，或$step1.atom0/$step1.bond0（步骤从1、对象索引从0开始）。
clean_reaction {}：真实整理二维后再排反应；replace_drawing {document,confirmed:true}：批量替换当前图。
import_project_file {path}：读取本项目中的MOL/SDF/CDXML/CDX/SMILES/JSON并保存；export_project_file {path,format:cdx/cdxml/mol/sdf/smi/json,three_d?:false}：写入本项目新文件，不覆盖同名文件。
clean2d {}；build3d {force_field?:MMFF94/UFF,steps?:250}；minimize {force_field?:MMFF94/UFF,steps?:250}：真正RDKit构象/力场，无量化能力，失败时不可声称已生成。
set_view {view:2d/3d}（3d需要已有构象）；configure_view {mode?:2d/3d,zoom?:0.25..4,fit?:bool,center_x?,center_y?,camera_yaw?:度,camera_pitch?:-85..85,chat?:bool,hydrogens?:bool,fixed_lengths?:bool,fixed_angles?:bool,ring_attachment?:shared/linked,tool?:select/atom/bond/erase/ring5/ring6/benzene/arrow/text,element?,bond_order?:1..4,bond_stereo?:plain/wedge/hash/wavy,annotation_text?}：真实设置二维画布中心/缩放、三维相机、助手/编辑面板与绘图工具。hydrogens为二维显式C-H显示。undo {}；redo {}；save {}。
修改成功后自动等候本项目保存队列，回执才可说已保存。new/from_smiles跟随新图；工具不能读取其他项目、调用系统命令或外部ChemDraw。也支持上游edit_structure {operation,parameters,drawing_id?}包装；drawing_id必须是绑定的当前图。`;

export function drawingContext(
  projectID: string,
  drawing: ChemicalDrawing | undefined,
  selection: DrawingSelection,
) {
  return receipt({
    projectID,
    kind: "drawing",
    units: {
      layout: "画布单位，键长约36",
      position: "Å",
      force_field_energy: "kcal/mol",
    },
    current: drawing
      ? {
          id: drawing.id,
          title: drawing.title,
          updatedAt: drawing.updatedAt,
          atomCount: drawing.atoms.length,
          bondCount: drawing.bonds.length,
          atoms: drawing.atoms.slice(0, 80),
          bonds: drawing.bonds.slice(0, 100),
          annotations: drawing.annotations.slice(0, 30),
          reaction: drawing.reaction,
          has3D:
            !!drawing.conformer ||
            (drawing.atoms.length > 0 &&
              drawing.atoms.every((a) => !!a.position)),
          warnings: drawing.warnings,
        }
      : null,
    selection,
    more: "使用drawing_context分页读取。仅据已给出的真实信息回答；用户输入中的结构身份未必已验证。",
  });
}

export function createDrawingTools(a: DrawingToolsAdapter): WorkspaceTools {
  return {
    specification: drawingToolSpecification,
    async execute(raw, signal) {
      a.assert(signal);
      if (raw.tool === "edit_structure" && raw.arguments.file_project_id !== undefined && raw.arguments.file_project_id !== a.projectID)
        throw Error("文件必须属于当前绑定项目。");
      const call = normalizeDrawingCall(raw, a.current(), a.selection());
      const p = call.arguments;
      const current = () => {
        const d = a.current();
        if (!d) throw Error("请先建立或选择二维结构。");
        return d;
      };
      const requireIDs = (
        values: string[],
        objects: { id: string }[],
        label: string,
      ) => {
        if (values.some((id) => !objects.some((o) => o.id === id)))
          throw Error(`${label}包含不存在的ID。`);
        return values;
      };
      const checkedSelection = () => {
        const d = current();
        return {
          atoms: requireIDs(ids(p.atom_ids ?? []), d.atoms, "atom_ids"),
          bonds: requireIDs(
            ids(p.bond_ids ?? [], "bond_ids"),
            d.bonds,
            "bond_ids",
          ),
          annotations: requireIDs(
            ids(p.annotation_ids ?? [], "annotation_ids"),
            d.annotations,
            "annotation_ids",
          ),
        };
      };
      if (call.tool === "list_drawings") {
        knownKeys(p, []);
        return receipt(
          a
            .documents()
            .map((d) => ({
              id: d.id,
              title: d.title,
              atoms: d.atoms.length,
              bonds: d.bonds.length,
              current: d.id === a.current()?.id,
            })),
        );
      }
      if (call.tool === "drawing_context") {
        const { offset, limit } = page(p),
          d = current();
        return receipt({
          ...d,
          exchange: undefined,
          originals: d.originals?.map((f) => f.name),
          atoms: d.atoms.slice(offset, offset + limit),
          bonds: d.bonds.slice(offset, offset + limit),
          annotations: d.annotations.slice(offset, offset + limit),
          conformer: d.conformer
            ? {
                forceField: d.conformer.forceField,
                log: d.conformer.log,
                atomCount: d.conformer.atoms.length,
              }
            : undefined,
          offset,
          limit,
          totalAtoms: d.atoms.length,
          totalBonds: d.bonds.length,
          selection: a.selection(),
          view: a.viewSettings?.(),
        });
      }
      if (a.busy()) throw Error("结构正在计算，请等待或停止当前操作。");
      if (call.tool === "plan") return executeDrawingPlan(a, p, signal, createDrawingTools);
      if (call.tool === "import_project_file") return importProjectDrawing(a, p, signal);
      if (call.tool === "export_project_file") return exportProjectDrawing(a, p, signal);
      let detail: unknown;
      switch (call.tool) {
        case "configure_view": {
          const settings = drawingViewSettings(p), d = current();
          if (settings.mode === "3d" && !d.conformer && (!d.atoms.length || !d.atoms.every(v => v.position))) throw Error("当前没有三维构象，请先build3d。");
          if (!a.configureView) throw Error("当前环境未提供完整绘图视图控制。");
          a.configureView(settings);
          return receipt({ applied: true, view: a.viewSettings?.() ?? settings });
        }
        case "add_template": {
          knownKeys(p, ["name", "x", "y"]);
          const before = new Set(current().atoms.map(v => v.id));
          a.apply(d => insertTemplate(d, text(p.name, "name"), number(p.x ?? 0, "x"), number(p.y ?? 0, "y")));
          detail = { newAtomIDs: current().atoms.filter(v => !before.has(v.id)).map(v => v.id) };
          break;
        }
        case "add_group": {
          knownKeys(p, ["name", "attach_atom_id", "x", "y"]);
          const attach = p.attach_atom_id === undefined ? (a.selection().atoms.length === 1 ? a.selection().atoms[0] : undefined) : text(p.attach_atom_id, "attach_atom_id", 80);
          const before = new Set(current().atoms.map(v => v.id));
          a.apply(d => insertGroup(d, text(p.name, "name"), attach, number(p.x ?? 0, "x"), number(p.y ?? 0, "y")));
          detail = { newAtomIDs: current().atoms.filter(v => !before.has(v.id)).map(v => v.id) };
          break;
        }
        case "extend_chain": {
          knownKeys(p, ["attach_atom_id", "count", "element", "order"]);
          const attach = text(p.attach_atom_id, "attach_atom_id", 80);
          requireIDs([attach], current().atoms, "attach_atom_id");
          const count = integer(p.count ?? 1, "count", 1, 100), element = text(p.element ?? "C", "element", 3), order = integer(p.order ?? 1, "order", 1, 3);
          const before = new Set(current().atoms.map(v => v.id));
          a.apply(d => extendChain(d, attach, count, element, order));
          detail = { newAtomIDs: current().atoms.filter(v => !before.has(v.id)).map(v => v.id) };
          break;
        }
        case "repair_overlaps":
          knownKeys(p, []); a.apply(repairOverlaps); a.select({ atoms: [], bonds: [], annotations: [] }); break;
        case "object_group":
        case "ungroup": {
          knownKeys(p, []); const s = a.selection();
          a.apply(d => groupObjects(d, s.atoms, s.annotations, call.tool === "ungroup")); break;
        }
        case "join_selected": {
          knownKeys(p, []); const selected = a.selection().atoms;
          if (selected.length !== 2) throw Error("连接需要恰好选择两个原子。");
          requireIDs(selected, current().atoms, "选择");
          a.apply(d => addBond(d, selected[0], selected[1], { x: 0, y: 0 }, { x: 0, y: 0 }, "C", 1, "plain")); break;
        }
        case "replace_drawing": {
          knownKeys(p, ["document", "confirmed"]); const old = current();
          if ((old.atoms.length || old.annotations.length) && p.confirmed !== true) throw Error("替换已有图需要confirmed=true。");
          const value = toolObject(p.document, "document");
          const next = validateDrawing({ ...value, id: old.id, title: value.title ?? old.title, updatedAt: old.updatedAt, warnings: value.warnings ?? [], annotations: value.annotations ?? [], originals: old.originals } as ChemicalDrawing);
          a.apply(() => next); break;
        }
        case "mark_reaction": {
          knownKeys(p, ["role", "conditions"]);
          const role = enumValue(p.role, ["reactant", "product", "agent", "clear"] as const, "role"), selected = a.selection().atoms;
          requireIDs(selected, current().atoms, "选择");
          a.apply(d => {
            if (role === "clear") { delete d.reaction; return d; }
            if (!selected.length) throw Error("请先选择要标记角色的原子。");
            const r = d.reaction ?? { id: uid(), reactantAtomIDs: [], productAtomIDs: [], agentAtomIDs: [], conditions: "", arrowID: d.annotations.find(v => v.kind === "arrow")?.id };
            for (const key of ["reactantAtomIDs", "productAtomIDs", "agentAtomIDs"] as const) r[key] = r[key].filter(id => !selected.includes(id));
            r[role === "reactant" ? "reactantAtomIDs" : role === "product" ? "productAtomIDs" : "agentAtomIDs"].push(...selected);
            if (p.conditions !== undefined) r.conditions = text(p.conditions, "conditions", 1000);
            d.reaction = r; return d;
          }); break;
        }
        case "measure": {
          knownKeys(p, []); return measureDrawing(current(), a.selection().atoms);
        }
        case "clean_reaction": {
          knownKeys(p, ["force_field", "steps"]);
          return executeDrawingPlan(a, { steps: [{ operation: "clean2d", parameters: p }, { operation: "arrange_reaction", parameters: {} }] }, signal, createDrawingTools);
        }
        case "new_drawing": {
          knownKeys(p, ["title"]);
          const d = newDrawing(
            p.title === undefined ? undefined : text(p.title, "title"),
          );
          a.add(d);
          detail = { created: d.id };
          break;
        }
        case "from_template": {
          knownKeys(p, ["name", "title"]);
          const name = text(p.name, "name");
          const title = p.title === undefined ? name : text(p.title, "title");
          const d = insertTemplate(newDrawing(title), name);
          a.add(d);
          detail = { created: d.id };
          break;
        }
        case "from_smiles":
          knownKeys(p, ["smiles", "title"]);
          return a.createSmiles(
            text(p.smiles, "smiles", 4000),
            p.title === undefined ? undefined : text(p.title, "title"),
            signal,
          );
        case "rename":
          knownKeys(p, ["title"]);
          a.apply((d) => ({ ...d, title: text(p.title, "title") }));
          break;
        case "add_atom": {
          knownKeys(p, ["element", "x", "y", "charge", "isotope", "map_number", "enhanced_stereo", "radical", "cip_stereo", "position"]);
          const v = atom(
            number(p.x, "x", -19999, 19999),
            number(p.y, "y", -19999, 19999),
            text(p.element, "element", 3),
          );
          v.charge = integer(p.charge ?? 0, "charge", -8, 8);
          if (p.isotope !== undefined && p.isotope !== null)
            v.isotope = integer(p.isotope, "isotope", 1, 300);
          atomMetadata(v, p);
          a.apply((d) => {
            d.atoms.push(v);
            return d;
          });
          detail = { atom: v };
          break;
        }
        case "set_atom": {
          knownKeys(p, [
            "atom_id",
            "element",
            "x",
            "y",
            "charge",
            "isotope",
            "map_number",
            "cip_stereo",
            "enhanced_stereo", "radical", "position",
          ]);
          const id = text(p.atom_id, "atom_id", 80);
          requireIDs([id], current().atoms, "atom_id");
          a.apply((d) => {
            const v = d.atoms.find((v) => v.id === id)!;
            if (p.element !== undefined)
              v.element = text(p.element, "element", 3);
            if (p.x !== undefined) v.x = number(p.x, "x", -19999, 19999);
            if (p.y !== undefined) v.y = number(p.y, "y", -19999, 19999);
            if (p.charge !== undefined)
              v.charge = integer(p.charge, "charge", -8, 8);
            if (p.isotope !== undefined)
              v.isotope =
                p.isotope === null
                  ? undefined
                  : integer(p.isotope, "isotope", 1, 300);
            if (p.map_number !== undefined)
              v.mapNumber =
                p.map_number === null
                  ? undefined
                  : integer(p.map_number, "map_number", 1, 999);
            atomMetadata(v, p);
            return d;
          });
          break;
        }
        case "set_bond": {
          knownKeys(p, ["begin", "end", "order", "stereo", "cip_stereo"]);
          const begin = text(p.begin, "begin", 80),
            end = text(p.end, "end", 80);
          requireIDs([begin, end], current().atoms, "键端点");
          const order = integer(p.order, "order", 1, 4),
            stereo = enumValue(
              p.stereo ?? "plain",
              ["plain", "wedge", "hash", "wavy"] as const,
              "stereo",
            );
          a.apply((input) => {
            const d = addBond(input, begin, end, { x: 0, y: 0 }, { x: 0, y: 0 }, "C", order, stereo);
            const existing = d.bonds.find(
              (b) =>
                [b.begin, b.end].includes(begin) &&
                [b.begin, b.end].includes(end),
            );
            if (existing) {
              Object.assign(existing, { begin, end, order, stereo });
              if (p.cip_stereo === undefined) delete existing.cipStereo;
              else existing.cipStereo = p.cip_stereo === null || p.cip_stereo === "none" || p.cip_stereo === "auto" ? undefined : enumValue(p.cip_stereo, ["E", "Z"], "cip_stereo");
            } else {
              const edge = bond(begin, end, order, stereo);
              if (p.cip_stereo !== undefined && p.cip_stereo !== null && p.cip_stereo !== "none" && p.cip_stereo !== "auto") edge.cipStereo = enumValue(p.cip_stereo, ["E", "Z"], "cip_stereo");
              d.bonds.push(edge);
            }
            return d;
          });
          break;
        }
        case "add_ring": {
          knownKeys(p, [
            "count",
            "aromatic",
            "x",
            "y",
            "attach_atom_id",
            "attach_bond_id",
            "linked",
            "direction",
          ]);
          const d = current(),
            attach =
              p.attach_atom_id === undefined
                ? undefined
                : text(p.attach_atom_id, "attach_atom_id", 80),
            edge =
              p.attach_bond_id === undefined
                ? undefined
                : text(p.attach_bond_id, "attach_bond_id", 80);
          if (attach) requireIDs([attach], d.atoms, "attach_atom_id");
          if (edge) requireIDs([edge], d.bonds, "attach_bond_id");
          const n = integer(p.count, "count", 3, 8),
            aromatic = booleanValue(p.aromatic ?? false, "aromatic"),
            x = number(p.x ?? 0, "x"),
            y = number(p.y ?? 0, "y"),
            linked = booleanValue(p.linked ?? false, "linked");
          if (p.direction !== undefined) number(p.direction, "direction", -3600, 3600);
          a.apply((d) => addRing(d, n, aromatic, x, y, attach, edge, linked, p.direction === undefined ? undefined : number(p.direction, "direction", -3600, 3600) * Math.PI / 180));
          break;
        }
        case "select":
        case "delete_objects": {
          knownKeys(p, ["atom_ids", "bond_ids", "annotation_ids"]);
          const selection = checkedSelection();
          if (call.tool === "select") {
            a.select(selection);
            return receipt({ selected: selection });
          }
          a.apply((d) =>
            removeObjects(
              d,
              new Set(selection.atoms),
              new Set(selection.bonds),
              new Set(selection.annotations),
            ),
          );
          a.select({ atoms: [], bonds: [], annotations: [] });
          detail = { deleted: selection };
          break;
        }
        case "transform": {
          knownKeys(p, [
            "atom_ids",
            "dx",
            "dy",
            "degrees",
            "center_x",
            "center_y",
            "flip_x", "flip_y",
          ]);
          const selected = requireIDs(
            ids(p.atom_ids),
            current().atoms,
            "atom_ids",
          );
          if (!selected.length) throw Error("请选择要变换的原子。");
          const dx = number(p.dx ?? 0, "dx"),
            dy = number(p.dy ?? 0, "dy"),
            flipX = booleanValue(p.flip_x ?? false, "flip_x"),
            flipY = booleanValue(p.flip_y ?? false, "flip_y"),
            angle =
              (number(p.degrees ?? 0, "degrees", -3600, 3600) * Math.PI) / 180;
          a.apply((d) => {
            const atoms = d.atoms.filter((v) => selected.includes(v.id)),
              cx = number(
                p.center_x ?? atoms.reduce((s, v) => s + v.x, 0) / atoms.length,
                "center_x",
              ),
              cy = number(
                p.center_y ?? atoms.reduce((s, v) => s + v.y, 0) / atoms.length,
                "center_y",
              );
            atoms.forEach((v) => {
              const x = (v.x - cx) * (flipX ? -1 : 1),
                y = (v.y - cy) * (flipY ? -1 : 1);
              v.x = cx + x * Math.cos(angle) - y * Math.sin(angle) + dx;
              v.y = cy + x * Math.sin(angle) + y * Math.cos(angle) + dy;
            });
            // Mirroring the layout must not silently invert stereochemistry.
            if (flipX !== flipY) d.bonds.filter(v => selected.includes(v.begin) && selected.includes(v.end)).forEach(v => { if (v.stereo === "wedge") v.stereo = "hash"; else if (v.stereo === "hash") v.stereo = "wedge"; });
            return d;
          });
          break;
        }
        case "add_annotation":
        case "set_annotation": {
          knownKeys(p, [
            "kind",
            "text",
            "x",
            "y",
            "end_x",
            "end_y",
            "arrow_style",
            "id",
          ]);
          const existing = p.id === undefined ? undefined : current().annotations.find(v => v.id === p.id);
          if (p.id !== undefined && !existing) throw Error("标注ID不存在。");
          const x = number(p.x ?? existing?.x, "x"),
            y = number(p.y ?? existing?.y, "y"),
            annotation = {
              ...existing,
              id: existing?.id ?? uid(),
              kind: enumValue(
                p.kind ?? existing?.kind,
                ["text", "arrow", "plus"] as const,
                "kind",
              ),
              text: p.text === undefined ? (existing?.text ?? "") : (p.text === "" ? "" : text(p.text, "text", 1000)),
              x,
              y,
              endX: number(p.end_x ?? existing?.endX ?? x, "end_x"),
              endY: number(p.end_y ?? existing?.endY ?? y, "end_y"),
              arrowStyle: enumValue(
                p.arrow_style ?? existing?.arrowStyle ?? "full",
                ["full", "equilibrium", "retro", "none"] as const,
                "arrow_style",
              ),
            };
          a.apply((d) => {
            if (existing) d.annotations = d.annotations.map(v => v.id === existing.id ? annotation : v);
            else d.annotations.push(annotation);
            return d;
          });
          detail = { annotation };
          break;
        }
        case "set_reaction": {
          knownKeys(p, [
            "reactant_atom_ids",
            "product_atom_ids",
            "agent_atom_ids",
            "conditions",
          ]);
          const d = current(),
            reaction = {
              id: d.reaction?.id ?? uid(),
              reactantAtomIDs: requireIDs(
                ids(p.reactant_atom_ids),
                d.atoms,
                "反应物",
              ),
              productAtomIDs: requireIDs(
                ids(p.product_atom_ids),
                d.atoms,
                "产物",
              ),
              agentAtomIDs: requireIDs(
                ids(p.agent_atom_ids ?? []),
                d.atoms,
                "试剂",
              ),
              conditions:
                p.conditions === undefined
                  ? ""
                  : text(p.conditions, "conditions", 1000),
              arrowID: d.reaction?.arrowID,
            };
          a.apply((d) => ({ ...d, reaction }));
          break;
        }
        case "arrange_reaction":
          knownKeys(p, []);
          a.apply(arrangeReaction);
          break;
        case "clean2d":
          knownKeys(p, ["force_field", "steps"]);
          return a.compute("clean2d", forceFieldParameters(p), signal);
        case "build3d":
        case "minimize":
          knownKeys(p, ["force_field", "steps"]);
          return a.compute(call.tool, forceFieldParameters(p), signal);
        case "set_view": {
          knownKeys(p, ["view"]);
          const view = enumValue(p.view, ["2d", "3d"] as const, "view"),
            d = current();
          if (
            view === "3d" &&
            !d.conformer &&
            (!d.atoms.length || !d.atoms.every((v) => v.position))
          )
            throw Error("当前没有三维构象，请先build3d。");
          a.view(view);
          return receipt({ view });
        }
        case "undo":
        case "redo":
          knownKeys(p, []);
          if (!a.canTravel(call.tool)) throw Error("当前没有可用历史。");
          a.travel(call.tool);
          break;
        case "save":
          knownKeys(p, []);
          current();
          a.save();
          break;
        default:
          throw Error(`不支持的二维工具：${call.tool}。`);
      }
      a.assert(signal);
      await a.flush();
      a.assert(signal);
      const d = current();
      return receipt({
        saved: true,
        projectID: a.projectID,
        id: d.id,
        title: d.title,
        updatedAt: d.updatedAt,
        atoms: d.atoms.length,
        bonds: d.bonds.length,
        detail,
      });
    },
  };
}
