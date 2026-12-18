import {
  useCallback,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import {
  SUPPORTED_FUNDING_AGENCIES,
  extractFundingGrants,
  normalizeGrantId,
  redactFundingAndIdentityLeaks,
  type BlindLeakCategory,
  type BlindReviewLeakSeverity,
  type FundingAgency,
  type FundingAuditOptions,
  type FundingGrantAuditResult,
} from "../../shared/literature/intel/fundingGrantAuditor";
import {
  NISO_CREDIT_ROLES,
  computeOrcidCheckDigit,
  extractOrcidsFromText,
  isValidOrcid,
  matchCreditRole,
  normalizeOrcid,
  parseCreditContributions,
  renderCreditMatrixSvg,
  type AuthorCreditEntry,
  type ContributionDegree,
  type CreditMatrixResult,
  type CreditMatrixSvgOptions,
  type CreditRole,
  type VerifiedOrcidExtraction,
} from "../../shared/literature/intel/orcIdCreditMatrix";
import {
  auditManuscriptCrossRefs,
  extractCompoundMentions,
  type CaptionRequirementMode,
  type CrossRefCategory,
  type CrossRefIssueType,
  type ManuscriptCrossRefAuditOptions,
  type ManuscriptCrossRefAuditReport,
} from "../../shared/scientific-engines/bio-manuscript/manuscriptCrossRefAuditor";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";

export type ManuscriptPreflightSubTab = "crossref" | "funding" | "credit";

export interface OrcidChecksumDiagnosis {
  readonly rawInput: string;
  readonly isValid: boolean;
  readonly normalizedOrcid: string | null;
  readonly base15Digits: string | null;
  readonly actualCheckChar: string | null;
  readonly expectedCheckChar: string | null;
  readonly suggestedCanonicalOrcid: string | null;
  readonly summaryZh: string;
}

export interface ManuscriptPreflightGateSummary {
  readonly isAllReady: boolean;
  readonly readinessScore: number;
  readonly crossRefReport: ManuscriptCrossRefAuditReport;
  readonly compoundLabels: readonly string[];
  readonly fundingAudit: FundingGrantAuditResult;
  readonly redactedFundingPreview: string;
  readonly creditMatrix: CreditMatrixResult;
  readonly orcidExtraction: VerifiedOrcidExtraction;
  readonly markdownReport: string;
}

export interface LookupManuscriptPreflightPanelProps {
  readonly initialExpanded?: boolean;
  readonly initialSubTab?: ManuscriptPreflightSubTab;
  readonly initialManuscriptText?: string;
  readonly initialFundingText?: string;
  readonly initialCreditText?: string;
  readonly initialOrcidProbe?: string;
  readonly crossRefOptions?: ManuscriptCrossRefAuditOptions;
  readonly fundingOptions?: FundingAuditOptions;
  readonly creditSvgOptions?: CreditMatrixSvgOptions;
  readonly onExportReport?: (markdown: string) => void;
  readonly onFeedback?: (message: string) => void;
}

const LIQUID_GLASS_CARD_STYLE: CSSProperties = {
  borderRadius: 14,
  border: "1px solid rgba(37, 99, 235, 0.16)",
  background:
    "linear-gradient(180deg, color-mix(in srgb, rgba(255, 255, 255, 0.88) 78%, var(--surface)) 0%, color-mix(in srgb, var(--surface) 90%, var(--system-blue-soft)) 100%)",
  backdropFilter: "blur(18px) saturate(148%)",
  WebkitBackdropFilter: "blur(18px) saturate(148%)",
  boxShadow:
    "0 10px 26px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.65)",
};

const SUB_CARD_STYLE: CSSProperties = {
  borderRadius: 11,
  border: "1px solid rgba(37, 99, 235, 0.14)",
  background: "color-mix(in srgb, var(--surface) 92%, rgba(255, 255, 255, 0.75))",
  padding: "10px 12px",
};

const ORDERED_CROSSREF_CATEGORIES: readonly CrossRefCategory[] = [
  "figure",
  "table",
  "scheme",
  "figure_si",
  "table_si",
  "scheme_si",
  "equation",
  "equation_si",
  "compound",
];

const CROSSREF_ISSUE_LABELS: Readonly<Record<CrossRefIssueType, string>> = {
  skipped_number: "编号跳号",
  out_of_order_mention: "首引乱序",
  uncited_caption: "图注/公式未引",
  missing_caption: "缺图注/公式定义",
  duplicate_caption: "重复图注编号",
  out_of_order_caption: "图注顺序颠倒",
  unresolved_latex_ref: "LaTeX 引用悬空",
};

const LEAK_CATEGORY_LABELS: Readonly<Record<BlindLeakCategory, string>> = {
  pi_traceable_grant_id: "可反查 PI 基金编号",
  funding_agency_disclosure: "资助机构国别线索",
  corresponding_author_contact: "通讯作者邮箱/联系方式",
  author_orcid_or_url: "作者 ORCID / 课题组网址",
  author_initials_attribution: "作者姓名缩写归属",
  named_person_acknowledgement: "具名学者致谢关系网",
  institutional_facility_disclosure: "高校/科研机构名称泄露",
  self_identifying_prior_work: "第一人称前序工作自引",
};

const LEAK_SEVERITY_META: Readonly<
  Record<
    BlindReviewLeakSeverity,
    { readonly label: string; readonly badgeClass: string }
  >
> = {
  none: {
    label: "✅ 双盲零泄密",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  low: {
    label: "提示 (Low)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--source",
  },
  medium: {
    label: "⚠️ 中风险 (Medium)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
  },
  high: {
    label: "🚫 高风险 (High)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--retracted",
  },
  critical: {
    label: "🚫 严重泄密阻断 (Critical)",
    badgeClass: "paper-lookup-badge paper-lookup-badge--retracted",
  },
};

export const CROSSREF_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly text: string;
}> = [
  {
    id: "clean-markdown",
    label: "预设 1：零缺陷标准手稿 (Fig / Table / Scheme / Eq / 1a–2a)",
    text: [
      "# Selective Photoredox Oxidation of Biomass Furans",
      "",
      "As illustrated in Figure 1a and Scheme 1, aryl ketone **1a** and derivative **1b** undergo clean oxidation to **2a**.",
      "Reaction optimization across solvents is summarized in Table 1, and kinetic fitting follows Equation (1) (see Supporting Information Figure S1).",
      "",
      "**Figure 1.** UV-vis absorption and EPR spin-trapping spectra of catalyst system.",
      "**Scheme 1.** Proposed photoredox catalytic cycle from substrates **1a**–**1b** to product **2a**.",
      "**Table 1.** Solvent and photocatalyst screening under blue LED irradiation.",
      "rate = k_obs [1a] [O2]   (1)",
      "**Figure S1.** Light on/off kinetic profile and quantum yield calibration.",
    ].join("\n"),
  },
  {
    id: "flawed-numbering",
    label: "预设 2：常见退修缺陷手稿 (跳号 / 首引乱序 / 化合物漏号)",
    text: [
      "# Asymmetric C-H Functionalization Draft",
      "",
      "Preliminary screening in Figure 2 and Table 1 converts **1a** and **1c** into **3a**.",
      "Subsequent mechanistic control experiments are shown in Figure 1 and Figure 4, obeying Equation (1).",
      "",
      "**Figure 1.** Catalytic time-course profile.",
      "**Figure 2.** Substrate scope overview.",
      "**Figure 4.** KIE parallel kinetic runs.",
      "**Table 1.** Reaction optimization entries.",
      "**Table 2.** Crystallographic refinement summary never cited in prose.",
      "rate = k_cat [catalyst]   (1)",
    ].join("\n"),
  },
  {
    id: "latex-synthesis",
    label: "预设 3：LaTeX 有机合成手稿 (\\ref / \\eqref / \\textbf{1a–c})",
    text: [
      "\\section{Results and Discussion}",
      "Catalytic coupling of \\textbf{1a}--\\textbf{1c} proceeds smoothly in Scheme~\\ref{sch:cycle} and Figure~\\ref{fig:scope} to afford \\textbf{2a}.",
      "The turnover frequency obeys Eq.~\\eqref{eq:tof}.",
      "",
      "\\begin{scheme}",
      "\\caption{Catalytic cycle for cross-coupling.}",
      "\\label{sch:cycle}",
      "\\end{scheme}",
      "",
      "\\begin{figure}",
      "\\caption{Scope of heteroaryl substrates.}",
      "\\label{fig:scope}",
      "\\end{figure}",
      "",
      "\\begin{equation}",
      "\\mathrm{TOF} = \\frac{n_{\\mathrm{prod}}}{n_{\\mathrm{cat}} \\cdot t} \\label{eq:tof}",
      "\\end{equation}",
    ].join("\n"),
  },
];

export const FUNDING_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly text: string;
}> = [
  {
    id: "multi-agency-leak",
    label: "预设 1：跨国多基金与双盲高危致谢 (NSFC / MOST / NSF / NIH / ERC / DFG / JSPS)",
    text: [
      "Funding Statement",
      "This work was financially supported by the National Natural Science Foundation of China (NSFC Grant No. 22173018), the National Key R&D Program of China (2021YFA1500700), the U.S. National Science Foundation (CHE-2102405), the National Institutes of Health (R01GM132456), the European Research Council (ERC-StG-948712), the Deutsche Forschungsgemeinschaft (SFB 1333), and JSPS KAKENHI Grant Number JP22H00345.",
      "",
      "Acknowledgements",
      "Building on our previous work, we thank Prof. Michael Carter at Fudan University for X-ray diffraction measurements. Correspondence: alice.zhang@fudan.edu.cn (ORCID: 0000-0002-1825-0097).",
    ].join("\n"),
  },
  {
    id: "double-blind-clean",
    label: "预设 2：双盲审稿合规匿名声明 ([REDACTED-GRANT])",
    text: [
      "Note for Double-Blind Peer Review:",
      "Funding sources, grant numbers [REDACTED-GRANT], institutional facility names, and personal acknowledgements have been withheld for double-blind review and will be restored upon acceptance.",
      "Prior catalytic benchmarks reported by Zhang et al. (2024) were reproduced under identical flow conditions.",
    ].join("\n"),
  },
];

