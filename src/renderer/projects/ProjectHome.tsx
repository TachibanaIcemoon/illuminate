import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { memory, statuses } from "../desk/domain";
import { projectTopics } from "../research/studyProgress";
import type { ResearchController } from "../research/useResearchConversations";
import type { HplcBatchSummary } from "../../shared/hplc/types";
import type { Paper } from "../../shared/models";
import type { ProjectAssetSummary } from "./types";
import { anonymizeText as safe } from "../../shared/anonymize";
import "./home.css";

type Props = {
  id: string;
  research: ResearchController;
  assets: ProjectAssetSummary[];
  papers: readonly Paper[];
  onPaper: (id: string) => void;
  onChat: (id: string) => void;
  onBatch: (id: string) => void;
};
export function ProjectHome({ id, research, assets, papers, onPaper, onChat, onBatch }: Props) {
  const { desk } = research;
  useSyncExternalStore(desk.subscribe, desk.snapshot);
  const [batches, setBatches] = useState<HplcBatchSummary[]>([]),
    [issue, report] = useState(""),
    [draft, edit] = useState<string>(),
    [waiting, block] = useState(false);
  const book = desk.book(id),
    jobs = book?.jobs ?? [];
  const notes = book?.memories.filter((m) => m.confirmed) ?? [];
  const goal =
    notes.find((m) => m.category === "目标" && !m.automatic) ?? notes.find((m) => m.category === "目标");
  const conclusion = notes.find((m) => m.category === "结论");
  const threads = research.conversations
    .filter((c) => !c.archivedAt && c.projectID === id && c.messages.length)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const topics = projectTopics(threads, id);
  const current = jobs
    .filter((j) => j.state !== "complete" && j.state !== "cancelled")
    .sort((a, b) => b.updated - a.updated);
  const [section, choose] = useState<"work" | "paper" | "batch" | "memory">("work");
  useEffect(() => {
    let live = true;
    void desk.load(id).catch((e) => {
      if (live) report(e.message);
    });
    void desk
      .batches(id)
      .then((b) => {
        if (live) setBatches(b.filter((x) => !x.projectID || x.projectID === id));
      })
      .catch(() => {
        if (live) report("暂时无法读取批次，请从 HPLC 工作区核对。");
      });
    return () => {
      live = false;
    };
  }, [desk, id]);
  async function save() {
    if (!draft?.trim()) return;
    block(true);
    try {
      await desk.remember(id, {
        ...memory("目标", draft),
        ...(goal && !goal.automatic ? { id: goal.id } : {}),
        pinned: true,
      });
      edit(undefined);
      report("");
    } catch (e) {
      report((e as Error).message);
    } finally {
      block(false);
    }
  }
  return (
    <section className="project-home" aria-label="项目工作台">
      <header>
        <div>
          <span>项目目标</span>
          {draft === undefined ? <h2>{goal ? safe(goal.text) : "还没有设置研究目标"}</h2> : null}
        </div>
        {draft === undefined && (
          <button onClick={() => edit(goal ? safe(goal.text) : "")}>
            <Icon name="compose" size={15} />
            {goal ? "修改" : "设定目标"}
          </button>
        )}
      </header>
      {draft !== undefined && (
        <div className="home-goal">
          <textarea
            aria-label="项目研究目标"
            rows={2}
            maxLength={1000}
            placeholder="本项目要回答的研究问题"
            value={draft}
            onChange={(e) => edit(e.target.value)}
          />
          <small>保存为已确认的项目记忆</small>
          <button disabled={waiting} onClick={() => edit(undefined)}>
            取消
          </button>
          <button disabled={waiting || !draft.trim()} onClick={() => void save()}>
            保存目标
          </button>
        </div>
      )}
      {conclusion && <p>阶段结论　{safe(conclusion.text)}</p>}
      <nav aria-label="项目概览">
        <button aria-pressed={section === "work"} onClick={() => choose("work")}>
          <Icon name="tasks" size={16} />
          待跟进 <b>{current.length}</b>
        </button>
        <button aria-pressed={section === "paper"} onClick={() => choose("paper")}>
          <Icon name="library" size={16} />
          文献 <b>{papers.length}</b>
        </button>
        <button aria-pressed={section === "batch"} onClick={() => choose("batch")}>
          <Icon name="flask" size={16} />
          实验与批次 <b>{topics.length + batches.length}</b>
        </button>
        <button aria-pressed={section === "memory"} onClick={() => choose("memory")}>
          <Icon name="note" size={16} />
          已确认记忆 <b>{notes.length}</b>
        </button>
      </nav>
      <div className="home-rows" key={section}>
        {section === "work" && (
          <>
            {current.slice(0, 3).map((j) => (
              <button key={j.id} onClick={() => desk.open(id, "tasks", j.id)}>
                <span>{safe(j.goal || "任务草稿")}</span>
                <small>
                  {statuses[j.state]} · {j.steps.filter((s) => s.done || s.skipped).length}/{j.steps.length}
                </small>
              </button>
            ))}
            {threads.slice(0, current.length ? 1 : 3).map((t) => (
              <button key={t.id} onClick={() => onChat(t.id)}>
                <span>{safe(t.title)}</span>
                <small>继续对话</small>
              </button>
            ))}
            <button onClick={() => desk.open(id, "tasks")}>
              <span>{jobs.length ? "所有任务 · " + jobs.length : "新建任务"}</span>
              <small>打开任务中心 →</small>
            </button>
          </>
        )}
        {section === "paper" &&
          (papers.length ? (
            papers.map((p) => (
              <button key={p.id} onClick={() => onPaper(p.id)}>
                <span>{safe(p.title || p.filename)}</span>
                <small>阅读原文 →</small>
              </button>
            ))
          ) : (
            <small>在项目工具里关联文献文件夹，或从文献工作台关联论文。</small>
          ))}
        {section === "batch" && (
          <>
            {topics.map((t, i) => (
              <button
                key={i}
                onClick={() => {
                  try {
                    research.resumeStudy(t.pointer);
                  } catch (e) {
                    report((e as Error).message);
                  }
                }}
              >
                <span>{safe(t.title)}</span>
                <small>
                  第 {t.round} 轮 · 待回填 {t.pending.length}
                </small>
              </button>
            ))}
            {batches.map((b) => (
              <button key={b.id} onClick={() => onBatch(b.id)}>
                <span>{safe(b.name)}</span>
                <small>HPLC · {b.samples} 个样品</small>
              </button>
            ))}
            {!topics.length && !batches.length && <small>当前项目还没有实验轮次或关联批次。</small>}
          </>
        )}
        {section === "memory" && (
          <>
            {notes.map((m) => (
              <button key={m.id} onClick={() => desk.open(id, "memory")}>
                <span>{safe(m.text)}</span>
                <small>{m.category}</small>
              </button>
            ))}
            <button onClick={() => desk.open(id, "memory")}>
              <span>管理项目记忆</span>
              <small>查看待确认项 →</small>
            </button>
          </>
        )}
      </div>
      <footer>
        <button
          onClick={(e) =>
            e.currentTarget
              .closest(".project-assets-pane")
              ?.querySelector(".project-local-folder-panel")
              ?.scrollIntoView({ block: "start" })
          }
        >
          本地文件夹
        </button>
        <button
          onClick={(e) =>
            e.currentTarget
              .closest(".project-assets-pane")
              ?.querySelector(".project-saved-header")
              ?.scrollIntoView({ block: "start" })
          }
        >
          项目资料与笔记 · {assets.length}
        </button>
        <button onClick={() => desk.open(id, "activity")}>用量与操作</button>
      </footer>
      {issue && <small role="alert">{issue}</small>}
    </section>
  );
}
