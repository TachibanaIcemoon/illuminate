import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  LiteratureZoteroCollection,
  LiteratureZoteroDryRunPreview,
  LiteratureZoteroDuplicateGroup,
  LiteratureZoteroEditRequest,
  LiteratureZoteroExportRequest,
  LiteratureZoteroExportResponse,
  LiteratureZoteroItem,
  LiteratureZoteroStatus,
  LiteratureZoteroTag,
  PaperSearchEnvironmentStatus,
  UnifiedLiteratureRecord,
} from "../../shared/literature/types";
import { Icon } from "../components/Icon";

export interface ZoteroTabProps {
  api?: LiteratureAPI;
  environment?: PaperSearchEnvironmentStatus;
  records: readonly UnifiedLiteratureRecord[];
  onQueueDoisToDownloads: (dois: string[]) => Promise<void>;
  onRefreshEnvironment: () => void;
}

type ZoteroSubPanel = "browse" | "missing-pdf" | "duplicates" | "archive" | "export";

export function ZoteroTab({
  api,
  environment,
  records,
  onQueueDoisToDownloads,
  onRefreshEnvironment,
}: ZoteroTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrubText = (text: string) => anonymizeText(text, blindReview);
  const scrubPath = (p: string) => anonymizePath(p, blindReview);

  const [status, setStatus] = useState<LiteratureZoteroStatus | undefined>(
    environment?.zotero,
  );
  const [subPanel, setSubPanel] = useState<ZoteroSubPanel>("browse");

  const [collections, setCollections] = useState<LiteratureZoteroCollection[]>([]);
  const [tags, setTags] = useState<LiteratureZoteroTag[]>([]);
  const [selectedCollection, setSelectedCollection] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [fulltextMode, setFulltextMode] = useState(false);

  const [items, setItems] = useState<LiteratureZoteroItem[]>([]);
  const [selectedItemKeys, setSelectedItemKeys] = useState<Set<string>>(new Set());
  const [missingPdfItems, setMissingPdfItems] = useState<LiteratureZoteroItem[]>([]);
  const [duplicates, setDuplicates] = useState<LiteratureZoteroDuplicateGroup[]>([]);

  // Archive & Edit controls
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());
  const [targetCollectionName, setTargetCollectionName] = useState("");
  const [archiveTagsInput, setArchiveTagsInput] = useState("");
  const [archiveSupplements, setArchiveSupplements] = useState(true);
  const [archiveMetrics, setArchiveMetrics] = useState(false);
  const [existingPdfPolicy, setExistingPdfPolicy] = useState<"skip" | "add">("skip");

  const [editAction, setEditAction] =
    useState<LiteratureZoteroEditRequest["action"]>("tag");
  const [editTagsAdd, setEditTagsAdd] = useState("");
  const [editTagsRemove, setEditTagsRemove] = useState("");
  const [editCollectionKey, setEditCollectionKey] = useState("");
  const [newCollectionName, setNewCollectionName] = useState("");
  const [editNoteText, setEditNoteText] = useState("");

  // Export controls
  const [exportFormat, setExportFormat] =
    useState<LiteratureZoteroExportRequest["format"]>("bibtex");
  const [exportStyle, setExportStyle] = useState("apa");
  const [exportResult, setExportResult] = useState<LiteratureZoteroExportResponse>();

  // Mandatory Dry-Run Approval Modal State
  const [pendingPreview, setPendingPreview] =
    useState<LiteratureZoteroDryRunPreview>();
  const [showRawPreviewJson, setShowRawPreviewJson] = useState(false);
  const [committing, setCommitting] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [notice, setNotice] = useState<string>();

  useEffect(() => {
    if (environment?.zotero) {
      setStatus(environment.zotero);
    }
  }, [environment?.zotero]);

  const refreshZoteroLibrary = async () => {
    if (!api) return;
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const st = await api.zoteroStatus();
      setStatus(st);
      if (st.running && st.read) {
        const [meta, list] = await Promise.all([
          api.zoteroCollectionsAndTags(),
          api.zoteroItems({
            collection: selectedCollection || undefined,
            tag: selectedTag || undefined,
            query: searchQuery.trim() || undefined,
            fulltext: fulltextMode || undefined,
            limit: 80,
          }),
        ]);
        setCollections(meta.collections);
        setTags(meta.tags);
        setItems(list.items);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (api) {
      void refreshZoteroLibrary();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const handleOpenZotero = async () => {
    if (!api) return;
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const st = await api.zoteroOpen();
      setStatus(st);
      onRefreshEnvironment();
      setNotice("已发送启动 Zotero 请求，待客户端本地接口就绪后可刷新文献库。");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleRequestWriteAllow = async () => {
    if (!api) return;
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const st = await api.zoteroAllow();
      setStatus(st);
      onRefreshEnvironment();
      setNotice("已向 Zotero 发起本地连接器写入授权请求，请在 Zotero 弹窗中确认允许。");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const loadMissingPdfItems = async () => {
    if (!api) return;
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const res = await api.zoteroItems({
        collection: selectedCollection || undefined,
        missingPdf: true,
        limit: 100,
      });
      setMissingPdfItems(res.items);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const loadDuplicates = async () => {
    if (!api) return;
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const groups = await api.zoteroDuplicates(selectedCollection || undefined);
      setDuplicates(groups);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  // Step 1 of mandatory two-step dryRun authorization gate
  const requestSavePreview = async (overrideDois?: string[]) => {
    if (!api) return;
    const chosenIds = Array.from(selectedRecordIds);
    if (!overrideDois && chosenIds.length === 0) {
      setErrorMessage("请先勾选至少一篇要归档入 Zotero 的文献记录。");
      return;
    }
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const preview = await api.zoteroPreviewSave({
        recordIds: overrideDois ? undefined : chosenIds,
        dois: overrideDois,
        collection: targetCollectionName.trim() || selectedCollection || undefined,
        tags: archiveTagsInput
          .split(/[,，;；\r\n]+/)
          .map((t) => t.trim())
          .filter(Boolean),
        supplements: archiveSupplements,
        existingPdf: existingPdfPolicy,
        metrics: archiveMetrics,
      });
      setShowRawPreviewJson(false);
      setPendingPreview(preview);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const requestEditPreview = async (customEdit?: LiteratureZoteroEditRequest) => {
    if (!api) return;
    const req: LiteratureZoteroEditRequest = customEdit ?? {
      action: editAction,
      items:
        editAction === "create_collection"
          ? undefined
          : Array.from(selectedItemKeys),
      add: editTagsAdd
        .split(/[,，;；]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      remove: editTagsRemove
        .split(/[,，;；]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      collection: editCollectionKey || selectedCollection || undefined,
      name: newCollectionName.trim() || undefined,
      text: editNoteText.trim() || undefined,
    };

    if (
      req.action !== "create_collection" &&
      req.action !== "rename_collection" &&
      (!req.items || req.items.length === 0)
    ) {
      setErrorMessage("请先在本地文献库列表中勾选要编辑的 Zotero 条目。");
      return;
    }

    setLoading(true);
    setErrorMessage(undefined);
    try {
      const preview = await api.zoteroPreviewEdit(req);
      setShowRawPreviewJson(false);
      setPendingPreview(preview);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Explicit User Confirmation Commit
  const handleConfirmCommit = async () => {
    if (!api || !pendingPreview) return;
    setCommitting(true);
    setErrorMessage(undefined);
    try {
      if (pendingPreview.operation === "save") {
        await api.zoteroCommitSave(pendingPreview.approvalToken);
        setNotice("已按您的授权将文献、PDF 及补充材料 (SI) 安全写入 Zotero 本地库。");
      } else {
        await api.zoteroCommitEdit(pendingPreview.approvalToken);
        setNotice("已按您的授权完成 Zotero 分类/标签/条目变更。");
      }
      setPendingPreview(undefined);
      await refreshZoteroLibrary();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCommitting(false);
    }
  };

  const handleRunExport = async (saveToFile: boolean) => {
    if (!api) return;
    setLoading(true);
    setErrorMessage(undefined);
    try {
      const chosen = Array.from(selectedItemKeys);
      const res = await api.zoteroExport({
        items: chosen.length > 0 ? chosen : undefined,
        collection:
          chosen.length === 0 ? selectedCollection || undefined : undefined,
        format: exportFormat,
        style: exportFormat === "bibliography" ? exportStyle : undefined,
        saveToFile,
      });
      setExportResult(res);
      if (saveToFile && res.savedPath) {
        setNotice(`已导出 ${res.count} 条参考文献至 ${scrubPath(res.savedPath)}`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const writeReady = status?.write === true || status?.write === "yes";

  const archivableRecords = useMemo(() => records.slice(0, 40), [records]);

  return (
    <>
      {/* Zotero Installation, Running, Version & Read/Write Readiness Header */}
      <section className="lit-card" aria-label="Zotero 连接与权限状态">
        <div className="lit-section-head">
          <div>
            <h2 className="lit-section-title">
              <Icon name="library" size={16} />
              Zotero 本地文献库深度协同（严格两步变更预览授权机制）
            </h2>
            <p className="lit-section-sub">
              支持本地文献浏览检索、缺失 PDF 批量补全、DOI/标题查重、文献与 SI 附件归档（强制 dry-run 变更预览确认）及多格式题录导出
            </p>
          </div>

          <div className="lit-chip-row">
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api || loading}
              onClick={() => void refreshZoteroLibrary()}
            >
              <Icon name="refresh" size={12} />
              刷新状态
            </button>
            {(!status?.running || !status?.ok) && (
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-soft"
                disabled={!api || loading}
                onClick={() => void handleOpenZotero()}
              >
                启动 Zotero
              </button>
            )}
            {!writeReady && (
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-primary"
                disabled={!api || loading}
                onClick={() => void handleRequestWriteAllow()}
              >
                请求 Zotero 写入授权
              </button>
            )}
          </div>
        </div>

        <div className="lit-chip-row">
          <span
            className="lit-badge"
            data-tone={status?.installed ? "green" : "warning"}
          >
            安装状态: {status?.installed ? "已安装" : "未检测到 Zotero"}
          </span>
          <span
            className="lit-badge"
            data-tone={status?.running ? "green" : "warning"}
          >
            运行状态: {status?.running ? "运行中" : "未启动"}
          </span>
          <span className="lit-badge" data-tone="blue">
            客户端版本: {status?.version || "未知 (推荐 Zotero 7 / 本地 API v10+)"}
          </span>
          <span
            className="lit-badge"
            data-tone={status?.read ? "green" : "warning"}
          >
            本地读取 API: {status?.read ? "已开启" : "未开启"}
          </span>
          <span className="lit-badge" data-tone={writeReady ? "green" : "warning"}>
            写入授权: {writeReady ? "已就绪" : String(status?.write ?? "未授权")}
          </span>
          {status?.executablePath && (
            <span className="lit-badge lit-mono">
              {scrubPath(status.executablePath)}
            </span>
          )}
        </div>

        {status?.next && (
          <div className="lit-provenance">
            <span>引导提示：{scrubText(status.next)}</span>
          </div>
        )}

        {/* 5 Sub-Panels Switcher */}
        <div className="lit-mode-pills" role="tablist" aria-label="Zotero 子功能">
          <button
            type="button"
            className="lit-mode-pill"
            data-active={subPanel === "browse"}
            onClick={() => setSubPanel("browse")}
          >
            ① 本地文献库浏览与检索
          </button>
          <button
            type="button"
            className="lit-mode-pill"
            data-active={subPanel === "missing-pdf"}
            onClick={() => {
              setSubPanel("missing-pdf");
              void loadMissingPdfItems();
            }}
          >
            ② 缺失 PDF 检查与补全
          </button>
          <button
            type="button"
            className="lit-mode-pill"
            data-active={subPanel === "duplicates"}
            onClick={() => {
              setSubPanel("duplicates");
              void loadDuplicates();
            }}
          >
            ③ 文献查重
          </button>
          <button
            type="button"
            className="lit-mode-pill"
            data-active={subPanel === "archive"}
            onClick={() => setSubPanel("archive")}
          >
            ④ 归档、SI 挂载与分类标签管理
          </button>
          <button
            type="button"
            className="lit-mode-pill"
            data-active={subPanel === "export"}
            onClick={() => setSubPanel("export")}
          >
            ⑤ 参考文献导出
          </button>
        </div>
      </section>

      {errorMessage && (
        <div className="lit-banner" data-tone="warning" role="alert">
          <div className="lit-banner-copy">
            <Icon name="warning" size={16} />
            <span>{scrubText(errorMessage)}</span>
          </div>
        </div>
      )}

      {notice && (
        <div className="lit-banner" data-tone="success" role="status">
          <div className="lit-banner-copy">
            <Icon name="check" size={16} />
            <span>{scrubText(notice)}</span>
          </div>
        </div>
      )}

      {/* ① Browse & Search Zotero Local Library */}
      {subPanel === "browse" && (
        <section className="lit-card" aria-label="Zotero 本地文献库">
          <div className="lit-filter-bar">
            <div className="lit-filter-group">
              <select
                className="lit-select"
                style={{ padding: "5px 9px", fontSize: 12 }}
                value={selectedCollection}
                onChange={(e) => setSelectedCollection(e.target.value)}
                aria-label="Zotero 分类筛选"
              >
                <option value="">全部分类 ({collections.length})</option>
                {collections.map((col) => (
                  <option key={col.key} value={col.key}>
                    {scrubText(col.path || col.name)} ({col.items})
                  </option>
                ))}
              </select>

              <select
                className="lit-select"
                style={{ padding: "5px 9px", fontSize: 12 }}
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                aria-label="Zotero 标签筛选"
              >
                <option value="">全部标签 ({tags.length})</option>
                {tags.slice(0, 60).map((t) => (
                  <option key={t.tag} value={t.tag}>
                    #{scrubText(t.tag)} ({t.items})
                  </option>
                ))}
              </select>

              <input
                type="search"
                className="lit-input"
                style={{ width: 220, padding: "5px 9px", fontSize: 12 }}
                placeholder="检索标题 / 作者 / DOI…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />

              <label className="lit-check-label">
                <input
                  type="checkbox"
                  checked={fulltextMode}
                  onChange={(e) => setFulltextMode(e.target.checked)}
                />
                <span>含全文索引</span>
              </label>

              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-primary"
                disabled={!api || loading}
                onClick={() => void refreshZoteroLibrary()}
              >
                <Icon name="search" size={12} />
                筛选检索
              </button>
            </div>

            <span style={{ fontSize: 12, color: "var(--graphite)" }}>
              已选 <strong>{selectedItemKeys.size}</strong> / {items.length} 条
            </span>
          </div>

          {items.length === 0 ? (
            <div className="lit-empty">
              <strong>
                {loading
                  ? "正在读取本地 Zotero 文献库…"
                  : "暂无显示的 Zotero 文献条目"}
              </strong>
              <p>请确认 Zotero 客户端正在运行并开启了允许其他程序通过本地接口通信。</p>
            </div>
          ) : (
            <div className="lit-table-wrap">
              <table className="lit-table">
                <thead>
                  <tr>
                    <th>
                      <input
                        type="checkbox"
                        checked={
                          items.length > 0 &&
                          selectedItemKeys.size === items.length
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedItemKeys(new Set(items.map((i) => i.key)));
                          } else {
                            setSelectedItemKeys(new Set());
                          }
                        }}
                      />
                    </th>
                    <th>标题 / DOI</th>
                    <th>第一作者</th>
                    <th>年份</th>
                    <th>期刊</th>
                    <th>PDF / 附件</th>
                    <th>标签</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.key}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedItemKeys.has(item.key)}
                          onChange={() => {
                            setSelectedItemKeys((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.key)) next.delete(item.key);
                              else next.add(item.key);
                              return next;
                            });
                          }}
                        />
                      </td>
                      <td>
                        <strong>{scrubText(item.title)}</strong>
                        {item.doi && (
                          <div className="lit-mono" style={{ color: "var(--graphite)" }}>
                            DOI: {item.doi}
                          </div>
                        )}
                      </td>
                      <td>{scrubText(item.firstAuthor || "—")}</td>
                      <td>{item.year || "—"}</td>
                      <td>{scrubText(item.journal || "—")}</td>
                      <td>
                        <span
                          className="lit-badge"
                          data-tone={item.pdf ? "green" : "warning"}
                        >
                          {item.pdf ? "含 PDF" : "缺 PDF"} ({item.children})
                        </span>
                      </td>
                      <td>
                        <div className="lit-chip-row">
                          {item.tags.slice(0, 3).map((t) => (
                            <span key={t} className="lit-badge">
                              #{scrubText(t)}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ② Missing PDF Check & 1-Click Completion */}
      {subPanel === "missing-pdf" && (
        <section className="lit-card" aria-label="Zotero 缺失 PDF 检查与补全">
          <div className="lit-section-head">
            <div>
              <h3 className="lit-section-title">
                缺失 PDF 附件条目检查 ({missingPdfItems.length})
              </h3>
              <p className="lit-section-sub">
                扫描 Zotero 库中仅有题录但缺少全文 PDF 的条目，一键提取其 DOI 加入 Downloads 下载队列，下载完成后经预览确认归档回原条目
              </p>
            </div>

            <div className="lit-chip-row">
              <button
                type="button"
                className="lit-btn lit-btn-sm"
                disabled={!api || loading}
                onClick={() => void loadMissingPdfItems()}
              >
                重新扫描缺失 PDF
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-primary"
                disabled={missingPdfItems.filter((i) => i.doi).length === 0}
                onClick={() => {
                  const dois = missingPdfItems
                    .map((i) => i.doi)
                    .filter(Boolean);
                  void onQueueDoisToDownloads(dois);
                }}
              >
                <Icon name="import" size={13} />
                一键补全下载全部含 DOI 条目 (
                {missingPdfItems.filter((i) => i.doi).length})
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-sm lit-btn-soft"
                disabled={
                  !api || missingPdfItems.filter((i) => i.doi).length === 0
                }
                onClick={() => {
                  const dois = missingPdfItems
                    .map((i) => i.doi)
                    .filter(Boolean);
                  void requestSavePreview(dois);
                }}
              >
                预览将已下载 PDF 补挂回 Zotero…
              </button>
            </div>
          </div>

          {missingPdfItems.length === 0 ? (
            <div className="lit-empty" style={{ minHeight: 130 }}>
              <strong>未发现缺失 PDF 的条目（或尚未执行扫描）</strong>
            </div>
          ) : (
            <div className="lit-table-wrap">
              <table className="lit-table">
                <thead>
                  <tr>
                    <th>标题</th>
                    <th>第一作者 / 年份</th>
                    <th>DOI</th>
                    <th>单篇补全</th>
                  </tr>
                </thead>
                <tbody>
                  {missingPdfItems.map((item) => (
                    <tr key={item.key}>
                      <td>
                        <strong>{scrubText(item.title)}</strong>
                      </td>
                      <td>
                        {scrubText(item.firstAuthor)} · {item.year}
                      </td>
                      <td className="lit-mono">{item.doi || "无 DOI"}</td>
                      <td>
                        {item.doi && (
                          <button
                            type="button"
                            className="lit-btn lit-btn-sm"
                            onClick={() => void onQueueDoisToDownloads([item.doi])}
                          >
                            加入下载队列
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* ③ Duplicate Detection */}
      {subPanel === "duplicates" && (
        <section className="lit-card" aria-label="Zotero 文献查重">
          <div className="lit-section-head">
            <div>
              <h3 className="lit-section-title">
                Zotero 重复文献组检测 ({duplicates.length} 组)
              </h3>
              <p className="lit-section-sub">
                按规范化 DOI 与标题分组展示重复条目；如需移入 Zotero 回收站，同样必须经过变更预览与授权确认
              </p>
            </div>
            <button
              type="button"
              className="lit-btn lit-btn-sm"
              disabled={!api || loading}
              onClick={() => void loadDuplicates()}
            >
              重新扫描重复项
            </button>
          </div>

          {duplicates.length === 0 ? (
            <div className="lit-empty" style={{ minHeight: 130 }}>
              <strong>当前文献库未检测到重复 DOI 或重复标题条目</strong>
            </div>
          ) : (
            <div className="lit-record-list">
              {duplicates.map((group, gIdx) => (
                <div key={`${group.by}-${group.value}-${gIdx}`} className="lit-card-subtle">
                  <div className="lit-section-head" style={{ marginBottom: 6 }}>
                    <span className="lit-badge" data-tone="warning">
                      按 {group.by.toUpperCase()} 重复：{scrubText(group.value)} (
                      {group.items.length} 条)
                    </span>
                  </div>
                  <div className="lit-si-list">
                    {group.items.map((item) => (
                      <div key={item.key} className="lit-si-row">
                        <div>
                          <strong>{scrubText(item.title)}</strong>
                          <span
                            style={{
                              marginLeft: 8,
                              fontSize: 11.5,
                              color: "var(--graphite)",
                            }}
                          >
                            Key: {item.key} · {item.year} ·{" "}
                            {item.pdf ? "含 PDF" : "无 PDF"}
                            {item.dateAdded ? ` · 添加于 ${item.dateAdded}` : ""}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm lit-btn-danger"
                          onClick={() =>
                            void requestEditPreview({
                              action: "trash",
                              items: [item.key],
                            })
                          }
                        >
                          预览移入回收站…
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ④ Archive Records + SI & Manage Collections/Tags (Dry-Run First!) */}
      {subPanel === "archive" && (
        <div className="lit-settings-grid">
          <section className="lit-card" aria-label="归档文献与补充材料到 Zotero">
            <h3 className="lit-section-title">
              归档已检索/已下载文献及 SI 补充材料 (`zotero_save`)
            </h3>
            <p className="lit-section-sub">
              点击“生成变更预览”后，系统将先以 <code>dryRun: true</code> 计算新建条目、补挂 PDF 与补挂 SI 明细，经您授权确认后方可执行写入。
            </p>

            <div className="lit-field-grid">
              <div className="lit-field">
                <label>目标 Zotero 分类（Collection 路径或 Key）</label>
                <input
                  type="text"
                  className="lit-input"
                  value={targetCollectionName}
                  onChange={(e) => setTargetCollectionName(e.target.value)}
                  placeholder="例如：Photocatalysis/2025（留空归入根目录）"
                />
              </div>
              <div className="lit-field">
                <label>附加标签（逗号分隔）</label>
                <input
                  type="text"
                  className="lit-input"
                  value={archiveTagsInput}
                  onChange={(e) => setArchiveTagsInput(e.target.value)}
                  placeholder="例如：BO, FlowChemistry"
                />
              </div>
            </div>

            <div className="lit-filter-group">
              <label className="lit-check-label">
                <input
                  type="checkbox"
                  checked={archiveSupplements}
                  onChange={(e) => setArchiveSupplements(e.target.checked)}
                />
                <span>同时归档关联的 Supporting Information (SI) 附件</span>
              </label>
              <label className="lit-check-label">
                <input
                  type="checkbox"
                  checked={archiveMetrics}
                  onChange={(e) => setArchiveMetrics(e.target.checked)}
                />
                <span>写入期刊影响因子/分区信息</span>
              </label>
              <select
                className="lit-select"
                style={{ padding: "4px 8px", fontSize: 12 }}
                value={existingPdfPolicy}
                onChange={(e) =>
                  setExistingPdfPolicy(e.target.value as "skip" | "add")
                }
              >
                <option value="skip">已有 PDF 时：跳过重复挂载</option>
                <option value="add">已有 PDF 时：追加新附件</option>
              </select>
            </div>

            <div
              className="lit-card-subtle"
              style={{ maxHeight: 230, overflow: "auto" }}
            >
              {archivableRecords.length === 0 ? (
                <span style={{ fontSize: 12, color: "var(--muted)" }}>
                  当前暂无已检索文献记录，请先在 Search 或 Downloads 中获取文献。
                </span>
              ) : (
                archivableRecords.map((rec) => (
                  <label
                    key={rec.id}
                    className="lit-check-label"
                    style={{ display: "flex", padding: "4px 0" }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedRecordIds.has(rec.id)}
                      onChange={() => {
                        setSelectedRecordIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(rec.id)) next.delete(rec.id);
                          else next.add(rec.id);
                          return next;
                        });
                      }}
                    />
                    <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {scrubText(rec.title)}{" "}
                      {rec.pdfPath ? "[含PDF]" : ""}{" "}
                      {rec.supplements.length > 0
                        ? `[SI×${rec.supplements.length}]`
                        : ""}
                    </span>
                  </label>
                ))
              )}
            </div>

            <button
              type="button"
              className="lit-btn lit-btn-primary"
              disabled={!api || loading || selectedRecordIds.size === 0}
              onClick={() => void requestSavePreview()}
            >
              生成归档变更预览 (Dry-Run) · 已选 {selectedRecordIds.size} 篇
            </button>
          </section>

          <section className="lit-card" aria-label="Zotero 分类与标签批量管理">
            <h3 className="lit-section-title">
              分类、标签、笔记与指标批量编辑 (`zotero_edit`)
            </h3>
            <p className="lit-section-sub">
              对“① 本地文献库浏览”中勾选的 {selectedItemKeys.size} 个条目或分类结构执行受控编辑（强制预览确认）。
            </p>

            <div className="lit-field">
              <label>编辑操作类型</label>
              <select
                className="lit-select"
                value={editAction}
                onChange={(e) =>
                  setEditAction(
                    e.target.value as LiteratureZoteroEditRequest["action"],
                  )
                }
              >
                <option value="tag">增删标签 (tag)</option>
                <option value="collect">加入指定分类 (collect)</option>
                <option value="uncollect">移出指定分类 (uncollect)</option>
                <option value="note">添加研读笔记 (note)</option>
                <option value="metrics">刷新写入影响因子与分区 (metrics)</option>
                <option value="create_collection">新建 Zotero 分类 (create_collection)</option>
              </select>
            </div>

            {editAction === "tag" && (
              <div className="lit-field-grid">
                <div className="lit-field">
                  <label>新增标签（逗号分隔）</label>
                  <input
                    type="text"
                    className="lit-input"
                    value={editTagsAdd}
                    onChange={(e) => setEditTagsAdd(e.target.value)}
                    placeholder="如：精读, 核心对比"
                  />
                </div>
                <div className="lit-field">
                  <label>移除标签（逗号分隔）</label>
                  <input
                    type="text"
                    className="lit-input"
                    value={editTagsRemove}
                    onChange={(e) => setEditTagsRemove(e.target.value)}
                    placeholder="可选"
                  />
                </div>
              </div>
            )}

            {(editAction === "collect" || editAction === "uncollect") && (
              <div className="lit-field">
                <label>目标分类 Key 或路径</label>
                <select
                  className="lit-select"
                  value={editCollectionKey}
                  onChange={(e) => setEditCollectionKey(e.target.value)}
                >
                  <option value="">请选择分类…</option>
                  {collections.map((c) => (
                    <option key={c.key} value={c.key}>
                      {scrubText(c.path || c.name)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {editAction === "create_collection" && (
              <div className="lit-field">
                <label>新分类名称</label>
                <input
                  type="text"
                  className="lit-input"
                  value={newCollectionName}
                  onChange={(e) => setNewCollectionName(e.target.value)}
                  placeholder="输入新分类名称…"
                />
              </div>
            )}

            {editAction === "note" && (
              <div className="lit-field">
                <label>笔记内容</label>
                <textarea
                  className="lit-textarea"
                  rows={3}
                  value={editNoteText}
                  onChange={(e) => setEditNoteText(e.target.value)}
                  placeholder="输入要附加到选中 Zotero 条目的研究笔记…"
                />
              </div>
            )}

            <button
              type="button"
              className="lit-btn lit-btn-primary"
              disabled={!api || loading}
              onClick={() => void requestEditPreview()}
            >
              生成编辑变更预览 (Dry-Run)
            </button>
          </section>
        </div>
      )}

      {/* ⑤ Bibliography Export */}
      {subPanel === "export" && (
        <section className="lit-card" aria-label="Zotero 参考文献导出">
          <div className="lit-section-head">
            <div>
              <h3 className="lit-section-title">
                参考文献标准格式导出（BibTeX / RIS / CSL-JSON / APA）
              </h3>
              <p className="lit-section-sub">
                导出当前在“① 本地文献库”勾选的 {selectedItemKeys.size} 条文献（未勾选时导出当前所选分类）
              </p>
            </div>
          </div>

          <div className="lit-filter-bar">
            <div className="lit-filter-group">
              <select
                className="lit-select"
                value={exportFormat}
                onChange={(e) =>
                  setExportFormat(
                    e.target.value as LiteratureZoteroExportRequest["format"],
                  )
                }
              >
                <option value="bibtex">BibTeX (.bib)</option>
                <option value="biblatex">BibLaTeX (.bib)</option>
                <option value="ris">RIS (.ris / EndNote)</option>
                <option value="csljson">CSL-JSON (.json)</option>
                <option value="bibliography">格式化参考文献列表 (APA 等)</option>
                <option value="csv">CSV 表格 (.csv)</option>
              </select>

              {exportFormat === "bibliography" && (
                <input
                  type="text"
                  className="lit-input"
                  style={{ width: 150 }}
                  value={exportStyle}
                  onChange={(e) => setExportStyle(e.target.value)}
                  placeholder="引文样式 如 apa"
                />
              )}
            </div>

            <div className="lit-chip-row">
              <button
                type="button"
                className="lit-btn lit-btn-primary"
                disabled={!api || loading}
                onClick={() => void handleRunExport(false)}
              >
                生成题录文本
              </button>
              <button
                type="button"
                className="lit-btn"
                disabled={!api || loading}
                onClick={() => void handleRunExport(true)}
              >
                导出并保存文件…
              </button>
              {exportResult?.text && (
                <button
                  type="button"
                  className="lit-btn lit-btn-soft"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(exportResult.text)
                      .then(() => setNotice("已复制参考文献内容到剪贴板。"));
                  }}
                >
                  复制到剪贴板
                </button>
              )}
            </div>
          </div>

          {exportResult && (
            <pre className="lit-log-box" style={{ maxHeight: 320 }}>
              {scrubText(exportResult.text)}
            </pre>
          )}
        </section>
      )}

      {/* Mandatory Zotero Dry-Run Preview & Explicit User Approval Dialog */}
      {pendingPreview && (
        <div
          className="lit-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Zotero 变更预览与用户授权确认对话框"
        >
          <div className="lit-modal">
            <header className="lit-modal-head">
              <div>
                <h3 className="lit-section-title">
                  <Icon name="warning" size={17} />
                  Zotero 变更预览与用户写入授权确认
                </h3>
                <p className="lit-section-sub">
                  以下为 <code>dryRun: true</code> 预演生成的真实变更明细（新建条目 / 补挂 PDF / 补挂 SI / 加入分类），请核对无误后点击“授权并执行写入”：
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setPendingPreview(undefined)}
                aria-label="关闭预览弹窗"
              >
                <Icon name="close" size={16} />
              </button>
            </header>

            <div className="lit-modal-body">
              <div className="lit-chip-row">
                <span className="lit-badge" data-tone="blue">
                  操作类型:{" "}
                  {pendingPreview.operation === "save"
                    ? "文献与 SI 归档 (zotero_save)"
                    : "分类/标签/条目编辑 (zotero_edit)"}
                </span>
                <span className="lit-badge">
                  授权令牌有效期至:{" "}
                  {new Date(pendingPreview.expiresAt).toLocaleTimeString()}
                </span>
              </div>

              <div className="lit-card-subtle">
                <strong style={{ fontSize: 12.5 }}>变更明细清单：</strong>
                <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>
                  {pendingPreview.summaryLines.map((line, idx) => (
                    <li key={idx}>{scrubText(line)}</li>
                  ))}
                </ul>
              </div>

              <div>
                <button
                  type="button"
                  className="lit-btn lit-btn-sm"
                  onClick={() => setShowRawPreviewJson((v) => !v)}
                >
                  {showRawPreviewJson ? "隐藏底层 Dry-Run JSON" : "查看底层 Dry-Run JSON"}
                </button>
                {showRawPreviewJson && (
                  <pre className="lit-log-box" style={{ marginTop: 6 }}>
                    {scrubText(JSON.stringify(pendingPreview.rawPreview, null, 2))}
                  </pre>
                )}
              </div>
            </div>

            <footer className="lit-modal-foot">
              <button
                type="button"
                className="lit-btn"
                disabled={committing}
                onClick={() => setPendingPreview(undefined)}
              >
                取消（不修改 Zotero）
              </button>
              <button
                type="button"
                className="lit-btn lit-btn-primary"
                disabled={committing}
                onClick={() => void handleConfirmCommit()}
              >
                <Icon name="check" size={14} />
                {committing ? "正在写入 Zotero…" : "确认授权并执行写入"}
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
