import { useWorkspaceShelf } from "../components/EdgePanels";
import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { MarkdownText } from "../components/MarkdownText";
import {
  researchAgents, researchRunLabels, researchSkill, researchStepLabels,
  type ResearchStep,
} from "./researchSkill";
import type { ResearchConversation } from "./types";
import "./research-activity.css";

interface Props {
  conversations: readonly ResearchConversation[];
  selectedRunID?: string;
  activeRunID?: string;
  canStart: boolean;
  onSelect(id: string): void;
  onStart(): void;
  onReactionProjects(): void;
  onConversation(id: string, projectID: string): void;
  onStop(): void;
}

const dateLabel = (value: number) => new Date(value).toLocaleString("zh-CN", { hour12: false });
const timeLabel = (value: number) => new Date(value).toLocaleTimeString("zh-CN", { hour12: false });
const duration = (start: number, end: number) => (Math.max(0, end - start) / 1000).toFixed(1) + " 秒";
const toolStateLabels = { complete: "成功", running: "执行中", interrupted: "已停止", failed: "失败" } as const;

export function ResearchActivityWorkspace({
  conversations, selectedRunID, activeRunID, canStart,
  onSelect, onStart, onReactionProjects, onConversation, onStop,
}: Props) {
  const entries = conversations.flatMap((conversation) => conversation.messages.flatMap((message) =>
    message.researchRun ? [{ conversation, message, run: message.researchRun }] : []))
    .sort((a, b) => b.run.startedAt - a.run.startedAt);
  const shelf=useWorkspaceShelf("history",entries.length>1);
  const entry = entries.find(({ message }) => message.id === selectedRunID)
    ?? entries.find(({ message }) => message.id === activeRunID)
    ?? entries[0];
  const run = entry?.run;
  const done = run?.stages.filter((item) => item.state === "complete").length ?? 0;
  const settled = run?.stages.filter((item) => item.state !== "running" && item.state !== "queued").length ?? 0;

  return (
    <section className="research-activity" aria-label="研究运行工作台">
      <header className="research-activity-toolbar" aria-label="研究工作台工具栏">
        <div className="research-skill-tag">
          <Icon name="flask" size={17} />
          <code>{researchSkill.command}</code>
          {entry && entries.length > 1 && (
            <select className="research-history-switch" aria-label="切换调研记录"
              value={entry.message.id} title={entry.run.topic} onChange={event => onSelect(event.currentTarget.value)}>
              {entries.map(({ message, run: item }) => (
                <option key={message.id} value={message.id}>{item.topic} · {dateLabel(item.startedAt)}</option>
              ))}
            </select>
          )}
        </div>
        <div className="research-activity-actions">
          <button className="button secondary-button" type="button" onClick={onReactionProjects}>反应项目</button>
          <button className="button primary-button" type="button" disabled={!canStart} onClick={onStart}>在对话中发起调研</button>
        </div>
      </header>
      {!entry || !run ? (
        <div className="research-activity-empty">
          <div className="research-activity-intro">
            <h2>从对话开始研究</h2>
            <p>输入 <code>/research</code> 和研究问题。可绑定已有论文、数据或反应项目。</p>
            <code className="research-command-example">/research 比较这个项目中温度与产率的关系</code>
          </div>
          <div className="research-role-list">
            {Object.entries(researchAgents).map(([kind, agent]) => (
              <article className="research-role-preview" key={kind}>
                <h3>{agent.title}</h3><p>{agent.description}</p>
              </article>
            ))}
          </div>
        </div>
      ) : (
        <div className="research-activity-layout" data-history={!shelf.floating && entries.length > 1}>
          {entries.length > 1 && shelf.render(<nav className="research-activity-history" aria-label="调研运行记录">
            <h2>调研记录</h2>
            {entries.map(({ message, run: item }) => (
              <button key={message.id} type="button" aria-current={message.id === entry.message.id ? "true" : undefined}
                onClick={() => {onSelect(message.id);shelf.dismiss?.();}} title={item.topic}>
                <strong>{item.topic}</strong>
                <span>{researchRunLabels[item.state]} · {dateLabel(item.startedAt)}</span>
              </button>
            ))}
          </nav>)}
          <div className="research-activity-detail" key={entry.message.id}>
            <header className="research-activity-heading">
              <div>
                <h2 title={run.topic}>{run.topic}</h2>
                <p>{run.source?.title ?? "自由对话"} · {entry.message.model ?? "模型运行"} · {dateLabel(run.startedAt)}
                  {run.finishedAt !== undefined ? " · " + duration(run.startedAt, run.finishedAt) : ""}</p>
              </div>
              <div className="research-activity-actions">
                <button className="button secondary-button" type="button"
                  onClick={() => onConversation(entry.conversation.id, entry.conversation.projectID)}>返回对话</button>
                {entry.message.id === activeRunID &&
                  <button className="button secondary-button" type="button" onClick={onStop}>停止研究</button>}
              </div>
            </header>
            <div className="research-run-progress">
              <Status state={run.state} label={researchRunLabels[run.state]} />
              <progress aria-label="研究阶段进度" max={run.stages.length} value={settled} />
              <span aria-live="polite">{done}/{run.stages.length} 个阶段已完成</span>
            </div>
            {entry.message.issue && <p className="research-activity-issue">{entry.message.issue}</p>}
            {run.reactionProposal && <details className="research-stage-disclosure">
              <summary>反应条件与下一轮</summary>
              <MarkdownText text={run.reactionProposal} />
            </details>}
            <StageList stages={run.stages} group={"research-stages-" + entry.message.id} />
          </div>
        </div>
      )}
    </section>
  );
}

