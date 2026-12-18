import { describe, expect, it } from "vitest";
import {
  FEATURED_SCIENTIFIC_PRESETS,
  invokeScientificSuiteEngine,
  type InvokeScientificEngineResponse,
} from "./scientificEngineCatalog.js";
import {
  CSV_SUMMARY_HEADERS,
  canonicalizeForJsonReceipt,
  computeDeterministicSha256,
  escapeLatexBooktabsText,
  extractStandaloneSvgArtifacts,
  formatEngineRunCsvSummary,
  formatEngineRunLatexAppendix,
  formatEngineRunMarkdownReport,
  type MultiStepPipelineReportInput,
} from "./scientificReportExporter.js";

/**
 * Strict RFC-4180 CSV state-machine parser used to verify rectangular field counts,
 * CRLF record boundaries, and quoted multiline / embedded-quote round-tripping.
 */
function parseStrictRfc4180Csv(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;
  let i = 0;

  while (i < csvText.length) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          currentField += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      currentField += ch;
      i++;
      continue;
    }

    if (ch === '"' && currentField.length === 0) {
      inQuotes = true;
      i++;
      continue;
    }
    if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
      i++;
      continue;
    }
    if (ch === "\r" && csvText[i + 1] === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      i += 2;
      continue;
    }
    if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
      i++;
      continue;
    }
    currentField += ch;
    i++;
  }

  if (inQuotes) {
    throw new Error("Unterminated double-quoted field in CSV.");
  }
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }
  return rows;
}

/**
 * Verifies balanced unescaped `{` and `}` braces across a LaTeX snippet.
 */
function computeLatexBraceBalance(latex: string): { finalDepth: number; minDepth: number } {
  let depth = 0;
  let minDepth = 0;
  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i]!;
    if (ch === "\\") {
      // Skip escaped character (e.g. `\{` or `\}` or `\\`)
      i++;
      continue;
    }
    if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth < minDepth) minDepth = depth;
    }
  }
  return { finalDepth: depth, minDepth };
}

/**
 * Splits a LaTeX tabular row by unescaped `&` column separators.
 */
