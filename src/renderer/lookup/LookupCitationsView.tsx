import type { RefObject } from "react";
import type { LookupZoteroSyncItemInput } from "../../shared/literature/advancedLookupContracts";
import type { CitationStyle } from "../../shared/literature/citationFormatter";
import type {
  PublicBibliographyVerifyResponse,
  PublicLookupPaperItem,
} from "../../shared/literature/publicLookupTypes";
import type { LiteratureAPI } from "../../shared/literature/types";
import { Icon } from "../components/Icon";
import { LookupZoteroSyncCard } from "./LookupSiAndZoteroPanel";
import {
  CITATION_STYLES,
  CITATION_STYLE_LABELS,
  EditorialAlertBadge,
  VenueMetricsBadge,
  renderScientificText,
  type InlineCitationPolishOptions,
  type InlineCitationPolishResult,
} from "./lookupViewTypes";
import type {
  PaperComparisonRow,
  PublicLiteratureCapableAPI,
} from "./paperLookupEngine";

export interface LookupCitationsViewProps {
  readonly bibTextareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly bibFileInputRef: RefObject<HTMLInputElement | null>;
  readonly scrub: (value: string) => string;
  readonly citationStyle: CitationStyle;
  readonly onCitationStyleChange: (style: CitationStyle) => void;
  readonly citationPolishOptions: InlineCitationPolishOptions;
  readonly onToggleCitationPolishOption: (
    key: keyof InlineCitationPolishOptions,
  ) => void;
  readonly citationPolishResult: InlineCitationPolishResult;
  readonly matrixRows: readonly PaperComparisonRow[];
  readonly onCopyAllCitations: () => void;
  readonly onDownloadCitations: () => void;
  readonly onExportPrismaReview: () => void;
  readonly onOpenInLiterature?: (doiOrTitle: string) => void;
  readonly onFeedback: (msg: string) => void;
  readonly zoteroSyncItems: readonly LookupZoteroSyncItemInput[];
  readonly resolvedLiterature?: Partial<LiteratureAPI> &
    PublicLiteratureCapableAPI;
  readonly bibRawInput: string;
  readonly onBibRawInputChange: (val: string) => void;
  readonly bibVerifying: boolean;
  readonly bibVerifyResponse: PublicBibliographyVerifyResponse | null;
  readonly onClearBibVerify: () => void;
  readonly onRunBibVerify: () => void;
  readonly onBibFilePicked: (file: File | undefined) => void;
  readonly onMergeDiscoveredPaper: (item: PublicLookupPaperItem) => void;
  readonly onFetchPublicPdfAndRead: (item: PublicLookupPaperItem) => void;
  readonly availableWebItemsCount?: number;
  readonly availableLocalPapersCount?: number;
  readonly onQuickLoadWebItems?: () => void;
  readonly onQuickLoadLocalPapers?: () => void;
  readonly onDownloadEndNoteEnw?: () => void;
}

