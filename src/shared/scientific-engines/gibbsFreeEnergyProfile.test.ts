import { describe, expect, it } from "vitest";
import {
  analyzeGibbsPathways,
  BOLTZMANN_CONSTANT_J_PER_K,
  DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS,
  exportGibbsProfileCsv,
  formatGibbsEnergyLabel,
  GAS_CONSTANT_KJ_PER_MOL_K,
  PLANCK_CONSTANT_J_S,
  renderGibbsFreeEnergyProfileSvg,
  type GibbsPathwayInput,
} from "./gibbsFreeEnergyProfile.js";

/**
 * Lightweight strict XML structure & entity validator for standalone SVG output.
 */
function assertWellFormedSvgXml(svg: string): void {
  expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 400"')).toBe(
    true,
  );
  expect(svg.trim().endsWith("</svg>")).toBe(true);

  // Every `&` must belong to one of the 5 standard XML character entities
  const invalidAmp = svg.replace(/&(amp|lt|gt|quot|apos);/g, "").includes("&");
  expect(invalidAmp).toBe(false);

  // Verify balanced opening/closing/self-closing XML tags
  const stack: string[] = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?(\/?)>/g;
  let match: RegExpExecArray | null;
  let seenRoot = false;

  while ((match = tagRegex.exec(svg)) !== null) {
    const full = match[0]!;
    const tagName = match[1]!;
    const selfClosing = match[3] === "/";
    const isClosing = full.startsWith("</");

    if (tagName === "svg" && !isClosing) {
      seenRoot = true;
    }
    if (selfClosing) {
      continue;
    }
    if (isClosing) {
      const top = stack.pop();
      expect(top).toBe(tagName);
    } else {
      stack.push(tagName);
    }
  }

  expect(seenRoot).toBe(true);
  expect(stack).toEqual([]);
}

