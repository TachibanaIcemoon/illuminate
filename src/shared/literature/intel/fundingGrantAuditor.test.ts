import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_FUNDING_AGENCIES,
  extractFundingGrants,
  normalizeGrantId,
  redactFundingAndIdentityLeaks,
} from './fundingGrantAuditor.js';

describe('fundingGrantAuditor — Research Grant Extractor & Double-Blind Risk Auditor', () => {
  it('extracts Chinese NSFC (departmental & joint fund) and MOST National Key R&D grants across English and Chinese prose', () => {
    const text = [
      '## Acknowledgements',
      'This work was financially supported by the National Natural Science Foundation of China (Grant Nos. 22173018, 52302104, and U21A20302) and NSFC-21988101.',
      '致谢：本研究同时获国家重点研发计划（2021YFA1500700、2022YFB3805402）及科技部973计划（2014CB931800）资助。',
    ].join('\n');

    const result = extractFundingGrants(text);

    expect(result.countsByAgency.NSFC).toBe(4);
    expect(result.countsByAgency.MOST).toBe(3);
    expect(result.agenciesDetected).toEqual(['NSFC', 'MOST']);

    const nsfcIds = result.grants.filter((g) => g.agency === 'NSFC').map((g) => g.id);
    expect(nsfcIds).toEqual(['22173018', '52302104', 'U21A20302', '21988101']);

    const chemGrant = result.grants.find((g) => g.id === '22173018');
    expect(chemGrant?.region).toBe('CN');
    expect(chemGrant?.programOrDivision).toBe('Chemical Sciences');
    expect(chemGrant?.section).toBe('acknowledgements');

    const jointGrant = result.grants.find((g) => g.id === 'U21A20302');
    expect(jointGrant?.programOrDivision).toBe('NSFC Joint Research Fund');

    const mostIds = result.grants.filter((g) => g.agency === 'MOST').map((g) => g.id);
    expect(mostIds).toEqual(['2021YFA1500700', '2022YFB3805402', '2014CB931800']);
    const yfaGrant = result.grants.find((g) => g.id === '2021YFA1500700');
    expect(yfaGrant?.programOrDivision).toContain('YFA');
  });

  it('extracts and normalizes U.S. NSF, NIH, and DOE awards and national laboratory contracts', () => {
    const text = [
      'Funding Information:',
      'Supported by the National Science Foundation under CHE-2102405, DMR 1956312, DGE-1745303, NSF-CAREER-1942701, and Award 2145678.',
      'Biomedical imaging was supported by the National Institutes of Health (1R01GM132456-01A1, R35-CA245678, K99 AI158923, and NIGMS GM118062).',
      'Synchrotron XAS was funded by the U.S. Department of Energy, Office of Science, Basic Energy Sciences under Award DE-SC0021456, Grant DE-FG02-03ER15457, and Contract DE-AC02-05CH11231.',
    ].join('\n');

    const result = extractFundingGrants(text);

    expect(result.countsByAgency.NSF).toBe(5);
    expect(result.countsByAgency.NIH).toBe(4);
    expect(result.countsByAgency.DOE).toBe(3);

    const nsfIds = result.grants.filter((g) => g.agency === 'NSF').map((g) => g.id);
    expect(nsfIds).toEqual([
      'CHE-2102405',
      'DMR-1956312',
      'DGE-1745303',
      '1942701',
      '2145678',
    ]);

    const nihIds = result.grants.filter((g) => g.agency === 'NIH').map((g) => g.id);
    expect(nihIds).toEqual([
      '1R01GM132456-01A1',
      'R35CA245678',
      'K99AI158923',
      'GM118062',
    ]);
    const r01 = result.grants.find((g) => g.id === '1R01GM132456-01A1');
    expect(r01?.programOrDivision).toContain('NIGMS');

    const doeIds = result.grants.filter((g) => g.agency === 'DOE').map((g) => g.id);
    expect(doeIds).toEqual([
      'DE-SC0021456',
      'DE-FG02-03ER15457',
      'DE-AC02-05CH11231',
    ]);
    const labContract = result.grants.find((g) => g.id === 'DE-AC02-05CH11231');
    expect(labContract?.programOrDivision).toContain('National Laboratory M&O Contract');
  });

  it('extracts European ERC & German DFG and Japanese JSPS KAKENHI grants with deduplication', () => {
    const text = [
      'Acknowledgements: Funded by the European Research Council (ERC Consolidator Grant No. 101043210, Horizon 2020 Grant Agreement 851234, and ERC-2021-STG-101042567).',
      'Funded by the Deutsche Forschungsgemeinschaft (DFG, German Research Foundation) – Project-ID 358283783 – SFB 1333, EXC-2089/1, and individual grant GR 1234/5-1.',
      'This work was also supported by JSPS KAKENHI Grant Numbers JP21H01756, 21H01756, JP22K14689, and 23J12345.',
    ].join('\n');

    const result = extractFundingGrants(text);

    expect(result.countsByAgency.ERC).toBe(3);
    expect(result.countsByAgency.DFG).toBe(4);
    // JP21H01756 and 21H01756 refer to the same KAKENHI award and must be deduplicated
    expect(result.countsByAgency.JSPS).toBe(3);

    const ercIds = result.grants.filter((g) => g.agency === 'ERC').map((g) => g.id);
    expect(ercIds).toEqual(['101043210', '851234', 'ERC-2021-STG-101042567']);

    const dfgIds = result.grants.filter((g) => g.agency === 'DFG').map((g) => g.id);
    expect(dfgIds).toEqual(['358283783', 'SFB 1333', 'EXC 2089/1', 'GR 1234/5-1']);

    const jspsIds = result.grants.filter((g) => g.agency === 'JSPS').map((g) => g.id);
    expect(jspsIds).toEqual(['JP21H01756', 'JP22K14689', '23J12345']);
  });

  it('disambiguates all 8 funding agencies within a single multi-agency sentence without cross-contamination', () => {
    const sentence =
      'This international consortium was supported by NSFC (22173018), MOST (2021YFA1500700), ' +
      'NSF (CHE-2102405 and 1942701), NIH (R01GM132456), DOE (DE-SC0021456), ' +
      'ERC (101043210), DFG (Project-ID 358283783 and SFB 1333), and JSPS KAKENHI (JP21H01756 and 22K14689).';

    const result = extractFundingGrants(sentence);

    expect(SUPPORTED_FUNDING_AGENCIES).toHaveLength(8);
    expect(result.agenciesDetected).toEqual([
      'NSFC',
      'MOST',
      'NSF',
      'NIH',
      'DOE',
      'ERC',
      'DFG',
      'JSPS',
    ]);
    expect(result.countsByAgency).toEqual({
      NSFC: 1,
      MOST: 1,
      NSF: 2,
      NIH: 1,
      DOE: 1,
      ERC: 1,
      DFG: 2,
      JSPS: 2,
    });

    // Specifically verify 9-digit Horizon Europe ERC 101043210 vs 9-digit DFG 358283783
    expect(result.grants.find((g) => g.id === '101043210')?.agency).toBe('ERC');
    expect(result.grants.find((g) => g.id === '358283783')?.agency).toBe('DFG');
  });

  it('ignores DOIs, CAS Registry Numbers, calendar dates, ORCIDs, and ordinary prose numbers', () => {
    const prose = [
      'CALL FOR 2024 CATALYSIS BENCHMARKS',
      'In most heterogeneous catalysts, TiO2 (CAS 13463-67-7) and H2O (7732-18-5) were tested on 2024-05-12.',
      'See prior benchmark data at https://doi.org/10.1002/anie.202112345 and DOI: 10.1021/jacs.3c01234 (pp. 123456-123470).',
      'We thank the anonymous reviewers for constructive comments on manuscript revision.',
    ].join('\n');

    const result = extractFundingGrants(prose);

    expect(result.grants).toHaveLength(0);
    expect(result.leakSeverity).toBe('none');
    expect(result.blindReviewAudit.riskScore).toBe(0);
    expect(result.blindReviewAudit.isDoubleBlindSafe).toBe(true);
  });

  it('recognizes properly redacted double-blind manuscripts and anonymous code mirrors as safe', () => {
    const blindReadyText = [
      '## Acknowledgements',
      'Acknowledgements and grant numbers have been omitted for double-blind peer review.',
      'Funding: Grant No. [REDACTED].',
      'Reproducibility code is hosted at https://anonymous.4open.science/r/electrocat-8B2F.',
    ].join('\n');

    const result = extractFundingGrants(blindReadyText);

    expect(result.grants).toHaveLength(0);
    expect(result.blindReviewAudit.hasRedactionPlaceholders).toBe(true);
    expect(result.blindReviewAudit.isDoubleBlindSafe).toBe(true);
    expect(result.leakSeverity).toBe('none');
    expect(result.blindReviewAudit.riskScore).toBe(0);

    // Masking only the grant digits while leaving a national agency name produces a low geographic hint, not a live grant
    const maskedDigitsOnly =
      'Funding: Supported by the National Science Foundation under Grant CHE-XXXXXXX.';
    const partialAudit = extractFundingGrants(maskedDigitsOnly);
    expect(partialAudit.grants).toHaveLength(0);
    expect(partialAudit.blindReviewAudit.hasRedactionPlaceholders).toBe(true);
    expect(partialAudit.leakSeverity).toBe('low');
  });

  it('exhibits monotonic double-blind leak severity progression from none -> low -> medium -> high -> critical', () => {
    const noneAudit = extractFundingGrants(
      'Catalytic hydrogenation proceeded at 80 C under 1 atm H2 with 94% isolated yield.',
    );
    const lowAudit = extractFundingGrants(
      'Funding: This study was financially supported by the European Research Council.',
    );
    const mediumAudit = extractFundingGrants(
      'Acknowledgements: We thank Prof. Elena Rossi for helpful Raman spectroscopy discussions.',
    );
    const highAudit = extractFundingGrants(
      'Acknowledgements: Supported by the National Natural Science Foundation of China (22173018).',
    );
    const criticalDfgAudit = extractFundingGrants(
      'Acknowledgements: Supported by the DFG under grant GR 1234/5-1.',
    );
    const criticalAuthorNoteAudit = extractFundingGrants(
      [
        '*Corresponding author: Prof. Wei Zhang (wzhang@pku.edu.cn)',
        'ORCID: 0000-0002-1825-0097',
        'Author Contributions: W.Z. and Y.L. conceived and supervised the project.',
        'Code: https://github.com/wzhang-lab/nanocat',
      ].join('\n'),
    );

    expect(noneAudit.leakSeverity).toBe('none');
    expect(lowAudit.leakSeverity).toBe('low');
    expect(mediumAudit.leakSeverity).toBe('medium');
    expect(highAudit.leakSeverity).toBe('high');
    expect(criticalDfgAudit.leakSeverity).toBe('critical');
    expect(criticalAuthorNoteAudit.leakSeverity).toBe('critical');

    expect(noneAudit.blindReviewAudit.riskScore).toBe(0);
    expect(lowAudit.blindReviewAudit.riskScore).toBeGreaterThan(
      noneAudit.blindReviewAudit.riskScore,
    );
    expect(mediumAudit.blindReviewAudit.riskScore).toBeGreaterThan(
      lowAudit.blindReviewAudit.riskScore,
    );
    expect(highAudit.blindReviewAudit.riskScore).toBeGreaterThan(
      mediumAudit.blindReviewAudit.riskScore,
    );
    expect(criticalDfgAudit.blindReviewAudit.riskScore).toBeGreaterThan(
      highAudit.blindReviewAudit.riskScore,
    );
    expect(criticalAuthorNoteAudit.blindReviewAudit.riskScore).toBe(100);

    const categories = criticalAuthorNoteAudit.blindReviewAudit.findings.map(
      (f) => f.category,
    );
    expect(categories).toContain('corresponding_author_contact');
    expect(categories).toContain('author_orcid_or_url');
    expect(categories).toContain('author_initials_attribution');
  });

  it('classifies manuscript sections and flags institutional facilities and first-person self-citations', () => {
    const manuscript = [
      '## Introduction',
      'Building upon our previous work on single-atom alloy catalysts, we explore CO2 electroreduction.',
      '## Funding',
      'Supported by NSF Award CHE-2102405.',
      '## Acknowledgements',
      'TEM characterization was performed at Tsinghua University.',
      '## Author Contributions',
      'A.B. and C.D. synthesized the samples.',
    ].join('\n');

    const result = extractFundingGrants(manuscript);

    expect(result.grants[0]?.section).toBe('funding_statement');

    const selfWork = result.blindReviewAudit.findings.find(
      (f) => f.category === 'self_identifying_prior_work',
    );
    expect(selfWork?.section).toBe('body');

    const facility = result.blindReviewAudit.findings.find(
      (f) => f.category === 'institutional_facility_disclosure',
    );
    expect(facility?.section).toBe('acknowledgements');
    expect(facility?.matchedText).toBe('Tsinghua University');

    const initials = result.blindReviewAudit.findings.find(
      (f) => f.category === 'author_initials_attribution',
    );
    expect(initials?.section).toBe('author_note');
  });

  it('normalizes variant grant strings and deterministically redacts grant, email, ORCID, and repo leaks', () => {
    expect(normalizeGrantId('NIH', '1 R01 GM 132456-01A1')).toBe('1R01GM132456-01A1');
    expect(normalizeGrantId('DFG', 'exc-2089/1')).toBe('EXC 2089/1');
    expect(normalizeGrantId('NSF', 'che 2102405')).toBe('CHE-2102405');
    expect(normalizeGrantId('DOE', 'de-sc-0021456')).toBe('DE-SC0021456');

    const raw =
      'Supported by CHE-2102405 and R01GM132456. Contact jdoe@mit.edu (ORCID 0000-0002-1825-0097), code at https://github.com/doelab/catflow.';
    const redacted = redactFundingAndIdentityLeaks(raw);

    expect(redacted).not.toContain('CHE-2102405');
    expect(redacted).not.toContain('R01GM132456');
    expect(redacted).not.toContain('jdoe@mit.edu');
    expect(redacted).not.toContain('0000-0002-1825-0097');
    expect(redacted).not.toContain('github.com/doelab/catflow');
    expect(redacted).toContain('[REDACTED-GRANT]');
    expect(redacted).toContain('[REDACTED-CONTACT]');
    expect(redacted).toContain('[REDACTED-ID]');

    const reAudit = extractFundingGrants(redacted);
    expect(reAudit.grants).toHaveLength(0);
    expect(reAudit.leakSeverity).toBe('none');
  });
});
