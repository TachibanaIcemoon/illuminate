import { useState } from "react";
import { reindex } from "../../core/agents/planner/dependencies";
import type { ResearchDesk } from "./engine";
import { type Job, type Notebook, type Action, steps, statuses } from "./domain";
import { auditSteps, dependencies, difference, followup, jobsByRole } from "./workflows";
import { contract, lockedStep } from "./contract";
import { anonymizeText as safe } from "../../shared/anonymize";
import { Icon } from "../components/Icon";
import "./flows.css";
const presets: { title: string; goal: string; actions: [Action, string][] }[] = [
  {
    title: "每周文献跟踪",
    goal: "只查 20 篇关于「锂离子电池」的文献，核验 DOI",
    actions: [["library", "锂离子电池"]],
  },
  {
    title: "论文条件对照",
    goal: "从选定论文提取反应条件，复核证据并汇总可比项",
    actions: [
      ["compare", "按原文逐篇提取条件和证据"],
      ["analyze", "评估条件的可比性和主要差异"],
      ["review", "逐条复核页码、单位、样品归属和矛盾"],
      ["report", "整理条件表和不确定性"],
    ],
  },
  {
    title: "本地色谱复核",
    goal: "仅本地核对 HPLC 批次和项目记录",
    actions: [
      ["project", "检查样本关联与实验记录"],
      ["batches", "核对异常、缺失值和定量状态"],
    ],
  },
  {
    title: "调研与审阅",
    goal: "归纳本项目资料与主题文献，报告矛盾与缺口",
    actions: [
      ["project", "查找本项目资料"],
      ["library", ""],
      ["analyze", "分析证据与局限"],
      ["review", "独立检查数据和出处"],
      ["report", "保留异议并整理报告"],
    ],
  },
];
export function Flows({ desk, book }: { desk: ResearchDesk; book: Notebook }) {
  const flows = book.flows ?? [],
    id = book.projectID;
  const act = (fn: () => unknown) => {
    void Promise.resolve().then(fn).catch(desk.alert);
  };
  return (
    <div className="flow-list">
      <div className="desk-row">
        <h3>新建工作流</h3>
        <small>选择起点，再调整目标、步骤和权限。</small>
      </div>
      <div className="flow-presets">
        {presets.map((p, index) => (
          <button
            className="desk-card"
            key={p.title}
            onClick={() =>
              act(() =>
                desk.draft(
                  id,
                  p.goal,
                  [],
                  undefined,
                  p.actions.map(([action, text]) => ({ action, text })),
                  "persistent",
                ),
              )
            }
          >
            <strong>
              <Icon
                name={index === 0 ? "library" : index === 1 ? "book" : index === 2 ? "spectrum" : "spark"}
                size={17}
              />
              {p.title}
            </strong>
            <small>{p.actions.map(([a]) => steps[a]).join(" → ")}</small>
          </button>
        ))}
      </div>
      <h3>项目工作流 · {flows.length}</h3>
      {!flows.length && (
        <p className="desk-empty">在任一计划的「保存为工作流」中保存步骤，之后可换用新的论文和批次。</p>
      )}
      {flows.map((r) => {
        const last = book.jobs.find((j) => j.flowID === r.id);
        return (
          <section key={r.id} className="desk-card">
            <div className="desk-row">
              <b>{safe(r.title)}</b>
              <button className="desk-primary desk-end" onClick={() => act(() => desk.openFlow(id, r.id))}>
                使用工作流
              </button>
            </div>
            <p>{safe(r.goal)}</p>
            <small>{r.steps.map((s) => steps[s.action]).join(" → ")}</small>
            <div className="desk-row">
              {!!r.interval && (
                <>
                  <small>
                    {r.auto ? "自动检索" : "定时草稿"} · {r.interval === 1 ? "每日" : "每周"} ·{" "}
                    {r.next ? "下次 " + new Date(r.next).toLocaleString() : "已暂停"}
                  </small>
                  <button onClick={() => act(() => desk.reviseFlow(id, r.id, r.next ? "pause" : "resume"))}>
                    {r.next ? "暂停定时" : "恢复定时"}
                  </button>
                </>
              )}
              {last && (
                <button onClick={() => desk.open(id, "tasks", last.id)}>
                  上次任务 · {statuses[last.state]}
                </button>
              )}
              <button
                className="desk-end"
                onClick={() => {
                  if (confirm("移除工作流并停止后续定时？已创建的任务会保留。"))
                    act(() => desk.reviseFlow(id, r.id, "remove"));
                }}
              >
                移除
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
export function FlowTools({
  desk,
  job: j,
  book,
  editable,
  loading,
}: {
  desk: ResearchDesk;
  job: Job;
  book: Notebook;
  editable: boolean;
  loading: boolean;
}) {
  const [title, name] = useState(""),
    [interval, period] = useState<0 | 1 | 7>(0),
    [auto, enable] = useState(false),
    [saving, mark] = useState(false);
  const [drag, move] = useState<number>();
  const groups = dependencies(j),
    advice = followup(j),
    flags = auditSteps(j),
    only = j.steps.filter((s) => !s.skipped);
  const permitted = interval > 0 && only.length === 1 && only[0].action === "library" && contract(j).network;
  const act = (fn: () => unknown) => {
    void Promise.resolve().then(fn).catch(desk.alert);
  };
  const fresh = j.flowID ? difference(j, book) : [];
  const ready = !!title.trim() && !saving;
  const reviewPlan = () => {
    if (!advice?.next) return;
    act(() => desk.edit(j.projectID, j.id, { steps: advice.next }));
  };
  function drop(i: number) {
    if (
      !editable ||
      drag === undefined ||
      drag === i ||
      j.steps.slice(Math.min(drag, i), Math.max(drag, i) + 1).some(lockedStep)
    )
      return;
    const next = [...j.steps];
    next.splice(i, 0, ...next.splice(drag, 1));
    act(() => desk.edit(j.projectID, j.id, { steps: reindex(j.steps,next) }));
    move(undefined);
  }
  return (
    <section className="flow-tools">
      <div className="flow-strip" aria-label="步骤执行顺序">
        {groups.map((g, q) => (
          <div className="flow-pair" key={q}>
            {q > 0 && <Icon name="arrow-right" size={13} />}
            <div>
              {g.map((i) => {
                const s = j.steps[i];
                return (
                  <button
                    key={i}
                    title={jobsByRole[s.action][1]}
                    draggable={editable && !lockedStep(s)}
                    onDragStart={(e) => {
                      move(i);
                      e.dataTransfer.setData("application/x-illuminate-step", String(i));
                    }}
                    onDragEnd={() => move(undefined)}
                    onDragOver={(e) => {
                      if (drag !== undefined) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      drop(i);
                    }}
                    onClick={(e) =>
                      e.currentTarget
                        .closest(".desk-body")
                        ?.querySelectorAll(".desk-step")
                        [i]?.scrollIntoView({ block: "nearest" })
                    }
                    data-progress={s.done&&s.exitCode!=null&&s.exitCode!==0 ? "failed" : s.done ? "done" : j.inflight?.includes(i) ? "active" : "pending"}
                  >
                    {s.done ? s.exitCode!=null&&s.exitCode!==0?"! ":"✓ " : i + 1 + " "}
                    {s.role||(s.action==="command"&&j.steps[i-1]?.action==="patch"?"复测":jobsByRole[s.action][0])}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {flags.length > 0 && <small role="alert">{flags.join("；")}</small>}
      {!!j.flowID && only.some((s) => s.action === "library" && s.sources?.length) && (
        <details>
          <summary>比本工作流以往结果新增 {fresh.length} 篇</summary>
          {fresh.map((s, i) => (
            <p key={i}>
              {safe(s.title)} · {s.doi}
            </p>
          ))}
        </details>
      )}
      {advice && !loading && (
        <div className="desk-row">
          <small>{advice.hint}</small>
          {advice.next && editable && <button onClick={reviewPlan}>加入复核</button>}
          {advice.reason === "search" && (
            <button
              onClick={(e) => {
                const parent = e.currentTarget.closest(".desk-body");
                const el = parent?.querySelector<HTMLTextAreaElement>('[aria-label="补充检索词"]');
                el?.closest("details")?.setAttribute("open", "");
                el?.focus();
              }}
            >
              补充词组
            </button>
          )}
        </div>
      )}
      {!loading && (
        <details>
          <summary>保存为工作流</summary>
          <div className="desk-row">
            <input
              aria-label="工作流名称"
              maxLength={48}
              value={title}
              placeholder="工作流名称"
              onChange={(e) => name(e.target.value)}
            />
            <select
              aria-label="运行周期"
              value={interval}
              onChange={(e) => {
                period(+e.target.value as 0 | 1 | 7);
                enable(false);
              }}
            >
              <option value={0}>手动使用</option>
              <option value={1}>每日</option>
              <option value={7}>每周</option>
            </select>
            <button
              disabled={!ready}
              onClick={async () => {
                mark(true);
                try {
                  await desk.saveFlow(j, title, interval, permitted && auto);
                } catch (e) {
                  desk.alert(e);
                } finally {
                  mark(false);
                }
              }}
            >
              保存工作流
            </button>
          </div>
          <small>保留目标、步骤文本与预算配置。使用时重新选择论文和批次，复核代码及公开检索词。</small>
          {!!interval && (
            <small>
              应用运行时检查到期时间，退出期间错过的周期仅补一次。上期未完成时暂缓。默认只生成草稿。
            </small>
          )}
          {permitted && (
            <label>
              <input type="checkbox" checked={auto} onChange={(e) => enable(e.target.checked)} />
              到期自动发送已确认的公开检索词（含补检词），每期最多 10 次请求，不调用模型或下载全文。
            </label>
          )}
        </details>
      )}
    </section>
  );
}
