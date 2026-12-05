import type { ChatMessage } from "../../../shared/models";
import type { TrajectoryMetric } from "../analysis";
import type { CVDefinition, CVSeries } from "../collectiveVariables";
import { sanitizeMoleculeAIReport, type MoleculeAIReport } from "../molecularAssistant";

export interface MoleculeAnalysisState {
  cvDefinitions: CVDefinition[];
  cvSeries: CVSeries[];
  metrics: TrajectoryMetric[];
  messages: ChatMessage[];
  prompt: string;
  report?: MoleculeAIReport;
}

export function emptyMoleculeAnalysisState(): MoleculeAnalysisState {
  return {
    cvDefinitions: [],
    cvSeries: [],
    metrics: [],
    messages: [],
    prompt: "",
  };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function string(value: unknown, maximum = 20_000): string | undefined {
  return typeof value === "string" ? value.slice(0, maximum) : undefined;
}

function integer(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function restoreDefinition(value: unknown): CVDefinition | undefined {
  const item = record(value);
  if (!item) return undefined;
  const kind = item.kind;
  if (kind !== "distance" && kind !== "angle" && kind !== "dihedral" && kind !== "coordination") return undefined;
  const definitionID = string(item.id, 180)?.trim();
  const name = string(item.name, 180)?.trim();
  const atom1 = integer(item.atom1);
  if (!definitionID || !name || atom1 === undefined) return undefined;
  const atom2 = integer(item.atom2);
  const atom3 = integer(item.atom3);
  const atom4 = integer(item.atom4);
  if (kind === "distance" && atom2 !== undefined) return { id: definitionID, name, kind, atom1, atom2 };
  if (kind === "angle" && atom2 !== undefined && atom3 !== undefined) {
    return { id: definitionID, name, kind, atom1, atom2, atom3 };
  }
  if (kind === "dihedral" && atom2 !== undefined && atom3 !== undefined && atom4 !== undefined) {
    return { id: definitionID, name, kind, atom1, atom2, atom3, atom4 };
  }
  const cutoff = number(item.cutoff);
  if (kind === "coordination" && cutoff !== undefined && cutoff > 0) {
    const element = string(item.element, 8)?.trim();
    return { id: definitionID, name, kind, atom1, cutoff, ...(element ? { element } : {}),
      ...(typeof item.groupA === "string" ? { groupA: item.groupA.slice(0, 2000), groupB: string(item.groupB, 2000) ?? "", nn: integer(item.nn) ?? 6, mm: integer(item.mm) ?? 12, d0: number(item.d0) ?? 0 } : {}) };
  }
  return undefined;
}

function restoreSeries(value: unknown): CVSeries | undefined {
  const item = record(value);
  if (!item) return undefined;
  const seriesID = string(item.id, 180)?.trim();
  const name = string(item.name, 180)?.trim();
  const unit = string(item.unit, 32)?.trim();
  if (!seriesID || !name || !unit || !Array.isArray(item.points)) return undefined;
  const points = item.points.slice(0, 50_000).flatMap((rawPoint) => {
    const point = record(rawPoint);
    const frameIndex = integer(point?.frameIndex);
    const valueNumber = number(point?.value);
    const timestep = number(point?.timestep);
    return frameIndex !== undefined && frameIndex >= 0 && valueNumber !== undefined
      ? [{ frameIndex, value: valueNumber, ...(timestep === undefined ? {} : { timestep }) }]
      : [];
  });
  return points.length ? { id: seriesID, name, unit, points } : undefined;
}

function restoreMetric(value: unknown): TrajectoryMetric | undefined {
  const item = record(value);
  const frameIndex = integer(item?.frameIndex);
  const rmsd = number(item?.rmsd);
  const radiusOfGyration = number(item?.radiusOfGyration);
  if (frameIndex === undefined || frameIndex < 0 || rmsd === undefined || radiusOfGyration === undefined) return undefined;
  return {
    frameIndex,
    label: string(item?.label, 500) ?? `Frame ${frameIndex + 1}`,
    rmsd,
    radiusOfGyration,
  };
}

function restoreMessage(value: unknown): ChatMessage | undefined {
  const item = record(value);
  const messageID = string(item?.id, 180)?.trim();
  const role = item?.role;
  const content = string(item?.content, 50_000)?.trim();
  if (!messageID || !content || (role !== "user" && role !== "assistant" && role !== "system")) return undefined;
  return { id: messageID, role, content };
}

export function restoreMoleculeAnalysisState(value: unknown): MoleculeAnalysisState {
  const item = record(value);
  if (!item) return emptyMoleculeAnalysisState();
  const report = sanitizeMoleculeAIReport(item.report);
  return {
    cvDefinitions: Array.isArray(item.cvDefinitions)
      ? item.cvDefinitions.slice(0, 64).flatMap((entry) => restoreDefinition(entry) ?? [])
      : [],
    cvSeries: Array.isArray(item.cvSeries)
      ? item.cvSeries.slice(0, 64).flatMap((entry) => restoreSeries(entry) ?? [])
      : [],
    metrics: Array.isArray(item.metrics)
      ? item.metrics.slice(0, 50_000).flatMap((entry) => restoreMetric(entry) ?? [])
      : [],
    messages: Array.isArray(item.messages)
      ? item.messages.slice(-200).flatMap((entry) => restoreMessage(entry) ?? [])
      : [],
    prompt: string(item.prompt, 20_000) ?? "",
    ...(report ? { report } : {}),
  };
}
