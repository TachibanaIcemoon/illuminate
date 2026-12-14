import { useEffect, useState } from "react";
import {
  downloadReactioDrawing, readReactioDrawing, reactioPreview, restoreReactio, type ChemDrawFormat,
} from "../chemistry/reactioDrawings";
import { withReactio } from "../chemistry/reactioClient";
import "../chemistry/reactioWorkspace.css";

export function ReactioDrawingCard({ projectID, id, title, onOpen }: {
  projectID: string; id: string; title: string; onOpen(): void;
}) {
  const [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setPreview(undefined);
    setIssue("");
    void readReactioDrawing(projectID, id).then(async (record) => {
      controller.signal.throwIfAborted();
      if (record.preview && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(record.preview)) return record.preview;
      return withReactio(async (client) => {
        await restoreReactio(client, record.snapshot);
        return reactioPreview(client);
      }, controller.signal);
    }).then((image) => {
      if (!controller.signal.aborted) setPreview(image);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setIssue(error instanceof Error ? error.message : String(error));
    });
    return () => controller.abort();
  }, [projectID, id]);

  const save = async (format: ChemDrawFormat) => {
    setIssue("");
    setBusy(true);
    try { await downloadReactioDrawing(projectID, id, format); }
    catch (error) { setIssue(error instanceof Error ? error.message : String(error)); }
    finally { setBusy(false); }
  };

  return <figure className="reactio-chat-card" aria-label="Reactio Draw 绘图结果">
    <figcaption>{title}<span>2D</span></figcaption>
    {preview && <img src={preview} alt={title + " 的化学图稿"} />}
    <div className="reactio-chat-actions">
      <button className="button secondary-button" onClick={onOpen} type="button">打开二维结构</button>
      {(["cdx", "cdxml"] as const).map((format) => <button type="button" className="button secondary-button" key={format}
        disabled={busy} onClick={() => void save(format)}>下载 {format.toUpperCase()}</button>)}
    </div>
    {issue && <p className="research-message-issue" role="alert">{issue}</p>}
  </figure>;
}
