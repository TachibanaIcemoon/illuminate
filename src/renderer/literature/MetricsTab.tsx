import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  LiteratureJournalMetricsResponse,
  LiteratureJournalMetricsRow,
  PaperSearchEnvironmentStatus,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import { Icon } from "../components/Icon";

export interface MetricsTabProps {
  api?: LiteratureAPI;
  environment?: PaperSearchEnvironmentStatus;
  records: readonly UnifiedLiteratureRecord[];
  externalRequest?: {
    seq: number;
    journals: string[];
    dois?: string[];
  };
  onJumpToSettings: (section?: string) => void;
}

const SAMPLE_JOURNALS = [
  "Nature",
  "Science",
  "Journal of the American Chemical Society",
  "Angewandte Chemie International Edition",
  "Nature Catalysis",
];

function parseNumericIf(value?: string): number {
  if (!value) return 0;
  const match = /\d+(?:\.\d+)?/.exec(value);
  return match ? Number(match[0]) : 0;
}

export function MetricsTab({
  api,
  environment,
  records,
  externalRequest,
  onJumpToSettings,
}: MetricsTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrub = (text: string) => anonymizeText(text, blindReview);

  const [journalsText, setJournalsText] = useState("");
  const [doisText, setDoisText] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [response, setResponse] = useState<LiteratureJournalMetricsResponse>();

  const handledSeqRef = useRef(0);

  const easyscholarConfigured = useMemo(() => {
    if (!environment) return true;
    const entry = environment.configEntries.find(
      (item) => item.key === "EASYSCHOLAR_KEY",
    );
    return entry ? entry.configured : Boolean(environment.zotero?.easyscholar);
  }, [environment]);

  const availableJournalsFromSearch = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const rec of records) {
      const name = rec.journal?.trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(name);
      if (list.length >= 15) break;
    }
    return list;
  }, [records]);

  const runMetricsLookup = async (override?: {
    journals: string[];
    dois?: string[];
  }) => {
    const journals =
      override?.journals ??
      Array.from(
        new Set(
          journalsText
            .split(/[\r\n;；]+|,\s*(?=[A-Z\u4e00-\u9fff])/)
            .map((j) => j.trim())
            .filter(Boolean),
        ),
      );
    const dois =
      override?.dois ??
      Array.from(
        new Set(
          doisText
            .split(/[\s,，;；\r\n]+/)
            .map((d) => d.trim())
            .filter(Boolean),
        ),
      );

    if (journals.length === 0) {
      setErrorMessage("请至少输入或选择一个期刊名称。");
      return;
    }

    setErrorMessage(undefined);
    if (!api) {
      setErrorMessage(
        "当前处于浏览器界面预览模式，真实期刊影响因子与中科院/JCR 分区查询需在桌面版连接 PaperSearch CLI 执行。",
      );
      return;
    }

    setLoading(true);
    try {
      const res = await api.metrics({
        journals,
        dois: dois.length > 0 ? dois : undefined,
      });
      setResponse(res);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!externalRequest || externalRequest.seq === handledSeqRef.current) return;
    handledSeqRef.current = externalRequest.seq;
    if (externalRequest.journals.length === 0) return;
    setJournalsText(externalRequest.journals.join("\n"));
    setDoisText((externalRequest.dois ?? []).join("\n"));
    void runMetricsLookup({
      journals: externalRequest.journals,
      dois: externalRequest.dois,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalRequest]);

  const handleFillFromCurrentResults = () => {
    if (availableJournalsFromSearch.length === 0) return;
    const pickedJournals = availableJournalsFromSearch.slice(0, 10);
    const pickedDois = records
      .filter((r) => r.doi && r.journal)
      .slice(0, 10)
      .map((r) => r.doi);
    setJournalsText(pickedJournals.join("\n"));
    setDoisText(pickedDois.join("\n"));
    void runMetricsLookup({ journals: pickedJournals, dois: pickedDois });
  };

  const rows: LiteratureJournalMetricsRow[] = response?.rows ?? [];
  const maxIfValue = useMemo(() => {
    let max = 0;
    for (const row of rows) {
      max = Math.max(max, parseNumericIf(row.impactFactor), parseNumericIf(row.impactFactor5y));
    }
    return max > 0 ? max : 1;
  }, [rows]);

  const showUnconfiguredBanner =
    !easyscholarConfigured || response?.configured === false;

  return (
    <>
      {showUnconfiguredBanner && (
        <div
          className="lit-banner"
          data-tone="warning"
          role="region"
          aria-label="EASYSCHOLAR_KEY 配置提示"
        >
          <div className="lit-banner-copy">
            <Icon name="warning" size={17} />
            <div>
              <strong>需配置 EASYSCHOLAR_KEY 以查询权威期刊影响因子与分区</strong>
              <div>
                期刊影响因子（IF / 5年 IF）、JCR 分区、中科院升级版/基础版分区与新锐分区 (XR) 由 EasyScholar 权威接口提供（系统绝不让大模型估算或编造任何 IF/分区数值）。
              </div>
            </div>
          </div>
          <div className="lit-banner-actions">
            <button
              type="button"
              className="lit-btn lit-btn-primary lit-btn-sm"
              onClick={() => onJumpToSettings("api-keys")}
            >
              <Icon name="settings" size={13} />
              一键前往 Settings 配置 EASYSCHOLAR_KEY
            </button>
          </div>
        </div>
      )}

      <section className="lit-card" aria-label="期刊影响因子与分区查询">
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="chart" size={16} />
              Metrics 期刊影响因子、分区与多刊横向对比
            </h2>
            <p className="lit-section-sub">
              支持批量查询影响因子 (IF / 5年 IF)、JCR 分区、中科院分区（升级版大类 / 基础版 / 小类 / Top）、新锐分区 (XR)、JCI、ESI、中科院预警及论文实时被引
            </p>
          </div>

          <div className="lit-chip-row">
            {availableJournalsFromSearch.length > 0 && (
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-soft"
                onClick={handleFillFromCurrentResults}
              >
                <Icon name="spark" size={12} />
                一键提取当前检索结果期刊 ({Math.min(10, availableJournalsFromSearch.length)} 刊)
              </button>
            )}
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              onClick={() => setJournalsText(SAMPLE_JOURNALS.join("\n"))}
            >
              填入化学/综合代表期刊示例
            </button>
          </div>
        </div>

        <div className="lit-field-grid">
          <div className="lit-field">
            <label htmlFor="lit-metrics-journals">
              期刊名称列表（每行一个或分号分隔）
            </label>
            <textarea
              id="lit-metrics-journals"
              className="lit-textarea"
              rows={3}
              value={journalsText}
              onChange={(e) => setJournalsText(e.target.value)}
              placeholder={"Nature\nJournal of the American Chemical Society\nAngewandte Chemie International Edition"}
            />
          </div>

          <div className="lit-field">
            <label htmlFor="lit-metrics-dois">
              可选：关联论文 DOI（补充 OpenAlex / Crossref 单篇实时被引次数）
            </label>
            <textarea
              id="lit-metrics-dois"
              className="lit-textarea"
              rows={3}
              value={doisText}
              onChange={(e) => setDoisText(e.target.value)}
              placeholder={"10.1038/s41586-023-06792-0\n（可选，每行一个 DOI）"}
            />
          </div>
        </div>

        {availableJournalsFromSearch.length > 0 && (
          <div className="lit-chip-row">
            <span style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
              从已检出文献点选期刊：
            </span>
            {availableJournalsFromSearch.map((jName) => (
              <button
                key={jName}
                type="button"
                className="lit-source-chip"
                onClick={() => {
                  setJournalsText((prev) => {
                    const existing = prev
                      .split(/\r?\n/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                    if (existing.some((x) => x.toLowerCase() === jName.toLowerCase())) {
                      return prev;
                    }
                    return [...existing, jName].join("\n");
                  });
                }}
              >
                + {scrub(jName)}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            className="lit-btn"
            onClick={() => {
              setJournalsText("");
              setDoisText("");
              setResponse(undefined);
            }}
          >
            清空
          </button>
          <button
            type="button"
            className="lit-btn lit-btn-primary"
            disabled={loading}
            onClick={() => void runMetricsLookup()}
          >
            <Icon name="chart" size={15} />
            {loading ? "正在查询权威期刊指标…" : "查询期刊指标与对比"}
          </button>
        </div>
      </section>

      {errorMessage && (
        <div className="lit-banner" data-tone="warning" role="alert">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrub(errorMessage)}</span>
          </div>
        </div>
      )}

      {rows.length === 0 ? (
        <div className="lit-empty">
          <Icon name="chart" size={28} />
          <strong>
            {loading ? "正在获取影响因子、中科院分区与 JCR 分区…" : "尚未查询期刊指标"}
          </strong>
          <p>
            输入一个或多个目标期刊（或从检索结果一键导入），即可生成多刊影响因子柱状对比与完整分区对照表。
          </p>
        </div>
      ) : (
        <>
          {/* Horizontal Visual IF Comparison Bars */}
          <section className="lit-card" aria-label="期刊影响因子可视化对比">
            <div className="lit-section-head">
              <h3 className="lit-section-title">
                <Icon name="chart" size={15} />
                影响因子 (Impact Factor) 横向可视化对比
              </h3>
              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                按最新 IF 数值比例渲染
              </span>
            </div>

            <div className="lit-if-bars">
              {rows.map((row) => {
                const val = parseNumericIf(row.impactFactor);
                const pct = val > 0 ? Math.max(4, Math.min(100, (val / maxIfValue) * 100)) : 0;
                return (
                  <div key={row.journal} className="lit-if-bar-row">
                    <span className="lit-if-bar-label" title={row.journal}>
                      {scrub(row.journal)}
                    </span>
                    <div className="lit-if-bar-track">
                      <div
                        className="lit-if-bar-fill"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="lit-if-bar-val">
                      {row.impactFactor ? `IF ${row.impactFactor}` : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Side-by-Side Comparison Table */}
          <section className="lit-card" aria-label="期刊多维指标对比表">
            <div className="lit-section-head">
              <h3 className="lit-section-title">期刊多维分区与收录对比明细表</h3>
            </div>

            <div className="lit-table-wrap">
              <table className="lit-table">
                <thead>
                  <tr>
                    <th>期刊名称</th>
                    <th>影响因子 (IF)</th>
                    <th>5年 IF</th>
                    <th>JCR 分区</th>
                    <th>中科院升级版</th>
                    <th>中科院基础版 / 小类</th>
                    <th>Top 期刊</th>
                    <th>新锐分区 (XR)</th>
                    <th>JCI / ESI</th>
                    <th>预警 / 中文核心与索引</th>
                    <th>关联论文被引</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const coreBadges = [
                      row.ccf ? `CCF ${row.ccf}` : undefined,
                      row.ei ? `EI ${row.ei}` : undefined,
                      row.pku ? `北大核心` : undefined,
                      row.cssci ? `CSSCI` : undefined,
                      row.cscd ? `CSCD` : undefined,
                      row.chinaStCore ? `科技核心` : undefined,
                    ].filter(Boolean) as string[];

                    return (
                      <tr key={row.journal}>
                        <td>
                          <strong>{scrub(row.journal)}</strong>
                          {row.status !== "found" && (
                            <div style={{ fontSize: 11, color: "var(--warning)" }}>
                              {row.message ||
                                (row.status === "unconfigured"
                                  ? "未配置 EASYSCHOLAR_KEY"
                                  : row.status === "not_found"
                                    ? "未匹配到该刊"
                                    : "查询异常")}
                            </div>
                          )}
                        </td>
                        <td>
                          <strong>{row.impactFactor || "—"}</strong>
                        </td>
                        <td>{row.impactFactor5y || "—"}</td>
                        <td>
                          {row.jcrQuartile ? (
                            <span className="lit-badge" data-tone="blue">
                              {row.jcrQuartile}
                            </span>
                          ) : row.ssciQuartile ? (
                            <span className="lit-badge" data-tone="blue">
                              SSCI {row.ssciQuartile}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {row.casUpgraded ? (
                            <span className="lit-badge" data-tone="blue">
                              {row.casUpgraded}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {[row.casBase, row.casSmall || row.casSmallZones?.join("; ")]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                        <td>
                          {row.casTop && row.casTop !== "否" && row.casTop !== "false" ? (
                            <span className="lit-badge" data-tone="green">
                              Top ({row.casTop})
                            </span>
                          ) : (
                            row.casTop || "—"
                          )}
                        </td>
                        <td>{row.xrZone || "—"}</td>
                        <td>
                          {[
                            row.jci ? `JCI ${row.jci}` : undefined,
                            row.esi ? `ESI ${row.esi}` : undefined,
                          ]
                            .filter(Boolean)
                            .join(" / ") || "—"}
                        </td>
                        <td>
                          <div className="lit-chip-row">
                            {row.warning && row.warning !== "无" && (
                              <span className="lit-badge" data-tone="warning">
                                预警: {row.warning}
                              </span>
                            )}
                            {coreBadges.map((b) => (
                              <span key={b} className="lit-badge">
                                {b}
                              </span>
                            ))}
                            {!row.warning && coreBadges.length === 0 && "—"}
                          </div>
                        </td>
                        <td>
                          {typeof row.citationCount === "number" ? (
                            <span className="lit-badge" data-tone="blue">
                              {row.citationCount}
                              {row.citationSource ? ` (${row.citationSource})` : ""}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Clear Data Source & Year Annotation */}
            {response && (
              <div className="lit-provenance">
                <span>
                  <strong>数据来源：</strong>
                  {response.dataSource ||
                    "EasyScholar（JCR / 中科院文献情报中心 / 新锐分区） & OpenAlex / Crossref 实时被引"}
                </span>
                <span>
                  <strong>年份与版本说明：</strong>
                  {response.dataYearNote || "以官方最新公开发布分区表及实时引文索引为准"} · 查询时间{" "}
                  {new Date(response.queriedAt).toLocaleString()}
                </span>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}
