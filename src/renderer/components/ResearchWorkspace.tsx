import { useEffect, useRef, useState } from "react";
import type { ResearchReport } from "../../shared/models";
import { downloadText } from "../utils/download";
import { MarkdownText } from "./MarkdownText";
import { formatPaperDate } from "./libraryState";

export function ResearchWorkspace({
  reports,
  busy,
  onResearch,
  onRemove,
}: {
  reports: readonly ResearchReport[];
  busy: boolean;
  onResearch: (topic: string) => Promise<boolean>;
  onRemove: (reportID: string) => void;
}) {
  const [topic, setTopic] = useState("");
  const [selectedID, setSelectedID] = useState(reports[0]?.id);
  const previousFirstID = useRef(reports[0]?.id);
  useEffect(() => {
    if (reports[0]?.id !== previousFirstID.current || (reports.length && !reports.some((report) => report.id === selectedID))) {
      setSelectedID(reports[0]?.id);
    }
    previousFirstID.current = reports[0]?.id;
  }, [reports, selectedID]);
  const selected = reports.find((report) => report.id === selectedID);

  return (
    <section className="research-workspace" aria-label="主题调研">
      <header className="research-query">
        <form onSubmit={async (event) => {
          event.preventDefault();
          if (topic.trim() && !busy && await onResearch(topic.trim())) setTopic("");
        }}>
          <label htmlFor="research-topic">研究主题</label>
          <div>
            <input id="research-topic" value={topic} placeholder="例如：gas selectivity in porous materials"
              maxLength={500} disabled={busy} onChange={(event) => setTopic(event.target.value)} />
            <button type="submit" className="button primary-button" disabled={busy || !topic.trim()}>
              {busy ? "正在调研…" : "开始调研"}
            </button>
          </div>
        </form>
        <p>检索论文摘要，生成附来源的调研记录。</p>
      </header>
      <div className="research-body">
        <nav className="research-history" aria-label="调研记录">
          {reports.length ? reports.map((report) => (
            <button type="button" key={report.id} data-active={selectedID === report.id} onClick={() => setSelectedID(report.id)}>
              <strong>{report.topic}</strong><span>{formatPaperDate(report.date)}</span>
            </button>
          )) : <p>尚无调研记录</p>}
        </nav>
        <article className="research-report">
          {selected ? <>
            <header>
              <h2>{selected.topic}</h2>
              <div>
                <button className="button secondary-button" type="button"
                  onClick={() => downloadText(`${selected.topic}.md`, selected.markdown)}>导出 Markdown</button>
                <button className="button danger-button" type="button" onClick={() => onRemove(selected.id)}>删除记录</button>
              </div>
            </header>
            <MarkdownText text={selected.markdown} />
          </> : <div className="research-empty"><h2>从一个研究问题开始</h2><p>输入主题后，报告会保存在本地资料库中。</p></div>}
        </article>
      </div>
    </section>
  );
}
