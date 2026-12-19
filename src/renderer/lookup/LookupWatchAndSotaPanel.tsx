import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { anonymizeText, getBlindReviewState, subscribeBlindReviewState } from "../../shared/anonymize";
import type {
  LiteratureWatchDigest,
  LiteratureWatchKind,
  LiteratureWatchSubscription,
  MeasuredExperimentPoint,
} from "../../shared/literature/advancedLookupContracts";
import type { ExtractedReactionConditionRow, PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import { diagnoseMeasuredVsLiteratureSota, extractLiteratureSotaPoints } from "../../shared/literature/sotaBenchmarkDiagnosis";
import type { UnifiedLiteratureRecord } from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { downloadText } from "../utils/download";
import type { PublicLiteratureCapableAPI } from "./paperLookupEngine";
import {
  SOTA_STATUS_META,
  WATCH_KIND_LABELS,
  WATCH_KIND_PLACEHOLDERS,
  buildSotaScatterGeometry,
  collectUniqueWatchDigestItems,
  ensureAndRunWatchDigest,
  executeWatchLookupRequest,
  loadProjectMeasuredPoints,
  mergeWatchItemsAndRefresh,
  resolveProjectSnapshotLoader,
  triggerSotaOptimizationHandoff,
  writeTextToClipboardSafe,
  type SotaChartPointGeometry,
  type SotaScatterChartGeometry,
} from "./sotaPanelHelpers";
import {
  deleteWatchSubscription,
  getLatestProjectWatchDigest,
  listWatchSubscriptions,
  markWatchSubscriptionRead,
  upsertWatchSubscription,
} from "./topicWatchStore";

export {
  buildSotaScatterGeometry,
  loadProjectMeasuredPoints,
  triggerSotaOptimizationHandoff,
  type SotaChartPointGeometry,
  type SotaScatterChartGeometry,
};

function useBlindReviewScrub(): (value: string) => string {
  const blindReview = useSyncExternalStore(subscribeBlindReviewState, getBlindReviewState, getBlindReviewState);
  return useCallback((value: string) => (blindReview.enabled ? anonymizeText(value) : value), [blindReview.enabled]);
}

export interface LookupTopicWatchBarProps {
  readonly projectId: string;
  readonly currentQuery?: string;
  readonly currentKnownItems?: readonly PublicLookupPaperItem[];
  readonly literature?: PublicLiteratureCapableAPI;
  readonly localPapers?: readonly Paper[];
  readonly literatureRecords?: readonly UnifiedLiteratureRecord[];
  readonly lookupFn?: (req: {
    query: string;
    expandedQueries?: string[];
    limit?: number;
  }) => Promise<{ items: PublicLookupPaperItem[] }>;
  readonly onMergeItems?: (items: readonly PublicLookupPaperItem[]) => void;
  readonly onMergeSingleItem?: (item: PublicLookupPaperItem) => void;
  readonly onFeedback?: (message: string) => void;
  readonly initialDigest?: LiteratureWatchDigest;
  readonly initialDigestExpanded?: boolean;
}

export function LookupTopicWatchBar({
  projectId,
  currentQuery = "",
  currentKnownItems,
  literature,
  localPapers,
  literatureRecords,
  lookupFn,
  onMergeItems,
  onMergeSingleItem,
  onFeedback,
  initialDigest,
  initialDigestExpanded,
}: LookupTopicWatchBarProps) {
  const scrub = useBlindReviewScrub();

  const [subscriptions, setSubscriptions] = useState<LiteratureWatchSubscription[]>(
    () => listWatchSubscriptions(projectId),
  );
  const [digest, setDigest] = useState<LiteratureWatchDigest | undefined>(
    () => initialDigest ?? getLatestProjectWatchDigest(projectId),
  );
  const [digestExpanded, setDigestExpanded] = useState<boolean>(() =>
    Boolean(initialDigestExpanded ?? (initialDigest && initialDigest.totalNewCount > 0)),
  );
  const [kind, setKind] = useState<LiteratureWatchKind>("topic");
  const [identifierInput, setIdentifierInput] = useState<string>("");
  const [labelInput, setLabelInput] = useState<string>("");
  const [intervalHours, setIntervalHours] = useState<number>(168);
  const [runningCheck, setRunningCheck] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>("");

  useEffect(() => {
    setSubscriptions(listWatchSubscriptions(projectId));
    setDigest(getLatestProjectWatchDigest(projectId) ?? initialDigest);
  }, [initialDigest, projectId]);

  const notify = useCallback(
    (msg: string) => {
      setStatusMessage(msg);
      onFeedback?.(msg);
    },
    [onFeedback],
  );

  const resolvedLookupFn = useCallback(
    (req: { query: string; expandedQueries?: string[]; limit?: number }) =>
      executeWatchLookupRequest(req, { lookupFn, literature, localPapers, literatureRecords }),
    [literature, literatureRecords, localPapers, lookupFn],
  );

  const totalUnreadCount = useMemo(
    () => subscriptions.reduce((sum, sub) => sum + sub.unreadNewCount, 0),
    [subscriptions],
  );

  const handleAddSubscription = useCallback(
    (override?: {
      kind: LiteratureWatchKind;
      queryOrIdentifier: string;
      label?: string;
      seedKnownItems?: readonly PublicLookupPaperItem[];
    }) => {
      const targetQuery = (override?.queryOrIdentifier ?? identifierInput).trim();
      if (!targetQuery) {
        notify("请输入课题关键词、作者 ORCID 或期刊 ISSN 后再添加追踪订阅。");
        return undefined;
      }
      const targetKind = override?.kind ?? kind;
      const targetLabel = (override?.label ?? labelInput).trim() || targetQuery;
      const created = upsertWatchSubscription({
        projectId,
        kind: targetKind,
        label: targetLabel,
        queryOrIdentifier: targetQuery,
        enabled: true,
        intervalHours,
        seedKnownItems: override?.seedKnownItems,
      });
      setSubscriptions(listWatchSubscriptions(projectId));
      if (!override) {
        setIdentifierInput("");
        setLabelInput("");
      }
      notify(`已开启${WATCH_KIND_LABELS[targetKind]}自动追踪：《${scrub(created.label)}》`);
      return created;
    },
    [identifierInput, intervalHours, kind, labelInput, notify, projectId, scrub],
  );

  const handleSubscribeCurrentQuery = useCallback(() => {
    const trimmed = currentQuery.trim();
    if (!trimmed) return;
    handleAddSubscription({
      kind: "topic",
      queryOrIdentifier: trimmed,
      label: trimmed,
      seedKnownItems: currentKnownItems,
    });
  }, [currentKnownItems, currentQuery, handleAddSubscription]);

  const handleDeleteSubscription = useCallback(
    (subscriptionId: string, label: string) => {
      deleteWatchSubscription(projectId, subscriptionId);
      setSubscriptions(listWatchSubscriptions(projectId));
      notify(`已移除追踪订阅：《${scrub(label)}》`);
    },
    [notify, projectId, scrub],
  );

  const handleMarkRead = useCallback(
    (subscriptionId: string) => {
      markWatchSubscriptionRead(projectId, subscriptionId);
      setSubscriptions(listWatchSubscriptions(projectId));
    },
    [projectId],
  );

  const handleRunWatchDigestNow = useCallback(async () => {
    setRunningCheck(true);
    try {
      const outcome = await ensureAndRunWatchDigest({
        projectId,
        identifierInput,
        currentQuery,
        kind,
        labelInput,
        intervalHours,
        lookupFn: resolvedLookupFn,
      });
      if (!outcome.ok) {
        notify(outcome.message);
        return;
      }
      setSubscriptions(outcome.subscriptions);
      setDigest(outcome.digest);
      setDigestExpanded(true);
      notify(
        `已完成 ${outcome.digest.totalSubscriptionsChecked} 项课题追踪巡检，新发现 ${outcome.digest.totalNewCount} 篇文献并生成《项目课题追踪新文献简报》。`,
      );
    } catch (cause) {
      notify(
        cause instanceof Error
          ? `课题追踪巡检失败：${cause.message}`
          : "课题追踪巡检未完成，请稍后重试。",
      );
    } finally {
      setRunningCheck(false);
    }
  }, [currentQuery, identifierInput, intervalHours, kind, labelInput, notify, projectId, resolvedLookupFn]);

  const allDigestItems = useMemo(
    () => collectUniqueWatchDigestItems(digest, subscriptions),
    [digest, subscriptions],
  );

  const handleMergeAllDigestItems = useCallback(() => {
    if (allDigestItems.length === 0) {
      notify("当前简报暂无待并入的新文献。");
      return;
    }
    const unreadIds = subscriptions.filter((s) => s.unreadNewCount > 0).map((s) => s.id);
    setSubscriptions(
      mergeWatchItemsAndRefresh({
        projectId,
        items: allDigestItems,
        subscriptionIdsToMarkRead: unreadIds,
        onMergeItems,
        onMergeSingleItem,
      }),
    );
    notify(`已将简报中的 ${allDigestItems.length} 篇新文献并入当前查阅结果。`);
  }, [allDigestItems, notify, onMergeItems, onMergeSingleItem, projectId, subscriptions]);

  const handleMergeOneItem = useCallback(
    (item: PublicLookupPaperItem, subscriptionId?: string) => {
      setSubscriptions(
        mergeWatchItemsAndRefresh({
          projectId,
          items: [item],
          subscriptionIdsToMarkRead: subscriptionId ? [subscriptionId] : [],
          onMergeItems,
          onMergeSingleItem,
        }),
      );
      notify(`已将《${scrub(item.title)}》并入当前查阅结果。`);
    },
    [notify, onMergeItems, onMergeSingleItem, projectId, scrub],
  );

  const handleExportDigestMarkdown = useCallback(() => {
    if (!digest?.digestMarkdown) return;
    downloadText(
      "项目课题追踪新文献简报.md",
      digest.digestMarkdown,
      "text/markdown;charset=utf-8",
    );
    notify("已导出《项目课题追踪新文献简报》(.md)。");
  }, [digest, notify]);

  const isCurrentQuerySubscribed = useMemo(() => {
    const trimmed = currentQuery.trim().toLowerCase();
    return Boolean(
      trimmed && subscriptions.some((s) => s.queryOrIdentifier.trim().toLowerCase() === trimmed),
    );
  }, [currentQuery, subscriptions]);

  return (
    <section
      className="paper-lookup-glass-panel"
      data-testid="paper-lookup-watch-panel"
      aria-label="项目课题追踪与自动简报订阅栏"
    >
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="spark" size={15} />
          <strong>课题关键词 / 作者 ORCID / 期刊 ISSN 自动追踪 (Watch)</strong>
          <span className="paper-lookup-badge paper-lookup-badge--source">
            已订阅 {subscriptions.length} 项
          </span>
          {totalUnreadCount > 0 && (
            <span
              className="paper-lookup-badge paper-lookup-badge--new"
              data-testid="paper-lookup-watch-total-new"
            >
              NEW +{totalUnreadCount} 篇未读
            </span>
          )}
        </div>

        <div className="paper-lookup-matrix-actions">
          {currentQuery.trim() && !isCurrentQuerySubscribed && (
            <button
              type="button"
              data-testid="paper-lookup-watch-subscribe-current-btn"
              className="paper-lookup-action-btn"
              onClick={handleSubscribeCurrentQuery}
            >
              <Icon name="star" size={12} />
              <span>订阅当前课题</span>
            </button>
          )}

          {digest && (
            <button
              type="button"
              className="paper-lookup-action-btn"
              onClick={() => setDigestExpanded((prev) => !prev)}
            >
              <Icon name="book" size={12} />
              <span>
                {digestExpanded
                  ? "收起新文献简报"
                  : `展开《项目课题追踪新文献简报》(${digest.totalNewCount})`}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="paper-lookup-watch-run-btn"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            disabled={runningCheck}
            onClick={() => void handleRunWatchDigestNow()}
          >
            <Icon name="refresh" size={13} />
            <span>{runningCheck ? "正在巡检生成简报…" : "立即巡检生成简报"}</span>
          </button>
        </div>
      </div>

      <form
        className="paper-lookup-scope-row"
        onSubmit={(e) => {
          e.preventDefault();
          handleAddSubscription();
        }}
      >
        <label className="paper-lookup-field">
          <span>监控维度</span>
          <select
            className="paper-lookup-select"
            aria-label="追踪订阅类型"
            data-testid="paper-lookup-watch-kind-select"
            value={kind}
            onChange={(e) => setKind(e.target.value as LiteratureWatchKind)}
          >
            <option value="topic">课题关键词</option>
            <option value="author">作者 ORCID</option>
            <option value="journal">期刊 ISSN</option>
          </select>
        </label>

        <input
          type="text"
          className="paper-lookup-inline-filter"
          style={{ flex: "1 1 240px", height: 31 }}
          aria-label="追踪关键词或标识符"
          data-testid="paper-lookup-watch-input"
          placeholder={WATCH_KIND_PLACEHOLDERS[kind]}
          value={identifierInput}
          onChange={(e) => setIdentifierInput(e.target.value)}
        />

        <input
          type="text"
          className="paper-lookup-inline-filter"
          style={{ minWidth: 150, height: 31 }}
          aria-label="订阅显示备注名"
          placeholder="备注标签（可选）"
          value={labelInput}
          onChange={(e) => setLabelInput(e.target.value)}
        />

        <label className="paper-lookup-field">
          <span>周期</span>
          <select
            className="paper-lookup-select"
            aria-label="自动巡检周期"
            value={intervalHours}
            onChange={(e) => setIntervalHours(Number(e.target.value) || 168)}
          >
            <option value={24}>每 24 小时</option>
            <option value={168}>每周简报 (7天)</option>
          </select>
        </label>

        <button
          type="submit"
          data-testid="paper-lookup-watch-add-btn"
          className="paper-lookup-action-btn paper-lookup-action-btn--primary"
          disabled={!identifierInput.trim()}
        >
          <Icon name="star" size={12} />
          <span>添加追踪订阅</span>
        </button>
      </form>

      {subscriptions.length > 0 && (
        <div className="paper-lookup-snapshot-list" aria-label="当前活跃文献追踪订阅列表">
          {subscriptions.map((sub) => (
            <span
              key={sub.id}
              className="paper-lookup-snapshot-pill"
              data-testid="paper-lookup-watch-sub-pill"
              data-active={sub.unreadNewCount > 0 ? "true" : undefined}
            >
              <span
                className="paper-lookup-badge paper-lookup-badge--source"
                style={{ height: 19, fontSize: 10.5 }}
              >
                {WATCH_KIND_LABELS[sub.kind]}
              </span>
              <button
                type="button"
                className="paper-lookup-snapshot-restore"
                title={`${WATCH_KIND_LABELS[sub.kind]}：${scrub(sub.queryOrIdentifier)}`}
                onClick={() => {
                  if (sub.unreadNewCount > 0) handleMarkRead(sub.id);
                  if (digest) setDigestExpanded(true);
                }}
              >
                <span className="paper-lookup-snapshot-restore-text">{scrub(sub.label)}</span>
              </button>
              {sub.unreadNewCount > 0 && (
                <span
                  className="paper-lookup-badge paper-lookup-badge--new"
                  data-testid="paper-lookup-watch-unread-badge"
                  style={{ height: 18, padding: "0 6px" }}
                >
                  NEW +{sub.unreadNewCount}
                </span>
              )}
              <button
                type="button"
                className="paper-lookup-snapshot-icon-btn"
                aria-label={`移除订阅 ${scrub(sub.label)}`}
                title="移除该追踪订阅"
                onClick={() => handleDeleteSubscription(sub.id, sub.label)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {statusMessage && (
        <div
          style={{ fontSize: 12, color: "var(--system-blue-strong)", fontWeight: 560 }}
          role="status"
        >
          {statusMessage}
        </div>
      )}

      {digest && digestExpanded && (
        <div
          className="paper-lookup-ai-card"
          data-testid="paper-lookup-watch-digest"
          aria-label="项目课题追踪新文献简报"
        >
          <div className="paper-lookup-ai-card-header">
            <div className="paper-lookup-hit-title-group">
              <Icon name="book" size={15} />
              <strong>《项目课题追踪新文献简报》</strong>
              <span className="paper-lookup-badge paper-lookup-badge--source">
                巡检 {digest.totalSubscriptionsChecked} 项订阅
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--new">
                NEW +{digest.totalNewCount} 篇
              </span>
            </div>

            <div className="paper-lookup-matrix-actions">
              <button
                type="button"
                data-testid="paper-lookup-watch-merge-btn"
                className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                disabled={allDigestItems.length === 0}
                onClick={handleMergeAllDigestItems}
              >
                <Icon name="grid" size={12} />
                <span>并入当前查阅结果 ({allDigestItems.length})</span>
              </button>
              <button
                type="button"
                data-testid="paper-lookup-watch-export-md-btn"
                className="paper-lookup-action-btn"
                onClick={handleExportDigestMarkdown}
              >
                <Icon name="document" size={12} />
                <span>导出简报 .md</span>
              </button>
            </div>
          </div>

          {digest.entries.some((entry) => entry.newItems.length > 0) && (
            <div className="paper-lookup-hit-list" style={{ marginBottom: 10 }}>
              {digest.entries.map((entry) =>
                entry.newItems.map((item) => (
                  <div
                    key={`${entry.subscriptionId}-${item.id}`}
                    className="paper-lookup-snowball-item"
                  >
                    <div className="paper-lookup-hit-top">
                      <div className="paper-lookup-hit-title-group">
                        <span className="paper-lookup-badge paper-lookup-badge--new">NEW</span>
                        <span className="paper-lookup-badge paper-lookup-badge--source">
                          {WATCH_KIND_LABELS[entry.kind]} · {scrub(entry.label)}
                        </span>
                        <strong>{scrub(item.title)}</strong>
                        {item.isOpenAccess && (
                          <span className="paper-lookup-badge paper-lookup-badge--oa">
                            OA 开放全文
                          </span>
                        )}
                        {item.isRetracted && (
                          <span className="paper-lookup-badge paper-lookup-badge--retracted">
                            ⚠️ 已撤稿
                          </span>
                        )}
                        {item.doi && (
                          <span className="paper-lookup-badge paper-lookup-badge--doi">
                            DOI: {item.doi}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() => handleMergeOneItem(item, entry.subscriptionId)}
                      >
                        <Icon name="grid" size={12} />
                        <span>并入当前查阅结果</span>
                      </button>
                    </div>
                    <div className="paper-lookup-web-meta-line">
                      <span>{item.authors.slice(0, 4).join(", ") || "作者待核"}</span>
                      {item.journal && <span>· {scrub(item.journal)}</span>}
                      {item.year && <span>· {item.year}</span>}
                    </div>
                  </div>
                )),
              )}
            </div>
          )}

          <MarkdownText text={scrub(digest.digestMarkdown)} />
        </div>
      )}
    </section>
  );
}

// ============================================================================
// Direction 5: Measured Results vs Literature SOTA Benchmark Overlay Card
// ============================================================================

export interface LookupSotaBenchmarkCardProps {
  readonly projectId: string;
  readonly topicQuery: string;
  readonly extractedConditions: readonly ExtractedReactionConditionRow[];
  readonly onNavigateWorkspace?: (ws: string, sub?: string) => void;
  readonly unifiedSkills?: {
    readonly loadProjectSnapshot?: (projectId: string) => Promise<unknown>;
  };
  readonly initialMeasuredPoints?: readonly MeasuredExperimentPoint[];
  readonly onFeedback?: (message: string) => void;
}

export function LookupSotaBenchmarkCard({
  projectId,
  topicQuery,
  extractedConditions,
  onNavigateWorkspace,
  unifiedSkills,
  initialMeasuredPoints,
  onFeedback,
}: LookupSotaBenchmarkCardProps) {
  const scrub = useBlindReviewScrub();

  const [measuredPoints, setMeasuredPoints] = useState<readonly MeasuredExperimentPoint[]>(
    () => initialMeasuredPoints ?? [],
  );
  const [loadingSnapshot, setLoadingSnapshot] = useState<boolean>(false);
  const [copiedDiscussion, setCopiedDiscussion] = useState<boolean>(false);

  useEffect(() => {
    if (!resolveProjectSnapshotLoader(unifiedSkills)) {
      if (initialMeasuredPoints) setMeasuredPoints(initialMeasuredPoints);
      return;
    }

    let active = true;
    setLoadingSnapshot(true);
    void loadProjectMeasuredPoints({ projectId, unifiedSkills })
      .then((pts) => {
        if (active) {
          setMeasuredPoints(pts.length > 0 || !initialMeasuredPoints ? pts : initialMeasuredPoints);
        }
      })
      .catch(() => {
        if (active && initialMeasuredPoints) setMeasuredPoints(initialMeasuredPoints);
      })
      .finally(() => {
        if (active) setLoadingSnapshot(false);
      });

    return () => {
      active = false;
    };
  }, [initialMeasuredPoints, projectId, unifiedSkills]);

  const literaturePoints = useMemo(
    () => extractLiteratureSotaPoints(extractedConditions),
    [extractedConditions],
  );
  const effectiveTopic = topicQuery.trim() || "文献反应体系 SOTA 基准";

  const diagnosis = useMemo(
    () =>
      diagnoseMeasuredVsLiteratureSota({
        topicTitle: effectiveTopic,
        literaturePoints,
        measuredPoints,
      }),
    [effectiveTopic, literaturePoints, measuredPoints],
  );

  const chart = useMemo(
    () =>
      buildSotaScatterGeometry({
        literaturePoints,
        measuredPoints,
        literatureBestYield: diagnosis.literatureBestYield,
      }),
    [diagnosis.literatureBestYield, literaturePoints, measuredPoints],
  );

  const statusMeta = SOTA_STATUS_META[diagnosis.status];

  const handleCopyDiscussion = useCallback(async () => {
    const paragraph = scrub(diagnosis.discussionDraftParagraph);
    if (!paragraph) return;
    const copied = await writeTextToClipboardSafe(paragraph);
    if (copied) {
      setCopiedDiscussion(true);
      onFeedback?.("已复制论文 Discussion 文献 SOTA 对比段落至剪贴板。");
      if (typeof window !== "undefined") {
        window.setTimeout(() => setCopiedDiscussion(false), 2600);
      }
    } else {
      onFeedback?.("复制失败，请手动选中下方 Discussion 对比段落复制。");
    }
  }, [diagnosis.discussionDraftParagraph, onFeedback, scrub]);

  const handleHandoffToOptimization = useCallback(() => {
    triggerSotaOptimizationHandoff({
      projectId,
      topicQuery: effectiveTopic,
      sotaPoints: literaturePoints,
      onNavigateWorkspace,
    });
    onFeedback?.(`已将 ${literaturePoints.length} 组文献 SOTA 基准推送至条件优化 (/optimization)。`);
  }, [effectiveTopic, literaturePoints, onFeedback, onNavigateWorkspace, projectId]);

  return (
    <section
      className="paper-lookup-conditions-panel"
      data-testid="paper-lookup-sota-card"
      aria-label="文献 SOTA 基准与本项目实测结果叠加诊断卡片"
    >
      <div className="paper-lookup-matrix-toolbar">
        <div className="paper-lookup-hit-title-group">
          <Icon name="chart" size={16} />
          <strong>本项目实测结果 vs 文献 SOTA 基准叠加诊断</strong>
          <span className={statusMeta.badgeClass}>{statusMeta.label}</span>
          {literaturePoints.length > 0 && (
            <span className="paper-lookup-badge paper-lookup-badge--page">
              文献最高 {diagnosis.literatureBestYield.toFixed(1)}% {diagnosis.literatureBestRef}
            </span>
          )}
          {typeof diagnosis.measuredBestYield === "number" && (
            <span className="paper-lookup-badge paper-lookup-badge--doi">
              实测最高 {diagnosis.measuredBestYield.toFixed(1)}%
              {typeof diagnosis.yieldDeltaPercent === "number"
                ? ` (${diagnosis.yieldDeltaPercent >= 0 ? "+" : ""}${diagnosis.yieldDeltaPercent.toFixed(1)}%)`
                : ""}
            </span>
          )}
          {loadingSnapshot && <span className="paper-lookup-badge">正在读取项目实测快照…</span>}
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            data-testid="paper-lookup-copy-discussion-btn"
            className="paper-lookup-action-btn"
            disabled={!diagnosis.discussionDraftParagraph}
            onClick={() => void handleCopyDiscussion()}
          >
            <Icon name={copiedDiscussion ? "check" : "copy"} size={12} />
            <span>
              {copiedDiscussion ? "已复制 Discussion 段落 ✓" : "复制 Discussion 对比段落"}
            </span>
          </button>

          <button
            type="button"
            data-testid="paper-lookup-handoff-optimization"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            disabled={literaturePoints.length === 0}
            onClick={handleHandoffToOptimization}
          >
            <Icon name="flask" size={13} />
            <span>推送 SOTA 基准至条件优化 (/optimization)</span>
          </button>
        </div>
      </div>

      {literaturePoints.length === 0 && measuredPoints.length === 0 ? (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px dashed var(--line-strong)",
            fontSize: 12.5,
            color: "var(--graphite)",
          }}
        >
          在上方对比矩阵勾选含收率/转化率（%）的文献或在本项目记录实验优化/谱学定量结果后，将自动绘制「文献
          SOTA 基准菱形点 vs 本项目实测圆点」叠加对比图。
        </div>
      ) : (
        <>
          <div className="paper-lookup-table-wrap" style={{ padding: "10px 12px" }}>
            <div
              className="paper-lookup-web-meta-line"
              style={{ justifyContent: "space-between", marginBottom: 6 }}
            >
              <span>
                <strong style={{ color: "#b45309" }}>◆</strong> 文献 SOTA 基准菱形点 (
                {literaturePoints.length}) · <strong style={{ color: "#2563eb" }}>●</strong>{" "}
                本项目实测圆点 ({measuredPoints.length}) ·{" "}
                <span style={{ color: "#b45309" }}>--- SOTA 最优虚线</span>
              </span>
              <span>横轴：{chart.xAxisLabel} · 纵轴：收率 Yield (%)</span>
            </div>

            <svg
              viewBox={`0 0 ${chart.width} ${chart.height}`}
              width="100%"
              style={{ maxHeight: 244, display: "block" }}
              role="img"
              aria-label="文献 SOTA 基准菱形点与本项目实测圆点双序列对比散点图"
              data-testid="paper-lookup-sota-svg"
            >
              {chart.yTicks.map((tick) => (
                <g key={`y-${tick.label}`}>
                  <line x1={chart.plotLeft} y1={tick.y} x2={chart.plotLeft + chart.plotWidth} y2={tick.y} stroke="rgba(148, 163, 184, 0.25)" strokeWidth={1} />
                  <text x={chart.plotLeft - 8} y={tick.y + 4} textAnchor="end" fontSize={10.5} fill="currentColor" opacity={0.72}>
                    {tick.label}
                  </text>
                </g>
              ))}

              <line
                x1={chart.plotLeft}
                y1={chart.plotTop + chart.plotHeight}
                x2={chart.plotLeft + chart.plotWidth}
                y2={chart.plotTop + chart.plotHeight}
                stroke="rgba(100, 116, 139, 0.48)"
                strokeWidth={1.2}
              />
              {chart.xTicks.map((tick, idx) => (
                <text key={`x-${idx}-${tick.label}`} x={tick.x} y={chart.plotTop + chart.plotHeight + 18} textAnchor="middle" fontSize={10.5} fill="currentColor" opacity={0.76}>
                  {tick.label}
                </text>
              ))}

              {typeof chart.sotaBestY === "number" && (
                <g data-testid="paper-lookup-sota-best-line">
                  <line x1={chart.plotLeft} y1={chart.sotaBestY} x2={chart.plotLeft + chart.plotWidth} y2={chart.sotaBestY} stroke="#d97706" strokeWidth={1.8} strokeDasharray="6 4" />
                  <text x={chart.plotLeft + chart.plotWidth - 4} y={Math.max(14, chart.sotaBestY - 5)} textAnchor="end" fontSize={10.5} fontWeight={650} fill="#b45309">
                    SOTA 最优 {diagnosis.literatureBestYield.toFixed(1)}% {diagnosis.literatureBestRef}
                  </text>
                </g>
              )}

              {chart.literatureMarkers.map((pt) => (
                <g key={pt.key} data-testid="paper-lookup-sota-diamond">
                  <title>{scrub(pt.tooltip)}</title>
                  <polygon points={`${pt.cx},${pt.cy - 7} ${pt.cx + 7},${pt.cy} ${pt.cx},${pt.cy + 7} ${pt.cx - 7},${pt.cy}`} fill="#f59e0b" stroke="#b45309" strokeWidth={1.6} />
                  <text x={pt.cx} y={Math.max(13, pt.cy - 10)} textAnchor="middle" fontSize={10} fontWeight={600} fill="#b45309">
                    {pt.label}
                  </text>
                </g>
              ))}

              {chart.measuredMarkers.map((pt) => (
                <g key={pt.key} data-testid="paper-lookup-measured-circle">
                  <title>{scrub(pt.tooltip)}</title>
                  <circle cx={pt.cx} cy={pt.cy} r={6.2} fill={pt.surpassesSota ? "#10b981" : "#2563eb"} stroke="#ffffff" strokeWidth={1.8} />
                  <text x={pt.cx} y={Math.min(chart.plotTop + chart.plotHeight - 4, pt.cy + 16)} textAnchor="middle" fontSize={10} fontWeight={650} fill={pt.surpassesSota ? "#047857" : "#1d4ed8"}>
                    {scrub(pt.label)}
                  </text>
                </g>
              ))}
            </svg>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
              gap: 10,
            }}
          >
            <div className="paper-lookup-trace-step" aria-label="条件温和度与差距诊断结论">
              <span className="paper-lookup-trace-step-num">差距与反应条件温和度诊断</span>
              {diagnosis.literatureBestConditionSummary && (
                <div style={{ fontSize: 12 }}>
                  <strong>文献最优条件：</strong>
                  {scrub(diagnosis.literatureBestConditionSummary)}
                </div>
              )}
              {diagnosis.measuredBestConditionSummary && (
                <div style={{ fontSize: 12 }}>
                  <strong>实测最优条件：</strong>
                  {scrub(diagnosis.measuredBestConditionSummary)}
                </div>
              )}
              {diagnosis.diagnosticInsights.length > 0 && (
                <ul
                  style={{
                    margin: "4px 0 0",
                    paddingInlineStart: 18,
                    fontSize: 12,
                    lineHeight: 1.5,
                  }}
                >
                  {diagnosis.diagnosticInsights.map((insight, idx) => (
                    <li key={idx}>{scrub(insight)}</li>
                  ))}
                </ul>
              )}
            </div>

            {diagnosis.discussionDraftParagraph && (
              <div className="paper-lookup-trace-step" aria-label="论文 Discussion 对比段落草稿">
                <span className="paper-lookup-trace-step-num">
                  论文 Discussion 文献基准对比草稿（带引文标号）
                </span>
                <p className="paper-lookup-passage" style={{ fontSize: 12, margin: 0 }}>
                  {scrub(diagnosis.discussionDraftParagraph)}
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
