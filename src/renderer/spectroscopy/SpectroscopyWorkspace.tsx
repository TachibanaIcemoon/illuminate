import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspaceResearchSource } from "../research/workspaceSource";
import { WorkspaceLibrary } from "../scientific/WorkspaceParts";
import { WorkspaceAssistant } from "../scientific/WorkspaceAssistant";
import {
  WorkspaceInspector,
  type InspectorPanel,
} from "../scientific/WorkspaceInspector";
import { useWorkspaceRecords } from "../scientific/useWorkspaceRecords";
import {
  makeID,
  messageOf,
  type NumericPlot,
  type ScientificWorkspaceProps,
} from "../scientific/types";
import { readSpectralFile } from "./parsers";
import { useLiveAnalysis } from "../research/liveAnalysis";
import { companionMatches } from "./readers";
import { spectralSummary } from "./processing";
import { useSpectrumProcessor } from "./useSpectrumProcessor";
import {
  compatibleOverlays,
  useProcessedOverlays,
} from "./useProcessedOverlays";
import {
  prepareSpectralTool,
  SPECTRAL_TOOL_SPECIFICATION,
} from "./assistantTools";
import type { WorkspaceToolCall } from "../scientific/workspaceTools";
import {
  defaultSettings,
  settingsForSpectrum,
  spectrumKinds,
  type Spectrum,
  type SpectralRecord,
  type SpectralSettings,
  type SpectrumKind,
} from "./types";
import {
  SpectralSourceToolbar,
  SpectralPasteInput,
  SpectralEmptyState,
} from "./SpectralSources";
import { SpectralResultPanel } from "./SpectralResultPanel";
import { SpectralParameters, type SpectralToolPanel } from "./SpectralParameters";
import "../scientific/workspace.css";

