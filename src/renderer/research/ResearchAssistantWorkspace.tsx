import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { CITATION_NAMESPACE } from "../../shared/citations";
import { APP_NAME, BRAND_ASSET } from "../../shared/brand";
import type { HplcAPI, HplcUpload } from "../../shared/hplc/ipc";
import type { HplcBatchSummary } from "../../shared/hplc/types";
import { configurationFor, type Paper, type Preferences, type ResearchReport } from "../../shared/models";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import type { ReactionProjectSummary } from "../../shared/reaction/project";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { ResearchWorkspace as LegacyResearchWorkspace } from "../components/ResearchWorkspace";
import type { WorkspaceID } from "../components/libraryState";
import {
  filesToHplcUploads,
  isHplcCandidateFileName,
  readDroppedHplcFiles,
} from "../hplc/dropFiles";
import { namespaceTitle, type ProjectAssetSummary } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { downloadText } from "../utils/download";
import { listProjectAssets } from "../workbench/persistence";
import {
  findConversationSkill, isLocalSkillInvocation, parseConversationSkill, searchConversationSkills,
  skillDraft, type ConversationSkill,
} from "./conversationSkills";
import { HplcConversationCard } from "./HplcConversationCard";
import { resolveHplcClient } from "./hplcTools";
import { researchRunLabels } from "./researchSkill";
import { ReactioDrawingCard } from "./ReactioDrawingCard";
import { parseTerminalCommandReceipt } from "./terminalTools";
import {
  conversationMarkdown, contextKey, contextKindTitle, workspaceForContext,
  type ConversationContext, type ResearchAgentMode, type ResearchConversation, type ResearchMessage, type ResearchToolActivity,
} from "./types";
import type { ResearchController } from "./useResearchConversations";
import "./research.css";

interface Props {
  controller: ResearchController;
  projects: ProjectController;
  papers: readonly Paper[];
  preferences: Preferences;
  reports: readonly ResearchReport[];
  reactionAPI?: ReactionAPI;
  hplcAPI?: HplcAPI;
  externalBusy: boolean;
  desktopAvailable: boolean;
  newDraft: string;
  onNewDraft(value: string): void;
  onResearch(topic: string): Promise<boolean>;
  onOpenResearchRun(id: string): void;
  onRemoveReport(id: string): void;
  onNavigate(workspace: WorkspaceID, id?: string, namespace?: string, projectID?: string): void;
  onOpenSettings(): void;
  onOpenSkills(): void;
  onOpenSkill(skill: ConversationSkill, projectID: string, context?: ConversationContext): void;
}

const assetKinds: Record<string, ConversationContext["kind"]> = {
  [CITATION_NAMESPACE]: "knowledge",
  analysis: "data", spectroscopy: "spectrum", drawing: "drawing", modeling: "modeling",
  "reactio-draw": "drawing",
  wavefunction: "wavefunction", molecules: "molecule", hplc: "hplc", files: "file", notes: "file",
};

function formatUploadBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return bytes + " B";
}

