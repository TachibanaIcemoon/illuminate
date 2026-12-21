import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type InputHTMLAttributes,
} from "react";
import {
  CITATION_NAMESPACE,
  analyzeCitationPair,
  citationIdentifier,
  citationPathLabels,
  citationTitleKey,
  mergeCitationGraphs,
  mergeCitationPapers,
  type CitationEdge,
  type CitationGraph,
  type CitationPaper,
  type CitationRecord,
} from "../../shared/citations";
import type { IlluminateAPI } from "../../shared/ipc";
import type { Paper, PaperFolder } from "../../shared/models";
import { Icon } from "../components/Icon";
import {
  KnowledgeWorkspace,
  type KnowledgeWorkspaceProps,
} from "../components/KnowledgeWorkspace";
import {
  KNOWLEDGE_NETWORK_SELECT_EVENT,
  consumeKnowledgeNetworkSelection, peekKnowledgeNetworkSelection,
  type KnowledgeNetworkSelectionRequest,
} from "../projects/types";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { downloadText } from "../utils/download";
import {
  DOCUMENTS_CHANGED_EVENT,
  saveDocument,
} from "../workbench/persistence";
import { CitationMap, type CitationFilter } from "./CitationMap";
import {
  buildCitationComparison,
  buildCitationNetwork,
  citationCatalog,
  libraryCitation,
  listCitationRecords,
  searchCitationCatalog,
} from "./citationStore";
import {
  groupKnowledgePapers,
  missingConceptPaperIDs,
  reconcileScopeSelection,
  scopeSelectionState,
  selectedKnowledgePapers,
  updateScopeSelection,
  type ScopeSelectionState,
} from "./knowledgeScope";
import "./CitationWorkspace.css";

type View = CitationRecord["view"] | "joint" | "concepts";
type Pair = [CitationPaper | undefined, CitationPaper | undefined];

export interface JointRootNode {
  citationPaper: CitationPaper;
  libraryPaper: Paper;
  folderID: string;
  folderName: string;
  outgoingCount: number;
  incomingCount: number;
}

export interface JointBridgeNode {
  paper: CitationPaper;
  connectedRootIDs: string[];
  connectedFolders: string[];
  role: "foundation" | "co-citer" | "mixed";
}

export interface MultiPaperJointNetwork {
  id: string;
  title: string;
  updatedAt: number;
  graph: CitationGraph;
  roots: JointRootNode[];
  directCrossEdges: CitationEdge[];
  commonFoundations: JointBridgeNode[];
  coCitingPapers: JointBridgeNode[];
  crossFolderBridges: JointBridgeNode[];
  notices: string[];
}

export type CitationWorkspaceProps = KnowledgeWorkspaceProps & {
  projectID: string;
  api?: IlluminateAPI["citations"];
  request?: {
    id: string;
    namespace: string;
    projectID: string;
    token: number;
  };
  initialTab?: "concepts" | "citations";
};

function ScopeTriCheckbox({
  state,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "checked"> & {
  state: ScopeSelectionState;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "mixed";
  }, [state]);
  return (
    <input
      {...props}
      ref={ref}
      type="checkbox"
      checked={state === "checked"}
      aria-checked={state === "mixed" ? "mixed" : state === "checked"}
    />
  );
}

function resolvePaperSelectionFromRequest(
  papers: readonly Paper[],
  initialSelectedPaperIDs?: readonly string[],
  initialFolderID?: string,
  handoff?: KnowledgeNetworkSelectionRequest,
): { ids: Set<string>; customized: boolean; preferredMode?: "concepts" | "citations"; preventAutoGeneration?: boolean } {
  const validIDs = new Set(papers.map((paper) => paper.id));
  if (handoff) {
    if (handoff.paperIDs) {
      const matched = handoff.paperIDs.filter((id) => validIDs.has(id));
      if (matched.length > 0 || !handoff.folderIDs?.length) {
        return {
          ids: new Set(matched),
          customized: true,
          preferredMode: handoff.mode,
          preventAutoGeneration: handoff.autoAnalyze !== true,
        };
      }
    }
    if (handoff.folderIDs && handoff.folderIDs.length > 0) {
      const folderSet = new Set(handoff.folderIDs);
      const matched = papers
        .filter((paper) => paper.folderID && folderSet.has(paper.folderID))
        .map((paper) => paper.id);
      return {
        ids: new Set(matched),
        customized: true,
        preferredMode: handoff.mode,
        preventAutoGeneration: handoff.autoAnalyze !== true,
      };
    }
  }
  if (initialSelectedPaperIDs) {
    return {
      ids: new Set(initialSelectedPaperIDs.filter((id) => validIDs.has(id))),
      customized: true,
    };
  }
  if (initialFolderID) {
    return {
      ids: new Set(
        papers
          .filter((paper) => paper.folderID === initialFolderID)
          .map((paper) => paper.id),
      ),
      customized: true,
    };
  }
  return { ids: validIDs, customized: false };
}

function resolveLibraryPaperToCitation(
  paper: Paper,
  catalog: readonly CitationPaper[],
): CitationPaper {
  const byLibraryID = catalog.find(
    (entry) => entry.libraryID === paper.id && !entry.id.startsWith("library:"),
  );
  if (byLibraryID) return byLibraryID;

  const titleKey = citationTitleKey(paper.title || paper.filename);
  if (titleKey) {
    const byTitle = catalog.find(
      (entry) =>
        !entry.id.startsWith("library:") &&
        citationTitleKey(entry.title) === titleKey,
    );
    if (byTitle) return { ...byTitle, libraryID: paper.id };
  }

  // Check if notes or title mention a DOI or arXiv identifier
  const noteMatch =
    /(?:10\.\d{4,9}\/[\x21-\x7e]+|arXiv:\s*\d{4}\.\d{4,5})/i.exec(
      `${paper.title} ${paper.notes}`,
    );
  const parsed = noteMatch ? citationIdentifier(noteMatch[0]) : undefined;
  if (parsed) {
    return {
      id: `${parsed.kind}:${parsed.value}`,
      title: paper.title || paper.filename,
      authors: [],
      ...(parsed.kind === "doi" ? { doi: parsed.value } : {}),
      ...(parsed.kind === "arxiv" ? { arxiv: parsed.value } : {}),
      libraryID: paper.id,
    };
  }

  return libraryCitation(paper);
}

