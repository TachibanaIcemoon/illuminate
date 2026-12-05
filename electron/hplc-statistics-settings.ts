import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { atomicWriteJson } from "./atomic-file.js";
import { statisticsCompoundKey } from "../src/shared/hplc/statistics-template.js";
import {
  hplcStatisticsMetrics, type HplcStatisticMetric, type HplcStatisticsPreset, type HplcStatisticsSettings,
} from "../src/shared/hplc/statistics-layout.js";

const validID = z.uuid();
const text = z.string().trim().min(1).max(120);
const column = z.strictObject({
  metric: z.enum(Object.keys(hplcStatisticsMetrics) as HplcStatisticMetric[]),
  label: text.optional(),
});
const group = z.strictObject({
  compound: text,
  title: text,
  columns: z.array(column).min(1).max(Object.keys(hplcStatisticsMetrics).length)
    .refine((items) => new Set(items.map(({ metric }) => metric)).size === items.length, "一组内的指标不能重复。"),
});
const input = z.strictObject({
  name: text,
  autoMatch: z.boolean(),
  groups: z.array(group).min(1).max(40)
    .refine((items) => new Set(items.map(({ compound }) => statisticsCompoundKey(compound))).size === items.length,
      "每种化合物只能设置一个分组。"),
});
const stored = input.extend({ id: validID });

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

export class HplcStatisticsStore {
  private readonly presetRoot: string;
  private readonly selectionRoot: string;

  constructor(root: string) {
    this.presetRoot = join(root, "statistics-presets");
    this.selectionRoot = join(root, "statistics-selections");
  }

  async settings(batchID: string): Promise<HplcStatisticsSettings> {
    const [presets, selectedPresetId] = await Promise.all([
      this.list(), this.readSelection(validID.parse(batchID)),
    ]);
    return { presets, selectedPresetId: presets.some(({ id }) => id === selectedPresetId) ? selectedPresetId : null };
  }

  async save(value: unknown): Promise<HplcStatisticsPreset> {
    const parsed = input.parse(value);
    const preset = { ...parsed, id: randomUUID() };
    await atomicWriteJson(join(this.presetRoot, preset.id + ".json"), preset);
    return preset;
  }

  async select(batchID: string, value: unknown): Promise<void> {
    const id = validID.parse(batchID);
    const preset = validID.nullable().parse(value);
    if (preset !== null && !await this.readPreset(preset)) throw new Error("找不到该表头预设。");
    await atomicWriteJson(join(this.selectionRoot, id + ".json"), preset);
  }

  private async list(): Promise<HplcStatisticsPreset[]> {
    let files: string[];
    try { files = await readdir(this.presetRoot); }
    catch (error) { if (missing(error)) return []; throw error; }
    const rows = await Promise.all(files.map((file) => {
      const id = file.endsWith(".json") && validID.safeParse(file.slice(0, -5));
      return id && id.success ? this.readPreset(id.data) : undefined;
    }));
    return rows.filter((row): row is HplcStatisticsPreset => row !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  private async readPreset(id: string): Promise<HplcStatisticsPreset | undefined> {
    try {
      const value = stored.safeParse(JSON.parse(await readFile(join(this.presetRoot, id + ".json"), "utf8")));
      return value.success && value.data.id === id ? value.data : undefined;
    } catch (error) {
      if (missing(error) || error instanceof SyntaxError) return;
      throw error;
    }
  }

  private async readSelection(id: string): Promise<string | null> {
    try {
      const choice = validID.nullable().safeParse(JSON.parse(await readFile(join(this.selectionRoot, id + ".json"), "utf8")));
      return choice.success ? choice.data : null;
    } catch (error) {
      if (missing(error) || error instanceof SyntaxError) return null;
      throw error;
    }
  }
}
