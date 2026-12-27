import { useEffect, useRef, useState } from "react";
import { anonymizeText } from "../../shared/anonymize";
import type { IlluminateAPI } from "../../shared/ipc";
import {
  formatAcademicCitationBatch,
  formatEndNoteTaggedBatch,
  type CitationStyle,
} from "../../shared/literature/citationFormatter";
import {
  paperCount,
  paperURL,
  requestedPaperCount,
  withoutPaperCount,
} from "../../shared/literature/intent";
import type { PaperLookupNavigateDetail } from "../../shared/literature/pdfEvents";
import type { PublicLookupPaperItem } from "../../shared/literature/publicLookupTypes";
import type {
  LiteratureAPI,
  LiteratureSearchHistoryEntry,
  LiteratureTabID,
  UnifiedLiteratureRecord as RecordRow,
} from "../../shared/literature/types";
import type { Paper, PaperFolder, Preferences } from "../../shared/models";
import { Icon } from "../components/Icon";
import { requestPage } from "../desk/evidence";
import {
  buildEnhancedCitationOutput,
  buildEnhancedEndNoteTaggedOutput,
} from "../lookup/invisibleCitationEnhancer";
import { DEFAULT_INLINE_CITATION_POLISH_OPTIONS } from "../lookup/lookupViewTypes";
import type { PaperComparisonRow } from "../lookup/paperLookupEngine";
import { PaperLookupWorkspace } from "../lookup/PaperLookupWorkspace";
import { ArticleLink } from "./ArticleLink";
import { openCampusSettings, type PaperProject } from "./CampusAccess";
import { CitationsTab } from "./CitationsTab";
import {
  LITERATURE_NAV_EVENT,
  buildDeterministicFallbackPlan,
  planLiteratureQueryWithDeepSeek,
  type LiteratureNavEventDetail,
} from "./deepseekPlanner";
import "./literature.css";
import "./web-literature.css";

export type LiteratureViewTabID = LiteratureTabID | "lookup";

export type LiteratureCitationExportFormat =
  | "ris"
  | "bibtex"
  | "gbt7714"
  | "acs"
  | "apa"
  | "endnote"
  | "csljson";

export interface LiteratureWorkspaceProps {
  destination?: PaperProject;
  projectChoices?: readonly import("../modules/shared/WorkspaceProjectBar").WorkspaceProjectBarProject[];
  openProject?: (id: string) => void;
  createProject?: () => void;
  api?: LiteratureAPI;
  ai?: Pick<IlluminateAPI["ai"], "generate" | "cancel">;
  papers: readonly Paper[];
  folders: readonly PaperFolder[];
  preferences?: Preferences;
  activeTab?: LiteratureViewTabID;
  onTabChange?: (tab: LiteratureTabID) => void;
  onOpenInPreview: (paperId: string, folderId?: string) => void;
  onOpenAppSettings?: () => void;
  onImport?: () => void;
  onSaveNotes?: (paperId: string, notes: string) => void;
  onNavigateWorkspace?: (workspace: string, subpage?: string) => void;
  selectedPaper?: Paper;
  desktopAvailable?: boolean;
}

const tabs = [
  ["search", "search", "文献检索"],
  ["lookup", "spark", "论文查阅台"],
  ["fulltext", "document", "原文片段"],
  ["citations", "network", "引文追踪"],
] as const;

const EXPORT_FORMAT_OPTIONS: ReadonlyArray<
  readonly [LiteratureCitationExportFormat, string, string, string, string]
> = [
  ["ris", "RIS", "导出 RIS", "ris", "application/x-research-info-systems;charset=utf-8"],
  ["bibtex", "BibTeX", "导出 BibTeX", "bib", "application/x-bibtex;charset=utf-8"],
  ["gbt7714", "GB/T 7714", "导出 GB/T 7714", "txt", "text/plain;charset=utf-8"],
  ["acs", "ACS", "导出 ACS", "txt", "text/plain;charset=utf-8"],
  ["apa", "APA", "导出 APA", "txt", "text/plain;charset=utf-8"],
  ["endnote", "EndNote (.enw)", "导出 EndNote", "enw", "application/x-endnote-refer;charset=utf-8"],
  ["csljson", "CSL-JSON", "导出 CSL-JSON", "json", "application/json;charset=utf-8"],
];