describe("gibbsFreeEnergyProfile — Kozuch–Shaik Energetic Span, Eyring TOF, SVG & CSV", () => {
  it("identifies TDI, TDTS, δE, ΔG_rxn, and catalytic promotion for HMF -> DFF (CuOx/CeO2 vs Unpromoted CuOx)", () => {
    const result = analyzeGibbsPathways(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS, 363.15);

    expect(result.pathways).toHaveLength(2);
    expect(result.fastestPathwayId).toBe("cuox-ceo2");

    const promoted = result.pathways[0]!;
    const unpromoted = result.pathways[1]!;

    // Hess's Law: both catalysts share the exact overall reaction driving force (-136.8 kJ/mol)
    expect(promoted.deltaGRxnKJPerMol).toBeCloseTo(-136.8, 6);
    expect(unpromoted.deltaGRxnKJPerMol).toBeCloseTo(-136.8, 6);

    // CuOx/CeO2: TDI = Alkoxide* + OH* (-26.4), TDTS = TS2 (β-C-H) (+59.2) -> δE = 85.6 kJ/mol
    expect(promoted.tdi?.label).toBe("Alkoxide* + OH*");
    expect(promoted.tdi?.deltaGKJPerMol).toBeCloseTo(-26.4, 6);
    expect(promoted.tdts?.label).toBe("TS2 (β-C-H)");
    expect(promoted.tdts?.deltaGKJPerMol).toBeCloseTo(59.2, 6);
    expect(promoted.tdtsAppearsAfterTdi).toBe(true);
    expect(promoted.energeticSpanKJPerMol).toBeCloseTo(85.6, 6);
    expect(promoted.tdts?.degreeOfTofControl).toBeGreaterThan(0.99);

    // Unpromoted CuOx: TDI = Alkoxide* + OH* (-11.0), TDTS = TS2 (β-C-H) (+91.5) -> δE = 102.5 kJ/mol
    expect(unpromoted.tdi?.label).toBe("Alkoxide* + OH*");
    expect(unpromoted.tdts?.label).toBe("TS2 (β-C-H)");
    expect(unpromoted.energeticSpanKJPerMol).toBeCloseTo(102.5, 6);

    // Promoted catalyst lowers dominant span δE by 16.9 kJ/mol and full-partition ΔG‡_eff by ~17.31 kJ/mol (>300x higher TOF at 363.15 K)
    expect(unpromoted.energeticSpanKJPerMol - promoted.energeticSpanKJPerMol).toBeCloseTo(16.9, 6);
    expect(result.barrierAdvantageTopTwoKJPerMol).not.toBeNull();
    expect(result.barrierAdvantageTopTwoKJPerMol!).toBeCloseTo(17.31, 2);
    expect(result.selectivityRatioTopTwo!).toBeGreaterThan(250);
    expect(promoted.tofPerSec).toBeGreaterThan(unpromoted.tofPerSec * 250);
  });

  it("supports explicit coordinateIndex alignment and multi-pathway label collision avoidance in SVG", () => {
    const branchedPathways: GibbsPathwayInput[] = [
      {
        id: "branch-dff",
        name: "Selective DFF Pathway",
        color: "#2563eb",
        states: [
          { label: "HMF*", kind: "reactant", deltaGKJPerMol: 0.0, coordinateIndex: 0 },
          { label: "TS-DFF", kind: "ts", deltaGKJPerMol: 45.0, coordinateIndex: 2 },
          { label: "DFF", kind: "product", deltaGKJPerMol: -130.0, coordinateIndex: 4 },
        ],
      },
      {
        id: "branch-byprod",
        name: "Over-Oxidation Pathway",
        color: "#dc2626",
        states: [
          { label: "HMF*", kind: "reactant", deltaGKJPerMol: 0.0, coordinateIndex: 0 },
          { label: "TS-FFCA", kind: "ts", deltaGKJPerMol: 68.0, coordinateIndex: 2 },
          { label: "FFCA", kind: "product", deltaGKJPerMol: -185.0, coordinateIndex: 4 },
        ],
      },
    ];

    const analysis = analyzeGibbsPathways(branchedPathways, 363.15);
    expect(analysis.fastestPathwayId).toBe("branch-dff");
    expect(analysis.mostExergonicPathwayId).toBe("branch-byprod");

    const svg = renderGibbsFreeEnergyProfileSvg(branchedPathways);
    assertWellFormedSvgXml(svg);

    // Both pathways start at 0.0 at coordinateIndex 0; verify their `0.0` labels get distinct Y positions
    const zeroLabels = [
      ...svg.matchAll(/class="gibbs-energy-label"[^>]*y="([\d.]+)"[^>]*>0\.0<\/text>/g),
    ];
    expect(zeroLabels).toHaveLength(2);
    expect(Math.abs(Number(zeroLabels[0]![1]) - Number(zeroLabels[1]![1]))).toBeGreaterThanOrEqual(
      11,
    );
  });

  it("handles Kozuch–Shaik cross-turnover wrap-around when TDTS precedes a deep off-cycle/in-cycle TDI (j < i)", () => {
    // Classic Kozuch–Shaik deep sink cycle (ΔG_rxn = -40.0 kJ/mol):
    // Forward spans: (I0 -> TS1) = 55, (I0 -> TS2) = 10, (I1_sink -> TS2) = 70
    // Cross-turnover span (TDTS before TDI): G(TS1) - G(I1_sink) + ΔG_rxn = 55 - (-60) + (-40) = 75 kJ/mol!
    const deepSinkCycle: GibbsPathwayInput = {
      id: "deep-sink",
      name: "Deep Intermediate Sink Cycle",
      color: "#7c3aed",
      states: [
        { label: "I0 + R", kind: "reactant", deltaGKJPerMol: 0.0 },
        { label: "TS1", kind: "ts", deltaGKJPerMol: 55.0 },
        { label: "I1 (Deep Sink)", kind: "intermediate", deltaGKJPerMol: -60.0 },
        { label: "TS2", kind: "ts", deltaGKJPerMol: 10.0 },
        { label: "I0 + P", kind: "product", deltaGKJPerMol: -40.0 },
      ],
    };

    const res = analyzeGibbsPathways([deepSinkCycle], 298.15);
    const pw = res.pathways[0]!;

    expect(pw.deltaGRxnKJPerMol).toBeCloseTo(-40.0, 6);
    expect(pw.tdi?.label).toBe("I1 (Deep Sink)");
    expect(pw.tdts?.label).toBe("TS1");
    expect(pw.tdtsAppearsAfterTdi).toBe(false);
    expect(pw.energeticSpanKJPerMol).toBeCloseTo(75.0, 6);
    // Because (I1 -> TS2) = 70.0 kJ/mol is within 5 kJ/mol of 75.0 kJ/mol, full partition ΔG‡_eff is slightly > 75.0
    expect(pw.apparentBarrierKJPerMol).toBeGreaterThan(75.0);
    expect(pw.apparentBarrierKJPerMol).toBeLessThan(75.5);
  });

  it("recovers exact Eyring TST rate for a single barrier and RT*ln(2) penalty for two degenerate TS bottlenecks", () => {
    const T = 298.15;
    const rt = GAS_CONSTANT_KJ_PER_MOL_K * T;
    const prefactor = (BOLTZMANN_CONSTANT_J_PER_K * T) / PLANCK_CONSTANT_J_S;

    const singleBarrier: GibbsPathwayInput = {
      id: "single",
      name: "Single Step",
      color: "#059669",
      states: [
        { label: "R", kind: "reactant", deltaGKJPerMol: 0.0 },
        { label: "TS‡", kind: "ts", deltaGKJPerMol: 62.5 },
        { label: "P", kind: "product", deltaGKJPerMol: -35.0 },
      ],
    };

    const singleAnalysis = analyzeGibbsPathways([singleBarrier], T).pathways[0]!;
    const expectedTof = prefactor * Math.exp(-62.5 / rt);
    expect(singleAnalysis.energeticSpanKJPerMol).toBeCloseTo(62.5, 8);
    expect(singleAnalysis.apparentBarrierKJPerMol).toBeCloseTo(62.5, 8);
    expect(singleAnalysis.tofPerSec).toBeCloseTo(expectedTof, 6);

    // Two equal-height transition states (+75.0 kJ/mol) separated by a high-lying intermediate (+30.0 kJ/mol)
    const doubleBottleneck: GibbsPathwayInput = {
      id: "double",
      name: "Twin Degenerate TS",
      color: "#db2777",
      states: [
        { label: "R", kind: "reactant", deltaGKJPerMol: 0.0 },
        { label: "TS1‡", kind: "ts", deltaGKJPerMol: 75.0 },
        { label: "High-Int", kind: "intermediate", deltaGKJPerMol: 30.0 },
        { label: "TS2‡", kind: "ts", deltaGKJPerMol: 75.0 },
        { label: "P", kind: "product", deltaGKJPerMol: -60.0 },
      ],
    };

    const doubleAnalysis = analyzeGibbsPathways([doubleBottleneck], T).pathways[0]!;
    expect(doubleAnalysis.energeticSpanKJPerMol).toBeCloseTo(75.0, 6);
    // Two identical dominating bottlenecks halve TOF => ΔG‡_eff = 75.0 + RT * ln(2)
    expect(doubleAnalysis.apparentBarrierKJPerMol).toBeCloseTo(
      75.0 + rt * Math.LN2,
      3,
    );
    expect(doubleAnalysis.tofPerSec / doubleAnalysis.singleSpanTofPerSec).toBeCloseTo(0.5, 3);
    expect(doubleAnalysis.tdts?.degreeOfTofControl).toBeCloseTo(0.5, 3);
  });

  it("handles endergonic reactions (ΔG_rxn > 0) without spurious positive wrap-around inflation", () => {
    const endergonic: GibbsPathwayInput = {
      id: "endergonic",
      name: "Endergonic Dehydrogenation",
      color: "#0284c7",
      states: [
        { label: "R", kind: "reactant", deltaGKJPerMol: 0.0 },
        { label: "TS1", kind: "ts", deltaGKJPerMol: 82.0 },
        { label: "Int1", kind: "intermediate", deltaGKJPerMol: 28.0 },
        { label: "TS2", kind: "ts", deltaGKJPerMol: 68.0 },
        { label: "P", kind: "product", deltaGKJPerMol: 42.0 },
      ],
    };

    const pw = analyzeGibbsPathways([endergonic], 298.15).pathways[0]!;
    expect(pw.deltaGRxnKJPerMol).toBeCloseTo(42.0, 6);
    expect(pw.equilibriumConstantKeq).toBeLessThan(1e-7);
    expect(pw.tdi?.label).toBe("R");
    expect(pw.tdts?.label).toBe("TS1");
    expect(pw.energeticSpanKJPerMol).toBeCloseTo(82.0, 6);
  });

  it("validates temperature bounds and gracefully handles pathways without explicit TS or empty lists", () => {
    expect(() => analyzeGibbsPathways(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS, 0)).toThrow(
      RangeError,
    );
    expect(() => analyzeGibbsPathways(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS, -50)).toThrow(
      RangeError,
    );
    expect(() =>
      analyzeGibbsPathways(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS, Number.NaN),
    ).toThrow(RangeError);

    const empty = analyzeGibbsPathways([], 298.15);
    expect(empty.pathways).toEqual([]);
    expect(empty.fastestPathwayId).toBeNull();

    const noTs: GibbsPathwayInput = {
      id: "thermo-only",
      name: "Thermodynamic Intermediates Only",
      color: "#334155",
      states: [
        { label: "R", kind: "reactant", deltaGKJPerMol: 0.0 },
        { label: "I1", kind: "intermediate", deltaGKJPerMol: -10.0 },
        { label: "I2", kind: "intermediate", deltaGKJPerMol: 22.0 },
        { label: "P", kind: "product", deltaGKJPerMol: -45.0 },
      ],
    };
    const noTsRes = analyzeGibbsPathways([noTs], 298.15).pathways[0]!;
    expect(noTsRes.hasExplicitTransitionStates).toBe(false);
    expect(noTsRes.energeticSpanKJPerMol).toBeCloseTo(32.0, 6); // -10.0 -> +22.0
  });

  it("formats energy labels cleanly (`0.0`, `+18.4‡`, `-12.6 kJ/mol`)", () => {
    expect(formatGibbsEnergyLabel(0, "reactant", false)).toBe("0.0");
    expect(formatGibbsEnergyLabel(-0.02, "intermediate", false)).toBe("0.0");
    expect(formatGibbsEnergyLabel(18.4, "ts", false)).toBe("+18.4‡");
    expect(formatGibbsEnergyLabel(-9.5, "ts", false)).toBe("-9.5‡");
    expect(formatGibbsEnergyLabel(-12.6, "product", true)).toBe("-12.6 kJ/mol");
    expect(formatGibbsEnergyLabel(14.2, "intermediate", false)).toBe("+14.2");
  });

  it("renders valid publication-grade standalone <svg> XML with step bars, cubic-bezier TS peaks, labels, zero-line, Y-ticks & legend", () => {
    const samplePathways: GibbsPathwayInput[] = [
      {
        id: "cat-a",
        name: "CuOx/CeO2 <111> & Ov",
        color: "#2563eb",
        states: [
          { label: "Reactant", kind: "reactant", deltaGKJPerMol: 0.0 },
          { label: "TS1", kind: "ts", deltaGKJPerMol: 18.4 },
          { label: "Product", kind: "product", deltaGKJPerMol: -12.6 },
        ],
      },
      {
        id: "cat-b",
        name: 'Unpromoted "Bare" CuOx',
        color: "javascript:alert(1)", // malicious color string must be sanitized to safe hex
        states: [
          { label: "Reactant", kind: "reactant", deltaGKJPerMol: 0.0 },
          { label: "TS1", kind: "ts", deltaGKJPerMol: 36.2 },
          { label: "Product", kind: "product", deltaGKJPerMol: -12.6 },
        ],
      },
    ];

    const svg = renderGibbsFreeEnergyProfileSvg(samplePathways, {
      title: "HMF -> DFF <Selective & Clean>",
      temperatureK: 298.15,
    });

    assertWellFormedSvgXml(svg);

    // Check essential visual elements required by specification
    expect(svg).toContain('class="gibbs-step-bar"');
    expect(svg).toContain('class="gibbs-ts-connector"');
    expect(svg).toContain(" C "); // cubic-bezier curves
    expect(svg).toContain('data-role="zero-energy-reference"');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('data-role="y-axis-ticks"');
    expect(svg).toContain('data-role="pathway-legend"');

    // Check exact energy labels (`0.0`, `+18.4‡`, `-12.6 kJ/mol`)
    expect(svg).toContain(">0.0</text>");
    expect(svg).toContain(">+18.4‡</text>");
    expect(svg).toContain(">-12.6 kJ/mol</text>");

    // Check XML escaping and color sanitization
    expect(svg).toContain("CuOx/CeO2 &lt;111&gt; &amp; Ov");
    expect(svg).not.toContain("javascript:alert");
  });

  it("verify cubic-bezier TS connectors peak smoothly at exact TS y-coordinate without overshoot", () => {
    const pw: GibbsPathwayInput = {
      id: "bezier-check",
      name: "Bezier Monotonicity",
      color: "#2563eb",
      states: [
        { label: "R", kind: "reactant", deltaGKJPerMol: 0 },
        { label: "TS", kind: "ts", deltaGKJPerMol: 40 },
        { label: "P", kind: "product", deltaGKJPerMol: -20 },
      ],
    };

    const svg = renderGibbsFreeEnergyProfileSvg([pw]);
    // Extract `M x0 y0 C cx1 cy1, cx2 cy2, x1 y1` from `.gibbs-ts-connector` paths
    const pathMatches = [
      ...svg.matchAll(
        /class="gibbs-ts-connector"[^>]*d="M\s+([\d.]+)\s+([\d.]+)\s+C\s+([\d.]+)\s+([\d.]+),\s*([\d.]+)\s+([\d.]+),\s*([\d.]+)\s+([\d.]+)"/g,
      ),
    ];
    expect(pathMatches).toHaveLength(2);

    // Ascending segment: cy1 === y0 (horizontal departure from plateau) and cy2 === y1 (horizontal tangent at TS peak)
    const asc = pathMatches[0]!;
    expect(Number(asc[4])).toBeCloseTo(Number(asc[2]), 5);
    expect(Number(asc[6])).toBeCloseTo(Number(asc[8]), 5);
    // In SVG y-down coordinates, higher energy (+40) has smaller pixel y than 0
    expect(Number(asc[8])).toBeLessThan(Number(asc[2]));

    // Descending segment: starts at exact TS apex (asc[7], asc[8]) with horizontal tangent
    const desc = pathMatches[1]!;
    expect(Number(desc[1])).toBeCloseTo(Number(asc[7]), 5);
    expect(Number(desc[2])).toBeCloseTo(Number(asc[8]), 5);
    expect(Number(desc[4])).toBeCloseTo(Number(desc[2]), 5);
    expect(Number(desc[6])).toBeCloseTo(Number(desc[8]), 5);
  });

  it("exports RFC 4180 CSV with TDI/TDTS flags, step ΔG increments, quoting, and optional UTF-8 BOM", () => {
    const pathwaysWithSpecialChars: GibbsPathwayInput[] = [
      {
        id: "p1",
        name: 'CuOx/CeO2, "111" facet',
        color: "#2563eb",
        states: [
          { label: "HMF + O2", kind: "reactant", deltaGKJPerMol: 0 },
          { label: "TS1, C-H", kind: "ts", deltaGKJPerMol: 48.5 },
          { label: "DFF + H2O", kind: "product", deltaGKJPerMol: -120.0 },
        ],
      },
    ];

    const csv = exportGibbsProfileCsv(pathwaysWithSpecialChars, {
      temperatureK: 363.15,
    });
    const lines = csv.split("\n");
    expect(lines).toHaveLength(4); // header + 3 state rows
    expect(lines[0]).toContain("pathway_id,pathway_name,step_index,state_label,state_kind");
    expect(lines[0]).toContain("pathway_energetic_span_kj_per_mol");
    // Escaped quotes & commas in pathway_name and state_label
    expect(lines[1]).toContain('"CuOx/CeO2, ""111"" facet"');
    expect(lines[1]).toContain(",true,false,"); // Reactant is TDI
    expect(lines[2]).toContain('"TS1, C-H",ts,48.50,48.50,false,true,'); // TS1 is TDTS

    const csvWithBom = exportGibbsProfileCsv(DEFAULT_HMF_TO_DFF_GIBBS_PATHWAYS, {
      includeBom: true,
    });
    expect(csvWithBom.startsWith("\uFEFFpathway_id,")).toBe(true);
    expect(csvWithBom.split("\n")).toHaveLength(1 + 8 + 8);
  });
});