function Status({ state, label }: { state: string; label: string }) {
  return <span className="research-stage-status" data-state={state}>
    {state === "running" && <span className="operation-spinner" aria-hidden="true" />}
    {label}
  </span>;
}

function StageList({ stages, group }: { stages: ResearchStep[]; group: string }) {
  const running = stages.some((stage) => stage.state === "running");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  return (
    <div className="research-stage-list" role="group" aria-label="六个研究阶段">
      {stages.map((stage, index) => <StageRow key={stage.kind} stage={stage} number={index + 1} group={group} now={now} />)}
    </div>
  );
}

function stagePreview(stage: ResearchStep): string {
  const message = stage.state === "running" ? stage.status || "正在处理" : stage.issue || stage.result?.summary;
  const text = message?.replace(/^\s*#{1,6}\s+/gm, "").replace(/[\r\n\t ]+/g, " ").trim();
  if (!text) return "—";
  const end = text.search(/[。！？]|[.!?](?=\s|$)/);
  const first = end < 0 ? text : text.slice(0, end + 1);
  const characters = Array.from(first);
  return characters.length > 72 ? characters.slice(0, 71).join("") + "…" : first;
}

function StageRow({ stage, number, group, now }: { stage: ResearchStep; number: number; group: string; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const role = researchAgents[stage.kind];
  const end = stage.finishedAt ?? (stage.state === "running" ? now : undefined);
  const elapsed = stage.startedAt !== undefined && end !== undefined ? duration(stage.startedAt, end) : "—";
  return (
    <details name={group} className="research-stage" aria-label={role.title} data-state={stage.state}
      onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="research-stage-row">
        <span className="research-stage-number" aria-hidden="true">{number}</span>
        <strong className="research-stage-title">{role.title}</strong>
        <Status state={stage.state} label={researchStepLabels[stage.state]} />
        <span className="research-stage-preview" aria-live="polite">{stagePreview(stage)}</span>
        <span className="research-stage-duration">{elapsed}</span>
        <Icon className="research-stage-chevron" name="chevron" size={14} />
      </summary>
      {expanded && <div className="research-stage-details">
        <p className="research-stage-description">{role.description}</p>
        {stage.startedAt !== undefined && <p className="research-stage-time">
          开始于 {timeLabel(stage.startedAt)}{elapsed !== "—" && " · " + elapsed}
        </p>}
        {stage.state === "running" && stage.status && <p className="research-stage-live">{stage.status}</p>}
        {stage.issue && <p className="research-activity-issue">{stage.issue}</p>}
        {stage.result && (
          <div className="research-stage-result">
            <MarkdownText text={stage.result.summary} />
            {stage.result.basis && <section className="research-stage-section">
              <h3>依据与方法</h3><MarkdownText text={stage.result.basis} />
            </section>}
            {stage.result.evidenceIds.length > 0 && <p className="research-stage-time">
              证据 ID · {stage.result.evidenceIds.join("、")}
            </p>}
            {stage.result.limitations.length > 0 && <section className="research-stage-section">
              <h3>待核实事项</h3>
              <ul>{stage.result.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul>
            </section>}
            {stage.result.candidateKeys.length > 0 && <section className="research-stage-section">
              <h3>待审核候选 · {stage.result.candidateKeys.length}</h3>
              <pre>{stage.result.candidateKeys.join("\n")}</pre>
            </section>}
          </div>
        )}
        {stage.tools.map((tool) => (
          <section className="research-stage-section research-stage-receipt" key={tool.id}>
            <h3>{tool.title} · {tool.id} · {toolStateLabels[tool.state]}</h3>
            <p className="research-stage-time">{timeLabel(tool.startedAt)}
              {tool.finishedAt !== undefined ? " · " + duration(tool.startedAt, tool.finishedAt) : ""}</p>
            <pre>{tool.arguments}{tool.result ? "\n\n" + tool.result : ""}</pre>
          </section>
        ))}
      </div>}
    </details>
  );
}
