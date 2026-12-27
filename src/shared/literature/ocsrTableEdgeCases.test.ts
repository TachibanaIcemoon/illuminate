import { describe, expect, it } from "vitest";
import {
  reconstructTablesFromPlainText,
  reconstructTablesFromPositionedItems,
  type PdfPositionedTextAtom,
} from "./pdfTableOcsr.js";

/**
 * Strict RFC 4180 CSV parser used in tests to verify exact round-trip cell fidelity
 * across commas, doubled internal quotes (`""`), empty middle/trailing cells, and rows.
 */
function parseStrictRfc4180Csv(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;
  let i = 0;

  while (i < csvText.length) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          currentCell += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      currentCell += ch;
      i += 1;
      continue;
    }

    if (ch === '"' && currentCell.length === 0) {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
      i += 1;
      continue;
    }
    if (ch === "\r" && csvText[i + 1] === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      i += 2;
      continue;
    }
    if (ch === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      i += 1;
      continue;
    }

    currentCell += ch;
    i += 1;
  }

  if (inQuotes) {
    throw new Error("Unterminated RFC 4180 quoted field");
  }
  currentRow.push(currentCell);
  rows.push(currentRow);
  return rows;
}

describe("pdfTableOcsr edge-case & invariant test suite", () => {
  it("1. produces identical tables for descending PDF user-space Y vs ascending screen-space Y even with shuffled atoms and baseline jitter", () => {
    const logicalRows: ReadonlyArray<{
      readonly cells: ReadonlyArray<{ readonly str: string; readonly x: number }>;
    }> = [
      {
        cells: [
          {
            str: "Table 1. Aerobic oxidation of HMF to FDCA over supported catalysts",
            x: 48,
          },
        ],
      },
      {
        cells: [
          { str: "Entry", x: 48 },
          { str: "Substrate", x: 104 },
          { str: "Product", x: 186 },
          { str: "Catalyst", x: 268 },
          { str: "Solvent", x: 356 },
          { str: "Temp (°C)", x: 432 },
          { str: "Yield (%)", x: 516 },
        ],
      },
      {
        cells: [
          { str: "1a", x: 48 },
          { str: "HMF", x: 104 },
          { str: "FDCA", x: 186 },
          { str: "Au-Pd/TiO2", x: 268 },
          { str: "H2O", x: 356 },
          { str: "95", x: 436 },
          { str: "97.4", x: 520 },
        ],
      },
      {
        cells: [
          { str: "2a", x: 48 },
          { str: "HMF", x: 104 },
          { str: "DFF", x: 186 },
          { str: "MnO2", x: 268 },
          { str: "MeCN", x: 356 },
          { str: "80", x: 436 },
          { str: "91.2", x: 520 },
        ],
      },
      {
        cells: [
          { str: "3a", x: 48 },
          { str: "HMF", x: 104 },
          { str: "FFCA", x: 186 },
          { str: "CeO2", x: 268 },
          { str: "DMSO", x: 356 },
          { str: "110", x: 434 },
          { str: "84.0", x: 520 },
        ],
      },
    ];

    const jitterOffsets = [-1.8, 1.4, -0.9, 2.1, 0.6, -1.2, 1.7];

    // Standard PDF user-space: origin bottom-left -> top-to-bottom has descending Y (740 -> 636)
    const descendingAtoms: PdfPositionedTextAtom[] = [];
    logicalRows.forEach((row, rowIdx) => {
      const baseY = 740 - rowIdx * 26;
      row.cells.forEach((cell, colIdx) => {
        descendingAtoms.push({
          str: cell.str,
          x: cell.x,
          y: baseY + jitterOffsets[(rowIdx + colIdx) % jitterOffsets.length],
        });
      });
    });

    // Screen/viewport space: origin top-left -> top-to-bottom has ascending Y (60 -> 164)
    const ascendingAtoms: PdfPositionedTextAtom[] = [];
    logicalRows.forEach((row, rowIdx) => {
      const baseY = 60 + rowIdx * 26;
      row.cells.forEach((cell, colIdx) => {
        ascendingAtoms.push({
          str: cell.str,
          x: cell.x,
          y: baseY + jitterOffsets[(rowIdx + colIdx) % jitterOffsets.length],
        });
      });
    });

    // Deliver both atom streams in reversed bottom-to-top, right-to-left order
    const descResult = reconstructTablesFromPositionedItems({
      paperId: "orient-check",
      paperTitle: "Coordinate Orientation Invariance",
      pageNumber: 2,
      items: [...descendingAtoms].reverse(),
    });
    const ascResult = reconstructTablesFromPositionedItems({
      paperId: "orient-check",
      paperTitle: "Coordinate Orientation Invariance",
      pageNumber: 2,
      items: [...ascendingAtoms].reverse(),
    });

    expect(descResult).toHaveLength(1);
    expect(ascResult).toHaveLength(1);
    expect(ascResult[0].caption).toBe(descResult[0].caption);
    expect(ascResult[0].headers).toEqual(descResult[0].headers);
    expect(ascResult[0].rows).toEqual(descResult[0].rows);
    expect(ascResult[0].csvText).toBe(descResult[0].csvText);
    expect(ascResult[0].reactionEntries).toEqual(descResult[0].reactionEntries);

    expect(ascResult[0].rows.map((r) => r[0])).toEqual(["1a", "2a", "3a"]);
    expect(ascResult[0].reactionEntries[0]).toMatchObject({
      entryLabel: "1a",
      substrateSmiles: "OCC1=CC=C(C=O)O1",
      productSmiles: "OC(=O)C1=CC=C(C(=O)O)O1",
      reactionSmiles: "OCC1=CC=C(C=O)O1>>OC(=O)C1=CC=C(C(=O)O)O1",
      catalyst: "Au-Pd/TiO2",
      solvent: "H2O",
      temperatureC: 95,
      yieldPercent: 97.4,
    });
  });

  it("2. resolves uncaptioned ascending-Y vs descending-Y grids without numbered 1/2 entry labels using stream-direction tie-breaking", () => {
    // Uncaptioned table with custom alphanumeric run codes ("R-A", "R-B"):
    // orientationVote from caption/entry1/entry2 is 0, exercising the input-order fallback.
    const ascendingUncaptioned: PdfPositionedTextAtom[] = [
      { str: "Run", x: 50, y: 100 },
      { str: "Catalyst", x: 120, y: 100 },
      { str: "Time (h)", x: 220, y: 100 },
      { str: "Conv. (%)", x: 310, y: 100 },

      { str: "R-A", x: 50, y: 124 },
      { str: "Pd/C", x: 120, y: 124 },
      { str: "2.5", x: 220, y: 124 },
      { str: "88", x: 310, y: 124 },

      { str: "R-B", x: 50, y: 148 },
      { str: "Pt/C", x: 120, y: 148 },
      { str: "4.0", x: 220, y: 148 },
      { str: "96", x: 310, y: 148 },
    ];

    const tables = reconstructTablesFromPositionedItems({
      paperTitle: "Uncaptioned Viewport Grid",
      pageNumber: 5,
      items: ascendingUncaptioned,
    });

    expect(tables).toHaveLength(1);
    expect(tables[0].headers).toEqual([
      "Run",
      "Catalyst",
      "Time (h)",
      "Conv. (%)",
    ]);
    expect(tables[0].rows).toEqual([
      ["R-A", "Pd/C", "2.5", "88"],
      ["R-B", "Pt/C", "4.0", "96"],
    ]);
    expect(tables[0].reactionEntries).toEqual([
      {
        entryLabel: "R-A",
        catalyst: "Pd/C",
        timeRaw: "2.5 h",
        timeHours: 2.5,
        yieldPercent: 88,
      },
      {
        entryLabel: "R-B",
        catalyst: "Pt/C",
        timeRaw: "4.0 h",
        timeHours: 4,
        yieldPercent: 96,
      },
    ]);
  });

  it("3. preserves sparse and consecutive blank middle cells in positioned PDF items without leftward column shift", () => {
    // 7-column screening table at x = [45, 110, 205, 300, 385, 465, 545]
    const items: PdfPositionedTextAtom[] = [
      { str: "Table 2. Control experiments with omitted reagents", x: 45, y: 710 },
      { str: "Entry", x: 45, y: 686 },
      { str: "Substrate", x: 110, y: 686 },
      { str: "Product", x: 205, y: 686 },
      { str: "Catalyst", x: 300, y: 686 },
      { str: "Ligand", x: 385, y: 686 },
      { str: "Solvent", x: 465, y: 686 },
      { str: "Yield (%)", x: 545, y: 686 },

      // Row 1: fully populated
      { str: "1", x: 45, y: 662 },
      { str: "4-bromoanisole", x: 110, y: 662 },
      { str: "4-methoxybiphenyl", x: 205, y: 662 },
      { str: "Pd(OAc)2", x: 300, y: 662 },
      { str: "XPhos", x: 385, y: 662 },
      { str: "THF", x: 465, y: 662 },
      { str: "95", x: 545, y: 662 },

      // Row 2: consecutive blank middle cells (NO Catalyst at x=300, NO Ligand at x=385)
      { str: "2", x: 45, y: 638 },
      { str: "4-bromoanisole", x: 110, y: 638 },
      { str: "4-methoxybiphenyl", x: 205, y: 638 },
      { str: "THF", x: 465, y: 638 },
      { str: "0", x: 545, y: 638 },

      // Row 3: blank Ligand (x=385), blank Solvent (x=465, neat), and blank trailing Yield (x=545)
      { str: "3", x: 45, y: 614 },
      { str: "bromobenzene", x: 110, y: 614 },
      { str: "biphenyl", x: 205, y: 614 },
      { str: "Pd/C", x: 300, y: 614 },

      // Row 4: 5 consecutive blank middle cells — ONLY Entry (x=45) and Yield (x=545) present!
      { str: "4", x: 45, y: 590 },
      { str: "12", x: 545, y: 590 },
    ];

    const tables = reconstructTablesFromPositionedItems({
      paperId: "sparse-grid",
      paperTitle: "Suzuki Control Matrix",
      pageNumber: 4,
      items,
    });

    expect(tables).toHaveLength(1);
    const table = tables[0];
    expect(table.headers).toEqual([
      "Entry",
      "Substrate",
      "Product",
      "Catalyst",
      "Ligand",
      "Solvent",
      "Yield (%)",
    ]);
    expect(table.rows).toEqual([
      [
        "1",
        "4-bromoanisole",
        "4-methoxybiphenyl",
        "Pd(OAc)2",
        "XPhos",
        "THF",
        "95",
      ],
      ["2", "4-bromoanisole", "4-methoxybiphenyl", "", "", "THF", "0"],
      ["3", "bromobenzene", "biphenyl", "Pd/C", "", "", ""],
      ["4", "", "", "", "", "", "12"],
    ]);

    // Verify zero column-shift contamination in structured reaction entries
    expect(table.reactionEntries[1].catalyst).toBeUndefined();
    expect(table.reactionEntries[1].solvent).toBe("THF");
    expect(table.reactionEntries[1].yieldPercent).toBe(0);

    expect(table.reactionEntries[2].catalyst).toBe("Pd/C");
    expect(table.reactionEntries[2].solvent).toBeUndefined();
    expect(table.reactionEntries[2].yieldPercent).toBeUndefined();

    expect(table.reactionEntries[3]).toEqual({
      entryLabel: "4",
      yieldPercent: 12,
    });
  });

  it("4. preserves sparse blank middle cells in plain-text multi-space character-offset grids and tab-delimited tables", () => {
    const padCols = (
      cols: readonly [string, string, string, string, string, string],
    ): string =>
      [
        cols[0].padEnd(9),
        cols[1].padEnd(14),
        cols[2].padEnd(14),
        cols[3].padEnd(12),
        cols[4].padEnd(13),
        cols[5],
      ]
        .join("")
        .trimEnd();

    const multiSpaceSparseText = [
      "Table 3. Blank-cell control runs in multi-space plain text",
      padCols([
        "Entry",
        "Substrate",
        "Catalyst",
        "Solvent",
        "Temp (°C)",
        "Yield (%)",
      ]),
      padCols(["1", "HMF", "CuBr2", "MeCN", "80", "94"]),
      // Catalyst intentionally blank -> must NOT shift MeCN into Catalyst!
      padCols(["2", "HMF", "", "MeCN", "80", "5"]),
      // Solvent intentionally blank -> must NOT shift 80 into Solvent!
      padCols(["3", "HMF", "TEMPO", "", "80", "19"]),
    ].join("\n");

    const spaceTables = reconstructTablesFromPlainText({
      paperTitle: "Plain Text Offset Clustering",
      pageNumber: 3,
      text: multiSpaceSparseText,
    });

    expect(spaceTables).toHaveLength(1);
    expect(spaceTables[0].rows).toEqual([
      ["1", "HMF", "CuBr2", "MeCN", "80", "94"],
      ["2", "HMF", "", "MeCN", "80", "5"],
      ["3", "HMF", "TEMPO", "", "80", "19"],
    ]);
    expect(spaceTables[0].reactionEntries[1].catalyst).toBeUndefined();
    expect(spaceTables[0].reactionEntries[1].solvent).toBe("MeCN");
    expect(spaceTables[0].reactionEntries[1].yieldPercent).toBe(5);
    expect(spaceTables[0].reactionEntries[2].catalyst).toBe("TEMPO");
    expect(spaceTables[0].reactionEntries[2].solvent).toBeUndefined();

    // Also verify consecutive tabs (\t\t) preserve blank middle cells cleanly
    const tabSparseText = [
      "Table 4. Tab-separated control runs",
      "Entry\tSubstrate\tCatalyst\tSolvent\tYield (%)",
      "1\tfurfural\tPd/C\tEtOH\t93",
      "2\tfurfural\t\tEtOH\t3",
    ].join("\n");

    const tabTables = reconstructTablesFromPlainText({
      paperTitle: "Tab Sparse Matrix",
      text: tabSparseText,
    });
    expect(tabTables).toHaveLength(1);
    expect(tabTables[0].rows[1]).toEqual(["2", "furfural", "", "EtOH", "3"]);
    expect(tabTables[0].reactionEntries[1].catalyst).toBeUndefined();
    expect(tabTables[0].reactionEntries[1].solvent).toBe("EtOH");
  });

  it("5. rejects 2-column academic journal prose in positioned PDF items even when saturated with chemistry and metric keywords", () => {
    const twoColumnJournalPage: PdfPositionedTextAtom[] = [
      // Running header
      { str: "Journal of Catalysis & Sustainable Chemistry", x: 48, y: 780 },
      // Two-column prose packed with table-like words ("catalyst", "solvent", "temperature", "yield", "selectivity", "80 °C", "94%")
      {
        str: "The aerobic oxidation of HMF over CuBr2 catalyst in MeCN solvent at 80 °C temperature afforded 94% yield.",
        x: 48,
        y: 748,
      },
      {
        str: "In contrast, control runs without ligand or base in water solvent showed poor conversion and low selectivity.",
        x: 318,
        y: 748,
      },
      {
        str: "As discussed in Table 1 of our previous work, substrate concentration strongly impacts reaction time.",
        x: 48,
        y: 732,
      },
      {
        str: "Kinetic isotope measurements between 60 °C and 90 °C confirmed C-H cleavage as the turnover-limiting step.",
        x: 318,
        y: 732,
      },
      {
        str: "Further catalyst recycling over five consecutive runs retained 92% yield of FDCA with minimal leaching.",
        x: 48,
        y: 716,
      },
      {
        str: "X-ray photoelectron spectroscopy after 6 h reaction time revealed stable metallic Pd0 nanoparticles.",
        x: 318,
        y: 716,
      },
      // Short 2-column wrapped lines (< 42 chars each) without any table caption
      { str: " cooled rapidly to room temperature.", x: 48, y: 700 },
      { str: " filtered through a Celite plug.", x: 318, y: 700 },
      { str: " washed twice with brine (15 mL).", x: 48, y: 684 },
      { str: " dried over anhydrous Na2SO4.", x: 318, y: 684 },
      { str: " concentrated under reduced pressure.", x: 48, y: 668 },
      { str: " purified by silica flash column.", x: 318, y: 668 },
      // Figure caption at bottom of 2-column page (must NOT trigger table extraction)
      {
        str: "Figure 2. Two-column kinetic profile of HMF oxidation at 80 °C.",
        x: 48,
        y: 630,
      },
    ];

    const tables = reconstructTablesFromPositionedItems({
      paperId: "two-col-prose",
      paperTitle: "Two-Column Layout Rejection Test",
      pageNumber: 2,
      items: twoColumnJournalPage,
    });

    expect(tables).toEqual([]);
  });

  it("6. rejects 2-column plain-text gutter layouts and non-screening numbered prose lists in reconstructTablesFromPlainText", () => {
    const plainTwoColAndList = [
      "We systematically evaluated mass transfer effects.      Parallel reactor diagnostics ruled out diffusion limits.",
      "Catalyst pellets were pre-reduced under H2 flow.        Spectroscopic monitoring tracked surface intermediates.",
      "Solvent polarity correlated with initial turnover.      No metal leaching was detected by ICP-OES analysis.",
      "Reaction mixtures were quenched in an ice bath.         Internal standards were added prior to GC-FID injection.",
      "",
      "1. Industrial valorization of lignocellulosic biomass requires robust heterogeneous reactor architectures.",
      "2. Noble metal alloys often exhibit synergistic electronic effects on reducible oxide supports.",
      "3. Future computational studies will explore explicit solvation shells via ab initio molecular dynamics.",
    ].join("\n");

    const tables = reconstructTablesFromPlainText({
      paperTitle: "Two-Column Plain Text Rejection",
      pageNumber: 1,
      text: plainTwoColAndList,
    });

    expect(tables).toEqual([]);
  });

  it("7. enforces RFC 4180 CSV escaping across commas, internal/outer double quotes, and embedded newlines with lossless CSV round-trip", () => {
    const items: PdfPositionedTextAtom[] = [
      {
        str: "Table S1. Adversarial RFC 4180 escaping benchmark",
        x: 40,
        y: 700,
      },
      // Headers containing commas and embedded CRLF newlines
      { str: "Entry", x: 40, y: 676 },
      { str: "Substrate,\r\npurity", x: 110, y: 676 },
      { str: 'Catalyst, "loading"', x: 240, y: 676 },
      { str: "Solvent\n(v/v)", x: 380, y: 676 },
      { str: "Yield,\nisolated (%)", x: 500, y: 676 },

      // Row 1: IUPAC locant commas, embedded quotes + commas + \r\n newlines
      { str: "1", x: 40, y: 652 },
      { str: '2,5-dimethylfuran,\r\n"99%"', x: 110, y: 652 },
      { str: 'Pd(OAc)2,\n"2.5 mol%" | XPhos', x: 240, y: 652 },
      { str: "1,4-Dioxane, H2O (4:1)", x: 380, y: 652 },
      { str: "91.5", x: 500, y: 652 },

      // Row 2: cell wrapped solely in double quotes, blank middle cell, trailing empty cell
      { str: "2", x: 40, y: 628 },
      { str: '"freshly distilled" furfural', x: 110, y: 628 },
      // Catalyst intentionally blank at x=240
      { str: '"neat"', x: 380, y: 628 },
      // Yield intentionally blank at x=500
    ];

    const tables = reconstructTablesFromPositionedItems({
      paperId: "rfc4180-edge",
      paperTitle: "CSV Escaping Verification",
      pageNumber: 1,
      items,
    });

    expect(tables).toHaveLength(1);
    const table = tables[0];

    // Embedded \r\n / \n inside individual atoms are normalized so each table row occupies exactly 1 CSV record
    const rawCsvLines = table.csvText.split("\n");
    expect(rawCsvLines).toHaveLength(1 + table.rows.length);

    // Verify exact RFC 4180 quoting & quote-doubling (`""`)
    // Note: "Solvent\n(v/v)" normalizes to "Solvent (v/v)" (no comma/quote/newline), so it needs no quotes.
    expect(rawCsvLines[0]).toBe(
      'Entry,"Substrate, purity","Catalyst, ""loading""",Solvent (v/v),"Yield, isolated (%)"',
    );
    expect(rawCsvLines[1]).toBe(
      '1,"2,5-dimethylfuran, ""99%""","Pd(OAc)2, ""2.5 mol%"" | XPhos","1,4-Dioxane, H2O (4:1)",91.5',
    );
    expect(rawCsvLines[2]).toBe(
      '2,"""freshly distilled"" furfural",,"""neat""",',
    );

    // Strict RFC 4180 parser round-trip must match [headers, ...rows] cell-for-cell
    const roundTripped = parseStrictRfc4180Csv(table.csvText);
    expect(roundTripped).toEqual([table.headers, ...table.rows]);

    // Markdown pipe escaping must also escape literal `|` inside cells (`\|`)
    expect(table.markdownTable).toContain(
      'Pd(OAc)2, "2.5 mol%" \\| XPhos',
    );
  });

  it("8. reconstructs JATS/HTML <table-wrap> blocks with <label>, <caption>, nested tags, XML entities, colspan padding, and zero-hallucination bounds", () => {
    const jatsXml = `
      <table-wrap id="tbl-s2" position="float">
        <label>Table S2</label>
        <caption>
          <title>Cross-coupling of 4-bromoanisole to 4-methoxybiphenyl</title>
          <p>Conditions: aryl halide (0.5&nbsp;mmol), Pd(OAc)<sub>2</sub> &amp; ligand.</p>
        </caption>
        <table frame="hsides" rules="groups">
          <thead>
            <tr>
              <th>Entry</th>
              <th>Catalyst</th>
              <th>Ligand</th>
              <th>Solvent</th>
              <th>Temp</th>
              <th>Yield (%)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>1</td>
              <td>Pd(OAc)<sub>2</sub>, &quot;2 mol%&quot;</td>
              <td><italic>rac</italic>-BINAP</td>
              <td>1,4-Dioxane</td>
              <td>80&nbsp;&#176;C</td>
              <td>&gt;99%</td>
            </tr>
            <tr>
              <td>2</td>
              <td>Pd(PPh<sub>3</sub>)<sub>4</sub></td>
              <td>PPh<sub>3</sub></td>
              <td>Toluene&#10;(anhydrous)</td>
              <td>100 &#x00b0;C</td>
              <td>87.5%</td>
            </tr>
            <tr>
              <td>3</td>
              <td colspan="2">No catalyst / ligand control</td>
              <td>DMF</td>
              <td>120 &deg;C</td>
              <td>&lt;5%</td>
            </tr>
          </tbody>
        </table>
      </table-wrap>
    `;

    const tables = reconstructTablesFromPlainText({
      paperId: "jats-xml-s2",
      paperTitle: "JATS Full-Text Table Reconstruction",
      pageNumber: 8,
      text: jatsXml,
    });

    expect(tables).toHaveLength(1);
    const table = tables[0];

    expect(table.id).toBe("jats-xml-s2-p8-table-1");
    expect(table.caption).toBe(
      "Table S2. Cross-coupling of 4-bromoanisole to 4-methoxybiphenyl Conditions: aryl halide (0.5 mmol), Pd(OAc) 2 & ligand.",
    );
    expect(table.headers).toEqual([
      "Entry",
      "Catalyst",
      "Ligand",
      "Solvent",
      "Temp",
      "Yield (%)",
    ]);

    // Verify colspan="2" inserts "" in column index 2 (Ligand) so Solvent/Temp/Yield stay aligned!
    expect(table.rows[0]).toEqual([
      "1",
      'Pd(OAc) 2 , "2 mol%"',
      "rac -BINAP",
      "1,4-Dioxane",
      "80 °C",
      ">99%",
    ]);
    expect(table.rows[2]).toEqual([
      "3",
      "No catalyst / ligand control",
      "",
      "DMF",
      "120 °C",
      "<5%",
    ]);

    // Verify RFC 4180 CSV escaping of decoded `&quot;` inside `<table-wrap>`
    expect(table.csvText).toContain('"Pd(OAc) 2 , ""2 mol%"""');
    expect(parseStrictRfc4180Csv(table.csvText)).toEqual([
      table.headers,
      ...table.rows,
    ]);

    // Verify caption-inferred reactionSmiles, decoded degree entities, and `<5%` zero-hallucination guard
    expect(table.reactionEntries[0]).toMatchObject({
      entryLabel: "1",
      substrateSmiles: "COc1ccc(Br)cc1",
      productSmiles: "COc1ccc(-c2ccccc2)cc1",
      reactionSmiles: "COc1ccc(Br)cc1>>COc1ccc(-c2ccccc2)cc1",
      solvent: "1,4-Dioxane",
      temperatureC: 80,
      yieldPercent: 99,
    });
    expect(table.reactionEntries[1]).toMatchObject({
      entryLabel: "2",
      temperatureC: 100,
      yieldPercent: 87.5,
    });
    expect(table.reactionEntries[2].solvent).toBe("DMF");
    expect(table.reactionEntries[2].temperatureC).toBe(120);
    // `<5%` is an upper-bound trace threshold — must NEVER fabricate `5` as yieldPercent!
    expect(table.reactionEntries[2].yieldPercent).toBeUndefined();
  });

  it("9. extracts <table-wrap> and subsequent plain-text tables from a mixed document without double-counting while ignoring degenerate 1-row XML tables", () => {
    const mixedDocument = [
      // Degenerate header-only <table-wrap> (0 data rows -> must be skipped)
      "<table-wrap><label>Table 0</label><table><tr><th>Col A</th><th>Col B</th></tr></table></table-wrap>",
      // Valid <table-wrap>
      `<table-wrap id="t1">
        <label>Table 1</label>
        <caption><p>Oxidation of furfural to 2-furoic acid</p></caption>
        <table>
          <tr><th>Entry</th><th>Catalyst</th><th>Solvent</th><th>Yield (%)</th></tr>
          <tr><td>1</td><td>Au-Pd/TiO2</td><td>H2O</td><td>94</td></tr>
        </table>
      </table-wrap>`,
      "Following the catalyst screen above, solvent effects were tabulated in Markdown format:",
      "Table 2. Solvent screening for furfural oxidation",
      "| Entry | Catalyst | Solvent | Temp (°C) | Yield (%) |",
      "| --- | --- | --- | --- | --- |",
      "| 1 | MnO2 | MeCN | 80 | 86 |",
      "| 2 | MnO2 | DMF | 80 | 79 |",
    ].join("\n");

    const tables = reconstructTablesFromPlainText({
      paperId: "mixed-oa-doc",
      paperTitle: "Mixed XML and Plain Text Study",
      pageNumber: 6,
      text: mixedDocument,
    });

    expect(tables).toHaveLength(2);
    expect(tables[0].id).toBe("mixed-oa-doc-p6-table-1");
    expect(tables[0].caption).toBe(
      "Table 1. Oxidation of furfural to 2-furoic acid",
    );
    expect(tables[0].rows).toHaveLength(1);
    expect(tables[0].reactionEntries[0]).toMatchObject({
      reactionSmiles: "O=CC1=CC=CO1>>OC(=O)c1ccco1",
      yieldPercent: 94,
    });

    expect(tables[1].id).toBe("mixed-oa-doc-p6-table-2");
    expect(tables[1].caption).toBe(
      "Table 2. Solvent screening for furfural oxidation",
    );
    expect(tables[1].rows).toHaveLength(2);
    expect(tables[1].reactionEntries[1]).toMatchObject({
      catalyst: "MnO2",
      solvent: "DMF",
      temperatureC: 80,
      yieldPercent: 79,
    });
  });

  it("10. handles malformed coordinates and enforces zero-hallucination scientific invariants on trace/n.d./decomp/reflux/Kelvin values", () => {
    // Malformed / non-finite positioned atoms must be safely discarded without throwing
    const malformedItems: PdfPositionedTextAtom[] = [
      { str: "   ", x: 50, y: 700 },
      { str: "Ghost NaN X", x: Number.NaN, y: 700 },
      { str: "Ghost Inf Y", x: 120, y: Number.POSITIVE_INFINITY },
      { str: "Ghost -Inf X", x: Number.NEGATIVE_INFINITY, y: 680 },
      // Only 1 valid row left -> must return [] cleanly
      { str: "Single lonely valid atom", x: 50, y: 650 },
    ];

    expect(
      reconstructTablesFromPositionedItems({
        paperTitle: "Malformed Stream",
        pageNumber: 1,
        items: malformedItems,
      }),
    ).toEqual([]);
    expect(
      reconstructTablesFromPositionedItems({
        paperTitle: "Empty Stream",
        pageNumber: 1,
        items: [],
      }),
    ).toEqual([]);
    expect(
      reconstructTablesFromPlainText({
        paperTitle: "Whitespace Stream",
        text: "   \n\t  \n ",
      }),
    ).toEqual([]);

    // Scientific unit normalization & zero-fabrication guardrails on qualitative metrics
    const qualitativeTable = reconstructTablesFromPlainText({
      paperTitle: "Zero-Hallucination Metrics Study",
      pageNumber: 7,
      text: [
        "Table 5. Temperature regimes and qualitative failure modes",
        "| Entry | Substrate | Product | Solvent | Temp | Time | Yield (%) | Sel. (%) |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
        "| 1 | benzaldehyde | benzoic acid | MeCN | 353.15 K | 45 min | trace | — |",
        "| 2 | benzaldehyde | benzoic acid | THF | reflux | 1.5 h | n.d. | N/A |",
        "| 3 | benzaldehyde | benzoic acid | Toluene | 60-80 °C | 2 h | decomp. | nil |",
        "| 4 | benzaldehyde | benzoic acid | H2O | r.t. | 30 min | 92.4 | 98.8 |",
      ].join("\n"),
    });

    expect(qualitativeTable).toHaveLength(1);
    const entries = qualitativeTable[0].reactionEntries;
    expect(entries).toHaveLength(4);

    // 353.15 K -> 80 °C; 45 min -> 0.75 h; "trace" & "—" -> undefined
    expect(entries[0].temperatureC).toBe(80);
    expect(entries[0].timeHours).toBe(0.75);
    expect(entries[0].yieldPercent).toBeUndefined();
    expect(entries[0].selectivityPercent).toBeUndefined();

    // "reflux" preserves raw string without fabricating an arbitrary °C; "n.d." & "N/A" -> undefined
    expect(entries[1].temperatureRaw).toBe("reflux");
    expect(entries[1].temperatureC).toBeUndefined();
    expect(entries[1].timeHours).toBe(1.5);
    expect(entries[1].yieldPercent).toBeUndefined();
    expect(entries[1].selectivityPercent).toBeUndefined();

    // "60-80 °C" -> midpoint 70 °C; "decomp." & "nil" -> undefined
    expect(entries[2].temperatureC).toBe(70);
    expect(entries[2].yieldPercent).toBeUndefined();
    expect(entries[2].selectivityPercent).toBeUndefined();

    // "r.t." -> 25 °C; "30 min" -> 0.5 h; quantitative percentages parsed accurately
    expect(entries[3]).toMatchObject({
      temperatureRaw: "r.t.",
      temperatureC: 25,
      timeHours: 0.5,
      yieldPercent: 92.4,
      selectivityPercent: 98.8,
    });
  });

  it("11. joins wrapped 2-line captions and infers semantic column headers for headerless numbered reaction grids", () => {
    const items: PdfPositionedTextAtom[] = [
      // 2-line wrapped caption where product ("DFF") is on the continuation line!
      { str: "Table S4. Selective aerobic oxidation of HMF", x: 44, y: 720 },
      { str: "to DFF under mild conditions", x: 44, y: 704 },

      // Headerless numbered rows starting directly with "1a", "2a"
      { str: "1a", x: 44, y: 678 },
      { str: "HMF", x: 100, y: 678 },
      { str: "MeCN", x: 185, y: 678 },
      { str: "80 °C", x: 265, y: 678 },
      { str: "4 h", x: 345, y: 678 },
      { str: "93%", x: 420, y: 678 },

      { str: "2a", x: 44, y: 654 },
      { str: "furfural", x: 100, y: 654 },
      { str: "Toluene", x: 185, y: 654 },
      { str: "90 °C", x: 265, y: 654 },
      { str: "6 h", x: 345, y: 654 },
      { str: "88%", x: 420, y: 654 },
    ];

    const tables = reconstructTablesFromPositionedItems({
      paperId: "wrapped-headerless",
      paperTitle: "Wrapped Caption & Headerless Inference",
      pageNumber: 9,
      items,
    });

    expect(tables).toHaveLength(1);
    const table = tables[0];

    expect(table.caption).toBe(
      "Table S4. Selective aerobic oxidation of HMF to DFF under mild conditions",
    );
    expect(table.headers).toEqual([
      "Entry",
      "Substrate",
      "Solvent",
      "Temp",
      "Time",
      "Yield (%)",
    ]);
    expect(table.rows).toHaveLength(2);
    expect(table.reactionEntries[0]).toMatchObject({
      entryLabel: "1a",
      substrateName: "HMF",
      substrateSmiles: "OCC1=CC=C(C=O)O1",
      productName: "DFF",
      productSmiles: "O=CC1=CC=C(C=O)O1",
      reactionSmiles: "OCC1=CC=C(C=O)O1>>O=CC1=CC=C(C=O)O1",
      solvent: "MeCN",
      temperatureC: 80,
      timeHours: 4,
      yieldPercent: 93,
    });
  });
});
