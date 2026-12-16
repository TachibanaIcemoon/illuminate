import { useMemo, useState, useSyncExternalStore } from "react";
import {
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LiteratureAPI,
  LiteratureDownloadTask,
  LiteratureSupplementItem,
  PaperSearchEnvironmentStatus,
  UnifiedLiteratureRecord,
  UniversityPortalSessionStatus,
} from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { Icon } from "../components/Icon";
import { normalizeLiteratureDoi } from "./deepseekPlanner";
import { downloadIssue } from "../../shared/literature/downloadIssue";

export interface DownloadsTabProps {
  api?: LiteratureAPI;
  environment?: PaperSearchEnvironmentStatus;
  universitySession?: UniversityPortalSessionStatus;
  targetProjectId?: string;
  targetProjectName?: string;
  onResolveProjectContext?: () => Promise<{
    targetProjectId: string;
    targetProjectName: string;
    targetFolderId?: string;
    entitledEnabled: boolean;
  }>;
  onOpenProjectWorkspace?: (projectId: string) => void;
  records: readonly UnifiedLiteratureRecord[];
  tasks: readonly LiteratureDownloadTask[];
  papers: readonly Paper[];
  findLinkedPreviewPaper: (record: UnifiedLiteratureRecord) => Paper | undefined;
  onTasksUpdated: (tasks?: LiteratureDownloadTask[]) => void;
  onRecordUpdated: (record: UnifiedLiteratureRecord) => void;
  onOpenRecordInPreview: (record: UnifiedLiteratureRecord) => Promise<void>;
  onOpenSupplementInPreview: (
    record: UnifiedLiteratureRecord,
    supplement: LiteratureSupplementItem,
  ) => Promise<void>;
  onSelectRecord: (record: UnifiedLiteratureRecord) => void;
  onJumpToSettings: (section?: string) => void;
}

const FUNNEL_STAGES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "primary", label: "primary (直连OA)" },
  { id: "repositories", label: "repositories (PMC/arXiv)" },
  { id: "unpaywall", label: "unpaywall (合法OA)" },
  { id: "publisher_api", label: "publisher_api (出版社TDM)" },
  { id: "entitled_access", label: "entitled_access (学校订阅)" },
];

const FAILURE_CLASS_LABELS: Record<
  NonNullable<LiteratureDownloadTask["failureClass"]>,
  string
> = {
  no_access: "暂无可用全文，可到出版方查看原文，或启用已获授权的机构访问后重试。",
  needs_user: "需用户在外部浏览器完成机构认证或人工确认（系统严禁自动绕过访问控制/验证码）",
  external: "上游数据源或网络临时超时，可稍后点击重试",
  unsupported: "该文献类型或出版商暂不支持自动全文拉取，可手动关联本地 PDF / SI",
  unknown: "下载未完成，请查看运行诊断日志或尝试关联本地文件",
};

