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
  parseBlindReviewTerms,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type { CompoundSpectralFingerprint } from "../../shared/literature/advancedLookupContracts";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import {
  extractSpectralFingerprintsFromTexts,
  type SpectralFingerprintSourceInput,
} from "../../shared/literature/siSpectrumFingerprints";
import {
  DEFAULT_HRMS_MAX_PPM_TOLERANCE,
  auditPreSubmissionSiCompliance,
  formatExactMass,
  formatPpmValue,
  toComplianceCitedPapers,
  type ComplianceCitedPaperInput,
  type CompoundComplianceDiagnostic,
  type PreSubmissionSiComplianceReport,
  type SiComplianceCheckResult,
  type SiComplianceCheckStatus,
  type SiComplianceGateId,
  type SiComplianceVerdict,
} from "../../shared/literature/siSubmissionCompliance";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { downloadText } from "../utils/download";

const GATE_SHORT_LABELS: Readonly<Record<SiComplianceGateId, string>> = {
  nmr_completeness: "¹H/¹³C NMR",
  hrms_5ppm_accuracy: "HRMS ≤5ppm",
  zero_retracted_citations: "零撤稿引文",
  chromatography_purity_ee: "色谱与%ee",
  double_blind_anonymity: "双盲零泄密",
};

const CHECK_STATUS_META: Readonly<
  Record<
    SiComplianceCheckStatus,
    { readonly label: string; readonly badgeClass: string }
  >
> = {
  pass: {
    label: "✅ 通过",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  warning: {
    label: "⚠️ 待完善",
    badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
  },
  fail: {
    label: "🚫 红线阻断",
    badgeClass: "paper-lookup-badge paper-lookup-badge--retracted",
  },
  not_applicable: {
    label: "➖ 未涉及",
    badgeClass: "paper-lookup-badge",
  },
};

const VERDICT_BADGE_META: Readonly<
  Record<
    SiComplianceVerdict,
    { readonly label: string; readonly badgeClass: string }
  >
> = {
  ready_to_submit: {
    label: "✅ 满足投稿规范",
    badgeClass: "paper-lookup-badge paper-lookup-badge--oa",
  },
  minor_revisions_needed: {
    label: "⚠️ 需补充细节修订",
    badgeClass: "paper-lookup-badge paper-lookup-badge--erratum",
  },
  critical_blockers: {
    label: "🚫 存在红线阻断项",
    badgeClass: "paper-lookup-badge paper-lookup-badge--retracted",
  },
};

const LIQUID_GLASS_CARD_STYLE: CSSProperties = {
  borderRadius: 14,
  border: "1px solid color-mix(in srgb, var(--system-blue) 22%, var(--line))",
  background:
    "linear-gradient(180deg, color-mix(in srgb, rgba(255, 255, 255, 0.84) 76%, var(--surface)) 0%, color-mix(in srgb, var(--surface) 90%, var(--system-blue-soft)) 100%)",
  backdropFilter: "blur(18px) saturate(148%)",
  WebkitBackdropFilter: "blur(18px) saturate(148%)",
  boxShadow:
    "0 10px 26px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.62)",
};

export interface ComplianceRadarAxisPoint {
  readonly id: SiComplianceGateId;
  readonly label: string;
  readonly status: SiComplianceCheckStatus;
  readonly scorePercent: number;
  readonly outerX: number;
  readonly outerY: number;
  readonly valueX: number;
  readonly valueY: number;
  readonly labelX: number;
  readonly labelY: number;
}

export interface ComplianceRadarSvgGeometry {
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
  readonly outerRadius: number;
  readonly gridPolygons: readonly string[];
  readonly valuePolygon: string;
  readonly axes: readonly ComplianceRadarAxisPoint[];
}

export function buildComplianceRadarSvgGeometry(
  checks: readonly SiComplianceCheckResult[],
): ComplianceRadarSvgGeometry {
  const width = 236;
  const height = 196;
  const cx = 118;
  const cy = 100;
  const outerRadius = 60;
  const labelRadius = 80;
  const count = Math.max(1, checks.length);

  const ringFactors = [0.35, 0.68, 1.0];
  const gridPolygons = ringFactors.map((factor) => {
    const pts: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
      const x = (cx + outerRadius * factor * Math.cos(angle)).toFixed(2);
      const y = (cy + outerRadius * factor * Math.sin(angle)).toFixed(2);
      pts.push(`${x},${y}`);
    }
    return pts.join(" ");
  });

  const axes: ComplianceRadarAxisPoint[] = checks.map((check, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const effectiveRatio =
      check.status === "not_applicable"
        ? 1
        : Math.max(0.12, Math.min(1, check.scorePercent / 100));

    return {
      id: check.id,
      label: GATE_SHORT_LABELS[check.id] ?? check.label,
      status: check.status,
      scorePercent: check.scorePercent,
      outerX: Number((cx + outerRadius * cos).toFixed(2)),
      outerY: Number((cy + outerRadius * sin).toFixed(2)),
      valueX: Number((cx + outerRadius * effectiveRatio * cos).toFixed(2)),
      valueY: Number((cy + outerRadius * effectiveRatio * sin).toFixed(2)),
      labelX: Number((cx + labelRadius * cos).toFixed(2)),
      labelY: Number((cy + labelRadius * sin).toFixed(2)),
    };
  });

  const valuePolygon = axes.map((a) => `${a.valueX},${a.valueY}`).join(" ");

  return {
    width,
    height,
    cx,
    cy,
    outerRadius,
    gridPolygons,
    valuePolygon,
    axes,
  };
}

