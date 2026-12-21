import { useEffect, useState, useSyncExternalStore } from "react";
import { agentKernel, type RunView } from "../../core/agents/runtime/kernel";
import {
  ended,
  activityLabels,
  type Status,
  type AgentPath,
  type Event,
} from "../../core/agents/runtime/events";
import type { ResearchController } from "../research/useResearchConversations";
import { Icon } from "../components/Icon";
import { anonymizeText } from "../../shared/anonymize";
import { downloadText } from "../utils/download";
import "./execution.css";

const names: Record<AgentPath, string> = {
  chat: "主对话",
  workspace: "工作区助手",
  experiment: "实验工作流",
  research: "多智能体调研",
  background: "后台任务",
};
const statuses: Record<Status, string> = {
  queued: "等待执行",
  routing: "识别任务",
  preparing: "准备步骤",
  deciding: "分析中",
  executing: "执行中",
  finishing: "整理结果",
  partial: "部分完成",
  paused: "已暂停",
  waiting_approval: "等待确认",
  failed: "未完成",
  interrupted: "已中断",
  cancelled: "已取消",
  complete: "已完成",
};
const stamp = (at: number) =>
  new Date(at).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const elapsed = (ms: number) =>
  ms < 1000
    ? ms + " 毫秒"
    : ms < 60000
      ? (ms / 1000).toFixed(1) + " 秒"
      : Math.floor(ms / 60000) + " 分 " + Math.floor((ms / 1000) % 60) + " 秒";
const attention = (s: Status) =>
  ["paused", "waiting_approval", "partial", "interrupted", "failed"].includes(s);
const kind = (r: RunView) =>
  r.state.jobID
    ? "创建计划"
    : r.owner === "planner"
      ? "任务规划"
      : r.owner === "approval"
        ? "实验审批"
        : r.owner === "experimentPlan"
          ? "实验规划"
          : names[r.state.path];
const icons = {
  chat: "chat",
  workspace: "grid",
  research: "spark",
  experiment: "flask",
  background: "tasks",
} as const;
function describe(e: Event) {
  switch (e.type) {
    case "open":
      return "开始运行";
    case "linked":
      return "已保存计划，等待确认";
    case "plan":
      return "已安排 " + e.stages + " 个阶段" + (e.first ? "，从第 " + (e.first + 1) + " 阶段继续" : "");
    case "node":
      return e.node === "advance" || e.node === "model" || e.node === "tool"
        ? ""
        : { route: "进入调度", prepare: "准备阶段", finish: "汇总结果" }[e.node];
    case "decision":
      return "判断下一步";
    case "skip":
      return "跳过已处理或已排除的步骤";
    case "recover":
      return "进入异常处理";
    case "handoff":
      return e.direction === "request" ? "专职智能体接收任务" : "专职智能体交回结果";
    case "started":
    case "returned":
    case "rejected":
      return (
        activityLabels[e.activity] +
        " " +
        e.ticket +
        " · " +
        { started: "开始", returned: "已返回", rejected: "未返回有效结果" }[e.type]
      );
    case "end":
      return statuses[e.status];
  }
}
function Timeline({ row }: { row: RunView }) {
  const [verbose, setVerbose] = useState(false);
  const [now, setNow] = useState(Date.now);
  const live = !ended(row.state.status);
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  const s = row.state;
  const duration = elapsed(Math.max(live ? now : s.updated, s.updated) - s.created);
  const starts = new Map<number, number>();
  let stage = 0;
  const labels = row.events.map((e) => {
    if (e.type === "started") starts.set(e.ticket, e.at);
    if (e.type === "plan") stage = e.first;
    if (e.type === "node" && e.node === "advance") stage++;
    const label = describe(e);
    if (!label || (!verbose && (e.type === "decision" || e.type === "node"))) return null;
    const interval =
      e.type === "returned" || e.type === "rejected" ? e.at - (starts.get(e.ticket) ?? e.at) : undefined;
    return (
      <li key={e.seq} data-kind={e.type}>
        <time>{new Date(e.at).toLocaleTimeString("zh-CN", { hour12: false })}</time>
        <span>
          {s.stages > 1 && ("stage" in e || (e.type === "node" && e.node === "prepare"))
            ? "阶段 " + (("stage" in e ? e.stage : stage) + 1) + " · "
            : ""}
          {label}
        </span>
        {interval !== undefined && <small>{elapsed(interval)}</small>}
      </li>
    );
  });
  return (
    <>
      <div className="exec-stats">
        <div>
          <b>{s.requests}</b>模型请求
        </div>
        <div>
          <b>{s.actions}</b>工具与本机操作
        </div>
        <div>
          <b>{duration}</b>
          {s.status === "interrupted" ? "记录时长" : "用时"}
        </div>
      </div>
      {s.status === "interrupted" && (
        <p className="exec-warning">上次运行未正常结束。请先核对已保存的结果，软件不会自动重做。</p>
      )}
      {row.volatile && <p className="exec-warning">本次记录仅保存在当前窗口。</p>}
      <div className="exec-inline">
        <b>执行时间线</b>
        <label>
          <input type="checkbox" checked={verbose} onChange={(e) => setVerbose(e.target.checked)} />
          显示调度细节
        </label>
      </div>
      <ol className="exec-trail">{labels}</ol>
    </>
  );
}

