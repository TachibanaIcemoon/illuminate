import { useCallback, useEffect, useRef, useState } from "react";

import {
  ILLUMINATE_PDF_SELECTION_ACTION_EVENT,
  dispatchPdfJumpToPage,
  type PdfSelectionActionDetail,
} from "../../shared/literature/pdfEvents";
import type { MindNode, Paper, VoiceEngine } from "../../shared/models";
import { consumePendingPdfSelectionAction } from "../pdf/pdfReaderUtils";
import { downloadText } from "../utils/download";
import { BrandMark } from "./BrandMark";
import { Icon } from "./Icon";
import { MarkdownText, renderTextWithPageCitations } from "./MarkdownText";
import { VoiceInput } from "./VoiceInput";
import type { PaperChatProgress } from "../app/usePaperTasks";

export type AssistantToolKey =
  | "methods"
  | "evidence"
  | "reproducibility"
  | "conditions"
  | "claims"
  | "math"
  | "repo";

export interface AssistantPaneProps {
  voiceKey?: string;
  voiceEngine?: VoiceEngine;
  paper?: Paper;
  open: boolean;
  sending: boolean;
  streaming?: PaperChatProgress;
  analyzing?: boolean;
  busy?: boolean;
  desktopAvailable?: boolean;
  onToggle: () => void;
  onSaveNotes: (paperID: string, notes: string) => void;
  onSendQuestion: (paperID: string, question: string) => Promise<boolean>;
  onAnalyze?: (paperID: string) => Promise<void>;
  onRunTool?: (
    paperID: string,
    key: string,
    prompt: string,
  ) => Promise<void>;
}

type AssistantTab =
  | "overview"
  | "mindmap"
  | "review"
  | "figures"
  | "chat"
  | "tools"
  | "notes";

const tabs: Array<{ id: AssistantTab; label: string }> = [
  { id: "overview", label: "概览" },
  { id: "mindmap", label: "导图" },
  { id: "review", label: "评审" },
  { id: "figures", label: "图表" },
  { id: "chat", label: "对话" },
  { id: "tools", label: "工具" },
  { id: "notes", label: "笔记" },
];

const toolPresets: Array<{
  key: AssistantToolKey;
  label: string;
  description: string;
  prompt: string;
}> = [
  {
    key: "methods",
    label: "方法拆解",
    description: "按目标、输入、步骤和评价指标整理方法。",
    prompt: "拆解论文方法：目标、输入、步骤、关键参数、评价指标与实现风险。标注依据页码。",
  },
  {
    key: "evidence",
    label: "证据核对",
    description: "对照主要结论与论文中给出的证据。",
    prompt: "逐项核对主要结论、支持证据、反例或未解释之处，并标注依据页码。",
  },
  {
    key: "reproducibility",
    label: "复现清单",
    description: "列出复现实验需要的材料、参数与缺失信息。",
    prompt: "生成复现清单：数据、材料、设备、软件、参数、统计方法和论文未提供的信息。标注依据页码。",
  },
  {
    key: "conditions",
    label: "实验条件与数据表",
    description: "提取关键实验条件、材料参数与定量结果并整理为带页码表格。",
    prompt:
      "提取论文中的关键实验条件、底物/材料、催化剂/参数、反应时间/温度与定量结果（产率、转化率、选择性或核心性能指标），整理为结构化 Markdown 表格，并在每行标注依据页码 [p.X]。",
  },
  {
    key: "claims",
    label: "核心贡献与引文速查",
    description: "梳理核心痛点、关键定量发现、对比优势与未解决局限并附页码。",
    prompt:
      "逐条梳理本文解决的核心痛点、3-5 项关键定量发现、与前人工作的对比优势及未解决局限，每条结论必须附带原文依据页码 [p.X]。",
  },
];

