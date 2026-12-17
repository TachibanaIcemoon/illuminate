/**
 * Research Grant Extractor & Double-Blind Review Risk Auditor.
 *
 * Deterministically extracts and normalizes research grant identifiers across
 * major international funding agencies (NSFC, MOST National Key R&D, NSF, NIH,
 * DOE, ERC, DFG, JSPS) and audits acknowledgements, funding statements, author
 * notes, and manuscript prose for double-blind peer-review anonymity leaks.
 */

export type FundingAgency =
  | 'NSFC'
  | 'MOST'
  | 'NSF'
  | 'NIH'
  | 'DOE'
  | 'ERC'
  | 'DFG'
  | 'JSPS';

export type FundingRegion = 'CN' | 'US' | 'EU' | 'DE' | 'JP';

export type BlindReviewLeakSeverity =
  | 'none'
  | 'low'
  | 'medium'
  | 'high'
  | 'critical';

export type BlindLeakCategory =
  | 'pi_traceable_grant_id'
  | 'funding_agency_disclosure'
  | 'corresponding_author_contact'
  | 'author_orcid_or_url'
  | 'author_initials_attribution'
  | 'named_person_acknowledgement'
  | 'institutional_facility_disclosure'
  | 'self_identifying_prior_work';

export type ManuscriptSectionContext =
  | 'acknowledgements'
  | 'author_note'
  | 'funding_statement'
  | 'body';

export interface ExtractedGrant {
  /** Standardized funding agency identifier */
  agency: FundingAgency;
  /** Full canonical name of the funding agency / national program */
  agencyFullName: string;
  /** Jurisdiction / region code */
  region: FundingRegion;
  /** Normalized canonical grant ID (e.g. "22173018", "2021YFA1500700", "CHE-2102405", "R01GM132456") */
  id: string;
  /** Exact matched grant substring in input text */
  rawId: string;
  /** Decoded scientific directorate, institute, division, or grant scheme when identifiable */
  programOrDivision?: string;
  /** Manuscript section where the grant was found */
  section: ManuscriptSectionContext;
  /** Inclusive 0-based start offset in input text */
  startIndex: number;
  /** Exclusive 0-based end offset in input text */
  endIndex: number;
  /** Surrounding clause snippet for provenance */
  evidenceSnippet: string;
  /** True when querying public grant registries with this ID directly reveals the PI / institution */
  piLookupTraceable: boolean;
}

export interface BlindReviewLeakFinding {
  category: BlindLeakCategory;
  severity: Exclude<BlindReviewLeakSeverity, 'none'>;
  section: ManuscriptSectionContext;
  matchedText: string;
  startIndex: number;
  endIndex: number;
  reason: string;
  remediation: string;
  weight: number;
}

export interface DoubleBlindAuditReport {
  /** Overall double-blind anonymity leak severity */
  leakSeverity: BlindReviewLeakSeverity;
  /** Deterministic composite leak risk score in [0, 100] */
  riskScore: number;
  /** True iff no anonymity leaks were detected (riskScore === 0) */
  isDoubleBlindSafe: boolean;
  /** True when explicit anonymization/redaction placeholders were detected */
  hasRedactionPlaceholders: boolean;
  /** Ordered list of detected anonymity leak findings */
  findings: BlindReviewLeakFinding[];
  /** Actionable remediation checklist for double-blind submission */
  recommendations: string[];
}

export interface FundingGrantAuditResult {
  /** Deduplicated extracted grants sorted by first appearance in text */
  grants: ExtractedGrant[];
  /** Extracted grant counts keyed by all 8 supported funding agencies */
  countsByAgency: Record<FundingAgency, number>;
  /** Distinct funding agencies represented in `grants`, in order of first appearance */
  agenciesDetected: FundingAgency[];
  /** Top-level convenience double-blind leak severity (mirrors blindReviewAudit.leakSeverity) */
  leakSeverity: BlindReviewLeakSeverity;
  /** Full double-blind peer-review risk audit report */
  blindReviewAudit: DoubleBlindAuditReport;
}

export interface FundingAuditOptions {
  /**
   * Whether disclosing a national funding agency name without an unredacted
   * grant ID (e.g. "Supported by the National Science Foundation") counts as a
   * low-severity geographic/jurisdiction hint. Defaults to true.
   */
  flagBareAgencyDisclosure?: boolean;
}

export const SUPPORTED_FUNDING_AGENCIES: readonly FundingAgency[] = [
  'NSFC',
  'MOST',
  'NSF',
  'NIH',
  'DOE',
  'ERC',
  'DFG',
  'JSPS',
] as const;

const AGENCY_METADATA: Record<
  FundingAgency,
  { fullName: string; region: FundingRegion }
> = {
  NSFC: {
    fullName: 'National Natural Science Foundation of China',
    region: 'CN',
  },
  MOST: {
    fullName: 'National Key R&D Program of China (MOST)',
    region: 'CN',
  },
  NSF: {
    fullName: 'U.S. National Science Foundation',
    region: 'US',
  },
  NIH: {
    fullName: 'U.S. National Institutes of Health',
    region: 'US',
  },
  DOE: {
    fullName: 'U.S. Department of Energy',
    region: 'US',
  },
  ERC: {
    fullName: 'European Research Council',
    region: 'EU',
  },
  DFG: {
    fullName: 'German Research Foundation (Deutsche Forschungsgemeinschaft)',
    region: 'DE',
  },
  JSPS: {
    fullName: 'Japan Society for the Promotion of Science (KAKENHI)',
    region: 'JP',
  },
};

const NSFC_DEPARTMENTS: Record<string, string> = {
  '1': 'Mathematical and Physical Sciences',
  '2': 'Chemical Sciences',
  '3': 'Life Sciences',
  '4': 'Earth Sciences',
  '5': 'Engineering and Materials Sciences',
  '6': 'Information Sciences',
  '7': 'Management Sciences',
  '8': 'Medical Sciences',
  '9': 'Major Research Plan',
  U: 'NSFC Joint Research Fund',
  L: 'NSFC Special Fund',
  J: 'NSFC Talent / Base Science Fund',
  G: 'NSFC Special Fund',
  W: 'NSFC International Cooperation Fund',
};

const NSF_DIVISIONS: Record<string, string> = {
  CHE: 'Division of Chemistry (CHE)',
  DMR: 'Division of Materials Research (DMR)',
  CBET: 'Chemical, Bioengineering, Environmental, and Transport Systems (CBET)',
  CMMI: 'Civil, Mechanical and Manufacturing Innovation (CMMI)',
  ECCS: 'Electrical, Communications and Cyber Systems (ECCS)',
  CCF: 'Computing and Communication Foundations (CCF)',
  CNS: 'Computer and Network Systems (CNS)',
  IIS: 'Information and Intelligent Systems (IIS)',
  OAC: 'Office of Advanced Cyberinfrastructure (OAC)',
  DMS: 'Division of Mathematical Sciences (DMS)',
  PHY: 'Division of Physics (PHY)',
  AST: 'Division of Astronomical Sciences (AST)',
  AGS: 'Atmospheric and Geospace Sciences (AGS)',
  EAR: 'Division of Earth Sciences (EAR)',
  OCE: 'Division of Ocean Sciences (OCE)',
  OPP: 'Office of Polar Programs (OPP)',
  MCB: 'Molecular and Cellular Biosciences (MCB)',
  IOS: 'Integrative Organismal Systems (IOS)',
  DEB: 'Division of Environmental Biology (DEB)',
  DBI: 'Division of Biological Infrastructure (DBI)',
  BCS: 'Behavioral and Cognitive Sciences (BCS)',
  SES: 'Social and Economic Sciences (SES)',
  SMA: 'SBE Office of Multidisciplinary Activities (SMA)',
  DUE: 'Division of Undergraduate Education (DUE)',
  DRL: 'Research on Learning in Formal and Informal Settings (DRL)',
  EES: 'Division of Equity for Excellence in STEM (EES)',
  HRD: 'Division of Human Resource Development (HRD)',
  OIA: 'Office of Integrative Activities (OIA)',
  OISE: 'Office of International Science and Engineering (OISE)',
  TI: 'Translational Impacts (TI)',
  EFMA: 'Emerging Frontiers and Multidisciplinary Activities (EFMA)',
  DGE: 'Division of Graduate Education (DGE)',
  ACI: 'Advanced Cyberinfrastructure (ACI)',
  OCI: 'Office of Cyberinfrastructure (OCI)',
};

