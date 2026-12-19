import { describe, expect, it } from 'vitest';
import {
  type BibliographyEntry,
  computeAuthorSimilarity,
  computeTitleSimilarity,
  deduplicateAndUpgradeLibrary,
  detectPreprintInfo,
  formatBibtex,
  formatRis,
  mergePreprintIntoJournal,
  normalizeScientificTitle,
  parseAuthorName,
  parseBibliography,
  parseBibtex,
  parseRis,
} from './bibliographyPreprintUpgrader.js';

describe('bibliographyPreprintUpgrader', () => {
  it('classifies arXiv, ChemRxiv, bioRxiv, medRxiv, and SSRN preprints accurately without misclassifying CSHL journals', () => {
    const samplesBib = `
      @misc{arxiv_entry,
        title = {Equivariant Diffusion for Molecular Conformer Generation},
        author = {Xu, Minkai and Yu, Lantao},
        year = {2023},
        eprint = {2304.12345v2},
        archivePrefix = {arXiv},
        primaryClass = {cs.LG}
      }
      @unpublished{chemrxiv_entry,
        title = {Photoredox Nickel Dual-Catalyzed C-H Arylation},
        author = {Chen, Wei and Miller, Sarah J.},
        year = {2023},
        doi = {https://doi.org/10.26434/chemrxiv-2023-abc12-v3},
        journal = {ChemRxiv}
      }
      @misc{biorxiv_entry,
        title = {Single-Molecule Nanopore Sequencing of Post-Translational Modifications},
        author = {Patel, Priya and Wang, Jun},
        year = {2023},
        doi = {10.1101/2023.05.12.540123v1},
        publisher = {Cold Spring Harbor Laboratory}
      }
      @misc{medrxiv_entry,
        title = {Longitudinal Biomarker Stratification in Acute Sepsis Cohorts},
        author = {Gomez, Elena and Rossi, Marco},
        year = {2023},
        doi = {10.1101/2023.08.19.23294321v2},
        journal = {medRxiv},
        url = {https://www.medrxiv.org/content/10.1101/2023.08.19.23294321v2}
      }
      @article{ssrn_entry,
        title = {Carbon Pricing and Green Hydrogen Electrolyzer Investment},
        author = {Lindqvist, Johan and Weber, Clara},
        year = {2023},
        journal = {SSRN Electronic Journal},
        doi = {10.2139/ssrn.4512345}
      }
      @article{cshl_genome_res,
        title = {Chromatin Accessibility Landscapes Across Mammalian Lineages},
        author = {Kim, Soo-Jin and Park, Hyun},
        year = {2024},
        journal = {Genome Research},
        volume = {34},
        pages = {112--125},
        doi = {10.1101/gr.278123.123}
      }
    `;

    const parsed = parseBibtex(samplesBib);
    expect(parsed).toHaveLength(6);

    const arxivInfo = detectPreprintInfo(parsed[0]!);
    expect(arxivInfo.classification).toBe('preprint');
    expect(arxivInfo.server).toBe('arXiv');
    expect(arxivInfo.canonicalPreprintId).toBe('arxiv:2304.12345');
    expect(arxivInfo.version).toBe(2);

    const chemrxivInfo = detectPreprintInfo(parsed[1]!);
    expect(chemrxivInfo.classification).toBe('preprint');
    expect(chemrxivInfo.server).toBe('ChemRxiv');
    expect(chemrxivInfo.canonicalPreprintId).toBe('chemrxiv:10.26434/chemrxiv-2023-abc12');
    expect(chemrxivInfo.version).toBe(3);

    const biorxivInfo = detectPreprintInfo(parsed[2]!);
    expect(biorxivInfo.classification).toBe('preprint');
    expect(biorxivInfo.server).toBe('bioRxiv');
    expect(biorxivInfo.canonicalPreprintId).toBe('biorxiv:10.1101/2023.05.12.540123');
    expect(biorxivInfo.version).toBe(1);

    const medrxivInfo = detectPreprintInfo(parsed[3]!);
    expect(medrxivInfo.classification).toBe('preprint');
    expect(medrxivInfo.server).toBe('medRxiv');
    expect(medrxivInfo.canonicalPreprintId).toBe('medrxiv:10.1101/2023.08.19.23294321');
    expect(medrxivInfo.version).toBe(2);

    const ssrnInfo = detectPreprintInfo(parsed[4]!);
    expect(ssrnInfo.classification).toBe('preprint');
    expect(ssrnInfo.server).toBe('SSRN');
    expect(ssrnInfo.canonicalPreprintId).toBe('ssrn:4512345');

    const cshlJournalInfo = detectPreprintInfo(parsed[5]!);
    expect(cshlJournalInfo.classification).toBe('journal');
    expect(cshlJournalInfo.server).toBeUndefined();
  });

  it('normalizes LaTeX macros, Greek letters, chemical subscripts, and author diacritics while penalizing Part I vs Part II collisions', () => {
    const latexTitle =
      'Photocatalytic \\ce{CO2} Reduction over $\\alpha$-\\ce{Fe2O3} and $\\beta$-Lactam Scaffolds';
    const unicodeTitle =
      'Photocatalytic CO₂ Reduction over α-Fe₂O₃ and β-Lactam Scaffolds';

    expect(normalizeScientificTitle(latexTitle)).toBe(normalizeScientificTitle(unicodeTitle));
    expect(computeTitleSimilarity(latexTitle, unicodeTitle)).toBe(1);

    // Subtitle expansion during journal peer review remains high similarity
    const preprintTitle = 'Deep Learning for De Novo Metalloprotein Design';
    const publishedTitle = 'Scalable Deep Learning for De Novo Metalloprotein Design and Catalysis';
    expect(computeTitleSimilarity(preprintTitle, publishedTitle)).toBeGreaterThan(0.8);

    // Series papers Part I vs Part II must be penalized to prevent cross-part false upgrades
    const part1 = 'Total Synthesis of Marine Macrolide Alkaloids. Part I';
    const part2 = 'Total Synthesis of Marine Macrolide Alkaloids. Part II';
    expect(computeTitleSimilarity(part1, part2)).toBeLessThan(0.45);

    // Author normalization across BibTeX LaTeX accents, particles, and PubMed compact initials
    expect(parseAuthorName('M{\\"u}ller, Anna K.')).toEqual({
      family: 'muller',
      given: 'anna k',
      initials: 'ak',
    });
    expect(parseAuthorName('Maria E. de la Cruz')).toEqual({
      family: 'de la cruz',
      given: 'maria e',
      initials: 'me',
    });
    expect(parseAuthorName('S{\\o}rensen, JA')).toEqual({
      family: 'sorensen',
      given: 'ja',
      initials: 'ja',
    });

    const preprintAuthors = [
      'Wang, Jun',
      'M{\\"u}ller, Anna K.',
      'de la Cruz, Maria E.',
      'S{\\o}rensen, Jakob A.',
    ];
    const journalAuthors = [
      'Jun Wang',
      'Anna Müller',
      'Priya Patel',
      'Maria de la Cruz',
      'Sørensen, JA',
    ];
    expect(computeAuthorSimilarity(preprintAuthors, journalAuthors)).toBeGreaterThan(0.88);
  });

  it('upgrades preprints across all 5 servers (arXiv, ChemRxiv, bioRxiv, medRxiv, SSRN) and retains unmatched preprints', () => {
    const entries: BibliographyEntry[] = [
      {
        id: 'xu2023arxiv',
        sourceFormat: 'bibtex',
        entryType: 'misc',
        title: 'Equivariant Diffusion for Molecular Conformer Generation',
        authors: ['Xu, Minkai', 'Yu, Lantao', 'Ermon, Stefano'],
        year: 2023,
        eprint: '2304.12345',
        archivePrefix: 'arXiv',
        pdfPaths: ['/pdfs/xu2023_arxiv.pdf'],
        tags: ['ml-chem', 'diffusion'],
        notes: [],
      },
      {
        id: 'xu2024natmachintell',
        sourceFormat: 'bibtex',
        entryType: 'article',
        title: 'Equivariant Diffusion for Accurate Molecular Conformer Generation',
        authors: ['Minkai Xu', 'Lantao Yu', 'Stefano Ermon'],
        year: 2024,
        journal: 'Nature Machine Intelligence',
        volume: '6',
        pages: '410--422',
        doi: '10.1038/s42256-024-00812-1',
        pdfPaths: [],
        tags: ['conformer'],
        notes: [],
      },
      {
        id: 'chen2023chemrxiv',
        sourceFormat: 'bibtex',
        entryType: 'unpublished',
        title: 'Enantioselective Nickel-Catalyzed Reductive Cross-Coupling of Alkyl Halides',
        authors: ['Chen, Wei', 'Reisman, Sarah E.'],
        year: 2023,
        journal: 'ChemRxiv',
        doi: '10.26434/chemrxiv-2023-ni999',
        pdfPaths: ['/pdfs/chen_chemrxiv.pdf'],
        tags: ['nickel', 'asymmetric'],
        notes: [],
      },
      {
        id: 'chen2024jacs',
        sourceFormat: 'bibtex',
        entryType: 'article',
        title: 'Enantioselective Nickel-Catalyzed Reductive Cross-Coupling of Alkyl Halides',
        authors: ['Wei Chen', 'Sarah E. Reisman'],
        year: 2024,
        journal: 'Journal of the American Chemical Society',
        volume: '146',
        number: '14',
        pages: '9801--9809',
        doi: '10.1021/jacs.4c01122',
        pdfPaths: ['/pdfs/chen_jacs2024.pdf'],
        tags: [],
        notes: [],
      },
      {
        id: 'patel2022biorxiv',
        sourceFormat: 'ris',
        entryType: 'unpublished',
        title: 'Base Editing Rescue of Cardiomyopathy in Human iPSC Models',
        authors: ['Patel, Priya', 'Liu, David R.'],
        year: 2022,
        doi: '10.1101/2022.11.03.515001',
        journal: 'bioRxiv',
        pdfPaths: ['/pdfs/patel_biorxiv.pdf'],
        tags: ['crispr'],
        notes: [],
      },
      {
        id: 'patel2024cell',
        sourceFormat: 'ris',
        entryType: 'article',
        title: 'Base Editing Rescue of Inherited Cardiomyopathy in Human iPSC Models',
        authors: ['Patel, P', 'Liu, DR'],
        year: 2024,
        journal: 'Cell',
        volume: '187',
        pages: '1502--1518',
        doi: '10.1016/j.cell.2024.02.019',
        pdfPaths: [],
        tags: ['cardiomyopathy'],
        notes: [],
      },
      {
        id: 'gomez2023medrxiv',
        sourceFormat: 'ris',
        entryType: 'unpublished',
        title: 'Plasma Proteomic Signatures Predict Sepsis Organ Failure',
        authors: ['Gomez, Elena', 'Rossi, Marco'],
        year: 2023,
        journal: 'medRxiv',
        doi: '10.1101/2023.07.14.23292600',
        pdfPaths: [],
        tags: ['clinical-proteomics'],
        notes: [],
      },
      {
        id: 'gomez2024lancet',
        sourceFormat: 'bibtex',
        entryType: 'article',
        title: 'Plasma Proteomic Signatures Predict Sepsis Organ Failure',
        authors: ['Elena Gomez', 'Marco Rossi'],
        year: 2024,
        journal: 'The Lancet Respiratory Medicine',
        volume: '12',
        pages: '301--312',
        doi: '10.1016/S2213-2600(24)00045-6',
        pdfPaths: [],
        tags: [],
        notes: [],
      },
      {
        id: 'weber2022ssrn',
        sourceFormat: 'bibtex',
        entryType: 'article',
        title: 'Techno-Economic Learning Curves for Industrial Green Ammonia Synthesis',
        authors: ['Weber, Clara', 'Lindqvist, Johan'],
        year: 2022,
        journal: 'SSRN Electronic Journal',
        doi: '10.2139/ssrn.4223344',
        pdfPaths: ['/pdfs/weber_ssrn.pdf'],
        tags: ['tea-ammonia'],
        notes: [],
      },
      {
        id: 'weber2024joule',
        sourceFormat: 'bibtex',
        entryType: 'article',
        title: 'Techno-Economic Learning Curves for Industrial Green Ammonia Synthesis',
        authors: ['Clara Weber', 'Johan Lindqvist'],
        year: 2024,
        journal: 'Joule',
        volume: '8',
        pages: '775--791',
        doi: '10.1016/j.joule.2024.01.011',
        pdfPaths: [],
        tags: [],
        notes: [],
      },
      {
        id: 'unpublished2025chemrxiv',
        sourceFormat: 'bibtex',
        entryType: 'unpublished',
        title: 'Autonomous Microfluidic Optimization of Electrocatalytic Aziridination',
        authors: ['Tanaka, Kenji', 'Sato, Haruka'],
        year: 2025,
        journal: 'ChemRxiv',
        doi: '10.26434/chemrxiv-2025-flow01',
        pdfPaths: ['/pdfs/tanaka_2025.pdf'],
        tags: ['electrocatalysis'],
        notes: [],
      },
    ];

    const report = deduplicateAndUpgradeLibrary(entries);

    expect(report.summary.totalInputEntries).toBe(11);
    expect(report.summary.upgradedPreprintCount).toBe(5);
    expect(report.summary.unmatchedPreprintCount).toBe(1);
    expect(report.summary.totalOutputEntries).toBe(6);

    expect(report.summary.byServer.arXiv).toEqual({ total: 1, upgraded: 1, unmatched: 0 });
    expect(report.summary.byServer.ChemRxiv).toEqual({ total: 2, upgraded: 1, unmatched: 1 });
    expect(report.summary.byServer.bioRxiv).toEqual({ total: 1, upgraded: 1, unmatched: 0 });
    expect(report.summary.byServer.medRxiv).toEqual({ total: 1, upgraded: 1, unmatched: 0 });
    expect(report.summary.byServer.SSRN).toEqual({ total: 1, upgraded: 1, unmatched: 0 });

    expect(report.unmatchedPreprints.map((e) => e.id)).toEqual(['unpublished2025chemrxiv']);
  });

  it('merges BibTeX entries losslessly without losing Zotero/JabRef Windows & POSIX PDF paths, user tags, notes, or custom fields', () => {
    const bibLibrary = `
      @misc{smith2023_chemrxiv,
        title = { Enantioselective $\\beta$-{C--H} Borylation of Amides },
        author = {Smith, Jane A. and {de la Cruz}, Carlos},
        year = {2023},
        doi = {10.26434/chemrxiv-2023-boryl-v1},
        howpublished = {ChemRxiv preprint},
        url = {https://chemrxiv.org/engage/chemrxiv/article-details/64abc},
        file = {Annotated Preprint:C\\:\\\\Users\\\\lab\\\\Zotero\\\\storage\\\\AAA111\\\\smith2023_preprint.pdf:application/pdf;SI Draft:/data/lab/si_preprint.pdf:PDF},
        keywords = {C-H borylation, priority-cite},
        mendeley-tags = {Grant-NIH-R01, Chapter-3},
        annote = {Check Table S2 ligand screening conditions},
        readstatus = {read-annotated},
        priority = {high}
      }

      @article{Smith2024JACS,
        title = {Enantioselective $\\beta$-{C--H} Borylation of Aliphatic Amides},
        author = {Smith, Jane A. and Patel, Ravi and de la Cruz, Carlos},
        journal = {Journal of the American Chemical Society},
        year = {2024},
        volume = {146},
        number = {22},
        pages = {15100--15109},
        doi = {10.1021/jacs.4c03210},
        url = {https://pubs.acs.org/doi/10.1021/jacs.4c03210},
        file = {Published JACS PDF:C\\:\\\\Users\\\\lab\\\\Zotero\\\\storage\\\\BBB222\\\\Smith2024JACS.pdf:application/pdf},
        keywords = {iridium catalysis, PRIORITY-CITE}
      }
    `;

    const parsed = parseBibtex(bibLibrary);
    expect(parsed).toHaveLength(2);

    const report = deduplicateAndUpgradeLibrary(parsed, {
      citeKeyStrategy: 'preserve-preprint',
    });

    expect(report.upgrades).toHaveLength(1);
    const upg = report.upgrades[0]!;

    // Preserved preprint citation key as primary and stored journal key as BibLaTeX alias
    expect(upg.mergedEntry.id).toBe('smith2023_chemrxiv');
    expect(upg.mergedEntry.citeKeyAliases).toEqual(['Smith2024JACS']);
    expect(upg.mergedEntry.entryType).toBe('article');
    expect(upg.mergedEntry.journal).toBe('Journal of the American Chemical Society');
    expect(upg.mergedEntry.volume).toBe('146');
    expect(upg.mergedEntry.number).toBe('22');
    expect(upg.mergedEntry.pages).toBe('15100--15109');
    expect(upg.mergedEntry.doi).toBe('10.1021/jacs.4c03210');
    expect(upg.mergedEntry.preprintDoi).toBe('10.26434/chemrxiv-2023-boryl-v1');

    // All 3 PDFs preserved in exact path form
    expect(upg.preservedPdfPaths).toEqual([
      'C:\\Users\\lab\\Zotero\\storage\\BBB222\\Smith2024JACS.pdf',
      'C:\\Users\\lab\\Zotero\\storage\\AAA111\\smith2023_preprint.pdf',
      '/data/lab/si_preprint.pdf',
    ]);

    // Case-insensitive deduplicated union of keywords + mendeley-tags across both entries
    expect(upg.preservedTags).toEqual([
      'C-H borylation',
      'priority-cite',
      'Grant-NIH-R01',
      'Chapter-3',
      'iridium catalysis',
    ]);

    // Notes & custom user fields preserved, stale preprint 'howpublished' stripped
    expect(upg.mergedEntry.notes).toEqual(['Check Table S2 ligand screening conditions']);
    expect(upg.mergedEntry.extraFields?.['readstatus']).toBe('read-annotated');
    expect(upg.mergedEntry.extraFields?.['priority']).toBe('high');
    expect(upg.mergedEntry.extraFields?.['howpublished']).toBeUndefined();

    // Round-trip formatted BibTeX back through parseBibtex to verify 100% lossless serialization
    const reparsed = parseBibtex(upg.mergedBibtex);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0]!.pdfPaths).toEqual(upg.preservedPdfPaths);
    expect(reparsed[0]!.tags).toEqual(upg.preservedTags);
    expect(reparsed[0]!.citeKeyAliases).toEqual(['Smith2024JACS']);
    expect(reparsed[0]!.preprintDoi).toBe('10.26434/chemrxiv-2023-boryl-v1');
    expect(reparsed[0]!.extraFields?.['readstatus']).toBe('read-annotated');
  });

  it('losslessly upgrades and round-trips RIS and mixed RIS + BibTeX records including L1 PDFs, KW tags, N1 notes, and page ranges', () => {
    const biorxivRis = [
      'TY  - UNPB',
      'ID  - zhang2023biorxiv',
      'TI  - Cryo-EM Structure of the Human Mitochondrial Calcium Uniporter Holocomplex',
      'AU  - Zhang, Lin',
      'AU  - Henderson, Richard',
      'PY  - 2023/06/18/',
      'PB  - Cold Spring Harbor Laboratory',
      'DO  - 10.1101/2023.06.18.545400',
      'UR  - https://www.biorxiv.org/content/10.1101/2023.06.18.545400v1',
      'L1  - file:///D:/Papers/CryoEM/zhang2023_biorxiv.pdf',
      'KW  - cryo-EM',
      'KW  - mitochondria',
      'KW  - #thesis-intro',
      'N1  - High-res map EMD-12345 discussed in group meeting',
      'ER  - ',
    ].join('\n');

    const natureStructRis = [
      'TY  - JOUR',
      'ID  - zhang2024nsmb',
      'TI  - Cryo-EM Structure of the Human Mitochondrial Calcium Uniporter Holocomplex',
      'AU  - Zhang, L',
      'AU  - Alvarez, Sofia',
      'AU  - Henderson, R',
      'PY  - 2024',
      'JO  - Nature Structural & Molecular Biology',
      'VL  - 31',
      'IS  - 5',
      'SP  - 740',
      'EP  - 752',
      'DO  - 10.1038/s41594-024-01250-9',
      'AN  - PMID:38654321',
      'L1  - D:/Papers/CryoEM/zhang2024_nsmb_final.pdf',
      'KW  - calcium signaling',
      'ER  - ',
    ].join('\n');

    const entries = parseBibliography(`${biorxivRis}\n\n${natureStructRis}`);
    expect(entries).toHaveLength(2);

    const report = deduplicateAndUpgradeLibrary(entries);
    expect(report.upgrades).toHaveLength(1);

    const upg = report.upgrades[0]!;
    expect(upg.preprintServer).toBe('bioRxiv');
    expect(upg.mergedEntry.pages).toBe('740--752');
    expect(upg.mergedEntry.pmid).toBe('38654321');
    expect(upg.preservedPdfPaths).toEqual([
      'D:/Papers/CryoEM/zhang2024_nsmb_final.pdf',
      'D:/Papers/CryoEM/zhang2023_biorxiv.pdf',
    ]);
    expect(upg.preservedTags).toEqual([
      'cryo-EM',
      'mitochondria',
      '#thesis-intro',
      'calcium signaling',
    ]);

    // Round-trip RIS verification
    const roundTripRis = parseRis(formatRis(upg.mergedEntry));
    expect(roundTripRis).toHaveLength(1);
    expect(roundTripRis[0]!.entryType).toBe('article');
    expect(roundTripRis[0]!.pages).toBe('740--752');
    expect(roundTripRis[0]!.pmid).toBe('38654321');
    expect(roundTripRis[0]!.preprintDoi).toBe('10.1101/2023.06.18.545400');
    expect(roundTripRis[0]!.pdfPaths).toEqual(upg.preservedPdfPaths);
    expect(roundTripRis[0]!.tags).toEqual(upg.preservedTags);
    expect(roundTripRis[0]!.notes).toEqual(['High-res map EMD-12345 discussed in group meeting']);
  });

  it('enforces the publication year window and rejects false-positive matches on distinct papers from the same laboratory', () => {
    const entries = parseBibtex(`
      @misc{lee2020_arxiv,
        title = {Quantum Monte Carlo Benchmarks for Transition-Metal Oxides},
        author = {Lee, Joonho and Head-Gordon, Martin},
        year = {2020},
        eprint = {2005.01111},
        archivePrefix = {arXiv}
      }
      @article{lee2026_jcp_too_late,
        title = {Quantum Monte Carlo Benchmarks for Transition-Metal Oxides},
        author = {Lee, Joonho and Head-Gordon, Martin},
        journal = {The Journal of Chemical Physics},
        year = {2026},
        volume = {164},
        pages = {044101},
        doi = {10.1063/5.0199999}
      }
      @misc{hartwig2023_chemrxiv,
        title = {Palladium-Catalyzed C-H Borylation of Heteroarenes},
        author = {Hartwig, John F. and Larsen, Matthew A.},
        year = {2023},
        journal = {ChemRxiv},
        doi = {10.26434/chemrxiv-2023-pdch}
      }
      @article{hartwig2024_different_reaction,
        title = {Copper-Catalyzed C-N Amination of Fluoroarenes},
        author = {Hartwig, John F. and Larsen, Matthew A.},
        journal = {Organic Letters},
        year = {2024},
        volume = {26},
        pages = {2100--2104},
        doi = {10.1021/acs.orglett.4c00555}
      }
    `);

    // Default maxYearOffset is 3, so 2020 -> 2026 (+6 years) must be rejected
    const strictReport = deduplicateAndUpgradeLibrary(entries, { maxYearOffset: 3 });
    expect(strictReport.upgrades).toHaveLength(0);
    expect(strictReport.unmatchedPreprints).toHaveLength(2);

    // Expanding maxYearOffset to 6 allows the genuine 2020 -> 2026 upgrade while STILL rejecting the distinct reaction paper
    const wideWindowReport = deduplicateAndUpgradeLibrary(entries, { maxYearOffset: 6 });
    expect(wideWindowReport.upgrades).toHaveLength(1);
    expect(wideWindowReport.upgrades[0]!.preprintId).toBe('lee2020_arxiv');
    expect(wideWindowReport.upgrades[0]!.journalId).toBe('lee2026_jcp_too_late');
    expect(wideWindowReport.unmatchedPreprints.map((e) => e.id)).toEqual(['hartwig2023_chemrxiv']);
  });

  it('pairs explicit preprint-ID cross-links even when peer review substantially rewrites the manuscript title', () => {
    const entries = parseBibtex(`
      @misc{krenn2023_arxiv,
        title = {Self-Referencing Embedded Strings for Generative Molecular Graphs},
        author = {Krenn, Mario and Aspuru-Guzik, Alan},
        year = {2023},
        eprint = {2309.04567v1},
        archivePrefix = {arXiv},
        file = {/vault/pdfs/krenn_2309.04567v1.pdf},
        keywords = {SELFIES, molecular-graphs}
      }
      @article{krenn2024_machlearn,
        title = {100\\% Robust String Representations in Inverse Chemical Design: Beyond SMILES Fragility},
        author = {Krenn, Mario and Nigam, AkshatKumar and Aspuru-Guzik, Alan},
        journal = {Machine Learning: Science and Technology},
        year = {2024},
        volume = {5},
        pages = {025010},
        doi = {10.1088/2632-2153/ad3a11},
        eprint = {2309.04567},
        archivePrefix = {arXiv}
      }
    `);

    // Titles alone have < 0.78 similarity due to complete title overhaul
    expect(computeTitleSimilarity(entries[0]!.title, entries[1]!.title)).toBeLessThan(0.55);

    const report = deduplicateAndUpgradeLibrary(entries);
    expect(report.upgrades).toHaveLength(1);
    expect(report.upgrades[0]!.matchMethod).toBe('explicit-preprint-id');
    expect(report.upgrades[0]!.confidenceScore).toBeGreaterThan(0.9);
    expect(report.upgrades[0]!.preservedPdfPaths).toEqual(['/vault/pdfs/krenn_2309.04567v1.pdf']);
    expect(report.upgrades[0]!.preservedTags).toEqual(['SELFIES', 'molecular-graphs']);
  });

  it('deduplicates multiple preprint versions (v1 + v2) and duplicate journal imports before performing preprint-to-journal upgrade', () => {
    const bibPart = parseBibtex(`
      @misc{list2023_v1,
        title = {Confined Imidodiphosphorimidate Br{\\"o}nsted Acids for Asymmetric Mukaiyama Aldol},
        author = {List, Benjamin and Tsuji, Nobuya},
        year = {2023},
        eprint = {2401.09999v1},
        archivePrefix = {arXiv},
        file = {/pdfs/list_v1_notes.pdf},
        keywords = {organocatalysis, v1-annotated}
      }
      @misc{list2024_v2,
        title = {Confined Imidodiphosphorimidate Br{\\"o}nsted Acids for Asymmetric Mukaiyama Aldol Reactions},
        author = {List, Benjamin and Tsuji, Nobuya and Bae, Han Yong},
        year = {2024},
        eprint = {2401.09999v2},
        archivePrefix = {arXiv},
        file = {/pdfs/list_v2.pdf},
        keywords = {IDPi}
      }
      @article{list2024_angew_crossref,
        title = {Confined Imidodiphosphorimidate Br{\\"o}nsted Acids for Asymmetric Mukaiyama Aldol Reactions},
        author = {List, Benjamin and Tsuji, Nobuya and Bae, Han Yong},
        journal = {Angewandte Chemie International Edition},
        year = {2024},
        volume = {63},
        pages = {e202401234},
        doi = {10.1002/anie.202401234},
        file = {/pdfs/list_angew_published.pdf}
      }
    `);

    const duplicateJournalRis = parseRis(
      [
        'TY  - JOUR',
        'ID  - list2024_angew_pubmed',
        'TI  - Confined Imidodiphosphorimidate Bronsted Acids for Asymmetric Mukaiyama Aldol Reactions',
        'AU  - List, B',
        'AU  - Tsuji, N',
        'AU  - Bae, HY',
        'PY  - 2024',
        'JO  - Angew. Chem. Int. Ed.',
        'DO  - 10.1002/anie.202401234',
        'AN  - PMID:38777888',
        'KW  - asymmetric-aldol',
        'ER  - ',
      ].join('\n'),
    );

    const report = deduplicateAndUpgradeLibrary([...bibPart, ...duplicateJournalRis]);

    expect(report.summary.totalInputEntries).toBe(4);
    expect(report.summary.duplicateCollapsedCount).toBe(2);
    expect(report.summary.upgradedPreprintCount).toBe(1);
    expect(report.summary.totalOutputEntries).toBe(1);

    const finalEntry = report.finalLibrary.entries[0]!;
    expect(finalEntry.doi).toBe('10.1002/anie.202401234');
    expect(finalEntry.pmid).toBe('38777888');
    expect(finalEntry.eprint).toBe('2401.09999v2');
    expect(finalEntry.pdfPaths).toEqual([
      '/pdfs/list_angew_published.pdf',
      '/pdfs/list_v2.pdf',
      '/pdfs/list_v1_notes.pdf',
    ]);
    expect(finalEntry.tags).toEqual([
      'IDPi',
      'organocatalysis',
      'v1-annotated',
      'asymmetric-aldol',
    ]);
  });

  it('generates an itemized field-by-field diff and deterministic Markdown upgrade report', () => {
    const [preprint, journal] = parseBibtex(`
      @unpublished{baran2023_chemrxiv,
        title = {Electrochemical Radical Decarboxylative Cross-Coupling},
        author = {Baran, Phil S. and Kawamata, Yu},
        year = {2023},
        journal = {ChemRxiv},
        doi = {10.26434/chemrxiv-2023-echem1},
        file = {/pdfs/baran_preprint.pdf},
        keywords = {electrosynthesis, radical}
      }
      @article{Baran2024Science,
        title = {Scalable Electrochemical Radical Decarboxylative Cross-Coupling},
        author = {Baran, Phil S. and Kawamata, Yu},
        journal = {Science},
        year = {2024},
        volume = {384},
        number = {6695},
        pages = {512--518},
        doi = {10.1126/science.adn1234},
        file = {/pdfs/baran_science2024.pdf},
        keywords = {decarboxylation}
      }
    `);

    const mergedDirect = mergePreprintIntoJournal(preprint!, journal!);
    const diffByField = new Map(mergedDirect.fieldDiffs.map((d) => [d.field, d]));

    expect(diffByField.get('entryType')).toEqual({
      field: 'entryType',
      before: 'unpublished',
      after: 'article',
      action: 'upgraded',
    });
    expect(diffByField.get('journal')).toEqual({
      field: 'journal',
      before: 'ChemRxiv',
      after: 'Science',
      action: 'upgraded',
    });
    expect(diffByField.get('doi')).toEqual({
      field: 'doi',
      before: '10.26434/chemrxiv-2023-echem1',
      after: '10.1126/science.adn1234',
      action: 'upgraded',
    });
    expect(diffByField.get('volume')?.action).toBe('added');
    expect(diffByField.get('pages')?.after).toBe('512--518');
    expect(diffByField.get('pdfPaths')?.action).toBe('merged');
    expect(diffByField.get('tags')?.action).toBe('merged');

    const report = deduplicateAndUpgradeLibrary([preprint!, journal!]);
    expect(report.reportMarkdown).toContain('# Reference Library Deduplication & Preprint Upgrade Report');
    expect(report.reportMarkdown).toContain('| ChemRxiv | 1 | 1 | 0 |');
    expect(report.reportMarkdown).toContain('`baran2023_chemrxiv` -> `Baran2024Science`');
    expect(report.reportMarkdown).toContain('**[UPGRADED] journal**: `ChemRxiv` -> `Science`');
    expect(formatBibtex(report.finalLibrary.entries)).toContain('preprintdoi = {10.26434/chemrxiv-2023-echem1}');
  });
});