export function SpectroscopyWorkspace(props: ScientificWorkspaceProps) {
  return (
    <SpectroscopyWorkspaceContent
      key={props.projectID || "default-workspace"}
      {...props}
    />
  );
}
function SpectroscopyWorkspaceContent({
  projectID,
  ai,
  className = "",
}: ScientificWorkspaceProps) {
  const library = useWorkspaceRecords<SpectralRecord>(
      "spectroscopy",
      projectID,
    ),
    selected = library.selected;
  useWorkspaceResearchSource("spectrum", selected?.id, selected?.title, "spectroscopy");
  const [indices, setIndices] = useState<Record<string, number>>({});
  const index = selected
    ? (indices[selected.id] ?? selected.spectrumIndex ?? 0)
    : 0;
  const spectrum = selected?.spectra[index] ?? selected?.spectra[0];
  const [drafts, setDrafts] = useState<Record<string, SpectralSettings>>({});
  const settings = spectrum
    ? (drafts[spectrum.id] ??
      selected?.settings[spectrum.id] ??
      settingsForSpectrum(spectrum))
    : defaultSettings();
  const [previous, setPrevious] = useState<Record<string, SpectralSettings[]>>(
    {},
  );
  const [panel, setPanel] = useState<InspectorPanel>("assistant");
  const [search, setSearch] = useState(""),
    [importing, setImporting] = useState(false),
    [status, setStatus] = useState("");
  const processor = useSpectrumProcessor(spectrum);
  const { result, busy, issue } = processor;
  const [selection, setSelection] = useState<[number, number] | undefined>();
  const [dragging, setDragging] = useState(false);
  const [tool, setTool] = useState<SpectralToolPanel>("preprocess");
  const [overlayLimit, setOverlayLimit] = useState(6);
  const [paste, setPaste] = useState(false),
    [pasted, setPasted] = useState("");
  const inputRef = useRef<HTMLInputElement>(null),
    chartRef = useRef<HTMLDivElement>(null);
  const currentID = useRef(spectrum?.id);
  currentID.current = spectrum?.id;
  const recordsRef = useRef(library.records);
  recordsRef.current = library.records;
  const update = (patch: Partial<SpectralSettings>) => {
    if (spectrum)
      setDrafts((current) => ({
        ...current,
        [spectrum.id]: { ...settings, ...patch },
      }));
  };
  const executeSettings = async (
    next: SpectralSettings,
    persist = true,
    remember = true,
    signal?: AbortSignal,
  ) => {
    if (!spectrum || !selected) throw new Error("请先选择谱图。");
    const target = spectrum.id,
      recordID = selected.id,
      before = result?.settings;
    setStatus("正在计算实际谱图…");
    const calculated = await processor
      .run(spectrum, next, signal)
      .catch((error) => {
        if (currentID.current === target)
          setStatus(
            error instanceof DOMException && error.name === "AbortError"
              ? "处理已停止；已完成结果保留。"
              : "谱图处理未完成，请检查参数。",
          );
        throw error;
      });
    if (signal?.aborted || currentID.current !== target)
      throw new DOMException("来源已切换", "AbortError");
    if (persist) {
      const record = recordsRef.current.find((item) => item.id === recordID);
      if (!record) throw new Error("谱图副本已移除，未保存旧任务结果。");
      await library
        .patch(recordID, (latest) => ({
          ...latest,
          spectrumIndex: index,
          settings: { ...latest.settings, [target]: next },
          updatedAt: new Date().toISOString(),
        }))
        .catch((error) => {
          if (currentID.current === target)
            setStatus("数值已计算，参数未能保存；请解决保存错误后重试。");
          throw error;
        });
      if (currentID.current === target)
        setDrafts((current) => ({ ...current, [target]: next }));
    }
    if (signal?.aborted || currentID.current !== target) {
      if (currentID.current === target)
        setStatus("处理已停止；已完成的计算与保存保留。");
      throw new DOMException("来源已切换", "AbortError");
    }
    if (remember && before)
      setPrevious((current) => ({
        ...current,
        [target]: [...(current[target] ?? []), before].slice(-20),
      }));
    setStatus(
      `已处理${calculated.processed.length.toLocaleString()}点，检出${calculated.peaks.length}个峰。`,
    );
    return calculated;
  };
  const apply = (next: SpectralSettings, persist = true, remember = true) => {
    void executeSettings(next, persist, remember).catch((error) => {
      if (!(error instanceof DOMException && error.name === "AbortError"))
        library.setError(messageOf(error));
    });
  };
  const stop = () => {
    processor.stop();
    overlay.stop();
    setStatus("处理已停止；原文件和已完成结果保留。");
  };
  useEffect(() => {
    setSelection(undefined);
    if (spectrum) apply(settings, false, false);
  }, [spectrum?.id, spectrum?.kind]);
  const importFiles = async (files: File[]) => {
    if (!files.length || importing || library.loading) return;
    setImporting(true);
    library.setError("");
    setStatus("正在读取原始谱图…");
    const errors: string[] = [];
    let imported = 0;
    const stem = (name: string) => name.replace(/\.[^.]+$/, "").toLowerCase();
    const references = new Map<string, Spectrum>();
    const parsed = new Map<File, Spectrum[]>();
    for (const record of library.records.filter((record) =>
      /\.spa$/i.test(record.sourceName),
    )) {
      if (record.spectra[0])
        references.set(stem(record.sourceName), record.spectra[0]);
    }
    for (const file of files.filter((file) => /\.spa$/i.test(file.name))) {
      try {
        const values = await readSpectralFile(file, file.name);
        parsed.set(file, values);
        references.set(stem(file.name), values[0]);
      } catch {
        /* The normal import below reports the precise error. */
      }
    }
    for (const file of files) {
      try {
        const spectra =
          parsed.get(file) ?? (await readSpectralFile(file, file.name));
        const reference = references.get(stem(file.name));
        if (reference && !/\.spa$/i.test(file.name)) {
          for (const item of spectra)
            if (companionMatches(item, reference)) {
              item.kind = reference.kind;
              item.xLabel = reference.xLabel;
              item.yLabel = reference.yLabel;
              item.metadata.identification = `采样点与同名SPA匹配；${reference.metadata.identification ?? "SPA坐标/信号单位"}`;
              item.notes.push("类型和单位由同名SPA元数据补全，未修改数值。");
            }
        }
        const record: SpectralRecord = {
          id: makeID(),
          title: file.name,
          sourceName: file.name,
          source: file.slice(0, file.size, file.type),
          updatedAt: new Date().toISOString(),
          spectra,
          spectrumIndex: 0,
          settings: {},
        };
        await library.save(record);
        library.select(record.id);
        imported++;
      } catch (error) {
        errors.push(`${file.name}：${messageOf(error)}`);
      }
    }
    setImporting(false);
    setStatus(`已导入${imported}个文件。`);
    library.setError(errors.join("\n"));
  };
  const overlaySources = useMemo(
    () =>
      library.records.flatMap((record) =>
        record.spectra.map((item) => ({
          spectrum: item,
          settings: record.settings[item.id] ?? settingsForSpectrum(item),
        })),
      ),
    [library.records],
  );
  const overlay = useProcessedOverlays(spectrum, overlaySources);
  const overlayCandidates = spectrum
    ? compatibleOverlays(spectrum, overlaySources)
    : [];
  const plot = useMemo<NumericPlot | undefined>(() => {
    if (!spectrum || !result) return undefined;
    const series: NumericPlot["series"] = [];
    const divisor = result.normalizationDivisor;
    if (settings.showRaw)
      series.push({
        name: "原始信号（按处理除数显示）",
        points: result.raw.map((point) => ({ ...point, y: point.y / divisor })),
        color: "#94a3b8",
        kind: result.discrete ? "sticks" : "line",
      });
    if (settings.showBaseline)
      series.push({
        name: "估计基线（按处理除数显示）",
        points: result.baseline.map((point) => ({
          ...point,
          y: point.y / divisor,
        })),
        color: "#c2410c",
        dashed: true,
      });
    series.push({
      name: `处理信号 · ${result.settings.normalization}`,
      points: result.processed,
      color: settings.color,
      kind: result.discrete ? "sticks" : "line",
    });
    if (result.fit)
      series.push({
        name: `${result.fit.shape}单峰拟合`,
        points: result.fit.points,
        color: "#be123c",
        dashed: true,
      });
    for (const item of overlay.results) {
      series.push({
        name: `${item.title} · 已处理/${item.result.settings.normalization}`,
        points: item.result.processed,
        kind: item.result.discrete ? "sticks" : "line",
        dashed: true,
      });
    }
    const mixed = overlay.results.some(
      (item) =>
        item.result.settings.normalization !== result.settings.normalization,
    );
    const yLabel = mixed
      ? "信号（各曲线归一化见图例，强度尺度不同）"
      : result.settings.normalization === "none"
        ? spectrum.yLabel
        : `${spectrum.yLabel}（${result.settings.normalization}归一化）`;
    return {
      title: spectrum.title,
      xLabel: spectrum.xLabel,
      yLabel,
      kind: "line",
      series,
    };
  }, [
    spectrum,
    result,
    settings.showRaw,
    settings.showBaseline,
    settings.color,
    overlay.results,
  ]);
  const summary = result ? spectralSummary(result) : "尚无已完成处理结果。";
  const context = spectrum
    ? `绑定原文件：${selected?.sourceName}\n谱图：${spectrum.title} [${spectrum.id}]\n谱种：${spectrumKinds[spectrum.kind].title}\nX单位：${spectrum.xLabel}；Y单位：${spectrum.yLabel}\n原始点数：${spectrum.points.length}；信号模式：${spectrum.sticks ? "离散" : "连续"}\n元数据：${JSON.stringify(spectrum.metadata)}\n已完成计算：\n${summary}\n前20个原始点（不是完整谱）：\n${spectrum.points
        .slice(0, 20)
        .map((point) => `${point.x},${point.y}`)
        .join("\n")}`
    : "";
  const executeTool = async (
    call: WorkspaceToolCall,
    signal: AbortSignal,
  ): Promise<string> => {
    if (!spectrum || !selected || signal.aborted)
      throw new Error("请先选择当前谱图。");
    const prepared = prepareSpectralTool(settings, call);
    if (prepared.kind === "inspect") {
      return (
        context +
        "\n当前草稿参数：" +
        JSON.stringify(settings) +
        "\n可叠加谱：\n" +
        overlayCandidates
          .map(
            (item) =>
              `${item.spectrum.title} [${item.spectrum.id}]；保存参数=${JSON.stringify(item.settings)}`,
          )
          .join("\n")
      );
    }
    if (prepared.kind === "compare") {
      const compared = await overlay.select(
        prepared.ids,
        prepared.maximum,
        signal,
      );
      if (signal.aborted) throw new DOMException("操作已停止", "AbortError");
      setOverlayLimit(prepared.maximum);
      return (
        `已按各条独立保存参数实际处理并叠加${compared.length}条谱。\n` +
        compared
          .map((item) => `${item.title} [${item.id}]\n${item.summary}`)
          .join("\n\n")
      );
    }
    let next: SpectralSettings;
    if (prepared.kind === "undo") {
      const history = previous[spectrum.id] ?? [];
      if (!history.length) throw new Error("没有可撤销的已完成处理。");
      next = history.at(-1)!;
      const calculated = await executeSettings(next, true, false, signal);
      setPrevious((current) => ({
        ...current,
        [spectrum.id]: history.slice(0, -1),
      }));
      return "已实际撤销、重新计算并保存。\n" + spectralSummary(calculated);
    }
    next =
      prepared.kind === "reset"
        ? settingsForSpectrum(spectrum)
        : prepared.settings;
    const calculated = await executeSettings(next, true, true, signal);
    if (next.fit !== "none") setTool("fit");
    else if (next.integrationLower || next.integrationUpper)
      setTool("integration");
    else if (call.tool === "configure_spectrum") setTool("preprocess");
    return (
      "已实际处理、更新图表/峰表并保存参数。\n" + spectralSummary(calculated)
    );
  };
  useLiveAnalysis(library.project,"spectroscopy",selected?.id,{
    subject:spectrum?.id??"",state:JSON.stringify(settings),execute:executeTool,
  });
  const changed =
    result &&
    JSON.stringify({
      ...settings,
      showRaw: undefined,
      showBaseline: undefined,
      showPeaks: undefined,
      reverseX: undefined,
      color: undefined,
    }) !==
      JSON.stringify({
        ...result.settings,
        showRaw: undefined,
        showBaseline: undefined,
        showPeaks: undefined,
        reverseX: undefined,
        color: undefined,
      });
  const changeKind = (kind: SpectrumKind) => {
    if (!selected || !spectrum) return;
    update({ reverseX: spectrumKinds[kind].reverse });
    void library
      .patch(selected.id, (record) => ({
        ...record,
        spectra: record.spectra.map((item) =>
          item.id === spectrum.id ? { ...item, kind } : item,
        ),
        updatedAt: new Date().toISOString(),
      }))
      .catch(() => {});
  };
  const selectSpectrumIndex = (nextIndex: number) => {
    if (!selected || !selected.spectra[nextIndex]) return;
    setIndices((current) => ({ ...current, [selected.id]: nextIndex }));
    void library
      .patch(selected.id, (record) => ({
        ...record,
        spectrumIndex: nextIndex,
        updatedAt: new Date().toISOString(),
      }))
      .catch(() => {});
  };
  return (
    <div
      className={`numeric-workspace numeric-drop-target ${className}`}
      data-dragging={dragging}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void importFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <SpectralSourceToolbar
        selected={selected}
        importing={importing}
        loading={library.loading}
        inputRef={inputRef}
        paste={paste}
        setPaste={setPaste}
        project={library.project}
        context={context}
        index={index}
        patchRecord={library.patch}
      />
      {library.error && (
        <p className="numeric-error numeric-workspace-alert" role="alert">
          {library.error}
        </p>
      )}
      <div className="numeric-layout">
        <WorkspaceLibrary
          title="谱图文件"
          records={library.records}
          selectedID={library.selectedID}
          onSelect={library.select}
          onRemove={(id) =>
            void library
              .remove(id)
              .catch((error) => library.setError(messageOf(error)))
          }
          onImport={(files) => void importFiles(files)}
          inputRef={inputRef}
          search={search}
          onSearch={setSearch}
          busy={importing}
          loading={library.loading}
        />
        <main className="numeric-main">
          <SpectralPasteInput
            paste={paste}
            pasted={pasted}
            importing={importing}
            setPasted={setPasted}
            importFiles={importFiles}
            setPaste={setPaste}
          />
          {!spectrum ? (
            <SpectralEmptyState
              importing={importing}
              loading={library.loading}
              inputRef={inputRef}
            />
          ) : (
            <SpectralResultPanel
              selected={selected}
              spectrum={spectrum}
              index={index}
              selectSpectrumIndex={selectSpectrumIndex}
              issue={issue}
              changed={changed}
              plot={plot}
              result={result}
              settings={settings}
              selection={selection}
              setSelection={setSelection}
              update={update}
              setTool={setTool}
              setPanel={setPanel}
              chartRef={chartRef}
              context={context}
              onError={library.setError}
              busy={busy}
            />
          )}
        </main>
        <WorkspaceInspector
          panel={panel}
          onPanel={setPanel}
          assistant={
            <>
              {!spectrum && (
                <p className="numeric-note">
                  导入并选择谱图后，可询问信号或通过对话调整处理参数。
                </p>
              )}
              <WorkspaceAssistant
                projectID={projectID}
                ai={ai}
                context={context}
                scope={`${library.key}:${selected?.id ?? "empty"}:${spectrum?.id ?? "empty"}`}
                title="谱图助手"
                tools={{
                  specification: SPECTRAL_TOOL_SPECIFICATION,
                  execute: executeTool,
                }}
              />
            </>
          }
        >
          <SpectralParameters
            spectrum={spectrum}
            selected={selected}
            settings={settings}
            update={update}
            tool={tool}
            setTool={setTool}
            changeKind={changeKind}
            busy={busy}
            apply={apply}
            stop={stop}
            previous={previous}
            setPrevious={setPrevious}
            setDrafts={setDrafts}
            overlay={overlay}
            overlayLimit={overlayLimit}
            setOverlayLimit={setOverlayLimit}
            overlayCandidates={overlayCandidates}
            onError={library.setError}
          />
        </WorkspaceInspector>
      </div>
      <footer className="numeric-status" role="status">
        <span>
          {spectrum
            ? `${spectrumKinds[spectrum.kind].title} · ${spectrum.points.length.toLocaleString()}个原始点 · ${spectrum.xLabel} / ${spectrum.yLabel}`
            : library.loading
              ? "读取项目资料…"
              : "本项目尚无谱图"}
        </span>
        <span>
          {importing
            ? "正在导入文件…"
            : busy
              ? "正在后台处理，可在参数页停止"
              : overlay.busy
                ? "正在处理叠加谱，可在参数页停止"
                : status || "拖入文件 · 拖选积分/拟合范围 · 应用处理后保存参数"}
        </span>
      </footer>
    </div>
  );
}
