import type { ResearchMessage, ResearchToolCall } from "./types";

/** A link is created from the actual committed tool receipt. */
export function savedDrawing(call: ResearchToolCall, result: string): ResearchMessage["drawing"] {
  if (call.tool !== "reactio_draw" && call.tool !== "reactio_import" && call.tool !== "analyze_project_file") return undefined;
  try {
    const drawing = JSON.parse(result) as { saved?: boolean; id?: unknown; title?: unknown; namespace?: string } | null;
    if (call.tool === "analyze_project_file" && drawing?.namespace !== "reactio-draw") return undefined;
    if (drawing?.saved === true && typeof drawing.id === "string" && drawing.id.trim() &&
      typeof drawing.title === "string" && drawing.title.trim())
      return { id: drawing.id, title: drawing.title, namespace: "reactio-draw" };
  } catch {
    return undefined;
  }
}