export const CREDIT_PRESETS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly text: string;
}> = [
  {
    id: "author-first-orcid",
    label: "预设 1：含 ORCID 与 Lead/Equal/Supporting 分级的 CRediT 声明",
    text: [
      "CRediT authorship contribution statement:",
      "Alice Zhang (0000-0002-1825-0097): Conceptualization (lead), Methodology (lead), Investigation (equal), Writing – original draft (lead);",
      "Bob K. Smith (0000-0002-1694-233X): Investigation (equal), Formal analysis (lead), Software (lead), Visualization (equal);",
      "Chen Wei (0000-0001-5109-3700): Data curation (supporting), Validation (equal), Resources (supporting);",
      "Dana Muller (0000-0002-1825-0098): Supervision (lead), Project administration (lead), Funding acquisition (lead), Writing – review & editing (lead).",
    ].join("\n"),
  },
  {
    id: "role-first-journal",
    label: "预设 2：Role-First 期刊标准格式 (Nature / ACS / MDPI)",
    text: [
      "Conceptualization: Lin Zhao (lead), Mei Sun (equal).",
      "Methodology: Lin Zhao, Kai Wang.",
      "Investigation: Kai Wang (lead), Mei Sun (equal).",
      "Formal analysis: Kai Wang.",
      "Visualization: Mei Sun.",
      "Funding acquisition: Lin Zhao.",
      "Supervision: Lin Zhao.",
      "Writing – original draft: Kai Wang (lead), Mei Sun (supporting).",
      "Writing – review & editing: Lin Zhao (lead).",
    ].join("\n"),
  },
];

/**
 * Diagnoses a single ORCID candidate string against ISO/IEC 7064 (MOD 11-2),
 * returning both validation status and the exact expected check digit when 15 base digits exist.
 */
export function diagnoseOrcidCandidate(rawInput: string): OrcidChecksumDiagnosis {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      rawInput,
      isValid: false,
      normalizedOrcid: null,
      base15Digits: null,
      actualCheckChar: null,
      expectedCheckChar: null,
      suggestedCanonicalOrcid: null,
      summaryZh: "请输入 16 位 ORCID（或 15 位基数以计算 ISO-7064 校验位）。",
    };
  }

  const normalized = normalizeOrcid(trimmed);
  const stripped = trimmed
    .replace(/^(?:https?:\/\/(?:sandbox\.)?orcid\.org\/|orcid\.org\/|orcid:\s*)/i, "")
    .replace(/[-\s]/g, "")
    .toUpperCase();

  if (normalized !== null && isValidOrcid(trimmed)) {
    const compact = normalized.replace(/-/g, "");
    const base15 = compact.slice(0, 15);
    const check = compact.charAt(15);
    return {
      rawInput,
      isValid: true,
      normalizedOrcid: normalized,
      base15Digits: base15,
      actualCheckChar: check,
      expectedCheckChar: check,
      suggestedCanonicalOrcid: normalized,
      summaryZh: `ISO 7064 (MOD 11-2) 校验通过：标准 ORCID 为 ${normalized}（校验位 ${check}）。`,
    };
  }

  if (/^\d{15}[\dA-Z]?$/.test(stripped)) {
    const base15 = stripped.slice(0, 15);
    const actual = stripped.length === 16 ? stripped.charAt(15) : null;
    const expected = computeOrcidCheckDigit(base15);
    const canonical = `${base15.slice(0, 4)}-${base15.slice(4, 8)}-${base15.slice(8, 12)}-${base15.slice(12, 15)}${expected}`;
    return {
      rawInput,
      isValid: false,
      normalizedOrcid: null,
      base15Digits: base15,
      actualCheckChar: actual,
      expectedCheckChar: expected,
      suggestedCanonicalOrcid: canonical,
      summaryZh:
        actual === null
          ? `已根据前 15 位数字计算出 ISO 7064 校验位为 ${expected}，完整标准 ORCID：${canonical}。`
          : `ISO 7064 (MOD 11-2) 校验失败：当前末位为 "${actual}"，正确校验位应为 "${expected}"（建议修正为 ${canonical}）。`,
    };
  }

  return {
    rawInput,
    isValid: false,
    normalizedOrcid: null,
    base15Digits: null,
    actualCheckChar: null,
    expectedCheckChar: null,
    suggestedCanonicalOrcid: null,
    summaryZh: "格式不合法：ORCID 需包含 15 位十进制数字与 1 位校验字符（0–9 或大写 X）。",
  };
}

/**
 * Scrubs author display names in a parsed CRediT matrix when blind-review mode is enabled,
 * ensuring both HTML tables and encoded SVG data URIs respect competition anonymization.
 */