export function AssistantPane({
  voiceKey,
  voiceEngine,
  paper,
  open,
  sending,
  streaming,
  analyzing = false,
  busy = false,
  desktopAvailable = true,
  onToggle,
  onSaveNotes,
  onSendQuestion,
  onAnalyze,
  onRunTool,
}: AssistantPaneProps) {
  const [tab, setTab] = useState<AssistantTab>("overview");
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, string>>({});
  const [runningTool, setRunningTool] = useState<AssistantToolKey>();
  const noteDraftsRef = useRef(noteDrafts);
  const persistedNotesRef = useRef(new Map<string, string>());
  const noteSaveTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const chatEndRef = useRef<HTMLDivElement>(null);
  const activePaperID = paper?.id;
  const notes = paper ? (noteDrafts[paper.id] ?? paper.notes) : "";
  const question = paper ? (questionDrafts[paper.id] ?? "") : "";

  useEffect(() => {
    setRunningTool(undefined);
  }, [paper?.id]);

  useEffect(() => {
    if (paper) persistedNotesRef.current.set(paper.id, paper.notes);
  }, [paper?.id, paper?.notes]);

  const flushNotes = useCallback((paperID: string) => {
    const timer = noteSaveTimersRef.current.get(paperID);
    if (timer) clearTimeout(timer);
    noteSaveTimersRef.current.delete(paperID);
    const draft = noteDraftsRef.current[paperID];
    if (draft === undefined || draft === persistedNotesRef.current.get(paperID)) return;
    persistedNotesRef.current.set(paperID, draft);
    onSaveNotes(paperID, draft);
  }, [onSaveNotes]);

  useEffect(() => {
    const flushAllNotes = () => {
      for (const paperID of Object.keys(noteDraftsRef.current)) flushNotes(paperID);
    };
    window.addEventListener("beforeunload", flushAllNotes);
    return () => {
      window.removeEventListener("beforeunload", flushAllNotes);
      flushAllNotes();
    };
  }, [flushNotes]);

  useEffect(() => {
    if (tab === "chat") chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [paper?.messages.length, sending, tab, streaming?.text]);

  const handlePageCitationClick = useCallback(
    (pageNumber: number) => {
      dispatchPdfJumpToPage({ paperId: paper?.id, pageNumber });
    },
    [paper?.id],
  );

  const applySelectionAction = useCallback(
    (detail: PdfSelectionActionDetail) => {
      if (!paper || detail.paperId !== paper.id) {
        return;
      }
      const normalizedText = detail.text.replace(/\s+/g, " ").trim();
      if (!normalizedText) {
        return;
      }

      if (detail.action === "quote-to-note") {
        const existingTimer = noteSaveTimersRef.current.get(paper.id);
        if (existingTimer) {
          clearTimeout(existingTimer);
          noteSaveTimersRef.current.delete(paper.id);
        }
        const baseNotes = noteDraftsRef.current[paper.id] ?? paper.notes ?? "";
        const formattedQuote = `> ${normalizedText} [p.${detail.pageNumber}]`;
        const updatedNotes = baseNotes.trim()
          ? `${baseNotes.trimEnd()}\n\n${formattedQuote}`
          : formattedQuote;
        const nextDrafts = { ...noteDraftsRef.current, [paper.id]: updatedNotes };
        noteDraftsRef.current = nextDrafts;
        setNoteDrafts(nextDrafts);
        persistedNotesRef.current.set(paper.id, updatedNotes);
        setTab("notes");
        if (!open) {
          onToggle();
        }
        onSaveNotes(paper.id, updatedNotes);
        return;
      }

      if (detail.action === "ask-explain" || detail.action === "ask-translate") {
        const excerpt = normalizedText.slice(0, 1200);
        const promptDraft = `请结合论文上下文解读并中译以下原文片段 [p.${detail.pageNumber}]：\n“${excerpt}”`;
        setQuestionDrafts((current) => ({ ...current, [paper.id]: promptDraft }));
        setTab("chat");
        if (!open) {
          onToggle();
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const input =
              document.querySelector<HTMLTextAreaElement>("#assistant-question");
            if (input && !input.disabled) {
              input.focus();
              input.setSelectionRange(input.value.length, input.value.length);
            }
          });
        });
      }
    },
    [onSaveNotes, onToggle, open, paper],
  );

  useEffect(() => {
    const queued = consumePendingPdfSelectionAction(paper?.id);
    if (queued) {
      applySelectionAction(queued);
    }
  }, [applySelectionAction, paper?.id]);

  useEffect(() => {
    const handleSelectionAction = (event: Event) => {
      const detail = (event as CustomEvent<PdfSelectionActionDetail>).detail;
      if (!detail || !paper || detail.paperId !== paper.id) {
        return;
      }
      consumePendingPdfSelectionAction(detail.paperId);
      applySelectionAction(detail);
    };

    window.addEventListener(
      ILLUMINATE_PDF_SELECTION_ACTION_EVENT,
      handleSelectionAction,
    );
    return () => {
      window.removeEventListener(
        ILLUMINATE_PDF_SELECTION_ACTION_EVENT,
        handleSelectionAction,
      );
    };
  }, [applySelectionAction, paper]);

  if (!open) {
    return (
      <aside className="assistant-pane collapsed" aria-label="研究助手已收起">
        <button
          className="assistant-rail-button"
          onClick={onToggle}
          title="显示助手（Ctrl+\\）"
          type="button"
        >
          <Icon name="spark" />
          <span>助手</span>
        </button>
      </aside>
    );
  }

  const setNotes = (value: string) => {
    if (!activePaperID || !paper) return;
    const nextDrafts = { ...noteDraftsRef.current, [activePaperID]: value };
    noteDraftsRef.current = nextDrafts;
    setNoteDrafts(nextDrafts);
    const currentTimer = noteSaveTimersRef.current.get(activePaperID);
    if (currentTimer) clearTimeout(currentTimer);
    if (value === paper.notes) {
      noteSaveTimersRef.current.delete(activePaperID);
      return;
    }
    noteSaveTimersRef.current.set(activePaperID, setTimeout(() => flushNotes(activePaperID), 500));
  };

  const setQuestion = (value: string) => {
    if (!activePaperID) return;
    setQuestionDrafts((current) => ({ ...current, [activePaperID]: value }));
  };

  const saveNotes = () => {
    if (activePaperID) flushNotes(activePaperID);
  };

  const runAnalysis = async () => {
    if (!paper || !onAnalyze || analyzing || busy || !desktopAvailable) return;
    await onAnalyze(paper.id);
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(
      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? [],
    );
    const currentIndex = buttons.indexOf(event.currentTarget);
    const nextIndex = event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : (currentIndex + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
    const nextTab = buttons[nextIndex]?.dataset.tab as AssistantTab | undefined;
    if (nextTab) setTab(nextTab);
  };

  return (
    <aside className="assistant-pane" aria-labelledby="assistant-title">
      <header className="pane-header assistant-header">
        <div>
          <span className="assistant-eyemark"><Icon name="spark" size={15} /></span>
          <h1 id="assistant-title">研究助手</h1>
        </div>
        <button className="icon-button" onClick={onToggle} title="收起助手" type="button">
          <Icon name="close" size={16} />
          <span className="sr-only">收起助手</span>
        </button>
      </header>

      <div className="assistant-tabs" role="tablist" aria-label="助手内容">
        {tabs.map((item) => (
          <button
            id={`assistant-tab-${item.id}`}
            key={item.id}
            role="tab"
            aria-controls={`assistant-panel-${item.id}`}
            aria-selected={tab === item.id}
            data-active={tab === item.id}
            data-tab={item.id}
            tabIndex={tab === item.id ? 0 : -1}
            onClick={() => setTab(item.id)}
            onKeyDown={handleTabKeyDown}
            type="button"
          >
            {item.label}
          </button>
        ))}
      </div>

      <div
        className="assistant-content"
        id={`assistant-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`assistant-tab-${tab}`}
      >
        {!paper ? (
          <div className="assistant-empty">
            <Icon name="document" size={24} />
            <strong>选择一篇论文</strong>
            <p>助手会保留当前论文的分析、问答、报告和笔记。</p>
          </div>
        ) : tab === "overview" ? (
          <OverviewPanel
            paper={paper}
            analyzing={analyzing}
            busy={busy}
            desktopAvailable={desktopAvailable}
            canAnalyze={Boolean(onAnalyze)}
            onAnalyze={runAnalysis}
            onPageCitationClick={handlePageCitationClick}
          />
        ) : tab === "mindmap" ? (
          <MindMapPanel
            paper={paper}
            onPageCitationClick={handlePageCitationClick}
          />
        ) : tab === "review" ? (
          <AnalysisTextPanel
            title="同行评审"
            empty="完成论文分析后，这里会显示创新性、严谨性、局限和可复现性评估。"
            text={paper.analysis?.review}
            onPageCitationClick={handlePageCitationClick}
          />
        ) : tab === "figures" ? (
          <AnalysisTextPanel
            title="关键图表"
            empty="完成论文分析后，这里会根据图表标题和正文整理关键图表说明。"
            text={paper.analysis?.figures}
            onPageCitationClick={handlePageCitationClick}
          />
        ) : tab === "chat" ? (
          <ChatPanel
            voiceKey={voiceKey}
            voiceEngine={voiceEngine}
            paper={paper}
            question={question}
            sending={sending}
            streaming={streaming}
            busy={busy}
            desktopAvailable={desktopAvailable}
            chatEndRef={chatEndRef}
            setQuestion={setQuestion}
            onSendQuestion={onSendQuestion}
            onPageCitationClick={handlePageCitationClick}
          />
        ) : tab === "tools" ? (
          <ToolsPanel
            paper={paper}
            runningTool={runningTool}
            busy={busy}
            desktopAvailable={desktopAvailable}
            onRunTool={onRunTool}
            setRunningTool={setRunningTool}
            onPageCitationClick={handlePageCitationClick}
          />
        ) : (
          <NotesPanel paper={paper} notes={notes} setNotes={setNotes} saveNotes={saveNotes} />
        )}
      </div>
    </aside>
  );
}

function OverviewPanel({
  paper,
  analyzing,
  busy,
  desktopAvailable,
  canAnalyze,
  onAnalyze,
  onPageCitationClick,
}: {
  paper: Paper;
  analyzing: boolean;
  busy: boolean;
  desktopAvailable: boolean;
  canAnalyze: boolean;
  onAnalyze: () => Promise<void>;
  onPageCitationClick: (pageNumber: number) => void;
}) {
  const actionDisabled = analyzing || busy || !desktopAvailable || !canAnalyze;
  if (!paper.analysis) {
    return (
      <div className="assistant-empty analysis-empty">
        <Icon name="spark" size={24} />
        <strong>分析论文原文</strong>
        <p>提取 PDF 文本后生成摘要、导图、评审、概念和关键图表说明。</p>
        <button
          className="button primary-button"
          disabled={actionDisabled}
          onClick={() => void onAnalyze()}
          type="button"
        >
          {analyzing ? "正在分析…" : "分析论文"}
        </button>
        {!desktopAvailable && <small>浏览器预览不能读取本地 PDF。</small>}
      </div>
    );
  }

  return (
    <div className="analysis-overview">
      <div className="analysis-overview-heading">
        <div><h2>论文概览</h2><span>{paper.analysis.model}</span></div>
        <div className="analysis-heading-actions">
          <button
            className="button secondary-button compact-button export-button"
            onClick={() => exportSummary(paper)}
            type="button"
          >
            导出摘要
          </button>
          <button
            className="button secondary-button compact-button"
            disabled={actionDisabled}
            onClick={() => void onAnalyze()}
            title="重新分析会替换现有分析结果"
            type="button"
          >
            {analyzing ? "分析中…" : "重新分析"}
          </button>
        </div>
      </div>
      <section>
        <MarkdownText
          text={paper.analysis.summary}
          onPageCitationClick={onPageCitationClick}
        />
      </section>
      <section>
        <h2>核心概念</h2>
        {paper.analysis.concepts.length > 0 ? (
          <ul className="concept-list">
            {paper.analysis.concepts.slice(0, 10).map((concept) => (
              <li key={concept.name}>
                <strong>{concept.name}</strong>
                <span>
                  {renderTextWithPageCitations(
                    concept.definition,
                    `concept-${concept.name}`,
                    onPageCitationClick,
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="muted-copy">这篇论文尚未提取概念。</p>}
      </section>
      <p className="analysis-provenance">
        {paper.analysis.sourceTruncated
          ? "原文超过分析长度限制，本次结果使用了带页码的节选。"
          : "结果基于已提取的 PDF 原文。"}
      </p>
    </div>
  );
}

function MindMapPanel({
  paper,
  onPageCitationClick,
}: {
  paper: Paper;
  onPageCitationClick: (pageNumber: number) => void;
}) {
  const root = paper.analysis?.mindmap;
  if (!root) {
    return <PanelEmpty title="暂无导图" description="完成论文分析后，这里会显示研究问题、方法、结果和局限之间的层级关系。" />;
  }
  return (
    <div className="assistant-document-panel">
      <h2>论文导图</h2>
      <div className="mindmap-tree">
        <MindMapNodeView
          node={root}
          depth={0}
          onPageCitationClick={onPageCitationClick}
        />
      </div>
    </div>
  );
}

function MindMapNodeView({
  node,
  depth,
  onPageCitationClick,
}: {
  node: MindNode;
  depth: number;
  onPageCitationClick: (pageNumber: number) => void;
}) {
  return (
    <div className="mindmap-node" data-depth={Math.min(depth, 4)}>
      <div className="mindmap-node-copy">
        <strong>
          {renderTextWithPageCitations(
            node.label,
            `mindmap-label-${node.id}`,
            onPageCitationClick,
          )}
        </strong>
        {node.detail && (
          <span>
            {renderTextWithPageCitations(
              node.detail,
              `mindmap-detail-${node.id}`,
              onPageCitationClick,
            )}
          </span>
        )}
      </div>
      {depth < 6 && node.children && node.children.length > 0 && (
        <div className="mindmap-children">
          {node.children.map((child) => (
            <MindMapNodeView
              key={child.id}
              node={child}
              depth={depth + 1}
              onPageCitationClick={onPageCitationClick}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function AnalysisTextPanel({
  title,
  text,
  empty,
  onPageCitationClick,
}: {
  title: string;
  text?: string;
  empty: string;
  onPageCitationClick: (pageNumber: number) => void;
}) {
  if (!text?.trim()) return <PanelEmpty title={`暂无${title}`} description={empty} />;
  return (
    <div className="assistant-document-panel">
      <h2>{title}</h2>
      <MarkdownText text={text} onPageCitationClick={onPageCitationClick} />
    </div>
  );
}

function ChatPanel({
  voiceKey,
  voiceEngine,
  paper,
  question,
  sending,
  streaming,
  busy,
  desktopAvailable,
  chatEndRef,
  setQuestion,
  onSendQuestion,
  onPageCitationClick,
}: {
  voiceKey?: string;
  voiceEngine?: VoiceEngine;
  paper: Paper;
  question: string;
  sending: boolean;
  streaming?: PaperChatProgress;
  busy: boolean;
  desktopAvailable: boolean;
  chatEndRef: React.RefObject<HTMLDivElement | null>;
  setQuestion: (value: string) => void;
  onSendQuestion: (paperID: string, question: string) => Promise<boolean>;
  onPageCitationClick: (pageNumber: number) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="assistant-chat">
      <div className="chat-context-note">
        {desktopAvailable
          ? "回答时会读取 PDF 原文并结合最近对话；超长论文会按长度限制截取。"
          : "浏览器预览不会读取 PDF 或连接模型。"}
      </div>
      <div className="chat-log" aria-live="polite">
        {paper.messages.some((message) => message.role !== "system") ? (
          paper.messages.filter((message) => message.role !== "system").map((message) => (
            <article className="chat-message" data-role={message.role} key={message.id}>
              <strong>{message.role === "user" ? "你" : "助手"}</strong>
              {message.role === "assistant" && message.reasoning && (
                <details className="numeric-tool-result">
                  <summary>模型返回的思考摘要</summary>
                  <MarkdownText
                    text={message.reasoning}
                    onPageCitationClick={onPageCitationClick}
                  />
                </details>
              )}
              {message.role === "assistant" ? (
                <MarkdownText
                  text={message.content}
                  onPageCitationClick={onPageCitationClick}
                />
              ) : (
                <p>
                  {renderTextWithPageCitations(
                    message.content,
                    `chat-user-${message.id}`,
                    onPageCitationClick,
                  )}
                </p>
              )}
            </article>
          ))
        ) : (
          <div className="chat-empty">
            <Icon name="spark" size={22} />
            <strong>询问论文原文</strong>
            <p>可以追问研究方法、结果证据、页码来源或仍待验证的问题。</p>
          </div>
        )}
        {sending && streaming?.reasoning && (
          <details className="numeric-tool-result">
            <summary>模型返回的思考摘要</summary>
            <MarkdownText
              text={streaming.reasoning}
              onPageCitationClick={onPageCitationClick}
            />
          </details>
        )}
        {sending && streaming?.text && (
          <article className="chat-message" data-role="assistant">
            <strong>助手</strong>
            <MarkdownText
              text={streaming.text}
              onPageCitationClick={onPageCitationClick}
            />
          </article>
        )}
        {sending && <div role="status"><BrandMark variant="status-pill" message="正在生成回答…" /></div>}
        <div ref={chatEndRef} />
      </div>
      <form
        className="chat-composer"
        onSubmit={async (event) => {
          event.preventDefault();
          const prompt = question.trim();
          if (!prompt || sending || busy || !desktopAvailable) return;
          if (await onSendQuestion(paper.id, prompt)) setQuestion("");
        }}
      >
        <label className="sr-only" htmlFor="assistant-question">向论文助手提问</label>
        <textarea
          id="assistant-question"
          ref={input}
          value={question}
          placeholder={desktopAvailable ? "询问方法、结果或疑点…" : "桌面版可使用论文问答"}
          rows={3}
          disabled={sending || busy || !desktopAvailable}
          onChange={(event) => setQuestion(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div>
          <span>Enter 发送 · Shift+Enter 换行</span>
          <VoiceInput input={input} scope={paper.id} voiceKey={voiceKey} voiceEngine={voiceEngine} onChange={setQuestion}/>
          <button className="button primary-button" disabled={!question.trim() || sending || busy || !desktopAvailable} type="submit">
            {sending ? "生成中" : "发送"}
          </button>
        </div>
      </form>
    </div>
  );
}

function ToolsPanel({
  paper,
  runningTool,
  busy,
  desktopAvailable,
  onRunTool,
  setRunningTool,
  onPageCitationClick,
}: {
  paper: Paper;
  runningTool?: AssistantToolKey;
  busy: boolean;
  desktopAvailable: boolean;
  onRunTool?: AssistantPaneProps["onRunTool"];
  setRunningTool: (key: AssistantToolKey | undefined) => void;
  onPageCitationClick: (pageNumber: number) => void;
}) {
  const [formula, setFormula] = useState("");
  const [repositoryURL, setRepositoryURL] = useState("");
  const [toolError, setToolError] = useState("");
  const reports = Object.entries(paper.reports);

  useEffect(() => {
    setFormula("");
    setRepositoryURL("");
    setToolError("");
  }, [paper.id]);

  const unavailable = !onRunTool || !desktopAvailable || busy || Boolean(runningTool);
  const run = async (key: AssistantToolKey, prompt: string) => {
    if (!onRunTool || !desktopAvailable || busy || runningTool) return;
    setToolError("");
    setRunningTool(key);
    try {
      await onRunTool(paper.id, key, prompt);
    } finally {
      setRunningTool(undefined);
    }
  };

  const runRepositoryReview = async () => {
    const value = repositoryURL.trim();
    if (!value) {
      setToolError("请输入 GitHub 仓库地址。");
      return;
    }
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "https:" || !["github.com", "www.github.com"].includes(parsed.hostname.toLowerCase())) {
        throw new Error("invalid repository URL");
      }
    } catch {
      setToolError("请输入完整的 GitHub HTTPS 地址，例如 https://github.com/org/repo。");
      return;
    }
    await run("repo", value);
  };

  const runFormulaExplanation = async () => {
    const value = formula.trim();
    if (!value) {
      setToolError("请输入需要解释的公式。");
      return;
    }
    await run("math", `解释以下公式含义、变量、假设和适用条件：${value}`);
  };

  return (
    <div className="assistant-tools">
      <div className="assistant-tools-heading"><h2>论文工具</h2><p>生成的报告会保存在当前论文中。</p></div>
      <div className="tool-preset-list">
        {toolPresets.map((preset) => (
          <article key={preset.key}>
            <div><strong>{preset.label}</strong><p>{preset.description}</p></div>
            <button
              className="button secondary-button compact-button"
              disabled={unavailable}
              onClick={() => void run(preset.key, preset.prompt)}
              type="button"
            >
              {runningTool === preset.key ? "生成中…" : "生成"}
            </button>
          </article>
        ))}
      </div>
      <div className="tool-inputs">
        <form
          className="tool-input-card"
          onSubmit={(event) => {
            event.preventDefault();
            void runFormulaExplanation();
          }}
        >
          <label htmlFor="assistant-formula">公式解释</label>
          <p>结合论文语境说明变量、假设和适用条件。</p>
          <textarea
            id="assistant-formula"
            value={formula}
            rows={3}
            placeholder="例如：E = mc²"
            disabled={unavailable}
            onChange={(event) => {
              setFormula(event.currentTarget.value);
              setToolError("");
            }}
          />
          <button className="button secondary-button compact-button" disabled={unavailable || !formula.trim()} type="submit">
            {runningTool === "math" ? "解释中…" : "解释公式"}
          </button>
        </form>
        <form
          className="tool-input-card"
          onSubmit={(event) => {
            event.preventDefault();
            void runRepositoryReview();
          }}
        >
          <label htmlFor="assistant-repository">GitHub 仓库</label>
          <p>读取仓库 README，并结合论文评估复现线索。</p>
          <input
            id="assistant-repository"
            value={repositoryURL}
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://github.com/org/repo"
            disabled={unavailable}
            onChange={(event) => {
              setRepositoryURL(event.currentTarget.value);
              setToolError("");
            }}
          />
          <button className="button secondary-button compact-button" disabled={unavailable || !repositoryURL.trim()} type="submit">
            {runningTool === "repo" ? "读取中…" : "分析仓库"}
          </button>
        </form>
      </div>
      {toolError && <p className="tool-input-error" role="alert">{toolError}</p>}
      {!desktopAvailable && <p className="tool-input-note">桌面版可读取 PDF、生成报告并分析 GitHub 仓库。</p>}
      {reports.length > 0 ? (
        <div className="saved-report-list">
          <h2>已保存报告</h2>
          {reports.map(([key, content]) => (
            <details key={key}>
              <summary>{reportTitle(key)}</summary>
              <div className="saved-report-actions">
                <button
                  className="button secondary-button compact-button export-button"
                  onClick={() => exportReport(paper, key, content)}
                  type="button"
                >
                  导出 Markdown
                </button>
              </div>
              <MarkdownText
                text={content}
                onPageCitationClick={onPageCitationClick}
              />
            </details>
          ))}
        </div>
      ) : <p className="tool-empty">还没有保存的工具报告。</p>}
    </div>
  );
}

function NotesPanel({
  paper,
  notes,
  setNotes,
  saveNotes,
}: {
  paper: Paper;
  notes: string;
  setNotes: (notes: string) => void;
  saveNotes: () => void;
}) {
  return (
    <div className="notes-editor">
      <label htmlFor="paper-notes">研究笔记</label>
      <textarea
        id="paper-notes"
        value={notes}
        placeholder="记录问题、证据和下一步实验……"
        onChange={(event) => setNotes(event.currentTarget.value)}
        onBlur={saveNotes}
        onKeyDown={(event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            saveNotes();
          }
        }}
      />
      <div className="notes-footer">
        <span>{notes.length} 字 · Ctrl+Enter 保存</span>
        <div className="notes-actions">
          <button
            className="button secondary-button export-button"
            disabled={!notes.trim()}
            onClick={() => exportNotes(paper, notes)}
            type="button"
          >
            导出 Markdown
          </button>
          <button className="button secondary-button" disabled={notes === paper.notes} onClick={saveNotes} type="button">保存笔记</button>
        </div>
      </div>
    </div>
  );
}

function PanelEmpty({ title, description }: { title: string; description: string }) {
  return (
    <div className="assistant-empty assistant-tab-empty">
      <Icon name="document" size={22} />
      <strong>{title}</strong>
      <p>{description}</p>
    </div>
  );
}

function reportTitle(key: string): string {
  if (key === "math") return "公式解释";
  if (key === "repo") return "GitHub 复现评估";
  if (key === "conditions") return "实验条件与数据表";
  if (key === "claims") return "核心贡献与引文速查";
  return toolPresets.find((preset) => preset.key === key)?.label ?? key;
}

function exportSummary(paper: Paper): void {
  if (!paper.analysis) return;
  const title = markdownTitle(paper.title);
  const concepts = paper.analysis.concepts.length > 0
    ? `\n\n## 核心概念\n\n${paper.analysis.concepts.map((concept) => `- **${concept.name}**：${concept.definition}`).join("\n")}`
    : "";
  downloadText(
    `${paper.title}—摘要.md`,
    `# ${title}\n\n## 摘要\n\n${paper.analysis.summary}${concepts}\n`,
  );
}

function exportNotes(paper: Paper, notes: string): void {
  downloadText(
    `${paper.title}—笔记.md`,
    `# ${markdownTitle(paper.title)}\n\n## 研究笔记\n\n${notes.trim()}\n`,
  );
}

function exportReport(paper: Paper, key: string, content: string): void {
  const label = reportTitle(key);
  downloadText(
    `${paper.title}—${label}.md`,
    `# ${markdownTitle(paper.title)}\n\n## ${label}\n\n${content.trim()}\n`,
  );
}

function markdownTitle(title: string): string {
  return title.replace(/[\r\n]+/g, " ").replace(/^#+\s*/, "").trim() || "未命名论文";
}
