import { usePersonal } from "../personal/context";
import type { ResearchDesk } from "../desk/engine";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Icon } from "../components/Icon";
import { LaunchIcon } from "../components/LaunchIcon";
import { searchConversationSkills, toolTitles, type ConversationSkill } from "./conversationSkills";
import "./skills.css";

export function SkillsWorkspace({
  ready,
  onUse,
  onOpen,
  desk,
  projectID,
}: {
  desk: ResearchDesk;
  projectID: string;
  ready: boolean;
  onUse(skill: ConversationSkill): void;
  onOpen(skill: ConversationSkill): void;
}) {
  const [query, setQuery] = useState("");
  const [filter, chooseFilter] = useState<"all" | "enabled" | "disabled">("all");
  useSyncExternalStore(desk.subscribe, desk.snapshot);
  useEffect(() => {
    void desk.load(projectID).catch(desk.alert);
  }, [desk, projectID]);
  const personal = usePersonal();
  const book = desk.book(projectID);
  const off = book?.chatDisabled ?? [];
  const custom =
    personal?.tools.filter((t) => {
      const disabled = off.some((id) => id === t.skill);
      return (
        (t.title + " " + t.template).toLowerCase().includes(query.trim().toLowerCase()) &&
        (filter === "all" || disabled === (filter === "disabled"))
      );
    }) ?? [];
  const skills = searchConversationSkills(query).filter(
    (skill) => filter === "all" || off.includes(skill.id) === (filter === "disabled"),
  );
  const set = (patch: Parameters<ResearchDesk["update"]>[1]) =>
    void desk.update(projectID, patch).catch(desk.alert);
  return (
    <section className="skills-workspace" aria-label="研究技能">
      <header className="skills-list-heading">
        <h2>对话技能</h2>
        {personal && (
          <button className="button secondary-button" onClick={() => personal.create()}>
            <Icon name="plus" size={15} />
            新建工具
          </button>
        )}
        <div className="skill-tabs" role="group" aria-label="技能状态">
          {(["all", "enabled", "disabled"] as const).map((id, i) => (
            <button type="button" key={id} aria-pressed={id === filter} onClick={() => chooseFilter(id)}>
              {["全部", "已启用", "已停用"][i]}
            </button>
          ))}
        </div>
        <label className="search-box">
          <Icon name="search" size={16} />
          <input
            aria-label="搜索技能"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索技能"
          />
        </label>
        <button className="button secondary-button" onClick={() => desk.open(projectID, "skills")}>
          <Icon name="tasks" size={15} />
          后台任务技能
        </button>
      </header>
      <div className="skill-preferences">
        <strong>项目权限</strong>
        <label>
          <input
            type="checkbox"
            disabled={!book || !ready}
            checked={!book?.blockWrites}
            onChange={(e) => set({ blockWrites: !e.target.checked })}
          />
          允许文件修改与终端命令
        </label>
        <small>
          开关限制主对话的技能调用。工作区可手动打开，后台任务单独授权。原有只读限制和确认流程保留。
        </small>
      </div>
      <div className="skills-card-list">
        {custom.map((t) => (
          <article key={t.id} className="skill-catalogue-row personal-skill">
            <LaunchIcon id={t.icon} icon="grid" />
            <div className="skill-catalogue-text">
              <h3>{t.title}</h3>
              <small>自建工具 · {t.project ? "仅当前项目" : "本机所有项目"}</small>
            </div>
            <div className="skill-catalogue-actions">
              <button
                aria-pressed={personal?.favorites.includes(t.id)}
                aria-label={"收藏" + t.title}
                onClick={() => personal?.toggle(t.id)}
              >
                <Icon name="star" size={15} filled={personal?.favorites.includes(t.id)} />
              </button>
              <button onClick={() => personal?.edit(t)}>编辑</button>
              <button onClick={() => personal?.use(t)}>使用</button>
            </div>
          </article>
        ))}
        {skills.map((skill) => (
          <article key={skill.id} className="skill-catalogue-row" data-skill={skill.id}>
            <LaunchIcon id={skill.id} icon={skill.icon} />
            <div className="skill-catalogue-text">
              <h3>
                {toolTitles[skill.id] ?? skill.title} <code>{skill.command}</code>
              </h3>
              <p>{skill.description}</p>
            </div>
            <div className="skill-catalogue-actions">
              {Boolean(skill.workspace || skill.id === "settings") && (
                <button
                  type="button"
                  className="button secondary-button"
                  disabled={!ready}
                  onClick={() => onOpen(skill)}
                >
                  {skill.id === "settings"
                    ? "打开设置"
                    : skill.id === "research"
                      ? "查看研究记录"
                      : "打开工作区"}
                </button>
              )}
              <label className="skill-allow">
                <input
                  type="checkbox"
                  role="switch"
                  checked={!off.includes(skill.id)}
                  disabled={!ready || !book}
                  aria-label={"允许主对话使用" + skill.title}
                  onChange={(e) =>
                    set({
                      chatDisabled: e.target.checked
                        ? off.filter((id) => id !== skill.id)
                        : [...off, skill.id],
                    })
                  }
                />
                <span>{off.includes(skill.id) ? "已停用" : "已启用"}</span>
              </label>
              <button
                type="button"
                className="button secondary-button skill-use-button"
                disabled={!ready || off.includes(skill.id)}
                onClick={() => onUse(skill)}
              >
                加入对话
              </button>
            </div>
          </article>
        ))}
        {!skills.length && !custom.length && <p className="skills-no-match">没有匹配的技能。</p>}
      </div>
    </section>
  );
}