type Result = RecordRow & { section?: string };

function recordToComparisonRow(record: Result): PaperComparisonRow {
  return {
    paperId: record.id,
    title: record.title,
    authors: record.authors,
    authorsLabel: record.authors.slice(0, 3).join(", "),
    year: record.year,
    journal: record.journal || undefined,
    doi: record.doi || undefined,
    url: paperURL(record),
    volume: record.volume,
    issue: record.issue,
    pages: record.pages,
    keyConcepts: record.keywords ?? [],
    detectedMetrics: [],
    detectedMetricItems: [],
    coreSummary: record.section ? "" : record.abstract,
    bookmarkPages: [],
    bookmarksAndNotes: "",
    indexedPageCount: 0,
    sourceType: "literature-record",
  };
}

function recordToCandidateItem(record: Result): PublicLookupPaperItem {
  return {
    id: record.id,
    title: record.title,
    authors: record.authors,
    year: record.year,
    journal: record.journal || undefined,
    doi: record.doi || undefined,
    url: paperURL(record),
    volume: record.volume,
    issue: record.issue,
    pages: record.pages,
    arxivId: record.arxivId,
    isPreprint: record.isPreprint,
    citationCount: record.citationCount,
    isOpenAccess: Boolean(record.pdfUrl),
    fullTextSnippets: [],
    matchedSources: ["crossref"],
    matchedQueries: [],
    relevanceScore: 1,
  };
}

export function formatLiteratureExportText(
  records: readonly Result[],
  format: LiteratureCitationExportFormat,
  candidateRecords: readonly Result[] = [],
): string {
  if (records.length === 0) return "";
  const comparisonRows = records.map(recordToComparisonRow);
  const candidatePool = [...records, ...candidateRecords].map(recordToCandidateItem);

  if (format === "endnote") {
    const enhanced = buildEnhancedEndNoteTaggedOutput({
      rows: comparisonRows,
      options: DEFAULT_INLINE_CITATION_POLISH_OPTIONS,
      candidatePool,
    });
    return (
      enhanced ||
      formatEndNoteTaggedBatch(
        records.map((r) => ({
          id: r.id,
          title: r.title,
          authors: r.authors,
          journal: r.journal || undefined,
          year: r.year,
          doi: r.doi || undefined,
          url: paperURL(r),
          volume: r.volume,
          issue: r.issue,
          pages: r.pages,
        })),
      )
    );
  }

  const style: CitationStyle = format;
  const enhanced = buildEnhancedCitationOutput({
    rows: comparisonRows,
    style,
    options: DEFAULT_INLINE_CITATION_POLISH_OPTIONS,
    candidatePool,
  });
  return (
    enhanced.formattedText ||
    formatAcademicCitationBatch(
      records.map((r) => ({
        id: r.id,
        title: r.title,
        authors: r.authors,
        journal: r.journal || undefined,
        year: r.year,
        doi: r.doi || undefined,
        url: paperURL(r),
        volume: r.volume,
        issue: r.issue,
        pages: r.pages,
      })),
      style,
    )
  );
}

