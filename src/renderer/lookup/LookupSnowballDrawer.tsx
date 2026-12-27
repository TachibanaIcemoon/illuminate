import type {
  PublicLookupPaperItem,
  PublicPaperSnowballResponse,
  PublicSnowballNode,
  PublicSnowballSeed,
} from "../../shared/literature/publicLookupTypes";
import { Icon } from "../components/Icon";
import {
  EditorialAlertBadge,
  VenueMetricsBadge,
  buildSafeExternalPaperUrl,
  renderScientificText,
} from "./lookupViewTypes";
import { PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS } from "./paperLookupEngine";

export interface LookupSnowballDrawerProps {
  readonly scrub: (text: string) => string;
  readonly selectedMatrixCount: number;
  readonly selectedSnowballSeeds: readonly PublicSnowballSeed[];
  readonly snowballOpen: boolean;
  readonly snowballLoading: boolean;
  readonly snowballResponse: PublicPaperSnowballResponse | null;
  readonly snowballSeedTitles: readonly string[];
  readonly fetchingPdfIds: Readonly<Record<string, boolean>>;
  readonly onRunSnowball: (seeds: readonly PublicSnowballSeed[]) => void;
  readonly onCloseSnowball: () => void;
  readonly onSendToKnowledgeNetwork: () => void;
  readonly onMergeDiscoveredPaper: (item: PublicLookupPaperItem) => void;
  readonly onFetchPublicPdfAndRead: (item: PublicLookupPaperItem) => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
}

