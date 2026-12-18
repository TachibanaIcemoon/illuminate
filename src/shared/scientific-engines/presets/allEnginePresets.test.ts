import { describe, expect, it } from "vitest";
import { SCIENTIFIC_ENGINE_CATALOG } from "../scientificEngineCatalog.js";
import { ALL_SCIENTIFIC_ENGINE_PRESETS, getPresetForEngine } from "./allEnginePresets.js";

describe("ALL_SCIENTIFIC_ENGINE_PRESETS (128/128 coverage)", () => {
  it("provides a verified preset for every single one of the 128 catalog engines", () => {
    expect(ALL_SCIENTIFIC_ENGINE_PRESETS).toHaveLength(128);
    for (const entry of SCIENTIFIC_ENGINE_CATALOG) {
      const preset = getPresetForEngine(entry.id);
      expect(preset, `missing preset for ${entry.id}`).toBeDefined();
      expect(preset!.engineId).toBe(entry.id);
      expect(preset!.args.length).toBeGreaterThan(0);
    }
  });
});
