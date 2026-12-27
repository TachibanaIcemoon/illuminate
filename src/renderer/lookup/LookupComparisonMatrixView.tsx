import type { CitationStyle } from "../../shared/literature/citationFormatter";
import type {
  ExtractedReactionConditionRow,
  PublicLookupPaperItem,
} from "../../shared/literature/publicLookupTypes";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { downloadText } from "../utils/download";
import {
  LookupSiAndTableCard,
  type LookupSiSourceInput,
} from "./LookupSiAndZoteroPanel";
import { LookupSotaBenchmarkCard } from "./LookupWatchAndSotaPanel";
import {
  EditorialAlertBadge,
  VenueMetricsBadge,
  renderScientificText,
} from "./lookupViewTypes";
import {
  exportComparisonMatrixCsv,
  exportComparisonMatrixMarkdown,
  resolvePaperMetadata,
  type PaperComparisonRow,
} from "./paperLookupEngine";

export interface LookupComparisonMatrixViewProps {
  readonly scrub: (text: string) => string;
  readonly papers: readonly Paper[];
  readonly literatureRecords: readonly UnifiedLiteratureRecord[];
  readonly allKnownPublicItems: readonly PublicLookupPaperItem[];
  readonly selectedMatrixIds: readonly string[];
  readonly onSetSelectedMatrixIds: (ids: string[]) => void;
  readonly onToggleMatrixPaper: (
    matrixId: string,
    pubItem?: PublicLookupPaperItem,
  ) => void;
  readonly matrixRows: readonly PaperComparisonRow[];
  readonly citationStyle: CitationStyle;
  readonly aiSynthesizing: boolean;
  readonly aiSynthesisText: string;
  readonly deterministicCrossSynthesis: string;
  readonly onClearAiSynthesis: () => void;
  readonly onRunAiComparison: () => void;
  readonly onCancelAiComparison: () => void;
  readonly onSaveMatrixToProjectNote: () => void;
  readonly onOpenLocalPaperReader: (
    paperId: string,
    pageNumber?: number,
    searchQuery?: string,
  ) => void;
  readonly onConceptClick: (
    concept: string,
    sourceType: PaperComparisonRow["sourceType"],
  ) => void;
  readonly extractedReactionConditions: readonly ExtractedReactionConditionRow[];
  readonly onHandoffConditionsToDesign: () => void;
  readonly effectiveProjectID: string;
  readonly topicQuery: string;
  readonly siAndTableSources: readonly LookupSiSourceInput[];
  readonly onNavigateWorkspace?: (workspace: string, subpage?: string) => void;
  readonly onFeedback: (msg: string) => void;
}

