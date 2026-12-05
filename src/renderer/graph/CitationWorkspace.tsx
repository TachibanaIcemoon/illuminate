import { useEffect, useMemo, useRef, useState } from "react";
import {
  CITATION_NAMESPACE, analyzeCitationPair, citationPathLabels, mergeCitationPapers,
  type CitationEdge, type CitationPaper, type CitationRecord,
} from "../../shared/citations";
import type { IlluminateAPI } from "../../shared/ipc";
import { Icon } from "../components/Icon";
import { KnowledgeWorkspace, type KnowledgeWorkspaceProps } from "../components/KnowledgeWorkspace";
import { DOCUMENTS_CHANGED_EVENT, saveDocument } from "../workbench/persistence";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { downloadText } from "../utils/download";
import { CitationMap, type CitationFilter } from "./CitationMap";
import {
  buildCitationComparison, buildCitationNetwork, citationCatalog, libraryCitation, listCitationRecords, searchCitationCatalog,
} from "./citationStore";
import "./CitationWorkspace.css";

type View = CitationRecord["view"] | "concepts";
type Pair = [CitationPaper | undefined, CitationPaper | undefined];
const views: { key: View; title: string }[] = [
  { key: "explore", title: "探索" }, { key: "compare", title: "对比" },
  { key: "paths", title: "关系路径" }, { key: "concepts", title: "概念图" },
];

type Props = KnowledgeWorkspaceProps & {
  projectID: string;
  api?: IlluminateAPI["citations"];
  request?: { id: string; namespace: string; projectID: string; token: number };
};

