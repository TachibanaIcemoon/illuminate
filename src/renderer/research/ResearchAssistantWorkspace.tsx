import { useEffect, useMemo, useRef, useState } from "react";
import { CITATION_NAMESPACE } from "../../shared/citations";
import { APP_NAME, BRAND_ASSET } from "../../shared/brand";
import { configurationFor, type Paper, type Preferences, type ResearchReport } from "../../shared/models";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import type { ReactionProjectSummary } from "../../shared/reaction/project";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import { ResearchWorkspace as LegacyResearchWorkspace } from "../components/ResearchWorkspace";
import type { WorkspaceID } from "../components/libraryState";
import { namespaceTitle, type ProjectAssetSummary } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { downloadText } from "../utils/download";
import { listProjectAssets } from "../workbench/persistence";
import {
  findConversationSkill, isLocalSkillInvocation, parseConversationSkill, searchConversationSkills,
  skillDraft, type ConversationSkill,
} from "./conversationSkills";
import { researchRunLabels } from "./researchSkill";
import { ReactioDrawingCard } from "./ReactioDrawingCard";
import {
  conversationMarkdown, contextKey, contextKindTitle, workspaceForContext,
  type ConversationContext, type ResearchAgentMode, type ResearchConversation, type ResearchMessage,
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
  wavefunction: "wavefunction", molecules: "molecule", files: "file", notes: "file",
};

export function ResearchAssistantWorkspace({
  controller, projects, papers, preferences, reports, reactionAPI, externalBusy,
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
  const [assets, setAssets] = useState<ProjectAssetSummary[]>([]);
  const [reactionProjects, setReactionProjects] = useState<ReactionProjectSummary[]>([]);
  const [editor, setEditor] = useState<{ kind: "rename" | "archive"; conversation: ResearchConversation }>();
  const scroll = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const drawingPicker = useRef<HTMLInputElement>(null);
  const [drawingAttachment, setDrawingAttachment] = useState<{ projectID: string; conversationID?: string; file: File }>();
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
  const drawingFile = draftInvocation?.skill.id === "draw" && drawingAttachment?.projectID === projectID &&
    drawingAttachment.conversationID === selected?.id ? drawingAttachment.file : undefined;
  const direct = !!draftInvocation && !drawingFile && isLocalSkillInvocation(draftInvocation);
  const canSend = !!draft.trim() && controller.ready && !projectUnavailable &&
    (direct || (desktopAvailable && !controller.busy && !externalBusy));
  const slash = /^\/[^\s]*$/.test(draft) && !dismissedSlash;
  const pickerOpen = showSkills || slash;
  const skillOptions = searchConversationSkills(slash ? draft : "");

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
    setShowReports(false);
    setShowSkills(false);
    setDismissedSlash(false);
    setIssue("");
    composer.current?.focus();
  }, [selected?.id]);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [selected?.id, selected?.messages.length, selected?.messages.at(-1)?.state, selected?.messages.at(-1)?.content]);

  const sources = useMemo(() => {
    const list: { label: string; context?: ConversationContext; key: string }[] = [
      { label: "不绑定具体资料", key: "general" },
    ];
    const add = (label: string, source: ConversationContext) => list.push({ label, context: source, key: contextKey(source) });
    add("当前项目资料", { kind: "project", sourceID: projectID, title: selectedProject?.name ?? "当前项目" });
    add("知识网络", { kind: "knowledge", sourceID: "library", title: "知识网络" });
    for (const paper of papers)
      add("论文 · " + paper.title, { kind: "paper", sourceID: paper.id, title: paper.title });
    for (const item of reactionProjects)
      add("反应项目 · " + item.name, { kind: "reaction", sourceID: item.id, title: item.name, namespace: "reaction" });
    for (const asset of assets) {
      const kind = assetKinds[asset.namespace];
      if (kind)
        add(namespaceTitle(asset.namespace) + " · " + asset.title,
          { kind, sourceID: asset.id, title: asset.title, namespace: asset.namespace });
    }
    if (context && !list.some((source) => source.key === contextKey(context))) add("已绑定 · " + context.title, context);
    return list;
  }, [projectID, selectedProject?.name, papers, reactionProjects, assets, context]);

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

  const send = () => {
    if (!canSend || sending.current) return;
    sending.current = true;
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
        await controller.send(id, question, drawingFile);
        if (drawingFile) setDrawingAttachment(undefined);
      } finally {
        sending.current = false;
      }
    });
  };

  return (
    <section className="research-assistant-workspace" aria-label="研究对话">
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
          <div className="conversation-messages" ref={scroll} role="log" aria-label="研究对话消息">
            {selected?.messages.length ? selected.messages.map((message) => (
              <ConversationEntry key={message.id} message={message} status={controller.status} onOpenResearchRun={onOpenResearchRun}
                projectID={projectID}
                onOpenCitation={(id) => onNavigate("concepts", id, CITATION_NAMESPACE, projectID)}
                onOpenDrawing={(id, namespace) => onNavigate("drawing", id, namespace ?? "drawing", projectID)} />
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
                placeholder="输入研究问题"
                onChange={(event) => {
                  setDismissedSlash(false);
                  updateDraft(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && pickerOpen) {
                    setShowSkills(false);
                    setDismissedSlash(true);
                    return;
                  }
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (slash && !draftInvocation && skillOptions[0]) insertSkill(skillOptions[0]);
                    else send();
                  }
                }}
              />
              {pickerOpen && (
                <section className="conversation-skill-picker" aria-label="技能菜单">
                  <header><strong>技能</strong><button type="button" onClick={onOpenSkills}>浏览全部</button></header>
                  <div className="conversation-skill-list">
                    {skillOptions.map((skill) => (
                      <button type="button" key={skill.id} onClick={() => insertSkill(skill)}
                        aria-label={skill.command + " " + skill.title}>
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
      {editor && <ConversationEditor request={editor} controller={controller} onClose={() => setEditor(undefined)} />}
    </section>
  );
}

function ConversationEntry({ message, status, projectID, onOpenResearchRun, onOpenDrawing, onOpenCitation }: {
  message: ResearchMessage; status: string; onOpenResearchRun(id: string): void;
  projectID: string;
  onOpenDrawing(id: string, namespace?: string): void;
  onOpenCitation(id: string): void;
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
            <details key={tool.id} open={tool.state === "running"}>
              <summary>
                {tool.state === "running" ? <span className="operation-spinner" /> :
                  <Icon name={tool.state === "complete" ? "check" : "warning"} size={13} />}
                <span>{tool.title}</span>
                <small>{{ complete: "完成", running: "执行中", interrupted: "已停止", failed: "失败" }[tool.state]}</small>
              </summary>
              <pre>{tool.arguments}{tool.result ? "\n\n" + tool.result : ""}</pre>
            </details>
          ))}
        </div>
      )}
      {message.reasoning && (
        <details className="numeric-tool-result">
          <summary>模型返回的思考摘要</summary><MarkdownText text={message.reasoning} />
        </details>
      )}
      {message.content && <MarkdownText text={message.content} />}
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

export function openContextSource(
  context: ConversationContext,
  projectID: string,
  navigate: Props["onNavigate"],
) {
  navigate(workspaceForContext(context), context.sourceID, context.kind === "reaction" ? "reaction" : context.namespace, projectID);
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
