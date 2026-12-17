import { useMemo, useState } from "react";
import { Icon } from "../../../renderer/components/Icon";
import type {
  CompoundSpectralFingerprint,
  MeasuredPeakComparisonInput,
  SpectrumFingerprintMatchReport,
} from "../../../shared/literature/advancedLookupContracts";
import {
  extractSpectralFingerprintsFromTexts,
  matchFingerprintAgainstMeasuredPeaks,
} from "../../../shared/literature/siSpectrumFingerprints";

export interface LiteratureFingerprintPanelProps {
  readonly fingerprints: readonly CompoundSpectralFingerprint[];
  readonly measuredPeaks: readonly MeasuredPeakComparisonInput[];
  readonly sourceSummary?: string;
  readonly onDismiss: () => void;
  readonly activeSampleName?: string;
  readonly onAppendFingerprints?: (
    added: readonly CompoundSpectralFingerprint[],
    sourceLabel: string,
  ) => void;
  readonly onClearFingerprints?: () => void;
}

const EXAMPLE_SI_SNIPPET = [
  "Diphenylmethanol (Benzhydrol, Product 3a)",
  "1H NMR (400 MHz, CDCl3) δ 7.38 (d, J = 7.4 Hz, 4H), 7.33 (t, J = 7.3 Hz, 4H), 7.26 (t, J = 7.1 Hz, 2H), 5.84 (s, 1H), 2.22 (s, 1H).",
  "13C NMR (101 MHz, CDCl3) δ 143.8, 128.5, 127.6, 126.6, 76.3.",
  "HRMS (ESI-TOF) m/z: [M - OH]+ calcd for C13H11 167.0855; found 167.0858.",
  "HPLC (C18 column, MeCN/H2O, UV 254 nm): tR = 2.00 min (99.4% ee).",
  "",
  "Benzophenone (Substrate 1a)",
  "1H NMR (400 MHz, CDCl3) δ 7.81 (d, J = 7.6 Hz, 4H), 7.59 (t, J = 7.4 Hz, 2H), 7.48 (t, J = 7.6 Hz, 4H).",
  "13C NMR (101 MHz, CDCl3) δ 196.8, 137.6, 132.4, 130.1, 128.3.",
  "HRMS (ESI-TOF) m/z: [M + H]+ calcd for C13H11O 183.0804; found 183.0807.",
  "IR (ATR): νmax = 1656, 1597, 1276 cm-1.",
  "HPLC (C18 column, MeCN/H2O, UV 254 nm): tR = 2.98 min.",
].join("\n");

function formatUnitDisplay(unit: MeasuredPeakComparisonInput["unit"]): string {
  switch (unit) {
    case "min":
      return "tR (min)";
    case "ppm":
      return "δ (ppm)";
    case "m/z":
      return "m/z";
    case "cm-1":
      return "ν (cm⁻¹)";
  }
}

function formatResidualHeader(unit: MeasuredPeakComparisonInput["unit"]): string {
  switch (unit) {
    case "min":
      return "ΔtR (min)";
    case "ppm":
      return "Δppm";
    case "m/z":
      return "Δm/z";
    case "cm-1":
      return "Δν (cm⁻¹)";
  }
}

function formatPeakValue(
  value: number,
  unit: MeasuredPeakComparisonInput["unit"],
): string {
  switch (unit) {
    case "min":
      return `${value.toFixed(3)} min`;
    case "ppm":
      return `${value.toFixed(2)} ppm`;
    case "m/z":
      return value.toFixed(4);
    case "cm-1":
      return `${value.toFixed(1)} cm⁻¹`;
  }
}

function formatSignedDelta(
  delta: number,
  unit: MeasuredPeakComparisonInput["unit"],
): string {
  const sign = delta > 0 ? "+" : "";
  switch (unit) {
    case "min":
      return `${sign}${delta.toFixed(3)} min`;
    case "ppm":
      return `${sign}${delta.toFixed(3)} ppm`;
    case "m/z":
      return `${sign}${delta.toFixed(4)}`;
    case "cm-1":
      return `${sign}${delta.toFixed(1)} cm⁻¹`;
  }
}

