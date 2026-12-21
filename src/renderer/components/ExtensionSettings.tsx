import { useEffect, useRef, useState } from "react";
import type { ExternalTool, ServiceInfo } from "../../shared/extensions";
import { exampleArgs } from "../ai/extensions";
import { parseToolArgs } from "../../shared/extensions";
import { anonymizeText } from "../../shared/anonymize";
import { Icon } from "./Icon";
import "./extensions.css";

const exampleInput = (tool: ExternalTool) =>
  tool.name === "text_outline" ? '{"text":"# 进度\\n\\n今天完成了测试。"}' : exampleArgs(tool);
const message = (e: unknown) =>
  (e instanceof Error ? e.message : "操作未完成").replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    "",
  );

export default function ExtensionSettings({ project }: { project?: { id: string; name: string } }) {
  const api = window.illuminate?.extensions;
  const [rows, update] = useState<ServiceInfo[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [args, edit] = useState("[]"),
    [show, setShow] = useState(false);
  const [pending, setPending] = useState("");
  const call = useRef("");
  const revision = useRef(0);
  const id = project?.id;
  const refresh = async () => {
    if (!id || !api) return;
    const key = ++revision.current;
    const values = await api.list(id);
    if (revision.current === key) update(values);
  };
  useEffect(() => {
    if (!id || !api) return;
    const sync = () => void refresh().catch((e) => setError(message(e)));
    sync();
    const off = api.onChange((p) => {
      if (p === id) sync();
    });
    return () => {
      off();
      revision.current++;
      if (call.current) void api.cancel(id, call.current).catch(() => undefined);
    };
  }, [id, api]);
  if (!api || !project || !id)
    return <section className="settings-section">请选择桌面版中的可用项目。</section>;
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const add = (example: boolean) =>
    run(async () => {
      let argv: unknown = [];
      if (!example && args.trim())
        try {
          argv = JSON.parse(args);
        } catch {
          throw Error('启动参数格式示例 ["--mode","local"]');
        }
      if (!Array.isArray(argv) || argv.some((v) => typeof v !== "string"))
        throw Error("请使用 JSON 字符串数组。");
      const item = await api.add(id, example, argv);
      if (!item) return;
      edit("[]");
      setShow(false);
      await api.manage(id, item.id, "connect");
    });
  const test = async (tool: ExternalTool, raw: string) => {
    const values = parseToolArgs(raw);
    const requestID = crypto.randomUUID();
    call.current = requestID;
    setPending(tool.key);
    try {
      const result = await api.execute({
        id: requestID,
        kind: "tool",
        project: id,
        key: tool.key,
        args: values,
        via: "manual",
      });
      if (result.failed) throw Error(result.text);
      return result.text;
    } finally {
      call.current = "";
      setPending("");
    }
  };
  const connected = rows.filter((r) => r.state === "connected").length;
  const enabled = rows.flatMap((r) => r.tools).filter((t) => t.enabled).length;
  return (
    <section className="settings-section extension-settings" aria-label="工具扩展">
      <header className="settings-section-heading">
        <h2>工具扩展</h2>
        <p>
          {anonymizeText(project.name)} · 已连接 {connected} 个服务 · 已启用 {enabled} 个工具
        </p>
      </header>
      <div className="ext-intro">
        <div className="ext-line">
          <button className="button primary-button" disabled={busy} onClick={() => void add(false)}>
            <Icon name="plus" size={15} />
            添加本地服务
          </button>
          {!rows.some((r) => r.kind === "example") && (
            <button className="button secondary-button" disabled={busy} onClick={() => void add(true)}>
              体验示例
            </button>
          )}
          <button className="ext-link" onClick={() => setShow(!show)} aria-expanded={show}>
            启动参数
          </button>
        </div>
        {show && (
          <label className="ext-args">
            启动参数（可选）
            <input
              aria-label="启动参数"
              value={args}
              spellCheck={false}
              onChange={(e) => edit(e.target.value)}
              disabled={busy}
              placeholder='["--mode","local"]'
            />
          </label>
        )}
        <p>支持本地 MCP 标准输入输出服务和 .illuminate.mjs 插件。启动参数保存在本机，请勿填写密钥。</p>
      </div>
      {error && (
        <div role="alert" className="ext-error">
          {anonymizeText(error)}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {rows.map((row) => (
        <article key={row.id} className="ext-card" data-ready={row.state === "connected"}>
          <div className="ext-line ext-head">
            <span className="ext-symbol">
              <Icon name={row.kind === "stdio" ? "terminal" : "grid"} size={19} />
            </span>
            <div className="ext-title">
              <strong>{anonymizeText(row.label)}</strong>
              <small>
                {row.state === "connected"
                  ? "已连接 · " + row.tools.length + " 项"
                  : row.state === "connecting"
                    ? "正在连接"
                    : "未连接"}
                {row.kind === "stdio" ? " · MCP" : " · 插件"}
              </small>
            </div>
            {row.state === "connected" && (
              <button
                disabled={busy}
                className="ext-link"
                title="刷新工具清单"
                aria-label="刷新工具清单"
                onClick={() => void run(() => api.manage(id, row.id, "refresh"))}
              >
                <Icon name="refresh" size={15} />
              </button>
            )}
            <button
              className="ext-link"
              disabled={busy && row.state !== "connecting"}
              onClick={() => {
                if (row.state === "connecting")
                  void api.manage(id, row.id, "disconnect").catch((e) => setError(message(e)));
                else
                  void run(() =>
                    api.manage(id, row.id, row.state === "connected" ? "disconnect" : "connect"),
                  );
              }}
            >
              {row.state === "offline" ? "连接" : "断开"}
            </button>
            <button
              disabled={busy}
              className="ext-link"
              onClick={() => {
                if (confirm("移除所选服务的项目配置？本地程序会保留。"))
                  void run(() => api.manage(id, row.id, "remove"));
              }}
            >
              移除
            </button>
          </div>
          {row.issue && <p className="ext-error">{row.issue}</p>}
          {row.tools.map((tool) => (
            <Tool
              key={tool.key}
              tool={tool}
              busy={busy}
              pending={pending === tool.key}
              cancel={() => void api.cancel(id, call.current).catch((e) => setError(message(e)))}
              enable={() => void run(() => api.enable(id, row.id, tool.key, !tool.enabled))}
              run={(fn) => void run(fn)}
              test={(value) => test(tool, value)}
            />
          ))}
        </article>
      ))}
      <p>设置即时生效。启用后，对话可向模型提供工具说明、参数格式和结果。调用前需确认，重启后手动连接。</p>
      <div className="ext-guide">
        <h3>在对话中使用</h3>
        <p>
          输入 <code>/mcp</code> 查看可用工具。也可直接描述需要，或复制工具命令在本机调用。
        </p>
        <p>
          选好工作文件夹后，输入 <code>/run analysis.py</code> 或 <code>/run app.mjs</code>{" "}
          运行已有脚本。程序使用当前系统账号权限，只运行可信代码。
        </p>
        <button
          className="ext-link"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              if (await api.saveExample()) setNotice("已保存插件模板。编辑后通过「添加本地服务」加载。");
            })
          }
        >
          保存插件模板
        </button>
      </div>
    </section>
  );
}
function Tool({
  tool,
  busy,
  pending,
  cancel,
  enable,
  run,
  test,
}: {
  tool: ExternalTool;
  busy: boolean;
  pending: boolean;
  cancel: () => void;
  enable: () => void;
  run: (f: () => Promise<unknown>) => void;
  test: (value: string) => Promise<string>;
}) {
  const [value, edit] = useState(() => exampleInput(tool)),
    [output, setOutput] = useState(""),
    [copied, copy] = useState(false);
  return (
    <div className="ext-tool">
      <label className="ext-line">
        <span className="ext-title">
          <strong>{anonymizeText(tool.label)}</strong>
          <small>{tool.name}</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label={"启用 " + tool.label}
          checked={tool.enabled}
          disabled={busy}
          onChange={enable}
        />
      </label>
      {tool.description && <p>{anonymizeText(tool.description)}</p>}
      <details>
        <summary>查看参数与试运行</summary>
        <pre>{anonymizeText(JSON.stringify(tool.input, null, 2))}</pre>
        <textarea
          rows={3}
          spellCheck={false}
          aria-label={"参数 " + tool.label}
          value={value}
          onChange={(e) => {
            edit(e.target.value);
            copy(false);
            setOutput("");
          }}
        />
        <div className="ext-line">
          <button
            className="button secondary-button"
            disabled={!tool.enabled || busy}
            onClick={() =>
              run(async () => {
                setOutput("");
                setOutput(await test(value));
              })
            }
          >
            试运行
          </button>
          {pending && (
            <button className="ext-link" onClick={cancel}>
              停止
            </button>
          )}
          <button
            className="ext-link"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const parsed = parseToolArgs(value);
                await navigator.clipboard.writeText("/mcp " + tool.key + " " + JSON.stringify(parsed));
                copy(true);
              })
            }
          >
            {copied ? "已复制" : "复制命令"}
          </button>
          <small>{tool.enabled ? "仅本机调用，不请求模型" : "启用后可运行"}</small>
        </div>
        {output && (
          <pre role="status" className="ext-output">
            {anonymizeText(output)}
          </pre>
        )}
      </details>
    </div>
  );
}
