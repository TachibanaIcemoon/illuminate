import { describe, expect, it } from "vitest";
import {
  CURATED_SCIENTIFIC_PIPELINES,
  canonicalizeForProvenance,
  computeDeterministicSha256Hex,
  findCuratedScientificPipeline,
  parsePipelineBindingReference,
  resolvePipelineExecutionOrder,
  runCuratedScientificPipeline,
  runScientificPipeline,
} from "./scientificPipelineRunner.js";

describe("scientificPipelineRunner", () => {
  it("computes exact FIPS 180-4 SHA-256 digests and key-order-invariant canonical JSON", () => {
    expect(computeDeterministicSha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(computeDeterministicSha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );

    const objA = {
      z: [1, -0, { beta: "x", alpha: 42 }],
      a: true,
      omitted: undefined,
      big: 12345678901234567890n,
    };
    const objB = {
      big: 12345678901234567890n,
      a: true,
      z: [1, 0, { alpha: 42, beta: "x" }],
    };

    expect(canonicalizeForProvenance(objA)).toBe(canonicalizeForProvenance(objB));
  });

  it("exposes 5 multi-step cross-domain curated pipeline templates with valid metadata", () => {
    expect(CURATED_SCIENTIFIC_PIPELINES).toHaveLength(5);

    const seenIds = new Set<string>();
    for (const tpl of CURATED_SCIENTIFIC_PIPELINES) {
      expect(tpl.id).toBe(tpl.pipelineId);
      expect(seenIds.has(tpl.id)).toBe(false);
      seenIds.add(tpl.id);

      expect(tpl.steps.length).toBeGreaterThanOrEqual(3);
      expect(new Set(tpl.domains).size).toBeGreaterThanOrEqual(2);
      expect(findCuratedScientificPipeline(tpl.id.toUpperCase())?.id).toBe(tpl.id);
    }
  });

  it("executes all 5 curated cross-domain scientific pipelines end-to-end without error", async () => {
    for (const template of CURATED_SCIENTIFIC_PIPELINES) {
      const result = await runScientificPipeline(template);

      expect(result.pipelineId).toBe(template.id);
      expect(result.steps).toHaveLength(template.steps.length);
      expect(result.executionOrder).toEqual(template.steps.map((s) => s.stepId));
      expect(result.domains.length).toBeGreaterThanOrEqual(2);
      expect(result.totalDurationMs).toBeGreaterThanOrEqual(0);
      expect(result.provenanceHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(result.finalOutput).toBeDefined();

      for (const step of result.steps) {
        expect(step.durationMs).toBeGreaterThanOrEqual(0);
        expect(step.resolvedArgs).toBeDefined();
        expect(step.output).toBeDefined();
        expect(step.stepProvenanceHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      }
    }
  }, 30_000);

  it("verifies Pipeline 1 (Synthesis Safety + Redox Stoichiometry + Calorimetry Runaway) cross-step physics", async () => {
    const run = await runCuratedScientificPipeline("synthesis-safety-redox-calorimetry");
    expect(run.domains).toEqual(["bio-manuscript", "cheminfo", "kinetics"]);

    const redoxOut = run.outputs.redoxStoichiometry as {
      balancedEquation: string;
      electronsTransferred: number;
      isChargeBalanced: boolean;
    };
    expect(redoxOut.isChargeBalanced).toBe(true);
    expect(redoxOut.electronsTransferred).toBe(5);
    expect(redoxOut.balancedEquation).toContain("5 Fe2+");

    const calResolvedArgs = run.stepInputs.calorimetryRunaway as [
      { synthesisCalorimetry: { exothermicHeatKJPerMol: number } },
    ];
    expect(calResolvedArgs[0].synthesisCalorimetry.exothermicHeatKJPerMol).toBeCloseTo(
      5 * 73.8,
      6,
    );

    const calOut = run.outputs.calorimetryRunaway as {
      deltaTAdK: number;
      hazardClass: number;
    };
    expect(calOut.deltaTAdK).toBeGreaterThan(15);
    expect([1, 2, 3, 4, 5]).toContain(calOut.hazardClass);
  });

  it("verifies Pipeline 2 (Photocatalyst Tauc + Mott-Schottky + Marcus PET) band-edge closure and SVGs", async () => {
    const run = await runCuratedScientificPipeline("photocatalyst-tauc-mott-marcus");
    expect(run.domains).toEqual(["spectroscopy", "electro-energy", "kinetics"]);
    expect(run.svgPreviews).toHaveLength(2);
    expect(run.svgPreviews[0]?.stepId).toBe("taucBandGap");
    expect(run.svgPreviews[0]?.svg.startsWith("<svg")).toBe(true);
    expect(run.svgPreviews[1]?.stepId).toBe("mottSchottkyBand");
    expect(run.svgPreviews[1]?.svg.startsWith("<svg")).toBe(true);

    const taucOut = run.outputs.taucBandGap as { bandGapEv: number };
    expect(taucOut.bandGapEv).toBeGreaterThan(2.4);
    expect(taucOut.bandGapEv).toBeLessThan(3.1);

    const msArgs = run.stepInputs.mottSchottkyBand as [{ bandGapEv: number }];
    expect(msArgs[0].bandGapEv).toBe(taucOut.bandGapEv);

    const marcusOut = run.outputs.marcusInterfacialEt as {
      rehmWeller: { deltaGPetEv: number; isThermodynamicallyFavorable: boolean };
      marcusEt: { kEtPerSec: number };
      bimolecularQuenching: { sternVolmerQuenchingYield: number | null };
    };
    expect(marcusOut.rehmWeller.isThermodynamicallyFavorable).toBe(true);
    expect(marcusOut.rehmWeller.deltaGPetEv).toBeLessThan(0);
    expect(marcusOut.marcusEt.kEtPerSec).toBeGreaterThan(0);
    expect(marcusOut.bimolecularQuenching.sternVolmerQuenchingYield).not.toBeNull();
  });

  it("verifies Pipeline 3 (Literature Repro + Meta-Analysis Forest SVG + Booktabs Table) synthesis", async () => {
    const run = await runCuratedScientificPipeline("literature-repro-meta-booktabs");
    expect(run.domains).toEqual(["literature-intel", "bio-manuscript"]);
    expect(run.svgPreviews).toHaveLength(1);
    expect(run.svgPreviews[0]?.stepId).toBe("randomEffectsMeta");
    expect(run.svgPreviews[0]?.svg).toContain("<svg");

    const reproOut = run.outputs.reproCorpusAudit as {
      paragraphCount: number;
      meanScore: number;
    };
    expect(reproOut.paragraphCount).toBe(4);
    expect(reproOut.meanScore).toBeGreaterThan(60);

    const tableOut = run.outputs.booktabsSummaryTable as {
      latex: string;
      wordHtml: string;
      markdown: string;
    };
    expect(tableOut.latex).toContain("\\toprule");
    expect(tableOut.latex).toContain("\\bottomrule");
    expect(tableOut.wordHtml).toContain("<table");
    expect(tableOut.markdown).toContain(String(reproOut.meanScore));
    expect(tableOut.markdown).toContain("Pooled Random-Effects (DL)");
  });

  it("verifies Pipeline 4 & Pipeline 5 cross-domain bindings (Electro CHE Volcano & Analytical ICP)", async () => {
    const electroRun = await runCuratedScientificPipeline("electro-reference-che-volcano");
    expect(electroRun.domains).toEqual(["electro-energy", "bio-manuscript"]);
    expect(electroRun.svgPreviews.some((p) => p.stepId === "oerCheVolcano")).toBe(true);

    const refOut = electroRun.outputs.referenceToRhe as { convertedPotentialV: number };
    expect(refOut.convertedPotentialV).toBeCloseTo(0.58 + 0.197 + 0.059159 * 13.6, 2);

    const faradayOut = electroRun.outputs.faradayBatchPlan as {
      durationMin: number;
      energetics: { averageCellVoltageV: number; totalEnergyWh: number } | null;
    };
    expect(faradayOut.durationMin).toBeGreaterThan(10);
    expect(faradayOut.energetics?.totalEnergyWh).toBeGreaterThan(0);

    const icpRun = await runCuratedScientificPipeline("analytical-replicates-calibration-icp");
    expect(icpRun.domains).toEqual(["chemometrics", "spectroscopy"]);

    const qcOut = icpRun.outputs.replicateOutlierQc as {
      grubbs: { isOutlier: boolean; suspectValue: number };
      cleanedParametric: { mean: number };
    };
    expect(qcOut.grubbs.isOutlier).toBe(true);
    expect(qcOut.grubbs.suspectValue).toBe(56920);
    expect(qcOut.cleanedParametric.mean).toBeCloseTo(48400, 4);

    const digestionOut = icpRun.outputs.icpCatalystLoading as {
      totalMetalWtPercent: number;
      analytes: Array<{ incorporationEfficiencyPercent: number | null }>;
    };
    expect(digestionOut.totalMetalWtPercent).toBeGreaterThan(4.7);
    expect(digestionOut.totalMetalWtPercent).toBeLessThan(5.1);
    expect(digestionOut.analytes[0]?.incorporationEfficiencyPercent).toBeGreaterThan(94);
  });

  it("topologically sorts out-of-order DAG steps using implicit $steps references and explicit dependsOn", async () => {
    const outOfOrderSpec = {
      pipelineId: "dag-out-of-order-test",
      input: {
        measuredV: 0.42,
      },
      steps: [
        {
          stepId: "downstreamUnitConvert",
          engineId: "unitDimensionalNormalizer",
          functionName: "convertScientificUnitDetailed",
          // Declared FIRST, implicitly depends on upstreamPotential via $steps AND explicitly on midJournalAbbrev!
          dependsOn: ["midJournalAbbrev"],
          args: ["$steps.upstreamPotential.result.convertedPotentialV", "eV", "kJ/mol"],
        },
        {
          stepId: "midJournalAbbrev",
          engineId: "journalAbbrevIso4",
          functionName: "abbreviateJournalIso4",
          dependsOn: ["upstreamPotential"],
          args: ["Journal of the American Chemical Society"],
        },
        {
          stepId: "upstreamPotential",
          engineId: "referenceElectrodeConverter",
          functionName: "convertReferencePotential",
          args: [
            {
              potentialV: "$input.measuredV",
              from: "Ag/AgCl_sat",
              to: "RHE",
              pH: 13.0,
              temperatureK: 298.15,
            },
          ],
        },
      ],
    };

    const plan = resolvePipelineExecutionOrder(outOfOrderSpec.steps);
    expect(plan.map((n) => n.spec.stepId)).toEqual([
      "upstreamPotential",
      "midJournalAbbrev",
      "downstreamUnitConvert",
    ]);

    const run = await runScientificPipeline(outOfOrderSpec);
    expect(run.executionOrder).toEqual([
      "upstreamPotential",
      "midJournalAbbrev",
      "downstreamUnitConvert",
    ]);
    const refOut = run.outputs.upstreamPotential as { convertedPotentialV: number };
    const unitResult = run.finalOutput as { convertedValue: number };
    expect(unitResult.convertedValue).toBeCloseTo(refOut.convertedPotentialV * 96.485332, 2);
  });

  it("supports safe fallbacks, built-in transform chains, custom transforms, and onError fallback hooks", async () => {
    const run = await runScientificPipeline({
      pipelineId: "binding-hooks-test",
      input: {
        potentialsMv: [420, 580, 620],
        badNumberText: "not-a-number",
      },
      transforms: {
        clampPh: (val) => Math.min(14, Math.max(0, Number(val))),
      },
      steps: [
        {
          stepId: "refStep",
          engineId: "referenceElectrodeConverter",
          functionName: "convertReferencePotential",
          args: [
            {
              // Negative index [-1] -> 620 mV -> mvToV -> 0.62 V
              potentialV: {
                $ref: "$input.potentialsMv[-1]",
                transform: ["mvToV", "round4"],
              },
              from: "Ag/AgCl_sat",
              to: "RHE",
              // Missing path uses fallback 13.0, while badNumberText uses onError: "fallback"
              pH: {
                $ref: "$input.badNumberText",
                transform: ["toNumber", "clampPh"],
                fallback: 13.0,
                onError: "fallback",
              },
              temperatureK: {
                $ref: "$input.missingTempC",
                transform: "celsiusToKelvin",
                fallback: 298.15,
              },
            },
          ],
        },
        {
          stepId: "unitFromRhe",
          engineId: "unitDimensionalNormalizer",
          functionName: "convertScientificUnitDetailed",
          // Shorthand `$steps.refStep.convertedPotentialV` (without `.result`) + inline function transform
          args: [
            {
              $ref: "$steps.refStep.convertedPotentialV",
              transform: (v: unknown) => Number(v) * 2,
            },
            "eV",
            "kJ/mol",
          ],
        },
      ],
    });

    const refArgs = run.stepInputs.refStep as [
      { potentialV: number; pH: number; temperatureK: number },
    ];
    expect(refArgs[0].potentialV).toBe(0.62);
    expect(refArgs[0].pH).toBe(13.0);
    expect(refArgs[0].temperatureK).toBe(298.15);

    const refOut = run.outputs.refStep as { convertedPotentialV: number };
    const unitArgs = run.stepInputs.unitFromRhe as [number, string, string];
    expect(unitArgs[0]).toBeCloseTo(refOut.convertedPotentialV * 2, 8);
  });

  it("produces deterministic provenance hashes across repeated runs and mutates on input change", async () => {
    const runA = await runCuratedScientificPipeline("electro-reference-che-volcano", {
      pH: 13.6,
      measuredPotentialV: 0.58,
    });
    const runB = await runCuratedScientificPipeline("electro-reference-che-volcano", {
      measuredPotentialV: 0.58,
      pH: 13.6,
    });
    const runChanged = await runCuratedScientificPipeline("electro-reference-che-volcano", {
      measuredPotentialV: 0.52,
      pH: 13.6,
    });

    expect(runA.provenanceHash).toBe(runB.provenanceHash);
    expect(runA.provenanceHash).not.toBe(runChanged.provenanceHash);
  });

  it("rejects DAG cycles, unknown upstream steps, unknown engines, and unsafe prototype paths", async () => {
    expect(() =>
      resolvePipelineExecutionOrder([
        {
          stepId: "stepA",
          engineId: "casRegistryValidator",
          args: ["$steps.stepB.result"],
        },
        {
          stepId: "stepB",
          engineId: "casRegistryValidator",
          args: ["$steps.stepA.result"],
        },
      ]),
    ).toThrow(/Cyclic dependency/i);

    expect(() =>
      resolvePipelineExecutionOrder([
        {
          stepId: "selfCycle",
          engineId: "casRegistryValidator",
          dependsOn: ["selfCycle"],
          args: ["50-78-2"],
        },
      ]),
    ).toThrow(/self-dependency/i);

    expect(() =>
      resolvePipelineExecutionOrder([
        {
          stepId: "orphan",
          engineId: "casRegistryValidator",
          args: ["$steps.nonExistent.result"],
        },
      ]),
    ).toThrow(/unknown upstream step/i);

    expect(() => parsePipelineBindingReference("$input.__proto__.polluted")).toThrow(
      /Unsafe prototype property/i,
    );

    await expect(
      runScientificPipeline({
        steps: [
          {
            stepId: "badEngine",
            engineId: "definitelyNotARealEngine123",
            args: [],
          },
        ],
      }),
    ).rejects.toThrow(/unknown scientific engine/i);
  });
});