function computeJointCitationAnalysis(
  selectedPapers: readonly Paper[],
  folders: readonly PaperFolder[],
  neighborhoods: ReadonlyArray<{
    libraryPaper: Paper;
    rootID: string;
    graph: CitationGraph;
    notices: string[];
  }>,
  cachedRecords: readonly CitationRecord[],
): MultiPaperJointNetwork {
  const folderMap = new Map(folders.map((folder) => [folder.id, folder.name]));
  const mergedGraph = mergeCitationGraphs(
    ...neighborhoods.map((item) => item.graph),
    ...cachedRecords.slice(0, 12),
  );
  const paperMap = new Map(mergedGraph.papers.map((item) => [item.id, item]));
  const rootMetaByID = new Map<
    string,
    { libraryPaper: Paper; folderID: string; folderName: string }
  >();
  for (const item of neighborhoods) {
    const fID =
      item.libraryPaper.folderID && folderMap.has(item.libraryPaper.folderID)
        ? item.libraryPaper.folderID
        : "__unfiled__";
    const fName =
      item.libraryPaper.folderID && folderMap.has(item.libraryPaper.folderID)
        ? folderMap.get(item.libraryPaper.folderID)!
        : "未归类文献";
    rootMetaByID.set(item.rootID, {
      libraryPaper: item.libraryPaper,
      folderID: fID,
      folderName: fName,
    });
  }

  const rootIDSet = new Set(rootMetaByID.keys());
  const relevantEdges = mergedGraph.edges.filter(
    (edge) => rootIDSet.has(edge.from) || rootIDSet.has(edge.to),
  );
  const involvedIDs = new Set<string>([
    ...rootIDSet,
    ...relevantEdges.flatMap((edge) => [edge.from, edge.to]),
  ]);

  const trimmedGraph: CitationGraph = {
    papers: mergedGraph.papers.filter((p) => involvedIDs.has(p.id)),
    edges: relevantEdges,
  };

  const roots: JointRootNode[] = neighborhoods.map((item) => {
    const meta = rootMetaByID.get(item.rootID)!;
    const citationPaper =
      paperMap.get(item.rootID) ?? libraryCitation(item.libraryPaper);
    const outgoingCount = relevantEdges.filter(
      (edge) => edge.from === item.rootID,
    ).length;
    const incomingCount = relevantEdges.filter(
      (edge) => edge.to === item.rootID,
    ).length;
    return {
      citationPaper,
      libraryPaper: item.libraryPaper,
      folderID: meta.folderID,
      folderName: meta.folderName,
      outgoingCount,
      incomingCount,
    };
  });

  const directCrossEdges = relevantEdges.filter(
    (edge) => rootIDSet.has(edge.from) && rootIDSet.has(edge.to),
  );

  // Outgoing from roots -> candidate common cited foundations
  const citedByRoots = new Map<string, Set<string>>();
  // Incoming to roots -> candidate co-citing frontier papers
  const citingRoots = new Map<string, Set<string>>();

  for (const edge of relevantEdges) {
    if (rootIDSet.has(edge.from) && !rootIDSet.has(edge.to)) {
      if (!citedByRoots.has(edge.to)) citedByRoots.set(edge.to, new Set());
      citedByRoots.get(edge.to)!.add(edge.from);
    }
    if (rootIDSet.has(edge.to) && !rootIDSet.has(edge.from)) {
      if (!citingRoots.has(edge.from)) citingRoots.set(edge.from, new Set());
      citingRoots.get(edge.from)!.add(edge.to);
    }
  }

  const buildBridges = (
    sourceMap: Map<string, Set<string>>,
    role: "foundation" | "co-citer",
    minCount: number,
  ): JointBridgeNode[] =>
    [...sourceMap.entries()]
      .filter(([, rootIDs]) => rootIDs.size >= minCount)
      .flatMap(([targetID, rootIDs]): JointBridgeNode[] => {
        const paper = paperMap.get(targetID);
        if (!paper) return [];
        const connectedRootIDs = [...rootIDs];
        const connectedFolders = [
          ...new Set(
            connectedRootIDs
              .map((rID) => rootMetaByID.get(rID)?.folderName)
              .filter((v): v is string => Boolean(v)),
          ),
        ];
        return [
          {
            paper,
            connectedRootIDs,
            connectedFolders,
            role,
          },
        ];
      })
      .sort(
        (a, b) =>
          b.connectedRootIDs.length - a.connectedRootIDs.length ||
          b.connectedFolders.length - a.connectedFolders.length ||
          (b.paper.citedBy ?? 0) - (a.paper.citedBy ?? 0) ||
          a.paper.title.localeCompare(b.paper.title),
      );

  const commonFoundations = buildBridges(citedByRoots, "foundation", 2);
  const coCitingPapers = buildBridges(citingRoots, "co-citer", 2);

  // Cross-folder bridges: external nodes touching >= 2 distinct folders (either citing or cited)
  const allNeighborIDs = new Set([...citedByRoots.keys(), ...citingRoots.keys()]);
  const crossFolderBridges: JointBridgeNode[] = [];
  for (const neighborID of allNeighborIDs) {
    const paper = paperMap.get(neighborID);
    if (!paper) continue;
    const citedSet = citedByRoots.get(neighborID) ?? new Set<string>();
    const citingSet = citingRoots.get(neighborID) ?? new Set<string>();
    const combinedRoots = [...new Set([...citedSet, ...citingSet])];
    const foldersTouched = [
      ...new Set(
        combinedRoots
          .map((rID) => rootMetaByID.get(rID)?.folderName)
          .filter((v): v is string => Boolean(v)),
      ),
    ];
    if (foldersTouched.length >= 2) {
      const role: JointBridgeNode["role"] =
        citedSet.size > 0 && citingSet.size > 0
          ? "mixed"
          : citedSet.size > 0
            ? "foundation"
            : "co-citer";
      crossFolderBridges.push({
        paper,
        connectedRootIDs: combinedRoots,
        connectedFolders: foldersTouched,
        role,
      });
    }
  }
  crossFolderBridges.sort(
    (a, b) =>
      b.connectedFolders.length - a.connectedFolders.length ||
      b.connectedRootIDs.length - a.connectedRootIDs.length ||
      a.paper.title.localeCompare(b.paper.title),
  );

  const notices = [
    ...new Set(neighborhoods.flatMap((item) => item.notices).filter(Boolean)),
  ];

  return {
    id: crypto.randomUUID(),
    title: `联合引用网络（${selectedPapers.length} 篇文献）`,
    updatedAt: Date.now(),
    graph: trimmedGraph,
    roots,
    directCrossEdges,
    commonFoundations,
    coCitingPapers,
    crossFolderBridges,
    notices,
  };
}

