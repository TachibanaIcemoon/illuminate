import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { clearUnifiedDataMemoryCache, unifiedDataClient } from "../../../core/data/unifiedDataClient";
import { skillRegistry, skillRuntime } from "../../../core/skills";
import { HplcModuleWorkspace } from "../../../renderer/modules/data/hplc";
import { SpectrumModuleWorkspace } from "../../../renderer/modules/data/spectrum";
import { SPECTRUM_SUBPAGE_IDS } from "../../../shared/unified-skills/types";
import {
  SpectrumUnifiedWorkspace,
  executeSpectrumSkill,
  registerSpectrumSkill,
  spectrumManifest,
} from "./index";

afterEach(() => {
  if ("window" in globalThis) {
    delete (globalThis as Record<string, unknown>).window;
  }
});

describe("Unified Spectrum Skill (Manifest, Executor, 8-Subpage UI & HPLC Shim)", () => {
  it("registers spectrumManifest with exact 8 Level-3 subpages and hidden /hplc aliases", () => {
    registerSpectrumSkill();
    const registered = skillRegistry.get("spectrum");
    expect(registered).toBeDefined();
    expect(registered?.route).toBe("/spectrum");
    expect(registered?.workspace).toBe("spectroscopy");
    expect(registered?.defaultSubpage).toBe("overview");
    expect(registered?.commands).toEqual(["/spectrum"]);
    expect(registered?.children.map((c) => c.id)).toEqual([...SPECTRUM_SUBPAGE_IDS]);
    expect(registered?.hiddenAliases).toEqual([
      expect.objectContaining({ alias: "/hplc", targetSubpage: "hplc-analysis" }),
      expect.objectContaining({ alias: "hplc", targetSubpage: "hplc-analysis" }),
    ]);
  });

  it("executes run_pipeline, convert_vendor_file, deconvolve_peak, and quantify_for_optimization via SkillRuntime", async () => {
    clearUnifiedDataMemoryCache();
    registerSpectrumSkill();

    const ctx = {
      projectId: "proj-spectrum-test",
      experimentId: "exp-spec-01",
      callerId: "experiment",
    };

    // 1. convert_vendor_file
    const shimadzuRaw = [
      "[Header]",
      "Sample Name\tSHIM-CONV-01",
      "[Chromatogram]",
      "R.Time\tIntensity",
      "0.0\t12.0",
      "1.0\t18.0",
      "2.0\t460.0",
      "3.0\t20.0",
      "4.0\t14.0",
    ].join("\n");

    const convRes = await skillRuntime.execute(
      "spectrum",
      "convert_vendor_file",
      {
        fileName: "shim01.txt",
        content: shimadzuRaw,
        targetFormat: "json",
        persist: false,
      },
      ctx,
    );
    expect(convRes.success).toBe(true);
    expect(convRes.provenance[0]?.engine).toBe("openreadout-multivendor-converter");

    // 2. deconvolve_peak
    const deconvRes = await skillRuntime.execute(
      "spectrum",
      "deconvolve_peak",
      {
        benchmarkId: "dad-2d-photoreduction-coelution",
        startMin: 4.1,
        endMin: 4.75,
        model: "gaussian",
        componentCount: 2,
        persist: false,
      },
      ctx,
    );
    expect(deconvRes.success).toBe(true);

    // 3. run_pipeline & persist to Unified Project Store
    const pipeRes = await executeSpectrumSkill(
      "run_pipeline",
      {
        benchmarkId: "agilent-photoreduction-batch",
        baselineMethod: "asls",
        persist: true,
      },
      ctx,
    );
    expect(pipeRes.success).toBe(true);
    expect(pipeRes.data.samples.length).toBe(4);
    expect(pipeRes.data.batchSummary.bestYieldPct).toBeGreaterThan(50);

    // 4. quantify_for_optimization reads persisted SpectrumQuantPayload without re-uploading files
    const optRes = await executeSpectrumSkill("quantify_for_optimization", {}, ctx);
    expect(optRes.success).toBe(true);
    expect(optRes.data.spectrumResultId).toBe(pipeRes.data.spectrumResultId);

    const snap = await unifiedDataClient.loadProjectSnapshot("proj-spectrum-test");
    expect(snap.spectrumResults.some((r) => r.spectrumResultId === pipeRes.data.spectrumResultId)).toBe(
      true,
    );
  });

  it("renders all 8 Level-3 subpages and module wrappers cleanly in SSR", () => {
    Object.defineProperty(globalThis, "window", {
      value: {
        location: { hostname: "localhost", search: "", href: "http://localhost/" },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => true,
      },
      configurable: true,
      writable: true,
    });

    for (const subpageId of SPECTRUM_SUBPAGE_IDS) {
      const html = renderToStaticMarkup(
        createElement(SpectrumUnifiedWorkspace, {
          projectId: "proj-ssr",
          subpage: subpageId,
        }),
      );
      expect(html).toContain("spec-unified-workspace");
      expect(html.length).toBeGreaterThan(400);
    }

    const modHtml = renderToStaticMarkup(
      createElement(SpectrumModuleWorkspace, { projectID: "proj-ssr" }),
    );
    expect(modHtml).toContain("Spectrum");

    const shimHtml = renderToStaticMarkup(
      createElement(HplcModuleWorkspace, { projectID: "proj-ssr" }),
    );
    expect(shimHtml).toContain("Spectrum");
    expect(spectrumManifest.children).toHaveLength(8);
  });
});
