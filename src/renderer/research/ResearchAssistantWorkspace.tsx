import {ResearchMarkdown} from "../literature/ArticleLink";
import {usePersonalMode} from "../personal/context";
import {builtins,parseToolIntent} from "../personal/definitions";
import {LaunchIcon} from "../components/LaunchIcon";
import {ConversationLight} from "./ConversationLight";
import {showReadingRoom} from "../reading/roomRoute";
import {ReadingLaunch} from "../reading/ReadingLaunch";
import {shareText} from "./shareText";
import {StudyReply} from "./StudyReply";
import {BatchOffer} from "./BatchOffer";
import { sameThread } from "./studyProgress";
import { ReceiptText } from "../desk/ReceiptText";
import {ConversationContextButton,MessageActions} from "../desk/ChatActions";
import { shortcutMatches } from "../app/shortcuts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CITATION_NAMESPACE } from "../../shared/citations";
import { APP_NAME } from "../../shared/brand";
import { BrandMark } from "../components/BrandMark";
import type { HplcAPI } from "../../shared/hplc/ipc";
import type { HplcBatchSummary } from "../../shared/hplc/types";
import { configurationFor, type Paper, type Preferences, type ResearchReport } from "../../shared/models";
import type { ReactionAPI } from "../../shared/reaction/ipc";
import type { ReactionProjectSummary } from "../../shared/reaction/project";
import { Icon } from "../components/Icon";
import { VoiceInput } from "../components/VoiceInput";
import { MarkdownText } from "../components/MarkdownText";
import { ResearchWorkspace as LegacyResearchWorkspace } from "../components/ResearchWorkspace";
import type { WorkspaceID } from "../components/libraryState";
import { useChatFiles } from "./ChatAttachments";
import type { ConversationFiles } from "./chatFiles";
import { DEFAULT_PROJECT_ID, namespaceTitle, type ProjectAssetSummary } from "../projects/types";
import type { ProjectController } from "../projects/useProjects";
import { downloadText } from "../utils/download";
import { listProjectAssets } from "../workbench/persistence";
import {
  findConversationSkill, isLocalSkillInvocation, parseConversationSkill, searchConversationSkills,
  skillDraft, type ConversationSkill,
} from "./conversationSkills";
import { HplcConversationCard } from "./HplcConversationCard";
import { MovedHistory, StudyCard } from "./StudyCard";
import { OutputCards } from "./OutputCards";
import { previewWorkspacePath, WorkspaceFolder } from "./WorkspaceFolder";
import { planStructureRequest } from "./reactioDrawingTool";
import { isToolMarkup } from "../ai/researchToolCalls";
import { isLocalWrite } from "./localFiles";
import { anonymizeText } from "../../shared/anonymize";
import { resolveHplcClient } from "./hplcTools";
import { researchRunLabels } from "./researchSkill";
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