export function CitationWorkspace({
  projectID,
  api,
  request,
  initialTab,
  initialSelectedPaperIDs,
  initialFolderID,
  ...concepts
}: CitationWorkspaceProps) {
  const initialSelectionRef = useRef<{
    ids: Set<string>;
    customized: boolean;
    preferredMode?: "concepts" | "citations";
    preventAutoGeneration?: boolean;
  } | null>(null);
  const pending=useRef<KnowledgeNetworkSelectionRequest|undefined>(undefined);
  if (!initialSelectionRef.current) {
    pending.current=request ? undefined : peekKnowledgeNetworkSelection();
    initialSelectionRef.current = resolvePaperSelectionFromRequest(
      concepts.papers,
      initialSelectedPaperIDs,
      initialFolderID,
      pending.current,
    );
  }

  useEffect(()=>{
    if(pending.current)consumeKnowledgeNetworkSelection(pending.current);
  },[]);
  const [selectedPaperIDs, setSelectedPaperIDs] = useState<Set<string>>(
    () => initialSelectionRef.current!.ids,
  );
  const [preventAutoGeneration,setPreventAutoGeneration] = useState(initialSelectionRef.current.preventAutoGeneration??true);
  const selectionCustomizedRef = useRef(initialSelectionRef.current.customized);
  const [selectorQuery, setSelectorQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(
    () => new Set(),
  );

  const [mode, setMode] = useState<View>(() => {
    if (request?.namespace === CITATION_NAMESPACE) return "explore";
    const pref = initialTab ?? initialSelectionRef.current?.preferredMode;
    if (pref === "citations") return "explore";
    return "concepts";
  });

  const root = useRef<HTMLElement>(null);
  const [panel, setPanel] = useState<"scope" | "summary" | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const scopeId = useId();
  const summaryId = useId();
  const returnFocus = useRef<HTMLButtonElement>(null);

  const closePanel = () => {
    setPanel(null);
    returnFocus.current?.focus({ preventScroll: true });
  };

  useEffect(() => { setPanel(null); }, [mode]);

  useEffect(() => {
    if (!panel) return;
    const container = root.current;
    container?.querySelector<HTMLButtonElement>("[data-graph-close]")?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      closePanel();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [panel]);

  // Use the application's top layer so the graph can fill the window without
  // requesting OS fullscreen or remounting the live WebGL scene.
  useLayoutEffect(() => {
    const host = root.current;
    if (!fullScreen || !host) return;
    const toggle = host.querySelector<HTMLButtonElement>(".citation-expand");
    host.popover = "manual";
    host.showPopover();
    toggle?.focus({preventScroll:true});
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !host.querySelector("[data-graph-close]")) {
        event.preventDefault();
        setFullScreen(false);
      }
    };
    window.addEventListener("keydown",onKey);
    return () => {
      window.removeEventListener("keydown",onKey);
      if (host.matches(":popover-open")) host.hidePopover();
      host.removeAttribute("popover");
      toggle?.focus({preventScroll:true});
    };
  }, [fullScreen]);

  const [records, setRecords] = useState<CitationRecord[]>([]);
  const [ready, setReady] = useState(false);
  const [network, setNetwork] = useState<CitationRecord>();
  const [comparison, setComparison] = useState<CitationRecord>();
  const [jointNetwork, setJointNetwork] = useState<MultiPaperJointNetwork>();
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

  const paperIDSignature = useMemo(
    () => concepts.papers.map((paper) => paper.id).sort().join("\u0000"),
    [concepts.papers],
  );

  useEffect(() => {
    setSelectedPaperIDs((current) =>
      reconcileScopeSelection(
        concepts.papers,
        current,
        !selectionCustomizedRef.current,
      ),
    );
  }, [concepts.papers, paperIDSignature]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleSelect = (event: Event) => {
      const detail = (event as CustomEvent<KnowledgeNetworkSelectionRequest>)
        .detail;
      if (!detail) return;
      const resolved = resolvePaperSelectionFromRequest(
        concepts.papers,
        undefined,
        undefined,
        detail,
      );
      selectionCustomizedRef.current = true;
      setPanel(null);
      setSelectedPaperIDs(resolved.ids);
      setPreventAutoGeneration(detail.autoAnalyze!==true);
      consumeKnowledgeNetworkSelection(detail);
      if (detail.mode === "citations") {
        setMode(
          resolved.ids.size >= 3
            ? "joint"
            : resolved.ids.size === 2
              ? "compare"
              : "explore",
        );
      } else if (detail.mode === "concepts") {
        setMode("concepts");
      }
    };
    window.addEventListener(KNOWLEDGE_NETWORK_SELECT_EVENT, handleSelect);
    return () =>
      window.removeEventListener(KNOWLEDGE_NETWORK_SELECT_EVENT, handleSelect);
  }, [concepts.papers]);

  const selectedPapers = useMemo(
    () => selectedKnowledgePapers(concepts.papers, selectedPaperIDs),
    [concepts.papers, selectedPaperIDs],
  );

  const selectedFolderCount = useMemo(() => {
    const knownFolderIDs = new Set(concepts.folders.map((f) => f.id));
    const involved = new Set(
      selectedPapers.map((p) =>
        p.folderID && knownFolderIDs.has(p.folderID) ? p.folderID : "__unfiled__",
      ),
    );
    return involved.size;
  }, [concepts.folders, selectedPapers]);

  const missingConceptIDs = useMemo(
    () => missingConceptPaperIDs(selectedPapers),
    [selectedPapers],
  );

  const graphMode = mode === "concepts";
  const hasConcepts = selectedPapers.some(paper => !!paper.analysis?.concepts.length);
  const record =
    mode === "explore"
      ? network
      : mode === "compare" || mode === "paths"
        ? comparison
        : undefined;

  const comparisonSignals = useMemo(
    () =>
      record?.roots.length === 2 && mode === "compare"
        ? analyzeCitationPair(record, record.roots[0], record.roots[1])
        : undefined,
    [record, mode],
  );

  useWorkspaceResearchSource(
    "knowledge",
    mode === "joint" ? jointNetwork?.id : record?.id,
    mode === "joint" ? jointNetwork?.title : record?.title,
    CITATION_NAMESPACE,
  );

  useEffect(() => {
    let live = true;
    const refresh = () =>
      void listCitationRecords(projectID).then(
        (value) => {
          if (live) {
            setRecords(value);
            setReady(true);
          }
        },
        (cause: unknown) => {
          if (live) {
            setError(message(cause));
            setReady(true);
          }
        },
      );
    refresh();
    const changed = (event: Event) => {
      const detail = (
        event as CustomEvent<{ namespace: string; projectID: string }>
      ).detail;
      if (
        detail?.namespace === CITATION_NAMESPACE &&
        detail.projectID === projectID
      )
        refresh();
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
      setPair(
        loaded.roots.map((id) =>
          loaded.papers.find((paper) => paper.id === id),
        ) as Pair,
      );
      setComparison(loaded);
      setInspected(undefined);
    }
  };

  useEffect(() => {
    if (
      !request ||
      !ready ||
      request.projectID !== projectID ||
      request.namespace !== CITATION_NAMESPACE ||
      opened.current === request.token
    )
      return;
    opened.current = request.token;
    active.current?.abort();
    setProgress("");
    const loaded = records.find((entry) => entry.id === request.id);
    if (loaded) loadRecord(loaded);
    else setError("当前项目中找不到这份已保存的引用网络。");
  }, [request, projectID, ready, records]);

  const catalog = useMemo(
    () =>
      mergeCitationPapers(
        pair.flatMap((paper) => paper ?? []),
        results ?? [],
        jointNetwork?.graph.papers ?? [],
        citationCatalog(records, concepts.papers),
      ),
    [pair, results, jointNetwork, records, concepts.papers],
  );

  const pastComparisons = records
    .filter((entry) => entry.roots.length === 2)
    .slice(0, 5);
  const activeGraphPapers =
    mode === "joint" ? jointNetwork?.graph.papers : record?.papers;
  const years =
    activeGraphPapers?.flatMap((item) =>
      item.year === undefined ? [] : [item.year],
    ) ?? [];
  const minYear = years.length ? Math.min(...years) : 0;
  const maxYear = years.length ? Math.max(...years) : 0;

  const run = async (
    label: string,
    task: (signal: AbortSignal) => Promise<void>,
  ) => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setProgress(label);
    setError("");
    try {
      await task(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(message(cause));
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setProgress("");
      }
    }
  };

  const options = (signal: AbortSignal) => ({
    projectID,
    api,
    localOnly,
    papers: concepts.papers,
    signal,
  });

  const explore = (paper: CitationPaper, refresh = false) => {
    setMode("explore");
    setInspected(paper);
    void run("正在读取单篇引用扩展网络…", async (signal) => {
      const loaded = await buildCitationNetwork(
        paper,
        options(signal),
        refresh,
      );
      signal.throwIfAborted();
      loadRecord(loaded);
    });
  };

  const setEndpoint = (position: 0 | 1, paper?: CitationPaper) => {
    setPair((current) =>
      position === 0 ? [paper, current[1]] : [current[0], paper],
    );
    setComparison(undefined);
  };

  const compare = (target: "compare" | "paths", overridePair?: [CitationPaper, CitationPaper]) => {
    const [a, b] = overridePair ?? pair;
    if (!a || !b) return;
    if (overridePair) setPair(overridePair);
    setMode(target);
    void run("正在计算两篇文献的引用对比与关联路径…", async (signal) => {
      const loaded = await buildCitationComparison(
        a,
        b,
        options(signal),
        target,
      );
      signal.throwIfAborted();
      loadRecord(loaded);
    });
  };

  const buildMultiPaperJointNetwork = (papersToAnalyze: readonly Paper[]) => {
    if (papersToAnalyze.length < 3) return;
    setMode("joint");
    setInspected(undefined);
    setYear(undefined);
    void run(
      `正在构建 ${papersToAnalyze.length} 篇文献的联合引用网络…`,
      async (signal) => {
        const neighborhoods: Array<{
          libraryPaper: Paper;
          rootID: string;
          graph: CitationGraph;
          notices: string[];
        }> = [];
        for (let index = 0; index < papersToAnalyze.length; index += 1) {
          signal.throwIfAborted();
          const libPaper = papersToAnalyze[index];
          setProgress(
            `正在解析联合引用脉络 (${index + 1}/${papersToAnalyze.length})：${libPaper.title || libPaper.filename}`,
          );
          const candidate = resolveLibraryPaperToCitation(libPaper, catalog);
          try {
            const built = await buildCitationNetwork(
              candidate,
              options(signal),
              false,
            );
            neighborhoods.push({
              libraryPaper: libPaper,
              rootID: built.roots[0],
              graph: { papers: built.papers, edges: built.edges },
              notices: built.notices,
            });
          } catch (cause) {
            signal.throwIfAborted();
            neighborhoods.push({
              libraryPaper: libPaper,
              rootID: candidate.id,
              graph: { papers: [candidate], edges: [] },
              notices: [message(cause)],
            });
          }
        }
        signal.throwIfAborted();
        const cached = await listCitationRecords(projectID);
        signal.throwIfAborted();
        const combined = computeJointCitationAnalysis(
          papersToAnalyze,
          concepts.folders,
          neighborhoods,
          cached,
        );
        setJointNetwork(combined);
      },
    );
  };

  const analyzeSelectedCitations = () => {
    if (selectedPapers.length === 0) {
      setError("请先在左侧勾选至少 1 篇文献。");
      return;
    }
    if (selectedPapers.length === 1) {
      const target = resolveLibraryPaperToCitation(selectedPapers[0], catalog);
      explore(target);
      return;
    }
    if (selectedPapers.length === 2) {
      const first = resolveLibraryPaperToCitation(selectedPapers[0], catalog);
      const second = resolveLibraryPaperToCitation(selectedPapers[1], catalog);
      if (first.id === second.id) {
        explore(first);
        return;
      }
      compare("compare", [first, second]);
      return;
    }
    buildMultiPaperJointNetwork(selectedPapers);
  };

  const selectExternalPaper = (paper: CitationPaper) => {
    if (mode === "compare" || mode === "paths") {
      setEndpoint(pair[0] ? 1 : 0, paper);
    } else {
      explore(paper);
    }
  };

  const changeMode = (next: View) => {
    if (progress) return;
    setMode(next);
    setInspected(
      next === "explore"
        ? network?.papers.find((paper) => paper.id === network.roots[0])
        : undefined,
    );
    setYear(undefined);
    setError("");
  };

  const switchToCitationTab = () => {
    if (progress) return;
    setError("");
    if (selectedPapers.length >= 3) {
      setMode("joint");
      if (!jointNetwork || jointNetwork.roots.length !== selectedPapers.length) {
        buildMultiPaperJointNetwork(selectedPapers);
      }
    } else if (selectedPapers.length === 2) {
      const first = resolveLibraryPaperToCitation(selectedPapers[0], catalog);
      const second = resolveLibraryPaperToCitation(selectedPapers[1], catalog);
      setPair([first, second]);
      setMode("compare");
      if (
        !comparison ||
        !comparison.roots.includes(first.id) ||
        !comparison.roots.includes(second.id)
      ) {
        if (first.id !== second.id) compare("compare", [first, second]);
      }
    } else if (selectedPapers.length === 1) {
      const single = resolveLibraryPaperToCitation(selectedPapers[0], catalog);
      setMode("explore");
      if (!network || network.roots[0] !== single.id) {
        explore(single);
      }
    } else {
      setMode("explore");
    }
  };

  const discuss = () => {
    if (mode === "concepts") return;
    if (mode === "joint" && jointNetwork) {
      window.dispatchEvent(
        new CustomEvent("illuminate:research-context", {
          detail: {
            projectID,
            context: {
              kind: "knowledge",
              sourceID: "library",
              title: jointNetwork.title,
              namespace: CITATION_NAMESPACE,
            },
          },
        }),
      );
      return;
    }
    if (!record) return;
    void run("正在绑定引用网络…", async (signal) => {
      const validView: CitationRecord["view"] =
        mode === "compare" || mode === "paths" ? mode : "explore";
      const source =
        validView === record.view
          ? record
          : {
              ...record,
              id: crypto.randomUUID(),
              view: validView,
              updatedAt: Date.now(),
            };
      if (source !== record)
        await saveDocument(CITATION_NAMESPACE, projectID, source);
      signal.throwIfAborted();
      window.dispatchEvent(
        new CustomEvent("illuminate:research-context", {
          detail: {
            projectID,
            context: {
              kind: "knowledge",
              sourceID: source.id,
              title: source.title,
              namespace: CITATION_NAMESPACE,
            },
          },
        }),
      );
    });
  };

  const groups = useMemo(
    () => groupKnowledgePapers(concepts.papers, concepts.folders),
    [concepts.folders, concepts.papers],
  );
  const filteredGroups = useMemo(() => {
    const clean = selectorQuery.trim().toLocaleLowerCase();
    if (!clean) return groups;
    return groups
      .map((group) => {
        const displayName =
          group.kind === "unfiled" ? "未归类文献" : group.name;
        if (displayName.toLocaleLowerCase().includes(clean)) return group;
        const matched = group.papers.filter((paper) => {
          const conceptNames =
            paper.analysis?.concepts.map((c) => c.name).join(" ") ?? "";
          return `${paper.title} ${paper.filename} ${conceptNames}`
            .toLocaleLowerCase()
            .includes(clean);
        });
        return { ...group, papers: matched };
      })
      .filter((group) => group.papers.length > 0);
  }, [groups, selectorQuery]);

  const allPaperIDs = useMemo(
    () => concepts.papers.map((paper) => paper.id),
    [concepts.papers],
  );
  const allSelectionState = scopeSelectionState(allPaperIDs, selectedPaperIDs);

  const updatePaperScope = useCallback(
    (ids: readonly string[], checked: boolean) => {
      selectionCustomizedRef.current = true;
      setSelectedPaperIDs((current) =>
        updateScopeSelection(current, ids, checked),
      );
    },
    [],
  );

  const handleSelectedPaperIDsChange = useCallback((next: Set<string>) => {
    selectionCustomizedRef.current = true;
    setSelectedPaperIDs(next);
  }, []);

  const toggleGroupCollapsed = (groupID: string) => {
    setCollapsedGroups((current) => {
      const next = new Set(current);
      if (next.has(groupID)) next.delete(groupID);
      else next.add(groupID);
      return next;
    });
  };

  const filteredYear = year !== undefined && year < maxYear ? year : undefined;
  const inspectedID =
    inspected?.id ?? (mode === "explore" ? network?.roots[0] : undefined);
  const activeCitationGraph: CitationGraph | undefined =
    mode === "joint" ? jointNetwork?.graph : record;
  const selected = inspectedID
    ? inspected ??
      activeCitationGraph?.papers.find((p) => p.id === inspectedID) ??
      catalog.find((paper) => paper.id === inspectedID)
    : undefined;
  const related =
    activeCitationGraph?.edges.filter(
      (edge) => edge.from === selected?.id || edge.to === selected?.id,
    ) ?? [];

  const exportableData = mode === "joint" ? jointNetwork : record;

  const citationActionLabel =
    selectedPapers.length === 0
      ? "请先选择文献以分析引用"
      : selectedPapers.length === 1
        ? "构建单篇引用扩展网络 (1 篇)"
        : selectedPapers.length === 2
          ? "构建双篇对比与路径网络 (2 篇)"
          : `构建多文献联合引用网络 (${selectedPapers.length} 篇)`;

  return (
    <section ref={root} className="citation-workspace" aria-label="论文知识网络" data-concepts={graphMode}>
      <header className="citation-toolbar">
        <div className="citation-primary-tabs" role="group" aria-label="知识网络分析模式">
          <button
            type="button"
            aria-pressed={mode === "concepts"}
            disabled={!!progress}
            onClick={() => changeMode("concepts")}
          >
            <Icon name="network" size={14} />
            概念知识图谱
          </button>
          <button
            type="button"
            aria-pressed={mode !== "concepts"}
            disabled={!!progress}
            onClick={switchToCitationTab}
          >
            <Icon name="library" size={14} />
            引用关联分析
          </button>
        </div>

        {mode !== "concepts" && (
          <div className="citation-tabs" role="group" aria-label="引用网络子视图">
            {(
              [
                ["joint", `多文献联合脉络${selectedPapers.length >= 3 ? ` (${selectedPapers.length})` : ""}`],
                ["explore", "单篇探索"],
                ["compare", "双篇对比"],
                ["paths", "关系路径"],
              ] as const
            ).map(([key, title]) => (
              <button
                key={key}
                type="button"
                aria-pressed={mode === key}
                disabled={!!progress}
                onClick={() => changeMode(key)}
              >
                {title}
              </button>
            ))}
          </div>
        )}

        <div className="citation-actions">
          {graphMode ? (
            <div className="citation-graph-controls">
              <button type="button" aria-expanded={panel === "scope"} aria-controls={scopeId}
                title={`选择文献 · ${selectedPapers.length} 篇，${selectedFolderCount} 个文件夹`}
                onClick={event => {
                  returnFocus.current = event.currentTarget;
                  setPanel(panel === "scope" ? null : "scope");
                }}>
                <Icon name="folder" size={16} />
                <span>文献</span>
                <b>{selectedPapers.length}</b>
                {missingConceptIDs.length > 0 && (
                  <small>{concepts.generating ? "提取中" : missingConceptIDs.length + " 待提取"}</small>
                )}
                <Icon name="chevron" size={12} style={{transform: "rotate(90deg)"}} />
              </button>
              <button type="button" aria-expanded={panel === "summary"} aria-controls={summaryId}
                disabled={!hasConcepts} aria-label="分析摘要" title="分析摘要"
                onClick={event => {
                  returnFocus.current = event.currentTarget;
                  setPanel(panel === "summary" ? null : "summary");
                }}>
                <Icon name="chart" size={16} /><span>分析摘要</span>
              </button>
            </div>
          ) : <span className="citation-selection-pill">
            已选 <strong>{selectedPapers.length}</strong> 篇（
            <strong>{selectedFolderCount}</strong> 个文件夹）
          </span>}
          {mode !== "concepts" && (
            <>
              <label className="citation-offline">
                <input
                  type="checkbox"
                  checked={localOnly}
                  disabled={!api || !!progress}
                  onChange={(event) => setLocalOnly(event.target.checked)}
                />
                仅本地
              </label>
              {exportableData && (
                <>
                  <button
                    type="button"
                    className="button secondary-button"
                    onClick={() =>
                      downloadText(
                        mode === "joint"
                          ? "多文献联合引用网络.json"
                          : "引用网络.json",
                        JSON.stringify(exportableData, null, 2),
                        "application/json;charset=utf-8",
                      )
                    }
                  >
                    导出 JSON
                  </button>
                  <button
                    type="button"
                    className="button secondary-button"
                    onClick={discuss}
                  >
                    <Icon name="chat" size={15} />
                    在对话中讨论
                  </button>
                </>
              )}
            </>
          )}
          {(graphMode || fullScreen) && (
            <button className="citation-expand" type="button" aria-pressed={fullScreen}
              title={fullScreen ? "退出全屏" : "全屏查看"} aria-label={fullScreen ? "退出全屏" : "全屏查看"}
              onClick={() => {
                setPanel(null);
                setFullScreen(value => !value);
              }}>
              {fullScreen
                ? <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6"/></svg>
                : <Icon name="expand" size={16} />}
            </button>
          )}
        </div>
      </header>

      {(progress || error) && (
        <div className="citation-status" role={error ? "alert" : "status"}>
          <span>{error || progress}</span>
          {progress && (
            <button
              type="button"
              onClick={() => {
                active.current?.abort();
                setProgress("");
              }}
            >
              取消
            </button>
          )}
        </div>
      )}

      <div
        className="citation-studio-body"
        data-inspector={Boolean(mode !== "concepts" && selected)}
      >
        {graphMode && panel && (
          <div className="citation-graph-dismiss" aria-hidden="true" onClick={closePanel} />
        )}
        {(!graphMode || panel === "scope") && <aside
          id={scopeId}
          className="citation-folder-selector"
          aria-label="文件夹与多文献选择器"
        >
          <div className="citation-selector-summary">
            <div className="citation-selector-summary__head">
              <strong>{graphMode ? "选择文献" : "选择文献创建知识网络"}</strong>
              <span>
                {selectedPapers.length}/{concepts.papers.length}
              </span>
              {graphMode && <button type="button" className="citation-graph-close" data-graph-close
                aria-label="关闭文献选择" onClick={closePanel}><Icon name="close" size={16}/></button>}
            </div>
            {!graphMode && <p className="citation-selector-summary__live">
              已选 <b>{selectedPapers.length}</b> 篇文献（来自{" "}
              <b>{selectedFolderCount}</b> 个文件夹）
            </p>}
            <div className="citation-selector-summary__btns">
              <button
                type="button"
                disabled={
                  concepts.papers.length === 0 ||
                  allSelectionState === "checked"
                }
                onClick={() => updatePaperScope(allPaperIDs, true)}
              >
                全选全部
              </button>
              <button
                type="button"
                disabled={selectedPapers.length === 0}
                onClick={() => updatePaperScope(allPaperIDs, false)}
              >
                清空选择
              </button>
            </div>
            <input
              type="search"
              className="citation-selector-filter"
              placeholder="搜索文件夹、文献标题或概念…"
              aria-label="筛选文件夹与文献"
              value={selectorQuery}
              onChange={(event) => setSelectorQuery(event.currentTarget.value)}
            />
          </div>

          <div className="citation-selector-groups">
            {filteredGroups.map((group) => {
              const groupIDs = group.papers.map((item) => item.id);
              const state = scopeSelectionState(groupIDs, selectedPaperIDs);
              const selectedInGroup = groupIDs.filter((id) =>
                selectedPaperIDs.has(id),
              ).length;
              const isAllChecked = state === "checked";
              const isCollapsed = collapsedGroups.has(group.id);
              const label =
                group.kind === "unfiled" ? "未归类文献" : group.name;

              return (
                <section className="citation-folder-group" key={group.id}>
                  <div className="citation-folder-group__header">
                    <button
                      type="button"
                      className="citation-folder-group__expand"
                      aria-label={isCollapsed ? `展开 ${label}` : `折叠 ${label}`}
                      aria-expanded={!isCollapsed}
                      onClick={() => toggleGroupCollapsed(group.id)}
                    >
                      <Icon
                        name="chevron"
                        size={11}
                        style={{
                          transform: isCollapsed ? "none" : "rotate(90deg)",
                          transition: "transform 120ms ease",
                        }}
                      />
                    </button>
                    <label className="citation-folder-group__title">
                      <ScopeTriCheckbox
                        state={state}
                        disabled={group.papers.length === 0}
                        onChange={(event) =>
                          updatePaperScope(groupIDs, event.currentTarget.checked)
                        }
                      />
                      <Icon name="folder" size={13} />
                      <span title={label}>{label}</span>
                      <small>
                        {selectedInGroup}/{group.papers.length}
                      </small>
                    </label>
                    {group.papers.length > 0 && (
                      <button
                        type="button"
                        className="citation-folder-group__batch"
                        onClick={() => updatePaperScope(groupIDs, !isAllChecked)}
                      >
                        {isAllChecked ? "取消本文件夹" : "全选本文件夹"}
                      </button>
                    )}
                  </div>

                  {!isCollapsed && group.papers.length > 0 && (
                    <div className="citation-folder-group__papers">
                      {group.papers.map((paper) => {
                        const checked = selectedPaperIDs.has(paper.id);
                        const conceptCount =
                          paper.analysis?.concepts.length ?? 0;
                        return (
                          <div
                            className="citation-folder-paper"
                            key={paper.id}
                            data-checked={checked || undefined}
                          >
                            <label>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(event) =>
                                  updatePaperScope(
                                    [paper.id],
                                    event.currentTarget.checked,
                                  )
                                }
                              />
                              <span title={paper.title || paper.filename}>
                                {paper.title || paper.filename}
                              </span>
                            </label>
                            <small
                              className={
                                conceptCount > 0 ? "is-ready" : "is-pending"
                              }
                            >
                              {conceptCount > 0 ? `${conceptCount}概念` : "待提取"}
                            </small>
                            <button
                              type="button"
                              className="citation-folder-paper__open"
                              title="阅读原文 PDF"
                              onClick={() => concepts.onOpenPaper(paper.id)}
                            >
                              阅读
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}

            {concepts.papers.length === 0 && (
              <p className="citation-selector-empty">
                资料库暂无文献。请先在「文献」中导入 PDF 并归入文件夹，或使用右侧引文检索探索公开论文。
              </p>
            )}
          </div>

          <footer className="citation-selector-actions">
            {concepts.generationProgress && (
              <p className="citation-selector-progress">
                {concepts.generationProgress}
              </p>
            )}
            <button
              type="button"
              className="button primary-button citation-build-btn"
              disabled={
                selectedPapers.length === 0 || Boolean(concepts.generating)
              }
              onClick={() => {
                setMode("concepts");
                if (graphMode && (!missingConceptIDs.length || !concepts.onGenerateConcepts)) closePanel();
                if (
                  concepts.onGenerateConcepts &&
                  missingConceptIDs.length > 0 &&
                  !concepts.generating
                ) {
                  void concepts.onGenerateConcepts([...selectedPaperIDs]);
                }
              }}
            >
              <Icon name="network" size={14} />
              {concepts.generating
                ? "正在提取概念…"
                : missingConceptIDs.length > 0 && concepts.onGenerateConcepts
                  ? `为所选文献提取/构建知识网络 (${missingConceptIDs.length}篇待提取)`
                  : graphMode ? "查看图谱" : `查看所选文献概念知识网络 (${selectedPapers.length}篇)`}
            </button>

            <button
              type="button"
              className="button secondary-button citation-build-btn"
              disabled={selectedPapers.length === 0 || !!progress}
              onClick={analyzeSelectedCitations}
            >
              <Icon name="library" size={14} />
              {citationActionLabel}
            </button>
            {graphMode && concepts.generating && concepts.onCancelGeneration && (
              <button type="button" className="button secondary-button" onClick={concepts.onCancelGeneration}>取消提取</button>
            )}
          </footer>
        </aside>}

        {/* 右侧主体：概念知识图谱 或 引用关联分析 */}
        {mode === "concepts" ? (
          <div className="citation-concepts-host" inert={panel === "scope"}>
            <KnowledgeWorkspace
              {...concepts}
              selectedPaperIDs={selectedPaperIDs}
              onSelectedPaperIDsChange={handleSelectedPaperIDsChange}
              hideScopeSidebar
              preventAutoGeneration={preventAutoGeneration}
              summaryOpen={panel === "summary"}
              summaryId={summaryId}
              onCloseSummary={closePanel}
              onShowScope={() => {
                returnFocus.current = root.current?.querySelector<HTMLButtonElement>(".citation-graph-controls button") ?? null;
                setPanel("scope");
              }}
            />
          </div>
        ) : (
          <>
            <section className="citation-main" aria-label="当前引用视图">
              <div className="citation-subtoolbar">
                <form
                  className="citation-search"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!query.trim()) return;
                    void run("正在检索公开与本地引文…", async (signal) => {
                      const found = await searchCitationCatalog(
                        query,
                        options(signal),
                      );
                      signal.throwIfAborted();
                      setResults(found);
                    });
                  }}
                >
                  <input
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      if (!event.target.value.trim()) setResults(undefined);
                    }}
                    placeholder="补充检索外部论文标题、关键词、DOI 或 arXiv…"
                    aria-label="搜索引用论文"
                  />
                  <button
                    type="submit"
                    className="button secondary-button"
                    aria-label="搜索论文"
                    disabled={!query.trim() || !!progress}
                  >
                    <Icon name="search" size={15} />
                    检索
                  </button>
                </form>

                {(mode === "compare" || mode === "paths") && (
                  <div className="citation-endpoints-inline">
                    {([0, 1] as const).map((position) => (
                      <label key={position}>
                        <b>{position === 0 ? "A" : "B"}</b>
                        <select
                          value={pair[position]?.id ?? ""}
                          aria-label={position === 0 ? "论文 A" : "论文 B"}
                          disabled={!!progress}
                          onChange={(event) =>
                            setEndpoint(
                              position,
                              catalog.find(
                                (item) => item.id === event.target.value,
                              ),
                            )
                          }
                        >
                          <option value="">选择论文</option>
                          {catalog.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                    <button
                      type="button"
                      className="button primary-button"
                      disabled={!pair[0] || !pair[1] || !!progress}
                      onClick={() => compare(mode)}
                    >
                      {mode === "paths" ? "查找关系路径" : "对比两篇论文"}
                    </button>
                  </div>
                )}

                {results && (
                  <div className="citation-search-results">
                    <div className="citation-search-results__head">
                      <strong>检索结果（{results.length}）</strong>
                      <button
                        type="button"
                        onClick={() => setResults(undefined)}
                      >
                        收起结果
                      </button>
                    </div>
                    <div className="citation-paper-list">
                      {results.map((paper) => (
                        <button
                          className="citation-paper-row"
                          type="button"
                          key={paper.id}
                          disabled={!!progress}
                          aria-current={
                            paper.id === inspectedID ? "true" : undefined
                          }
                          onClick={() => selectExternalPaper(paper)}
                        >
                          <strong title={paper.title}>{paper.title}</strong>
                          <small>
                            {[
                              paper.year,
                              paper.venue,
                              paper.libraryID
                                ? "本地论文"
                                : (paper.doi ?? paper.arxiv),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </button>
                      ))}
                      {!results.length && <p>没有匹配的论文。</p>}
                    </div>
                  </div>
                )}
              </div>

              {((record && mode !== "paths") ||
                (mode === "joint" && jointNetwork)) && (
                <div className="citation-filter-bar">
                  <div
                    className="citation-filters"
                    role="group"
                    aria-label="引用方向"
                  >
                    {(
                      [
                        ["all", "全部关联"],
                        ["outgoing", "参考文献"],
                        ["incoming", "被引论文"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        type="button"
                        key={key}
                        aria-pressed={filter === key}
                        onClick={() => setFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {minYear < maxYear && (
                    <label className="citation-year">
                      截至 {year ?? maxYear}
                      <input
                        type="range"
                        min={minYear}
                        max={maxYear}
                        value={year ?? maxYear}
                        aria-label="引用网络截止年份"
                        onChange={(event) =>
                          setYear(Number(event.target.value))
                        }
                      />
                    </label>
                  )}
                  {!!pastComparisons.length && mode !== "joint" && (
                    <select
                      className="citation-saved-select"
                      aria-label="载入已保存对比"
                      value=""
                      onChange={(event) => {
                        const hit = pastComparisons.find(
                          (item) => item.id === event.target.value,
                        );
                        if (hit) loadRecord(hit);
                      }}
                    >
                      <option value="">已保存对比记录…</option>
                      {pastComparisons.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {mode === "joint" ? (
                jointNetwork ? (
                  <div className="citation-joint-view">
                    <MultiPaperCitationMap
                      joint={jointNetwork}
                      selectedID={inspectedID}
                      filter={filter}
                      year={filteredYear}
                      onSelect={setInspected}
                    />
                    <JointCitationSummaryPanel
                      joint={jointNetwork}
                      selectedID={inspectedID}
                      onSelect={setInspected}
                    />
                    {jointNetwork.notices.length > 0 && (
                      <div className="citation-notices">
                        {jointNetwork.notices.slice(0, 3).join(" ")}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="citation-empty">
                    <Icon name="network" size={42} />
                    <h2>构建多文献联合引用网络</h2>
                    <p>
                      从左侧单个文件夹或跨多个文件夹勾选 3 篇及以上文献，点击下方按钮即可合并引用邻域，发现共同引用的基石论文、共引前沿与跨文件夹桥梁。
                    </p>
                    {selectedPapers.length >= 3 && (
                      <button
                        type="button"
                        className="button primary-button"
                        disabled={!!progress}
                        onClick={() =>
                          buildMultiPaperJointNetwork(selectedPapers)
                        }
                      >
                        立即构建所选 {selectedPapers.length} 篇文献联合引用网络
                      </button>
                    )}
                  </div>
                )
              ) : record ? (
                <>
                  {mode === "explore" && (
                    <CitationMap
                      graph={record}
                      root={record.roots[0]}
                      selected={inspectedID}
                      filter={filter}
                      year={filteredYear}
                      onSelect={setInspected}
                    />
                  )}
                  {mode === "compare" && (
                    <div className="citation-compare">
                      {record.roots.map((root, index) => (
                        <article key={root} className="citation-compare-paper">
                          <header>
                            <b>{index === 0 ? "A" : "B"}</b>
                            <h2>
                              {
                                record.papers.find((paper) => paper.id === root)
                                  ?.title
                              }
                            </h2>
                          </header>
                          <CitationMap
                            graph={record}
                            root={root}
                            selected={inspectedID}
                            filter={filter}
                            year={filteredYear}
                            onSelect={setInspected}
                          />
                        </article>
                      ))}
                      <div className="citation-compare-footer">
                        <div className="citation-signals">
                          <span>
                            共同参考{" "}
                            <strong>
                              {comparisonSignals?.commonReferences.length ?? 0}
                            </strong>
                          </span>
                          <span>
                            共同被引{" "}
                            <strong>
                              {comparisonSignals?.commonCiters.length ?? 0}
                            </strong>
                          </span>
                        </div>
                        <button
                          className="button secondary-button"
                          type="button"
                          onClick={() => changeMode("paths")}
                        >
                          查看关系路径
                        </button>
                      </div>
                    </div>
                  )}
                  {mode === "paths" && record.roots.length === 2 && (
                    <CitationPaths record={record} />
                  )}
                  {record.notices.length > 0 && (
                    <div className="citation-notices">
                      {record.notices.join(" ")}
                    </div>
                  )}
                </>
              ) : (
                <div className="citation-empty">
                  <Icon name="network" size={42} />
                  <h2>
                    {selectedPapers.length > 0
                      ? `已选 ${selectedPapers.length} 篇文献，可一键分析引用脉络`
                      : mode === "explore"
                        ? "从一篇或多篇文献开始"
                        : "选择两篇文献对比引用路径"}
                  </h2>
                  <p>
                    {selectedPapers.length === 1
                      ? "点击下方按钮展开所选文献的参考文献与施引论文。"
                      : selectedPapers.length === 2
                        ? "点击下方按钮对比这两篇文献的共同引用与学术路径。"
                        : selectedPapers.length >= 3
                          ? "点击下方按钮合并多文献引用邻域，识别共同基石与跨文件夹桥梁。"
                          : "在左侧文件夹选择器勾选 1..N 篇文献，或在上方检索 DOI / 论文标题。"}
                  </p>
                  {selectedPapers.length > 0 && (
                    <button
                      type="button"
                      className="button primary-button"
                      disabled={!!progress}
                      onClick={analyzeSelectedCitations}
                    >
                      {citationActionLabel}
                    </button>
                  )}
                </div>
              )}
            </section>

            {selected && (
              <aside className="citation-inspector" aria-label="引文论文详情">
                <div className="citation-inspector-header">
                  <span>论文详情</span>
                  {inspected && mode !== "explore" && (
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="关闭论文详情"
                      onClick={() => setInspected(undefined)}
                    >
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </div>
                <h2>{selected.title}</h2>
                {!!selected.authors.length && (
                  <p>
                    {selected.authors.slice(0, 8).join("、")}
                    {selected.authors.length > 8 ? " 等" : ""}
                  </p>
                )}
                <p>
                  {[
                    selected.year,
                    selected.venue,
                    selected.citedBy !== undefined
                      ? `索引被引 ${selected.citedBy}`
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {selected.doi && <p className="citation-doi">{selected.doi}</p>}
                <div className="citation-inspector-actions">
                  <button
                    type="button"
                    className="button secondary-button"
                    disabled={!!progress}
                    onClick={() =>
                      explore(
                        selected,
                        mode === "explore" &&
                          selected.id === network?.roots[0],
                      )
                    }
                  >
                    {selected.id === network?.roots[0] && mode === "explore"
                      ? "刷新引用"
                      : "以此为中心展开"}
                  </button>
                  {([0, 1] as const).map((position) => (
                    <button
                      type="button"
                      className="button secondary-button"
                      disabled={!!progress}
                      key={position}
                      onClick={() => {
                        setEndpoint(position, selected);
                        changeMode("compare");
                      }}
                    >
                      {position === 0 ? "设为 A" : "设为 B"}
                    </button>
                  ))}
                  {selected.libraryID && (
                    <button
                      type="button"
                      className="button secondary-button"
                      onClick={() =>
                        concepts.onOpenPaper(selected.libraryID!)
                      }
                    >
                      读取本地 PDF
                    </button>
                  )}
                  {selected.url && (
                    <a
                      href={selected.url}
                      target="_blank"
                      rel="noreferrer"
                      className="button secondary-button"
                    >
                      打开来源
                    </a>
                  )}
                </div>
                {!!related.length && (
                  <div className="citation-link-list">
                    <h3>直接引用记录</h3>
                    {related.slice(0, 12).map((edge) => {
                      const target = activeCitationGraph?.papers.find(
                        (item) =>
                          item.id ===
                          (edge.from === selected.id ? edge.to : edge.from),
                      );
                      return (
                        target && (
                          <div key={edge.from + ">" + edge.to}>
                            <button
                              type="button"
                              onClick={() => setInspected(target)}
                            >
                              {edge.from === selected.id ? "参考" : "被引"} ·{" "}
                              {target.title}
                            </button>
                            <EvidenceLinks edge={edge} />
                          </div>
                        )
                      );
                    })}
                  </div>
                )}
              </aside>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function MultiPaperCitationMap({
  joint,
  selectedID,
  filter,
  year,
  onSelect,
}: {
  joint: MultiPaperJointNetwork;
  selectedID?: string;
  filter: CitationFilter;
  year?: number;
  onSelect: (paper: CitationPaper) => void;
}) {
  const pattern = useId();
  const arrow = useId();
  const cx = 390;
  const cy = 205;

  const rootNodes = useMemo(() => {
    const shown = joint.roots.slice(0, 12);
    const count = Math.max(1, shown.length);
    const rx = count <= 3 ? 72 : 102;
    const ry = count <= 3 ? 58 : 78;
    return shown.map((root, index) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * index) / count;
      return {
        ...root,
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
      };
    });
  }, [joint.roots]);

  const rootCoords = useMemo(
    () => new Map(rootNodes.map((node) => [node.citationPaper.id, node])),
    [rootNodes],
  );

  const withinYear = (paper: CitationPaper) =>
    year === undefined || paper.year === undefined || paper.year <= year;

  const leftFoundations = useMemo(() => {
    if (filter === "incoming") return [];
    const list = joint.commonFoundations
      .filter((item) => withinYear(item.paper))
      .slice(0, 8);
    return list.map((item, idx) => {
      const span = Math.max(1, list.length - 1);
      const t = list.length === 1 ? 0.5 : idx / span;
      const angle = Math.PI - (-0.95 + 1.9 * t);
      return {
        ...item,
        x: cx + 265 * Math.cos(angle),
        y: cy + 148 * Math.sin(angle),
      };
    });
  }, [filter, joint.commonFoundations, year]);

  const rightCiters = useMemo(() => {
    if (filter === "outgoing") return [];
    const list = joint.coCitingPapers
      .filter((item) => withinYear(item.paper))
      .slice(0, 8);
    return list.map((item, idx) => {
      const span = Math.max(1, list.length - 1);
      const t = list.length === 1 ? 0.5 : idx / span;
      const angle = -0.95 + 1.9 * t;
      return {
        ...item,
        x: cx + 265 * Math.cos(angle),
        y: cy + 148 * Math.sin(angle),
      };
    });
  }, [filter, joint.coCitingPapers, year]);

  const truncate = (text: string, limit = 22) => {
    const chars = Array.from(text);
    return chars.length > limit ? chars.slice(0, limit).join("") + "…" : text;
  };

  return (
    <div className="citation-map citation-joint-map">
      <svg viewBox="0 0 780 410" aria-label={joint.title}>
        <defs>
          <pattern
            id={pattern}
            width="18"
            height="18"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="2" cy="2" r="1" className="citation-map-dot" />
          </pattern>
          <marker
            id={arrow}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 9 5 L 0 9 z" fill="context-stroke" />
          </marker>
        </defs>
        <rect width="780" height="410" fill={`url(#${pattern})`} />
        <ellipse
          cx={cx}
          cy={cy}
          rx="122"
          ry="98"
          className="citation-map-guide"
        />
        <ellipse
          cx={cx}
          cy={cy}
          rx="272"
          ry="164"
          className="citation-map-guide"
        />

        {/* Direct citations among selected roots */}
        {joint.directCrossEdges.map((edge) => {
          const from = rootCoords.get(edge.from);
          const to = rootCoords.get(edge.to);
          if (!from || !to) return null;
          return (
            <line
              key={`direct:${edge.from}>${edge.to}`}
              x1={from.x}
              y1={from.y}
              x2={to.x}
              y2={to.y}
              className="citation-map-edge outgoing"
              data-current="true"
              markerEnd={`url(#${arrow})`}
            />
          );
        })}

        {/* Edges to common foundations */}
        {leftFoundations.flatMap((foundation) =>
          foundation.connectedRootIDs.map((rootID) => {
            const root = rootCoords.get(rootID);
            if (!root) return null;
            return (
              <line
                key={`ref:${rootID}>${foundation.paper.id}`}
                x1={root.x}
                y1={root.y}
                x2={foundation.x}
                y2={foundation.y}
                className="citation-map-edge outgoing"
                data-current={
                  selectedID === foundation.paper.id || selectedID === rootID
                }
                markerEnd={`url(#${arrow})`}
              />
            );
          }),
        )}

        {/* Edges from co-citing papers */}
        {rightCiters.flatMap((citer) =>
          citer.connectedRootIDs.map((rootID) => {
            const root = rootCoords.get(rootID);
            if (!root) return null;
            return (
              <line
                key={`cite:${citer.paper.id}>${rootID}`}
                x1={citer.x}
                y1={citer.y}
                x2={root.x}
                y2={root.y}
                className="citation-map-edge incoming"
                data-current={
                  selectedID === citer.paper.id || selectedID === rootID
                }
                markerEnd={`url(#${arrow})`}
              />
            );
          }),
        )}

        {/* Foundation nodes */}
        {leftFoundations.map((node) => (
          <g
            key={`f:${node.paper.id}`}
            transform={`translate(${node.x},${node.y})`}
            className="citation-map-node outgoing"
            role="button"
            tabIndex={0}
            aria-label={`共同参考基石 · ${node.paper.title}`}
            onClick={() => onSelect(node.paper)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(node.paper);
              }
            }}
          >
            <title>
              {node.paper.title}（被 {node.connectedRootIDs.length} 篇所选文献共引）
            </title>
            <circle r="15" className="citation-map-hit" />
            <circle r={selectedID === node.paper.id ? "10" : "7"} />
            <text textAnchor="middle" y="21">
              {truncate(node.paper.title, 18)}
            </text>
          </g>
        ))}

        {/* Co-citing nodes */}
        {rightCiters.map((node) => (
          <g
            key={`c:${node.paper.id}`}
            transform={`translate(${node.x},${node.y})`}
            className="citation-map-node incoming"
            role="button"
            tabIndex={0}
            aria-label={`共同施引文献 · ${node.paper.title}`}
            onClick={() => onSelect(node.paper)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(node.paper);
              }
            }}
          >
            <title>
              {node.paper.title}（同时引用 {node.connectedRootIDs.length} 篇所选文献）
            </title>
            <circle r="15" className="citation-map-hit" />
            <circle r={selectedID === node.paper.id ? "10" : "7"} />
            <text textAnchor="middle" y="21">
              {truncate(node.paper.title, 18)}
            </text>
          </g>
        ))}

        {/* Selected root papers in center ring */}
        {rootNodes.map((root) => (
          <g
            key={`root:${root.citationPaper.id}`}
            transform={`translate(${root.x},${root.y})`}
            className="citation-map-node citation-map-root"
            role="button"
            tabIndex={0}
            aria-label={`所选文献 · ${root.citationPaper.title}`}
            onClick={() => onSelect(root.citationPaper)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelect(root.citationPaper);
              }
            }}
          >
            <title>
              [{root.folderName}] {root.citationPaper.title}
            </title>
            <circle r="18" className="citation-map-root-halo" />
            <circle r={selectedID === root.citationPaper.id ? "12" : "10"} />
            <text textAnchor="middle" y="28">
              {truncate(root.citationPaper.title, 16)}
            </text>
          </g>
        ))}
      </svg>
      <div className="citation-map-foot">
        <span>核心所选文献 {joint.roots.length}</span>
        <span className="citation-key outgoing">
          共同参考基石 {joint.commonFoundations.length}
        </span>
        <span className="citation-key incoming">
          共同施引前沿 {joint.coCitingPapers.length}
        </span>
        <span>跨文件夹桥梁 {joint.crossFolderBridges.length}</span>
      </div>
    </div>
  );
}

function JointCitationSummaryPanel({
  joint,
  selectedID,
  onSelect,
}: {
  joint: MultiPaperJointNetwork;
  selectedID?: string;
  onSelect: (paper: CitationPaper) => void;
}) {
  return (
    <section className="citation-joint-summary" aria-label="多文献联合引用分析摘要">
      <div className="citation-signals">
        <span>
          所选核心文献 <strong>{joint.roots.length}</strong>
        </span>
        <span>
          网络总节点 <strong>{joint.graph.papers.length}</strong>
        </span>
        <span>
          总引用边 <strong>{joint.graph.edges.length}</strong>
        </span>
        <span>
          直接互引 <strong>{joint.directCrossEdges.length}</strong>
        </span>
        <span>
          共同引用基石 <strong>{joint.commonFoundations.length}</strong>
        </span>
        <span>
          共同施引论文 <strong>{joint.coCitingPapers.length}</strong>
        </span>
        <span>
          跨文件夹桥梁 <strong>{joint.crossFolderBridges.length}</strong>
        </span>
      </div>

      <div className="citation-joint-cards">
        <div className="citation-joint-card">
          <h3>共同引用基石（Common Foundations）</h3>
          {joint.commonFoundations.length > 0 ? (
            joint.commonFoundations.slice(0, 6).map((item) => (
              <button
                key={item.paper.id}
                type="button"
                aria-current={selectedID === item.paper.id ? "true" : undefined}
                onClick={() => onSelect(item.paper)}
              >
                <strong>{item.paper.title}</strong>
                <small>
                  被 {item.connectedRootIDs.length} 篇所选文献共引 · 覆盖{" "}
                  {item.connectedFolders.join("、")}
                </small>
              </button>
            ))
          ) : (
            <p>当前已解析引文中暂无被 2 篇以上所选文献共同引用的基石论文。</p>
          )}
        </div>

        <div className="citation-joint-card">
          <h3>共同施引与跨文件夹桥梁</h3>
          {joint.crossFolderBridges.length > 0 ||
          joint.coCitingPapers.length > 0 ? (
            (joint.crossFolderBridges.length > 0
              ? joint.crossFolderBridges
              : joint.coCitingPapers
            )
              .slice(0, 6)
              .map((item) => (
                <button
                  key={`${item.role}:${item.paper.id}`}
                  type="button"
                  aria-current={
                    selectedID === item.paper.id ? "true" : undefined
                  }
                  onClick={() => onSelect(item.paper)}
                >
                  <strong>{item.paper.title}</strong>
                  <small>
                    {item.connectedFolders.length >= 2
                      ? `跨文件夹桥梁（${item.connectedFolders.join(" ↔ ")}）`
                      : `同时关联 ${item.connectedRootIDs.length} 篇所选文献`}
                  </small>
                </button>
              ))
          ) : (
            <p>可补充含 DOI 的文献或取消「仅本地」以检索公开施引脉络。</p>
          )}
        </div>
      </div>
    </section>
  );
}

function EvidenceLinks({ edge }: { edge: CitationEdge }) {
  return (
    <span className="citation-evidence">
      {edge.evidence.map((evidence) => (
        <a
          key={evidence.url}
          href={evidence.url}
          target="_blank"
          rel="noreferrer"
        >
          {evidence.source}
        </a>
      ))}
    </span>
  );
}

function CitationPaths({ record }: { record: CitationRecord }) {
  const [a, b] = record.roots;
  if (!b) return null;
  const analysis = analyzeCitationPair(record, a, b);
  const names = new Map(record.papers.map((paper) => [paper.id, paper.title]));
  return (
    <section className="citation-paths" aria-label="论文关系路径">
      <div className="citation-path-endpoints">
        <span>
          <b>A</b>
          {names.get(a)}
        </span>
        <span>
          <b>B</b>
          {names.get(b)}
        </span>
      </div>
      <div className="citation-signals">
        <span>
          共同参考 <strong>{analysis.commonReferences.length}</strong>
        </span>
        <span>
          共同被引 <strong>{analysis.commonCiters.length}</strong>
        </span>
        {analysis.commonAuthors.length > 0 && (
          <span>
            作者名交集 <strong>{analysis.commonAuthors.length}</strong>
          </span>
        )}
      </div>
      {analysis.paths.length ? (
        analysis.paths.map((path, index) => (
          <details
            key={path.hops
              .map((hop) => hop.paper + Number(hop.forward))
              .join("|")}
            open={index === 0}
          >
            <summary>
              {citationPathLabels[path.kind]}{" "}
              <small>{path.hops.length} 条引用</small>
            </summary>
            <ol>
              {path.hops.map((hop) => (
                <li key={hop.edge.from + ">" + hop.edge.to}>
                  <strong>{names.get(hop.edge.from)}</strong>
                  <span>引用</span>
                  <strong>{names.get(hop.edge.to)}</strong>
                  <EvidenceLinks edge={hop.edge} />
                </li>
              ))}
            </ol>
          </details>
        ))
      ) : (
        <div className="citation-path-empty">
          <h3>已取得的引文中没有可验证路径</h3>
          <p>当前检查最多四跳。可从探索中展开更多节点，再比较这两篇论文。</p>
        </div>
      )}
      <small className="citation-coverage">
        {record.coverage
          .map(
            (item, index) =>
              `${index === 0 ? "A" : "B"} · 参考${item.outgoing ? "已查" : "数据缺失"} · 被引${item.incoming ? "已查" : "数据缺失"}${item.limited ? " · 部分覆盖" : ""}`,
          )
          .join("　")}
      </small>
    </section>
  );
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