export function scrubCreditMatrixForBlindReview(
  parsed: CreditMatrixResult,
  blindEnabled: boolean,
): CreditMatrixResult {
  if (!blindEnabled) {
    return parsed;
  }

  const scrubbedAuthors = parsed.authors.map((a) => anonymizeText(a));
  const scrubbedEntries: AuthorCreditEntry[] = parsed.entries.map((entry) => ({
    ...entry,
    author: anonymizeText(entry.author),
    orcid: entry.orcid ? anonymizeText(entry.orcid) : null,
    invalidOrcid: entry.invalidOrcid ? anonymizeText(entry.invalidOrcid) : null,
  }));
  const scrubbedByRole = Object.fromEntries(
    NISO_CREDIT_ROLES.map((role) => [
      role,
      parsed.byRole[role].map((a) => anonymizeText(a)),
    ]),
  ) as unknown as Record<CreditRole, string[]>;

  return {
    ...parsed,
    authors: scrubbedAuthors,
    entries: scrubbedEntries,
    byRole: scrubbedByRole,
  };
}

/**
 * Computes the end-to-end pre-flight manuscript gate summary across all 3 engines.
 */
export function evaluateManuscriptPreflightSummary(params: {
  manuscriptText: string;
  fundingText: string;
  creditText: string;
  crossRefOptions?: ManuscriptCrossRefAuditOptions;
  fundingOptions?: FundingAuditOptions;
}): ManuscriptPreflightGateSummary {
  const crossRefReport = auditManuscriptCrossRefs(
    params.manuscriptText,
    params.crossRefOptions,
  );
  const compoundMentions = extractCompoundMentions(params.manuscriptText, {
    maxCompoundNumber: params.crossRefOptions?.maxCompoundNumber,
  });
  const compoundLabels = [
    ...new Set(compoundMentions.map((m) => m.label)),
  ];

  const fundingAudit = extractFundingGrants(
    params.fundingText,
    params.fundingOptions,
  );
  const redactedFundingPreview = redactFundingAndIdentityLeaks(
    params.fundingText,
  );

  const creditMatrix = parseCreditContributions(params.creditText);
  const orcidExtraction = extractOrcidsFromText(params.creditText);

  const crossRefScore = crossRefReport.isValid
    ? 40
    : Math.max(8, 40 - crossRefReport.issues.length * 8);
  const blindScore = Math.round(
    35 * (1 - Math.min(100, fundingAudit.blindReviewAudit.riskScore) / 100),
  );
  const hasCreditAuthors = creditMatrix.authors.length > 0;
  const hasInvalidOrcids = orcidExtraction.invalid.length > 0;
  const creditScore = !hasCreditAuthors
    ? 10
    : hasInvalidOrcids
      ? 14
      : 25;

  const readinessScore = Math.max(
    0,
    Math.min(100, crossRefScore + blindScore + creditScore),
  );
  const isAllReady =
    crossRefReport.isValid &&
    fundingAudit.blindReviewAudit.isDoubleBlindSafe &&
    hasCreditAuthors &&
    !hasInvalidOrcids;

  const mdLines: string[] = [
    "# 投稿前稿件交叉编号、双盲基金脱敏与 ORCID/CRediT 门禁报告",
    "",
    `- **综合就绪度**: ${readinessScore} / 100 (${isAllReady ? "READY TO SUBMIT" : "ACTION REQUIRED"})`,
    `- **交叉编号审计**: ${crossRefReport.isValid ? "通过 (0 异常)" : `检出 ${crossRefReport.issues.length} 项异常`} · 识别化合物标签: ${compoundLabels.length > 0 ? compoundLabels.join(", ") : "无"}`,
    `- **基金抽取与双盲风险**: 检出基金 ${fundingAudit.grants.length} 项 (${fundingAudit.agenciesDetected.join(", ") || "无"}) · 泄密风险分 ${fundingAudit.blindReviewAudit.riskScore}/100 (${fundingAudit.leakSeverity})`,
    `- **ORCID 与 CRediT 矩阵**: 作者 ${creditMatrix.authors.length} 人 · 覆盖角色 ${creditMatrix.activeRoles.length}/14 · 合法 ORCID ${orcidExtraction.valid.length} 个 · 校验失败 ORCID ${orcidExtraction.invalid.length} 个`,
    "",
    crossRefReport.markdownSummary,
    "",
    "### 双盲脱敏致谢与基金预览",
    "```text",
    redactedFundingPreview || "(空)",
    "```",
  ];

  return {
    isAllReady,
    readinessScore,
    crossRefReport,
    compoundLabels,
    fundingAudit,
    redactedFundingPreview,
    creditMatrix,
    orcidExtraction,
    markdownReport: mdLines.join("\n"),
  };
}

