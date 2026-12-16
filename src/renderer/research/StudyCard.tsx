import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "../components/Icon";
import { downloadText } from "../utils/download";
import { HmfPilotCard } from "./HmfPilotCard";
import { RoundResults } from "./RoundResults";
import { StudyPapers } from "./StudyPapers";
import {
  matrixCsv,
  pilotForStudy,
  presentationRecord,
  studyMarkdown,
  type StudyRecord,
} from "./studyRoute";
import type { ResearchMessage } from "./types";
import "./study.css";

function buildDefaultConditionDraft(study: StudyRecord): string {
  if (study.proposal) {
    const parts = [
      study.proposal.baseline,
      study.proposal.bounds
        ? `调控范围：${study.proposal.bounds}`
        : "调控条件：温度 60-100°C，时间 1-4 小时，催化剂用量 1-5 mol%",
      "拟设置 8 组反应进行第一次初步探索。",
    ];
    return parts.filter(Boolean).join("\n");
  }
  const topic = study.goal.trim();
  if (/HMF|羟甲基糠醛/i.test(topic)) {
    return "反应物与催化剂：以 HMF 为底物，采用 Cu(I)/ABNO 或 TEMPO 催化体系在乙腈中进行有氧氧化。\n调控条件：温度 60-90°C，时间 1-4 小时，催化剂用量 1-5 mol%。\n反应组数：设置 8 组反应进行初步探索。";
  }
  if (/suzuki|偶联|芳基/i.test(topic)) {
    return "反应物与催化剂：芳基卤化物与芳基硼酸（1.2 equiv），采用 Pd 催化剂与碳酸钾碱体系。\n调控条件：温度 65-105°C，时间 2-8 小时，催化剂用量 0.5-3.0 mol%。\n反应组数：设置 8 组反应进行初步探索。";
  }
  return `反应体系：围绕「${topic.slice(0, 60)}」选择代表性反应物与催化体系。\n调控条件：温度 60-100°C，时间 1-5 小时，催化剂用量 1-5 mol%。\n反应组数：设置 8 组反应进行初步探索。`;
}

