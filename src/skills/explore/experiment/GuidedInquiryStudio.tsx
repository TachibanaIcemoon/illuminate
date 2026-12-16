import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OrchestratorAIAdapter } from "../../../core/agents";
import { unifiedDataClient } from "../../../core/data";
import { Icon } from "../../../renderer/components/Icon";
import { MarkdownText } from "../../../renderer/components/MarkdownText";
import { projectStorageKey } from "../../../renderer/projects/types";
import type { ProjectController } from "../../../renderer/projects/useProjects";
import { downloadText } from "../../../renderer/utils/download";
import { saveDocument } from "../../../renderer/workbench/persistence";
import type { HplcBatchSummary } from "../../../shared/hplc/types";
import {
  buildFinalDeepAnalysis,
  draftNaturalLanguageConditionProposal,
  extractRequestedRunCount,
  generateNextBayesianRound,
  generatePreliminaryMatrixFromConfirmedText,
  ingestAndAnalyzeRoundData,
  type GuidedConditionRow,
  type GuidedInquirySession,
  type GuidedLiteratureItem,
  type GuidedMeasuredMetrics,
} from "../../../shared/unified-skills/guided-inquiry";
import type {
  AcquisitionFunctionID,
  UnifiedExperimentRecord,
} from "../../../shared/unified-skills/types";
import "./guided-inquiry.css";

export const GUIDED_INQUIRY_HANDOFF_KEY = "illuminate.guidedInquiry.handoff.v1";
export const GUIDED_INQUIRY_HANDOFF_EVENT = "illuminate:guided-inquiry-handoff";

export interface GuidedInquiryHandoffPayload {
  topic: string;
  naturalLanguagePlan?: string;
  literature?: GuidedLiteratureItem[];
  autoGenerateMatrix?: boolean;
}

export interface GuidedInquiryStudioProps {
  projectId: string;
  projects?: ProjectController;
  ai?: OrchestratorAIAdapter;
  onNavigateWorkspace?: (workspace: string, subpageId?: string) => void;
  onSwitchSubpage?: (
    subpage: "design" | "separate" | "optimization" | "workflow" | "history",
  ) => void;
  onRefreshSnapshot?: () => Promise<unknown> | unknown;
}

const INQUIRY_PRESETS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: "HMF 选择性氧化 → DFF",
    prompt: "探究 5-羟甲基糠醛 (HMF) 选择性有氧氧化制备 2,5-呋喃二甲醛 (DFF) 的反应条件",
  },
  {
    label: "Suzuki-Miyaura 交叉偶联",
    prompt: "探究 Pd 催化芳基溴与苯硼酸 Suzuki-Miyaura 交叉偶联反应的高产率条件",
  },
  {
    label: "二苯甲酮可见光还原",
    prompt: "探究可见光催化二苯甲酮光还原反应的催化剂用量、温度与时间条件",
  },
];

function storageKeyForProject(projectId: string): string {
  return projectStorageKey(`guided-inquiry.v1.${projectId}`);
}

function loadSavedInquirySessions(projectId: string): GuidedInquirySession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKeyForProject(projectId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as GuidedInquirySession[]) : [];
  } catch {
    return [];
  }
}