function triggerOpenInLiterature(
  doiOrTitle: string,
  onOpenInLiterature?: (doiOrTitle: string) => void,
): void {
  if (onOpenInLiterature) {
    onOpenInLiterature(doiOrTitle);
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("illuminate:literature-navigate", {
        detail: { tab: "search", query: doiOrTitle, autoSearch: true },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("illuminate:skill-route-navigate", {
        detail: { skillId: "literature" },
      }),
    );
  }
}

interface SnowballNodeCardProps {
  readonly node: PublicSnowballNode;
  readonly scrub: (text: string) => string;
  readonly connectionBadgeText?: string;
  readonly isFetchingPdf: boolean;
  readonly onMergeDiscoveredPaper: (item: PublicLookupPaperItem) => void;
  readonly onFetchPublicPdfAndRead: (item: PublicLookupPaperItem) => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
}

function SnowballNodeCard({
  node,
  scrub,
  connectionBadgeText,
  isFetchingPdf,
  onMergeDiscoveredPaper,
  onFetchPublicPdfAndRead,
  onOpenInLiterature,
}: SnowballNodeCardProps) {
  const { item } = node;
  const safeExternalUrl = buildSafeExternalPaperUrl(item);
  const resolvedLocalId = item.localPreviewPaperId;
  const isGenuineOa = Boolean(
    item.isOpenAccess || item.openAccessPdfUrl || item.arxivId,
  );
  const authorSummary =
    item.authors.length > 0
      ? scrub(item.authors.slice(0, 3).join(", "))
      : "作者待核";

  return (
    <div className="paper-lookup-snowball-item">
      <div className="paper-lookup-hit-top">
        <div className="paper-lookup-hit-title-group">
          <strong>{renderScientificText(scrub(item.title))}</strong>
          {connectionBadgeText && (
            <span className="paper-lookup-badge paper-lookup-badge--page">
              {connectionBadgeText}
            </span>
          )}
          {resolvedLocalId && (
            <span className="paper-lookup-badge paper-lookup-badge--doi">
              已在本地资料库
            </span>
          )}
          {isGenuineOa && (
            <span className="paper-lookup-badge paper-lookup-badge--oa">
              {item.oaChannelLabel && item.oaChannelLabel !== "本地已入库 PDF"
                ? scrub(item.oaChannelLabel)
                : "公开全文 OA"}
            </span>
          )}
          {!resolvedLocalId && !isGenuineOa && (
            <span
              className="paper-lookup-badge"
              data-testid="paper-access-restricted"
              title="公开学术库标记该论文为非开放获取（闭源/订阅期），可通过高校订阅权限或官方 DOI 页访问"
            >
              订阅受限（非 OA）
            </span>
          )}
          <EditorialAlertBadge
            isRetracted={item.isRetracted}
            editorialAlerts={item.editorialAlerts}
          />
          <VenueMetricsBadge venueMetrics={item.venueMetrics} />
          {item.matchedSources.map((src) => {
            const label = PUBLIC_ACADEMIC_SOURCE_SHORT_LABELS[src] ?? src;
            const contribs = item.sourceContributions?.[src];
            const tip = contribs?.length
              ? `${label} 贡献：${contribs.join("、")}`
              : `命中数据源：${label}`;
            return (
              <span
                key={src}
                className="paper-lookup-badge paper-lookup-badge--source"
                title={scrub(tip)}
              >
                {label}
              </span>
            );
          })}
        </div>
      </div>

      <div className="paper-lookup-web-meta-line">
        <span>{authorSummary}</span>
        {item.journal && <span>· {scrub(item.journal)}</span>}
        {item.year && <span>· {item.year}</span>}
        {typeof item.citationCount === "number" && (
          <span>· 被引 {item.citationCount}</span>
        )}
      </div>

      <div className="paper-lookup-hit-actions">
        <button
          type="button"
          className="paper-lookup-action-btn paper-lookup-action-btn--primary"
          onClick={() => onMergeDiscoveredPaper(item)}
        >
          <Icon name="grid" size={12} />
          <span>并入当前结果与对比集</span>
        </button>
        {!isGenuineOa && (
          <button
            type="button"
            data-testid="paper-lookup-open-literature"
            className="paper-lookup-action-btn"
            onClick={() =>
              triggerOpenInLiterature(
                item.doi || item.title,
                onOpenInLiterature,
              )
            }
          >
            <Icon name="library" size={12} />
            <span>订阅获取 (/literature)</span>
          </button>
        )}
        <button
          type="button"
          className="paper-lookup-action-btn"
          disabled={isFetchingPdf}
          onClick={() => onFetchPublicPdfAndRead(item)}
        >
          <Icon name="import" size={12} />
          <span>{isFetchingPdf ? "正在拉取 PDF…" : "获取公开 PDF"}</span>
        </button>
        {safeExternalUrl && (
          <a
            href={safeExternalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="paper-lookup-action-btn paper-lookup-external-link"
          >
            <Icon name="book" size={12} />
            <span>{item.doi ? "DOI 原文" : "原文页"}</span>
          </a>
        )}
      </div>
    </div>
  );
}

interface SnowballColumnProps {
  readonly keyPrefix: string;
  readonly title: string;
  readonly subtitle: string;
  readonly emptyText: string;
  readonly nodes: readonly PublicSnowballNode[];
  readonly scrub: (text: string) => string;
  readonly fetchingPdfIds: Readonly<Record<string, boolean>>;
  readonly formatConnectionBadge?: (node: PublicSnowballNode) => string;
  readonly onMergeDiscoveredPaper: (item: PublicLookupPaperItem) => void;
  readonly onFetchPublicPdfAndRead: (item: PublicLookupPaperItem) => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
}

function SnowballColumn({
  keyPrefix,
  title,
  subtitle,
  emptyText,
  nodes,
  scrub,
  fetchingPdfIds,
  formatConnectionBadge,
  onMergeDiscoveredPaper,
  onFetchPublicPdfAndRead,
  onOpenInLiterature,
}: SnowballColumnProps) {
  return (
    <div className="paper-lookup-snowball-col">
      <div className="paper-lookup-snowball-col-header">
        <span>
          {title}（{nodes.length}）
        </span>
        <small>{subtitle}</small>
      </div>
      {nodes.length === 0 ? (
        <span style={{ fontSize: 12, color: "var(--graphite)" }}>
          {emptyText}
        </span>
      ) : (
        nodes.map((node) => (
          <SnowballNodeCard
            key={`${keyPrefix}-${node.item.id}`}
            node={node}
            scrub={scrub}
            connectionBadgeText={formatConnectionBadge?.(node)}
            isFetchingPdf={Boolean(fetchingPdfIds[node.item.id])}
            onMergeDiscoveredPaper={onMergeDiscoveredPaper}
            onFetchPublicPdfAndRead={onFetchPublicPdfAndRead}
            onOpenInLiterature={onOpenInLiterature}
          />
        ))
      )}
    </div>
  );
}

export function LookupSnowballDrawer({
  scrub,
  selectedMatrixCount,
  selectedSnowballSeeds,
  snowballOpen,
  snowballLoading,
  snowballResponse,
  snowballSeedTitles,
  fetchingPdfIds,
  onRunSnowball,
  onCloseSnowball,
  onSendToKnowledgeNetwork,
  onMergeDiscoveredPaper,
  onFetchPublicPdfAndRead,
  onOpenInLiterature,
}: LookupSnowballDrawerProps) {
  const seedTitleTooltip =
    snowballSeedTitles.length > 0
      ? snowballSeedTitles.map(scrub).join(" / ")
      : undefined;

  return (
    <>
      <div
        className="paper-lookup-workflow-bar"
        aria-label="引文图谱追踪与知识网络联动栏"
      >
        <div className="paper-lookup-hit-title-group">
          <Icon name="network" size={15} />
          <span style={{ fontSize: 12.5 }}>
            已选对比集 <strong>{selectedMatrixCount}</strong>{" "}
            篇 · 可追踪参考文献与施引前沿，或一键送入知识网络图谱
          </span>
        </div>

        <div className="paper-lookup-matrix-actions">
          <button
            type="button"
            data-testid="paper-lookup-snowball-trigger"
            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
            disabled={snowballLoading || selectedSnowballSeeds.length === 0}
            onClick={() => onRunSnowball(selectedSnowballSeeds)}
          >
            <Icon name="network" size={13} />
            <span>
              {snowballLoading
                ? "正在追踪引文网络…"
                : `引文滚雪球追踪 (${selectedSnowballSeeds.length})`}
            </span>
          </button>

          <button
            type="button"
            data-testid="paper-lookup-send-to-knowledge"
            className="paper-lookup-action-btn"
            onClick={onSendToKnowledgeNetwork}
          >
            <Icon name="spark" size={13} />
            <span>送入知识网络 (/knowledge)</span>
          </button>
        </div>
      </div>

      {snowballOpen && (
        <section
          className="paper-lookup-snowball-panel"
          data-testid="paper-lookup-snowball-panel"
          aria-label="引文滚雪球追踪面板"
        >
          <div className="paper-lookup-ai-card-header">
            <div className="paper-lookup-hit-title-group">
              <Icon name="network" size={15} />
              <strong title={seedTitleTooltip}>
                引文滚雪球追踪（基于{" "}
                {snowballResponse?.seedsCount ?? snowballSeedTitles.length}{" "}
                篇种子文献）
              </strong>
              {snowballResponse && (
                <span className="paper-lookup-badge paper-lookup-badge--source">
                  {snowballResponse.sourcesUsed.join(" + ") || "OpenAlex"} ·{" "}
                  {snowballResponse.durationMs} ms
                </span>
              )}
            </div>
            <button
              type="button"
              className="paper-lookup-action-btn"
              onClick={onCloseSnowball}
            >
              <Icon name="close" size={12} />
              <span>收起面板</span>
            </button>
          </div>

          {snowballLoading ? (
            <div
              style={{
                fontSize: 12.5,
                color: "var(--system-blue-strong)",
              }}
            >
              正在从公开引文图谱解析双向参考文献、最新施引前沿与共同引用基石…
            </div>
          ) : snowballResponse ? (
            <div className="paper-lookup-snowball-grid">
              {snowballResponse.seedsCount >= 2 && (
                <>
                  <SnowballColumn
                    keyPrefix="cocited"
                    title="共同引用基石"
                    subtitle="多篇种子共同参考"
                    emptyText="当前种子集暂无重叠共同参考文献"
                    nodes={snowballResponse.coCitedFoundations}
                    scrub={scrub}
                    fetchingPdfIds={fetchingPdfIds}
                    formatConnectionBadge={(n) => `关联 ${n.connectionCount} 篇种子`}
                    onMergeDiscoveredPaper={onMergeDiscoveredPaper}
                    onFetchPublicPdfAndRead={onFetchPublicPdfAndRead}
                    onOpenInLiterature={onOpenInLiterature}
                  />
                  <SnowballColumn
                    keyPrefix="cociting"
                    title="共同施引前沿"
                    subtitle="同时引用多篇种子的新进展"
                    emptyText="当前种子集暂无共同施引前沿论文"
                    nodes={snowballResponse.coCitingFrontiers}
                    scrub={scrub}
                    fetchingPdfIds={fetchingPdfIds}
                    formatConnectionBadge={(n) => `共引 ${n.connectionCount} 篇种子`}
                    onMergeDiscoveredPaper={onMergeDiscoveredPaper}
                    onFetchPublicPdfAndRead={onFetchPublicPdfAndRead}
                    onOpenInLiterature={onOpenInLiterature}
                  />
                </>
              )}

              <SnowballColumn
                keyPrefix="ref"
                title="核心参考文献"
                subtitle="向上溯源理论基础"
                emptyText="公开库暂未公开该文献的参考文献清单"
                nodes={snowballResponse.references}
                scrub={scrub}
                fetchingPdfIds={fetchingPdfIds}
                onMergeDiscoveredPaper={onMergeDiscoveredPaper}
                onFetchPublicPdfAndRead={onFetchPublicPdfAndRead}
                onOpenInLiterature={onOpenInLiterature}
              />

              <SnowballColumn
                keyPrefix="cit"
                title="最新施引文献"
                subtitle="向下追踪后续演进"
                emptyText="暂无公开施引文献记录"
                nodes={snowballResponse.citations}
                scrub={scrub}
                fetchingPdfIds={fetchingPdfIds}
                onMergeDiscoveredPaper={onMergeDiscoveredPaper}
                onFetchPublicPdfAndRead={onFetchPublicPdfAndRead}
                onOpenInLiterature={onOpenInLiterature}
              />
            </div>
          ) : null}
        </section>
      )}
    </>
  );
}