export function StudyCard({
  message,
  projectID,
  projectName,
  onSave,
  onAttach,
  onContinue,
  onSubmitPrompt,
  onOpenGuidedStudio,
  onOpenPaper,
  onDownloads,
  onDetail,
  full,
  compact,
}: {
  message: ResearchMessage;
  projectID?: string;
  projectName?: string;
  onSave?: () => Promise<void>;
  onAttach?: () => void;
  onContinue?: (prompt: string) => void;
  onSubmitPrompt?: (prompt: string) => void;
  onOpenGuidedStudio?: (payload: {
    topic: string;
    naturalLanguagePlan: string;
    autoGenerateMatrix?: boolean;
  }) => void;
  onOpenPaper?: (id: string) => void;
  onDownloads?: (tab?: "settings") => void;
  onDetail?: () => void;
  full?: boolean;
  compact?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const study = message.study ? presentationRecord(message.study) : undefined;
  const [conditionText, setConditionText] = useState(() =>
    study ? buildDefaultConditionDraft(study) : "",
  );

  useEffect(() => {
    if (study) {
      setConditionText(buildDefaultConditionDraft(study));
    }
  }, [message.id, study?.proposal?.bounds, study?.goal]);

  if (!study) return null;
  const { kind, sources, matrix, query, steps, pending, notices, saved } = study;
  const showPilot = pilotForStudy(study);
  const report =
    kind === "study"
      ? "研究方案"
      : kind === "search"
        ? "文献检索"
        : study.rounds?.conclusion
          ? "阶段报告"
          : study.rounds
            ? "实验结果"
            : "批次复核";

  const save = async () => {
    if (!onSave || saving || saved) return;
    setError("");
    setSaving(true);
    try {
      await onSave();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败，请重试。");
    } finally {
      setSaving(false);
    }
  };

  const confirmPromptAction = onSubmitPrompt ?? onContinue;

  return (
    <section className="study-card" data-kind={kind} aria-label={report}>
      {onDetail && message.state === "complete" && (
        <button type="button" className="result-tile" onClick={onDetail}>
          <Icon
            name={
              kind === "search"
                ? "library"
                : kind === "study"
                  ? "flask"
                  : "chart"
            }
          />
          <span>
            <strong>{report}</strong>
            <small>
              {study.rounds
                ? study.rounds.observed.length +
                  " 组实测" +
                  (study.rounds.conclusion
                    ? " · 阶段总结"
                    : " · 第 " + study.rounds.round + " 轮")
                : [
                    sources.length ? sources.length + " 篇文献" : "",
                    matrix
                      ? matrix.rows.length + " 组条件"
                      : showPilot
                        ? "首轮小试"
                        : steps.length
                          ? steps.length + " 步"
                          : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </small>
          </span>
          <span>详情</span>
          <Icon name="chevron" size={15} />
        </button>
      )}

      {(!compact || !onDetail || message.state !== "complete") && (
        <>
          {showPilot && <HmfPilotCard supplemental={!study.pilot} />}
          {study.rounds && (
            <RoundResults
              state={study.rounds}
              full={full}
              onContinue={onContinue}
            />
          )}
          {notices.length > 0 && (
            <details className="study-notices">
              <summary>
                {notices.some((n) => /本地规则|模型连接/.test(n))
                  ? "依据与限制"
                  : "检索与分析说明"}
              </summary>
              {notices.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </details>
          )}

          {(!!sources.length || query) && (
            <StudyPapers
              study={study}
              projectID={projectID}
              projectName={projectName}
              onOpenPaper={onOpenPaper}
              onDownloads={onDownloads}
              onDraft={kind === "study" ? onContinue : undefined}
              writable={!!onSave && message.state === "complete"}
            />
          )}

          {/* Step 2 Natural-Language Editable Conditions Box directly in Chat */}
          {kind === "study" &&
            message.state === "complete" &&
            (!matrix || editing) &&
            (confirmPromptAction || onOpenGuidedStudio) && (
              <div
                className="study-proposal"
                style={{ display: "grid", gap: 8 }}
              >
                <strong>
                  反应条件、反应物、催化剂与反应组数{" "}
                  <small>可直接修改自然语言描述</small>
                </strong>
                <textarea
                  rows={4}
                  aria-label="可修改的自然语言反应条件与组数"
                  value={conditionText}
                  onChange={(e) => setConditionText(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "9px 11px",
                    borderRadius: 10,
                    border: "1px solid var(--line-strong)",
                    background: "var(--surface)",
                    color: "var(--ink)",
                    font: "13px/1.58 var(--font-ui)",
                    resize: "vertical",
                  }}
                />
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 7,
                    justifyContent: "flex-end",
                  }}
                >
                  {onOpenGuidedStudio && (
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() =>
                        onOpenGuidedStudio({
                          topic: study.goal,
                          naturalLanguagePlan: conditionText,
                          autoGenerateMatrix: true,
                        })
                      }
                    >
                      <Icon name="flask" size={13} />
                      在实验台闭环优化
                    </button>
                  )}
                  {confirmPromptAction && (
                    <button
                      type="button"
                      className="button primary-button compact-button"
                      disabled={!conditionText.trim()}
                      onClick={() => {
                        setEditing(false);
                        confirmPromptAction(
                          `确定条件：${conditionText.trim()}。请按此生成第一次初步探索条件矩阵。`,
                        );
                      }}
                    >
                      <Icon name="check" size={13} />
                      确定条件
                    </button>
                  )}
                </div>
              </div>
            )}

          {!!steps.length && !showPilot && (
            <details
              className="study-plan"
              open={full || (!matrix && !study.proposal && !study.rounds)}
            >
              <summary>
                <Icon name={kind === "review" ? "chart" : "note"} size={16} />
                {kind === "review"
                  ? study.rounds
                    ? "选点方法与复验建议"
                    : "批次复核与下一步"
                  : "探究流程 · " + steps.length + " 步"}
                <Icon name="chevron" size={14} />
              </summary>
              <ol>
                {steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </details>
          )}

          {matrix && (
            <details
              className="study-matrix"
              open={full || matrix.rows.length <= 8}
            >
              <summary>
                <Icon name="flask" size={16} />
                初步探索条件矩阵 · {matrix.rows.length} 组
                <Icon name="chevron" size={14} />
              </summary>
              <div className="study-table">
                <table>
                  <thead>
                    <tr>
                      <th>样品编号</th>
                      {matrix.columns.map((c) => (
                        <th key={c}>{c}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.rows.map((r) => (
                      <tr key={r.id}>
                        <th>{r.id}</th>
                        {r.settings.map((v, i) => (
                          <td key={i}>{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {onContinue && (
                  <button
                    className="button secondary-button compact-button"
                    type="button"
                    onClick={() =>
                      onContinue(
                        matrix.rows.map((r) => r.id + " 产率 %").join("\n"),
                      )
                    }
                  >
                    回填实测数据
                  </button>
                )}
                <button
                  className="button secondary-button compact-button"
                  type="button"
                  onClick={() =>
                    downloadText(
                      "首轮样品记录表.csv",
                      matrixCsv(matrix),
                      "text/csv;charset=utf-8",
                    )
                  }
                >
                  导出 CSV
                </button>
              </div>
            </details>
          )}

          {kind !== "search" && !!pending.length && !showPilot && (
            <div className="study-pending">
              <strong>{kind === "review" ? "先核对" : "待确认"}</strong>
              {pending.map((item, i) => (
                <p key={i}>{item}</p>
              ))}
            </div>
          )}

          {editing && !confirmPromptAction && onContinue && (
            <StudyConditions
              onDraft={(prompt) => {
                setEditing(false);
                onContinue(prompt);
              }}
            />
          )}

          {error && <p role="alert">{error}</p>}

          {message.state === "complete" && (
            <div className="study-actions">
              {onContinue && kind === "study" && matrix && (
                <button
                  type="button"
                  className="button secondary-button"
                  aria-expanded={editing}
                  onClick={() => setEditing((value) => !value)}
                >
                  {editing ? "收起条件" : "修改反应条件"}
                </button>
              )}
              {onOpenGuidedStudio && kind === "study" && (
                <button
                  type="button"
                  className="button secondary-button"
                  onClick={() =>
                    onOpenGuidedStudio({
                      topic: study.goal,
                      naturalLanguagePlan: conditionText,
                      autoGenerateMatrix: Boolean(matrix),
                    })
                  }
                >
                  <Icon name="flask" size={14} />
                  打开实验工作台
                </button>
              )}
              {onContinue &&
                kind === "review" &&
                !study.rounds &&
                !!study.batchID && (
                  <button
                    type="button"
                    className="button secondary-button"
                    onClick={() =>
                      onContinue(
                        "请复核当前批次，按目标产物的产率和选择性给出下一轮贝叶斯优化建议。",
                      )
                    }
                  >
                    生成下一轮建议
                  </button>
                )}
              {kind !== "search" && (saved || onSave) && (
                <button
                  type="button"
                  className={
                    "button " + (matrix ? "primary-button" : "secondary-button")
                  }
                  disabled={saving || saved}
                  onClick={() => void save()}
                >
                  {saved
                    ? "已保存"
                    : saving
                      ? "保存中…"
                      : "保存至项目"}
                </button>
              )}
              {kind === "study" && onAttach && (
                <button
                  type="button"
                  className="button secondary-button"
                  onClick={onAttach}
                >
                  <Icon name="import" size={14} />
                  反馈 HPLC 数据
                </button>
              )}
              <button
                className="button secondary-button"
                type="button"
                onClick={() =>
                  downloadText(
                    report + ".md",
                    studyMarkdown(study, message.content),
                  )
                }
              >
                导出
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function StudyConditions({ onDraft }: { onDraft(prompt: string): void }) {
  const [problem, setProblem] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (key: string) => String(form.get(key) ?? "").trim();
    const items = [];
    if (text("target")) items.push("目标产物是 " + text("target"));
    for (const [name, key, unit] of [
      ["温度", "temp", "°C"],
      ["时间", "time", "小时"],
    ]) {
      const lo = text(key + "Low"),
        hi = text(key + "High");
      if (!lo && !hi) continue;
      if (
        !lo ||
        !hi ||
        Number(lo) >= Number(hi) ||
        (key === "time" && Number(lo) < 0)
      ) {
        setProblem("请给出有效的" + name + "上下限，或将两格都留空。");
        return;
      }
      items.push(name + " " + lo + " 至 " + hi + " " + unit);
    }
    if (!items.length) {
      setProblem("请至少补充一项已知条件。");
      return;
    }
    onDraft("补充条件，" + items.join("，") + "。请更新首轮实验方案。");
  };
  return (
    <form className="study-conditions" onSubmit={submit}>
      <label>
        目标产物
        <input name="target" maxLength={64} placeholder="填写产物名称" />
      </label>
      {[
        ["温度 (°C)", "temp"],
        ["时间 (小时)", "time"],
      ].map(([label, key]) => (
        <fieldset key={key}>
          <legend>{label}</legend>
          <input
            type="number"
            step="any"
            aria-label={label + "下限"}
            name={key + "Low"}
            placeholder="下限"
          />
          <span>至</span>
          <input
            type="number"
            step="any"
            aria-label={label + "上限"}
            name={key + "High"}
            placeholder="上限"
          />
        </fieldset>
      ))}
      <button type="submit" className="button primary-button">
        填入对话
      </button>
      {problem && <p role="alert">{problem}</p>}
    </form>
  );
}
