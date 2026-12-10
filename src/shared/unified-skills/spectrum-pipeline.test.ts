import { describe, expect, it } from "vitest";
import { analyzeHplc } from "../hplc/analysis.js";
import { applyPhotoreactionPreset } from "../hplc/photoreaction-presets.js";
import { defaultHplcConfig, type HplcBatch, type HplcReport } from "../hplc/types.js";
import {
  computeBaseline,
  convertHplcBatchToSpectrumPayload,
  convertInstrumentFile,
  createDad2DBenchmarkCsv,
  deconvolveOverlappingPeak,
  fitCalibrationModel,
  getBuiltinSpectrumBenchmarks,
  parseInstrumentFile,
  processChromatogramRun,
  recognizeInstrumentFormat,
  runUnifiedSpectrumPipeline,
  SPECTRUM_PIPELINE_STAGES,
} from "./spectrum-pipeline.js";

describe("Unified Spectrum 11-Stage Pipeline (OpenReadout + MOCCA2)", () => {
  it("recognizes and parses Agilent, Waters, Shimadzu, Chromeleon, JCAMP-DX, ANDI-NetCDF, and 2D DAD formats", () => {
    // 1. Agilent ChemStation CSV
    const agilentCsv = [
      "# Agilent ChemStation DAD1 A, Sig=254,4 Ref=360,100",
      "# Data File: C:\\CHEM32\\1\\DATA\\RUN01.D\\DAD1A.CSV",
      "# Sample Name: AG-SAMPLE-01",
      "Time (min),Intensity (mAU)",
      "0.00,1.2",
      "0.50,1.4",
      "1.00,45.8",
      "1.50,1.5",
    ].join("\n");
    expect(recognizeInstrumentFormat(agilentCsv, "DAD1A.CSV").vendorFormat).toBe("agilent_ch_csv");
    const agilentParsed = parseInstrumentFile({ fileName: "DAD1A.CSV", content: agilentCsv });
    expect(agilentParsed.sampleName).toBe("AG-SAMPLE-01");
    expect(agilentParsed.wavelengthNm).toBe(254);
    expect(agilentParsed.timeMin).toEqual([0, 0.5, 1, 1.5]);

    // 2. Waters Empower .arw
    const watersArw = [
      '"Empower 3 Export"',
      '"SampleName"\t"WATERS-EXP-02"',
      '"Channel"\t"PDA 280 nm"',
      '"Minutes"\t"AU"',
      "0.00\t0.0012",
      "1.00\t0.1840",
      "2.00\t0.0015",
      "3.00\t0.0014",
    ].join("\n");
    expect(recognizeInstrumentFormat(watersArw, "run02.arw").vendorFormat).toBe("waters_empower_ascii");
    const watersParsed = parseInstrumentFile({ fileName: "run02.arw", content: watersArw });
    expect(watersParsed.sampleName).toBe("WATERS-EXP-02");
    expect(watersParsed.yUnit).toBe("AU");
    expect(watersParsed.rawIntensity[1]).toBeCloseTo(0.184, 5);

    // 3. Shimadzu LabSolutions .lcd ASCII
    const shimadzuTxt = [
      "[Header]",
      "Sample Name\tSHIM-RXN-03",
      "[Chromatogram]",
      "Interval(msec)\t1000",
      "R.Time\tIntensity",
      "0.00\t120",
      "0.80\t9850",
      "1.60\t135",
      "2.40\t128",
    ].join("\n");
    expect(recognizeInstrumentFormat(shimadzuTxt, "shim.txt").vendorFormat).toBe("shimadzu_ascii");
    const shimParsed = parseInstrumentFile({ fileName: "shim.txt", content: shimadzuTxt });
    expect(shimParsed.sampleName).toBe("SHIM-RXN-03");
    expect(shimParsed.rawIntensity[1]).toBe(9850);

    // 4. Thermo Chromeleon .txt (3-column Time / Step / Value)
    const chromeleonTxt = [
      "Chromeleon 7.3 Chromatogram Report",
      "Sample Name:\tTHERMO-QC-04",
      "Chromatogram Data:",
      "Time (min)\tStep (s)\tValue (mAU)",
      "0.000\t0.20\t0.42",
      "1.200\t0.20\t126.5",
      "2.400\t0.20\t0.51",
      "3.600\t0.20\t0.48",
    ].join("\n");
    expect(recognizeInstrumentFormat(chromeleonTxt, "thermo.txt").vendorFormat).toBe("thermo_chromeleon_txt");
    const thermoParsed = parseInstrumentFile({ fileName: "thermo.txt", content: chromeleonTxt });
    expect(thermoParsed.rawIntensity[1]).toBeCloseTo(126.5, 4);

    // 5. JCAMP-DX (.jdx)
    const jcamp = [
      "##TITLE=JCAMP-CHROM-05",
      "##JCAMP-DX=5.01",
      "##DATA TYPE=HPLC CHROMATOGRAM",
      "##XUNITS=MIN",
      "##YUNITS=mAU",
      "##XFACTOR=1.0",
      "##YFACTOR=0.1",
      "##XYPOINTS=(XY..XY)",
      "0.0, 10; 1.0, 850; 2.0, 15; 3.0, 12",
      "##END=",
    ].join("\n");
    expect(recognizeInstrumentFormat(jcamp, "test.jdx").vendorFormat).toBe("jcamp_dx");
    const jcampParsed = parseInstrumentFile({ fileName: "test.jdx", content: jcamp });
    expect(jcampParsed.sampleName).toBe("JCAMP-CHROM-05");
    expect(jcampParsed.rawIntensity[1]).toBeCloseTo(85, 5);

    // 6. ANDI / NetCDF AIA ASCII dump
    const andiAscii = [
      "netcdf sample06 {",
      "variables:",
      '  sample_name = "ANDI-AIA-06" ;',
      '  detector_unit = "mAU" ;',
      "  actual_sampling_interval = 30 ;",
      "  actual_delay_time = 0 ;",
      "data:",
      "  ordinate_values = 1.1, 52.4, 3.2, 1.0 ;",
      "}",
    ].join("\n");
    expect(recognizeInstrumentFormat(andiAscii, "sample06.cdf.txt").vendorFormat).toBe("andi_netcdf_ascii");
    const andiParsed = parseInstrumentFile({ fileName: "sample06.cdf.txt", content: andiAscii });
    expect(andiParsed.sampleName).toBe("ANDI-AIA-06");
    expect(andiParsed.timeMin).toEqual([0, 0.5, 1, 1.5]);

    // 7. 2D DAD Multi-Wavelength CSV + Format Converter (JSON & CSV)
    const dadCsv = createDad2DBenchmarkCsv({ coElutingImpurity: true });
    const dadRec = recognizeInstrumentFormat(dadCsv, "dad2d.csv");
    expect(dadRec.vendorFormat).toBe("dad_2d_csv");
    expect(dadRec.modality).toBe("hplc-dad");

    const asJson = convertInstrumentFile({ fileName: "dad2d.csv", content: dadCsv }, "json");
    const decoded = JSON.parse(asJson.serialized) as { schema: string; dad2d: { wavelengthsNm: number[] } };
    expect(decoded.schema).toBe("openreadout.normalized.v1");
    expect(decoded.dad2d.wavelengthsNm.length).toBeGreaterThanOrEqual(8);

    const asCsv = convertInstrumentFile({ fileName: "thermo.txt", content: chromeleonTxt }, "csv");
    expect(asCsv.serialized).toContain("# VendorFormat: thermo_chromeleon_txt");
    expect(asCsv.serialized).toContain("1.20000,126.500000");
  });

  it("accurately removes curved baseline drift with AsLS and SNIP without eroding peak height", () => {
    const n = 301;
    const times = Array.from({ length: n }, (_, i) => i * 0.02); // 0..6 min
    const trueBaseline = times.map((t) => 15 + 4.5 * t + 8 * Math.sin(t * 0.5));
    const truePeaks = times.map(
      (t) =>
        180 * Math.exp(-0.5 * ((t - 1.8) / 0.06) ** 2) +
        240 * Math.exp(-0.5 * ((t - 4.1) / 0.075) ** 2),
    );
    const composite = times.map((_, i) => trueBaseline[i] + truePeaks[i]);

    const aslsBase = computeBaseline(composite, "asls", { aslsLambda: 1e5, aslsAsymmetry: 0.005 });
    const snipBase = computeBaseline(composite, "snip", { snipHalfWindow: 26 });

    // At peak apices (t=1.8 -> idx 90, t=4.1 -> idx 205), estimated baselines must match trueBaseline closely
    expect(Math.abs(aslsBase[90] - trueBaseline[90])).toBeLessThan(3.5);
    expect(Math.abs(aslsBase[205] - trueBaseline[205])).toBeLessThan(3.5);
    expect(Math.abs(snipBase[90] - trueBaseline[90])).toBeLessThan(5.0);
    expect(Math.abs(snipBase[205] - trueBaseline[205])).toBeLessThan(5.0);
  });

  it("distinguishes pure vs co-eluting peaks via 2D DAD cosine spectral purity analysis", () => {
    const dadCsv = createDad2DBenchmarkCsv({ coElutingImpurity: true });
    const parsed = parseInstrumentFile({
      sampleId: "DAD-PURITY-TEST",
      fileName: "Photoreduction_DAD.csv",
      content: dadCsv,
    });
    const processed = processChromatogramRun(parsed, {
      baselineMethod: "asls",
      peakDetectionOptions: { dadPurityThreshold: 0.985 },
    });

    // Peak near 2.00 min (pure benzhydrol) and 2.98 min (pure benzophenone) must be pure (>= 0.99)
    const purePeak1 = processed.peaks.find((p) => Math.abs(p.retentionTimeMin - 2.0) < 0.12);
    const purePeak2 = processed.peaks.find((p) => Math.abs(p.retentionTimeMin - 2.98) < 0.12);
    // Co-eluting peak around 4.34-4.50 min (two distinct UV chromophores 244 nm vs 308 nm) must be flagged impure (< 0.985)
    const coElutingPeak = processed.peaks.find((p) => p.retentionTimeMin > 4.1 && p.retentionTimeMin < 4.7);

    expect(purePeak1).toBeDefined();
    expect(purePeak1!.peakPurityIndex).toBeGreaterThan(0.99);
    expect(purePeak1!.peakPurityPure).toBe(true);

    expect(purePeak2).toBeDefined();
    expect(purePeak2!.peakPurityIndex).toBeGreaterThan(0.99);
    expect(purePeak2!.peakPurityPure).toBe(true);

    expect(coElutingPeak).toBeDefined();
    expect(coElutingPeak!.peakPurityIndex).toBeLessThan(0.985);
    expect(coElutingPeak!.peakPurityPure).toBe(false);
  });

  it("deconvolves overlapping Gaussian and EMG doublets accurately", () => {
    const dt = 0.01;
    const timeMin = Array.from({ length: 201 }, (_, i) => Number((3.5 + i * dt).toFixed(4))); // 3.5..5.5 min
    // Overlapping doublet: Component 1 at 4.32 min (A=120, sigma=0.07) + Component 2 at 4.49 min (A=85, sigma=0.07)
    const area1True = 120 * 0.07 * Math.sqrt(2 * Math.PI);
    const area2True = 85 * 0.07 * Math.sqrt(2 * Math.PI);
    const expectedShare1 = (area1True / (area1True + area2True)) * 100;

    const signal = timeMin.map(
      (t) =>
        120 * Math.exp(-0.5 * ((t - 4.32) / 0.07) ** 2) +
        85 * Math.exp(-0.5 * ((t - 4.49) / 0.07) ** 2),
    );

    const gaussResult = deconvolveOverlappingPeak(timeMin, signal, {
      startMin: 4.0,
      endMin: 4.9,
      model: "gaussian",
      componentCount: 2,
    });

    expect(gaussResult.rSquared).toBeGreaterThan(0.995);
    expect(gaussResult.components).toHaveLength(2);
    expect(gaussResult.components[0].center).toBeCloseTo(4.32, 1);
    expect(gaussResult.components[1].center).toBeCloseTo(4.49, 1);
    expect(
      gaussResult.components[0].relativeSharePct + gaussResult.components[1].relativeSharePct,
    ).toBeCloseTo(100, 1);
    expect(Math.abs(gaussResult.components[0].relativeSharePct - expectedShare1)).toBeLessThan(4);

    // Also verify EMG deconvolution runs and fits skewed overlapping peaks cleanly
    const emgResult = deconvolveOverlappingPeak(timeMin, signal, {
      startMin: 4.0,
      endMin: 4.9,
      model: "emg",
      componentCount: 2,
    });
    expect(emgResult.rSquared).toBeGreaterThan(0.99);
    expect(emgResult.components[0].tau).toBeDefined();
  });

  it("supports manual integration boundary overrides and recalculates peak area", () => {
    const benchmarks = getBuiltinSpectrumBenchmarks();
    const dadBench = benchmarks.find((b) => b.id === "dad-2d-photoreduction-coelution")!;
    const parsed = parseInstrumentFile(dadBench.files[0]);

    const autoProcessed = processChromatogramRun(parsed, { baselineMethod: "asls" });
    const firstPeak = autoProcessed.peaks[0];
    expect(firstPeak.manualIntegration).toBeUndefined();

    // Narrow manual integration window around apex reduces integrated area and marks manualIntegration: true
    const narrowStart = Number((firstPeak.retentionTimeMin - 0.05).toFixed(3));
    const narrowEnd = Number((firstPeak.retentionTimeMin + 0.05).toFixed(3));
    const manualProcessed = processChromatogramRun(parsed, {
      baselineMethod: "asls",
      manualOverrides: [
        {
          peakId: firstPeak.peakId,
          startMin: narrowStart,
          endMin: narrowEnd,
          compoundName: "Benzhydrol-Manual",
          compoundRole: "product",
        },
      ],
    });

    const updatedPeak = manualProcessed.peaks.find((p) => p.peakId === firstPeak.peakId)!;
    expect(updatedPeak.manualIntegration).toBe(true);
    expect(updatedPeak.startMin).toBeCloseTo(narrowStart, 3);
    expect(updatedPeak.endMin).toBeCloseTo(narrowEnd, 3);
    expect(updatedPeak.compoundName).toBe("Benzhydrol-Manual");
    expect(updatedPeak.area).toBeLessThan(firstPeak.area);
    expect(updatedPeak.area).toBeGreaterThan(0);
  });

  it("executes full 11-stage pipeline with external & internal standard calibration and outlier detection", () => {
    // 1. External & weighted calibration fit check
    const extCal = fitCalibrationModel({
      analyteName: "DFF",
      mode: "external_standard",
      retentionTimeTargetMin: 4.85,
      unit: "mmol/L",
      weighting: "1/x",
      points: [
        { concentration: 0.1, response: 121.0 },
        { concentration: 0.5, response: 598.5 },
        { concentration: 1.0, response: 1204.2 },
        { concentration: 2.5, response: 3008.0 },
      ],
    });
    expect(extCal.rSquared).toBeGreaterThan(0.999);
    expect(extCal.lodMgMl).toBeGreaterThan(0);
    expect(extCal.loqMgMl).toBeGreaterThan(extCal.lodMgMl!);

    // 2. Internal standard Suzuki coupling pipeline run
    const suzukiBench = getBuiltinSpectrumBenchmarks().find(
      (b) => b.id === "shimadzu-suzuki-internal-standard",
    )!;
    const suzukiOut = runUnifiedSpectrumPipeline({
      projectId: "proj-suzuki",
      experimentId: "exp-01",
      title: "Suzuki Internal Standard Quantification",
      files: suzukiBench.files,
      calibrations: suzukiBench.calibrations,
      reactionContext: suzukiBench.reactionContext,
    });

    expect(suzukiOut.payload.pipelineCompletedStages).toEqual([...SPECTRUM_PIPELINE_STAGES]);
    expect(suzukiOut.payload.samples).toHaveLength(1);
    const suzukiSample = suzukiOut.payload.samples[0];
    expect(suzukiSample.metrics.conversionPct).toBeGreaterThan(20);
    expect(suzukiSample.metrics.yieldPct).toBeGreaterThan(40);
    expect(suzukiOut.reportMarkdown).toContain("Suzuki Internal Standard Quantification");

    // 3. Replicate group RSD% & Grubbs outlier detection
    const watersBench = getBuiltinSpectrumBenchmarks().find((b) => b.id === "waters-hmf-dff-oxidation")!;
    // Create 4 replicates in group "REP-A": three consistent + one extreme outlier
    const baseFile = watersBench.files[1];
    const outlierFile = {
      ...watersBench.files[0],
      sampleId: "REP-A-4",
      sampleName: "REP-A-4",
      replicateGroup: "REP-A",
    };
    const repFiles = [1, 2, 3].map((idx) => ({
      ...baseFile,
      sampleId: `REP-A-${idx}`,
      sampleName: `REP-A-${idx}`,
      replicateGroup: "REP-A",
    }));

    const repOut = runUnifiedSpectrumPipeline({
      projectId: "proj-hmf",
      files: [...repFiles, outlierFile],
      calibrations: watersBench.calibrations,
      reactionContext: watersBench.reactionContext,
      outlierZThreshold: 1.45,
    });

    expect(repOut.replicateSummaries).toHaveLength(1);
    expect(repOut.replicateSummaries[0].groupName).toBe("REP-A");
    const flagged = repOut.payload.samples.find((s) => s.sampleId === "REP-A-4")!;
    expect(flagged.isOutlier).toBe(true);
    expect(repOut.payload.batchSummary.outlierCount).toBe(1);
  });

  it("converts existing HplcBatch records with verified photoreduction presets into SpectrumQuantPayload with zero data loss", () => {
    const reports: HplcReport[] = [
      {
        id: "rep-1",
        fileID: "file-1",
        path: "329A-A1.pdf",
        format: "area-percent",
        sampleName: "329A-A1",
        mismatched: false,
        peaks: [
          { id: "p1", number: 1, retentionMin: 2.002, area: 1450.5, areaPercent: 76.2, widthMin: 0.082 },
          { id: "p2", number: 2, retentionMin: 2.981, area: 265.2, areaPercent: 13.9, widthMin: 0.088 },
          { id: "p3", number: 3, retentionMin: 5.833, area: 188.4, areaPercent: 9.9, widthMin: 0.11 },
        ],
      },
      {
        id: "rep-2",
        fileID: "file-2",
        path: "329A-B1.pdf",
        format: "area-percent",
        sampleName: "329A-B1",
        mismatched: false,
        peaks: [
          { id: "p4", number: 1, retentionMin: 2.001, area: 980.0, areaPercent: 52.1, widthMin: 0.081 },
          { id: "p5", number: 2, retentionMin: 2.983, area: 720.0, areaPercent: 38.3, widthMin: 0.089 },
          { id: "p6", number: 3, retentionMin: 5.835, area: 181.0, areaPercent: 9.6, widthMin: 0.112 },
        ],
      },
    ];

    const draftBatch: HplcBatch = {
      schema: 1,
      id: "batch-photo-2025",
      name: "2025 光还原实验批次",
      createdAt: "2026-12-10T06:00:00.000Z",
      revision: 1,
      files: [],
      reports,
      curves: [],
      references: [],
      config: defaultHplcConfig(),
      importWarnings: [],
      analysis: { results: [], warnings: [] },
      audit: [],
    };

    applyPhotoreactionPreset(draftBatch);
    draftBatch.analysis = analyzeHplc(draftBatch.reports, draftBatch.curves, draftBatch.config);

    const payload = convertHplcBatchToSpectrumPayload(draftBatch, "project-photo", "exp-photo-1", {
      "329A-A1": { light_intensity_pct: 50, time_min: 120 },
      "329A-B1": { light_intensity_pct: 30, time_min: 60 },
    });

    expect(payload.linkedHplcBatchId).toBe("batch-photo-2025");
    expect(payload.projectId).toBe("project-photo");
    expect(payload.experimentId).toBe("exp-photo-1");
    expect(payload.calibrations).toHaveLength(3);
    expect(payload.samples).toHaveLength(2);
    expect(payload.batchSummary.quantifiedCount).toBe(2);
    expect(payload.batchSummary.bestSampleId).toBe("329A-A1");
    expect(payload.samples[0].metrics.yieldPct).toBeGreaterThan(60);
    expect(payload.samples[0].metrics.conversionPct).toBeGreaterThan(70);
    expect(payload.samples[0].conditionValues).toEqual({ light_intensity_pct: 50, time_min: 120 });
  });

  it("reconstructs Shimadzu single-column Interval(msec) traces and supports rolling_minimum & linear baselines", () => {
    const singleColShimadzu = [
      "[Header]",
      "Sample Name\tSHIM-SINGLE-COL",
      "[LC Chromatogram(Detector A-Ch1)]",
      "Interval(msec)\t3000",
      "Start Time(min)\t0.0",
      "10.0",
      "10.5",
      "240.0",
      "11.0",
      "11.5",
    ].join("\n");

    const parsed = parseInstrumentFile({
      fileName: "single_col.lcd.txt",
      content: singleColShimadzu,
    });
    expect(parsed.vendorFormat).toBe("shimadzu_ascii");
    // 3000 msec = 0.05 min spacing
    expect(parsed.timeMin[2]).toBeCloseTo(0.1, 5);
    expect(parsed.rawIntensity[2]).toBe(240);

    const rollingBase = computeBaseline(parsed.rawIntensity, "rolling_minimum", {
      rollingWindowPoints: 2,
    });
    const linearBase = computeBaseline(parsed.rawIntensity, "linear");
    expect(rollingBase[2]).toBeLessThan(20);
    expect(linearBase[2]).toBeCloseTo(10.75, 1);
  });
});