export function LookupManuscriptPreflightPanel({
  initialExpanded = true,
  initialSubTab = "crossref",
  initialManuscriptText,
  initialFundingText,
  initialCreditText,
  initialOrcidProbe = "0000-0002-1825-0097",
  crossRefOptions,
  fundingOptions,
  creditSvgOptions,
  onExportReport,
  onFeedback,
}: LookupManuscriptPreflightPanelProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  const [expanded, setExpanded] = useState<boolean>(initialExpanded);
  const [activeSubTab, setActiveSubTab] =
    useState<ManuscriptPreflightSubTab>(initialSubTab);
  const [localNotice, setLocalNotice] = useState<string>("");

  // Sub-Tab 1: Cross-Ref Numbering Auditor State
  const [manuscriptText, setManuscriptText] = useState<string>(
    initialManuscriptText ?? CROSSREF_PRESETS[0]!.text,
  );
  const [mainCaptionMode, setMainCaptionMode] =
    useState<CaptionRequirementMode>(
      crossRefOptions?.mainCaptionMode ?? "always",
    );
  const [siCaptionMode, setSiCaptionMode] = useState<CaptionRequirementMode>(
    crossRefOptions?.siCaptionMode ?? "when_present",
  );
  const [equationCaptionMode, setEquationCaptionMode] =
    useState<CaptionRequirementMode>(
      crossRefOptions?.equationCaptionMode ?? "when_present",
    );
  const [checkUncitedEquations, setCheckUncitedEquations] = useState<boolean>(
    crossRefOptions?.checkUncitedEquations ?? true,
  );
  const [maxCompoundNumber, setMaxCompoundNumber] = useState<number>(
    crossRefOptions?.maxCompoundNumber ?? 500,
  );

  // Sub-Tab 2: Funding Grant Extractor & Double-Blind Redactor State
  const [fundingText, setFundingText] = useState<string>(
    initialFundingText ?? FUNDING_PRESETS[0]!.text,
  );
  const [flagBareAgencyDisclosure, setFlagBareAgencyDisclosure] =
    useState<boolean>(fundingOptions?.flagBareAgencyDisclosure ?? true);
  const [normalizerAgency, setNormalizerAgency] =
    useState<FundingAgency>("NSFC");
  const [normalizerRawId, setNormalizerRawId] = useState<string>(
    "NSFC Grant No. 22173018",
  );

  // Sub-Tab 3: ORCID Checksum Verifier & CRediT Matrix SVG State
  const [creditText, setCreditText] = useState<string>(
    initialCreditText ?? CREDIT_PRESETS[0]!.text,
  );
  const [orcidProbeInput, setOrcidProbeInput] =
    useState<string>(initialOrcidProbe);
  const [quickAuthorName, setQuickAuthorName] = useState<string>("");
  const [quickAuthorOrcid, setQuickAuthorOrcid] = useState<string>("");
  const [quickCreditRole, setQuickCreditRole] = useState<CreditRole>(
    NISO_CREDIT_ROLES[0],
  );
  const [quickDegree, setQuickDegree] = useState<ContributionDegree>("lead");
  const [svgTitle, setSvgTitle] = useState<string>(
    creditSvgOptions?.title ?? "NISO CRediT Author Contribution Matrix",
  );
  const [onlyActiveRoles, setOnlyActiveRoles] = useState<boolean>(
    creditSvgOptions?.onlyActiveRoles ?? false,
  );
  const [cellSize, setCellSize] = useState<number>(
    creditSvgOptions?.cellSize ?? 30,
  );

  const notify = useCallback(
    (msg: string) => {
      setLocalNotice(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  const effectiveCrossRefOptions = useMemo<ManuscriptCrossRefAuditOptions>(
    () => ({
      mainCaptionMode,
      siCaptionMode,
      equationCaptionMode,
      checkUncitedEquations,
      maxCompoundNumber,
    }),
    [
      checkUncitedEquations,
      equationCaptionMode,
      mainCaptionMode,
      maxCompoundNumber,
      siCaptionMode,
    ],
  );

  const effectiveFundingOptions = useMemo<FundingAuditOptions>(
    () => ({
      flagBareAgencyDisclosure,
    }),
    [flagBareAgencyDisclosure],
  );

  const summary = useMemo(
    () =>
      evaluateManuscriptPreflightSummary({
        manuscriptText,
        fundingText,
        creditText,
        crossRefOptions: effectiveCrossRefOptions,
        fundingOptions: effectiveFundingOptions,
      }),
    [
      creditText,
      effectiveCrossRefOptions,
      effectiveFundingOptions,
      fundingText,
      manuscriptText,
    ],
  );

  const scrubFundingSensitive = useCallback(
    (value: string) => {
      if (!blindReview.enabled) return value;
      let out = anonymizeText(value);
      for (const g of summary.fundingAudit.grants) {
        if (g.rawId) {
          out = out.split(g.rawId).join("[REDACTED-GRANT]");
        }
        if (g.id) {
          out = out.split(g.id).join("[REDACTED-GRANT]");
        }
      }
      return out;
    },
    [blindReview.enabled, summary.fundingAudit.grants],
  );

  const normalizedSingleGrantPreview = useMemo(
    () =>
      normalizerRawId.trim()
        ? normalizeGrantId(normalizerAgency, normalizerRawId)
        : "",
    [normalizerAgency, normalizerRawId],
  );

  const orcidDiagnosis = useMemo(
    () => diagnoseOrcidCandidate(orcidProbeInput),
    [orcidProbeInput],
  );

  const displayCreditMatrix = useMemo(
    () => scrubCreditMatrixForBlindReview(summary.creditMatrix, blindReview.enabled),
    [blindReview.enabled, summary.creditMatrix],
  );

  const creditSvgString = useMemo(
    () =>
      renderCreditMatrixSvg(displayCreditMatrix, {
        title: scrub(svgTitle),
        onlyActiveRoles,
        cellSize,
      }),
    [cellSize, displayCreditMatrix, onlyActiveRoles, scrub, svgTitle],
  );

  const creditSvgDataUri = useMemo(
    () =>
      "data:image/svg+xml;charset=utf-8," + encodeURIComponent(creditSvgString),
    [creditSvgString],
  );

  const activeCrossRefCategories = useMemo(
    () =>
      ORDERED_CROSSREF_CATEGORIES.map(
        (cat) => summary.crossRefReport.categories[cat],
      ).filter((item) => item.mentionCount > 0 || item.captionCount > 0),
    [summary.crossRefReport.categories],
  );

  const handleApplyRedactionToInput = useCallback(() => {
    const redacted = scrub(summary.redactedFundingPreview);
    setFundingText(redacted);
    notify("已将基金编号、通讯邮箱与 ORCID 一键替换为双盲安全占位符。");
  }, [notify, scrub, summary.redactedFundingPreview]);

  const handleAppendQuickCreditClause = useCallback(() => {
    const authorClean = quickAuthorName.trim();
    if (!authorClean) {
      notify("请先输入作者姓名或缩写。");
      return;
    }
    const matched = matchCreditRole(quickCreditRole);
    const canonicalRole = matched ? matched.role : quickCreditRole;
    const orcidPart = quickAuthorOrcid.trim()
      ? ` (${quickAuthorOrcid.trim()})`
      : "";
    const degreePart =
      quickDegree !== "unspecified" ? ` (${quickDegree})` : "";
    const clause = `${authorClean}${orcidPart}: ${canonicalRole}${degreePart};`;
    setCreditText((prev) =>
      prev.trim() ? `${prev.trim()}\n${clause}` : clause,
    );
    setQuickAuthorName("");
    setQuickAuthorOrcid("");
    notify(`已追加 ${scrub(authorClean)} 的 ${canonicalRole} 贡献条目。`);
  }, [
    notify,
    quickAuthorName,
    quickAuthorOrcid,
    quickCreditRole,
    quickDegree,
    scrub,
  ]);

  const handleExportFullMarkdown = useCallback(() => {
    const exportMd = scrub(summary.markdownReport);
    downloadText(
      "投稿前稿件门禁与双盲自检报告.md",
      exportMd,
      "text/markdown;charset=utf-8",
    );
    onExportReport?.(exportMd);
    notify("已导出《投稿前稿件门禁与双盲自检报告.md》。");
  }, [notify, onExportReport, scrub, summary.markdownReport]);

  const handleDownloadCreditSvg = useCallback(() => {
    downloadText(
      "NISO-CRediT-Author-Matrix.svg",
      creditSvgString,
      "image/svg+xml;charset=utf-8",
    );
    notify("已下载 NISO 14 角色 CRediT 贡献矩阵 SVG 矢量图。");
  }, [creditSvgString, notify]);

  const leakBadgeMeta = LEAK_SEVERITY_META[summary.fundingAudit.leakSeverity];

  return (
    <section
      className="paper-lookup-glass-panel"
      style={LIQUID_GLASS_CARD_STYLE}
      data-testid="lookup-manuscript-preflight-panel"
      aria-label="投稿前稿件交叉编号、基金双盲脱敏与 ORCID/CRediT 门禁面板"
    >
      {/* Top Collapsible Header Toolbar */}
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon
            name={summary.isAllReady ? "shield" : "warning"}
            size={16}
          />
          <strong>
            投稿前手稿预检与双盲门禁工作台 (Cross-Ref · 基金脱敏 · ORCID/CRediT)
          </strong>

          <span
            className={
              summary.isAllReady
                ? "paper-lookup-badge paper-lookup-badge--oa"
                : "paper-lookup-badge paper-lookup-badge--erratum"
            }
            data-testid="preflight-readiness-score-badge"
          >
            门禁就绪度 {summary.readinessScore} / 100
          </span>

          <span
            className={
              summary.crossRefReport.isValid
                ? "paper-lookup-badge paper-lookup-badge--oa"
                : "paper-lookup-badge paper-lookup-badge--retracted"
            }
            data-testid="preflight-crossref-status-badge"
          >
            {summary.crossRefReport.isValid
              ? "交叉编号 ✓"
              : `编号异常 ${summary.crossRefReport.issues.length}`}
          </span>

          <span
            className={leakBadgeMeta.badgeClass}
            data-testid="preflight-blind-status-badge"
          >
            基金 {summary.fundingAudit.grants.length} 项 · {leakBadgeMeta.label}
          </span>

          <span
            className={
              summary.orcidExtraction.invalid.length > 0
                ? "paper-lookup-badge paper-lookup-badge--retracted"
                : "paper-lookup-badge paper-lookup-badge--source"
            }
            data-testid="preflight-credit-status-badge"
          >
            作者 {summary.creditMatrix.authors.length} 人 · CRediT{" "}
            {summary.creditMatrix.activeRoles.length}/14
            {summary.orcidExtraction.invalid.length > 0
              ? ` · ORCID 校验失败 ${summary.orcidExtraction.invalid.length}`
              : ""}
          </span>
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            className="paper-lookup-action-btn"
            data-testid="preflight-collapse-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <Icon name="chevron" size={12} />
            <span>{expanded ? "收起门禁面板" : "展开投稿预检门禁"}</span>
          </button>

          <button
            type="button"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            data-testid="preflight-export-md-btn"
            onClick={handleExportFullMarkdown}
          >
            <Icon name="download" size={13} />
            <span>导出投稿门禁报告 (.md)</span>
          </button>
        </div>
      </div>

      {localNotice && (
        <div
          role="status"
          style={{
            fontSize: 12,
            color: "var(--system-blue-strong)",
            fontWeight: 560,
          }}
        >
          {localNotice}
        </div>
      )}

      {expanded && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* 3 Sub-Tabs Switcher */}
          <div
            className="paper-lookup-tabs"
            role="tablist"
            aria-label="投稿前手稿预检三维子工作台"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === "crossref"}
              className="paper-lookup-tab"
              data-testid="preflight-tab-crossref"
              onClick={() => setActiveSubTab("crossref")}
            >
              <Icon name="document" size={13} />
              <span>1. 图表/公式/化合物 (1a, 2b) 交叉编号审计</span>
              <span className="paper-lookup-tab-count">
                {summary.crossRefReport.issues.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === "funding"}
              className="paper-lookup-tab"
              data-testid="preflight-tab-funding"
              onClick={() => setActiveSubTab("funding")}
            >
              <Icon name="shield" size={13} />
              <span>2. 八大基金抽取与双盲匿名脱敏预览</span>
              <span className="paper-lookup-tab-count">
                {summary.fundingAudit.grants.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeSubTab === "credit"}
              className="paper-lookup-tab"
              data-testid="preflight-tab-credit"
              onClick={() => setActiveSubTab("credit")}
            >
              <Icon name="grid" size={13} />
              <span>3. ORCID ISO-7064 校验与 14 角色 CRediT 矩阵 SVG</span>
              <span className="paper-lookup-tab-count">
                {summary.creditMatrix.authors.length}
              </span>
            </button>
          </div>

          {/* ================================================================= */}
          {/* SUB-TAB 1: MANUSCRIPT CROSS-REFERENCE & COMPOUND NUMBERING AUDITOR */}
          {/* ================================================================= */}
          {activeSubTab === "crossref" && (
            <div
              data-testid="preflight-pane-crossref"
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
            >
              {/* Sample Preset Buttons */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 12, color: "var(--graphite)", fontWeight: 600 }}>
                  手稿示例预设：
                </span>
                {CROSSREF_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="paper-lookup-action-btn"
                    data-testid={`crossref-preset-${preset.id}`}
                    onClick={() => setManuscriptText(preset.text)}
                  >
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>

              {/* Human-friendly Audit Options */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <label className="paper-lookup-field">
                  <span>正文图表图注要求</span>
                  <select
                    className="paper-lookup-select"
                    aria-label="正文图表图注校验模式"
                    value={mainCaptionMode}
                    onChange={(e) =>
                      setMainCaptionMode(
                        e.target.value as CaptionRequirementMode,
                      )
                    }
                  >
                    <option value="always">严格必含图注 (always)</option>
                    <option value="when_present">出现图注时校验 (when_present)</option>
                    <option value="never">仅查正文引用顺序 (never)</option>
                  </select>
                </label>

                <label className="paper-lookup-field">
                  <span>SI 支撑图表要求</span>
                  <select
                    className="paper-lookup-select"
                    aria-label="支撑材料图表校验模式"
                    value={siCaptionMode}
                    onChange={(e) =>
                      setSiCaptionMode(
                        e.target.value as CaptionRequirementMode,
                      )
                    }
                  >
                    <option value="when_present">含 SI 图注时校验 (默认)</option>
                    <option value="always">强制内联 SI 图注</option>
                    <option value="never">仅查 SI 连续跳号</option>
                  </select>
                </label>

                <label className="paper-lookup-field">
                  <span>公式编号定义要求</span>
                  <select
                    className="paper-lookup-select"
                    aria-label="公式定义校验模式"
                    value={equationCaptionMode}
                    onChange={(e) =>
                      setEquationCaptionMode(
                        e.target.value as CaptionRequirementMode,
                      )
                    }
                  >
                    <option value="when_present">含公式行时校验 (默认)</option>
                    <option value="always">强制匹配编号公式</option>
                    <option value="never">忽略公式定义缺失</option>
                  </select>
                </label>

                <label className="paper-lookup-field">
                  <span>化合物最大编号上限</span>
                  <input
                    type="number"
                    min={10}
                    max={999}
                    className="paper-lookup-inline-filter"
                    style={{ width: 88, height: 31 }}
                    aria-label="粗体化合物最大基数上限"
                    value={maxCompoundNumber}
                    onChange={(e) =>
                      setMaxCompoundNumber(
                        Math.max(10, Math.min(999, Number(e.target.value) || 500)),
                      )
                    }
                  />
                </label>

                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checkUncitedEquations}
                    onChange={(e) => setCheckUncitedEquations(e.target.checked)}
                  />
                  <span>标记未在正文引用的编号公式</span>
                </label>
              </div>

              {/* Manuscript Input */}
              <textarea
                className="paper-lookup-verifier-textarea"
                style={{ minHeight: 118 }}
                aria-label="手稿全文或章节粘贴框"
                placeholder="粘贴 Markdown / LaTeX / 纯文本手稿（自动审计 Figure 1..N、Table 1..N、Scheme 1..N、Figure S1..SN、Equation (1..N) 及粗体化合物 **1a, 2b** 连续性与交叉引用）…"
                value={scrub(manuscriptText)}
                onChange={(e) => setManuscriptText(e.target.value)}
              />

              {/* KPI Strip */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                  gap: 8,
                }}
              >
                <div style={SUB_CARD_STYLE}>
                  <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                    识别手稿语法与总状态
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 680, marginTop: 2 }}>
                    {summary.crossRefReport.detectedFormat.toUpperCase()} ·{" "}
                    {summary.crossRefReport.isValid ? "✅ 连续无跳号" : "🚫 存在编号阻断"}
                  </div>
                </div>

                <div style={SUB_CARD_STYLE}>
                  <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                    正文交叉提及 / 图注定义
                  </div>
                  <div style={{ fontSize: 14, fontWeight: 680, marginTop: 2 }}>
                    {summary.crossRefReport.totalMentions} 次引用 /{" "}
                    {summary.crossRefReport.totalCaptions} 处定义
                  </div>
                </div>

                <div style={SUB_CARD_STYLE}>
                  <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                    粗体化合物编号序列 (1a, 2b)
                  </div>
                  <div
                    style={{ fontSize: 13, fontWeight: 650, marginTop: 2 }}
                    data-testid="crossref-compound-labels"
                  >
                    {summary.compoundLabels.length > 0
                      ? summary.compoundLabels.join(", ")
                      : "未检出粗体化合物标签"}
                  </div>
                </div>
              </div>

              {/* Per-Category Audit Summary Table */}
              {activeCrossRefCategories.length > 0 && (
                <div style={{ ...SUB_CARD_STYLE, overflowX: "auto" }}>
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 650,
                      marginBottom: 6,
                    }}
                  >
                    九类图表 / 公式 / SI / 化合物首引序列矩阵
                  </div>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 12,
                    }}
                    data-testid="crossref-category-table"
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "1px solid rgba(37, 99, 235, 0.16)",
                          textAlign: "left",
                        }}
                      >
                        <th style={{ padding: "5px 8px" }}>编号类别</th>
                        <th style={{ padding: "5px 8px" }}>引用数</th>
                        <th style={{ padding: "5px 8px" }}>图注/定义数</th>
                        <th style={{ padding: "5px 8px" }}>正文首次出现顺序</th>
                        <th style={{ padding: "5px 8px" }}>审计诊断</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeCrossRefCategories.map((cat) => {
                        const hasCatIssue =
                          cat.skippedLabels.length > 0 ||
                          cat.outOfOrderLabels.length > 0 ||
                          cat.uncitedCaptionLabels.length > 0 ||
                          cat.missingCaptionLabels.length > 0;
                        return (
                          <tr
                            key={cat.category}
                            style={{
                              borderBottom: "1px solid rgba(148, 163, 184, 0.18)",
                            }}
                          >
                            <td style={{ padding: "6px 8px", fontWeight: 620 }}>
                              {cat.displayName}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              {cat.mentionCount}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              {cat.category === "compound" ? "—" : cat.captionCount}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              {cat.firstMentionOrder.length > 0
                                ? cat.firstMentionOrder.join(" → ")
                                : "—"}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              {!hasCatIssue ? (
                                <span className="paper-lookup-badge paper-lookup-badge--oa">
                                  ✓ 连续合规
                                </span>
                              ) : (
                                <div
                                  style={{
                                    display: "flex",
                                    flexWrap: "wrap",
                                    gap: 4,
                                  }}
                                >
                                  {cat.skippedLabels.length > 0 && (
                                    <span className="paper-lookup-badge paper-lookup-badge--retracted">
                                      跳号: {cat.skippedLabels.join(", ")}
                                    </span>
                                  )}
                                  {cat.outOfOrderLabels.length > 0 && (
                                    <span className="paper-lookup-badge paper-lookup-badge--erratum">
                                      乱序首引: {cat.outOfOrderLabels.join(", ")}
                                    </span>
                                  )}
                                  {cat.uncitedCaptionLabels.length > 0 && (
                                    <span className="paper-lookup-badge paper-lookup-badge--erratum">
                                      未引用: {cat.uncitedCaptionLabels.join(", ")}
                                    </span>
                                  )}
                                  {cat.missingCaptionLabels.length > 0 && (
                                    <span className="paper-lookup-badge paper-lookup-badge--retracted">
                                      缺图注: {cat.missingCaptionLabels.join(", ")}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Detailed Cross-Ref Issues List */}
              {summary.crossRefReport.issues.length > 0 ? (
                <div
                  style={SUB_CARD_STYLE}
                  data-testid="crossref-issues-list"
                >
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 650,
                      color: "#b91c1c",
                      marginBottom: 6,
                    }}
                  >
                    检出 {summary.crossRefReport.issues.length} 项编号与交叉引用退修隐患
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {summary.crossRefReport.issues.map((issue, idx) => (
                      <div
                        key={`${issue.type}-${issue.category}-${issue.label}-${idx}`}
                        className="paper-lookup-snowball-item"
                        data-testid="crossref-issue-item"
                        data-issue-type={issue.type}
                      >
                        <div className="paper-lookup-hit-top">
                          <div className="paper-lookup-hit-title-group">
                            <span className="paper-lookup-badge paper-lookup-badge--retracted">
                              {CROSSREF_ISSUE_LABELS[issue.type]}
                            </span>
                            <strong>
                              {issue.category.toUpperCase()} [{issue.label}]
                            </strong>
                            {issue.line !== null && (
                              <span className="paper-lookup-badge paper-lookup-badge--page">
                                第 {issue.line} 行
                              </span>
                            )}
                          </div>
                        </div>
                        <div style={{ fontSize: 12, color: "var(--ink)" }}>
                          {scrub(issue.message)}
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                          整改建议：{scrub(issue.suggestion)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    ...SUB_CARD_STYLE,
                    color: "#15803d",
                    fontSize: 12.5,
                    fontWeight: 600,
                  }}
                  data-testid="crossref-zero-issues-banner"
                >
                  ✅ 所有正文图表、SI 支撑图表、公式编号及粗体化合物 (1a, 2b) 均按首次出现顺序严格连续且交叉引用闭环！
                </div>
              )}
            </div>
          )}

          {/* ================================================================= */}
          {/* SUB-TAB 2: 8-AGENCY FUNDING EXTRACTOR & DOUBLE-BLIND REDACTION     */}
          {/* ================================================================= */}
          {activeSubTab === "funding" && (
            <div
              data-testid="preflight-pane-funding"
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
            >
              {/* Presets + Bare Agency Option */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <span style={{ fontSize: 12, color: "var(--graphite)", fontWeight: 600 }}>
                    致谢与基金预设：
                  </span>
                  {FUNDING_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      className="paper-lookup-action-btn"
                      data-testid={`funding-preset-${preset.id}`}
                      onClick={() => setFundingText(preset.text)}
                    >
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>

                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={flagBareAgencyDisclosure}
                    onChange={(e) =>
                      setFlagBareAgencyDisclosure(e.target.checked)
                    }
                  />
                  <span>标记裸露资助机构名称的国别线索</span>
                </label>
              </div>

              {/* Quick Single-Grant Canonical Normalizer */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 650 }}>
                  单条基金号规范化校验器：
                </span>
                <select
                  className="paper-lookup-select"
                  aria-label="基金资助机构选择"
                  value={normalizerAgency}
                  onChange={(e) =>
                    setNormalizerAgency(e.target.value as FundingAgency)
                  }
                >
                  {SUPPORTED_FUNDING_AGENCIES.map((ag) => (
                    <option key={ag} value={ag}>
                      {ag}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  className="paper-lookup-inline-filter"
                  style={{ flex: "1 1 200px", height: 31 }}
                  aria-label="待规范化原始基金编号"
                  value={blindReview.enabled ? "[REDACTED-GRANT]" : normalizerRawId}
                  onChange={(e) => setNormalizerRawId(e.target.value)}
                  placeholder="输入原始基金号（如 CHE 2102405 / 1 R01 GM 132456-01）…"
                />
                <span
                  className="paper-lookup-badge paper-lookup-badge--source"
                  data-testid="funding-single-normalized-id"
                >
                  标准号：{blindReview.enabled ? "[REDACTED-GRANT]" : normalizedSingleGrantPreview || "—"}
                </span>
              </div>

              {/* Side-by-Side Raw Input vs Live Double-Blind Redacted Preview */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 650 }}>
                      待审计致谢 / 基金声明 / 作者附注原文
                    </span>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      data-testid="funding-apply-redaction-btn"
                      onClick={handleApplyRedactionToInput}
                    >
                      <Icon name="shield" size={12} />
                      <span>一键脱敏替换至输入框</span>
                    </button>
                  </div>
                  <textarea
                    className="paper-lookup-verifier-textarea"
                    style={{ minHeight: 124 }}
                    aria-label="基金与致谢原文输入框"
                    value={scrubFundingSensitive(fundingText)}
                    onChange={(e) => setFundingText(e.target.value)}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 650 }}>
                      双盲投稿自动脱敏预览 (Double-Blind Redacted Preview)
                    </span>
                    <span
                      className={leakBadgeMeta.badgeClass}
                      data-testid="funding-risk-score-pill"
                    >
                      风险分 {summary.fundingAudit.blindReviewAudit.riskScore} / 100
                    </span>
                  </div>
                  <pre
                    data-testid="funding-redacted-preview"
                    style={{
                      ...SUB_CARD_STYLE,
                      margin: 0,
                      minHeight: 124,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      fontFamily: "inherit",
                      fontSize: 12,
                      lineHeight: 1.5,
                      color: "var(--ink)",
                    }}
                  >
                    {scrub(summary.redactedFundingPreview)}
                  </pre>
                </div>
              </div>

              {/* 8-Agency Breakdown Strip */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
                data-testid="funding-agency-counts"
              >
                <span style={{ fontSize: 12, fontWeight: 650 }}>
                  八大国际基金覆盖统计：
                </span>
                {SUPPORTED_FUNDING_AGENCIES.map((agency) => {
                  const count = summary.fundingAudit.countsByAgency[agency];
                  return (
                    <span
                      key={agency}
                      className={
                        count > 0
                          ? "paper-lookup-badge paper-lookup-badge--source"
                          : "paper-lookup-badge"
                      }
                      data-agency={agency}
                      data-count={count}
                    >
                      {agency}: {count}
                    </span>
                  );
                })}
              </div>

              {/* Extracted Grants Table */}
              {summary.fundingAudit.grants.length > 0 && (
                <div style={{ ...SUB_CARD_STYLE, overflowX: "auto" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>
                    已抽取并规范化的科研基金项目 ({summary.fundingAudit.grants.length} 项)
                  </div>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 12,
                    }}
                    data-testid="funding-extracted-grants-table"
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "1px solid rgba(37, 99, 235, 0.16)",
                          textAlign: "left",
                        }}
                      >
                        <th style={{ padding: "5px 8px" }}>机构 / 地区</th>
                        <th style={{ padding: "5px 8px" }}>标准基金号</th>
                        <th style={{ padding: "5px 8px" }}>学部 / 专项解码</th>
                        <th style={{ padding: "5px 8px" }}>段落上下文</th>
                        <th style={{ padding: "5px 8px" }}>双盲反查风险</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.fundingAudit.grants.map((grant) => (
                        <tr
                          key={`${grant.agency}-${grant.id}`}
                          style={{
                            borderBottom: "1px solid rgba(148, 163, 184, 0.18)",
                          }}
                        >
                          <td style={{ padding: "6px 8px", fontWeight: 620 }}>
                            {grant.agency} ({grant.region})
                          </td>
                          <td style={{ padding: "6px 8px", fontFamily: "monospace" }}>
                            {blindReview.enabled ? "[REDACTED-GRANT]" : grant.id}
                          </td>
                          <td style={{ padding: "6px 8px" }}>
                            {grant.programOrDivision ?? grant.agencyFullName}
                          </td>
                          <td style={{ padding: "6px 8px" }}>{grant.section}</td>
                          <td style={{ padding: "6px 8px" }}>
                            {grant.piLookupTraceable && (
                              <span className="paper-lookup-badge paper-lookup-badge--retracted">
                                公开库可直接反查 PI
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Double-Blind Anonymity Leak Findings */}
              {summary.fundingAudit.blindReviewAudit.findings.length > 0 && (
                <div
                  style={SUB_CARD_STYLE}
                  data-testid="funding-blind-findings-list"
                >
                  <div
                    style={{
                      fontSize: 12.5,
                      fontWeight: 650,
                      color: "#b91c1c",
                      marginBottom: 6,
                    }}
                  >
                    双盲审稿身份泄露风险清单 (
                    {summary.fundingAudit.blindReviewAudit.findings.length} 处)
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {summary.fundingAudit.blindReviewAudit.findings.map(
                      (finding, idx) => (
                        <div
                          key={`${finding.category}-${finding.startIndex}-${idx}`}
                          className="paper-lookup-snowball-item"
                        >
                          <div className="paper-lookup-hit-top">
                            <div className="paper-lookup-hit-title-group">
                              <span className="paper-lookup-badge paper-lookup-badge--retracted">
                                {LEAK_CATEGORY_LABELS[finding.category]}
                              </span>
                              <span className="paper-lookup-badge paper-lookup-badge--page">
                                严重度: {finding.severity.toUpperCase()} (+
                                {finding.weight})
                              </span>
                            </div>
                          </div>
                          <div style={{ fontSize: 12, color: "var(--ink)" }}>
                            {scrubFundingSensitive(finding.reason)}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                            整改建议：{scrubFundingSensitive(finding.remediation)}
                          </div>
                        </div>
                      ),
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================================================================= */}
          {/* SUB-TAB 3: ORCID ISO-7064 VERIFIER & NISO 14-ROLE CREDIT SVG       */}
          {/* ================================================================= */}
          {activeSubTab === "credit" && (
            <div
              data-testid="preflight-pane-credit"
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
            >
              {/* Interactive Single ORCID ISO-7064 Mod 11-2 Verifier */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <strong style={{ fontSize: 12.5 }}>
                    ORCID ISO-7064 (MOD 11-2) 校验位实时核验器
                  </strong>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => setOrcidProbeInput("0000-0002-1825-0097")}
                    >
                      <span>示例：合法数字校验位 (0097)</span>
                    </button>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => setOrcidProbeInput("0000-0002-1694-233X")}
                    >
                      <span>示例：合法余数10校验位 (233X)</span>
                    </button>
                    <button
                      type="button"
                      className="paper-lookup-action-btn"
                      onClick={() => setOrcidProbeInput("0000-0002-1825-0098")}
                    >
                      <span>示例：录错末位触发纠错 (0098)</span>
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 8,
                  }}
                >
                  <input
                    type="text"
                    className="paper-lookup-inline-filter"
                    style={{ flex: "1 1 240px", height: 32 }}
                    aria-label="ORCID 校验输入框"
                    placeholder="输入 16 位 ORCID、https://orcid.org/... 或前 15 位基数…"
                    value={orcidProbeInput}
                    onChange={(e) => setOrcidProbeInput(e.target.value)}
                  />
                  <span
                    className={
                      orcidDiagnosis.isValid
                        ? "paper-lookup-badge paper-lookup-badge--oa"
                        : "paper-lookup-badge paper-lookup-badge--retracted"
                    }
                    data-testid="orcid-probe-verdict-badge"
                  >
                    {orcidDiagnosis.isValid
                      ? "✅ ISO-7064 校验通过"
                      : "🚫 校验未通过 / 待纠错"}
                  </span>
                </div>

                <div
                  style={{ fontSize: 12, color: "var(--ink)" }}
                  data-testid="orcid-probe-summary"
                >
                  {orcidDiagnosis.summaryZh}
                </div>
              </div>

              {/* CRediT Presets + Quick Structured Author-Role Form */}
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 12, color: "var(--graphite)", fontWeight: 600 }}>
                  CRediT 声明预设：
                </span>
                {CREDIT_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="paper-lookup-action-btn"
                    data-testid={`credit-preset-${preset.id}`}
                    onClick={() => setCreditText(preset.text)}
                  >
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>

              {/* Structured Human-Friendly Quick-Add Form */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "flex-end",
                  gap: 8,
                }}
              >
                <label className="paper-lookup-field">
                  <span>作者姓名</span>
                  <input
                    type="text"
                    className="paper-lookup-inline-filter"
                    style={{ width: 140, height: 31 }}
                    aria-label="新增贡献作者姓名"
                    placeholder="如 Mei Lin"
                    value={quickAuthorName}
                    onChange={(e) => setQuickAuthorName(e.target.value)}
                  />
                </label>

                <label className="paper-lookup-field">
                  <span>作者 ORCID (可选)</span>
                  <input
                    type="text"
                    className="paper-lookup-inline-filter"
                    style={{ width: 175, height: 31 }}
                    aria-label="新增贡献作者 ORCID"
                    placeholder="0000-0002-1825-0097"
                    value={quickAuthorOrcid}
                    onChange={(e) => setQuickAuthorOrcid(e.target.value)}
                  />
                </label>

                <label className="paper-lookup-field">
                  <span>NISO 14 标准角色</span>
                  <select
                    className="paper-lookup-select"
                    aria-label="选择 NISO CRediT 标准角色"
                    value={quickCreditRole}
                    onChange={(e) =>
                      setQuickCreditRole(e.target.value as CreditRole)
                    }
                  >
                    {NISO_CREDIT_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="paper-lookup-field">
                  <span>贡献程度分级</span>
                  <select
                    className="paper-lookup-select"
                    aria-label="选择贡献程度分级"
                    value={quickDegree}
                    onChange={(e) =>
                      setQuickDegree(e.target.value as ContributionDegree)
                    }
                  >
                    <option value="lead">主导 (lead)</option>
                    <option value="equal">同等 (equal)</option>
                    <option value="supporting">辅助 (supporting)</option>
                    <option value="unspecified">未指定 (unspecified)</option>
                  </select>
                </label>

                <button
                  type="button"
                  className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                  data-testid="credit-append-author-btn"
                  onClick={handleAppendQuickCreditClause}
                >
                  <Icon name="plus" size={12} />
                  <span>追加至 CRediT 声明</span>
                </button>
              </div>

              {/* CRediT Statement Textarea */}
              <textarea
                className="paper-lookup-verifier-textarea"
                style={{ minHeight: 96 }}
                aria-label="CRediT 作者贡献声明编辑框"
                value={scrub(creditText)}
                onChange={(e) => setCreditText(e.target.value)}
              />

              {/* SVG Rendering Options & Download */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <label className="paper-lookup-field">
                    <span>矩阵图标题</span>
                    <input
                      type="text"
                      className="paper-lookup-inline-filter"
                      style={{ width: 240, height: 31 }}
                      aria-label="CRediT SVG 矩阵标题"
                      value={svgTitle}
                      onChange={(e) => setSvgTitle(e.target.value)}
                    />
                  </label>

                  <label className="paper-lookup-field">
                    <span>单元格尺寸</span>
                    <select
                      className="paper-lookup-select"
                      aria-label="SVG 矩阵单元格像素尺寸"
                      value={cellSize}
                      onChange={(e) =>
                        setCellSize(Number(e.target.value) || 30)
                      }
                    >
                      <option value={24}>紧凑 (24 px)</option>
                      <option value={30}>标准出版级 (30 px)</option>
                      <option value={36}>高清宽幅 (36 px)</option>
                    </select>
                  </label>

                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={onlyActiveRoles}
                      onChange={(e) => setOnlyActiveRoles(e.target.checked)}
                    />
                    <span>仅显示已分配角色列</span>
                  </label>
                </div>

                <button
                  type="button"
                  className="paper-lookup-action-btn"
                  data-testid="credit-download-svg-btn"
                  onClick={handleDownloadCreditSvg}
                >
                  <Icon name="download" size={12} />
                  <span>下载 CRediT 矩阵 (.svg)</span>
                </button>
              </div>

              {/* Safe SVG Rendering via <img src="data:image/svg+xml;charset=utf-8,..." /> */}
              <div
                style={{
                  ...SUB_CARD_STYLE,
                  overflowX: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <img
                  alt={scrub(svgTitle)}
                  data-testid="preflight-credit-matrix-svg-img"
                  src={creditSvgDataUri}
                  style={{
                    maxWidth: "100%",
                    height: "auto",
                    display: "block",
                    borderRadius: 8,
                  }}
                />
              </div>

              {/* Per-Author ORCID & CRediT Role Table */}
              {displayCreditMatrix.entries.length > 0 && (
                <div style={{ ...SUB_CARD_STYLE, overflowX: "auto" }}>
                  <div style={{ fontSize: 12.5, fontWeight: 650, marginBottom: 6 }}>
                    作者 ORCID 校验与 NISO 14 角色核定明细
                  </div>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 12,
                    }}
                    data-testid="credit-author-entries-table"
                  >
                    <thead>
                      <tr
                        style={{
                          borderBottom: "1px solid rgba(37, 99, 235, 0.16)",
                          textAlign: "left",
                        }}
                      >
                        <th style={{ padding: "5px 8px" }}>作者</th>
                        <th style={{ padding: "5px 8px" }}>ORCID ISO-7064 状态</th>
                        <th style={{ padding: "5px 8px" }}>已分配 NISO CRediT 角色</th>
                        <th style={{ padding: "5px 8px" }}>角色数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {displayCreditMatrix.entries.map((entry) => {
                        const badDiag = entry.invalidOrcid
                          ? diagnoseOrcidCandidate(entry.invalidOrcid)
                          : null;
                        return (
                          <tr
                            key={entry.author}
                            style={{
                              borderBottom: "1px solid rgba(148, 163, 184, 0.18)",
                            }}
                          >
                            <td style={{ padding: "6px 8px", fontWeight: 620 }}>
                              {entry.author}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              {entry.orcid && (
                                <span className="paper-lookup-badge paper-lookup-badge--oa">
                                  ✓ {entry.orcid}
                                </span>
                              )}
                              {entry.invalidOrcid && (
                                <span
                                  className="paper-lookup-badge paper-lookup-badge--retracted"
                                  data-testid="credit-invalid-orcid-badge"
                                  title={badDiag?.summaryZh}
                                >
                                  🚫 校验失败: {blindReview.enabled ? "[已脱敏]" : entry.invalidOrcid}
                                  {!blindReview.enabled &&
                                  badDiag?.expectedCheckChar
                                    ? ` (应为 ${badDiag.expectedCheckChar})`
                                    : ""}
                                </span>
                              )}
                              {!entry.orcid && !entry.invalidOrcid && (
                                <span className="paper-lookup-badge">
                                  未附 ORCID
                                </span>
                              )}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              <div
                                style={{
                                  display: "flex",
                                  flexWrap: "wrap",
                                  gap: 4,
                                }}
                              >
                                {entry.roles.map((role) => {
                                  const deg = entry.degrees[role];
                                  return (
                                    <span
                                      key={role}
                                      className="paper-lookup-badge paper-lookup-badge--source"
                                    >
                                      {role}
                                      {deg && deg !== "unspecified"
                                        ? ` (${deg})`
                                        : ""}
                                    </span>
                                  );
                                })}
                              </div>
                            </td>
                            <td style={{ padding: "6px 8px", fontWeight: 620 }}>
                              {entry.roleCount} / 14
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {summary.creditMatrix.unrecognizedTokens.length > 0 && (
                <div
                  className="paper-lookup-inline-error"
                  data-testid="credit-unrecognized-tokens-alert"
                >
                  <strong>⚠️ 非标准角色词条提示：</strong>{" "}
                  以下贡献描述不在 ANSI/NISO Z39.104-2022 的 14 项标准 CRediT 角色内：
                  {summary.creditMatrix.unrecognizedTokens
                    .map((tok) => `「${scrub(tok)}」`)
                    .join("、")}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
