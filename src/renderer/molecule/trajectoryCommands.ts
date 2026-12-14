import { z } from "zod";
import { atomInFrame, MAX_VISIBLE_ATOMS, type MoleculeDisplaySettings } from "./moleculeView";
import { checkedSerials, makeSceneFrame } from "./trajectoryView";
import { cutoffChoices, pairKey } from "./bonds";
import { lengthUnitLabel, type MoleculeDataset } from "./types";

const ids = z.array(z.number().int()).max(8);
const rgb = z.string().regex(/^#[0-9a-f]{6}$/i);
const count = z.number().int().min(1).max(10);
const options = z
  .object({
    mode: z.literal("view"),
    id: z.string().optional(),
    frame: z.number().int().positive().optional(),
    select: ids.optional(),
    track: ids.optional(),
    follow: z.boolean().optional(),
    labels: z.enum(["off", "serial", "index", "number", "symbol", "identity", "type"]).optional(),
    scope: z.enum(["all", "selected", "tracked"]).optional(),
    color: rgb.optional(),
    typeColors: z.record(z.string().min(1), rgb).optional(),
    coloring: z.enum(["element", "type", "chain", "residue"]).optional(),
    background: rgb.optional(),
    style: z.enum(["ball-and-stick", "space-filling", "sticks", "backbone"]).optional(),
    atomScale: z.number().min(0.2).max(3).optional(),
    showCell: z.boolean().optional(),
    wrap: z.boolean().optional(),
    repeat: z.tuple([count, count, count]).optional(),
    cutoff: z.union([z.number().positive().max(1000), z.literal("auto"), z.literal("off")]).optional(),
    pairs: z
      .array(z.object({ first: z.string(), second: z.string(), distance: z.number().min(0).max(1000) }))
      .max(128)
      .optional(),
  })
  .strict();

export interface TrajectorySnapshot {
  dataset: MoleculeDataset;
  frameIndex: number;
  selectedSerials: number[];
  display: MoleculeDisplaySettings;
}
type LiveView = TrajectorySnapshot & { apply(change: ReturnType<typeof prepareTrajectoryView>): void };
const live = new Map<string, LiveView>();
const key = (project: string, id: string) => JSON.stringify([project, id]);

export function connectTrajectory(project: string, id: string, view: LiveView) {
  const name = key(project, id);
  live.set(name, view);
  return () => {
    if (live.get(name) === view) live.delete(name);
  };
}
export function activeTrajectory(project: string, id: string) {
  return live.get(key(project, id));
}

/** View changes are atomic. Never convert a force-field type to an element by guessing. */
export function prepareTrajectoryView(current: TrajectorySnapshot, args: unknown) {
  const parsed = options.safeParse(args);
  if (!parsed.success || Object.keys(parsed.data).every((field) => field === "id" || field === "mode"))
    throw Error("轨迹视图参数无效。请检查编号、复制数、颜色或距离。");
  const cmd = parsed.data;
  const { dataset } = current;
  const frameIndex = cmd.frame === undefined ? current.frameIndex : cmd.frame - 1;
  const frame = dataset.frames[frameIndex];
  if (!frame) throw Error("帧号超出轨迹范围。");
  const display = { ...current.display };
  const selectedSerials = checkedSerials(dataset, cmd.select ?? current.selectedSerials);
  if (cmd.track) {
    display.trackedSerials = checkedSerials(dataset, cmd.track);
    display.tracking = false;
    display.showTrails = !!cmd.track.length;
    if (!cmd.track.length) display.followTracked = false;
  }
  if (cmd.follow !== undefined) {
    if (cmd.follow && !display.trackedSerials.length) throw Error("请先指定要追踪的原子 ID。");
    display.followTracked = cmd.follow;
  }
  if (cmd.labels) display.labels = cmd.labels;
  if (cmd.scope) display.labelScope = cmd.scope;
  if (cmd.background) display.background = cmd.background;
  if (cmd.style) display.style = cmd.style;
  if (cmd.atomScale) display.atomScale = cmd.atomScale;
  if (cmd.coloring) display.coloring = cmd.coloring;
  if (cmd.color) {
    if (!selectedSerials.length) throw Error("请先选中需要改色的原子。");
    display.customColors = {
      ...display.customColors,
      ...Object.fromEntries(selectedSerials.map((id) => [id, cmd.color!])),
    };
  }
  if (cmd.typeColors) {
    if (!Object.keys(cmd.typeColors).length) throw Error("请指定类型和颜色。");
    const types = new Set(dataset.atoms.map((_, i) => atomInFrame(dataset, i, frameIndex).atomType));
    display.categoryColors = { ...display.categoryColors };
    display.coloring = "type";
    for (const [id, color] of Object.entries(cmd.typeColors)) {
      if (!types.has(id)) throw Error("不存在指定的原子类型。");
      display.categoryColors["类型 " + id] = color;
    }
  }
  if (cmd.repeat || cmd.showCell === true || cmd.wrap === true) {
    if (!frame.cell) throw Error("该帧没有晶胞，无法进行周期操作。");
    if (cmd.repeat) {
      if (cmd.repeat.some((n, i) => n > 1 && frame.cell!.periodic?.[i] === false))
        throw Error("无法沿非周期方向复制。");
      display.repetitions = cmd.repeat;
      display.selfImage = true;
    }
  }
  if (cmd.showCell !== undefined) display.showCell = cmd.showCell;
  if (cmd.wrap !== undefined) display.wrap = cmd.wrap;
  if (cmd.cutoff !== undefined) {
    display.showBonds = cmd.cutoff !== "off";
    display.inferBonds = true;
    display.useTopology = cmd.cutoff === "auto";
    display.fixedCutoff = typeof cmd.cutoff === "number" ? cmd.cutoff : null;
  }
  if (cmd.pairs) {
    const { aliases } = cutoffChoices(dataset, frameIndex, display.pairCutoffs);
    const rules = new Map(display.pairCutoffs.map((p) => [pairKey(p.first, p.second), p]));
    if (!cmd.pairs.length) rules.clear();
    for (const rule of cmd.pairs) {
      const first = aliases.get(rule.first), second = aliases.get(rule.second);
      if (!first || !second)
        throw Error("原子对不存在，请核对本帧的类型或元素。");
      rules.set(pairKey(first, second), { first, second, distance: rule.distance });
    }
    if (rules.size > 128) throw Error("原子对规则超过 128 项。");
    display.pairCutoffs = [...rules.values()];
    if (cmd.cutoff !== "off") display.inferBonds = display.showBonds = true;
  }
  const geometry = makeSceneFrame(dataset, frameIndex, display);
  if (geometry.warning || geometry.indices.length * geometry.shifts.length > MAX_VISIBLE_ATOMS)
    throw Error(geometry.warning ?? "复制原子超出显示上限。");
  const receipt = {
    applied: cmd,
    frame: frameIndex + 1,
    selectedSerials,
    tracked: display.trackedSerials,
    following: display.followTracked ? display.trackedSerials[0] : undefined,
    labels: display.labels,
    visibleAtoms: geometry.indices.length * geometry.shifts.length,
    cells: geometry.shifts.length,
    visibleBonds: geometry.edges.length,
    unit: lengthUnitLabel(dataset),
    originalAtoms: dataset.atoms.length,
    note: "已更新本地视图，源轨迹没有改变。",
  };
  return { frameIndex, display, selectedSerials, receipt };
}
