import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SshProfile, SshTarget, TerminalAPI } from "../../shared/terminal";
import { Icon } from "../components/Icon";
import { terminalError } from "./terminal-ui";

const empty: SshTarget = { label: "", host: "", port: 22, username: "", auth: "password" };

export function ConnectionDialog({ api, profiles, initial, onProfiles, onConnect, onClose }: {
  api: TerminalAPI; profiles: SshProfile[]; initial?: SshProfile;
  onProfiles(next: SshProfile[]): void; onConnect(target: SshTarget, secret: string, type: "ssh" | "sftp"): void; onClose(): void;
}) {
  const node = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [selected, setSelected] = useState(initial?.id);
  const [target, setTarget] = useState<SshTarget>(initial ? {
    label: initial.label, host: initial.host, port: initial.port, username: initial.username, auth: initial.auth, keyPath: initial.keyPath,
  } : empty);
  const [secret, setSecret] = useState("");
  const [port, setPort] = useState(String(initial?.port ?? 22));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  useEffect(() => {
    const current = node.current;
    current?.showModal();
    return () => current?.close();
  }, []);

  function choose(profile?: SshProfile) {
    setSelected(profile?.id);
    setTarget(profile ? { label: profile.label, host: profile.host, port: profile.port, username: profile.username,
      auth: profile.auth, keyPath: profile.keyPath } : empty);
    setPort(String(profile?.port ?? 22));
    setSecret("");
    setNotice(undefined);
  }

  function getTarget(): SshTarget | undefined {
    if (!form.current?.reportValidity()) return;
    if (target.auth === "key" && !target.keyPath) { setNotice({ text: "请选择 SSH 私钥文件。", error: true }); return; }
    return { ...target, host: target.host.trim(), username: target.username.trim(), label: target.label.trim() || target.host.trim(),
      port: Number(port), keyPath: target.auth === "key" ? target.keyPath : undefined };
  }

  async function change(action: () => Promise<void>) {
    setBusy(true);
    setNotice(undefined);
    try { await action(); }
    catch (error) { setNotice({ text: terminalError(error), error: true }); }
    finally { setBusy(false); }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const options = getTarget();
    if (!options || busy) return;
    if (options.auth === "password" && !secret) { setNotice({ text: "请输入 SSH 登录密码。", error: true }); return; }
    const origin = (event.nativeEvent as SubmitEvent).submitter;
    const type = origin instanceof HTMLButtonElement && origin.value === "sftp" ? "sftp" : "ssh";
    onConnect(options, secret, type);
  }

  return <dialog ref={node} className="terminal-connection-dialog" aria-labelledby="terminal-connection-title" onCancel={onClose}>
    <header className="terminal-dialog-heading">
      <h2 id="terminal-connection-title">SSH 与 SFTP 连接</h2>
      <button type="button" className="icon-button" aria-label="关闭连接窗口" onClick={onClose}><Icon name="close" /></button>
    </header>
    <div className="terminal-dialog-body">
      <aside className="terminal-profile-list" aria-label="已保存主机">
        <button type="button" className="button" aria-pressed={selected === undefined} onClick={() => choose()}>新建主机</button>
        {profiles.map((profile) => <button className="terminal-profile" key={profile.id} type="button"
          aria-pressed={profile.id === selected} title={profile.username + "@" + profile.host + ":" + profile.port} onClick={() => choose(profile)}>
          <strong>{profile.label}</strong><small>{profile.username}@{profile.host}:{profile.port}</small>
        </button>)}
        {!profiles.length && <p>暂无已保存主机</p>}
      </aside>
      <form ref={form} className="terminal-host-form" onSubmit={connect}>
        <div className="terminal-host-fields">
          <label>连接名称<input value={target.label} maxLength={100} placeholder="可选"
            onChange={(event) => setTarget({ ...target, label: event.target.value })} /></label>
          <label>主机地址<input autoFocus required value={target.host} maxLength={255} placeholder="host.example.edu"
            autoComplete="off" onChange={(event) => setTarget({ ...target, host: event.target.value })} /></label>
          <label>用户名<input required value={target.username} maxLength={128} autoComplete="off"
            onChange={(event) => setTarget({ ...target, username: event.target.value })} /></label>
          <label>端口<input type="number" required min={1} max={65535} step={1} value={port} onChange={(event) => setPort(event.target.value)} /></label>
          <label>认证方式<select value={target.auth} onChange={(event) => {
            setTarget({ ...target, auth: event.target.value === "key" ? "key" : "password" }); setSecret("");
          }}><option value="password">密码</option><option value="key">SSH 私钥</option></select></label>
          <label>{target.auth === "key" ? "私钥口令（可选）" : "密码"}
            <input type="password" autoComplete="off" maxLength={16384} value={secret} onChange={(event) => setSecret(event.target.value)} />
          </label>
          {target.auth === "key" && <div className="terminal-key-field">
            <label>私钥文件<input value={target.keyPath ?? ""} readOnly placeholder="选择本地私钥" /></label>
            <button type="button" className="button" disabled={busy} onClick={() => void change(async () => {
              const keyPath = await api.selectKey();
              if (keyPath) setTarget((last) => ({ ...last, keyPath }));
            })}>选择文件</button>
          </div>}
        </div>
        {notice && <p className="terminal-notice" data-error={!!notice.error} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
        <div className="terminal-dialog-actions">
          {selected && <button type="button" className="button" disabled={busy} onClick={() => void change(async () => {
            const next = await api.removeProfile(selected);
            onProfiles(next);
            choose();
          })}>移除主机</button>}
          <button type="button" className="button" disabled={busy} onClick={() => {
            const options = getTarget();
            if (!options) return;
            void change(async () => {
              const next = await api.saveProfile({ ...options, id: selected });
              onProfiles(next);
              if (!selected) setSelected(next.find((item) => !profiles.some((old) => old.id === item.id))?.id);
              setTarget(options);
              setNotice({ text: "主机资料已保存。" });
            });
          }}>保存主机</button>
          <button type="submit" className="button" value="sftp" disabled={busy}>连接 SFTP</button>
          <button type="submit" className="button primary-button" value="ssh" disabled={busy}>连接 SSH</button>
        </div>
      </form>
    </div>
  </dialog>;
}