interface Props {
  controller: ResearchController;
  projectID: string;
  onThread: (id: string) => void;
}
export function ExecutionPanel({ controller, projectID, onThread }: Props) {
  useSyncExternalStore(agentKernel.subscribe, agentKernel.revision, agentKernel.revision);
  const [selected, choose] = useState("");
  const [attempt, inspect] = useState("");
  const [filter, setFilter] = useState("all");
  const [error, issue] = useState("");
  const [stopping, stop] = useState("");
  const [loading, load] = useState(true);
  useEffect(() => {
    let active = true;
    void agentKernel.load(projectID).finally(() => {
      if (active) load(false);
    });
    return () => {
      active = false;
    };
  }, [projectID]);
  const records = agentKernel.list(projectID);
  // A plan, its execution and explicit resumes form one visible task.
  // Each attempt keeps its own stream and terminal state.
  const groups = new Map<string, RunView[]>();
  const seriesKey = (row: RunView) => {
    const job = row.state.jobID ?? (row.owner === "job" || row.owner === "planner" ? row.ownerID : undefined);
    if (job) return "job/" + job;
    if (row.owner === "experiment" || row.owner === "approval") return "experiment/" + row.ownerID;
    return row.id;
  };
  for (const v of records) {
    const k = seriesKey(v);
    const list = groups.get(k) ?? [];
    list.push(v);
    groups.set(k, list);
  }
  const shown = Array.from(groups.values(), (runs) => runs[0]).filter(
    (v) => filter === "all" || (filter === "active" ? !ended(v.state.status) : attention(v.state.status)),
  );
  const latest = shown.find((v) => seriesKey(v) === selected) ?? shown[0];
  const attempts = latest ? (groups.get(seriesKey(latest)) ?? []) : [];
  const current = attempts.find((v) => v.id === attempt) ?? latest;
  const { desk } = controller;
  const thread = (row: RunView) =>
    row.owner === "conversation"
      ? controller.conversations.find(
          (t) => t.id === row.ownerID && t.projectID === projectID && !t.archivedAt,
        )
      : undefined;
  const task = (row: RunView) =>
    row.state.jobID
      ? desk.job(projectID, row.state.jobID)
      : row.owner === "job" || row.owner === "planner"
        ? desk.job(projectID, row.ownerID)
        : undefined;
  const title = (v: RunView) => anonymizeText(task(v)?.goal || thread(v)?.title || kind(v));
  async function requestStop(row: RunView) {
    stop(row.id);
    issue("");
    try {
      await agentKernel.stop(projectID, row.id);
    } catch {
      issue("操作没有完成，请返回原任务核对。");
    } finally {
      stop("");
    }
  }
  const exportTrace = (row: RunView) => {
    // Export relative times and rendered event names only, never owner IDs or project content.
    const data = {
      schema: 1,
      entry: kind(row),
      result: statuses[row.state.status],
      modelRequests: row.state.requests,
      operations: row.state.actions,
      events: row.events.map((e) => ({
        sequence: e.seq,
        ms: e.at - row.created,
        action: e.type === "node" ? e.node : describe(e),
        ...("stage" in e ? { stage: e.stage + 1 } : {}),
      })),
    };
    downloadText("运行记录.json", JSON.stringify(data, null, 2), "application/json");
  };
  return (
    <section className="exec-history" aria-label="项目运行记录">
      <div className="exec-head">
        <div role="group" aria-label="按运行状态筛选">
          {[
            ["all", "全部"],
            ["active", "运行中"],
            ["attention", "需关注"],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              onClick={() => {
                setFilter(id);
                inspect("");
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          disabled={!records.some((v) => ended(v.state.status))}
          onClick={async () => {
            if (!confirm("清空本项目已结束的运行记录？对话、任务、实验和审批结果都会保留。")) return;
            try {
              await agentKernel.clearFinished(projectID);
              choose("");
              issue("");
            } catch {
              issue("暂时无法清空本机记录。");
            }
          }}
        >
          清空历史记录
        </button>
      </div>
      {agentKernel.issue(projectID) && (
        <small role="status">部分运行记录无法加载或写入，请以对话和项目任务为准。</small>
      )}
      {error && <p role="alert">{error}</p>}
      {!current ? (
        <div className="exec-empty">
          <Icon name="history" size={30} />
          {loading
            ? "正在读取记录…"
            : records.length
              ? "没有符合条件的运行"
              : "完成一次对话或任务后，可在这里查看运行过程。"}
        </div>
      ) : (
        <div className="exec-columns">
          <div className="exec-list" aria-label="最近运行">
            {shown.map((v) => (
              <button
                key={v.id}
                data-entry={v.state.path}
                data-owner={v.owner}
                data-outcome={v.state.status}
                aria-pressed={v === latest}
                onClick={() => {
                  choose(seriesKey(v));
                  inspect("");
                }}
              >
                <span>
                  <Icon name={icons[v.state.path]} size={15} />
                  {kind(v)}
                  <time>{stamp(v.created)}</time>
                </span>
                <strong title={title(v)}>{title(v)}</strong>
                <small
                  data-tone={
                    attention(v.state.status) ? "attention" : ended(v.state.status) ? "idle" : "live"
                  }
                >
                  {statuses[v.state.status]}
                </small>
              </button>
            ))}
          </div>
          <section className="exec-details" data-phase={current.state.status}>
            <div className="exec-inline">
              <strong>{kind(current)}</strong>
              <span role="status">{statuses[current.state.status]}</span>
            </div>
            {attempts.length > 1 && (
              <select
                aria-label="同一任务的运行记录"
                className="exec-attempt"
                value={current.id}
                onChange={(e) => inspect(e.target.value)}
              >
                {attempts.map((v, i) => (
                  <option key={v.id} value={v.id}>
                    {i === 0 ? "最近一次" : "第 " + (attempts.length - i) + " 次"} · {kind(v)} ·{" "}
                    {statuses[v.state.status]} · {stamp(v.created)}
                  </option>
                ))}
              </select>
            )}
            <Timeline key={current.id} row={current} />
            <div className="exec-controls">
              {current.canStop && (
                <button className="exec-stop" disabled={!!stopping} onClick={() => void requestStop(current)}>
                  {current.owner === "job" || current.owner === "experiment" ? "暂停运行" : "停止运行"}
                </button>
              )}
              {thread(current) && (
                <button
                  onClick={() => {
                    desk.close();
                    onThread(current.ownerID);
                  }}
                >
                  返回对话
                </button>
              )}
              {task(current) && (
                <button onClick={() => desk.open(projectID, "tasks", current.state.jobID ?? current.ownerID)}>
                  查看任务
                </button>
              )}
              <button onClick={() => exportTrace(current)}>
                <Icon name="download" size={14} />
                导出脱敏轨迹
              </button>
            </div>
          </section>
        </div>
      )}
      <small className="exec-foot">
        按项目保留最近 100 次运行。标题取自原记录，导出时只包含运行阶段、状态、计数和相对时间。
      </small>
    </section>
  );
}