export function ResearchAssistantWorkspace({
  controller, projects, papers, preferences, reports, reactionAPI, hplcAPI, externalBusy,
  desktopAvailable, newDraft, onNewDraft, onResearch, onOpenResearchRun, onRemoveReport, onNavigate,
  onOpenSettings, onOpenSkills, onOpenSkill,
}: Props) {
  const [showReports, setShowReports] = useState(false);
  const [issue, setIssue] = useState("");
  const [newSource, setNewSource] = useState<ConversationContext>();
  const [newMode, setNewMode] = useState<ResearchAgentMode>("workspace");
  const [showContext, setShowContext] = useState(false);
  const [showSkills, setShowSkills] = useState(false);
  const [dismissedSlash, setDismissedSlash] = useState(false);
  const [activeSkillIndex, setActiveSkillIndex] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [assets, setAssets] = useState<ProjectAssetSummary[]>([]);
  const [reactionProjects, setReactionProjects] = useState<ReactionProjectSummary[]>([]);
  const [hplcBatches, setHplcBatches] = useState<HplcBatchSummary[]>([]);
  const [editor, setEditor] = useState<{ kind: "rename" | "archive"; conversation: ResearchConversation }>();
  const scroll = useRef<HTMLDivElement>(null);
  const wasNearBottom = useRef(true);
  const prevScrollMeta = useRef<{ id?: string; count: number }>({ id: undefined, count: 0 });
  const composer = useRef<HTMLTextAreaElement>(null);
  const skillListRef = useRef<HTMLDivElement>(null);
  const drawingPicker = useRef<HTMLInputElement>(null);
  const hplcPicker = useRef<HTMLInputElement>(null);
  const [drawingAttachment, setDrawingAttachment] = useState<{ projectID: string; conversationID?: string; file: File }>();
  const [hplcAttachment, setHplcAttachment] = useState<{
    projectID: string;
    conversationID?: string;
    uploads: HplcUpload[];
    label: string;
    totalBytes: number;
  }>();
  const sending = useRef(false);
  const selected = controller.selected;
  const context = selected ? selected.context : newSource;
  const draft = selected?.draft ?? newDraft;
  const mode = selected?.mode ?? newMode;
  const projectID = selected?.projectID ?? projects.selectedID;
  const selectedProject = projects.projects.find((item) => item.id === projectID);
  const projectUnavailable = !selectedProject || !!selectedProject.archivedAt;
  const busyHere = !!selected && controller.busyConversationID === selected.id;
  const draftInvocation = parseConversationSkill(draft);
  const drawingFile = (!draftInvocation || draftInvocation.skill.id === "draw") && drawingAttachment?.projectID === projectID &&
    drawingAttachment.conversationID === selected?.id ? drawingAttachment.file : undefined;
  const activeHplcAttachment =
    hplcAttachment?.projectID === projectID &&
    hplcAttachment.conversationID === selected?.id &&
    (!draftInvocation || draftInvocation.skill.id === "spectrum" || draftInvocation.skill.id === "hplc")
      ? hplcAttachment
      : undefined;
  const hplcClientAvailable = Boolean(resolveHplcClient(hplcAPI));
  const direct = !!draftInvocation && !drawingFile && !activeHplcAttachment && isLocalSkillInvocation(draftInvocation);
  const canSend =
    (!!draft.trim() || !!activeHplcAttachment) &&
    controller.ready &&
    !projectUnavailable &&
    (direct ||
      ((desktopAvailable || (!!activeHplcAttachment && hplcClientAvailable)) &&
        !controller.busy &&
        !externalBusy));
  const slash = /^\/[^\s]*$/.test(draft) && !dismissedSlash;
  const pickerOpen = showSkills || slash;
  const skillOptions = searchConversationSkills(slash ? draft : "");
  const safeSkillIndex = skillOptions.length
    ? Math.min(activeSkillIndex, skillOptions.length - 1)
    : 0;

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void listProjectAssets(projectID).then((next) => {
        if (alive) setAssets(next);
      }).catch(() => {
        if (alive) setAssets([]);
      });
    };
    setAssets([]);
    refresh();
    const onDocumentsChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ namespace?: string; projectID?: string }>).detail;
      if (detail?.namespace === "conversations" || (detail?.projectID && detail.projectID !== projectID)) return;
      refresh();
    };
    window.addEventListener("illuminate:workspace-documents-changed", onDocumentsChanged);
    return () => {
      alive = false;
      window.removeEventListener("illuminate:workspace-documents-changed", onDocumentsChanged);
    };
  }, [projectID]);

  useEffect(() => {
    let alive = true;
    setReactionProjects([]);
    if (reactionAPI) void reactionAPI.list().then((result) => {
      if (alive) setReactionProjects(result.projects);
    }).catch(() => {});
    return () => { alive = false; };
  }, [reactionAPI]);

  useEffect(() => {
    let alive = true;
    const client = resolveHplcClient(hplcAPI);
    if (!client) {
      setHplcBatches([]);
      return;
    }
    void client
      .list()
      .then((items) => {
        if (alive) setHplcBatches(items);
      })
      .catch(() => {
        if (alive) setHplcBatches([]);
      });
    return () => {
      alive = false;
    };
  }, [hplcAPI, selected?.context?.sourceID, selected?.messages.length]);

  useEffect(() => {
    setShowReports(false);
    setShowSkills(false);
    setDismissedSlash(false);
    setActiveSkillIndex(0);
    setIssue("");
    wasNearBottom.current = true;
    composer.current?.focus();
  }, [selected?.id]);

  useEffect(() => {
    setActiveSkillIndex(0);
  }, [draft, pickerOpen]);

  useEffect(() => {
    if (!pickerOpen || !skillListRef.current) return;
    const activeButton = skillListRef.current.querySelector<HTMLButtonElement>(
      `button[data-skill-index="${safeSkillIndex}"]`,
    );
    activeButton?.scrollIntoView?.({ block: "nearest" });
  }, [pickerOpen, safeSkillIndex]);

  useEffect(() => {
    const el = composer.current;
    if (!el) return;
    el.style.height = "auto";
    // Auto-grow up to ~7 rows (175px)
    el.style.height = `${Math.min(175, Math.max(75, el.scrollHeight))}px`;
  }, [draft, selected?.id]);

  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const count = selected?.messages.length ?? 0;
    const switchedOrAdded =
      prevScrollMeta.current.id !== selected?.id ||
      count > prevScrollMeta.current.count;
    prevScrollMeta.current = { id: selected?.id, count };
    const nearBottom =
      wasNearBottom.current ||
      el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    if (switchedOrAdded || nearBottom) {
      el.scrollTop = el.scrollHeight;
      wasNearBottom.current = true;
    }
  }, [
    selected?.id,
    selected?.messages.length,
    selected?.messages.at(-1)?.state,
    selected?.messages.at(-1)?.content,
    selected?.messages.at(-1)?.hplcBatchResult,
  ]);

  const sources = useMemo(() => {
    const list: { label: string; context?: ConversationContext; key: string }[] = [
      { label: "不绑定具体资料", key: "general" },
    ];
    const add = (label: string, source: ConversationContext) => list.push({ label, context: source, key: contextKey(source) });
    add("当前项目资料", { kind: "project", sourceID: projectID, title: selectedProject?.name ?? "当前项目" });
    add("知识网络", { kind: "knowledge", sourceID: "library", title: "知识网络" });
    add("终端（活动会话与输出）", { kind: "terminal", sourceID: "terminal", title: "终端", namespace: "terminal" });
    for (const paper of papers)
      add("论文 · " + paper.title, { kind: "paper", sourceID: paper.id, title: paper.title });
    for (const item of reactionProjects)
      add("反应项目 · " + item.name, { kind: "reaction", sourceID: item.id, title: item.name, namespace: "reaction" });
    for (const batch of hplcBatches)
      add("HPLC 批次 · " + batch.name, { kind: "hplc", sourceID: batch.id, title: batch.name, namespace: "hplc" });
    for (const asset of assets) {
      const kind = assetKinds[asset.namespace];
      if (kind)
        add(namespaceTitle(asset.namespace) + " · " + asset.title,
          { kind, sourceID: asset.id, title: asset.title, namespace: asset.namespace });
    }
    if (context && !list.some((source) => source.key === contextKey(context))) add("已绑定 · " + context.title, context);
    return list;
  }, [projectID, selectedProject?.name, papers, reactionProjects, hplcBatches, assets, context]);

  const run = async (work: () => Promise<unknown>) => {
    setIssue("");
    try {
      await work();
    } catch (cause) {
      setIssue(cause instanceof Error ? cause.message : "此操作未完成。");
    }
  };

  const updateDraft = (value: string) => {
    if (selected) controller.updateDraft(selected.id, value);
    else onNewDraft(value);
  };

  const insertSkill = (skill: ConversationSkill) => {
    updateDraft(skillDraft(skill, draft));
    setShowSkills(false);
    setDismissedSlash(true);
    composer.current?.focus();
  };

  const stageHplcUploads = (uploads: HplcUpload[]) => {
    const matched = uploads.filter((item) => isHplcCandidateFileName(item.path));
    if (!matched.length) {
      throw new Error(
        "未识别到支持的 HPLC 数据文件（支持 .rar、.zip、.7z、.pdf、.xlsx、.xls、.csv、.png）。",
      );
    }
    const totalBytes = matched.reduce((sum, item) => sum + item.bytes.byteLength, 0);
    const firstName = matched[0].path.split(/[/\\]/).pop() || matched[0].path;
    const label =
      matched.length === 1
        ? firstName
        : `${firstName} 等 ${matched.length} 个 HPLC 文件`;
    setHplcAttachment({
      projectID,
      conversationID: selected?.id,
      uploads: matched,
      label,
      totalBytes,
    });
    composer.current?.focus();
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    setDragOver(false);
    if (busyHere || projectUnavailable) return;
    const looseFiles = [...(event.dataTransfer.files ?? [])];
    if (
      looseFiles.length === 1 &&
      /\.(?:cdx|cdxml)$/i.test(looseFiles[0].name)
    ) {
      setDrawingAttachment({
        projectID,
        conversationID: selected?.id,
        file: looseFiles[0],
      });
      composer.current?.focus();
      return;
    }
    const droppedPromise = readDroppedHplcFiles(event.dataTransfer);
    void run(async () => {
      const uploads = await droppedPromise;
      stageHplcUploads(uploads);
    });
  };

  const send = () => {
    if (!canSend || sending.current) return;
    sending.current = true;
    const hplcUploads = activeHplcAttachment?.uploads;
    void run(async () => {
      try {
        setShowSkills(false);
        setDismissedSlash(true);
        if (!selected && direct && draftInvocation) {
          onOpenSkill(draftInvocation.skill, projectID, context);
          onNewDraft("");
          return;
        }
        const id = selected?.id ?? await controller.create(projectID, context);
        if (!selected) {
          controller.updateDraft(id, draft);
          onNewDraft("");
          setNewSource(undefined);
          if (newMode !== "workspace") await controller.setMode(id, newMode);
        }
        const question = drawingFile ? draft.trim() + " 导入 " + drawingFile.name : draft;
        await controller.send(id, question, drawingFile, hplcUploads);
        if (drawingFile) setDrawingAttachment(undefined);
        if (hplcUploads) setHplcAttachment(undefined);
      } finally {
        sending.current = false;
      }
    });
  };

  return (
    <section
      className="research-assistant-workspace"
      aria-label="研究对话"
      style={{ position: "relative" }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          if (!busyHere && !projectUnavailable) setDragOver(true);
        }
      }}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        ) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
    >
      {(selected?.messages.length || reports.length) ? (
        <header className="conversation-header">
          <div>
            <h2>{selected?.messages.length ? selected.title : "对话"}</h2>
            {selected?.messages.length ? <p>{context ? contextKindTitle(context.kind) + " · " + context.title : selectedProject?.name}</p> : null}
          </div>
          <div className="conversation-actions">
            {reports.length > 0 && (
              <button type="button" className="button secondary-button compact-button" onClick={() => setShowReports(!showReports)}>
                {showReports ? "返回对话" : "调研报告"}
              </button>
            )}
            {selected?.messages.length ? (
              <>
                <button type="button" className="icon-button" title="重命名对话" aria-label="重命名对话"
                  onClick={() => setEditor({ kind: "rename", conversation: selected })}><Icon name="note" size={16} /></button>
                <button type="button" className="button secondary-button compact-button"
                  onClick={() => downloadText(selected.title + ".md", conversationMarkdown(selected))}>导出</button>
                <button type="button" className="icon-button" title="删除对话" aria-label="删除对话" disabled={busyHere}
                  onClick={() => setEditor({ kind: "archive", conversation: selected })}><Icon name="close" size={16} /></button>
              </>
            ) : null}
          </div>
        </header>
      ) : null}

      {(issue || controller.error) && (
        <div className="research-inline-error" role="alert">
          <span>{issue || controller.error}</span>
          {controller.error && <button type="button" onClick={() => void controller.retrySave()}>重试保存</button>}
          <button type="button" aria-label="关闭错误提示" onClick={() => {
            setIssue("");
            if (controller.error) void controller.refresh();
          }}><Icon name="close" size={14} /></button>
        </div>
      )}

      {showReports ? (
        <LegacyResearchWorkspace reports={reports} busy={externalBusy || controller.busy}
          onResearch={(topic) => { setShowReports(false); return onResearch(topic); }}
          onRemove={onRemoveReport} />
      ) : (
        <div className="conversation-main" data-empty={!selected?.messages.length}>
          {!!selected?.originContexts?.length && (
            <div className="conversation-origins">
              此前来源：
              {selected.originContexts.map((source, index) => (
                <button type="button" key={contextKey(source) + ":" + index}
                  onClick={() => openContextSource(source, projectID, onNavigate)}>{source.title}</button>
              ))}
            </div>
          )}
          <div
            className="conversation-messages"
            ref={scroll}
            role="log"
            aria-label="研究对话消息"
            onScroll={(event) => {
              const el = event.currentTarget;
              wasNearBottom.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 90;
            }}
          >
            {selected?.messages.length ? selected.messages.map((message) => (
              <ConversationEntry key={message.id} message={message} status={controller.status} onOpenResearchRun={onOpenResearchRun}
                projectID={projectID}
                hplcAPI={hplcAPI}
                onOpenCitation={(id) => onNavigate("concepts", id, CITATION_NAMESPACE, projectID)}
                onOpenDrawing={(id, namespace) => onNavigate("drawing", id, namespace ?? "drawing", projectID)}
                onOpenHplcBatch={(batchID) => onNavigate("hplc", batchID, "hplc", projectID)} />
            )) : (
              <div className="conversation-start">
                <img src={BRAND_ASSET} alt="" width="64" height="64" />
                <span>{APP_NAME}</span>
              </div>
            )}
          </div>

          <div className="conversation-composer">
            {projectUnavailable && <p className="research-message-issue">请选择可用项目。</p>}
            <form className="glass-surface" onSubmit={(event) => { event.preventDefault(); send(); }}>
              <textarea
                ref={composer} rows={3} maxLength={30_000} value={draft} aria-label="研究消息"
                placeholder={
                  activeHplcAttachment
                    ? "可输入曲线或统计需求（如：生成二苯甲醇的产率随着各个pdf编号的曲线），或直接按 Enter 解析汇总"
                    : "直接用自然语言调用任意技能（项目/文献/知识网络/绘图/建模/数据/谱图/结构/HPLC/终端命令），或输入 / 选择技能"
                }
                onChange={(event) => {
                  setDismissedSlash(false);
                  updateDraft(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && pickerOpen) {
                    event.preventDefault();
                    setShowSkills(false);
                    setDismissedSlash(true);
                    return;
                  }
                  if (pickerOpen && skillOptions.length > 0) {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setActiveSkillIndex((prev) => (prev + 1) % skillOptions.length);
                      return;
                    }
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setActiveSkillIndex(
                        (prev) => (prev - 1 + skillOptions.length) % skillOptions.length,
                      );
                      return;
                    }
                    if (event.key === "Tab") {
                      event.preventDefault();
                      insertSkill(skillOptions[safeSkillIndex]);
                      return;
                    }
                  }
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (((slash && !draftInvocation) || showSkills) && skillOptions[safeSkillIndex]) {
                      insertSkill(skillOptions[safeSkillIndex]);
                    } else {
                      send();
                    }
                  }
                }}
              />
              {pickerOpen && (
                <section className="conversation-skill-picker" aria-label="技能菜单">
                  <header><strong>技能</strong><button type="button" onClick={onOpenSkills}>浏览全部</button></header>
                  <div className="conversation-skill-list" ref={skillListRef} role="listbox">
                    {skillOptions.map((skill, index) => (
                      <button
                        type="button"
                        key={skill.id}
                        role="option"
                        data-skill-index={index}
                        aria-selected={index === safeSkillIndex}
                        style={
                          index === safeSkillIndex
                            ? { background: "var(--hover)" }
                            : undefined
                        }
                        onMouseEnter={() => setActiveSkillIndex(index)}
                        onClick={() => insertSkill(skill)}
                        aria-label={skill.command + " " + skill.title}
                      >
                        <Icon name={skill.icon} size={17} />
                        <span><strong>{skill.title}</strong><small>{skill.description}</small></span>
                        <code>{skill.command}</code>
                      </button>
                    ))}
                    {!skillOptions.length && <p>没有匹配的技能。</p>}
                  </div>
                </section>
              )}
              <div className="research-composer-toolbar">
                <button type="button" className="composer-action" aria-expanded={pickerOpen} aria-label="选择技能"
                  onClick={() => {
                    setDismissedSlash(true);
                    setShowContext(false);
                    setShowSkills(!pickerOpen);
                  }}><Icon name="spark" size={15} />{draftInvocation?.skill.command ?? "技能"}</button>
                {(!draftInvocation || draftInvocation.skill.id === "spectrum" || draftInvocation.skill.id === "hplc") && (
                  <>
                    <button
                      type="button"
                      className="composer-action"
                      disabled={busyHere || projectUnavailable}
                      onClick={() => hplcPicker.current?.click()}
                      title="附加 HPLC .rar/.zip/.7z/.pdf/.xlsx 数据包并在对话中解析生图"
                    >
                      <Icon name="import" size={15} />
                      <span>导入 HPLC 包</span>
                    </button>
                    <input
                      ref={hplcPicker}
                      type="file"
                      multiple
                      hidden
                      accept=".rar,.zip,.7z,.pdf,.xlsx,.xls,.csv,.png"
                      aria-label="添加 HPLC 数据包或报告文件"
                      onChange={(event) => {
                        const picked = [...(event.currentTarget.files ?? [])];
                        event.currentTarget.value = "";
                        if (!picked.length) return;
                        void run(async () => {
                          const uploads = await filesToHplcUploads(picked);
                          stageHplcUploads(uploads);
                        });
                      }}
                    />
                  </>
                )}
                {draftInvocation?.skill.id === "draw" && <>
                  <button type="button" className="composer-action" disabled={busyHere || projectUnavailable} onClick={() => drawingPicker.current?.click()}>
                    <Icon name="import" size={15} />导入 CDX/CDXML
                  </button>
                  <input ref={drawingPicker} type="file" accept=".cdx,.cdxml" hidden aria-label="添加 ChemDraw 图稿" onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    if (file) setDrawingAttachment({ projectID, conversationID: selected?.id, file });
                    event.currentTarget.value = "";
                  }} />
                </>}
                <button type="button" className="composer-action" aria-expanded={showContext} aria-label="项目与资料"
                  title={context?.title ?? selectedProject?.name} onClick={() => {
                    setShowSkills(false);
                    setDismissedSlash(true);
                    setShowContext(!showContext);
                  }}><Icon name="folder" size={15} /><span>{context?.title ?? "资料"}</span></button>
                <button type="button" className="research-model-button" onClick={onOpenSettings} title="配置模型">
                  {configurationFor(preferences).model}
                </button>
                <span />
                {busyHere ? (
                  <button type="button" className="button danger-button" onClick={() => void controller.stop()}>停止回复</button>
                ) : (
                  <button type="submit" className="button primary-button" disabled={!canSend} title="发送（Enter）">发送</button>
                )}
              </div>
              {drawingFile && <div className="reactio-attached-file">
                <span>{drawingFile.name}</span>
                <button type="button" aria-label="移除 ChemDraw 附件" onClick={() => setDrawingAttachment(undefined)}>×</button>
              </div>}
              {activeHplcAttachment && (
                <div
                  role="status"
                  aria-label="已附加 HPLC 数据文件"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    margin: "0 10px 8px",
                    padding: "6px 10px",
                    borderRadius: 9,
                    border: "1px solid var(--line)",
                    background: "var(--paper)",
                    fontSize: 12,
                  }}
                >
                  <Icon name="chart" size={14} />
                  <strong style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {activeHplcAttachment.label}
                  </strong>
                  <span style={{ color: "var(--graphite)", whiteSpace: "nowrap" }}>
                    {activeHplcAttachment.uploads.length} 项 · {formatUploadBytes(activeHplcAttachment.totalBytes)}
                  </span>
                  <button
                    type="button"
                    aria-label="移除 HPLC 附件"
                    style={{
                      marginLeft: "auto",
                      border: 0,
                      background: "transparent",
                      color: "var(--graphite)",
                      cursor: "pointer",
                      padding: "0 4px",
                      fontSize: 14,
                    }}
                    onClick={() => setHplcAttachment(undefined)}
                  >
                    ×
                  </button>
                </div>
              )}
              <div className="conversation-context-controls" hidden={!showContext}>
                <label>项目
                  <select aria-label="对话绑定项目" value={projectID} disabled={busyHere} onChange={(event) => {
                    const id = event.target.value;
                    projects.select(id);
                    setNewSource(undefined);
                    if (selected) void run(() => controller.create(id));
                  }}>
                    {projects.projects.filter((item) => !item.archivedAt || item.id === projectID)
                      .map((item) => <option key={item.id} value={item.id}>{item.name}{item.archivedAt ? "（已归档）" : ""}</option>)}
                  </select>
                </label>
                <label>来源
                  <select aria-label="绑定研究来源" value={contextKey(context)} disabled={busyHere || projectUnavailable}
                    onChange={(event) => {
                      const next = sources.find((item) => item.key === event.target.value)?.context;
                      if (selected) void run(() => controller.openContext(projectID, next, selected.id));
                      else setNewSource(next);
                    }}>
                    {sources.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                  </select>
                </label>
                <label>权限
                  <select aria-label="研究助手权限模式" value={mode} disabled={busyHere} onChange={(event) => {
                    const next = event.target.value as ResearchAgentMode;
                    if (selected) void run(() => controller.setMode(selected.id, next));
                    else setNewMode(next);
                  }}>
                    <option value="readOnly">只读</option><option value="workspace">工作区内修改</option>
                  </select>
                </label>
                {context && <button type="button" className="button secondary-button" onClick={() =>
                  openContextSource(context, projectID, onNavigate)}>打开来源</button>}
              </div>
            </form>
            {!desktopAvailable && <p className="research-composer-note">桌面版可配置模型并运行研究技能。</p>}
          </div>
        </div>
      )}
      {dragOver && (
        <div
          style={{
            position: "absolute",
            inset: 10,
            zIndex: 12,
            display: "grid",
            placeItems: "center",
            borderRadius: 16,
            border: "2px dashed var(--system-blue)",
            background: "color-mix(in srgb, var(--system-blue-soft) 92%, transparent)",
            color: "var(--system-blue-strong)",
            fontWeight: 650,
            fontSize: 15,
            pointerEvents: "none",
          }}
        >
          松开以将 HPLC 压缩包 (.rar / .zip / .7z) 或报告文件 (.pdf / .xlsx) 附加到对话
        </div>
      )}
      {editor && <ConversationEditor request={editor} controller={controller} onClose={() => setEditor(undefined)} />}
    </section>
  );
}

