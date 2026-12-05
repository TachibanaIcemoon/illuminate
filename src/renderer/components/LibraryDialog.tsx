import { useEffect, useRef, useState } from "react";

export interface LibraryDialogRequest {
  title: string;
  description?: string;
  initialValue?: string;
  label?: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
  onDelete?: () => void | Promise<void>;
}

export function LibraryDialog({
  request,
  onClose,
}: {
  request: LibraryDialogRequest;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(request.initialValue ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    const priorFocus = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (priorFocus instanceof HTMLElement) priorFocus.focus();
    };
  }, []);

  async function submit(action: () => void | Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作未完成，请重试。");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="library-dialog"
      aria-labelledby="library-dialog-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
    >
      <form onSubmit={(event) => { event.preventDefault(); if (!busy) void submit(() => request.onConfirm(value.trim())); }}>
        <h2 id="library-dialog-title">{request.title}</h2>
        {request.description && <p>{request.description}</p>}
        {request.label && (
          <label>
            {request.label}
            <input autoFocus value={value} maxLength={240} disabled={busy}
              onChange={(event) => setValue(event.target.value)} />
          </label>
        )}
        {error && <p className="dialog-error" role="alert">{error}</p>}
        <footer>
          {request.onDelete && (
            <button type="button" className="button danger-button" disabled={busy}
              onClick={() => void submit(() => request.onDelete?.())}>删除文件夹</button>
          )}
          <span />
          <button type="button" className="button secondary-button" onClick={onClose} disabled={busy}>取消</button>
          <button type="submit" className={`button ${request.destructive ? "danger-button" : "primary-button"}`}
            disabled={busy || (!!request.label && !value.trim())}>
            {busy ? "处理中…" : request.confirmLabel ?? "保存"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