function renderCompoundNmrPill(diag: CompoundComplianceDiagnostic) {
  if (diag.nmrStatus === "pass") {
    return (
      <span
        className="paper-lookup-badge paper-lookup-badge--oa"
        data-testid="paper-lookup-compound-nmr-pill"
        data-status="pass"
      >
        NMR: ¹H ({diag.h1ShiftCount}峰) + ¹³C ({diag.c13ShiftCount}峰) ✓
      </span>
    );
  }
  if (diag.nmrStatus === "warning") {
    const shortReason = !diag.hasC13Nmr
      ? "缺 ¹³C NMR"
      : !diag.hasH1Nmr
        ? "缺 ¹H NMR"
        : !diag.hasH1Frequency
          ? "¹H 缺 MHz 频率"
          : !diag.hasH1Solvent
            ? "¹H 缺氘代溶剂"
            : "¹H 缺积分";
    return (
      <span
        className="paper-lookup-badge paper-lookup-badge--erratum"
        data-testid="paper-lookup-compound-nmr-pill"
        data-status="warning"
        title={diag.nmrIssues.join("；")}
      >
        NMR: {shortReason} ⚠️
      </span>
    );
  }
  return (
    <span
      className="paper-lookup-badge paper-lookup-badge--retracted"
      data-testid="paper-lookup-compound-nmr-pill"
      data-status="fail"
      title={diag.nmrIssues.join("；")}
    >
      NMR: 缺 ¹H / ¹³C 谱图 🚫
    </span>
  );
}

function renderCompoundHrmsPill(diag: CompoundComplianceDiagnostic) {
  const tolText = formatPpmValue(diag.hrmsTolerancePpm);
  if (diag.hrmsStatus === "pass" && diag.absPpmError !== undefined) {
    return (
      <span
        className="paper-lookup-badge paper-lookup-badge--oa"
        data-testid="paper-lookup-compound-hrms-pill"
        data-status="pass"
        title={`calcd ${formatExactMass(diag.calcMz)}, found ${formatExactMass(diag.foundMz)}`}
      >
        HRMS: Δ {formatPpmValue(diag.absPpmError)} ppm ≤ {tolText} ppm ✓
      </span>
    );
  }
  if (diag.hrmsStatus === "fail" && diag.absPpmError !== undefined) {
    return (
      <span
        className="paper-lookup-badge paper-lookup-badge--retracted"
        data-testid="paper-lookup-compound-hrms-pill"
        data-status="fail"
        title={diag.hrmsIssue}
      >
        HRMS: Δ {formatPpmValue(diag.absPpmError)} ppm &gt; {tolText} ppm (calcd{" "}
        {formatExactMass(diag.calcMz)} / found {formatExactMass(diag.foundMz)}) 🚫
      </span>
    );
  }
  return (
    <span
      className="paper-lookup-badge paper-lookup-badge--erratum"
      data-testid="paper-lookup-compound-hrms-pill"
      data-status="warning"
      title={diag.hrmsIssue}
    >
      HRMS: 缺少精确质量 ⚠️
    </span>
  );
}