const NIH_INSTITUTES: Record<string, string> = {
  GM: 'NIGMS (General Medical Sciences)',
  CA: 'NCI (Cancer Institute)',
  AI: 'NIAID (Allergy and Infectious Diseases)',
  HL: 'NHLBI (Heart, Lung, and Blood Institute)',
  NS: 'NINDS (Neurological Disorders and Stroke)',
  DK: 'NIDDK (Diabetes and Digestive and Kidney Diseases)',
  MH: 'NIMH (Mental Health)',
  AG: 'NIA (Aging)',
  HD: 'NICHD (Child Health and Human Development)',
  EB: 'NIBIB (Biomedical Imaging and Bioengineering)',
  ES: 'NIEHS (Environmental Health Sciences)',
  EY: 'NEI (Eye Institute)',
  AR: 'NIAMS (Arthritis and Musculoskeletal and Skin Diseases)',
  DE: 'NIDCR (Dental and Craniofacial Research)',
  DA: 'NIDA (Drug Abuse)',
  AA: 'NIAAA (Alcohol Abuse and Alcoholism)',
  DC: 'NIDCD (Deafness and Other Communication Disorders)',
  NR: 'NINR (Nursing Research)',
  LM: 'NLM (National Library of Medicine)',
  TR: 'NCATS (Advancing Translational Sciences)',
  OD: 'NIH Office of the Director',
  RR: 'NCRR (Research Resources)',
  AT: 'NCCIH (Complementary and Integrative Health)',
  MD: 'NIMHD (Minority Health and Health Disparities)',
  TW: 'FIC (Fogarty International Center)',
  HG: 'NHGRI (Human Genome Research Institute)',
};

interface TextSpan {
  start: number;
  end: number;
}

interface LineSectionRecord {
  start: number;
  end: number;
  text: string;
  section: ManuscriptSectionContext;
}

interface AgencyAnchor {
  agency: FundingAgency;
  start: number;
  end: number;
  matchedText: string;
}

