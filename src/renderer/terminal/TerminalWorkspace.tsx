import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  anonymizeFolderLabel,
  anonymizePath,
  anonymizeText,
  getBlindReviewState,
  subscribeBlindReviewState,
} from "../../shared/anonymize";
import type {
  LocalShell,
  SshProfile,
  SshTarget,
  TerminalAPI,
  TerminalOpen,
  TerminalSessionInfo,
  TerminalTransfer,
} from "../../shared/terminal";
import { Icon } from "../components/Icon";
import { folderBasename } from "../modules/shared/WorkspaceProjectBar";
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
  cwd?: string;
  target?: SshTarget;
  progress?: TerminalTransfer;
  port: TerminalPort;
}

export interface ActiveTerminalSessionDetail {
  id?: string;
  title?: string;
  shell?: LocalShell;
  type?: TerminalOpen["type"];
  state?: SessionTab["state"];
  location?: string;
}

declare global {
  interface Window {
    __illuminateActiveTerminalID?: string;
  }
}

let activeTerminalSessionSnapshot: ActiveTerminalSessionDetail | undefined;

export function getActiveTerminalSessionID(): string | undefined {
  if (activeTerminalSessionSnapshot?.id) return activeTerminalSessionSnapshot.id;
  if (typeof window !== "undefined") return window.__illuminateActiveTerminalID;
  return undefined;
}

export function getActiveTerminalSession(): ActiveTerminalSessionDetail | undefined {
  return activeTerminalSessionSnapshot;
}

const states = {
  opening: "正在连接",
  ready: "会话已连接",
  closed: "会话已结束",
  error: "连接失败",
} as const;

const labels: Record<LocalShell, string> = {
  powershell: "PowerShell",
  cmd: "CMD",
};

export interface TerminalWorkspaceProps {
  api?: TerminalAPI;
  visible: boolean;
  projectLocalFolder?: string;
}