function ConversationEntry({
  message, status, projectID, hplcAPI, onOpenResearchRun, onOpenDrawing, onOpenCitation, onOpenHplcBatch,
}: {
  message: ResearchMessage; status: string; onOpenResearchRun(id: string): void;
  projectID: string;
  hplcAPI?: HplcAPI;
  onOpenDrawing(id: string, namespace?: string): void;
  onOpenCitation(id: string): void;
  onOpenHplcBatch(batchID: string): void;
}) {
  const skill = message.skillID ? findConversationSkill(message.skillID) : undefined;
  const drawing = message.drawing;
  return (
    <article className="conversation-message" data-role={message.role}>
      <header>
        <strong>{message.role === "user" ? "你" : APP_NAME}</strong>
        {skill && <code>{skill.command}</code>}
        {message.model && <span>{message.model}</span>}
        {message.duration !== undefined && <span>{message.duration.toFixed(1)} 秒</span>}
        <time dateTime={new Date(message.createdAt).toISOString()}>
          {new Date(message.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
        </time>
      </header>
      {!!message.tools?.length && (
        <div className="research-tools">
          {message.tools.map((tool) => (
            <ToolActivityView key={tool.id} tool={tool} />
          ))}
        </div>
      )}
      {message.reasoning && (
        <details className="numeric-tool-result">
          <summary>模型返回的思考摘要</summary><MarkdownText text={message.reasoning} />
        </details>
      )}
      {message.content && <MarkdownText text={message.content} />}
      {message.hplcBatchResult && (
        <HplcConversationCard
          result={message.hplcBatchResult}
          hplcAPI={hplcAPI}
          onOpenBatch={onOpenHplcBatch}
        />
      )}
      {message.citationNetwork && <div className="research-run-link">
        <span>{message.citationNetwork.title}</span>
        <button className="button secondary-button" type="button"
          onClick={() => onOpenCitation(message.citationNetwork!.id)}>打开引用网络</button>
      </div>}
      {drawing?.namespace === "reactio-draw" ? <ReactioDrawingCard projectID={projectID} id={drawing.id} title={drawing.title}
        onOpen={() => onOpenDrawing(drawing.id, drawing.namespace)} /> : drawing && (
        <div className="research-run-link">
          <span>{drawing.title}</span>
          <button className="button secondary-button" type="button" onClick={() => onOpenDrawing(drawing.id)}>打开二维结构</button>
        </div>
      )}
      {message.researchRun && (
        <div className="research-run-link">
          <span><code>{message.researchRun.skill}</code> · {researchRunLabels[message.researchRun.state]} ·
            {" "}{message.researchRun.stages.filter((step) => step.state === "complete").length}/{message.researchRun.stages.length} 已完成</span>
          <button className="button secondary-button" type="button" onClick={() => onOpenResearchRun(message.id)}>查看研究过程</button>
        </div>
      )}
      {message.state === "running" && (
        <p className="research-response-status" role="status"><span className="operation-spinner" />{status || "正在生成回复…"}</p>
      )}
      {message.issue && <p className="research-message-issue" role={message.state === "failed" ? "alert" : "note"}>{message.issue}</p>}
    </article>
  );
}

export function ToolActivityView({ tool }: { tool: ResearchToolActivity }) {
  const terminalReceipt =
    tool.state === "complete"
      ? parseTerminalCommandReceipt(tool.tool, tool.result)
      : undefined;
  let runningCommand: string | undefined;
  let runningShell: string | undefined;
  if (!terminalReceipt && tool.tool === "terminal_run_command") {
    try {
      const parsedArgs = JSON.parse(tool.arguments) as { command?: unknown; shell?: unknown };
      if (typeof parsedArgs.command === "string") runningCommand = parsedArgs.command;
      if (typeof parsedArgs.shell === "string") runningShell = parsedArgs.shell;
    } catch {
      /* Ignore partial args */
    }
  }

  if (terminalReceipt || runningCommand) {
    const command = terminalReceipt?.command ?? runningCommand ?? "";
    const shell = (terminalReceipt?.shell ?? runningShell ?? "terminal").toUpperCase();
    const exitLabel =
      tool.state === "running"
        ? "执行中…"
        : tool.state === "failed"
          ? "失败"
          : terminalReceipt?.timedOut
            ? "超时"
            : terminalReceipt?.exitCode !== null && terminalReceipt?.exitCode !== undefined
              ? `Exit ${terminalReceipt.exitCode}`
              : "完成";
    const isError =
      tool.state === "failed" ||
      Boolean(terminalReceipt?.timedOut) ||
      (typeof terminalReceipt?.exitCode === "number" && terminalReceipt.exitCode !== 0);

    return (
      <details
        className="research-terminal-tool"
        open={tool.state === "running" || Boolean(terminalReceipt?.output.trim())}
        style={{
          borderRadius: 10,
          border: "1px solid #2d3748",
          background: "#141922",
          color: "#e6edf3",
          overflow: "hidden",
        }}
      >
        <summary
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            padding: "7px 10px",
            cursor: "pointer",
            fontSize: 12,
            background: "#1c2330",
            color: "#e6edf3",
          }}
        >
          {tool.state === "running" ? (
            <span className="operation-spinner" />
          ) : (
            <Icon name="terminal" size={13} />
          )}
          <span
            style={{
              padding: "1px 6px",
              borderRadius: 4,
              background: "#283447",
              color: "#83b5ff",
              fontSize: 10,
              fontWeight: 600,
            }}
          >
            {shell}
          </span>
          <code
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: "#f0f6fc",
              fontFamily: '"Cascadia Code", Consolas, monospace',
              fontSize: 11.5,
            }}
          >
            $ {command}
          </code>
          <small
            style={{
              marginLeft: "auto",
              color: isError ? "#ffaaa1" : "#68c7a7",
              fontWeight: 600,
              whiteSpace: "nowrap",
            }}
          >
            {exitLabel}
          </small>
        </summary>
        {(terminalReceipt?.output || (tool.state !== "running" && tool.result)) && (
          <pre
            style={{
              margin: 0,
              maxHeight: 220,
              overflow: "auto",
              padding: "8px 10px",
              background: "#141922",
              color: "#d2dce8",
              fontFamily: '"Cascadia Code", Consolas, monospace',
              fontSize: 11.5,
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {terminalReceipt ? terminalReceipt.output || "(无标准输出)" : tool.result}
          </pre>
        )}
      </details>
    );
  }

  return (
    <details open={tool.state === "running"}>
      <summary>
        {tool.state === "running" ? (
          <span className="operation-spinner" />
        ) : (
          <Icon name={tool.state === "complete" ? "check" : "warning"} size={13} />
        )}
        <span>{tool.title}</span>
        <small>
          {{ complete: "完成", running: "执行中", interrupted: "已停止", failed: "失败" }[tool.state]}
        </small>
      </summary>
      <pre>
        {tool.arguments}
        {tool.result ? "\n\n" + tool.result : ""}
      </pre>
    </details>
  );
}

