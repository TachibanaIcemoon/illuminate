import { describe, expect, it } from "vitest";
import {
  exportGfmMarkdownTable,
  exportLatexBooktabs,
  exportPublicationTable,
  exportWordHtmlTable,
  formatChemicalFormula,
  indexToFootnoteMarker,
  parseMetricCellString,
  type PublicationTableSpec,
} from "./publicationTableBooktabsExporter.js";

describe("publicationTableBooktabsExporter", () => {
  it("exports a catalysis optimization table with ± uncertainties, bold best yield, formulas, and footnotes across LaTeX, Word HTML, and GFM Markdown", () => {
    const spec: PublicationTableSpec = {
      tableNumber: 1,
      caption: "Optimization of Pd-Catalyzed Cross-Coupling of 1a in CH2Cl2",
      label: "tab:pd-screening",
      columns: [
        { key: "entry", header: "Entry", align: "center" },
        { key: "catalyst", header: "Catalyst", isFormula: true },
        { key: "base", header: "Base", isFormula: true },
        { key: "solvent", header: "Solvent", isFormula: true },
        {
          key: "yield",
          header: "Yield",
          unit: "%",
          decimals: 1,
          highlightBest: "max",
          footnotes: ["a"],
        },
      ],
      rows: [
        {
          entry: 1,
          catalyst: "Pd(PPh3)4 (5 mol%)",
          base: "K2CO3",
          solvent: "THF",
          yield: { value: 62.4, uncertainty: 1.8 },
        },
        {
          entry: 2,
          catalyst: "PdCl2(dppf) (5 mol%)",
          base: "Cs2CO3",
          solvent: "CH2Cl2",
          yield: { value: 94.6, uncertainty: 0.7, footnotes: ["b"] },
        },
        {
          entry: 3,
          catalyst: "Pd2(dba)3.CHCl3",
          base: "Et3N",
          solvent: "CH3CN/H2O (9:1)",
          yield: null,
        },
      ],
      footnotes: {
        a: "Isolated yield (mean ± SD, n = 3) at 80 °C.",
        b: "Gram-scale reaction (5.0 mmol) under N2.",
      },
    };

    const result = exportPublicationTable(spec);

    expect(result.warnings).toEqual([]);
    expect(result.columnStats.yield.bestValue).toBeCloseTo(94.6, 6);
    expect(result.columnStats.yield.bestRowIndices).toEqual([1]);

    // 1. LaTeX booktabs checks
    expect(result.latex).toContain("\\begin{table}[htbp]");
    expect(result.latex).toContain("\\begin{tabular}{clllc}");
    expect(result.latex).toContain("\\toprule");
    expect(result.latex).toContain("\\midrule");
    expect(result.latex).toContain("\\bottomrule");
    expect(result.latex).toContain("\\end{table}");
    expect(result.latex).not.toContain("\\hline");
    expect(result.latex).toContain(
      "\\caption{Optimization of Pd-Catalyzed Cross-Coupling of 1a in CH\\textsubscript{2}Cl\\textsubscript{2}}",
    );
    expect(result.latex).toContain("\\label{tab:pd-screening}");
    expect(result.latex).toContain("Yield (\\%)\\textsuperscript{a}");
    expect(result.latex).toContain("Pd(PPh\\textsubscript{3})\\textsubscript{4} (5 mol\\%)");
    expect(result.latex).toContain("Cs\\textsubscript{2}CO\\textsubscript{3}");
    expect(result.latex).toContain(
      "Pd\\textsubscript{2}(dba)\\textsubscript{3}$\\cdot$CHCl\\textsubscript{3}",
    );
    expect(result.latex).toContain("\\textbf{94.6 $\\pm$ 0.7}\\textsuperscript{b}");
    expect(result.latex).toContain("62.4 $\\pm$ 1.8");
    expect(result.latex).toContain("80 $^\\circ$C");
    expect(result.latex).toContain("N\\textsubscript{2}");

    // 2. Word HTML checks
    expect(result.wordHtml.startsWith("<table ")).toBe(true);
    expect(result.wordHtml.endsWith("</table>")).toBe(true);
    expect(result.wordHtml).toContain(
      "<strong>Table 1.</strong> Optimization of Pd-Catalyzed Cross-Coupling of 1a in CH<sub>2</sub>Cl<sub>2</sub>",
    );
    expect(result.wordHtml).toContain("Pd(PPh<sub>3</sub>)<sub>4</sub> (5 mol%)");
    expect(result.wordHtml).toContain("<strong>94.6 ± 0.7</strong><sup>b</sup>");
    expect(result.wordHtml).toContain("<tfoot>");
    expect(result.wordHtml).toContain("<sup>a</sup> Isolated yield (mean ± SD, n = 3) at 80 °C.");

    // 3. GFM Markdown checks
    expect(result.markdown).toContain(
      "**Table 1.** Optimization of Pd-Catalyzed Cross-Coupling of 1a in CH<sub>2</sub>Cl<sub>2</sub>",
    );
    expect(result.markdown).toContain("| :---: | :--- | :--- | :--- | :---: |");
    expect(result.markdown).toContain("**94.6 ± 0.7**<sup>b</sup>");
    expect(result.markdown).toContain("CH<sub>3</sub>CN/H<sub>2</sub>O (9:1)");
    expect(result.markdown).toContain("<sup>b</sup> Gram-scale reaction (5.0 mmol) under N<sub>2</sub>.");

    // Single-target convenience wrappers match primary result
    expect(exportLatexBooktabs(spec)).toBe(result.latex);
    expect(exportWordHtmlTable(spec)).toBe(result.wordHtml);
    expect(exportGfmMarkdownTable(spec)).toBe(result.markdown);
  });

  it("handles min vs max highlighting, tied best values, second-best underlining, censored bounds, and excluded control rows", () => {
    const result = exportPublicationTable({
      caption: "Kinase Inhibition SAR against Wild-Type Target",
      options: { highlightSecondBest: true },
      columns: [
        { key: "cmpd", header: "Compound" },
        { key: "ic50", header: "IC50 (nM)", highlightBest: "min", decimals: 1 },
        { key: "si", header: "Selectivity Index", highlightBest: "max", decimals: 0 },
      ],
      rows: [
        {
          cells: {
            cmpd: "Staurosporine (control)",
            ic50: { value: 0.4, uncertainty: 0.1 },
            si: 12,
          },
          excludeFromBest: true,
          dividerAfter: true,
        },
        {
          cmpd: "2a",
          ic50: { value: 0.2, prefix: "<" }, // censored bound excluded by default
          si: 85,
        },
        {
          cmpd: "2b",
          ic50: { value: 1.8, uncertainty: 0.2 },
          si: 240,
        },
        {
          cmpd: "2c",
          ic50: { value: 1.8, uncertainty: 0.3 }, // tied best min IC50 with 2b
          si: 190, // second-best max SI
        },
        {
          cmpd: "2d",
          ic50: { value: 4.5, uncertainty: 0.4 }, // second-best min IC50
          si: 110,
        },
      ],
    });

    expect(result.columnStats.ic50.bestValue).toBeCloseTo(1.8, 6);
    expect(result.columnStats.ic50.bestRowIndices).toEqual([2, 3]);
    expect(result.columnStats.ic50.secondBestValue).toBeCloseTo(4.5, 6);
    expect(result.columnStats.ic50.secondBestRowIndices).toEqual([4]);

    expect(result.columnStats.si.bestValue).toBe(240);
    expect(result.columnStats.si.bestRowIndices).toEqual([2]);
    expect(result.columnStats.si.secondBestValue).toBe(190);
    expect(result.columnStats.si.secondBestRowIndices).toEqual([3]);

    // Control row not bolded and followed by \midrule
    expect(result.latex).toContain("Staurosporine (control) & 0.4 $\\pm$ 0.1 & 12 \\\\\n\\midrule");
    // Censored < 0.2 formatted cleanly without bold
    expect(result.latex).toContain("2a & $<$ 0.2 & 85 \\\\");
    // Both tied IC50 values bolded; second-best underlined
    expect(result.latex).toContain("2b & \\textbf{1.8 $\\pm$ 0.2} & \\textbf{240} \\\\");
    expect(result.latex).toContain("2c & \\textbf{1.8 $\\pm$ 0.3} & \\underline{190} \\\\");
    expect(result.latex).toContain("2d & \\underline{4.5 $\\pm$ 0.4} & 110 \\\\");

    expect(result.wordHtml).toContain("&lt; 0.2");
    expect(result.wordHtml).toContain("<u>190</u>");
    expect(result.markdown).toContain("<u>4.5 ± 0.4</u>");
  });

  it("formats stoichiometric, coordination, hydrate, isotopic, ionic, and MS adduct formulas while preserving biological identifiers", () => {
    expect(formatChemicalFormula("[Ir(dtbbpy)(ppy)2]PF6", "latex")).toBe(
      "[Ir(dtbbpy)(ppy)\\textsubscript{2}]PF\\textsubscript{6}",
    );
    expect(formatChemicalFormula("CuSO4·5H2O", "html")).toBe(
      "CuSO<sub>4</sub>&middot;5H<sub>2</sub>O",
    );
    expect(formatChemicalFormula("SO4^2-", "latex")).toBe(
      "SO\\textsubscript{4}\\textsuperscript{2-}",
    );
    expect(formatChemicalFormula("Cu2+", "html")).toBe("Cu<sup>2+</sup>");
    expect(formatChemicalFormula("NH4+", "html")).toBe("NH<sub>4</sub><sup>+</sup>");
    expect(formatChemicalFormula("[M+2H]2+", "latex")).toBe("[M+2H]\\textsuperscript{2+}");
    expect(formatChemicalFormula("[2M+Na]+", "html")).toBe("[2M+Na]<sup>+</sup>");
    expect(formatChemicalFormula("^13C", "html")).toBe("<sup>13</sup>C");
    expect(formatChemicalFormula("1,2-C6H4Cl2", "markdown", { markdownStyle: "unicode" })).toBe(
      "1,2-C₆H₄Cl₂",
    );
    expect(formatChemicalFormula("La0.8Sr0.2MnO3", "html")).toBe(
      "La<sub>0.8</sub>Sr<sub>0.2</sub>MnO<sub>3</sub>",
    );

    // Auto-detection must NOT corrupt biological / assay / sample identifiers
    const bioTable = exportPublicationTable({
      columns: [
        { key: "sample", header: "Target / Sample" },
        { key: "adduct", header: "Observed Ion" },
      ],
      rows: [
        { sample: "Cas9 / CYP3A4 / p53 / Table S1 / Well H12 / 1a / IC50", adduct: "[M+NH4]+" },
      ],
    });

    expect(bioTable.wordHtml).toContain(
      "Cas9 / CYP3A4 / p53 / Table S1 / Well H12 / 1a / IC50",
    );
    expect(bioTable.wordHtml).toContain("[M+NH<sub>4</sub>]<sup>+</sup>");
  });

  it("parses raw metric strings with ±, +/-, \\pm, inequalities, and inline footnote carets", () => {
    const p1 = parseMetricCellString("88.5 +/- 0.8^a");
    expect(p1.isNumeric).toBe(true);
    expect(p1.numericValue).toBeCloseTo(88.5, 6);
    expect(p1.uncertainty).toBeCloseTo(0.8, 6);
    expect(p1.footnotes).toEqual(["a"]);

    const p2 = parseMetricCellString("-34.20 \\pm 0.65^{b,c}");
    expect(p2.isNumeric).toBe(true);
    expect(p2.numericValue).toBeCloseTo(-34.2, 6);
    expect(p2.rawValueDigits).toBe("-34.20");
    expect(p2.rawUncertaintyDigits).toBe("0.65");
    expect(p2.footnotes).toEqual(["b", "c"]);

    const p3 = parseMetricCellString("<= 0.50%");
    expect(p3.isNumeric).toBe(true);
    expect(p3.prefix).toBe("≤");
    expect(p3.suffix).toBe("%");
    expect(p3.isCensored).toBe(true);

    const exported = exportPublicationTable({
      columns: [
        { key: "variant", header: "Mutant" },
        { key: "dg", header: "ΔG (kJ/mol)", highlightBest: "min" },
      ],
      rows: [
        { variant: "WT", dg: "-28.4 +/- 0.5^a" },
        { variant: "Y124F", dg: "-34.20 \\pm 0.65^{b,a}" },
        { variant: "D89A", dg: "n.d." },
      ],
      footnotes: {
        a: "ITC at 25 °C.",
        b: "Triplicate titration.",
      },
    });

    // Preserves trailing zero "-34.20" from string input and orders footnotes [a,b] by definition order
    expect(exported.latex).toContain("\\textbf{-34.20 $\\pm$ 0.65}\\textsuperscript{a,b}");
    expect(exported.latex).toContain("D89A & n.d. \\\\");
    expect(exported.markdown).toContain("|**-34.20 ± 0.65**<sup>a,b</sup>|".replace(/\|/g, " | ").trim());
  });

  it("applies IUPAC uncertainty significant-figure rounding, fixed decimals, and JS numeric trailing-zero alignment", () => {
    const exported = exportPublicationTable({
      columns: [
        { key: "id", header: "ID" },
        { key: "sig1", header: "1-SigFig Err", uncertaintySigFigs: 1 },
        { key: "sig2", header: "2-SigFig Err", uncertaintySigFigs: 2 },
        { key: "fixed2", header: "Fixed-2", decimals: 2 },
        { key: "autoPair", header: "Auto-Aligned" },
      ],
      rows: [
        {
          id: "Run-1",
          sig1: { value: 84.37, uncertainty: 0.24 }, // -> 84.4 ± 0.2
          sig2: { value: 84.374, uncertainty: 0.126 }, // -> 84.37 ± 0.13
          fixed2: { value: -0.0004, uncertainty: 0.051 }, // -> 0.00 ± 0.05 (no "-0.00")
          autoPair: { value: 92, uncertainty: 0.5 }, // JS 92.0 === 92 -> 92.0 ± 0.5
        },
      ],
    });

    expect(exported.markdown).toContain("| Run-1 | 84.4 ± 0.2 | 84.37 ± 0.13 | 0.00 ± 0.05 | 92.0 ± 0.5 |");
    expect(exported.latex).not.toContain("-0.00");
  });

  it("renders grouped multi-column spanners with \\multicolumn and \\cmidrule(lr) in LaTeX and colspan in Word HTML", () => {
    const exported = exportPublicationTable({
      columns: [
        { key: "entry", header: "Entry", align: "center" },
        { key: "temp", header: "Temp (°C)", align: "center" },
        { key: "time", header: "Time (h)", align: "center" },
        { key: "conv", header: "Conv. (%)", highlightBest: "max" },
        { key: "ee", header: "ee (%)", highlightBest: "max" },
      ],
      columnGroups: [
        { header: "Conditions", startIndex: 1, span: 2 },
        { header: "Selectivity & Yield", startIndex: 3, span: 2, footnotes: ["a"] },
      ],
      rows: [
        { entry: 1, temp: 25, time: 12, conv: 78, ee: 91 },
        { entry: 2, temp: 60, time: 6, conv: 96, ee: 99 },
      ],
      footnotes: { a: "Determined by chiral HPLC." },
    });

    expect(exported.latex).toContain(
      " & \\multicolumn{2}{c}{Conditions} & \\multicolumn{2}{c}{Selectivity \\& Yield\\textsuperscript{a}} \\\\",
    );
    expect(exported.latex).toContain("\\cmidrule(lr){2-3} \\cmidrule(lr){4-5}");
    expect(exported.wordHtml).toContain('colspan="2"');
    expect(exported.wordHtml).toContain("Selectivity &amp; Yield<sup>a</sup>");
  });

  it("produces clean Word-pasteable three-line table borders and escapes special HTML characters", () => {
    const html = exportWordHtmlTable({
      tableNumber: "S1",
      caption: "Buffer & pH Screening (< 5% DMSO)",
      columns: [
        { key: "buf", header: "Buffer & Salt" },
        { key: "rate", header: "k_obs (s^-1)", align: "right" },
      ],
      rows: [
        { buf: "Tris-HCl & NaCl", rate: { value: 1.25, prefix: ">" } },
        { buf: "PBS (pH < 7.0)", rate: 0.84 },
      ],
    });

    expect(html).toContain("border-collapse: collapse;");
    expect(html).toContain("border-top: 1.5pt solid #000000; border-bottom: 0.75pt solid #000000;");
    expect(html).toContain("border-left: none; border-right: none;");
    // First row has no bottom border; last row has 1.5pt bottomrule
    expect(html).toContain("border-top: none; border-bottom: none;");
    expect(html).toContain("border-top: none; border-bottom: 1.5pt solid #000000;");
    expect(html).toContain("Buffer &amp; pH Screening (&lt; 5% DMSO)");
    expect(html).toContain("&gt; 1.25");
  });

  it("supports two-column table*, threeparttable footnote layout, and comprehensive LaTeX special-character escaping", () => {
    const latex = exportLatexBooktabs({
      caption: "Thermodynamic Parameters (ΔH, μM, 25 °C & 100% Purity_Check #1)",
      label: "tab:thermo",
      options: {
        latexTwoColumn: true,
        latexPlacement: "t!",
        latexFootnoteLayout: "threeparttable",
        italicFootnoteMarkers: true,
      },
      columns: [
        { key: "lig", header: "Ligand_ID" },
        { key: "kd", header: "Kd (μM)" },
      ],
      rows: [{ lig: "L_1 #alpha", kd: { value: 2.4, uncertainty: 0.3, footnotes: ["a"] } }],
      footnotes: [{ marker: "a", text: "Measured in 50% D2O at 25 °C." }],
    });

    expect(latex).toContain("\\begin{table*}[t!]");
    expect(latex).toContain("\\begin{threeparttable}");
    expect(latex).toContain("\\begin{tablenotes}[flushleft]");
    expect(latex).toContain("\\item[\\textit{a}] Measured in 50\\% D\\textsubscript{2}O at 25 $^\\circ$C.");
    expect(latex).toContain("\\end{threeparttable}");
    expect(latex).toContain("\\end{table*}");
    expect(latex).toContain("$\\Delta$H, $\\mu$M, 25 $^\\circ$C \\& 100\\% Purity\\_Check \\#1");
    expect(latex).toContain("L\\_1 \\#alpha");
    expect(latex).toContain("\\textsuperscript{\\textit{a}}");
  });

  it("generates alphabetic footnote markers (a..z, aa..) and reports footnote & empty-table audit warnings", () => {
    expect(indexToFootnoteMarker(0)).toBe("a");
    expect(indexToFootnoteMarker(2)).toBe("c");
    expect(indexToFootnoteMarker(25)).toBe("z");
    expect(indexToFootnoteMarker(26)).toBe("aa");
    expect(indexToFootnoteMarker(27)).toBe("ab");

    const audit = exportPublicationTable({
      columns: [{ key: "col", header: "Metric" }],
      rows: [{ col: { value: 42, footnotes: ["a", "z"] } }],
      footnotes: ["First auto-assigned note.", "Second unreferenced note."],
    });

    expect(audit.footnotes).toEqual([
      { marker: "a", text: "First auto-assigned note.", referencedCount: 1 },
      { marker: "b", text: "Second unreferenced note.", referencedCount: 0 },
    ]);
    expect(audit.warnings).toContain('Undefined footnote marker "z" referenced in table.');
    expect(audit.warnings).toContain('Footnote marker "b" is defined but never referenced.');

    const emptyTable = exportPublicationTable({
      columns: [{ key: "x", header: "X" }],
      rows: [],
    });
    expect(emptyTable.warnings).toContain("Table contains zero data rows.");
    expect(emptyTable.latex).toContain("\\toprule");
    expect(emptyTable.latex).toContain("\\bottomrule");
  });
});
