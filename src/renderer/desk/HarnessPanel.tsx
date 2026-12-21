import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { LaunchIcon } from "../components/LaunchIcon";
import { downloadText } from "../utils/download";
import type { ResearchDesk } from "./engine";
import { steps, statuses, type Action, type Job, type Notebook } from "./domain";
import {
  acceptance,
  completedCount,
  contract,
  elapsed,
  limits,
  lockedStep,
  pendingHandoffs,
  runSummary,
  userReport,
  type Goal,
  type Limits,
  type WorkMode,
} from "./contract";
import { jobOutcome } from "./planning";
import { queries } from "./literatureGoal";
import "./harness.css";

const modes = [
  ["agent", "Agent"],
  ["persistent", "持续执行"],
] as const;
const title = (mode: WorkMode) => (mode === "persistent" ? "持续执行" : "Agent");
const time = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + " 分 " + String(s % 60).padStart(2, "0") + " 秒";
};
function Duration({ job }: { job: Job }) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!job.since) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [job.since]);
  return <>{time(elapsed(job))}</>;
}

type Edit = (patch: Parameters<ResearchDesk["edit"]>[2]) => void;
export function RunSettings({ job: j, edit, editable }: { job: Job; edit: Edit; editable: boolean }) {
  const l = contract(j),
    spec = j.goalCheck;
  const patch = (p: Partial<Limits>) => edit({ limits: { ...l, ...p } });
  const change = (p: Partial<Goal>) => spec && edit({ goalCheck: { ...spec, ...p } });
  const libraries = j.steps.filter((s) => !s.skipped && s.action === "library");
  const counts = acceptance(j);
  const hasProof = libraries.some(lockedStep);
  return (
    <section className="run-settings" aria-label="任务运行设置">
      <div className="desk-row">
        {editable ? (
          <div className="run-segment" role="group" aria-label="执行方式">
            {modes.map(([id, t]) => (
              <button
                key={id}
                type="button"
                aria-pressed={l.mode === id}
                onClick={() => {
                  if (id === l.mode) return;
                  const { minutes, maxCalls, retries, updateMinutes, parallel } = limits(id, j.goal);
                  patch({ mode: id, minutes, maxCalls, retries, updateMinutes, parallel });
                }}
              >
                {t}
              </button>
            ))}
          </div>
        ) : (
          <b>{title(l.mode)}</b>
        )}
        <small className="run-metrics">
          <Duration job={j} /> · {j.requests ?? 0}/{l.maxCalls} 次请求
          {j.price && " · 预算已占 ¥" + (j.spent ?? 0).toFixed(4)}
          {l.yuan !== undefined && (j.price ? " / ¥" : " · 上限 ¥") + l.yuan}
        </small>
      </div>
      {editable &&
        pendingHandoffs(j.goal,j.steps).map((t) => (
          <small key={t} className="run-advice">
            {t}
          </small>
        ))}
      {editable && (
        <details className="run-options">
          <summary>
            预算与权限 · {l.minutes} 分钟{l.mode === "persistent" && " · 最多重试 " + l.retries + " 次"}
          </summary>
          <div className="run-fields">
            <label>
              运行分钟
              <input
                type="number"
                aria-label="运行时长上限"
                min="1"
                max="600"
                value={l.minutes || ""}
                onChange={(e) => patch({ minutes: +e.target.value })}
              />
            </label>
            <label>
              请求上限
              <input
                type="number"
                min="1"
                max="200"
                value={l.maxCalls || ""}
                onChange={(e) => patch({ maxCalls: +e.target.value })}
              />
            </label>
            <label>
              费用上限（元）
              <input
                type="number"
                aria-label="费用上限"
                min="0"
                step="any"
                placeholder="未设置"
                value={l.yuan ?? ""}
                onChange={(e) => patch({ yuan: e.target.value === "" ? undefined : +e.target.value })}
              />
            </label>
            {l.mode === "persistent" && (
              <label>
                临时错误重试
                <input
                  type="number"
                  min="0"
                  max="5"
                  value={l.retries}
                  onChange={(e) => patch({ retries: +e.target.value })}
                />
              </label>
            )}
            <label>
              进度记录间隔（分）
              <input
                type="number"
                min="1"
                max="600"
                value={l.updateMinutes || ""}
                onChange={(e) => patch({ updateMinutes: +e.target.value })}
              />
            </label>
          </div>
          <div className="desk-row">
            {(
              [
                ["network", "联网检索"],
                ["model", "模型请求"],
                ["useMemory", "项目记忆"],
                ["python", "本机 Python 计算"],
                ["parallel", "并行执行独立步骤"],
              ] as const
            ).map(([id, name]) => (
              <label key={id}>
                <input type="checkbox" checked={l[id]} onChange={(e) => patch({ [id]: e.target.checked })} />
                {name}
              </label>
            ))}
          </div>
          {j.steps.some((s) => s.action === "review" && !s.skipped) && (
            <label className="desk-row">
              <input
                type="checkbox"
                checked={!!l.independentReview}
                onChange={(e) => patch({ independentReview: e.target.checked })}
              />
              双重复核 · 先独立检查原始证据，再对照上游分析。每个复核步骤额外请求一次模型。
            </label>
          )}
          <small>时长与次数按任务累计。模型调用前按单价预留费用，实际计费以服务商为准。</small>
          <small>退出软件后任务暂停，重新打开可确认继续。后台无终端和工作文件写入权限。</small>
        </details>
      )}
      {spec && !!libraries.length && (
        <>
          <div className="desk-row run-target">
            <Icon name="library" size={17} />
            <b>文献验收</b>
            {editable && !hasProof ? (
              <>
                <label>
                  目标
                  <input
                    type="number"
                    aria-label="目标篇数"
                    min="1"
                    max="200"
                    placeholder="不限"
                    value={spec.count ?? ""}
                    onChange={(e) => change({ count: e.target.value ? +e.target.value : undefined })}
                  />
                  篇
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={spec.requireDoi}
                    onChange={(e) => change({ requireDoi: e.target.checked })}
                  />
                  仅计入已核验 DOI
                </label>
              </>
            ) : (
              <span>
                {counts.count}
                {counts.requested ? "/" + counts.requested : ""} 篇 · DOI 已核验 {counts.verified} 条
              </span>
            )}
            {spec.yearFrom && (
              <small>
                {spec.yearFrom}–{spec.yearTo} 年
              </small>
            )}
          </div>
          {spec.count !== undefined && (hasProof || !editable) && (
            <progress
              className="run-progress"
              aria-label="文献目标进度"
              max={Math.max(1, spec.count)}
              value={counts.count}
            />
          )}
          {!editable && <small>按 DOI 和标题去重，统计候选题录。相关性和全文仍需核对。</small>}
          {editable && (
            <details className="run-options" key={String(hasProof)} open={hasProof || undefined}>
              <summary>
                检索与补检词 · {libraries.reduce((n, s) => n + queries(s.text, spec).length, 0)} 组
              </summary>
              <label>
                题名或摘要必含词
                <input
                  type="text"
                  maxLength={180}
                  aria-label="文献必含词"
                  value={spec.keywords ?? ""}
                  disabled={hasProof}
                  placeholder="可选，多项用逗号分隔，每项都要出现"
                  onChange={(e) => change({ keywords: e.target.value })}
                />
              </label>
              {l.mode === "persistent" && l.model && !libraries.some((s) => s.suggestions) && (
                <label>
                  <input
                    type="checkbox"
                    aria-label="建议新词"
                    checked={!!spec.propose}
                    onChange={(e) => change({ propose: e.target.checked })}
                  />
                  词组用尽时让 AI 建议新词（可能计费，选择后才检索）
                </label>
              )}
              {!!libraries.some((s) => s.suggestions?.length) && (
                <div className="run-hints">
                  <small>AI 备选词，点击添加</small>
                  {libraries
                    .flatMap((s) => s.suggestions ?? [])
                    .map((term, i) => (
                      <button
                        key={i}
                        type="button"
                        disabled={
                          spec.alternatives.includes(term) || spec.alternatives.filter(Boolean).length >= 5
                        }
                        onClick={() => change({ alternatives: [...spec.alternatives.filter(Boolean), term] })}
                      >
                        {term} ＋
                      </button>
                    ))}
                </div>
              )}
              <div className="run-terms">
                {libraries
                  .flatMap((s) => queries(s.text, spec))
                  .map((term, i) => (
                    <span key={i}>{term}</span>
                  ))}
              </div>
              <textarea
                rows={2}
                aria-label="补充检索词"
                maxLength={820}
                placeholder="补充公开检索词，每行一组，最多 5 组"
                value={spec.alternatives.join("\n")}
                onChange={(e) => change({ alternatives: e.target.value.split("\n") })}
              />
              <small>文献服务接收检索词、年份和待核验 DOI。必含词在本机筛选，已查过的词不会重复提交。</small>
            </details>
          )}
        </>
      )}
    </section>
  );
}

