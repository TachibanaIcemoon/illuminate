import { useCallback, useEffect, useRef, useState } from "react";
import type { LocalShell, SshProfile, SshTarget, TerminalAPI, TerminalOpen, TerminalTransfer } from "../../shared/terminal";
import { Icon } from "../components/Icon";
import { ConnectionDialog } from "./ConnectionDialog";
import { SftpBrowser } from "./SftpBrowser";
import { TerminalViewport } from "./TerminalViewport";
import { terminalError, type TerminalPort } from "./terminal-ui";
import "./terminal.css";

interface SessionTab {
  id: string;
  type: TerminalOpen["type"];
  title: string;
  location?: string;
  state: "opening" | "ready" | "closed" | "error";
  message?: string;
  files?: "shown" | "hidden";
  /** Kept so exited tabs can be reopened; never includes credentials. */
  shell?: LocalShell;
  target?: SshTarget;
  progress?: TerminalTransfer;
  port: TerminalPort;
}

const states = { opening: "正在连接", ready: "会话已连接", closed: "会话已结束", error: "连接失败" } as const;
const labels: Record<LocalShell, string> = { powershell: "PowerShell", cmd: "CMD" };

export function TerminalWorkspace({ api, visible }: { api?: TerminalAPI; visible: boolean }) {
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [tabs, setTabs] = useState<SessionTab[]>([]);
  const [activeID, setActiveID] = useState<string>();
  const [connection, setConnection] = useState<{ profile?: SshProfile }>();
  const [notice, setNotice] = useState("");
  const ports = useRef(new Map<string, TerminalPort>());
  const lookup = tabs.find((tab) => tab.id === activeID) ?? tabs.at(-1);
  const editTab = useCallback((id: string, values: Partial<SessionTab>) => {
    setTabs((previous) => previous.map((tab) => tab.id === id ? { ...tab, ...values } : tab));
  }, []);
  const reportError = useCallback((message: string) => setNotice(message), []);

  useEffect(() => {
    if (!api) return;
    let attached = true;
    const detach = api.onEvent((event) => {
      const port = ports.current.get(event.id);
      if (!port) return;
      if (event.type === "output") {
        if (port.write) port.write(event.text);
        else port.pending = (port.pending + event.text).slice(-1024 * 1024);
      } else if (event.type === "ready") editTab(event.id, { state: "ready" });
      else if (event.type === "transfer") editTab(event.id, { progress: event.progress });
      else editTab(event.id, { state: event.type, message: event.message });
    });
    void api.profiles().then((items) => { if (attached) setProfiles(items); })
      .catch((error: unknown) => { if (attached) reportError(terminalError(error)); });
    return () => { attached = false; detach(); };
  }, [api, editTab, reportError]);

  function start(request: TerminalOpen, title: string, location?: string, replaceID?: string) {
    if (!api) return;
    if (ports.current.size >= 12 && !(replaceID && ports.current.has(replaceID))) { setNotice("最多同时打开 12 个终端标签。"); return; }
    const port: TerminalPort = { pending: "" };
    ports.current.set(request.id, port);
    const tab: SessionTab = { id: request.id, type: request.type, title, location,
      state: "opening", files: request.type === "sftp" ? "shown" : undefined, port,
      shell: request.type === "local" ? request.shell : undefined,
      target: request.type === "local" ? undefined : { ...request.target } };
    setTabs((previous) => replaceID && previous.some((item) => item.id === replaceID)
      ? previous.map((item) => item.id === replaceID ? tab : item) : [...previous, tab]);
    if (replaceID) {
      ports.current.delete(replaceID);
      void api.close(replaceID).catch(() => undefined);
    }
    setActiveID(request.id);
    setNotice("");
    void api.open(request).then(() => {
      if (ports.current.has(request.id) && port.size) return api.resize(request.id, port.size.columns, port.size.rows);
    }).catch((error: unknown) => {
      editTab(request.id, { state: "error", message: terminalError(error) });
    });
  }

  function connect(target: SshTarget, secret: string, type: "ssh" | "sftp") {
    setConnection(undefined);
    start({ id: crypto.randomUUID(), type, target, secret }, target.label,
      target.username + "@" + target.host + ":" + target.port);
  }

  function reopen(tab: SessionTab) {
    if (tab.type === "local" && tab.shell) {
      start({ id: crypto.randomUUID(), type: "local", shell: tab.shell }, tab.title, tab.location, tab.id);
    } else if (tab.target) {
      const { target } = tab;
      const profile = profiles.find((item) => item.host === target.host && item.port === target.port
        && item.username === target.username) ?? { id: "", ...target };
      setConnection({ profile });
    }
  }

  function close(tab: SessionTab) {
    const index = tabs.findIndex((item) => item.id === tab.id);
    ports.current.delete(tab.id);
    setTabs((previous) => previous.filter((item) => item.id !== tab.id));
    if (lookup?.id === tab.id) setActiveID((tabs[index + 1] ?? tabs[index - 1])?.id);
    void api?.close(tab.id).catch((error: unknown) => reportError(terminalError(error)));
  }

  if (!api) return <p className="terminal-unavailable">终端需要在 illuminate Windows 桌面应用中打开。</p>;

  return <section className="terminal-workspace" aria-label="终端工作区">
    <div className="terminal-strip glass-surface">
      <div className="terminal-tabs" role="tablist" aria-label="终端会话">
        {tabs.map((tab) => <div className="terminal-tab" data-active={lookup?.id === tab.id} key={tab.id}>
          <button type="button" role="tab" id={"terminal-tab-" + tab.id} aria-controls={"terminal-body-" + tab.id}
            aria-selected={lookup?.id === tab.id} title={tab.location ? tab.title + "\n" + tab.location : tab.title}
            onClick={() => setActiveID(tab.id)}>
            <span aria-hidden="true" className="terminal-tab-dot" data-state={tab.state} />
            <Icon name={tab.type === "sftp" ? "folder" : "terminal"} size={15} />
            <span className="terminal-tab-name">{tab.title}</span>
            {tab.type === "sftp" && <small>SFTP</small>}
          </button>
          <button type="button" className="terminal-tab-close icon-button" title="关闭标签" aria-label={"关闭 " + tab.title}
            onClick={() => close(tab)}><Icon name="close" size={13} /></button>
        </div>)}
      </div>
      <div className="terminal-launchers">
        {(["powershell", "cmd"] as const).map((shell) => <button type="button" className="button" key={shell}
          onClick={() => start({ id: crypto.randomUUID(), type: "local", shell }, labels[shell])}>{labels[shell]}</button>)}
        <button type="button" className="button primary-button" onClick={() => setConnection({})}>SSH 连接</button>
      </div>
    </div>
    {notice && <div className="terminal-notice terminal-workspace-notice" data-error="true" role="alert">
      <span>{notice}</span><button className="icon-button" type="button" aria-label="关闭提示" onClick={() => setNotice("")}><Icon name="close" size={14} /></button>
    </div>}
    {!tabs.length && <div className="terminal-empty">
      <Icon name="terminal" size={42} />
      <p>打开本地终端，或连接 SSH 主机。</p>
      {profiles.length > 0 && <div className="terminal-quick-hosts" aria-label="快速连接">
        {profiles.map((profile) => <button type="button" key={profile.id} className="button" title={profile.username + "@" + profile.host}
          onClick={() => setConnection({ profile })}><Icon name="terminal" size={15} />{profile.label}</button>)}
      </div>}
    </div>}
    {tabs.map((tab) => {
      const selected = lookup?.id === tab.id;
      const showFiles = tab.files === "shown";
      const ready = tab.state === "ready";
      return <section key={tab.id} id={"terminal-body-" + tab.id}
        role="tabpanel" aria-labelledby={"terminal-tab-" + tab.id} className="terminal-session" hidden={!selected}>
        <div className="terminal-session-bar">
          <span className="terminal-session-location" title={tab.location}>{tab.location ?? tab.title}</span>
          <span className="terminal-session-state" data-state={tab.state} role="status">{tab.message ?? (tab.type === "local" && ready
            ? "本地会话运行中" : states[tab.state])}</span>
          <div className="terminal-session-actions">
            {(tab.state === "closed" || tab.state === "error") && (tab.shell || tab.target) &&
              <button type="button" className="button" onClick={() => reopen(tab)}>重新打开</button>}
            {tab.type !== "sftp" && <>
              <button type="button" className="button" title="Ctrl+Shift+C" onClick={() => tab.port.copy?.()}>复制</button>
              <button type="button" className="button" title="Ctrl+Shift+V" disabled={!ready} onClick={() => tab.port.paste?.()}>粘贴</button>
            </>}
            {tab.type === "ssh" && <button type="button" className="button" disabled={!ready && !showFiles}
              aria-pressed={showFiles} onClick={() => editTab(tab.id, { files: showFiles ? "hidden" : "shown" })}>SFTP 文件</button>}
          </div>
        </div>
        <div className="terminal-session-body" data-files-only={tab.type === "sftp"}>
          {tab.type !== "sftp" && <TerminalViewport api={api} id={tab.id} port={tab.port} active={selected && visible}
            ready={ready} reportError={reportError} />}
          {tab.files && <div className="terminal-sftp-column" hidden={!showFiles}>
            <SftpBrowser api={api} id={tab.id} connected={ready} progress={tab.progress}
              resetProgress={() => editTab(tab.id, { progress: undefined })}
              onHide={tab.type === "ssh" ? () => editTab(tab.id, { files: "hidden" }) : undefined} />
          </div>}
        </div>
      </section>;
    })}
    {connection && <ConnectionDialog api={api} profiles={profiles} initial={connection.profile}
      onProfiles={setProfiles} onConnect={connect} onClose={() => setConnection(undefined)} />}
  </section>;
}
