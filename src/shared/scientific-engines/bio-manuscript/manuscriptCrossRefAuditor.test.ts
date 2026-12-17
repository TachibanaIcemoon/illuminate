import { describe, expect, it } from 'vitest';
import {
  auditManuscriptCrossRefs,
  extractCompoundMentions,
  formatCrossRefAuditMarkdown,
} from './manuscriptCrossRefAuditor.js';

describe('manuscriptCrossRefAuditor', () => {
  it('passes a clean, well-ordered Markdown chemistry manuscript with zero issues', () => {
    const manuscript = [
      '# Catalytic Asymmetric Synthesis of Dihydroquinolines',
      '',
      'Reaction of aryl ketone **1a** and bromo-substituted analogue **1b** with amines **2a–c**',
      'proceeded smoothly as outlined in Scheme 1. Optimization data in Table 1 (2 equivalents of base)',
      'confirmed that products **3a** and **3b** formed in **1H** and **13C** NMR-pure form (94% yield).',
      '',
      'Kinetic profiles in Figure 1a–c and Figures 1 and 2 follow rate law Equation (1) and Eq. (2).',
      'Crude spectra are provided in Figures S1–S3.',
      '',
      '| Entry | Product | Yield (%) |',
      '| --- | --- | --- |',
      '| 1 | **3a** | **94** |',
      '| 2 | **3b** | 89 |',
      '',
      '**Scheme 1.** Pd-catalyzed annulation of **1a,b** with **2a–c**.',
      '**Table 1.** Reaction condition screening.',
      '**Figure 1.** Time-course conversion curves for **1a**.',
      '**Figure 2.** Eyring activation plot across temperatures.',
      '',
      'rate = k_obs [1a] [2a]   (1)',
      '$$ \\Delta G^{\\ddagger} = \\Delta H^{\\ddagger} - T \\Delta S^{\\ddagger} \\tag{2} $$',
    ].join('\n');

    const report = auditManuscriptCrossRefs(manuscript);

    expect(report.issues).toEqual([]);
    expect(report.isValid).toBe(true);
    expect(report.detectedFormat).toBe('markdown');
    expect(report.categories.figure.distinctMentionedLabels).toEqual(['1', '2']);
    expect(report.categories.figure.distinctCaptionLabels).toEqual(['1', '2']);
    expect(report.categories.table.distinctMentionedLabels).toEqual(['1']);
    expect(report.categories.scheme.distinctMentionedLabels).toEqual(['1']);
    expect(report.categories.figure_si.distinctMentionedLabels).toEqual(['S1', 'S2', 'S3']);
    expect(report.categories.equation.distinctMentionedLabels).toEqual(['1', '2']);
    expect(report.categories.compound.distinctMentionedLabels).toEqual([
      '1a',
      '1b',
      '2a',
      '2b',
      '2c',
      '3a',
      '3b',
    ]);
    expect(report.markdownSummary).toContain('PASS (0 issues)');
  });

  it('catches skipped numbers across main figures, SI figures, equations, and bold compounds', () => {
    const manuscript = [
      'Condensation of **1a** gave intermediate **3a** and byproduct **3c** (Figure 1 and Figure 3).',
      'Control spectra in Figure S1 and Figure S3 match kinetic model Equations (1) and (3).',
      '',
      'Figure 1. UV-vis trace.',
      'Figure 3. Mass spectrum.',
      'k = k_1 [A]   (1)',
      'k_eff = k_1 + k_2   (3)',
    ].join('\n');

    const report = auditManuscriptCrossRefs(manuscript);

    expect(report.isValid).toBe(false);
    const skipped = report.issues.filter((i) => i.type === 'skipped_number');

    expect(skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'figure', label: '2', number: 2 }),
        expect.objectContaining({ category: 'figure_si', label: 'S2', number: 2 }),
        expect.objectContaining({ category: 'equation', label: '2', number: 2 }),
        expect.objectContaining({ category: 'compound', label: '2', number: 2, sublabel: null }),
        expect.objectContaining({ category: 'compound', label: '3b', number: 3, sublabel: 'b' }),
      ]),
    );
    expect(report.categories.compound.skippedLabels).toEqual(['2', '3b']);
  });

  it('pinpoints premature out-of-order first mentions without cascading false alarms', () => {
    const manuscript = [
      'As previewed in Figure 4, selectivity is high (see also Table 2 and Figure S2).',
      'Detailed characterization begins in Figure 1, Figure 2, and Figure 3, alongside Table 1.',
      'Control traces in Figure S1 confirm Equation (2) prior to deriving Equation (1).',
      '',
      '**Figure 1.** Baseline spectrum.',
      '**Figure 2.** Substrate scope plot.',
      '**Figure 3.** Hammett correlation.',
      '**Figure 4.** Mechanistic summary.',
      '**Table 1.** Solvent screen.',
      '**Table 2.** Ligand screen.',
      'v = k [S]   (1)',
      'E = E_0 - 0.0592 \\log Q   (2)',
    ].join('\n');

    const report = auditManuscriptCrossRefs(manuscript);

    expect(report.isValid).toBe(false);
    const outOfOrder = report.issues.filter((i) => i.type === 'out_of_order_mention');

    // Figure 4 was mentioned prematurely before Figures 1..3; Figures 1, 2, 3 themselves must NOT be flagged
    expect(report.categories.figure.outOfOrderLabels).toEqual(['4']);
    expect(report.categories.table.outOfOrderLabels).toEqual(['2']);
    expect(report.categories.figure_si.outOfOrderLabels).toEqual(['S2']);
    expect(report.categories.equation.outOfOrderLabels).toEqual(['2']);
    expect(outOfOrder).toHaveLength(4);
  });

  it('audits bold compound base-series order, derivative suffix order, and multi-format compound spans', () => {
    const manuscript = [
      'Coupling produced adduct **2a** in high yield before starting ketone **1b** and **1a** were detailed.',
      'Subsequent derivatization furnished \\textbf{3a--c} and <b>4a</b>–<b>4b</b>.',
    ].join('\n');

    const report = auditManuscriptCrossRefs(manuscript, { mainCaptionMode: 'never' });

    expect(report.isValid).toBe(false);
    expect(report.categories.compound.outOfOrderLabels).toEqual(['2a', '1b']);
    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'out_of_order_mention',
          category: 'compound',
          label: '2a',
          line: 1,
        }),
        expect.objectContaining({
          type: 'out_of_order_mention',
          category: 'compound',
          label: '1b',
          line: 1,
        }),
      ]),
    );

    const extracted = extractCompoundMentions(manuscript);
    expect(extracted.map((m) => m.label)).toEqual([
      '2a',
      '1b',
      '1a',
      '3a',
      '3b',
      '3c',
      '4a',
      '4b',
    ]);
  });

  it('detects uncited captions (preventing self-citation inside own caption) and missing captions', () => {
    const manuscript = [
      'Catalytic turnover is depicted in Figure 1, Table 1, Table 2, and Scheme 1.',
      'Thermodynamics obey Equation (1) and Equation (3).',
      '',
      '**Figure 1.** Turnover frequency profile.',
      '**Figure 2.** Control experiment; note that Figure 2a shows background drift.',
      '**Table 1.** Catalyst loading optimization.',
      '**Scheme 1.** Proposed catalytic cycle.',
      '',
      'k_obs = k_cat [E]_0   (1)',
      'K_d = k_off / k_on   (2)',
      'k_eff = k_obs / K_d   (3)',
    ].join('\n');

    const report = auditManuscriptCrossRefs(manuscript);

    expect(report.isValid).toBe(false);
    const uncited = report.issues.filter((i) => i.type === 'uncited_caption');
    const missing = report.issues.filter((i) => i.type === 'missing_caption');

    // Figure 2 mentions "Figure 2a" inside its OWN caption, which must NOT count as an external prose citation
    expect(uncited).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: 'figure', label: '2' }),
        expect.objectContaining({ category: 'equation', label: '2' }),
      ]),
    );
    expect(missing).toEqual([
      expect.objectContaining({ category: 'table', label: '2', number: 2 }),
    ]);
  });

  it('parses LaTeX manuscripts with float environments, \\label/\\ref/\\eqref, SI counter switch, and comments', () => {
    const latexManuscript = [
      '\\documentclass{article}',
      '\\begin{document}',
      '% Draft comment: see Figure 99 and \\textbf{99a}',
      'Treatment of \\textbf{1a} according to Scheme~\\ref{sch:syn} gave \\textbf{2a} in 96\\% yield',
      '(Table~\\ref{tab:opt}, Figure~\\ref{fig:uv}, and Figure~\\ref{fig:missing}), following \\eqref{eq:mm}.',
      'Supporting spectra appear in Figure~\\ref{fig:si-nmr}.',
      '',
      '\\begin{scheme}',
      '  \\caption{Synthesis of \\textbf{2a} from \\textbf{1a}.}',
      '  \\label{sch:syn}',
      '\\end{scheme}',
      '',
      '\\begin{table}',
      '  \\caption{Optimization of cross-coupling.}',
      '  \\label{tab:opt}',
      '  \\begin{tabular}{lcc}',
      '    1 & Pd(OAc)2 & \\textbf{96} \\\\',
      '  \\end{tabular}',
      '\\end{table}',
      '',
      '\\begin{figure}',
      '  \\caption{UV-vis absorption of \\textbf{2a}.}',
      '  \\label{fig:uv}',
      '\\end{figure}',
      '',
      '\\begin{figure}',
      '  \\caption{Uncited crystal packing diagram.}',
      '  \\label{fig:xray}',
      '\\end{figure}',
      '',
      '\\begin{equation}',
      '  v = \\frac{V_{\\max}[S]}{K_M + [S]} \\label{eq:mm}',
      '\\end{equation}',
      '',
      '\\renewcommand{\\thefigure}{S\\arabic{figure}}',
      '\\begin{figure}',
      '  \\caption{$^1$H NMR spectrum of \\textbf{2a}.}',
      '  \\label{fig:si-nmr}',
      '\\end{figure}',
      '\\end{document}',
    ].join('\n');

    const report = auditManuscriptCrossRefs(latexManuscript);

    expect(report.detectedFormat).toBe('latex');
    expect(report.isValid).toBe(false);
    expect(report.categories.compound.distinctMentionedLabels).toEqual(['1a', '2a']);
    expect(report.categories.figure_si.distinctCaptionLabels).toEqual(['S1']);
    expect(report.categories.figure_si.uncitedCaptionLabels).toEqual([]);
    expect(report.issues).toEqual([
      expect.objectContaining({
        type: 'unresolved_latex_ref',
        label: 'fig:missing',
      }),
      expect.objectContaining({
        type: 'uncited_caption',
        category: 'figure',
        label: '2',
      }),
    ]);
  });

  it('enforces Supporting Information caption checks when SI captions are present or forced', () => {
    const combinedDoc = [
      'Main text cites Figure S1, Figure S2, and Table S1.',
      '',
      '**Figure S1.** Crude 1H NMR spectrum.',
      '**Table S1.** Crystal data.',
      '**Table S2.** Uncited bond lengths.',
    ].join('\n');

    const combinedReport = auditManuscriptCrossRefs(combinedDoc);
    expect(combinedReport.isValid).toBe(false);
    expect(combinedReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'missing_caption',
          category: 'figure_si',
          label: 'S2',
        }),
        expect.objectContaining({
          type: 'uncited_caption',
          category: 'table_si',
          label: 'S2',
        }),
      ]),
    );

    const mainOnlyDoc = 'Spectra are shown in Figure S1 and Figure S2.';
    expect(auditManuscriptCrossRefs(mainOnlyDoc).isValid).toBe(true);
    expect(
      auditManuscriptCrossRefs(mainOnlyDoc, { siCaptionMode: 'always' }).issues.filter(
        (i) => i.type === 'missing_caption',
      ),
    ).toHaveLength(2);
  });

  it('catches duplicate and out-of-order captions without misparsing wrapped prose or quantity clauses', () => {
    const manuscript = [
      'In Table 1, 2 equivalents of Cs2CO3 were used, and the kinetic trace is plotted in',
      'Figure 1. Next, Figure 2 and Table 2 confirm reproducibility.',
      '',
      'Table 2. Reproducibility across batches.',
      'Table 1. Base stoichiometry optimization.',
      'Figure 1. Initial rate plot.',
      'Figure 1. Copy-paste duplicate figure number.',
      'Figure 2. Batch comparison.',
    ].join('\n');

    const report = auditManuscriptCrossRefs(manuscript);

    // "In Table 1, 2 equivalents" must NOT hallucinate Table 2 on line 1 (so Table 2 first appears on line 2, AFTER Table 1)
    expect(report.categories.table.outOfOrderLabels).toEqual([]);
    // Wrapped prose "plotted in\nFigure 1. Next..." must be parsed as a mention of Figure 1, not a third caption
    expect(report.categories.figure.captionCount).toBe(3);

    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'duplicate_caption',
          category: 'figure',
          label: '1',
          line: 7,
        }),
        expect.objectContaining({
          type: 'out_of_order_caption',
          category: 'table',
          label: '2',
          line: 4,
        }),
      ]),
    );
  });

  it('supports plain-text manuscripts and generates formatted Markdown editorial summaries', () => {
    const plainManuscript = [
      'Results and Discussion',
      '',
      'Absorption spectra in Fig. 1 and Scheme 1 follow Eq. (1).',
      '',
      'Figure 1: UV-vis titration in MeCN.',
      'Scheme 1 - Ligand exchange pathway.',
      'A = epsilon * b * c   (1)',
    ].join('\n');

    const report = auditManuscriptCrossRefs(plainManuscript);

    expect(report.detectedFormat).toBe('plain');
    expect(report.isValid).toBe(true);
    const formatted = formatCrossRefAuditMarkdown(report);
    expect(formatted).toContain('Format**: `plain`');
    expect(formatted).toContain('| Figure | 1 | 1 | 1 | OK |');
    expect(formatted).toContain('| Scheme | 1 | 1 | 1 | OK |');
    expect(formatted).toContain('| Equation | 1 | 1 | 1 | OK |');
  });

  it('expands serial-comma lists, ampersand pairs, and parenthesized equation ranges accurately', () => {
    const prose = [
      'Comparisons across Figures 1, 2, and 3, Schemes 1 & 2, and Tables S1–3',
      'are governed by Equations (1–3) and Eqs. (S1) and (S2) for substrates **1**–**3**.',
    ].join('\n');

    const report = auditManuscriptCrossRefs(prose, {
      mainCaptionMode: 'never',
      siCaptionMode: 'never',
      equationCaptionMode: 'never',
    });

    expect(report.isValid).toBe(true);
    expect(report.categories.figure.distinctMentionedLabels).toEqual(['1', '2', '3']);
    expect(report.categories.scheme.distinctMentionedLabels).toEqual(['1', '2']);
    expect(report.categories.table_si.distinctMentionedLabels).toEqual(['S1', 'S2', 'S3']);
    expect(report.categories.equation.distinctMentionedLabels).toEqual(['1', '2', '3']);
    expect(report.categories.equation_si.distinctMentionedLabels).toEqual(['S1', 'S2']);
    expect(report.categories.compound.distinctMentionedLabels).toEqual(['1', '2', '3']);
  });
});
