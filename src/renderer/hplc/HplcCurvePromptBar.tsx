import { useEffect, useMemo, useRef, useState } from "react";
import { suggestHplcCurvePrompts, type HplcCurveDataset } from "../../shared/hplc/curve-assistant";
import {
  generateHplcCurveFromPrompt, readHplcSessionAIConfig, resetHplcWebAIStatusCache, writeHplcSessionAIConfig,
  type HplcCurveGeneration, type HplcDesktopAI, type HplcSessionWebConfig,
} from "./hplcAIClient";

const HISTORY_KEY = "illuminate.hplc.curve-history";
const styles = `
.hplc-nl { display: grid; gap: 8px; margin-bottom: 11px; padding: 11px 12px; border: 1px solid var(--line); border-radius: 12px;
  background: linear-gradient(120deg, color-mix(in srgb, var(--system-blue-soft, #e8f0fd) 70%, var(--surface, #fff)), var(--surface, #fff) 80%); }
.hplc-nl-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.hplc-nl-head strong { font-size: 13px; color: var(--ink); }
.hplc-nl-head .hplc-nl-sub { color: var(--graphite); font-size: 12px; }
.hplc-nl-head .hplc-nl-spacer { flex: 1 1 auto; }
.hplc-nl-form { display: flex; gap: 7px; align-items: stretch; flex-wrap: wrap; }
.hplc-nl-form input[type="text"] { flex: 1 1 320px; min-width: 0; min-height: 34px; padding: 6px 10px; border-radius: 9px;
  border: 1px solid var(--line-strong, var(--line)); background: var(--surface); color: var(--ink); font: inherit; }
.hplc-nl-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.hplc-nl-chip { max-width: 100%; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface);
  color: var(--graphite); font-size: 12px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hplc-nl-chip:hover:not(:disabled) { color: var(--system-blue-strong, var(--ink)); border-color: var(--system-blue, var(--line)); }
.hplc-nl-chip[data-history="true"] { border-style: dashed; }
.hplc-nl-chip:disabled { opacity: .55; cursor: default; }
.hplc-nl-badge { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
  background: color-mix(in srgb, var(--system-blue, #1769e0) 14%, var(--surface)); color: var(--system-blue-strong, var(--ink)); }
.hplc-nl-badge[data-source="local"] { background: color-mix(in srgb, var(--signal-green, #137c50) 14%, var(--surface)); color: var(--signal-green, var(--ink)); }
.hplc-nl-note { margin: 0; font-size: 12px; color: var(--warning); }
.hplc-nl-card { border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.hplc-nl-card > summary { padding: 7px 10px; cursor: pointer; font-weight: 600; color: var(--ink); list-style-position: inside; }
.hplc-nl-card > div { padding: 0 12px 10px; display: grid; gap: 6px; font-size: 12.5px; color: var(--ink); }
.hplc-nl-card h4 { margin: 4px 0 0; font-size: 12px; color: var(--graphite); font-weight: 600; }
.hplc-nl-card ul { margin: 0; padding-left: 18px; display: grid; gap: 2px; line-height: 1.5; }
.hplc-nl-card ul[data-kind="anomalies"] li { color: var(--warning); }
.hplc-nl-stats { border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 12px; }
.hplc-nl-stats :is(th, td) { padding: 3px 8px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
.hplc-nl-stats :is(th, td):first-child { text-align: left; }
.hplc-nl-popover { display: grid; gap: 6px; padding: 9px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); }
.hplc-nl-popover label { display: grid; gap: 3px; font-size: 12px; color: var(--graphite); }
.hplc-nl-popover input { min-height: 30px; padding: 4px 8px; border-radius: 8px; border: 1px solid var(--line-strong, var(--line)); background: var(--surface); color: var(--ink); }
`;

function readHistory(): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 6) : [];
  } catch { return []; }
}

function saveHistory(items: string[]) {
  try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, 6))); } catch { /* ignore */ }
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError" ||
  (error instanceof Error && error.name === "AbortError");