export function ResearchAssistantWorkspace({
  controller, projects, papers, preferences, reports, reactionAPI, hplcAPI, externalBusy,
  desktopAvailable, newDraft, onNewDraft, onResearch, onOpenResearchRun, onRemoveReport, onNavigate,
  onOpenSettings, onOpenSkills, onOpenSkill,
}: Props) {
  const [showReports, setShowReports] = useState(false);
  const [runMode, setRunMode] = useState<"chat"|"agent"|"persistent"|"deepresearch">("chat");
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
  const [editor, setEditor] = useState<{ kind: "rename" | "move" | "archive"; conversation: ResearchConversation }>();
  const scroll = useRef<HTMLDivElement>(null);
  const wasNearBottom = useRef(true);
  const prevScrollMeta = useRef<{ id?: string; count: number }>({ id: undefined, count: 0 });
  const composer = useRef<HTMLTextAreaElement>(null);
  const firstSend = useRef<{ id: string; top: number } | null>(null);
  const skillListRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const selected = controller.selected;
  const focus = selected && sameThread(selected,controller.studyFocus) ? controller.studyFocus : undefined;
  const focusMessage = focus && selected?.messages.find(m=>m.id===focus.messageID);
  const hasMessages = Boolean(selected?.messages.length);
  const context = selected ? selected.context : newSource;
  const draft = selected?.draft ?? newDraft;
  const mode = selected?.mode ?? newMode;
  const projectID = selected?.projectID ?? projects.selectedID;
  const personal=usePersonalMode(projectID,mode);
  const [basic,setBasic]=useState(false);
  const [moreIndex,setMoreIndex]=useState(0);
  const pins=personal?.favorites??[];
  const start=pins.length>4&&!basic&&moreIndex<pins.length?moreIndex:0;
  const selectedProject = projects.projects.find((item) => item.id === projectID);
  const projectUnavailable = !selectedProject || !!selectedProject.archivedAt;
  const busyHere = !!selected && controller.busyConversationID === selected.id;
  const draftInvocation = parseConversationSkill(draft);
  const attachments=useChatFiles(projectID+":"+(selected?.id??"new"),setIssue,
    controller.busy || externalBusy || projectUnavailable || !controller.ready);
  const deepMode=runMode==="deepresearch"&&mode==="workspace"&&!attachments.pending;
  const taskMode=runMode!=="deepresearch"&&controller.desk && mode==="workspace" && !attachments.pending && runMode!=="chat" ? runMode : undefined;
  const direct = !taskMode && !!draftInvocation && !attachments.pending && isLocalSkillInvocation(draftInvocation);
  const canSubmit = controller.ready && !projectUnavailable && !controller.busy && !externalBusy;
  const canSend = !attachments.reading && (!!draft.trim() || !!attachments.pending) &&
    (direct || (canSubmit && (desktopAvailable || (!!attachments.pending && !!resolveHplcClient(hplcAPI)))));
  const slash = /^\/[^\s]*$/.test(draft) && !dismissedSlash;
  const named=slash&&personal&&parseToolIntent(draft,personal.tools)?.kind==="use";
  const pickerOpen = showSkills || slash&&!named;
  const customSkills=personal?.tools.filter(t=>!slash||t.title.toLowerCase().includes(draft.slice(1).toLowerCase()))??[];
  const skillOptions = searchConversationSkills(slash ? draft : "").filter(s=>!controller.desk?.book(projectID)?.chatDisabled?.includes(s.id));
  const optionCount=skillOptions.length+customSkills.length;
  const safeSkillIndex = optionCount
    ? Math.min(activeSkillIndex, optionCount - 1)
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

  useLayoutEffect(() => {
    const el = composer.current;
    if (!el) return;
    el.style.height = "auto";
    // Auto-grow up to ~7 rows (175px)
    el.style.height = `${Math.min(175, Math.max(hasMessages ? 50 : 78, el.scrollHeight))}px`;
  }, [draft, selected?.id, hasMessages]);

  // Move the existing composer once on first send, never on history loads or token updates.
  useLayoutEffect(() => {
    const from = firstSend.current;
    if (!hasMessages || !from) return;
    firstSend.current = null;
    const form = composer.current?.form;
    if (!form || from.id !== selected?.id || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const offset = from.top - form.getBoundingClientRect().top;
    const animation = form.animate(
      [{ translate: `0 ${offset}px` }, { translate: "none" }],
      { duration: 220, easing: "cubic-bezier(.22, 1, .36, 1)" },
    );
    return () => animation.cancel();
  }, [hasMessages, selected?.id]);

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
      const last = selected?.messages.at(-1);
      const article = el.querySelector<HTMLElement>(".conversation-message:last-child");
      if (last?.study && article && article.offsetHeight > el.clientHeight) {
        el.scrollTop += article.getBoundingClientRect().top - el.getBoundingClientRect().top - 10;
      } else el.scrollTop = el.scrollHeight;
      wasNearBottom.current = true;
    }
  }, [
    selected?.id,
    selected?.messages.length,
    selected?.messages.at(-1)?.state,
    selected?.messages.at(-1)?.content,
    selected?.messages.at(-1)?.hplcBatchResult,
  ]);

  useEffect(()=>{
    if(!focus)return;
    setShowReports(false);
    const frame=requestAnimationFrame(()=>{
      const box=scroll.current;
      const article=box?.querySelector<HTMLElement>("[data-study-focus=true]");
      if(!box||!article)return;
      box.scrollTop+=article.getBoundingClientRect().top-box.getBoundingClientRect().top-12;
      wasNearBottom.current=false;
    });
    return ()=>cancelAnimationFrame(frame);
  },[focus?.token]);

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

  const offerPrompt = (prompt: string) => {
    if (draft.trim()) return;
    setShowSkills(false);
    setShowContext(false);
    updateDraft(prompt);
    requestAnimationFrame(() => {
      const input = composer.current;
      if (!input) return;
      input.focus();
      const blank=prompt.indexOf(" %");
      const cursor=blank<0?prompt.length:blank+1;
      input.setSelectionRange(cursor, cursor);
    });
  };

  const insertSkill = (skill: ConversationSkill) => {
    updateDraft(skillDraft(skill, draft));
    setShowSkills(false);
    setDismissedSlash(true);
    composer.current?.focus();
  };

  const insertPersonal=(title:string)=>{
    const args=slash?"":draft.trim();
    setShowSkills(false);
    setDismissedSlash(true);
    updateDraft("/"+title+" "+args);
    composer.current?.focus();
  };
  const chooseOption=()=>{
    const skill=skillOptions[safeSkillIndex];
    const custom=customSkills[safeSkillIndex-skillOptions.length];
    if(skill)insertSkill(skill);
    else if(custom)insertPersonal(custom.title);
  };
  const send = (automatic?: ConversationFiles) => {
    if ((automatic ? !canSubmit : !canSend) || sending.current) return;
    sending.current = true;
    const files = automatic ?? attachments.pending;
    void run(async () => {
      try {
        setShowSkills(false);
        setDismissedSlash(true);
        if(!files&&(deepMode||draftInvocation?.skill.id==="deepresearch")){
          if(mode!=="workspace")throw Error("请切换至可读写模式后打开深度调研。");
          await controller.openDeepResearch(projectID,draftInvocation?.skill.id==="deepresearch"?draftInvocation.topic:draft.trim());
          updateDraft("");setRunMode("chat");
          return;
        }
        if(!files&&personal?.fromChat(draft,{threadID:selected?.id,source:context,mode,consumed:()=>updateDraft("")}))return;
        if (!selected && direct && draftInvocation) {
          if((await controller.desk.load(projectID)).chatDisabled?.includes(draftInvocation.skill.id))throw Error("当前项目已停用此对话技能，可在「技能 → 浏览全部」重新启用。");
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
        if (!direct && !hasMessages && composer.current?.form) {
          firstSend.current = { id, top: composer.current.form.getBoundingClientRect().top };
        }
        await controller.send(id, draft, files,undefined,files?undefined:taskMode);
        if(taskMode&&!files)setRunMode("chat");

        attachments.clear();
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
      onDrop={event=>{
        setDragOver(false);
        attachments.drop(event,!draft.trim() && mode==="workspace" && canSubmit && desktopAvailable ? send : undefined);
      }}
    >
      {(selected?.messages.length || reports.length) ? (
        <header className="conversation-header">
          <div>
            <h2>{selected?.messages.length ? selected.title : "对话"}</h2>
            {selected?.messages.length ? <p>{context ? contextKindTitle(context.kind) + " · " + context.title : selectedProject?.name}</p> : null}
          </div>
          <div className="conversation-actions">
            {!!selected?.messages.length&&controller.desk&&<ConversationContextButton controller={controller} thread={selected} run={run}/>}
            {reports.length > 0 && (
              <button type="button" className="button secondary-button compact-button" onClick={() => setShowReports(!showReports)}>
                {showReports ? "返回对话" : "调研报告"}
              </button>
            )}
            {selected?.messages.length ? (
              <>
                <button type="button" className="icon-button" title="移动到项目" aria-label="移动到项目" disabled={busyHere}
                  onClick={() => setEditor({ kind: "move", conversation: selected })}><Icon name="folder" size={16} /></button>
                <button type="button" className="icon-button" title="重命名对话" aria-label="重命名对话" disabled={busyHere}
                  onClick={() => setEditor({ kind: "rename", conversation: selected })}><Icon name="note" size={16} /></button>
                <button type="button" className="button secondary-button compact-button"
                  onClick={() => downloadText((selected.messages.some(m=>m.sourceProjectID&&m.sourceProjectID!==selected.projectID)?"当前项目对话":shareText(selected.title)) + ".md", conversationMarkdown(selected))}>导出</button>
                <button type="button" className="icon-button" title="删除对话" aria-label="删除对话" disabled={busyHere}
                  onClick={() => setEditor({ kind: "archive", conversation: selected })}><Icon name="close" size={16} /></button>
              </>
            ) : null}
          </div>
        </header>
      ) : null}

      {focus&&<div className="study-focus-strip">
        <Icon name="flask" size={14}/>
        <span>{focusMessage?.study?"已定位 · "+anonymizeText(focusMessage.study.goal.split("\n")[0]):"实验来源已失效"}</span>
        <button type="button" onClick={controller.releaseStudy}>退出定位</button>
      </div>}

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
        <div className="conversation-main" data-empty={!hasMessages} data-composing={!!draft.trim()||!!attachments.pending}>
          {!hasMessages&&<ConversationLight/>}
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
            {selected?.messages.length ? selected.messages.map((message,index) => (
              message.sourceProjectID&&message.sourceProjectID!==selected.projectID
                ? <MovedHistory key={message.id} message={message}/>
                : <ConversationEntry key={message.id} message={message}
                actions={controller.desk&&<MessageActions controller={controller} thread={selected} index={index} run={run}/>}
                focused={message.id===focus?.messageID}
                boundary={selected.contextStart===index&&index>0} status={controller.status} onOpenResearchRun={onOpenResearchRun}
                retryDrawing={message.state==="failed" && !message.tools?.length && !message.drawing &&
                  selected.messages[index-1]?.role==="user" && planStructureRequest(selected.messages[index-1].content) &&
                  mode==="workspace" && canSubmit && !draft && !attachments.pending
                  ? ()=>void run(()=>controller.send(selected.id,selected.messages[index-1].content)) : undefined}
                projectID={message.sourceProjectID ?? projectID}
                hplcAPI={hplcAPI}
                studyCard={<>{message.reading&&<ReadingLaunch controller={controller} message={message} thread={selected}/>}{message.studyQuery&&<StudyReply message={message} thread={selected} controller={controller}/>}{message.batchPreview&&<BatchOffer controller={controller} thread={selected} message={message}/>}<OutputCards message={message} projectID={message.sourceProjectID ?? projectID} onNavigate={onNavigate}/>
                  {message.study && <StudyCard message={message} thread={selected} controller={controller}
                  onDetail={()=>onNavigate("research-runs",message.id,"study",projectID)}
                  onDownloads={tab=>onNavigate("literature",undefined,"search",projectID)}
                  onSave={mode === "workspace" && !projectUnavailable ? () => controller.saveStudy(selected.id, message.id) : undefined}
                  onContinue={selected.messages.at(-1) === message && !draft.trim() && !controller.busy ? offerPrompt : undefined}
                  onAttach={selected.messages.at(-1) === message && mode === "workspace" && !controller.busy && !draftInvocation
                    ? () => attachments.open("hplc") : undefined}
                  onOpenPaper={(id) => onNavigate("library", id, undefined, projectID)}
                />}</>}
                onOpenCitation={(id) => onNavigate("concepts", id, CITATION_NAMESPACE, message.sourceProjectID ?? projectID)}
                onOpenDrawing={(id, namespace) => onNavigate("drawing", id, namespace ?? "drawing", message.sourceProjectID ?? projectID)}
                onOpenHplcBatch={(batchID,chart) => onNavigate("hplc", batchID,chart?"curve:"+message.id:"hplc", projectID)} />
            )) : (
              <div className="conversation-start">
                <BrandMark variant="lockup" size={64} />
              </div>
            )}
          </div>

          <div className="conversation-composer">
            {projects.ready && projectUnavailable && <p className="research-message-issue">请选择可用项目。</p>}
            <form className="glass-surface" onSubmit={(event) => { event.preventDefault(); send(); }}>
              <textarea
                ref={composer} rows={1} maxLength={30_000} value={draft} aria-label="研究消息"
                placeholder={deepMode?"输入调研问题，发送后在深度调研页选择范围…":taskMode?"描述任务和完成标准，发送后先核对计划…":attachments.pending ? "补充要求（可选）" : hasMessages ? "继续提问…" : "描述任务，或拖入文件、论文和实验数据…"}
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
                  if (pickerOpen && optionCount > 0) {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setActiveSkillIndex((prev) => (prev + 1) % optionCount);
                      return;
                    }
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setActiveSkillIndex(
                        (prev) => (prev - 1 + optionCount) % optionCount,
                      );
                      return;
                    }
                    if (event.key === "Tab") {
                      event.preventDefault();
                      chooseOption();
                      return;
                    }
                  }
                  if (shortcutMatches("send",event.nativeEvent,true)) {
                    event.preventDefault();
                    if (((slash && !draftInvocation && !named) || showSkills) && optionCount>0) {
                      chooseOption();
                    } else {
                      send();
                    }
                  }
                }}
              />
              {pickerOpen && (
                <section className="conversation-skill-picker" aria-label="技能菜单">
                  <header><strong>技能</strong>{personal&&<button type="button" onClick={()=>{setShowSkills(false);setDismissedSlash(true);personal.create(slash?undefined:draft);}}>新建工具</button>}<button type="button" onClick={onOpenSkills}>浏览全部</button></header>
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
                    {customSkills.map((t,index)=><button type="button" key={t.id} role="option" data-skill-index={index+skillOptions.length}
                      aria-selected={index+skillOptions.length===safeSkillIndex}
                      style={index+skillOptions.length===safeSkillIndex?{background:"var(--hover)"}:undefined}
                      onMouseEnter={()=>setActiveSkillIndex(index+skillOptions.length)}
                      onClick={()=>insertPersonal(t.title)}>
                      <Icon name="grid" size={17}/><span><strong>{t.title}</strong><small>自建工具</small></span><code>/{t.title}</code></button>)}
                    {!skillOptions.length && !customSkills.length && <p>没有匹配的技能。</p>}
                  </div>
                </section>
              )}
              <div className="research-composer-toolbar">
                {attachments.button}
                <VoiceInput input={composer} scope={projectID + ":" + (selected?.id ?? "")}
                  voiceKey={preferences.voiceKey} voiceEngine={preferences.voiceEngine} onChange={updateDraft}/>
                <button type="button" className="composer-action" aria-expanded={pickerOpen} aria-label="选择技能"
                  onClick={() => {
                    setDismissedSlash(true);
                    setShowContext(false);
                    setShowSkills(!pickerOpen);
                  }}><Icon name="spark" size={15} />{draftInvocation?.skill.command ?? "技能"}</button>
                <button type="button" className="composer-action" aria-expanded={showContext} aria-label="项目与资料"
                  title={anonymizeText(context?.title ?? selectedProject?.name ?? "项目与资料")} onClick={() => {
                    setShowSkills(false);
                    setDismissedSlash(true);
                    setShowContext(!showContext);
                  }}><Icon name="library" size={15} /><span>{anonymizeText(context?.title ??
                    (selectedProject?.id===DEFAULT_PROJECT_ID ? "资料" : selectedProject?.name) ?? "资料")}</span></button>
                <span />
                <button type="button" className="research-model-button" onClick={onOpenSettings} title="配置模型">
                  {configurationFor(preferences).model}
                  <Icon name="chevron" size={13} />
                </button>
                {busyHere ? (
                  <button type="button" className="button danger-button" onClick={() => void controller.stop()}>停止回复</button>
                ) : (
                  <button type="submit" className="button primary-button chat-send" disabled={!canSend} title="发送" aria-label="发送"><Icon name="send" size={19}/></button>
                )}
              </div>
              {attachments.preview}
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
                {context && <button type="button" className="button secondary-button" onClick={() =>
                  openContextSource(context, projectID, onNavigate)}>打开来源</button>}
              </div>
            </form>
            <div className="composer-workspace">
              {desktopAvailable && <WorkspaceFolder
                key={projectID}
                projectID={projectID} projects={projects} disabled={!canSubmit || attachments.reading}
                canAttach={mode==="workspace" && !attachments.pending}
                onError={setIssue} onAttach={path=>attachments.addLocal(projectID,path)}
                onReference={path=>{
                  updateDraft((draft ? draft.trimEnd()+" " : "")+'@"'+path+'" ');
                  requestAnimationFrame(()=>composer.current?.focus());
                }}
              />}
              <label className="local-permission" title={mode==="readOnly"?"禁止修改项目和本地文件":"本地文件变更需你确认"}>
                <Icon name={mode==="readOnly"?"document":"compose"} size={14}/>
                <select aria-label="研究助手权限模式" value={mode} disabled={busyHere} onChange={event=>{
                  const next=event.currentTarget.value as ResearchAgentMode;
                  if (selected) void run(()=>controller.setMode(selected.id,next));
                  else setNewMode(next);
                }}>
                  <option value="workspace">可读写</option><option value="readOnly">只读</option>
                </select>
                <Icon name="chevron" size={12}/>
              </label>
              {controller.desk&&!projectUnavailable&&<>
                <label className="local-permission run-choice" data-task={!!taskMode||deepMode} title="深度调研将在独立页面核对问题与来源。Agent 和持续执行会先列出计划。">
                  <Icon name="tasks" size={14}/>
                  <select aria-label="执行模式" value={deepMode?"deepresearch":taskMode??"chat"} disabled={!canSubmit||!!attachments.pending||mode!=="workspace"}
                    onChange={event=>setRunMode(event.currentTarget.value as typeof runMode)}>
                    <option value="chat">普通对话</option>
                    <option value="agent">Agent</option>
                    <option value="persistent">持续执行</option>
                    <option value="deepresearch">深度调研</option>
                  </select>
                  <Icon name="chevron" size={12}/>
                </label>
                <button type="button" className="desk-link" onClick={()=>controller.desk.open(projectID,"memory")}><Icon name="note" size={14}/>项目记忆</button>
                <button type="button" className="desk-link" hidden={deepMode} disabled={!canSubmit||!!attachments.pending||mode!=="workspace"}
                  onClick={()=>void run(()=>controller.desk.draft(projectID,draft,context?.kind==="paper"?[context.sourceID]:[],selected?.id,undefined,taskMode))}><Icon name="tasks" size={14}/>规划任务</button>
              </>}
            </div>
            {!desktopAvailable && <p className="research-composer-note">桌面版可配置模型并运行研究技能。</p>}
            {!hasMessages && <div className="conversation-shortcuts" aria-label="快捷操作"
              data-hidden={!!draft.trim() || !!attachments.pending || pickerOpen}
              inert={!!draft.trim() || !!attachments.pending || pickerOpen}>
              {personal&&pins.length>0&&!basic?<>
                {pins.slice(start,start+4).map(id=>{
                  const custom=personal.tools.find(t=>t.id===id);
                  const t=custom??builtins.find(t=>t.id===id);
                  return t&&<button type="button" disabled={projectUnavailable} className="personal-ui home-pin" key={id} title={t.title}
                    onClick={()=>custom?personal.use(custom,{threadID:selected?.id,mode,source:context}):id==="reading"?showReadingRoom({projectID,view:"library",readOnly:mode==="readOnly"}):personal.openBuiltin(id)}>
                    <LaunchIcon id={custom?.icon??id} icon="grid"/><span>{t.title}</span></button>
                })}
                {pins.length>4&&<button type="button" aria-label="下一组常用工具" title="下一组常用工具" onClick={()=>setMoreIndex(start+4>=pins.length?0:start+4)}><Icon name="more" size={16}/></button>}
                <button type="button" title="显示默认快捷操作" aria-label="显示默认快捷操作" onClick={()=>setBasic(true)}><Icon name="grid" size={16}/></button>
              </>:<>
              <button type="button" onClick={()=>offerPrompt("帮我查找文献，主题是")}><Icon name="library" size={16}/>查找文献</button>
              <button type="button" onClick={()=>offerPrompt("我想探究")}><Icon name="flask" size={16}/>设计实验</button>
              <button type="button" disabled={!canSubmit} onClick={()=>attachments.open()}><Icon name="chart" size={16}/>分析数据</button>
              <button type="button" onClick={()=>offerPrompt("帮我画出")}><Icon name="molecule" size={16}/>绘制结构</button>
              <button type="button" className="home-library" title="文献工作台 · 整理、阅读与数据对照" disabled={projectUnavailable}
                onClick={()=>showReadingRoom({projectID,view:"library",readOnly:mode==="readOnly"})}>
                <Icon name="book" size={16}/>文献库</button>
              {!!pins.length&&<button type="button" title="显示常用工具" aria-label="显示常用工具" onClick={()=>setBasic(false)}><Icon name="star" filled size={16}/></button>}
              </>}
            </div>}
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
          松开以识别文件 · 数据将自动分析，文档发送后再解读
        </div>
      )}
      {editor && <ConversationEditor request={editor} projects={projects} controller={controller} onClose={() => setEditor(undefined)} />}
    </section>
  );
}