function renderCompoundChromPill(diag: CompoundComplianceDiagnostic) {
  if (diag.chromatographyStatus === "not_applicable") {
    return null;
  }
  if (diag.chromatographyStatus === "pass") {
    return (
      <span
        className="paper-lookup-badge paper-lookup-badge--source"
        data-testid="paper-lookup-compound-chrom-pill"
        data-status="pass"
      >
        HPLC/GC: tR {diag.retentionTimeMin} min
        {diag.eePercent !== undefined ? ` · ${diag.eePercent}% ee` : ""}
        {diag.wavelengthNm !== undefined ? ` · ${diag.wavelengthNm} nm` : ""} ✓
      </span>
    );
  }
  return (
    <span
      className="paper-lookup-badge paper-lookup-badge--erratum"
      data-testid="paper-lookup-compound-chrom-pill"
      data-status="warning"
      title={diag.chromatographyIssues.join("；")}
    >
      HPLC/GC: {diag.chromatographyIssues[0] ?? "待补全 % ee / 波长"} ⚠️
    </span>
  );
}

export interface LookupConflictAndCompliancePanelProps {
  readonly fingerprints?: readonly CompoundSpectralFingerprint[];
  readonly sources?: ReadonlyArray<SpectralFingerprintSourceInput>;
  readonly citedPapers?: readonly ComplianceCitedPaperInput[];
  readonly lookupPapers?: readonly PublicLookupPaperItem[];
  readonly manuscriptSnippets?: readonly string[];
  readonly hrmsMaxPpmTolerance?: number;
  readonly checkDoubleBlindTerms?: readonly string[];
  readonly conflictSummaryMarkdown?: string;
  readonly onExportReport?: (report: PreSubmissionSiComplianceReport) => void;
  readonly onFeedback?: (message: string) => void;
}