export function CitationWorkspace({ projectID, api, request, ...concepts }: Props) {
  const [mode, setMode] = useState<View>("explore");
  const [records, setRecords] = useState<CitationRecord[]>([]);
  const [ready, setReady] = useState(false);
  const [network, setNetwork] = useState<CitationRecord>();
  const [comparison, setComparison] = useState<CitationRecord>();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<CitationPaper[]>();
  const [pair, setPair] = useState<Pair>([undefined, undefined]);
  const [inspected, setInspected] = useState<CitationPaper>();
  const [localOnly, setLocalOnly] = useState(!api);
  const [filter, setFilter] = useState<CitationFilter>("all");
  const [year, setYear] = useState<number>();
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const active = useRef<AbortController | undefined>(undefined);
  const opened = useRef<number | undefined>(undefined);
  const record = mode === "explore" ? network : mode === "compare" || mode === "paths" ? comparison : undefined;
  const comparisonSignals = useMemo(() => record?.roots.length === 2 && mode === "compare"
    ? analyzeCitationPair(record, record.roots[0], record.roots[1]) : undefined, [record, mode]);
  useWorkspaceResearchSource("knowledge", record?.id, record?.title, CITATION_NAMESPACE);

  useEffect(() => {
    let live = true;
    const refresh = () => void listCitationRecords(projectID).then((value) => {
      if (live) { setRecords(value); setReady(true); }
    }, (cause: unknown) => {
      if (live) { setError(message(cause)); setReady(true); }
    });
    refresh();
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ namespace: string; projectID: string }>).detail;
      if (detail?.namespace === CITATION_NAMESPACE && detail.projectID === projectID) refresh();
    };
    window.addEventListener(DOCUMENTS_CHANGED_EVENT, changed);
    return () => {
      live = false;
      active.current?.abort();
      active.current = undefined;
      window.removeEventListener(DOCUMENTS_CHANGED_EVENT, changed);
    };
  }, [projectID]);

  const loadRecord = (loaded: CitationRecord) => {
    setMode(loaded.view);
    setYear(undefined);
    if (loaded.roots.length === 1) {
      setNetwork(loaded);
      setInspected(loaded.papers.find((paper) => paper.id === loaded.roots[0]));
    } else {
      setPair(loaded.roots.map((id) => loaded.papers.find((paper) => paper.id === id)) as Pair);
      setComparison(loaded);
      setInspected(undefined);
    }
  };
  useEffect(() => {
    if (!request || !ready || request.projectID !== projectID || request.namespace !== CITATION_NAMESPACE ||
      opened.current === request.token) return;
    opened.current = request.token;
    active.current?.abort();
    setProgress("");
    const loaded = records.find((entry) => entry.id === request.id);
    if (loaded) loadRecord(loaded);
    else setError("当前项目中找不到这份已保存的引用网络。");
  }, [request, projectID, ready, records]);

  const catalog = useMemo(() =>
    mergeCitationPapers(pair.flatMap((paper) => paper ?? []), results ?? [], citationCatalog(records, concepts.papers)),
  [pair, results, records, concepts.papers]);
  const defaults = useMemo(() => mergeCitationPapers(
    records.filter((entry) => entry.roots.length === 1).slice(0, 10)
      .flatMap((entry) => entry.papers.find((paper) => paper.id === entry.roots[0]) ?? []),
    concepts.papers.map(libraryCitation),
  ).slice(0, 15), [records, concepts.papers]);
  const shortlist = results ?? defaults;
  const pastComparisons = records.filter((entry) => entry.roots.length === 2).slice(0, 5);
  const years = record?.papers.flatMap((item) => item.year === undefined ? [] : [item.year]) ?? [];
  const minYear = years.length ? Math.min(...years) : 0, maxYear = years.length ? Math.max(...years) : 0;

  const run = async (label: string, task: (signal: AbortSignal) => Promise<void>) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setProgress(label);
    setError("");
    try { await task(controller.signal); }
    catch (cause) { if (!controller.signal.aborted) setError(message(cause)); }
    finally {
      if (active.current === controller) { active.current = undefined; setProgress(""); }
    }
  };
  const options = (signal: AbortSignal) => ({ projectID, api, localOnly, papers: concepts.papers, signal });
  const explore = (paper: CitationPaper, refresh = false) => {
    setMode("explore");
    setInspected(paper);
    void run("正在读取引用网络…", async (signal) => {
      const loaded = await buildCitationNetwork(paper, options(signal), refresh);
      signal.throwIfAborted();
      loadRecord(loaded);
    });
  };
  const setEndpoint = (position: 0 | 1, paper?: CitationPaper) => {
    setPair((current) => position === 0 ? [paper, current[1]] : [current[0], paper]);
    setComparison(undefined);
  };
  const compare = (target: "compare" | "paths") => {
    const [a, b] = pair;
    if (!a || !b) return;
    void run("正在计算两篇论文的关联…", async (signal) => {
      const loaded = await buildCitationComparison(a, b, options(signal), target);
      signal.throwIfAborted();
      loadRecord(loaded);
    });
  };
  const selectPaper = (paper: CitationPaper) => {
    if (mode === "explore") explore(paper);
    else setEndpoint(pair[0] ? 1 : 0, paper);
  };
  const changeMode = (next: View) => {
    if (progress) return;
    setMode(next);
    setInspected(next === "explore" ? network?.papers.find((paper) => paper.id === network.roots[0]) : undefined);
    setYear(undefined);
    setError("");
  };
  const discuss = () => {
    if (!record || mode === "concepts") return;
    void run("正在绑定引用网络…", async (signal) => {
      const source = mode === record.view ? record : { ...record, id: crypto.randomUUID(), view: mode, updatedAt: Date.now() };
      if (source !== record) await saveDocument(CITATION_NAMESPACE, projectID, source);
      signal.throwIfAborted();
      window.dispatchEvent(new CustomEvent("illuminate:research-context", {
        detail: { projectID, context: { kind: "knowledge", sourceID: source.id, title: source.title, namespace: CITATION_NAMESPACE } },
      }));
    });
  };
  const filteredYear = year !== undefined && year < maxYear ? year : undefined;
  const inspectedID = inspected?.id ?? (mode === "explore" ? network?.roots[0] : undefined);
  const selected = inspectedID ? inspected ?? catalog.find((paper) => paper.id === inspectedID) : undefined;
  const related = record?.edges.filter((edge) => edge.from === selected?.id || edge.to === selected?.id) ?? [];

  return <section className="citation-workspace" aria-label="论文知识网络">
    <header className="citation-toolbar">
      <div className="citation-tabs" role="group" aria-label="知识网络视图">
        {views.map((view) => <button key={view.key} type="button" aria-pressed={mode === view.key} disabled={!!progress}
          onClick={() => changeMode(view.key)}>{view.title}</button>)}
      </div>
      {mode !== "concepts" && <div className="citation-actions">
        <label className="citation-offline"><input type="checkbox" checked={localOnly}
          disabled={!api || !!progress} onChange={(event) => setLocalOnly(event.target.checked)} />仅本地</label>
        {record && <>
          <button type="button" className="button secondary-button" onClick={() =>
            downloadText("引用网络.json", JSON.stringify(record, null, 2), "application/json;charset=utf-8")}>导出 JSON</button>
          <button type="button" className="button secondary-button" onClick={discuss}><Icon name="chat" size={15} />在对话中讨论</button>
        </>}
      </div>}
    </header>
    {mode === "concepts" ? <KnowledgeWorkspace {...concepts} /> : <>
      {(progress || error) && <div className="citation-status" role={error ? "alert" : "status"}>{error || progress}
        {progress && <button type="button" onClick={() => { active.current?.abort(); setProgress(""); }}>取消</button>}
      </div>}
      <div className="citation-layout" data-inspector={!!selected}>
        <aside className="citation-sidebar" aria-label="查找论文">
          <form className="citation-search" onSubmit={(event) => {
            event.preventDefault();
            if (!query.trim()) return;
            void run("正在检索论文…", async (signal) => {
              const found = await searchCitationCatalog(query, options(signal));
              signal.throwIfAborted();
              setResults(found);
            });
          }}>
            <input value={query} onChange={(event) => {
              setQuery(event.target.value);
              if (!event.target.value.trim()) setResults(undefined);
            }} placeholder="标题、关键词、DOI 或 arXiv" aria-label="搜索引用论文" />
            <button type="submit" className="button primary-button" aria-label="搜索论文"
              disabled={!query.trim() || !!progress}><Icon name="search" size={16} /></button>
          </form>
          {mode !== "explore" && <div className="citation-endpoints">
            {([0, 1] as const).map((position) => <label key={position}>
              <b>{position === 0 ? "A" : "B"}</b>
              <select value={pair[position]?.id ?? ""} aria-label={position === 0 ? "论文 A" : "论文 B"}
                disabled={!!progress} onChange={(event) => setEndpoint(position, catalog.find((item) => item.id === event.target.value))}>
                <option value="">选择论文</option>
                {catalog.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>)}
            <button type="button" className="button primary-button" disabled={!pair[0] || !pair[1] || !!progress}
              onClick={() => compare(mode)}>{mode === "paths" ? "查找关系路径" : "对比两篇论文"}</button>
          </div>}
          <h3>{results ? "检索结果" : "项目论文与浏览记录"}</h3>
          <div className="citation-paper-list">
            {shortlist.map((paper) => (
              <button className="citation-paper-row" type="button" key={paper.id} disabled={!!progress}
                aria-current={paper.id === inspectedID ? "true" : undefined} onClick={() => selectPaper(paper)}>
                <strong title={paper.title}>{paper.title}</strong>
                <small>{[paper.year, paper.venue, paper.libraryID ? "本地论文" : paper.doi ?? paper.arxiv].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
            {!shortlist.length && <p>{results ? "没有匹配的论文。" : "输入标题或 DOI 开始探索。"}</p>}
          </div>
          {!!pastComparisons.length && <div className="citation-recent">
            <h3>已保存对比</h3>
            {pastComparisons.map((entry) => <button type="button" key={entry.id} disabled={!!progress}
              title={entry.title} onClick={() => loadRecord(entry)}><small>{entry.view === "paths" ? "路径" : "对比"}</small>{entry.title}</button>)}
          </div>}
        </aside>
        <section className="citation-main" aria-label="当前引用视图">
          {record && mode !== "paths" && <div className="citation-filter-bar">
            <div className="citation-filters" role="group" aria-label="引用方向">
              {([["all", "全部"], ["outgoing", "参考文献"], ["incoming", "被引论文"]] as const).map(([key, label]) =>
                <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>)}
            </div>
            {minYear < maxYear && <label className="citation-year">截至 {year ?? maxYear}
              <input type="range" min={minYear} max={maxYear} value={year ?? maxYear} aria-label="引用网络截止年份"
                onChange={(event) => setYear(Number(event.target.value))} /></label>}
          </div>}
          {record ? <>
            {mode === "explore" && <CitationMap graph={record} root={record.roots[0]} selected={inspectedID} filter={filter}
              year={filteredYear} onSelect={setInspected} />}
            {mode === "compare" && <div className="citation-compare">
              {record.roots.map((root, index) => <article key={root} className="citation-compare-paper">
                <header><b>{index === 0 ? "A" : "B"}</b><h2>{record.papers.find((paper) => paper.id === root)?.title}</h2></header>
                <CitationMap graph={record} root={root} selected={inspectedID} filter={filter} year={filteredYear} onSelect={setInspected} />
              </article>)}
              <div className="citation-compare-footer">
                <div className="citation-signals">
                  <span>共同参考 <strong>{comparisonSignals?.commonReferences.length ?? 0}</strong></span>
                  <span>共同被引 <strong>{comparisonSignals?.commonCiters.length ?? 0}</strong></span>
                </div>
                <button className="button secondary-button" type="button" onClick={() => changeMode("paths")}>查看关系路径</button>
              </div>
            </div>}
            {mode === "paths" && record.roots.length === 2 && <CitationPaths record={record} />}
            {record.notices.length > 0 && <div className="citation-notices">{record.notices.join(" ")}</div>}
          </> : <div className="citation-empty">
            <Icon name="network" size={42} />
            <h2>{mode === "explore" ? "从一篇论文开始" : "选择两篇论文"}</h2>
            <p>{mode === "explore" ? "搜索论文后，点击结果展开它的参考文献与被引论文。" : "从搜索结果或已保存论文里指定 A 和 B。"}</p>
          </div>}
        </section>
        {selected && <aside className="citation-inspector" aria-label="引文论文详情">
          <div className="citation-inspector-header">
            <span>论文详情</span>
            {inspected && mode !== "explore" && <button type="button" className="icon-button" aria-label="关闭论文详情"
              onClick={() => setInspected(undefined)}><Icon name="close" size={14} /></button>}
          </div>
          <h2>{selected.title}</h2>
          {!!selected.authors.length && <p>{selected.authors.slice(0, 8).join("、")}{selected.authors.length > 8 ? " 等" : ""}</p>}
          <p>{[selected.year, selected.venue, selected.citedBy !== undefined ? `索引被引 ${selected.citedBy}` : undefined].filter(Boolean).join(" · ")}</p>
          {selected.doi && <p className="citation-doi">{selected.doi}</p>}
          <div className="citation-inspector-actions">
            <button type="button" className="button secondary-button" disabled={!!progress}
              onClick={() => explore(selected, mode === "explore" && selected.id === network?.roots[0])}
              >{selected.id === network?.roots[0] && mode === "explore" ? "刷新引用" : "以此为中心展开"}</button>
            {([0, 1] as const).map((position) => <button type="button" className="button secondary-button" disabled={!!progress}
              key={position} onClick={() => { setEndpoint(position, selected); changeMode("compare"); }}>{position === 0 ? "设为 A" : "设为 B"}</button>)}
            {selected.libraryID && <button type="button" className="button secondary-button"
              onClick={() => concepts.onOpenPaper(selected.libraryID!)}>读取本地 PDF</button>}
            {selected.url && <a href={selected.url} target="_blank" rel="noreferrer" className="button secondary-button">打开来源</a>}
          </div>
          {!!related.length && <div className="citation-link-list">
            <h3>直接引用记录</h3>
            {related.slice(0, 12).map((edge) => {
              const target = record?.papers.find((item) => item.id === (edge.from === selected.id ? edge.to : edge.from));
              return target && <div key={edge.from + ">" + edge.to}>
                <button type="button" onClick={() => setInspected(target)}>{edge.from === selected.id ? "参考" : "被引"} · {target.title}</button>
                <EvidenceLinks edge={edge} />
              </div>;
            })}
          </div>}
        </aside>}
      </div>
    </>}
  </section>;
}

function EvidenceLinks({ edge }: { edge: CitationEdge }) {
  return <span className="citation-evidence">
    {edge.evidence.map((evidence) => <a key={evidence.url} href={evidence.url} target="_blank" rel="noreferrer">{evidence.source}</a>)}
  </span>;
}

function CitationPaths({ record }: { record: CitationRecord }) {
  const [a, b] = record.roots;
  if (!b) return null;
  const analysis = analyzeCitationPair(record, a, b);
  const names = new Map(record.papers.map((paper) => [paper.id, paper.title]));
  return <section className="citation-paths" aria-label="论文关系路径">
    <div className="citation-path-endpoints"><span><b>A</b>{names.get(a)}</span><span><b>B</b>{names.get(b)}</span></div>
    <div className="citation-signals">
      <span>共同参考 <strong>{analysis.commonReferences.length}</strong></span>
      <span>共同被引 <strong>{analysis.commonCiters.length}</strong></span>
      {analysis.commonAuthors.length > 0 && <span>作者名交集 <strong>{analysis.commonAuthors.length}</strong></span>}
    </div>
    {analysis.paths.length ? analysis.paths.map((path, index) =>
      <details key={path.hops.map((hop) => hop.paper + Number(hop.forward)).join("|")} open={index === 0}>
        <summary>{citationPathLabels[path.kind]} <small>{path.hops.length} 条引用</small></summary>
        <ol>{path.hops.map((hop) =>
          <li key={hop.edge.from + ">" + hop.edge.to}>
            <strong>{names.get(hop.edge.from)}</strong><span>引用</span><strong>{names.get(hop.edge.to)}</strong>
            <EvidenceLinks edge={hop.edge} />
          </li>)}</ol>
      </details>) : <div className="citation-path-empty">
      <h3>已取得的引文中没有可验证路径</h3><p>当前检查最多四跳。可从探索中展开更多节点，再比较这两篇论文。</p>
    </div>}
    <small className="citation-coverage">{record.coverage.map((item, index) =>
      `${index === 0 ? "A" : "B"} · 参考${item.outgoing ? "已查" : "数据缺失"} · 被引${item.incoming ? "已查" : "数据缺失"}${item.limited ? " · 部分覆盖" : ""}`).join("　")}</small>
  </section>;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
