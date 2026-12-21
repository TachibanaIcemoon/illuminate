import { useContext, useEffect, useRef, useState } from "react";
import { ContextWindow } from "../ai/ContextWindow";
import type { AIGenerateMessage } from "../../shared/ipc";
import { MarkdownText } from "../components/MarkdownText";
import { messageOf, type ScientificWorkspaceProps } from "./types";
import {
  runWorkspaceConversation,
  type WorkspaceToolResult,
  type WorkspaceTools,
} from "./workspaceTools";

export function WorkspaceAssistant({
  ai,
  context,
  scope,projectID,
  title,
  tools,
}: {
  ai?: ScientificWorkspaceProps["ai"];
  context: string;
  scope: string;
  projectID?:string;
  title: string;
  tools?: WorkspaceTools;
}) {
  const [prompt, setPrompt] = useState(""),
    [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState("");
  const [results, setResults] = useState<WorkspaceToolResult[]>([]);
  const [reasoning, setReasoning] = useState("");
  const history = useRef<AIGenerateMessage[]>([]);
  const active = useRef<{
    controller: AbortController;
    ai: NonNullable<typeof ai>;
  } | null>(null);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const windowSize = useContext(ContextWindow);
  const currentContext = useRef(context);
  currentContext.current = context;
  const currentTools = useRef(tools);
  currentTools.current = tools;
  const stop = () => {
    const operation = active.current;
    active.current = null;
    operation?.controller.abort();
    if (operation) void operation.ai.cancel().catch(() => {});
    setBusy(false);
    setStatus("已停止；已完成的本地修改保留。");
  };
  useEffect(() => {
    setAnswer("");
    setPrompt("");
    setError("");
    setBusy(false);
    setResults([]);
    setStatus("");
    history.current = [];
    setReasoning("");
    return () => {
      const operation = active.current;
      active.current = null;
      operation?.controller.abort();
      if (operation) void operation.ai.cancel().catch(() => {});
    };
  }, [scope]);
  const send = async () => {
    if (!ai || !prompt.trim() || busy) return;
    const operation = { controller: new AbortController(), ai },
      operationScope = scope;
    const request = prompt.trim();
    active.current = operation;
    setBusy(true);
    setError("");
    setResults([]);
    setAnswer("");
    const current = () =>
      active.current === operation && currentScope.current === operationScope;
    setReasoning("");
    try {
      const transcript: AIGenerateMessage[] = [
        ...history.current.slice(-12),
        { role: "user", content: request },
      ];
      const response = await runWorkspaceConversation({
        windowSize,
        projectID:projectID??"default-workspace",stop:()=>{if(current())stop();},
        ai,
        context: () => currentContext.current,
        messages: transcript,
        signal: operation.controller.signal,
        tools: currentTools.current
          ? {
              specification: currentTools.current.specification,
              execute: (call, signal) => {
                if (!current() || signal.aborted || !currentTools.current)
                  throw new DOMException("来源已切换", "AbortError");
                return currentTools.current.execute(call, signal);
              },
            }
          : undefined,
        onStatus: (value) => {
          if (current()) setStatus(value);
        },
        onProgress: (progress) => {
          if (current()) { setAnswer(progress.text); setReasoning(progress.reasoning); }
        },
        onResult: (result) => {
          if (current()) setResults((values) => [...values, result]);
        },
      });
      if (current()) {
        setAnswer(response);
        setPrompt("");
        setStatus("");
        history.current = [
          ...transcript,
          { role: "assistant", content: response },
        ];
      }
    } catch (error) {
      if (!operation.controller.signal.aborted && current()) {
        setError(messageOf(error));
        setStatus("");
      }
    } finally {
      if (active.current === operation) {
        active.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <section className="numeric-assistant">
      <h3>{title}</h3>
      {!ai && (
        <p className="numeric-note">
          本地计算可直接使用。在设置中配置AI后可询问当前文件。
        </p>
      )}
      {tools && (
        <p className="numeric-note">
          可通过对话实际改图、处理和保存；每次执行显示真实回执。
        </p>
      )}
      <textarea
        aria-label="询问当前数据"
        value={prompt}
        onChange={(event) => setPrompt(event.currentTarget.value)}
        rows={3}
        placeholder="例如：将y对x画成散点并加拟合线 / 基线校正后寻峰…"
        disabled={busy}
      />
      <div className="numeric-row">
        <button
          type="button"
          disabled={!ai || !context || !prompt.trim() || busy}
          onClick={() => void send()}
        >
          发送
        </button>
        {busy && (
          <button type="button" onClick={stop}>
            停止
          </button>
        )}
      </div>
      {error && (
        <p className="numeric-error" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="numeric-note" role="status">
          {status}
        </p>
      )}
      {results.map((result, i) => (
        <details key={i} className="numeric-tool-result">
          <summary>
            {result.ok ? "已执行" : "执行失败"} · {result.tool}
          </summary>
          <pre className="numeric-report">{result.text.slice(0, 6000)}</pre>
        </details>
      ))}
      {answer && (
        <>
          {!results.length && (
            <p className="numeric-note">本轮为数据解释，未执行本地修改工具。</p>
          )}
          <MarkdownText text={answer} />
        </>
      )}
      {reasoning && (
        <details className="numeric-tool-result">
          <summary>模型返回的思考摘要</summary>
          <MarkdownText text={reasoning} />
        </details>
      )}
    </section>
  );
}
