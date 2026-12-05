import { knownKeys, toolObject, type WorkspaceToolCall } from "../ai/toolContracts";
import type { ChemicalDrawing } from "./types";
import type { DrawingSelection } from "./DrawingCanvas";

/** Accept the upstream edit_structure envelope without retaining its global
 * selected-document semantics: callers must bind the intended document first. */
export function normalizeDrawingCall(raw: WorkspaceToolCall, drawing: ChemicalDrawing | undefined, selection: DrawingSelection): WorkspaceToolCall {
  if (raw.tool !== "edit_structure") return raw;
  const outer = raw.arguments;
  knownKeys(outer, ["operation", "parameters", "drawing_id", "path", "output", "format", "file_project_id", "follow"]);
  if (outer.drawing_id !== undefined && outer.drawing_id !== drawing?.id) throw Error("drawing_id不是当前绑定的结构。");
  const operation = outer.operation ?? "state";
  if (typeof operation !== "string") throw Error("operation须为文本。");
  const p = toolObject(outer.parameters ?? {}, "parameters");
  const call = (tool: string, args: Record<string, unknown> = p) => ({ tool, arguments: args });
  switch (operation) {
    case "list": return call("list_drawings");
    case "state": return call("drawing_context");
    case "new": return call("new_drawing");
    case "replace": return call("replace_drawing");
    case "atom": {
      knownKeys(p, ["id", "element", "x", "y", "charge", "isotope", "map", "enhanced_stereo", "radical", "cip_stereo", "position"]);
      const { id, map, isotope, ...rest } = p;
      const args = { ...rest, ...(isotope !== undefined ? { isotope: isotope === 0 ? null : isotope } : {}), ...(map !== undefined ? { map_number: map === 0 ? null : map } : {}) };
      return call(id === undefined ? "add_atom" : "set_atom", id === undefined ? args : { ...args, atom_id: id });
    }
    case "bond": {
      knownKeys(p, ["id", "begin", "end", "order", "stereo", "cip_stereo"]);
      const previous = drawing?.bonds.find(b => b.id === p.id);
      if (p.id !== undefined && !previous) throw Error("键ID不存在。");
      return call("set_bond", { begin: p.begin ?? previous?.begin, end: p.end ?? previous?.end, order: p.order ?? previous?.order ?? 1, stereo: p.stereo ?? previous?.stereo ?? "plain", ...(p.cip_stereo !== undefined ? { cip_stereo: p.cip_stereo } : {}) });
    }
    case "template": return call("add_template");
    case "group": { const { attach, ...rest } = p; return call("add_group", { ...rest, ...(attach !== undefined ? { attach_atom_id: attach } : {}) }); }
    case "extend": { const { attach, ...rest } = p; return call("extend_chain", { ...rest, attach_atom_id: attach }); }
    case "ring": { const { attach, bond_id, ...rest } = p; return call("add_ring", { ...rest, ...(attach !== undefined ? { attach_atom_id: attach } : {}), ...(bond_id !== undefined ? { attach_bond_id: bond_id } : {}) }); }
    case "select": { knownKeys(p, ["ids", "bond_id"]); return call("select", { atom_ids: p.ids ?? [], bond_ids: p.bond_id ? [p.bond_id] : [] }); }
    case "move": { const { ids, ...rest } = p; return call("transform", { ...rest, atom_ids: ids ?? selection.atoms }); }
    case "transform": { const { ids, rotation, ...rest } = p; return call("transform", { ...rest, atom_ids: ids ?? selection.atoms, degrees: rotation ?? 0 }); }
    case "join": return call("join_selected");
    case "reaction": return call("mark_reaction");
    case "delete": {
      knownKeys(p, ["confirmed"]);
      if (p.confirmed !== true) throw Error("删除所选对象需要confirmed=true。");
      return call("delete_objects", { atom_ids: selection.atoms, bond_ids: selection.bonds, annotation_ids: selection.annotations });
    }
    case "annotation": { const { endX, endY, ...rest } = p; return call("set_annotation", { ...rest, ...(endX !== undefined ? { end_x: endX } : {}), ...(endY !== undefined ? { end_y: endY } : {}) }); }
    case "remove_annotation": {
      knownKeys(p, ["id", "confirmed"]); if (p.confirmed !== true) throw Error("删除标注需要confirmed=true。");
      return call("delete_objects", { annotation_ids: [p.id] });
    }
    case "view": return call("configure_view");
    case "import": {
      if (p.smiles !== undefined) return call("from_smiles");
      knownKeys(p, []); return call("import_project_file", { path: outer.path });
    }
    case "export": { knownKeys(p, ["three_d"]); return call("export_project_file", { path: outer.output, format: outer.format, three_d: p.three_d ?? false }); }
    default: return call(operation);
  }
}