function parseCustomMeasuredPeaks(
  raw: string,
  unit: MeasuredPeakComparisonInput["unit"],
): MeasuredPeakComparisonInput[] {
  const tokens = raw
    .split(/[,;，；\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const parsed: MeasuredPeakComparisonInput[] = [];
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const num = Number(tokens[idx]);
    if (Number.isFinite(num)) {
      parsed.push({
        position: num,
        unit,
        label: `自定义实测峰 #${idx + 1}`,
      });
    }
  }
  return parsed;
}

function resolveVerdictPresentation(
  report: SpectrumFingerprintMatchReport,
  hasMeasuredInUnit: boolean,
): {
  readonly label: string;
  readonly badgeClass: string;
} {
  if (!hasMeasuredInUnit || report.totalLiteraturePeaks === 0) {
    return {
      label: "待导入实测峰",
      badgeClass: "spec-badge spec-badge-blue",
    };
  }
  if (report.verdict === "high_match") {
    return {
      label: "高置信匹配",
      badgeClass: "spec-badge spec-badge-green",
    };
  }
  if (report.verdict === "partial_match") {
    return {
      label: "部分峰匹配",
      badgeClass: "spec-badge spec-badge-warn",
    };
  }
  return {
    label: "未检出匹配峰",
    badgeClass: "spec-badge spec-badge-danger",
  };
}

export function LiteratureFingerprintPanel({
  fingerprints,
  measuredPeaks,
  sourceSummary,
  onDismiss,
  activeSampleName,
  onAppendFingerprints,
  onClearFingerprints,
}: LiteratureFingerprintPanelProps) {
  const [localFingerprints, setLocalFingerprints] = useState<CompoundSpectralFingerprint[]>([]);
  const [localSourceSummary, setLocalSourceSummary] = useState<string | undefined>(undefined);
  const [pasteDrawerOpen, setPasteDrawerOpen] = useState<boolean>(
    () => fingerprints.length === 0,
  );
  const [pasteTitle, setPasteTitle] = useState<string>("SI 补充材料表征片段");
  const [pasteText, setPasteText] = useState<string>("");
  const [pasteFeedback, setPasteFeedback] = useState<{
    readonly text: string;
    readonly error?: boolean;
  }>();

  const [customPeaksOpen, setCustomPeaksOpen] = useState<boolean>(false);
  const [customPeakUnit, setCustomPeakUnit] =
    useState<MeasuredPeakComparisonInput["unit"]>("ppm");
  const [customPeakInput, setCustomPeakInput] = useState<string>("");

  // Deduplicate union of parent-provided fingerprints and locally parsed SI snippets
  const allFingerprints = useMemo(() => {
    const map = new Map<string, CompoundSpectralFingerprint>();
    for (const fp of fingerprints) {
      map.set(fp.id, fp);
    }
    for (const fp of localFingerprints) {
      if (!map.has(fp.id)) {
        map.set(fp.id, fp);
      }
    }
    return Array.from(map.values());
  }, [fingerprints, localFingerprints]);

  const customMeasuredPeaks = useMemo(
    () => parseCustomMeasuredPeaks(customPeakInput, customPeakUnit),
    [customPeakInput, customPeakUnit],
  );

  const effectiveMeasuredPeaks = useMemo(
    () => [...measuredPeaks, ...customMeasuredPeaks],
    [measuredPeaks, customMeasuredPeaks],
  );

  const matchReports = useMemo(
    () =>
      allFingerprints.map((fp) => ({
        fingerprint: fp,
        report: matchFingerprintAgainstMeasuredPeaks(fp, effectiveMeasuredPeaks),
      })),
    [allFingerprints, effectiveMeasuredPeaks],
  );

  const effectiveSummary = sourceSummary || localSourceSummary;
  const showPasteSection = pasteDrawerOpen || allFingerprints.length === 0;

  const handleExtractFromPaste = () => {
    const trimmed = pasteText.trim();
    if (!trimmed) {
      setPasteFeedback({
        text: "请先粘贴包含 1H NMR / 13C NMR / HRMS / IR / HPLC tR 的文献正文或 SI 表征段落。",
        error: true,
      });
      return;
    }

    const title = pasteTitle.trim() || "SI 补充材料表征片段";
    const extracted = extractSpectralFingerprintsFromTexts([
      {
        sourceRef: "SI-Direct",
        paperTitle: title,
        text: trimmed,
      },
    ]);

    if (extracted.length === 0) {
      setPasteFeedback({
        text: "未在文本中识别到结构化谱学表征（支持 1H NMR δ ppm、13C NMR、HRMS calcd/found m/z、IR cm-1、HPLC tR min）。",
        error: true,
      });
      return;
    }

    if (onAppendFingerprints) {
      onAppendFingerprints(extracted, `工作台直接粘贴提取 · ${title}`);
    } else {
      setLocalFingerprints((prev) => [...prev, ...extracted]);
      setLocalSourceSummary(`工作台直接粘贴提取 · ${title}`);
    }
    setPasteFeedback({
      text: `已成功解析 ${extracted.length} 个化合物的 SI 谱学指纹，并与当前实测峰实时比对。`,
    });
    setPasteDrawerOpen(false);
  };

  const handleClearAll = () => {
    setLocalFingerprints([]);
    setLocalSourceSummary(undefined);
    setPasteFeedback(undefined);
    setPasteDrawerOpen(true);
    onClearFingerprints?.();
  };

  return (
    <section
      className="spec-lit-fp-panel glass-surface"
      data-testid="spectrum-literature-fingerprint-panel"
      aria-label="SI 文献谱图指纹实测比对面板"
    >
      {/* Top Header Bar */}
      <div className="spec-lit-fp-header">
        <div className="spec-lit-fp-heading">
          <div className="spec-lit-fp-title-row">
            <span className="spec-lit-fp-icon-pill" aria-hidden="true">
              <Icon name="book" size={15} />
            </span>
            <h2 className="spec-lit-fp-title">SI 文献谱图指纹实测比对</h2>
            <span className="spec-badge spec-badge-blue">
              {allFingerprints.length} 个文献化合物
            </span>
            <span
              className={`spec-badge ${effectiveMeasuredPeaks.length > 0 ? "spec-badge-green" : "spec-badge-warn"}`}
            >
              {effectiveMeasuredPeaks.length > 0
                ? `实测峰 ${effectiveMeasuredPeaks.length} 个${activeSampleName ? ` · ${activeSampleName}` : ""}`
                : "待导入实测峰"}
            </span>
          </div>
          <p className="spec-lit-fp-subtitle">
            {effectiveSummary
              ? `${effectiveSummary} — 自动核对 1H/13C NMR 化学位移、HRMS 精确质量误差与 HPLC 保留时间残差`
              : "支持从 /lookup 一键推送文献 SI 谱学指纹，或直接在下方粘贴实验表征段落与当前实测谱峰逐项比对"}
          </p>
        </div>

        <div className="spec-btn-row">
          <button
            type="button"
            className={`spec-btn ${showPasteSection ? "spec-btn-soft" : ""}`.trim()}
            data-testid="spectrum-fp-toggle-paste"
            aria-expanded={showPasteSection}
            onClick={() => setPasteDrawerOpen((prev) => !prev)}
          >
            <Icon name="compose" size={13} />
            <span>粘贴 SI 表征段落</span>
          </button>
          <button
            type="button"
            className={`spec-btn ${customPeaksOpen ? "spec-btn-soft" : ""}`.trim()}
            data-testid="spectrum-fp-toggle-custom-peaks"
            aria-expanded={customPeaksOpen}
            onClick={() => setCustomPeaksOpen((prev) => !prev)}
          >
            <Icon name="spectrum" size={13} />
            <span>
              补充实测峰位{customMeasuredPeaks.length > 0 ? ` (+${customMeasuredPeaks.length})` : ""}
            </span>
          </button>
          {allFingerprints.length > 0 && (
            <button
              type="button"
              className="spec-btn"
              data-testid="spectrum-fp-clear"
              onClick={handleClearAll}
            >
              清空指纹
            </button>
          )}
          <button
            type="button"
            className="spec-btn"
            data-testid="spectrum-fp-dismiss"
            onClick={onDismiss}
          >
            <Icon name="close" size={13} />
            <span>收起</span>
          </button>
        </div>
      </div>

      {/* Active Measured Peaks Strip */}
      <div className="spec-lit-fp-measured-bar">
        <span className="spec-lit-fp-measured-label">当前参与比对的实测峰：</span>
        {effectiveMeasuredPeaks.length > 0 ? (
          <div className="spec-lit-fp-measured-chips">
            {effectiveMeasuredPeaks.slice(0, 10).map((pk, idx) => (
              <span
                key={`${pk.unit}-${pk.position}-${idx}`}
                className="spec-lit-fp-measured-chip"
              >
                {pk.label ? `${pk.label}: ` : ""}
                <strong>{formatPeakValue(pk.position, pk.unit)}</strong>
                {pk.areaPercent !== undefined ? ` (${pk.areaPercent.toFixed(1)}%)` : ""}
              </span>
            ))}
            {effectiveMeasuredPeaks.length > 10 && (
              <span className="spec-lit-fp-measured-more">
                +{effectiveMeasuredPeaks.length - 10} 个峰
              </span>
            )}
          </div>
        ) : (
          <span className="spec-lit-fp-measured-empty">
            当前尚未检出实测峰，请导入色谱/光谱文件或点击「补充实测峰位」输入实测 δ / tR / m/z
          </span>
        )}
      </div>

      {/* Optional Custom Measured Peaks Quick Input (for NMR ppm / HRMS m/z / IR cm-1 / HPLC min) */}
      {customPeaksOpen && (
        <div className="spec-lit-fp-drawer" data-testid="spectrum-fp-custom-peaks-drawer">
          <div className="spec-lit-fp-custom-grid">
            <label className="spec-field">
              <span>补充实测峰单位</span>
              <select
                aria-label="补充实测峰单位"
                className="spec-select"
                value={customPeakUnit}
                onChange={(e) =>
                  setCustomPeakUnit(e.target.value as MeasuredPeakComparisonInput["unit"])
                }
              >
                <option value="ppm">NMR 化学位移 δ (ppm)</option>
                <option value="min">HPLC 保留时间 tR (min)</option>
                <option value="m/z">HRMS 质荷比 (m/z)</option>
                <option value="cm-1">IR 波数 ν (cm⁻¹)</option>
              </select>
            </label>
            <label className="spec-field">
              <span>输入实测峰位列表（逗号或空格分隔，实时参与 Δppm / ΔtR 残差计算）</span>
              <input
                type="text"
                className="spec-input"
                data-testid="spectrum-fp-custom-peaks-input"
                placeholder="例如: 7.38, 7.33, 7.26, 5.84, 2.22"
                value={customPeakInput}
                onChange={(e) => setCustomPeakInput(e.target.value)}
              />
            </label>
            {customPeakInput.trim().length > 0 && (
              <button
                type="button"
                className="spec-btn"
                onClick={() => setCustomPeakInput("")}
              >
                清除补充峰
              </button>
            )}
          </div>
        </div>
      )}

      {/* Direct SI Characterization Text Snippet Paste Box */}
      {showPasteSection && (
        <div className="spec-lit-fp-drawer" data-testid="spectrum-fp-paste-drawer">
          <div className="spec-lit-fp-paste-head">
            <label className="spec-field" style={{ flex: "1 1 240px" }}>
              <span>文献来源或实验标题</span>
              <input
                type="text"
                className="spec-input"
                data-testid="spectrum-fp-paste-title"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                placeholder="例如: Supporting Information · Product 3a"
              />
            </label>
            <div className="spec-btn-row">
              <button
                type="button"
                className="spec-btn spec-btn-soft"
                data-testid="spectrum-fp-fill-example"
                onClick={() => {
                  setPasteTitle("J. Catal. SI · 二苯甲酮光还原产物与底物表征");
                  setPasteText(EXAMPLE_SI_SNIPPET);
                  setPasteFeedback(undefined);
                }}
              >
                <Icon name="spark" size={13} />
                <span>填入典型 SI 表征示例</span>
              </button>
              <button
                type="button"
                className="spec-btn spec-btn-primary"
                data-testid="spectrum-fp-parse-btn"
                onClick={handleExtractFromPaste}
              >
                <Icon name="check" size={13} />
                <span>提取并比对 SI 指纹</span>
              </button>
            </div>
          </div>

          <label className="spec-field">
            <span>粘贴 SI 表征段落 (支持 1H NMR / 13C NMR / HRMS / IR / HPLC tR 混合段落自动拆分)</span>
            <textarea
              className="spec-textarea"
              data-testid="spectrum-fp-paste-input"
              rows={4}
              value={pasteText}
              onChange={(e) => setPasteText(e.target.value)}
              placeholder="粘贴文献 SI 段落，例如：1H NMR (400 MHz, CDCl3) δ 9.84 (s, 2H), 7.42 (d, J = 3.6 Hz, 2H). 13C NMR (101 MHz, CDCl3) δ 179.2, 154.1. HRMS (ESI) calcd for C6H5O3 125.0233; found 125.0236. HPLC: tR = 2.00 min."
            />
          </label>

          {pasteFeedback && (
            <div
              className="spec-lit-fp-feedback"
              data-error={Boolean(pasteFeedback.error)}
              role={pasteFeedback.error ? "alert" : "status"}
            >
              {pasteFeedback.text}
            </div>
          )}
        </div>
      )}

      {/* Compound Fingerprint Cards & Real-Time Peak Residual Comparison */}
      {matchReports.length > 0 && (
        <div className="spec-lit-fp-cards">
          {matchReports.map(({ fingerprint: fp, report }) => {
            const hasMeasuredInUnit = effectiveMeasuredPeaks.some(
              (pk) => pk.unit === report.unit,
            );
            const verdictInfo = resolveVerdictPresentation(report, hasMeasuredInUnit);

            const hrmsComputedPpm =
              fp.hrms?.ppmError ??
              (fp.hrms?.calcMz && fp.hrms?.foundMz
                ? Number(
                    (
                      (Math.abs(fp.hrms.foundMz - fp.hrms.calcMz) / fp.hrms.calcMz) *
                      1e6
                    ).toFixed(2),
                  )
                : undefined);

            return (
              <article
                key={fp.id}
                className="spec-lit-fp-compound-card"
                data-testid="spectrum-fp-compound-card"
              >
                {/* Compound Header + Verdict */}
                <div className="spec-lit-fp-compound-head">
                  <div className="spec-lit-fp-compound-meta">
                    <h3 className="spec-lit-fp-compound-name">{fp.compoundName}</h3>
                    <span className="spec-lit-fp-source-tag">
                      {fp.sourceRef} · {fp.paperTitle}
                      {fp.pageNumber !== undefined ? ` (p.${fp.pageNumber})` : ""}
                    </span>
                    {fp.smiles && (
                      <code className="spec-lit-fp-smiles" title="化合物 SMILES">
                        {fp.smiles}
                      </code>
                    )}
                  </div>

                  <div className="spec-lit-fp-verdict-group">
                    <span
                      className={verdictInfo.badgeClass}
                      data-testid="spectrum-fp-verdict-badge"
                    >
                      {verdictInfo.label}
                    </span>
                    {hasMeasuredInUnit && report.totalLiteraturePeaks > 0 && (
                      <span className="spec-lit-fp-stat-pill">
                        命中 {report.matchedCount}/{report.totalLiteraturePeaks} 峰 (
                        {Math.round(report.matchRate * 100)}%)
                      </span>
                    )}
                    {hasMeasuredInUnit && report.meanAbsDelta !== undefined && (
                      <span className="spec-lit-fp-stat-pill">
                        平均 |{formatResidualHeader(report.unit)}| ={" "}
                        {formatPeakValue(report.meanAbsDelta, report.unit)}
                      </span>
                    )}
                  </div>
                </div>

                {/* 4-Modality SI Spectral Modalities Grid */}
                <div className="spec-lit-fp-modalities-grid">
                  {/* 1. 1H NMR */}
                  {fp.h1Nmr && (
                    <div className="spec-lit-fp-modality-box">
                      <div className="spec-lit-fp-modality-head">
                        <strong>¹H NMR</strong>
                        <span>
                          {[
                            fp.h1Nmr.frequencyMhz ? `${fp.h1Nmr.frequencyMhz} MHz` : undefined,
                            fp.h1Nmr.solvent,
                          ]
                            .filter(Boolean)
                            .join(", ") || "化学位移与偶合裂分"}
                        </span>
                      </div>
                      {fp.h1Nmr.shifts.length > 0 ? (
                        <div className="spec-lit-fp-shift-list">
                          {fp.h1Nmr.shifts.map((shift, idx) => {
                            const details: string[] = [];
                            if (shift.multiplicity) details.push(shift.multiplicity);
                            if (shift.couplingHz && shift.couplingHz.length > 0) {
                              details.push(
                                `J = ${shift.couplingHz.map((j) => j.toFixed(1)).join(", ")} Hz`,
                              );
                            }
                            if (shift.integrationH !== undefined) {
                              details.push(`${shift.integrationH}H`);
                            }
                            if (shift.assignment) {
                              details.push(shift.assignment);
                            }
                            return (
                              <span
                                key={`${shift.deltaPpm}-${idx}`}
                                className="spec-lit-fp-shift-chip"
                              >
                                <strong>δ {shift.deltaPpm.toFixed(2)}</strong>
                                {details.length > 0 ? ` (${details.join(", ")})` : " ppm"}
                              </span>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="spec-lit-fp-raw-fallback">{fp.h1Nmr.rawText}</p>
                      )}
                    </div>
                  )}

                  {/* 2. 13C NMR */}
                  {fp.c13Nmr && (
                    <div className="spec-lit-fp-modality-box">
                      <div className="spec-lit-fp-modality-head">
                        <strong>¹³C NMR</strong>
                        <span>
                          {[
                            fp.c13Nmr.frequencyMhz ? `${fp.c13Nmr.frequencyMhz} MHz` : undefined,
                            fp.c13Nmr.solvent,
                          ]
                            .filter(Boolean)
                            .join(", ") || "碳谱化学位移 (ppm)"}
                        </span>
                      </div>
                      {fp.c13Nmr.shiftsPpm.length > 0 ? (
                        <div className="spec-lit-fp-shift-list">
                          {fp.c13Nmr.shiftsPpm.map((ppm, idx) => (
                            <span
                              key={`${ppm}-${idx}`}
                              className="spec-lit-fp-shift-chip"
                            >
                              δ {ppm.toFixed(1)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <p className="spec-lit-fp-raw-fallback">{fp.c13Nmr.rawText}</p>
                      )}
                    </div>
                  )}

                  {/* 3. HRMS */}
                  {fp.hrms && (
                    <div className="spec-lit-fp-modality-box">
                      <div className="spec-lit-fp-modality-head">
                        <strong>HRMS 高分辨质谱</strong>
                        <span>
                          {[fp.hrms.ionMode, fp.hrms.formula].filter(Boolean).join(" · ") ||
                            "精确质荷比"}
                        </span>
                      </div>
                      <div className="spec-lit-fp-kv-row">
                        <span>
                          calcd m/z:{" "}
                          <strong>
                            {fp.hrms.calcMz !== undefined ? fp.hrms.calcMz.toFixed(4) : "—"}
                          </strong>
                        </span>
                        <span>
                          found m/z:{" "}
                          <strong>
                            {fp.hrms.foundMz !== undefined ? fp.hrms.foundMz.toFixed(4) : "—"}
                          </strong>
                        </span>
                        {hrmsComputedPpm !== undefined && (
                          <span
                            className={`spec-badge ${
                              hrmsComputedPpm <= 5
                                ? "spec-badge-green"
                                : hrmsComputedPpm <= 10
                                  ? "spec-badge-warn"
                                  : "spec-badge-danger"
                            }`}
                          >
                            误差 {hrmsComputedPpm.toFixed(2)} ppm
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 4. HPLC Retention Time & IR */}
                  {(fp.hplcRetention || (fp.irCm1 && fp.irCm1.length > 0)) && (
                    <div className="spec-lit-fp-modality-box">
                      <div className="spec-lit-fp-modality-head">
                        <strong>
                          {fp.hplcRetention && fp.irCm1?.length
                            ? "HPLC 保留时间 & IR"
                            : fp.hplcRetention
                              ? "HPLC / UPLC 保留特征"
                              : "IR 红外特征吸收"}
                        </strong>
                        <span>
                          {[
                            fp.hplcRetention?.column,
                            fp.hplcRetention?.mobilePhase,
                            fp.hplcRetention?.wavelengthNm
                              ? `UV ${fp.hplcRetention.wavelengthNm} nm`
                              : undefined,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "色谱与振动光谱参数"}
                        </span>
                      </div>
                      {fp.hplcRetention && (
                        <div className="spec-lit-fp-kv-row">
                          <span>
                            文献保留时间:{" "}
                            <strong>tR = {fp.hplcRetention.retentionTimeMin.toFixed(2)} min</strong>
                          </span>
                          {fp.hplcRetention.eePercent !== undefined && (
                            <span className="spec-badge spec-badge-blue">
                              {fp.hplcRetention.eePercent.toFixed(1)}% ee
                            </span>
                          )}
                        </div>
                      )}
                      {fp.irCm1 && fp.irCm1.length > 0 && (
                        <div className="spec-lit-fp-shift-list" style={{ marginTop: fp.hplcRetention ? 6 : 0 }}>
                          {fp.irCm1.map((cm, idx) => (
                            <span key={`${cm}-${idx}`} className="spec-lit-fp-shift-chip">
                              {cm} cm⁻¹
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Peak-by-Peak ΔtR / Δppm Residual Table */}
                {report.entries.length > 0 && (
                  <div className="spec-lit-fp-residual-section">
                    <div className="spec-lit-fp-residual-head">
                      <span>
                        逐峰实测比对残差表 ({formatUnitDisplay(report.unit)})
                      </span>
                      <span className="spec-lit-fp-residual-summary">{report.summaryText}</span>
                    </div>
                    <div className="spec-table-wrap">
                      <table
                        className="spec-table spec-lit-fp-table"
                        data-testid="spectrum-fp-residual-table"
                      >
                        <thead>
                          <tr>
                            <th>序号</th>
                            <th>比对维度</th>
                            <th>SI 文献峰位</th>
                            <th>最近邻实测峰位</th>
                            <th>{formatResidualHeader(report.unit)}</th>
                            <th>状态判定</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.entries.map((entry, idx) => (
                            <tr key={`${entry.literatureValue}-${idx}`}>
                              <td>#{idx + 1}</td>
                              <td>{formatUnitDisplay(entry.unit)}</td>
                              <td>
                                <strong>
                                  {formatPeakValue(entry.literatureValue, entry.unit)}
                                </strong>
                              </td>
                              <td>
                                {entry.measuredValue !== undefined ? (
                                  formatPeakValue(entry.measuredValue, entry.unit)
                                ) : (
                                  <span className="spec-lit-fp-muted">待导入实测峰</span>
                                )}
                              </td>
                              <td>
                                {entry.delta !== undefined ? (
                                  <span
                                    className={
                                      entry.matched
                                        ? "spec-lit-fp-delta-ok"
                                        : "spec-lit-fp-delta-off"
                                    }
                                  >
                                    {formatSignedDelta(entry.delta, entry.unit)}
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td>
                                { !hasMeasuredInUnit ? (
                                  <span className="spec-badge spec-badge-blue">待导入实测峰</span>
                                ) : entry.matched ? (
                                  <span className="spec-badge spec-badge-green">
                                    ✓ 已匹配{entry.note ? ` · ${entry.note}` : ""}
                                  </span>
                                ) : (
                                  <span className="spec-badge spec-badge-warn">
                                    超出容差{entry.note ? ` · ${entry.note}` : ""}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default LiteratureFingerprintPanel;