function spansOverlap(aStart: number, aEnd: number, spans: readonly TextSpan[]): boolean {
  for (const s of spans) {
    if (aStart < s.end && aEnd > s.start) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes a raw grant identifier into its canonical agency-specific representation.
 */
export function normalizeGrantId(agency: FundingAgency, rawId: string): string {
  const trimmed = rawId.trim();
  switch (agency) {
    case 'NSFC':
      return trimmed.replace(/^NSFC[-\s]*(?:Grant\s+|No\.?\s*)?/i, '').toUpperCase();
    case 'MOST':
      return trimmed.toUpperCase();
    case 'NSF': {
      const upper = trimmed.toUpperCase();
      const divMatch = /^([A-Z]{2,4})[-\s]+(\d{7})$/.exec(upper);
      if (divMatch) {
        return `${divMatch[1]}-${divMatch[2]}`;
      }
      return upper.replace(/^NSF[-\s]*(?:CAREER[-\s]*)?/, '');
    }
    case 'NIH': {
      const upper = trimmed.toUpperCase();
      const fullMatch =
        /^([1-9])?[-\s]*([A-Z]{2}\d|[A-Z]\d{2})[-\s]*([A-Z]{2})[-\s]*(\d{6})(-\d{2}(?:[A-Z]\d?)?)?$/.exec(
          upper,
        );
      if (fullMatch) {
        const prefix = fullMatch[1] ?? '';
        const activity = fullMatch[2];
        const ic = fullMatch[3];
        const serial = fullMatch[4];
        const suffix = fullMatch[5] ?? '';
        return `${prefix}${activity}${ic}${serial}${suffix}`;
      }
      const shortMatch = /^([A-Z]{2})[-\s]*(\d{6})(-\d{2}(?:[A-Z]\d?)?)?$/.exec(upper);
      if (shortMatch) {
        return `${shortMatch[1]}${shortMatch[2]}${shortMatch[3] ?? ''}`;
      }
      return upper.replace(/\s+/g, '');
    }
    case 'DOE': {
      const upper = trimmed.toUpperCase().replace(/\s+/g, '');
      const scMatch = /^DE-(SC|AR|EE|FE|NE|NA|OE|EM|RW)-?(\d{7})$/.exec(upper);
      if (scMatch) {
        return `DE-${scMatch[1]}${scMatch[2]}`;
      }
      return upper;
    }
    case 'ERC':
      return trimmed.toUpperCase().replace(/\s+/g, '-');
    case 'DFG': {
      const upper = trimmed.toUpperCase().replace(/\s+/g, ' ');
      const coordMatch = /^(SFB|CRC|TRR|SPP|FOR|GRK|EXC)[-\s]?(\d{3,4}(?:\/\d{1,2})?)$/.exec(
        upper,
      );
      if (coordMatch) {
        return `${coordMatch[1]} ${coordMatch[2]}`;
      }
      const indivMatch = /^([A-Z]{2,3})\s*(\d{3,4}\/\d{1,2}(?:-\d{1,2})?)$/.exec(upper);
      if (indivMatch) {
        return `${indivMatch[1]} ${indivMatch[2]}`;
      }
      return upper;
    }
    case 'JSPS':
      return trimmed.toUpperCase();
  }
}

function decodeProgramOrDivision(
  agency: FundingAgency,
  normalizedId: string,
  contextSnippet: string,
): string | undefined {
  switch (agency) {
    case 'NSFC': {
      const lead = normalizedId.charAt(0);
      return NSFC_DEPARTMENTS[lead];
    }
    case 'MOST': {
      const yfMatch = /^20\d{2}(YF[A-Z])/.exec(normalizedId);
      if (yfMatch) {
        const code = yfMatch[1];
        const map: Record<string, string> = {
          YFA: 'Frontier & Basic Science Key Special Program (YFA)',
          YFB: 'Industrial & High-Tech Key Special Program (YFB)',
          YFC: 'Social Development & Health Key Special Program (YFC)',
          YFD: 'Agricultural & Rural Key Special Program (YFD)',
          YFE: 'International S&T Innovation Cooperation (YFE)',
          YFF: 'Research Infrastructure & S&T Conditions (YFF)',
        };
        return map[code] ?? `National Key R&D Special Program (${code})`;
      }
      if (/^20\d{2}CB/.test(normalizedId)) {
        return '973 National Basic Research Program';
      }
      if (/^20\d{2}AA/.test(normalizedId)) {
        return '863 High-Tech R&D Program';
      }
      return 'National Key R&D Program';
    }
    case 'NSF': {
      const divMatch = /^([A-Z]{2,4})-\d{7}$/.exec(normalizedId);
      if (divMatch && NSF_DIVISIONS[divMatch[1]]) {
        return NSF_DIVISIONS[divMatch[1]];
      }
      if (/\bCAREER\b/i.test(contextSnippet)) {
        return 'Faculty Early Career Development Program (CAREER)';
      }
      return undefined;
    }
    case 'NIH': {
      const fullMatch = /^[1-9]?([A-Z]{2}\d|[A-Z]\d{2})([A-Z]{2})\d{6}/.exec(normalizedId);
      if (fullMatch) {
        const activity = fullMatch[1];
        const ic = fullMatch[2];
        const icName = NIH_INSTITUTES[ic];
        return icName ? `${activity} — ${icName}` : activity;
      }
      const shortMatch = /^([A-Z]{2})\d{6}/.exec(normalizedId);
      if (shortMatch && NIH_INSTITUTES[shortMatch[1]]) {
        return NIH_INSTITUTES[shortMatch[1]];
      }
      return undefined;
    }
    case 'DOE': {
      if (/^DE-SC/.test(normalizedId) || /\bER\d{5}$/.test(normalizedId)) {
        return 'Office of Science (SC)';
      }
      if (/^DE-AC/.test(normalizedId)) {
        return 'National Laboratory M&O Contract (AC)';
      }
      if (/^DE-FG/.test(normalizedId)) {
        return 'Financial Assistance Grant (FG)';
      }
      if (/^DE-AR/.test(normalizedId)) {
        return 'ARPA-E (AR)';
      }
      if (/^DE-EE/.test(normalizedId)) {
        return 'Energy Efficiency & Renewable Energy (EERE)';
      }
      if (/^DE-FE/.test(normalizedId)) {
        return 'Fossil Energy & Carbon Management (FE)';
      }
      if (/^DE-NE/.test(normalizedId)) {
        return 'Nuclear Energy (NE)';
      }
      if (/^DE-NA/.test(normalizedId)) {
        return 'National Nuclear Security Administration (NNSA)';
      }
      return undefined;
    }
    case 'ERC': {
      if (/\bSTG\b|Starting\s+Grant/i.test(normalizedId) || /\bStG\b|Starting\s+Grant/i.test(contextSnippet)) {
        return 'ERC Starting Grant (StG)';
      }
      if (/\bCOG\b|Consolidator\s+Grant/i.test(normalizedId) || /\bCoG\b|Consolidator\s+Grant/i.test(contextSnippet)) {
        return 'ERC Consolidator Grant (CoG)';
      }
      if (/\bADG\b|Advanced\s+Grant/i.test(normalizedId) || /\bAdG\b|Advanced\s+Grant/i.test(contextSnippet)) {
        return 'ERC Advanced Grant (AdG)';
      }
      if (/\bSYG\b|Synergy\s+Grant/i.test(normalizedId) || /\bSyG\b|Synergy\s+Grant/i.test(contextSnippet)) {
        return 'ERC Synergy Grant (SyG)';
      }
      if (/\bPOC\b|Proof\s+of\s+Concept/i.test(normalizedId) || /\bPoC\b|Proof\s+of\s+Concept/i.test(contextSnippet)) {
        return 'ERC Proof of Concept (PoC)';
      }
      return 'European Research Council Grant';
    }
    case 'DFG': {
      if (/^(?:SFB|CRC)\b/.test(normalizedId)) {
        return 'Collaborative Research Center (SFB/CRC)';
      }
      if (/^TRR\b/.test(normalizedId)) {
        return 'Transregional Collaborative Research Center (TRR)';
      }
      if (/^SPP\b/.test(normalizedId)) {
        return 'Priority Programme (SPP)';
      }
      if (/^FOR\b/.test(normalizedId)) {
        return 'Research Unit (FOR)';
      }
      if (/^GRK\b/.test(normalizedId)) {
        return 'Research Training Group (GRK)';
      }
      if (/^EXC\b/.test(normalizedId)) {
        return 'Cluster of Excellence (EXC)';
      }
      if (/^[A-Z]{2,3}\s\d{3,4}\/\d{1,2}/.test(normalizedId)) {
        return 'Individual Research Grant (Sachbeihilfe, PI-Initial Encoded)';
      }
      if (/^\d{9}$/.test(normalizedId)) {
        return 'DFG Project-ID (Projektnummer)';
      }
      return undefined;
    }
    case 'JSPS': {
      const catMatch = /^(?:JP)?\d{2}([HKJSTF])\d{5}$/.exec(normalizedId);
      if (catMatch) {
        const cat = catMatch[1];
        const map: Record<string, string> = {
          H: 'KAKENHI Grant-in-Aid for Scientific Research (S/A/B)',
          K: 'KAKENHI Grant-in-Aid (C / Early-Career / Challenging)',
          J: 'Grant-in-Aid for JSPS Fellows',
          S: 'KAKENHI Specially Promoted Research',
          T: 'KAKENHI Transformative Research Areas',
          F: 'JSPS International Fellowships',
        };
        return map[cat];
      }
      return 'JSPS KAKENHI Grant-in-Aid';
    }
  }
}

function buildLineSections(text: string): LineSectionRecord[] {
  const records: LineSectionRecord[] = [];
  let activeHeading: ManuscriptSectionContext = 'body';

  const lineRegex = /[^\r\n]+/g;
  let match: RegExpExecArray | null;

  const standaloneAckHeader =
    /^\s*(?:#{1,6}\s*|\d+(?:\.\d+)*\.?\s*)?(?:acknowledg?ements?|致谢|鸣谢)\s*[:：]?\s*$/i;
  const standaloneFundingHeader =
    /^\s*(?:#{1,6}\s*|\d+(?:\.\d+)*\.?\s*)?(?:funding(?:\s+(?:sources?|information|statement|support))?|financial\s+support|grant\s+support|基金项目|经费支持)\s*[:：]?\s*$/i;
  const standaloneAuthorHeader =
    /^\s*(?:#{1,6}\s*|\d+(?:\.\d+)*\.?\s*)?(?:author\s+(?:notes?|contributions?|information|declarations?)|credit\s+authorship(?:\s+contribution\s+statement)?|correspondence|corresponding\s+authors?|affiliations?|通讯作者|作者贡献|作者简介)\s*[:：]?\s*$/i;
  const standaloneResetHeader =
    /^\s*(?:#{1,6}\s*|\d+(?:\.\d+)*\.?\s*)(?:references|bibliography|introduction|background|methods|methodology|experimental(?:\s+section)?|results(?:\s+and\s+discussion)?|discussion|conclusions?|supplementary\s+(?:information|material)|appendix|参考文献|引言|实验部分|结论)\s*[:：]?\s*$/i;

  while ((match = lineRegex.exec(text)) !== null) {
    const lineText = match[0];
    const start = match.index;
    const end = start + lineText.length;

    if (standaloneAckHeader.test(lineText)) {
      activeHeading = 'acknowledgements';
      records.push({ start, end, text: lineText, section: 'acknowledgements' });
      continue;
    }
    if (standaloneFundingHeader.test(lineText)) {
      activeHeading = 'funding_statement';
      records.push({ start, end, text: lineText, section: 'funding_statement' });
      continue;
    }
    if (standaloneAuthorHeader.test(lineText)) {
      activeHeading = 'author_note';
      records.push({ start, end, text: lineText, section: 'author_note' });
      continue;
    }
    if (lineText.trim().length <= 80 && standaloneResetHeader.test(lineText)) {
      activeHeading = 'body';
      records.push({ start, end, text: lineText, section: 'body' });
      continue;
    }

    let section: ManuscriptSectionContext = activeHeading;
    if (
      /^\s*(?:\*+\s*)?(?:corresponding\s+authors?|correspondence(?:\s+to)?|author\s+(?:notes?|contributions?)|credit\s+authorship|e-?mail|通讯作者|作者贡献)\s*[:：]/i.test(
        lineText,
      )
    ) {
      section = 'author_note';
    } else if (/^\s*(?:acknowledg?ements?|致谢|鸣谢)\s*[:：]/i.test(lineText)) {
      section = 'acknowledgements';
    } else if (
      /^\s*(?:funding(?:\s+(?:sources?|information|statement))?|financial\s+support|grant\s+support|基金项目)\s*[:：]/i.test(
        lineText,
      )
    ) {
      section = 'funding_statement';
    } else if (section === 'body') {
      if (
        /\b(?:we|the\s+authors)\s+(?:gratefully\s+|sincerely\s+|also\s+)?(?:thank|acknowledge)\b/i.test(
          lineText,
        ) ||
        /感谢.{1,30}(?:帮助|讨论|支持|测试|指导)/.test(lineText)
      ) {
        section = 'acknowledgements';
      } else if (
        /\b(?:this\s+(?:work|research|study|project)\s+(?:was|is)\s+(?:financially\s+|partially\s+)?(?:supported|funded)|supported\s+in\s+part\s+by|financial\s+support\s+from)\b/i.test(
          lineText,
        ) ||
        /(?:本研究|本项目|本工作).{0,15}(?:得到|受|获).{1,50}资助/.test(lineText)
      ) {
        section = 'funding_statement';
      }
    }

    records.push({ start, end, text: lineText, section });
  }

  return records;
}

function getSectionAt(pos: number, lines: readonly LineSectionRecord[]): ManuscriptSectionContext {
  for (const line of lines) {
    if (pos >= line.start && pos <= line.end) {
      return line.section;
    }
  }
  return 'body';
}

function getSnippetAround(
  text: string,
  start: number,
  end: number,
  lines: readonly LineSectionRecord[],
): string {
  for (const line of lines) {
    if (start >= line.start && start <= line.end) {
      if (line.text.length <= 160) {
        return line.text.trim();
      }
      const relStart = Math.max(line.start, start - 65);
      const relEnd = Math.min(line.end, end + 65);
      const prefix = relStart > line.start ? '...' : '';
      const suffix = relEnd < line.end ? '...' : '';
      return `${prefix}${text.slice(relStart, relEnd).trim()}${suffix}`;
    }
  }
  const winStart = Math.max(0, start - 60);
  const winEnd = Math.min(text.length, end + 60);
  return text.slice(winStart, winEnd).trim();
}

function collectProtectedNonGrantSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  const patterns: RegExp[] = [
    // DOIs
    /\b10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+\b/g,
    // URLs
    /\bhttps?:\/\/[^\s<>)"'\]]+/gi,
    // Emails
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    // ORCID iDs
    /\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/g,
    // CAS Registry Numbers (2-7 digits - 2 digits - 1 check digit)
    /(?<![A-Za-z0-9-])\d{2,7}-\d{2}-\d(?![A-Za-z0-9-])/g,
    // ISO calendar dates YYYY-MM-DD
    /\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g,
  ];

  for (const regex of patterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      spans.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  return spans;
}

function collectRedactedGrantPlaceholderSpans(text: string): TextSpan[] {
  const spans: TextSpan[] = [];
  const patterns: RegExp[] = [
    /\b(?:CHE|DMR|CBET|CMMI|ECCS|CCF|CNS|IIS|OAC|DMS|PHY|MCB|DGE|R01|R21|R35|DE-SC|ERC|NSFC|JP\d{0,2})[-\s]*(?:X{3,}|\*{3,}|\[REDACTED[^\]]*\])/gi,
    /\b20[1-3]\dYF[A-Z](?:X{4,}|\*{4,})/gi,
    /\b(?:Grant|Award|Project)\s*(?:No\.?|Numbers?|#)?\s*[:：]?\s*(?:X{4,}|\*{4,}|\[(?:REDACTED|ANONYMIZED|REMOVED|WITHHELD)[^\]]*\])/gi,
  ];
  for (const regex of patterns) {
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      spans.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  return spans;
}

function collectAgencyAnchors(text: string, protectedSpans: readonly TextSpan[]): AgencyAnchor[] {
  const anchors: AgencyAnchor[] = [];
  const specs: { agency: FundingAgency; regex: RegExp }[] = [
    {
      agency: 'NSFC',
      regex:
        /(?<![A-Za-z])NSFC(?![A-Za-z])|National\s+Natural\s+Science\s+Foundation\s+of\s+China|Natural\s+Science\s+Foundation\s+of\s+China|国家自然科学基金(?:委员会)?/gi,
    },
    {
      agency: 'MOST',
      regex:
        /National\s+Key\s+(?:R\s*&\s*D|Research\s+and\s+Development)\s+Program(?:\s+of\s+China)?|Ministry\s+of\s+Science\s+and\s+Technology(?:\s+of\s+(?:the\s+People'?s\s+Republic\s+of\s+)?China)?|National\s+Basic\s+Research\s+Program\s+of\s+China|国家重点研发计划|科技部(?:重点研发计划)?|973计划|863计划/gi,
    },
    {
      agency: 'MOST',
      // Case-sensitive uppercase MOST to never match lowercase English "most"
      regex: /(?<![A-Za-z])MOST(?![A-Za-z])/g,
    },
    {
      agency: 'NSF',
      regex: /(?<![A-Za-z])NSF(?![A-Za-z])/g,
    },
    {
      agency: 'NSF',
      regex: /(?<!Natural\s+)National\s+Science\s+Foundation(?!\s+of\s+China)/gi,
    },
    {
      agency: 'NIH',
      regex:
        /(?<![A-Za-z])(?:NIH|NIGMS|NCI|NIAID|NHLBI|NINDS|NIDDK|NIMH|NIA|NICHD|NIBIB|NIEHS|NEI|NIAMS|NIDCR|NIDA|NIAAA|NIDCD|NINR|NLM|NCATS|NHGRI)(?![A-Za-z])/g,
    },
    {
      agency: 'NIH',
      regex: /National\s+Institutes?\s+of\s+Health/gi,
    },
    {
      agency: 'DOE',
      regex: /(?<![A-Za-z])DOE(?![A-Za-z])/g,
    },
    {
      agency: 'DOE',
      regex: /(?:U\.?S\.?\s+)?Department\s+of\s+Energy/gi,
    },
    {
      agency: 'ERC',
      regex: /(?<![A-Za-z])ERC(?![A-Za-z])|European\s+Research\s+Council/gi,
    },
    {
      agency: 'DFG',
      regex:
        /(?<![A-Za-z])DFG(?![A-Za-z])|Deutsche\s+Forschungsgemeinschaft|German\s+Research\s+Foundation/gi,
    },
    {
      agency: 'JSPS',
      regex:
        /(?<![A-Za-z])(?:JSPS|KAKENHI|MEXT)(?![A-Za-z])|Japan\s+Society\s+for\s+the\s+Promotion\s+of\s+Science|Grant-in-Aid\s+for\s+(?:Scientific|JSPS|Challenging|Early-Career|Transformative|Specially\s+Promoted)\s+Research|日本学術振興会|科学研究費(?:助成事業)?|科研費/gi,
    },
  ];

  for (const spec of specs) {
    let m: RegExpExecArray | null;
    while ((m = spec.regex.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (!spansOverlap(start, end, protectedSpans)) {
        anchors.push({ agency: spec.agency, start, end, matchedText: m[0] });
      }
    }
  }

  anchors.sort((a, b) => a.start - b.start || b.end - a.end);
  return anchors;
}

function hasSentenceBreakBetween(between: string): boolean {
  if (/\r?\n\s*\r?\n/.test(between)) {
    return true;
  }
  const cleaned = between
    .replace(/\b(?:Nos?|Grants?|Awards?|Projs?|Contracts?|Agreements?|U\.S|Dr|Prof|al)\./gi, '')
    .replace(/\b[A-Z]\./g, '');
  return /\.\s+[A-Z]/.test(cleaned) || /。/.test(cleaned);
}

function resolveScopedAgency(
  candStart: number,
  candEnd: number,
  text: string,
  anchors: readonly AgencyAnchor[],
): FundingAgency | undefined {
  let nearestPrev: AgencyAnchor | undefined;
  for (const anchor of anchors) {
    if (anchor.end <= candStart) {
      if (!nearestPrev || anchor.end > nearestPrev.end) {
        nearestPrev = anchor;
      }
    }
  }

  if (nearestPrev) {
    const between = text.slice(nearestPrev.end, candStart);
    if (between.length <= 240 && !hasSentenceBreakBetween(between)) {
      return nearestPrev.agency;
    }
  }

  // Fallback: immediate post-modifier like "Grant 22173018 from the NSFC"
  for (const anchor of anchors) {
    if (anchor.start >= candEnd) {
      const after = text.slice(candEnd, anchor.start);
      if (
        after.length <= 48 &&
        /^\s*\)?\s*(?:from|of|by|under|at)\s+(?:the\s+)?$/i.test(after)
      ) {
        return anchor.agency;
      }
      break;
    }
  }

  return undefined;
}

interface RawGrantCandidate {
  agency: FundingAgency;
  rawId: string;
  startIndex: number;
  endIndex: number;
}

function extractRawGrantCandidates(
  text: string,
  protectedSpans: readonly TextSpan[],
  anchors: readonly AgencyAnchor[],
): RawGrantCandidate[] {
  const occupied: TextSpan[] = [...protectedSpans];
  const candidates: RawGrantCandidate[] = [];

  const tryAccept = (
    agency: FundingAgency,
    rawId: string,
    startIndex: number,
    endIndex: number,
  ): void => {
    if (spansOverlap(startIndex, endIndex, occupied)) {
      return;
    }
    occupied.push({ start: startIndex, end: endIndex });
    candidates.push({ agency, rawId, startIndex, endIndex });
  };

  // Pass 1: Self-identifying unambiguous grant formats across all 8 agencies

  // 1a. MOST National Key R&D Program: 2021YFA1500700 (optional -01 subtopic)
  {
    const regex = /(?<![A-Za-z0-9])(20[1-3]\dYF[A-Z]\d{6,8}(?:-\d{1,2})?)(?![A-Za-z0-9])/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      tryAccept('MOST', m[1], m.index, m.index + m[1].length);
    }
  }

  // 1b. NSFC explicitly prefixed: NSFC-22173018
  {
    const regex =
      /(?<![A-Za-z0-9])(NSFC-(?:[1-9]\d{7}|U\d{2}[A-Z]\d{5}|U\d{7}|[LJGW]\d{7}))(?![A-Za-z0-9])/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      tryAccept('NSFC', m[1], m.index, m.index + m[1].length);
    }
  }

  // 1c. NSF division-prefixed or NSF-hyphenated: CHE-2102405, NSF-CHE-2102405, NSF-2102405, NSF-CAREER-1942701
  {
    const divs = Object.keys(NSF_DIVISIONS).join('|');
    const regex = new RegExp(
      `(?<![A-Za-z0-9])(?:NSF-)?((?:${divs})-\\d{7})(?![A-Za-z0-9-])`,
      'g',
    );
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const token = m[1];
      const offset = m.index + m[0].indexOf(token);
      tryAccept('NSF', token, offset, offset + token.length);
    }

    const nsfDirectRegex = /(?<![A-Za-z0-9])(NSF-(?:CAREER-)?\d{7})(?![A-Za-z0-9-])/g;
    while ((m = nsfDirectRegex.exec(text)) !== null) {
      tryAccept('NSF', m[1], m.index, m.index + m[1].length);
    }
  }

  // 1d. NIH full activity + IC + 6-digit serial (+ optional prefix & support year suffix)
  {
    const ics = Object.keys(NIH_INSTITUTES).join('|');
    const activities =
      'R01|R21|R35|R00|R03|R15|R24|R33|R37|R56|R61|U01|U19|U24|U54|UG3|UH3|UM1|P01|P20|P30|P41|P50|K01|K08|K22|K23|K24|K25|K99|F30|F31|F32|T32|T34|DP1|DP2|DP5|RM1|S10|SC1';
    const regex = new RegExp(
      `(?<![A-Za-z0-9])(?:NIH-)?((?:[1-9][-\\s]?)?(?:${activities})[-\\s]?(?:${ics})[-\\s]?\\d{6}(?:-\\d{2}(?:[A-Z]\\d?)?)?)(?![A-Za-z0-9])`,
      'g',
    );
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      const token = m[1];
      const offset = m.index + m[0].indexOf(token);
      tryAccept('NIH', token, offset, offset + token.length);
    }
  }

  // 1e. DOE financial assistance & national lab contracts: DE-SC0021456, DE-FG02-03ER15457, DE-AC02-05CH11231
  {
    const regex =
      /(?<![A-Za-z0-9])(DE-(?:(?:SC|AR|EE|FE|NE|NA|OE|EM|RW)-?\d{7}|(?:FG|FC|AC)\d{2}-(?:\d{2}[A-Z]{2}\d{4,6}|\d{6,8})))(?![A-Za-z0-9])/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      tryAccept('DOE', m[1], m.index, m.index + m[1].length);
    }
  }

  // 1f. ERC prefixed codes: ERC-2021-STG-101042567, ERC-StG-851234, ERC-CoG 101043210, ERC-851234
  {
    const regex =
      /(?<![A-Za-z0-9])(ERC-(?:(?:\d{4}-)?(?:STG|COG|ADG|SYG|POC)[-\s]\d{6,9}|(?:101\d{6}|\d{6})))(?![A-Za-z0-9])/gi;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      tryAccept('ERC', m[1], m.index, m.index + m[1].length);
    }
  }

  // 1g. DFG Sachbeihilfe with period (GR 1234/5-1) & Coordinated programs (SFB 1333, EXC 2089/1, CRC 1452)
  {
    const indivRegex =
      /(?<![A-Za-z0-9-])([A-Z]{2,3}\s?\d{3,4}\/\d{1,2}-\d{1,2})(?![A-Za-z0-9])/g;
    let m: RegExpExecArray | null;
    while ((m = indivRegex.exec(text)) !== null) {
      tryAccept('DFG', m[1], m.index, m.index + m[1].length);
    }

    const coordRegex =
      /(?<![A-Za-z0-9])((?:SFB|CRC|TRR|SPP|FOR|GRK|EXC)[-\s]?\d{3,4}(?:\/\d{1,2})?)(?![A-Za-z0-9])/g;
    while ((m = coordRegex.exec(text)) !== null) {
      const token = m[1];
      // Avoid matching uppercase English title "FOR 2024" unless in DFG scope
      if (/^FOR[-\s]?(?:19\d{2}|20[0-3]\d)$/.test(token)) {
        const scoped = resolveScopedAgency(m.index, m.index + token.length, text, anchors);
        if (scoped !== 'DFG') {
          continue;
        }
      }
      tryAccept('DFG', token, m.index, m.index + token.length);
    }
  }

  // 1h. JSPS KAKENHI JP-prefixed: JP21H01756, JP22K14689
  {
    const regex = /(?<![A-Za-z0-9])(JP\d{2}[HKJSTF]\d{5})(?![A-Za-z0-9])/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      tryAccept('JSPS', m[1], m.index, m.index + m[1].length);
    }
  }

  // Pass 2: Agency-anchor-scoped grant formats

  // 2a. NSF space-separated division (e.g. "NSF CHE 2102405") or bare 7-digit award ("NSF (2102405)")
  {
    const divs = Object.keys(NSF_DIVISIONS).join('|');
    const divSpaceRegex = new RegExp(
      `(?<![A-Za-z0-9-])((?:${divs})\\s+\\d{7})(?![A-Za-z0-9-])`,
      'g',
    );
    let m: RegExpExecArray | null;
    while ((m = divSpaceRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'NSF') {
        tryAccept('NSF', m[1], m.index, m.index + m[1].length);
      }
    }

    const bare7Regex = /(?<![A-Za-z0-9./-])(\d{7})(?![A-Za-z0-9/-])/g;
    while ((m = bare7Regex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'NSF') {
        tryAccept('NSF', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  // 2b. NSFC scoped 8-digit & Joint/Special fund codes: 22173018, U21A20302, U1932201, W2411001
  {
    const nsfcRegex =
      /(?<![A-Za-z0-9./-])([1-9]\d{7}|U\d{2}[A-Z]\d{5}|U\d{7}|[LJGW]\d{7})(?![A-Za-z0-9/-])/g;
    let m: RegExpExecArray | null;
    while ((m = nsfcRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'NSFC') {
        tryAccept('NSFC', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  // 2c. MOST legacy 973 / 863 codes when in MOST scope: 2014CB931800, 2015AA034201
  {
    const mostLegacyRegex = /(?<![A-Za-z0-9-])(20[01]\d(?:CB|AA)\d{6})(?![A-Za-z0-9])/g;
    let m: RegExpExecArray | null;
    while ((m = mostLegacyRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'MOST') {
        tryAccept('MOST', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  // 2d. NIH short IC + 6-digit code in NIH scope: NIH (GM132456, CA245678-01)
  {
    const ics = Object.keys(NIH_INSTITUTES).join('|');
    const nihShortRegex = new RegExp(
      `(?<![A-Za-z0-9-])((?:${ics})[-\\s]?\\d{6}(?:-\\d{2}(?:[A-Z]\\d?)?)?)(?![A-Za-z0-9])`,
      'g',
    );
    let m: RegExpExecArray | null;
    while ((m = nihShortRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'NIH') {
        tryAccept('NIH', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  // 2e. ERC scoped 6-digit (FP7/H2020) or 9-digit 101xxxxxx (Horizon Europe) grant agreement numbers
  {
    const ercNumRegex = /(?<![A-Za-z0-9./-])(101\d{6}|\d{6})(?![A-Za-z0-9/-])/g;
    let m: RegExpExecArray | null;
    while ((m = ercNumRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'ERC') {
        tryAccept('ERC', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  // 2f. DFG scoped 9-digit Projektnummer (358283783) or Sachbeihilfe without period (GR 1234/5)
  {
    const dfgIndivShortRegex =
      /(?<![A-Za-z0-9-])([A-Z]{2,3}\s?\d{3,4}\/\d{1,2})(?![A-Za-z0-9-])/g;
    let m: RegExpExecArray | null;
    while ((m = dfgIndivShortRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'DFG') {
        tryAccept('DFG', m[1], m.index, m.index + m[1].length);
      }
    }

    const dfgProjRegex = /(?<![A-Za-z0-9./-])(\d{9})(?![A-Za-z0-9/-])/g;
    while ((m = dfgProjRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'DFG') {
        tryAccept('DFG', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  // 2g. JSPS scoped KAKENHI codes without JP prefix (21H01756, 22K14689) or legacy 8-digit Grant-in-Aid
  {
    const jspsShortRegex = /(?<![A-Za-z0-9-])(\d{2}[HKJSTF]\d{5}|\d{8})(?![A-Za-z0-9/-])/g;
    let m: RegExpExecArray | null;
    while ((m = jspsShortRegex.exec(text)) !== null) {
      const scoped = resolveScopedAgency(m.index, m.index + m[1].length, text, anchors);
      if (scoped === 'JSPS') {
        tryAccept('JSPS', m[1], m.index, m.index + m[1].length);
      }
    }
  }

  candidates.sort((a, b) => a.startIndex - b.startIndex);
  return candidates;
}

function detectRedactionPlaceholders(
  text: string,
  redactedGrantSpans: readonly TextSpan[],
): boolean {
  if (redactedGrantSpans.length > 0) {
    return true;
  }
  const placeholderPatterns: RegExp[] = [
    /\b(?:removed|omitted|withheld|redacted|anonymized|suppressed|hidden)\s+for\s+(?:double[-\s]?blind|anonymous|blind|peer)\s+review\b/i,
    /\b(?:acknowledg?ements?|funding|grant\s+numbers?|author\s+(?:notes?|information))\s+(?:will\s+be\s+(?:added|provided)|omitted|withheld|removed)\s+(?:after|upon|for)\s+(?:acceptance|camera[-\s]?ready|(?:double[-\s]?)?blind\s+review|peer\s+review|review)/i,
    /\[(?:REDACTED|ANONYMOUS|ANONYMIZED|REMOVED\s+FOR\s+REVIEW)[^\]]*\]/i,
    /匿名(?:评审|审稿)(?:已隐去|暂略|隐藏)/,
  ];
  return placeholderPatterns.some((re) => re.test(text));
}

function scoreToSeverity(score: number): BlindReviewLeakSeverity {
  if (score <= 0) return 'none';
  if (score < 25) return 'low';
  if (score < 50) return 'medium';
  if (score < 75) return 'high';
  return 'critical';
}

function severityFloorScore(severity: Exclude<BlindReviewLeakSeverity, 'none'>): number {
  switch (severity) {
    case 'low':
      return 15;
    case 'medium':
      return 30;
    case 'high':
      return 55;
    case 'critical':
      return 75;
  }
}

function runDoubleBlindAudit(
  text: string,
  grants: readonly ExtractedGrant[],
  lines: readonly LineSectionRecord[],
  anchors: readonly AgencyAnchor[],
  redactedGrantSpans: readonly TextSpan[],
  options?: FundingAuditOptions,
): DoubleBlindAuditReport {
  const flagBareAgency = options?.flagBareAgencyDisclosure ?? true;
  const hasRedactionPlaceholders = detectRedactionPlaceholders(text, redactedGrantSpans);
  const findings: BlindReviewLeakFinding[] = [];

  // 1. Unredacted PI-traceable Grant IDs
  grants.forEach((grant, idx) => {
    const isDfgInitials =
      grant.agency === 'DFG' && /^[A-Z]{2,3}\s\d{3,4}\/\d{1,2}/.test(grant.id);
    const severity: Exclude<BlindReviewLeakSeverity, 'none'> = isDfgInitials
      ? 'critical'
      : 'high';
    const weight = idx === 0 ? (isDfgInitials ? 75 : 55) : isDfgInitials ? 35 : 15;
    const reason = isDfgInitials
      ? `DFG Sachbeihilfe ID "${grant.id}" directly encodes PI surname initials and resolves to the PI in GEPRIS.`
      : `Unredacted ${grant.agency} grant ID "${grant.id}" allows immediate PI and host-institution lookup in public funding registries.`;

    findings.push({
      category: 'pi_traceable_grant_id',
      severity,
      section: grant.section,
      matchedText: grant.rawId,
      startIndex: grant.startIndex,
      endIndex: grant.endIndex,
      reason,
      remediation: `Replace "${grant.rawId}" (and funding paragraph) with a double-blind placeholder until camera-ready acceptance.`,
      weight,
    });
  });

  // 2. Corresponding author contact notes & unredacted email addresses
  {
    const emailRegex = /\b([A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,}))\b/g;
    let m: RegExpExecArray | null;
    while ((m = emailRegex.exec(text)) !== null) {
      const domain = m[2].toLowerCase();
      if (
        domain === 'example.com' ||
        domain === 'example.org' ||
        domain.startsWith('anonymous.')
      ) {
        continue;
      }
      findings.push({
        category: 'corresponding_author_contact',
        severity: 'critical',
        section: getSectionAt(m.index, lines),
        matchedText: m[1],
        startIndex: m.index,
        endIndex: m.index + m[1].length,
        reason: `Unredacted author/contact email address "${m[1]}" directly discloses personal and institutional identity.`,
        remediation: 'Remove all author email addresses and correspondence footnotes for blind review.',
        weight: 80,
      });
    }

    const corrRegex =
      /(?:^|\n)\s*(\*?\s*(?:Corresponding\s+authors?|Correspondence(?:\s+and\s+requests\s+for\s+materials)?(?:\s+should\s+be\s+addressed)?\s+to|通讯作者)\s*[:：]\s*([^\r\n]{2,120}))/gi;
    while ((m = corrRegex.exec(text)) !== null) {
      const full = m[1].trim();
      const target = m[2].trim();
      if (/^\[?(?:anonymous|redacted|removed|omitted|withheld)/i.test(target)) {
        continue;
      }
      const start = text.indexOf(full, m.index);
      findings.push({
        category: 'corresponding_author_contact',
        severity: 'critical',
        section: 'author_note',
        matchedText: full,
        startIndex: start,
        endIndex: start + full.length,
        reason: 'Explicit corresponding-author footnote discloses author identity.',
        remediation: 'Remove the correspondence line from the blind-review submission.',
        weight: 80,
      });
    }
  }

  // 3. Author ORCID iDs & non-anonymized code/institutional URLs
  {
    const orcidRegex = /\b(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\b/g;
    let m: RegExpExecArray | null;
    while ((m = orcidRegex.exec(text)) !== null) {
      findings.push({
        category: 'author_orcid_or_url',
        severity: 'critical',
        section: getSectionAt(m.index, lines),
        matchedText: m[1],
        startIndex: m.index,
        endIndex: m.index + m[1].length,
        reason: `ORCID identifier "${m[1]}" resolves directly to an individual researcher profile.`,
        remediation: 'Strip ORCID identifiers from author metadata and notes.',
        weight: 75,
      });
    }

    const urlRegex = /\b(https?:\/\/[^\s<>)"'\]]+)/gi;
    while ((m = urlRegex.exec(text)) !== null) {
      const rawUrl = m[1].replace(/[.,;]+$/, '');
      const lower = rawUrl.toLowerCase();
      if (
        lower.includes('anonymous.4open.science') ||
        lower.includes('doi.org/')
      ) {
        continue;
      }
      const isCodeRepo =
        /^https?:\/\/(?:www\.)?(?:github|gitlab|bitbucket)\.(?:com|org)\/(?!anonymous\b)[a-z0-9_.-]+\/[a-z0-9_.-]+/i.test(
          rawUrl,
        );
      const isPersonalAcademicUrl =
        /^https?:\/\/[a-z0-9.-]+\.(?:edu(?:\.[a-z]{2})?|ac\.[a-z]{2})\/(?:~|[a-z0-9_.-]*(?:lab|group|people|users|faculty)\b)/i.test(
          rawUrl,
        );
      if (isCodeRepo || isPersonalAcademicUrl) {
        findings.push({
          category: 'author_orcid_or_url',
          severity: 'critical',
          section: getSectionAt(m.index, lines),
          matchedText: rawUrl,
          startIndex: m.index,
          endIndex: m.index + rawUrl.length,
          reason: `Non-anonymized repository or lab URL "${rawUrl}" reveals the owner username or research group.`,
          remediation:
            'Host code/data on an anonymized review mirror (e.g., anonymous.4open.science) or redact the URL.',
          weight: 75,
        });
      }
    }
  }

  // 4. Author initials in CRediT / contribution notes or grant-recipient attributions
  {
    const contribRegex =
      /\b([A-Z]\.(?:\s?[A-Z]\.){1,2})\s+(?:and\s+[A-Z]\.(?:\s?[A-Z]\.){1,2}\s+)?(?:conceived|designed|performed|synthesized|conducted|wrote|supervised|led|directed|analyzed)\b/g;
    let m: RegExpExecArray | null;
    while ((m = contribRegex.exec(text)) !== null) {
      findings.push({
        category: 'author_initials_attribution',
        severity: 'high',
        section: getSectionAt(m.index, lines),
        matchedText: m[0],
        startIndex: m.index,
        endIndex: m.index + m[0].length,
        reason: `Author-contribution statement contains explicit researcher initials ("${m[1]}").`,
        remediation: 'Omit the Author Contributions / CRediT section until final camera-ready submission.',
        weight: 50,
      });
    }

    const toInitialsRegex =
      /\b(?:awarded|grant|fellowship|award|support(?:ed)?)\s+to\s+([A-Z]\.(?:\s?[A-Z]\.){1,2})/g;
    while ((m = toInitialsRegex.exec(text)) !== null) {
      findings.push({
        category: 'author_initials_attribution',
        severity: 'high',
        section: getSectionAt(m.index, lines),
        matchedText: m[0],
        startIndex: m.index,
        endIndex: m.index + m[0].length,
        reason: `Funding attribution names recipient initials ("${m[1]}").`,
        remediation: 'Remove recipient initials and funding attributions for double-blind review.',
        weight: 50,
      });
    }
  }

  // 5. Named colleagues / advisors in acknowledgements
  {
    const namedAckRegex =
      /\b(?:thank|acknowledge|grateful\s+to)\s+((?:Prof(?:essor)?\.?|Dr\.?)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/g;
    let m: RegExpExecArray | null;
    while ((m = namedAckRegex.exec(text)) !== null) {
      const section = getSectionAt(m.index, lines);
      findings.push({
        category: 'named_person_acknowledgement',
        severity: 'medium',
        section,
        matchedText: m[1],
        startIndex: m.index,
        endIndex: m.index + m[0].length,
        reason: `Acknowledgement thanks named researcher "${m[1]}", revealing collaborator network cues.`,
        remediation: 'Defer personal acknowledgements to the post-acceptance camera-ready version.',
        weight: 30,
      });
    }

    const cnNamedAckRegex = /感谢([^\s，。；、（()）]{2,10}?(?:教授|院士|老师|研究员))/g;
    while ((m = cnNamedAckRegex.exec(text)) !== null) {
      if (m[1].includes('审稿') || m[1].includes('匿名')) {
        continue;
      }
      findings.push({
        category: 'named_person_acknowledgement',
        severity: 'medium',
        section: getSectionAt(m.index, lines),
        matchedText: m[1],
        startIndex: m.index,
        endIndex: m.index + m[0].length,
        reason: `Chinese acknowledgement names "${m[1]}", exposing collaborator/advisor network.`,
        remediation: 'Remove named personal acknowledgements during double-blind review.',
        weight: 30,
      });
    }
  }

  // 6. Institutional / core-facility / startup-fund disclosures inside acknowledgements, funding, or author notes
  {
    const instRegex =
      /\b(?:University\s+of\s+[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?|(?:[A-Z][A-Za-z]+\s+){1,3}(?:University|Institute\s+of\s+Technology|National\s+Laboratory))\b|(?:清华大学|北京大学|复旦大学|上海交通大学|浙江大学|中国科学技术大学|南京大学|厦门大学|武汉大学|中国科学院[\u4e00-\u9fa5]{0,10}研究所)/g;
    let m: RegExpExecArray | null;
    while ((m = instRegex.exec(text)) !== null) {
      const section = getSectionAt(m.index, lines);
      if (
        section === 'acknowledgements' ||
        section === 'funding_statement' ||
        section === 'author_note'
      ) {
        findings.push({
          category: 'institutional_facility_disclosure',
          severity: 'medium',
          section,
          matchedText: m[0],
          startIndex: m.index,
          endIndex: m.index + m[0].length,
          reason: `Institution or facility "${m[0]}" disclosed in ${section.replace('_', ' ')}.`,
          remediation: 'Anonymize host institution, core facility, and cluster names in acknowledgements.',
          weight: 35,
        });
      }
    }
  }

  // 7. First-person self-identifying prior-work disclosures
  {
    const selfCiteRegex =
      /\b(?:(?:in|from|extending|following|building\s+(?:on|upon))\s+our\s+(?:previous|prior|earlier|recent)\s+(?:work|studies|study|papers?|publications?|patents?)|our\s+group(?:'s)?\s+(?:previously|recently)\s+(?:reported|developed|demonstrated|synthesized|published))\b/gi;
    let m: RegExpExecArray | null;
    while ((m = selfCiteRegex.exec(text)) !== null) {
      findings.push({
        category: 'self_identifying_prior_work',
        severity: 'medium',
        section: getSectionAt(m.index, lines),
        matchedText: m[0],
        startIndex: m.index,
        endIndex: m.index + m[0].length,
        reason: `First-person prior-work phrase "${m[0]}" links the authors to cited prior publications.`,
        remediation: 'Cite prior work in the third person ("Smith et al. previously showed...") instead of "our previous work".',
        weight: 30,
      });
    }
  }

  // 8. Bare national funding agency disclosure in funding/acknowledgement section (when no grant ID for that agency was extracted)
  if (flagBareAgency) {
    const agenciesWithGrants = new Set<FundingAgency>(grants.map((g) => g.agency));
    const reportedBareAgencies = new Set<FundingAgency>();
    for (const anchor of anchors) {
      if (agenciesWithGrants.has(anchor.agency) || reportedBareAgencies.has(anchor.agency)) {
        continue;
      }
      const section = getSectionAt(anchor.start, lines);
      if (section === 'acknowledgements' || section === 'funding_statement') {
        reportedBareAgencies.add(anchor.agency);
        findings.push({
          category: 'funding_agency_disclosure',
          severity: 'low',
          section,
          matchedText: anchor.matchedText,
          startIndex: anchor.start,
          endIndex: anchor.end,
          reason: `Disclosing national funding agency ${anchor.agency} narrows author country/jurisdiction (${AGENCY_METADATA[anchor.agency].region}).`,
          remediation: 'Withhold the entire funding/acknowledgement statement rather than masking only the grant number.',
          weight: 15,
        });
      }
    }
  }

  findings.sort((a, b) => a.startIndex - b.startIndex || a.endIndex - b.endIndex);

  let rawScore = 0;
  let floorScore = 0;
  for (const finding of findings) {
    rawScore += finding.weight;
    floorScore = Math.max(floorScore, severityFloorScore(finding.severity));
  }
  const riskScore = findings.length === 0 ? 0 : Math.min(100, Math.max(rawScore, floorScore));
  const leakSeverity = scoreToSeverity(riskScore);

  const recommendations: string[] = [];
  const seenCategories = new Set<BlindLeakCategory>();
  for (const f of findings) {
    if (!seenCategories.has(f.category)) {
      seenCategories.add(f.category);
      recommendations.push(f.remediation);
    }
  }

  return {
    leakSeverity,
    riskScore,
    isDoubleBlindSafe: riskScore === 0,
    hasRedactionPlaceholders,
    findings,
    recommendations,
  };
}

/**
 * Extracts and normalizes research grant identifiers (NSFC, MOST National Key R&D,
 * NSF, NIH, DOE, ERC, DFG, JSPS) and audits the text for double-blind review leaks.
 */
export function extractFundingGrants(
  text: string,
  options?: FundingAuditOptions,
): FundingGrantAuditResult {
  const countsByAgency: Record<FundingAgency, number> = {
    NSFC: 0,
    MOST: 0,
    NSF: 0,
    NIH: 0,
    DOE: 0,
    ERC: 0,
    DFG: 0,
    JSPS: 0,
  };

  if (!text || text.trim().length === 0) {
    return {
      grants: [],
      countsByAgency,
      agenciesDetected: [],
      leakSeverity: 'none',
      blindReviewAudit: {
        leakSeverity: 'none',
        riskScore: 0,
        isDoubleBlindSafe: true,
        hasRedactionPlaceholders: false,
        findings: [],
        recommendations: [],
      },
    };
  }

  const lines = buildLineSections(text);
  const protectedNonGrantSpans = collectProtectedNonGrantSpans(text);
  const redactedGrantSpans = collectRedactedGrantPlaceholderSpans(text);
  const allProtectedSpans = [...protectedNonGrantSpans, ...redactedGrantSpans];
  const anchors = collectAgencyAnchors(text, protectedNonGrantSpans);

  const rawCandidates = extractRawGrantCandidates(text, allProtectedSpans, anchors);

  const grants: ExtractedGrant[] = [];
  const seenKeys = new Set<string>();
  const agenciesDetected: FundingAgency[] = [];
  const seenAgencies = new Set<FundingAgency>();

  for (const cand of rawCandidates) {
    const normalizedId = normalizeGrantId(cand.agency, cand.rawId);
    const dedupId =
      cand.agency === 'JSPS' ? normalizedId.replace(/^JP/, '') : normalizedId;
    const dedupKey = `${cand.agency}::${dedupId}`;
    if (seenKeys.has(dedupKey)) {
      continue;
    }
    seenKeys.add(dedupKey);

    const section = getSectionAt(cand.startIndex, lines);
    const evidenceSnippet = getSnippetAround(text, cand.startIndex, cand.endIndex, lines);
    const meta = AGENCY_METADATA[cand.agency];
    const programOrDivision = decodeProgramOrDivision(
      cand.agency,
      normalizedId,
      evidenceSnippet,
    );

    grants.push({
      agency: cand.agency,
      agencyFullName: meta.fullName,
      region: meta.region,
      id: normalizedId,
      rawId: cand.rawId,
      programOrDivision,
      section,
      startIndex: cand.startIndex,
      endIndex: cand.endIndex,
      evidenceSnippet,
      piLookupTraceable: true,
    });

    countsByAgency[cand.agency] += 1;
    if (!seenAgencies.has(cand.agency)) {
      seenAgencies.add(cand.agency);
      agenciesDetected.push(cand.agency);
    }
  }

  const blindReviewAudit = runDoubleBlindAudit(
    text,
    grants,
    lines,
    anchors,
    redactedGrantSpans,
    options,
  );

  return {
    grants,
    countsByAgency,
    agenciesDetected,
    leakSeverity: blindReviewAudit.leakSeverity,
    blindReviewAudit,
  };
}

/**
 * Redacts detected grant identifiers, author email addresses, ORCID iDs, and
 * non-anonymized code/lab URLs in manuscript text for double-blind preparation.
 */
export function redactFundingAndIdentityLeaks(text: string): string {
  if (!text) return text;
  const audit = extractFundingGrants(text);
  const replacements: { start: number; end: number; label: string }[] = [];

  for (const g of audit.grants) {
    replacements.push({
      start: g.startIndex,
      end: g.endIndex,
      label: '[REDACTED-GRANT]',
    });
  }

  for (const f of audit.blindReviewAudit.findings) {
    if (f.category === 'corresponding_author_contact') {
      replacements.push({
        start: f.startIndex,
        end: f.endIndex,
        label: '[REDACTED-CONTACT]',
      });
    } else if (f.category === 'author_orcid_or_url') {
      replacements.push({
        start: f.startIndex,
        end: f.endIndex,
        label: '[REDACTED-ID]',
      });
    }
  }

  if (replacements.length === 0) return text;

  // Sort ascending, merge/skip overlaps preferring wider span
  replacements.sort((a, b) => a.start - b.start || b.end - a.end);
  const nonOverlapping: { start: number; end: number; label: string }[] = [];
  for (const r of replacements) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (prev && r.start < prev.end) {
      if (r.end > prev.end) {
        prev.end = r.end;
      }
      continue;
    }
    nonOverlapping.push({ ...r });
  }

  let output = text;
  for (let i = nonOverlapping.length - 1; i >= 0; i--) {
    const r = nonOverlapping[i];
    output = `${output.slice(0, r.start)}${r.label}${output.slice(r.end)}`;
  }
  return output;
}
