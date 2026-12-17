import { describe, expect, it } from 'vitest';
import {
  buildPrisma2020FlowCounts,
  renderPrisma2020FlowSvg,
  type Prisma2020LiteratureRecord,
} from './prisma2020FlowSvg.js';

/**
 * Lightweight deterministic XML tag-balance and coordinate sanity checker
 * for standalone SVG output.
 */
function assertWellFormedSvgXml(svg: string): void {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).not.toContain('NaN');
  expect(svg).not.toContain('undefined');

  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?(\/?)>/g;
  const stack: string[] = [];
  let match: RegExpExecArray | null = tagRegex.exec(svg);
  expect(match).not.toBeNull();

  while (match !== null) {
    const fullMatch = match[0];
    const tagName = match[1];
    const selfClosing = match[3] === '/';
    const isClosing = fullMatch.startsWith('</');

    if (isClosing) {
      const top = stack.pop();
      expect(top).toBe(tagName);
    } else if (!selfClosing) {
      stack.push(tagName);
    }
    match = tagRegex.exec(svg);
  }

  expect(stack).toEqual([]);
}

describe('PRISMA 2020 4-Stage Flow Diagram Engine & SVG Generator', () => {
  it('computes conserved 4-stage counts and rates from multi-database breakdowns and itemized exclusions', () => {
    const counts = buildPrisma2020FlowCounts({
      databaseBreakdown: {
        Crossref: 520,
        PubMed: 430,
        OpenAlex: 300,
      },
      registerHits: 30,
      otherSourceHits: 20,
      duplicatesRemoved: 310,
      automationIneligibleRemoved: 40,
      otherPreScreeningRemoved: 10,
      screeningExcluded: 720,
      reportsNotRetrieved: 15,
      retractedExcluded: 6,
      fullTextExclusionReasons: {
        'No isolated yield or selectivity reported': 94,
        'Computational DFT study without wet-lab validation': 45,
      },
      fullTextExcludedOther: 10,
      metaAnalysisIncluded: 38,
    });

    expect(counts.databaseHits).toBe(1250);
    expect(counts.totalIdentified).toBe(1300);
    expect(counts.totalRemovedBeforeScreening).toBe(360);
    expect(counts.recordsScreened).toBe(940);
    expect(counts.reportsSoughtForRetrieval).toBe(220);
    expect(counts.fullTextAssessed).toBe(205);
    expect(counts.retractedExcluded).toBe(6);
    expect(counts.nonRetractedFullTextExcluded).toBe(149);
    expect(counts.totalFullTextExcluded).toBe(155);
    expect(counts.studiesIncluded).toBe(50);
    expect(counts.metaAnalysisIncluded).toBe(38);

    // Stage-by-stage conservation check
    expect(counts.stages).toHaveLength(4);
    for (const stage of counts.stages) {
      expect(stage.inflow - stage.removedOrExcluded).toBe(stage.outflow);
    }
    expect(counts.stages[0].outflow).toBe(counts.stages[1].inflow);
    expect(counts.stages[1].outflow).toBe(counts.stages[2].inflow);
    expect(counts.stages[2].outflow).toBe(counts.stages[3].inflow);

    expect(counts.rates.deduplicationRate).toBeCloseTo(310 / 1300, 10);
    expect(counts.rates.screeningPassRate).toBeCloseTo(220 / 940, 10);
    expect(counts.rates.retrievalRate).toBeCloseTo(205 / 220, 10);
    expect(counts.rates.eligibilityPassRate).toBeCloseTo(50 / 205, 10);
    expect(counts.rates.overallInclusionRate).toBeCloseTo(50 / 1300, 10);
  });

  it('infers omitted intermediate deductions deterministically from adjacent stage totals', () => {
    const counts = buildPrisma2020FlowCounts({
      databaseHits: 600,
      recordsScreened: 450,
      fullTextAssessed: 120,
      retractedExcluded: 5,
      studiesIncluded: 40,
    });

    expect(counts.duplicatesRemoved).toBe(150);
    expect(counts.screeningExcluded).toBe(330);
    expect(counts.otherFullTextExcluded).toBe(75);
    expect(counts.totalFullTextExcluded).toBe(80);
    expect(counts.studiesIncluded).toBe(40);
  });

  it('aggregates raw literature record arrays with normalized DOI deduplication and retraction handling', () => {
    const records: readonly Prisma2020LiteratureRecord[] = [
      {
        source: 'Crossref',
        doi: '10.1021/jacs.4c01234',
        inMetaAnalysis: true,
      },
      {
        source: 'PubMed',
        doi: 'https://doi.org/10.1021/JACS.4C01234',
      },
      {
        source: 'OpenAlex',
        doi: 'DOI: 10.1021/jacs.4c01234',
      },
      {
        source: 'Crossref',
        doi: '10.1038/s41557-024-00999-1',
        status: 'excluded_screening',
      },
      {
        source: 'PubMed',
        doi: '10.1002/anie.202300111',
        isRetracted: true,
      },
      {
        source: 'OpenAlex',
        doi: '10.1039/d4sc00100a',
        exclusionReason: 'Missing turnover frequency data',
      },
      {
        source: 'ClinicalTrials',
        sourceCategory: 'register',
        status: 'automation_ineligible',
      },
      {
        source: 'Citation Chasing',
        sourceCategory: 'other',
        doi: '10.1126/science.adk0001',
        inMetaAnalysis: false,
      },
    ];

    const counts = buildPrisma2020FlowCounts(records);

    expect(counts.databaseHits).toBe(6);
    expect(counts.registerHits).toBe(1);
    expect(counts.otherSourceHits).toBe(1);
    expect(counts.totalIdentified).toBe(8);
    expect(counts.duplicatesRemoved).toBe(2);
    expect(counts.automationIneligibleRemoved).toBe(1);
    expect(counts.recordsScreened).toBe(5);
    expect(counts.screeningExcluded).toBe(1);
    expect(counts.fullTextAssessed).toBe(4);
    expect(counts.retractedExcluded).toBe(1);
    expect(counts.exclusionReasons).toEqual([
      { reason: 'Missing turnover frequency data', count: 1 },
    ]);
    expect(counts.totalFullTextExcluded).toBe(2);
    expect(counts.studiesIncluded).toBe(2);
    expect(counts.metaAnalysisIncluded).toBe(1);
  });

  it('rejects negative, non-integer, or conservation-violating flow inputs with RangeError', () => {
    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: -5,
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: 12.5,
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: 500,
        databaseBreakdown: { PubMed: 200, Scopus: 250 },
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: 100,
        duplicatesRemoved: 110,
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: 200,
        duplicatesRemoved: 50,
        recordsScreened: 140,
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: 200,
        duplicatesRemoved: 50,
        screeningExcluded: 100,
        retractedExcluded: 10,
        fullTextExcluded: 20,
        studiesIncluded: 30, // expected 50 - 30 = 20
      }),
    ).toThrow(RangeError);

    expect(() =>
      buildPrisma2020FlowCounts({
        databaseHits: 100,
        duplicatesRemoved: 20,
        screeningExcluded: 50,
        fullTextExcluded: 10,
        metaAnalysisIncluded: 25, // exceeds studiesIncluded = 20
      }),
    ).toThrow(RangeError);
  });

  it('renders a standalone 4-stage box-and-arrow SVG with exact node counts and orthogonal arrow geometry', () => {
    const counts = buildPrisma2020FlowCounts({
      databaseBreakdown: [
        { source: 'Web of Science', count: 410 },
        { source: 'Scopus', count: 390 },
      ],
      duplicatesRemoved: 180,
      screeningExcluded: 470,
      retractedExcluded: 3,
      fullTextExclusionReasons: [
        { reason: 'Review or perspective article', count: 62 },
        { reason: 'Incomplete catalyst loading metadata', count: 40 },
      ],
    });

    const svg = renderPrisma2020FlowSvg(counts);
    assertWellFormedSvgXml(svg);

    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('data-stage="identification"');
    expect(svg).toContain('data-stage="screening"');
    expect(svg).toContain('data-stage="eligibility"');
    expect(svg).toContain('data-stage="included"');

    expect(svg).toContain('data-node="identified" data-count="800"');
    expect(svg).toContain(
      'data-node="removed-before-screening" data-count="180"',
    );
    expect(svg).toContain('data-node="screened" data-count="620"');
    expect(svg).toContain('data-node="screening-excluded" data-count="470"');
    expect(svg).toContain('data-node="full-text-assessed" data-count="150"');
    expect(svg).toContain('data-node="full-text-excluded" data-count="105"');
    expect(svg).toContain('data-node="included" data-count="45"');

    expect(svg).toContain('Retracted publications (n = 3)');
    expect(svg).toContain('Web of Science (n = 410)');

    // Verify all 6 directed arrows in the 4-row layout point strictly forward/downward
    const lineRegex =
      /<line data-edge="([^"]+)" x1="(\d+)" y1="(\d+)" x2="(\d+)" y2="(\d+)"[^/]*\/>/g;
    const edges: Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }> = [];
    let match: RegExpExecArray | null = lineRegex.exec(svg);
    while (match !== null) {
      edges.push({
        id: match[1],
        x1: Number(match[2]),
        y1: Number(match[3]),
        x2: Number(match[4]),
        y2: Number(match[5]),
      });
      match = lineRegex.exec(svg);
    }

    expect(edges.map((e) => e.id)).toEqual([
      'identified-to-removed',
      'identified-to-screened',
      'screened-to-excluded',
      'screened-to-full-text',
      'full-text-to-excluded',
      'full-text-to-included',
    ]);

    for (const edge of edges) {
      if (edge.y1 === edge.y2) {
        // Horizontal exclusion branch arrow
        expect(edge.x2).toBeGreaterThan(edge.x1);
      } else {
        // Vertical main-spine progression arrow
        expect(edge.x1).toBe(edge.x2);
        expect(edge.y2).toBeGreaterThan(edge.y1);
      }
    }
  });

  it('expands the Screening stage with retrieval attrition boxes and connectors when reportsNotRetrieved > 0', () => {
    const counts = buildPrisma2020FlowCounts({
      databaseHits: 500,
      duplicatesRemoved: 100,
      screeningExcluded: 280,
      reportsNotRetrieved: 12,
      retractedExcluded: 2,
      fullTextExcluded: 56,
    });

    const svg = renderPrisma2020FlowSvg(counts);
    assertWellFormedSvgXml(svg);

    expect(svg).toContain('data-node="reports-sought" data-count="120"');
    expect(svg).toContain('data-node="reports-not-retrieved" data-count="12"');
    expect(svg).toContain('data-node="full-text-assessed" data-count="108"');
    expect(svg).toContain('data-node="included" data-count="50"');
    expect(svg).toContain('data-edge="screened-to-sought"');
    expect(svg).toContain('data-edge="sought-to-not-retrieved"');
    expect(svg).toContain('data-edge="sought-to-full-text"');
  });

  it('escapes XML special characters and dynamically expands box height for wrapped long exclusion reasons', () => {
    const counts = buildPrisma2020FlowCounts({
      databaseBreakdown: {
        'ChemRxiv & Preprints <Open>': 120,
      },
      duplicatesRemoved: 20,
      screeningExcluded: 60,
      retractedExcluded: 1,
      fullTextExclusionReasons: {
        'Catalyst loading < 0.5 mol% & temperature > 180 °C in "neat" \'solvent-free\' continuous-flow microreactor benchmarks':
          19,
      },
    });

    const svg = renderPrisma2020FlowSvg(counts, {
      title: 'Pd/C & Ni <Cross-Coupling> "PRISMA" Review',
      subtitle: 'Query: yield > 80% & selectivity >= 95%',
    });

    assertWellFormedSvgXml(svg);
    expect(svg).toContain('ChemRxiv &amp; Preprints &lt;Open&gt;');
    expect(svg).toContain(
      'Pd/C &amp; Ni &lt;Cross-Coupling&gt; &quot;PRISMA&quot; Review',
    );
    expect(svg).toContain('&apos;solvent-free&apos;');

    const excludedGroupMatch =
      /<g data-node="full-text-excluded" data-count="20">\s*<rect [^>]*height="(\d+)"/.exec(
        svg,
      );
    expect(excludedGroupMatch).not.toBeNull();
    expect(Number(excludedGroupMatch![1])).toBeGreaterThan(95);
  });

  it('handles zero-hit empty reviews safely and supports monochrome, comma-formatted, and headerless options', () => {
    const emptyCounts = buildPrisma2020FlowCounts({ databaseHits: 0 });
    expect(emptyCounts.studiesIncluded).toBe(0);
    expect(emptyCounts.rates).toEqual({
      deduplicationRate: 0,
      screeningPassRate: 0,
      retrievalRate: 0,
      eligibilityPassRate: 0,
      overallInclusionRate: 0,
    });

    const emptySvg = renderPrisma2020FlowSvg(emptyCounts, {
      title: '',
      theme: 'monochrome',
    });
    assertWellFormedSvgXml(emptySvg);
    expect(emptySvg).not.toContain('data-section="header"');
    expect(emptySvg).toContain('fill="#f4f4f5"');

    const largeCounts = buildPrisma2020FlowCounts({
      databaseHits: 12450,
      duplicatesRemoved: 3450,
      screeningExcluded: 7800,
      retractedExcluded: 15,
      fullTextExcluded: 1085,
    });
    const commaSvg = renderPrisma2020FlowSvg(largeCounts, {
      thousandSeparator: true,
    });
    assertWellFormedSvgXml(commaSvg);
    expect(commaSvg).toContain('Databases (n = 12,450)');
    expect(commaSvg).toContain('Duplicate records removed (n = 3,450)');
    expect(commaSvg).toContain('Studies included in review (n = 100)');
  });
});
