import { useCallback, useRef, useState } from "react";
import { nowAsSwiftReferenceDate } from "../../shared/models";
import {
  generateMissingConceptsSequentially,
  mergeGeneratedConcepts,
  type ConceptBatchProgress,
} from "../ai/conceptBatch";
import { waitForOperation } from "../ai/operation";
import { analyzePaper, askPaper, buildAcademicSystemPrompt, generatePaperReport } from "../ai/paperAI";
import { researchTopic } from "../ai/researchAI";
import type { AppNotice } from "../components/StatusRegion";
import { createID, toErrorMessage } from "./appUtils";
import type { LibraryState } from "./useLibrary";

type TaskKind = "chat" | "analysis" | "report" | "research" | "concepts";
export interface PaperChatProgress { paperID: string; text: string; reasoning: string }

/** Serializes AI work, cancellation and result commits through the library save queue. */
export function usePaperTasks(
  { desktopAPI, libraryRef, saveQueueRef, editPaper, commitLibrary }: LibraryState,
  setNotice: (notice: AppNotice | undefined) => void,
) {
  const [task, setTask] = useState<{ title: string; kind: TaskKind; paperID?: string }>();
  const [conceptGenerationProgress, setConceptGenerationProgress] = useState<string>();
  const [chatProgress, setChatProgress] = useState<PaperChatProgress>();
  const taskControllerRef = useRef<AbortController | undefined>(undefined);
  const cancellingRef = useRef(false);

  const runTask = useCallback(async (
    kind: TaskKind,
    title: string,
    paperID: string | undefined,
    work: (signal: AbortSignal) => Promise<void>,
  ): Promise<boolean> => {
    if (taskControllerRef.current || cancellingRef.current) return false;
    if (!desktopAPI) {
      setNotice({ kind: "error", message: "请在 Windows 桌面版中配置模型后使用此功能。" });
      return false;
    }
    const controller = new AbortController();
    taskControllerRef.current = controller;
    setTask({ title, kind, paperID });
    setNotice(undefined);
    try {
      await waitForOperation(saveQueueRef.current, controller.signal);
      controller.signal.throwIfAborted();
      await waitForOperation(work(controller.signal), controller.signal);
      controller.signal.throwIfAborted();
      await waitForOperation(saveQueueRef.current, controller.signal);
      setNotice({ kind: "success", message: "已完成并保存。" });
      return true;
    } catch (error) {
      setNotice({ kind: controller.signal.aborted ? "success" : "error",
        message: controller.signal.aborted ? "操作已停止。" : toErrorMessage(error, "操作未完成，请检查模型设置后重试。") });
      return false;
    } finally {
      if (taskControllerRef.current === controller) {
        taskControllerRef.current = undefined;
        setTask(undefined);
        setChatProgress(undefined);
      }
    }
  }, [desktopAPI, saveQueueRef, setNotice]);

  const cancelTask = async () => {
    const controller = taskControllerRef.current;
    cancellingRef.current = true;
    controller?.abort();
    try { await desktopAPI?.ai.cancel(); } catch { /* The local task token still discards the result. */ }
    finally { cancellingRef.current = false; }
  };

  const analyzeSelectedPaper = useCallback(async (paperID: string): Promise<void> => {
    const paper = libraryRef.current.papers.find((item) => item.id === paperID);
    if (!paper || !desktopAPI) return;
    await runTask("analysis", "正在读取与分析论文…", paperID, async (signal) => {
      const analysis = await analyzePaper(paper, libraryRef.current.preferences, desktopAPI, signal);
      signal.throwIfAborted();
      editPaper(paperID, (current) => ({ ...current, analysis }));
    });
  }, [desktopAPI, editPaper, libraryRef, runTask]);

  const generateConcepts = useCallback(async (paperIDs: string[]): Promise<void> => {
    if (paperIDs.length === 0) return;
    const api = desktopAPI;
    await runTask("concepts", "正在生成知识网络概念…", undefined, async (signal) => {
      if (!api) throw new Error("请在 Windows 桌面版中配置模型后使用此功能。");
      try {
        await generateMissingConceptsSequentially({
          paperIDs,
          getPaper: (paperID) => libraryRef.current.papers.find((paper) => paper.id === paperID),
          generate: (paper, itemSignal) =>
            analyzePaper(paper, libraryRef.current.preferences, api, itemSignal),
          save: async (paperID, generated) => {
            editPaper(paperID, (paper) => mergeGeneratedConcepts(paper, generated));
            await waitForOperation(saveQueueRef.current, signal);
          },
          onProgress: (progress) => setConceptGenerationProgress(formatConceptProgress(progress)),
        }, signal);
      } finally {
        setConceptGenerationProgress(undefined);
      }
    });
  }, [desktopAPI, editPaper, libraryRef, runTask, saveQueueRef]);

  const sendQuestion = useCallback(
    async (paperID: string, question: string): Promise<boolean> => {
      const paper = libraryRef.current.papers.find((item) => item.id === paperID);
      if (!paper || !desktopAPI) return false;
      return runTask("chat", "正在读取原文并回答…", paperID, async (signal) => {
        let text = "", reasoning = "";
        setChatProgress({ paperID, text, reasoning });
        const answer = await askPaper(paper, question, libraryRef.current.preferences, desktopAPI, signal, (progress) => {
          if (signal.aborted) return;
          if (progress.type === "text") text += progress.delta;
          else reasoning += progress.delta;
          setChatProgress({ paperID, text, reasoning });
        });
        signal.throwIfAborted();
        editPaper(paperID, (current) => ({ ...current, messages: [...current.messages,
          { id: createID(), role: "user", content: question.trim() },
          { id: createID(), role: "assistant", content: answer, ...(reasoning ? { reasoning } : {}) },
        ] }));
      });
    },
    [desktopAPI, editPaper, libraryRef, runTask],
  );

  const runPaperTool = useCallback(async (paperID: string, key: string, prompt: string): Promise<void> => {
    const paper = libraryRef.current.papers.find((item) => item.id === paperID);
    if (!paper || !desktopAPI) return;
    await runTask("report", "正在生成论文报告…", paperID, async (signal) => {
      let report: string;
      if (key === "repo") {
        const readme = await desktopAPI.research.githubReadme(prompt);
        signal.throwIfAborted();
        const response = await desktopAPI.ai.generate(buildAcademicSystemPrompt(libraryRef.current.preferences),
          [{ role: "user", content: `只根据以下 README 评估复现难度，列出环境依赖、安装步骤、可能的障碍。未检查源码或运行实验。\n仓库：${readme.url}\n\n${readme.text.slice(0, 35_000)}` }], 6_000);
        report = `[查看 GitHub 仓库](${readme.url})\n\n${response}`;
      } else {
        report = await generatePaperReport(paper, prompt, libraryRef.current.preferences, desktopAPI, signal);
      }
      signal.throwIfAborted();
      editPaper(paperID, (current) => ({ ...current, reports: { ...current.reports, [key]: report } }));
    });
  }, [desktopAPI, editPaper, libraryRef, runTask]);

  const startResearch = useCallback(async (topic: string): Promise<boolean> => {
    if (!desktopAPI) return false;
    return runTask("research", "正在检索论文并整理综述…", undefined, async (signal) => {
      const markdown = await researchTopic(topic, libraryRef.current.preferences, desktopAPI, signal);
      signal.throwIfAborted();
      commitLibrary({ ...libraryRef.current, research: [
        { id: createID(), topic, markdown, date: nowAsSwiftReferenceDate() },
        ...libraryRef.current.research,
      ] });
    });
  }, [commitLibrary, desktopAPI, libraryRef, runTask]);

  return {
    task,
    chatProgress,
    conceptGenerationProgress,
    cancelTask,
    analyzeSelectedPaper,
    generateConcepts,
    sendQuestion,
    runPaperTool,
    startResearch,
  };
}

function formatConceptProgress(progress: ConceptBatchProgress): string {
  if (progress.total === 0) return "所选论文均已有概念。";
  if (progress.currentTitle) {
    return `正在处理 ${Math.min(progress.completed + 1, progress.total)}/${progress.total}：${progress.currentTitle}`;
  }
  if (progress.completed === 0) return `准备处理 ${progress.total} 篇论文…`;
  return `已完成 ${progress.completed}/${progress.total} 篇论文。`;
}
