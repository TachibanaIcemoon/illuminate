import { useState } from "react";
import { Icon } from "../components/Icon";
import { searchConversationSkills, type ConversationSkill } from "./conversationSkills";
import "./skills.css";

export function SkillsWorkspace({ ready, onUse, onOpen }: {
  ready: boolean;
  onUse(skill: ConversationSkill): void;
  onOpen(skill: ConversationSkill): void;
}) {
  const [query, setQuery] = useState("");
  const skills = searchConversationSkills(query);
  return (
    <section className="skills-workspace" aria-label="研究技能">
      <header className="skills-list-heading">
        <label className="search-box">
          <Icon name="search" size={16} />
          <input aria-label="搜索技能" value={query} onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索技能" />
        </label>
      </header>
      <div className="skills-card-list">
        {skills.map((skill) => (
          <article key={skill.id} className="skill-catalogue-row" data-skill={skill.id}>
            <Icon name={skill.icon} size={21} />
            <div className="skill-catalogue-text">
              <h3>{skill.title} <code>{skill.command}</code></h3>
              <p>{skill.description}</p>
            </div>
            <div className="skill-catalogue-actions">
              {Boolean(skill.workspace || skill.id === "settings") && (
                <button type="button" className="button secondary-button" disabled={!ready} onClick={() => onOpen(skill)}>
                  {skill.id === "settings" ? "打开设置" : skill.id === "research" ? "查看研究记录" : "打开工作区"}
                </button>
              )}
              <button type="button" className="button secondary-button skill-use-button" disabled={!ready}
                onClick={() => onUse(skill)}>加入对话</button>
            </div>
          </article>
        ))}
        {!skills.length && <p className="skills-no-match">没有匹配的技能。</p>}
      </div>
    </section>
  );
}