function ConversationEntry({
  actions,boundary,focused,retryDrawing,
  message, status, projectID, hplcAPI, onOpenResearchRun, onOpenDrawing, onOpenCitation, onOpenHplcBatch, studyCard,
}: {
  actions?:React.ReactNode;
  boundary?:boolean;
  focused?:boolean;
  retryDrawing?:()=>void;
  message: ResearchMessage; status: string; onOpenResearchRun(id: string): void;
  studyCard?: React.ReactNode;
  projectID: string;
  hplcAPI?: HplcAPI;
  onOpenDrawing(id: string, namespace?: string): void;
  onOpenCitation(id: string): void;
  onOpenHplcBatch(batchID: string,chart?:boolean): void;
}) {
  const skill = message.skillID ? findConversationSkill(message.skillID) : undefined;
  const drawing = message.drawing;
  return (
    <>
    {boundary&&<div className="desk-boundary">从这里开始新上下文</div>}
    <article className="conversation-message" data-record-id={message.id} data-role={message.role} data-study-focus={focused||undefined}>
      <header>
        {message.role==="assistant" && <BrandMark size={19} variant="icon"/>}
        <strong>{message.role === "user" ? "你" : APP_NAME}</strong>
        {skill && <code title={skill.command}>{skill.title}</code>}
        {message.model && <span>{message.model}</span>}
        {message.duration !== undefined && <span>{message.duration.toFixed(1)} 秒</span>}
        <time dateTime={new Date(message.createdAt).toISOString()}>
          {new Date(message.createdAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}
        </time>
      </header>
      {!!message.tools?.length && (
        <details className="desk-tools" open={message.state==="running"||message.tools.some(t=>t.state==="failed")}>
          <summary>工具调用 · {message.tools.length}</summary>
        <div className="research-tools">
          {message.tools.map((tool) => (
            <ToolActivityView key={tool.id} tool={tool} projectID={projectID} />
          ))}
        </div></details>
      )}
      {message.reasoning && (
        <details className="numeric-tool-result">
          <summary>模型返回的思考摘要</summary><MarkdownText text={message.reasoning} />
        </details>
      )}
      {!message.studyQuery && !(message.jobID&&/^已(?:拆分|创建研究计划)/.test(message.content)) && message.content && !(message.state==="failed" && isToolMarkup(message.content)) && <ResearchMarkdown text={message.content} citations={message.citations} />}
      {studyCard}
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
      {drawing && drawing.namespace !== "reactio-draw" && (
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
        <p className="research-response-status" role="status">
          <BrandMark variant="status-pill" message={status || "正在生成回复…"} />
        </p>
      )}
      {message.issue && <p className="research-message-issue" role={message.state === "failed" ? "alert" : "note"}>
        {retryDrawing && message.issue.includes("工具调用格式") ? "上次的绘图指令格式有误，未执行。" : message.issue}
      </p>}
      {retryDrawing && <button type="button" className="button secondary-button compact-button" onClick={retryDrawing}>重新绘制</button>}
      {message.state!=="running"&&actions}
    </article></>
  );
}

function FileActivity({tool,projectID}:{tool:ResearchToolActivity;projectID?:string}) {
  let path="", cancelled=false;
  try {
    path=String(JSON.parse(tool.arguments).path ?? "");
    if (tool.state==="complete") cancelled=JSON.parse(tool.result).cancelled===true;
  } catch { /* Keep the stored status visible for older records. */ }
  const label=cancelled?"已取消":{running:"待确认",failed:"未写入",interrupted:"已停止",complete:"已保存"}[tool.state];
  return <div className="local-receipt" data-state={cancelled?"cancelled":tool.state}>
    <Icon name={tool.tool==="create_project_directory"?"folder":"document"} size={15}/>
    {projectID && tool.state==="complete" && !cancelled && path ?
      <button type="button" title="在当前工作文件夹中查看"
        onClick={()=>previewWorkspacePath(projectID,path,tool.tool==="create_project_directory")}>
        {anonymizeText(path)}
      </button> : <span>{anonymizeText(path)}</span>}
    <small>{label}</small>
    {tool.state==="failed" && <p>{anonymizeText(tool.result.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,""))}</p>}
  </div>;
}

