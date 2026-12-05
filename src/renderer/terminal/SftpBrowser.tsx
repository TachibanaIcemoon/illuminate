import { useCallback, useEffect, useRef, useState } from "react";
import type { SftpDirectory, SftpEntry, TerminalAPI, TerminalTransfer } from "../../shared/terminal";
import { Icon } from "../components/Icon";
import { byteSize, terminalError } from "./terminal-ui";

const names: Record<SftpEntry["kind"], string> = { directory: "文件夹", file: "文件", link: "链接", other: "其他" };
const date = (value: number | undefined) => value === undefined ? "—"
  : new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const joinRemote = (directory: string, name: string) => directory.replace(/\/$/, "") + "/" + name;
function parentPath(path: string) {
  const normalized = path.replace(/\/+$/, "");
  return normalized.slice(0, normalized.lastIndexOf("/")) || "/";
}

export function SftpBrowser({ api, id, connected, progress, resetProgress, onHide }: {
  api: TerminalAPI; id: string; connected: boolean; progress?: TerminalTransfer;
  resetProgress(): void; onHide?: () => void;
}) {
  const [directory, setDirectory] = useState<SftpDirectory>();
  const [address, setAddress] = useState(".");
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<"files" | "transfer">();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [draft, setDraft] = useState<{ type: "mkdir" | "rename"; original?: string; name: string }>();
  const revision = useRef(0);
  const current = directory?.entries.find((item) => item.name === selected);
  const blocked = loading || !!busy || !connected;
  const entries = (directory?.entries ?? []).filter((item) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  const read = useCallback(async (path: string) => {
    const token = ++revision.current;
    setLoading(true);
    try {
      const next = await api.listFiles(id, path);
      if (token !== revision.current) return;
      setDirectory(next);
      setAddress(next.path);
      setSelected("");
      setDraft(undefined);
    } catch (error) {
      if (token === revision.current) setNotice({ text: terminalError(error), error: true });
    } finally {
      if (token === revision.current) setLoading(false);
    }
  }, [api, id]);
  useEffect(() => {
    if (connected) void read(".");
    else setLoading(false);
    return () => { revision.current++; };
  }, [connected, read]);

  async function go(path: string) {
    if (blocked || !path.trim()) return;
    setNotice(undefined);
    await read(path);
  }

  async function perform(mode: "files" | "transfer", work: () => Promise<void>) {
    if (blocked) return;
    setNotice(undefined);
    setBusy(mode);
    if (mode === "transfer") resetProgress();
    try { await work(); }
    catch (error) { setNotice({ text: terminalError(error), error: true }); }
    finally { setBusy(undefined); }
  }

  function fetchFile(item: SftpEntry) {
    const path = directory?.path;
    if (!path || item.kind === "directory" || item.kind === "other") return;
    void perform("transfer", async () => {
      const saved = await api.download(id, joinRemote(path, item.name));
      if (saved) setNotice({ text: "已下载至 " + saved });
    });
  }

  function openEntry(item: SftpEntry) {
    if (!directory) return;
    if (item.kind === "directory" || item.kind === "link") void go(joinRemote(directory.path, item.name));
    else fetchFile(item);
  }

  return <section className="terminal-sftp" aria-label="SFTP 文件浏览器">
    <div className="terminal-sftp-heading">
      <h3><Icon name="folder" size={17} /> SFTP</h3>
      <button type="button" className="icon-button" aria-label="刷新 SFTP 目录" title="刷新"
        disabled={blocked} onClick={() => void go(directory?.path ?? address)}><Icon name="refresh" size={15} /></button>
      {onHide && <button type="button" aria-label="收起 SFTP 面板" title="收起" className="icon-button" onClick={onHide}><Icon name="close" size={15} /></button>}
    </div>
    <form className="terminal-sftp-address" onSubmit={(event) => { event.preventDefault(); void go(address); }}>
      <button className="icon-button" type="button" aria-label="SFTP 上一级" title="上一级"
        disabled={blocked || !directory || directory.path === "/"} onClick={() => void go(parentPath(directory?.path ?? "/"))}>↑</button>
      <input aria-label="远端目录" value={address} maxLength={4096} onChange={(event) => setAddress(event.target.value)} autoComplete="off" />
      <button className="button" type="submit" disabled={blocked}>前往</button>
    </form>
    <div className="terminal-sftp-actions">
      <button className="button primary-button" type="button" disabled={blocked || !directory} onClick={() => void perform("transfer", async () => {
        if (!directory) return;
        const result = await api.upload(id, directory.path);
        if (!result) return;
        await read(directory.path);
        if (result.failed.length) setNotice({ text: result.uploaded.length + " 个文件已上传。\n" +
          result.failed.map(({ file, message }) => file + " · " + message).join("\n"), error: true });
        else setNotice({ text: result.cancelled ? "传输已取消，已上传 " + result.uploaded.length + " 个文件。" :
          "已上传 " + result.uploaded.length + " 个文件。" });
      })}>上传文件</button>
      <button className="button" type="button" disabled={blocked || !current || current.kind === "directory" || current.kind === "other"}
        onClick={() => { if (current) fetchFile(current); }}>下载文件</button>
      <button className="button" type="button" disabled={blocked || !directory}
        onClick={() => setDraft({ type: "mkdir", name: "" })}>新建文件夹</button>
      <button className="button" type="button" disabled={blocked || !current}
        onClick={() => { if (current) setDraft({ type: "rename", original: current.name, name: current.name }); }}>重命名</button>
    </div>
    {draft && <form className="terminal-sftp-address" onSubmit={(event) => {
      event.preventDefault();
      void perform("files", async () => {
        if (!directory) return;
        if (draft.type === "mkdir") await api.makeDirectory(id, directory.path, draft.name);
        else await api.renameFile(id, directory.path, draft.original!, draft.name);
        await read(directory.path);
      });
    }}>
      <input autoFocus required aria-label={draft.type === "mkdir" ? "新文件夹名称" : "新名称"} value={draft.name} maxLength={255}
        onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      <button className="button primary-button" type="submit" disabled={blocked}>{draft.type === "mkdir" ? "创建" : "保存名称"}</button>
      <button className="button" type="button" onClick={() => setDraft(undefined)}>取消</button>
    </form>}
    <label className="terminal-file-search"><Icon name="search" size={15} />
      <input type="search" aria-label="搜索当前目录" placeholder="搜索当前目录" value={query} onChange={(event) => setQuery(event.target.value)} />
    </label>
    <div className="terminal-file-scroll" aria-busy={loading}>
      <table className="terminal-file-table" aria-label="远端文件列表">
        <thead><tr><th scope="col">名称</th><th scope="col">大小</th><th scope="col">修改时间</th></tr></thead>
        <tbody>{entries.map((item) => <tr key={item.name} data-selected={selected === item.name}>
          <td><button className="terminal-file-name" type="button" title={item.name + " · " + names[item.kind]}
            aria-pressed={selected === item.name} onClick={() => setSelected(item.name)}
            onDoubleClick={() => openEntry(item)} onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); openEntry(item); }
            }}>
            <Icon name={item.kind === "directory" ? "folder" : "document"} size={15} /><span>{item.name}</span>
          </button></td>
          <td>{item.kind === "file" ? byteSize(item.size) : "—"}</td><td>{date(item.modifiedAt)}</td>
        </tr>)}</tbody>
      </table>
      {loading && <p className="terminal-file-note" role="status">正在读取目录…</p>}
      {connected && directory && !loading && !entries.length && <p className="terminal-file-note">{query ? "没有匹配的文件" : "此目录为空"}</p>}
      {!connected && <p className="terminal-file-note">SSH 连接已结束。</p>}
    </div>
    {busy === "transfer" && <div className="terminal-transfer" role="status">
      {progress ? <>
        <div><span title={progress.file}>{progress.direction === "upload" ? "上传" : "下载"} · {progress.file}</span>
          <small>{byteSize(progress.transferred)} / {byteSize(progress.total)}{progress.count > 1 ? " · " + progress.index + "/" + progress.count : ""}</small></div>
        <progress aria-label="文件传输进度" value={Math.min(progress.transferred, progress.total || 1)} max={progress.total || 1} />
        <button className="button" type="button" onClick={() => void api.cancelTransfer(id).catch((error) =>
          setNotice({ text: terminalError(error), error: true }))}>取消传输</button>
      </> : <span>正在准备传输…</span>}
    </div>}
    {notice && <div className="terminal-notice" data-error={!!notice.error} role={notice.error ? "alert" : "status"}>{notice.text}</div>}
  </section>;
}