export function openContextSource(
  context: ConversationContext,
  projectID: string,
  navigate: Props["onNavigate"],
) {
  navigate(
    workspaceForContext(context),
    context.sourceID,
    context.kind === "reaction"
      ? "reaction"
      : context.kind === "hplc"
        ? "hplc"
        : context.namespace,
    projectID,
  );
}

export function ConversationEditor({
  request,
  controller,
  onClose,
}: {
  request: { kind: "rename" | "archive"; conversation: ResearchConversation };
  controller: ResearchController;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(request.conversation.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      className="library-dialog"
      ref={dialog}
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
      aria-labelledby="conversation-editor-title"
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          try {
            if (request.kind === "rename")
              await controller.rename(request.conversation.id, title);
            else await controller.archive(request.conversation.id);
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "保存失败。");
            setBusy(false);
          }
        }}
      >
        <h2 id="conversation-editor-title">
          {request.kind === "rename" ? "重命名对话" : "删除对话"}
        </h2>
        {request.kind === "rename" ? (
          <label>
            标题
            <input
              autoFocus
              required
              maxLength={100}
              value={title}
              disabled={busy}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
        ) : (
          <p>
            「{request.conversation.title}
            」将从对话历史移除。它引用的论文与项目原始资料保留。
          </p>
        )}
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className="button secondary-button"
            disabled={busy}
            onClick={onClose}
          >
            取消
          </button>
          <span />
          <button
            type="submit"
            className={`button ${request.kind === "rename" ? "primary-button" : "danger-button"}`}
            disabled={busy || (request.kind === "rename" && !title.trim())}
          >
            {busy ? "保存中…" : request.kind === "rename" ? "保存" : "删除"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