export function LookupCitationsView({
  bibTextareaRef,
  bibFileInputRef,
  scrub,
  citationStyle,
  onCitationStyleChange,
  citationPolishOptions,
  onToggleCitationPolishOption,
  citationPolishResult,
  matrixRows,
  onCopyAllCitations,
  onDownloadCitations,
  onExportPrismaReview,
  onOpenInLiterature,
  onFeedback,
  zoteroSyncItems,
  resolvedLiterature,
  bibRawInput,
  onBibRawInputChange,
  bibVerifying,
  bibVerifyResponse,
  onClearBibVerify,
  onRunBibVerify,
  onBibFilePicked,
  onMergeDiscoveredPaper,
  onFetchPublicPdfAndRead,
  availableWebItemsCount,
  availableLocalPapersCount,
  onQuickLoadWebItems,
  onQuickLoadLocalPapers,
  onDownloadEndNoteEnw,
}: LookupCitationsViewProps) {
  const formattedBibliography = citationPolishResult.formattedText;

  return (
    <>
      <section
        className="paper-lookup-glass-panel"
        aria-label="标准引文格式切换与导出"
      >
        <div className="paper-lookup-matrix-toolbar">
          <div
            className="paper-lookup-style-switcher"
            role="radiogroup"
            aria-label="引文格式标准"
          >
            {CITATION_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                className="paper-lookup-query-chip"
                data-active={citationStyle === style ? "true" : undefined}
                aria-pressed={citationStyle === style}
                onClick={() => onCitationStyleChange(style)}
              >
                <span>{CITATION_STYLE_LABELS[style]}</span>
              </button>
            ))}
          </div>

          <div className="paper-lookup-matrix-actions">
            <button
              type="button"
              className="paper-lookup-action-btn paper-lookup-action-btn--primary"
              disabled={!formattedBibliography}
              onClick={onCopyAllCitations}
            >
              <Icon name="copy" size={13} />
              <span>一键复制全部引文</span>
            </button>
            <button
              type="button"
              className="paper-lookup-action-btn"
              disabled={!formattedBibliography}
              onClick={onDownloadCitations}
            >
              <Icon name="import" size={13} />
              <span>
                下载引文文件 (
                {citationStyle === "bibtex"
                  ? ".bib"
                  : citationStyle === "ris"
                    ? ".ris"
                    : citationStyle === "csljson"
                      ? "CSL-JSON (.json)"
                      : ".txt"}
                )
              </span>
            </button>
            {onDownloadEndNoteEnw && (
              <button
                type="button"
                data-testid="paper-lookup-export-endnote"
                className="paper-lookup-action-btn"
                disabled={!formattedBibliography}
                onClick={onDownloadEndNoteEnw}
              >
                <Icon name="import" size={13} />
                <span>导出 EndNote (.enw)</span>
              </button>
            )}
            <button
              type="button"
              data-testid="paper-lookup-export-prisma"
              className="paper-lookup-action-btn"
              onClick={onExportPrismaReview}
            >
              <Icon name="document" size={13} />
              <span>导出 PRISMA 检索综述初稿 (.md)</span>
            </button>
          </div>
        </div>

        <div
          className="paper-lookup-inline-polish-bar"
          data-testid="paper-lookup-inline-bib-polish"
          aria-label="题录后台自动净化选项"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "8px 10px",
          }}
        >
          <label className="paper-lookup-checkbox">
            <input
              type="checkbox"
              data-testid="paper-lookup-polish-preprint"
              checked={citationPolishOptions.autoUpgradePreprints}
              onChange={() =>
                onToggleCitationPolishOption("autoUpgradePreprints")
              }
            />
            <span>自动升级预印本为正式期刊</span>
          </label>

          <label className="paper-lookup-checkbox">
            <input
              type="checkbox"
              data-testid="paper-lookup-polish-iso4"
              checked={citationPolishOptions.useIso4Abbrev}
              onChange={() => onToggleCitationPolishOption("useIso4Abbrev")}
            />
            <span>ISO-4 期刊标准缩写</span>
          </label>

          <label className="paper-lookup-checkbox">
            <input
              type="checkbox"
              data-testid="paper-lookup-polish-latex"
              checked={citationPolishOptions.cleanLatexAndFormulas}
              onChange={() =>
                onToggleCitationPolishOption("cleanLatexAndFormulas")
              }
            />
            <span>化学式与 LaTeX 编码净化</span>
          </label>

          {matrixRows.length > 0 && citationPolishResult.summaryBadgeText && (
            <span
              className="paper-lookup-badge paper-lookup-badge--doi"
              data-testid="paper-lookup-polish-summary"
              style={{ maxWidth: "none" }}
            >
              {scrub(citationPolishResult.summaryBadgeText)}
            </span>
          )}
        </div>

        {matrixRows.length === 0 ? (
          <div className="paper-lookup-empty">
            <Icon name="book" size={26} />
            <strong>尚未勾选需要生成引文的论文</strong>
            <p>
              可在「全网公开接口查阅」卡片点击「加入对比矩阵」，或在「多篇横向对比矩阵」中勾选目标文献，此处将基于公开权威元数据生成零幻觉标准引文。
            </p>
            {(((availableWebItemsCount ?? 0) > 0 &&
              Boolean(onQuickLoadWebItems)) ||
              ((availableLocalPapersCount ?? 0) > 0 &&
                Boolean(onQuickLoadLocalPapers))) && (
              <div
                className="paper-lookup-matrix-actions"
                style={{ justifyContent: "center", marginTop: 4 }}
              >
                {(availableWebItemsCount ?? 0) > 0 && onQuickLoadWebItems && (
                  <button
                    type="button"
                    data-testid="paper-lookup-citations-load-web"
                    className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                    onClick={onQuickLoadWebItems}
                  >
                    <Icon name="check" size={13} />
                    <span>
                      {`一键载入当前检索结果（${Math.min(8, availableWebItemsCount!)} 篇）`}
                    </span>
                  </button>
                )}
                {(availableLocalPapersCount ?? 0) > 0 &&
                  onQuickLoadLocalPapers && (
                    <button
                      type="button"
                      data-testid="paper-lookup-citations-load-local"
                      className="paper-lookup-action-btn"
                      onClick={onQuickLoadLocalPapers}
                    >
                      <Icon name="library" size={13} />
                      <span>
                        {`一键载入本地资料库论文（${Math.min(8, availableLocalPapersCount!)} 篇）`}
                      </span>
                    </button>
                  )}
              </div>
            )}
          </div>
        ) : (
          <>
            <pre
              className="paper-lookup-citation-preview"
              aria-label="格式化标准引文预览"
            >
              {scrub(formattedBibliography)}
            </pre>

            <div className="paper-lookup-citation-audit-list">
              <strong style={{ fontSize: 12.5 }}>
                题录元数据完整性核查（已选 {matrixRows.length}{" "}
                篇，缺失字段绝不编造）
              </strong>
              {matrixRows.map((row, idx) => {
                const singleCitation =
                  citationPolishResult.perRowCitations[idx] ?? "";
                const missingFields: string[] = [];
                if (row.authors.length === 0) missingFields.push("作者");
                if (!row.journal) missingFields.push("期刊");
                if (row.year === undefined) missingFields.push("年份");
                if (!row.doi) missingFields.push("DOI");

                const scrubbedAlerts = row.editorialAlerts?.map((alert) => ({
                  ...alert,
                  label: scrub(alert.label),
                }));
                const scrubbedVenueMetrics = row.venueMetrics
                  ? {
                      ...row.venueMetrics,
                      displayName: row.venueMetrics.displayName
                        ? scrub(row.venueMetrics.displayName)
                        : undefined,
                    }
                  : undefined;

                return (
                  <div
                    key={row.paperId}
                    className="paper-lookup-citation-audit-row"
                  >
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      <strong>
                        [{idx + 1}] {renderScientificText(scrub(row.title))}
                      </strong>
                      <EditorialAlertBadge
                        isRetracted={row.isRetracted}
                        editorialAlerts={scrubbedAlerts}
                      />
                      <VenueMetricsBadge venueMetrics={scrubbedVenueMetrics} />
                      {missingFields.length === 0 ? (
                        <span
                          className="paper-lookup-badge paper-lookup-badge--doi"
                          title="作者、期刊、年份、DOI 均已齐备"
                        >
                          元数据完整 ✓
                        </span>
                      ) : (
                        <span className="paper-lookup-badge">
                          待补充：{missingFields.join(" / ")}
                        </span>
                      )}
                    </div>

                    <div className="paper-lookup-matrix-actions">
                      {missingFields.length > 0 && onOpenInLiterature && (
                        <button
                          type="button"
                          className="paper-lookup-action-btn"
                          onClick={() =>
                            onOpenInLiterature(row.doi || row.title)
                          }
                        >
                          <Icon name="search" size={12} />
                          <span>在 Literature 核验补全 DOI</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="paper-lookup-action-btn"
                        onClick={() => {
                          void navigator.clipboard
                            ?.writeText(scrub(singleCitation))
                            .then(() =>
                              onFeedback(
                                `已复制《${scrub(row.title)}》单条引文。`,
                              ),
                            )
                            .catch(() => undefined);
                        }}
                      >
                        <Icon name="copy" size={12} />
                        <span>复制单条</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      <LookupZoteroSyncCard
        items={zoteroSyncItems}
        literature={resolvedLiterature}
        onFeedback={onFeedback}
      />

      {/* Batch .bib / .ris / DOI Bibliography Verifier & OA Enrichment */}
      <section
        className="paper-lookup-verifier-panel"
        data-testid="paper-lookup-bib-verifier"
        aria-label="批量引文核验打假与 OA 补全器"
      >
        <div className="paper-lookup-matrix-toolbar">
          <div className="paper-lookup-hit-title-group">
            <Icon name="check" size={15} />
            <strong>批量引文核验打假与 OA 补全器</strong>
            <span className="paper-lookup-badge paper-lookup-badge--source">
              支持 DOI 列表 · BibTeX (.bib) · RIS (.ris) · 稿件参考文献表
            </span>
          </div>

          <div className="paper-lookup-matrix-actions">
            <input
              ref={bibFileInputRef}
              type="file"
              accept=".bib,.ris,.txt,text/plain"
              style={{ display: "none" }}
              aria-label="上传引文文件 (.bib/.ris/.txt)"
              onChange={(e) => {
                const file = e.target.files?.[0];
                onBibFilePicked(file);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="paper-lookup-action-btn"
              onClick={() => bibFileInputRef.current?.click()}
            >
              <Icon name="import" size={13} />
              <span>导入 .bib / .ris / .txt 文件</span>
            </button>
            {bibRawInput && (
              <button
                type="button"
                className="paper-lookup-action-btn"
                onClick={onClearBibVerify}
              >
                <Icon name="close" size={12} />
                <span>清空输入</span>
              </button>
            )}
            <button
              type="button"
              data-testid="paper-lookup-bib-verify-btn"
              className="paper-lookup-action-btn paper-lookup-action-btn--primary"
              disabled={bibVerifying || !bibRawInput.trim()}
              onClick={onRunBibVerify}
            >
              <Icon name="search" size={13} />
              <span>
                {bibVerifying ? "正在逐条核验…" : "公开库逐条核验"}
              </span>
            </button>
          </div>
        </div>

        <textarea
          ref={bibTextareaRef}
          className="paper-lookup-verifier-textarea"
          aria-label="批量引文核验输入框"
          aria-keyshortcuts="/"
          placeholder="在此粘贴论文初稿或 AI 生成的参考文献列表（支持纯 DOI、BibTeX @article{...}、RIS TY  - ... 或 [1] 作者. 标题. 期刊...），逐条连接 Crossref / OpenAlex / PubMed 核查真伪、撤稿状态与免费 OA 全文…"
          value={scrub(bibRawInput)}
          onChange={(e) => onBibRawInputChange(e.target.value)}
        />

        {bibVerifyResponse && (
          <>
            <div
              className="paper-lookup-verifier-summary"
              role="status"
              aria-label="批量引文核验统计汇总"
            >
              <span className="paper-lookup-badge paper-lookup-badge--doi">
                已核验真引文 {bibVerifyResponse.verifiedCount}
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--erratum">
                元数据不符预警 {bibVerifyResponse.mismatchCount}
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--retracted">
                未检出疑似幻觉 {bibVerifyResponse.notFoundCount}
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--retracted">
                撤稿或勘误 {bibVerifyResponse.retractedCount}
              </span>
              <span className="paper-lookup-badge paper-lookup-badge--oa">
                免费 OA 全文可用 {bibVerifyResponse.openAccessCount}
              </span>
              <span style={{ fontSize: 11.5, color: "var(--graphite)" }}>
                共核验 {bibVerifyResponse.totalCount} 条 · 耗时{" "}
                {bibVerifyResponse.durationMs} ms
              </span>
            </div>

            <div className="paper-lookup-hit-list">
              {bibVerifyResponse.results.map((entry) => {
                const matched = entry.matchedPaper;
                const scrubbedMatchedAlerts = matched?.editorialAlerts?.map(
                  (alert) => ({
                    ...alert,
                    label: scrub(alert.label),
                  }),
                );
                const scrubbedMatchedVenue = matched?.venueMetrics
                  ? {
                      ...matched.venueMetrics,
                      displayName: matched.venueMetrics.displayName
                        ? scrub(matched.venueMetrics.displayName)
                        : undefined,
                    }
                  : undefined;

                return (
                  <article
                    key={`verify-${entry.index}`}
                    className="paper-lookup-verifier-card"
                    data-verdict={entry.verdict}
                  >
                    <div className="paper-lookup-hit-top">
                      <div className="paper-lookup-hit-title-group">
                        <span className="paper-lookup-badge paper-lookup-badge--page">
                          [#{entry.index + 1}]
                        </span>
                        <span
                          className={`paper-lookup-badge ${
                            entry.verdict === "verified"
                              ? "paper-lookup-badge--doi"
                              : entry.verdict === "metadata_mismatch"
                                ? "paper-lookup-badge--erratum"
                                : "paper-lookup-badge--retracted"
                          }`}
                        >
                          {scrub(entry.verdictLabel)}
                        </span>
                        {matched && (
                          <>
                            <EditorialAlertBadge
                              isRetracted={matched.isRetracted}
                              editorialAlerts={scrubbedMatchedAlerts}
                            />
                            {matched.isOpenAccess && (
                              <span className="paper-lookup-badge paper-lookup-badge--oa">
                                免费 OA 全文可用
                              </span>
                            )}
                            <VenueMetricsBadge
                              venueMetrics={scrubbedMatchedVenue}
                            />
                          </>
                        )}
                      </div>

                      {matched && (
                        <div className="paper-lookup-matrix-actions">
                          <button
                            type="button"
                            className="paper-lookup-action-btn paper-lookup-action-btn--primary"
                            onClick={() => onMergeDiscoveredPaper(matched)}
                          >
                            <Icon name="check" size={12} />
                            <span>采纳官方题录并加入当前列表</span>
                          </button>
                          {matched.isOpenAccess && (
                            <button
                              type="button"
                              className="paper-lookup-action-btn"
                              onClick={() => onFetchPublicPdfAndRead(matched)}
                            >
                              <Icon name="import" size={12} />
                              <span>获取公开 PDF</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--graphite)",
                        fontFamily:
                          "Cascadia Mono, Consolas, ui-monospace, monospace",
                      }}
                    >
                      原始输入：{scrub(entry.candidate.rawText)}
                    </div>

                    {entry.issues.length > 0 && (
                      <ul className="paper-lookup-verifier-issues">
                        {entry.issues.map((iss, iIdx) => (
                          <li key={iIdx}>{scrub(iss)}</li>
                        ))}
                      </ul>
                    )}

                    {matched && (
                      <div className="paper-lookup-web-meta-line">
                        <strong>官方题录：{scrub(matched.title)}</strong>
                        {matched.authors.length > 0 && (
                          <span>
                            · {scrub(matched.authors.slice(0, 4).join(", "))}
                          </span>
                        )}
                        {matched.journal && (
                          <span>· {scrub(matched.journal)}</span>
                        )}
                        {matched.year && <span>· {matched.year}</span>}
                        {matched.doi && (
                          <span className="paper-lookup-badge paper-lookup-badge--doi">
                            DOI: {scrub(matched.doi)}
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </>
        )}
      </section>
    </>
  );
}