export function LookupConflictAndCompliancePanel({
  fingerprints,
  sources,
  citedPapers,
  lookupPapers,
  manuscriptSnippets,
  hrmsMaxPpmTolerance,
  checkDoubleBlindTerms,
  conflictSummaryMarkdown,
  onExportReport,
  onFeedback,
}: LookupConflictAndCompliancePanelProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = useCallback(
    (value: string) => (blindReview.enabled ? anonymizeText(value) : value),
    [blindReview.enabled],
  );

  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [customManuscriptInput, setCustomManuscriptInput] =
    useState<string>("");
  const [customSiText, setCustomSiText] = useState<string>("");
  const [customBlindTermsInput, setCustomBlindTermsInput] =
    useState<string>("");
  const [toleranceInput, setToleranceInput] = useState<number>(
    hrmsMaxPpmTolerance ?? DEFAULT_HRMS_MAX_PPM_TOLERANCE,
  );
  const [localNotice, setLocalNotice] = useState<string>("");

  const effectiveTolerance =
    typeof hrmsMaxPpmTolerance === "number" &&
    Number.isFinite(hrmsMaxPpmTolerance) &&
    hrmsMaxPpmTolerance > 0
      ? drawerOpen
        ? toleranceInput
        : hrmsMaxPpmTolerance
      : toleranceInput;

  const notify = useCallback(
    (msg: string) => {
      setLocalNotice(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  const effectiveFingerprints = useMemo<CompoundSpectralFingerprint[]>(() => {
    const list: CompoundSpectralFingerprint[] = [];
    const seen = new Set<string>();

    for (const fp of fingerprints ?? []) {
      if (!seen.has(fp.id)) {
        seen.add(fp.id);
        list.push(fp);
      }
    }

    const extraSources: SpectralFingerprintSourceInput[] = [];
    if (customSiText.trim()) {
      extraSources.push({
        sourceRef: "[手动粘贴 SI 自检]",
        paperTitle: "待投稿补充材料 SI 表征草稿",
        text: customSiText.trim(),
      });
    }
    for (const src of sources ?? []) {
      if (src.text?.trim()) {
        extraSources.push(src);
      }
    }

    if (extraSources.length > 0) {
      const extracted = extractSpectralFingerprintsFromTexts(extraSources);
      for (const fp of extracted) {
        if (!seen.has(fp.id)) {
          seen.add(fp.id);
          list.push(fp);
        }
      }
    }

    return list;
  }, [customSiText, fingerprints, sources]);

  const effectiveCitedPapers = useMemo<ComplianceCitedPaperInput[]>(() => {
    const merged: ComplianceCitedPaperInput[] = [];
    const seen = new Set<string>();

    const pushPaper = (paper: ComplianceCitedPaperInput) => {
      const key = `${(paper.doi ?? "").trim().toLowerCase()}::${paper.title.trim().toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(paper);
    };

    for (const p of citedPapers ?? []) {
      pushPaper(p);
    }
    if (lookupPapers && lookupPapers.length > 0) {
      for (const p of toComplianceCitedPapers(lookupPapers)) {
        pushPaper(p);
      }
    }
    return merged;
  }, [citedPapers, lookupPapers]);

  const effectiveSnippets = useMemo<string[]>(() => {
    const list = [...(manuscriptSnippets ?? [])];
    if (customManuscriptInput.trim()) {
      list.push(customManuscriptInput.trim());
    }
    return list;
  }, [customManuscriptInput, manuscriptSnippets]);

  const effectiveBlindTerms = useMemo<string[]>(() => {
    const parsedExtra = parseBlindReviewTerms(customBlindTermsInput);
    const combined = [
      ...(checkDoubleBlindTerms ?? []),
      ...blindReview.customTerms,
      ...parsedExtra,
    ];
    return [...new Set(combined.map((t) => t.trim()).filter(Boolean))];
  }, [blindReview.customTerms, checkDoubleBlindTerms, customBlindTermsInput]);

  const report = useMemo<PreSubmissionSiComplianceReport>(
    () =>
      auditPreSubmissionSiCompliance({
        fingerprints: effectiveFingerprints,
        citedPapers: effectiveCitedPapers,
        manuscriptSnippets: effectiveSnippets,
        hrmsMaxPpmTolerance: effectiveTolerance,
        checkDoubleBlindTerms: effectiveBlindTerms,
      }),
    [
      effectiveBlindTerms,
      effectiveCitedPapers,
      effectiveFingerprints,
      effectiveSnippets,
      effectiveTolerance,
    ],
  );

  const radarGeometry = useMemo(
    () => buildComplianceRadarSvgGeometry(report.checks),
    [report.checks],
  );

  const handleExportComplianceMarkdown = useCallback(() => {
    downloadText(
      "投稿前SI与引文合规自检报告.md",
      report.complianceReportMarkdown,
      "text/markdown;charset=utf-8",
    );
    onExportReport?.(report);
    notify("已导出《投稿前SI与引文合规自检报告.md》。");
  }, [notify, onExportReport, report]);

  const verdictBadge = VERDICT_BADGE_META[report.verdict];
  const scoreBadgeClass =
    report.verdict === "ready_to_submit"
      ? "paper-lookup-badge paper-lookup-badge--oa"
      : report.verdict === "minor_revisions_needed"
        ? "paper-lookup-badge paper-lookup-badge--erratum"
        : "paper-lookup-badge paper-lookup-badge--retracted";

  const radarStrokeColor =
    report.verdict === "ready_to_submit"
      ? "var(--signal-green, #15803d)"
      : report.verdict === "minor_revisions_needed"
        ? "#d97706"
        : "#dc2626";

  return (
    <section
      className="paper-lookup-glass-panel"
      style={LIQUID_GLASS_CARD_STYLE}
      data-testid="paper-lookup-compliance-radar-card"
      aria-label="投稿前 SI 谱学与引文合规自检雷达面板"
    >
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon
            name={report.verdict === "ready_to_submit" ? "check" : "warning"}
            size={16}
          />
          <strong>
            投稿前 SI 谱学与引文合规自检雷达 (ACS / RSC / Wiley / Nature)
          </strong>
          <span
            className={scoreBadgeClass}
            data-testid="paper-lookup-compliance-score-badge"
          >
            就绪度 {report.readinessScore} / 100
          </span>
          <span
            className={verdictBadge.badgeClass}
            data-testid="paper-lookup-compliance-verdict-badge"
            data-verdict={report.verdict}
          >
            {verdictBadge.label}
          </span>
          <span className="paper-lookup-badge paper-lookup-badge--source">
            化合物 {report.compoundDiagnostics.length} 个 · 引文{" "}
            {effectiveCitedPapers.length} 篇 (DOI {report.doiCoveragePercent}%)
          </span>
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            className="paper-lookup-action-btn"
            data-testid="paper-lookup-compliance-toggle-drawer"
            onClick={() => setDrawerOpen((prev) => !prev)}
          >
            <Icon name="compose" size={12} />
            <span>
              {drawerOpen ? "收起自检输入与阈值设置" : "粘贴 SI / 双盲稿件自检"}
            </span>
          </button>

          <button
            type="button"
            data-testid="paper-lookup-export-compliance-md"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            onClick={handleExportComplianceMarkdown}
          >
            <Icon name="document" size={13} />
            <span>导出投稿前合规自检报告 (.md)</span>
          </button>
        </div>
      </div>

      {drawerOpen && (
        <div
          className="paper-lookup-trace-step"
          style={{ display: "flex", flexDirection: "column", gap: 8 }}
          aria-label="合规自检交互配置区"
        >
          <div className="paper-lookup-scope-row">
            <label className="paper-lookup-field">
              <span>HRMS 质量容差上限 (ppm)</span>
              <select
                className="paper-lookup-select"
                aria-label="HRMS 最大允许 ppm 误差阈值"
                value={effectiveTolerance}
                onChange={(e) =>
                  setToleranceInput(
                    Number(e.target.value) || DEFAULT_HRMS_MAX_PPM_TOLERANCE,
                  )
                }
              >
                <option value={3}>≤ 3.0 ppm (严苛高分辨内标)</option>
                <option value={5}>
                  ≤ 5.0 ppm (JACS / Angew. / Org. Lett. 标准)
                </option>
                <option value={10}>≤ 10.0 ppm (常规初筛宽容阈值)</option>
              </select>
            </label>

            <input
              type="text"
              className="paper-lookup-inline-filter"
              style={{ flex: "1 1 240px", height: 31 }}
              aria-label="双盲审稿自定义敏感词"
              placeholder="双盲自检自定义词（导师/作者姓名、课题号，逗号分隔）…"
              value={customBlindTermsInput}
              onChange={(e) => setCustomBlindTermsInput(e.target.value)}
            />
          </div>

          <textarea
            className="paper-lookup-verifier-textarea"
            style={{ minHeight: 68 }}
            aria-label="待投稿 SI 谱学表征草稿粘贴框"
            placeholder="粘贴待投稿 SI 化合物表征草稿（如 Product 3a: 1H NMR (400 MHz, CDCl3)... 13C NMR... HRMS calcd 250.1234, found 250.1240... HPLC tR = 8.4 min, 99% ee）…"
            value={customSiText}
            onChange={(e) => setCustomSiText(e.target.value)}
          />

          <textarea
            className="paper-lookup-verifier-textarea"
            style={{ minHeight: 62 }}
            aria-label="双盲审稿正文与致谢片段粘贴框"
            placeholder="粘贴正文 / 致谢 / 页眉片段进行双盲身份泄露扫描（自动检测 University / Institute / Grant No. / 基金 / 大学 / 课题组）…"
            value={customManuscriptInput}
            onChange={(e) => setCustomManuscriptInput(e.target.value)}
          />
        </div>
      )}

      {localNotice && (
        <div
          style={{
            fontSize: 12,
            color: "var(--system-blue-strong)",
            fontWeight: 560,
          }}
          role="status"
        >
          {localNotice}
        </div>
      )}

      {report.retractedCitationCount > 0 && (
        <div
          className="paper-lookup-inline-error"
          data-testid="paper-lookup-compliance-retracted-alert"
          role="alert"
        >
          <strong>
            🔴 投稿红线警报：参考文献列表中检出 {report.retractedCitationCount}{" "}
            篇已撤稿论文 (Retracted)！
          </strong>{" "}
          {report.retractedCitations
            .map(
              (r) =>
                `[Ref #${r.index + 1}]《${scrub(r.title)}》${r.doi ? ` (${r.doi})` : ""}`,
            )
            .join("；")}
        </div>
      )}

      {/* 5-Axis Radar + 5-Gate Pre-Submission Compliance Checklist */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(220px, 244px) minmax(0, 1fr)",
          gap: 12,
          alignItems: "start",
        }}
      >
        <div
          className="paper-lookup-trace-step"
          style={{ alignItems: "center", justifyContent: "center" }}
        >
          <span className="paper-lookup-trace-step-num">
            五维投稿合规雷达图
          </span>
          <svg
            width={radarGeometry.width}
            height={radarGeometry.height}
            viewBox={`0 0 ${radarGeometry.width} ${radarGeometry.height}`}
            data-testid="paper-lookup-compliance-radar-svg"
            role="img"
            aria-label={`五维投稿前合规就绪度雷达图，当前得分 ${report.readinessScore} 分`}
          >
            {radarGeometry.gridPolygons.map((pts, idx) => (
              <polygon
                key={idx}
                points={pts}
                fill="none"
                stroke="var(--line-strong, rgba(148, 163, 184, 0.45))"
                strokeWidth={1}
                strokeDasharray={idx < 2 ? "2 2" : undefined}
              />
            ))}
            {radarGeometry.axes.map((axis) => (
              <line
                key={axis.id}
                x1={radarGeometry.cx}
                y1={radarGeometry.cy}
                x2={axis.outerX}
                y2={axis.outerY}
                stroke="var(--line, rgba(148, 163, 184, 0.35))"
                strokeWidth={1}
              />
            ))}
            <polygon
              points={radarGeometry.valuePolygon}
              fill={radarStrokeColor}
              fillOpacity={0.18}
              stroke={radarStrokeColor}
              strokeWidth={2}
            />
            {radarGeometry.axes.map((axis) => (
              <g key={`node-${axis.id}`}>
                <circle
                  cx={axis.valueX}
                  cy={axis.valueY}
                  r={3.5}
                  fill={
                    axis.status === "fail"
                      ? "#dc2626"
                      : axis.status === "warning"
                        ? "#d97706"
                        : axis.status === "pass"
                          ? "#16a34a"
                          : "#64748b"
                  }
                />
                <text
                  x={axis.labelX}
                  y={axis.labelY}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={10.5}
                  fontWeight={600}
                  fill="currentColor"
                >
                  {axis.label}
                </text>
              </g>
            ))}
          </svg>
          <div
            style={{
              fontSize: 11.5,
              color: "var(--graphite)",
              textAlign: "center",
            }}
          >
            HRMS 阈值 ≤ {formatPpmValue(report.hrmsMaxPpmTolerance)} ppm · 引文
            DOI 覆盖 {report.doiCoveragePercent}%
          </div>
        </div>

        <div
          className="paper-lookup-hit-list"
          data-testid="paper-lookup-compliance-gate-list"
          aria-label="五项期刊投稿合规门禁清单"
        >
          {report.checks.map((check) => {
            const statusMeta = CHECK_STATUS_META[check.status];
            return (
              <div
                key={check.id}
                className="paper-lookup-snowball-item"
                data-testid={`paper-lookup-compliance-gate-${check.id}`}
                data-status={check.status}
              >
                <div className="paper-lookup-hit-top">
                  <div className="paper-lookup-hit-title-group">
                    <span className={statusMeta.badgeClass}>
                      {statusMeta.label}
                    </span>
                    <strong>{check.label}</strong>
                    <span className="paper-lookup-badge paper-lookup-badge--page">
                      {check.guidelineRef}
                    </span>
                  </div>
                  {check.status !== "not_applicable" && (
                    <span className="paper-lookup-badge paper-lookup-badge--source">
                      得分 {check.scorePercent}%
                    </span>
                  )}
                </div>

                <div style={{ fontSize: 12, color: "var(--ink)" }}>
                  {scrub(check.summary)}
                </div>

                {check.findings.length > 0 && (
                  <ul
                    className="paper-lookup-verifier-issues"
                    style={{
                      color:
                        check.status === "fail" ? "#b91c1c" : "#b45309",
                    }}
                  >
                    {check.findings.slice(0, 6).map((finding, fIdx) => (
                      <li key={fIdx}>
                        {check.id === "double_blind_anonymity"
                          ? finding
                          : scrub(finding)}
                      </li>
                    ))}
                  </ul>
                )}

                {check.remediation &&
                  (check.status === "fail" || check.status === "warning") && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--graphite)",
                      }}
                    >
                      整改建议：{check.remediation}
                    </div>
                  )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Per-Compound HRMS 5-ppm & NMR Status Pills */}
      <div
        className="paper-lookup-trace-step"
        data-testid="paper-lookup-compliance-compounds"
        aria-label="逐化合物 HRMS 5-ppm 与 NMR 表征状态列表"
      >
        <div className="paper-lookup-matrix-toolbar">
          <div className="paper-lookup-hit-title-group">
            <Icon name="spectrum" size={14} />
            <span className="paper-lookup-trace-step-num">
              逐化合物 HRMS (≤ {formatPpmValue(report.hrmsMaxPpmTolerance)} ppm)
              与 ¹H / ¹³C NMR 核验胶囊 ({report.compoundDiagnostics.length})
            </span>
          </div>
        </div>

        {report.compoundDiagnostics.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--graphite)" }}>
            暂未载入 SI 化合物谱学指纹；导入含 Experimental / SI 表征的文献或点击右上角「粘贴
            SI / 双盲稿件自检」即可逐化合物生成 HRMS 5-ppm 与核磁完整度胶囊。
          </div>
        ) : (
          <div className="paper-lookup-hit-list">
            {report.compoundDiagnostics.map((diag) => (
              <div
                key={diag.fingerprintId}
                className="paper-lookup-snowball-item"
                data-testid="paper-lookup-compliance-compound-row"
              >
                <div className="paper-lookup-hit-top">
                  <div className="paper-lookup-hit-title-group">
                    <strong>{scrub(diag.compoundName)}</strong>
                    <span className="paper-lookup-badge paper-lookup-badge--page">
                      {diag.sourceRef}
                    </span>
                    <small style={{ color: "var(--graphite)" }}>
                      {scrub(diag.paperTitle)}
                    </small>
                  </div>

                  <div className="paper-lookup-chips-row">
                    {renderCompoundNmrPill(diag)}
                    {renderCompoundHrmsPill(diag)}
                    {renderCompoundChromPill(diag)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {conflictSummaryMarkdown && conflictSummaryMarkdown.trim() && (
        <div
          className="paper-lookup-ai-card"
          data-testid="paper-lookup-cross-paper-conflict-summary"
          aria-label="跨文献证据一致性与机理分歧摘要"
        >
          <div className="paper-lookup-ai-card-header">
            <div className="paper-lookup-hit-title-group">
              <Icon name="spark" size={14} />
              <strong>跨文献实验结论与机理分歧雷达摘要</strong>
            </div>
          </div>
          <MarkdownText text={scrub(conflictSummaryMarkdown)} />
        </div>
      )}
    </section>
  );
}

export const LookupComplianceRadarCard = LookupConflictAndCompliancePanel;
