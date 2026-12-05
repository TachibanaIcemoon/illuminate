import type { FormEvent, RefObject } from "react";

import { MarkdownText } from "../../components/MarkdownText";
import { ExportButtons } from "./ExportButtons";
import { PlotPreview } from "./PlotPreview";
import type { MoleculeAnalysisState } from "./state";

interface AssistantViewProps {
  state: MoleculeAnalysisState;
  projectTitle: string;
  activeProjectID: string;
  assistantBusy: boolean;
  status: string;
  error: string;
  chatEndRef: RefObject<HTMLDivElement | null>;
  update: (patch: Partial<MoleculeAnalysisState>) => void;
  send: (event?: FormEvent) => Promise<void>;
  onStop: () => void;
  exportError: (message: string) => void;
}

export function AssistantView({
  state,
  projectTitle,
  activeProjectID,
  assistantBusy,
  status,
  error,
  chatEndRef,
  update,
  send,
  onStop,
  exportError,
}: AssistantViewProps) {
  const reportPlot = state.report?.chart;
  return (
    <>
      <div className="molecule-assistant__presets" aria-label="常用分子分析指令">
        {["分析当前轨迹并生成图表", "比较首帧与当前帧的键变化", "分析选中原子的配位环境", "说明当前结构与几何特征"].map((prompt) => (
          <button key={prompt} type="button" disabled={assistantBusy} onClick={() => update({ prompt })}>{prompt}</button>
        ))}
      </div>
      <div className="molecule-assistant__log" aria-live="polite">
        {state.messages.filter((message) => message.role !== "system").length ? state.messages.filter((message) => message.role !== "system").map((message) => (
          <article className="molecule-assistant__message" data-role={message.role} key={message.id}>
            <strong>{message.role === "user" ? "你" : "助手"}</strong>
            {message.role === "assistant" ? <MarkdownText text={message.content} /> : <p>{message.content}</p>}
          </article>
        )) : (
          <div className="molecule-analysis__empty">
            <strong>询问当前分子项目</strong>
            <p>可分析结构、轨迹、键变化，或选择原子后输入“生成 dCO 随时间变化曲线”。本地 CV 命令不需要 API Key。</p>
          </div>
        )}
        {state.report && <section className="molecule-assistant__report">
          <h3>分析结果</h3>
          <MarkdownText text={state.report.summary} />
          {!!state.report.findings.length && <ul>{state.report.findings.map((finding, index) => <li key={`${finding}-${index}`}>{finding}</li>)}</ul>}
          {reportPlot && <>
            <PlotPreview plot={reportPlot} />
            <ExportButtons plot={reportPlot} stem={`${projectTitle}-AI分析`}
              markdown={{ heading: `${projectTitle} · AI 分析`, summary: state.report.summary, findings: state.report.findings }} onError={exportError} />
          </>}
        </section>}
        {(assistantBusy || status) && <div className="molecule-analysis__status" role="status"><span />{status || "正在生成回答…"}</div>}
        <div ref={chatEndRef} />
      </div>
      {error && <p className="molecule-analysis__error" role="alert">{error}</p>}
      <form className="molecule-assistant__composer" onSubmit={(event) => void send(event)}>
        <label className="sr-only" htmlFor={`molecule-assistant-${activeProjectID}`}>向分子助手提问</label>
        <textarea id={`molecule-assistant-${activeProjectID}`} value={state.prompt} rows={3}
          placeholder="询问结构，或输入 /距离 12 34…" disabled={assistantBusy}
          onChange={(event) => update({ prompt: event.currentTarget.value })}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <div>
          <button type="button" className="molecule-analysis__quiet" disabled={assistantBusy || (!state.messages.length && !state.report)} onClick={() => update({ messages: [], report: undefined })}>清空</button>
          <span>Enter 发送 · Shift+Enter 换行</span>
          {assistantBusy ? <button type="button" className="molecule-analysis__stop" onClick={onStop}>停止</button> : <button type="submit" className="button primary-button" disabled={!state.prompt.trim()}>发送</button>}
        </div>
      </form>
    </>
  );
}
