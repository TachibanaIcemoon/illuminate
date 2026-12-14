import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBenzophenonePhotoreductionBenchmarkCampaign,
  createSuzukiMiyauraBenchmarkCampaign,
} from "../src/shared/unified-skills/optimization-engine.js";
import { BoPythonBridge } from "./bo-python-bridge.js";

describe("BoPythonBridge (Isolated EDBO+ & Atlas Subprocess Adapter)", () => {
  const bridges: BoPythonBridge[] = [];
  const tempDirs: string[] = [];

  const trackBridge = (bridge: BoPythonBridge): BoPythonBridge => {
    bridges.push(bridge);
    return bridge;
  };

  afterEach(() => {
    while (bridges.length > 0) {
      bridges.pop()?.dispose();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("probes builtin-gp, edboplus, and atlas runtime statuses truthfully without mixing environments", async () => {
    const bridge = trackBridge(new BoPythonBridge());
    const statuses = await bridge.probeEngines();

    expect(statuses.map((s) => s.engine)).toEqual(["builtin-gp", "edboplus", "atlas"]);

    const builtin = statuses.find((s) => s.engine === "builtin-gp")!;
    expect(builtin.available).toBe(true);
    expect(builtin.executionMode).toBe("typescript-gp");
    expect(builtin.license).toContain("MIT");

    const edbo = statuses.find((s) => s.engine === "edboplus")!;
    expect(edbo.license).toContain("doyle-lab-ucla/edboplus");
    expect(["isolated-python-package", "isolated-python-scipy-torch", "typescript-gp"]).toContain(
      edbo.executionMode,
    );

    const atlas = statuses.find((s) => s.engine === "atlas")!;
    expect(atlas.license).toContain("the-matter-lab/atlas");
    expect(["isolated-python-package", "isolated-python-scipy-torch", "typescript-gp"]).toContain(
      atlas.executionMode,
    );
  });

  it("executes real isolated JSON subprocess optimization via Python SciPy ARD-GP for EDBO+ and Atlas schemas", async () => {
    const bridge = trackBridge(new BoPythonBridge());
    const statuses = await bridge.probeEngines();
    const edboProbe = statuses.find((s) => s.engine === "edboplus")!;

    const suzukiDraft = createSuzukiMiyauraBenchmarkCampaign("proj-py-edbo", "exp-1", "edboplus");
    const edboResult = await bridge.runCampaign({
      ...suzukiDraft,
      engine: "edboplus",
      acquisition: "ei",
      batchSize: 3,
      candidatePoolLimit: 180,
    });

    expect(edboResult.recommendations.length).toBe(3);
    expect(edboResult.hypervolume).toBeGreaterThan(0);
    if (edboProbe.available) {
      expect(["isolated-python-scipy-torch", "isolated-python-package"]).toContain(
        edboResult.modelDiagnostics.engineExecutionMode,
      );
      expect(edboResult.modelDiagnostics.engineNote).toContain("Isolated Python");
    }
    expect(edboResult.interactionSurface).toBeDefined();
    expect(Object.keys(edboResult.modelDiagnostics.effectiveLengthscales)).toContain("ligand");

    const bpDraft = createBenzophenonePhotoreductionBenchmarkCampaign("proj-py-atlas", "exp-2", "atlas");
    const atlasResult = await bridge.runOptimizationCalculation({
      campaign: {
        ...bpDraft,
        engine: "atlas",
        acquisition: "qehvi",
        batchSize: 3,
        candidatePoolLimit: 180,
      },
    });

    expect(atlasResult.recommendations.length).toBe(3);
    expect(atlasResult.recommendations[0]!.paretoImprovementScore).toBeDefined();
    expect(atlasResult.recommendations[0]!.feasibilityProbability).toBeGreaterThan(0);
    expect(atlasResult.recommendations[0]!.feasibilityProbability).toBeLessThanOrEqual(1);
  }, 60_000);

  it("detects isolated-python-package mode when edbo or atlas is installed in dedicated PYTHONPATH and never cross-imports", async () => {
    const baseProbe = trackBridge(new BoPythonBridge());
    const probeStatuses = await baseProbe.probeEngines();
    if (!probeStatuses.find((s) => s.engine === "edboplus")?.available) {
      // Skip only on bare hosts without Python + SciPy
      return;
    }

    const edboPkgDir = mkdtempSync(join(tmpdir(), "illuminate-edbo-isolated-"));
    const atlasPkgDir = mkdtempSync(join(tmpdir(), "illuminate-atlas-isolated-"));
    tempDirs.push(edboPkgDir, atlasPkgDir);

    // Stub `edbo` package asserting `atlas` is NOT loaded in sys.modules
    writeFileSync(
      join(edboPkgDir, "edbo.py"),
      [
        "import sys",
        "__version__ = '0.2.2-isolated-test'",
        "assert 'atlas' not in sys.modules, 'EDBO+ subprocess must never import atlas!'",
      ].join("\n"),
      "utf8",
    );

    // Stub `atlas` package asserting `edbo` is NOT loaded in sys.modules
    writeFileSync(
      join(atlasPkgDir, "atlas.py"),
      [
        "import sys",
        "__version__ = '0.4.1-isolated-test'",
        "assert 'edbo' not in sys.modules, 'Atlas subprocess must never import edbo!'",
      ].join("\n"),
      "utf8",
    );

    const edboBridge = trackBridge(
      new BoPythonBridge({
        extraPythonEnv: { PYTHONPATH: edboPkgDir },
      }),
    );
    const edboStatuses = await edboBridge.probeEngines();
    const edboStatus = edboStatuses.find((s) => s.engine === "edboplus")!;
    const atlasInEdboEnv = edboStatuses.find((s) => s.engine === "atlas")!;

    expect(edboStatus.executionMode).toBe("isolated-python-package");
    expect(edboStatus.packageVersion).toBe("0.2.2-isolated-test");
    // Atlas is NOT in edboPkgDir!
    expect(atlasInEdboEnv.executionMode).toBe("isolated-python-scipy-torch");

    const suzukiDraft = createSuzukiMiyauraBenchmarkCampaign("proj-pkg", "exp-pkg", "edboplus");
    const pkgRun = await edboBridge.runCampaign({
      ...suzukiDraft,
      engine: "edboplus",
      batchSize: 2,
      candidatePoolLimit: 120,
    });
    expect(pkgRun.modelDiagnostics.engineExecutionMode).toBe("isolated-python-package");
    expect(pkgRun.modelDiagnostics.engineNote).toContain("0.2.2-isolated-test");

    const atlasBridge = trackBridge(
      new BoPythonBridge({
        extraPythonEnv: { PYTHONPATH: atlasPkgDir },
      }),
    );
    const atlasStatuses = await atlasBridge.probeEngines();
    const atlasStatus = atlasStatuses.find((s) => s.engine === "atlas")!;
    expect(atlasStatus.executionMode).toBe("isolated-python-package");
    expect(atlasStatus.packageVersion).toBe("0.4.1-isolated-test");
  }, 60_000);

  it("falls back cleanly to deterministic TypeScript GP on missing Python executable, payload limit, or bridge disposal", async () => {
    const missingPyBridge = trackBridge(
      new BoPythonBridge({
        edboplusPythonPath: "Z:\\__nonexistent_edbo_venv__\\python.exe",
        atlasPythonPath: "Z:\\__nonexistent_atlas_venv__\\python.exe",
      }),
    );

    const statuses = await missingPyBridge.probeEngines();
    const edboStatus = statuses.find((s) => s.engine === "edboplus")!;
    expect(edboStatus.available).toBe(false);
    expect(edboStatus.executionMode).toBe("typescript-gp");

    const draft = createSuzukiMiyauraBenchmarkCampaign("proj-fallback", "exp-fb", "edboplus");
    const fallbackResult = await missingPyBridge.runCampaign({
      ...draft,
      engine: "edboplus",
      batchSize: 3,
    });

    expect(fallbackResult.modelDiagnostics.engineExecutionMode).toBe("typescript-gp");
    expect(fallbackResult.recommendations.length).toBe(3);
    expect(fallbackResult.warnings.some((w) => w.includes("安全回退"))).toBe(true);

    // Payload cap enforcement (< 256 bytes cap triggers clean fallback)
    const tinyCapBridge = trackBridge(
      new BoPythonBridge({
        maxPayloadBytes: 256,
      }),
    );
    const cappedFallback = await tinyCapBridge.runCampaign({
      ...draft,
      engine: "atlas",
      batchSize: 2,
    });
    expect(cappedFallback.modelDiagnostics.engineExecutionMode).toBe("typescript-gp");
    expect(cappedFallback.warnings.some((w) => w.includes("超过上限"))).toBe(true);

    // After dispose(), subprocess creation is blocked and falls back cleanly without throwing
    tinyCapBridge.dispose();
    const afterDisposeResult = await tinyCapBridge.runCampaign({
      ...draft,
      engine: "edboplus",
      batchSize: 2,
    });
    expect(afterDisposeResult.modelDiagnostics.engineExecutionMode).toBe("typescript-gp");
    expect(afterDisposeResult.recommendations.length).toBe(2);
  });
});