export function ToolActivityView({ tool,projectID }: { tool: ResearchToolActivity; projectID?:string }) {
  if (isLocalWrite(tool.tool)) return <FileActivity tool={tool} projectID={projectID}/>;
  if (tool.tool==="terminal_run_command" && tool.result==='{"cancelled":true}')
    return <div className="local-receipt"><Icon name="terminal" size={15}/>终端命令<small>已取消</small></div>;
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
      <ReceiptText tool={tool}/>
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
  projects,
  controller,
  onClose,
}: {
  request: { kind: "rename" | "move" | "archive"; conversation: ResearchConversation };
  projects: ProjectController;
  controller: ResearchController;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(request.conversation.title);
  const choices = projects.projects.filter(project => !project.archivedAt && project.id !== request.conversation.projectID);
  const [target, setTarget] = useState(choices[0]?.id ?? "");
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
            else if (request.kind === "move") await controller.move(request.conversation.id, target);
            else await controller.archive(request.conversation.id);
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "保存失败。");
            setBusy(false);
          }
        }}
      >
        <h2 id="conversation-editor-title">
          {request.kind === "rename" ? "重命名对话" : request.kind === "move" ? "移动到项目" : "删除对话"}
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
        ) : request.kind === "move" ? (
          choices.length ? <>
            <label>目标项目
              <select required autoFocus value={target} disabled={busy} onChange={event => setTarget(event.currentTarget.value)}>
                {choices.map(project => <option key={project.id} value={project.id}>{anonymizeText(project.name)}</option>)}
              </select>
            </label>
            <p>消息和草稿将移入目标项目。原文件和分析结果留在原项目，后续对话使用目标项目的工作目录。</p>
          </> : <p>暂无其他项目，请先新建项目。</p>
        ) : (
          <p>
            将永久删除「{anonymizeText(request.conversation.title)}」的消息与草稿。引用的论文和项目文件保留。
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
            className={`button ${request.kind === "archive" ? "danger-button" : "primary-button"}`}
            disabled={busy || (request.kind === "rename" && !title.trim()) ||
              (request.kind === "move" && !choices.some(project => project.id === target))}
          >
            {busy ? "保存中…" : request.kind === "rename" ? "保存" : request.kind === "move" ? "移动" : "删除"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