function exportReferences(
  records: Result[],
  format: LiteratureCitationExportFormat,
  candidateRecords: readonly Result[],
) {
  const meta =
    EXPORT_FORMAT_OPTIONS.find((item) => item[0] === format) ??
    EXPORT_FORMAT_OPTIONS[0];
  const [, , , ext, mime] = meta;
  const data = formatLiteratureExportText(records, format, candidateRecords);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: mime }));
  a.download = `illuminate-${records.length}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function LiteratureWorkspace({
  destination,
  api,
  ai,
  papers,
  folders,
  preferences,
  onOpenInPreview,
  onOpenAppSettings,
  onImport,
  onSaveNotes,
  onNavigateWorkspace,
  selectedPaper,
  desktopAvailable,
  activeTab,
  onTabChange,
}: LiteratureWorkspaceProps) {
  const [local, setLocal] = useState<LiteratureViewTabID>("search");
  const active = activeTab ?? local;
  const tab = tabs.some((t) => t[0] === active) ? active : "search";
  const [target, setTarget] = useState<{
    seq: number;
    doi?: string;
    title?: string;
    paperId?: string;
  }>();
  const [lookupNavRequest, setLookupNavRequest] =
    useState<PaperLookupNavigateDetail>();
  const [history, setHistory] = useState<LiteratureSearchHistoryEntry[]>([]);
  const [index, setIndex] = useState<Result[]>([]);
  const [query, setQuery] = useState("");
  const [amount, setAmount] = useState("");
  const [rows, setRows] = useState<Result[]>([]);
  const [message, setMessage] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [connected, setConnected] = useState(false);
  const [sort, setSort] = useState<"relevance" | "date" | "citations">(
    "relevance",
  );
  const [exportFormat, setExportFormat] =
    useState<LiteratureCitationExportFormat>("ris");
  const current = useRef<string | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);

  function choose(next: LiteratureViewTabID) {
    setLocal(next);
    onTabChange?.(next as LiteratureTabID);
  }

  function stop() {
    const id = current.current;
    current.current = undefined;
    if (id) void api?.cancelSearch?.(id).catch(() => undefined);
    setRunning(false);
  }

  function refresh() {
    if (!api) return;
    void api.searchHistory().then(setHistory).catch(() => undefined);
    void api.listRecords().then(setIndex).catch(() => undefined);
    void api.campusStatus?.()
      .then((s) => setConnected(["ready", "verified"].includes(s.phase)))
      .catch(() => undefined);
  }

  useEffect(() => {
    refresh();
    const navigate = (e: Event) => {
      const detail = (
        e as CustomEvent<
          Omit<LiteratureNavEventDetail, "tab"> & {
            tab?: LiteratureViewTabID;
            autoSearch?: boolean;
          }
        >
      ).detail;
      if (!detail) return;
      if (detail.tab === "settings") {
        openCampusSettings();
        return;
      }
      if (detail.tab === "citations") {
        setTarget({ seq: Date.now(), doi: detail.doi });
      }
      if (detail.tab === "lookup") {
        if (detail.query || detail.doi) {
          setLookupNavRequest({
            tab: "web-lookup",
            query: detail.query || detail.doi || "",
            autoRun: Boolean(detail.autoSearch),
            requestToken: Date.now(),
          });
        }
        choose("lookup");
        return;
      }
      if (detail.query || detail.doi) {
        setQuery(detail.query || detail.doi || "");
        setAmount("");
      }
      choose(detail.tab ?? "search");
    };
    window.addEventListener("illuminate:campus-session", refresh);
    window.addEventListener(LITERATURE_NAV_EVENT, navigate);
    return () => {
      if (current.current) {
        void api?.cancelSearch?.(current.current).catch(() => undefined);
      }
      current.current = undefined;
      window.removeEventListener("illuminate:campus-session", refresh);
      window.removeEventListener(LITERATURE_NAV_EVENT, navigate);
    };
  }, [api]);

  function fill(text: string) {
    setQuery(text);
    setAmount("");
    choose("search");
    requestAnimationFrame(() => input.current?.focus());
  }

  async function run() {
    if (!api || !query.trim() || running) return;
    const requestId = crypto.randomUUID();
    current.current = requestId;
    setRunning(true);
    setWarnings([]);
    setMessage("");
    setRows([]);
    try {
      const n = paperCount(query, amount ? Number(amount) : undefined);
      const topic = withoutPaperCount(query);
      if (!topic) throw Error("请填写研究主题。");
      const plan = buildDeterministicFallbackPlan(topic);
      let term = plan.effectiveQuery;
      if (/[\u4e00-\u9fff]/.test(topic) && ai && !/^10\.\d+\//.test(term)) {
        setStatus("提取关键词");
        const refined = await planLiteratureQueryWithDeepSeek(ai, topic);
        if (current.current !== requestId) return;
        term = refined.effectiveQuery || term;
      }
      setStatus("正在检索 · " + term);
      if (tab === "fulltext") {
        const result = await api.snippets({
          query: term,
          year: plan.year,
          limit: n,
          requestId,
        });
        if (current.current !== requestId) return;
        setRows(
          result.items.map(({ id, paper: p, text, section, contentKind }) => ({
            id,
            doi: p.doi ?? "",
            title: p.title,
            authors: p.authors,
            year: p.year,
            journal: p.journal ?? "",
            url: p.url,
            abstract: text,
            sources: [],
            section:
              section || (contentKind === "title" ? "仅有题名" : "摘要"),
            createdAt: "",
            updatedAt: "",
            supplements: [],
            downloadStatus: "none",
            previewPaperId: p.inPreviewPaperId,
          })),
        );
        setMessage(result.total + " 篇 · " + result.bodyCount + " 条原文片段");
        setWarnings(result.message ? [result.message] : []);
      } else {
        const r = await api.search({
          query: term,
          maxResults: n,
          year: plan.year,
          sortBy: sort === "relevance" ? plan.sortBy : sort,
          requestId,
        });
        if (current.current !== requestId) return;
        setRows(r.records);
        setMessage(
          [
            r.records.length + " 篇",
            r.effectiveQuery,
            r.sourcesUsed.join(" · "),
          ]
            .filter(Boolean)
            .join("  ·  "),
        );
        setWarnings(r.warnings);
        refresh();
      }
    } catch (e) {
      if (current.current === requestId) {
        setWarnings([
          e instanceof Error
            ? e.message.replace(/^Error invoking remote method .*?Error: /, "")
            : "暂时无法检索。",
        ]);
      }
    } finally {
      if (current.current === requestId) {
        current.current = undefined;
        setRunning(false);
      }
    }
  }

  const empty = !running && !message && !warnings.length;
  const activeExportMeta =
    EXPORT_FORMAT_OPTIONS.find((item) => item[0] === exportFormat) ??
    EXPORT_FORMAT_OPTIONS[0];
  const resolvedProjectID =
    destination?.projectID ??
    (destination as { id?: string } | undefined)?.id;

  return (
    <div
      className="lit-workspace web-literature"
      data-testid="literature-workspace"
    >
      <header className="lit-header glass-surface">
        <nav className="lit-tabs" role="tablist" aria-label="文献工具">
          {tabs.map(([id, icon, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              data-active={tab === id}
              className="lit-tab-btn"
              onClick={() => {
                if (id !== tab) {
                  stop();
                  setMessage("");
                  setWarnings([]);
                  setRows([]);
                  choose(id);
                }
              }}
            >
              <Icon name={icon} size={15} />
              {label}
            </button>
          ))}
        </nav>
        <button
          className="web-vpn"
          type="button"
          onClick={openCampusSettings}
          data-ready={connected}
        >
          <Icon name="shield" size={15} />
          WebVPN{connected ? " · 已启用" : ""}
        </button>
      </header>

      {tab === "lookup" ? (
        <div className="lit-lookup-host">
          <PaperLookupWorkspace
            embedded
            api={api}
            ai={ai}
            papers={papers}
            folders={folders}
            preferences={preferences}
            projectID={resolvedProjectID}
            navigationRequest={lookupNavRequest}
            initialWebQuery={lookupNavRequest?.query}
            onOpenPaper={(paperId, pageNumber, searchQuery) => {
              if (typeof pageNumber === "number" && pageNumber >= 1) {
                requestPage(paperId, pageNumber, searchQuery);
              }
              onOpenInPreview(paperId);
            }}
            onOpenInPreview={onOpenInPreview}
            onOpenSettings={onOpenAppSettings}
            onImport={onImport}
            onSaveNotes={onSaveNotes}
            onNavigateWorkspace={onNavigateWorkspace}
            selectedPaper={selectedPaper}
            desktopAvailable={desktopAvailable}
            onOpenInLiterature={(doiOrTitle) => {
              fill(doiOrTitle);
            }}
          />
        </div>
      ) : tab === "citations" ? (
        <div className="lit-body">
          <CitationsTab
            api={api}
            records={index}
            externalTarget={target}
            onJumpToSearch={fill}
          />
        </div>
      ) : (
        <section className="web-body" data-empty={empty}>
          <div className="web-wrap">
            {empty && (
              <h2>{tab === "search" ? "查找文献" : "检索原文片段"}</h2>
            )}
            <form
              className="web-search"
              onSubmit={(e) => {
                e.preventDefault();
                void run();
              }}
            >
              <Icon name="search" size={20} />
              <input
                ref={input}
                aria-label="文献检索词"
                value={query}
                disabled={running}
                placeholder={
                  tab === "search"
                    ? "输入关键词、DOI 或自然语言，例如“找 20 篇关于机器学习的论文”"
                    : "输入要在公开网页或 PDF 中查找的内容"
                }
                onChange={(e) => {
                  setQuery(e.target.value);
                  setAmount("");
                }}
              />
              <label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  aria-label="检索篇数"
                  value={amount}
                  placeholder={String(requestedPaperCount(query) ?? 12)}
                  disabled={running}
                  onChange={(e) => setAmount(e.target.value)}
                />{" "}
                篇
              </label>
              {running ? (
                <button
                  key="stop"
                  className="button secondary-button"
                  type="button"
                  onClick={stop}
                >
                  停止
                </button>
              ) : (
                <button
                  key="search"
                  className="button primary-button"
                  type="submit"
                  disabled={!api || !query.trim()}
                >
                  检索
                </button>
              )}
            </form>
            <div className="web-options">
              <span role="status">
                {running
                  ? status
                  : message || (!api ? "请在桌面版中联网检索" : "")}
              </span>
              {!empty && rows.length > 0 && (
                <div className="web-export-group">
                  <select
                    aria-label="导出题录格式"
                    value={exportFormat}
                    onChange={(e) =>
                      setExportFormat(
                        e.target.value as LiteratureCitationExportFormat,
                      )
                    }
                  >
                    {EXPORT_FORMAT_OPTIONS.map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => exportReferences(rows, exportFormat, index)}
                    title="导出净化后的标准题录（支持 Zotero / EndNote / LaTeX / 国标）"
                  >
                    {activeExportMeta[2]}
                  </button>
                </div>
              )}
              {tab === "search" && (
                <select
                  aria-label="检索排序"
                  value={sort}
                  disabled={running}
                  onChange={(e) => {
                    setSort(e.target.value as typeof sort);
                    setRows([]);
                    setMessage("");
                    setWarnings([]);
                  }}
                >
                  <option value="relevance">相关性优先</option>
                  <option value="date">最新优先</option>
                  <option value="citations">高被引优先</option>
                </select>
              )}
            </div>
            {!!warnings.length && (
              <div role="status" className="web-warnings">
                {warnings.join(" ")}
              </div>
            )}
            {empty && history.length > 0 && (
              <div className="web-history">
                <div>
                  <span>最近检索</span>
                  <button
                    type="button"
                    onClick={() =>
                      void api?.clearSearchHistory().then(() => setHistory([]))
                    }
                  >
                    清空
                  </button>
                </div>
                {history.slice(0, 6).map((h) => (
                  <button
                    type="button"
                    key={h.id}
                    onClick={() => fill(h.query)}
                  >
                    {anonymizeText(h.query)}
                  </button>
                ))}
              </div>
            )}
            <ol className="web-results">
              {rows.map((r, i) => (
                <li key={r.id + i}>
                  <span>{i + 1}</span>
                  <article>
                    <h3>
                      <ArticleLink api={api} record={r}>
                        {anonymizeText(r.title)}
                      </ArticleLink>
                    </h3>
                    <div>
                      {[
                        r.year,
                        r.journal,
                        r.authors.slice(0, 3).join(", "),
                        r.doi,
                        r.isPreprint && "预印本",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                    {r.section ? (
                      <p>
                        <b>{r.section}　</b>
                        {anonymizeText(r.abstract)}
                      </p>
                    ) : (
                      r.abstract && (
                        <details>
                          <summary>摘要</summary>
                          <p>{anonymizeText(r.abstract)}</p>
                        </details>
                      )
                    )}
                    {r.previewPaperId && (
                      <button
                        type="button"
                        onClick={() => onOpenInPreview(r.previewPaperId!)}
                      >
                        阅读本地 PDF
                      </button>
                    )}
                    {r.doi && !r.section && (
                      <button
                        type="button"
                        onClick={() => {
                          setTarget({
                            seq: Date.now(),
                            doi: r.doi,
                            title: r.title,
                          });
                          choose("citations");
                        }}
                      >
                        追踪引文
                      </button>
                    )}
                  </article>
                </li>
              ))}
            </ol>
          </div>
        </section>
      )}
    </div>
  );
}
export default LiteratureWorkspace;