export function DownloadsTab({
  api,
  environment,
  universitySession,
  targetProjectId,
  targetProjectName,
  onResolveProjectContext,
  onOpenProjectWorkspace,
  records,
  tasks,
  findLinkedPreviewPaper,
  onTasksUpdated,
  onRecordUpdated,
  onOpenRecordInPreview,
  onOpenSupplementInPreview,
  onSelectRecord,
  onJumpToSettings,
}: DownloadsTabProps) {
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const scrubText = (text: string) => anonymizeText(text, blindReview);
  const scrubPath = (filePath: string) => anonymizePath(filePath, blindReview);

  const [batchDoisInput, setBatchDoisInput] = useState("");
  const [includeSupplements, setIncludeSupplements] = useState(true);
  const [discoverOaSi, setDiscoverOaSi] = useState(
    environment?.adapterSettings.discoverOaSupplements ?? true,
  );
  const [useEntitledAccess, setUseEntitledAccess] = useState(
    Boolean(universitySession?.loggedIn || environment?.school.enabled || true),
  );
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "succeeded" | "failed"
  >("all");
  const [enqueuing, setEnqueuing] = useState(false);
  const [busyRecordId, setBusyRecordId] = useState<string>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const recordsById = useMemo(
    () => new Map(records.map((r) => [r.id, r])),
    [records],
  );
  const recordsByDoi = useMemo(() => {
    const map = new Map<string, UnifiedLiteratureRecord>();
    for (const r of records) {
      const norm = normalizeLiteratureDoi(r.doi);
      if (norm) map.set(norm, r);
    }
    return map;
  }, [records]);

  const school = environment?.school;

  const handleEnqueueBatchDois = async () => {
    const dois = Array.from(
      new Set(
        batchDoisInput
          .split(/[\s,，;；\r\n]+/)
          .map((token) => normalizeLiteratureDoi(token) || token.trim())
          .filter(Boolean),
      ),
    );
    if (dois.length === 0) {
      setErrorMessage("请输入至少一个合法授权的 DOI（支持换行或逗号分隔）。");
      return;
    }
    setErrorMessage(undefined);
    setNotice(undefined);
    if (!api) {
      setErrorMessage(
        "当前处于浏览器界面预览模式，PDF 与补充材料 (SI) 下载需在桌面版连接 PaperSearch CLI 执行。",
      );
      return;
    }

    setEnqueuing(true);
    try {
      const ctx = await onResolveProjectContext?.();
      const created = await api.enqueueDownload({
        items: dois.map((doi) => {
          const existing = recordsByDoi.get(normalizeLiteratureDoi(doi));
          return {
            recordId: existing?.id,
            doi,
            title: existing?.title,
            journal: existing?.journal,
            year: existing?.year,
          };
        }),
        includeSupplements,
        discoverOpenAccessSupplements: discoverOaSi,
        useEntitledAccess,
        useSciHub: environment?.adapterSettings.useSciHubFallback ?? false,
        targetProjectId: ctx?.targetProjectId ?? targetProjectId,
        targetProjectName: ctx?.targetProjectName ?? targetProjectName,
        targetFolderId: ctx?.targetFolderId,
        autoImportToPreview: true,
      });
      onTasksUpdated(created);
      setBatchDoisInput("");
      setNotice(
        `已加入 ${created.length} 项文献全文${includeSupplements ? "与补充材料 (SI)" : ""}批量下载任务，完成后自动归档至项目「${ctx?.targetProjectName ?? targetProjectName ?? "当前项目"}」。`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setEnqueuing(false);
    }
  };

  const handleDiscoverOaSupplements = async (record: UnifiedLiteratureRecord) => {
    if (!api) return;
    setBusyRecordId(record.id);
    setErrorMessage(undefined);
    try {
      const discovered = await api.discoverOaSupplements(record.id);
      if (discovered.length === 0) {
        setNotice(`「${record.title.slice(0, 36)}」暂未检索到公开 PMC / Springer Nature 开放获取补充材料，可使用“关联本地 SI 文件…”。`);
      } else {
        onRecordUpdated({
          ...record,
          supplements: discovered,
        });
        setNotice(`成功发现 ${discovered.length} 份开放获取 Supporting Information (SI)！`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyRecordId(undefined);
    }
  };

  const handleDownloadOaSupplement = async (
    record: UnifiedLiteratureRecord,
    supplementId?: string,
  ) => {
    if (!api) return;
    setBusyRecordId(record.id);
    setErrorMessage(undefined);
    try {
      const updated = await api.downloadOaSupplement({
        recordId: record.id,
        supplementId,
      });
      onRecordUpdated(updated);
      setNotice(`补充材料 (SI) 已保存至本地目录并关联至文献记录。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyRecordId(undefined);
    }
  };

  const handleAttachLocalSupplements = async (record: UnifiedLiteratureRecord) => {
    if (!api) return;
    setBusyRecordId(record.id);
    setErrorMessage(undefined);
    try {
      const updated = await api.attachSupplements({
        recordId: record.id,
        importPdfToPreview: true,
      });
      onRecordUpdated(updated);
      setNotice(`已关联本地补充材料（共 ${updated.supplements.length} 份 SI），PDF 附件已同步联动至 Preview。`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyRecordId(undefined);
    }
  };

  const filteredTasks = useMemo(() => {
    if (statusFilter === "active") {
      return tasks.filter((t) => t.status === "queued" || t.status === "running");
    }
    if (statusFilter === "succeeded") {
      return tasks.filter((t) => t.status === "succeeded" || t.status === "partial");
    }
    if (statusFilter === "failed") {
      return tasks.filter((t) => t.status === "failed" || t.status === "cancelled");
    }
    return tasks;
  }, [statusFilter, tasks]);

  const downloadedRecordsWithFiles = useMemo(
    () =>
      records.filter(
        (r) =>
          Boolean(r.pdfPath) ||
          r.supplements.length > 0 ||
          r.downloadStatus === "downloaded",
      ),
    [records],
  );

  const resolveStageStatus = (
    task: LiteratureDownloadTask,
    stageId: string,
  ): "ok" | "error" | "skipped" | "pending" => {
    const attempt = task.attempts.find(
      (a) =>
        a.stage.toLowerCase() === stageId ||
        a.stage.toLowerCase().includes(stageId),
    );
    return attempt ? attempt.status : "pending";
  };

  return (
    <>
      {/* Batch Authorized DOI & SI Download Enqueue Panel */}
      <section className="lit-card" aria-label="全文与补充材料下载添加">
        <div className="lit-section-head">
          <h3 className="lit-section-title">
            <Icon name="import" size={16} />
            批量 DOI 下载至项目
          </h3>
        </div>

        <textarea
          className="lit-textarea"
          rows={3}
          value={batchDoisInput}
          onChange={(e) => setBatchDoisInput(e.target.value)}
          placeholder={"输入一个或多个 DOI（每行或逗号分隔），例如：\n10.1038/s41586-023-06792-0\n10.1038/s41467-023-42501-x"}
          aria-label="待下载 DOI 列表"
        />

        <div className="lit-filter-bar">
          <div className="lit-filter-group">
            <label className="lit-check-label">
              <input
                type="checkbox"
                checked={includeSupplements}
                onChange={(e) => setIncludeSupplements(e.target.checked)}
              />
              <span>包含补充材料 (SI)</span>
            </label>

            <label className="lit-check-label">
              <input
                type="checkbox"
                checked={discoverOaSi}
                onChange={(e) => setDiscoverOaSi(e.target.checked)}
              />
              <span>开放获取 SI</span>
            </label>

            <label className="lit-check-label">
              <input
                type="checkbox"
                checked={useEntitledAccess}
                onChange={(e) => setUseEntitledAccess(e.target.checked)}
              />
              <span>使用已登录高校账号</span>
            </label>
          </div>

          <button
            type="button"
            className="lit-btn lit-btn-primary"
            disabled={enqueuing}
            onClick={() => void handleEnqueueBatchDois()}
          >
            <Icon name="import" size={15} />
            {enqueuing
              ? "提交中…"
              : `下载至「${scrubText(targetProjectName || "当前项目")}」`}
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

      {/* Download Task Queue & History */}
      <section className="lit-card" aria-label="下载任务队列与历史">
        <div className="lit-section-head">
          <h3 className="lit-section-title">
            下载任务队列与分级漏斗追踪 ({tasks.length})
          </h3>

          <div className="lit-mode-pills">
            <button
              type="button"
              className="lit-mode-pill"
              data-active={statusFilter === "all"}
              onClick={() => setStatusFilter("all")}
            >
              全部 ({tasks.length})
            </button>
            <button
              type="button"
              className="lit-mode-pill"
              data-active={statusFilter === "active"}
              onClick={() => setStatusFilter("active")}
            >
              进行中 (
              {tasks.filter((t) => t.status === "queued" || t.status === "running").length}
              )
            </button>
            <button
              type="button"
              className="lit-mode-pill"
              data-active={statusFilter === "succeeded"}
              onClick={() => setStatusFilter("succeeded")}
            >
              已完成 (
              {
                tasks.filter(
                  (t) => t.status === "succeeded" || t.status === "partial",
                ).length
              }
              )
            </button>
            <button
              type="button"
              className="lit-mode-pill"
              data-active={statusFilter === "failed"}
              onClick={() => setStatusFilter("failed")}
            >
              失败/已取消 (
              {
                tasks.filter(
                  (t) => t.status === "failed" || t.status === "cancelled",
                ).length
              }
              )
            </button>
          </div>
        </div>

        {filteredTasks.length === 0 ? (
          <div className="lit-empty" style={{ minHeight: 130 }}>
            <strong>当前暂无下载队列任务</strong>
            <p>可在 Search 结果卡片中点击“下载”或“批量加入下载队列”，或在上方粘贴合法授权 DOI。</p>
          </div>
        ) : (
          <div className="lit-record-list">
            {filteredTasks.map((task) => {
              const failure=task.status==="failed" ? downloadIssue(task) : undefined;
              const linkedRecord =
                recordsById.get(task.recordId) ??
                (task.doi
                  ? recordsByDoi.get(normalizeLiteratureDoi(task.doi))
                  : undefined);
              const tone =
                task.status === "succeeded"
                  ? "green"
                  : task.status === "running" || task.status === "queued"
                    ? "blue"
                    : "warning";

              return (
                <article key={task.taskId} className="lit-card-subtle">
                  <div className="lit-section-head">
                    <div>
                      <strong style={{ fontSize: 13.5 }}>
                        {scrubText(task.title || task.doi || task.taskId)}
                      </strong>
                      <div className="lit-record-meta" style={{ marginTop: 2 }}>
                        {task.doi && <span className="lit-mono">DOI: {task.doi}</span>}
                        {task.journal && <span>{scrubText(task.journal)}</span>}
                        {task.targetProjectName && (
                          <span className="lit-badge" data-tone="blue">
                            目标项目：{scrubText(task.targetProjectName)}
                          </span>
                        )}
                        <span>阶段：{scrubText(failure?.title ?? task.stageLabel)}</span>
                        {failure?.institutionUnavailable && <button className="lit-btn lit-btn-sm" type="button"
                          onClick={()=>onJumpToSettings("school")}>机构服务未就绪 · 检查设置</button>}
                      </div>
                    </div>

                    <div className="lit-chip-row">
                      <span className="lit-badge" data-tone={tone}>
                        {task.status === "queued"
                          ? "排队等待"
                          : task.status === "running"
                            ? "下载执行中…"
                            : task.status === "succeeded"
                              ? "已完成"
                              : task.status === "partial"
                                ? "正文完成 (部分 SI 未取到)"
                                : task.status === "cancelled"
                                  ? "已取消"
                                  : "下载失败"}
                      </span>

                      {(task.status === "queued" || task.status === "running") && api && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm lit-btn-danger"
                          onClick={() => {
                            void api.cancelDownload(task.taskId).then(() => onTasksUpdated());
                          }}
                        >
                          取消
                        </button>
                      )}

                      {(task.status === "failed" ||
                        task.status === "cancelled" ||
                        task.status === "partial") &&
                        api && (
                          <button
                            type="button"
                            className="lit-btn lit-btn-sm"
                            onClick={() => {
                              void api.retryDownload(task.taskId,useEntitledAccess).then(() => onTasksUpdated())
                                .catch(err=>setErrorMessage(err instanceof Error?err.message:"无法重新下载。"));
                            }}
                          >
                            <Icon name="refresh" size={12} />
                            重试
                          </button>
                        )}

                      {task.failureClass === "needs_user" && api?.openUniversityLogin && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm lit-btn-primary"
                          onClick={() => {
                            void api.openUniversityLogin?.({
                              targetUrl: task.doi ? `https://doi.org/${task.doi}` : undefined,
                            });
                          }}
                        >
                          <Icon name="library" size={12} />
                          在高校官网窗口认证
                        </button>
                      )}

                      {task.projectSavedPath && task.targetProjectId && onOpenProjectWorkspace && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm"
                          onClick={() => onOpenProjectWorkspace(task.targetProjectId!)}
                        >
                          <Icon name="folder" size={12} />
                          在项目中查看
                        </button>
                      )}

                      {task.pdfPath && api && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm"
                          onClick={() => void api.revealFile(task.pdfPath!)}
                        >
                          <Icon name="folder" size={12} />
                          打开文件位置
                        </button>
                      )}

                      {linkedRecord && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm"
                          onClick={() => void handleAttachLocalSupplements(linkedRecord)}
                        >
                          关联本地 SI…
                        </button>
                      )}

                      {linkedRecord &&
                        (task.pdfPath ||
                          linkedRecord.pdfPath ||
                          findLinkedPreviewPaper(linkedRecord)) && (
                          <button
                            type="button"
                            className="lit-btn lit-btn-sm lit-btn-primary"
                            onClick={() => void onOpenRecordInPreview(linkedRecord)}
                          >
                            <Icon name="library" size={12} />
                            Open in Preview
                          </button>
                        )}
                    </div>
                  </div>

                  {/* 5-Stage Funnel Trace */}
                  <div className="lit-funnel-row" style={{ marginTop: 8 }}>
                    {FUNNEL_STAGES.map((st, idx) => {
                      const stStatus = resolveStageStatus(task, st.id);
                      return (
                        <span
                          key={st.id}
                          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                        >
                          {idx > 0 && (
                            <span style={{ color: "var(--muted)", fontSize: 11 }}>→</span>
                          )}
                          <span className="lit-funnel-step" data-status={stStatus}>
                            {st.label}
                          </span>
                        </span>
                      );
                    })}
                  </div>

                  {task.pdfPath && (
                    <div
                      className="lit-mono"
                      style={{ marginTop: 6, color: "var(--graphite)" }}
                    >
                      主文档 PDF: {scrubPath(task.pdfPath)}
                    </div>
                  )}

                  {(task.error || task.failureClass) && (
                    <div
                      className="lit-banner"
                      data-tone="warning"
                      style={{ marginTop: 8, padding: "7px 10px" }}
                    >
                      <div>
                        {failure ? <div>{scrubText(failure.details.join("")+failure.next)}</div> : task.failureClass && (
                          <div>
                            <strong>故障分类诊断 ({task.failureClass})：</strong>
                            {FAILURE_CLASS_LABELS[task.failureClass]}
                          </div>
                        )}
                        {task.error && !/^Download with fallback error\.?$/i.test(task.error) && failure?.kind!=="no_access" &&
                          <div>详情：{scrubText(task.error)}</div>}
                      </div>
                    </div>
                  )}

                  {/* Supplements attached to this task / record */}
                  {(linkedRecord?.supplements.length || task.supplements.length) ? (
                    <div className="lit-si-list">
                      {(linkedRecord?.supplements ?? task.supplements).map((si) => {
                        const isPdfSi =
                          /\.pdf$/i.test(si.filename) ||
                          si.mimeType === "application/pdf";
                        return (
                          <div key={si.id} className="lit-si-row">
                            <div>
                              <strong>[SI] {scrubText(si.label || si.filename)}</strong>
                              <span
                                style={{
                                  marginLeft: 8,
                                  color: "var(--graphite)",
                                  fontSize: 11,
                                }}
                              >
                                {si.status === "saved"
                                  ? `已保存${si.path ? ` · ${scrubPath(si.path)}` : ""}`
                                  : si.status === "available"
                                    ? "发现开放获取链接 · 待下载"
                                    : si.reason || si.status}
                              </span>
                            </div>

                            <div className="lit-chip-row">
                              {si.status === "available" && linkedRecord && api && (
                                <button
                                  type="button"
                                  className="lit-btn lit-btn-sm lit-btn-soft"
                                  disabled={busyRecordId === linkedRecord.id}
                                  onClick={() =>
                                    void handleDownloadOaSupplement(linkedRecord, si.id)
                                  }
                                >
                                  下载此 SI
                                </button>
                              )}

                              {si.path && api && (
                                <button
                                  type="button"
                                  className="lit-btn lit-btn-sm"
                                  onClick={() => void api.revealFile(si.path!)}
                                >
                                  打开位置
                                </button>
                              )}

                              {si.path && isPdfSi && linkedRecord && (
                                <button
                                  type="button"
                                  className="lit-btn lit-btn-sm lit-btn-primary"
                                  onClick={() =>
                                    void onOpenSupplementInPreview(linkedRecord, si)
                                  }
                                >
                                  <Icon name="library" size={12} />
                                  Open SI in Preview
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Local Downloaded Papers & Supporting Information Management */}
      {downloadedRecordsWithFiles.length > 0 && (
        <section className="lit-card" aria-label="已下载文献与补充材料管理">
          <div className="lit-section-head">
            <h3 className="lit-section-title">
              <Icon name="folder" size={16} />
              本地已就绪全文与 Supporting Information (SI) 档案 ({downloadedRecordsWithFiles.length})
            </h3>
          </div>

          <div className="lit-record-list">
            {downloadedRecordsWithFiles.map((rec) => (
              <div key={rec.id} className="lit-card-subtle">
                <div className="lit-section-head">
                  <div>
                    <strong
                      style={{ cursor: "pointer" }}
                      onClick={() => onSelectRecord(rec)}
                    >
                      {scrubText(rec.title)}
                    </strong>
                    <div className="lit-record-meta">
                      {rec.doi && <span className="lit-mono">DOI: {rec.doi}</span>}
                      {rec.pdfPath && (
                        <span className="lit-mono">{scrubPath(rec.pdfPath)}</span>
                      )}
                    </div>
                  </div>

                  <div className="lit-chip-row">
                    {api && (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        disabled={busyRecordId === rec.id}
                        onClick={() => void handleDiscoverOaSupplements(rec)}
                      >
                        探测开放获取 SI
                      </button>
                    )}
                    {api && (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        disabled={busyRecordId === rec.id}
                        onClick={() => void handleAttachLocalSupplements(rec)}
                      >
                        关联本地 SI 文件…
                      </button>
                    )}
                    {rec.pdfPath && api && (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm"
                        onClick={() => void api.revealFile(rec.pdfPath!)}
                      >
                        打开位置
                      </button>
                    )}
                    {(rec.pdfPath || findLinkedPreviewPaper(rec)) && (
                      <button
                        type="button"
                        className="lit-btn lit-btn-sm lit-btn-primary"
                        onClick={() => void onOpenRecordInPreview(rec)}
                      >
                        <Icon name="library" size={12} />
                        Open in Preview
                      </button>
                    )}
                  </div>
                </div>

                {rec.supplements.length > 0 && (
                  <div className="lit-si-list" style={{ marginTop: 8 }}>
                    {rec.supplements.map((si) => {
                      const isPdfSi =
                        /\.pdf$/i.test(si.filename) ||
                        si.mimeType === "application/pdf";
                      return (
                        <div key={si.id} className="lit-si-row">
                          <div>
                            <strong>[SI] {scrubText(si.label || si.filename)}</strong>
                            <span style={{ marginLeft: 8, fontSize: 11, color: "var(--graphite)" }}>
                              {si.path ? scrubPath(si.path) : si.remoteUrl || si.status}
                            </span>
                          </div>
                          <div className="lit-chip-row">
                            {si.status === "available" && api && (
                              <button
                                type="button"
                                className="lit-btn lit-btn-sm lit-btn-soft"
                                onClick={() => void handleDownloadOaSupplement(rec, si.id)}
                              >
                                下载 OA SI
                              </button>
                            )}
                            {si.path && api && (
                              <button
                                type="button"
                                className="lit-btn lit-btn-sm"
                                onClick={() => void api.revealFile(si.path!)}
                              >
                                打开位置
                              </button>
                            )}
                            {si.path && isPdfSi && (
                              <button
                                type="button"
                                className="lit-btn lit-btn-sm lit-btn-primary"
                                onClick={() => void onOpenSupplementInPreview(rec, si)}
                              >
                                <Icon name="library" size={12} />
                                Open SI in Preview
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