export function TerminalWorkspace({
  api,
  visible,
  projectLocalFolder,
}: TerminalWorkspaceProps) {
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [tabs, setTabs] = useState<SessionTab[]>([]);
  const [activeID, setActiveID] = useState<string>();
  const [connection, setConnection] = useState<{ profile?: SshProfile }>();
  const [notice, setNotice] = useState("");
  const [sessionsHydrated, setSessionsHydrated] = useState(false);

  const ports = useRef(new Map<string, TerminalPort>());
  const hasAutoOpened = useRef(false);
  const cleanProjectCwd = projectLocalFolder?.trim() || undefined;
  const latestCwdRef = useRef(cleanProjectCwd);
  latestCwdRef.current = cleanProjectCwd;

  const lookup = tabs.find((tab) => tab.id === activeID) ?? tabs.at(-1);

  const editTab = useCallback((id: string, values: Partial<SessionTab>) => {
    setTabs((previous) =>
      previous.map((tab) => (tab.id === id ? { ...tab, ...values } : tab)),
    );
  }, []);

  const reportError = useCallback((message: string) => setNotice(message), []);

  const attachRemoteOrAISession = useCallback(
    (session: TerminalSessionInfo, focusTab: boolean, initialOutput?: string) => {
      let port = ports.current.get(session.id);
      const isNew = !port;
      if (!port) {
        port = { pending: initialOutput ?? "" };
        ports.current.set(session.id, port);
      } else if (initialOutput) {
        if (port.write) port.write(initialOutput);
        else port.pending = (port.pending + initialOutput).slice(-1024 * 1024);
      }

      const fallbackTitle = session.shell
        ? labels[session.shell]
        : session.type === "sftp"
          ? "SFTP"
          : session.type === "ssh"
            ? "SSH"
            : "终端";

      setTabs((previous) => {
        if (previous.some((item) => item.id === session.id)) {
          return previous.map((item) =>
            item.id === session.id
              ? {
                  ...item,
                  title: session.title || item.title,
                  location: session.location ?? item.location,
                  state: session.state,
                  shell: session.shell ?? item.shell,
                }
              : item,
          );
        }
        const created: SessionTab = {
          id: session.id,
          type: session.type,
          title: session.title || fallbackTitle,
          location: session.location,
          state: session.state,
          files: session.type === "sftp" ? "shown" : undefined,
          shell: session.shell,
          cwd: session.type === "local" ? session.location : undefined,
          port,
        };
        return [...previous, created];
      });

      hasAutoOpened.current = true;
      if (focusTab && isNew) {
        setActiveID(session.id);
      }
    },
    [],
  );

  useEffect(() => {
    if (!api) {
      setSessionsHydrated(false);
      return;
    }
    let attached = true;
    setSessionsHydrated(false);

    const detach = api.onEvent((event) => {
      if (event.type === "opened") {
        attachRemoteOrAISession(event.session, true);
        return;
      }
      const port = ports.current.get(event.id);
      if (!port) return;
      if (event.type === "output") {
        if (port.write) port.write(event.text);
        else port.pending = (port.pending + event.text).slice(-1024 * 1024);
      } else if (event.type === "ready") {
        editTab(event.id, { state: "ready" });
      } else if (event.type === "transfer") {
        editTab(event.id, { progress: event.progress });
      } else {
        editTab(event.id, { state: event.type, message: event.message });
      }
    });

    void api
      .profiles()
      .then((items) => {
        if (attached) setProfiles(items);
      })
      .catch((error: unknown) => {
        if (attached) reportError(terminalError(error));
      });

    if (typeof api.listSessions === "function") {
      void api
        .listSessions()
        .then(async (existing) => {
          if (!attached) return;
          if (existing.length > 0) {
            hasAutoOpened.current = true;
            for (let index = 0; index < existing.length; index++) {
              const session = existing[index]!;
              let buffered = "";
              if (typeof api.readOutput === "function") {
                try {
                  const snapshot = await api.readOutput(session.id, 32_000);
                  buffered = snapshot.output ?? "";
                } catch {
                  /* Best-effort replay of pre-mount AI terminal output. */
                }
              }
              if (!attached) return;
              attachRemoteOrAISession(
                session,
                index === existing.length - 1,
                buffered,
              );
            }
          }
          setSessionsHydrated(true);
        })
        .catch(() => {
          if (attached) setSessionsHydrated(true);
        });
    } else {
      setSessionsHydrated(true);
    }

    return () => {
      attached = false;
      detach();
    };
  }, [api, attachRemoteOrAISession, editTab, reportError]);

  const start = useCallback(
    (
      request: TerminalOpen,
      title: string,
      location?: string,
      replaceID?: string,
    ) => {
      if (!api) return;
      if (
        ports.current.size >= 12 &&
        !(replaceID && ports.current.has(replaceID))
      ) {
        setNotice("最多同时打开 12 个终端标签。");
        return;
      }
      const port: TerminalPort = { pending: "" };
      ports.current.set(request.id, port);
      const localCwd = request.type === "local" ? request.cwd : undefined;
      const tab: SessionTab = {
        id: request.id,
        type: request.type,
        title,
        location: location ?? localCwd,
        state: "opening",
        files: request.type === "sftp" ? "shown" : undefined,
        port,
        shell: request.type === "local" ? request.shell : undefined,
        cwd: localCwd,
        target: request.type === "local" ? undefined : { ...request.target },
      };
      setTabs((previous) =>
        replaceID && previous.some((item) => item.id === replaceID)
          ? previous.map((item) => (item.id === replaceID ? tab : item))
          : [...previous, tab],
      );
      if (replaceID) {
        ports.current.delete(replaceID);
        void api.close(replaceID).catch(() => undefined);
      }
      hasAutoOpened.current = true;
      setActiveID(request.id);
      setNotice("");
      void api
        .open(request)
        .then(() => {
          if (ports.current.has(request.id) && port.size) {
            return api.resize(request.id, port.size.columns, port.size.rows);
          }
        })
        .catch((error: unknown) => {
          editTab(request.id, { state: "error", message: terminalError(error) });
        });
    },
    [api, editTab],
  );

  const openLocalShell = useCallback(
    (shell: LocalShell) => {
      const cwd = latestCwdRef.current;
      start(
        {
          id: crypto.randomUUID(),
          type: "local",
          shell,
          ...(cwd ? { cwd } : {}),
        },
        labels[shell],
        cwd,
      );
    },
    [start],
  );

  // Auto-open an initial PowerShell tab the first time the user enters 终端 on Desktop.
  useEffect(() => {
    if (!api || !visible || !sessionsHydrated) return;
    if (hasAutoOpened.current || tabs.length > 0 || ports.current.size > 0) {
      return;
    }
    hasAutoOpened.current = true;
    openLocalShell("powershell");
  }, [api, visible, sessionsHydrated, tabs.length, openLocalShell]);

  // Broadcast active session changes so the right-side AI dock & `/terminal` tools target the focused tab.
  useEffect(() => {
    const detail: ActiveTerminalSessionDetail = {
      id: lookup?.id,
      title: lookup?.title,
      shell: lookup?.shell,
      type: lookup?.type,
      state: lookup?.state,
      location: lookup?.location,
    };
    activeTerminalSessionSnapshot = lookup ? detail : undefined;
    if (typeof window !== "undefined") {
      window.__illuminateActiveTerminalID = lookup?.id;
      window.dispatchEvent(
        new CustomEvent("illuminate:terminal-active-session", { detail }),
      );
    }
  }, [
    lookup?.id,
    lookup?.title,
    lookup?.shell,
    lookup?.type,
    lookup?.state,
    lookup?.location,
  ]);

  function connect(target: SshTarget, secret: string, type: "ssh" | "sftp") {
    setConnection(undefined);
    start(
      { id: crypto.randomUUID(), type, target, secret },
      target.label,
      target.username + "@" + target.host + ":" + target.port,
    );
  }

  function reopen(tab: SessionTab) {
    if (tab.type === "local" && tab.shell) {
      const cwd = tab.cwd ?? cleanProjectCwd;
      start(
        {
          id: crypto.randomUUID(),
          type: "local",
          shell: tab.shell,
          ...(cwd ? { cwd } : {}),
        },
        tab.title,
        cwd ?? tab.location,
        tab.id,
      );
    } else if (tab.target) {
      const { target } = tab;
      const profile = profiles.find(
        (item) =>
          item.host === target.host &&
          item.port === target.port &&
          item.username === target.username,
      ) ?? { id: "", ...target };
      setConnection({ profile });
    }
  }

  function close(tab: SessionTab) {
    const index = tabs.findIndex((item) => item.id === tab.id);
    ports.current.delete(tab.id);
    setTabs((previous) => previous.filter((item) => item.id !== tab.id));
    if (lookup?.id === tab.id) {
      setActiveID((tabs[index + 1] ?? tabs[index - 1])?.id);
    }
    void api
      ?.close(tab.id)
      .catch((error: unknown) => reportError(terminalError(error)));
  }

  if (!api) {
    return (
      <p className="terminal-unavailable">
        终端需要在 illuminate Windows 桌面应用中打开。
      </p>
    );
  }

  const activeShellMode =
    lookup?.type === "local"
      ? lookup.shell
      : lookup?.type === "ssh" || lookup?.type === "sftp"
        ? "ssh"
        : undefined;
  const blindReview = useSyncExternalStore(
    subscribeBlindReviewState,
    getBlindReviewState,
    getBlindReviewState,
  );
  const displayProjectCwd = cleanProjectCwd
    ? blindReview.enabled
      ? anonymizePath(cleanProjectCwd)
      : cleanProjectCwd
    : undefined;
  const displayProjectCwdLabel = cleanProjectCwd
    ? blindReview.enabled
      ? anonymizeFolderLabel(cleanProjectCwd)
      : folderBasename(cleanProjectCwd)
    : undefined;
  const displayLocation = (loc?: string) =>
    loc ? (blindReview.enabled ? anonymizePath(loc) : loc) : undefined;
  const displayTitle = (rawTitle: string) =>
    blindReview.enabled ? anonymizeText(rawTitle) : rawTitle;

  return (
    <section className="terminal-workspace" aria-label="终端工作区">
      <div className="terminal-strip glass-surface">
        <div
          className="terminal-mode-selector"
          role="group"
          aria-label="终端模式与新建会话"
        >
          {(["powershell", "cmd"] as const).map((shell) => (
            <button
              type="button"
              key={shell}
              className="terminal-mode-button"
              data-active={activeShellMode === shell}
              title={
                displayProjectCwd
                  ? `新建 ${labels[shell]} 会话（工作目录：${displayProjectCwd}）`
                  : `新建 ${labels[shell]} 会话`
              }
              onClick={() => openLocalShell(shell)}
            >
              <Icon name="terminal" size={14} />
              <span>{labels[shell]}</span>
            </button>
          ))}
          <button
            type="button"
            className="terminal-mode-button"
            data-active={activeShellMode === "ssh"}
            title="连接 SSH / SFTP 远程服务器"
            onClick={() => setConnection({})}
          >
            <Icon name="network" size={14} />
            <span>SSH</span>
          </button>
        </div>

        {cleanProjectCwd && (
          <span
            className="terminal-cwd-chip"
            title={`项目工作目录：${displayProjectCwd}`}
          >
            <Icon name="folder" size={13} />
            <span>工作目录: {displayProjectCwdLabel}</span>
          </span>
        )}

        <span className="terminal-strip-divider" aria-hidden="true" />

        <div className="terminal-tabs" role="tablist" aria-label="终端会话">
          {tabs.map((tab) => {
            const tabTitle = displayTitle(tab.title);
            const tabLoc = displayLocation(tab.location);
            return (
            <div
              className="terminal-tab"
              data-active={lookup?.id === tab.id}
              key={tab.id}
            >
              <button
                type="button"
                role="tab"
                id={"terminal-tab-" + tab.id}
                aria-controls={"terminal-body-" + tab.id}
                aria-selected={lookup?.id === tab.id}
                title={
                  tabLoc ? tabTitle + "\n" + tabLoc : tabTitle
                }
                onClick={() => setActiveID(tab.id)}
              >
                <span
                  aria-hidden="true"
                  className="terminal-tab-dot"
                  data-state={tab.state}
                />
                <Icon
                  name={tab.type === "sftp" ? "folder" : "terminal"}
                  size={15}
                />
                <span className="terminal-tab-name">{tabTitle}</span>
                {tab.type === "sftp" && <small>SFTP</small>}
                {tab.type === "ssh" && <small>SSH</small>}
              </button>
              <button
                type="button"
                className="terminal-tab-close icon-button"
                title="关闭标签"
                aria-label={"关闭 " + tabTitle}
                onClick={() => close(tab)}
              >
                <Icon name="close" size={13} />
              </button>
            </div>
          );
          })}
        </div>
      </div>

      {notice && (
        <div
          className="terminal-notice terminal-workspace-notice"
          data-error="true"
          role="alert"
        >
          <span>{notice}</span>
          <button
            className="icon-button"
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice("")}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      {!tabs.length && (
        <div className="terminal-empty">
          <Icon name="terminal" size={42} />
          <p>选择上方 PowerShell、CMD 或 SSH 开启终端会话，或通过右侧 AI 助手直接执行命令行。</p>
          <div className="terminal-quick-hosts" aria-label="快速启动终端">
            <button
              type="button"
              className="button primary-button"
              onClick={() => openLocalShell("powershell")}
            >
              <Icon name="terminal" size={15} />
              启动 PowerShell
            </button>
            <button
              type="button"
              className="button"
              onClick={() => openLocalShell("cmd")}
            >
              <Icon name="terminal" size={15} />
              启动 CMD
            </button>
            <button
              type="button"
              className="button"
              onClick={() => setConnection({})}
            >
              <Icon name="network" size={15} />
              SSH 连接
            </button>
          </div>
          {profiles.length > 0 && (
            <div className="terminal-quick-hosts" aria-label="已保存的 SSH 主机">
              {profiles.map((profile) => (
                <button
                  type="button"
                  key={profile.id}
                  className="button"
                  title={
                    blindReview.enabled
                      ? `<USER>@${anonymizeText(profile.host)}`
                      : profile.username + "@" + profile.host
                  }
                  onClick={() => setConnection({ profile })}
                >
                  <Icon name="terminal" size={15} />
                  {blindReview.enabled ? anonymizeText(profile.label) : profile.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tabs.map((tab) => {
        const selected = lookup?.id === tab.id;
        const showFiles = tab.files === "shown";
        const ready = tab.state === "ready";
        return (
          <section
            key={tab.id}
            id={"terminal-body-" + tab.id}
            role="tabpanel"
            aria-labelledby={"terminal-tab-" + tab.id}
            className="terminal-session"
            hidden={!selected}
          >
            <div className="terminal-session-bar">
              <span
                className="terminal-session-location"
                title={displayLocation(tab.location)}
              >
                {tab.location
                  ? `${displayTitle(tab.title)} · ${displayLocation(tab.location)}`
                  : displayTitle(tab.title)}
              </span>
              <span
                className="terminal-session-state"
                data-state={tab.state}
                role="status"
              >
                {tab.message ??
                  (tab.type === "local" && ready
                    ? "本地会话运行中 · 支持右侧 AI 实时调用"
                    : states[tab.state])}
              </span>
              <div className="terminal-session-actions">
                {(tab.state === "closed" || tab.state === "error") &&
                  (tab.shell || tab.target) && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => reopen(tab)}
                    >
                      重新打开
                    </button>
                  )}
                {tab.type !== "sftp" && (
                  <>
                    <button
                      type="button"
                      className="button"
                      title="Ctrl+Shift+C"
                      onClick={() => tab.port.copy?.()}
                    >
                      复制
                    </button>
                    <button
                      type="button"
                      className="button"
                      title="Ctrl+Shift+V"
                      disabled={!ready}
                      onClick={() => tab.port.paste?.()}
                    >
                      粘贴
                    </button>
                  </>
                )}
                {tab.type === "ssh" && (
                  <button
                    type="button"
                    className="button"
                    disabled={!ready && !showFiles}
                    aria-pressed={showFiles}
                    onClick={() =>
                      editTab(tab.id, { files: showFiles ? "hidden" : "shown" })
                    }
                  >
                    SFTP 文件
                  </button>
                )}
              </div>
            </div>
            <div
              className="terminal-session-body"
              data-files-only={tab.type === "sftp"}
            >
              {tab.type !== "sftp" && (
                <TerminalViewport
                  api={api}
                  id={tab.id}
                  port={tab.port}
                  active={selected && visible}
                  ready={ready}
                  reportError={reportError}
                />
              )}
              {tab.files && (
                <div className="terminal-sftp-column" hidden={!showFiles}>
                  <SftpBrowser
                    api={api}
                    id={tab.id}
                    connected={ready}
                    progress={tab.progress}
                    resetProgress={() =>
                      editTab(tab.id, { progress: undefined })
                    }
                    onHide={
                      tab.type === "ssh"
                        ? () => editTab(tab.id, { files: "hidden" })
                        : undefined
                    }
                  />
                </div>
              )}
            </div>
          </section>
        );
      })}

      {connection && (
        <ConnectionDialog
          api={api}
          profiles={profiles}
          initial={connection.profile}
          onProfiles={setProfiles}
          onConnect={connect}
          onClose={() => setConnection(undefined)}
        />
      )}
    </section>
  );
}