function splitUnescapedAmpersands(rowLine: string): string[] {
  const cells: string[] = [];
  let buf = "";
  for (let i = 0; i < rowLine.length; i++) {
    const ch = rowLine[i]!;
    if (ch === "\\" && i + 1 < rowLine.length) {
      buf += ch + rowLine[i + 1]!;
      i++;
      continue;
    }
    if (ch === "&") {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

describe("scientificReportExporter (deterministic ELN, LaTeX booktabs, RFC-4180 CSV & SVG exporter)", () => {
  it("1. matches NIST FIPS 180-4 SHA-256 test vectors and canonicalizes bigint/non-finite/key-order deterministically", () => {
    expect(computeDeterministicSha256("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(computeDeterministicSha256("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(
      computeDeterministicSha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    ).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");

    const objA = {
      zeta: 12n,
      alpha: -0,
      nested: { b: Number.NaN, a: Number.POSITIVE_INFINITY },
    };
    const objB = {
      nested: { a: Number.POSITIVE_INFINITY, b: Number.NaN },
      alpha: 0,
      zeta: 12n,
    };

    const jsonA = JSON.stringify(canonicalizeForJsonReceipt(objA));
    const jsonB = JSON.stringify(canonicalizeForJsonReceipt(objB));
    expect(jsonA).toBe(jsonB);
    expect(JSON.parse(jsonA)).toEqual({
      alpha: 0,
      nested: { a: "Infinity", b: "NaN" },
      zeta: "12",
    });
  });

  it("2. formats a structured ELN Markdown report with parseable JSON receipt for real Marcus photoredox execution", async () => {
    const marcusPreset = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.presetId === "kin-marcus")!;
    const response = await invokeScientificSuiteEngine({
      engineId: marcusPreset.engineId,
      functionName: marcusPreset.functionName,
      args: marcusPreset.args,
    });

    const md1 = formatEngineRunMarkdownReport(response, {
      args: marcusPreset.args,
      experimentId: "ELN-2026-MARCUS-01",
      operator: "Dr. Lin",
      recordedAtIso: "2026-12-18T08:00:00Z",
      notes: "Ir(ppy)3 oxidative quenching benchmark in degassed MeCN.",
    });
    const md2 = formatEngineRunMarkdownReport(response, {
      args: marcusPreset.args,
      experimentId: "ELN-2026-MARCUS-01",
      operator: "Dr. Lin",
      recordedAtIso: "2026-12-18T08:00:00Z",
      notes: "Ir(ppy)3 oxidative quenching benchmark in degassed MeCN.",
    });

    // Byte-for-byte deterministic
    expect(md1).toBe(md2);

    // Required structured sections
    expect(md1).toContain("## 1. Run Metadata");
    expect(md1).toContain("| Engine ID | `marcusPhotoredoxEt` |");
    expect(md1).toContain("| Experiment ID | `ELN-2026-MARCUS-01` |");
    expect(md1).toContain("## 2. Input Parameter Summary");
    expect(md1).toContain("| `deltaGEv` | `number` | -0.65 | eV |");
    expect(md1).toContain("| `temperatureK` | `number` | 298.15 | K |");
    expect(md1).toContain("## 3. Key Scalar Metrics");
    expect(md1).toContain("## 4. Warnings & Diagnostic Callouts");
    expect(md1).toContain("> [!NOTE]");
    expect(md1).toContain("## 5. Deterministic JSON Receipt");

    // Extract and parse fenced JSON receipt
    const fencedMatch = md1.match(/```json\n([\s\S]*?)\n```/);
    expect(fencedMatch).not.toBeNull();
    const parsedReceipt = JSON.parse(fencedMatch![1]!) as Record<string, unknown>;
    expect(parsedReceipt.reportSchemaVersion).toBe("1.0");
    expect(parsedReceipt.mode).toBe("single");
    expect(parsedReceipt.engineId).toBe("marcusPhotoredoxEt");
    expect(typeof parsedReceipt.provenanceSha256).toBe("string");
    expect((parsedReceipt.provenanceSha256 as string)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("3. surfaces GFM [!WARNING] callouts for real GHS chemical hazards (NaH + DMF) and failed CAS checksums", async () => {
    const ghsResponse = await invokeScientificSuiteEngine({
      engineId: "ghsChemicalIncompatibilityMatrix",
      functionName: "evaluateBinaryIncompatibility",
      args: ["NaH", "DMF"],
    });
    const ghsMd = formatEngineRunMarkdownReport({
      response: ghsResponse,
      args: ["NaH", "DMF"],
      durationMs: 1.75,
    });

    expect(ghsMd).toContain("> [!WARNING]");
    expect(ghsMd).toContain("CRITICAL");
    expect(ghsMd).toContain("| Execution Duration | 1.75 ms |");

    const invalidCasResponse = await invokeScientificSuiteEngine({
      engineId: "casRegistryValidator",
      functionName: "validateCasNumber",
      args: ["50-78-9"],
    });
    const casMd = formatEngineRunMarkdownReport(invalidCasResponse, { args: ["50-78-9"] });
    expect(casMd).toContain("> [!WARNING]");
    expect(casMd).toContain("checksum_mismatch");
  });

  it("4. formats multi-step cross-domain pipeline results into unified ELN Markdown with dynamic backtick fencing", async () => {
    const step1Resp = await invokeScientificSuiteEngine({
      engineId: "ghsChemicalIncompatibilityMatrix",
      functionName: "evaluateBinaryIncompatibility",
      args: ["NaH", "DMF"],
    });
    const step2Resp = await invokeScientificSuiteEngine({
      engineId: "algebraicRedoxBalancer",
      functionName: "balanceChemicalEquation",
      args: [{ equation: "MnO4- + Fe2+ -> Mn2+ + Fe3+", medium: "acidic" }],
    });
    const prismaPreset = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.presetId === "lit-prisma-svg")!;
    const step3Resp = await invokeScientificSuiteEngine({
      engineId: prismaPreset.engineId,
      functionName: prismaPreset.functionName,
      args: prismaPreset.args,
    });

    const pipelineResult: MultiStepPipelineReportInput = {
      pipelineId: "safety-redox-prisma-audit",
      titleZh: "合成安全、氧化还原配平与 PRISMA 跨领域流水线",
      title: "Safety, Redox & PRISMA Cross-Domain Pipeline",
      descriptionZh: "三步确定性联算验证",
      input: { campaignTag: "batch-07", codeNote: "contains ```triple backticks``` safely" },
      provenanceHash: "upstream-dag-hash-001",
      totalDurationMs: 12.4,
      steps: [
        {
          stepId: "safety-gate",
          response: step1Resp,
          resolvedArgs: ["NaH", "DMF"],
          durationMs: 2.1,
        },
        {
          stepId: "redox-balance",
          engineId: step2Resp.engineId,
          domain: step2Resp.domain,
          functionName: step2Resp.functionName,
          resolvedArgs: [{ equation: "MnO4- + Fe2+ -> Mn2+ + Fe3+", medium: "acidic" }],
          output: step2Resp.result,
          durationMs: 3.8,
        },
        {
          stepId: "prisma-flow",
          response: step3Resp,
          resolvedArgs: prismaPreset.args,
          durationMs: 6.5,
        },
      ],
      svgPreviews: step3Resp.svgPreview ? { "prisma-flow": step3Resp.svgPreview } : {},
    };

    const md = formatEngineRunMarkdownReport(pipelineResult, { omitSvgInJsonReceipt: true });
    expect(md).toContain("Multi-Step Scientific Pipeline (3 steps)");
    expect(md).toContain("`safety-redox-prisma-audit`");
    expect(md).toContain("`upstream-dag-hash-001`");
    expect(md).toContain("| Standalone SVG Figures | 1 |");
    expect(md).toContain("> [!WARNING]");
    expect(md).toContain("**[safety-gate · ghsChemicalIncompatibilityMatrix]**");
    // Dynamic 4-backtick fence because input contained ```triple backticks```
    expect(md).toContain("````json");

    const jsonMatch = md.match(/````json\n([\s\S]*?)\n````/);
    expect(jsonMatch).not.toBeNull();
    const receipt = JSON.parse(jsonMatch![1]!) as {
      mode: string;
      steps: unknown[];
      svgArtifactFilenames: string[];
    };
    expect(receipt.mode).toBe("pipeline");
    expect(receipt.steps).toHaveLength(3);
    expect(receipt.svgArtifactFilenames).toHaveLength(1);
  });

  it("5. generates compile-clean LaTeX booktabs summary tables with balanced braces and exact column counts", async () => {
    const xrdPreset = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.presetId === "spec-xrd")!;
    const xrdResp = await invokeScientificSuiteEngine({
      engineId: xrdPreset.engineId,
      functionName: xrdPreset.functionName,
      args: xrdPreset.args,
    });

    const latex = formatEngineRunLatexAppendix(xrdResp, {
      args: xrdPreset.args,
      twoColumn: true,
      placement: "t!",
    });

    expect(latex).toContain("\\begin{table*}[t!]");
    expect(latex).toContain("\\end{table*}");
    expect(latex).toContain("\\begin{tabular}{lllr}");
    expect(latex).toContain("\\toprule");
    expect(latex).toContain("\\midrule");
    expect(latex).toContain("\\bottomrule");
    expect(latex).toContain("\\label{tab:sci-report-xrdScherrerWilliamsonHall}");

    const braceStats = computeLatexBraceBalance(latex);
    expect(braceStats.minDepth).toBeGreaterThanOrEqual(0);
    expect(braceStats.finalDepth).toBe(0);

    // Every data row inside tabular must split into exactly 4 columns on unescaped `&`
    const tabularBody = latex.split("\\begin{tabular}{lllr}")[1]!.split("\\end{tabular}")[0]!;
    const rowLines = tabularBody
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.endsWith("\\\\"));
    expect(rowLines.length).toBeGreaterThanOrEqual(4);
    for (const row of rowLines) {
      const stripped = row.slice(0, -2);
      expect(splitUnescapedAmpersands(stripped)).toHaveLength(4);
    }

    // Bare tabular option omits outer float wrapper
    const bare = formatEngineRunLatexAppendix(xrdResp, { bareTabular: true });
    expect(bare).not.toContain("\\begin{table");
    expect(bare).toContain("\\begin{tabular}{lllr}");
  });

  it("6. escapes all adversarial LaTeX special characters and scientific symbols in a single pass without brace corruption", () => {
    const adversarialResponse: InvokeScientificEngineResponse = {
      engineId: "custom_engine#1",
      domain: "spectroscopy",
      titleZh: "特殊字符转义测试",
      functionName: "fit_peak_100%",
      result: {
        "yield_%_&_selectivity": "98.4 ± 0.3% at 25 ℃ (λ = 1.5406 Å, c = 10 μM)",
        "formula_$_#_~_^": "C:\\data\\run_1 {a & b} ~10^3 -> H₂O (2θ ≤ 80°)",
        deltaG_ddag_Ev: -0.42,
      },
    };

    const latex = formatEngineRunLatexAppendix(adversarialResponse, {
      caption: "Yield & Selectivity (%) for Pd_1/C #3 ($100 budget) ~298 K",
      label: "tab:weird_label #1 & %",
    });

    const braceStats = computeLatexBraceBalance(latex);
    expect(braceStats.minDepth).toBeGreaterThanOrEqual(0);
    expect(braceStats.finalDepth).toBe(0);

    // Ensure `\textbackslash{}` was NOT double-escaped into `\textbackslash\{\}`
    expect(latex).toContain("\\textbackslash{}");
    expect(latex).not.toContain("\\textbackslash\\{");
    expect(latex).toContain("\\&");
    expect(latex).toContain("\\%");
    expect(latex).toContain("\\$");
    expect(latex).toContain("\\#");
    expect(latex).toContain("\\_");
    expect(latex).toContain("\\textasciitilde{}");
    expect(latex).toContain("\\textasciicircum{}");
    expect(latex).toContain("$\\pm$");
    expect(latex).toContain("\\AA{}");
    expect(latex).toContain("$\\mu$M");
    expect(latex).toContain("\\label{tab:weird-label-1}");
    expect(escapeLatexBooktabsText("a\nb\tc")).toBe("a b c");
  });

  it("7. flattens both scalar and tabular array metrics into strict 12-column RFC-4180 CSV for real Meta-Analysis and Savitzky-Golay runs", async () => {
    const metaResp = await invokeScientificSuiteEngine({
      engineId: "metaAnalysisForestPlot",
      functionName: "runMetaAnalysis",
      args: [
        [
          { label: "Smith, J. et al. (2023)", effect: 0.45, se: 0.12 },
          { label: 'Chen "Catalyst B" (2024)', effect: 0.62, se: 0.15 },
          { label: " Patel et al. (2025)", effect: 0.38, se: 0.1 },
        ],
      ],
    });

    const csv = formatEngineRunCsvSummary(metaResp, {
      args: [
        [
          { label: "Smith, J. et al. (2023)", effect: 0.45, se: 0.12 },
          { label: 'Chen "Catalyst B" (2024)', effect: 0.62, se: 0.15 },
          { label: " Patel et al. (2025)", effect: 0.38, se: 0.1 },
        ],
      ],
    });

    // Strict CRLF line breaks per RFC-4180
    expect(csv).toContain("\r\n");

    const parsedRows = parseStrictRfc4180Csv(csv);
    expect(parsedRows[0]).toEqual([...CSV_SUMMARY_HEADERS]);
    for (const row of parsedRows) {
      expect(row).toHaveLength(12);
    }

    const recordKinds = new Set(parsedRows.slice(1).map((r) => r[5]));
    expect(recordKinds.has("input")).toBe(true);
    expect(recordKinds.has("scalar")).toBe(true);
    expect(recordKinds.has("tabular")).toBe(true);

    // Verify nested scalar `fixedEffect.estimate` and tabular `studies` rows
    const fixedEstimateRow = parsedRows.find(
      (r) => r[5] === "scalar" && r[8] === "fixedEffect.estimate",
    );
    expect(fixedEstimateRow).toBeDefined();
    expect(Number(fixedEstimateRow![9])).toBeCloseTo(0.454, 2);

    const quotedStudyLabelRow = parsedRows.find(
      (r) =>
        r[5] === "tabular" &&
        r[6] === "studies" &&
        r[7] === "1" &&
        r[8] === "label",
    );
    expect(quotedStudyLabelRow?.[9]).toBe('Chen "Catalyst B" (2024)');

    // Also test 1D vector & 2D matrix flattening from real Savitzky-Golay filter + root array results
    const savgolPreset = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.presetId === "stat-savgol")!;
    const savgolResp = await invokeScientificSuiteEngine({
      engineId: savgolPreset.engineId,
      functionName: savgolPreset.functionName,
      args: savgolPreset.args,
    });
    const savgolRows = parseStrictRfc4180Csv(formatEngineRunCsvSummary(savgolResp));
    const savgolValuesTabular = savgolRows.filter(
      (r) => r[5] === "tabular" && r[6] === "values",
    );
    expect(savgolValuesTabular).toHaveLength(9);
    expect(savgolValuesTabular[0]?.[8]).toBe("value");

    const savgolMatrixTabular = savgolRows.filter(
      (r) => r[5] === "tabular" && r[6] === "leadingEdgeWeights",
    );
    expect(savgolMatrixTabular).toHaveLength(21); // 3 edge rows × 7 stencil weights
    expect(savgolMatrixTabular[0]?.[8]).toBe("col_0");

    const rootVectorResp: InvokeScientificEngineResponse = {
      engineId: "savitzkyGolayGramFilter",
      domain: "chemometrics",
      titleZh: "向量结果测试",
      functionName: "rawVector",
      result: [0.1, 0.2, 0.3, 0.4],
    };
    const rootVectorRows = parseStrictRfc4180Csv(formatEngineRunCsvSummary(rootVectorResp));
    expect(rootVectorRows.filter((r) => r[5] === "tabular" && r[6] === "result")).toHaveLength(4);
  });

  it("8. handles RFC-4180 multiline strings, commas, escaped quotes, negative floats, BOM option, and excludes raw SVG strings from CSV", () => {
    const trickyResp: InvokeScientificEngineResponse = {
      engineId: "reproAudit",
      domain: "literature-intel",
      titleZh: "可重复性审计",
      functionName: "scoreExperimentalReproducibility",
      result: {
        deltaGEv: -0.65,
        multilineNote: 'Line 1, with comma\nLine 2 with "quotes"\r\nLine 3',
        inlinePlotSvg: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
        warnings: ['Missing quench temp, e.g. "0 °C"'],
      },
      svgPreview: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
    };

    const csvWithBom = formatEngineRunCsvSummary(trickyResp, { includeUtf8Bom: true });
    expect(csvWithBom.startsWith("\uFEFF")).toBe(true);

    const stripped = csvWithBom.slice(1);
    expect(stripped).not.toContain("<svg");

    const rows = parseStrictRfc4180Csv(stripped);
    expect(rows.every((r) => r.length === 12)).toBe(true);

    const negRow = rows.find((r) => r[8] === "deltaGEv");
    expect(negRow?.[9]).toBe("-0.65");
    expect(negRow?.[11]).toBe("eV");

    const noteRow = rows.find((r) => r[8] === "multilineNote");
    expect(noteRow?.[9]).toBe('Line 1, with comma\nLine 2 with "quotes"\r\nLine 3');

    const warnRow = rows.find((r) => r[5] === "warning");
    expect(warnRow?.[9]).toBe('Missing quench temp, e.g. "0 °C"');
  });

  it("9. extracts standalone .svg payloads with deterministic filenames and deduplicates redundant svgPreview mirrors", async () => {
    const prismaPreset = FEATURED_SCIENTIFIC_PRESETS.find((p) => p.presetId === "lit-prisma-svg")!;
    const prismaResp = await invokeScientificSuiteEngine({
      engineId: prismaPreset.engineId,
      functionName: prismaPreset.functionName,
      args: prismaPreset.args,
    });

    const artifactsA = extractStandaloneSvgArtifacts(prismaResp, {
      filenamePrefix: "Manuscript SI!",
    });
    const artifactsB = extractStandaloneSvgArtifacts(prismaResp, {
      filenamePrefix: "Manuscript SI!",
    });

    expect(artifactsA).toHaveLength(1);
    expect(artifactsA).toEqual(artifactsB);

    const art = artifactsA[0]!;
    expect(art.filename).toMatch(
      /^Manuscript-SI-01-prisma2020FlowSvg-buildPrisma2020FlowCounts-[0-9a-f]{8}\.svg$/,
    );
    expect(art.mimeType).toBe("image/svg+xml;charset=utf-8");
    expect(art.content.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg')).toBe(true);
    expect(art.content).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(art.content.trimEnd().endsWith("</svg>")).toBe(true);
    expect(art.byteLength).toBeGreaterThan(500);
    expect(art.sha256).toHaveLength(64);

    // Multi-SVG single step where `svgPreview` duplicates `forestPlotSvg`, while `funnelPlotSvg` is distinct
    const forestSvg = '<svg viewBox="0 0 100 50"><circle cx="20" cy="25" r="8" fill="#2563eb"/></svg>';
    const funnelSvg = '<svg viewBox="0 0 100 50"><polygon points="10,45 50,5 90,45" fill="#0ea5e9"/></svg>';
    const multiSvgResp: InvokeScientificEngineResponse = {
      engineId: "metaAnalysisForestPlot",
      domain: "literature-intel",
      titleZh: "Meta 分析",
      functionName: "runMetaAnalysis",
      result: {
        forestPlotSvg: forestSvg,
        funnelPlotSvg: funnelSvg,
      },
      svgPreview: forestSvg,
    };

    const multiArtifacts = extractStandaloneSvgArtifacts(multiSvgResp);
    expect(multiArtifacts).toHaveLength(2);
    expect(multiArtifacts[0]!.sourceField).toBe("forestPlotSvg");
    expect(multiArtifacts[1]!.sourceField).toBe("funnelPlotSvg");
    expect(multiArtifacts[0]!.filename).not.toBe(multiArtifacts[1]!.filename);
    expect(multiArtifacts[0]!.filename).toContain("forestPlotSvg");
    expect(multiArtifacts[1]!.filename).toContain("funnelPlotSvg");
  });

  it("10. sanitizes XSS scripts, foreignObject, inline on* handlers, javascript:/external URIs, unsafe CSS, and XXE entities from SVGs", () => {
    const maliciousSvg = [
      '<?xml version="1.0"?>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>',
      '<svg viewBox="0 0 240 120" onload="alert(\'xss\')">',
      "  <title>Volcano Plot</title>",
      '  <defs>',
      '    <linearGradient id="safe-grad"><stop offset="0%" stop-color="#2563eb"/></linearGradient>',
      '    <marker id="safe-arrow"><path d="M0,0 L6,3 L0,6 Z" fill="#1e293b"/></marker>',
      "  </defs>",
      '  <style>@import url("https://evil.example/steal.css"); .axis { stroke: #334155; background: url(javascript:alert(1)); }</style>',
      "  <SCRIPT>window.pwned = true;</SCRIPT>",
      '  <script src="https://evil.example/payload.js"/>',
      '  <foreignObject width="100" height="50"><iframe src="https://evil.example/frame"></iframe></foreignObject>',
      '  <rect x="10" y="10" width="80" height="40" fill="url(#safe-grad)" onclick=stealCookie()/>',
      '  <use xlink:href="#safe-arrow" x="20" y="20"/>',
      '  <a href="  JaVaScRiPt:alert(2) "><text x="30" y="60">Peak A</text></a>',
      '  <image xlink:href="https://tracker.example/pixel.png" width="1" height="1"/>',
      "</svg>",
    ].join("\n");

    const response: InvokeScientificEngineResponse = {
      engineId: "cheSabatierVolcanoSvg",
      domain: "electro-energy",
      titleZh: "CHE 火山图",
      functionName: "renderVolcanoSvg",
      result: { svg: maliciousSvg },
      svgPreview: maliciousSvg,
    };

    const artifacts = extractStandaloneSvgArtifacts(response);
    expect(artifacts).toHaveLength(1);
    const clean = artifacts[0]!;

    // Dangerous constructs completely eliminated
    expect(clean.content).not.toMatch(/<script\b/i);
    expect(clean.content).not.toMatch(/<foreignObject\b/i);
    expect(clean.content).not.toMatch(/<iframe\b/i);
    expect(clean.content).not.toMatch(/<!ENTITY\b/i);
    expect(clean.content).not.toMatch(/\bonload\s*=/i);
    expect(clean.content).not.toMatch(/\bonclick\s*=/i);
    expect(clean.content).not.toMatch(/javascript:/i);
    expect(clean.content).not.toMatch(/https:\/\/evil\.example/i);
    expect(clean.content).not.toMatch(/https:\/\/tracker\.example/i);
    expect(clean.content).not.toMatch(/@import/i);

    // Safe vector elements, internal `#id` references, self-closing tags, and XML namespaces preserved
    expect(clean.content).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(clean.content).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(clean.content).toContain('fill="url(#safe-grad)"');
    expect(clean.content).toContain('xlink:href="#safe-arrow"');
    expect(clean.content).toContain("/>");
    expect(clean.content).toContain("<text x=\"30\" y=\"60\">Peak A</text>");

    expect(clean.removedUnsafeItems).toEqual(
      expect.arrayContaining([
        "xml:<!ENTITY>",
        "tag:<script>",
        "tag:<foreignObject>",
        "attr:onload",
        "attr:onclick",
        "uri:href",
        "uri:xlink:href",
        "css:@import",
        "css:unsafe-url()",
      ]),
    );
  });
});
