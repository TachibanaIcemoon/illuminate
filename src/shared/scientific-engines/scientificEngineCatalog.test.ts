import { describe, expect, it } from "vitest";
import {
  FEATURED_SCIENTIFIC_PRESETS,
  SCIENTIFIC_ENGINE_CATALOG,
  SCIENTIFIC_ENGINE_DOMAINS,
  findScientificEngine,
  invokeScientificSuiteEngine,
  listScientificEngines,
} from "./scientificEngineCatalog.js";

describe("scientificEngineCatalog (128-engine unified registry)", () => {
  it("registers exactly 8 domains × 16 engines = 128 unique engines", () => {
    expect(SCIENTIFIC_ENGINE_DOMAINS).toHaveLength(8);
    expect(SCIENTIFIC_ENGINE_CATALOG).toHaveLength(128);
    const uniqueIds = new Set(SCIENTIFIC_ENGINE_CATALOG.map((e) => e.id));
    expect(uniqueIds.size).toBe(128);

    for (const domain of SCIENTIFIC_ENGINE_DOMAINS) {
      const domainEngines = listScientificEngines({ domain: domain.id });
      expect(domainEngines).toHaveLength(16);
    }
  });

  it("dynamically loads all 128 engines and verifies every default & listed exported function exists", async () => {
    for (const entry of SCIENTIFIC_ENGINE_CATALOG) {
      expect(findScientificEngine(entry.id)?.id).toBe(entry.id);
      expect(findScientificEngine(`${entry.domain}/${entry.id}`)?.id).toBe(entry.id);
      const mod = await entry.loader();
      expect(typeof mod[entry.defaultFunction], `${entry.id}.${entry.defaultFunction}`).toBe(
        "function",
      );
      for (const fnName of entry.exportedFunctions) {
        expect(typeof mod[fnName], `${entry.id}.${fnName}`).toBe("function");
      }
    }
  }, 30_000);

  it("executes every featured scientific preset across all 8 domains deterministically", async () => {
    expect(FEATURED_SCIENTIFIC_PRESETS.length).toBeGreaterThanOrEqual(8);
    for (const preset of FEATURED_SCIENTIFIC_PRESETS) {
      const res = await invokeScientificSuiteEngine({
        engineId: preset.engineId,
        functionName: preset.functionName,
        args: preset.args,
      });
      expect(res.engineId).toBe(preset.engineId);
      expect(res.functionName).toBe(preset.functionName);
      expect(res.result).toBeDefined();
      if (preset.presetId === "lit-prisma-svg") {
        expect(res.svgPreview).toContain("<svg");
      }
    }
  });

  it("filters engines by keyword query and rejects unknown engine or function names cleanly", async () => {
    const matches = listScientificEngines({ query: "Karplus" });
    expect(matches.map((m) => m.id)).toContain("karplusVicinalDihedral");

    await expect(
      invokeScientificSuiteEngine({ engineId: "nonExistentEngine" }),
    ).rejects.toThrow(/未找到科学计算引擎/);

    await expect(
      invokeScientificSuiteEngine({
        engineId: "casRegistryValidator",
        functionName: "nonExistentFn",
      }),
    ).rejects.toThrow(/不存在函数/);
  });
});
