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
} from "../../shared/literature/types";
import type { Paper } from "../../shared/models";
import { CampusLogin, type CampusController, type PaperProject } from "./CampusAccess";
import { Icon } from "../components/Icon";
import { normalizeLiteratureDoi } from "./deepseekPlanner";
import { downloadIssue } from "../../shared/literature/downloadIssue";

export interface DownloadsTabProps {
  campus:CampusController;
  destination:PaperProject;
  api?: LiteratureAPI;
  environment?: PaperSearchEnvironmentStatus;
  records: readonly UnifiedLiteratureRecord[];
  tasks: readonly LiteratureDownloadTask[];
  papers: readonly Paper[];
  findLinkedPreviewPaper: (record: UnifiedLiteratureRecord) => Paper | undefined;
  onTasksUpdated: (tasks?: LiteratureDownloadTask[]) => void;
  onRecordUpdated: (record: UnifiedLiteratureRecord) => void;
  onOpenRecordInPreview: (record: UnifiedLiteratureRecord, task?: LiteratureDownloadTask) => Promise<void>;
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
  records,
  tasks:allTasks,
  campus,
  destination,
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
  const [otherProjects,setOtherProjects]=useState(false);
  const tasks=useMemo(()=>otherProjects ? allTasks : allTasks.filter(t=>!t.projectID || t.projectID===destination.projectID),
    [allTasks,otherProjects,destination.projectID]);
  const [legacyEntitled, setLegacyEntitled] = useState(
    Boolean(environment?.school.enabled),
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

  const useEntitledAccess=campus.usable?campus.enabled:legacyEntitled;
  const useCampus=campus.usable&&campus.enabled;
  const retryable=tasks.filter(t=>t.projectID===destination.projectID && t.status==="failed" && t.doi);
  const retryBatch=async()=>{
    if(!api||enqueuing)return;
    setEnqueuing(true);setErrorMessage(undefined);
    try{
      for (const task of retryable)await api.retryDownload(task.taskId,true);
      onTasksUpdated();
    }catch(cause){setErrorMessage(cause instanceof Error?cause.message:"重试未能完成。");}
    finally{setEnqueuing(false);}
  };

  const handleEnqueueBatchDois = async (afterLogin=false) => {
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
        "请在 illuminate 桌面版中下载全文或补充材料。",
      );
      return;
    }

    setEnqueuing(true);
    try {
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
        includeSupplements,projectID:destination.projectID,projectName:destination.projectName,useCampus:afterLogin||useCampus,
        previewFolderID:destination.previewFolderID,autoImportToPreview:true,
        discoverOpenAccessSupplements: discoverOaSi,
        useEntitledAccess:afterLogin||useEntitledAccess,
        useSciHub: afterLogin||useCampus?false:environment?.adapterSettings.useSciHubFallback ?? false,
      });
      onTasksUpdated(created);
      setBatchDoisInput("");
      setNotice(`已加入 ${created.length} 项文献全文${includeSupplements ? "与补充材料 (SI)" : ""}下载任务。`);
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
          <div>
            <h3 className="lit-section-title">
              <Icon name="import" size={16} />
              批量下载论文
            </h3>
            <p className="lit-section-sub">
              粘贴 DOI，每行一篇。完整 PDF 将按提交时选定的项目保存，切换项目不会改变下载位置。
            </p>
          </div>
        </div>

        <textarea
          className="lit-textarea"
          rows={3}
          value={batchDoisInput}
          onChange={(e) => setBatchDoisInput(e.target.value)}
          placeholder={"粘贴一个或多个合法授权 DOI（每行或逗号分隔），例如：\n10.1038/s41586-023-06792-0\n10.1038/s41467-023-42501-x"}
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
              <span>补充材料 (SI)</span>
            </label>

            <label className="lit-check-label">
              <input
                type="checkbox"
                checked={discoverOaSi}
                onChange={(e) => setDiscoverOaSi(e.target.checked)}
              />
              <span>发现公开 SI</span>
            </label>

            {!campus.usable && environment?.school.enabled && <label className="lit-check-label">
              <input type="checkbox" checked={legacyEntitled} onChange={e=>setLegacyEntitled(e.currentTarget.checked)}/>
              使用 PaperSearch 学校扩展
            </label>}
          </div>

          {!campus.usable&&!!batchDoisInput.trim()&&!enqueuing&&
            <CampusLogin campus={campus} label="登录学校并批量下载" onSignedIn={()=>void handleEnqueueBatchDois(true)}/>}
          <button
            type="button"
            className="lit-btn lit-btn-primary"
            disabled={enqueuing||!batchDoisInput.trim()||campus.busy}
            onClick={() => void handleEnqueueBatchDois()}
          >
            <Icon name="import" size={15} />
            {enqueuing ? useCampus&&!campus.connected?"正在连接学校…":"提交中…" : useCampus?"通过学校批量下载":"加入下载队列"}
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
            项目下载 · {tasks.length}
          </h3>

          <label className="lit-check-label"><input type="checkbox" checked={otherProjects}
            onChange={e=>setOtherProjects(e.currentTarget.checked)}/>包含其他项目</label>
          {campus.usable && !!retryable.length && <button className="lit-btn" type="button" disabled={enqueuing}
            onClick={()=>void retryBatch()}>通过学校重试本项目 {retryable.length} 篇</button>}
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
                        {task.projectID&&<span className="campus-saved">{scrubText(task.projectName??"项目")} / {task.projectStorage==="local"?"工作文件夹":"项目目录"} / 论文</span>}
                        <span>{scrubText(failure?.title ?? task.stageLabel)}</span>
                        {task.previewPaperID&&<span className="campus-saved">已加入阅读库</span>}
                        {task.previewIssue&&<span role="status">{task.previewIssue}</span>}
                        {task.projectID&&task.projectFile&&destination.openProject&&<button type="button" className="lit-btn lit-btn-sm"
                          onClick={()=>destination.openProject?.(task.projectID!)}>在项目中查看</button>}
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

                      {task.status==="failed"&&task.doi&&api&&<CampusLogin campus={campus} doi={task.doi}
                        label="机构授权后重试" onSignedIn={()=>void api.retryDownload(task.taskId,true)
                          .then(()=>onTasksUpdated()).catch(error=>setErrorMessage(error.message))}/>}
                      {task.pdfPath && api && (
                        <button
                          type="button"
                          className="lit-btn lit-btn-sm"
                          onClick={() => void (api.revealTaskFile?.(task.taskId)??api.revealFile(task.pdfPath!)).catch(error=>setErrorMessage(error.message))}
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
                            onClick={() => void onOpenRecordInPreview(linkedRecord,task.pdfPath ? task:undefined)}
                          >
                            <Icon name="library" size={12} />
                            阅读 PDF
                          </button>
                        )}
                    </div>
                  </div>

                  <details className="download-trace"><summary>来源与保存详情</summary>
                  {!task.useCampus && <div className="lit-funnel-row" style={{ marginTop: 8 }}>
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
                  </div>}
                  {task.attempts.map((step,index)=>
                    <p key={index}>{step.stage==="campus"?"学校会话":step.stage==="project"?"归档":step.stage} · {scrubText(step.message)}</p>)}
                  {task.pdfPath && (
                    <div
                      className="lit-mono"
                      style={{ marginTop: 6, color: "var(--graphite)" }}
                    >
                      {scrubPath(task.pdfPath)}
                    </div>
                  )}
                  </details>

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
                        {!task.useCampus && task.error && !/^Download with fallback error\.?$/i.test(task.error) && failure?.kind!=="no_access" &&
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