function persistInquirySessions(
  projectId: string,
  sessions: readonly GuidedInquirySession[],
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      storageKeyForProject(projectId),
      JSON.stringify(sessions.slice(0, 25)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function GuidedInquiryStudio({
  projectId,
  projects,
  ai,
  onNavigateWorkspace,
  onSwitchSubpage,
  onRefreshSnapshot,
}: GuidedInquiryStudioProps) {
  const [sessions, setSessions] = useState<GuidedInquirySession[]>(() =>
    loadSavedInquirySessions(projectId),
  );
  const [activeInquiryId, setActiveInquiryId] = useState<string>(
    () => loadSavedInquirySessions(projectId)[0]?.inquiryId ?? "",
  );
  const [topicInput, setTopicInput] = useState("");
  const [busyStep, setBusyStep] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");

  const [tableInputs, setTableInputs] = useState<
    Record<string, GuidedMeasuredMetrics>
  >({});
  const [rawFeedbackText, setRawFeedbackText] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [hplcBatches, setHplcBatches] = useState<HplcBatchSummary[]>([]);
  const [selectedHplcBatchId, setSelectedHplcBatchId] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [nextBoBatchSize, setNextBoBatchSize] = useState<number>(4);
  const [boObjectiveMode, setBoObjectiveMode] = useState<
    "yield" | "yield_selectivity"
  >("yield_selectivity");
  const [boAcquisition, setBoAcquisition] =
    useState<AcquisitionFunctionID>("qehvi");

  useEffect(() => {
    const loaded = loadSavedInquirySessions(projectId);
    setSessions(loaded);
    setActiveInquiryId(loaded[0]?.inquiryId ?? "");
  }, [projectId]);

  const commitSession = useCallback(
    (updated: GuidedInquirySession) => {
      setSessions((prev) => {
        const next = [
          updated,
          ...prev.filter((item) => item.inquiryId !== updated.inquiryId),
        ];
        persistInquirySessions(projectId, next);
        return next;
      });
      setActiveInquiryId(updated.inquiryId);
    },
    [projectId],
  );

  // Consume optional chat-to-studio handoff payload
  const consumeHandoff = useCallback(
    async (payload: GuidedInquiryHandoffPayload) => {
      const topic = payload.topic.trim();
      if (!topic) return;
      const papers = payload.literature ?? [];
      const nlProposal =
        payload.naturalLanguagePlan?.trim() ||
        (await draftNaturalLanguageConditionProposal({
          topic,
          literature: papers,
          ai,
        }));
      const now = new Date().toISOString();
      const inquiryId = `inq-${crypto.randomUUID().slice(0, 8)}`;
      const experimentId = `exp-${inquiryId}`;
      let baseSession: GuidedInquirySession = {
        inquiryId,
        projectId,
        experimentId,
        topic,
        stage: "literature_ready",
        literatureQuery: topic,
        literature: papers,
        naturalLanguagePlan: nlProposal,
        reactantsSummary: "",
        catalystsSummary: "",
        requestedInitialRuns: extractRequestedRunCount(nlProposal, 8),
        confirmedFactors: [],
        fixedConditions: [],
        activeRoundNumber: 1,
        rounds: [],
        createdAt: now,
        updatedAt: now,
      };
      if (payload.autoGenerateMatrix) {
        const generated = await generatePreliminaryMatrixFromConfirmedText({
          topic,
          conditionText: nlProposal,
          projectId,
          experimentId,
          ai,
        });
        await unifiedDataClient
          .saveDesign(projectId, generated.designPlan)
          .catch(() => undefined);
        baseSession = {
          ...baseSession,
          stage: "matrix_active",
          confirmedFactors: generated.factors,
          fixedConditions: generated.fixedConditions,
          requestedInitialRuns: generated.requestedRuns,
          reactantsSummary: generated.reactantsSummary,
          catalystsSummary: generated.catalystsSummary,
          rounds: [generated.round],
        };
      }
      commitSession(baseSession);
      await onRefreshSnapshot?.();
    },
    [ai, commitSession, onRefreshSnapshot, projectId],
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = window.sessionStorage.getItem(GUIDED_INQUIRY_HANDOFF_KEY);
    if (raw) {
      window.sessionStorage.removeItem(GUIDED_INQUIRY_HANDOFF_KEY);
      try {
        const parsed = JSON.parse(raw) as GuidedInquiryHandoffPayload;
        void consumeHandoff(parsed);
      } catch {
        // ignore invalid payload
      }
    }
    const listener = (ev: Event) => {
      const detail = (ev as CustomEvent<GuidedInquiryHandoffPayload>).detail;
      if (detail?.topic) {
        window.sessionStorage.removeItem(GUIDED_INQUIRY_HANDOFF_KEY);
        void consumeHandoff(detail);
      }
    };
    window.addEventListener(GUIDED_INQUIRY_HANDOFF_EVENT, listener);
    return () =>
      window.removeEventListener(GUIDED_INQUIRY_HANDOFF_EVENT, listener);
  }, [consumeHandoff]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.inquiryId === activeInquiryId),
    [sessions, activeInquiryId],
  );

  const activeRound = useMemo(() => {
    if (!activeSession || activeSession.rounds.length === 0) return undefined;
    return (
      activeSession.rounds.find(
        (r) => r.roundNumber === activeSession.activeRoundNumber,
      ) ?? activeSession.rounds[activeSession.rounds.length - 1]
    );
  }, [activeSession]);

  useEffect(() => {
    if (!activeRound) {
      setTableInputs({});
      return;
    }
    const seeded: Record<string, GuidedMeasuredMetrics> = {};
    for (const row of activeRound.rows) {
      if (row.measured) {
        seeded[row.sampleId] = { ...row.measured };
      }
    }
    setTableInputs(seeded);
  }, [activeRound?.roundNumber, activeSession?.inquiryId]);

  useEffect(() => {
    const hplc =
      typeof window !== "undefined" ? window.illuminate?.hplc : undefined;
    if (!hplc?.list) return;
    let alive = true;
    void hplc
      .list()
      .then((list) => {
        if (alive) setHplcBatches(list);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [activeRound?.roundNumber]);

  const currentProjectName =
    projects?.projects.find((p) => p.id === projectId)?.name || "当前项目";

  // STEP 1 + 2: Retrieve Literature & Propose Editable Natural-Language Conditions
  const handleStartInquiry = async (overrideTopic?: string) => {
    const topic = (overrideTopic ?? topicInput).trim();
    if (!topic || busyStep) return;
    setBusyStep("step1_2");
    setErrorMsg("");
    setNotice("");

    try {
      const litApi =
        typeof window !== "undefined"
          ? window.illuminate?.literature
          : undefined;
      const resApi =
        typeof window !== "undefined" ? window.illuminate?.research : undefined;

      let papers: GuidedLiteratureItem[] = [];

      if (litApi?.search) {
        try {
          const res = await litApi.search({
            query: topic,
            mode: "natural",
            maxResults: 8,
            verifyDois: true,
          });
          papers = res.records.slice(0, 8).map((rec, idx) => ({
            id: rec.id,
            title: rec.title,
            authors: rec.authors,
            journal: rec.journal,
            year: rec.year,
            doi: rec.doi || undefined,
            url: rec.url,
            abstract: rec.abstract,
            pdfPath: rec.pdfPath,
            previewPaperId: rec.previewPaperId,
            relevance: idx < 3 ? "direct" : "related",
            selected: idx < 5,
          }));
        } catch {
          // fallback below
        }
      }

      if (papers.length === 0 && resApi?.search) {
        try {
          const fallbackRes = await resApi.search(topic);
          papers = fallbackRes.slice(0, 8).map((item, idx) => ({
            id: item.paperId || `lit-${idx + 1}`,
            title: item.title,
            authors: [],
            year: item.year,
            doi:
              item.paperId && /^10\.\d{4,9}\//.test(item.paperId)
                ? item.paperId
                : undefined,
            url: item.url,
            abstract: item.abstract,
            relevance: idx < 3 ? "direct" : "related",
            selected: idx < 5,
          }));
        } catch {
          // offline fallback below
        }
      }

      const nlProposal = await draftNaturalLanguageConditionProposal({
        topic,
        literature: papers,
        ai,
      });

      const now = new Date().toISOString();
      const inquiryId = `inq-${crypto.randomUUID().slice(0, 8)}`;
      const experimentId = `exp-${inquiryId}`;

      const newSession: GuidedInquirySession = {
        inquiryId,
        projectId,
        experimentId,
        topic,
        stage: "literature_ready",
        literatureQuery: topic,
        literature: papers,
        naturalLanguagePlan: nlProposal,
        reactantsSummary: "",
        catalystsSummary: "",
        requestedInitialRuns: extractRequestedRunCount(nlProposal, 8),
        confirmedFactors: [],
        fixedConditions: [],
        activeRoundNumber: 1,
        rounds: [],
        createdAt: now,
        updatedAt: now,
      };

      const expRecord: UnifiedExperimentRecord = {
        experimentId,
        projectId,
        title: topic.slice(0, 72),
        reactionSummary: nlProposal.slice(0, 240),
        status: "waiting_approval",
        literatureRecordIds: papers.map((p) => p.id),
        literatureDois: papers
          .map((p) => p.doi)
          .filter((d): d is string => Boolean(d)),
        designIds: [],
        spectrumResultIds: [],
        separationIds: [],
        campaignIds: [],
        samples: [],
        fileRefs: [],
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      await unifiedDataClient
        .saveExperiment(projectId, expRecord)
        .catch(() => undefined);
      await onRefreshSnapshot?.();

      commitSession(newSession);
      setTopicInput("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  const handleBatchDownloadInquiryPapers = async () => {
    if (!activeSession) return;
    const litApi =
      typeof window !== "undefined" ? window.illuminate?.literature : undefined;
    if (!litApi?.enqueueDownload) {
      setErrorMsg("批量下载 PDF 需在桌面客户端中运行。");
      return;
    }
    const chosen = activeSession.literature.filter(
      (p) => p.selected && (p.doi || p.id),
    );
    if (chosen.length === 0) {
      setErrorMsg("请先勾选文献。");
      return;
    }
    setBusyStep("download_lit");
    setErrorMsg("");
    try {
      const univStatus = await litApi
        .universitySessionStatus?.()
        .catch(() => undefined);
      await litApi.enqueueDownload({
        items: chosen.map((p) => ({
          recordId: p.id,
          doi: p.doi,
          title: p.title,
          journal: p.journal,
          year: p.year,
        })),
        includeSupplements: true,
        discoverOpenAccessSupplements: true,
        useEntitledAccess: Boolean(univStatus?.loggedIn || true),
        targetProjectId: projectId,
        targetProjectName: currentProjectName,
        autoImportToPreview: true,
      });
      setNotice(`已加入下载队列（${chosen.length} 篇 → ${currentProjectName}）`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  const handleRedraftConditionText = async () => {
    if (!activeSession || busyStep) return;
    setBusyStep("redraft");
    setErrorMsg("");
    try {
      const refreshed = await draftNaturalLanguageConditionProposal({
        topic: activeSession.topic,
        literature: activeSession.literature,
        ai,
      });
      commitSession({
        ...activeSession,
        naturalLanguagePlan: refreshed,
        requestedInitialRuns: extractRequestedRunCount(refreshed, 8),
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  // STEP 3: Confirm Natural-Language Plan -> Generate Preliminary Matrix
  const handleConfirmConditionsAndGenerateMatrix = async () => {
    if (!activeSession || busyStep) return;
    if (!activeSession.naturalLanguagePlan.trim()) {
      setErrorMsg("请先填写反应条件说明。");
      return;
    }
    setBusyStep("step3");
    setErrorMsg("");
    try {
      const generated = await generatePreliminaryMatrixFromConfirmedText({
        topic: activeSession.topic,
        conditionText: activeSession.naturalLanguagePlan,
        projectId,
        experimentId: activeSession.experimentId,
        ai,
      });

      await unifiedDataClient
        .saveDesign(projectId, generated.designPlan)
        .catch(() => undefined);
      await onRefreshSnapshot?.();

      commitSession({
        ...activeSession,
        stage: "matrix_active",
        confirmedFactors: generated.factors,
        fixedConditions: generated.fixedConditions,
        requestedInitialRuns: generated.requestedRuns,
        reactantsSummary: generated.reactantsSummary,
        catalystsSummary: generated.catalystsSummary,
        activeRoundNumber: 1,
        rounds: [generated.round],
        finalAnalysis: undefined,
        updatedAt: new Date().toISOString(),
      });
      setNotice(
        `已生成第 1 轮条件矩阵（${generated.round.rows.length} 组 · ${generated.factors.map((f) => f.label).join(" / ")}）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  // STEP 4: Feed Back Data -> Auto-Analyze
  const handleAnalyzeExperimentalData = async (extra?: {
    instrumentFiles?: Array<{ fileName: string; content: string }>;
    useSelectedHplcBatch?: boolean;
  }) => {
    if (!activeSession || !activeRound || busyStep) return;
    setBusyStep("step4");
    setErrorMsg("");
    try {
      let hplcBatch = undefined;
      if (extra?.useSelectedHplcBatch && selectedHplcBatchId) {
        const hplcApi =
          typeof window !== "undefined" ? window.illuminate?.hplc : undefined;
        if (hplcApi?.get) {
          hplcBatch = await hplcApi.get(selectedHplcBatchId);
        }
      }

      const analyzed = await ingestAndAnalyzeRoundData({
        session: activeSession,
        roundNumber: activeRound.roundNumber,
        tableMetrics: tableInputs,
        rawTextFeedback: rawFeedbackText,
        instrumentFiles: extra?.instrumentFiles,
        hplcBatch,
        ai,
      });

      commitSession(analyzed);
      setRawFeedbackText("");
      setNotice(`第 ${activeRound.roundNumber} 轮数据分析完成`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  const handleUploadedFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length || !activeSession || !activeRound) return;

    const hplcApi =
      typeof window !== "undefined" ? window.illuminate?.hplc : undefined;
    const hasBinaryHplc = files.some((f) =>
      /\.(?:pdf|zip|rar|7z|xlsx|xls)$/i.test(f.name),
    );
    if (hasBinaryHplc && hplcApi?.drop) {
      setBusyStep("step4");
      setErrorMsg("");
      try {
        const uploads = await Promise.all(
          files.map(async (f) => ({
            path: f.name,
            bytes: new Uint8Array(await f.arrayBuffer()),
          })),
        );
        const batch = await hplcApi.drop(uploads);
        if (batch) {
          const analyzed = await ingestAndAnalyzeRoundData({
            session: activeSession,
            roundNumber: activeRound.roundNumber,
            tableMetrics: tableInputs,
            hplcBatch: batch,
            ai,
          });
          commitSession(analyzed);
          setNotice(`已解析 HPLC 批次「${batch.name}」`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setBusyStep("");
      }
      return;
    }

    const textFiles = await Promise.all(
      files.map(async (f) => ({
        fileName: f.name,
        content: await f.text(),
      })),
    );
    await handleAnalyzeExperimentalData({ instrumentFiles: textFiles });
  };

  const handleFillSimulatedDemoReadings = () => {
    if (!activeSession || !activeRound) return;
    const simulated: Record<string, GuidedMeasuredMetrics> = {};
    const factors = activeSession.confirmedFactors;
    activeRound.rows.forEach((row, idx) => {
      let score = 52 + activeRound.roundNumber * 7;
      factors.forEach((f, fIdx) => {
        if (
          f.kind === "continuous" &&
          f.min !== undefined &&
          f.max !== undefined
        ) {
          const v = Number(row.factorValues[f.key]);
          const norm = (v - f.min) / Math.max(1e-6, f.max - f.min);
          const sweetSpot = fIdx === 0 ? 0.68 : fIdx === 1 ? 0.62 : 0.58;
          score += 16 * (1 - 2.4 * Math.pow(norm - sweetSpot, 2));
        } else {
          score += idx % 2 === 0 ? 4.5 : -2.0;
        }
      });
      const yieldPct = Number(
        Math.min(96.4, Math.max(18.5, score)).toFixed(1),
      );
      const selectivityPct = Number(
        Math.min(98.2, Math.max(68.0, 81 + (yieldPct - 50) * 0.28)).toFixed(1),
      );
      const conversionPct = Number(
        Math.min(
          99.5,
          Math.max(yieldPct, (yieldPct / selectivityPct) * 100),
        ).toFixed(1),
      );
      simulated[row.sampleId] = {
        conversionPct,
        yieldPct,
        selectivityPct,
      };
    });
    setTableInputs(simulated);
  };

  // STEP 5: Bayesian Optimization -> Next Round Matrix
  const handleRunBayesianNextRound = async () => {
    if (!activeSession || busyStep) return;
    setBusyStep("step5_bo");
    setErrorMsg("");
    try {
      const { session: nextSession, campaign, newRound } =
        generateNextBayesianRound({
          session: activeSession,
          batchSize: nextBoBatchSize,
          objectiveMode: boObjectiveMode,
          acquisition: boAcquisition,
        });

      await unifiedDataClient
        .saveCampaign(projectId, campaign)
        .catch(() => undefined);
      await onRefreshSnapshot?.();

      commitSession(nextSession);
      setNotice(
        `已生成第 ${newRound.roundNumber} 轮贝叶斯优化矩阵（${newRound.rows.length} 组）`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  // FINAL STAGE: Deep Analysis
  const handleBuildDeepAnalysis = async () => {
    if (!activeSession || busyStep) return;
    setBusyStep("final_deep");
    setErrorMsg("");
    try {
      const completed = await buildFinalDeepAnalysis({
        session: activeSession,
        ai,
      });
      commitSession(completed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyStep("");
    }
  };

  const handlePushToDataWorkspace = async () => {
    if (!activeSession?.finalAnalysis) return;
    try {
      const datasetId = `inquiry-data-${activeSession.inquiryId}`;
      const factorCols = activeSession.confirmedFactors.map((f) => f.label);
      const allMeasured = activeSession.rounds.flatMap((r) =>
        r.rows
          .filter((row) => row.measured?.yieldPct !== undefined)
          .map((row) => ({ round: r.roundNumber, row })),
      );
      await saveDocument("datasets", projectId, {
        id: datasetId,
        title: `${activeSession.topic.slice(0, 32)} · 寻优数据`,
        updatedAt: Date.now(),
        rawText: activeSession.finalAnalysis.csvDataset,
        columns: [
          "SampleID",
          "Round",
          ...factorCols,
          "Conversion (%)",
          "Yield (%)",
          "Selectivity (%)",
        ],
        rowCount: allMeasured.length,
      });
      window.dispatchEvent(
        new CustomEvent("illuminate:open-workspace-document", {
          detail: {
            namespace: "datasets",
            id: datasetId,
            projectID: projectId,
          },
        }),
      );
      onNavigateWorkspace?.("analysis");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleContinueInMainChat = () => {
    if (!activeSession?.finalAnalysis) return;
    window.dispatchEvent(
      new CustomEvent("illuminate:research-context", {
        detail: {
          projectID: projectId,
          context: {
            kind: "reaction",
            sourceID: activeSession.experimentId,
            title: `${activeSession.topic.slice(0, 36)} (${activeSession.finalAnalysis.bestOverallSampleId} · ${activeSession.finalAnalysis.bestMetrics.yieldPct}%)`,
            summary: activeSession.finalAnalysis.reportMarkdown.slice(0, 1600),
          },
        },
      }),
    );
  };

  const updateRowConditionCell = (
    rowIndex: number,
    factorKey: string,
    rawVal: string,
  ) => {
    if (!activeSession || !activeRound) return;
    const factor = activeSession.confirmedFactors.find(
      (f) => f.key === factorKey,
    );
    const parsedVal: number | string =
      factor?.kind === "continuous" || factor?.kind === "discrete"
        ? Number.isFinite(Number(rawVal)) && rawVal.trim() !== ""
          ? Number(rawVal)
          : rawVal
        : rawVal;

    const updatedRounds = activeSession.rounds.map((r) => {
      if (r.roundNumber !== activeRound.roundNumber) return r;
      const nextRows = r.rows.map((row, idx) =>
        idx === rowIndex
          ? {
              ...row,
              factorValues: { ...row.factorValues, [factorKey]: parsedVal },
            }
          : row,
      );
      return { ...r, rows: nextRows };
    });

    commitSession({
      ...activeSession,
      rounds: updatedRounds,
      updatedAt: new Date().toISOString(),
    });
  };

  const exportRoundCsv = (
    rows: readonly GuidedConditionRow[],
    roundNum: number,
  ) => {
    if (!activeSession) return;
    const header = [
      "样品编号",
      ...activeSession.confirmedFactors.map(
        (f) => `${f.label}${f.unit ? ` (${f.unit})` : ""}`,
      ),
      "转化率 (%)",
      "产率 (%)",
      "选择性 (%)",
    ];
    const body = rows.map((r) => [
      r.sampleId,
      ...activeSession.confirmedFactors.map((f) =>
        String(r.factorValues[f.key] ?? ""),
      ),
      String(r.measured?.conversionPct ?? ""),
      String(r.measured?.yieldPct ?? ""),
      String(r.measured?.selectivityPct ?? ""),
    ]);
    const csv =
      "\uFEFF" +
      [header, ...body]
        .map((line) =>
          line.map((c) => `"${c.replaceAll('"', '""')}"`).join(","),
        )
        .join("\r\n");
    downloadText(
      `第${roundNum}轮条件矩阵.csv`,
      csv,
      "text/csv;charset=utf-8",
    );
  };

  const hasLit = Boolean(activeSession);
  const hasMatrix = Boolean(activeSession && activeSession.rounds.length > 0);
  const hasAnalysis = Boolean(activeRound?.analysis);
  const hasBoLoop = Boolean(
    activeSession &&
      activeSession.rounds.some((r) => r.source === "bayesian_optimization"),
  );
  const hasFinal = Boolean(activeSession?.finalAnalysis);

  const stepStates: Array<"pending" | "active" | "done"> = [
    hasLit ? "done" : "active",
    !hasLit ? "pending" : hasMatrix ? "done" : "active",
    !hasMatrix ? "pending" : hasAnalysis ? "done" : "active",
    !hasMatrix ? "pending" : hasAnalysis ? "done" : "active",
    hasFinal ? "done" : hasBoLoop || hasAnalysis ? "active" : "pending",
  ];

  const liveDetectedRuns = activeSession
    ? extractRequestedRunCount(activeSession.naturalLanguagePlan, 8)
    : 8;

  return (
    <div className="gi-studio" aria-label="五步闭环实验探究工作台">
      {/* Top 5-Step Pill Bar + Session Switcher */}
      <div className="gi-topbar">
        <nav className="gi-stepper" aria-label="实验探究五步流程">
          {[
            { num: "1", title: "文献" },
            { num: "2", title: "反应条件" },
            { num: "3", title: "条件矩阵" },
            { num: "4", title: "数据分析" },
            { num: "5", title: "贝叶斯优化" },
          ].map((item, index) => (
            <div
              key={item.num}
              className="gi-step-pill"
              data-state={stepStates[index]}
            >
              <span className="gi-step-num">
                {stepStates[index] === "done" ? "✓" : item.num}
              </span>
              <span>{item.title}</span>
            </div>
          ))}
        </nav>

        {sessions.length > 0 && (
          <select
            className="experiment-select"
            aria-label="切换探究课题"
            value={activeSession?.inquiryId ?? ""}
            onChange={(e) => setActiveInquiryId(e.target.value)}
          >
            {sessions.map((s) => (
              <option key={s.inquiryId} value={s.inquiryId}>
                {s.topic.slice(0, 32)}
                {s.rounds.length ? ` · ${s.rounds.length} 轮` : ""}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Topic Launcher */}
      <section className="gi-launcher lg-card" aria-label="实验探究目标">
        <div className="gi-launcher-row">
          <input
            className="gi-topic-input"
            aria-label="输入实验探究课题"
            value={topicInput}
            onChange={(e) => setTopicInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && topicInput.trim()) {
                e.preventDefault();
                void handleStartInquiry();
              }
            }}
            placeholder={
              activeSession
                ? `当前课题：${activeSession.topic}（输入新课题回车可开启新探究）`
                : "输入要探究的反应或实验目标，例如：HMF 选择性氧化制备 DFF…"
            }
          />
          <button
            type="button"
            className="button primary-button"
            style={{ minHeight: 38, paddingInline: 16 }}
            disabled={!topicInput.trim() || Boolean(busyStep)}
            onClick={() => void handleStartInquiry()}
          >
            <Icon name="spark" size={14} />
            {busyStep === "step1_2" ? "准备中…" : "开始探究"}
          </button>
        </div>

        {!activeSession && (
          <div className="gi-presets">
            {INQUIRY_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="gi-preset-chip"
                disabled={Boolean(busyStep)}
                onClick={() => {
                  setTopicInput(preset.prompt);
                  void handleStartInquiry(preset.prompt);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}
      </section>

      {errorMsg && (
        <div className="gi-notice" data-tone="error" role="alert">
          <span>{errorMsg}</span>
          <button
            type="button"
            className="gi-notice-close"
            onClick={() => setErrorMsg("")}
          >
            关闭
          </button>
        </div>
      )}

      {notice && (
        <div className="gi-notice" role="status">
          <span>{notice}</span>
          <button
            type="button"
            className="gi-notice-close"
            onClick={() => setNotice("")}
          >
            ✕
          </button>
        </div>
      )}

      {activeSession && (
        <>
          {/* STEP 1: Literature */}
          <section className="gi-card lg-card" aria-label="相关文献">
            <div className="gi-card-head">
              <h3 className="gi-card-title">
                <span className="gi-step-badge">1</span>
                <span>相关文献</span>
                <span className="gi-meta-pill">
                  {activeSession.literature.length} 篇
                </span>
              </h3>

              <div style={{ display: "flex", gap: 6 }}>
                {activeSession.literature.length > 0 && (
                  <button
                    type="button"
                    className="button secondary-button compact-button"
                    disabled={Boolean(busyStep)}
                    onClick={() => void handleBatchDownloadInquiryPapers()}
                  >
                    <Icon name="import" size={13} />
                    {busyStep === "download_lit" ? "提交中…" : "下载至项目"}
                  </button>
                )}
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  onClick={() => onNavigateWorkspace?.("literature", "search")}
                >
                  文献库
                </button>
              </div>
            </div>

            {activeSession.literature.length === 0 ? (
              <div style={{ fontSize: 12.5, color: "var(--muted)" }}>
                暂无在线文献结果，已按反应先验起草下方条件方案。
              </div>
            ) : (
              <div className="gi-lit-list">
                {activeSession.literature.map((paper, idx) => (
                  <label
                    key={paper.id}
                    className="gi-lit-item"
                    data-selected={paper.selected}
                    title={paper.abstract || paper.title}
                  >
                    <input
                      type="checkbox"
                      checked={paper.selected}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        commitSession({
                          ...activeSession,
                          literature: activeSession.literature.map((item) =>
                            item.id === paper.id
                              ? { ...item, selected: checked }
                              : item,
                          ),
                        });
                      }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="gi-lit-title">
                        {idx + 1}. {paper.title}
                      </div>
                      <div className="gi-lit-meta">
                        {[
                          paper.year,
                          paper.journal,
                          paper.authors.slice(0, 2).join(", "),
                          paper.doi,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            )}
          </section>

          {/* STEP 2: Editable Natural-Language Conditions */}
          <section className="gi-card lg-card" aria-label="反应条件方案">
            <div className="gi-card-head">
              <h3 className="gi-card-title">
                <span className="gi-step-badge">2</span>
                <span>反应物、催化剂、条件范围与反应组数</span>
                <span className="gi-meta-pill">{liveDetectedRuns} 组</span>
              </h3>

              <button
                type="button"
                className="button secondary-button compact-button"
                disabled={Boolean(busyStep)}
                onClick={() => void handleRedraftConditionText()}
              >
                <Icon name="refresh" size={12} />
                {busyStep === "redraft" ? "拟定中…" : "重新拟定"}
              </button>
            </div>

            <textarea
              className="gi-textarea"
              rows={5}
              aria-label="可修改的自然语言反应条件与反应组数描述"
              value={activeSession.naturalLanguagePlan}
              onChange={(e) => {
                const text = e.target.value;
                commitSession({
                  ...activeSession,
                  naturalLanguagePlan: text,
                  requestedInitialRuns: extractRequestedRunCount(text, 8),
                  updatedAt: new Date().toISOString(),
                });
              }}
            />

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
              }}
            >
              <button
                type="button"
                className="button primary-button"
                style={{ minHeight: 35, paddingInline: 18 }}
                disabled={
                  Boolean(busyStep) ||
                  !activeSession.naturalLanguagePlan.trim()
                }
                onClick={() => void handleConfirmConditionsAndGenerateMatrix()}
              >
                <Icon name="check" size={14} />
                {busyStep === "step3"
                  ? "生成矩阵中…"
                  : activeSession.rounds.length > 0
                    ? "更新首轮矩阵"
                    : "确定条件"}
              </button>
            </div>
          </section>

          {/* STEP 3 & STEP 4: Condition Matrix + Data Feedback */}
          {activeRound && (
            <section className="gi-card lg-card" aria-label="条件矩阵与实验数据">
              <div className="gi-card-head">
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <h3 className="gi-card-title">
                    <span className="gi-step-badge">3</span>
                    <span>
                      {activeRound.source === "initial_doe"
                        ? "初步探索条件矩阵"
                        : `第 ${activeRound.roundNumber} 轮贝叶斯优化矩阵`}
                    </span>
                    <span className="gi-meta-pill">
                      {activeRound.rows.length} 组
                    </span>
                  </h3>

                  {activeSession.rounds.length > 1 && (
                    <div
                      className="gi-round-tabs"
                      role="tablist"
                      aria-label="切换轮次"
                    >
                      {activeSession.rounds.map((r) => (
                        <button
                          key={r.roundNumber}
                          type="button"
                          role="tab"
                          className="gi-round-pill"
                          aria-selected={
                            r.roundNumber === activeRound.roundNumber
                          }
                          data-active={
                            r.roundNumber === activeRound.roundNumber
                          }
                          onClick={() =>
                            commitSession({
                              ...activeSession,
                              activeRoundNumber: r.roundNumber,
                            })
                          }
                        >
                          <span>
                            第 {r.roundNumber} 轮
                            {r.source === "initial_doe" ? "" : " · BO"}
                          </span>
                          {r.analysis?.bestYieldPct !== undefined && (
                            <strong>
                              {r.analysis.bestYieldPct.toFixed(1)}%
                            </strong>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="button secondary-button compact-button"
                    onClick={() =>
                      exportRoundCsv(activeRound.rows, activeRound.roundNumber)
                    }
                  >
                    导出 CSV
                  </button>
                  {onSwitchSubpage && (
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() =>
                        onSwitchSubpage(
                          activeRound.source === "initial_doe"
                            ? "design"
                            : "optimization",
                        )
                      }
                    >
                      高级参数
                    </button>
                  )}
                </div>
              </div>

              <div className="gi-matrix-wrap">
                <table className="gi-matrix-table">
                  <thead>
                    <tr>
                      <th>编号</th>
                      {activeSession.confirmedFactors.map((f) => (
                        <th key={f.key}>
                          {f.label}
                          {f.unit ? ` (${f.unit})` : ""}
                        </th>
                      ))}
                      {activeRound.source === "bayesian_optimization" && (
                        <th>预测产率</th>
                      )}
                      <th>转化率 %</th>
                      <th>产率 %</th>
                      <th>选择性 %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRound.rows.map((row, rowIdx) => {
                      const isBest =
                        activeRound.analysis?.bestSampleId === row.sampleId;
                      const currentEdit = tableInputs[row.sampleId] ?? {};
                      return (
                        <tr key={row.sampleId} data-best={isBest}>
                          <td>
                            <strong>{row.sampleId}</strong>
                            {isBest && (
                              <span
                                className="gi-meta-pill"
                                style={{
                                  marginLeft: 6,
                                  color: "var(--signal-green)",
                                }}
                              >
                                最优
                              </span>
                            )}
                          </td>
                          {activeSession.confirmedFactors.map((f) => (
                            <td key={f.key}>
                              <input
                                className="gi-cell-input"
                                aria-label={`${row.sampleId} ${f.label}`}
                                value={String(row.factorValues[f.key] ?? "")}
                                onChange={(e) =>
                                  updateRowConditionCell(
                                    rowIdx,
                                    f.key,
                                    e.target.value,
                                  )
                                }
                              />
                            </td>
                          ))}
                          {activeRound.source === "bayesian_optimization" && (
                            <td
                              style={{
                                color: "var(--system-blue)",
                                fontWeight: 600,
                              }}
                            >
                              {row.predictedYieldPct !== undefined
                                ? `${row.predictedYieldPct}%${row.predictedStd !== undefined ? ` ± ${row.predictedStd}%` : ""}`
                                : "—"}
                            </td>
                          )}
                          <td>
                            <input
                              className="gi-cell-input"
                              type="number"
                              step="any"
                              min={0}
                              max={100}
                              placeholder="—"
                              aria-label={`${row.sampleId} 转化率`}
                              value={currentEdit.conversionPct ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setTableInputs((prev) => ({
                                  ...prev,
                                  [row.sampleId]: {
                                    ...prev[row.sampleId],
                                    conversionPct:
                                      val === "" ? undefined : Number(val),
                                  },
                                }));
                              }}
                            />
                          </td>
                          <td>
                            <input
                              className="gi-cell-input"
                              type="number"
                              step="any"
                              min={0}
                              max={100}
                              placeholder="—"
                              aria-label={`${row.sampleId} 产率`}
                              value={currentEdit.yieldPct ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setTableInputs((prev) => ({
                                  ...prev,
                                  [row.sampleId]: {
                                    ...prev[row.sampleId],
                                    yieldPct:
                                      val === "" ? undefined : Number(val),
                                  },
                                }));
                              }}
                            />
                          </td>
                          <td>
                            <input
                              className="gi-cell-input"
                              type="number"
                              step="any"
                              min={0}
                              max={100}
                              placeholder="—"
                              aria-label={`${row.sampleId} 选择性`}
                              value={currentEdit.selectivityPct ?? ""}
                              onChange={(e) => {
                                const val = e.target.value;
                                setTableInputs((prev) => ({
                                  ...prev,
                                  [row.sampleId]: {
                                    ...prev[row.sampleId],
                                    selectivityPct:
                                      val === "" ? undefined : Number(val),
                                  },
                                }));
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Compact Single-Row Data Feedback Bar */}
              <div
                className="gi-feedback-bar"
                data-drag={dragActive}
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes("Files")) {
                    e.preventDefault();
                    setDragActive(true);
                  }
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  if (e.dataTransfer.files?.length) {
                    void handleUploadedFiles(e.dataTransfer.files);
                  }
                }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.csv,.tsv,.txt,.xlsx,.xls,.zip,.rar,.jdx,.dx,.ch"
                  className="sr-only"
                  onChange={(e) => {
                    if (e.currentTarget.files?.length) {
                      void handleUploadedFiles(e.currentTarget.files);
                      e.currentTarget.value = "";
                    }
                  }}
                />
                <button
                  type="button"
                  className="button secondary-button compact-button"
                  disabled={Boolean(busyStep)}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="import" size={13} />
                  导入 HPLC / CSV
                </button>

                {hplcBatches.length > 0 && (
                  <>
                    <select
                      className="experiment-select"
                      style={{ height: 30, fontSize: 12 }}
                      aria-label="选择 HPLC 批次"
                      value={selectedHplcBatchId}
                      onChange={(e) => setSelectedHplcBatchId(e.target.value)}
                    >
                      <option value="">已有 HPLC 批次…</option>
                      {hplcBatches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.samples})
                        </option>
                      ))}
                    </select>
                    {selectedHplcBatchId && (
                      <button
                        type="button"
                        className="button secondary-button compact-button"
                        disabled={Boolean(busyStep)}
                        onClick={() =>
                          void handleAnalyzeExperimentalData({
                            useSelectedHplcBatch: true,
                          })
                        }
                      >
                        解析批次
                      </button>
                    )}
                  </>
                )}

                <button
                  type="button"
                  className="button secondary-button compact-button"
                  disabled={Boolean(busyStep)}
                  onClick={handleFillSimulatedDemoReadings}
                >
                  示例数据
                </button>

                <input
                  className="gi-feedback-input"
                  placeholder="或直接输入结果，如：R1-01 产率 64% 选择性 90%…"
                  aria-label="输入或粘贴实测结果"
                  value={rawFeedbackText}
                  onChange={(e) => setRawFeedbackText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && rawFeedbackText.trim()) {
                      e.preventDefault();
                      void handleAnalyzeExperimentalData();
                    }
                  }}
                />

                <button
                  type="button"
                  className="button primary-button"
                  style={{ minHeight: 30, paddingInline: 14, fontSize: 12.5 }}
                  disabled={Boolean(busyStep)}
                  onClick={() => void handleAnalyzeExperimentalData()}
                >
                  {busyStep === "step4" ? "分析中…" : "分析数据"}
                </button>
              </div>
            </section>
          )}

          {/* STEP 4 & STEP 5: Concise Data Summary + Bayesian Optimization Loop */}
          {activeRound?.analysis && (
            <section className="gi-card lg-card" aria-label="数据分析与贝叶斯优化">
              <div className="gi-card-head">
                <h3 className="gi-card-title">
                  <span className="gi-step-badge">4</span>
                  <span>第 {activeRound.roundNumber} 轮数据分析</span>
                  <span className="gi-meta-pill">
                    {activeRound.analysis.dataSourceLabel}
                  </span>
                </h3>
              </div>

              <div className="gi-kpi-strip">
                <div className="gi-kpi-box">
                  <small>最优反应组</small>
                  <strong style={{ color: "var(--signal-green)" }}>
                    {activeRound.analysis.bestSampleId ?? "—"}
                  </strong>
                </div>
                <div className="gi-kpi-box">
                  <small>最高产率</small>
                  <strong style={{ color: "var(--system-blue)" }}>
                    {activeRound.analysis.bestYieldPct !== undefined
                      ? `${activeRound.analysis.bestYieldPct.toFixed(1)}%`
                      : "—"}
                  </strong>
                </div>
                <div className="gi-kpi-box">
                  <small>平均产率</small>
                  <strong>
                    {activeRound.analysis.meanYieldPct !== undefined
                      ? `${activeRound.analysis.meanYieldPct.toFixed(1)}%`
                      : "—"}
                  </strong>
                </div>
                <div className="gi-kpi-box">
                  <small>已定量组数</small>
                  <strong>
                    {activeRound.analysis.analyzedCount} /{" "}
                    {activeRound.analysis.totalRows}
                  </strong>
                </div>
              </div>

              {activeRound.rows.filter(
                (r) => r.measured?.yieldPct !== undefined,
              ).length >= 2 && (
                <div
                  style={{
                    overflowX: "auto",
                    padding: "8px 10px",
                    borderRadius: 10,
                    border: "1px solid var(--line)",
                  }}
                >
                  <RoundYieldBarSvg
                    rows={activeRound.rows}
                    bestId={activeRound.analysis.bestSampleId}
                  />
                </div>
              )}

              <div className="gi-summary-box">
                <div>{activeRound.analysis.summaryText}</div>
                {activeRound.analysis.recommendations.length > 0 && (
                  <ul>
                    {activeRound.analysis.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                )}
              </div>

              {activeRound.analysis.factorEffects.length > 0 && (
                <div style={{ display: "grid", gap: 6 }}>
                  {activeRound.analysis.factorEffects.map((ef) => (
                    <div key={ef.factorKey} className="gi-effect-row">
                      <span style={{ fontWeight: 560 }}>{ef.label}</span>
                      <div className="gi-effect-bar" title={ef.trend}>
                        <span
                          style={{ width: `${Math.max(8, ef.importancePct)}%` }}
                        />
                      </div>
                      <span style={{ color: "var(--muted)", fontSize: 11.5 }}>
                        {ef.importancePct}% · {ef.optimalWindow}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* STEP 5: Clean Single-Row Bayesian Optimization Loop & Finalize Bar */}
              <div className="gi-loop-footer">
                <div className="gi-bo-controls">
                  <span className="gi-step-badge">5</span>
                  <select
                    className="experiment-select"
                    style={{ height: 30, fontSize: 12 }}
                    aria-label="下一轮反应组数"
                    value={nextBoBatchSize}
                    onChange={(e) => setNextBoBatchSize(Number(e.target.value))}
                  >
                    {[2, 4, 6, 8, 12].map((n) => (
                      <option key={n} value={n}>
                        下一轮 {n} 组
                      </option>
                    ))}
                  </select>

                  <select
                    className="experiment-select"
                    style={{ height: 30, fontSize: 12 }}
                    aria-label="寻优目标"
                    value={boObjectiveMode}
                    onChange={(e) => {
                      const mode = e.target.value as
                        | "yield"
                        | "yield_selectivity";
                      setBoObjectiveMode(mode);
                      setBoAcquisition(
                        mode === "yield_selectivity" ? "qehvi" : "ei",
                      );
                    }}
                  >
                    <option value="yield_selectivity">产率 + 选择性</option>
                    <option value="yield">产率最大化</option>
                  </select>

                  <select
                    className="experiment-select"
                    style={{ height: 30, fontSize: 12 }}
                    aria-label="采集函数"
                    value={boAcquisition}
                    onChange={(e) =>
                      setBoAcquisition(e.target.value as AcquisitionFunctionID)
                    }
                  >
                    <option value="qehvi">q-EHVI</option>
                    <option value="ei">EI</option>
                    <option value="ucb">UCB</option>
                    <option value="ts">Thompson</option>
                  </select>

                  <button
                    type="button"
                    className="button primary-button"
                    style={{ minHeight: 32, paddingInline: 14, fontSize: 12.5 }}
                    disabled={Boolean(busyStep)}
                    onClick={() => void handleRunBayesianNextRound()}
                  >
                    <Icon name="spark" size={13} />
                    {busyStep === "step5_bo"
                      ? "计算中…"
                      : `贝叶斯优化第 ${activeSession.rounds.length + 1} 轮矩阵`}
                  </button>
                </div>

                <button
                  type="button"
                  className="button secondary-button"
                  style={{
                    minHeight: 32,
                    paddingInline: 14,
                    fontSize: 12.5,
                    color: "var(--signal-green)",
                    borderColor:
                      "color-mix(in srgb, var(--signal-green) 36%, var(--line))",
                  }}
                  disabled={Boolean(busyStep)}
                  onClick={() => void handleBuildDeepAnalysis()}
                >
                  <Icon name="check" size={13} />
                  {busyStep === "final_deep" ? "汇总中…" : "结果满意，进一步分析"}
                </button>
              </div>
            </section>
          )}

          {/* FINAL STAGE: Deep Analysis & Cross-Module Handoff */}
          {activeSession.finalAnalysis && (
            <section className="gi-card lg-card" aria-label="最终结果深度分析">
              <div className="gi-card-head">
                <h3 className="gi-card-title">
                  <span
                    className="gi-step-badge"
                    style={{
                      color: "var(--signal-green)",
                      background:
                        "color-mix(in srgb, var(--signal-green) 14%, transparent)",
                    }}
                  >
                    ✓
                  </span>
                  <span>
                    最优结果 {activeSession.finalAnalysis.bestOverallSampleId}（
                    {activeSession.finalAnalysis.bestMetrics.yieldPct?.toFixed(1)}
                    %）
                  </span>
                  <span className="gi-meta-pill">
                    {activeSession.finalAnalysis.bestConditionsText}
                  </span>
                </h3>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <button
                    type="button"
                    className="button primary-button compact-button"
                    onClick={() => void handlePushToDataWorkspace()}
                  >
                    Data 绘图
                  </button>
                  {onSwitchSubpage && (
                    <button
                      type="button"
                      className="button secondary-button compact-button"
                      onClick={() => onSwitchSubpage("separate")}
                    >
                      分离纯化
                    </button>
                  )}
                  <button
                    type="button"
                    className="button secondary-button compact-button"
                    onClick={handleContinueInMainChat}
                  >
                    对话深挖
                  </button>
                  <button
                    type="button"
                    className="button secondary-button compact-button"
                    onClick={() =>
                      downloadText(
                        `${activeSession.topic.slice(0, 28)}-分析报告.md`,
                        activeSession.finalAnalysis!.reportMarkdown,
                      )
                    }
                  >
                    导出报告
                  </button>
                  <button
                    type="button"
                    className="button secondary-button compact-button"
                    onClick={() =>
                      downloadText(
                        `${activeSession.topic.slice(0, 28)}-实测数据.csv`,
                        activeSession.finalAnalysis!.csvDataset,
                        "text/csv;charset=utf-8",
                      )
                    }
                  >
                    导出 CSV
                  </button>
                </div>
              </div>

              {activeSession.finalAnalysis.trajectory.length >= 2 && (
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid var(--line)",
                  }}
                >
                  <TrajectoryLineSvg
                    points={activeSession.finalAnalysis.trajectory}
                  />
                </div>
              )}

              <div
                style={{
                  padding: "14px 16px",
                  borderRadius: 11,
                  border: "1px solid var(--line)",
                  background:
                    "color-mix(in srgb, var(--surface-solid) 80%, transparent)",
                }}
              >
                <MarkdownText text={activeSession.finalAnalysis.reportMarkdown} />
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function RoundYieldBarSvg({
  rows,
  bestId,
}: {
  rows: readonly GuidedConditionRow[];
  bestId?: string;
}) {
  const points = rows.filter(
    (r) => typeof r.measured?.yieldPct === "number",
  );
  const width = Math.max(440, points.length * 60);
  return (
    <svg
      role="img"
      aria-label="各组实测产率对比图"
      viewBox={`0 0 ${width} 142`}
      style={{ width: "100%", minWidth: width, maxHeight: 155, display: "block" }}
    >
      {[0, 50, 100].map((tick) => {
        const y = 114 - tick * 0.94;
        return (
          <g key={tick}>
            <line
              x1={36}
              x2={width - 10}
              y1={y}
              y2={y}
              stroke="var(--line)"
              strokeDasharray={tick === 0 ? undefined : "3 3"}
            />
            <text
              x={30}
              y={y + 4}
              textAnchor="end"
              fontSize={10}
              fill="var(--muted)"
            >
              {tick}%
            </text>
          </g>
        );
      })}
      {points.map((row, idx) => {
        const val = Math.min(100, Math.max(0, row.measured!.yieldPct!));
        const x = 40 + (idx + 0.5) * ((width - 52) / points.length);
        const barH = Math.max(3, val * 0.94);
        const isBest = row.sampleId === bestId;
        return (
          <g key={row.sampleId}>
            <rect
              x={x - 13}
              y={114 - barH}
              width={26}
              height={barH}
              rx={5}
              fill={isBest ? "var(--signal-green)" : "var(--system-blue)"}
              opacity={isBest ? 0.92 : 0.76}
            />
            <text
              x={x}
              y={109 - barH}
              textAnchor="middle"
              fontSize={10}
              fontWeight={600}
              fill="var(--ink)"
            >
              {val.toFixed(1)}%
            </text>
            <text
              x={x}
              y={131}
              textAnchor="middle"
              fontSize={10}
              fill="var(--graphite)"
            >
              {row.sampleId}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function TrajectoryLineSvg({
  points,
}: {
  points: ReadonlyArray<{
    roundNumber: number;
    bestSampleId: string;
    bestYieldPct: number;
    meanYieldPct: number;
  }>;
}) {
  const width = 540;
  const height = 136;
  const xFor = (i: number) =>
    48 + (i * (width - 88)) / Math.max(1, points.length - 1);
  const yFor = (pct: number) => 108 - Math.min(100, Math.max(0, pct)) * 0.88;

  const bestPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i)} ${yFor(p.bestYieldPct)}`)
    .join(" ");
  const meanPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i)} ${yFor(p.meanYieldPct)}`)
    .join(" ");

  return (
    <svg
      role="img"
      aria-label="多轮寻优产率收敛曲线"
      viewBox={`0 0 ${width} ${height}`}
      style={{ width: "100%", maxHeight: 150, display: "block" }}
    >
      {[0, 50, 100].map((tick) => (
        <g key={tick}>
          <line
            x1={40}
            x2={width - 20}
            y1={yFor(tick)}
            y2={yFor(tick)}
            stroke="var(--line)"
          />
          <text
            x={34}
            y={yFor(tick) + 4}
            textAnchor="end"
            fontSize={10}
            fill="var(--muted)"
          >
            {tick}%
          </text>
        </g>
      ))}
      <path
        d={meanPath}
        fill="none"
        stroke="var(--muted)"
        strokeWidth={1.5}
        strokeDasharray="4 4"
      />
      <path
        d={bestPath}
        fill="none"
        stroke="var(--signal-green)"
        strokeWidth={2.2}
      />
      {points.map((p, i) => (
        <g key={p.roundNumber}>
          <circle
            cx={xFor(i)}
            cy={yFor(p.bestYieldPct)}
            r={4}
            fill="var(--signal-green)"
          />
          <text
            x={xFor(i)}
            y={yFor(p.bestYieldPct) - 7}
            textAnchor="middle"
            fontSize={10}
            fontWeight={600}
            fill="var(--ink)"
          >
            {p.bestYieldPct.toFixed(1)}%
          </text>
          <text
            x={xFor(i)}
            y={127}
            textAnchor="middle"
            fontSize={10}
            fill="var(--graphite)"
          >
            第 {p.roundNumber} 轮
          </text>
        </g>
      ))}
    </svg>
  );
}