export function LookupComparisonMatrixView({
  scrub,
  papers,
  literatureRecords,
  allKnownPublicItems,
  selectedMatrixIds,
  onSetSelectedMatrixIds,
  onToggleMatrixPaper,
  matrixRows,
  citationStyle,
  aiSynthesizing,
  aiSynthesisText,
  deterministicCrossSynthesis,
  onClearAiSynthesis,
  onRunAiComparison,
  onCancelAiComparison,
  onSaveMatrixToProjectNote,
  onOpenLocalPaperReader,
  onConceptClick,
  extractedReactionConditions,
  onHandoffConditionsToDesign,
  effectiveProjectID,
  topicQuery,
  siAndTableSources,
  onNavigateWorkspace,
  onFeedback,
}: LookupComparisonMatrixViewProps) {
  return (
    <>
      <section
        className="paper-lookup-glass-panel"
        aria-label="横向对比文献选择器"
      >
        <div className="paper-lookup-matrix-toolbar">
          <div>
            <strong>
              勾选对比论文（支持同时对比全网公开检索文献与本地 PDF，已选{" "}
              {selectedMatrixIds.length} 篇）
            </strong>
          </div>
          <div className="paper-lookup-matrix-actions">
            {allKnownPublicItems.length > 0 && (
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={() =>
                  onSetSelectedMatrixIds(
                    allKnownPublicItems
                      .slice(0, Math.min(4, allKnownPublicItems.length))
                      .map((it) => `pub:${it.id}`),
                  )
                }
              >
                选前 4 篇全网检索文献
              </button>
            )}
            {papers.length > 0 && (
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={() =>
                  onSetSelectedMatrixIds(
                    papers
                      .slice(0, Math.min(4, papers.length))
                      .map((p) => p.id),
                  )
                }
              >
                选前 4 篇本地 PDF
              </button>
            )}
            {papers.some((p) => p.isFavorite) && (
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={() =>
                  onSetSelectedMatrixIds(
                    papers
                      .filter((p) => p.isFavorite)
                      .slice(0, 8)
                      .map((p) => p.id),
                  )
                }
              >
                仅选收藏
              </button>
            )}
            <button
              type="button"
              className="paper-lookup-action-btn"
              onClick={() => onSetSelectedMatrixIds([])}
            >
              清空选择
            </button>
          </div>
        </div>

        {allKnownPublicItems.length > 0 && (
          <div className="paper-lookup-selector-section">
            <span className="paper-lookup-chip-label">
              全网公开接口已检索候选（{allKnownPublicItems.length}{" "}
              篇，无需先下 PDF 即可直接横向对比）：
            </span>
            <div className="paper-lookup-selector-grid">
              {allKnownPublicItems.map((pubItem) => {
                const key = `pub:${pubItem.id}`;
                const checked =
                  selectedMatrixIds.includes(key) ||
                  Boolean(
                    pubItem.localPreviewPaperId &&
                      selectedMatrixIds.includes(pubItem.localPreviewPaperId),
                  );
                return (
                  <label
                    key={key}
                    className="paper-lookup-paper-check"
                    data-checked={checked ? "true" : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleMatrixPaper(key, pubItem)}
                    />
                    <span className="paper-lookup-paper-check-info">
                      <strong>{scrub(pubItem.title)}</strong>
                      <small>
                        {[
                          pubItem.journal ? scrub(pubItem.journal) : undefined,
                          pubItem.year ? String(pubItem.year) : undefined,
                          pubItem.isOpenAccess ? "公开全文 OA" : "公开题录",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {papers.length > 0 ? (
          <div className="paper-lookup-selector-section">
            {allKnownPublicItems.length > 0 && (
              <span className="paper-lookup-chip-label">
                本地资料库已导入 PDF 论文（{papers.length} 篇）：
              </span>
            )}
            <div className="paper-lookup-selector-grid">
              {papers.map((paper) => {
                const meta = resolvePaperMetadata(paper, literatureRecords);
                const checked = selectedMatrixIds.includes(paper.id);
                return (
                  <label
                    key={paper.id}
                    className="paper-lookup-paper-check"
                    data-checked={checked ? "true" : undefined}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleMatrixPaper(paper.id)}
                    />
                    <span className="paper-lookup-paper-check-info">
                      <strong>{scrub(meta.title)}</strong>
                      <small>
                        {[
                          meta.journal ? scrub(meta.journal) : undefined,
                          meta.year ? String(meta.year) : undefined,
                          `${paper.pageCount} 页`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        ) : (
          allKnownPublicItems.length === 0 && (
            <p
              style={{
                margin: 0,
                fontSize: 12.5,
                color: "var(--graphite)",
              }}
            >
              暂无已选论文，可先在「全网公开接口查阅」检索并点击「加入对比矩阵」，或导入本地
              PDF。
            </p>
          )
        )}
      </section>

      {matrixRows.length === 0 ? (
        <div className="paper-lookup-empty">
          <Icon name="grid" size={26} />
          <strong>
            请在上方勾选至少 1–2 篇全网查阅文献或本地 PDF 生成横向对比矩阵
          </strong>
          <p>
            系统将自动从 Europe PMC 开放全文片段、公开摘要及本地 PDF
            全文中确定性抽取定量指标（产率、选择性、温度时间、TOF/TON、R²
            等）并保留出处溯源。
          </p>
        </div>
      ) : (
        <>
          <div className="paper-lookup-matrix-toolbar">
            <div className="paper-lookup-matrix-actions">
              {aiSynthesizing ? (
                <button
                  type="button"
                  className="paper-lookup-action-btn"
                  onClick={onCancelAiComparison}
                >
                  <Icon name="close" size={13} />
                  <span>停止 AI 归纳</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                  disabled={matrixRows.length < 2}
                  onClick={onRunAiComparison}
                >
                  <Icon name="spark" size={13} />
                  <span>AI 深度归纳对比</span>
                </button>
              )}
            </div>

            <div className="paper-lookup-matrix-actions">
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={() =>
                  downloadText(
                    "论文横向对比矩阵.md",
                    exportComparisonMatrixMarkdown(matrixRows, citationStyle),
                  )
                }
              >
                <Icon name="document" size={13} />
                <span>导出对比表 (.md)</span>
              </button>
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={() =>
                  downloadText(
                    "论文横向对比矩阵.csv",
                    exportComparisonMatrixCsv(matrixRows, citationStyle),
                    "text/csv;charset=utf-8",
                  )
                }
              >
                <Icon name="chart" size={13} />
                <span>导出 Excel CSV (.csv)</span>
              </button>
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={onSaveMatrixToProjectNote}
              >
                <Icon name="note" size={13} />
                <span>存入当前研究笔记</span>
              </button>
            </div>
          </div>

          <section
            className="paper-lookup-ai-card"
            aria-label="多篇文献横向归纳"
          >
            <div className="paper-lookup-ai-card-header">
              <strong>
                {aiSynthesisText
                  ? "多篇方法学与定量证据横向归纳"
                  : "确定性跨篇证据概览（无需联网 AI 即可实时核查）"}
              </strong>
              {aiSynthesisText && (
                <button
                  type="button"
                  className="paper-lookup-action-btn"
                  onClick={onClearAiSynthesis}
                >
                  切换回离线概览
                </button>
              )}
            </div>
            <MarkdownText
              text={scrub(aiSynthesisText || deterministicCrossSynthesis)}
            />
          </section>

          <div className="paper-lookup-table-wrap">
            <table className="paper-lookup-table">
              <thead>
                <tr>
                  <th style={{ width: "22%" }}>题名 / 年份 / 期刊 / DOI</th>
                  <th style={{ width: "24%" }}>摘要与核心方法</th>
                  <th style={{ width: "25%" }}>
                    原文定量指标与实验条件 [p.X]
                  </th>
                  <th style={{ width: "15%" }}>核心概念</th>
                  <th style={{ width: "14%" }}>来源状态与研究笔记</th>
                </tr>
              </thead>
              <tbody>
                {matrixRows.map((row) => (
                  <tr key={row.paperId}>
                    <td>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 5,
                        }}
                      >
                        <div className="paper-lookup-hit-title-group">
                          <strong style={{ fontSize: 13 }}>
                            {renderScientificText(scrub(row.title))}
                          </strong>
                          <EditorialAlertBadge
                            isRetracted={row.isRetracted}
                            editorialAlerts={row.editorialAlerts}
                          />
                        </div>
                        <span
                          style={{
                            fontSize: 11.5,
                            color: "var(--graphite)",
                          }}
                        >
                          {scrub(row.authorsLabel)}
                          {row.journal ? ` · ${scrub(row.journal)}` : ""}
                          {row.year ? ` (${row.year})` : ""}
                        </span>
                        <VenueMetricsBadge venueMetrics={row.venueMetrics} />
                        {row.doi && (
                          <span
                            className="paper-lookup-badge paper-lookup-badge--doi"
                            title={`DOI: ${row.doi}`}
                          >
                            DOI: {row.doi}
                          </span>
                        )}
                        <div>
                          {row.sourceType === "paper" ? (
                            <button
                              type="button"
                              className="paper-lookup-page-jump"
                              onClick={() =>
                                onOpenLocalPaperReader(row.paperId, 1)
                              }
                            >
                              打开阅读器 [p.1]
                            </button>
                          ) : (
                            row.doi && (
                              <a
                                href={`https://doi.org/${encodeURI(row.doi)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="paper-lookup-page-jump"
                                style={{ textDecoration: "none" }}
                              >
                                DOI 原文页 ↗
                              </a>
                            )
                          )}
                        </div>
                      </div>
                    </td>

                    <td>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <span>{scrub(row.coreSummary)}</span>
                        {row.coreSummaryPage !== undefined && (
                          <div>
                            <button
                              type="button"
                              className="paper-lookup-page-jump"
                              title={`跳转至第 ${row.coreSummaryPage} 页`}
                              onClick={() =>
                                onOpenLocalPaperReader(
                                  row.paperId,
                                  row.coreSummaryPage,
                                )
                              }
                            >
                              [p.{row.coreSummaryPage}]
                            </button>
                          </div>
                        )}
                      </div>
                    </td>

                    <td>
                      {row.detectedMetricItems.length > 0 ? (
                        <div className="paper-lookup-metric-list">
                          {row.detectedMetricItems.map((item, mIdx) => (
                            <span
                              key={`${row.paperId}-m-${mIdx}`}
                              className="paper-lookup-metric-pill"
                            >
                              <span>{scrub(item.expression)}</span>
                              {item.pageNumber !== undefined && (
                                <button
                                  type="button"
                                  className="paper-lookup-page-jump"
                                  title={`跳转至 PDF 阅读器第 ${item.pageNumber} 页核对原文`}
                                  onClick={() =>
                                    onOpenLocalPaperReader(
                                      row.paperId,
                                      item.pageNumber,
                                      item.expression,
                                    )
                                  }
                                >
                                  [p.{item.pageNumber}]
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span
                          style={{
                            color: "var(--graphite)",
                            fontSize: 12,
                          }}
                        >
                          未检出原文定量数值（绝不伪造）
                        </span>
                      )}
                    </td>

                    <td>
                      {row.keyConcepts.length > 0 ? (
                        <div className="paper-lookup-concept-pills">
                          {row.keyConcepts.map((concept) => (
                            <span
                              key={concept}
                              className="paper-lookup-badge"
                              style={{ cursor: "pointer" }}
                              title="点击以此概念跨篇检索"
                              onClick={() =>
                                onConceptClick(concept, row.sourceType)
                              }
                            >
                              {scrub(concept)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span style={{ color: "var(--graphite)" }}>—</span>
                      )}
                    </td>

                    <td>
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        {row.bookmarkPages.length > 0 && (
                          <div className="paper-lookup-metric-list">
                            {row.bookmarkPages.map((pg) => (
                              <button
                                key={pg}
                                type="button"
                                className="paper-lookup-page-jump"
                                title={`跳转至书签第 ${pg} 页`}
                                onClick={() =>
                                  onOpenLocalPaperReader(row.paperId, pg)
                                }
                              >
                                书签 [p.{pg}]
                              </button>
                            ))}
                          </div>
                        )}
                        <span
                          style={{
                            fontSize: 12,
                            color: "var(--graphite)",
                          }}
                        >
                          {scrub(row.bookmarksAndNotes)}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <section
            className="paper-lookup-conditions-panel"
            data-testid="paper-lookup-conditions-panel"
            aria-label="文献反应条件结构化提取与实验设计联动"
          >
            <div className="paper-lookup-ai-card-header">
              <div className="paper-lookup-hit-title-group">
                <Icon name="flask" size={15} />
                <strong>文献反应条件结构化提取与实验设计联动</strong>
                <span className="paper-lookup-badge paper-lookup-badge--source">
                  检出 {extractedReactionConditions.length} 条可溯源实验条件 ·
                  未提及项标 —（零伪造）
                </span>
              </div>

              <div className="paper-lookup-matrix-actions">
                <button
                  type="button"
                  data-testid="paper-lookup-handoff-design"
                  className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                  onClick={onHandoffConditionsToDesign}
                >
                  <Icon name="flask" size={13} />
                  <span>提取因子范围至实验设计 (/design)</span>
                </button>
              </div>
            </div>

            {extractedReactionConditions.length === 0 ? (
              <div
                style={{
                  fontSize: 12.5,
                  color: "var(--graphite)",
                  lineHeight: 1.5,
                }}
              >
                当前对比文献的公开摘要或已缓存页中暂未检出显式反应条件（温度、时间、溶剂、催化剂或产率），绝不伪造任何实验数值。您仍可点击右上角「提取因子范围至实验设计
                (/design)」载入待人工核定的基础实验骨架，或先拉取公开 OA PDF
                全文后再提取。
              </div>
            ) : (
              <div className="paper-lookup-table-wrap">
                <table className="paper-lookup-table">
                  <thead>
                    <tr>
                      <th>溯源角标</th>
                      <th>催化剂与用量</th>
                      <th>溶剂</th>
                      <th>温度</th>
                      <th>时间</th>
                      <th>气氛 / 光源</th>
                      <th>检测方法</th>
                      <th>产率 / 选择性</th>
                      <th>原文证据句</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extractedReactionConditions.map((cond, cIdx) => (
                      <tr key={`${cond.sourceRef}-${cIdx}`}>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {cond.paperId && cond.pageNumber ? (
                            <button
                              type="button"
                              className="paper-lookup-page-jump"
                              title={`跳转至《${scrub(cond.paperTitle)}》第 ${cond.pageNumber} 页`}
                              onClick={() =>
                                onOpenLocalPaperReader(
                                  cond.paperId!,
                                  cond.pageNumber!,
                                )
                              }
                            >
                              {cond.sourceRef}
                            </button>
                          ) : (
                            <span className="paper-lookup-badge paper-lookup-badge--page">
                              {cond.sourceRef}
                            </span>
                          )}
                        </td>
                        <td>
                          {[cond.catalyst, cond.catalystLoading]
                            .filter(Boolean)
                            .join(" · ") || "—"}
                        </td>
                        <td>{cond.solvent ?? "—"}</td>
                        <td>{cond.temperatureRaw ?? "—"}</td>
                        <td>{cond.timeRaw ?? "—"}</td>
                        <td>{cond.lightOrOxidant ?? "—"}</td>
                        <td>{cond.analyticalMethod ?? "—"}</td>
                        <td>
                          {cond.yieldOrSelectivity ? (
                            <span className="paper-lookup-metric-pill">
                              {scrub(cond.yieldOrSelectivity)}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="paper-lookup-conditions-evidence">
                          {cond.evidenceSnippet
                            ? scrub(cond.evidenceSnippet)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <LookupSotaBenchmarkCard
        projectId={effectiveProjectID}
        topicQuery={topicQuery.trim() || "文献催化反应体系"}
        extractedConditions={extractedReactionConditions}
        onNavigateWorkspace={onNavigateWorkspace}
        onFeedback={onFeedback}
      />

      <LookupSiAndTableCard
        projectId={effectiveProjectID}
        sources={siAndTableSources}
        onNavigateWorkspace={onNavigateWorkspace}
        onFeedback={onFeedback}
      />
    </>
  );
}
