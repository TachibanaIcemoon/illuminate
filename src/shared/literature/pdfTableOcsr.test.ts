import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
  type LiteratureDrawHandoffPayload,
  type PdfPositionedTextAtom,
} from "./advancedLookupContracts.js";
import { validateCasNumber } from "./intel/casRegistryValidator.js";
import {
  consumeLiteratureDrawHandoff,
  recognizeChemicalEntitiesInText,
  reconstructTablesFromPlainText,
  reconstructTablesFromPositionedItems,
  requestLiteratureDrawHandoff,
} from "./pdfTableOcsr.js";

describe("Direction 1: PDF / SI Native Table Grid Reconstruction & Chemical OCSR", () => {
  afterEach(() => {
    consumeLiteratureDrawHandoff();
    vi.restoreAllMocks();
  });

  describe("reconstructTablesFromPositionedItems", () => {
    it("reconstructs multi-column PDF tables with Y-tolerance grouping, X-clustering for empty cells, CSV/Markdown, and reactionSmiles", () => {
      // Simulate PDF user-space coordinates (bottom-left origin, descending Y top-to-bottom)
      // with +/-2.4 pt baseline jitter, shuffled atom order, and empty cells in Row 2 & Row 3.
      const items: PdfPositionedTextAtom[] = [
        // Prose line above table (should be ignored)
        {
          str: "We next investigated the catalytic aerobic oxidation of HMF under various conditions.",
          x: 52,
          y: 745,
          width: 410,
        },
        // Table caption
        {
          str: "Table 1. Optimization of aerobic oxidation of HMF to DFF and FDCA",
          x: 52,
          y: 710,
          width: 340,
        },
        // Header row (y ~ 685, slightly jittered within 3.5 pt)
        { str: "Entry", x: 52, y: 685.4 },
        { str: "Substrate", x: 96, y: 684.8 },
        { str: "Product", x: 172, y: 685.1 },
        { str: "Catalyst", x: 244, y: 685.0 },
        { str: "Solvent", x: 320, y: 686.2 },
        { str: "Temp (°C)", x: 386, y: 684.6 },
        { str: "Time (h)", x: 452, y: 685.3 },
        { str: "Yield (%)", x: 512, y: 685.0 },
        { str: "Sel. (%)", x: 572, y: 685.1 },

        // Row 1 (y ~ 662) - deliberately out-of-order X to verify left-to-right sorting
        { str: "94", x: 518, y: 662.2 },
        { str: "CuBr2", x: 245, y: 661.7 },
        { str: "1", x: 55, y: 662.0 },
        { str: "HMF", x: 97, y: 663.1 },
        { str: "DFF", x: 173, y: 661.9 },
        { str: "MeCN", x: 321, y: 662.4 },
        { str: "80", x: 394, y: 662.0 },
        { str: "6", x: 458, y: 661.5 },
        { str: "98", x: 578, y: 662.3 },

        // Row 2 (y ~ 640) - Catalyst (col 3) AND Selectivity (col 8) intentionally EMPTY!
        { str: "2", x: 55, y: 640.1 },
        { str: "HMF", x: 97, y: 639.8 },
        { str: "DFF", x: 173, y: 640.4 },
        // NO Catalyst atom at x ~ 244!
        { str: "MeCN", x: 321, y: 640.0 },
        { str: "80", x: 394, y: 639.7 },
        { str: "6", x: 458, y: 640.2 },
        { str: "7", x: 520, y: 640.0 },
        // NO Selectivity atom at x ~ 572!

        // Row 3 (y ~ 618) - Solvent (col 4) EMPTY (neat / solvent-free blank cell)
        { str: "3", x: 55, y: 618.0 },
        { str: "5-hydroxymethylfurfural", x: 96, y: 617.6 },
        { str: "FDCA", x: 172, y: 618.4 },
        { str: "Au-Pd/TiO2", x: 244, y: 618.1 },
        // NO Solvent atom at x ~ 320!
        { str: "90", x: 394, y: 617.9 },
        { str: "4", x: 458, y: 618.2 },
        { str: "96.5", x: 516, y: 618.0 },
        { str: "99", x: 578, y: 618.0 },

        // Footnote below table (should terminate table cleanly)
        {
          str: "a Reaction conditions: HMF (0.5 mmol), O2 (1 atm).",
          x: 52,
          y: 590,
          width: 280,
        },
      ];

      const tables = reconstructTablesFromPositionedItems({
        paperId: "paper-hmf-01",
        paperTitle: "Selective Aerobic Oxidation of Biomass Furans",
        pageNumber: 3,
        items,
      });

      expect(tables).toHaveLength(1);
      const table = tables[0];
      expect(table.paperId).toBe("paper-hmf-01");
      expect(table.pageNumber).toBe(3);
      expect(table.caption).toContain("Table 1.");
      expect(table.headers).toEqual([
        "Entry",
        "Substrate",
        "Product",
        "Catalyst",
        "Solvent",
        "Temp (°C)",
        "Time (h)",
        "Yield (%)",
        "Sel. (%)",
      ]);

      // Verify empty cells stay aligned as "" instead of shifting columns left!
      expect(table.rows).toHaveLength(3);
      expect(table.rows[0]).toEqual([
        "1",
        "HMF",
        "DFF",
        "CuBr2",
        "MeCN",
        "80",
        "6",
        "94",
        "98",
      ]);
      expect(table.rows[1]).toEqual([
        "2",
        "HMF",
        "DFF",
        "",
        "MeCN",
        "80",
        "6",
        "7",
        "",
      ]);
      expect(table.rows[2]).toEqual([
        "3",
        "5-hydroxymethylfurfural",
        "FDCA",
        "Au-Pd/TiO2",
        "",
        "90",
        "4",
        "96.5",
        "99",
      ]);

      // Verify RFC 4180 CSV & GFM Markdown outputs
      const csvLines = table.csvText.split("\n");
      expect(csvLines[0]).toBe(
        "Entry,Substrate,Product,Catalyst,Solvent,Temp (°C),Time (h),Yield (%),Sel. (%)",
      );
      expect(csvLines[2]).toBe("2,HMF,DFF,,MeCN,80,6,7,");
      expect(table.markdownTable).toContain("| Entry | Substrate | Product |");
      expect(table.markdownTable).toContain("| --- | --- | --- |");

      // Verify structured reactionEntries + SMILES + reactionSmiles
      expect(table.reactionEntries).toHaveLength(3);
      expect(table.reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        substrateName: "HMF",
        substrateSmiles: "OCC1=CC=C(C=O)O1",
        productName: "DFF",
        productSmiles: "O=CC1=CC=C(C=O)O1",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>O=CC1=CC=C(C=O)O1",
        catalyst: "CuBr2",
        solvent: "MeCN",
        temperatureC: 80,
        timeHours: 6,
        yieldPercent: 94,
        selectivityPercent: 98,
      });
      expect(table.reactionEntries[1].catalyst).toBeUndefined();
      expect(table.reactionEntries[1].selectivityPercent).toBeUndefined();
      expect(table.reactionEntries[1].yieldPercent).toBe(7);

      expect(table.reactionEntries[2]).toMatchObject({
        entryLabel: "3",
        substrateSmiles: "OCC1=CC=C(C=O)O1",
        productSmiles: "OC(=O)C1=CC=C(C(=O)O)O1",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>OC(=O)C1=CC=C(C(=O)O)O1",
        catalyst: "Au-Pd/TiO2",
        temperatureC: 90,
        timeHours: 4,
        yieldPercent: 96.5,
        selectivityPercent: 99,
      });
      expect(table.reactionEntries[2].solvent).toBeUndefined();

      // Verify recognizedChemicals attached to table
      const canonicalNames = table.recognizedChemicals.map((c) => c.canonicalName);
      expect(canonicalNames).toContain("5-Hydroxymethylfurfural (HMF)");
      expect(canonicalNames).toContain("2,5-Diformylfuran (DFF)");
      expect(canonicalNames).toContain("2,5-Furandicarboxylic acid (FDCA)");
      expect(canonicalNames).toContain("CuBr2");
      expect(canonicalNames).toContain("MeCN");
    });

    it("supports Chinese table captions (表 1), RFC 4180 CSV escaping for commas/quotes, and ignores 2-column prose", () => {
      const items: PdfPositionedTextAtom[] = [
        // 2-column prose lines (only 2 columns of long text -> must NOT produce a false table)
        {
          str: "In recent years, Suzuki-Miyaura cross-coupling has enabled modular biaryl synthesis.",
          x: 48,
          y: 760,
        },
        {
          str: "Palladium catalysts paired with mild carbonate bases offer high functional group tolerance.",
          x: 315,
          y: 760,
        },
        {
          str: "However, solvent choice remains decisive for aryl bromide activation at moderate temperatures.",
          x: 48,
          y: 744,
        },
        {
          str: "Below we summarize representative results obtained across polar and ethereal solvents.",
          x: 315,
          y: 744,
        },

        // Chinese caption + table with commas inside cells requiring RFC 4180 quoting
        { str: "表 1 交叉偶联反应条件筛选", x: 48, y: 690 },
        { str: "序号", x: 48, y: 668 },
        { str: "底物", x: 100, y: 668 },
        { str: "产物", x: 210, y: 668 },
        { str: "催化剂", x: 310, y: 668 },
        { str: "溶剂", x: 410, y: 668 },
        { str: "收率 (%)", x: 495, y: 668 },

        { str: "1", x: 48, y: 646 },
        { str: "4-bromoanisole", x: 100, y: 646 },
        { str: "4-methoxybiphenyl", x: 210, y: 646 },
        { str: 'Pd(OAc)2, "5 mol%"', x: 310, y: 646 },
        { str: "1,4-Dioxane", x: 410, y: 646 },
        { str: "92%", x: 495, y: 646 },

        { str: "2", x: 48, y: 624 },
        { str: "bromobenzene", x: 100, y: 624 },
        { str: "biphenyl", x: 210, y: 624 },
        { str: "Pd(PPh3)4", x: 310, y: 624 },
        { str: "THF", x: 410, y: 624 },
        { str: "89%", x: 495, y: 624 },
      ];

      const tables = reconstructTablesFromPositionedItems({
        paperTitle: "Suzuki Cross-Coupling Study",
        pageNumber: 2,
        items,
      });

      expect(tables).toHaveLength(1);
      expect(tables[0].caption).toBe("表 1 交叉偶联反应条件筛选");
      // RFC 4180 quotes cell containing comma and escapes internal quotes as ""
      expect(tables[0].csvText).toContain('"Pd(OAc)2, ""5 mol%"""');
      expect(tables[0].reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        substrateSmiles: "COc1ccc(Br)cc1",
        productSmiles: "COc1ccc(-c2ccccc2)cc1",
        reactionSmiles: "COc1ccc(Br)cc1>>COc1ccc(-c2ccccc2)cc1",
        yieldPercent: 92,
      });
    });

    it("handles multiple tables on one page, uncaptioned >=3x3 grids, screen-space ascending Y, and split value+unit atoms", () => {
      // Top-down ascending Y coordinates with two tables on one page
      const items: PdfPositionedTextAtom[] = [
        // Table 1 (captioned)
        { str: "Table 1. Solvent effect", x: 40, y: 40 },
        { str: "Entry", x: 40, y: 60 },
        { str: "Solvent", x: 110, y: 60 },
        { str: "Temp", x: 200, y: 60 },
        { str: "Yield", x: 280, y: 60 },

        { str: "1", x: 40, y: 80 },
        { str: "MeCN", x: 110, y: 80 },
        { str: "80", x: 200, y: 80, width: 12 },
        { str: "°C", x: 215, y: 80, width: 14 },
        { str: "94", x: 280, y: 80, width: 12 },
        { str: "%", x: 294, y: 80, width: 8 },

        { str: "2", x: 40, y: 100 },
        { str: "DMSO", x: 110, y: 100 },
        { str: "353 K", x: 200, y: 100 },
        { str: "81%", x: 280, y: 100 },

        // Large vertical gap (> 60 pt) -> second uncaptioned 4-col x 3-row grid
        { str: "Entry", x: 40, y: 200 },
        { str: "Catalyst", x: 110, y: 200 },
        { str: "Time", x: 200, y: 200 },
        { str: "Yield (%)", x: 280, y: 200 },

        { str: "1", x: 40, y: 220 },
        { str: "Pd/C", x: 110, y: 220 },
        { str: "2 h", x: 200, y: 220 },
        { str: "88", x: 280, y: 220 },

        { str: "2", x: 40, y: 240 },
        { str: "Pt/C", x: 110, y: 240 },
        { str: "4 h", x: 200, y: 240 },
        { str: "93", x: 280, y: 240 },
      ];

      const tables = reconstructTablesFromPositionedItems({
        paperTitle: "Dual Table Page",
        pageNumber: 6,
        items,
      });

      expect(tables).toHaveLength(2);
      expect(tables[0].caption).toBe("Table 1. Solvent effect");
      expect(tables[0].rows[0]).toEqual(["1", "MeCN", "80 °C", "94%"]);
      expect(tables[0].reactionEntries[0]).toMatchObject({
        solvent: "MeCN",
        temperatureC: 80,
        yieldPercent: 94,
      });
      expect(tables[0].reactionEntries[1]).toMatchObject({
        solvent: "DMSO",
        temperatureC: 79.9,
        yieldPercent: 81,
      });

      expect(tables[1].caption).toContain("Dual Table Page · Table 2");
      expect(tables[1].reactionEntries).toHaveLength(2);
      expect(tables[1].reactionEntries[1]).toMatchObject({
        catalyst: "Pt/C",
        timeHours: 4,
        yieldPercent: 93,
      });
    });
  });

  describe("reconstructTablesFromPlainText", () => {
    it("reconstructs Markdown pipe tables, multi-space aligned tables, numbered screening entries, and OA XML <table> blocks", () => {
      // 1. Pipe table
      const pipeTables = reconstructTablesFromPlainText({
        paperId: "p-pipe",
        paperTitle: "Photochemical Pinacol & Benzhydrol Study",
        pageNumber: 4,
        text: [
          "Table S1. Photoreduction of benzophenone in alcoholic solvents",
          "| Entry | Substrate | Product | Solvent | Temp | Time | Yield (%) |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          "| 1 | benzophenone | benzhydrol | iPrOH | r.t. | 3 h | 95 |",
          "| 2 | benzophenone | benzopinacol | MeOH | 40 °C | 30 min | 84 |",
        ].join("\n"),
      });

      expect(pipeTables).toHaveLength(1);
      expect(pipeTables[0].caption).toContain("Table S1.");
      expect(pipeTables[0].reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        substrateSmiles: "O=C(c1ccccc1)c2ccccc2",
        productSmiles: "OC(c1ccccc1)c2ccccc2",
        reactionSmiles: "O=C(c1ccccc1)c2ccccc2>>OC(c1ccccc1)c2ccccc2",
        solvent: "iPrOH",
        temperatureC: 25,
        timeHours: 3,
        yieldPercent: 95,
      });
      expect(pipeTables[0].reactionEntries[1]).toMatchObject({
        entryLabel: "2",
        temperatureC: 40,
        timeHours: 0.5,
        yieldPercent: 84,
      });

      // 2. Multi-space aligned screening table with caption-inferred substrate->product
      const alignedTables = reconstructTablesFromPlainText({
        paperTitle: "Furfural Hydrogenation Paper",
        pageNumber: 5,
        text: [
          "Table 2. Optimization of hydrogenation of furfural to furfuryl alcohol",
          "Entry   Catalyst    Solvent   Temp (°C)   Time (h)   Yield (%)",
          "1       Pd/C        EtOH      60          4          91",
          "2       Pt/C        iPrOH     50          2          97",
          "3       CuBr2       MeCN      80          6          trace",
        ].join("\n"),
      });

      expect(alignedTables).toHaveLength(1);
      expect(alignedTables[0].reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        substrateSmiles: "O=CC1=CC=CO1",
        productSmiles: "OCC1=CC=CO1",
        reactionSmiles: "O=CC1=CC=CO1>>OCC1=CC=CO1",
        catalyst: "Pd/C",
        solvent: "EtOH",
        temperatureC: 60,
        timeHours: 4,
        yieldPercent: 91,
      });
      // Never fabricate numeric yield for "trace"
      expect(alignedTables[0].reactionEntries[2].yieldPercent).toBeUndefined();

      // 3. Inline numbered screening lines ("Entry 1 ... 94%")
      const inlineTables = reconstructTablesFromPlainText({
        paperTitle: "Inline Screening",
        text: [
          "Table 3. Screening entries",
          "Entry 1: HMF, DFF, TEMPO, MeCN, 80 °C, 6 h, 94% yield, 99% selectivity",
          "Entry 2: HMF, DFF, CuBr2, DMF, 70 °C, 8 h, 86% yield, 95% selectivity",
        ].join("\n"),
      });
      expect(inlineTables).toHaveLength(1);
      expect(inlineTables[0].reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        catalyst: "TEMPO",
        solvent: "MeCN",
        temperatureC: 80,
        timeHours: 6,
        yieldPercent: 94,
        selectivityPercent: 99,
      });

      // 4. JATS / HTML OA XML snippet
      const xmlTables = reconstructTablesFromPlainText({
        paperTitle: "OA XML Paper",
        text: `
          <table-wrap id="tbl1">
            <label>Table 1</label>
            <caption><p>Oxidation of benzyl alcohol to benzaldehyde</p></caption>
            <table>
              <thead>
                <tr><th>Entry</th><th>Catalyst</th><th>Solvent</th><th>Temp</th><th>Yield (%)</th></tr>
              </thead>
              <tbody>
                <tr><td>1</td><td>TEMPO</td><td>DCM</td><td>25 &deg;C</td><td>93</td></tr>
                <tr><td>2</td><td>CuCl2</td><td>Toluene</td><td>80 &deg;C</td><td>88</td></tr>
              </tbody>
            </table>
          </table-wrap>
        `,
      });
      expect(xmlTables).toHaveLength(1);
      expect(xmlTables[0].caption).toContain("Table 1");
      expect(xmlTables[0].reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        substrateSmiles: "OCc1ccccc1",
        productSmiles: "O=Cc1ccccc1",
        reactionSmiles: "OCc1ccccc1>>O=Cc1ccccc1",
        catalyst: "TEMPO",
        solvent: "DCM",
        temperatureC: 25,
        yieldPercent: 93,
      });
    });

    it("reconstructs biomass furan cascade oxidation tables (HMF -> FFCA -> FDCA) with accurate step and terminal reactionSmiles", () => {
      // 1. Caption-driven cascade: HMF -> FFCA -> FDCA
      const cascadeCaptionTables = reconstructTablesFromPlainText({
        paperId: "p-furan-cascade",
        paperTitle: "Aerobic Cascade Valorization of Biomass Furans",
        pageNumber: 3,
        text: [
          "Table 1. Aerobic oxidation of HMF -> FFCA -> FDCA over metal oxide catalysts",
          "| Entry | Catalyst | Base | Solvent | Temp (°C) | Time (h) | Yield (%) | Sel. (%) |",
          "| --- | --- | --- | --- | --- | --- | --- | --- |",
          "| 1 | MnO2 | NaHCO3 | H2O | 100 | 6 | 93.4 | 97.5 |",
          "| 2 | Au-Pd/TiO2 | Na2CO3 | H2O | 95 | 4 | 98.1 | 99.2 |",
        ].join("\n"),
      });

      expect(cascadeCaptionTables).toHaveLength(1);
      const captionTable = cascadeCaptionTables[0];
      expect(captionTable.reactionEntries).toHaveLength(2);
      expect(captionTable.reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        substrateName: "HMF",
        substrateSmiles: "OCC1=CC=C(C=O)O1",
        productName: "FDCA",
        productSmiles: "OC(=O)C1=CC=C(C(=O)O)O1",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>OC(=O)C1=CC=C(C(=O)O)O1",
        catalyst: "MnO2",
        solvent: "H2O",
        temperatureC: 100,
        timeHours: 6,
        yieldPercent: 93.4,
        selectivityPercent: 97.5,
      });

      const chemByFormula = new Map(
        captionTable.recognizedChemicals.map((c) => [c.molecularFormula, c]),
      );
      expect(chemByFormula.get("C6H6O3")?.canonicalName).toContain("HMF");
      expect(chemByFormula.get("C6H4O4")?.canonicalName).toContain("FFCA");
      expect(chemByFormula.get("C6H4O5")?.canonicalName).toContain("FDCA");
      expect(chemByFormula.get("MnO2")?.canonicalName).toBe("MnO2");

      // 2. Explicit Reaction column with stepwise and cascade furan oxidation pathways
      const reactionColTables = reconstructTablesFromPlainText({
        paperTitle: "Stepwise HMF Oxidation Kinetics",
        pageNumber: 5,
        text: [
          "Table 2. Stepwise and cascade furan oxidation benchmarks",
          "| Entry | Reaction | Catalyst | Solvent | Temp (°C) | Yield (%) |",
          "| --- | --- | --- | --- | --- | --- |",
          "| 1 | HMF -> HMFCA | CeO2 | H2O | 70 | 89 |",
          "| 2 | HMF -> FFCA | MnO2 | MeCN | 85 | 92 |",
          "| 3 | FFCA -> FDCA | Au/TiO2 | H2O | 90 | 97 |",
          "| 4 | HMF -> FFCA -> FDCA | Au-Pd/TiO2 | H2O | 100 | 96 |",
        ].join("\n"),
      });

      expect(reactionColTables).toHaveLength(1);
      const entries = reactionColTables[0].reactionEntries;
      expect(entries).toHaveLength(4);
      expect(entries[0]).toMatchObject({
        substrateName: "HMF",
        productName: "HMFCA",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>OCC1=CC=C(C(=O)O)O1",
        yieldPercent: 89,
      });
      expect(entries[1]).toMatchObject({
        substrateName: "HMF",
        productName: "FFCA",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>O=CC1=CC=C(C(=O)O)O1",
        yieldPercent: 92,
      });
      expect(entries[2]).toMatchObject({
        substrateName: "FFCA",
        productName: "FDCA",
        reactionSmiles: "O=CC1=CC=C(C(=O)O)O1>>OC(=O)C1=CC=C(C(=O)O)O1",
        yieldPercent: 97,
      });
      expect(entries[3]).toMatchObject({
        substrateName: "HMF",
        productName: "FDCA",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>OC(=O)C1=CC=C(C(=O)O)O1",
        yieldPercent: 96,
      });
    });
  });

  describe("recognizeChemicalEntitiesInText", () => {
    it("recognizes biomass furans, carbonyls, cross-coupling reagents, solvents, bases, oxidants, and catalysts with accurate SMILES", () => {
      const sample = [
        "Biomass furans: 5-hydroxymethylfurfural (HMF), 2,5-diformylfuran (DFF), FDCA, HMFCA, FFCA, furfural, furfuryl alcohol.",
        "Carbonyls & coupling: benzophenone, benzhydrol, benzopinacol, acetophenone, benzaldehyde, benzyl alcohol, bromobenzene, 4-bromoanisole, 4-bromotoluene, phenylboronic acid, biphenyl, 4-methoxybiphenyl, aniline, morpholine.",
        "Solvents: MeCN/H2O, Toluene, DMF, DMSO, THF, 1,4-Dioxane, MeOH, EtOH, iPrOH, DCM, EtOAc.",
        "Catalysts & reagents: TEMPO, K2CO3, Cs2CO3, Et3N, DBU, TBHP, H2O2, Pd(OAc)2, CuBr2.",
      ].join(" ");

      const entities = recognizeChemicalEntitiesInText(sample, 7);
      expect(entities.length).toBeGreaterThanOrEqual(38);
      expect(entities.every((e) => e.pageNumber === 7)).toBe(true);

      const bySmiles = new Map(entities.map((e) => [e.smiles, e]));
      expect(bySmiles.get("OCC1=CC=C(C=O)O1")?.canonicalName).toContain("HMF");
      expect(bySmiles.get("O=CC1=CC=C(C=O)O1")?.canonicalName).toContain("DFF");
      expect(bySmiles.get("OC(=O)C1=CC=C(C(=O)O)O1")?.canonicalName).toContain("FDCA");
      expect(bySmiles.get("O=CC1=CC=CO1")?.canonicalName).toBe("Furfural");
      expect(bySmiles.get("O=C(c1ccccc1)c2ccccc2")?.canonicalName).toBe("Benzophenone");
      expect(bySmiles.get("OC(c1ccccc1)c2ccccc2")?.canonicalName).toBe("Benzhydrol");
      expect(bySmiles.get("CC#N")?.role).toBe("solvent");
      expect(bySmiles.get("O")?.canonicalName).toBe("H2O");
      expect(bySmiles.get("Cc1ccccc1")?.canonicalName).toBe("Toluene");
      expect(bySmiles.get("CN(C)C=O")?.canonicalName).toBe("DMF");
      expect(bySmiles.get("CS(=O)C")?.canonicalName).toBe("DMSO");
      expect(bySmiles.get("C1CCOC1")?.canonicalName).toBe("THF");
      expect(bySmiles.get("C1COCCO1")?.canonicalName).toBe("1,4-Dioxane");
      expect(bySmiles.get("CO")?.canonicalName).toBe("MeOH");
      expect(bySmiles.get("CCO")?.canonicalName).toBe("EtOH");
      expect(bySmiles.get("CC(C)O")?.canonicalName).toBe("iPrOH");
      expect(bySmiles.get("ClCCl")?.canonicalName).toBe("DCM");
      expect(bySmiles.get("CCOC(=O)C")?.canonicalName).toBe("EtOAc");
      expect(bySmiles.get("CCN(CC)CC")?.canonicalName).toBe("Et3N");
      expect(bySmiles.get("OO")?.canonicalName).toBe("H2O2");
    });

    it("parses IUPAC mono-substituted derivatives (4-methyl / 4-chloro / 4-fluoro / 4-nitro + benzaldehyde / acetophenone / aniline / bromobenzene)", () => {
      const text =
        "Substrates screened included 4-methylbenzaldehyde, 4-chloro-acetophenone, 4-fluoroaniline, 4-nitrobromobenzene, and 3-methoxybenzoic acid.";

      const entities = recognizeChemicalEntitiesInText(text, 12);
      expect(entities).toHaveLength(5);
      expect(entities.every((e) => e.confidence === "iupac-rule")).toBe(true);

      expect(entities[0]).toMatchObject({
        canonicalName: "4-Methylbenzaldehyde",
        smiles: "O=Cc1ccc(C)cc1",
        molecularFormula: "C8H8O",
        confidence: "iupac-rule",
        pageNumber: 12,
      });
      expect(entities[1]).toMatchObject({
        canonicalName: "4-Chloroacetophenone",
        smiles: "CC(=O)c1ccc(Cl)cc1",
        molecularFormula: "C8H7ClO",
        confidence: "iupac-rule",
      });
      expect(entities[2]).toMatchObject({
        canonicalName: "4-Fluoroaniline",
        smiles: "Nc1ccc(F)cc1",
        molecularFormula: "C6H6FN",
        confidence: "iupac-rule",
      });
      expect(entities[3]).toMatchObject({
        canonicalName: "4-Nitrobromobenzene",
        smiles: "Brc1ccc([N+](=O)[O-])cc1",
        molecularFormula: "C6H4BrNO2",
        confidence: "iupac-rule",
      });
      expect(entities[4]).toMatchObject({
        canonicalName: "3-Methoxybenzoic acid",
        smiles: "OC(=O)c1cc(OC)ccc1",
        molecularFormula: "C8H8O3",
        confidence: "iupac-rule",
      });
    });

    it("prevents overlapping substring false-positives (e.g. TiO2 does not emit O2, CH2Cl2 does not emit H2, 5-hydroxymethylfurfural does not emit furfural)", () => {
      const entities = recognizeChemicalEntitiesInText(
        "Catalyzed by Au-Pd/TiO2 in CH2Cl2 for oxidation of 5-hydroxymethylfurfural.",
      );
      const names = entities.map((e) => e.canonicalName);
      expect(names).toEqual([
        "Au-Pd/TiO2",
        "DCM",
        "5-Hydroxymethylfurfural (HMF)",
      ]);
    });

    it("recognizes expanded 200+ compound dictionary including biomass valorization platform molecules, photocatalysts/dyes, and phosphine ligands/reagents", () => {
      // 1. Biomass valorization family
      const biomassEntities = recognizeChemicalEntitiesInText(
        "Biomass valorization of HMF via HMFCA and FFCA to 2,5-furandicarboxylic acid (FDCA), alongside furfural, furfuryl alcohol, levulinic acid, gamma-valerolactone (GVL), and maleic anhydride.",
        2,
      );
      const biomassByFormula = new Map(
        biomassEntities.map((e) => [e.molecularFormula, e]),
      );
      expect(biomassByFormula.get("C6H6O3")?.canonicalName).toContain("HMF");
      expect(biomassByFormula.get("C6H6O4")).toMatchObject({
        canonicalName: "5-Hydroxymethyl-2-furancarboxylic acid (HMFCA)",
        smiles: "OCC1=CC=C(C(=O)O)O1",
        role: "product",
      });
      expect(biomassByFormula.get("C6H4O4")).toMatchObject({
        canonicalName: "5-Formyl-2-furancarboxylic acid (FFCA)",
        smiles: "O=CC1=CC=C(C(=O)O)O1",
        role: "product",
      });
      expect(biomassByFormula.get("C6H4O5")).toMatchObject({
        canonicalName: "2,5-Furandicarboxylic acid (FDCA)",
        smiles: "OC(=O)C1=CC=C(C(=O)O)O1",
        role: "product",
      });
      expect(biomassByFormula.get("C5H4O2")?.canonicalName).toBe("Furfural");
      expect(biomassByFormula.get("C5H6O2")?.canonicalName).toBe(
        "Furfuryl alcohol",
      );
      expect(biomassByFormula.get("C5H8O3")?.canonicalName).toBe(
        "Levulinic acid",
      );
      expect(biomassByFormula.get("C5H8O2")?.canonicalName).toContain("GVL");
      expect(biomassByFormula.get("C4H2O3")?.canonicalName).toBe(
        "Maleic anhydride",
      );

      // 2. Photocatalysts, organic dyes & oxide semiconductors
      const photoEntities = recognizeChemicalEntitiesInText(
        "Photocatalysts screened: 4CzIPN, Eosin Y, Rose Bengal, Methylene Blue, Mes-Acr+, TiO2, CeO2, and MnO2.",
        8,
      );
      const photoByName = new Map(
        photoEntities.map((e) => [e.canonicalName, e]),
      );
      expect(photoByName.get("4CzIPN")).toMatchObject({
        molecularFormula: "C56H32N6",
        role: "catalyst",
      });
      expect(photoByName.get("Eosin Y")).toMatchObject({
        smiles: "O=C1OC2(c3ccccc31)c1cc(Br)c(O)c(Br)c1Oc1c2cc(Br)c(O)c1Br",
        molecularFormula: "C20H8Br4O5",
        role: "catalyst",
      });
      expect(photoByName.get("Rose Bengal")).toMatchObject({
        molecularFormula: "C20H4Cl4I4O5",
        role: "catalyst",
      });
      expect(photoByName.get("Methylene Blue")).toMatchObject({
        molecularFormula: "C16H18ClN3S",
        role: "catalyst",
      });
      expect(
        photoByName.get("9-Mesityl-10-methylacridinium (Mes-Acr+)"),
      ).toMatchObject({
        rawToken: "Mes-Acr+",
        smiles: "Cc1cc(C)c(-c2c3ccccc3[n+](C)c3ccccc23)c(C)c1",
        molecularFormula: "C23H22N+",
        role: "catalyst",
      });
      expect(photoByName.get("TiO2")?.role).toBe("catalyst");
      expect(photoByName.get("CeO2")?.role).toBe("catalyst");
      expect(photoByName.get("MnO2")).toMatchObject({
        smiles: "O=[Mn]=O",
        molecularFormula: "MnO2",
        role: "catalyst",
      });

      // Also verify lowercase "acridinium" alias resolves to the acridinium photocatalyst record
      const acridiniumAlias = recognizeChemicalEntitiesInText(
        "Catalyzed by an acridinium photoredox catalyst.",
      );
      expect(acridiniumAlias[0]?.canonicalName).toContain("Mes-Acr+");

      // 3. Phosphine ligands & cross-coupling bases / halogenation / borylation reagents
      const ligandReagentEntities = recognizeChemicalEntitiesInText(
        "Cross-coupling cocktail: triphenylphosphine (PPh3), BINAP, Xantphos, SPhos, RuPhos, XPhos, KOtBu, Cs2CO3, K3PO4, DIPEA, DBU, NBS, NCS, Selectfluor, and B2pin2.",
        9,
      );
      const lrByName = new Map(
        ligandReagentEntities.map((e) => [e.canonicalName, e]),
      );
      expect(lrByName.get("PPh3")).toMatchObject({
        molecularFormula: "C18H15P",
        role: "ligand",
      });
      expect(lrByName.get("BINAP")).toMatchObject({
        molecularFormula: "C44H32P2",
        role: "ligand",
      });
      expect(lrByName.get("Xantphos")).toMatchObject({
        molecularFormula: "C39H32OP2",
        role: "ligand",
      });
      expect(lrByName.get("SPhos")).toMatchObject({
        molecularFormula: "C26H35O2P",
        role: "ligand",
      });
      expect(lrByName.get("RuPhos")).toMatchObject({
        molecularFormula: "C30H43O2P",
        role: "ligand",
      });
      expect(lrByName.get("XPhos")).toMatchObject({
        molecularFormula: "C33H49P",
        role: "ligand",
      });
      expect(lrByName.get("KOtBu")?.role).toBe("reagent");
      expect(lrByName.get("Cs2CO3")?.role).toBe("reagent");
      expect(lrByName.get("K3PO4")?.role).toBe("reagent");
      expect(lrByName.get("DIPEA")?.molecularFormula).toBe("C8H19N");
      expect(lrByName.get("DBU")?.molecularFormula).toBe("C9H16N2");
      expect(lrByName.get("NBS")?.molecularFormula).toBe("C4H4BrNO2");
      expect(lrByName.get("NCS")).toMatchObject({
        smiles: "O=C1CCC(=O)N1Cl",
        molecularFormula: "C4H4ClNO2",
        role: "reagent",
      });
      expect(lrByName.get("Selectfluor")).toMatchObject({
        molecularFormula: "C7H14B2ClF9N2",
        role: "reagent",
      });
      expect(lrByName.get("B2pin2")).toMatchObject({
        smiles: "CC1(C)OB(B2OC(C)(C)C(C)(C)O2)OC1(C)C",
        molecularFormula: "C12H24B2O4",
        role: "reagent",
      });

      // 4. Verify >= 200 distinct exact-dictionary compounds are recognized accurately
      const catalogSweepTokens = [
        "HMF", "DFF", "FDCA", "HMFCA", "FFCA", "furfural", "furfuryl alcohol",
        "BHMF", "2,5-dimethylfuran", "2-methylfuran", "furan", "2-furoic acid",
        "THFA", "BHMTHF", "levulinic acid", "GVL", "methyl levulinate",
        "ethyl levulinate", "maleic anhydride", "maleic acid", "succinic acid",
        "lactic acid", "glucose", "fructose", "xylose", "glycerol", "5-MF",
        "CMF", "DMFDCA", "THFDCA", "2(5H)-furanone", "GBL", "delta-valerolactone",
        "caprolactone", "fumaric acid", "itaconic acid", "adipic acid",
        "glutaric acid", "malonic acid", "oxalic acid", "glycolic acid",
        "pyruvic acid", "ethylene glycol", "1,2-propanediol", "1,3-propanediol",
        "1,4-butanediol", "1,5-pentanediol", "1,6-hexanediol", "cyclopentanone",
        "cyclopentanol", "sorbitol", "isosorbide", "guaiacol", "syringol",
        "vanillin", "eugenol", "benzophenone", "benzhydrol", "benzopinacol",
        "acetophenone", "1-phenylethanol", "2-phenylethanol", "benzaldehyde",
        "benzyl alcohol", "benzoic acid", "methyl benzoate", "cinnamaldehyde",
        "cinnamyl alcohol", "propiophenone", "cyclohexanone", "cyclohexanol",
        "styrene", "styrene oxide", "ethylbenzene", "phenylacetylene",
        "stilbene", "benzil", "benzoin", "9-fluorenone", "anthraquinone",
        "chalcone", "methyl cinnamate", "methyl acrylate", "ethyl acrylate",
        "naphthalene", "1-bromonaphthalene", "2-bromonaphthalene",
        "bromobenzene", "chlorobenzene", "iodobenzene", "fluorobenzene",
        "4-bromoanisole", "4-chloroanisole", "4-iodoanisole", "4-bromotoluene",
        "4-bromoacetophenone", "4-bromobenzonitrile", "phenylboronic acid",
        "PhBpin", "4-methoxyphenylboronic acid", "4-tolylboronic acid",
        "biphenyl", "4-methoxybiphenyl", "4-methylbiphenyl", "4-acetylbiphenyl",
        "4-cyanobiphenyl", "aniline", "diphenylamine", "morpholine",
        "4-phenylmorpholine", "piperidine", "pyrrolidine", "benzylamine",
        "nitrobenzene", "phenol", "anisole", "benzonitrile", "indole",
        "pyridine", "2-bromopyridine", "3-bromopyridine", "2-bromothiophene",
        "thiophene", "pyrrole", "imidazole", "quinoline", "isoquinoline",
        "benzofuran", "benzothiophene", "benzothiazole", "benzoxazole",
        "benzimidazole", "carbazole", "MeCN", "Toluene", "DMF", "DMSO", "THF",
        "2-MeTHF", "1,4-dioxane", "MeOH", "EtOH", "iPrOH", "1-butanol",
        "t-BuOH", "H2O", "DCM", "DCE", "chloroform", "CDCl3", "EtOAc",
        "acetone", "DMAc", "NMP", "diethyl ether", "MTBE", "DME", "n-hexane",
        "cyclohexane", "p-xylene", "acetic acid", "benzene", "HFIP", "TFE",
        "PhCF3", "CPME", "sulfolane", "propylene carbonate", "TEMPO", "ABNO",
        "NHPI", "K2CO3", "Cs2CO3", "Na2CO3", "NaHCO3", "KOH", "NaOH", "KOtBu",
        "NaOtBu", "LiOtBu", "K3PO4", "KOAc", "NaOAc", "CsF", "KF", "Et3N",
        "DIPEA", "DBU", "DABCO", "DMAP", "2,6-lutidine", "TBHP", "H2O2", "O2",
        "H2", "formic acid", "NaBH4", "mCPBA", "NBS", "NCS", "NIS",
        "Selectfluor", "NFSI", "B2pin2", "HBpin", "PhI(OAc)2", "DDQ",
        "K2S2O8", "Na2S2O8", "DTBP", "BPO", "NaH", "Ag2CO3", "AgOAc", "AIBN",
        "TFA", "TsOH", "TfOH", "Pd(OAc)2", "PdCl2", "Pd(PPh3)4", "Pd2(dba)3",
        "Pd/C", "Pt/C", "Au-Pd/TiO2", "Au/TiO2", "TiO2", "CeO2", "MnO2", "ZnO",
        "ZrO2", "WO3", "V2O5", "CuO", "Cu2O", "CuBr2", "CuCl2", "CuI",
        "Cu(OAc)2", "NiCl2", "NiBr2", "FeCl3", "ZnCl2", "AlCl3", "CoCl2",
        "RuCl3", "PPh3", "bpy", "phen", "XPhos", "SPhos", "RuPhos", "DavePhos",
        "JohnPhos", "BrettPhos", "Xantphos", "BINAP", "PCy3", "P(t-Bu)3",
        "P(o-tol)3", "dppe", "dppp", "dppb", "TMEDA", "Eosin Y", "Rose Bengal",
        "Methylene Blue", "Mes-Acr+", "4CzIPN", "Rhodamine B", "Fluorescein",
        "Riboflavin", "Thioxanthone", "Xanthone",
      ];

      const allRecognized = recognizeChemicalEntitiesInText(
        catalogSweepTokens.join(" ; "),
      ).filter((e) => e.confidence === "exact-dictionary");
      expect(allRecognized.length).toBeGreaterThanOrEqual(210);
      for (const chem of allRecognized) {
        expect(chem.canonicalName.length).toBeGreaterThan(0);
        expect(chem.smiles.length).toBeGreaterThan(0);
        expect(chem.molecularFormula).toBeTruthy();
      }
    });

    it("parses di-substituted IUPAC benzenes (3,5-dimethoxybenzaldehyde, 2,4-dichlorobromobenzene, and 2,4-/2,6-/3,4-/3,5- aromatic families)", () => {
      const sample = [
        "3,5-dimethoxybenzaldehyde",
        "2,4-dichlorobromobenzene",
        "2,6-difluorotoluene",
        "3,4-dimethylaniline",
        "3,5-dinitrobenzoic acid",
        "2,4-dimethoxyacetophenone",
        "2,6-dimethylphenol",
        "3,5-bis(trifluoromethyl)benzaldehyde",
        "4-bromo-2-fluorobenzaldehyde",
      ].join(", ");

      const entities = recognizeChemicalEntitiesInText(sample, 14);
      expect(entities).toHaveLength(9);
      expect(entities.every((e) => e.confidence === "iupac-rule")).toBe(true);

      expect(entities[0]).toMatchObject({
        canonicalName: "3,5-Dimethoxybenzaldehyde",
        smiles: "O=Cc1cc(OC)cc(OC)c1",
        molecularFormula: "C9H10O3",
        role: "substrate",
        pageNumber: 14,
      });
      expect(entities[1]).toMatchObject({
        canonicalName: "2,4-Dichlorobromobenzene",
        smiles: "Brc1c(Cl)cc(Cl)cc1",
        molecularFormula: "C6H3BrCl2",
        role: "substrate",
      });
      expect(entities[2]).toMatchObject({
        canonicalName: "2,6-Difluorotoluene",
        smiles: "Cc1c(F)cccc1F",
        molecularFormula: "C7H6F2",
        role: "substrate",
      });
      expect(entities[3]).toMatchObject({
        canonicalName: "3,4-Dimethylaniline",
        smiles: "Nc1cc(C)c(C)cc1",
        molecularFormula: "C8H11N",
        role: "substrate",
      });
      expect(entities[4]).toMatchObject({
        canonicalName: "3,5-Dinitrobenzoic acid",
        smiles: "OC(=O)c1cc([N+](=O)[O-])cc([N+](=O)[O-])c1",
        molecularFormula: "C7H4N2O6",
        role: "product",
      });
      expect(entities[5]).toMatchObject({
        canonicalName: "2,4-Dimethoxyacetophenone",
        smiles: "CC(=O)c1c(OC)cc(OC)cc1",
        molecularFormula: "C10H12O3",
        role: "substrate",
      });
      expect(entities[6]).toMatchObject({
        canonicalName: "2,6-Dimethylphenol",
        smiles: "Oc1c(C)cccc1C",
        molecularFormula: "C8H10O",
        role: "substrate",
      });
      expect(entities[7]).toMatchObject({
        canonicalName: "3,5-Bis(trifluoromethyl)benzaldehyde",
        smiles: "O=Cc1cc(C(F)(F)F)cc(C(F)(F)F)c1",
        molecularFormula: "C9H4F6O",
        role: "substrate",
      });
      expect(entities[8]).toMatchObject({
        canonicalName: "4-Bromo-2-fluorobenzaldehyde",
        smiles: "O=Cc1c(F)cc(Br)cc1",
        molecularFormula: "C7H4BrFO",
        role: "substrate",
      });

      // Full combinatorial verification across all 4 locant pairs x 5 di-substituents x 7 parent scaffolds = 140 compounds
      const locants = ["2,4", "2,6", "3,4", "3,5"] as const;
      const diSubs = [
        "dichloro",
        "difluoro",
        "dimethyl",
        "dimethoxy",
        "dinitro",
      ] as const;
      const parents = [
        "benzaldehyde",
        "acetophenone",
        "aniline",
        "bromobenzene",
        "benzoic acid",
        "phenol",
        "toluene",
      ] as const;

      const generatedNames: string[] = [];
      for (const loc of locants) {
        for (const sub of diSubs) {
          for (const parent of parents) {
            generatedNames.push(`${loc}-${sub}${parent}`);
          }
        }
      }
      expect(generatedNames).toHaveLength(140);

      const matrixEntities = recognizeChemicalEntitiesInText(
        generatedNames.join(" | "),
      );
      expect(matrixEntities).toHaveLength(140);
      for (const item of matrixEntities) {
        expect(item.confidence).toBe("iupac-rule");
        expect(item.smiles).toMatch(/c1.*1/);
        expect(item.molecularFormula).toMatch(/^C\d+H\d+/);
      }
    });
  });

  describe("requestLiteratureDrawHandoff & consumeLiteratureDrawHandoff", () => {
    it("stores payload in memory + sessionStorage, dispatches CustomEvent, enforces 120s TTL, and consumes once", () => {
      const store = new Map<string, string>();
      const dispatchedEvents: CustomEvent<LiteratureDrawHandoffPayload>[] = [];

      const mockWindow = {
        sessionStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
          removeItem: (k: string) => {
            store.delete(k);
          },
        },
        dispatchEvent: (ev: Event) => {
          dispatchedEvents.push(ev as CustomEvent<LiteratureDrawHandoffPayload>);
          return true;
        },
      };

      vi.stubGlobal("window", mockWindow);

      const payload: LiteratureDrawHandoffPayload = {
        label: "5-Hydroxymethylfurfural -> 2,5-Diformylfuran",
        smiles: "OCC1=CC=C(C=O)O1",
        reactionSmiles: "OCC1=CC=C(C=O)O1>>O=CC1=CC=C(C=O)O1",
        molecularFormula: "C6H6O3",
        sourceRef: "[#1 p.3]",
        paperTitle: "Selective Aerobic Oxidation of HMF",
        createdAt: Date.now(),
      };

      requestLiteratureDrawHandoff(payload);

      expect(
        store.get("illuminate:pending-literature-draw-handoff"),
      ).toBeTruthy();
      expect(dispatchedEvents).toHaveLength(1);
      expect(dispatchedEvents[0].type).toBe(
        ILLUMINATE_LITERATURE_DRAW_HANDOFF_EVENT,
      );
      expect(dispatchedEvents[0].detail).toEqual(payload);

      const consumed = consumeLiteratureDrawHandoff();
      expect(consumed).toEqual(payload);
      expect(
        store.get("illuminate:pending-literature-draw-handoff"),
      ).toBeUndefined();
      expect(consumeLiteratureDrawHandoff()).toBeUndefined();

      // Verify sessionStorage fallback when in-memory state was cleared (e.g. across route reload)
      store.set(
        "illuminate:pending-literature-draw-handoff",
        JSON.stringify(payload),
      );
      expect(consumeLiteratureDrawHandoff()).toEqual(payload);

      // Verify 120s TTL expiration
      const expiredPayload: LiteratureDrawHandoffPayload = {
        ...payload,
        createdAt: Date.now() - 125_000,
      };
      store.set(
        "illuminate:pending-literature-draw-handoff",
        JSON.stringify(expiredPayload),
      );
      expect(consumeLiteratureDrawHandoff()).toBeUndefined();
    });
  });

  describe("Footnote-annotated table numeric parsing & Mod-10 verified CAS enrichment", () => {
    it("parses superscript footnotes (94.2ᵃ, 96ᵇ), bracketed notes (88.5% [c]), parenthetical isolated yields (92% (89%)), >99, explicit 0, and unquantified n.d./trace cleanly", () => {
      const footnotePipeTables = reconstructTablesFromPlainText({
        paperId: "p-footnotes",
        paperTitle: "Footnote Screening Benchmark",
        pageNumber: 3,
        text: [
          "Table 1. Aerobic oxidation of HMF to DFF with footnote-annotated screening cells",
          "| Entryᵃ | Catalystᵇ | Solvent | Temp (°C)ᵃ | Time (h)ᵇ | Yield (%)ᶜ | Sel. (%)ᵈ |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          "| 1 | Au-Pd/TiO2 | MeCN | 80ᵃ | 6ᵇ | 94.2ᵃ | 96ᵇ |",
          "| 2 | Pd(OAc)2 | DMF | 90 [a] | 4 [b] | 88.5% [c] | >99 |",
          "| 3 | TEMPO | Toluene | 75 | 8 | 92% (89%) | 95 (91) |",
          "| 4 | CuBr2 | DMSO | 60 | 12 | n.d. (0%) | trace (0) |",
          "| 5 | MnO2 | H2O | r.t.ᵃ | 2 | n.d.ᵃ | trace [c] |",
        ].join("\n"),
      });

      expect(footnotePipeTables).toHaveLength(1);
      const entries = footnotePipeTables[0].reactionEntries;
      expect(entries).toHaveLength(5);

      expect(entries[0]).toMatchObject({
        entryLabel: "1",
        catalyst: "Au-Pd/TiO2",
        solvent: "MeCN",
        temperatureRaw: "80 °C",
        temperatureC: 80,
        timeRaw: "6 h",
        timeHours: 6,
        yieldPercent: 94.2,
        selectivityPercent: 96,
      });
      expect(entries[1]).toMatchObject({
        entryLabel: "2",
        catalyst: "Pd(OAc)2",
        solvent: "DMF",
        temperatureRaw: "90 °C",
        temperatureC: 90,
        timeRaw: "4 h",
        timeHours: 4,
        yieldPercent: 88.5,
        selectivityPercent: 99,
      });
      expect(entries[2]).toMatchObject({
        entryLabel: "3",
        yieldPercent: 92,
        selectivityPercent: 95,
      });
      expect(entries[3]).toMatchObject({
        entryLabel: "4",
        yieldPercent: 0,
        selectivityPercent: 0,
      });
      expect(entries[4].temperatureC).toBe(25);
      expect(entries[4].yieldPercent).toBeUndefined();
      expect(entries[4].selectivityPercent).toBeUndefined();

      // Also verify positioned PDF atoms where superscript footnotes or parenthetical yields are split atoms
      const splitFootnoteAtoms: PdfPositionedTextAtom[] = [
        { str: "Table 2. Oxidation of benzaldehyde to benzoic acid", x: 50, y: 700 },
        { str: "Entry", x: 50, y: 676 },
        { str: "Catalyst", x: 120, y: 676 },
        { str: "Solvent", x: 220, y: 676 },
        { str: "Conv. (%)", x: 320, y: 676 },
        { str: "Sel. (%)", x: 420, y: 676 },

        { str: "1", x: 50, y: 652 },
        { str: "Pd(OAc)2", x: 120, y: 652 },
        { str: "MeCN", x: 220, y: 652 },
        { str: "94.2", x: 320, y: 652 },
        { str: "ᵃ", x: 342, y: 653 },
        { str: "92%", x: 420, y: 652 },
        { str: "(89%)", x: 444, y: 652 },

        { str: "2", x: 50, y: 628 },
        { str: "TEMPO", x: 120, y: 628 },
        { str: "DCM", x: 220, y: 628 },
        { str: "88.5%", x: 320, y: 628 },
        { str: "[c]", x: 346, y: 628 },
        { str: ">99", x: 420, y: 628 },
      ];

      const positioned = reconstructTablesFromPositionedItems({
        paperTitle: "Split Atom Footnotes",
        pageNumber: 4,
        items: splitFootnoteAtoms,
      });
      expect(positioned).toHaveLength(1);
      expect(positioned[0].headers).toHaveLength(5);
      expect(positioned[0].rows[0]).toEqual([
        "1",
        "Pd(OAc)2",
        "MeCN",
        "94.2ᵃ",
        "92% (89%)",
      ]);
      expect(positioned[0].reactionEntries[0]).toMatchObject({
        yieldPercent: 94.2,
        selectivityPercent: 92,
      });
      expect(positioned[0].reactionEntries[1]).toMatchObject({
        yieldPercent: 88.5,
        selectivityPercent: 99,
      });
    });

    it("attaches 100% Mod-10 verified CAS numbers from curated dictionary & ±48-char context while rejecting invalid checksum lookalikes", () => {
      const sample = [
        "5-hydroxymethylfurfural (CAS: 67-47-0), FDCA, DFF, furfural, benzophenone, benzaldehyde, benzyl alcohol,",
        "MeCN, THF, DMSO, DMF, DCM, EtOAc, toluene, MeOH, EtOH, H2O2, K2CO3, Pd(OAc)2,",
        "4-methylbenzaldehyde (CAS: 104-87-0), 4-fluoroaniline, substrate 1a (371-40-4),",
        "and 4-chloroacetophenone (CAS: 99-91-9) with 4-nitrobromobenzene.",
      ].join(" ");

      const entities = recognizeChemicalEntitiesInText(sample, 2);
      const byName = new Map(entities.map((e) => [e.canonicalName, e]));

      expect(byName.get("5-Hydroxymethylfurfural (HMF)")?.casNumber).toBe("67-47-0");
      expect(byName.get("2,5-Furandicarboxylic acid (FDCA)")?.casNumber).toBe("3238-40-2");
      expect(byName.get("2,5-Diformylfuran (DFF)")?.casNumber).toBe("823-82-5");
      expect(byName.get("Furfural")?.casNumber).toBe("98-01-1");
      expect(byName.get("Benzophenone")?.casNumber).toBe("119-61-9");
      expect(byName.get("Benzaldehyde")?.casNumber).toBe("100-52-7");
      expect(byName.get("Benzyl alcohol")?.casNumber).toBe("100-51-6");
      expect(byName.get("MeCN")?.casNumber).toBe("75-05-8");
      expect(byName.get("THF")?.casNumber).toBe("109-99-9");
      expect(byName.get("DMSO")?.casNumber).toBe("67-68-5");
      expect(byName.get("DMF")?.casNumber).toBe("68-12-2");
      expect(byName.get("DCM")?.casNumber).toBe("75-09-2");
      expect(byName.get("EtOAc")?.casNumber).toBe("141-78-6");
      expect(byName.get("Toluene")?.casNumber).toBe("108-88-3");
      expect(byName.get("MeOH")?.casNumber).toBe("67-56-1");
      expect(byName.get("EtOH")?.casNumber).toBe("64-17-5");
      expect(byName.get("H2O2")?.casNumber).toBe("7722-84-1");
      expect(byName.get("K2CO3")?.casNumber).toBe("584-08-7");
      expect(byName.get("Pd(OAc)2")?.casNumber).toBe("3375-31-3");

      // Nearby ±48-char context enrichment on IUPAC-parsed derivatives
      expect(byName.get("4-Methylbenzaldehyde")?.casNumber).toBe("104-87-0");
      expect(byName.get("4-Fluoroaniline")?.casNumber).toBe("371-40-4");

      // Invalid Mod-10 checksum (99-91-9 fails Mod-10; true CAS is 99-91-2) MUST never attach!
      expect(validateCasNumber("99-91-9").valid).toBe(false);
      expect(byName.get("4-Chloroacetophenone")?.casNumber).toBeUndefined();
      expect(byName.get("4-Nitrobromobenzene")?.casNumber).toBeUndefined();

      // Every attached casNumber across all recognized entities must pass Mod-10 checksum
      const withCas = entities.filter((e) => e.casNumber !== undefined);
      expect(withCas.length).toBeGreaterThanOrEqual(21);
      for (const chem of withCas) {
        expect(validateCasNumber(chem.casNumber!).valid).toBe(true);
      }

      // Ensure neighboring compounds do not steal another compound's parenthetical CAS
      const neighborCheck = recognizeChemicalEntitiesInText(
        "HMF (67-47-0), 4-methylbenzaldehyde; 3-methoxybenzoic acid, furfural (98-01-1).",
      );
      const neighborByName = new Map(
        neighborCheck.map((e) => [e.canonicalName, e]),
      );
      expect(neighborByName.get("4-Methylbenzaldehyde")?.casNumber).toBeUndefined();
      expect(neighborByName.get("3-Methoxybenzoic acid")?.casNumber).toBeUndefined();
    });
  });

  describe("Multi-row split unit headers (Temp. / (°C)) & room-temperature / catalysis metrics", () => {
    it("merges 2-line split unit continuation sub-rows cleanly into headers in positioned PDF tables without emitting a bogus Row 1, and parses r.t. / rt / room temp. / ambient", () => {
      const items: PdfPositionedTextAtom[] = [
        {
          str: "Table 1. Catalytic aerobic oxidation of HMF to DFF",
          x: 44,
          y: 720,
        },
        // Main header row (Row 0)
        { str: "Entry", x: 44, y: 694 },
        { str: "Catalyst", x: 96, y: 694 },
        { str: "Loading", x: 176, y: 694 },
        { str: "Solvent", x: 246, y: 694 },
        { str: "Temp.", x: 316, y: 694 },
        { str: "Time", x: 380, y: 694 },
        { str: "Conv.", x: 440, y: 694 },
        { str: "Yield", x: 500, y: 694 },
        { str: "TOF", x: 560, y: 694 },

        // Split unit sub-row (Row 1) — empty in Entry/Catalyst/Solvent, unit-only in numeric columns
        { str: "(mol %)", x: 176, y: 680 },
        { str: "(°C)", x: 318, y: 680 },
        { str: "(h)", x: 382, y: 680 },
        { str: "(%)", x: 442, y: 680 },
        { str: "(%)", x: 502, y: 680 },
        { str: "(h⁻¹)", x: 562, y: 680 },

        // Data rows covering r.t., rt, room temp., ambient, and numeric temperature
        { str: "1", x: 44, y: 658 },
        { str: "Au-Pd/TiO2", x: 96, y: 658 },
        { str: "1.5", x: 178, y: 658 },
        { str: "MeCN", x: 246, y: 658 },
        { str: "r.t.", x: 318, y: 658 },
        { str: "6", x: 382, y: 658 },
        { str: "68", x: 442, y: 658 },
        { str: "64", x: 502, y: 658 },
        { str: "42", x: 562, y: 658 },

        { str: "2", x: 44, y: 636 },
        { str: "CuBr2", x: 96, y: 636 },
        { str: "5.0", x: 178, y: 636 },
        { str: "DMF", x: 246, y: 636 },
        { str: "rt", x: 318, y: 636 },
        { str: "12", x: 382, y: 636 },
        { str: "54", x: 442, y: 636 },
        { str: "49", x: 502, y: 636 },
        { str: "8.2", x: 562, y: 636 },

        { str: "3", x: 44, y: 614 },
        { str: "TEMPO", x: 96, y: 614 },
        { str: "2.0", x: 178, y: 614 },
        { str: "H2O", x: 246, y: 614 },
        { str: "room temp.", x: 316, y: 614 },
        { str: "8", x: 382, y: 614 },
        { str: "82", x: 442, y: 614 },
        { str: "79", x: 502, y: 614 },
        { str: "19.8", x: 562, y: 614 },

        { str: "4", x: 44, y: 592 },
        { str: "MnO2", x: 96, y: 592 },
        { str: "10", x: 178, y: 592 },
        { str: "Toluene", x: 246, y: 592 },
        { str: "ambient", x: 316, y: 592 },
        { str: "10", x: 382, y: 592 },
        { str: "75", x: 442, y: 592 },
        { str: "71", x: 502, y: 592 },
        { str: "7.1", x: 562, y: 592 },

        { str: "5", x: 44, y: 570 },
        { str: "Au-Pd/TiO2", x: 96, y: 570 },
        { str: "1.5", x: 178, y: 570 },
        { str: "MeCN", x: 246, y: 570 },
        { str: "80", x: 318, y: 570 },
        { str: "4", x: 382, y: 570 },
        { str: "99", x: 442, y: 570 },
        { str: "96.5", x: 502, y: 570 },
        { str: "161", x: 562, y: 570 },
      ];

      const tables = reconstructTablesFromPositionedItems({
        paperId: "split-unit-header-pdf",
        paperTitle: "Split Unit Header Catalysis Study",
        pageNumber: 3,
        items,
      });

      expect(tables).toHaveLength(1);
      const table = tables[0]!;
      expect(table.headers).toEqual([
        "Entry",
        "Catalyst",
        "Loading (mol %)",
        "Solvent",
        "Temp. (°C)",
        "Time (h)",
        "Conv. (%)",
        "Yield (%)",
        "TOF (h⁻¹)",
      ]);

      // Unit row is merged into headers — NEVER emitted as a spurious Row 1 in rows or csvText
      expect(table.rows).toHaveLength(5);
      expect(table.rows[0]?.[0]).toBe("1");
      const csvLines = table.csvText.split("\n");
      expect(csvLines).toHaveLength(6);
      expect(csvLines[0]).toBe(
        "Entry,Catalyst,Loading (mol %),Solvent,Temp. (°C),Time (h),Conv. (%),Yield (%),TOF (h⁻¹)",
      );
      expect(csvLines[1]).toBe("1,Au-Pd/TiO2,1.5,MeCN,r.t.,6,68,64,42");

      // Reaction entries map Yield (%) rather than Conv. (%), and populate temperatureRaw + temperatureC: 25 for r.t./rt/room temp./ambient
      expect(table.reactionEntries).toHaveLength(5);
      expect(table.reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        catalyst: "Au-Pd/TiO2",
        solvent: "MeCN",
        temperatureRaw: "r.t.",
        temperatureC: 25,
        timeRaw: "6 h",
        timeHours: 6,
        yieldPercent: 64,
      });
      expect(table.reactionEntries[1]).toMatchObject({
        entryLabel: "2",
        temperatureRaw: "rt",
        temperatureC: 25,
        yieldPercent: 49,
      });
      expect(table.reactionEntries[2]).toMatchObject({
        entryLabel: "3",
        temperatureRaw: "room temp.",
        temperatureC: 25,
        yieldPercent: 79,
      });
      expect(table.reactionEntries[3]).toMatchObject({
        entryLabel: "4",
        temperatureRaw: "ambient",
        temperatureC: 25,
        yieldPercent: 71,
      });
      expect(table.reactionEntries[4]).toMatchObject({
        entryLabel: "5",
        temperatureRaw: "80 °C",
        temperatureC: 80,
        timeRaw: "4 h",
        timeHours: 4,
        yieldPercent: 96.5,
      });
    });

    it("merges 2-line split unit headers in plain-text multi-space, pipe, and JATS/HTML tables (including single-unit sub-rows and Kelvin/minute units)", () => {
      // 1. Multi-space aligned plain text with split unit sub-row
      const alignedSplit = reconstructTablesFromPlainText({
        paperTitle: "Multi-Space Split Unit Header",
        pageNumber: 2,
        text: [
          "Table 2. Hydrogenation of furfural to furfuryl alcohol",
          "Entry   Catalyst   Solvent   Temp.   Time    Conv.   Yield",
          "                             (K)     (min)   (%)     (%)",
          "1       Pd/C       EtOH      353.15  30      98      95",
          "2       Pt/C       iPrOH     rt      45      94      91",
        ].join("\n"),
      });

      expect(alignedSplit).toHaveLength(1);
      expect(alignedSplit[0]!.headers).toEqual([
        "Entry",
        "Catalyst",
        "Solvent",
        "Temp. (K)",
        "Time (min)",
        "Conv. (%)",
        "Yield (%)",
      ]);
      expect(alignedSplit[0]!.rows).toHaveLength(2);
      expect(alignedSplit[0]!.reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        catalyst: "Pd/C",
        solvent: "EtOH",
        temperatureRaw: "353.15 K",
        temperatureC: 80,
        timeRaw: "30 min",
        timeHours: 0.5,
        yieldPercent: 95,
      });
      expect(alignedSplit[0]!.reactionEntries[1]).toMatchObject({
        entryLabel: "2",
        temperatureRaw: "rt",
        temperatureC: 25,
        timeHours: 0.75,
        yieldPercent: 91,
      });

      // 2. Pipe table with split unit sub-row + composite Conditions room-temp fallback
      const pipeSplit = reconstructTablesFromPlainText({
        paperTitle: "Pipe Split Unit Header",
        text: [
          "Table S3. Oxidation of benzyl alcohol to benzaldehyde",
          "| Entry | Catalyst | Conditions | Temp. | Yield |",
          "|       |          |            | (°C)  | (%)   |",
          "| --- | --- | --- | --- | --- |",
          "| 1 | TEMPO | MeCN, r.t., 3 h |  | 93 |",
          "| 2 | CuCl2 | DMF, 2 h | ambient | 87 |",
        ].join("\n"),
      });

      expect(pipeSplit).toHaveLength(1);
      expect(pipeSplit[0]!.headers).toEqual([
        "Entry",
        "Catalyst",
        "Conditions",
        "Temp. (°C)",
        "Yield (%)",
      ]);
      expect(pipeSplit[0]!.rows).toHaveLength(2);
      expect(pipeSplit[0]!.reactionEntries[0]).toMatchObject({
        entryLabel: "1",
        solvent: "MeCN",
        temperatureRaw: "r.t.",
        temperatureC: 25,
        timeHours: 3,
        yieldPercent: 93,
      });
      expect(pipeSplit[0]!.reactionEntries[1]).toMatchObject({
        entryLabel: "2",
        solvent: "DMF",
        temperatureRaw: "ambient",
        temperatureC: 25,
        timeHours: 2,
        yieldPercent: 87,
      });
    });
  });
});
