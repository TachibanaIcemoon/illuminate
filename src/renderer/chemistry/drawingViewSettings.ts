import { isKnownElement } from "../molecule/elements";
import { booleanValue, enumValue, knownKeys } from "../ai/toolContracts";
import { integer, number } from "./assistantArguments";

export interface DrawingViewSettings {
  mode?: "2d" | "3d";
  zoom?: number;
  fit?: boolean;
  center_x?: number;
  center_y?: number;
  camera_yaw?: number;
  camera_pitch?: number;
  chat?: boolean;
  hydrogens?: boolean;
  fixed_lengths?: boolean;
  fixed_angles?: boolean;
  ring_attachment?: "shared" | "linked";
  tool?: "select" | "atom" | "bond" | "erase" | "ring5" | "ring6" | "benzene" | "arrow" | "text";
  element?: string;
  bond_order?: number;
  bond_stereo?: "plain" | "wedge" | "hash" | "wavy";
  annotation_text?: string;
}
export function drawingViewSettings(value: Record<string, unknown>): DrawingViewSettings {
  knownKeys(value, ["mode", "zoom", "fit", "center_x", "center_y", "camera_yaw", "camera_pitch", "chat", "hydrogens", "fixed_lengths", "fixed_angles", "ring_attachment", "tool", "element", "bond_order", "bond_stereo", "annotation_text"]);
  const result: DrawingViewSettings = {};
  if (value.mode !== undefined) result.mode = enumValue(value.mode, ["2d", "3d"] as const, "mode");
  for (const key of ["fit", "chat", "hydrogens", "fixed_lengths", "fixed_angles"] as const)
    if (value[key] !== undefined) result[key] = booleanValue(value[key], key);
  if (value.zoom !== undefined) result.zoom = number(value.zoom, "zoom", 0.25, 4);
  for (const key of ["center_x", "center_y"] as const)
    if (value[key] !== undefined) result[key] = number(value[key], key, -19999, 19999);
  if (value.camera_yaw !== undefined) result.camera_yaw = number(value.camera_yaw, "camera_yaw", -3600, 3600);
  if (value.camera_pitch !== undefined) result.camera_pitch = number(value.camera_pitch, "camera_pitch", -85, 85);
  if (value.ring_attachment !== undefined) result.ring_attachment = enumValue(value.ring_attachment, ["shared", "linked"] as const, "ring_attachment");
  if (value.tool !== undefined) result.tool = enumValue(value.tool, ["select", "atom", "bond", "erase", "ring5", "ring6", "benzene", "arrow", "text"] as const, "tool");
  if (value.element !== undefined) {
    if (typeof value.element !== "string" || !(isKnownElement(value.element) || value.element === "X")) throw Error("绘图元素无效。");
    result.element = value.element;
  }
  if (value.bond_order !== undefined) result.bond_order = integer(value.bond_order, "bond_order", 1, 4);
  if (value.bond_stereo !== undefined) result.bond_stereo = enumValue(value.bond_stereo, ["plain", "wedge", "hash", "wavy"] as const, "bond_stereo");
  if (value.annotation_text !== undefined) {
    if (typeof value.annotation_text !== "string" || value.annotation_text.length > 1000) throw Error("标注文字最多1000字。");
    result.annotation_text = value.annotation_text;
  }
  return result;
}