export interface HplcCurvePromptBarProps {
  dataset: HplcCurveDataset;
  ai?: HplcDesktopAI;
  modelLabel?: string;
  onOpenSettings?: () => void;
  /** Latest generation shown in the commentary card. */
  result?: HplcCurveGeneration;
  onResult(result: HplcCurveGeneration, prompt: string): void;
  /** Return to the manual indicator view. */
  onClear?(): void;
}

/** DeepSeek natural-language curve studio: prompt, examples, history, source badge and verified commentary. */
export function HplcCurvePromptBar({ dataset, ai, modelLabel, onOpenSettings, result, onResult, onClear }: HplcCurvePromptBarProps) {
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [history, setHistory] = useState<string[]>(readHistory);
  const [session, setSession] = useState<HplcSessionWebConfig | undefined>(() => ai ? undefined : readHplcSessionAIConfig());
  const [configOpen, setConfigOpen] = useState(false);
  const [draftKey, setDraftKey] = useState("");
  const [draftModel, setDraftModel] = useState(session?.model ?? "deepseek-chat");
  const controller = useRef<AbortController | undefined>(undefined);
  const examples = useMemo(() => suggestHplcCurvePrompts(dataset), [dataset]);
  const web = !ai;

  useEffect(() => () => controller.current?.abort(), []);

  async function run(text = prompt) {
    const query = text.trim();
    if (!query || busy) return;
    setPrompt(query);
    setError("");
    setBusy(true);
    const current = new AbortController();
    controller.current?.abort();
    controller.current = current;
    try {
      const generated = await generateHplcCurveFromPrompt({
        prompt: query, dataset, desktopAI: ai, modelLabel, sessionWebConfig: web ? session : undefined, signal: current.signal,
      });
      if (current.signal.aborted) return;
      onResult(generated, query);
      const next = [query, ...history.filter((item) => item !== query)].slice(0, 6);
      setHistory(next);
      saveHistory(next);
    } catch (cause) {
      if (!isAbort(cause)) setError(cause instanceof Error ? cause.message : String(cause));
      else setError("已停止生成。");
    } finally {
      if (controller.current === current) {
        controller.current = undefined;
        setBusy(false);
      }
    }
  }

  function stop() {
    controller.current?.abort();
    controller.current = undefined;
    setBusy(false);
  }

  function saveSession() {
    const config = draftKey.trim() ? { apiKey: draftKey.trim(), model: draftModel.trim() || "deepseek-chat" } : undefined;
    writeHplcSessionAIConfig(config);
    resetHplcWebAIStatusCache();
    setSession(readHplcSessionAIConfig());
    setDraftKey("");
    setConfigOpen(false);
  }

  const commentary = result?.commentary;
  const sourceLabel = commentary?.source === "ai" ? "DeepSeek AI · " + (commentary.model || modelLabel || "deepseek-chat") : "本地智能解析";

  return <div className="hplc-nl" aria-label="自然语言生成曲线">
    <style>{styles}</style>
    <div className="hplc-nl-head">
      <strong>自然语言生成曲线</strong>
      <span className="hplc-nl-sub">DeepSeek 理解需求，数值全部由本地数据重新计算</span>
      {commentary && <span className="hplc-nl-badge" data-source={commentary.source} title={result?.fallbackReason}>{sourceLabel}</span>}
      <span className="hplc-nl-spacer" />
      {web ? <button type="button" className="button hplc-small" aria-expanded={configOpen} onClick={() => setConfigOpen((open) => !open)}>
        {session ? "DeepSeek 会话 Key 已设置" : "配置 DeepSeek"}
      </button> : onOpenSettings && <button type="button" className="button hplc-small" onClick={onOpenSettings}>配置 DeepSeek</button>}
      {result && onClear && <button type="button" className="button hplc-small" onClick={onClear}>返回手动指标</button>}
    </div>
    {web && configOpen && <div className="hplc-nl-popover" role="dialog" aria-label="DeepSeek 会话配置">
      <label>DeepSeek API Key（仅保存在当前浏览器会话，关闭页面即清除）
        <input type="password" autoComplete="off" value={draftKey} placeholder={session ? "已设置，留空并保存可清除" : "sk-..."}
          onChange={(event) => setDraftKey(event.target.value)} />
      </label>
      <label>模型
        <input list="hplc-nl-models" value={draftModel} onChange={(event) => setDraftModel(event.target.value)} />
        <datalist id="hplc-nl-models"><option value="deepseek-chat" /><option value="deepseek-reasoner" /></datalist>
      </label>
      <div className="hplc-actions">
        <button type="button" className="button primary-button hplc-small" onClick={saveSession}>{draftKey.trim() ? "保存会话 Key" : session ? "清除会话 Key" : "保存"}</button>
        <button type="button" className="button hplc-small" onClick={() => setConfigOpen(false)}>取消</button>
      </div>
    </div>}
    <form className="hplc-nl-form" onSubmit={(event) => { event.preventDefault(); void run(); }}>
      <input type="text" aria-label="曲线描述" value={prompt} maxLength={600} disabled={busy}
        placeholder={examples[0] ? "例如：" + examples[0] : "描述想要的曲线，例如：生成二苯甲醇的产率随着各个pdf编号的曲线"}
        onChange={(event) => setPrompt(event.target.value)} />
      {busy ? <button type="button" className="button" onClick={stop}>停止</button>
        : <button type="submit" className="button primary-button" disabled={!prompt.trim()}>生成曲线</button>}
    </form>
    {busy && <p className="hplc-caption" role="status" style={{ margin: 0 }}>正在{ai || session ? "请求 DeepSeek 规划曲线" : "解析需求"}…</p>}
    <div className="hplc-nl-chips" aria-label="示例需求">
      {examples.map((item) => <button type="button" key={item} className="hplc-nl-chip" title={item} disabled={busy}
        onClick={() => void run(item)}>{item}</button>)}
    </div>
    {history.length > 0 && <div className="hplc-nl-chips" aria-label="历史需求">
      {history.filter((item) => !examples.includes(item)).slice(0, 5).map((item) => <button type="button" key={item}
        className="hplc-nl-chip" data-history="true" title={item} disabled={busy} onClick={() => void run(item)}>↺ {item}</button>)}
    </div>}
    {error && <p className="hplc-nl-note" role="alert">{error}</p>}
    {result?.fallbackReason && <p className="hplc-nl-note" role="status">{result.fallbackReason}</p>}
    {commentary && result && <details className="hplc-nl-card" open>
      <summary>{commentary.headline}</summary>
      <div>
        {commentary.findings.length > 0 && <><h4>主要发现</h4><ul>{commentary.findings.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
        {commentary.anomalies.length > 0 && <><h4>异常点</h4><ul data-kind="anomalies">{commentary.anomalies.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
        {commentary.limitations.length > 0 && <><h4>局限与提示</h4><ul>{commentary.limitations.map((item, index) => <li key={index}>{item}</li>)}</ul></>}
        {result.resolved.series.length > 0 && <>
          <h4>核验统计（由本地数据计算）</h4>
          <div style={{ overflowX: "auto" }}><table className="hplc-nl-stats">
            <thead><tr><th>序列</th><th>n</th><th>均值</th><th>SD</th><th>最小</th><th>最大</th><th>异常</th></tr></thead>
            <tbody>{result.resolved.series.map((item) => {
              const format = (value?: number) => value === undefined ? "—" : Number(value.toFixed(Math.min(6, item.digits))).toString();
              return <tr key={item.id}><td>{item.label}{item.unit && !item.label.includes("(" + item.unit + ")") ? " (" + item.unit + ")" : ""}</td><td>{item.stats.n}</td>
                <td>{format(item.stats.mean)}</td><td>{format(item.stats.sd)}</td><td>{format(item.stats.min)}</td>
                <td>{format(item.stats.max)}</td><td>{item.stats.anomalies}</td></tr>;
            })}</tbody>
          </table></div>
          {result.resolved.scatter?.fit && <p style={{ margin: 0 }}>线性拟合 R² = {result.resolved.scatter.fit.r2.toFixed(4)}，r = {result.resolved.scatter.fit.r.toFixed(4)}，n = {result.resolved.scatter.fit.n}</p>}
        </>}
      </div>
    </details>}
  </div>;
}