export function RunLog({ job }: { job: Job }) {
  const events = job.events ?? [];
  if (!events.length) return null;
  return (
    <details className="run-log">
      <summary>执行记录 · {events.length} 条</summary>
      {job.uncertain ? <p>有 {job.uncertain} 次请求未收到完整用量回执，已保留对应费用预估。</p> : null}
      <button
        type="button"
        title="只包含状态、次数和时间，不含题录、对话或项目内容"
        onClick={() =>
          downloadText("执行记录.json", JSON.stringify(runSummary(job), null, 2), "application/json")
        }
      >
        导出脱敏记录
      </button>
      <ol>
        {events.map((item, i) => (
          <li key={i} data-event={item.kind}>
            <time>{new Date(item.at).toLocaleTimeString("zh-CN", { hour12: false })}</time>
            <span>
              {item.index !== undefined && item.index >= 0 ? "第 " + (item.index + 1) + " 步 · " : ""}
              {item.text}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}
export function exportRun(job: Job) {
  downloadText("任务结果.md", userReport(job));
}

export function RunCard({ desk, project, id }: { desk: ResearchDesk; project: string; id: string }) {
  useSyncExternalStore(desk.subscribe, desk.snapshot);
  const job = desk.job(project, id);
  if (!job)
    return (
      <button type="button" className="desk-link" onClick={() => desk.open(project, "tasks", id)}>
        查看任务 ↗
      </button>
    );
  const active = job.inflight ?? [];
  const a = acceptance(job);
  const items = job.steps.map((step, i) => ({ step, i })).filter(({ step }) => !step.skipped);
  const busy = ["running", "queued", "planning"].includes(job.state);
  const current = items.find(({ step, i }) => active.includes(i) && !step.done)?.step;
  const derived =
    current?.action === "library" && current.passes?.length
      ? "继续补检 · 第 " + (current.passes.length + 1) + " 轮"
      : current && steps[current.action];
  const heading =
    busy && derived
      ? derived
      : job.state === "partial" && items.every((i) => i.step.done)
        ? "待复核"
        : statuses[job.state];
  const latest = current?.passes?.at(-1);
  const comment =
    job.issue ||
    (latest && a.requested
      ? "上一轮新增 " + latest.added + " 篇，仍需 " + Math.max(0, (a.requested ?? 0) - a.count) + " 篇。"
      : current?.partial) ||
    (job.state === "complete"
      ? (jobOutcome(job.steps)||job.steps.at(-1)?.result||"查看任务结果")
      : job.state === "draft"
        ? "核对计划后开始执行"
        : title(contract(job).mode));
  return (
    <section className="run-inline" data-run={job.state} aria-label="研究任务进度">
      <button type="button" onClick={() => desk.open(project, "tasks", id)} aria-label="查看任务">
        <Icon name={job.state === "complete" ? "check" : "tasks"} size={19} />
        <span>
          <b>{heading}</b>
          <small>
            {completedCount(job)}/{items.length} 步 · <Duration job={job} />
          </small>
        </span>
        <Icon name="chevron" size={14} />
      </button>
      <progress aria-label="步骤进度" max={items.length || 1} value={completedCount(job)} />
      <div className="run-road">
        {items.map(({ step, i }) => (
          <span key={i} data-live={!step.done && active.includes(i)} data-done={!!step.done}>
            {step.done ? <Icon name="check" size={12} /> : <i />}
            {step.role||steps[step.action]}
          </span>
        ))}
      </div>
      {a.requested && (
        <div className="run-count">
          <span>
            <b>{a.count}</b> / {a.requested} 篇
          </span>
          <span>已核验 DOI {a.verified} 条</span>
        </div>
      )}
      <span className="run-note" title={comment}>
        {comment}
      </span>
      {busy ? (
        <button
          type="button"
          className="run-pause"
          onClick={() => void desk.stop(project, id).catch(desk.alert)}
        >
          暂停
        </button>
      ) : (
        <button type="button" className="run-pause" onClick={() => desk.open(project, "tasks", id)}>
          {job.state === "complete" ? "查看结果" : "查看计划"}
        </button>
      )}
    </section>
  );
}
export function TaskSkills({ desk, book }: { desk: ResearchDesk; book: Notebook }) {
  const off = book.disabled ?? [];
  const active = book.jobs.some((j) => ["running", "planning", "queued"].includes(j.state));
  const marks: Record<Action, string> = {
    extension:"settings", script:"terminal",
    file:"project", command:"terminal", patch:"terminal", write:"docx", delegate:"research",
    project: "project",
    library: "literature",
    batches: "hplc",
    analyze: "data",
    design: "design",
    review: "optimization",
    report: "docx",
    python: "calculator",
    cell: "terminal",
    compare: "preview",
  };
  const info: Record<Action, string> = {
    extension:"按确认的参数调用本项目的外部 MCP 工具。",
    script:"核对路径后运行工作目录中的 Python 或 Node.js 脚本。",
    file:"在项目内读取指定的文本、代码或 Word 文档。",
    delegate:"分配独立角色，只接收其依赖的任务结果。",
    command:"核对本机工作目录和命令，逐次授权后执行。",
    patch:"读取原文并提出精确替换，确认差异后应用。",
    write:"核对正文和路径后创建本地文本文件。",
    library: "只发送审核过的检索词，核对 DOI、年份和重复记录。",
    project: "读取本项目的对话、记忆、资料和所选论文。",
    batches: "检查已关联的 HPLC 批次、缺峰、重复进样和定量状态。",
    compare: "按选定论文提取条件，校对页码和引文。",
    cell: "逐行计算数值和样本统计，仅支持限定的 Python 语法。",
    python: "调用本地数学引擎进行求根、求导和积分复算。",
    analyze: "基于已取得的上游回执进行分析。",
    design: "生成供人工核对的方案草案。",
    review: "检查矛盾、缺失数据和引用。",
    report: "整理结论和已核对的来源。",
  };
  return (
    <>
      <div className="desk-row">
        <h3>任务技能</h3>
        <small>本项目 · 已启用 {Object.keys(steps).length - off.length} 项</small>
      </div>
      <small>
        控制后台任务允许调用的步骤。停用后，计划仍可编辑。
        {active ? "请先暂停当前任务再更改。" : "主对话的技能可在「浏览全部」中管理。"}
      </small>
      <div className="run-skills">
        {(Object.keys(steps) as Action[]).map((id) => (
          <label key={id}>
            <LaunchIcon id={marks[id]} icon="tasks" />
            <span>
              <b>{steps[id]}</b>
              <small>{info[id]}</small>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={"启用" + steps[id]}
              disabled={active}
              checked={!off.includes(id)}
              onChange={(e) =>
                void desk
                  .update(book.projectID, {
                    disabled: e.target.checked ? off.filter((a) => a !== id) : [...off, id],
                  })
                  .catch(desk.alert)
              }
            />
          </label>
        ))}
      </div>
    </>
  );
}
